// the reference site's API (migration 140; src/lib/publicApi.ts): its limits word for word with the database's, the application
// form's checks and refusals as api_app_save() says them, an address it comes back to as the database reads it, the
// methods the reference lists held to the API's own routes (and never a buyer's: no bidding, buying or watching, as
// the reference site's API is since 10 April 2026), the queue's copy held to migration 137's, the staff page, the member's pages
// kept private, and the legal copy that says it.
import fs from 'fs';
import * as A from '../../src/lib/publicApi.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { STAFF_NAV, NEW_STAFF_PAGES } from '../../src/lib/staffWords.ts';
import { STAFF_ACTIONS, STAFF_PAGES, QUEUE_ROLES } from '../../src/lib/staffRoles.ts';
import { QUEUE_DAYS, QUEUE_KINDS, queueLink, queueTitle } from '../../src/lib/queueWords.ts';
import { AUDIT_TARGETS } from '../../src/lib/adminWords.ts';
import { ROBOTS_DISALLOW } from '../../src/lib/sitemap.ts';
import { NOT_COUNTED } from '../../src/lib/traffic.ts';
import { MARKET_SELLER_ACKS } from '../../src/lib/marketplace.ts';
import { LEGAL_DOCS, MARKET_API_TERMS, MARKET_API_TERMS_VERSION, MARKET_API_TERMS_VERSION_LABEL, legalDoc } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m140 = read('supabase/migrations/20261231000140_public_api.sql');
const m137 = read('supabase/migrations/20261231000137_live_chat.sql');
const routes = read('api/src/Tyrebiter.Api/Endpoints/PublicApiEndpoints.cs');
const oauth = read('api/src/Tyrebiter.Api/Endpoints/OAuthEndpoints.cs');
const program = read('api/src/Tyrebiter.Api/Program.cs');

// ---- the limits: the database's own
const limits = JSON.parse(/function public\.api_limits\(\) returns jsonb[\s\S]*?select '([^']*)'::jsonb/.exec(m140)[1].replace(/\s+/g, ' '));
ok('limits: the database\'s, word for word', JSON.stringify(limits) === JSON.stringify(A.API_LIMITS), JSON.stringify(limits));
ok('limits: the reference site\'s 1,000 calls an hour, six months unused, an hour\'s access token, ten minutes for a code',
  A.API_LIMITS.per_hour === 1000 && A.API_LIMITS.idle_days === 182 && A.API_LIMITS.access_seconds === 3600 && A.API_LIMITS.code_seconds === 600);
ok('scopes: read, or read and write; never bidding or buying', m140.includes("select array['read', 'write']") && Object.keys(A.API_ACCESS).join() === 'read,write'
  && !/BiddingAndBuying|bid|buy now/i.test(JSON.stringify(A.API_ACCESS.write.scopes)));
ok('access: never bids, buys or takes money out', A.OAUTH_PAGE.never.includes("can't bid, buy, or take money out of your balance"));

// ---- an address it comes back to: the database's pattern, and what it takes
ok('callback: the database\'s pattern', m140.includes(`p ~ '${A.API_CALLBACK_RX.source.replace(/\\\//g, '/').replace(/'/g, "''")}'`), A.API_CALLBACK_RX.source);
for (const [url, want] of [['https://app.adasoft.example/back', true], ['https://app.example.com.au:8443/oauth/back?x=1', true], ['http://app.example.com/back', false],
  ['https://app.example.com/back#frag', false], ['https://localhost/back', false], ['https://app.example.com/b ack', false], ['https://app.example.com/' + 'x'.repeat(300), false],
  ['https://10.0.0.1/back', false], ['javascript:alert(1)', false]]) {
  ok(`callback: ${url.slice(0, 50)}`, A.apiCallbackOk(url) === want);
}
ok('callbacks: one a line, each once, in order', A.apiCallbacks(' https://a.example/x \nhttps://b.example/y\n\nhttps://a.example/x').join() === 'https://a.example/x,https://b.example/y');

