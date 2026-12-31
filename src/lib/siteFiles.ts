// The website's own files: its scripts, styles and lettering, each named by what's in it, so its address never means anything else. Every
// version's are kept for good in a bucket of their own (infra/update.tf; scripts/ship.mjs puts them there before anyone's sent to a new
// version). While two versions are up at once, a page drawn by one asks for its files and may get the other's server; and a page that's
// been open since yesterday still asks for its own. Whichever server's asked, it finds them (web/src/server.ts).

export const SITE_FILE = /^\/(?:fonts\/)?[a-z0-9-]+-[A-Za-z0-9_-]{8}\.(js|css|woff2?)$/;

const TYPES: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff: 'font/woff', woff2: 'font/woff2' };

/** What it's sent as, or null for anything that isn't one of them. */
export const siteFileType = (path: string): string | null => TYPES[SITE_FILE.exec(path)?.[1] ?? ''] ?? null;

/** It never changes, so it's kept for a year by whoever has it. */
export const SITE_FILE_KEPT = 'public, max-age=31536000, immutable';
