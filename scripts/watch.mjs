// node --experimental-strip-types --no-warnings scripts/watch.mjs
// The outside watcher (src/lib/watchWords.ts; docs/legal-basis.md, section 57). GitHub runs it every 5 minutes
// (.github/workflows/watch.yml), outside Google Cloud: it loads Tyrebiter the way members do (through Fastly), checks in
// with the site (POST /api/watcher: what it saw, and a copy of the rota back), and when nothing inside the site can text
// anyone it texts whoever's on call itself, straight through Twilio, keeping the record on a GitHub issue. Its texts ask
// for the round's code back when they come from the on-call number: it reads the replies from Twilio's record each run
// (section 58). From its setup: SITE (the site's address), WATCH_SECRET (the site's own, Secret Manager's watch-secret),
// TWILIO_KEY_SID and TWILIO_KEY_SECRET (a Twilio API key that can send and list messages), GITHUB_TOKEN, GITHUB_REPOSITORY,
// GITHUB_RUN_ID, GITHUB_SERVER_URL, GITHUB_API_URL; STATE (its sealed state, which GitHub's cache keeps between runs),
// TEST ("true": a test text to whoever's on call). The repository is public, and so is its log: it never writes a name,
// a mobile or anything from the rota there (each is masked as well).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomInt } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ISSUE_LINK, WATCH_ISSUE, WATCH_LIMITS, WATCH_TEXTS, ackFrom, cantText, freshState, onCallAt, readHealth, readState, readWeb, textReplies, watchReport, watchStep,
} from '../src/lib/watchWords.ts';

const UA = 'TyrebiterWatcher/1.0 (+https://github.com)';

/** The key the state is sealed with, made from the watch secret (so nobody without it can read the rota's mobiles). */
export const keyOf = (secret) => Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('tyrebiter-watch', 'utf8'), Buffer.from('state', 'utf8'), 32));