// ---- the form's checks, in the database's words (api_app:…, a passthrough)
const form = { name: 'Ada Lister', purpose: "Lists our customers' car parts on Tyrebiter from their stock systems.", website: 'https://adasoft.example',
  contact: 'api@adasoft.example', access: 'write', callbacks: 'https://app.adasoft.example/back', terms: true };
ok('form: a good one', A.apiAppProblem(form, true) === null);
for (const [change, want] of [[{ name: 'A' }, 'name'], [{ name: 'Tyrebiter Sync' }, 'nameWords'], [{ name: 'Ada <b>' }, 'nameWords'], [{ purpose: 'Too short' }, 'purpose'],
  [{ website: 'http://adasoft.example' }, 'website'], [{ contact: 'not an email' }, 'contact'], [{ access: '' }, 'access'], [{ callbacks: '' }, 'callbacks'],
  [{ callbacks: 'https://a.example/1\nhttps://a.example/2\nhttps://a.example/3\nhttps://a.example/4\nhttps://a.example/5\nhttps://a.example/6' }, 'callbacks'],
  [{ callbacks: 'https://a.example/1#x' }, 'callback'], [{ terms: false }, 'terms']]) {
  ok(`form: ${JSON.stringify(change).slice(0, 60)}`, A.apiAppProblem({ ...form, ...change }, true) === A.API_APP_ERRORS[want], A.apiAppProblem({ ...form, ...change }, true));
}
ok('form: a change without the terms, when our team needn\'t check it', A.apiAppProblem({ ...form, terms: false }, false) === null);
const said = (s) => s[0].toLowerCase() + s.slice(1, -1);
for (const [k, words] of Object.entries(A.API_APP_ERRORS)) {
  if (k === 'grantNotFound') continue;
  const sql = said(words).replace(/'/g, "''");
  ok(`refusal ${k}: the database says it`, m140.includes(`'api_app:${sql}'`), sql);
  ok(`refusal ${k}: passed through in its words`, errorWords(`api_app:${said(words)}`).text === words, errorWords(`api_app:${said(words)}`).text);
}
ok('review: a change to its name, what it does, its website or what it needs goes back to our team', m140.includes("v_review := a.status = 'declined' or a.name is distinct from v_name or a.purpose is distinct from v_purpose")
  && A.apiAppReview({ ...form, callbacks: ['https://app.adasoft.example/back'], status: 'approved' }, { ...form, contact: 'x@adasoft.example' }) === false
  && A.apiAppReview({ ...form, callbacks: [], status: 'approved' }, { ...form, access: 'read' }) === true
  && A.apiAppReview({ ...form, callbacks: [], status: 'declined' }, form) === true);
ok('status: a change waiting says so', A.apiAppStatus('waiting', true) === 'Changed: waiting for our team' && A.apiAppStatus('waiting', false) === 'Waiting for our team');
ok('declarations: the ones a member ticks listing by hand', A.API_ACKS === MARKET_SELLER_ACKS && /PublicApi\.Acks/.test(oauth));

// ---- the methods: the reference lists the API's own routes, and nothing a buyer does
const mapped = [...routes.matchAll(/v1\.Map(Get|Post|Put|Delete)\("([^"]+)"/g)].map(([, m, p]) => `${m.toUpperCase()} /api/v1${p.replace(/:long\}/g, '}')}`).sort();
const listed = A.API_ENDPOINTS.map(([m, p]) => `${m} ${p}`).sort();
ok('methods: the reference lists every route, and only those', JSON.stringify(mapped) === JSON.stringify(listed), mapped.filter((x) => !listed.includes(x)).concat(listed.filter((x) => !mapped.includes(x))));
ok('methods: never a buyer\'s (bidding, buying, watching, offers on others\' listings)', !listed.some((x) => /\/bid|watch|buy-now|purchase/.test(x)));
ok('methods: what each needs, the catalogue alone without a token', A.API_ENDPOINTS.filter(([, , a]) => a === 'none').map(([, p]) => p).join() === '/api/v1/catalogue'
  && A.API_ENDPOINTS.every(([m, , a]) => a === 'none' || (m === 'GET' ? a === 'read' : a === 'write')));
ok('errors: the codes the API gives', A.API_ERRORS.every(([code]) => routes.includes(`"${code}"`)), A.API_ERRORS.map(([c]) => c).filter((c) => !routes.includes(`"${c}"`)));
ok('fields: the API takes each listing field the reference lists', A.API_FIELDS.length > 30 && /PublicApi\.Fields\.Contains\(key\)/.test(routes));

// ---- tokens: kept as hashes, named so they're never mistaken for another's
ok('tokens: client IDs tba_, secrets tbs_, access tbx_, refresh tbr_', oauth.includes('"tba_" + ') && oauth.includes('"tbs_" + ') && oauth.includes('"tbx_" + ') && oauth.includes('"tbr_" + '));
ok('tokens: only hashes are kept', /StockImport\.KeyHash\(access\)/.test(oauth) && /StockImport\.KeyHash\(code\)/.test(oauth) && m140.includes("hash text primary key check (hash ~ '^[0-9a-f]{64}$')"));
ok('tokens: an application\'s token is never read as a member\'s session', program.includes('auth.StartsWith("Bearer tbx_", StringComparison.OrdinalIgnoreCase)'));
ok('tokens: PKCE with S256 only (RFC 7636)', oauth.includes('ask.Method != "S256"') && oauth.includes('Base64UrlEncoder.Encode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)))'));
ok('tokens: a refresh token traded twice stops the chain (RFC 9700)', m140.includes("delete from api_tokens where family = t.family;") && m140.includes("(v_lim->>'grace_seconds')::int"));
ok('tokens: a new password stops every application (the reference site\'s rule), without naming a column Supabase changes', m140.includes('create trigger zz_auth_users_api_forget after update on auth.users')
  && m140.includes('create trigger zz_signin_api_forget after update of password_hash on signin.accounts'));

// ---- the queue: migration 137's queue_items(), with the API applications waiting added, and nothing else changed
const fn = (m) => m.slice(m.indexOf('create or replace function public.queue_items()'), m.indexOf('$$;', m.indexOf('create or replace function public.queue_items()')) + 3);
const block = fn(m140).match(/  union all\n  -- an API application waiting for our team \(migration 140\)[\s\S]*?not coalesce\(o\.suspended, false\)\n/)?.[0] ?? '';
ok('queue_items(): migration 137\'s, with API applications added', block.length > 200 && fn(m140).replace(block, '') === fn(m137), block.slice(0, 80));
ok('queue: two business days, by tech', QUEUE_DAYS.apiapp === 2 && QUEUE_ROLES.apiapp.join() === 'tech' && m140.includes('"apiapp": ["tech"]') && m140.includes('"apiapp": 2}'));
ok('queue: its words and where it opens', QUEUE_KINDS.some((k) => k.key === 'apiapp') && JSON.stringify(queueLink({ kind: 'apiapp', id: '7', facts: {} })) === '{"path":"/admin/api-apps","query":{"a":"7"}}'
  && queueTitle({ kind: 'apiapp', id: '7', facts: { name: 'Ada Lister' } }).includes('Ada Lister'));

// ---- our team's page
ok('staff: the page, tech\'s, on the new website only', STAFF_NAV.some(([h]) => h === '/admin/api-apps') && NEW_STAFF_PAGES.includes('/admin/api-apps')
  && STAFF_PAGES['api-apps'].join() === 'tech' && STAFF_ACTIONS['api-app'].join() === 'tech' && m140.includes('"api-apps": ["tech"]'));
ok('staff: the admin log names the application', AUDIT_TARGETS.includes('appId'));
ok('staff: a decision says how it was checked or why, 5 to 300 characters', m140.includes("if char_length(v_note) < 5 or char_length(v_note) > 300 then raise exception 'reason_needed'"));
ok('staff: suspending stops every member\'s access', /p_do = 'suspend'[\s\S]*?delete from api_grants where app_id = a\.id;/.test(m140));

// ---- the member's pages: private, never in search or counted
const server = read('web/src/server.ts');
const appRoutes = read('web/src/app/app.routes.ts');
ok('pages: API applications, allowing one and the reference', appRoutes.includes("path: 'account', loadChildren") && read('web/src/app/pages/member/routes.ts').includes("path: 'api'") && appRoutes.includes("path: 'oauth/authorise'") && appRoutes.includes("path: 'developers/api'"));
ok('pages: allowing one is never kept, found or counted', /signin\|join\|forgot\|reset\|auth\|oauth\|account/.test(server) && ROBOTS_DISALLOW.includes('/oauth/') && NOT_COUNTED.test('/oauth/authorise'));
ok('pages: the account menu carries only the menu\'s name', read('web/src/app/shared/account-nav.ts').includes("from '@/lib/apiMenu'") && !read('web/src/app/shared/account-nav.ts').includes("@/lib/publicApi"));

// ---- the API terms and the rest of the legal copy
const T = JSON.stringify(MARKET_API_TERMS);
ok('API terms: numbered 1 to 9 in order, ids their own', MARKET_API_TERMS.map(([, t]) => Number(t.split('.')[0])).join() === '1,2,3,4,5,6,7,8,9'
  && MARKET_API_TERMS.every(([id]) => id.startsWith('a-')));
ok('API terms: the version, in the label, the database and at the end', MARKET_API_TERMS_VERSION === '2026-12-25' && MARKET_API_TERMS_VERSION_LABEL === 'Version 25 December 2026'
  && MARKET_API_TERMS.at(-1)[2].at(-1) === 'This version: 25 December 2026.' && LEGAL_DOCS['api-terms'].version === MARKET_API_TERMS_VERSION_LABEL);
ok('API terms: the consumer law can\'t be excluded', T.includes('Nothing in these terms excludes, restricts or changes any right you have under the Australian Consumer Law'));
ok('API terms: the reference site\'s use cases (businesses\' own listings, never buyer tools, scraping or price monitoring)', /isn’t for personal use, buyer tools/.test(T) && /monitoring prices/.test(T));
ok('API terms: members\' details under the Privacy Act, kept safe (OWASP), breaches told', /Privacy Act/.test(T) && /OWASP Top 10/.test(T) && /within 72 hours/.test(T));
ok('API terms: never a member\'s password', /Never ask a member for their Tyrebiter password/.test(T));
ok('API terms: 30 days\' notice of a change that stops it working', /at least 30 days before a change/.test(T));
ok('API terms: filled, with no tokens left', !/\{\{/.test(JSON.stringify(legalDoc('api-terms', {}, { legalName: 'T', abn: '1', phone: '1', email: 'a@b.c', siteUrl: 'https://tyrebiter.com.au' }).sections)));
const seller = JSON.stringify(LEGAL_DOCS['seller-terms'].content);
ok('seller terms: applications a member allows', /<b>Applications you allow\.<\/b>/.test(seller) && /href=\\"\/api-terms\\"/.test(seller));
const website = JSON.stringify(LEGAL_DOCS['website-terms'].content);
ok('website terms: software a member allows through the API isn\'t scraping', /software a business member allows through our API/.test(website));
const help = JSON.stringify(LEGAL_DOCS.help.content);
ok('help: using your own software, and stopping an application', help.includes('Can I use my own software to list on Tyrebiter?') && help.includes('How do I stop an application using my account?')
  && help.includes('{{DOMAIN}}/developers/api'));
const privacy = JSON.stringify(LEGAL_DOCS.privacy.content);
ok('privacy: what an application you allow sees, and what we keep', /application/.test(privacy) && /API/.test(privacy));

console.log(`publicapi: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
