import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { keepPlace } from './keep-place';

const box = document.createElement('main');
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const q = (s: string) => box.querySelector<HTMLElement>(s)!;
const show = (html: string) => { box.replaceChildren(...new DOMParser().parseFromString(html, 'text/html').body.children); };

describe('Where the keyboard goes when what it was on has gone', () => {
  // one of them for the whole page, as there is on the website (and put away afterwards: the tests after these are on the same page)
  beforeAll(() => { const stop = keepPlace(document); document.body.append(box); return () => { stop(); box.remove(); }; });
  afterEach(async () => { (document.activeElement as HTMLElement)?.blur?.(); box.replaceChildren(); await wait(); });

  it("a button that couldn't be pressed while we were asked has it back", async () => {
    show('<button id="a">Save</button><p></p>');
    q('#a').focus();
    (q('#a') as HTMLButtonElement).disabled = true;
    (document.activeElement as HTMLElement).blur(); // (what a browser does a moment after; jsdom leaves it there)
    await wait();
    expect(document.activeElement).toBe(document.body);
    (q('#a') as HTMLButtonElement).disabled = false;
    await wait();
    expect(document.activeElement).toBe(q('#a'));
  });

  it('the box they were typing in, when what sent it still has nothing to send a second later', async () => {
    show('<a href="/x">Elsewhere</a><form><textarea id="t"></textarea><button id="a">Send</button></form>');
    q('#a').focus();
    (q('#a') as HTMLButtonElement).disabled = true;
    (document.activeElement as HTMLElement).blur();
    await wait(400);
    expect(document.activeElement).toBe(document.body);
    await wait(900);
    expect(document.activeElement).toBe(q('#t'));
  });

  it("the next step's heading, in place of the step whose button was pressed", async () => {
    show('<h1>Join</h1><div><form><h2>About you</h2><button id="next">Next</button></form></div>');
    q('#next').focus();
    q('div').replaceChildren(new DOMParser().parseFromString('<form><h2 id="code">Check your email</h2><input></form>', 'text/html').body.firstElementChild!);
    await wait();
    expect(document.activeElement).toBe(q('#code'));
    expect(q('#code').tabIndex).toBe(-1);
  });

  it('what came after it, when one in a list is taken away, and what came before when it was the last', async () => {
    show('<h1>Cards</h1><ul><li id="one">Visa <button>Remove</button></li><li id="two">Mastercard <button>Remove</button></li></ul>');
    q('#one button').focus();
    q('#one').remove();
    await wait();
    expect(document.activeElement).toBe(q('#two'));
    show('<ul><li id="one">Visa <button>Remove</button></li><li id="two">Mastercard <button>Remove</button></li></ul>');
    q('#two button').focus();
    q('#two').remove();
    await wait();
    expect(document.activeElement).toBe(q('#one'));
  });

  it('the row it was in, when its button went and left nothing in the cell', async () => {
    show('<table><tbody><tr id="row"><td>Misleading photos</td><td id="status">Open</td><td><button>Mark reviewed</button></td></tr></tbody></table>');
    q('button').focus();
    q('#status').textContent = 'Reviewed';
    q('button').remove();
    await wait();
    expect(document.activeElement).toBe(q('#row'));
  });

  it('the same thing, when the page has drawn it again', async () => {
    show('<div><input data-testid="km"></div>');
    q('input').focus();
    q('div').replaceChildren(Object.assign(document.createElement('p'), { textContent: 'Kilometres' }), Object.assign(document.createElement('input'), { id: 'new' }));
    q('#new').dataset['testid'] = 'km';
    await wait();
    expect(document.activeElement).toBe(q('#new'));
  });

  it("nowhere else: a page that put it somewhere itself, and somebody who's pressed on nothing, are left alone", async () => {
    show('<div><button id="a">Go</button></div><input id="b">');
    q('#a').focus();
    q('#a').remove();
    q('#b').focus();
    await wait();
    expect(document.activeElement).toBe(q('#b'));
    q('#b').blur();
    await wait();
    q('div').append(document.createElement('p'));
    await wait();
    expect(document.activeElement).toBe(document.body);
  });
});
