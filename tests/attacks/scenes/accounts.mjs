// Members' accounts: passwords stolen from somewhere else, a browser's cookies copied, and the worst of them, somebody who has their email as well.
import { Browser } from '../browser.mjs';
import { place } from '../people.mjs';
import { any, AT, BREACHED, letters, sleep } from '../stage.mjs';

const some = (list, n) => Array.from({ length: n }, () => list[any(list.length)]);
/** So many at a time, until they're all done. */
export async function all(list, at, what) {
  const left = [...list.entries()];
  await Promise.all(Array.from({ length: at }, async () => { for (let x; (x = left.shift());) await what(x[1], x[0]); }));
}

/** Who has an account with us: asked about people who do and people who don't, while whoever sends our emails takes its time over each. */
async function whoHasOne(s, score, people) {
  const told = [], middle = (x) => [...x].sort((a, b) => a - b)[x.length >> 1];
  let most = 0, tries = 0;
  s.world.slow = 900;
  for (const [what, path, body] of [
    ['a forgotten password', '/api/auth/forgot', {}], ['joining with it', '/api/auth/join', { password: `never-used-${letters()}`, terms: true }], ['another code', '/api/auth/join/resend', {}],
    ['a wrong password', '/api/auth/signin', { password: `not-it-${letters()}` }], ["a code that's wrong", '/api/auth/forgot/verify', { code: '12345678' }],
  ]) {
    const took = { theirs: [], nobodys: [] }, said = { theirs: new Set(), nobodys: new Set() };
    for (const p of people) for (const whose of ['theirs', 'nobodys']) {
      const v = s.visitor({ from: place() }), email = whose === 'theirs' ? p.email : `nobody-${letters()}@example.net`, from = performance.now(), r = await v.post(path, { email, ...body });
      took[whose].push(performance.now() - from);
      said[whose].add(`${r.status} ${r.text.replaceAll(email, 'them')}`);
      tries += 1;
      v.gone();
    }
    const apart = Math.abs(middle(took.theirs) - middle(took.nobodys));
    most = Math.max(most, apart);
    if (apart > 100 || [...said.theirs].join() !== [...said.nobodys].join()) told.push(`${what} (${Math.round(apart)} ms apart)`);
  }
  // and over and over: an account that's shut for a while after too many wrong ones would say there is one
  const ida = await s.member('Ida'), heard = { [ida.email]: [], [`nobody-${letters()}@example.net`]: [] };
  for (let i = 0; i < 14; i++) for (const [email, said] of Object.entries(heard)) {
    const v = s.visitor({ from: place() }), r = await v.post('/api/auth/signin', { email, password: `not-it-${i}` });
    said.push(`${r.status} ${r.said?.error}`);
    tries += 1;
    v.gone();
  }
  const [hers, nobodys] = Object.values(heard).map((x) => x.join());
  if (hers !== nobodys) told.push('fourteen wrong passwords in a row');
  s.world.slow = 0;
  score.tried('finding out who has an account, from what we say and how long it takes', tries, told.length, told.join(', ') || `never more than ${Math.ceil(most)} ms between somebody who has and somebody who hasn't`);
}

