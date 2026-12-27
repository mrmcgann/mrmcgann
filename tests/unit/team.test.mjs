// Team log-ins (migration 80; src/lib/teamWords.ts): the roles and what each can use, held to the database's own
// (dealer_rights(), dealer_role_name(), dealer_role_can()); which dealer dashboard pages need which right; the activity
// list in words; and the menus that lead there.
import fs from 'fs';
import * as T from '../../src/lib/teamWords.ts';
import { DEALER_NAV } from '../../src/lib/dealerWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m80 = read('supabase/migrations/20261231000080_team_logins.sql');
const m81 = read('supabase/migrations/20261231000081_partner_api.sql');
const m84 = read('supabase/migrations/20261231000084_watchlist_offers.sql');
const m88 = read('supabase/migrations/20261231000088_spins.sql');
const m105 = read('supabase/migrations/20261231000105_offer_switch.sql');
const m108 = read('supabase/migrations/20261231000108_top_picks.sql');
const m137 = read('supabase/migrations/20261231000137_live_chat.sql');
const m139 = read('supabase/migrations/20261231000139_online_shops.sql');
const text = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// the roles, word for word with the database's
const fnIn = (m, name) => m.slice(m.indexOf(`function public.${name}(`), m.indexOf('$$;', m.indexOf(`function public.${name}(`)));
// each function's latest definition (dealer_rights() since 360° spins, migration 88; dealer_role_can() since the online
// shop, migration 139)
const fn = (name) => fnIn([m139, m137, m108, m105, m88, m84, m80].find((m) => m.includes(`function public.${name}(`)), name);
ok('roles: the database\'s four, in order', T.TEAM_ROLES.map((r) => r.id).join() === 'owner,manager,sales,stock'
  && m80.includes("check (role in ('manager', 'sales', 'stock'))") && T.INVITE_ROLES.map((r) => r.id).join() === 'manager,sales,stock');
for (const r of T.TEAM_ROLES) {
  ok(`roles: ${r.id}'s rights are dealer_rights()'`, fn('dealer_rights').includes(`when '${r.id}' then array[${r.rights.map((x) => `'${x}'`).join(', ')}]`), r.rights);
  ok(`roles: ${r.id}'s name is dealer_role_name()'`, fn('dealer_role_name').includes(`when '${r.id}' then '${r.name}'`), r.name);
  ok(`roles: what ${r.id} can use is dealer_role_can()'`, fn('dealer_role_can').includes(`when '${r.id}' then '${r.can.replace(/'/g, "''")}'`), r.can);
}
ok('roles: only the owner has the store (its page, package and payments)', T.TEAM_ROLES.filter((r) => r.rights.includes('store')).map((r) => r.id).join() === 'owner');
ok('roles: every role sees the numbers', T.TEAM_ROLES.every((r) => r.rights.includes('reports')));
ok('roles: names and sentences', T.roleName('sales') === 'Sales' && T.roleName('boss') === '' && T.roleCan('stock') === 'The dashboard and reports, stock uploads, the online shop, top picks and 360° spins'
  && T.roleCan(null) === '' && T.hasRight({ rights: ['reports', 'leads'] }, 'leads') && !T.hasRight({ rights: ['reports'] }, 'leads') && !T.hasRight(null, 'reports'));

// which pages need which right; the menu has the team
ok('pages: the inbox and its offers, the enquiry forms, stock uploads and software need theirs; the rest are the numbers', T.pageRight('/dealer/inbox') === 'leads'
  && T.pageRight('/dealer/offers') === 'leads'
  && T.pageRight('/dealer/enquiry-forms') === 'settings' && T.pageRight('/dealer/upload') === 'stock' && T.pageRight('/dealer/software') === 'settings'
  && T.pageRight('/dealer/spins') === 'spins'
  && T.pageRight('/dealer') === 'reports'
  && T.pageRight('/dealer/team') === 'reports' && T.pageRight('/dealer/stock') === 'reports' && T.pageRight('/dealer/inboxes') === 'reports');