/** AES-256-GCM: { v, iv, tag, data }, each base64. */
export function seal(secret, value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

/** What seal() made, or null (another secret, or anything else). */
export function unseal(secret, text) {
  try {
    const o = JSON.parse(text);
    if (o?.v !== 1) return null;
    const d = createDecipheriv('aes-256-gcm', keyOf(secret), Buffer.from(o.iv, 'base64'));
    d.setAuthTag(Buffer.from(o.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8'));
  } catch {
    return null;
  }
}

/** The site's answer to a check-in, kept only as the rota copy's shape (anything else: none). */
export function cleanCopy(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || !Array.isArray(x.shifts) || !Array.isArray(x.staff)) return null;
  const str = (v) => (typeof v === 'string' ? v : null);
  const staff = x.staff.filter((p) => p && str(p.id) && str(p.name) && /^\+\d{8,15}$/.test(str(p.mobile) ?? ''))
    .map((p) => ({ id: p.id, name: p.name, mobile: p.mobile, everyone: p.everyone === true }));
  const shifts = x.shifts.filter((s) => s && Number.isInteger(s.id) && (s.role === 'primary' || s.role === 'backup') && str(s.staff) && !Number.isNaN(Date.parse(s.from)) && !Number.isNaN(Date.parse(s.to)))
    .map((s) => ({ id: s.id, role: s.role, staff: s.staff, from: s.from, to: s.to }));
  const sms = x.sms && typeof x.sms === 'object' && str(x.sms.account) && (str(x.sms.service) || str(x.sms.from))
    ? { account: x.sms.account, service: str(x.sms.service), from: str(x.sms.from), replies: x.sms.replies === true && /^\+\d{8,15}$/.test(str(x.sms.from) ?? '') } : null;
  return { at: str(x.at) ?? new Date(0).toISOString(), alerts: x.alerts !== false, texts: x.texts !== false, shifts, staff, sms };
}

/** Two states the same but for when the copy was made (so the state is only kept again when something changed). */
const sameState = (a, b) => {
  const plain = (s) => JSON.stringify({ ...s, copy: s.copy ? { ...s.copy, at: null } : null });
  return plain(a) === plain(b);
};

async function answer(io, url, init, seconds) {
  try {
    const res = await io.fetch(url, { ...init, signal: AbortSignal.timeout(seconds * 1000) });
    return { status: res.status, body: (await res.text()).slice(0, 65536) };
  } catch {
    return { status: 0, body: '' };
  }
}

/** Ask until it's fine, the way a member would (a fresh address each time, so Fastly can't answer from its cache). */
async function look(io, url, read, fine) {
  let saw = null;
  for (let i = 0; i < WATCH_LIMITS.tries; i++) {
    const r = await answer(io, `${url}?watch=${io.now().getTime()}${i}`, { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' } }, WATCH_LIMITS.timeout);
    saw = read(r);
    if (fine(saw)) return saw;
    if (i < WATCH_LIMITS.tries - 1) await io.sleep(WATCH_LIMITS.gap * 1000);
  }
  return saw;
}

/** One run: look, check in, decide, tell (texts and the issue), keep. Returns the exit code. */
export async function run(env, io) {
  const log = io.log;
  const site = String(env.SITE ?? '').trim().replace(/\/+$/, '');
  const secret = String(env.WATCH_SECRET ?? '');
  if (!/^https:\/\/[^/\s]+$/.test(site)) {
    log.error("Set the repository's Actions variable WATCH_SITE to the site's address (https://…): infra/README.md, step 14.");
    return 1;
  }
  if (secret.length < 32) {
    log.error("Add the repository's Actions secret WATCH_SECRET (the site's watch-secret in Secret Manager): infra/README.md, step 14.");
    return 1;
  }
  const key = env.TWILIO_KEY_SID && env.TWILIO_KEY_SECRET ? { sid: String(env.TWILIO_KEY_SID), secret: String(env.TWILIO_KEY_SECRET) } : null;
  const repo = String(env.GITHUB_REPOSITORY ?? '');
  const api = String(env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const server = String(env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/+$/, '');
  const gh = (path, init = {}) => answer(io, `${api}${path}`, {
    ...init, headers: { Authorization: `Bearer ${env.GITHUB_TOKEN ?? ''}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': UA, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  }, 20);
  const json = (r) => { try { return JSON.parse(r.body); } catch { return null; } };

  // what it kept last time (sealed: another secret, or nothing, starts afresh)
  let prev = freshState();
  const kept = io.read();
  if (kept) prev = readState(unseal(secret, kept));
  const before = prev;

  // look, the way members do
  const [apiSaw, webSaw] = await Promise.all([
    look(io, `${site}/api/health`, (r) => readHealth(r.status, r.body), (s) => s === 'ok' || s === 'check'),
    look(io, `${site}/healthz`, (r) => readWeb(r.status), (s) => s === 'ok'),
  ]);
  const saw = { api: apiSaw, web: webSaw };
  // nothing of ours answered: if GitHub's own API doesn't either, the trouble is GitHub's network, and this check doesn't count
  if (apiSaw === 'unreachable' && webSaw === 'down' && (await gh('/rate_limit')).status === 0) {
    log.info("GitHub's runner couldn't reach the internet, so this check doesn't count.");
    io.output('save', 'false');
    return 0;
  }

  // check in: tell the site what it saw (it pages through On call when it can), and get the rota back
  const report = watchReport(prev, saw, !!key, repo, String(env.GITHUB_RUN_ID ?? ''));
  const said = await answer(io, `${site}/api/watcher`, {
    method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify(report),
  }, WATCH_LIMITS.timeout);
  const copy = said.status === 200 ? cleanCopy(json(said)) : null;
  const state = { ...prev, copy: copy ?? prev.copy };
  for (const p of state.copy?.staff ?? []) { io.mask(p.mobile); io.mask(p.name); }
  log.info(`The API: ${apiSaw}. The website: ${webSaw}. Checked in: ${copy ? 'yes' : `no (${said.status || 'no answer'})`}.`);

  // someone on it? (an assignee, or a comment from someone on the repository)
  const now = io.now().toISOString();
  let ack = null;
  if (state.round?.issue && !state.round.ack) {
    const n = state.round.issue;
    const [i, c] = await Promise.all([gh(`/repos/${repo}/issues/${n}`), gh(`/repos/${repo}/issues/${n}/comments?per_page=100&since=${encodeURIComponent(state.round.since)}`)]);
    ack = ackFrom(json(i), Array.isArray(json(c)) ? json(c) : [], state.round.since, now);
  }
  // or a reply to its texts with the round's code (Twilio's record of the messages to the on-call number: the site may be
  // down, so they're read here); and whether its key can read them (a test run asks too)
  const sender = state.copy?.sms;
  const reading = !!(sender?.replies && sender.from && key);
  const waiting = !!(state.round && !state.round.ack && state.round.code);
  let nudge = [];
  if (reading && (waiting || env.TEST === 'true')) {
    const day = String(state.round?.since ?? now).slice(0, 10);
    const r = await answer(io, `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sender.account)}/Messages.json?To=${encodeURIComponent(sender.from)}&DateSent%3E=${day}&PageSize=100`, {
      headers: { Authorization: `Basic ${Buffer.from(`${key.sid}:${key.secret}`).toString('base64')}`, 'User-Agent': UA },
    }, 20);
    if (r.status === 200) {
      state.replies = true;
      if (waiting) {
        const said = textReplies(json(r)?.messages, state.round, state.copy);
        if (!ack && said.ack) {
          ack = said.ack;
          log.info("Someone on the team replied to the text to say they're on it.");
        }
        nudge = said.nudge;
      }
    } else if (r.status === 401 || r.status === 403) {
      state.replies = false;
      log.error(`Couldn't read the replies to its texts: Twilio said ${r.status}. Give its key List on Messages (infra/README.md, step 14).`);
    }
  }

  const step = watchStep(state, { now, saw, checkedIn: !!copy, canText: !!key, ack, code: String(randomInt(0, 10000)).padStart(4, '0'), nudge, cities: String(env.CITIES ?? '').includes(',') });
  const next = step.state;
  let failed = 0;

  // the issue first: its link goes in the texts
  for (const op of step.issue) {
    const r = next.round ?? next.last;
    if (op.op === 'open') {
      const made = await gh(`/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify({ title: op.title, body: op.body }) });
      const n = json(made)?.number;
      if (Number.isInteger(n) && next.round) {
        next.round.issue = n;
        // locked: only people on the repository can comment (and so say they're on it)
        await gh(`/repos/${repo}/issues/${n}/lock`, { method: 'PUT', body: JSON.stringify({}) });
        log.info(`Opened issue #${n}.`);
      } else log.error(`Couldn't open an issue (GitHub said ${made.status}).`);
      continue;
    }
    const n = r?.issue;
    if (!n) continue;
    if (op.op === 'reopen') await gh(`/repos/${repo}/issues/${n}`, { method: 'PATCH', body: JSON.stringify({ state: 'open' }) });
    await gh(`/repos/${repo}/issues/${n}/comments`, { method: 'POST', body: JSON.stringify({ body: op.body }) });
    if (op.op === 'close') await gh(`/repos/${repo}/issues/${n}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
  }

  // the texts
  const number = (next.round ?? next.last)?.issue;
  const link = number ? `${server}/${repo}/issues/${number}` : `${server}/${repo}/issues`;
  const send = async (to, body) => {
    const sms = next.copy?.sms;
    if (!sms || !key) return { ok: false, said: 'no sender or key' };
    const form = new URLSearchParams({ To: to, Body: body });
    if (sms.service) form.set('MessagingServiceSid', sms.service);
    else form.set('From', sms.from ?? '');
    const r = await answer(io, `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sms.account)}/Messages.json`, {
      method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${key.sid}:${key.secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, body: form.toString(),
    }, 20);
    const code = json(r)?.code;
    return r.status >= 200 && r.status < 300 ? { ok: true } : { ok: false, said: `Twilio said ${r.status || 'nothing'}${Number.isInteger(code) ? ` (error ${code})` : ''}` };
  };
  for (const t of step.texts) {
    const r = await send(t.mobile, t.body.replace(ISSUE_LINK, link));
    const who = t.level === 1 ? 'the person on call' : t.level === 2 ? 'the backup' : t.level ? 'someone on the team' : 'someone who was texted';
    if (r.ok) log.info(`Texted ${who} (${t.kind}).`);
    else {
      failed++;
      log.error(`Couldn't text ${who}: ${r.said}.`);
      if (number) await gh(`/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: WATCH_ISSUE.stamp(now, WATCH_ISSUE.failed(who, r.said)) }) });
    }
  }

  // a test text, asked for by hand
  if (env.TEST === 'true') {
    const why = cantText(next.copy, !!key);
    const { primary } = onCallAt(next.copy, io.now().getTime());
    if (why) { log.error(`No test text: ${why}.`); failed++; }
    else if (!primary) { log.error("No test text: nobody's on call right now. Add yourself to the rota in Admin → On call, then run it again."); failed++; }
    else {
      const r = await send(primary.mobile, WATCH_TEXTS.test);
      if (r.ok) log.info('Sent a test text to the person on call.');
      else { log.error(`The test text didn't go: ${r.said}.`); failed++; }
    }
  }

  // keep it, only when something changed
  const changed = !sameState(before, next);
  if (changed) io.write(seal(secret, next));
  io.output('save', changed ? 'true' : 'false');
  io.summary(`Checked ${site}: the API ${apiSaw}, the website ${webSaw}; ${copy ? 'checked in' : 'couldn\'t check in'}; ${next.round ? `down since ${next.round.since}` : 'nothing to do'}.`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const statePath = env.STATE || '.watch/state';
  const io = {
    fetch: (url, init) => fetch(url, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
    read: () => { try { return readFileSync(statePath, 'utf8'); } catch { return null; } },
    write: (text) => { mkdirSync(dirname(statePath), { recursive: true }); writeFileSync(statePath, text); },
    mask: (value) => { if (value) process.stdout.write(`::add-mask::${String(value).replace(/[\r\n]/g, ' ')}\n`); },
    output: (k, v) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`); },
    summary: (line) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); },
    log: { info: (m) => console.log(m), error: (m) => console.error(m) },
  };
  process.exit(await run(env, io));
}
