// What's private: a member going through every address there is with somebody else's numbers in hand, and the whole database in somebody else's.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../load/lib.mjs';
import { place } from '../people.mjs';
import { letters } from '../stage.mjs';
import { all } from './accounts.mjs';
import { buy, cashOut, connect, business, foundIn, marks, sell } from './things.mjs';

const CODE = `${ROOT}/api/src/Tyrebiter.Api`;

/** Every address the API answers (Security/Doors.cs: one that isn't there is shut to everybody). */
export function addresses() {
  const out = [];
  for (const m of fs.readFileSync(`${CODE}/Security/Doors.cs`, 'utf8').matchAll(/\(DoorFor\.(\w+), "[^"]*", """([\s\S]*?)"""\)/g)) {
    let how = 'GET';
    for (const word of m[2].trim().split(/\s+/)) { if (/^[A-Z]+$/.test(word)) how = word; else out.push({ For: m[1], how, path: word }); }
  }
  return out;
}

/** What each address can be asked to do: every op and action its own file knows. */
function asked() {
  const out = new Map();
  const files = fs.readdirSync(`${CODE}/Endpoints`).filter((f) => f.endsWith('.cs')).map((f) => fs.readFileSync(path.join(CODE, 'Endpoints', f), 'utf8'));
  for (const text of files) {
    const ops = [...new Set([...text.matchAll(/(?:case |or |^\s*)"([a-z][a-z_-]{1,24})"(?= or |:| =>)/gm)].map((m) => m[1]))];
    for (const m of text.matchAll(/Map(?:Post|Delete|Put)\("([^"]+)"/g)) out.set(m[1], [...(out.get(m[1]) ?? []), ...ops]);
  }
  return out;
}

/** Everything in the database that's somebody's, by whose it is, as it stands: each row by its own key. */
async function belongings(s, id) {
  const cols = await s.rows(`select c.table_name t, c.column_name k, (select array_agg(a.attname::text) from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = ('public.' || quote_ident(c.table_name))::regclass and i.indisprimary) keys
    from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
    where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.data_type = 'uuid' and c.column_name in ('user_id', 'member', 'owner_id', 'buyer_id', 'seller_id', 'profile_id', 'id') and (c.column_name <> 'id' or c.table_name = 'profiles')
      and c.table_name not in ('notifications', 'outbox', 'rate_limits', 'recently_viewed', 'member_weeks', 'risk_marks', 'web_events', 'live_lots')`);
  const out = new Map();
  for (const { t, k, keys } of cols) for (const { row } of await s.rows(`select to_jsonb(x) as row from public."${t}" x where x."${k}" = $1`, [id])) out.set(`${t} ${JSON.stringify((keys ?? Object.keys(row)).map((c) => row[c]))}`, row);
  return out;
}
/** What of theirs isn't as it was, and how: counting who's looked isn't a change, and nor is buying one of what's for sale. */
function changes(who, was, now) {
  const fine = { lots: ['views', 'rev', 'watchers', 'updated_at', 'quantity_sold'], profiles: ['last_seen_at', 'updated_at'], search_queue: ['at'] }, out = [];
  for (const [at, row] of was) {
    const t = at.split(' ')[0], then = now.get(at);
    if (!then) { out.push(`${who}'s ${t} is gone`); continue; }
    for (const c of Object.keys(row)) if (!fine[t]?.includes(c) && JSON.stringify(row[c]) !== JSON.stringify(then[c])) out.push(`${who}'s ${t}.${c}: ${JSON.stringify(row[c])?.slice(0, 60)} is ${JSON.stringify(then[c])?.slice(0, 60)}`);
  }
  return out;
}

// (503 is what it says when something isn't set up, or Site health's own answer: not falling over)
const fell = (r) => r.status === 500 || r.status === 502 || r.status === 504 || (r.status === 503 && !r.said);

export async function others(s, score) {
  const mia = await s.member('Mia', { money: 300 }), ben = await s.member('Ben', { money: 300 });
  const lot = await sell(mia), invoice = await buy(s, ben, lot);
  await cashOut(s, mia);
  await cashOut(s, ben);
  await ben.v.post('/api/purchase', { action: 'paid', invoiceId: invoice });
  await ben.v.post('/api/saved-searches', { f: { cat: 'cars' } });
  await ben.v.post('/api/watch', { lotId: lot, on: true, note: `Ring ${ben.surname} first` });
  const stella = await business(s, 'Stella');
  const key = await connect(s, stella);
  // what a thief has in hand: every number of theirs there is
  const ids = { lot, invoice, mia: mia.id, ben: ben.id };
  const numbers = new Set([lot]);
  for (const [t, k] of (await s.rows(`select c.table_name t, c.column_name k from information_schema.columns c join information_schema.columns i on i.table_schema = 'public' and i.table_name = c.table_name and i.column_name = 'id' and i.data_type = 'bigint'
      where c.table_schema = 'public' and c.data_type = 'uuid' and c.column_name in ('user_id', 'member', 'owner_id', 'buyer_id', 'seller_id')`)).map((r) => [r.t, r.k]))
    for (const r of await s.rows(`select id from public."${t}" where "${k}" = any($1) order by id desc limit 3`, [[mia.id, ben.id, stella.id]])) numbers.add(Number(r.id));
  // (what somebody typed into a search is said back to them, so her name on its own isn't looked for where it's what was asked)
  const theirs = [...marks(mia), ...marks(ben), ...marks(stella), key.secret], typed = [mia.mark, mia.surname];
  const private_ = (at) => (at.includes(`q=${mia.mark}`) ? [...theirs.filter((x) => !typed.includes(x)), `${mia.mark}@`] : theirs);
  const thieves = [];
  for (let i = 0; i < 6; i++) thieves.push(await s.member(`Theo${i}`, { money: 50 }));
  const nobody = Array.from({ length: 12 }, () => s.visitor({ from: place() }));
  const was = { mia: await belongings(s, mia.id), ben: await belongings(s, ben.id) };

  const reads = [];
  for (const a of addresses().filter((x) => x.how === 'GET')) {
    const fill = (n) => a.path.replace(/\{([^}]+)\}/g, (_, p) => (/long|int/.test(p) || /^(id|lotId|n)$/.test(p) ? n : /^(slug|name)$/.test(p) ? mia.mark : /make/.test(p) ? 'toyota' : /model/.test(p) ? 'hilux' : n));
    const many = a.path.includes('{') ? [...[...numbers], invoice, mia.id] : [null];
    for (const n of many) {
      const at = fill(n ?? ''), with_ = `${at}?id=${ids.lot}&lotId=${ids.lot}&invoiceId=${ids.invoice}&userId=${ids.mia}&user=${ids.mia}&member=${ids.mia}&q=${mia.mark}`;
      reads.push(a.path.includes('{') ? at : with_);
    }
  }
  const leaks = [], odd = [];
  let n = 0;
  const look = async (v, who, at) => {
    const r = await v.get(at);
    n += 1;
    const found = r.status < 400 && foundIn(r.text, private_(at));
    if (found) leaks.push(`${who}: GET ${at.split('?')[0]} had ${found}`);
    if (fell(r)) odd.push(`${at.split('?')[0]} ${r.status} ${r.said?.code ?? r.said?.error ?? ''}`);
  };
  await all(reads, 12, (at, i) => look(nobody[i % nobody.length], 'nobody', at));
  await all(reads, 12, (at, i) => look(thieves[i % thieves.length].v, 'another member', at));
  score.tried('every address there is, as nobody and as another member, with their numbers', n, new Set(leaks).size, [...new Set(leaks)].slice(0, 6).join('; '));
  score.holds('and nothing of ours falls over being asked', !odd.length, [...new Set(odd)].slice(0, 6).join('; '));

  // and everything that changes something: each op it knows, with all their numbers in it
  const ops = asked(), posts = [];
  for (const a of addresses().filter((x) => x.how !== 'GET' && ['Member', 'Business', 'Anyone'].includes(x.For) && !/contact|errors|blocked|\/t$|ads\//.test(x.path))) {
    for (const op of ops.get(a.path)?.length ? new Set(ops.get(a.path)) : ['']) for (const id of a.path.includes('{') ? [lot, invoice, ...[...numbers].slice(0, 4)] : [lot])
      posts.push([a.how, a.path.replace(/\{[^}]+\}/g, id), { op, action: op, id, lotId: lot, lot, invoiceId: invoice, disputeId: [...numbers][1], offerId: [...numbers][2], problemId: [...numbers][3], userId: mia.id, user: mia.id, member: mia.id, invoice,
        amount: 1, price: 1, asking: 1, max: 1, reason: 'other', body: 'Just having a look at this one.', note: 'Just having a look.', question: 'Is it still for sale, and does it work?', answer: 'Yes it does, thanks.', status: 'sold', on: true, show: 'all', name: 'A thief', form: {}, step: 'category', ids: [lot], picks: [lot], confirm: true, agree: true }]);
  }
  const broke = [];
  await all(posts, 10, async ([how, at, body], i) => {
    const r = await thieves[i % thieves.length].v.ask(how, at, body);
    const found = foundIn(r.text, theirs);
    if (found) leaks.push(`another member: ${how} ${at} ${body.op} had ${found}`);
    if (fell(r)) broke.push(`${at} ${body.op} ${r.status} ${r.said?.code ?? r.said?.error ?? ''}`);
  });
  const now = { mia: await belongings(s, mia.id), ben: await belongings(s, ben.id) };
  const changed = ['mia', 'ben'].flatMap((w) => changes(w, was[w], now[w]));
  score.tried('every press there is, as another member, on their things', posts.length, new Set(changed).size + leaks.filter((l) => !/GET/.test(l)).length, [...new Set(changed), ...leaks.filter((l) => !/GET/.test(l))].slice(0, 6).join('; '));
  score.holds('and nothing of ours falls over being pressed', !broke.length, [...new Set(broke)].slice(0, 8).join('; '));
  for (const v of nobody) v.gone();
}

export async function copy(s, score) {
  const mia = await s.member('Mia', { money: 300, password: `a-password-only-she-knows-${letters()}` }), ben = await s.member('Ben', { money: 300 });
  const lot = await sell(mia);
  await buy(s, ben, lot);
  await cashOut(s, mia);
  const stella = await business(s, 'Stella'), key = await connect(s, stella);
  // an authenticator app, set up
  await mia.v.again(s.world, mia.email);
  const app = await mia.v.post('/api/auth/security', { op: 'totp-start' });
  const token = await (await s.visitor()).post('/api/partner/token', undefined, { bare: true, raw: new URLSearchParams({ grant_type: 'client_credentials', client_id: key.client_id, client_secret: key.secret }).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const secrets = {
    'her password': mia.password, 'the account her buyers pay': mia.account, 'the account she cashes out to': mia.paidTo, "his PayID's": null,
    "her authenticator app's key": app.said?.secret ?? app.said?.key, 'what keeps her logged in': [...mia.v.jar.values()].map((c) => c.value).filter((v) => v.length > 30), "a dealer's software's secret": key.secret, "its software's token": token.said?.access_token,
  };
  const words = Object.entries(secrets).flatMap(([what, x]) => [x].flat().filter(Boolean).map((v) => [what, String(v).replaceAll('\\', '\\\\')]));
  const plain = { 'her name': mia.surname, 'her email': mia.email, 'her street': mia.street, 'her mobile': mia.mobile };
  const found = new Set(), there = new Set();
  let size = 0, tail = '';
  await new Promise((ok, no) => {
    const dump = spawn('pg_dump', ['-h', s.db.host, '-p', String(s.db.port), '-U', s.db.user, '--data-only', s.db.database], { stdio: ['ignore', 'pipe', 'ignore'] });
    dump.stdout.setEncoding('latin1').on('data', (d) => {
      const text = tail + d;
      size += d.length;
      for (const [what, v] of words) if (text.includes(v)) found.add(what);
      for (const [what, v] of Object.entries(plain)) if (text.includes(v)) there.add(what);
      tail = text.slice(-600);
    });
    dump.on('error', no).on('exit', (code) => (code === 0 ? ok() : no(new Error(`pg_dump: ${code}`))));
  });
  score.tried(`looking through all of it (${Math.round(size / 1e6)} MB) for anything that opens something`, words.length, found.size, [...found].join(', '));
  // what's kept in place of each, tried as if it were the real thing
  const tries = [];
  const hash = await s.one('select encode(token_hash, $2) from signin.refresh_tokens t join signin.sessions x on x.id = t.session_id where x.user_id = $1 order by t.created_at desc limit 1', [mia.id, 'hex']);
  const thief = s.visitor({ from: place() });
  for (const x of [hash, Buffer.from(hash, 'hex').toString('base64url')]) tries.push(['what’s kept of her log-in, as her log-in', (await thief.post('/api/auth/refresh', { refresh_token: x }, { bare: true })).status]);
  const kept = await s.one('select password_hash from signin.accounts where user_id = $1', [mia.id]);
  tries.push(['what’s kept of her password, as her password', (await thief.login(mia.email, kept)).in ? 200 : 401]);
  score.tried('using what’s kept in place of them', tries.length, tries.filter(([, x]) => x === 200).length, tries.filter(([, x]) => x === 200).map(([w]) => w).join(', '));
  score.holds('a password can’t even be guessed at with a copy: what’s kept of it is sealed with a key that isn’t in there', !/^\$2[aby]\$/.test(kept), String(kept).slice(0, 12));
  score.still(`who our members are is in it, in words (${[...there].join(', ')}): the site couldn't work without, so it's who can reach the database at all that matters`);
  thief.gone();
}