ok('pages: each needing a right is in the dealer menu, with the team', T.DEALER_PAGE_RIGHTS.every(([p]) => DEALER_NAV.some(([h]) => h === p))
  && DEALER_NAV.some(([h, w]) => h === '/dealer/team' && w === T.TEAM_PAGE.menu));
ok('pages: the routes the database checks are the ones the menu hides', m80.includes("perform dealer_need('leads')") && m80.includes("perform dealer_need('settings')")
  && m88.includes("dealer_need('spins')") && fn('dealer_need').includes("when 'spins' then"));
// 360° spins (migration 88): every role, as each of the reference site's roles with its 360° spins app
ok('roles: every role takes 360° spins', T.TEAM_ROLES.every((r) => r.rights.includes('spins')));

// the activity list in words
const line = (action, detail = {}) => T.activityLine({ who: 'Sue Staff', action, detail });
ok('activity: who did what', line('invite', { email: 'kim@x.example', role: 'stock' }) === 'Sue Staff invited kim@x.example as Stock'
  && line('invite_again', { email: 'kim@x.example' }) === 'Sue Staff sent the invitation to kim@x.example again'
  && line('invite_cancel', { email: 'kim@x.example' }) === 'Sue Staff cancelled the invitation to kim@x.example'
  && line('join', { role: 'sales' }) === 'Sue Staff joined the team as Sales' && line('decline') === 'Sue Staff declined the invitation'
  && line('role', { name: 'Kim Staff', role: 'manager' }) === 'Sue Staff made Kim Staff Manager'
  && line('remove', { name: 'Kim Staff' }) === 'Sue Staff removed Kim Staff from the team' && line('leave') === 'Sue Staff left the team'
  && line('leave', { own_store: true }) === 'Sue Staff left the team to open a store of their own'
  && line('lead', { title: '2019 Toyota HiLux SR5', status: 'contacted' }) === 'Sue Staff marked an email about the 2019 Toyota HiLux SR5 as Contacted'
  && line('lead', { title: '2019 Toyota HiLux SR5', note: true }) === 'Sue Staff wrote a note on an email about the 2019 Toyota HiLux SR5'
  && line('answer', { title: '2019 Toyota HiLux SR5' }) === 'Sue Staff answered a question on the 2019 Toyota HiLux SR5'
  && line('forms') === 'Sue Staff changed the enquiry forms' && line('listing_text') === 'Sue Staff changed the standard listing text' && line('stock_file', { name: 'stock.csv' }) === 'Sue Staff brought in the stock file stock.csv'
  && line('stock_file') === 'Sue Staff brought in a stock file' && line('stock_settings') === 'Sue Staff changed the stock settings'
  && line('feed_key') === 'Sue Staff made a new key for the dealer feed' && line('feed_key_remove') === 'Sue Staff took the dealer feed\'s key away'
  && line('something_new') === 'Sue Staff made a change' && T.activityLine({ who: '', action: 'decline', detail: {} }) === 'Someone declined the invitation');
// watchlist offers (migration 84): what was sent and to how many, never who
ok('activity: an offer to the members watching a listing', line('offer', { title: '2019 Toyota HiLux SR5', n: 12, what: '$2,000 off' })
  === 'Sue Staff sent an offer ($2,000 off) to the 12 members watching the 2019 Toyota HiLux SR5'
  && line('offer', { title: '2019 Toyota HiLux SR5', n: 1, what: '"Free rego transfer"' }) === 'Sue Staff sent an offer ("Free rego transfer") to the member watching the 2019 Toyota HiLux SR5'
  && /'offer', jsonb_build_object\('title', l\.title, 'lot', p_lot, 'n', cardinality\(v_users\),\s+'what', v_words->>'what'\)/.test(fn('watch_offer_send')));
