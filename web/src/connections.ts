// How the website's server holds the connections it's asked on, and how it lets go of them.
//
// Whoever's in front of us (Google's front end) keeps each one open and asks for page after page on it. Left to itself, Node closes one after
// five quiet seconds, and now and then that's the very moment it's used again: somebody's page never comes. So this server's never the one that
// closes a quiet connection (nor are the API's: Program.cs). Until it's told to stop: then every answer says it's the last on its connection, so
// nobody asks anything more on one that's going, and the server can go as soon as what it was drawing has been sent.
import type { Server, ServerResponse } from 'node:http';

/** Longer than the ten minutes that Google's load balancers keep a connection nobody's using. */
export const QUIET_MS = 620_000;

/** Holds a server's connections that way. What comes back tells it to stop, and says once everything it had been asked is answered. */
export function hold(server: Server): (gone: () => void) => void {
  server.keepAliveTimeout = QUIET_MS;
  const answering = new Set<ServerResponse>();
  let leaving = false;
  const last = (res: ServerResponse) => {
    if (!res.headersSent) res.setHeader('Connection', 'close');
  };
  server.prependListener('request', (_req, res: ServerResponse) => {
    answering.add(res);
    res.on('close', () => answering.delete(res));
    if (leaving) last(res);
  });
  return (gone) => {
    leaving = true;
    for (const res of answering) last(res);
    // (one whose answer had begun by then can't say so any more: it's let go once all of that's been sent)
    const rest = setInterval(() => server.closeIdleConnections(), 50);
    rest.unref();
    server.close(() => {
      clearInterval(rest);
      gone();
    });
  };
}
