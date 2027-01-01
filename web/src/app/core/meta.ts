import { DOCUMENT, DestroyRef, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { jsonLd } from '@/lib/seo';
import { Site } from './site';

/** What a public page tells the browser's tab, search engines and link previews. */
export interface PageInfo {
  title: string;
  /** the title is whole, without " · Tyrebiter" after it (the home page's) */
  titleAsIs?: boolean;
  description?: string | null;
  /** the page's own address on the site (its canonical), e.g. /for-sale/cars */
  path?: string | null;
  /** kept out of search engines (an empty category page, a page that isn't there) */
  noindex?: boolean;
  /** schema.org structured data (src/lib/seo.ts builds it) */
  data?: unknown[];
}

/**
 * For a public page: call in its constructor, then call what it returns once the page knows what it's showing (often
 * after the API has answered). Sets the title and description, the canonical address, the robots rule and the
 * structured data in the page's head, the same on the server and in the browser (the browser takes over the server's
 * elements rather than adding its own), and takes them away when the page goes.
 */
export function pageMeta(): (info: PageInfo) => void {
  const doc = inject(DOCUMENT);
  const title = inject(Title);
  const meta = inject(Meta);
  const site = inject(Site);
  inject(DestroyRef).onDestroy(() => {
    meta.removeTag('name="robots"');
    doc.head.querySelector('link[rel="canonical"]')?.remove();
    doc.head.querySelectorAll('script[data-tb-ld]').forEach((s) => s.remove());
  });
  return (info) => {
    title.setTitle(info.titleAsIs ? info.title : `${info.title} · Tyrebiter`);
    meta.updateTag({ property: 'og:title', content: info.title });
    if (info.description) {
      meta.updateTag({ name: 'description', content: info.description });
      meta.updateTag({ property: 'og:description', content: info.description });
    }
    if (info.noindex) meta.updateTag({ name: 'robots', content: 'noindex' });
    else meta.removeTag('name="robots"');

    let link = doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (info.path) {
      if (!link) {
        link = doc.createElement('link');
        link.setAttribute('rel', 'canonical');
        doc.head.appendChild(link);
      }
      link.setAttribute('href', `${site.config.publicOrigin}${info.path}`);
    } else link?.remove();

    const old = doc.head.querySelector('script[data-tb-ld]');
    if (!info.data?.length) old?.remove();
    else if (old?.firstChild) (old.firstChild as Text).data = jsonLd(info.data);
    // (a browser holds us to our own rules (src/lib/webSecurity.ts): nothing may put words into a new script, and not even ones like these, which
    // never run. So the server writes it, a browser only changes what the server wrote, and a page that's gone to from another has none: a search
    // engine asks the server for each)
    else if (!('trustedTypes' in globalThis)) {
      const s = doc.createElement('script');
      s.setAttribute('type', 'application/ld+json');
      s.setAttribute('data-tb-ld', '');
      s.appendChild(doc.createTextNode(jsonLd(info.data)));
      doc.head.appendChild(s);
    }
  };
}
