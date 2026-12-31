import { Numbers } from './numbers';

type Sent = { id: string; version: string; told: boolean; slots: { at: number; asked: number; failed: number; times: number[] }[] };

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
    away = true;
    n.count(200, 12);
    on(3_700_000);
    await n.save();
    away = false;
    await n.save();
    expect(sent[3]!.slots).toEqual([]);
  });
});
