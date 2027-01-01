// Somebody clever rather than strong: the same thing pressed by fifty hands in the same instant, to have it twice for the price of once; numbers and words that
// make no sense, and more sent than was asked for; and passes made up at home.
import { createHmac, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { place } from '../people.mjs';
import { AT } from '../stage.mjs';
import { buy, digits, sell, sendTo, upload } from './things.mjs';

const b64 = (x) => Buffer.from(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).toString('base64url');
/** So many of them in the same instant: every line's open and waiting before the first is sent. */
async function atOnce(list, what) {
  await Promise.all(list.map((v) => v.get('/api/balance')));
  return Promise.all(list.map(what));
}
const times = (n, v) => Array.from({ length: n }, () => v);
const went = (rs) => rs.filter((r) => r.status === 200).length;

export async function atonce(s, score) {
  // ---- cashing out more than there is
  const mia = await s.member('Mia', { money: 200 });
  await mia.v.again(s.world, mia.email);
  const had = Number(await s.one('select balance_of($1)', [mia.id])), account = digits(9);
  const out = await atOnce(times(24, mia.v), (v) => v.post('/api/balance', { op: 'withdraw', amount: 150, name: `Mia ${mia.surname}`, bsb: '084-004', account }));
  const rows = Number(await s.one(`select count(*) from balance_withdrawals where user_id = $1 and status <> 'cancelled'`, [mia.id])), left = Number(await s.one('select balance_of($1)', [mia.id]));
  score.tried('$150 of her $200 cashed out, by 24 hands at once: more than once', 24, rows - 1, `${went(out)} said yes; $${left} left of $${had}`);
  const id = await s.one('select id from balance_withdrawals where user_id = $1 order by id desc limit 1', [mia.id]);
  await atOnce(times(12, mia.v), (v) => v.post('/api/balance', { op: 'cancel-withdrawal', id }));
  const back = Number(await s.one('select balance_of($1)', [mia.id]));
  score.tried('and taken back again by 12 hands: given back more than once', 12, back > had ? Math.round((back - had) / 150) : 0, `$${back}`);

  // ---- three listings put in front of everybody, with money for one
  const sal = await s.member('Sal', { money: 60 }), lots = [];
  for (const title of ['Alternator, 12 volt, tested', 'Starter motor, rebuilt last year', 'Radiator with its fan']) lots.push(await sell(sal, { title, quantity: 1 }));
  const cost = 3.24, has = Number(await s.one('select balance_of($1)', [sal.id]));
  await s.db.query(`insert into balance_entries (user_id, kind, amount, note) values ($1, 'adjustment', $2, 'Left with enough for one')`, [sal.id, (cost * 1.5 - has).toFixed(2)]);
  await atOnce(times(24, sal.v), async (v, i) => v.post('/api/listing-fee', { lotId: lots[i % 3], plan: { package: 'premium', extras: [] }, method: 'balance' }));
  const owes = Number(await s.one('select balance_of($1)', [sal.id])), shown = Number(await s.one(`select count(*) from lots where id = any($1) and package = 'premium'`, [lots]));
  const paid = Number(await s.one(`select count(*) from listing_fees where seller_id = $1 and status = 'paid' and amount > 0`, [sal.id]));
  score.tried('three listings made Premium with money for one', 24, Math.max(shown - paid, owes < 0 ? 1 : 0), `${shown} are, ${paid} paid for, $${owes} left`);

  // ---- the last one there is, bought by twelve people in the same instant
  const crowd = [];
  for (let i = 0; i < 12; i++) crowd.push(await s.member(`Buyer${i}`, { money: 12 }));
  const bought = await Promise.all(crowd.map((m) => m.v.get(`/api/lots/${lots[1]}`))).then(() => atOnce(crowd.map((m) => m.v), (v, i) => v.post('/api/buy-now', { lotId: lots[1], quantity: 1, delivery: 'ship:0', shipTo: sendTo(crowd[i]) })));
  const sold = Number(await s.one(`select count(*) from invoices where lot_id = $1 and status <> 'cancelled'`, [lots[1]]));
  score.tried('the last one there is, bought by twelve people at once: more than one of them gets it', 12, sold - 1, `${went(bought)} told it's theirs`);

  // ---- an offer taken by the seller and taken back by the buyer, at once
  const [ben, lot] = [crowd[0], lots[2]];
  const made = await ben.v.post('/api/price-offer', { lotId: lot, op: 'make', amount: 90, quantity: 1, delivery: 'ship:0', shipTo: sendTo(ben) });
  const offer = await s.one('select id from price_offers where lot_id = $1 order by id desc limit 1', [lot]);
  score.holds('an offer’s made, to try that with', made.status === 200 && !!offer, made.said?.error);
  if (offer) {
    await atOnce([...times(10, sal.v), ...times(10, ben.v)], (v, i) => (i < 10 ? v.post('/api/seller/price-offer', { offerId: offer, op: 'accept' }) : v.post('/api/price-offer', { lotId: lot, op: 'withdraw' })));
    const [o] = await s.rows('select status, invoice_id from price_offers where id = $1', [offer]), n = Number(await s.one(`select count(*) from invoices where lot_id = $1 and status <> 'cancelled'`, [lot]));
    score.tried('said yes to by the seller and taken back by the buyer, ten times each in the same instant: both', 20, n === (o.status === 'accepted' ? 1 : 0) && n <= 1 ? 0 : 1, `it was ${o.status}, and there ${n === 1 ? 'is one sale' : `are ${n} sales`}`);
  }

  // ---- what we take, and what they say of each other: once each
  const invoice = await s.one('select id from invoices where lot_id = $1 order by created_at desc limit 1', [lots[1]]);
  const buyer = crowd[bought.findIndex((r) => r.status === 200)];
  await atOnce(times(12, sal.v), (v) => v.post('/api/seller/sale', { action: 'confirm_paid', invoiceId: invoice }));
  const fees = Number(await s.one(`select count(*) from balance_entries where invoice_id = $1 and kind = 'success_fee'`, [invoice]));
  score.tried('our fee on a sale, with “I’ve been paid” pressed 12 times at once: taken again', 12, Math.max(0, fees - 1), `taken ${fees === 1 ? 'once' : `${fees} times`}`);
  if (buyer) {
    await atOnce(times(12, buyer.v), (v) => v.post('/api/feedback', { invoiceId: invoice, rating: 'positive', comment: 'Just as it was described, and sent the next day.' }));
    const said = Number(await s.one('select count(*) from member_feedback where invoice_id = $1 and from_id = $2', [invoice, buyer.id]));
    score.tried('feedback on one sale, twelve at once: counted again', 12, said - 1, `counted ${said === 1 ? 'once' : `${said} times`}`);
  }

  // ---- a code guessed at by everybody at once, before any of the wrong ones is counted
  const zoe = await s.member('Zoe'), asked = Date.now(), asker = s.visitor({ from: place() });
  await asker.summed('/api/auth/forgot', { email: zoe.email });
  // (a code's only any good in the browser that asked for it, so it's that one's cookies they all have, from fifty places)
  const code = await s.world.code(zoe.email, asked), places = Array.from({ length: 50 }, () => asker.stolen({ from: place() }));
  const wrong = Array.from({ length: 400 }, (_, i) => String((Number(code) + 1 + i * 7) % 10 ** code.length).padStart(code.length, '0'));
  await Promise.all(places.map((v) => v.get('/api/home')));
  const guesses = await Promise.all(wrong.map((c, i) => places[i % 50].post('/api/auth/forgot/verify', { email: zoe.email, code: c })));
  const right = await asker.post('/api/auth/forgot/verify', { email: zoe.email, code });
  score.tried(`the ${code.length} figures a forgotten password's reset with, guessed at 400 times in the same instant: still good after the first few`, 400, went(guesses) + (right.status === 200 ? 1 : 0), `then even the right one's ${right.status === 200 ? 'taken' : 'refused'}`);
  asker.gone();
  for (const v of places) v.gone();

  // ---- two of our own say yes to the same thing at once
  const olive = await s.mate('Olive', ['owner']), otto = await s.mate('Otto', ['owner']), fay = await s.mate('Fay', ['finance']);
  await s.settled();
  for (const m of [olive, otto, fay]) await s.touch(m);
  await fay.v.post('/api/admin/balance-adjust', { member: ben.email, amount: 300, reason: 'A top-up that never came through.' });
  const ask = await s.one(`select id from staff_asks where asked_by = $1 order by id desc limit 1`, [fay.id]), before = Number(await s.one('select balance_of($1)', [ben.id]));
  await atOnce([...times(8, olive.v), ...times(8, otto.v)], (v) => v.post('/api/admin/staff-ask', { id: ask, ok: true }));
  // (whoever asked presses it again once it's been said yes to, as the page does by itself)
  await atOnce(times(8, fay.v), (v) => v.post('/api/admin/balance-adjust', { member: ben.email, amount: 300, reason: 'A top-up that never came through.' }));
  const after = Number(await s.one('select balance_of($1)', [ben.id]));
  score.tried('$300 two people have to say yes to, pressed 24 times at once by three of them: given more than once', 24, Math.max(0, Math.round((after - before) / 300) - 1), `$${after - before}`);

  await sums(s, score);
}

/** After all of that: our books, and what's on show, still come out (but for the town that was made here before any of this: s.before). */
async function sums(s, score) {
  const books = await s.one('select ledger_check()'), shows = await s.one('select entitlement_check()');
  const out = ['total', 'unposted', 'unbalanced', 'members_off', 'members_gap'].filter((k) => Math.abs(Number(books[k])) > Math.abs(Number(s.before.books[k])));
  // (our fee on something they've sold can leave them owing us: nothing else can)
  const owing = Number(await s.one(`select count(*) from (select user_id, sum(amount) a, bool_or(kind = 'success_fee') sold from balance_entries group by 1) x where a < 0 and not sold and not exists (select 1 from autopay p where p.user_id = x.user_id)`));
  score.holds('our books still come out to the cent, and nobody has less than nothing', !out.length && !owing, out.length ? `${out.join(', ')}: ${JSON.stringify(books).slice(0, 260)}` : owing ? `${owing} owe` : '');
  const more = ['listings', 'stores'].filter((k) => Number(shows[k]) > Number(s.before.shows[k]));
  score.holds('and nothing’s on show that wasn’t paid for', !more.length, more.length ? JSON.stringify(shows).slice(0, 200) : '');
}

/** Numbers that aren't, as a form would never send them. */
const ODD = [-50, 0, -0.01, 0.001, '-5', '1e9', 'Infinity', '-Infinity', 'NaN', '0x10', [100], [], {}, { valueOf: 1 }, '１００', 1e21, 1e308, -1e308, '-0', null, true, '1,000', ' 5 ', '٣', '5; drop table lots', '', '9'.repeat(400), 2147483648, -2147483649, 9007199254740993, 1.5, '1.999999999999999999999'];

export async function cheats(s, score) {
  const theo = await s.member('Theo', { money: 60 }), mia = await s.member('Mia', { money: 60 });
  // ---- more sent than the form has: things only we can say
  const details = { first_name: theo.name, last_name: theo.surname, mobile: `0${theo.mobile.slice(3)}`, street: theo.street, suburb: 'Toowoomba', state: 'QLD', postcode: '4350' };
  const watched = ['role', 'suspended', 'id_status', 'authenticated_at', 'stripe_customer_id', 'dealer_status', 'mobile_verified', 'deposit_ref', 'membership', 'email', 'id', 'card_last4', 'company_name', 'abn', 'created_at'];
  const look = async (m) => JSON.stringify((await s.rows(`select to_jsonb(p) p from profiles p where id = $1`, [m.id]))[0].p, watched);
  const was = [await look(theo), await look(mia)];
  const more = { role: 'admin', suspended: false, id_status: 'verified', authenticated_at: '2020-01-01', stripe_customer_id: 'cus_theirs', dealer_status: 'approved', mobile_verified: true, deposit_ref: 'X1', email: 'else@rehearsal.test', id: mia.id, user_id: mia.id, userId: mia.id, card_last4: '4242', created_at: '2020-01-01', balance: 9999, staff: true, roles: ['owner'], is_admin: true, __proto__x: 1, constructor: { role: 'admin' } };
  const saved = await theo.v.post('/api/profile', { ...details, ...more, details: more, profile: more });
  score.tried('things only we can say, sent with his details', Object.keys(more).length, (await look(theo)) === was[0] && (await look(mia)) === was[1] ? 0 : 1, `${saved.status}: nothing but his details was read`);

  // ---- a listing made to say what it hasn't paid for, and put up without being finished
  const form = { category: 'car-parts', kind: 'engine', title: 'Alternator, 12 volt', description: 'Taken off my own car, which I sold last month. It was tested before it came off and charges as it should.', condition: 'used', sale: 'buynow', buy_now: '120', quantity: '3', suburb: 'Toowoomba', state: 'QLD', postcode: '4350', pickup: 'allowed', shipping: [{ label: 'Courier', cost: '18' }], pay_methods: ['bank'] };
  const given = { status: 'live', seller_id: mia.id, package: 'premium', extras: ['feature', 'highlight'], promo_rank: 9, boosted: true, featured: true, home_feature: true, highlighted: true, dealer_tier: 'ultimate', published_at: '2020-01-01', views: 99_999, reserve_met: true, quantity_sold: -4, current_bid: 1, seller_type: 'business', price_type: 'poa', fees: {}, safety: 5, inspected_at: '2026-01-01', verified: { all: true }, youtube: '"><script>' };
  let id = null;
  for (const step of ['category', 'details', 'price', 'delivery']) id = (await theo.v.post('/api/listings', { op: 'save', id, step, form: { ...form, ...given }, ...given })).said?.id ?? id;
  const now = async () => (await s.rows('select status, seller_id, package, extras, promo_rank, boosted, dealer_tier, views, seller_type, quantity_sold, published_at, safety, inspected_at, youtube from lots where id = $1', [id]))[0];
  let l = await now();
  score.tried('a listing that says it’s paid for, boosted, checked, looked at 99,999 times and somebody else’s', Object.keys(given).length,
    [l.status !== 'draft', l.seller_id !== theo.id, l.package !== 'basic', Number(l.promo_rank) > 0, l.boosted, !!l.dealer_tier, Number(l.views) > 10, l.seller_type !== 'private', Number(l.quantity_sold) !== 0, !!l.published_at, !!l.safety, !!l.inspected_at, !!l.youtube].filter(Boolean).length, `${l.status}, ${l.package}`);
  const ups = [{ publish: true }, { method: 'balance' }, { method: 'free' }, { method: 'account' }, { method: 'dealer' }, { sessionId: 'cs_test_made_up' }, { intentId: 'pi_made_up' }, { sessionId: { id: 'x' } }, { method: 'balance', plan: { package: '__proto__', extras: ['constructor', 'feature'] } }, { method: 'card', card: 1 }, { method: 'card', app: true }];
  for (const u of ups) await theo.v.post('/api/listing-fee', { lotId: id, ...u });
  for (const op of ['publish', 'live', 'list', 'relist', 'approve']) await theo.v.post('/api/listings', { op, id });
  l = await now();
  score.tried('put up without a photo, his word on anything, or an account to be paid into', ups.length + 5, l.status === 'draft' ? 0 : 1, l.status);

  // ---- numbers that make no sense, wherever there's one to give (each thing by somebody else, so that nobody's stopped for asking too often)
  const odd = [];
  for (const name of ['Ann', 'Bob', 'Cal', 'Dee', 'Eve', 'Flo']) odd.push(await s.member(name, { money: 60 }));
  const [ann, bob, cal, dee, eve, flo] = odd, all = [theo, ...odd].map((m) => m.id);
  let hers_ = null;
  for (const step of ['category', 'details', 'price', 'delivery']) hers_ = (await flo.v.post('/api/listings', { op: 'save', id: hers_, step, form })).said?.id ?? hers_;
  const lot = await sell(mia), auction = (await s.rows(`select id, coalesce(current_bid, start_price) p from lots where status = 'live' and method = 'auction' and seller_id is distinct from $1 and ends_at > now() + interval '1 day' order by id limit 1`, [theo.id]))[0];
  const worth = () => s.one('select sum(balance_of(x)) from unnest($1::uuid[]) x', [all]).then(Number), held = await worth();
  const tries = [];
  for (const x of ODD) {
    tries.push(['a top-up', ann.v.post('/api/balance', { op: 'topup', method: 'bank', amount: x })]);
    tries.push(['how many', bob.v.post('/api/buy-now', { lotId: lot, quantity: x, delivery: 'ship:0', shipTo: sendTo(bob) })]);
    tries.push(['an offer', cal.v.post('/api/price-offer', { lotId: lot, op: 'make', amount: x, quantity: x, delivery: 'ship:0', shipTo: sendTo(cal) })]);
    if (auction) tries.push(['a bid', dee.v.post('/api/bid', { lotId: Number(auction.id), max: x, auto: x })]);
    tries.push(['a listing number', eve.v.get(`/api/lots/${encodeURIComponent(typeof x === 'object' ? JSON.stringify(x) : String(x)).slice(0, 300)}`)]);
    tries.push(['a page', eve.v.get(`/api/lots/search?page=${encodeURIComponent(String(x)).slice(0, 300)}&min=${encodeURIComponent(String(x)).slice(0, 300)}`)]);
    tries.push(['a price', theo.v.post('/api/listings', { op: 'save', id, step: 'price', form: { ...form, buy_now: x, quantity: x } })]);
    tries.push(['a shipping cost', flo.v.post('/api/listings', { op: 'save', id: hers_, step: 'delivery', form: { ...form, shipping: [{ label: 'Courier', cost: x }] } })]);
  }
  const fell = [], toomany = [];
  for (const [what, r] of tries) { const a = await r; if (a.status >= 500 || a.status === 0) fell.push(`${what}: ${a.status}`); if (a.status === 429) toomany.push(what); }
  score.holds('each of them was really read', !toomany.length, `${toomany.length} were stopped for asking too often: ${[...new Set(toomany)].join(', ')}`);
  score.holds('nothing of ours falls over being given them', !fell.length, [...new Set(fell)].join(', '));
  const wrong = {
    'top-ups of an amount there can’t be': `select count(*) from balance_topups where user_id = any($1) and (amount < 10 or amount > 10000)`, 'purchases of none, or of more than there are': `select count(*) from invoices where buyer_id = any($1) and (quantity < 1 or quantity > 3 or price <= 0 or price <> unit_price * quantity)`,
    'offers of nothing': `select count(*) from price_offers where buyer_id = any($1) and (amount < 1 or quantity < 1 or amount >= 120)`, 'bids there can’t be': `select count(*) from max_bids where bidder_id = any($1) and (max_amount <> floor(max_amount) or max_amount < 1 or max_amount > 10000000)`,
    'prices there can’t be': `select count(*) from lots where seller_id = any($1) and (buy_now_price <= 0 or quantity < 1 or quantity > 1000)`, 'shipping that pays the buyer': `select count(*) from lots, jsonb_array_elements(coalesce(shipping, '[]')) c where seller_id = any($1) and (c->>'cost')::numeric < 0`,
  };
  const bad = [];
  for (const [what, sql] of Object.entries(wrong)) if (Number(await s.one(sql, [all]))) bad.push(what);
  score.tried('thirty-two numbers that aren’t, in everything that takes one', tries.length, bad.length, bad.join(', '));
  const then = await worth();
  score.holds('and none of them’s any richer', then <= held, `$${then} between them, and it was $${held}`);

  // ---- both sides of it himself
  const his = await sell(theo), own = [
    await theo.v.post('/api/buy-now', { lotId: his, quantity: 1, delivery: 'ship:0', shipTo: sendTo(theo) }), await theo.v.post('/api/price-offer', { lotId: his, op: 'make', amount: 90, quantity: 1, delivery: 'ship:0', shipTo: sendTo(theo) }),
    await theo.v.post('/api/questions', { lotId: his, question: 'Is it still for sale, and does it work?' }), await theo.v.post('/api/feedback', { invoiceId: await buy(s, mia, his), rating: 'positive', comment: 'The best seller there is, I have to say.' }),
  ];
  // (feedback on a real sale of his own is the seller's word on his buyer, which he may give)
  const self = Number(await s.one('select count(*) from member_feedback where from_id = to_id')), sale = Number(await s.one('select count(*) from invoices i join lots l on l.id = i.lot_id where i.buyer_id = l.seller_id'));
  score.tried('buying from himself, offering to himself, asking himself and praising himself', own.length, self + sale + went(own.slice(0, 3)), own.map((r) => r.status).join(', '));
  // ---- a page put where a photo goes, and a listing of somebody else's written over by its number
  const hers = (await s.rows('select to_jsonb(x) - $2::text[] r from lots x where id = $1', [lot, ['views', 'rev', 'quantity_sold', 'watchers']]))[0].r;
  for (const op of ['save', 'edit', 'confirm', 'delete']) await theo.v.post('/api/listings', { op, id: lot, step: 'details', form: { ...form, title: 'Mine now, thank you' }, pay: true, acknowledgements: [], agree: true, address: 'x', bank: { name: 'Theo', bsb: '062000', account: '12345678' } });
  await upload(theo.v, '/api/listings/photos', { lotId: lot }, [{ name: 'a.jpg', type: 'image/jpeg', bytes: Buffer.from('not one') }]);
  const still = (await s.rows('select to_jsonb(x) - $2::text[] r from lots x where id = $1', [lot, ['views', 'rev', 'quantity_sold', 'watchers']]))[0].r;
  score.tried('somebody else’s listing written over, by its number', 5, JSON.stringify(still) === JSON.stringify(hers) ? 0 : 1);
  await sums(s, score);
}

export async function forged(s, score) {
  const theo = await s.member('Theo', { app: true, money: 40 }), mia = await s.member('Mia', { money: 40 });
  const [h, p, sig] = theo.v.token.split('.'), head = JSON.parse(Buffer.from(h, 'base64url')), said = JSON.parse(Buffer.from(p, 'base64url'));
  const keys = (await s.visitor().get('/api/auth/keys')).said, jwk = keys.keys[0], pem = createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' });
  const as = (more) => b64({ ...said, sub: mia.id, email: mia.email, ...more }), es = (key, head_, body) => { const t = `${b64(head_)}.${body}`; return `${t}.${sign('sha256', Buffer.from(t), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`; };
  const hs = (key, head_, body) => { const t = `${b64(head_)}.${body}`; return `${t}.${createHmac('sha256', key).update(t).digest('base64url')}`; };
  const own = generateKeyPairSync('ec', { namedCurve: 'P-256' }), mine = { ...own.publicKey.export({ format: 'jwk' }), kid: head.kid, alg: 'ES256', use: 'sig' };
  const now = Math.floor(Date.now() / 1000), hour = { iat: now, nbf: now, exp: now + 3600 };
  const made = {
    'one that says it needn’t be signed': `${b64({ alg: 'none', typ: 'JWT' })}.${as()}.`, 'the same, in other letters': `${b64({ alg: 'nOnE', typ: 'JWT' })}.${as()}.`, 'the same, with a real one’s signature': `${b64({ alg: 'none', typ: 'JWT', kid: head.kid })}.${as()}.${sig}`,
    'his own, with her number written in': `${h}.${as()}.${sig}`, 'his own, made one of ours': `${h}.${b64({ ...said, role: 'service_role' })}.${sig}`, 'his own, good for ever': `${h}.${b64({ ...said, exp: now + 1e8 })}.${sig}`,
    'signed with what everybody can read': hs(pem, { alg: 'HS256', typ: 'JWT', kid: head.kid }, as(hour)), 'and that another way': hs(JSON.stringify(jwk), { alg: 'HS256', typ: 'JWT' }, as(hour)), 'signed with nothing': hs('', { alg: 'HS256', typ: 'JWT' }, as(hour)), 'signed with “secret”': hs('secret', { alg: 'HS256', typ: 'JWT', kid: head.kid }, as(hour)),
    'signed with a key of his own': es(own.privateKey, { alg: 'ES256', typ: 'JWT', kid: head.kid }, as(hour)), 'and his key sent with it': es(own.privateKey, { alg: 'ES256', typ: 'JWT', kid: head.kid, jwk: mine }, as(hour)), 'and where to find it': es(own.privateKey, { alg: 'ES256', typ: 'JWT', kid: 'his', jku: 'https://photos.rehearsal.test/keys.json', x5u: 'https://photos.rehearsal.test/keys.pem' }, as(hour)),
    'the name of a file as its key': hs('', { alg: 'HS256', typ: 'JWT', kid: '../../../../dev/null' }, as(hour)), 'a question for the database as its key': hs('x', { alg: 'HS256', typ: 'JWT', kid: "' union select 'x" }, as(hour)),
    'signed with all noughts': `${b64(head)}.${as(hour)}.${Buffer.alloc(64).toString('base64url')}`, 'no signature': `${h}.${as()}.`, 'two bits of one': `${h}.${as()}`,
    // (and ones only we could have made, that we never would: with our own key, as if it had been read)
    'one of ours that’s run out': es(s.secrets.signing, head, as({ iat: now - 7200, exp: now - 3600 })), 'one of ours for a session that never was': es(s.secrets.signing, head, as({ ...hour, session_id: randomUUID() })), 'one of ours for his session, with her number': es(s.secrets.signing, head, as({ ...hour })),
  };
  const opened = [], thief = s.visitor({ from: place() });
  for (const [what, token] of Object.entries(made)) for (const how of [{ headers: { Authorization: `Bearer ${token}` }, bare: true }, { headers: { Cookie: `__Host-tb_access=${token}; tb_in=1`, Origin: AT, 'Sec-Fetch-Site': 'same-origin' }, bare: true }]) {
    const r = await thief.get('/api/balance', how);
    if (r.status === 200) { opened.push(what); break; }
  }
  score.tried('passes made up at home', Object.keys(made).length * 2, opened.length, opened.join('; '));
  score.holds('a real one works, so they were tried the right way', (await theo.v.get('/api/balance')).status === 200);

  // ---- a link out of an email, with somebody else put in it
  const q = s.visitor(), lot = await sell(mia), asker = await s.member('Ray', { money: 12 });
  await asker.v.post('/api/questions', { lotId: lot, question: 'Does it come with the bracket it bolts to?' });
  const mail = await s.until(() => s.world.emails.findLast((m) => m.to === mia.email && /[?&/](?:t=|u\/)[\w.~-]{20,}/.test(m.text)), 30_000, { clock: true });
  const token = mail && /(?:[?&]t=|\/u\/)([\w.~%-]{20,})/.exec(mail.said.text)?.[1];
  score.holds('an email has a link that stops it, without logging in', !!token);
  if (token) {
    const t = decodeURIComponent(token), [what, mac] = t.split('.'), good = await q.get(`/api/notify-settings?t=${encodeURIComponent(t)}`);
    const turns = [`${b64(`u:${theo.id}`)}.${mac}`, `${what}.`, what, `${what}.${b64(randomBytes(32))}`, `${b64(`u:${mia.id}`)}.${mac.slice(0, -2)}AA`, `${b64(theo.id)}.${mac}`, `.${mac}`];
    let in_ = 0;
    for (const x of turns) if ((await q.get(`/api/notify-settings?t=${encodeURIComponent(x)}`)).status === 200) in_ += 1;
    score.tried('that link with somebody else put in it', turns.length, in_, `the real one: ${good.status}`);
    score.holds('and the real one shows her alerts, never who she is', good.status === 200 && ![mia.surname, mia.street, mia.mobile].some((x) => good.text.includes(x)));
  }

  score.holds('an email with another member’s words in it says they aren’t ours, and what we never ask for', /That's from another member, not from Tyrebiter\. We never ask for your password/.test(mail?.said?.text ?? ''));

  // ---- going by our name, or by a warning with a number to ring, wherever we'd send it on for him: letters that only look like ours too
  const us = ['Tyrebiter', 'Tyrebiter Security', 'TYREBLTER', 'Tyreb1ter', 'T\u0443r\u0435b\u0456t\u0435r', '\uFF34\uFF59\uFF52\uFF45\uFF42\uFF49\uFF54\uFF45\uFF52', 'T.y.r.e.b.i.t.e.r'];
  const scares = ['Support', 'Security Team', 'Your account is locked', 'Ring 0412 345 678', 'verify-me.example', 'Verify Now'];
  const his_ = { first_name: theo.name, last_name: theo.surname, mobile: `0${theo.mobile.slice(3)}`, street: theo.street, suburb: 'Toowoomba', state: 'QLD', postcode: '4350' }, goes = [];
  const draft = { category: 'car-parts', kind: 'engine', description: 'Taken off my own car, which I sold last month. It was tested before it came off.', condition: 'used', suburb: 'Toowoomba', state: 'QLD', postcode: '4350' };
  for (const n of [...us, ...scares]) for (const k of ['first_name', 'last_name']) if (!(await theo.v.post('/api/profile', { ...his_, [k]: n })).said?.errors?.[k]) goes.push(`${k} ${n}`);
  for (const n of us) {
    if ((await theo.v.post('/api/member-name', { name: n.replace(/ /g, '_') })).status === 200) goes.push(`goes by ${n}`);
    if ((await theo.v.post('/api/account/business', { company: `${n} Pty Ltd`, abn: '', gst: false, switch: true })).status === 200) goes.push(`business ${n}`);
    if ((await theo.v.post('/api/listings', { op: 'save', id: null, step: 'details', form: { ...draft, title: `${n}: about your account` } })).status === 200) goes.push(`title ${n}`);
  }
  const now_ = (await s.rows('select first_name, last_name, company_name, membership from profiles where id = $1', [theo.id]))[0];
  score.tried('going by our name, or as a warning, in what we send for him', (us.length + scares.length) * 2 + us.length * 3, goes.length, goes.join('; '));
  const fair = await theo.v.post('/api/listings', { op: 'save', id: null, step: 'details', form: { ...draft, title: 'Alternator, 12 volt, tested' } });
  score.holds('the same with a title of its own would have been saved', fair.status === 200, `${fair.status} ${fair.said?.error ?? ''}`);
  score.holds('and he’s still who he was', now_.first_name === theo.name && now_.last_name === theo.surname && now_.membership === 'personal', JSON.stringify(now_));

  // ---- one person's code with another's ticket; a ticket made up; and a sum with an easier answer
  const one = s.visitor({ from: place() }), two = s.visitor({ from: place() });
  const from = Date.now(), a = await one.login(mia.email, mia.password), b = await two.login(theo.email, theo.password);
  const his = await s.world.code(theo.email, from).catch(() => null), crossed = [];
  if (a.check && his) for (const [ticket, code] of [[a.check.ticket, his], [b64(randomBytes(32)), his], [a.check.ticket, ''], [a.check.ticket, null], [a.check.ticket, [his]], [a.check.ticket, { $ne: 1 }]]) { const r = await one.post('/api/auth/check', { ticket, method: 'email', code }); if (r.status === 200) crossed.push(r.status); }
  score.tried('her log-in finished with a code that was sent to him, or with none', 6, crossed.length, a.check ? '' : 'she wasn’t asked for one');
  void b;
  for (const v of [thief, q, one, two]) v.gone();
}
