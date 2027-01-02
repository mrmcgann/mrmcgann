/**
 * A box's label here holds its hint too ("Standard subtitle", then "Shown under the title of each listing that doesn't have its own…"), and a browser calls
 * the box by all of it: every time somebody goes past it, in a list of what there is to fill in, and when something's wrong with it. So it's called by its
 * title alone, and its hint, or what's wrong with it, is said after that, as what it's described by. What's only part of what it's called stays in it: the $
 * in front of an amount. (data-more is for what a hint's class would make look like one.)
 */
const MORE = '.hint,.errmsg,small,.muted,[data-more]', OTHERS = 'button,a,input,select,textarea,[aria-hidden=true]';

export function called(doc: Document): () => void {
  let soon: ReturnType<typeof setTimeout> | undefined, n = 0;
  const words = (x: Node) => (x.textContent ?? '').replace(/\s+/g, ' ').trim();
  const id = (x: HTMLElement) => (x.id ||= `called-${++n}`);
  const put = (x: HTMLElement, what: string, to: string) => { if (!to) x.removeAttribute(what); else if (x.getAttribute(what) !== to) x.setAttribute(what, to); };
  const look = () => {
    for (const label of doc.querySelectorAll('label')) {
      const on = label.control;
      if (!on || !label.contains(on)) continue;
      const before = on.dataset['called'];
      // (one that's been given a name of its own has it)
      if (before === undefined && (on.hasAttribute('aria-label') || on.hasAttribute('aria-labelledby'))) continue;
      const more = [...label.querySelectorAll<HTMLElement>(MORE)].filter((x) => !x.contains(on) && !x.closest(OTHERS) && !x.parentElement!.closest(MORE) && words(x).length > 4);
      const by = (on.getAttribute('aria-describedby') ?? '').split(' ').filter((i) => i && !(before ?? '').split(' ').includes(i));
      const title: HTMLElement[] = [], said: string[] = [];
      let loose = false;
      const go = (x: Element) => {
        for (const c of x.childNodes) {
          if (c.nodeType === 3) { if (words(c)) { loose = true; said.push(words(c)); } continue; }
          const e = c as HTMLElement;
          if (c.nodeType !== 1 || e === on || e.matches(OTHERS) || more.includes(e) || !words(e)) continue;
          if (e.contains(on) || e.querySelector(OTHERS) || more.some((m) => e.contains(m))) go(e);
          else { title.push(e); said.push(words(e)); }
        }
      };
      if (more.length || label.querySelectorAll(OTHERS).length > 1) go(label);
      if (!said.length) {
        if (before !== undefined) { put(on, 'aria-label', ''); put(on, 'aria-labelledby', ''); put(on, 'aria-describedby', by.join(' ')); delete on.dataset['called']; }
        continue;
      }
      // (by the words where they are, which change with them; or by what they say, where they're in nothing of their own)
      put(on, 'aria-labelledby', loose ? '' : title.map(id).join(' '));
      put(on, 'aria-label', loose ? said.join(' ') : '');
      const ids = more.map(id).filter((i) => !by.includes(i));
      put(on, 'aria-describedby', [...by, ...ids].join(' '));
      on.dataset['called'] = ids.join(' ');
    }
  };
  const again = () => { clearTimeout(soon); soon = setTimeout(look, 250); };
  const seen = new MutationObserver(again);
  seen.observe(doc.body, { childList: true, subtree: true, characterData: true });
  again();
  return () => { seen.disconnect(); clearTimeout(soon); };
}
