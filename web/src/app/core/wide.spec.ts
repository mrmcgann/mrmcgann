import { describe, expect, it } from 'vitest';
import { wide } from './wide';

const size = (x: HTMLElement, all: number, seen: number) => { Object.defineProperty(x, 'scrollWidth', { value: all, configurable: true }); Object.defineProperty(x, 'clientWidth', { value: seen, configurable: true }); };
const wait = () => new Promise((r) => setTimeout(r, 360));

describe('A table wider than the screen', () => {
  it('can be got to and scrolled with a keyboard while there is more of it to the side, and says what it is', async () => {
    const main = document.createElement('main');
    main.append(...new DOMParser().parseFromString(`<h2>GST receipts.</h2><div id="a" style="overflow-x:auto"><table><tr><td>December</td></tr></table></div>
      <h2>Payments</h2><div id="b" style="overflow-x:auto"><table><tr><td>Monday</td></tr></table></div><table id="c"></table>`, 'text/html').body.children);
    document.body.append(main);
    const a = main.querySelector<HTMLElement>('#a')!, b = main.querySelector<HTMLElement>('#b')!;
    size(a, 800, 320);
    size(b, 320, 320);
    const stop = wide(document);
    await wait();
    expect([a.tabIndex, a.getAttribute('role'), a.getAttribute('aria-label')]).toEqual([0, 'group', 'GST receipts, scrolls sideways']);
    expect(b.hasAttribute('tabindex')).toBe(false);
    // the screen's turned: all of it fits now, and the other one doesn't
    size(a, 800, 900);
    size(b, 1000, 900);
    window.dispatchEvent(new Event('resize'));
    await wait();
    expect(a.hasAttribute('tabindex')).toBe(false);
    expect(b.getAttribute('aria-label')).toBe('Payments, scrolls sideways');
    stop();
    main.remove();
  });
});
