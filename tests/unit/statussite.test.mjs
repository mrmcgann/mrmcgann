// The status page kept apart from the site (status.<domain>; docs/legal-basis.md section 56): what it shows from
// status.json and notice.json (escaped, never anything a browser would run), how it tells the API has stopped, the time it
// goes by, and the files the API puts up (no inline styles or scripts: the server's Content-Security-Policy allows none).
// node --experimental-strip-types tests/unit/statussite.test.mjs
import fs from 'fs';
import { STATUS_SITE, esc, isStale, loadStatus, readNotice, readStatus, serverNow, start, statusSiteHtml } from '../../src/lib/statusSite.ts';
import { PAGE_STATES, PART_STATES, SITE_STATUS_PAGE, STATUS_PAGE, STATUS_PARTS, STATUS_SITE_TIMES, statusHost } from '../../src/lib/statusWords.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { noticeOf, uploadOf } from '../../scripts/status-notice.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra); } };
const NOW = Date.parse('2026-12-22T03:00:00Z');
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const text = (v) => typeof v === 'function' ? text(v('Tuesday 22 December, 1:00 pm (Brisbane time)')) : typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(text).join(' ') : String(v ?? '');

const incident = { id: 12, kind: 'incident', title: "Bidding isn't working", impact: 'major', status: 'identified', parts: ['website', 'buying'], starts_at: iso(3600_000), ends_at: null,
  resolved_at: null, created_at: iso(3600_000), updated_at: iso(600_000), updates: [{ status: 'identified', body: 'We found the cause.', at: iso(600_000) }, { status: 'investigating', body: 'Looking.', at: iso(3600_000) }] };
const maintenance = { id: 11, kind: 'maintenance', title: 'Payments upgrade', impact: null, status: 'scheduled', parts: ['payments'], starts_at: '2026-12-24T00:00:00Z', ends_at: '2026-12-24T01:00:00Z',
  resolved_at: null, created_at: iso(86400_000), updated_at: iso(86400_000), updates: [{ status: 'scheduled', body: 'Off for an hour.', at: iso(86400_000) }] };
const past = { ...incident, id: 9, title: 'Emails late', impact: 'minor', status: 'resolved', parts: ['messages'], resolved_at: iso(5 * 86400_000), updates: [{ status: 'resolved', body: 'Fixed.', at: iso(5 * 86400_000) }] };
const contact = { site: 'https://tyrebiter.com.au', email: 'help@tyrebiter.example', phone: '1300 000 000' };
const status = (patch = {}) => ({ at: iso(60_000), state: 'major', parts: STATUS_PARTS.map(([key]) => ({ key, state: key === 'website' || key === 'buying' ? 'major' : 'ok' })),
  current: [incident, maintenance], past: [past], contact, ...patch });

// ---------- what it shows ----------
let h = statusSiteHtml(status(), null, NOW);
ok('shows how it is going, as /status says it', h.includes(`<p class="st-head st-major" role="status">${esc(PAGE_STATES.major)}</p>`), h.slice(0, 200));
ok("shows what's happening, then the maintenance planned, each part, the last 30 days, then the closing rule",
  [STATUS_PAGE.nowTitle, STATUS_PAGE.plannedTitle, STATUS_PAGE.partsTitle, STATUS_PAGE.pastTitle, STATUS_PAGE.closes].map((t) => h.indexOf(esc(t))).every((i, n, a) => i > 0 && (n === 0 || i > a[n - 1])));
ok('each part with its state, in order', STATUS_PARTS.every(([, label]) => h.includes(`<span class="st-name">${esc(label)}</span>`))
  && h.includes(`<span class="tag st-major">${PART_STATES.major}</span>`) && (h.match(/class="st-part"/g) || []).length === STATUS_PARTS.length);
ok('a post: its title, where it is up to and what it affects, each update with its time', h.includes("<h3>Bidding isn&#39;t working</h3>") && h.includes(esc(`Found the cause · ${STATUS_PAGE.affects(['website', 'buying'])}`))
  && h.includes('<b>Looking into it</b><p>Looking.</p>') && h.includes(esc(STATUS_PAGE.updated(iso(600_000)))));
