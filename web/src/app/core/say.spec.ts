import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { say } from './say';

const box = document.createElement('main');
const wait = (ms = 90) => new Promise((r) => setTimeout(r, ms));
const heard = () => [...document.querySelectorAll('[data-testid=said] p')].map((p) => p.textContent);
const put = (html: string) => { const all = [...new DOMParser().parseFromString(html, 'text/html').body.children]; box.append(...all); return all[0]; };

describe('What is said as it happens', () => {
  // one of them for the whole page, as there is on the website (and put away afterwards: the tests after these are on the same page)
  beforeAll(() => { const stop = say(document); document.body.append(box); return () => { stop(); box.remove(); }; });
  afterEach(async () => { box.replaceChildren(); document.querySelector('[data-testid=said]')!.replaceChildren(); await wait(); });

  it('something drawn with its words in it is said, once, in the box that is always there', async () => {
    const x = put('<div role="status"><b>Sent</b> to the seller.</div>');
    await wait();
    expect(heard()).toEqual(['Sent to the seller.']);
    expect(x.getAttribute('aria-live')).toBe('off');
    x.append(' ');
    await wait();
    expect(heard()).toHaveLength(1);
  });

  it("is said again when it's something else", async () => {
    const x = put('<p role="status">Saving…</p>');
    await wait();
    x.firstChild!.nodeValue = 'Saved.';
    await wait();
    expect(heard()).toEqual(['Saving…', 'Saved.']);
  });

  it('a page being drawn is read from its heading, and a box that was there before speaks for itself', async () => {
    put('<h1>My store</h1><div role="status">Your store is on show.</div>');
    await wait();
    expect(heard()).toEqual([]);
    box.replaceChildren();
    const x = put('<span role="status"></span>');
    await wait();
    x.textContent = 'Showing 12 results';
    await wait();
    expect(x.hasAttribute('aria-live')).toBe(false);
    expect(heard()).toEqual([]);
  });
});