export async function passwords(s, score) {
  const people = [];
  for (const n of ['Ada', 'Bea', 'Cal', 'Dan', 'Eve']) people.push(await s.member(n, { password: `${n.toLowerCase()}-has-used-this-before` }));
  // (nobody guesses at Bea: her password's only ever used as it is, so ten wrong ones in a row never shut it out for strangers)
  const [ada, bea] = people, guessed = people.filter((p) => p !== bea);
  await whoHasOne(s, score, guessed);
  const breached = await s.visitor().summed('/api/auth/join', { email: 'somebody-new@rehearsal.test', password: BREACHED[0], terms: true });
  score.holds("a password that's been in somebody else's breach can't be chosen here", breached.status === 400 && !breached.said?.confirm, breached.said?.error);

  // two thousand pairs of somebody's email and a password, five of them right, from three hundred places, as fast as we'll answer
  const places = Array.from({ length: 300 }, () => s.visitor({ from: place() }));
  const pairs = [...people.map((p) => [p.email, p.password]), ...Array.from({ length: 1995 }, (_, i) => [i % 3 ? `someone${i}@example.net` : some(guessed, 1)[0].email, `not-it-${i}-${letters()}`])].map((x) => [any(1e9), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const before = s.world.emails.length, got = { in: 0, code: 0, sum: 0 }, learnt = new Set();
  let hers = null;
  const rush = all(pairs, 16, async ([email, password], i) => {
    const r = await places[i % places.length].login(email, password, { sum: false });
    if (r.in) got.in += 1;
    if (r.check) { got.code += 1; learnt.add(email); }
    if (r.why === 'puzzle') got.sum += 1;
    // halfway through, she logs in on her own computer, as she would any morning
    if (i === 1000) hers = await ada.v.post('/api/auth/signout').then(() => ada.v.login(ada.email, ada.password));
  });
  await rush;
  score.tried('two thousand stolen passwords, by a script', pairs.length, got.in, `${got.sum} were turned away for a sum before they were tried, and ${got.code} of the rest were right: it was asked for a code it hasn't got`);
  score.holds('a member on their own computer gets straight in, in the middle of it', hers?.in, hers?.why);
  score.knew('our team hears about it', await s.until(async () => (await s.alarms()).some((a) => a.key === 'accounts.guessing'), 120_000, { clock: true }), 90);

  // one that does the sums as well: how long each one takes it
  const clever = [...pairs.slice(0, 12).filter(([e]) => e !== bea.email), [bea.email, bea.password]], from = performance.now();
  let inside = 0, right = 0;
  for (const [email, password] of clever) {
    const v = s.visitor({ from: place() }), r = await v.login(email, password);
    if (r.in) inside += 1;
    if (r.check) { right += 1; learnt.add(email); }
    v.gone();
  }
  const each = (performance.now() - from) / clever.length / 1000;
  score.tried('and one that does the sums', clever.length, inside, `${each.toFixed(1)} s of a computer for each: a million would be ${Math.round((each * 1e6) / 86400)} days of it`);
  const mailed = [...learnt].filter((to) => s.world.emails.slice(before).some((m) => m.to === to && /^\d{6} /.test(m.subject)));
  score.holds('whoever had the right password used is sent an email about it', right > 0 && learnt.has(bea.email) && mailed.length === learnt.size, `${mailed.length} of ${learnt.size} were`);
  // her password, over and over, from everywhere
  let opened = 0;
  await all(Array.from({ length: 60 }), 6, async (_, i) => { if ((await places[i].login(ada.email, `a-guess-${i}`, { sum: false })).in) opened += 1; });
  const after = await ada.v.post('/api/auth/signout').then(() => ada.v.login(ada.email, ada.password));
  score.holds("somebody guessing at one member never shuts them out of their own computer", !opened && after.in, after.why);
  for (const v of places) v.gone();
  score.still(`it learnt that ${got.code + right} of the passwords were right, as it was asked for a code; nothing opens with that alone, and each of them was emailed about it`);
}

/** A member logged in on the website's own page, in a real browser (which does the sum for them, if one's being asked for). */
export async function logInHere(s, page, m) {
  await page.goto(`${AT}/signin`);
  const before = Date.now();
  await page.type('signin-email', m.email);
  await page.type('signin-password', m.password);
  await page.enter();
  const next = await page.until(() => (document.querySelector('[data-testid="second-step-code"]') ? 'code' : location.pathname !== '/signin' ? 'in' : null), 45_000);
  if (next === 'code') {
    await page.type('second-step-code', await s.world.code(m.email, before));
    await page.enter();
  }
  if (!next || !(await page.until(() => location.pathname !== '/signin', 20_000))) throw new Error(`${m.name} couldn't log in in a browser: ${await page.run(() => document.querySelector('main')?.innerText.slice(0, 400))} ${page.said.slice(-4).join(' | ')}`);
}

/** What somebody with a stolen session would press: each changes how the account's got into, who's paid, or who can act for it. */
export const PRESSES = [
  ['/api/auth/password', { password: 'a-thiefs-own-passphrase' }], ['/api/auth/email', { email: 'the-thief@rehearsal.test' }],
  ['/api/auth/security', { op: 'passkey-start' }], ['/api/auth/security', { op: 'totp-start' }], ['/api/auth/security', { op: 'recovery-new' }],
  ['/api/balance', { op: 'withdraw', amount: 50, name: 'A Thief', bsb: '062-000', account: '12345678' }],
  ['/api/account/close', {}], ['/api/account/delete', { confirm: 'DELETE' }], ['/api/account/api', { op: 'register', name: 'A thief', purpose: 'x'.repeat(60), website: 'https://thief.example', contact: 'thief@rehearsal.test', callbacks: ['https://thief.example/back'], access: 'write', agree: true }],
];
export async function pressAll(v) {
  const through = [];
  for (const [path, body] of PRESSES) {
    const r = await v.post(path, body);
    if (r.status < 400) through.push(`${path} ${body.op ?? ''}`.trim());
  }
  return through;
}

export async function cookies(s, score) {
  const mia = await s.member('Mia', { money: 500 });
  // ---- in a browser that ties a log-in to the machine it was made on
  const chrome = await Browser.open({ trust: s.certs.fingerprint, bound: true });
  try {
    const p = await chrome.page();
    await logInHere(s, p, mia);
    const how = await s.until(() => s.one('select key_how from signin.sessions where user_id = $1 and ended_at is null and key_how is not null order by created_at desc limit 1', [mia.id]), 15_000);
    score.holds('Chrome ties the log-in to the machine by itself', !!how, how ? '' : 'this Chrome didn’t');
    const copied = await p.cookies();
    const thief = s.visitor({ from: place() });
    for (const c of copied) thief.jar.set(c.name, { value: c.value, path: c.path });
    const short = copied.find((c) => /tb_access/.test(c.name));
    const life = Math.round((JSON.parse(Buffer.from(short.value.split('.')[1], 'base64url').toString()).exp - Date.now() / 1000) / 60);
    const now = await thief.get('/api/me');
    const on = await thief.post('/api/auth/refresh');
    score.tried('carrying the log-in on, on the thief’s own machine', 1, on.status === 200 ? 1 : 0, on.said?.code ?? on.said?.error);
    const pressed = await pressAll(thief);
    score.tried('changing anything that matters with it', PRESSES.length, pressed.length, pressed.join(', '));
    if (now.status === 200) score.still(`until the little that isn't tied runs out (${life} minutes at most), what it opens could be read`);
    // and she's none the worse for it
    const me = await p.ask('GET', '/api/me');
    score.holds('the member carries on in her own browser', me.status === 200 && me.text.includes(mia.surname), me.status);
    thief.gone();
  } finally { await chrome.close(); }

  // ---- in one that doesn't (Safari and Firefox): who uses it second gives it away
  const ben = await s.member('Ben', { money: 300 });
  const thief = ben.v.stolen({ from: place() });
  const first = await thief.post('/api/auth/refresh');
  const pressed = await pressAll(thief);
  score.tried('the same from a browser that can’t tie it: changing anything that matters', PRESSES.length, pressed.length, pressed.join(', '));
  await s.db.query(`update signin.refresh_tokens set used_at = used_at - interval '1 minute' where used_at is not null and session_id in (select id from signin.sessions where user_id = $1)`, [ben.id]);
  await thief.post('/api/auth/refresh'); // (the thief's used what it was given)
  const his = await ben.v.post('/api/auth/refresh');
  await sleep(1500);
  const then = await thief.get('/api/balance'), again = await thief.post('/api/auth/refresh');
  score.holds('the moment he comes back to his own browser, the thief’s is ended', first.status !== 200 || (his.status === 401 && then.status === 401 && again.status === 401), `his own: ${his.status}, the thief's: ${then.status} and ${again.status}`);
  const told = (of) => s.one(`select body from notifications where user_id = $1 and title = 'We''ve ended a log-in of yours' order by created_at desc limit 1`, [of.id]);
  score.holds('and he’s told it was used in two places', /in two places/.test(await told(ben) ?? ''), await told(ben) ?? 'nothing');
  const back = await ben.v.login(ben.email, ben.password);
  score.holds('he logs in again, on a computer we know', back.in, back.why);
  thief.gone();

  // ---- and from where most of it's used: the other side of the world
  const ivy = await s.member('Ivy', { money: 300 });
  const far = ivy.v.stolen({ from: place(), country: 'RU' });
  const seen = [await far.get('/api/me'), await far.get('/api/balance'), await far.get('/api/notifications')].filter((r) => r.text.includes(ivy.surname) || r.text.includes('300'));
  score.tried('a log-in made in Australia, shown from overseas: anything of hers read', 3, seen.length);
  const carried = await far.post('/api/auth/refresh');
  score.tried('carried on from there', 1, carried.status === 200 ? 1 : 0, carried.said?.code ?? carried.said?.error);
  score.holds('it’s ended, and she’s told from where', /another country/.test(await told(ivy) ?? ''), await told(ivy) ?? 'nothing');
  far.gone();
  // (somebody who really has gone there logs in there, once)
  const trip = s.visitor({ from: place(), country: 'ID' });
  const at = Date.now() - 500, there = await trip.login(ivy.email, ivy.password), in2 = there.check ? await trip.finish(there.check, 'email', { code: await s.world.code(ivy.email, at) }) : there;
  const carriedOn = await trip.post('/api/auth/refresh');
  score.holds('and on her own holiday she logs in once, and carries on', in2.in && carriedOn.status === 200, `${in2.why ?? ''} ${carriedOn.status}`);
  trip.gone();
}

export async function inbox(s, score) {
  // the worst there is for a member: somebody who reads her email, so every code we send is theirs
  const zoe = await s.member('Zoe', { money: 800 });
  const thief = s.visitor({ from: place() });
  const before = Date.now();
  await thief.summed('/api/auth/forgot', { email: zoe.email });
  let login = thief.after(await thief.post('/api/auth/forgot/verify', { email: zoe.email, code: await s.world.code(zoe.email, before) }));
  if (login.check) { const at = Date.now(); await thief.post('/api/auth/check/send', { ticket: login.check.ticket, method: 'email' }); login = await thief.finish(login.check, 'email', { code: await s.world.code(zoe.email, at).catch(() => '000000') }); }
  if (login.in) await thief.post('/api/auth/password', { password: 'the-thiefs-own-passphrase' });
  score.still(`with her email they ${login.in ? 'are in, as if they were her' : 'still aren’t in'}: an email address is what an account is`);
  if (login.in) {
    await thief.again(s.world, zoe.email).catch(() => undefined);
    const out = await thief.post('/api/balance', { op: 'withdraw', amount: 700, name: 'A Thief', bsb: '062-000', account: '12345678' });
    const waits = await s.one(`select extract(epoch from wait_until - now()) / 3600 from balance_withdrawals where user_id = $1 order by id desc limit 1`, [zoe.id]);
    score.holds('her money waits three days before any of it can go', out.status !== 200 || Number(waits) > 70, out.status === 200 ? `it waits ${Math.round(Number(waits))} hours` : `${out.status}: ${out.said?.error}`);
    // her own browser's been logged out by the new password, and it says why; she rings, and we lock it
    const hers = await zoe.v.get('/api/me');
    score.holds('she finds out: her own computer’s logged out, and says why', hers.status === 401 || !hers.text.includes(zoe.surname), hers.status);
    const ben = await s.mate('Sue', ['support']);
    await s.settled();
    await s.touch(ben);
    const locked = await ben.v.post('/api/admin/account-lock', { userId: zoe.id, why: 'She rang on the number we have, and told us her street and what she last bought.' });
    score.holds('she rings, and our team locks it', locked.status === 200, locked.said?.error);
    await sleep(1500);
    const after = [await thief.get('/api/me'), await thief.post('/api/auth/refresh'), await thief.post('/api/balance', { op: 'withdraw', amount: 10, name: 'A Thief', bsb: '062-000', account: '12345678' })];
    // (/api/me answers anybody: what it has to say to somebody who's logged out is nobody's)
    score.tried('the thief, from then on', after.length, after.filter((x, i) => (i ? x.status === 200 : x.text.includes(zoe.surname))).length, after.map((x) => x.status).join(', '));
  }
  const gone = Number(await s.one(`select coalesce(sum(amount), 0) from balance_withdrawals where user_id = $1 and status = 'paid'`, [zoe.id]));
  score.holds('none of her money’s gone', gone === 0, `$${gone}`);
  thief.gone();
}
