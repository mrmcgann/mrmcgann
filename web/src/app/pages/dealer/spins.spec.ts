import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { SPINS_PAGE, spinLine, type DealerSpins } from '@/lib/spins';
import { INSIDES_PAGE, insideLine, type DealerInside } from '@/lib/insides';
import { BLUR_PAGE } from '@/lib/spinBlur';
import { SPOTS_PAGE } from '@/lib/spinSpots';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { InsideView } from '../../shared/inside-view';
import { Api } from '../../core/api';
import { DealerData } from './data';
import { SpinView } from '../../shared/spin-view';
import { SpinMaker } from './spin-maker';
import { DealerSpinsPage } from './spins';

const wait = () => new Promise((r) => setTimeout(r, 0));
const urls = Array.from({ length: 36 }, (_, i) => `https://photos.example/lot-photos/spins/k1/${String(i).padStart(2, '0')}.jpg`);
const page = (o: Partial<DealerSpins> = {}): DealerSpins => ({
  store: 'Stella Motors', plan: 'premium', live: true, role: 'owner', can: true,
  limits: { min_frames: 12, max_frames: 72, min_width: 320, max_width: 2400, min_height: 240, max_height: 2400, keep_days: 90 },
  listings: [
    { id: 10835, title: '2019 Toyota HiLux SR5', status: 'live', method: 'classified', category: 'cars', stock_ref: 'H123', cover_path: null, cover_url: null,
      spin: { key: 'k1', frames: 36, width: 1280, height: 720, reverse: false, source: 'video', made_at: '2026-12-20T23:10:00Z', by: 'Sam Spinner', urls } },
    { id: 10836, title: '2018 Toyota HiLux Workmate', status: 'draft', method: 'classified', category: 'cars', stock_ref: null, cover_path: null, cover_url: null, spin: null },
  ],
  ...o,
});

function open(get: () => Observable<unknown>, role = 'owner') {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: DealerData, useValue: { days: () => 30, access: () => ({ role }) } },
      { provide: Api, useValue: { get, post: (path: string, body: Record<string, unknown>) => {
        sent.push({ path, body });
        return of(body['op'] === 'turn' ? { ok: true, reverse: body['reverse'] } : body['op'] === 'inside-turn' ? { ok: true, heading: body['heading'] } : { ok: true });
      } } }],
  });
  const fixture = TestBed.createComponent(DealerSpinsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { await wait(); fixture.detectChanges(); await wait(); fixture.detectChanges(); };
  return { el, q, sent, settle, fixture };
}

