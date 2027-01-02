import { placed } from './placed';

/**
 * What the keyboard's on can go as a page changes: the Next of a step, a message that's been answered, a button that can't be pressed while we're asked. The
 * browser has it on nothing then, so the next Tab, and a screen reader, begin again at the top of the page. It's given back to the button once that can be
 * pressed again, or to what took its place: the same thing drawn again, the heading of what's there now, or else what's there. One that still can't be
 * pressed a second later (their question's been sent, and the box is empty) gives it to what comes before it: the box they were typing in. A page that puts
 * it somewhere itself comes first, and so does whoever's using it.
 */
export function keepPlace(doc: Document): () => void {
  const done = new AbortController(), { signal } = done;
  let on: HTMLElement | null = null, around: [HTMLElement, number][] = [], keys = false, soon = false, late: ReturnType<typeof setTimeout> | undefined;
  const lost = () => !doc.activeElement || doc.activeElement === doc.body;
  const usable = (x: HTMLElement) => !x.matches(':disabled') && !x.closest('[inert],[hidden]');
  const put = (x: HTMLElement) => {
    if (x.tabIndex < 0 && !x.hasAttribute('tabindex')) x.tabIndex = -1;
    // (somebody pressing with a mouse or a finger stays looking at what they're looking at)
    placed.on = x;
    x.focus({ preventScroll: !keys });
  };
  doc.addEventListener('keydown', () => { keys = true; }, { capture: true, signal });
  doc.addEventListener('pointerdown', () => { keys = false; }, { capture: true, signal });
  doc.addEventListener('focusin', (e) => {
    clearTimeout(late);
    on = e.target as HTMLElement;
    around = [];
    for (let x: HTMLElement = on; x.parentElement && x !== doc.body; x = x.parentElement) around.push([x.parentElement, [...x.parentElement.children].indexOf(x)]);
  }, { signal });
  // (pressed on nothing, or gone to another window: they've left it themselves)
  doc.addEventListener('focusout', () => setTimeout(() => { if (lost() && on?.isConnected && usable(on)) on = null; }), { signal });
  const look = () => {
    soon = false;
    if (!on || !lost()) return;
    if (on.isConnected) {
      if (usable(on)) { put(on); return; }
      clearTimeout(late);
      late = setTimeout(() => {
        if (!on?.isConnected || usable(on) || !lost()) return;
        for (const [x] of around) {
          const before = [...x.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,summary,[tabindex="0"]')]
            .filter((y) => usable(y) && (y.checkVisibility?.() ?? true) && !!(y.compareDocumentPosition(on!) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
          if (before) { put(before); return; }
        }
      }, 1_000);
      return;
    }
    const [home, place] = around.find(([x]) => x.isConnected && usable(x)) ?? [];
    const id = on.dataset['testid'];
    on = null;
    if (!home || home === doc.body) return;
    const there = (home.children[Math.min(place!, home.children.length - 1)] ?? home) as HTMLElement;
    const again = id ? [...home.querySelectorAll<HTMLElement>('[data-testid]:not(:disabled)')].find((x) => x.dataset['testid'] === id) : undefined;
    // (a table's row, say, once the button in its last cell has gone: what there is to read is the row)
    let left = there;
    const ON = 'a[href],button,input,select,textarea';
    while (!left.textContent?.trim() && !left.matches(ON) && !left.querySelector(ON) && left.parentElement && left.parentElement !== doc.body) left = left.parentElement;
    put(again ?? (left.matches('h1,h2,h3,h4') ? left : left.querySelector<HTMLElement>('h1,h2,h3,h4')) ?? left);
  };
  const seen = new MutationObserver(() => {
    if (!on || soon || (on.isConnected && usable(on) && !lost())) return;
    soon = true;
    setTimeout(look, 30);
  });
  seen.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'inert', 'hidden'] });
  return () => { seen.disconnect(); done.abort(); clearTimeout(late); };
}
