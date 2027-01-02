import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrive } from './arrive';

@Component({ selector: 'tb-a', changeDetection: ChangeDetectionStrategy.OnPush, template: `<h1>Cars for sale</h1><h2 id="results" tabindex="-1">Results</h2><a id="link" href="/b">A listing</a><p id="fees">Fees</p>` })
class A {}
@Component({ selector: 'tb-b', changeDetection: ChangeDetectionStrategy.OnPush, template: `<h1>2015 Mazda BT-50</h1>` })
class B {}
@Component({ selector: 'tb-shell', imports: [RouterOutlet], changeDetection: ChangeDetectionStrategy.OnPush, template: `<main id="main" tabindex="-1"><router-outlet /></main>` })
class Shell {}

describe('Another page says so', () => {
  let el: HTMLElement, router: Router;
  const at = () => document.activeElement as HTMLElement;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'a', component: A }, { path: 'b', component: B }])] });
    const f = TestBed.createComponent(Shell);
    el = f.nativeElement as HTMLElement;
    document.body.append(el);
    router = TestBed.inject(Router);
    await router.navigateByUrl('/a');
    await f.whenStable();
    document.title = 'Cars';
    vi.useFakeTimers();
    arrive(router, document);
  });
  afterEach(() => { vi.useRealTimers(); el.remove(); });

  it('the keyboard goes to the page as it changes, then to its heading once there is one', async () => {
    el.querySelector<HTMLElement>('#link')!.focus();
    await router.navigateByUrl('/b');
    expect(at().id).toBe('main');
    const title = el.querySelector('h1')!, words = title.textContent!;
    title.textContent = '';
    await wait(300);
    expect(at().id).toBe('main');
    title.textContent = words;
    await wait(150);
    expect(at().textContent).toBe('2015 Mazda BT-50');
  });

  it("one thing opened beside a list is read from its own heading, and as it's shut the keyboard's back on what opened it", async () => {
    const page = el.querySelector('tb-a')!, row = Object.assign(document.createElement('a'), { href: '/a?tab=new&lead=7', textContent: 'Annie' });
    page.append(row);
    row.focus();
    await router.navigateByUrl('/a?tab=new&lead=7');
    await wait(300);
    expect(at()).toBe(row);
    const shown = Object.assign(document.createElement('h3'), { textContent: 'Annie Brook' });
    page.append(shown);
    await wait(150);
    expect(at()).toBe(shown);
    shown.remove();
    await router.navigateByUrl('/a?tab=new');
    await wait(150);
    expect(at()).toBe(row);
  });

  it("a filter leaves it where it is; another page of results goes to the results; a link to part of a page goes there", async () => {
    const link = el.querySelector<HTMLElement>('#link')!;
    link.focus();
    await router.navigateByUrl('/a?make=Mazda');
    await wait(2000);
    expect(at()).toBe(link);
    await router.navigateByUrl('/a?make=Mazda&page=2');
    await wait(2000);
    expect(at().id).toBe('results');
    await router.navigateByUrl('/a?make=Mazda&page=2#fees');
    await wait(200);
    expect(at().id).toBe('fees');
  });

  it("never takes it from somebody who's moved on", async () => {
    await router.navigateByUrl('/b');
    TestBed.tick();
    const box = document.createElement('input');
    el.append(box);
    box.focus();
    document.title = 'Another';
    await wait(3000);
    expect(at()).toBe(box);
  });
});
