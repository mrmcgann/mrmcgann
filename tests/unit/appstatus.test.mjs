// When the apps can't reach Tyrebiter (docs/legal-basis.md section 59): what the banner says from the status page, the
// status page's address for an app not told yet, which answers start a check and what a check found, the apps' config,
// and the words (members': plain, never the agent model's).
// node --experimental-strip-types tests/unit/appstatus.test.mjs
import fs from 'fs';
import { APP_STATUS, APP_STATUS_TIMES, appBanner, appReach, appTop, statusPageFor, troubled } from '../../src/lib/appStatus.ts';
import { STEADY, TROUBLE } from '../../src/lib/steady.ts';
import { STATUS_SITE } from '../../src/lib/statusSite.ts';
import { PAGE_STATES, STATUS_SITE_TIMES } from '../../src/lib/statusWords.ts';
import { appConfig } from '../../src/lib/appConfig.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const NOW = Date.parse('2026-12-22T15:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const page = (at, state, current = []) => ({ at, state, parts: [], current, past: [], contact: { site: 'https://tyrebiter.com.au', email: null, phone: null } });
const post = (kind, title, status) => ({ id: 1, kind, title, impact: 'major', status, parts: ['buying'], starts_at: ago(600_000), ends_at: null, resolved_at: null,
  created_at: ago(600_000), updated_at: ago(60_000), updates: [] });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- what the banner says ----------
ok('banner: a notice from GitHub first, its title alone (the page has the rest)',
  same(appBanner(page(ago(60_000), 'major', [post('incident', "Bidding isn't working", 'investigating')]), { title: 'Down for maintenance', body: 'Back at 2 pm.', at: null }, NOW),
    { title: 'Down for maintenance', line: null }));
ok('banner: a notice without words is no notice', same(appBanner(page(ago(60_000), 'ok'), { title: 'Down', body: ' ' }, NOW), { title: APP_STATUS.unreachable, line: APP_STATUS.tryAgain }));
ok('banner: the problem posted, and where it is up to', same(appBanner(page(ago(60_000), 'major', [post('incident', "Bidding isn't working", 'investigating')]), null, NOW),
  { title: "Bidding isn't working", line: 'Looking into it.' }));
ok('banner: a problem posted wins over maintenance under way, whichever is first',
  appBanner(page(ago(60_000), 'major', [post('maintenance', 'Payments upkeep', 'in_progress'), post('incident', 'Search is down', 'identified')]), null, NOW).title === 'Search is down');
ok('banner: maintenance under way, but never maintenance still to come',
  same(appBanner(page(ago(60_000), 'maintenance', [post('maintenance', 'Payments upkeep', 'in_progress')]), null, NOW), { title: 'Payments upkeep', line: 'Under way.' })
  && appBanner(page(ago(60_000), 'ok', [post('maintenance', 'Next week', 'scheduled')]), null, NOW).title === APP_STATUS.unreachable);
ok('banner: a post with no status left says to try again', appBanner(page(ago(60_000), 'major', [post('incident', 'Down', '')]), null, NOW).line === APP_STATUS.tryAgain);
ok('banner: posts still count once the page has stopped being updated', appBanner(page(ago(3600_000), 'major', [post('incident', 'Down', 'investigating')]), null, NOW).title === 'Down');
ok('banner: a page not updated for a quarter of an hour says Tyrebiter may not be working',
  appBanner(page(ago(15 * 60_000 + 1), 'ok'), null, NOW).title === STATUS_SITE.staleState && appBanner(page(ago(15 * 60_000), 'ok'), null, NOW).title === APP_STATUS.unreachable);
ok('banner: how the page says Tyrebiter is going, when it is not all working',
  appBanner(page(ago(60_000), 'minor'), null, NOW).title === PAGE_STATES.minor && appBanner(page(ago(60_000), 'major'), null, NOW).title === PAGE_STATES.major);
ok('banner: the page up to date and saying all is well, or unreadable: we can not reach Tyrebiter',
  [page(ago(60_000), 'ok'), page(ago(60_000), 'bogus'), page('soon', 'major'), null, 'x', [], {}].every((s) => same(appBanner(s, null, NOW), { title: APP_STATUS.unreachable, line: APP_STATUS.tryAgain })));
ok('banner: every title and line is plain words, never markup',
  [appBanner(page(ago(60_000), 'major', [post('incident', '<b>x</b>', 'investigating')]), null, NOW)].every((b) => b.title === '<b>x</b>'));

// ---------- the status page's address ----------
ok('status page: status.<the domain>, the www. left off', statusPageFor('https://tyrebiter.com.au') === 'https://status.tyrebiter.com.au'
  && statusPageFor('https://www.tyrebiter.com.au/x?y=1') === 'https://status.tyrebiter.com.au' && statusPageFor('https://TYREBITER.com.au:8443') === 'https://status.tyrebiter.com.au');
