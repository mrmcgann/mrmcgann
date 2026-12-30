/** For the tests: an Api that answers as each one says, whichever way it's asked (core/api.ts: something a page can do without, a price asked for every few seconds, what the page sends by itself). */
export const fakeApi = <T extends { get?: unknown; post?: unknown }>(a: T): T & { extra: T['get']; poll: T['get']; tell: T['post'] } => ({ ...a, extra: a.get, poll: a.get, tell: a.post });
