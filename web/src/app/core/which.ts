/**
 * "Remove", four times on a page: it's plain which is which to somebody looking at them, and not to somebody going from button to button with a keyboard and
 * listening. So where buttons or links that do different things are called the same, each is described by what it belongs to: the title of its own row, card
 * or box, and, where others are called that too (two people with one name), whatever else in it tells it from them. Its name stays what's written on it,
 * which is what somebody says to press it by voice.
 */
export function which(doc: Document): () => void {
  let soon: ReturnType<typeof setTimeout> | undefined, n = 0;
  const TITLE = 'h2,h3,h4,h5,th[scope=row],b,strong,td', LAST = 'p,span'; // (the last are only ever used where they tell one from another)
  const words = (x: Element) => (x.getAttribute('aria-label') ?? x.textContent ?? '').replace(/\s+/g, ' ').trim();
  /** what it's called: a box's or a list's is its label's words, never its choices */
  const name = (x: HTMLElement) => {
    if (!x.matches('input,select')) return words(x);
    const label = (x as HTMLSelectElement).labels?.[0] ?? x.closest('label');
    return x.getAttribute('aria-label') ?? [...(label?.childNodes ?? [])].filter((n) => !n.contains(x)).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
  };
  const look = () => {
    const called = new Map<string, HTMLElement[]>();
    for (const x of doc.querySelectorAll<HTMLElement>('main button,main a[href],main summary,main input[type=checkbox],main select')) {
      if (x.hasAttribute('aria-describedby') && x.dataset['which'] === undefined) continue;
      const n = name(x);
      if (n) called.set(n, [...(called.get(n) ?? []), x]);
    }
    for (const all of called.values()) {
      const apart = all.length > 1 && (!all[0].matches('a') || new Set(all.map((x) => x.getAttribute('href'))).size > 1);
      // how many of them are in each thing they're in
      const within = new Map<Element, number>();
      if (apart) for (const x of all) for (let at = x.parentElement; at && at !== doc.body; at = at.parentElement) within.set(at, (within.get(at) ?? 0) + 1);
      const titles = all.map((x) => (apart ? titlesOf(x, within) : []).map((t) => ({ t, w: words(t) })));
      const says = titles.map((list) => new Set(list.map((y) => y.w)));
      for (const [i, x] of all.entries()) {
        let by: HTMLElement[] = [], like = says.filter((_, j) => j !== i); // (the others it could still be taken for)
        const take = (y?: { t: HTMLElement; w: string }) => {
          if (!y) return false;
          by = [...by.filter((t) => !y.t.contains(t)), y.t];
          like = like.filter((s) => s.has(y.w));
          return true;
        };
        take(titles[i].find((y) => !y.t.matches(LAST)));
        while (like.length && by.length < 3 && take(titles[i].find((y) => !like.some((s) => s.has(y.w))) ?? titles[i].find((y) => like.some((s) => !s.has(y.w))))) { /* until it can't be */ }
        if (by.length) {
          const ids = by.map((t) => (t.id ||= `which-${++n}`)).join(' ');
          if (x.getAttribute('aria-describedby') !== ids) { x.setAttribute('aria-describedby', ids); x.dataset['which'] = ''; }
        } else if (x.dataset['which'] !== undefined) { x.removeAttribute('aria-describedby'); delete x.dataset['which']; }
      }
    }
  };
  /** what the widest thing it's in that none of the others are could be called, the likeliest first */
  const titlesOf = (x: HTMLElement, within: Map<Element, number>): HTMLElement[] => {
    let item: Element = x;
    while (item.parentElement && within.get(item.parentElement) === 1) item = item.parentElement;
    if (item === x) return [];
    return `${TITLE},${LAST}`.split(',').flatMap((want) => [...item.querySelectorAll<HTMLElement>(want)].filter((y) => !y.contains(x) && !x.contains(y) && words(y).length > 1 && words(y).length <= 160));
  };
  const again = () => { clearTimeout(soon); soon = setTimeout(look, 300); };
  const seen = new MutationObserver(again);
  seen.observe(doc.body, { childList: true, subtree: true });
  again();
  return () => { seen.disconnect(); clearTimeout(soon); };
}
