import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { of, type Observable } from 'rxjs';
import { SPOTS_PAGE, SPOT_ERRORS, type DealerSpot } from '@/lib/spinSpots';
import { VIDEO_WORDS } from '@/lib/listingVideo';
import type { SpinListing } from '@/lib/spins';
import { Api } from '../../core/api';
import { InsideView } from '../../shared/inside-view';
import { SpinView } from '../../shared/spin-view';
import { SpinSpotsEditor } from './spin-spots';

const wait = () => new Promise((r) => setTimeout(r, 0));
const urls = Array.from({ length: 36 }, (_, i) => `https://photos.example/lot-photos/spins/k1/${String(i).padStart(2, '0')}.jpg`);
const listing: SpinListing = { id: 10835, title: '2019 Toyota HiLux SR5', status: 'live', method: 'classified', category: 'cars', stock_ref: null, cover_path: null, spin: null };
const tow: DealerSpot = { id: 7, place: 'outside', kind: 'feature', label: 'Tow bar', note: 'Rated to 3,500 kg.', photo_id: 'p1', video: null, frame: 3, track: [{ d: 0, x: 0.5, y: 0.6 }],
  yaw: null, pitch: null, made_at: '2026-12-26T00:10:00Z' };
const seat: DealerSpot = { id: 8, place: 'inside', kind: 'damage', label: "Wear on the driver's seat", note: null, photo_id: null, video: 'M7lc1UVf-VE', frame: null, track: null,
  yaw: 330, pitch: -20.5, made_at: '2026-12-26T00:12:00Z' };
const page = (o: Record<string, unknown> = {}) => ({
  lot: 10835, title: '2019 Toyota HiLux SR5', can: true,
  spin: { key: 'k1', blur_key: null, frames: 36, width: 1280, height: 720, reverse: false, urls },
  inside: { key: 'i1', heading: 0, urls: { large: 'https://photos.example/lot-photos/insides/i1/large.jpg', small: 'https://photos.example/lot-photos/insides/i1/small.jpg' } },
  photos: [{ id: 'p1', path: '10835/tow.jpg', angle: 'Tow bar', url: 'https://photos.example/lot-photos/10835/tow.jpg' },
    { id: 'p2', path: '10835/seat.jpg', angle: null, url: 'https://photos.example/lot-photos/10835/seat.jpg' }],
  spots: [tow, seat],
  ...o,
});

function open(get: () => Observable<unknown>) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [{ provide: Api, useValue: { get, post: (path: string, body: Record<string, unknown>) => {
      sent.push({ path, body });
      const spot = body['spot'] as Record<string, unknown> | undefined;
      return of(body['op'] === 'save' ? { ok: true, lot: 10835, spot: { id: spot?.['id'] ?? 99, frame: null, track: null, yaw: null, pitch: null, photo_id: spot?.['photo'] ?? null, made_at: '2026-12-26T01:00:00Z', ...spot } }
        : { ok: true, lot: 10835, id: body['id'] });
    } } }],
  });
  const fixture = TestBed.createComponent(SpinSpotsEditor);
  fixture.componentRef.setInput('listing', listing);
  const closed: { outside: number; inside: number }[] = [];
  fixture.componentInstance.closed.subscribe((c) => closed.push(c));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  const type = (id: string, value: string) => { const f = q(id) as HTMLInputElement; f.value = value; f.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const spin = () => fixture.debugElement.query(By.directive(SpinView))?.componentInstance as SpinView | undefined;
  return { el, q, sent, settle, fixture, closed, type, spin };
}