describe('360° spins', () => {
  it('lists the listings with their spins, then looks at one, turns it round and takes it off (asked first)', async () => {
    const { q, sent, settle, fixture } = open(() => of(page()));
    await settle();
    expect(q('sp-rules')!.textContent).toContain(SPINS_PAGE.rules[0]);
    expect(q('sp-has-10835')!.textContent).toBe(spinLine({ frames: 36, source: 'video', made_at: '2026-12-20T23:10:00Z', by: 'Sam Spinner' }));
    expect(q('sp-has-10835')!.textContent).toBe('36 pictures, made from a video on 21 December 2026 by Sam Spinner');
    expect(q('sp-row-10835')!.textContent).toContain(SPINS_PAGE.stock('H123'));
    expect(q('sp-row-10836')!.textContent).toContain(SPINS_PAGE.noSpin);
    expect(q('sp-row-10836')!.textContent).toContain(SPINS_PAGE.draft);
    expect(q('sp-make-10835')!.textContent).toContain(SPINS_PAGE.remake);
    expect(q('sp-make-10836')!.textContent).toContain(SPINS_PAGE.make);
    expect(q('sp-look-10836')).toBeNull();

    q('sp-look-10835')!.click();
    fixture.detectChanges();
    expect(q('sp-open-10835')!.querySelector('tb-spin-view img')?.getAttribute('src')).toBe(urls[0]);
    q('sp-turn-10835')!.click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/dealer/spins/10835', body: { op: 'turn', reverse: true } });
    expect(q('sp-said')!.textContent).toContain(SPINS_PAGE.turned);
    q('sp-remove-10835')!.click();
    fixture.detectChanges();
    expect(q('sp-open-10835')!.textContent).toContain(SPINS_PAGE.removeAsk);
    expect(sent.length).toBe(1);
    q('sp-remove-yes-10835')!.click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/dealer/spins/10835', body: { op: 'remove' } });
    expect(q('sp-said')!.textContent).toContain(SPINS_PAGE.removed);
    expect(q('sp-row-10835')!.textContent).toContain(SPINS_PAGE.noSpin);
    expect(q('sp-open-10835')).toBeNull();
  });

  it('makes one in place: from a video or photos, with how to film it', async () => {
    const { q, settle, fixture } = open(() => of(page()));
    await settle();
    q('sp-make-10836')!.click();
    fixture.detectChanges();
    expect(q('sp-listings')).toBeNull();
    expect(q('spin-maker')!.textContent).toContain(SPINS_PAGE.makerTitle('2018 Toyota HiLux Workmate'));
    expect(q('spin-way-video')!.textContent).toContain(SPINS_PAGE.fromVideo);
    expect(q('spin-way-photos')!.textContent).toContain(SPINS_PAGE.fromPhotos);
    expect(q('spin-maker')!.textContent).toContain(SPINS_PAGE.how[2]);
    expect((q('spin-video') as HTMLInputElement).accept).toBe('video/*');
    expect((q('spin-photos') as HTMLInputElement).multiple).toBe(true);
    q('spin-cancel')!.click();
    fixture.detectChanges();
    expect(q('spin-maker')).toBeNull();
    expect(q('sp-listings')).not.toBeNull();
  });

  it('brings the maker into view as it opens in the list\'s place, and the listing as it closes', async () => {
    const seen: string[] = [];
    const proto = Element.prototype as unknown as { scrollIntoView?: () => void }, real = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { seen.push(this.id); };
    try {
      const { q, settle } = open(() => of(page()));
      await settle();
      expect(seen).toEqual([]);
      q('sp-make-10836')!.click();
      await settle();
      expect(seen).toEqual(['sp-work']);
      q('spin-cancel')!.click();
      await settle();
      expect(seen).toEqual(['sp-work', 'sp-row-10836']);
    } finally {
      proto.scrollIntoView = real;
    }
  });

  it('says spins come with a dealer package: the owner chooses one, the team asks', async () => {
    let s = open(() => of(page({ can: false, plan: 'store' })));
    await s.settle();
    expect(s.q('sp-no-package')!.textContent).toContain(SPINS_PAGE.noPackage);
    expect(s.q('sp-package-link')!.getAttribute('href')).toBe('/account/store');
    expect(s.q('sp-make-10836')).toBeNull();
    // a spin already made can still be looked at
    expect(s.q('sp-look-10835')).not.toBeNull();
    TestBed.resetTestingModule();
    s = open(() => of(page({ can: false, plan: 'store', role: 'sales' })), 'sales');
    await s.settle();
    expect(s.q('sp-no-package')!.textContent).toContain(SPINS_PAGE.noPackageTeam);
    expect(s.q('sp-package-link')).toBeNull();
  });
});

