import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Modal } from './modal';
import { Over } from './over-page';

@Component({
  selector: 'tb-test-page',
  imports: [Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav id="nav"><a href="/x">Elsewhere</a></nav>
    <section id="bids">
      @if (!done()) { <button id="bid" (click)="open.set('one')">Place bid</button> } @else { <p id="said">You're winning.</p> }
      @if (open() === 'one') { <tb-modal title="Place bid of $500?" (closed)="open.set('')"><p>Read this first.</p><button id="yes" (click)="done.set(true); open.set('')">Place bid</button></tb-modal> }
      @if (open() === 'two') { <tb-modal title="Show it's you." (closed)="open.set('')"><input id="code" /></tb-modal> }
    </section>
  `,
})
class Page { readonly open = signal(''); readonly done = signal(false); }

@Component({
  selector: 'tb-test-panel',
  imports: [Over],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button id="refine" (click)="open.set(true)">Refine</button>@if (open()) { <div tbOver><h2 id="refine-h" tabindex="-1">Refine your search</h2><button id="shut" (click)="open.set(false)">Close</button></div> }`,
})
class Panel { readonly open = signal(false); }

describe('A box over the page', () => {
  async function page() {
    const f = TestBed.createComponent(Page);
    document.body.append(f.nativeElement as HTMLElement);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement, q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
    const settle = async () => { await f.whenStable(); await new Promise((r) => setTimeout(r)); };
    return { f, el, q, settle };
  }

  it('starts on its title when there is something to read first, and nothing outside it can be reached', async () => {
    const { q, el, settle } = await page();
    q('#bid').focus();
    q('#bid').click();
    await settle();
    expect(document.activeElement?.id).toBe('mtitle');
    expect(q('#nav').inert).toBe(true);
    expect(q('#bid').inert).toBe(true);
    expect(q('#modal').closest('[inert]')).toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(q('#modal')).toBeNull();
    expect(q('#nav').inert).toBe(false);
    expect(document.activeElement).toBe(q('#bid'));
    el.remove();
  });

  it('starts on its heading when the page puts nothing with the directive, as the filters do', async () => {
    const f = TestBed.createComponent(Panel), el = f.nativeElement as HTMLElement;
    document.body.append(el);
    await f.whenStable();
    const press = async (id: string) => { const b = el.querySelector<HTMLElement>(id)!; b.focus(); b.click(); await f.whenStable(); await new Promise((r) => setTimeout(r)); };
    await press('#refine');
    expect(document.activeElement?.id).toBe('refine-h');
    await press('#shut');
    expect(document.activeElement?.id).toBe('refine');
    el.remove();
  });

  it('gives the keyboard back to where it was when what opened it has gone', async () => {
    const { q, el, settle } = await page();
    q('#bid').focus();
    q('#bid').click();
    await settle();
    q('#yes').click();
    await settle();
    expect(q('#said')).not.toBeNull();
    expect(document.activeElement).toBe(q('#bids'));
    el.remove();
  });

  it('starts in a box to type in when that comes first, and one opened from another still gives it back to the page', async () => {
    const { f, q, el, settle } = await page();
    q('#bid').focus();
    q('#bid').click();
    await settle();
    f.componentInstance.open.set('two');
    await settle();
    expect(document.activeElement?.id).toBe('code');
    f.componentInstance.open.set('');
    await settle();
    expect(document.activeElement).toBe(q('#bid'));
    expect(el.querySelectorAll('[inert]').length).toBe(0);
    el.remove();
  });
});
