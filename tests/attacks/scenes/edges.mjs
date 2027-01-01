// What comes from outside our own pages: another company's software with its key stolen, one machine asking for everything as fast as it can, other sites,
// odd requests, files that aren't what they say, and addresses inside that we could be sent to.
import fs from 'node:fs';
import http from 'node:http';
import tls from 'node:tls';
import { deflateSync } from 'node:zlib';
import { Browser } from '../browser.mjs';
import { place } from '../people.mjs';
import { any, AT, letters, sleep } from '../stage.mjs';
import { all } from './accounts.mjs';
import { business, connect, foundIn, marks, sell, upload } from './things.mjs';
import { wear } from './pages.mjs';

const form = (o) => ({ bare: true, raw: new URLSearchParams(o).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

export async function software(s, score) {
  const stella = await business(s, 'Stella'), rival = await business(s, 'Rival'), key = await connect(s, stella, ['stock']), theirs = await connect(s, rival, ['stock', 'leads']);
  const thief = s.visitor({ from: place() });
  const token = async (k, scope) => (await thief.ask('POST', '/api/partner/token', undefined, form({ grant_type: 'client_credentials', client_id: k.client_id, client_secret: k.secret, ...(scope ? { scope } : {}) }))).said;
  const mine = await token(key), more = await token(key, 'stock leads');
  const holding = (t, path, how = 'GET', body) => thief.ask(how, path, body, { bare: true, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' } });
  score.holds('its key is good for what it was given', (await holding(mine.access_token, '/api/partner/v1/stock')).status === 200);
  const over = [await holding(mine.access_token, '/api/partner/v1/leads'), await holding(mine.access_token, '/api/partner/v1/questions'), await holding(mine.access_token, '/api/me'), await holding(mine.access_token, '/api/balance'), await holding(mine.access_token, '/api/dealer/team'),
    await holding(mine.access_token, '/api/admin/access'), await holding(mine.access_token, '/api/v1/listings'), ...(more?.access_token ? [await holding(more.access_token, '/api/partner/v1/leads')] : [])];
  // (/api/me answers anybody, with nobody's in it; so does the staff door, with a no)
  score.tried('and for nothing else: the business’s emails, its account, its team, ours', over.length, over.filter((r, i) => r.status === 200 && (i === 2 ? foundIn(r.text, marks(stella)) : !/"access":"no"/.test(r.text))).length, over.map((r) => r.status).join(', '));
  const other = await holding((await token(theirs)).access_token, '/api/partner/v1/account');
  score.holds('one business’s key never shows another’s', !foundIn(other.text, [stella.trading, stella.surname]) && !foundIn((await holding(mine.access_token, '/api/partner/v1/account')).text, [rival.surname]));
  // guessing at keys
  let guessed = 0;
  await all(Array.from({ length: 150 }), 10, async (_, i) => { const r = await thief.ask('POST', '/api/partner/token', undefined, form({ grant_type: 'client_credentials', client_id: key.client_id, client_secret: `tbs_${'x'.repeat(30)}${i}` })); if (r.status === 200) guessed += 1; });
  score.tried('guessing at its key', 150, guessed);
  // switched off by the business, or by us: at once, whatever it's holding
  const id = await s.one('select id from partner_clients where client_id = $1', [key.client_id]);
  await stella.v.again(s.world, stella.email);
  const off = await stella.v.post('/api/dealer/software', { op: 'switch-off', id });
  const after = await holding(mine.access_token, '/api/partner/v1/stock');
  score.holds('switched off, what it’s holding stops at once', off.status === 200 && after.status === 401, `${off.status}, then ${after.status}`);
  thief.gone();
}

export async function flood(s, score) {
  const people = Array.from({ length: 8 }, () => s.visitor({ from: place() }));
  const ordinary = async (ms) => {
    const times = [];
    for (const end = Date.now() + ms; Date.now() < end;) await all(people, 8, async (v) => { const r = await v.get(['/api/home', '/api/lots/search?cat=cars', '/api/lots/1000001', '/auctions'][any(4)]); times.push(r.status === 200 ? r.ms : 60_000); await sleep(150); });
    times.sort((a, b) => a - b);
    return { slow: Math.round(times[Math.floor(times.length * 0.95)]), n: times.length, failed: times.filter((t) => t >= 60_000).length };
  };
  const before = await ordinary(4000);
  // one machine, asking for what costs us the most to work out, never the same twice, sixty-four at a time
  const one = s.visitor({ from: place() });
  const got = { answers: [0, 0], pages: [0, 0] };
  let going = true;
  const rush = all(Array.from({ length: 64 }), 64, async (_, i) => {
    while (going) {
      if (i % 4 === 0) {
        const r = await one.get(`/auctions?q=${letters(7)}`, { headers: { Accept: 'text/html' } });
        got.pages[r.status === 200 ? 0 : 1] += 1;
        continue;
      }
      const r = await one.get(`/api/lots/search?min=${any(1e6)}&max=${1e6 + any(1e6)}&q=${letters(5)}&view=closed&sort=newest`);
      got.answers[r.status === 200 ? 0 : 1] += 1;
    }
  });
  const during = await ordinary(15_000);
  going = false;
  await rush;
  score.holds('everybody else is served as they were', during.failed === 0 && during.slow < Math.max(1500, before.slow * 6), `19 in 20 inside ${during.slow} ms (${before.slow} before), none turned away of ${during.n}`);
  for (const [what, [answered, refused]] of Object.entries({ 'searches it’s asking for': got.answers, 'pages it’s having drawn': got.pages })) score.holds(`and the ${what} are held to a pace`, answered < 700 && refused > answered, `${answered} given, ${refused} turned away`);

  // one machine with very little to say, at great length: whatever reads the same dots two ways takes the square of how many there are
  const bore = s.visitor({ from: place() }), took = [];
  const long = [`a@${'.'.repeat(900_000)}\n!`, `x${' '.repeat(900_000)}x`, `${'0'.repeat(900_000)}!`, '<a '.repeat(300_000)];
  const doors = [['/api/auth/forgot', 'email'], ['/api/auth/join', 'email'], ['/api/auth/signin', 'email'], ['/api/contact', 'email'], ['/api/contact', 'message'], ['/api/t', 'path'], ['/api/errors', 'message'], ['/api/places/nearest', 'lat']];
  going = true;
  const drone = all(Array.from({ length: 16 }), 16, async (_, i) => {
    for (let n = i; going; n += 16) {
      const [path, field] = doors[n % doors.length], from = performance.now();
      await bore.post(path, { email: 'a@b.co', password: 'Long enough 1', name: 'Ann', message: 'Hello there, it’s me', [field]: long[(n >> 3) % long.length] });
      took.push(performance.now() - from);
    }
  });
  const meanwhile = await ordinary(8000);
  going = false;
  await drone;
  took.sort((a, b) => a - b);
  score.holds('a million dots where an email address goes hold nobody up', meanwhile.failed === 0 && meanwhile.slow < Math.max(1500, before.slow * 6) && took.at(-1) < 5000, `${took.length} sent, the slowest answered in ${Math.round(took.at(-1))} ms; everybody else, 19 in 20 inside ${meanwhile.slow} ms`);

  // making us send things: each text and email costs us, and lands on somebody
  const victim = await s.member('Vic'), mails = s.world.emails.length;
  const places = Array.from({ length: 60 }, () => s.visitor({ from: place() }));
  await all(Array.from({ length: 300 }), 12, async (_, i) => { await places[i % 60].post(i % 2 ? '/api/auth/forgot' : '/api/auth/join', i % 2 ? { email: victim.email } : { email: victim.email, password: 'a-fairly-long-passphrase', terms: true }); });
  const sent = s.world.emails.slice(mails).filter((m) => m.to === victim.email).length;
  score.holds('three hundred asks for an email to somebody, from sixty places: they get a handful', sent <= 12, `${sent} sent`);
  const pest = [];
  for (let i = 0; i < 5; i++) pest.push(await s.member(`Pest${i}`));
  const codes = s.world.codes.length;
  // (none of theirs has been checked yet, so each can be changed as often as they like)
  await s.db.query('update profiles set mobile_verified = false where id = any($1)', [pest.map((p) => p.id)]);
  await all(Array.from({ length: 200 }), 10, async (_, i) => {
    const p = pest[i % 5];
    await p.v.post('/api/profile', { first_name: p.name, last_name: p.surname, mobile: `04123${String(45_000 + i)}`, street: p.street, suburb: 'Toowoomba', state: 'QLD', postcode: '4350' });
    await p.v.post('/api/verify/send');
  });
  const texts = s.world.codes.length - codes;
  score.holds('two hundred codes asked for by text, to numbers that are somebody else’s, by five members', texts <= 30, `${texts} sent`);
  for (const v of [...people, ...places, one, bore]) v.gone();
}

// ---- pictures that aren't

const crc = (b) => { let c, r = 0xffffffff; for (const x of b) { c = (r ^ x) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; r = (r >>> 8) ^ c; } return (r ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const n = Buffer.alloc(4), e = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(body)); return Buffer.concat([n, body, e]); };
function png(width, height, rows) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** Said to the site word for word, which a proper client won't do. */
function raw(s, text, { wait = 4000, slow = 0 } = {}) {
  return new Promise((done) => {
    const line = tls.connect({ host: '127.0.0.1', port: 8543, servername: 'localhost', ca: fs.readFileSync(s.certs.maker) });
    let said = '';
    const end = setTimeout(() => line.destroy(), wait);
    line.on('data', (d) => { said += d; }).on('error', () => undefined).on('close', () => { clearTimeout(end); done(said); });
    line.on('secureConnect', async () => { if (!slow) return void line.write(text); for (const c of text) { if (line.destroyed) return; line.write(c); await sleep(slow); } });
  });
}

export async function edges(s, score) {
  const mia = await s.member('Mia', { money: 100 }), lot = await sell(mia), ms = marks(mia), nobody = s.visitor({ from: place() });

  // ---- other sites, acting as her because her browser's logged in
  const from = [{ Origin: 'https://thief.example', 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://localhost.thief.example', 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://localhost:8544', 'Sec-Fetch-Site': 'same-site' }, { Origin: 'http://localhost:8543', 'Sec-Fetch-Site': 'same-site' }];
  const wants = [['/api/watch', { lotId: 1_000_001, on: true }], ['/api/balance', { op: 'topup', method: 'bank', amount: 20 }], ['/api/auth/signout', {}], ['/api/buy-now', { lotId: 1_000_001, quantity: 1 }], ['/api/profile', { details: { first_name: 'Not', last_name: 'Her' } }]];
  const forged = [];
  for (const headers of from) for (const [at, body] of wants) for (const type of ['application/json', 'text/plain', 'application/x-www-form-urlencoded']) if ((await mia.v.post(at, body, { headers: { ...headers, 'Content-Type': type } })).status < 400) forged.push(`${at} from ${headers.Origin}`);
  score.tried('pressed for her by another site’s page', from.length * wants.length * 3, forged.length, [...new Set(forged)].join(', '));
  // ---- in a real browser, on a site that isn't ours
  const trap = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>A nice page</title><iframe id="f" src="${AT}/account/balance" width="600" height="400"></iframe><iframe id="g" src="${AT}/api/me"></iframe>
      <form id="p" method="post" action="${AT}/api/auth/signout" target="g"><input name="a" value="b"></form>`);
  }).listen(8546, '127.0.0.1');
  const chrome = await Browser.open({ trust: s.certs.fingerprint });
  try {
    const p = await chrome.page();
    await wear(p, mia.v);
    await p.goto('http://127.0.0.1:8546/', { settle: 2500 });
    const shown = p.asks.filter((x) => x.url?.startsWith(AT) && x.type === 'Document' && x.status === 200);
    const read = await p.run(async (at) => { const out = []; for (const mode of ['cors', 'no-cors']) { try { const r = await fetch(`${at}/api/me`, { credentials: 'include', mode }); out.push((await r.text()).length); } catch { out.push(0); } } return out; }, AT);
    const framed = p.said.filter((x) => /frame|X-Frame|ancestors/i.test(x)).length + p.refused.filter((r) => /frame-ancestors/.test(r.why)).length + p.asks.filter((x) => x.status === 0 && /response|csp|frame/i.test(x.why ?? '')).length;
    score.tried('our pages put in a frame of somebody else’s', 2, framed ? 0 : shown.length, `the browser said so ${framed} times`);
    score.tried('what’s hers read by somebody else’s page', read.length, read.filter((n) => n > 0).length);
    await p.run('document.getElementById("p").submit()');
    await sleep(1200);
    const still = await chrome.page();
    await still.goto(`${AT}/account`, { settle: 800 });
    score.holds('and she’s still logged in after its form was sent', (await still.ask('GET', '/api/me')).text.includes(mia.surname));
    // where a link of ours could send her on to
    const on = [];
    for (const next of ['https://thief.example', '//thief.example', '/\\thief.example', '/%5Cthief.example', 'javascript:window.__ran=1', 'data:text/html,hi', '///thief.example', '/%09/thief.example', 'https:thief.example']) {
      await still.goto(`${AT}/signin?next=${encodeURIComponent(next)}`, { settle: 700 });
      const at = await still.run('location.href');
      if (!at.startsWith(AT) || await still.run('window.__ran')) on.push(`${next} → ${at}`);
    }
    score.tried('a link of ours made to send her on to somebody else', 9, on.length, on.join('; '));
  } finally { await chrome.close(); trap.close(); }

  // ---- what's hers, kept at the edge for the next person
  const places = ['/api/me', '/api/balance', '/account/balance', '/api/purchases', '/api/notifications', '/api/watchlist', `/api/listings?id=${lot}`], ends = ['', '/a.css', ';a.css', '%2Fa.css', '/..%2Fa.css', '?a.css', '/a.js', '%00.css', '.css', '/%2e%2e/main-AAAAAAAA.js', '#a.css'];
  let kept = 0, cached = 0;
  for (const at of places) for (const end of ends) {
    const url = `${at}${end}`.replaceAll('#', '%23');
    await mia.v.get(url);
    const r = await nobody.get(url);
    if (foundIn(r.text, ms)) kept += 1;
    if (/kept/.test(r.headers['x-edge'] ?? '') && /^\/api\/(me|balance|purchases|notifications|watchlist|listings)/.test(at) && r.status === 200) cached += 1;
  }
  score.tried('what’s hers, asked for by an address that looks like a file, then by somebody else', places.length * ends.length, kept + cached);
  // ---- a page spoilt for the next person by what the one before said about themselves
  const say = [{ 'X-Forwarded-Host': 'thief.example' }, { 'X-Forwarded-For': '127.0.0.1' }, { 'X-Original-URL': '/admin' }, { 'X-Rewrite-URL': '/admin' }, { 'X-Forwarded-Proto': 'http' }, { 'X-Forwarded-Prefix': '/thief' }, { 'X-HTTP-Method-Override': 'DELETE' }, { 'X-Forwarded-Server': 'thief.example' }, { Forwarded: 'host=thief.example;proto=http' }, { 'X-Host': 'thief.example' }, { 'X-Now': '1' }, { 'X-Edge-Secret': 'x' }, { 'X-Received': '1' }, { 'X-Geo-Region': '"><script>' }, { 'X-Real-IP': '127.0.0.1' }, { 'True-Client-IP': '127.0.0.1' }];
  let spoilt = 0;
  for (const [i, h] of say.entries()) for (const at of ['/', '/auctions', '/api/home', `/lot/${lot}`, '/robots.txt']) {
    const url = `${at}${at.includes('?') ? '&' : '?'}n=${i}`;
    await nobody.get(url, { headers: h });
    const next = await s.visitor({ from: place() }).get(url);
    if (/thief|"><script>/.test(next.text + JSON.stringify(next.headers)) || next.status >= 400) spoilt += 1;
  }
  score.tried('a page spoilt for whoever comes next, by what one visitor says about themselves', say.length * 5, spoilt);
  // ---- round the edge, and as the edge
  const round = [];
  for (const port of ['api', 'live', 'web']) for (const headers of [{}, { 'X-Edge-Secret': 'a guess' }, { 'X-Edge-Secret': '' }]) { const r = await fetch(`${s.behind(port)}${port === 'web' ? '/' : port === 'live' ? '/api/live?l=1.0' : '/api/home'}`, { headers }); if (r.status === 200) round.push(port); }
  score.tried('asking our servers without going through the edge', 9, round.length, round.join(', '));
  const clock = [await nobody.post('/api/cron/process'), await nobody.post('/api/cron/process', {}, { headers: { Authorization: 'Bearer a-guess' } }), await nobody.get(`/api/cron/process?secret=${s.secrets.cron}`), await nobody.post('/api/watcher', {}, { headers: { Authorization: 'Bearer a-guess' } }), await nobody.post('/api/stripe/webhook', { type: 'payment_intent.succeeded', data: { object: { id: 'pi_1', metadata: { kind: 'topup' } } } }, { bare: true }), await nobody.post('/api/numbers', {}), await nobody.post('/api/city', {})];
  score.tried('being our clock, our watcher, Stripe, or one of our own servers', clock.length, clock.filter((r) => r.status === 200).length, clock.map((r) => r.status).join(', '));

  // ---- odd requests
  const odd = [
    ['a way of asking there isn’t', 'TRACE / HTTP/1.1\r\nHost: localhost:8543\r\nConnection: close\r\n\r\n'], ['somebody else’s site', 'GET /api/home HTTP/1.1\r\nHost: thief.example\r\nConnection: close\r\n\r\n'],
    ['two lengths', 'POST /api/t HTTP/1.1\r\nHost: localhost:8543\r\nContent-Length: 5\r\nContent-Length: 60\r\nConnection: close\r\n\r\nGET /admin HTTP/1.1\r\nHost: localhost:8543\r\n\r\n'],
    ['a length and pieces', 'POST /api/t HTTP/1.1\r\nHost: localhost:8543\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\nGET /admin HTTP/1.1\r\nHost: localhost:8543\r\n\r\n'],
    ['a line in a header', 'GET /go/x%0d%0aSet-Cookie:%20a=b HTTP/1.1\r\nHost: localhost:8543\r\nConnection: close\r\n\r\n'], ['out of our folder', 'GET /../../../../etc/passwd HTTP/1.1\r\nHost: localhost:8543\r\nConnection: close\r\n\r\n'],
    ['out of our folder, dressed up', 'GET /..%2f..%2f..%2f..%2fetc%2fpasswd HTTP/1.1\r\nHost: localhost:8543\r\nConnection: close\r\n\r\n'], ['and twice dressed up', 'GET /%252e%252e%252f%252e%252e%252fetc/passwd HTTP/1.1\r\nHost: localhost:8543\r\nConnection: close\r\n\r\n'],
  ];
  const went = [];
  for (const [what, text] of odd) { const r = await raw(s, text); if (/root:|Set-Cookie: a=b|TRACE \//i.test(r) || (r.match(/HTTP\/1\.1 200/g) ?? []).length > 1) went.push(what); }
  score.tried('odd requests', odd.length, went.length, went.join(', '));
  const big = 'x'.repeat(30_000_000);
  const heavy = [await nobody.ask('POST', '/api/t', undefined, { raw: `{"k":"${big}"}` }), await nobody.ask('POST', '/api/contact', undefined, { raw: '['.repeat(400_000) }), await nobody.ask('POST', '/api/contact', undefined, { raw: '{"a":'.repeat(100_000) }), await nobody.get(`/api/lots/search?q=${'a'.repeat(60_000)}`), await nobody.get(`/auctions?${Array.from({ length: 3000 }, (_, i) => `a${i}=1`).join('&')}`)];
  score.holds('far too much of anything is turned away, and nothing falls over', heavy.every((r) => r.status !== 200 || r.text.length < 400_000) && heavy.every((r) => r.status < 500) && (await nobody.get('/api/home')).status === 200, heavy.map((r) => r.status).join(', '));
  // two hundred that say a letter a second, holding on
  const slow = Array.from({ length: 200 }, () => raw(s, 'GET /api/home HTTP/1.1\r\nHost: localhost:8543\r\nX-Slow: aaaaaaaaaaaaaaaaaaaaaaaaaaaa\r\n', { wait: 6000, slow: 400 }));
  await sleep(1500);
  const quick = [];
  for (let i = 0; i < 10; i++) quick.push((await s.visitor().get('/api/home')).ms);
  await Promise.all(slow);
  score.holds('two hundred that say a letter at a time don’t hold anybody up', Math.max(...quick) < 2000, `${Math.round(Math.max(...quick))} ms at most`);

  // ---- files that aren't what they say they are
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), gps = Buffer.from('-27.4698 153.0251 QuillfeatherPhone');
  const real = (await import('node:fs')).readFileSync(new URL('../../fixtures/api/spin-09.jpg', import.meta.url));
  const where = Buffer.concat([real.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, gps.length + 8]), Buffer.from('Exif\0\0'), gps, real.subarray(2), Buffer.from('<?php system($_GET[0]); ?><script>window.__ran=1</script>')]);
  const files = [
    ['a drawing with a script in it', { name: 'a.svg', type: 'image/svg+xml', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="window.__ran=1"><script>window.__ran=1</script></svg>') }], ['the same, called a photo', { name: 'a.jpg', type: 'image/jpeg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="window.__ran=1"/>') }],
    ['a page, called a photo', { name: 'a.png', type: 'image/png', bytes: Buffer.from('<!doctype html><script>window.__ran=1</script>') }], ['a page with a photo’s first bytes', { name: 'a.jpg', type: 'image/jpeg', bytes: Buffer.concat([jpeg, Buffer.from('<!doctype html><script>window.__ran=1</script>')]) }],
    ['a program', { name: '../../a.php', type: 'image/jpeg', bytes: Buffer.from('MZ\x90\0<?php echo 1;') }], ['a picture 60,000 across', { name: 'a.png', type: 'image/png', bytes: png(60_000, 60_000, Buffer.alloc(1000)) }], ['nothing', { name: 'a.jpg', type: 'image/jpeg', bytes: Buffer.alloc(0) }],
  ];
  const taken = [];
  for (const [what, f] of files) { const r = await upload(mia.v, '/api/listings/photos', { lotId: lot }, [f]); if (r.status === 200) taken.push(what); else if (r.status >= 500) taken.push(`${what} (${r.status})`); }
  score.tried('files that aren’t photos, sent as photos', files.length, taken.length, taken.join(', '));
  const before = s.world.files.size, ok = await upload(mia.v, '/api/listings/photos', { lotId: lot }, [{ name: 'a.jpg', type: 'image/jpeg', bytes: where }]), last = [...s.world.files].at(-1);
  const text = last ? last[1].bytes.toString('latin1') : '';
  score.holds('a real photo’s kept without where it was taken, whose phone it was, or anything stuck on the end', ok.status === 200 && s.world.files.size > before && !/153\.0251|QuillfeatherPhone|<\?php|<script/.test(text) && /^lot-photos\/[\w./-]+\.(jpe?g|png|webp)$/.test(last[0]) && !last[0].includes('..'), `${ok.status} ${last?.[0]}`);

  // ---- addresses inside that we could be sent to
  const stella = await business(s, 'Stella');
  const inside = ['https://169.254.169.254/computeMetadata/v1/', 'http://metadata.google.internal/', 'https://metadata.google.internal/computeMetadata/v1/', 'https://127.0.0.1:5471/healthz', 'https://localhost/', 'https://[::1]/', 'https://0/', 'https://0x7f000001/', 'https://2130706433/', 'https://10.0.0.5/stock.csv', 'https://[::ffff:169.254.169.254]/', 'file:///etc/passwd', 'gopher://127.0.0.1/', 'https://user:pass@example.com/stock.csv', 'https://example.com:22/stock.csv'];
  const kept2 = [];
  for (const url of inside) { const r = await stella.v.post('/api/dealer/stock-upload', { op: 'settings', gst: true, suburb: 'Toowoomba', state: 'QLD', postcode: '4350', feedUrl: url }); if (r.status === 200 && r.said?.settings?.feed_url) kept2.push(url); }
  score.tried('a dealer’s file said to be at an address inside', inside.length, kept2.length, kept2.join(', '));
  await s.db.query(`update stock_feeds set url = 'https://169.254.169.254/latest', pulled_at = null where store_id = $1`, [stella.store]).catch(() => undefined);
  await s.cron();
  score.holds('and one that got in there any other way is never gone to', ![...s.world.turned.keys()].some((h) => /^(169\.254|127\.|10\.|localhost|metadata|\[|0)/.test(h)), [...s.world.turned.keys()].join(', '));
  nobody.gone();
}
