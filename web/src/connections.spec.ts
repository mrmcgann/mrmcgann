import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { QUIET_MS, hold } from './connections';

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe('the connections the website\'s server is asked on', () => {
  /** A server whose /slow takes a moment to begin, and whose /long begins at once and takes a moment to end. */
  async function up() {
    const server = http.createServer((req, res) => {
      if (req.url === '/slow') setTimeout(() => res.end('drawn'), 150);
      else if (req.url === '/long') { res.write('the first half, '); setTimeout(() => res.end('the rest'), 150); }
      else res.end('ok');
    });
    const stop = hold(server);
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const agent = new http.Agent({ keepAlive: true });
    const ask = (path: string) => new Promise<{ said: string; last: boolean }>((ok, no) => {
      http.get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path, agent }, (res) => {
        let said = '';
        res.on('data', (d) => { said += d; }).on('error', no).on('end', () => ok({ said, last: res.headers.connection === 'close' }));
      }).on('error', no);
    });
    return { server, stop, ask, done: () => { agent.destroy(); server.close(); } };
  }

  it('are never closed by us first: longer than whoever\'s in front keeps a quiet one', async () => {
    const { server, ask, done } = await up();
    expect(server.keepAliveTimeout).toBe(QUIET_MS);
    expect(QUIET_MS).toBeGreaterThan(600_000);
    expect(await ask('/')).toEqual({ said: 'ok', last: false });
    done();
  });

  it('told to stop, everyone being answered gets all of it, is told it\'s the last on that connection, and then it goes', async () => {
    const { stop, ask, done } = await up();
    await ask('/'); // (one that's quiet by then)
    const [slow, long] = [ask('/slow'), ask('/long')];
    await sleep(60);
    const told = Date.now();
    const gone = new Promise<number>((ok) => stop(() => ok(Date.now() - told)));
    expect(await slow).toEqual({ said: 'drawn', last: true });
    // (its answer had begun before that, so it's only let go)
    expect(await long).toEqual({ said: 'the first half, the rest', last: false });
    expect(await gone).toBeLessThan(1_500);
    await expect(ask('/')).rejects.toThrow();
    done();
  });
});
