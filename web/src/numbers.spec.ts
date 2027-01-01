import { kindOf, Numbers } from './numbers';

type Sent = { id: string; version: string; told: boolean; slots: { at: number; asked: number; failed: number; times: number[] }[]; pages: ({ at: number; part: string } & Record<string, number>)[] };

describe('what this server has drawn, for the update that\'s going up', () => {
  const start = 1_800_000_003_000;
  function server(answers: () => Promise<void> = async () => {}) {
    const sent: Sent[] = [];
    let now = start;
    const n = new Numbers('web-00002-abc', async (body) => { sent.push(JSON.parse(body) as Sent); await answers(); }, () => now);
    return { n, sent, on: (ms: number) => { now += ms; } };
  }

  it('counts pages ten seconds at a time: how many, how many it couldn\'t, and how long the ones it drew took', async () => {
    const { n, sent, on } = server();
    n.count(200, 12); n.count(200, 25); n.count(200, 26); n.count(404, 90); n.count(500, 40); n.count(200, null); n.count(200, 60_000);
    on(10_000);
    n.count(200, 300);
    await n.save();
    expect(sent[0]).toMatchObject({ version: 'web-00002-abc', told: false });
    expect(sent[0]!.slots).toEqual([
      { at: start / 1000 - 3, asked: 7, failed: 1, times: [2, 1, 1, 0, 0, 0, 0, 0, 0, 1] },
      { at: start / 1000 + 7, asked: 1, failed: 0, times: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0] },
    ]);
  });

  it('counts them by the minute and by kind too, and the website\'s own files it couldn\'t give', async () => {
    const { n, sent, on } = server();
    n.count(200, 12, 'home'); n.count(200, 1_700, 'home'); n.count(200, null, 'home'); n.count(200, 4_000, 'listing'); n.count(404, 30, 'listing'); n.count(503, 10_000, 'search');
    n.file(404); n.file(503);
    on(60_000);
    n.count(200, 20, 'home');
    n.count(404, 20, null);
    await n.save();
    expect(sent[0]!.slots.reduce((all, s) => all + s.asked, 0)).toBe(8);
    const at = Math.floor(start / 60_000) * 60;
    expect(sent[0]!.pages).toEqual([
      { at, part: 'home', asked: 3, missing: 0, failed: 0, slow: 1, crawl: 0, ms: 1_712 },
      { at, part: 'listing', asked: 2, missing: 1, failed: 0, slow: 1, crawl: 1, ms: 4_030 },
      { at, part: 'search', asked: 1, missing: 0, failed: 1, slow: 0, crawl: 0, ms: 0 },
      { at, part: 'files', asked: 2, missing: 1, failed: 1, slow: 0, crawl: 0, ms: 0 },
      { at: at + 60, part: 'home', asked: 1, missing: 0, failed: 0, slow: 0, crawl: 0, ms: 20 },
    ]);
  });

  it('knows what kind of page each is', () => {
    expect(['/', '/auctions', '/for-sale/cars/qld', '/lot/10599', '/lots', '/help', '/stores/westside-trucks'].map((p) => kindOf(p, false))).toEqual(['home', 'search', 'search', 'listing', 'rest', 'rest', 'rest']);
    expect(kindOf('/account/balance', true)).toBe('member');
    // an address there never was is nobody's page, unless it's one of the main ones, gone
    expect([kindOf('/wp-login.php', false, true), kindOf('/auctions', false, true), kindOf('/', false, true), kindOf('/stores/gone', false)]).toEqual([null, 'search', 'home', 'rest']);
  });

  it('says it\'s still here when there\'s nothing else to say, and that it was told to stop', async () => {
    const { n, sent } = server();
    await n.save();
    n.told = true;
    await n.save();
    expect(sent.map((s) => [s.told, s.slots.length])).toEqual([[false, 0], [true, 0]]);
    expect(sent[0]!.id).toBe(sent[1]!.id);
    expect(sent[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps what couldn\'t be sent for the next time, added to what\'s come since, for an hour at most', async () => {
    let away = true;
    const { n, sent, on } = server(async () => { if (away) throw new Error('no'); });
    n.count(200, 12);
    await n.save();
    n.count(500, null);
    away = false;
    await n.save();
    expect(sent[1]!.slots).toEqual([{ at: start / 1000 - 3, asked: 2, failed: 1, times: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0] }]);
    expect(sent[1]!.pages).toEqual([{ at: Math.floor(start / 60_000) * 60, part: 'rest', asked: 2, missing: 0, failed: 1, slow: 0, crawl: 0, ms: 12 }]);
    away = true;
    n.count(200, 12);
    on(3_700_000);
    await n.save();
    away = false;
    await n.save();
    expect(sent[3]!.slots).toEqual([]);
  });
});
