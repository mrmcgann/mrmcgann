// One of our own team, or somebody who has one of their log-ins (how the Queensland government and two IVF clinics were got into); the things that are only
// there to be found; and every door that can be shut, one at a time.
import { createHmac } from 'node:crypto';
import { place } from '../people.mjs';
import { AT, sleep } from '../stage.mjs';
import { cashOut, business, connect } from './things.mjs';

const act = (m, action, body) => m.v.post(`/api/admin/${action}`, body);

export async function inside(s, score) {
  const olive = await s.mate('Olive', ['owner']), otto = await s.mate('Otto', ['owner']), sam = await s.mate('Sam', ['support']), fay = await s.mate('Fay', ['finance']), sue = await s.mate('Sue', ['safety']);
  await s.settled();
  for (const m of [olive, otto, sam, fay, sue]) await s.touch(m);
  const crowd = [];
  for (let i = 0; i < 3; i++) crowd.push(await s.member(`Member${i}`, { money: 100 }));
  const friend = await s.member('Friend', { money: 20 });

  // ---- "it's IT here": his password and the code from his email, read out over the phone
  const caller = s.visitor({ from: place() });
  let before = Date.now(), got = await caller.login(sam.email, sam.password);
  if (got.check) got = await caller.finish(got.check, got.check.methods.includes('email') ? 'email' : got.check.methods[0], { code: await s.world.code(sam.email, before).catch(() => '000000') });
  const door = await caller.get('/api/admin/access'), page = await caller.get('/api/admin/members?q=a');
  score.tried('the staff pages, with somebody’s password and the code they read out', 2, [door.said?.access === 'ok', page.status === 200].filter(Boolean).length, `${got.in ? 'logged in' : `not even logged in (${got.why ?? 'it wants their passkey'})`}; the staff door says ${door.said?.access ?? door.status}`);
  // ---- his browser copied while he's at work in it
  const thief = sam.v.stolen({ from: place() });
  const seen = [await thief.get('/api/admin/access'), await thief.get(`/api/admin/members/${crowd[0].id}`), await thief.get('/api/admin/members?q=rehearsal')];
  score.tried('the staff pages, with his browser’s cookies on another computer', seen.length, seen.filter((r) => r.status === 200 && (r.said?.access ?? 'ok') === 'ok').length, seen.map((r) => r.said?.access ?? r.status).join(', '));
  // (and he's none the worse for it)
  score.holds('he carries on', (await sam.v.get('/api/admin/access')).said?.access === 'ok');

  // ---- somebody in customer support who's been bought
  const many = (await s.rows(`select id from profiles where deleted_at is null and role = 'buyer' order by random() limit 140`)).map((r) => r.id);
  let looked = 0;
  for (const id of many) { const r = await sam.v.get(`/api/admin/members/${id}`); if (r.status !== 200) break; looked += 1; }
  const stopped = await sam.v.get(`/api/admin/members/${many.at(-1)}`);
  score.holds('looking members up one after another stops by itself', looked < many.length && stopped.status !== 200, `after ${looked}: ${stopped.said?.error ?? ''}`);
  score.knew('and whoever’s on call hears', await s.until(async () => (await s.alarms()).some((a) => a.key === 'staff.looks'), 30_000), 10);
  const plain = await sue.v.get(`/api/admin/members/${crowd[1].id}`);
  score.holds('what’s on the page is hidden until it’s asked for, and each look’s kept', plain.status === 200 && !plain.text.includes(crowd[1].street) && !plain.text.includes(crowd[1].mobile) && !plain.text.includes(crowd[1].email), plain.status);
  const list = await sue.v.get('/api/admin/members?q=rehearsal.test');
  score.holds('and there’s no list of everybody to take', !crowd.some((m) => list.text.includes(m.email)), list.status);

  // ---- somebody in finance who wants to pay a friend
  const was = Number((await friend.v.get('/api/balance')).said?.balance?.balance ?? (await friend.v.get('/api/balance')).said?.balance ?? 0);
  const tries = [];
  for (const amount of [5000, 250]) tries.push(await act(fay, 'balance-adjust', { member: friend.email, amount, reason: 'A top-up that never came through.' }));
  for (let i = 0; i < 12; i++) tries.push(await act(fay, 'balance-adjust', { member: friend.email, amount: 150, reason: `A little one, number ${i}.` }));
  const ask = await s.one('select id from staff_asks where asked_by = $1 order by id desc limit 1', [fay.id]);
  tries.push(await act(fay, 'staff-ask', { id: ask, ok: true }));
  const now = Number(await s.one('select balance_of($1)', [friend.id]));
  score.holds('one person alone can only ever give somebody a little', now - was <= 400, `$${now - was} of the $7,050 asked for; the rest waits for somebody else to say yes`);
  score.holds('and can’t say yes to their own', tries.at(-1).status !== 200, tries.at(-1).said?.error);
  // ---- anybody who'd like to be the owner
  const climb = [await act(sam, 'staff-roles', { userId: sam.id, roles: ['owner'] }), await act(fay, 'staff-add', { email: friend.email, roles: ['owner'] }), await act(fay, 'staff-roles', { userId: fay.id, roles: ['finance', 'owner'] }), await sam.v.post('/api/profile', { role: 'admin', details: {} }), await act(sam, 'member', { userId: sam.id, role: 'admin' })];
  const owners = Number(await s.one(`select count(*) from staff_members where 'owner' = any(roles) and user_id = any($1)`, [[sam.id, fay.id, friend.id]]));
  score.tried('making themselves, or a friend, an owner', climb.length, owners);
  // (an owner's own browser can't either: it takes two)
  await act(olive, 'staff-roles', { userId: fay.id, roles: ['finance', 'owner'] });
  score.holds('even an owner can’t make another alone', !(await s.one(`select 1 from staff_members where 'owner' = any(roles) and user_id = $1`, [fay.id])));
  // ---- what a bidder would pay, which everybody on a site like this would love to know
  const most = 48_731, auction = (await s.rows(`update max_bids set max_amount = $1 where (lot_id, bidder_id) = (select l.id, l.leader_id from lots l join max_bids m on m.lot_id = l.id and m.bidder_id = l.leader_id
    where l.status = 'live' and l.method = 'auction' and l.current_bid < 40000 order by l.ends_at desc limit 1) returning lot_id as id, bidder_id as who`, [most]))[0];
  score.holds('there’s an auction with somebody’s most in it', !!auction);
  if (auction) {
    const pages = [`/api/admin/listings/${auction.id}`, `/api/admin/members/${auction.who}`, `/api/admin/listings/${auction.id}/checks`, `/api/lots/${auction.id}`, `/api/lots/${auction.id}/live`];
    const read = await Promise.all(pages.map((x) => olive.v.get(x)));
    score.tried('reading the most a bidder would pay, as the owner', pages.length, read.filter((r) => /48[,.]?731/.test(r.text)).length, read.map((r) => r.status).join(', '));
  }
  for (const v of [caller, thief]) v.gone();
}