ok('status page: none for a phone or computer of our own, or no address', [
  'http://localhost:3000', 'http://10.0.2.2:5000', 'http://192.168.1.4', 'https://[::1]:8080', 'not a url', ''].every((u) => statusPageFor(u) === null));

// ---------- which answers start a check, and what a check found ----------
ok('trouble: no connection, or 500 and over', troubled(0) && troubled(500) && troubled(502) && troubled(503) && troubled(504)
  && ![200, 204, 304, 400, 401, 403, 404, 409, 429, 499].some(troubled));
ok('check: the API answering is fine, even with a check failing or its clock stopped',
  ['ok', 'check', 'clock'].every((h) => appReach(h, true) === 'fine' && appReach(h, false) === 'fine'));
ok('check: the API not answering is the banner when the status page answers, else offline',
  ['database', 'unreachable'].every((h) => appReach(h, true) === 'down' && appReach(h, false) === 'offline'));
ok("times: a check at most every 10 seconds, then a little later each time while it can't be reached (never more than half a minute), 10 seconds each",
  APP_STATUS_TIMES.gap === 10 && same(APP_STATUS_TIMES.again, STEADY.reads) && APP_STATUS_TIMES.again.at(-1) === 30 && APP_STATUS_TIMES.again.at(-1) <= STATUS_SITE_TIMES.refreshSeconds && APP_STATUS_TIMES.timeout === 10);

// ---------- across the top: what's wrong, how old what's on the screen is, and what can be pressed ----------
const top = (found, banner, minutes) => appTop(found, banner, minutes === null ? null : NOW - minutes * 60_000, NOW, () => '9:41 pm');
const banner = { title: 'Tyrebiter is down', line: 'Looking into it.' }, old = TROUBLE.from.replace('{time}', '9:41 pm');
ok("top: nothing while all's well and new", top('fine', null, null) === null && top('fine', null, 2) === null);
ok("top: us, with a way to see what's happening", same(top('down', banner, null), { ...banner, old: null, press: 'status' }) && same(top('down', banner, 5), { ...banner, old, press: 'status' }));
ok("top: them, with nothing to press: it carries on by itself", same(top('offline', null, 5), { title: APP_STATUS.offline, line: APP_STATUS.offlineLine, old, press: null }));
ok("top: old on its own can be loaded again", same(top('fine', null, 3), { title: null, line: null, old, press: 'reload' }));

// ---------- the apps' config carries the status page, once it's set up ----------
const env = { siteUrl: 'https://tyrebiter.com.au', phone: '', supportEmail: '', legalName: '', abn: '', testMode: false, stripe: false, sms: false, iosStore: null, androidStore: null };
ok('config: the status page once it is set up, else none', appConfig({}, { ...env, status: 'https://status.tyrebiter.com.au' }).status === 'https://status.tyrebiter.com.au'
  && appConfig({}, env).status === null && appConfig({}, { ...env, status: '' }).status === null);
const route = fs.readFileSync(new URL('../../src/app/api/app/config/route.ts', import.meta.url), 'utf8');
ok('config: the first website has no status page kept apart, so it never says one', !/status:/.test(route));
const endpoint = fs.readFileSync(new URL('../../api/src/Tyrebiter.Api/Endpoints/PublicEndpoints.cs', import.meta.url), 'utf8');
ok('config: the API says it only once it is set up, as /api/status does', endpoint.includes('Status: statusSite.Ready ? statusSite.Url : null'));

// ---------- the words ----------
const words = JSON.stringify(APP_STATUS);
ok('words: plain, about Tyrebiter, never the agent model\'s', !/\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant/i.test(words)
  && APP_STATUS.link.endsWith('›') && /Tyrebiter/.test(APP_STATUS.unreachable));
const shared = JSON.parse(fs.readFileSync(new URL('../../ios/Tyrebiter/Resources/shared.json', import.meta.url), 'utf8'));
const android = JSON.parse(fs.readFileSync(new URL('../../android/app/src/main/assets/shared.json', import.meta.url), 'utf8'));
ok('words: both apps have them, with the status page\'s own', shared.words.status.unreachable === APP_STATUS.unreachable && same(shared.words.status, android.words.status)
  && shared.words.status.staleState === STATUS_SITE.staleState && shared.words.status.staleMinutes === STATUS_SITE_TIMES.staleMinutes
  && shared.words.status.postStatuses.incident[0].label === 'Looking into it');
const cases = JSON.parse(fs.readFileSync(new URL('../fixtures/words/app.json', import.meta.url), 'utf8'));
ok('cases: both kits are held to the banner, the address, the time, the health and the checks',
  cases.appBanner.length >= 40 && cases.statusPageFor.length >= 8 && cases.serverNow.length >= 8 && cases.readHealth.length >= 10 && cases.appReach.length === 10 && cases.troubled.length >= 10
  && cases.appBanner.every((c) => same(appBanner(c.status, c.notice, c.now), c.out)));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
