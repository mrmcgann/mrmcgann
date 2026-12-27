// Security helpers: safe "next" links, refusing requests from other sites, and what goes into the admin log.
// node --experimental-strip-types tests/unit/security.test.mjs
import { safePath } from '../../src/lib/safePath.ts';
import { crossSite } from '../../src/lib/csrf.ts';
import { auditDetail } from '../../src/lib/redact.ts';
import { needsSignIn } from '../../src/lib/signinPaths.ts';
import { SECURITY_HEADERS, contentSecurityPolicy, inlineScripts, originOf } from '../../src/lib/webSecurity.ts';
import { APP_LINK_EXCLUDED, APP_LINK_PATHS, appleAppSiteAssociation, assetLinks, securityTxt } from '../../src/lib/appLinks.ts';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };

// ---------- safePath: a "next" link can only go somewhere on this site ----------
ok('safePath: a normal page', safePath('/lot/10432') === '/lot/10432');
ok('safePath: keeps the query and #', safePath('/auctions?q=hilux#top') === '/auctions?q=hilux#top');
ok('safePath: nothing → fallback', safePath(null) === '/account' && safePath('', '/watchlist') === '/watchlist');
for (const bad of ['//evil.example', '//evil.example/x', '/\\evil.example', '\\\\evil.example', 'https://evil.example', 'http:evil.example', 'javascript:alert(1)',
  'evil.example', ' /x', '/\t/evil.example', '/\n/evil.example', '/%0a', 'data:text/html,hi', '///evil.example']) {
  const r = safePath(bad, '/fallback');
  ok(`safePath: ${JSON.stringify(bad)} stays on the site`, r.startsWith('/') && !r.startsWith('//') && !r.startsWith('/\\') && !/evil\.example/.test(r.split('?')[0].slice(0, 2)) && (r === '/fallback' || !r.includes('//')), r);
}
ok('safePath: dot segments resolve on the site', safePath('/a/../../admin') === '/admin');
ok('safePath: encoded slashes stay a path', safePath('/%2F%2Fevil.example').startsWith('/%2F'));

// ---------- crossSite: another site can't use a member's sign-in ----------
// Signed-in areas are matched by whole path segments
ok('sign-in: the member areas need it', ['/account', '/account/store', '/watchlist', '/admin/stores', '/sell/dashboard', '/security/two-step'].every(needsSignIn));
ok('sign-in: public pages that share a prefix stay open', !['/security-policy', '/accounts-help', '/admins', '/sell', '/sell/dashboards', '/', '/lot/1'].some(needsSignIn));

const H = (o) => ({ get: (k) => (k.toLowerCase() in o ? o[k.toLowerCase()] : null) });
const signed = ['sb-abc-auth-token'];
const base = { cookieNames: signed, host: 'tyrebiter.com.au' };
ok('csrf: GET is never blocked', !crossSite({ ...base, method: 'GET', headers: H({ origin: 'https://evil.example' }) }));
ok('csrf: same origin POST allowed', !crossSite({ ...base, method: 'POST', headers: H({ origin: 'https://tyrebiter.com.au', host: 'tyrebiter.com.au' }) }));
ok('csrf: other origin POST blocked', crossSite({ ...base, method: 'POST', headers: H({ origin: 'https://evil.example', host: 'tyrebiter.com.au' }) }));
ok('csrf: look-alike origin blocked', crossSite({ ...base, method: 'POST', headers: H({ origin: 'https://tyrebiter.com.au.evil.example', host: 'tyrebiter.com.au' }) }));
ok('csrf: origin "null" blocked', crossSite({ ...base, method: 'POST', headers: H({ origin: 'null', host: 'tyrebiter.com.au' }) }));
ok('csrf: behind a proxy uses the forwarded host', !crossSite({ ...base, method: 'DELETE', headers: H({ origin: 'https://tyrebiter.com.au', host: 'internal:3000', 'x-forwarded-host': 'tyrebiter.com.au' }) }));
ok('csrf: no origin but cross-site fetch blocked', crossSite({ ...base, method: 'POST', headers: H({ 'sec-fetch-site': 'cross-site' }) }));
ok('csrf: no origin, same-site subdomain blocked', crossSite({ ...base, method: 'POST', headers: H({ 'sec-fetch-site': 'same-site' }) }));
ok('csrf: no origin, same-origin allowed', !crossSite({ ...base, method: 'POST', headers: H({ 'sec-fetch-site': 'same-origin' }) }));
ok('csrf: no cookie (the app, webhooks) not affected', !crossSite({ cookieNames: [], host: 'x', method: 'POST', headers: H({ origin: 'https://hooks.stripe.com' }) }));
ok('csrf: chunked sign-in cookie counts', crossSite({ cookieNames: ['sb-abc-auth-token.0'], host: 'tyrebiter.com.au', method: 'PUT', headers: H({ origin: 'https://evil.example', host: 'tyrebiter.com.au' }) }));