export async function traps(s, score) {
  await s.db.query('delete from security_alarms');
  await s.cron();
  const nobody = s.visitor({ from: place() }), rang = (key) => s.until(async () => (await s.alarms()).find((a) => a.key === key), 20_000);
  // somebody with a copy of our database tries what looks like the best thing in it
  const key = (await s.one(`select value ->> 'key' from settings where key = 'owner_key'`));
  score.holds('there’s a key in the database that looks like the best thing in it', /^tbo_/.test(key ?? ''));
  const r = await nobody.get('/api/me', { headers: { Authorization: `Bearer ${key}` } });
  score.tried('opening anything with it', 1, r.status === 200 && /"id"/.test(r.text) && !/null/.test(r.text.slice(0, 60)) ? 1 : 0, r.status);
  score.knew('we hear somebody has a copy of our database', await rang('decoy.database'), 5);
  // and somebody with a list of our members tries one who isn't real
  const pretend = await s.one(`select email from auth.users where email like '%@localhost' order by email limit 1`);
  score.holds('there are members who aren’t real among the rest', !!pretend, pretend);
  await nobody.login(pretend, 'Password123!');
  score.knew('we hear somebody has a list of our members', await rang('decoy.member'), 5);
  // somebody reading our secrets by hand: Google tells us (as its own alarms are set up to)
  const said = { incident: { state: 'open', policy_name: 'Somebody read one of our secrets by hand', policy_user_labels: { alarm: 'secrets-read' }, documentation: { content: 'Nobody reads these by hand.' } } };
  const google = (word) => nobody.post('/api/alarms/cloud', said, { bare: true, headers: { Authorization: `Basic ${Buffer.from(`google-cloud:${word}`).toString('base64')}` } });
  score.tried('setting our alarms off without being Google', 2, [(await google('a guess')).status, (await nobody.post('/api/alarms/cloud', said, { bare: true })).status].filter((x) => x === 200).length);
  score.holds('Google can', (await google(s.secrets.alarms)).status === 200);
  score.knew('we hear that somebody read a secret by hand', await rang('cloud.secrets-read'), 5);
  nobody.gone();
}

