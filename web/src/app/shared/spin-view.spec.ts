import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SPIN_VIEW } from '@/lib/spins';
import { SpinView } from './spin-view';

const urls = Array.from({ length: 36 }, (_, i) => `https://photos.example/lot-photos/spins/k/${String(i).padStart(2, '0')}.jpg`);

function view(reverse = false) {
  const fixture = TestBed.createComponent(SpinView);
  fixture.componentRef.setInput('urls', urls);
  fixture.componentRef.setInput('reverse', reverse);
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