ok("planned maintenance: when, in Brisbane time", h.includes(esc(STATUS_PAGE.when(maintenance.starts_at, maintenance.ends_at))) && h.includes('Thursday 24 December, 10:00 am to Thursday 24 December, 11:00 am (Brisbane time)'));
ok('when it was updated', h.includes(esc(STATUS_SITE.updated(STATUS_PAGE.updated(iso(60_000))))));
ok('how to reach us, and the way back to the site', h.includes('<a href="mailto:help@tyrebiter.example">Email us</a> or call <a href="tel:1300000000">1300 000 000</a>.') && h.includes('<a href="https://tyrebiter.com.au">Go to Tyrebiter</a>'));
ok('nothing in the last 30 days', statusSiteHtml(status({ past: [] }), null, NOW).includes(esc(STATUS_PAGE.noPast)));
ok("everything's working", statusSiteHtml(status({ state: 'ok', current: [], parts: [] }), null, NOW).includes(`st-ok" role="status">${esc(PAGE_STATES.ok)}`)
  && !statusSiteHtml(status({ state: 'ok', current: [] }), null, NOW).includes(esc(STATUS_PAGE.nowTitle)));

// ---------- when the API has stopped updating it ----------
const stale = statusSiteHtml(status(), null, NOW + STATUS_SITE_TIMES.staleMinutes * 60_000);
ok('a quarter of an hour on, it says Tyrebiter may not be working (and since when), not how it was going', stale.includes(esc(STATUS_SITE.staleState)) && stale.includes(esc(STATUS_SITE.stale(STATUS_PAGE.updated(iso(60_000)))))
  && !stale.includes(esc(PAGE_STATES.major)) && !stale.includes(esc(STATUS_PAGE.partsTitle)) && !stale.includes('This page was updated'));
ok('but still what was posted', stale.includes("Bidding isn&#39;t working") && stale.includes(esc(STATUS_PAGE.pastTitle)));
ok('just under a quarter of an hour is fine', !statusSiteHtml(status(), null, NOW + STATUS_SITE_TIMES.staleMinutes * 60_000 - 60_001).includes(esc(STATUS_SITE.staleState)));
ok('stale: by the times given', isStale(iso(15 * 60_000 + 1), NOW) && !isStale(iso(15 * 60_000), NOW) && isStale('not a time', NOW) && !isStale(iso(-60_000), NOW));
ok('the API writes it at least three times before the page calls it stale', STATUS_SITE_TIMES.heartbeatSeconds * 3 <= STATUS_SITE_TIMES.staleMinutes * 60 && STATUS_SITE_TIMES.refreshSeconds <= STATUS_SITE_TIMES.heartbeatSeconds);

// ---------- a notice from GitHub, and no status.json ----------
const notice = { title: 'Tyrebiter is down', body: "The site can't be reached. We're on it.", at: iso(300_000) };
h = statusSiteHtml(status(), notice, NOW);
ok('a notice comes first, with when it was posted', h.startsWith('<div class="st-notice" role="alert"><h2>Tyrebiter is down</h2>') && h.indexOf('st-notice') < h.indexOf('st-head')
  && h.includes(esc(STATUS_SITE.posted(STATUS_PAGE.updated(notice.at)))));
h = statusSiteHtml(null, notice, NOW);
ok("without status.json: the notice, then that we couldn't load it", h.includes('Tyrebiter is down') && h.endsWith(`<p class="notice">${esc(STATUS_PAGE.failed)}</p>`) && !h.includes('st-head'));
ok('without either: only that we couldn\'t load it', statusSiteHtml(undefined, undefined, NOW) === `<p class="notice">${esc(STATUS_PAGE.failed)}</p>`);
ok('a notice taken down ("null") or not one is none', readNotice(null) === null && readNotice({ title: 'x' }) === null && readNotice({ title: ' ', body: 'b' }) === null && readNotice('x') === null && readNotice([notice]) === null);
ok('a notice without a time that is one keeps its words', JSON.stringify(readNotice({ title: ' A ', body: ' B ', at: 'soon' })) === '{"title":"A","body":"B","at":null}');

