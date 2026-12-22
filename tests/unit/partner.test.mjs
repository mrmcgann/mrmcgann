// The partner API (migration 81; src/lib/partnerApi.ts): its limits and scopes held to the database's, its fields to the
// stock file's own columns, its calls, words and errors to the API's endpoints (api/.../PartnerEndpoints.cs), where a
// listing is up to to partner_stock_doc(), and the reference's examples.
import fs from 'fs';
import * as P from '../../src/lib/partnerApi.ts';
import { STOCK_COLUMNS, STOCK_LIMITS } from '../../src/lib/stockFile.ts';
import { DISCOVER_ORDER } from '../../src/lib/marketplace.ts';
import { errorWords } from '../../src/lib/errorWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m81 = read('supabase/migrations/20261231000081_partner_api.sql');
const cs = read('api/src/Tyrebiter.Api/Endpoints/PartnerEndpoints.cs');
const words = (o) => JSON.stringify(o, (_, v) => (typeof v === 'function' ? v.toString() : v));

// limits and scopes, as the database keeps them
ok('limits: 5 connections, as partner_client_make() refuses a sixth', P.PARTNER_LIMITS.connections === 5
  && m81.includes("revoked_at is null) >= 5 then") && P.SOFTWARE_PAGE.max.includes('up to 5 pieces of software'));
ok('limits: a name of 2 to 60 characters', P.PARTNER_LIMITS.nameChars === 60 && m81.includes('char_length(v_name) not between 2 and 60'));
ok('limits: an hour\'s token, a page of 100 (200 at most), 100 leads at a time', P.PARTNER_LIMITS.tokenSeconds === 3600 && P.PARTNER_LIMITS.pageSize === 100
  && P.PARTNER_LIMITS.maxPageSize === 200 && m81.includes('least(greatest(coalesce(p_size, 100), 1), 200)') && P.PARTNER_LIMITS.leads === 100
  && m81.includes('least(greatest(coalesce(p_limit, 100), 1), 100)'));
ok('scopes: stock and leads, the database\'s two', P.PARTNER_SCOPES.map(([k]) => k).join() === 'stock,leads' && m81.includes("array['stock', 'leads']"));

// a listing's fields: the stock file's own columns, without its stock number (the address) or status (DELETE)
const fields = P.partnerFields();
ok('fields: the stock file\'s columns but stock_ref and status', fields.map((f) => f.key).join() === STOCK_COLUMNS.filter((c) => !['stock_ref', 'status'].includes(c.key)).map((c) => c.key).join());
ok('fields: photos are a list, as many as a stock file takes', fields.find((f) => f.key === 'photos')?.what.includes(`up to ${STOCK_LIMITS.photos}`));
ok('fields: each said of one listing, never a file\'s row, column or cell', fields.every((f) => !/\b(rows?|columns?|cells?|file)\b/i.test(f.what))
  && fields.find((f) => f.key === 'category').what.endsWith('Without it, a listing is a car.'), fields.filter((f) => /\b(rows?|columns?|cells?|file)\b/i.test(f.what)).map((f) => f.what));
ok('fields: those a listing needs are marked', fields.filter((f) => f.need).map((f) => f.key).join() === 'kind,description,make,year,asking_price', fields.filter((f) => f.need).map((f) => f.key));
const meta = P.partnerMetadata();
ok('metadata: every category the marketplace sells, parts too (migration 91), in its order', meta.categories.map((c) => c.key).join() === DISCOVER_ORDER.join()
  && meta.categories.every((c) => c.kinds.length > 0 && c.name.length > 0));
ok('metadata: the limits', meta.limits.photos === STOCK_LIMITS.photos && meta.limits.stockNumber === STOCK_LIMITS.refChars && meta.limits.pageSize === 200 && meta.limits.perMinute === 300);

