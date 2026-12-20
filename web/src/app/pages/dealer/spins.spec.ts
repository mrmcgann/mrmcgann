import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, type Observable } from 'rxjs';
import { SPINS_PAGE, spinLine, type DealerSpins } from '@/lib/spins';
import { Api } from '../../core/api';
import { DealerData } from './data';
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
      { provide: Api, useValue: { get, post: (path: string, body: Record<string, unknown>) => { sent.push({ path, body }); return of(body['op'] === 'turn' ? { ok: true, reverse: body['reverse'] } : { ok: true }); } } }],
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