// connected software (migration 81): connecting it and switching it off, and what it does by its own name
ok('activity: connected software', line('api_connect', { name: 'DealerSoft DMS', scopes: ['leads', 'stock'] }) === 'Sue Staff connected the software DealerSoft DMS'
  && line('api_disconnect', { name: 'DealerSoft DMS' }) === 'Sue Staff switched off the software DealerSoft DMS'
  && line('lead', { title: '2019 Toyota HiLux SR5', status: 'contacted', via: 'LeadDesk' }) === 'LeadDesk (software) marked an email about the 2019 Toyota HiLux SR5 as Contacted'
  && line('answer', { title: '2019 Toyota HiLux SR5', via: 'LeadDesk' }) === 'LeadDesk (software) answered a question on the 2019 Toyota HiLux SR5');
// one switched off by our team (migration 106): Tyrebiter, never the staff member's name (dealer_team() says "Someone")
ok('activity: software our team switched off', T.activityLine({ who: 'Someone', action: 'api_disconnect', detail: { name: 'DealerSoft DMS', tyrebiter: true } })
  === 'Tyrebiter switched off the software DealerSoft DMS' && line('api_disconnect', { name: 'DealerSoft DMS', tyrebiter: 'yes' }) === 'Sue Staff switched off the software DealerSoft DMS');
// 360° spins (migration 88): which listing, never the pictures
ok('activity: 360° spins', line('spin', { title: '2019 Toyota HiLux SR5', frames: 36 }) === 'Sue Staff added a 360° spin to the 2019 Toyota HiLux SR5'
  && line('spin_again', { title: '2019 Toyota HiLux SR5' }) === 'Sue Staff made the 360° spin of the 2019 Toyota HiLux SR5 again'
  && line('spin_remove', { title: '2019 Toyota HiLux SR5' }) === 'Sue Staff took the 360° spin off the 2019 Toyota HiLux SR5');
// the database's list as it stands (migration 88 widened 81's, as 84 and 86 did)
const actions = /add constraint store_activity_action_check check \(action in \(([^)]*)\)\)/.exec(m88)?.[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1)) || [];
const first = /action text not null check \(action in \(([^)]*)\)\)/.exec(m80)?.[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1)) || [];
ok('activity: every action the database keeps has its words', actions.length === 22 && first.every((x) => actions.includes(x))
  && actions.every((x) => !line(x, { email: 'a@b.c', role: 'sales', name: 'N', title: 'T', status: 'new' }).endsWith('made a change')), actions);

// the refusals in words
ok('refusals: a role that doesn\'t include it', errorWords("dealer_right:your role on this business's team doesn't include the inbox. Ask its owner or a manager").text
  === "Your role on this business's team doesn't include the inbox. Ask its owner or a manager.");
ok('refusals: the team\'s own', errorWords("store_team:you're on another business's team. Leave it first, from Business teams").text
  === "You're on another business's team. Leave it first, from Business teams.");
ok('refusals: the business teams page says the database\'s words before Accept is pressed',
  errorWords(`store_team:${fn('team_invite_answer').match(/'store_team:(you have a store of your own[^']*(?:''[^']*)*)'/)[1].replace(/''/g, "'")}`).text === T.TEAMS_PAGE.ownStore
  && fn('team_invite_answer').includes("you''re on another business''s team. Leave it first") && T.TEAMS_PAGE.oneTeam('Stella Motors')
    === "You're on the Stella Motors team. To accept another business's invitation, leave that team first.");

// the words: a day, never a vehicle, never a password shared
ok('words: a day in words', T.teamDay('2026-12-20T05:00:00Z') === '20 December 2026' && T.TEAM_PAGE.joined('2026-12-20T05:00:00Z') === 'Joined 20 December 2026');
ok('words: never "vehicle"', !/\bvehicles?\b/i.test(text([T.TEAM_PAGE, T.TEAMS_PAGE, T.TEAM_SHELL, T.TEAM_ROLES])));
ok('words: each person their own log-in', T.TEAM_PAGE.lede.includes('their own log-in') && T.TEAM_PAGE.lede.includes('nobody shares a password'));
ok('words: the places used', T.TEAM_PAGE.places(3, 30) === '3 of 30 places used, counting invitations waiting.' && m80.includes('a team has up to 30 people'));

console.log(`team: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
