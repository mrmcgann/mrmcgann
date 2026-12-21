// The outside watcher's numbers (src/lib/watchWords.ts), on their own so Site health's rules read them without the
// watcher's words. watch_limits() in migration 102, word for word (tests/unit/watch.test.mjs): minutes between GitHub's
// checks (its fastest schedule), how long it must be down (two checks in a row) before anyone's texted, tries at each
// address, the seconds between them and that each waits, how far ahead the rota copy goes, and after how many minutes
// without a check-in Site health says nothing's watching (and for how long a check-in's "the website can't be reached"
// counts).
export const WATCH_LIMITS = { every: 5, confirm: 4, tries: 3, gap: 20, timeout: 15, aheadDays: 14, silent: 120, fresh: 15 } as const;
