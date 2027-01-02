/**
 * A form that's sent back takes the keyboard to the first field that needs changing, with what's wrong with it read out: nobody has to go back up through
 * the whole form to find it. It goes only if they're still where they were when they sent it, so somebody who has gone on to something else isn't pulled
 * away. (Each field says what's wrong in its own label, and is marked aria-invalid: shared/field.ts.)
 */
export function firstWrong(doc: Document): () => void {
  let form: HTMLFormElement | null = null, from: Element | null = null, sent = 0, soon = false;
  const submitted = (e: Event) => { form = e.target as HTMLFormElement; from = doc.activeElement; sent = Date.now(); };
  doc.addEventListener('submit', submitted, true);
  const look = () => {
    soon = false;
    const at = doc.activeElement, wrong = form?.isConnected ? form.querySelector<HTMLElement>('[aria-invalid="true"]') : null;
    if (!wrong || Date.now() - sent > 20_000 || (at && at !== doc.body && at !== from && !at.matches('button'))) return;
    form = null;
    wrong.focus();
  };
  const seen = new MutationObserver(() => {
    if (!form || soon) return;
    soon = true;
    // (after the button's been given the keyboard back: keep-place.ts)
    setTimeout(look, 60);
  });
  seen.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-invalid'] });
  return () => { seen.disconnect(); doc.removeEventListener('submit', submitted, true); };
}
