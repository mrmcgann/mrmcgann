// What a rehearsal starts is stopped when the rehearsal is, however that comes about: one here was answered by the servers, and the kept pages, of
// one that had fallen over ten minutes before, and thought it had gone well. And none begins while anybody's answering where its own are going to.
import net from 'node:net';

const ends = new Set();
process.on('exit', () => { for (const end of ends) try { end(); } catch { /* it had gone already */ } });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

/** Done as this process ends, whatever ends it, unless it's been called off by then: what comes back calls it off. */
export function atEnd(end) {
  ends.add(end);
  return () => void ends.delete(end);
}

/** A program that's ours, and goes when we do. */
export function mine(child) {
  child.on('exit', atEnd(() => child.kill('SIGKILL')));
  return child;
}

/** All the numbers from one to another. */
export const between = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

/** Once nobody's answering on any of these ports; an error in words if somebody still is after a few seconds. */
export async function free(...ports) {
  const answers = (port) => new Promise((ok) => {
    const s = net.connect(port, '127.0.0.1', () => { s.destroy(); ok(true); });
    s.on('error', () => ok(false));
  });
  for (let looks = 1; ; looks++) {
    const taken = [];
    for (const port of ports) if (await answers(port)) taken.push(port);
    if (!taken.length) return;
    if (looks === 10) throw new Error(`Something's already answering on ${taken.join(', ')}, where this rehearsal's own servers are to: left by another, most likely. Stop it first.`);
    await new Promise((ok) => setTimeout(ok, 500));
  }
}
