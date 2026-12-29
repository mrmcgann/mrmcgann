import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { PIN_PAGE, PIN_SAID, PIN_ZOOM, dragged, pinKept, type StorePin } from '@/lib/storeMap';
import { Api } from '../core/api';
import { PinEditor, type PinAddress } from './pin-editor';

const yatala: PinAddress = { street: '3 Peachey Rd', suburb: 'Yatala', state: 'QLD', postcode: '4207' };
const start = { lat: -27.75938, lng: 153.21328 };

/** The page it's on: it keeps the pin, as Your store's form does. */
@Component({
  imports: [PinEditor],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<tb-pin-editor [address]="address()" [pin]="pin()" [moved]="moved()" [removed]="pin() === null && off()" (changed)="take($event)" />`,
})
class Page {
  readonly address = signal<PinAddress>(yatala);
  readonly pin = signal<StorePin | null>(null);
  readonly moved = signal(false);
  readonly off = signal(false);
  readonly said: (StorePin | null)[] = [];
  take(p: StorePin | null) { this.said.push(p); this.pin.set(p); this.off.set(p === null); }
}

/** A picture that's there as soon as it's asked for (the tests' browser fetches none). */
class Here { onload?: () => void; set src(_: string) { queueMicrotask(() => this.onload?.()); } }
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function open(over: { pin?: StorePin; find?: () => unknown; picture?: (path: string, params: Record<string, string>) => unknown } = {}) {
  const found: unknown[] = [], asked: Record<string, string>[] = [];
  TestBed.configureTestingModule({
    providers: [{ provide: Api, useValue: {
      post: (path: string, body: unknown) => { found.push([path, body]); return over.find ? over.find() : of({ ...start, how: 'street', zoom: 17 }); },
      picture: (path: string, params: Record<string, string>) => { asked.push({ path, ...params }); return over.picture ? over.picture(path, params) : of(new Blob(['webp'], { type: 'image/webp' })); },
    } }],
  });
  const f = TestBed.createComponent(Page);
  if (over.pin) f.componentInstance.pin.set(over.pin);
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) { await wait(i ? 0 : ms); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const point = (type: string, x: number, y: number, id = 1) => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
    Object.assign(e, { pointerId: id, pointerType: 'mouse' });
    q('store-pin-map')!.dispatchEvent(e);
    f.detectChanges();
  };
  /** where the piece of map showing sits: how far across and down, and how much bigger */
  const sits = () => {
    const t = q('store-pin-picture')!.style.transform, [x, y = 0] = /translate\(([^)]*)\)/.exec(t)![1].split(',').map(parseFloat);
    return [x, y, parseFloat(/scale\(([^)]*)\)/.exec(t)![1])];
  };
  return { f, page: f.componentInstance, el, q, settle, found, asked, point, sits };
}

describe('A business putting its pin on the map', () => {
  let made = 0;
  beforeEach(() => {
    vi.stubGlobal('Image', Here);
    // the tests' fingers aren't real ones, so there's nothing to hold on to
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => undefined);
    made = 0;
    URL.createObjectURL = () => `blob:map-${++made}`;
    URL.revokeObjectURL = () => undefined;
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('asks for the whole address first, then starts from its street', async () => {
    const { page, q, settle, found, asked, f } = await open();
    page.address.set({ ...yatala, street: ' ' });
    f.detectChanges();
    expect(q('store-pin-needs')!.textContent).toBe(PIN_PAGE.needs);
    expect(q('store-pin-put')).toBeNull();
    page.address.set(yatala);
    f.detectChanges();
    q('store-pin-put')!.click();
    await settle();
    expect(found).toEqual([['/api/account/store/find', yatala]]);
    expect(page.said).toEqual([start]);
    expect(q('store-pin-how')!.textContent).toBe(PIN_PAGE.found['street']);
    // one piece of map, for the pin itself, as close as its street
    expect(asked).toEqual([{ path: '/api/account/store/map', lat: String(start.lat), lng: String(start.lng), zoom: '17' }]);
    expect((q('store-pin-picture') as HTMLImageElement).src).toBe('blob:map-1');
  });

  it("follows the map as it's dragged, and the pin goes where it stops", async () => {
    const { page, q, settle, asked, point, sits } = await open({ pin: start });
    expect(asked[0]).toMatchObject({ zoom: String(PIN_ZOOM.number) });
    expect(q('store-pin-how')!.textContent).toBe(PIN_PAGE.move);
    point('pointerdown', 400, 200);
    point('pointermove', 340, 230);
    expect(sits()).toEqual([-60, 30, 1]);
    expect(page.said).toEqual([]);
    point('pointerup', 340, 230);
    const to = dragged(start, -60, 30, PIN_ZOOM.number);
    expect(page.said).toEqual([pinKept(to)]);
    // the map went left and down, so the pin's further east and north
    expect(to.lng > start.lng && to.lat > start.lat).toBe(true);
    await settle();
    expect(asked[1]).toMatchObject({ lat: String(to.lat), lng: String(to.lng) });
    expect(sits()).toEqual([0, 0, 1]);
  });

  it('moves with the arrow keys and comes closer with + and the buttons, as far as the map goes', async () => {
    const { page, q, settle, asked } = await open({ pin: start });
    const key = (k: string, shiftKey = false) => q('store-pin-map')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));
    key('ArrowRight');
    expect(page.said.at(-1)).toEqual(pinKept(dragged(start, -50, 0, PIN_ZOOM.number)));
    key('ArrowUp', true);
    expect(page.said.at(-1)!.lat).toBeGreaterThan(start.lat);
    // several presses, one piece of map
    await settle(300);
    expect(asked.length).toBe(2);
    key('+');
    key('+');
    await settle(300);
    expect(asked.at(-1)).toMatchObject({ zoom: String(PIN_ZOOM.max) });
    expect((q('store-pin-closer') as HTMLButtonElement).disabled).toBe(true);
    q('store-pin-further')!.click();
    await settle(300);
    expect(asked.at(-1)).toMatchObject({ zoom: String(PIN_ZOOM.max - 1) });
    expect((q('store-pin-closer') as HTMLButtonElement).disabled).toBe(false);
  });

  it("comes closer with two fingers, the pin staying where it is", async () => {
    const { page, settle, asked, point, sits } = await open({ pin: start });
    point('pointerdown', 300, 200, 1);
    point('pointerdown', 340, 200, 2);
    point('pointermove', 360, 200, 2);
    expect(sits()).toEqual([0, 0, 1.5]);
    point('pointerup', 360, 200, 2);
    point('pointerup', 300, 200, 1);
    await settle();
    expect(page.said).toEqual([]);
    expect(Number(asked.at(-1)!['zoom'])).toBeCloseTo(PIN_ZOOM.number + Math.log2(1.5), 6);
  });

  it('takes it off, says when its address has changed, and brings the map back with the pin', async () => {
    const { page, q, settle, f } = await open({ pin: start });
    q('store-pin-remove')!.click();
    await settle();
    expect(page.said).toEqual([null]);
    expect(q('store-pin-map')).toBeNull();
    expect(q('store-pin-removed')!.textContent).toBe(PIN_PAGE.removed);
    page.off.set(false);
    page.moved.set(true);
    f.detectChanges();
    expect(q('store-pin-moved')!.textContent).toBe(PIN_PAGE.moved);
    page.moved.set(false);
    page.pin.set(start);
    await settle();
    expect((q('store-pin-picture') as HTMLImageElement).src).toBe('blob:map-2');
  });

  it("says what the API says when there's no map, and never shows a piece that comes late", async () => {
    const said = (error: string, status: number) => throwError(() => new HttpErrorResponse({ status, error: { error } }));
    const one = await open({ find: () => said(PIN_SAID.where, 400) });
    one.q('store-pin-put')!.click();
    await one.settle();
    expect(one.q('store-pin-problem')!.textContent).toBe(PIN_SAID.where);
    expect(one.page.said).toEqual([]);
    TestBed.resetTestingModule();
    // a picture's refusal comes as a file too
    const two = await open({ pin: start, picture: () => throwError(() => new HttpErrorResponse({ status: 429, error: new Blob([JSON.stringify({ error: PIN_SAID.hour })]) })) });
    await two.settle(20);
    expect(two.q('store-pin-problem')!.textContent).toBe(PIN_SAID.hour);
    TestBed.resetTestingModule();
    const answers: Subject<Blob>[] = [];
    const three = await open({ pin: start, picture: () => { const s = new Subject<Blob>(); answers.push(s); return s; } });
    three.q('store-pin-further')!.click();
    await three.settle(300);
    expect(answers.length).toBe(2);
    for (const i of [1, 0]) { answers[i].next(new Blob(['webp'])); answers[i].complete(); await three.settle(); }
    // the second asked for came first and stays
    expect((three.q('store-pin-picture') as HTMLImageElement).src).toBe('blob:map-1');
    expect(three.sits()).toEqual([0, 0, 1]);
  });
});