describe("360° spins: a listing's inside (migration 136)", () => {
  const inside: DealerInside = {
    key: 'i1', width: 4096, height: 2048, heading: 0, made_at: '2026-12-24T23:10:00Z', by: 'Sam Spinner',
    urls: { large: 'https://photos.example/lot-photos/insides/i1/large.jpg', small: 'https://photos.example/lot-photos/insides/i1/small.jpg' },
  };
  const withInside = (spun: boolean) => {
    const p = page();
    return { ...p, listings: p.listings.map((l, n) => (n === 0 ? { ...l, inside, spin: spun ? l.spin : null } : { ...l, inside: null })) };
  };
  // jsdom has no graphics card: the inside shows flat (and quietly)
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('shows each listing\'s inside, looked round, turned to start where it faces, and taken off (asked first)', async () => {
    const { q, sent, settle, fixture } = open(() => of(withInside(true)));
    await settle();
    expect(q('sp-inside-has-10835')!.textContent).toBe(`${INSIDES_PAGE.part}: ${insideLine(inside)}`);
    expect(q('sp-inside-has-10835')!.textContent).toBe('The inside: A 360° photo, added on 25 December 2026 by Sam Spinner');
    expect(q('sp-inside-none-10836')!.textContent).toBe(INSIDES_PAGE.none);
    expect(q('sp-inside-add-10835')!.textContent).toContain(INSIDES_PAGE.another);
    expect(q('sp-inside-add-10836')!.textContent).toContain(INSIDES_PAGE.add);
    expect(q('sp-inside-look-10836')).toBeNull();

    q('sp-inside-look-10835')!.click();
    fixture.detectChanges();
    expect(q('sp-inside-open-10835')).not.toBeNull();
    expect(q('sp-inside-needs-10835')).toBeNull();
    // the business's own preview: never "Look round"
    expect(q('sp-inside-open-10835')!.querySelector('[data-testid="inside-play"]')).toBeNull();
    // turned to face the front, then "Start facing this way"
    (fixture.debugElement.query(By.directive(InsideView)).componentInstance as InsideView).turned.emit(200);
    q('sp-inside-start-10835')!.click();
    await settle();
    expect(sent[0]).toEqual({ path: '/api/dealer/spins/10835', body: { op: 'inside-turn', heading: 200 } });
    expect(q('sp-said')!.textContent).toContain(INSIDES_PAGE.turned);

    q('sp-inside-remove-10835')!.click();
    fixture.detectChanges();
    expect(q('sp-inside-open-10835')!.textContent).toContain(INSIDES_PAGE.removeAsk);
    expect(sent.length).toBe(1);
    q('sp-inside-remove-yes-10835')!.click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/dealer/spins/10835', body: { op: 'inside-remove' } });
    expect(q('sp-said')!.textContent).toContain(INSIDES_PAGE.removed);
    expect(q('sp-inside-none-10835')).not.toBeNull();
    expect(q('sp-inside-open-10835')).toBeNull();
    // the spin of the outside stays
    expect(q('sp-has-10835')).not.toBeNull();
  });

  it('says an inside shows once the listing has a spin, and adds one in place with how to take it', async () => {
    const { q, settle, fixture } = open(() => of(withInside(false)));
    await settle();
    q('sp-inside-look-10835')!.click();
    fixture.detectChanges();
    expect(q('sp-inside-needs-10835')!.textContent).toContain(INSIDES_PAGE.needsSpin);
    q('sp-inside-add-10836')!.click();
    fixture.detectChanges();
    expect(q('sp-listings')).toBeNull();
    expect(q('sp-inside-open-10835')).toBeNull();
    expect(q('inside-maker')!.textContent).toContain(INSIDES_PAGE.makerTitle('2018 Toyota HiLux Workmate'));
    expect(q('inside-maker')!.textContent).toContain(INSIDES_PAGE.how[3]);
    expect((q('inside-file') as HTMLInputElement).accept).toContain('image/jpeg');
    q('inside-cancel')!.click();
    fixture.detectChanges();
    expect(q('inside-maker')).toBeNull();
    expect(q('sp-listings')).not.toBeNull();
  });

  it('lets a business without a package look at an inside it has, but not add one', async () => {
    const p = withInside(true);
    const { q, settle } = open(() => of({ ...p, can: false, plan: 'store' }));
    await settle();
    expect(q('sp-inside-look-10835')).not.toBeNull();
    expect(q('sp-inside-add-10835')).toBeNull();
    expect(q('sp-inside-add-10836')).toBeNull();
  });
});