describe("a listing's hotspots on the dealer dashboard (migration 144)", () => {
  // jsdom has no graphics card: the inside shows flat (and quietly)
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists the spin's and the inside's, with how many each has, and goes back with the counts", async () => {
    const { q, settle, fixture, closed } = open(() => of(page()));
    await settle();
    expect(q('spin-spots')!.textContent).toContain(SPOTS_PAGE.title('2019 Toyota HiLux SR5'));
    expect(q('spin-spots')!.textContent).toContain(SPOTS_PAGE.rules[2]);
    expect(q('ss-tab-outside')!.textContent).toContain(`${SPOTS_PAGE.onSpin} (1)`);
    expect(q('ss-tab-inside')!.textContent).toContain(`${SPOTS_PAGE.onInside} (1)`);
    expect(q('ss-item-7')!.textContent).toContain('Tow bar');
    expect(q('ss-item-7')!.textContent).toContain('Rated to 3,500 kg.');
    expect(q('ss-item-8')).toBeNull();
    q('ss-tab-inside')!.click();
    fixture.detectChanges();
    expect(q('ss-item-8')!.textContent).toContain('Wear or damage');
    expect(fixture.debugElement.query(By.directive(InsideView))).not.toBeNull();
    q('ss-done')!.click();
    expect(closed).toEqual([{ outside: 1, inside: 1 }]);
  });

  it('adds one on the spin: placed where it is tapped, followed round, checked, then saved', async () => {
    const { q, sent, settle, fixture, type, spin } = open(() => of(page()));
    await settle();
    q('ss-add')!.click();
    fixture.detectChanges();
    expect(q('ss-form')!.textContent).toContain(SPOTS_PAGE.placeOutside);
    expect(q('ss-placing')!.textContent).toBe(SPOTS_PAGE.needPlace);
    // the tabs wait while it's being placed
    expect((q('ss-tab-inside') as HTMLButtonElement).disabled).toBe(true);
    q('ss-save')!.click();
    fixture.detectChanges();
    expect(q('ss-error')!.textContent).toBe(SPOT_ERRORS.label);
    type('ss-label', 'Bull bar');
    q('ss-save')!.click();
    fixture.detectChanges();
    expect(q('ss-error')!.textContent).toBe(SPOTS_PAGE.needPlace);
    // tapped on picture 2, then followed round to picture 4; too far round, and it says so
    spin()!.tapped.emit({ frame: 2, x: 0.5, y: 0.4 });
    fixture.detectChanges();
    expect(q('ss-placing')!.textContent).toBe(`${SPOTS_PAGE.placed} ${SPOTS_PAGE.points(1)}.`);
    expect(q('ss-follow')!.textContent).toContain(SPOTS_PAGE.follow);
    spin()!.tapped.emit({ frame: 4, x: 0.55, y: 0.41 });
    fixture.detectChanges();
    expect(q('ss-placing')!.textContent).toBe(`${SPOTS_PAGE.placed} ${SPOTS_PAGE.points(2)}.`);
    spin()!.tapped.emit({ frame: 20, x: 0.5, y: 0.5 });
    fixture.detectChanges();
    expect(q('ss-placing')!.textContent).toBe(SPOTS_PAGE.far);
    q('ss-kind-damage')!.click();
    q('ss-photo-1')!.click();
    type('ss-note', 'Call 0412 345 678 about it');
    q('ss-save')!.click();
    fixture.detectChanges();
    expect(q('ss-error')!.textContent).toBe(SPOT_ERRORS.contact);
    expect(sent).toEqual([]);
    type('ss-note', 'Steel, with a winch.');
    // its video: a YouTube video's link, read here as a listing's is first
    type('ss-video', 'https://vimeo.com/76979871');
    expect(q('ss-video-watch')).toBeNull();
    q('ss-save')!.click();
    fixture.detectChanges();
    expect(q('ss-error')!.textContent).toBe(VIDEO_WORDS.notYouTube);
    expect(sent).toEqual([]);
    type('ss-video', ' https://youtu.be/M7lc1UVf-VE ');
    expect(q('ss-video-watch')!.getAttribute('href')).toBe('https://www.youtube.com/watch?v=M7lc1UVf-VE');
    q('ss-save')!.click();
    await settle();
    expect(sent).toEqual([{ path: '/api/dealer/spins/10835/spots', body: { op: 'save', spot: {
      place: 'outside', kind: 'damage', label: 'Bull bar', note: 'Steel, with a winch.', photo: 'p2', video: 'https://youtu.be/M7lc1UVf-VE', frame: 2,
      track: [{ d: 0, x: 0.5, y: 0.4 }, { d: 2, x: 0.55, y: 0.41 }] } } }]);
    expect(q('ss-said')!.textContent).toBe(SPOTS_PAGE.saved);
    expect(q('ss-item-99')!.textContent).toContain('Bull bar');
    expect(q('ss-tab-outside')!.textContent).toContain(`${SPOTS_PAGE.onSpin} (2)`);
  });

  it('places one in the middle of the view with the keyboard, and changes one inside', async () => {
    const { q, sent, settle, fixture, type } = open(() => of(page()));
    await settle();
    q('ss-tab-inside')!.click();
    fixture.detectChanges();
    q('ss-change-8')!.click();
    fixture.detectChanges();
    expect((q('ss-label') as HTMLInputElement).value).toBe("Wear on the driver's seat");
    expect((q('ss-video') as HTMLInputElement).value).toBe('https://www.youtube.com/watch?v=M7lc1UVf-VE');
    expect(q('ss-form')!.textContent).toContain(SPOTS_PAGE.placeInside);
    expect(q('ss-placing')!.textContent).toBe(SPOTS_PAGE.placed);
    q('ss-middle')!.click();
    fixture.detectChanges();
    type('ss-label', 'Wear on the seat bolster');
    q('ss-save')!.click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/dealer/spins/10835/spots', body: { op: 'save', spot: {
      id: 8, place: 'inside', kind: 'damage', label: 'Wear on the seat bolster', note: '', photo: null, video: 'https://www.youtube.com/watch?v=M7lc1UVf-VE', yaw: 0, pitch: 0 } } });
    expect(q('ss-item-8')!.textContent).toContain('Wear on the seat bolster');
  });

  it('takes one off, asked first', async () => {
    const { q, sent, settle, fixture } = open(() => of(page()));
    await settle();
    q('ss-remove-7')!.click();
    fixture.detectChanges();
    expect(q('ss-item-7')!.textContent).toContain(SPOTS_PAGE.removeAsk('Tow bar'));
    expect(sent).toEqual([]);
    q('ss-remove-yes-7')!.click();
    await settle();
    expect(sent).toEqual([{ path: '/api/dealer/spins/10835/spots', body: { op: 'remove', id: 7 } }]);
    expect(q('ss-item-7')).toBeNull();
    expect(q('ss-none')!.textContent).toBe(SPOTS_PAGE.none);
    expect(q('ss-said')!.textContent).toBe(SPOTS_PAGE.removed);
  });

  it('lets a business without a package take hotspots off, but not add or change them', async () => {
    const { q, settle } = open(() => of(page({ can: false })));
    await settle();
    expect(q('ss-add')).toBeNull();
    expect(q('ss-change-7')).toBeNull();
    expect(q('ss-remove-7')).not.toBeNull();
  });

  it('stops at twelve', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...tow, id: 100 + i, label: `Feature ${i + 1}` }));
    const { q, settle } = open(() => of(page({ spots: many })));
    await settle();
    expect(q('ss-add')).toBeNull();
    expect(q('ss-most')!.textContent).toBe(SPOTS_PAGE.most(12));
  });
});
