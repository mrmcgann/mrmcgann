// Staff roles (migration 128; src/lib/staffRoles.ts; register section 75): what each person on our team can use. The
// database's lists (the roles, each page's roles, each queue kind's roles, when access pauses) are the website's word
// for word; every staff page, every staff route and every action the API answers has its roles; and the functions
// migration 128 copies are the ones they replace with only the role checks added.
import fs from 'fs';
import {
  QUEUE_ROLES, SETTING_ROLES, STAFF_ACTIONS, STAFF_LIMITS, STAFF_PAGE, STAFF_PAGES, STAFF_REFUSALS, STAFF_ROLES, STAFF_ROLE_KEYS, STAFF_ROLE_SHELL,
  cleanRoles, staffCanDo, staffCanOpen, staffHas, staffLogText, staffPageOf, staffRolesLine,
} from '../../src/lib/staffRoles.ts';
import { NEW_STAFF_PAGES, STAFF_NAV, TODAY_TILES } from '../../src/lib/staffWords.ts';
import { QUEUE_DAYS, QUEUE_KINDS } from '../../src/lib/queueWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { MARKET_PRIVACY } from '../../src/content/marketplace.ts';
const friendly = (e) => errorWords(e.message).text;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m128file = files.find((f) => f.includes('000128_staff_roles'));
const m128 = read(MIG + m128file);
// a map's latest definition (migration 128's, or a later one that adds to it: live chat, migration 137)
const latest = (fn) => files.filter((f) => f >= m128file && new RegExp(`function public\\.${fn}\\(\\)`).test(read(MIG + f))).pop();
const jsonOf = (fn) => JSON.parse(new RegExp(`function public\\.${fn}\\(\\) returns jsonb[\\s\\S]*?select '([\\s\\S]*?)'::jsonb`).exec(read(MIG + latest(fn)))[1]);
const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, [...o[k]]]));