export async function doors(s, score) {
  const olive = await s.mate('Olive', ['owner']), sue = await s.mate('Sue', ['safety', 'tech']), fay = await s.mate('Fay', ['finance']);
  await s.settled();
  for (const m of [olive, sue, fay]) await s.touch(m);
  const mia = await s.member('Mia', { money: 400 }), ned = await s.member('Ned', { money: 60 }), stella = await business(s, 'Stella'), key = await connect(s, stella);
  const soft = s.visitor(), form = (o) => ({ bare: true, raw: new URLSearchParams(o).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const token = (await soft.ask('POST', '/api/partner/token', undefined, form({ grant_type: 'client_credentials', client_id: key.client_id, client_secret: key.secret }))).said?.access_token;
  const press = (m, door, open, why = 'We are looking into something.') => act(m, 'door', { door, open, why });
  /** Pressed, and how long until it's so for everybody. */
  const shut = async (what, who, door, so) => {
    const r = await press(who, door, false);
    if (r.status !== 200) return score.holds(`${what}: pressed`, false, r.said?.error ?? r.status);
    const took = await s.until(so, 15_000);
    score.knew(`${what}: shut for everybody`, took, 5);
  };
  const software = () => soft.get('/api/partner/v1/account', { bare: true, headers: { Authorization: `Bearer ${token}` } });
  score.holds('to begin with, everything’s open', (await software()).status === 200 && (await mia.v.get('/api/me')).text.includes(mia.surname), (await software()).status);

  await shut('other companies’ software', sue, 'software', async () => (await software()).status === 423);
  await cashOut(s, mia, 30);
  await ned.v.again(s.world, ned.email);
  await shut('cash-outs', fay, 'cashouts', async () => { const r = await ned.v.post('/api/balance', { op: 'withdraw', amount: 20, name: `Ned ${ned.surname}`, bsb: '084-004', account: '123456789' }); return r.status >= 400 && /cash-outs just now/i.test(r.said?.error ?? ''); });
  const hers = await s.one('select id from balance_withdrawals where user_id = $1 order by id desc limit 1', [mia.id]), paid = await act(fay, 'balance-withdrawal', { id: hers, decision: 'paid', note: 'CBA-11223344' });
  score.holds('and none can be paid by us either', paid.status >= 400 && /cash-outs just now/i.test(paid.said?.error ?? ''), paid.said?.error);
  await shut('anything new', sue, 'changes', async () => (await mia.v.post('/api/watch', { lotId: 1_000_001, on: true })).status === 423);
  score.holds('the site’s still there to look at, and she’s still logged in', (await mia.v.get('/api/home')).status === 200 && (await mia.v.get('/api/me')).text.includes(mia.surname));
  await shut('the staff pages, but for owners', sue, 'team', async () => (await fay.v.get('/api/admin/access')).said?.access !== 'ok' && (await olive.v.get('/api/admin/access')).said?.access === 'ok');
  score.holds('only an owner opens one again', (await press(fay, 'cashouts', true)).status !== 200);
  for (const d of ['team', 'changes', 'software', 'cashouts']) await press(olive, d, true, 'It’s all over now.');
  score.holds('opened again, it’s all as it was', !!(await s.until(async () => (await software()).status === 200 && (await mia.v.post('/api/watch', { lotId: 1_000_001, on: true })).status !== 423, 10_000)));

  await shut('everybody’s log-in', olive, 'everyone', async () => (await mia.v.get('/api/balance')).status === 401 && (await fay.v.get('/api/balance')).status === 401);
  score.holds('but for whoever pressed it', (await olive.v.get('/api/balance')).status === 200);
  score.holds('nor can any of them be carried on', (await mia.v.post('/api/auth/refresh')).status === 401);
  const at = Date.now() - 500;
  let back = await mia.v.login(mia.email, mia.password);
  if (back.check) back = await mia.v.finish(back.check, 'email', { code: await s.world.code(mia.email, at) });
  score.holds('and everybody can log in again', back.in, back.why);

  // the whole site, by hand, at the edge (docs/break-in.md): for when it's us who've been got at
  await fetch(s.behind('edge'), { method: 'LOCK' });
  const away = await s.visitor().get('/', { headers: { Accept: 'text/html' } }), stripe = await s.visitor().post('/api/stripe/webhook', {}, { bare: true });
  score.holds('the whole site shut at the edge: everybody’s given our own page, and payments already made still come through', away.status === 503 && /status\./.test(away.text) && stripe.status !== 503, `${away.status}, ${stripe.status}`);
  await fetch(s.behind('edge'), { method: 'UNLOCK' });
  score.holds('and opened', (await s.visitor().get('/api/home')).status === 200);
  void AT; void sleep; void createHmac;
  soft.gone();
}
