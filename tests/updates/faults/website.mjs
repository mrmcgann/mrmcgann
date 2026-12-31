// What's wrong with a bad version of the website, for rehearsing updates: loaded into the real server as it starts
// (NODE_OPTIONS=--import=…). FAULTS, a comma between them: fail=0.2 (that share of pages can't be drawn), slow=900 (each takes that much
// longer), files (a page names a script that was never put with the rest), after=20 (none of it until it's been up that many seconds).
import http from 'node:http';

const what = Object.fromEntries((process.env.FAULTS || '').split(',').filter(Boolean).map((x) => x.split('=')));
const up = Date.now();
const page = (res) => !/^\/healthz/.test(res.req?.url ?? '') && Date.now() - up >= Number(what.after ?? 0) * 1000;
const { writeHead, end } = http.ServerResponse.prototype;
if (what.fail) {
  http.ServerResponse.prototype.writeHead = function (status, ...rest) {
    return writeHead.call(this, page(this) && Math.random() < Number(what.fail) ? 500 : status, ...rest);
  };
}
if (what.slow || 'files' in what) {
  http.ServerResponse.prototype.end = function (body, ...rest) {
    if (!page(this)) return end.call(this, body, ...rest);
    if ('files' in what && Buffer.isBuffer(body) && !this.getHeader('content-encoding')) {
      body = Buffer.from(body.toString().replace(/main-[A-Za-z0-9_-]{8}\.js/g, 'main-NEVERPUT.js'));
      this.setHeader('content-length', body.length);
    }
    if (what.slow) { setTimeout(() => end.call(this, body, ...rest), Number(what.slow)); return this; }
    return end.call(this, body, ...rest);
  };
}
