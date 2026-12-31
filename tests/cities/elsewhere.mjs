// Another company's storage, for the copies kept apart from Google: as much of the way most of them are asked (Amazon S3's) as
// api/src/Tyrebiter.Api/Backups/Elsewhere.cs uses. It works out for itself what each request should be signed with, holds what it's given to its own
// sum, says until when each is locked, and never lets anything be changed or deleted while it is.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

const sha = (x) => createHash('sha256').update(x).digest();
const mac = (key, x) => createHmac('sha256', key).update(x).digest();
const enc = (x) => encodeURIComponent(x).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const xml = (x) => x.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);

export class Elsewhere {
  /** @param days how long the bucket's lock holds everything that's put in it (0: it has none) */
  constructor({ port, bucket = 'tyrebiter-kept', id = 'a-key-id', secret, region = 'ap-southeast-2', days = 35, pages = 2, log = () => {} }) {
    Object.assign(this, { port, bucket, id, secret, region, days, pages, log });
    this.objects = new Map(); this.refused = [];
  }

  async start() {
    this.server = http.createServer({ keepAliveTimeout: 620_000 }, (req, res) => void this.answer(req, res));
    await new Promise((ok) => this.server.listen(this.port, '127.0.0.1', ok));
    return this;
  }
  stop() { this.server?.closeAllConnections(); this.server?.close(); }

  /** Whether it's who it says, by working the same signature out from the request as it came. */
  signed(req, url, body) {
    const said = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(req.headers.authorization ?? '');
    if (!said) return 'MissingSecurityHeader';
    const [, id, day, region, names, signature] = said, stamp = req.headers['x-amz-date'] ?? '', sum = req.headers['x-amz-content-sha256'];
    if (id !== this.id) return 'InvalidAccessKeyId';
    if (region !== this.region) return 'AuthorizationHeaderMalformed';
    const at = Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
    if (!stamp.startsWith(day) || !(Math.abs(Date.now() - at) < 15 * 60_000)) return 'RequestTimeTooSkewed';
    if (!names.split(';').includes('host') || Object.keys(req.headers).some((h) => h.startsWith('x-amz-') && !names.split(';').includes(h))) return 'AccessDenied';
    if (sum !== sha(body).toString('hex')) return 'XAmzContentSHA256Mismatch';
    const query = [...url.searchParams].map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
    const asked = [req.method, req.url.split('?')[0], query, ...names.split(';').map((h) => `${h}:${String(req.headers[h] ?? '').trim()}`), '', names, sum].join('\n');
    const key = ['s3', 'aws4_request'].reduce(mac, mac(mac(`AWS4${this.secret}`, day), region));
    const mine = mac(key, ['AWS4-HMAC-SHA256', stamp, `${day}/${region}/s3/aws4_request`, sha(asked).toString('hex')].join('\n')).toString('hex');
    return timingSafeEqual(Buffer.from(mine), Buffer.from(signature)) ? null : 'SignatureDoesNotMatch';
  }

  async answer(req, res) {
    const url = new URL(req.url, 'http://x'), parts = [];
    for await (const d of req) parts.push(d);
    const body = Buffer.concat(parts);
    const no = (status, code) => { this.refused.push(`${req.method} ${req.url}: ${code}`); res.writeHead(status, { 'content-type': 'application/xml' }); res.end(req.method === 'HEAD' ? '' : `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>No.</Message></Error>`); };
    if (this.away) return no(503, 'SlowDown');
    const why = this.signed(req, url, body);
    if (why) return no(403, why);
    const [, bucket, ...rest] = decodeURIComponent(url.pathname).split('/'), name = rest.join('/');
    if (bucket !== this.bucket) return no(404, 'NoSuchBucket');
    const o = this.objects.get(name);
    if (req.method === 'PUT') {
      if (this.days && !req.headers['x-amz-checksum-sha256']) return no(400, 'InvalidRequest');
      if (req.headers['x-amz-checksum-sha256'] && req.headers['x-amz-checksum-sha256'] !== sha(body).toString('base64')) return no(400, 'BadDigest');
      this.objects.set(name, { body, at: new Date(), until: this.days ? new Date(Date.now() + this.days * 86_400_000) : null });
      res.writeHead(200, { etag: `"${sha(body).toString('hex').slice(0, 32)}"` });
      return res.end();
    }
    if (req.method === 'GET' && !name) {
      const all = [...this.objects.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort(), from = Number(url.searchParams.get('continuation-token') ?? 0), more = from + this.pages < all.length;
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${this.bucket}</Name><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + this.pages}</NextContinuationToken>` : ''}${all.slice(from, from + this.pages).map((k) => `<Contents><Key>${xml(k)}</Key><Size>${this.objects.get(k).body.length}</Size></Contents>`).join('')}</ListBucketResult>`);
    }
    if (!o) return no(404, 'NoSuchKey');
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.writeHead(200, { 'content-length': o.body.length, 'last-modified': o.at.toUTCString(), ...(o.until ? { 'x-amz-object-lock-mode': 'COMPLIANCE', 'x-amz-object-lock-retain-until-date': o.until.toISOString() } : {}) });
      return res.end(req.method === 'HEAD' ? undefined : o.body);
    }
    return no(403, 'AccessDenied');
  }
}
