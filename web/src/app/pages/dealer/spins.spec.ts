import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { of, type Observable } from 'rxjs';
import { SPINS_PAGE, spinLine, type DealerSpins } from '@/lib/spins';
import { INSIDES_PAGE, insideLine, type DealerInside } from '@/lib/insides';
import { BLUR_PAGE, type Box } from '@/lib/spinBlur';
import { SPOTS_PAGE } from '@/lib/spinSpots';
import { HttpEventType } from '@angular/common/http';
import { InsideView } from '../../shared/inside-view';
import { Api } from '../../core/api';
import { DealerData } from './data';
import { SpinBlurError, SpinBlurer } from './spin-blur';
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
  const found: unknown[] = [];
  const steps = {
    files: async (sources: (Blob | string)[], progress: (n: number) => void) => { progress(sources.length); return sources.map(() => new Blob(['x'], { type: 'image/jpeg' })); },
    copies: async (files: Blob[]) => ({ picks: [0, 18], copies: files.slice(0, 2) }),
    boxes: (f: unknown[], picks: number[], frames: number): Box[] => { found.push({ f, picks, frames }); return Array.from({ length: frames }, () => ({ x: 0.2, y: 0.3, w: 0.6, h: 0.5 })); },
    blur: async (files: Blob[], _b: Box[], _w: number, _h: number, progress: (n: number) => void) => { progress(files.length); return files.map(() => new Blob(['b'], { type: 'image/jpeg' })); },
  };
  const made: string[] = [];

  function page2(o: Partial<DealerSpins> = {}): DealerSpins {
    const p = page({ blur: { on: false, set: true, ready: true }, ...o });
    return { ...p, listings: p.listings.map((l, n) => (n === 0 ? { ...l, spots: { outside: 2, inside: 1 } } : { ...l, spots: { outside: 0, inside: 0 } })) };
  }

  function openFull(get: () => Observable<unknown>, role = 'owner') {
    const sent: { path: string; body: unknown }[] = [];
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: DealerData, useValue: { days: () => 30, access: () => ({ role }) } }, { provide: SpinBlurer, useValue: steps },
        { provide: Api, useValue: { get,
          post: (path: string, body: Record<string, unknown>) => {
            sent.push({ path, body });
            if (path.endsWith('/settings')) return of({ ok: true, on: body['blur'] });
            if (path.endsWith('/find')) return of({ found: [[{ name: 'Car', score: 0.9, box: [0.2, 0.3, 0.6, 0.5] }], []] });
            return of({ ok: true });
          },
          upload: (path: string, body: FormData) => {
            sent.push({ path, body: body.getAll('frame').length });
            return of({ type: HttpEventType.Response, body: { ok: true, lot: 10835, blur_key: 'b1', urls: blurred } });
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
    found.length = 0;
    made.length = 0;
    Object.assign(URL, { createObjectURL: () => { made.push('blob'); return `blob:${location.origin}/${made.length}`; }, revokeObjectURL: () => undefined });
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

  it("blurs a spin's background from its own pictures, shown with them to compare, then takes the blur off", async () => {
    let p = page2();
    const { q, sent, settle, fixture } = openFull((() => of(p)) as () => Observable<unknown>);
    await settle();
    q('sp-look-10835')!.click();
    fixture.detectChanges();
    q('sp-blur-10835')!.click();
    await settle();
    expect(q('spin-blur')!.textContent).toContain(BLUR_PAGE.title('2019 Toyota HiLux SR5'));
    expect(q('spin-blur')!.textContent).toContain(BLUR_PAGE.how);
    // what's found in the small copies, read round the spin
    expect(sent[0].path).toBe('/api/dealer/spins/find');
    expect((sent[0].body as FormData).get('lotId')).toBe('10835');
    expect((sent[0].body as FormData).getAll('picture').length).toBe(2);
    expect(found).toEqual([{ f: [[{ name: 'Car', score: 0.9, box: [0.2, 0.3, 0.6, 0.5] }], []], picks: [0, 18], frames: 36 }]);
    const preview = () => (q('spin-blur')!.querySelector('[data-testid="spin-frame"]') as HTMLImageElement).getAttribute('src');
    expect(preview()).toBe(`blob:${location.origin}/1`);
    q('blur-plain')!.click();
    fixture.detectChanges();
    expect(preview()).toBe(`blob:${location.origin}/37`);
    p = { ...p, listings: p.listings.map((l, n) => (n === 0 && l.spin ? { ...l, spin: { ...l.spin, blur_key: 'b1', urls: blurred, plain: urls } } : l)) };
    q('blur-save')!.click();
    await settle();
    expect(sent[1]).toEqual({ path: '/api/dealer/spins/blur', body: 36 });
    expect(q('spin-blur')).toBeNull();
    expect(q('sp-said')!.textContent).toContain(BLUR_PAGE.saved);
    expect(q('sp-blurred-10835')!.textContent).toBe(BLUR_PAGE.blurred);
    q('sp-blur-off-10835')!.click();
    await settle();
    expect(sent[2]).toEqual({ path: '/api/dealer/spins/10835', body: { op: 'blur-off' } });
    expect(q('sp-said')!.textContent).toContain(BLUR_PAGE.offDone);
    expect(q('sp-blurred-10835')).toBeNull();
  });

  it('ticks "Blur the background" in the maker as the business chose, and sends its pictures on to be blurred', async () => {
    const uploads: FormData[] = [];
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { upload: (_p: string, body: FormData) => {
      uploads.push(body);
      return of({ type: HttpEventType.Response, body: { ok: true, spin: { key: 'k9', frames: 12, width: 1280, height: 720, reverse: false, source: 'photos', urls: urls.slice(0, 12) } } });
    } } }] });
    const fixture = TestBed.createComponent(SpinMaker);
    fixture.componentRef.setInput('listing', page().listings[1]);
    fixture.componentRef.setInput('blurOffer', true);
    const saved: { blurFrom?: Blob[] }[] = [];
    fixture.componentInstance.saved.subscribe((x) => saved.push(x));
    const blobs = Array.from({ length: 12 }, () => new Blob(['x'], { type: 'image/jpeg' }));
    fixture.componentInstance.frames.set({ blobs, width: 1280, height: 720, source: 'photos' });
    fixture.componentInstance.urls.set(urls.slice(0, 12));
    fixture.componentInstance.step.set('preview');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const tick = el.querySelector('[data-testid="spin-blur-tick"]') as HTMLInputElement;
    expect(tick.checked).toBe(true);
    expect(el.textContent).toContain(BLUR_PAGE.how);
    (el.querySelector('[data-testid="spin-save"]') as HTMLButtonElement).click();
    await wait();
    expect(uploads[0].getAll('frame').length).toBe(12);
    expect(saved[0].blurFrom).toBe(blobs);
    // not offered where it can't be made
    fixture.componentRef.setInput('blurOffer', null);
    fixture.componentInstance.step.set('preview');
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="spin-blur-tick"]')).toBeNull();
  });

  it("says when what's listed can't be found to blur round, and tries again", async () => {
    const { q, settle, fixture } = openFull((() => of(page2())) as () => Observable<unknown>);
    const boxes = steps.boxes;
    steps.boxes = () => { throw new SpinBlurError('notFound'); };
    try {
      await settle();
      q('sp-look-10835')!.click();
      fixture.detectChanges();
      q('sp-blur-10835')!.click();
      await settle();
      expect(q('blur-error')!.textContent).toBe(BLUR_PAGE.notFound);
      expect(q('blur-again')!.textContent).toBe(BLUR_PAGE.again);
      expect(q('blur-save')).toBeNull();
    } finally {
      steps.boxes = boxes;
    }
  });
});
