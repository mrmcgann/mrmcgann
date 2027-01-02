// What a member comes here to do, done with a keyboard alone by somebody who knows things only by what they're called (hands.mjs): each of them from the top
// of a page, and each has to end with something said about how it went. Nothing in here looks anything up by what it's made of: if one of these can't be
// done, neither can it by somebody who can't use a mouse or can't see the screen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROOT } from '../load/lib.mjs';

const one = async (s, sql, ...a) => Object.values((await s.db.query(sql, a)).rows[0] ?? {})[0];
const money = (n) => `$${Number(n).toLocaleString('en-AU')}`;

export const JOURNEYS = {
  'finds an auction and bids on it': { who: 'annie', go: async (h, { s, people }) => {
    const { rows: [lot] } = await s.db.query(`select id, title, category from lots where status = 'live' and method = 'auction' and bid_count = 0 and ends_at > now() + interval '2 days' and seller_id is not null and seller_id <> $1
      and not exists (select 1 from stores where owner_id = seller_id) and title ~ '^[A-Za-z0-9 ]+$' order by id desc limit 1`, [people.annie.id]);
    await h.goto('/');
    await h.key('Tab');
    assert.match((await h.on()).name, /^Skip to/, 'the first thing on a page is the way past its header');
    await h.to('combobox', /^Search/);
    await h.type(lot.title);
    await h.key('Enter');
    await h.at(/\/auctions\?/);
    await h.hears(/for sale|results|Search/i);
    await h.to('link', lot.title);
    await h.key('Enter');
    await h.at(new RegExp(`/lot/${lot.id}`));
    await h.hears(new RegExp(lot.title.slice(0, 20)));
    const box = await h.to('textbox', /your bid/i);
    const least = Number(/Minimum \$([\d,]+)/.exec(box.about + box.name)?.[1].replace(/,/g, ''));
    assert.ok(least > 0, `the least it'll take is said with the box: ${JSON.stringify(box)}`);
    await h.over(String(least + 25));
    await h.to('button', /^Place bid/);
    await h.key('Enter');
    await h.hears(/^Confirm your bid/);
    await h.ticking('button', new RegExp(`^(Place|Bid).*${money(least + 25).replace(/[$.]/g, '[$&]')}`));
    await h.key('Enter');
    await h.hears(/you.re (in front|winning|the highest)|in front/i);
    await h.placed('once the bid is in');
    const { rows: [now] } = await s.db.query('select current_bid, leader_id from lots where id = $1', [lot.id]);
    assert.equal(now.leader_id, people.annie.id);
  } },

  'logs in, with a code sent to them': { who: null, go: async (h, { s, people }) => {
    await h.goto('/signin');
    await h.to('textbox', /^Email/);
    await h.type(people.bea.email);
    await h.to('textbox', /^Password/);
    await h.type('not-the-right-one-at-all');
    await h.key('Enter');
    await h.hears(/(password|email).*(isn.t|doesn.t|wrong|match)|(isn.t|doesn.t|wrong|match).*(password|email)/i);
    await h.to('textbox', /^Password/, { back: true });
    await h.over(people.bea.password);
    await h.key('Enter');
    await h.hears(/^Check it.s you/);
    const box = await h.to('textbox', /code/i);
    assert.match(box.name + box.about, /code/i);
    await h.type(await s.world.code(people.bea.email));
    await h.key('Enter');
    await h.at(/^\/(?!signin)/, 20_000);
    await h.placed('once they are in');
  } },

  'joins, and is taken to what has to be put right': { who: null, go: async (h) => {
    await h.goto('/join');
    await h.to('textbox', /^Email/);
    await h.type('not an email');
    await h.to('textbox', /^Password/);
    await h.type('short');
    await h.to('button', /^Continue/);
    await h.key('Enter');
    await h.hears(/email/i);
    const at = await h.placed('after a form is sent back');
    assert.match(at.name, /^Email/, `on the first thing that's wrong: ${JSON.stringify(at)}`);
    assert.equal(at.is.invalid, 'true');
  } },

  'looks through the photos': { who: null, go: async (h) => {
    await h.goto('/lot/900101');
    await h.to('button', /^View Front/);
    await h.key('Enter');
    await h.hears(/Front|1 of/);
    await h.key('ArrowRight');
    await h.hears(/Side|2 of/);
    await h.key('ArrowRight');
    await h.hears(/Inside|3 of/);
    await h.key('Escape');
    assert.match((await h.placed('after the photos are closed')).name, /^View Front/);
  } },

  'goes somewhere by the menus at the top': { who: null, go: async (h) => {
    await h.goto('/');
    await h.to('button', /Cars & bikes/);
    await h.key('Enter');
    assert.equal((await h.on()).is.expanded, true);
    await h.to('link', /^Specialist cars/);
    await h.key('Escape');
    const at = await h.placed('after the menu is closed');
    assert.match(at.name, /Cars & bikes/);
    assert.equal(at.is.expanded, false);
    await h.key('Enter');
    await h.to('link', /^Motorbikes/);
    await h.key('Enter');
    await h.at(/motorbikes/);
    await h.hears(/Motorbikes/);
  } },

  'narrows a search': { who: null, wide: 390, go: async (h) => {
    await h.goto('/auctions?cat=cars');
    await h.to('button', /^Refine/);
    await h.key('Enter');
    await h.hears(/Refine/);
    await h.to('DisclosureTriangle', /^Make/);
    await h.key('Enter');
    await h.to('combobox', /make/i);
    await h.choose('Toyota');
    await h.key('Tab');
    await h.hears(/View [\d,]+ result|[\d,]+ result/);
    await h.to('button', /^View/);
    await h.key('Enter');
    await h.at(/make=Toyota/);
    assert.match((await h.placed('once the filters are closed')).name, /^Refine \(1\)/);
  } },

  'watches a listing, and finds it again': { who: 'annie', go: async (h, { s, people }) => {
    await h.goto('/lot/900701'.replace('900701', await one(s, `select l.id from lots l where status = 'live' and method = 'auction' and not exists (select 1 from watchlist w where w.lot_id = l.id) and seller_id <> $1 and ends_at > now() + interval '1 day' order by id desc offset 3 limit 1`, people.annie.id)));
    const button = await h.to('button', /^Add to Watchlist/);
    assert.equal(button.is.pressed ?? 'false', 'false');
    await h.key('Enter');
    await h.hears(/watch/i);
    await h.to('link', /^Watchlist/, { back: true });
    await h.key('Enter');
    await h.at(/^\/watchlist/);
    await h.hears(/Watchlist/);
  } },

  'asks a seller something': { who: 'bea', go: async (h, { s, people }) => {
    const lot = await one(s, `select id from lots where status = 'live' and method = 'auction' and seller_id is not null and seller_id <> $1 and ends_at > now() + interval '1 day' order by id desc offset 6 limit 1`, people.bea.id);
    await h.goto(`/lot/${lot}`);
    await h.to('textbox', /question/i);
    await h.type('Does it come with a second key?');
    await h.to('button', /^(Ask|Send)/);
    await h.key('Enter');
    await h.hears(/seller|asked|sent/i);
    await h.placed('once it is asked');
    assert.equal(await one(s, `select count(*)::int from lot_questions where lot_id = ${lot} and user_id = $1 and question like 'Does it come with a second key%'`, people.bea.id) >= 1, true);
  } },

  'is warned that a message reads like a scam, and reports it': { who: 'annie', go: async (h, { s }) => {
    await h.goto('/sell/dashboard');
    await h.to('button', /^Report it/);
    await h.key('Enter');
    await h.hears(/told|reported|thank/i);
    await h.placed('once it is reported');
    assert.ok(await one(s, 'select reported_at from message_warnings where id = 900831'));
  } },

  'puts money on their balance': { who: 'bea', go: async (h, { s, people }) => {
    await h.goto('/account/balance');
    await h.to('textbox', /^Amount/);
    await h.over('40');
    await h.to('button', /^Top up \$40/);
    await h.key('Enter');
    await h.hears(/\$40|on your balance|topped up/i, 20_000);
    await h.placed('once it is there');
    assert.equal(Number(await one(s, `select amount from balance_topups where user_id = $1 order by id desc limit 1`, people.bea.id)), 40);
  } },

  'writes to a business about what it is selling': { who: 'annie', go: async (h, { s, people }) => {
    await h.goto('/lot/900102');
    assert.equal((await h.to('radio', /^Email/)).is.checked, 'true');
    await h.to('textbox', /^Email the seller/);
    await h.type('Is it still for sale, and could I see it on Saturday?');
    await h.to('button', /^Send/);
    await h.key('Enter');
    await h.hears(/sent/i);
    await h.placed('once it is sent');
    assert.ok(await one(s, `select 1 from dealer_leads where lot_id = 900102 and buyer_id = $1 and message like 'Is it still for sale, and could%'`, people.annie.id));
  } },

  'tells us something': { who: null, go: async (h, { s }) => {
    await h.goto('/contact');
    await h.to('textbox', /name/i);
    await h.type('Morgan Ellery');
    await h.to('textbox', /email/i);
    await h.type('morgan@rehearsal.test');
    await h.to('textbox', /message|help/i);
    await h.type('I use a screen reader, and the photos on my listing say nothing about what is in them.');
    await h.to('button', /^Send/);
    await h.key('Enter');
    await h.hears(/thank|got it|reply|sent/i);
    await h.placed('once it is sent');
    assert.ok(await one(s, `select 1 from contact_messages where name = 'Morgan Ellery'`));
  } },

  'lists something, and pays for it from their balance': { who: 'annie', go: async (h, { s, people }) => {
    const on = async (what) => { await h.to('button', /^Save and (continue|review)/); await h.key('Enter'); await h.hears(what, 15_000); };
    await h.goto('/sell/new');
    await h.to('textbox', /^Title/);
    await h.type('2015 Honda CBR500R');
    await h.hears(/Suggested categories.*Motorbikes/i);
    await h.to('button', /^Motorbikes/);
    await h.key('Enter');
    await on(/Step 2 of 6: /);
    // (what the title said is filled in already)
    assert.equal((await h.to('textbox', /^Year/)).value, '2015');
    await h.to('textbox', /^Odometer/);
    await h.type('21500');
    await h.to('textbox', /^Engine size/);
    await h.type('471');
    await h.to('textbox', /^Colour/);
    await h.type('Red');
    await h.to('combobox', /^LAMS/);
    await h.choose('Yes');
    await h.to('button', /^Unregistered/);
    await h.key('Enter');
    await h.to('textbox', /^Description/);
    await h.type('One owner, serviced every year, never dropped. New tyres last winter and it starts first time.');
    // (sent back: what's missing is said, and there's a way back to it)
    await on(/^Add the suburb/);
    await h.to('textbox', /^Suburb/, { back: true });
    await h.type('Toowoomba');
    await h.to('combobox', /^State/);
    await h.choose('QLD');
    await h.to('textbox', /^Postcode/);
    await h.type('4350');
    await on(/Step 3 of 6: /);
    await h.to('button', /photo/i);
    await h.files('tests/fixtures/api/spin-00.jpg');
    await h.hears(/1 (photo|of)|photo 1|uploaded|added/i, 20_000);
    await on(/Step 4 of 6: /);
    await h.to('textbox', /^Start/);
    await h.over('3500');
    await on(/Step 5 of 6: /);
    await h.to('button', /^Bank transfer/);
    if (!(await h.on()).is.pressed) await h.key('Enter');
    await on(/Step 6 of 6: /);
    await h.to('textbox', /address/i);
    await h.type('14 Ridge Street');
    await h.to('textbox', /^BSB/);
    await h.over('014-111');
    await h.to('textbox', /^Account number/);
    await h.over('12345678');
    await h.ticking('button', /^(Confirm|Save|Agree|Continue)/);
    await h.key('Enter');
    await h.hears(/how.*(shown|seen)|package/i, 15_000);
    await h.to('button', /^(List|Pay)/);
    await h.key('Enter');
    await h.at(/^\/sell\/dashboard/, 20_000);
    await h.hears(/^It.s live/);
    assert.equal(await one(s, `select status from lots where seller_id = $1 and title = '2015 Honda CBR500R' order by id desc limit 1`, people.annie.id), 'live');
  } },

  'buys something at its Buy Now price': { who: 'annie', go: async (h, { s, people }) => {
    await h.goto('/lot/900104');
    await h.to('button', /^Buy Now/);
    await h.key('Enter');
    await h.hears(/Buy/);
    assert.equal((await h.to('radio', /^Pick-up from/)).is.checked, 'false');
    await h.key(' ');
    await h.ticking('button', /^(Confirm|Buy)/);
    await h.key('Enter');
    await h.at(/^\/account\/invoices\//, 15_000);
    await h.hears(/^Your purchase: /);
    await h.placed('once it is bought');
    assert.ok(await one(s, `select 1 from invoices where lot_id = 900104 and buyer_id = $1`, people.annie.id));
  } },

  'chats with a business': { who: 'annie', go: async (h, { s, people }) => {
    await h.goto('/account/chats/900300');
    await h.to('textbox', /message/i);
    await h.type('Ten o’clock would suit me.');
    await h.key('Enter');
    await h.hears(/Ten o.clock would suit me/);
    assert.match((await h.placed('once it is sent')).kind, /textbox/);
    assert.ok(await one(s, `select 1 from chat_messages where chat_id = 900300 and user_id = $1 and body like 'Ten o%'`, people.annie.id));
  } },

  'answers a buyer from a business’s inbox': { who: 'wes', go: async (h, { s }) => {
    await h.goto('/dealer/inbox');
    await h.to(/link|button/, /Annie|Arrange|viewing/i);
    await h.key('Enter');
    await h.at(/lead=\d+/);
    await h.hears(/Annie|viewing|email/i);
    await h.to(/button|combobox|radio/, /^Contacted/);
    await h.key('Enter');
    await h.hears(/contacted|saved/i);
    assert.ok(await one(s, `select count(*)::int from dealer_leads where store_id = 900001 and status = 'contacted'`) > 0);
  } },

  'one of our team deals with a report': { who: 'olive', go: async (h, { s }) => {
    await h.goto('/admin/queue');
    await h.hears(/queue/i);
    await h.to('tab', /^Listing report/);
    await h.key('Enter');
    await h.at(/kind=report/);
    await h.to('link', /^Open$/);
    await h.key('Enter');
    await h.at(/\/admin\/reports\?id=/);
    const id = Number(new URL(await h.p.run('location.href')).searchParams.get('id'));
    await h.to('button', /^Mark reviewed/);
    await h.key('Enter');
    await h.hears(/reviewed/i);
    assert.equal(await one(s, 'select status from reports where id = $1', id), 'reviewed');
    await h.placed('once it is done');
  } },
};

/** All of them, or the ones named; what went wrong in each, and how far it got. */
export const NAMES = Object.keys(JOURNEYS);
export const read = (f) => fs.readFileSync(`${ROOT}/${f}`, 'utf8');
