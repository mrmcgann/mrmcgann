// What we built: every script, style and lettering file of this version by its fingerprint, and the few lines of script written into every
// page. The server lets a browser run those and nothing else (src/lib/webSecurity.ts), and tells the API once as it starts, which keeps it
// with the version (site_built) so our own robot can hold what anybody's really given to it (Early/OurPages.cs): at the edge, or in the
// bucket the files are kept in, somebody else could have changed them.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_FILE } from '@/lib/siteFiles';
import { inlineScripts } from '@/lib/webSecurity';

export interface Built {
  /** "/main-ABCD1234.js" and its SHA-256, as base64 */
  files: Record<string, string>;
  /** the scripts written into the page as it was built, word for word */
  scripts: Set<string>;
}

export const fingerprint = (body: string | Buffer) => createHash('sha256').update(body).digest('base64');

/** What's in the image beside this server, or null where there isn't any (ng serve, which makes its pages as it goes). */
export function builtHere(server = import.meta.dirname, browser = join(import.meta.dirname, '../browser')): Built | null {
  let page: string;
  try {
    page = readFileSync(join(server, 'index.server.html'), 'utf8');
  } catch {
    return null;
  }
  const files: Record<string, string> = {};
  for (const e of readdirSync(browser, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const at = join(e.parentPath, e.name), path = at.slice(browser.length).replaceAll('\\', '/');
    if (SITE_FILE.test(path)) files[path] = fingerprint(readFileSync(at));
  }
  return { files, scripts: new Set(inlineScripts(page)) };
}
