import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SPIN_VIEW } from '@/lib/spins';
import { SPOT_WORDS, type ListingSpot } from '@/lib/spinSpots';
import { VIDEO_ORIGIN, VIDEO_WORDS } from '@/lib/listingVideo';
import { SpinView, type SpinTap } from './spin-view';

const urls = Array.from({ length: 36 }, (_, i) => `https://photos.example/lot-photos/spins/k/${String(i).padStart(2, '0')}.jpg`);

function view(reverse = false, spots: ListingSpot[] = []) {
  const fixture = TestBed.createComponent(SpinView);
  fixture.componentRef.setInput('urls', urls);
  fixture.componentRef.setInput('reverse', reverse);
  fixture.componentRef.setInput('spots', spots);
  fixture.componentRef.setInput('title', '2019 Toyota HiLux SR5');
  fixture.componentRef.setInput('width', 1280);
  fixture.componentRef.setInput('height', 720);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const frame = () => (q('spin-frame') as HTMLImageElement).getAttribute('src');
  return { fixture, c: fixture.componentInstance, el, q, frame };
}

describe('a 360° spin', () => {
  it('shows its first picture straight away, and how far the rest have loaded', () => {
    const { c, q, frame, fixture } = view();
    expect(frame()).toBe(urls[0]);
    expect(q('spin-view')!.getAttribute('aria-label')).toBe(SPIN_VIEW.label('2019 Toyota HiLux SR5'));
    expect(q('spin-view')!.getAttribute('style')).toContain('aspect-ratio: 1280 / 720');
    c.loaded.set(9);
    fixture.detectChanges();
    expect(q('spin-loading')!.textContent).toContain(SPIN_VIEW.loading(25));
    expect(q('spin-play')).toBeNull();
  });

  it('turns as it is dragged, and with the arrow keys, which never reach the photo viewer', () => {
    const { c, q, frame, fixture } = view();
    c.loaded.set(36);
    fixture.detectChanges();
    expect(q('spin-loading')).toBeNull();
    const box = q('spin-view')!;
    Object.defineProperty(box, 'clientWidth', { value: 390 });
    const at = (type: string, x: number) => ({ type, pointerId: 1, pointerType: 'touch', button: 0, clientX: x, currentTarget: box }) as unknown as PointerEvent;
    c.down(at('pointerdown', 100));
    c.move(at('pointermove', 128));
    fixture.detectChanges();
    // a step is 390 × 1.25 / 36 = 13.5px: 28px to the right is two pictures round the other way
    expect(frame()).toBe(urls[34]);
    expect(box.getAttribute('aria-valuenow')).toBe('340');
    c.up(at('pointerup', 128));
    c.move(at('pointermove', 400));
    fixture.detectChanges();
    expect(frame()).toBe(urls[34]);
    let reached = false;
    const listen = () => { reached = true; };
    document.addEventListener('keydown', listen);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    document.removeEventListener('keydown', listen);
    fixture.detectChanges();
    expect(frame()).toBe(urls[35]);
    expect(reached).toBe(false);
  });

  it('goes the other way round when the walk did', () => {
    const { c, q, frame, fixture } = view(true);
    c.loaded.set(36);
    fixture.detectChanges();
    q('spin-view')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(frame()).toBe(urls[1]);
  });

  it('spins on its own only when asked, and stops', async () => {
    const { c, q, fixture } = view();
    c.loaded.set(36);
    fixture.detectChanges();
    expect(q('spin-play')!.textContent).toContain(SPIN_VIEW.play);
    q('spin-play')!.click();
    fixture.detectChanges();
    expect(q('spin-play')!.getAttribute('aria-pressed')).toBe('true');
    await new Promise((r) => setTimeout(r, 200));
    expect(c.frame()).not.toBe(0);
    q('spin-play')!.click();
    fixture.detectChanges();
    expect(q('spin-play')!.textContent).toContain(SPIN_VIEW.play);
    fixture.destroy();
  });
});

