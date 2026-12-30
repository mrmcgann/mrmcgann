import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { KeptPages, onlySaysWhereNext, squeezed, type Page } from './kept';

const page = (text: string, status = 200): Page => ({ status, headers: [['content-type', 'text/html']], html: Buffer.from(text) });

describe('pages the server has just drawn', () => {
  it('draws one once, however many ask for it at the same moment', async () => {
    const kept = new KeptPages();
    let drawn = 0;
    const draw = async () => { drawn++; await new Promise((r) => setTimeout(r, 5)); return page('home'); };
    const all = await Promise.all(Array.from({ length: 200 }, () => kept.get('/', 10, draw)));
    expect(drawn).toBe(1);
    expect(all.every((p) => p === all[0])).toBe(true);
  });

  it('gives it again for so many seconds, then draws it afresh', async () => {
    let now = 1_000_000;
    const kept = new KeptPages(1 << 20, () => now);
    let drawn = 0;
    const draw = async () => page(`home ${++drawn}`);
    expect((await kept.get('/', 10, draw))!.html.toString()).toBe('home 1');
    now += 9_999;
    expect((await kept.get('/', 10, draw))!.html.toString()).toBe('home 1');
    now += 1;
    expect((await kept.get('/', 10, draw))!.html.toString()).toBe('home 2');
    // another address is another page
    expect((await kept.get('/help', 10, draw))!.html.toString()).toBe('home 3');
  });

  it('keeps only a page that came out right', async () => {
    const kept = new KeptPages();
    let drawn = 0;
    for (const status of [404, 500, 503]) {
      await kept.get(`/x${status}`, 10, async () => { drawn++; return page('no', status); });
      await kept.get(`/x${status}`, 10, async () => { drawn++; return page('no', status); });
    }
    expect(drawn).toBe(6);
    await expect(kept.get('/broken', 10, async () => { throw new Error('no'); })).rejects.toThrow('no');
    // and one that couldn't be drawn is tried again by whoever asks next
    expect((await kept.get('/broken', 10, async () => page('better')))!.html.toString()).toBe('better');
  });

  it('holds only so much, letting go of the ones asked for longest ago', async () => {
    const kept = new KeptPages(40_000);
    let drawn = 0;
    const draw = async () => { drawn++; return page('x'.repeat(10_000)); };
    await kept.get('/a', 60, draw);
    await kept.get('/b', 60, draw);
    await kept.get('/a', 60, draw); // asked for again: the newer of the two
    await kept.get('/c', 60, draw); // no room for three
    expect(drawn).toBe(3);
    await kept.get('/a', 60, draw);
    await kept.get('/c', 60, draw);
    expect(drawn).toBe(3);
    await kept.get('/b', 60, draw);
    expect(drawn).toBe(4);
  });

  it('squeezes a page the way the browser takes it, once', async () => {
    const p = page('<p>Tyrebiter</p>'.repeat(500));
    const br = await squeezed(p, 'gzip, deflate, br, zstd');
    expect(br.encoding).toBe('br');
    expect(brotliDecompressSync(br.body).toString()).toBe(p.html.toString());
    expect((await squeezed(p, 'br')).body).toBe(br.body);
    const zip = await squeezed(p, 'gzip');
    expect(zip.encoding).toBe('gzip');
    expect(gunzipSync(zip.body).toString()).toBe(p.html.toString());
    expect(await squeezed(p, '')).toEqual({ body: p.html, encoding: null });
    // nothing to gain on a page this short
    expect((await squeezed(page('ok'), 'br')).encoding).toBe(null);
  });

  it("only keeps one of a member's own pages when there's nothing of theirs in its address", () => {
    for (const a of ['/signin', '/signin?next=/watchlist', '/join?as=business', '/join?as=business&next=%2Fsell%2Fnew', '/signin?']) expect(onlySaysWhereNext(a)).toBe(true);
    for (const a of ['/auth/callback?code=abc', '/join?as=business&code=abc', '/balance?session=cs_1', '/signin?next=/a&token=1']) expect(onlySaysWhereNext(a)).toBe(false);
    // an address made to be slow to read
    const from = performance.now();
    expect(onlySaysWhereNext(`/join?${'as='.repeat(5000)}&x`)).toBe(false);
    expect(performance.now() - from).toBeLessThan(200);
  });
});