describe('360° spins: hotspots and the background blur (migration 144)', () => {
  const blurred = urls.map((u) => u.replace('/k1/', '/b1/'));
  /** what the API says to { op: "blur" } */
  let blurs: () => Observable<unknown> = () => of({ ok: true, lot: 10835, blur_key: 'b1', urls: blurred, plain: urls });

  function page2(o: Partial<DealerSpins> = {}): DealerSpins {
    const p = page({ blur: { on: false, set: true, ready: true }, ...o });
    return { ...p, listings: p.listings.map((l, n) => (n === 0 ? { ...l, spots: { outside: 2, inside: 1 } } : { ...l, spots: { outside: 0, inside: 0 } })) };
  }

  function openFull(get: () => Observable<unknown>, role = 'owner') {
    const sent: { path: string; body: unknown }[] = [];
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: DealerData, useValue: { days: () => 30, access: () => ({ role }) } }, 
        { provide: Api, useValue: { get,
          post: (path: string, body: Record<string, unknown>) => {
            sent.push({ path, body });
            if (path.endsWith('/settings')) return of({ ok: true, on: body['blur'] });
            return body['op'] === 'blur' ? blurs() : of({ ok: true });
          } } }],
    });
    const fixture = TestBed.createComponent(DealerSpinsPage);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
    return { el, q, sent, settle, fixture };
  }

  beforeEach(() => {
    blurs = () => of({ ok: true, lot: 10835, blur_key: 'b1', urls: blurred, plain: urls });
    Object.assign(URL, { createObjectURL: () => `blob:${location.origin}/1`, revokeObjectURL: () => undefined });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    delete (URL as unknown as Record<string, unknown>)['createObjectURL'];
    delete (URL as unknown as Record<string, unknown>)['revokeObjectURL'];
    vi.restoreAllMocks();
  });

  it('says how many hotspots each has, and opens their editor in place', async () => {
    const { q, settle, fixture } = openFull((() => of(page2())) as () => Observable<unknown>);
    await settle();
    expect(q('sp-spots-10835')!.textContent).toBe(SPOTS_PAGE.line(2, 1));
    expect(q('sp-spots-10835')!.textContent).toBe('Hotspots: 2 on the spin, 1 inside');
    expect(q('sp-spots-open-10835')!.textContent).toContain(SPOTS_PAGE.open(3));
    // no spin and no inside: nothing to put a hotspot on
    expect(q('sp-spots-10836')).toBeNull();
    q('sp-spots-open-10835')!.click();
    fixture.detectChanges();
    expect(q('sp-listings')).toBeNull();
    expect(q('spin-spots')!.textContent).toContain(SPOTS_PAGE.title('2019 Toyota HiLux SR5'));
  });

  it("lets the owner choose whether new spins are blurred; the team sees what's chosen", async () => {
    let s = openFull((() => of(page2())) as () => Observable<unknown>);
    await s.settle();
    const box = s.q('sp-blur-on') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(s.q('sp-blur-setting')!.textContent).toContain(BLUR_PAGE.settingHint);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await s.settle();
    expect(s.sent).toEqual([{ path: '/api/dealer/spins/settings', body: { blur: true } }]);
    expect(s.q('sp-said')!.textContent).toContain(BLUR_PAGE.settingOn);
    // the maker ticks "Blur the background" as chosen
    s.q('sp-make-10836')!.click();
    s.fixture.detectChanges();
    TestBed.resetTestingModule();
    s = openFull((() => of(page2({ role: 'sales', blur: { on: true, set: false, ready: true } }))) as () => Observable<unknown>, 'sales');
    await s.settle();
    expect(s.q('sp-blur-on')).toBeNull();
    expect(s.q('sp-blur-team')!.textContent).toContain(`${BLUR_PAGE.settingOn} ${BLUR_PAGE.settingTeam}`);
    TestBed.resetTestingModule();
    // where the blur can't be made, nothing's said of it
    s = openFull((() => of(page2({ blur: { on: false, set: true, ready: false } }))) as () => Observable<unknown>);
    await s.settle();
    expect(s.q('sp-blur-setting')).toBeNull();
    s.q('sp-look-10835')!.click();
    s.fixture.detectChanges();
    expect(s.q('sp-blur-10835')).toBeNull();
  });

  const shown = (q: (id: string) => HTMLElement | null) => (q('sp-open-10835')!.querySelector('[data-testid="spin-frame"]') as HTMLImageElement).getAttribute('src');

  it("blurs a spin's background, looked at with and without it, then takes the blur off", async () => {
    const answer = new Subject<unknown>();
    blurs = () => answer;
    const { q, sent, settle, fixture } = openFull((() => of(page2())) as () => Observable<unknown>);
    await settle();
    q('sp-look-10835')!.click();
    fixture.detectChanges();
    // where its pictures go is beside the button
    expect(q('sp-open-10835')!.textContent).toContain(BLUR_PAGE.how);
    expect(q('sp-plain-10835')).toBeNull();
    q('sp-blur-10835')!.click();
    await settle();
    expect(sent).toEqual([{ path: '/api/dealer/spins/10835', body: { op: 'blur' } }]);
    expect(q('sp-blurring-10835')!.textContent).toBe(BLUR_PAGE.blurring);
    expect((q('sp-blur-10835') as HTMLButtonElement).disabled).toBe(true);
    answer.next({ ok: true, lot: 10835, blur_key: 'b1', urls: blurred, plain: urls });
    answer.complete();
    await settle();
    expect(q('sp-blurring-10835')).toBeNull();
    expect(q('sp-said')!.textContent).toContain(BLUR_PAGE.saved);
    expect(q('sp-blurred-10835')!.textContent).toBe(BLUR_PAGE.blurred);
    expect(shown(q)).toBe(blurred[0]);
    q('sp-plain-10835')!.click();
    fixture.detectChanges();
    expect(shown(q)).toBe(urls[0]);
    q('sp-blur-off-10835')!.click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/dealer/spins/10835', body: { op: 'blur-off' } });
    expect(q('sp-said')!.textContent).toContain(BLUR_PAGE.offDone);
    expect(q('sp-blurred-10835')).toBeNull();
    expect(shown(q)).toBe(urls[0]);
  });

  /** The maker with a spin of 12 photos to look at. */
  function maker(offer: boolean | null) {
    const uploads: FormData[] = [];
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { upload: (_p: string, body: FormData) => {
      uploads.push(body);
      return of({ type: HttpEventType.Response, body: { ok: true, spin: { key: 'k9', frames: 12, width: 1280, height: 720, reverse: false, source: 'photos', urls: urls.slice(0, 12) } } });
    } } }] });
    const fixture = TestBed.createComponent(SpinMaker);
    fixture.componentRef.setInput('listing', page().listings[1]);
    fixture.componentRef.setInput('blurOffer', offer);
    const saved: { spin: { key: string }; blur: boolean }[] = [];
    fixture.componentInstance.saved.subscribe((x) => saved.push(x));
    const blobs = Array.from({ length: 12 }, (_, i) => new Blob(['x'.repeat(i + 1)], { type: 'image/jpeg' }));
    fixture.componentInstance.frames.set({ blobs, width: 1280, height: 720, source: 'photos' });
    fixture.componentInstance.urls.set(urls.slice(0, 12));
    fixture.componentInstance.step.set('preview');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, uploads, saved, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
  }

  it('ticks "Blur the background" in the maker as the business chose', async () => {
    const { fixture, el, q, uploads, saved } = maker(true);
    const tick = q('spin-blur-tick') as HTMLInputElement;
    expect(tick.checked).toBe(true);
    expect(el.textContent).toContain(BLUR_PAGE.how);
    q('spin-save')!.click();
    await wait();
    expect(uploads[0].getAll('frame').length).toBe(12);
    expect(saved).toMatchObject([{ spin: { key: 'k9' }, blur: true }]);
    // not offered where it can't be made
    fixture.componentRef.setInput('blurOffer', null);
    fixture.componentInstance.step.set('preview');
    fixture.detectChanges();
    expect(q('spin-blur-tick')).toBeNull();
    q('spin-save')!.click();
    await wait();
    expect(saved[1].blur).toBe(false);
  });

  it('opens on the view they choose: its pictures in the same order, from there', async () => {
    const { fixture, q, uploads } = maker(null);
    const view = fixture.debugElement.query(By.directive(SpinView)).componentInstance as SpinView;
    view.turnTo(5);
    fixture.detectChanges();
    expect(q('spin-first-set')).toBeNull();
    q('spin-first')!.click();
    fixture.detectChanges();
    expect(q('spin-first-set')!.textContent).toBe(SPINS_PAGE.firstSet);
    expect(view.frame()).toBe(0);
    expect(fixture.componentInstance.urls()[0]).toBe(urls[5]);
    q('spin-save')!.click();
    await wait();
    expect((uploads[0].getAll('frame') as File[]).map((f) => f.size)).toEqual([6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5]);
  });

  it("says when what's listed can't be found to blur round; one just made is on its listing all the same", async () => {
    const said = "We couldn't find what's listed in enough of the pictures to blur round it.";
    blurs = () => throwError(() => new HttpErrorResponse({ status: 422, error: { error: said } }));
    const { q, settle, fixture } = openFull((() => of(page2())) as () => Observable<unknown>);
    await settle();
    q('sp-look-10835')!.click();
    fixture.detectChanges();
    q('sp-blur-10835')!.click();
    await settle();
    expect(q('sp-open-10835')!.querySelector('[role="alert"]')!.textContent).toBe(said);
    expect((q('sp-blur-10835') as HTMLButtonElement).disabled).toBe(false);
    const p = page2();
    await (fixture.componentInstance as DealerSpinsPage).saved(p.listings[0], { spin: p.listings[0].spin!, blur: true });
    await settle();
    expect(q('sp-open-10835')!.querySelector('[role="alert"]')!.textContent).toBe(BLUR_PAGE.notBlurred(said));
    expect(q('sp-has-10835')).not.toBeNull();
  });
});
