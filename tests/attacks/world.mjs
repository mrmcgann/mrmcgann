// The companies we lean on, as far as this rehearsal needs them: emails that can be read here, codes to a mobile, and the list of passwords that have
// been in other sites' breaches. The API believes it's really talking to them: it's given a way out of ours (HTTPS_PROXY) and a certificate maker of our
// own (SSL_CERT_FILE). Anybody else it tries to reach is turned away and written down, so nothing in a rehearsal ever gets any further than this machine.
import { execFileSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

/** A certificate maker of our own, and one certificate from it for each of these names; made again each time and never kept. */
export function certificates(folder, names) {
  fs.mkdirSync(folder, { recursive: true });
  const at = (f) => `${folder}/${f}`, run = (...a) => execFileSync('openssl', a, { stdio: 'ignore' });
  run('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', at('maker.key'), '-out', at('maker.pem'), '-days', '2', '-subj', '/CN=A rehearsal', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
  run('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', at('site.key'), '-out', at('site.csr'), '-subj', `/CN=${names[0]}`);
  fs.writeFileSync(at('site.ext'), `basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=${names.map((n) => `DNS:${n}`).join(',')}\n`);
  run('x509', '-req', '-in', at('site.csr'), '-CA', at('maker.pem'), '-CAkey', at('maker.key'), '-CAcreateserial', '-out', at('site.pem'), '-days', '2', '-extfile', at('site.ext'));
  // what a browser's told to believe in, as it's the only thing it's asked to
  const der = execFileSync('openssl', ['x509', '-in', at('site.pem'), '-outform', 'der']);
  const spki = execFileSync('openssl', ['pkey', '-pubin', '-outform', 'der'], { input: execFileSync('openssl', ['x509', '-in', at('site.pem'), '-pubkey', '-noout']) });
  return { maker: at('maker.pem'), key: fs.readFileSync(at('site.key')), cert: fs.readFileSync(at('site.pem')), der, fingerprint: createHash('sha256').update(spki).digest('base64') };
}

export const HOSTS = ['api.resend.com', 'verify.twilio.com', 'api.twilio.com', 'api.pwnedpasswords.com', 'photos.rehearsal.test'];

export class World {
  emails = []; //  { to, subject, text, html, at }
  codes = []; //   a code to a mobile: { to, how, code, tries, at }
  texts = []; //   anything else texted: { to, text, at }
  turned = new Map(); // who else the API tried to reach, and how often
  files = new Map(); //  what's been put where photos are kept: path → { bytes, type }
  slow = 0; //  how long whoever sends our emails takes over each, in milliseconds

  /** @param breached passwords that have been in somebody else's breach */
  constructor({ certs, breached = [] }) {
    this.breached = new Map(breached.map((p) => [createHash('sha1').update(p).digest('hex').toUpperCase(), 1 + randomInt(90_000)]));
    this.inside = https.createServer({ key: certs.key, cert: certs.cert }, (req, res) => void this.answer(req, res).catch(() => res.writeHead(500).end()));
    this.out = http.createServer((_, res) => res.writeHead(403).end());
    this.out.on('connect', (req, socket, head) => {
      const host = String(req.url).split(':')[0];
      socket.on('error', () => socket.destroy());
      if (!HOSTS.includes(host)) {
        this.turned.set(host, (this.turned.get(host) ?? 0) + 1);
        return void socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
      }
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) socket.unshift(head);
      this.inside.emit('connection', socket);
    });
  }

  async start(port) {
    await new Promise((ok) => this.out.listen(port, '127.0.0.1', ok));
    return this;
  }
  stop() { this.out.closeAllConnections(); this.out.close(); this.inside.closeAllConnections(); }

  async answer(req, res) {
    const parts = [];
    for await (const d of req) parts.push(d);
    const body = Buffer.concat(parts).toString(), host = req.headers.host, path = req.url.split('?')[0];
    const say = (status, said) => res.writeHead(status, { 'content-type': typeof said === 'string' ? 'text/plain' : 'application/json' }).end(typeof said === 'string' ? said : JSON.stringify(said));
    if (host === 'photos.rehearsal.test') {
      const at = path.replace('/storage/v1/object/', '');
      if (req.method === 'GET') {
        const f = this.files.get(at);
        return f ? res.writeHead(200, { 'content-type': f.type }).end(f.bytes) : say(404, {});
      }
      if (req.method === 'DELETE') return say(200, []);
      this.files.set(at, { bytes: Buffer.concat(parts), type: req.headers['content-type'] });
      return say(200, { Key: at });
    }
    if (host === 'api.pwnedpasswords.com') {
      const start = path.split('/').pop().toUpperCase();
      return say(200, [...this.breached].filter(([h]) => h.startsWith(start)).map(([h, n]) => `${h.slice(5)}:${n}`).join('\r\n'));
    }
    if (host === 'api.resend.com') {
      if (req.method === 'GET') return say(200, { data: [{ name: 'localhost', status: 'verified' }] });
      const all = [JSON.parse(body)].flat();
      if (this.slow) await new Promise((ok) => setTimeout(ok, this.slow));
      for (const m of all) this.emails.push({ to: [m.to].flat()[0], subject: m.subject, text: m.text ?? '', html: m.html ?? '', at: Date.now() });
      return say(200, all.length === 1 && !body.startsWith('[') ? { id: randomUUID() } : { data: all.map(() => ({ id: randomUUID() })) });
    }
    const form = new URLSearchParams(body), to = form.get('To') ?? '';
    if (path.endsWith('/Verifications')) {
      // (theirs gives up on somebody asking over and over, as ours ought to have long before)
      if (this.codes.filter((c) => c.to === to && Date.now() - c.at < 600_000).length >= 5) return say(429, { code: 60203, message: 'Max send attempts reached' });
      this.codes.push({ to, how: form.get('Channel'), code: String(randomInt(1_000_000)).padStart(6, '0'), tries: 0, at: Date.now() });
      return say(201, { sid: `VE${randomUUID().replaceAll('-', '')}`, status: 'pending', to });
    }
    if (path.endsWith('/VerificationCheck')) {
      const c = this.codes.findLast((x) => x.to === to && !x.used);
      if (!c) return say(404, { code: 20404, message: 'Not found' });
      if (++c.tries > 5) return say(429, { code: 60202, message: 'Max check attempts reached' });
      const ok = c.code === form.get('Code');
      if (ok) c.used = true;
      return say(200, { status: ok ? 'approved' : 'pending', valid: ok });
    }
    if (path.endsWith('/Messages.json')) {
      this.texts.push({ to, text: form.get('Body'), at: Date.now() });
      return say(201, { sid: `SM${randomUUID().replaceAll('-', '')}`, status: 'queued' });
    }
    return say(404, {});
  }

  /** The latest email to somebody, or the latest that says this. */
  last(to, says = '') { return this.emails.findLast((m) => m.to === to && `${m.subject}\n${m.text}`.includes(says)); }

  /** The code in the latest email to somebody, once it's come: it's the first thing its subject says. */
  async code(to, after = 0) {
    for (let i = 0; i < 100; i++) {
      const m = this.emails.findLast((x) => x.to === to && x.at >= after && /^\d{6,8} /.test(x.subject));
      if (m) return /^\d+/.exec(m.subject)[0];
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error(`No code came for ${to}`);
  }

  /** And in the latest to a mobile ("0491 570 156", as it's typed). */
  mobileCode(mobile) { return this.codes.findLast((c) => c.to.endsWith(mobile.replace(/\D/g, '').slice(-9)))?.code; }
}