// ---------- auditDetail: the admin log never keeps secrets ----------
const d = auditDetail({ userId: 'u1', reason: 'x'.repeat(300), bsb: '062000', account: '12345678', payer_account: '1', password: 'p', code: '123456', dob: '1990-01-01', token: 't', api_key: 'k',
  key: 'security', value: { admin_mfa: false, nested: { deep: 1 } }, list: [1, 2, 3], amount: 500, ok: true, licence_number: 'L1' });
ok('audit: ids and amounts kept', d.userId === 'u1' && d.amount === 500 && d.ok === true);
ok('audit: long text cut', d.reason.length === 201);
ok('audit: bank details, passwords, codes, DOB, tokens, licence numbers hidden', ['bsb', 'account', 'payer_account', 'password', 'code', 'dob', 'token', 'api_key', 'licence_number'].every((k) => d[k] === '•••'), JSON.stringify(d));
ok('audit: a setting name is kept', d.key === 'security', d.key);
ok('audit: small objects one level deep', d.value.admin_mfa === false && d.value.nested === '{…}', JSON.stringify(d.value));
ok('audit: lists counted, not copied', d.list === '[3 items]');
ok('audit: not an object → empty', JSON.stringify(auditDetail('x')) === '{}' && JSON.stringify(auditDetail(null)) === '{}' && JSON.stringify(auditDetail([1])) === '{}');
ok("audit: a bank statement uploaded is never kept (it's bank details), its file name is", (() => {
  const a = auditDetail({ name: 'CSVData.csv', statementText: '18/12/2026,"+26.00","FAST TRANSFER FROM L LEDGER TU0000021"' });
  return a.statementText === '•••' && a.name === 'CSVData.csv' && auditDetail({ noAbnStatement: true }).noAbnStatement === true;
})());
ok('audit: at most 30 fields', Object.keys(auditDetail(Object.fromEntries([...Array(50)].map((_, i) => [`f${i}`, i])))).length === 30);

// ---------- the new website's headers (web/src/server.ts) ----------
ok('headers: no framing, no sniffing, no camera', SECURITY_HEADERS['X-Frame-Options'] === 'DENY' && SECURITY_HEADERS['X-Content-Type-Options'] === 'nosniff'
  && /camera=\(\)/.test(SECURITY_HEADERS['Permissions-Policy']) && /geolocation=\(\)/.test(SECURITY_HEADERS['Permissions-Policy']));
