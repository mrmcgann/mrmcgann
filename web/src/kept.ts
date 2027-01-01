import { constants, brotliCompress, gzip } from 'node:zlib';
import { promisify } from 'node:util';

const brotli = promisify(brotliCompress);
const zip = promisify(gzip);

/** A page as it was drawn, and each way it's been squeezed. */
export interface Page {
  status: number;
  headers: [string, string][];
  html: Buffer;
  /** There's never been such an address. */
  nowhere?: boolean;
  br?: Buffer;
  gzip?: Buffer;
}

/**
 * Pages the server has just drawn. One costs it tens of milliseconds of processor, and each is the same for everyone (what's
 * a member's own loads in their browser), so the same address asked for by hundreds of people at once, or again a few seconds
 * later, is drawn once. Held to so many megabytes: the ones asked for longest ago go first.
 */
export class KeptPages {
  private readonly pages = new Map<string, { page: Page; until: number }>();
  private readonly drawing = new Map<string, Promise<Page | null>>();
  private held = 0;

  constructor(private readonly most = 48 * 1024 * 1024, private readonly now: () => number = Date.now) {}

  /** The page at an address, drawn if there isn't one from the last `seconds`. Only a page that came out right is kept. */
  async get(address: string, seconds: number, draw: () => Promise<Page | null>): Promise<Page | null> {
    const had = this.pages.get(address);
    if (had) {
      this.pages.delete(address);
      if (had.until > this.now()) {
        this.pages.set(address, had);
        return had.page;
      }
      this.held -= size(had.page);
    }
    const already = this.drawing.get(address);
    if (already) return already;
    const mine = draw();
    this.drawing.set(address, mine);
    try {
      const page = await mine;
      if (page?.status === 200 && seconds > 0) this.keep(address, page, this.now() + seconds * 1000);
      return page;
    } finally {
      this.drawing.delete(address);
    }
  }

  private keep(address: string, page: Page, until: number) {
    this.pages.set(address, { page, until });
    this.held += size(page);
    for (const [k, v] of this.pages) {
      if (this.held <= this.most) break;
      this.pages.delete(k);
      this.held -= size(v.page);
    }
  }
}

/** Whether there's nothing in an address but where to go next (`next`) and who's joining (`as`): never a code or a link of anyone's own. */
export const onlySaysWhereNext = (address: string) => {
  const from = address.indexOf('?');
  return from < 0 || [...new URLSearchParams(address.slice(from + 1)).keys()].every((k) => k === 'next' || k === 'as');
};

/** What a page takes up: as it is, and about a third again squeezed both ways. */
const size = (p: Page) => Math.round(p.html.length * 1.35) + 500;

/** The page as whoever's asking takes it (Accept-Encoding), a tenth of the size, squeezed once however many ask. */
export async function squeezed(page: Page, takes: string): Promise<{ body: Buffer; encoding: 'br' | 'gzip' | null }> {
  if (page.html.length < 1400) return { body: page.html, encoding: null };
  if (/\bbr\b/.test(takes)) {
    page.br ??= await brotli(page.html, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: page.html.length } });
    return { body: page.br, encoding: 'br' };
  }
  if (/\bgzip\b/.test(takes)) {
    page.gzip ??= await zip(page.html, { level: 4 });
    return { body: page.gzip, encoding: 'gzip' };
  }
  return { body: page.html, encoding: null };
}
