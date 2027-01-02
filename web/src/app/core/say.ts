/**
 * What says how something went ("Sent to the seller.") is drawn with its words already in it, and a screen reader only reads out what changes in a box that
 * was there before. So the words are put in one that always is, and the one that's drawn keeps quiet: each thing is said once, whatever somebody listens
 * with. A mistake (role="alert") says itself as it appears, and a page that's just been drawn is read from its heading, so neither is touched.
 */
export function say(doc: Document): () => void {
  const voice = doc.createElement('div'), ours = new WeakMap<Element, string>();
  voice.className = 'sr-only';
  voice.dataset['testid'] = 'said';
  voice.setAttribute('aria-live', 'polite');
  doc.body.append(voice);
  const tell = (x: Element) => {
    const words = ((x as HTMLElement).innerText ?? x.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!words || ours.get(x) === words) return;
    ours.set(x, words);
    const p = doc.createElement('p');
    p.textContent = words;
    // (once the box itself has been seen to keep quiet)
    setTimeout(() => voice.append(p), 50);
    setTimeout(() => p.remove(), 20_000);
  };
  const seen = new MutationObserver((all) => {
    const added = all.flatMap((m) => [...m.addedNodes].filter((n): n is Element => n.nodeType === 1));
    for (const m of all) {
      let at = m.target.nodeType === 1 ? m.target as Element : m.target.parentElement;
      if (at === voice) return;
      for (; at; at = at.parentElement) if (ours.has(at)) { tell(at); break; }
    }
    if (added.some((n) => n.matches('h1,h2') || n.querySelector('h1,h2'))) return;
    for (const n of added) {
      for (const x of [...(n.matches('[role=status]') ? [n] : []), ...n.querySelectorAll('[role=status]')]) {
        if (ours.has(x) || x.closest('[aria-hidden=true],[inert]') || !x.textContent?.trim()) continue;
        x.setAttribute('aria-live', 'off');
        tell(x);
      }
    }
  });
  seen.observe(doc.body, { childList: true, subtree: true, characterData: true });
  return () => { seen.disconnect(); voice.remove(); };
}