// ---- the roles: the database's, word for word, and in words
const keys = /staff_role_keys\(\) returns text\[\][\s\S]*?select array\[([^\]]*)\]/.exec(m128)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
ok('roles: the database keeps the same, in the same order', eq(keys, [...STAFF_ROLE_KEYS]), keys);
ok("roles: the table's check allows exactly them", m128.includes(`roles <@ array[${STAFF_ROLE_KEYS.map((k) => `'${k}'`).join(', ')}]::text[]`));
const names = Object.fromEntries([...m128.matchAll(/when '([a-z]+)' then '([^']+)'/g)].map((m) => [m[1], m[2]]));
ok("roles: each one's name, as the database words it", STAFF_ROLE_KEYS.every((k) => names[k] === STAFF_ROLES[k].name), names);
ok('roles: an owner, and six that are jobs', STAFF_ROLE_KEYS[0] === 'owner' && STAFF_ROLE_KEYS.length === 7);
ok('roles: in words', staffRolesLine(['tech', 'owner', 'support']) === 'Owner, Customer support and Tech' && staffRolesLine(['finance', 'sales']) === 'Finance and Sales'
  && staffRolesLine(['marketing']) === 'Marketing' && staffRolesLine(['nope']) === '' && staffRolesLine(null) === '');
ok('roles: kept in order, each once, unknown ones left out', eq(cleanRoles(['tech', 'owner', 'owner', 'nope', 7]), ['owner', 'tech']));
ok('roles: an owner may use everything, anyone else what one of their roles is allowed, nobody anything with no roles', staffHas(['owner'], []) && staffHas(['owner'], undefined)
  && staffHas(['sales', 'tech'], ['tech']) && !staffHas(['sales'], ['tech']) && !staffHas([], ['tech']) && !staffHas(null, ['tech']));
ok('roles: what each includes is said plainly, never with an em dash', Object.values(STAFF_ROLES).every((r) => r.does.length > 20 && !r.does.includes('—')));

// ---- pages: the database's map (for staff emails and alerts) is the website's; every page in the menu and every route has one
ok("pages: the database's map is the same", eq(sorted(jsonOf('staff_page_roles')), sorted(STAFF_PAGES)), jsonOf('staff_page_roles'));
ok('pages: only roles that exist', Object.values(STAFF_PAGES).flat().every((r) => STAFF_ROLE_KEYS.includes(r) && r !== 'owner'));
ok('pages: every page in the menu has its roles', STAFF_NAV.every(([href]) => staffPageOf(href) !== null && Object.hasOwn(STAFF_PAGES, staffPageOf(href))),
  STAFF_NAV.filter(([href]) => !Object.hasOwn(STAFF_PAGES, staffPageOf(href) ?? '?')));
const routes = [...read('web/src/app/pages/admin/routes.ts').matchAll(/path: '([^']*)'/g)].map((m) => m[1].split('/')[0]).filter((p) => p !== 'lots');
ok('pages: every staff route has its roles', routes.length > 25 && routes.every((p) => Object.hasOwn(STAFF_PAGES, p)), routes.filter((p) => !Object.hasOwn(STAFF_PAGES, p)));
ok('pages: the Staff page and Security are the owners\'', eq(STAFF_PAGES.staff, []) && eq(STAFF_PAGES.security, []) && NEW_STAFF_PAGES.includes('/admin/staff'));
ok('pages: everyone on the team has the dashboard, the queue, on call and the fees', ['', 'queue', 'on-call', 'settings'].every((p) => STAFF_PAGES[p].length === 6));
ok('pages: the address a page is on', eq(['/admin', '/admin/', '/admin/listings/5?x=1#a', '/admin/health/errors/9', '/account', '/administer'].map(staffPageOf), ['', '', 'listings', 'health', null, null]));
ok('pages: an owner opens every one, anyone else what their roles include', staffCanOpen(['owner'], '/admin/staff') && staffCanOpen(['support'], '/admin/messages')
  && !staffCanOpen(['support'], '/admin/balances') && staffCanOpen(['finance'], '/admin/balances') && !staffCanOpen(['finance'], '/admin/staff') && !staffCanOpen([], '/admin')
  && !staffCanOpen(['support'], '/admin/made-up') && staffCanOpen(['owner'], '/admin/made-up') && !staffCanOpen(['owner'], '/account'));
const pageKeys = new Set();
for (const f of fs.readdirSync(new URL('../../api/src/Tyrebiter.Api/Endpoints/', import.meta.url)).filter((x) => x.startsWith('AdminEndpoints'))) {
  for (const m of read(`api/src/Tyrebiter.Api/Endpoints/${f}`).matchAll(/(?:GateAsync|AsAdminAsync|PageAsync)\(ctx, db, "([^"]*)"/g)) pageKeys.add(m[1]);
}
ok("pages: every page the API serves is one of the map's", pageKeys.size >= 25 && [...pageKeys].every((k) => Object.hasOwn(STAFF_PAGES, k)), [...pageKeys].filter((k) => !Object.hasOwn(STAFF_PAGES, k)));
ok("pages: the API never gates a staff page without saying which", !fs.readdirSync(new URL('../../api/src/Tyrebiter.Api/Endpoints/', import.meta.url))
  .some((f) => /GateAsync\(ctx, db\)/.test(read(`api/src/Tyrebiter.Api/Endpoints/${f}`))));
ok("pages: the dashboard's tiles are each a page in the map", TODAY_TILES.every((t) => Object.hasOwn(STAFF_PAGES, staffPageOf(t[2]) ?? '?')));

// ---- actions: every one the API answers has its roles, and the API checks each before it runs
const actions = new Set(['ad-image', 'ad-video', 'article-picture', 'health', 'ask', 'settings']);
for (const f of ['AdminEndpoints.cs', 'AdminEndpoints.Everyday.cs']) {
  const src = read(`api/src/Tyrebiter.Api/Endpoints/${f}`);
  const sw = f === 'AdminEndpoints.cs' ? src.slice(src.indexOf('RunAsync(HttpContext ctx')) : src.slice(src.indexOf('EverydayAsync(HttpContext ctx'), src.indexOf('private static string OrEmpty'));
  for (const m of sw.matchAll(/^ {12,16}case ((?:"[a-z-]+"(?: or )?)+)/gm)) for (const a of m[1].matchAll(/"([a-z-]+)"/g)) actions.add(a[1]);
}
ok('actions: every one the API answers has its roles', actions.size > 60 && [...actions].every((a) => a === 'settings' || Object.hasOwn(STAFF_ACTIONS, a)),
  [...actions].filter((a) => a !== 'settings' && !Object.hasOwn(STAFF_ACTIONS, a)));
ok('actions: and none the API no longer answers', Object.keys(STAFF_ACTIONS).every((a) => actions.has(a)), Object.keys(STAFF_ACTIONS).filter((a) => !actions.has(a)));
const gate = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.cs');
ok('actions: checked against the roles before each runs, and a refusal is in the admin log', gate.includes('RefusedActionAsync(ctx, db, who!.Value, action, b.Root)')
  && gate.includes('"refused: {action}"') && gate.includes('RefusedActionAsync(ctx, db, who!.Value, "health", b.Root)') && gate.includes('RefusedActionAsync(ctx, db, who!.Value, "ask", null)')
  && read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs').includes('RefusedActionAsync(ctx, db, who!.Value, "ad-image", null)'));
ok('actions: only roles that exist', Object.values(STAFF_ACTIONS).concat(Object.values(SETTING_ROLES)).flat().every((r) => STAFF_ROLE_KEYS.includes(r) && r !== 'owner'));
ok("actions: the team itself is an owner's", ['staff-add', 'staff-roles', 'staff-remove', 'staff-confirm'].every((a) => eq(STAFF_ACTIONS[a], [])));
ok("actions: money is finance's, banning trust & safety's", ['balance-adjust', 'balance-withdrawal', 'topup-record', 'listing-fee-refund', 'creator-pay', 'price-plan', 'billing'].every((a) => eq(STAFF_ACTIONS[a], ['finance']))
  && ['ban', 'member', 'membership', 'remove-bidder', 'listing-withdraw'].every((a) => eq(STAFF_ACTIONS[a], ['safety'])));
ok('actions: who can do each', staffCanDo(['finance'], 'balance-adjust') && !staffCanDo(['support'], 'balance-adjust') && staffCanDo(['owner'], 'staff-add') && !staffCanDo(['finance'], 'staff-add')
  && staffCanDo(['support'], 'queue') && staffCanDo(['marketing'], 'incident-ack') && !staffCanDo(['support'], 'made-up') && staffCanDo(['owner'], 'made-up') && !staffCanDo([], 'queue'));
ok('actions: a setting by its key (the rest are an owner\'s)', staffCanDo(['sales'], 'settings', { key: 'ads' }) && staffCanDo(['marketing'], 'settings', { key: 'newsletter' })
  && !staffCanDo(['marketing'], 'settings', { key: 'ads' }) && !staffCanDo(['finance'], 'settings', { key: 'fees' }) && !staffCanDo(['tech'], 'settings', { key: 'security' })
  && staffCanDo(['owner'], 'settings', { key: 'security' }) && !staffCanDo(['sales'], 'settings', {}));
ok("actions: Claude Code's fix goes live only when an owner says so", !staffCanDo(['tech'], 'health', { action: 'fix-merge' }) && staffCanDo(['owner'], 'health', { action: 'fix-merge' })
  && staffCanDo(['tech'], 'health', { action: 'fix-pr' }) && staffCanDo(['tech'], 'health', { action: 'run' }) && !staffCanDo(['support'], 'health', { action: 'run' }));
ok("actions: closing a member's account from a dispute report is trust & safety's too", staffCanDo(['support'], 'dispute', { closeAccount: false }) && !staffCanDo(['support'], 'dispute', { closeAccount: true })
  && staffCanDo(['support', 'safety'], 'dispute', { closeAccount: true }) && staffCanDo(['support'], 'dispute', { closeAccount: 'true' }) && !staffCanDo(['safety'], 'dispute'));
const staffRoles = read('api/src/Tyrebiter.Api/Words/StaffRoles.cs');
ok("the API's copy: Claude Code's fix goes live only when an owner says so", staffRoles.includes('a.GetValue<string>() == "fix-merge") return Has(roles, null);'));
ok('actions: the API reads the same rules (shared.json)', staffRoles.includes('Shared["staff"]') && staffRoles.includes('Map("pages")') && staffRoles.includes('Map("actions")')
  && staffRoles.includes('Map("settings")') && staffRoles.includes('GetValueKind() == JsonValueKind.True'));
const shared = JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json'));
ok('actions: shared.json carries them as they are', eq(shared.admin.staff.pages, STAFF_PAGES) && eq(shared.admin.staff.actions, STAFF_ACTIONS) && eq(shared.admin.staff.settings, SETTING_ROLES)
  && eq(shared.admin.staff.refusals, STAFF_REFUSALS));
const used = new Set();
for (const f of fs.readdirSync(new URL('../../web/src/app/pages/admin/', import.meta.url)).filter((x) => x.endsWith('.ts') && !x.endsWith('.spec.ts'))) {
  for (const m of read(`web/src/app/pages/admin/${f}`).matchAll(/staff\.can\('([a-z-]+)'/g)) used.add(m[1]);
}
ok("actions: every button the staff pages hide by role is an action with roles", used.size >= 15 && [...used].every((a) => Object.hasOwn(STAFF_ACTIONS, a)), [...used]);
ok('actions: staff access is given on the Staff page, never with the members list', !read('web/src/app/pages/admin/members.ts').includes("role: p.role === 'admin' ? 'buyer' : 'admin'")
  && read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs').includes('if (role is not null) return Refuse(StaffRoles.Word("useStaffPage"));'));

// ---- the queue: each kind's roles, the database's word for word, every kind waiting on someone
ok("queue: the database's map is the same", eq(sorted(jsonOf('staff_queue_roles')), sorted(QUEUE_ROLES)), jsonOf('staff_queue_roles'));
ok('queue: every kind has its roles', eq(Object.keys(QUEUE_ROLES).sort(), Object.keys(QUEUE_DAYS).sort()) && eq(Object.keys(QUEUE_ROLES).sort(), QUEUE_KINDS.map((k) => k.key).sort()));
ok('queue: a kind waits on the roles whose page it opens on', staffCanOpen(QUEUE_ROLES.cashout, '/admin/balances') && staffCanOpen(QUEUE_ROLES.message, '/admin/messages')
  && staffCanOpen(QUEUE_ROLES.report, '/admin/reports') && staffCanOpen(QUEUE_ROLES.check, '/admin/listings/1') && staffCanOpen(QUEUE_ROLES.risk, '/admin/users/x')
  && staffCanOpen(QUEUE_ROLES.campaign, '/admin/ads') && staffCanOpen(QUEUE_ROLES.invoicing, '/admin/invoicing') && staffCanOpen(QUEUE_ROLES.dispute, '/admin/disputes')
  && staffCanOpen(QUEUE_ROLES.make, '/admin/stores') && staffCanOpen(QUEUE_ROLES.sale, '/admin/sales-problems'));
const qd = /function public\.queue_days\(\) returns jsonb[\s\S]*?select '([^']*)'::jsonb/;
const lastQueueDays = files.filter((f) => qd.test(read(MIG + f))).pop();
ok("queue: the kinds are queue_days()'s, as the latest migration has them", eq(Object.keys(JSON.parse(qd.exec(read(MIG + lastQueueDays))[1])).sort(), Object.keys(QUEUE_ROLES).sort()), lastQueueDays);

// ---- when access pauses
ok("pausing: the database's limits", eq(JSON.parse(/staff_limits\(\) returns jsonb[\s\S]*?select '([^']*)'::jsonb/.exec(m128)[1]), STAFF_LIMITS));
ok("pausing: never an owner's", m128.includes("select case when 'owner' = any(p_roles) then null") && STAFF_ROLES.owner.does.includes('never pauses'));
ok('pausing: what staff are told', STAFF_REFUSALS.paused.idle.includes('45 days') && STAFF_REFUSALS.paused.check.includes('a year') && STAFF_ROLE_SHELL.pausedTitle.length > 10);

// ---- the database's refusals are passed through in words
ok("refusals: an owner's only", friendly({ message: "staff:only an owner can change who's on the team" }) === "Only an owner can change who's on the team.");
ok('refusals: they need an account first', friendly({ message: 'staff:nobody has a Tyrebiter account with that email address: they need to join first' })
  === 'Nobody has a Tyrebiter account with that email address: they need to join first.');
ok('refusals: not your role in the queue', friendly({ message: "queue:that isn't part of your role" }) === "That isn't part of your role.");

// ---- the Staff page's log, in words
ok('log: a change to the team in words', staffLogText('staff-add', { email: 'mia@example.com', roles: ['tech', 'finance'] }) === 'Added someone: mia@example.com (Finance and Tech)'
  && staffLogText('staff-remove', { userId: 'x', why: ' Moved on ' }) === 'Took away access. Moved on' && staffLogText('admin added', { email: 'a@x.au', roles: ['owner'] }) === 'Became staff: a@x.au (Owner)'
  && staffLogText('staff-confirm', null) === 'Confirmed access' && staffLogText('something', []) === 'something');
ok('log: the Staff page says how access stays safe', STAFF_PAGE.how.length === 4 && STAFF_PAGE.how.some((h) => h.includes('Essential Eight')));

// ---- the doors: an owner's admin is what admin access always was; anyone else's only through a request the API checked
ok("doors: is_admin() gives anyone but an owner rights only inside a checked request", m128.includes("('owner' = any(r.roles) or coalesce(current_setting('tyrebiter.staff', true), '') = (select auth.uid())::text)"));
ok("doors: the API marks a checked request for that transaction only", read('api/src/Tyrebiter.Api/Data/Db.cs').includes("set_config('tyrebiter.staff', $3, true)")
  && read('api/src/Tyrebiter.Api/Data/Db.cs').includes('who.Staff && who.UserId is { } staff ? staff.ToString() : ""'));
ok("doors: nothing else in the database sets the mark", files.filter((f) => f !== m128file).every((f) => !read(MIG + f).includes("'tyrebiter.staff'"))
  && !/set_config\('tyrebiter\.staff'/.test(m128.replace(/--[^\n]*/g, '')));
ok("doors: the first website's admin is an owner's", m128.includes("when not ('owner' = any(public.staff_roles_of((select auth.uid())))) then 'no'"));
ok("doors: setting up two-step is for anyone on the team", read('api/src/Tyrebiter.Api/Endpoints/AuthEndpoints.cs').includes("select staff_access() ->> 'access'"));

// ---- the functions migration 128 copies are the ones they replace, with only the role checks added
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
const before = (name) => {
  const f = files.filter((x) => x < m128file && fnText(read(MIG + x), name)).pop();
  return { file: f, text: fnText(read(MIG + f), name) };
};
const copies = {
  admin_queue: (t) => t.replace('  v_kinds text[];\n', '').replace('  v_kinds := staff_queue_kinds();\n', '')
    .replace('not (queue_days() ? v_kind and v_kind = any(v_kinds))', 'not (queue_days() ? v_kind)')
    .replace('left join member_risks mr on mr.user_id = q.who\n       where q.kind = any(v_kinds))', 'left join member_risks mr on mr.user_id = q.who)')
    .replace('from jsonb_each(queue_days()) k where k.key = any(v_kinds)),', 'from jsonb_each(queue_days()) k),'),
  admin_queue_take: (t) => t.replace("  if not (coalesce(p_kind, '') = any(staff_queue_kinds())) then raise exception 'queue:that isn''t part of your role'; end if;\n", ''),
  admin_queue_release: (t) => t.replace("  if not (coalesce(p_kind, '') = any(staff_queue_kinds())) then raise exception 'queue:that isn''t part of your role'; end if;\n", ''),
  admin_today: (t) => t.replace('from queue_items() q where q.kind = any(staff_queue_kinds());', 'from queue_items() q;'),
  queue_staff_email: (t) => t.replace(' and staff_can_open(id, p_link)', ''),
  queue_health_alert: (t) => t.replace(' and staff_can_open(id, p_link)', ''),
};
for (const [name, undo] of Object.entries(copies)) {
  const was = before(name), now = fnText(m128, name);
  ok(`copies: ${name} is ${was.file}'s with only the role check added`, !!now && now !== was.text && undo(now) === was.text, `${was.file}\n${undo(now ?? '')}\n---\n${was.text}`);
}
const alertBefore = before('profile_role_alert');
ok("copies: profile_role_alert keeps its alerts' titles (the owners' email filters, and the API tests')", ["'New admin: ' || coalesce(new.email, new.id::text)", "'Admin removed: ' || coalesce(new.email, new.id::text)",
  "'/admin/security', 'role:' || new.id || ':' || new.role || ':' || extract(epoch from now())::bigint, new.role = 'admin');"].every((x) => alertBefore.text.includes(x) && fnText(m128, 'profile_role_alert').includes(x)));
ok("copies: health_snapshot() keeps everything before and adds the team's counts", m128.includes('alter function public.health_snapshot() rename to health_snapshot_security;')
  && m128.includes('select public.health_snapshot_security() || ('));

// ---- Privacy says it (APP 11: access to members' details limited to the people whose job needs it)
const who = MARKET_PRIVACY.find(([h]) => h === 'Who sees what')?.[1] ?? '';
ok('privacy: each person on our team sees only what their job needs, with two-step, and what they do is logged', who.includes('each person on our team sees and does only what their job needs (the roles an owner gives them)')
  && who.includes('signs in with a code from their phone as well as their password') && who.includes('what they do in our staff tools is logged'));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
