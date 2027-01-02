/**
 * A table or a piece of code that's wider than the screen scrolls in its own box, which a mouse and a finger can do and a keyboard only once it can get to
 * the box. So while there's more to see to the side, the box is somewhere Tab goes, where the arrow keys scroll it, and it says what it is by its own
 * heading. While all of it fits it's nothing of the kind: one thing fewer to go through.
 */
export function wide(doc: Document): () => void {
  const scrolls = (x: HTMLElement) => /auto|scroll/.test(getComputedStyle(x).overflowX);
  const name = (box: HTMLElement, t: HTMLElement) => {
    const own = t.querySelector('caption') ?? box.querySelector('h1,h2,h3,h4');
    if (own) return own.textContent;
    const before = [...doc.querySelectorAll('main h1,main h2,main h3,main h4')].filter((h) => h.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
    return t.getAttribute('aria-label') ?? before.at(-1)?.textContent;
  };
  const look = () => {
    soon = false;
    for (const t of doc.querySelectorAll<HTMLElement>('main table,main [role=table],main pre')) {
      let box: HTMLElement | null = t;
      for (let up = 0; box && up < 4 && !scrolls(box); up++) box = box.parentElement;
      if (!box || box.localName === 'main' || !scrolls(box)) continue;
      const more = box.scrollWidth > box.clientWidth + 1;
      if (more && !box.hasAttribute('tabindex')) {
        box.tabIndex = 0;
        box.dataset['wide'] = '';
        if (!box.hasAttribute('role')) box.setAttribute('role', 'group');
        if (!box.hasAttribute('aria-label') && !box.hasAttribute('aria-labelledby')) box.setAttribute('aria-label', `${(name(box, t) ?? '').trim().replace(/[.:]$/, '') || 'Table'}, scrolls sideways`);
      } else if (!more && 'wide' in box.dataset) {
        box.removeAttribute('tabindex');
        delete box.dataset['wide'];
      }
    }
  };
  let soon = false;
  const again = () => { if (!soon) { soon = true; setTimeout(look, 300); } };
  const seen = new MutationObserver(again);
  seen.observe(doc.body, { childList: true, subtree: true });
  doc.defaultView?.addEventListener('resize', again);
  again();
  return () => { seen.disconnect(); doc.defaultView?.removeEventListener('resize', again); };
}
