import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { called } from './called';

const box = document.createElement('main');
const wait = (ms = 320) => new Promise((r) => setTimeout(r, ms));
const show = (html: string) => box.replaceChildren(...new DOMParser().parseFromString(html, 'text/html').body.children);
const text = (ids: string | null) => ids?.split(' ').map((i) => document.getElementById(i)!.textContent!.replace(/\s+/g, ' ').trim()).join(' | ') ?? null;
const it_ = (s = 'input,select,textarea') => box.querySelector<HTMLElement>(s)!;
const name = (x = it_()) => x.getAttribute('aria-label') ?? text(x.getAttribute('aria-labelledby'));
const about = (x = it_()) => text(x.getAttribute('aria-describedby'));

describe('What a box is called, and what is said about it', () => {
  // (and put away afterwards: the tests after these are on the same page)
  beforeAll(() => { const stop = called(document); document.body.append(box); return () => { stop(); box.remove(); }; });
  afterEach(() => box.replaceChildren());

  it('by its title, with its hint said after', async () => {
    show('<label class="field"><span>Standard subtitle</span><input><span class="hint">Shown under the title of each listing.</span></label>');
    await wait();
    expect([name(), about()]).toEqual(['Standard subtitle', 'Shown under the title of each listing.']);
  });

  it('what is wrong with it too, which comes and goes, and a change to what it says', async () => {
    show('<label class="field"><span id="t">Email</span><input><span class="errmsg">Enter your email address.</span></label>');
    await wait();
    expect([name(), about()]).toEqual(['Email', 'Enter your email address.']);
    box.querySelector('.errmsg')!.remove();
    box.querySelector('#t')!.textContent = 'Your email';
    await wait();
    // the browser's own way of calling it is right again
    expect([it_().getAttributeNames(), (it_() as HTMLInputElement).labels![0].textContent]).toEqual([[], 'Your email']);
  });

  it('the $ in front stays part of it, and a hint that was given by hand is only said once', async () => {
    show('<label class="field"><span>Your bid</span><span class="moneyin"><span class="muted">$</span><input aria-describedby="h"></span><span class="hint" id="h">Minimum $3,210.</span></label>');
    await wait();
    expect([name(), about()]).toEqual(['Your bid | $', 'Minimum $3,210.']);
  });

  it('a choice by its name and price, with what comes with it said after', async () => {
    show(`<label><input type="radio"><span class="dp">Ultimate <span>$213 a month</span></span><span data-more>Each listing on Premium</span><span class="muted">Placed above every other</span></label>`);
    await wait();
    expect([name(), about()]).toEqual(['Ultimate $213 a month', 'Each listing on Premium | Placed above every other']);
  });

  it('words in nothing of their own, and never a button that is beside it', async () => {
    show('<label><input type="checkbox"> Send my mobile too <small>So they can ring you.</small></label>');
    await wait();
    expect([name(), about()]).toEqual(['Send my mobile too', 'So they can ring you.']);
    show('<label class="field"><span>Your member name</span><span><input><button>Change</button></span><span class="hint">Shown on your listings.</span></label>');
    await wait();
    expect([name(), about()]).toEqual(['Your member name', 'Shown on your listings.']);
  });

  it('one with nothing more to say, or a name of its own, is left as it is', async () => {
    show('<label class="field"><span>Suburb</span><input></label>');
    await wait();
    expect(it_().getAttributeNames()).toEqual([]);
    show('<label class="field"><span>Suburb</span><input aria-label="Suburb or postcode"><span class="hint">Where it is now.</span></label>');
    await wait();
    expect([name(), about()]).toEqual(['Suburb or postcode', null]);
  });
});