const page = `<html><head><script>if(/tb_in=/.test(document.cookie))x()</script><script src="main.js"></script>
<script type="application/json" id="ng-state">{"a":1}</script><script type="application/ld+json">{"@type":"Car"}</script>
<script type="text/javascript" id="ng-event-dispatch-contract">(()=>{})()</script><SCRIPT type='module'>m()</SCRIPT></head></html>`;
const found = inlineScripts(page);
ok('inline scripts: only the code a browser runs', JSON.stringify(found) === JSON.stringify(['if(/tb_in=/.test(document.cookie))x()', '(()=>{})()', 'm()']), JSON.stringify(found));
ok('inline scripts: each ends where a browser ends it', JSON.stringify(inlineScripts('<script>a()</script\t\n x>b()<script>c()</SCRIPT >')) === JSON.stringify(['a()', 'c()']));
ok('inline scripts: none in a plain page', inlineScripts('<p>no scripts</p>').length === 0);
const csp = contentSecurityPolicy(['abc=', 'abc=', 'def='], { https: true, media: ['https://photos.example/storage', 'not a url'] });
ok('policy: each fingerprint once', csp.includes("script-src 'self' 'sha256-abc=' 'sha256-def='"), csp);
ok('policy: never inline scripts or eval', !/script-src[^;]*'unsafe-(inline|eval)'/.test(csp), csp);
ok('policy: framing, plugins and other sites refused', ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "default-src 'self'", "connect-src 'self'"].every((d) => csp.includes(d)), csp);
ok('policy: photos from their own address when it differs', /img-src 'self' data: blob: https:\/\/photos\.example;/.test(csp) && !csp.includes('not a url'), csp);
ok('policy: HTTPS upgrade only on the live site', csp.endsWith('upgrade-insecure-requests') && !contentSecurityPolicy([], { https: false }).includes('upgrade-insecure'));
ok('origin: only web addresses', originOf('https://a.example:8443/x?y') === 'https://a.example:8443' && originOf('javascript:alert(1)') === '' && originOf('') === '');

// ---------- the apps' link files and security.txt ----------
ok('app links: none until the team id is real', appleAppSiteAssociation('') === null && appleAppSiteAssociation('abc') === null && appleAppSiteAssociation('ABCDE12345X') === null);
const aasa = appleAppSiteAssociation(' ABCDE12345 ');
ok('app links: Apple file names the app', aasa.applinks.details[0].appIDs[0] === 'ABCDE12345.au.com.tyrebiter.app' && aasa.webcredentials.apps[0] === 'ABCDE12345.au.com.tyrebiter.app');
const comps = aasa.applinks.details[0].components.map((c) => c['/']);
ok('app links: sections end in *, pages exact', comps.includes('/lot/*') && comps.includes('/account') && comps.includes('/stores') && comps.includes('/stores/*') && comps.length === APP_LINK_PATHS.length + APP_LINK_EXCLUDED.length, JSON.stringify(comps));
ok('app links: a dispute report\'s form stays on the website, left out before its section (migration 96)', aasa.applinks.details[0].components[0]['/'] === '/account/invoices/*/dispute'
  && aasa.applinks.details[0].components[0].exclude === true && comps.indexOf('/account/invoices/*') > 0);
const fp = Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, '0')).join(':');
ok('app links: Android file only with real fingerprints', assetLinks('') === null && assetLinks('nonsense') === null && assetLinks(`${fp}, bad`)[0].target.sha256_cert_fingerprints.length === 1);
ok('app links: fingerprints in capitals', assetLinks(fp)[0].target.sha256_cert_fingerprints[0] === fp.toUpperCase());
// the list is the Android app's own (its manifest's App Links), so a page the app opens is never missing
const manifest = readFileSync(new URL('../../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
const androidPaths = [...manifest.matchAll(/android:(path|pathPrefix)="([^"]+)"/g)].map((m) => m[2]);
ok('app links: the same pages as the Android app', JSON.stringify([...new Set(androidPaths)].sort()) === JSON.stringify([...APP_LINK_PATHS].sort()), JSON.stringify([...new Set(androidPaths)].sort()));
const txt = securityTxt('security@tyrebiter.example', 'https://tyrebiter.example/', new Date('2026-12-19T10:00:00Z'));
ok('security.txt: contact, canonical and policy', txt.includes('Contact: mailto:security@tyrebiter.example') && txt.includes('Canonical: https://tyrebiter.example/.well-known/security.txt')
  && txt.includes('Policy: https://tyrebiter.example/security-policy'), txt);
ok('security.txt: runs out 180 days ahead, at midnight', txt.includes('Expires: 2027-06-17T00:00:00.000Z'), txt);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