describe('a 360° spin\'s hotspots (migration 144)', () => {
  const spots: ListingSpot[] = [
    { id: 7, kind: 'feature', label: 'Tow bar', note: 'Rated to 3,500 kg.', photo: 'https://photos.example/lot-photos/9/tow.jpg', video: 'M7lc1UVf-VE', frame: 0,
      track: [{ d: 0, x: 0.5, y: 0.6 }, { d: 2, x: 0.6, y: 0.6 }] },
    { id: 8, kind: 'damage', label: 'Scratch on the tailgate', note: null, photo: null, frame: 18, track: [{ d: 0, x: 0.4, y: 0.5 }] },
  ];

  it('marks each on the pictures it\'s on, beside the slider, and lists them all', () => {
    const { c, q, el, fixture } = view(false, spots);
    expect(q('spin-dot-7')).toBeNull();
    c.loaded.set(36);
    fixture.detectChanges();
    const dot = q('spin-dot-7')!;
    expect(dot.style.left).toBe('50%');
    expect(dot.style.top).toBe('60%');
    expect(dot.textContent).toBe('1');
    expect(dot.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(dot.closest('[role="slider"]')).toBeNull();
    expect(dot.getAttribute('tabindex')).toBe('-1');
    expect(q('spin-dot-8')).toBeNull();
    // followed round: a picture on, halfway between its two places
    c.turnTo(1);
    fixture.detectChanges();
    expect(q('spin-dot-7')!.style.left).toBe('55%');
    c.turnTo(3);
    fixture.detectChanges();
    expect(q('spin-dot-7')).toBeNull();
    const chips = Array.from(el.querySelectorAll('[data-testid="spot-list"] .sl-chip'));
    expect(chips.map((b) => b.getAttribute('aria-label'))).toEqual([SPOT_WORDS.dot('Feature', 'Tow bar'), SPOT_WORDS.dot('Wear or damage', 'Scratch on the tailgate')]);
  });

  it('opens one from the list, turned to where it is, with its card; closing it goes back to the list', async () => {
    const { c, q, fixture, frame } = view(false, spots);
    c.loaded.set(36);
    fixture.detectChanges();
    q('spot-8')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(frame()).toBe(urls[18]);
    expect(q('spin-dot-8')!.classList).toContain('on');
    expect(q('spot-8')!.getAttribute('aria-expanded')).toBe('true');
    const card = q('spot-card')!;
    expect(card.getAttribute('aria-label')).toBe(SPOT_WORDS.dot('Wear or damage', 'Scratch on the tailgate'));
    expect(card.textContent).toContain('Wear or damage');
    expect(document.activeElement).toBe(card);
    q('spot-card-close')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(q('spot-card')).toBeNull();
    expect(document.activeElement).toBe(q('spot-8'));
    // its dot opens it too, with its photo
    c.turnTo(0);
    fixture.detectChanges();
    q('spin-dot-7')!.click();
    fixture.detectChanges();
    expect(q('spot-card')!.textContent).toContain('Rated to 3,500 kg.');
    expect(q('spot-card-photo')!.getAttribute('alt')).toBe(SPOT_WORDS.photo('Tow bar'));
    // its video: nothing from YouTube until Play, then YouTube's privacy-enhanced player in the card
    expect(q('spot-card-player')).toBeNull();
    expect(q('spot-card-video')!.textContent).toContain(VIDEO_WORDS.from);
    expect(q('spot-card-watch')!.getAttribute('href')).toBe('https://www.youtube.com/watch?v=M7lc1UVf-VE');
    expect(q('spot-card-play')!.getAttribute('aria-label')).toBe(SPOT_WORDS.video('Tow bar'));
    q('spot-card-play')!.click();
    fixture.detectChanges();
    const player = q('spot-card-player') as HTMLIFrameElement;
    expect(player.getAttribute('src')).toBe(`${VIDEO_ORIGIN}/embed/M7lc1UVf-VE?autoplay=1&rel=0&playsinline=1`);
    expect(player.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    // another hotspot's card starts without its player
    q('spot-8')!.click();
    fixture.detectChanges();
    expect(q('spot-card-video')).toBeNull();
    fixture.destroy();
  });

  it('hides the dots when asked, and keeps the list', () => {
    const { c, q, fixture } = view(false, spots);
    c.loaded.set(36);
    fixture.detectChanges();
    expect(q('spot-hide')!.textContent).toContain(SPOT_WORDS.hide);
    q('spot-hide')!.click();
    fixture.detectChanges();
    expect(q('spin-dot-7')).toBeNull();
    expect(q('spot-hide')!.textContent).toContain(SPOT_WORDS.show);
    expect(q('spot-hide')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('spot-7')).not.toBeNull();
  });

  it('in the editor, says where a tap landed (a drag still turns it), without the list or "Spin it"', () => {
    const { c, q, fixture } = view(false, spots);
    fixture.componentRef.setInput('editing', true);
    c.loaded.set(36);
    fixture.detectChanges();
    expect(q('spot-list')).toBeNull();
    expect(q('spin-play')).toBeNull();
    const taps: SpinTap[] = [];
    c.tapped.subscribe((t) => taps.push(t));
    const box = q('spin-view')!;
    Object.defineProperty(box, 'clientWidth', { value: 400 });
    box.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 225, right: 410, bottom: 245, x: 10, y: 20, toJSON: () => null });
    const at = (type: string, x: number, y: number) => ({ type, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, currentTarget: box }) as unknown as PointerEvent;
    c.down(at('pointerdown', 210, 110));
    c.up(at('pointerup', 211, 111));
    expect(taps).toEqual([{ frame: 0, x: 201 / 400, y: 91 / 225 }]);
    c.down(at('pointerdown', 100, 110));
    c.move(at('pointermove', 160, 110));
    c.up(at('pointerup', 160, 110));
    expect(taps.length).toBe(1);
    expect(c.frame()).not.toBe(0);
  });
});