// ---------- never anything a browser would run ----------
const evil = '<script>alert(1)</script><img src=x onerror=alert(1)>"\'&';
h = statusSiteHtml(status({ current: [{ ...incident, title: evil, updates: [{ status: evil, body: evil, at: iso(1) }] }], past: [{ ...past, title: evil }] }), { title: evil, body: evil, at: iso(1) }, NOW);
ok('everything from the files is escaped', !h.includes('<script') && !h.includes('<img') && h.includes('&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
for (const site of ['javascript:alert(1)', 'http://tyrebiter.com.au', 'https://x" onmouseover="a', 'data:text/html,x']) {
  ok(`the way back is only ever an https link: ${site}`, readStatus(status({ contact: { ...contact, site } }))?.contact.site === null);
}
ok('an email address that is one, a phone with digits (never a placeholder)', readStatus(status({ contact: { site: null, email: 'x" onclick="y@z.au', phone: '[1300 XXX XXX]' } }))?.contact.email === null
  && readStatus(status({ contact: { email: 'not an email', phone: '[1300 XXX XXX]' } }))?.contact.phone === null);
h = statusSiteHtml(status({ contact: { email: null, phone: '1300 000 000', site: null } }), null, NOW);
ok('a phone alone', h.includes('isn&#39;t here? Call <a href="tel:1300000000">1300 000 000</a>.') && !h.includes('Go to Tyrebiter'));
ok('nothing to reach us by: no line', !statusSiteHtml(status({ contact: null }), null, NOW).includes('st-help'));
ok('no inline styles in what it shows (the page allows none)', !/\sstyle=|\son[a-z]+=/i.test(statusSiteHtml(status(), notice, NOW)));
ok('a status.json that is not one is none', readStatus({}) === null && readStatus({ at: 'x' }) === null && readStatus([]) === null && readStatus('x') === null);
const odd = readStatus({ at: iso(1), state: 'gone', parts: [{ key: 'website', state: 'melting' }, 'x', { state: 'major' }], current: [{ kind: 'other', title: 'x' }, { kind: 'incident', title: '' }, null, { kind: 'incident', title: 'Real', parts: ['website', 3] }], past: 'x' });
ok('anything odd in it is read as nothing', odd?.state === 'ok' && odd.parts.length === 1 && odd.parts[0].state === 'ok' && odd.current.length === 1 && odd.current[0].parts.join() === 'website' && odd.past.length === 0, JSON.stringify(odd));

// ---------- the time it goes by, and reading the files ----------
const headers = (h) => ({ get: (n) => h[n.toLowerCase()] ?? null });
ok("the server's time: its Date and the Age of the CDN's copy", serverNow(headers({ date: 'Tue, 22 Dec 2026 03:00:00 GMT', age: '25' }), 1) === NOW + 25_000);
ok("the server's time: no Age, or a nonsense one", serverNow(headers({ date: 'Tue, 22 Dec 2026 03:00:00 GMT' }), 1) === NOW && serverNow(headers({ date: 'Tue, 22 Dec 2026 03:00:00 GMT', age: 'x' }), 1) === NOW);
ok("the browser's own time without a Date", serverNow(headers({}), 42) === 42 && serverNow(headers({ date: 'soon' }), 42) === 42);
const answer = (okay, body, h = {}) => Promise.resolve({ ok: okay, headers: headers(h), json: () => (body instanceof Error ? Promise.reject(body) : Promise.resolve(body)) });
let r = await loadStatus((p) => p === 'status.json' ? answer(true, status(), { date: 'Tue, 22 Dec 2026 03:10:00 GMT' }) : answer(false, null), () => 7);
ok('reads both, by the server\'s time', r.status?.state === 'major' && r.notice === null && r.now === NOW + 600_000);
r = await loadStatus(() => Promise.reject(new Error('offline')), () => 7);
ok('offline: neither, by the browser\'s time', r.status === null && r.notice === null && r.now === 7);
r = await loadStatus((p) => answer(true, p === 'status.json' ? new Error('not JSON') : notice), () => 7);
ok('a file that is not JSON is none', r.status === null && r.notice?.title === notice.title && r.now === 7);

// ---------- in the browser ----------
const box = { innerHTML: 'loading' };
let draws = 0, timer = null, fetched = [];
const html = { get innerHTML() { return box.innerHTML; }, set innerHTML(v) { draws++; box.innerHTML = v; } };
const doc = { getElementById: (id) => (id === 'tb-status' ? html : null) };
const win = { fetch: (p, o) => { fetched.push([p, o?.cache]); return answer(p === 'status.json', p === 'status.json' ? status({ at: new Date().toISOString() }) : null); }, setInterval: (f, ms) => { timer = [f, ms]; } };
start(doc, win);
await new Promise((res) => setTimeout(res, 20));
ok('draws the page once it has read the files, afresh (no-cache)', draws === 1 && box.innerHTML.includes('st-head') && fetched.length === 2 && fetched.every(([, c]) => c === 'no-cache'), JSON.stringify(fetched));
ok('and again every minute', timer?.[1] === STATUS_SITE_TIMES.refreshSeconds * 1000);
start({ getElementById: () => null }, win);
ok('without its place on the page it does nothing', fetched.length === 2);

// ---------- the files the API puts up ----------
const dir = new URL('../../api/src/Tyrebiter.Api/Status/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('files.json', dir), 'utf8')).files;
const page = fs.readFileSync(new URL('index.html', dir), 'utf8');
const named = (re) => manifest.find((f) => re.test(f.name))?.name ?? '?';
const siteJs = fs.readFileSync(new URL(named(/^status-site\./), dir), 'utf8');
ok('the page is listed last, after everything it names (and the words its script imports)', manifest.at(-1).name === 'index.html'
  && page.includes(`src="${named(/^status-site\./)}"`) && page.includes(`href="${named(/^status\..*\.css$/)}"`) && siteJs.includes(`from "./${named(/^status-words\./)}";`)
  && siteJs.trimEnd().endsWith('start(document, window);'));
ok('no inline styles or scripts on the page', !/\sstyle=|\son[a-z]+=/i.test(page) && [...page.matchAll(/<script\b([^>]*)>/g)].every((m) => /\ssrc="[^"]+"/.test(m[1])) && !/<style\b/.test(page));
ok('its words: the title, heading and what it says while it loads', page.includes(`<title>${esc(STATUS_SITE.title)}</title>`) && page.includes(`<h1>${esc(STATUS_PAGE.heading)}</h1>`) && page.includes(esc(STATUS_SITE.loading)));
ok('a file named by what is in it is kept a year; the page and the rest, briefly', manifest.every((f) => /\.[0-9a-f]{10}\.(js|css)$/.test(f.name) === /immutable/.test(f.cache)) && /max-age=300$/.test(manifest.at(-1).cache));
ok('the logo points at the site (the API fills it in)', page.includes('href="__SITE__"'));

// ---------- a notice from GitHub (scripts/status-notice.mjs) ----------
const posted = noticeOf('post', '  Tyrebiter   is down ', " The site can't be reached.\n We're on it. ", new Date(NOW));
ok('a notice: its title and message tidied, with when', posted.json === `${JSON.stringify({ title: 'Tyrebiter is down', body: "The site can't be reached. We're on it.", at: new Date(NOW).toISOString() })}\n`);
ok('the page reads it as it was posted', JSON.stringify(readNotice(JSON.parse(posted.json))) === JSON.stringify({ title: 'Tyrebiter is down', body: "The site can't be reached. We're on it.", at: new Date(NOW).toISOString() }));
ok('taking it down is "null", which the page reads as none', noticeOf('take down').json === 'null\n' && readNotice(JSON.parse(noticeOf('take down').json)) === null);
ok("a notice's title and message as a post's (status_limits())", /title needs 5 to 120/.test(noticeOf('post', 'Down', 'The site is down.').problem) && /message needs 5 to 1000/.test(noticeOf('post', 'Tyrebiter is down', 'x'.repeat(1001)).problem)
  && !noticeOf('post', 'x'.repeat(120), 'x'.repeat(1000)).problem && !!noticeOf('post', 'x'.repeat(121), 'Fine words.').problem);
ok('only post or take down', !!noticeOf('delete everything', 'Tyrebiter is down', 'The site is down.').problem && !!noticeOf(undefined).problem);
const up = uploadOf('tyrebiter-prod-status', posted.json);
ok("written as notice.json, kept 30 seconds, to that bucket only", up.url === 'https://storage.googleapis.com/upload/storage/v1/b/tyrebiter-prod-status/o?uploadType=multipart'
  && up.type === 'multipart/related; boundary=tyrebiter-status-notice' && up.body.includes('{"name":"notice.json","contentType":"application/json; charset=utf-8","cacheControl":"public, max-age=30"}')
  && up.body.includes(`\r\n\r\n${posted.json}\r\n--tyrebiter-status-notice--\r\n`) && uploadOf('a/b?c', 'null').url.includes('/b/a%2Fb%3Fc/o?'));

// ---------- the words ----------
ok('statusHost: the address as people type it', statusHost('https://status.tyrebiter.com.au/') === 'status.tyrebiter.com.au' && statusHost('HTTP://x.au') === 'x.au' && statusHost('x.au//') === 'x.au');
const members = text(STATUS_SITE) + ' ' + text(STATUS_PAGE.elsewhere);
ok('members: plain words, never "vehicle"', !/\bvehicles?\b|\bwebhook|\bbucket|\bJSON\b|\bAPI\b/i.test(members), members);
const staff = text({ ...SITE_STATUS_PAGE, n: [ACTION_WORDS.noticeDo, ACTION_WORDS.noticeOff, ACTION_WORDS.noticeFailed, ACTION_WORDS.noticeRemoved] });
ok("staff: never the agent model's words", !/\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate|\bBID reference/i.test(staff) && !/\blots?\b/i.test(staff));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
