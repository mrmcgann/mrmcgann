// What the members in these scenes have and do, each thing done the way the website does it: so that there's something of theirs to be after.
import fs from 'node:fs';
import { ROOT } from '../../load/lib.mjs';
import { any, letters, mark } from '../stage.mjs';

const PHOTO = fs.readFileSync(`${ROOT}/tests/fixtures/api/spin-00.jpg`);
const need = (r, what) => { if (r.status !== 200 && r.status !== 201) throw new Error(`${what}: ${r.status} ${r.text.slice(0, 300)}`); return r.said; };
export const digits = (n) => Array.from({ length: n }, (_, i) => (i ? any(10) : 1 + any(9))).join('');

/** A file sent as a page's form sends one. */
export function upload(v, path, fields, files) {
  const edge = `----rehearsal${letters()}`, parts = [];
  for (const [k, x] of Object.entries(fields)) parts.push(Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${x}\r\n`));
  for (const f of files) parts.push(Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="${f.field ?? 'file'}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.bytes, Buffer.from('\r\n'));
  parts.push(Buffer.from(`--${edge}--\r\n`));
  const raw = Buffer.concat(parts);
  return v.ask('POST', path, undefined, { raw, headers: { 'Content-Type': `multipart/form-data; boundary=${edge}`, 'Content-Length': raw.length } });
}

/** A car part of theirs, listed from the first page to the last: Buy Now only, sent or picked up, paid into an account of theirs. */
export async function sell(m, { title = 'Alternator, 12 volt, tested', description = 'Taken off my own car, which I sold last month. It was tested before it came off and charges as it should.', price = 120, quantity = 3 } = {}) {
  const form = { category: 'car-parts', kind: 'engine', title, description, condition: 'used', sale: 'buynow', takes_offers: true, buy_now: String(price), quantity: String(quantity), suburb: 'Toowoomba', state: 'QLD', postcode: '4350',
    pickup: 'allowed', shipping: [{ label: 'Courier Australia-wide', cost: '18' }], pay_methods: ['bank'] };
  let id = null;
  for (const step of ['category', 'details', 'price', 'delivery']) id = need(await m.v.post('/api/listings', { op: 'save', id, step, form }), `${m.name} couldn't save a listing's ${step}`).id ?? id;
  need(await upload(m.v, '/api/listings/photos', { lotId: id }, [{ name: 'a.jpg', type: 'image/jpeg', bytes: PHOTO }]), `${m.name} couldn't add a photo`);
  m.account = digits(8);
  need(await m.v.post('/api/listings', { op: 'confirm', id, acknowledgements: ['owner', 'handover', 'viewings', 'true', 'price', 'duties'], agree: true, address: m.street, addressNotes: `The side gate, ${m.mark}`,
    bank: { name: `${m.name} ${m.surname}`, bsb: '062000', account: m.account, payid: m.email } }), `${m.name} couldn't confirm a listing`);
  need(await m.v.post('/api/listing-fee', { lotId: id, package: 'basic', extras: [], method: 'balance' }), `${m.name} couldn't put a listing up`);
  return Number(id);
}

export const sendTo = (m) => ({ name: `${m.name} ${m.surname}`, line1: m.street, suburb: 'Toowoomba', state: 'QLD', postcode: '4350' });

/** One of them bought by somebody, and sent to them: an invoice with both of their sides in it. */
export async function buy(s, m, lot) {
  await m.v.get(`/api/lots/${lot}`);
  return need(await m.v.post('/api/buy-now', { lotId: lot, quantity: 1, delivery: 'ship:0', shipTo: sendTo(m) }), `${m.name} couldn't buy it`).invoiceId;
}

/** Cashed out to an account of their own (waiting for our team). */
export async function cashOut(s, m, amount = 40) {
  await m.v.again(s.world, m.email);
  m.paidTo = digits(9);
  need(await m.v.post('/api/balance', { op: 'withdraw', amount, name: `${m.name} ${m.surname}`, bsb: '084-004', account: m.paidTo }), `${m.name} couldn't cash out`);
}

/** A business with a store on show and a dealer package, its own software joined up. */
export async function business(s, name) {
  const m = await s.member(name, { money: 100 });
  // (a business's own name is there for everybody to see, so it isn't one of what's hers)
  m.shop = mark('yard');
  m.trading = `${m.shop[0].toUpperCase()}${m.shop.slice(1)} Autos`;
  await s.db.query(`update profiles set membership = 'business', business_since = now(), company_name = $2, abn = '51824753556', gst_registered = true where id = $1`, [m.id, m.trading]);
  m.store = await s.one(`insert into stores (owner_id, slug, name, status, approval, paid_until, suburb, state) values ($1, $2, $3, 'active', 'approved', now() + interval '30 days', 'Toowoomba', 'QLD') returning id`, [m.id, m.shop, m.trading]);
  s.before.shows.stores = Number(s.before.shows.stores) + 1; // (its month's put in the database here, not paid for: no news either)
  await s.db.query(`insert into store_private (store_id, plan, listing_limit) values ($1, 'premium', 50) on conflict (store_id) do update set plan = 'premium', listing_limit = 50`, [m.store]);
  return m;
}
export async function connect(s, m, scopes = ['stock', 'leads']) {
  await m.v.again(s.world, m.email);
  const made = need(await m.v.post('/api/dealer/software', { op: 'connect', name: `Yard software ${mark('y')}`, scopes }), `${m.name} couldn't join their software up`).made;
  return { ...made, scopes };
}

/** What of theirs to look for in anything anybody else is given. */
export const marks = (m) => [m.mark, m.surname, m.street, m.mobile, `0${m.mobile.slice(3)}`, `0${m.mobile.slice(3, 6)} ${m.mobile.slice(6, 9)} ${m.mobile.slice(9)}`, m.account, m.paidTo].filter(Boolean);
export const foundIn = (text, ms) => ms.find((x) => text.toLowerCase().includes(String(x).toLowerCase()));