// the calls: each in the reference is the API's own, at the same address
const mapped = [...cs.matchAll(/app\.Map(Get|Post|Put|Delete)\("([^"]+)"/g)].map((m) => `${m[1].toUpperCase()} ${m[2].replace(/\{\*?([a-z_]+)(:[a-z]+)?\}/g, '{$1}')}`);
const said = P.PARTNER_ENDPOINTS.map(([method, path]) => `${method} ${path.split('?')[0].replace('{stock_number}', '{reference}')}`);
ok('calls: every one in the reference is mapped', said.every((s) => mapped.includes(s)), { said, mapped });
ok('calls: every one mapped is in the reference (but the dashboard\'s own)', mapped.filter((m) => !m.includes('/api/dealer/')).every((m) => said.includes(m)), mapped);
ok('calls: a token for each but the token and the metadata', P.PARTNER_ENDPOINTS.filter(([, , scope]) => scope === 'public').map(([, p]) => p).join() === '/api/partner/token,/api/partner/v1/metadata');

// what the API says: every word it reads is there, and every code it answers is in the reference
const used = [...cs.matchAll(/Partner\.Words\(\$?"([a-zA-Z_.]+)(?:\{[^}]*\})?"/g)].map((m) => m[1]);
const has = (path) => path.split('.').filter(Boolean).reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), P.PARTNER_WORDS) !== undefined;
ok('words: each the API reads', used.length > 15 && used.every((u) => u.endsWith('.') ? typeof P.PARTNER_WORDS[u.slice(0, -1)] === 'object' : has(u)), used.filter((u) => !has(u)));
const codes = new Set([...cs.matchAll(/Fail\("([a-z_]+)"/g)].map((m) => m[1]).concat([...cs.matchAll(/OAuthFail\(ctx, "([a-z_]+)"/g)].map((m) => m[1])));
const listed = new Set(P.PARTNER_ERRORS.map(([c]) => c));
ok('errors: every code the API answers is in the reference', [...codes].every((c) => listed.has(c)), [...codes].filter((c) => !listed.has(c)));
ok('errors: OAuth\'s own words for each of its errors', ['invalid_request', 'unsupported_grant_type', 'invalid_client', 'invalid_scope', 'slow_down'].every((c) => typeof P.PARTNER_WORDS.oauth[c] === 'string'));
ok('errors: statuses as the API sends them', P.PARTNER_ERRORS.every(([c, status]) => (c === 'rate_limited' ? status === 429 : c.startsWith('invalid_') && c !== 'invalid_request' && c !== 'invalid_scope' ? status === 401 : true))
  && cs.includes('"full", r.Problem!, 409') && cs.includes('"running", r.Problem!, 409') && cs.includes('"not_ready", r.Problem!, 403'));
ok('errors: a connection refused in the database\'s own words', errorWords('partner:a business can connect up to 5 pieces of software. Switch one off first').text
  === 'A business can connect up to 5 pieces of software. Switch one off first.');

// where a listing is up to, as partner_stock_doc() says it
// (migration 91's, which adds a part's quantity and out of stock)
const m91 = read('supabase/migrations/20261231000091_bulk_parts.sql');
const doc = m91.slice(m91.indexOf('function public.partner_stock_doc('), m91.indexOf('$$;', m91.indexOf('function public.partner_stock_doc(')));
ok('statuses: each partner_stock_doc() gives', P.PARTNER_STATUS.every(([s]) => doc.includes(`'${s}'`)) && P.PARTNER_STATUS.length === 6);
ok('statuses: who took one down, or why', ['package', 'sold', 'software', 'file', 'stock', 'business', 'staff'].every((b) => doc.includes(`'${b}'`))
  && ['business', 'software', 'file', 'stock', 'package', 'staff'].every((b) => P.PARTNER_STATUS.find(([s]) => s === 'ended')[1].includes(b)));
ok('statuses: a part\'s Buy Now price, how many are left and sold', ["'buy_now'", "'quantity'", "'sold_count'", "'Out of stock'"].every((k) => doc.includes(k)));

// the Software page and the reference
ok('software: a connection\'s scopes in their own order', P.scopesLine(['leads', 'stock']) === 'Can use your stock and your leads.' && P.scopesLine(['leads']) === 'Can use your leads.');
ok('software: who connected it, or when', P.SOFTWARE_PAGE.madeBy('Pia Partner', '18 December 2026') === 'Connected by Pia Partner on 18 December 2026.'
  && P.SOFTWARE_PAGE.madeBy(null, '18 December 2026') === 'Connected on 18 December 2026.');
// one our team switched off (migration 106): why, and the way back, said on the Software page for 90 days
const m106 = read('supabase/migrations/20261231000106_software_switch.sql');
ok('software: one our team switched off says why, and how to connect again', P.SOFTWARE_PAGE.stoppedBy('22 December 2026', '  Its secret was posted in a public forum. ')
  === "Switched off by Tyrebiter on 22 December 2026: Its secret was posted in a public forum. Once that's sorted, connect your software again, with a new secret."
  && m106.includes("c.revoked_at > now() - interval '90 days'") && /partner_clients_stopped\(\$1\)/.test(cs));
ok('software: our team says why (5 to 300 characters), and switches it off once, in the database\'s own words',
  m106.includes("if char_length(v_why) < 5 then raise exception 'reason_needed'") && m106.includes('char_length(revoked_why) between 5 and 300')
  && m106.includes("raise exception 'partner:that connection has already been switched off'")
  && errorWords('partner:that connection has already been switched off').text === 'That connection has already been switched off.');
ok('software: as the business\'s own switch-off, its tokens go too', m106.includes('delete from partner_tokens where client = c.id'));
ok('software: the reference says we can switch one off too, telling the business why', /so can we, telling the business why/.test(P.DEVELOPER_PAGE.rules[2])
  && /suspended/.test(P.DEVELOPER_PAGE.rules[2]));
const everyday = read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Everyday.cs');
const storesPage = read('web/src/app/pages/admin/stores.ts');
ok('software: staff switch one off from Admin -> Stores, and the API takes it', storesPage.includes('action="software-off"') && everyday.includes('case "software-off":')
  && everyday.includes('admin_partner_client_off($1::bigint, $2::text)') && everyday.includes("c.revoked_why is not null and c.revoked_at > now() - interval '90 days'"));
const ex = P.partnerExamples('https://tyrebiter.example/');
// each example calls the API at the site's own address (its origin, read as a browser reads it), once
const calls = (code) => [...code.matchAll(/https?:\/\/[^\s"'\\]+/g)].map((m) => new URL(m[0])).filter((u) => u.pathname.startsWith('/api/partner/'));
ok('examples: at the site\'s address, with placeholders, never a key', ex.length === 4
  && ex.every(([, code]) => calls(code).length === 1 && calls(code)[0].origin === 'https://tyrebiter.example')
  && ex[0][1].includes('$CLIENT_ID:$CLIENT_SECRET') && ex[1][1].includes('Bearer $TOKEN') && !/tb[cst]_[A-Za-z0-9]/.test(ex.map(([, c]) => c).join()));
const body = JSON.parse(/-d '([^']+)'/.exec(ex[1][1])[1]);
ok('examples: a listing\'s body is its fields, by their keys', Object.keys(body).every((k) => fields.some((f) => f.key === k)) && fields.filter((f) => f.need).every((f) => f.key in body));
const picks = JSON.parse(/-d '([^']+)'/.exec(ex[3][1])[1]);
ok('top picks: chosen by their stock numbers, in order, as the dashboard chooses them (migration 108), so the team sees the software did',
  Array.isArray(picks.top_picks) && picks.top_picks.length === 2 && picks.top_picks.every((x) => typeof x === 'string')
  && /who\.Caller, "select store_top_picks_save\(\$1\)::text"/.test(cs) && /who\.Caller, "select store_top_picks\(\)::text"/.test(cs)
  && P.PARTNER_ENDPOINTS.filter(([, p]) => p === '/api/partner/v1/top-picks').map(([m, , scope]) => `${m} ${scope}`).join() === 'GET stock,PUT stock'
  && P.PARTNER_SCOPES.find(([k]) => k === 'stock')[2].includes('top picks'));

// the words' own rules
const all = words([P.PARTNER_WORDS, P.SOFTWARE_PAGE, P.DEVELOPER_PAGE, P.PARTNER_ENDPOINTS, P.PARTNER_ERRORS, P.PARTNER_STATUS, P.PARTNER_SCOPES]);
ok('words: never "vehicle", "Sign in" or "Join free"', !/\bvehicles?\b|\bsign in\b|join free/i.test(all), /\bvehicles?\b|\bsign in\b|join free/i.exec(all)?.[0]);
ok('words: the business answers for its software, as the seller terms say', P.DEVELOPER_PAGE.rules[0].includes('seller terms, section 11'));

console.log(`partner: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
