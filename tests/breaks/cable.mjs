// A cable between two parts of Tyrebiter that can be cut, or stop carrying anything, while both ends are still there: how a
// database or a server goes away for real. One line each:  node tests/breaks/cable.mjs 5434=/tmp/.s.PGSQL.5433 5081=127.0.0.1:5080
// and what they're doing is changed at the control port:  curl -X POST 127.0.0.1:5098/5434/hang
//   ok     carries everything
//   cut    nothing gets through, and whoever's using it is told so straight away (connection refused, or reset)
//   hang   nothing gets through and nobody's told: what's been sent just goes nowhere
//   slow   carries everything, each piece held up by `ms` (?ms=800)
import { createServer as http } from 'node:http';
import { createConnection, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

export class Cable {
  mode = 'ok';
  ms = 500;
  #pairs = new Set();
  #server;

  constructor(from, to) {
    this.from = from;
    this.to = to;
    this.#server = createServer((near) => this.#join(near));
  }

  open() {
    return new Promise((done, fail) => this.#server.once('error', fail).listen(this.from, '127.0.0.1', () => done(this)));
  }

  /** What it does from now on, for what's already connected too. */
  set(mode, ms = this.ms) {
    this.mode = mode;
    this.ms = ms;
    for (const pair of this.#pairs) {
      if (mode === 'cut') pair.end();
      else pair.flow();
    }
  }

  close() {
    for (const pair of this.#pairs) pair.end();
    return new Promise((done) => this.#server.close(done));
  }

  #join(near) {
    if (this.mode === 'cut') return near.resetAndDestroy();
    const [host, port] = this.to.startsWith('/') ? [] : this.to.split(':');
    const far = port ? createConnection({ host, port: Number(port) }) : createConnection({ path: this.to });
    const pair = {
      end: () => { this.#pairs.delete(pair); near.resetAndDestroy(); far.destroy(); },
      // (a socket that's paused is read no further: once its end's own room is full, whoever's sending waits)
      flow: () => { for (const s of [near, far]) this.mode === 'hang' ? s.pause() : s.resume(); },
    };
    this.#pairs.add(pair);
    const carry = (a, b) => a.on('data', (piece) => {
      if (this.mode === 'hang') return a.unshift(piece), a.pause();
      if (this.mode === 'slow') return void setTimeout(() => b.writable && b.write(piece), this.ms);
      if (!b.write(piece)) { a.pause(); b.once('drain', () => pair.flow()); }
    });
    carry(near, far);
    carry(far, near);
    for (const [a, b] of [[near, far], [far, near]]) {
      a.on('error', () => {});
      a.on('end', () => b.end());
      a.on('close', () => { this.#pairs.delete(pair); b.destroy(); });
    }
    pair.flow();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cables = new Map();
  for (const line of process.argv.slice(2)) {
    const [from, to] = line.split('=');
    cables.set(from, await new Cable(Number(from), to).open());
  }
  http((req, res) => {
    const at = new URL(req.url, 'http://x');
    const [, name, mode] = at.pathname.split('/');
    const cable = cables.get(name);
    if (!cable) return res.writeHead(404).end();
    if (mode) cable.set(mode, Number(at.searchParams.get('ms')) || undefined);
    res.end(`${name} ${cable.mode}\n`);
  }).listen(5098, '127.0.0.1');
}
