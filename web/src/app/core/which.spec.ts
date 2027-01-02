import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { which } from './which';

const main = document.createElement('main');
const wait = (ms = 380) => new Promise((r) => setTimeout(r, ms));
const show = (html: string) => main.replaceChildren(...new DOMParser().parseFromString(html, 'text/html').body.children);
const about = (x: Element) => x.getAttribute('aria-describedby')?.split(' ').map((i) => document.getElementById(i)!.textContent).join(' ') ?? null;

describe('Which one is which', () => {
  // (and put away afterwards: the tests after these are on the same page)
  beforeAll(() => { const stop = which(document); document.body.append(main); return () => { stop(); main.remove(); }; });
  afterEach(() => main.replaceChildren());

  it('buttons called the same are described by what they belong to', async () => {
    show('<ul><li><h3>Visa ending 4242</h3><button>Remove</button></li><li><div><b>Mastercard ending 4444</b></div><span><button>Remove</button></span></li></ul><button>Add a card</button>');
    await wait();
    expect([...main.querySelectorAll('button')].map(about)).toEqual(['Visa ending 4242', 'Mastercard ending 4444', null]);
  });

  it('two people with one name are told apart by something that is not the same', async () => {
    show('<table><tbody>' + ['annie@one.example', 'annie@two.example', 'wes@one.example'].map((m) =>
      `<tr><td><a href="/${m}"><b>${m.startsWith('annie') ? 'Annie Jones' : 'Wes Lee'}</b></a><br>${m}</td><td><b>$0.00</b></td><td><button>Suspend</button></td></tr>`).join('') + '</tbody></table>');
    await wait();
    expect([...main.querySelectorAll('button')].map(about)).toEqual(['Annie Jonesannie@one.example', 'Annie Jonesannie@two.example', 'Wes Lee']);
  });

  it('by more than one thing, where nothing tells it from every other by itself', async () => {
    const row = (title: string, who: string) => `<tr><td>${title}</td><td>${who}</td><td><button>Hide</button></td></tr>`;
    show(`<table><tbody>${row('Tyres', 'Mia')}${row('Tyres', 'Harry')}${row('Towbar', 'Mia')}</tbody></table>`);
    await wait();
    expect([...main.querySelectorAll('button')].map(about)).toEqual(['Tyres Mia', 'Tyres Harry', 'Towbar']);
  });

  it('a list is called by its label, whatever it has to choose from', async () => {
    show('<div><h3>Banner one</h3><label>Opens<select><option>Nowhere</option></select></label></div><div><h3>Banner two</h3><label>Opens<select><option>A search</option></select></label></div>');
    await wait();
    expect([...main.querySelectorAll('select')].map(about)).toEqual(['Banner one', 'Banner two']);
  });

  it('no longer, once there is only one of them', async () => {
    show('<table><tbody><tr><td>Annie</td><td><button>Open</button></td></tr><tr><td>Wes</td><td><button>Open</button></td></tr></tbody></table>');
    await wait();
    expect([...main.querySelectorAll('button')].map(about)).toEqual(['Annie', 'Wes']);
    main.querySelector('tr')!.remove();
    await wait();
    expect(main.querySelector('button')!.hasAttribute('aria-describedby')).toBe(false);
  });

  it('not links that go to the same place, nor anything that says what it is about itself', async () => {
    show('<div><b>One</b><a href="/help">Help</a></div><div><b>Two</b><a href="/help">Help</a></div><div><b>A</b><button aria-describedby="x">Go</button></div><div><b>B</b><button>Go</button></div>');
    await wait();
    expect([...main.querySelectorAll('a')].map(about)).toEqual([null, null]);
    expect(main.querySelector('button')!.getAttribute('aria-describedby')).toBe('x');
    expect(main.querySelectorAll('button')[1].hasAttribute('aria-describedby')).toBe(false);
  });
});
