import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { placed } from './placed';

/** What a page's address calls the one thing it has open: a buyer's email, a campaign, a report. */
const ONE = ['lead', 'c', 'd', 'a', 'i', 'r', 'test', 'id'];

/**
 * Somewhere else on the website. The page is drawn again in place, which nobody who can't see it has any way to know, and the keyboard would still be on the
 * link that was pressed, with the whole header to go through again. So the keyboard goes to the new page's heading, which a screen reader reads out; to the
 * page itself until the heading's there (some ask for what's on them first). A link to part of a page goes to that part, and another page of results to its
 * results. One thing opened beside a list, or in place of it, is read from its own heading, and as it's shut the keyboard's back on what opened it. A filter,
 * a tab or another order leaves the keyboard where it is, and so does a page that put it somewhere itself.
 */
export function arrive(router: Router, doc: Document): void {
  const key = (url: string) => {
    const u = router.parseUrl(url), one = ONE.find((k) => u.queryParamMap.get(k));
    return { page: url.split(/[?#]/)[0], sheet: u.queryParamMap.get('page') ?? '1', part: u.fragment, one: one ? `${one}=${encodeURIComponent(u.queryParamMap.get(one)!)}` : '' };
  };
  // (the address as it was opened: the router may still be on its way to it, which isn't going anywhere)
  let was = key(router.navigated ? router.url : doc.location.pathname + doc.location.search + doc.location.hash);
  let before = new Map<Element, string>(), waiting: ReturnType<typeof setInterval> | undefined;
  const titles = () => [...doc.querySelectorAll<HTMLElement>('main h1,main h2,main h3')], words = (h: Element) => (h.textContent ?? '').trim();
  /** a heading that wasn't there before, or says something else now */
  const fresh = (which = 'h1,h2,h3') => titles().find((h) => h.matches(which) && words(h) && before.get(h) !== words(h));
  router.events.subscribe((e) => {
    if (e instanceof NavigationStart) before = new Map(titles().map((h) => [h, words(h)]));
    if (!(e instanceof NavigationEnd)) return;
    const now = key(e.urlAfterRedirects), moved = now.page !== was.page;
    const turned = !moved && now.sheet !== was.sheet, opened = !moved && !!now.one && now.one !== was.one, shut = !moved && !now.one ? was.one : '';
    was = now;
    clearInterval(waiting);
    if (!moved && !turned && !now.part && !opened && !shut) return;
    const main = doc.getElementById('main');
    if (!main) return;
    if (moved) main.focus({ preventScroll: true });
    const from = doc.activeElement;
    let looked = 0;
    const look = () => {
      const on = doc.activeElement;
      // (somebody's moved on, or the page has put the keyboard somewhere)
      if (++looked > 100 || on !== from && on !== doc.body && on !== placed.on) return clearInterval(waiting);
      const to = now.part ? doc.getElementById(now.part)
        : turned ? doc.getElementById('results') ?? main.querySelector<HTMLElement>('h1')
        : opened ? fresh()
        : shut ? main.querySelector<HTMLElement>(`a[href*="?${shut}"],a[href*="&${shut}"]`)
        // (its main heading first; a page that keeps the one it had, and opens something under it, is read from that)
        : fresh('h1') ?? (looked > 3 ? fresh() : undefined) ?? (looked > 15 ? main.querySelector<HTMLElement>('h1') : undefined);
      if (!to) return;
      clearInterval(waiting);
      if (to.tabIndex < 0 && !to.hasAttribute('tabindex')) to.tabIndex = -1;
      to.focus({ preventScroll: true });
    };
    waiting = setInterval(look, 100);
  });
}
