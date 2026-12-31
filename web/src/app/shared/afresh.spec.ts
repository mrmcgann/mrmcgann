import { describe, expect, it, vi, afterEach } from 'vitest';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ASK_EVERY, Afresh } from './afresh';

@Component({ imports: [Afresh], template: `<tb-afresh /><a href="/stores" id="in">Stores</a><a href="https://example.com/x" id="out">Out</a><a href="/stores" target="_blank" id="tab">Tab</a>` })
class Page {}
@Component({ template: '' })
class Blank {}

describe('a page left open while the site was updated', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete document.documentElement.dataset['release']; });

  /** The page, and whether pressing one of its links was left to the browser (so it's opened in full). */
  async function open(mine: string, fine: unknown) {
    document.documentElement.dataset['release'] = mine;
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const asked = vi.fn(async () => ({ ok: true, json: async () => ({ fine }) }));
    vi.stubGlobal('fetch', asked);
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: Blank }])] });
    const f = TestBed.createComponent(Page);
    document.body.append(f.nativeElement as HTMLElement);
    f.detectChanges();
    await f.whenStable();
    const router = TestBed.inject(Router);
    const move = async (to: string, ms: number) => { now += ms; await router.navigateByUrl(to); await new Promise((r) => setTimeout(r, 0)); };
    const press = (id: string, more: MouseEventInit = {}) => {
      const a = (f.nativeElement as HTMLElement).querySelector(`#${id}`) as HTMLAnchorElement;
      let heard = false;
      const hear = (e: Event) => { heard = true; e.preventDefault(); };
      a.addEventListener('click', hear);
      // (whatever happens, the test's own page stays where it is)
      const stay = (e: Event) => e.preventDefault();
      window.addEventListener('click', stay, true);
      const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...more });
      Object.defineProperty(e, 'defaultPrevented', { value: false });
      a.dispatchEvent(e);
      window.removeEventListener('click', stay, true);
      a.removeEventListener('click', hear);
      return heard;
    };
    return { asked, move, press, done: () => { f.destroy(); (f.nativeElement as HTMLElement).remove(); } };
  }

  it('asks now and then, never as it opens, and leaves one that\'s fine alone', async () => {
    const p = await open('1111111', ['2222222', '1111111']);
    await p.move('/a', 1_000);
    expect(p.asked).not.toHaveBeenCalled();
    await p.move('/b', ASK_EVERY);
    expect(p.asked).toHaveBeenCalledTimes(1);
    expect(p.asked).toHaveBeenCalledWith('/api/version', expect.anything());
    await p.move('/c', 1_000);
    expect(p.asked).toHaveBeenCalledTimes(1);
    expect(p.press('in')).toBe(true);
    p.done();
  });

  it('one that isn\'t any more has the next link opened in full, and only a link of ours, in this tab', async () => {
    const p = await open('0000000', ['2222222', '1111111']);
    await p.move('/a', ASK_EVERY + 1);
    // (the page's own code never hears it, so the browser follows it itself)
    expect(p.press('in')).toBe(false);
    expect(p.press('in', { ctrlKey: true })).toBe(true);
    expect(p.press('out')).toBe(true);
    expect(p.press('tab')).toBe(true);
    // it knows already: nothing more to ask
    await p.move('/b', ASK_EVERY + 1);
    expect(p.asked).toHaveBeenCalledTimes(1);
    p.done();
  });

  it('nothing to go by changes nothing, and a page made here never asks', async () => {
    const p = await open('0000000', []);
    await p.move('/a', ASK_EVERY + 1);
    expect(p.press('in')).toBe(true);
    p.done();
    TestBed.resetTestingModule();
    const q = await open('local', ['2222222']);
    await q.move('/a', ASK_EVERY + 1);
    expect(q.asked).not.toHaveBeenCalled();
    q.done();
  });
});
