import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { COMPARE_KEY } from '@/lib/compare';
import { CompareTick, CompareTray, Comparing } from './compare';

function tick(id: number, title = `Listing ${id}`) {
  const f = TestBed.createComponent(CompareTick);
  f.componentRef.setInput('id', id);
  f.componentRef.setInput('title', title);
  f.detectChanges();
  return f;
}

/** Tick or untick (a checkbox off the page doesn't fire change when clicked: the HTML standard's activation behaviour). */
function toggle(f: { nativeElement: HTMLElement; detectChanges(): void }) {
  const box = f.nativeElement.querySelector('input') as HTMLInputElement;
  box.checked = !box.checked;
  box.dispatchEvent(new Event('change'));
  f.detectChanges();
}

describe('Compare', () => {
  afterEach(() => localStorage.removeItem(COMPARE_KEY));

  it('ticks listings into the browser\'s list, four at most, and the tray offers to compare two or more', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const tray = TestBed.createComponent(CompareTray);
    await tray.whenStable();
    expect(tray.nativeElement.querySelector('[data-testid="compare-tray"]')).toBeNull();
    const ticks = [1, 2, 3, 4, 5].map((id) => tick(id));
    toggle(ticks[0]);
    tray.detectChanges();
    expect(tray.nativeElement.textContent).toContain('1 to compare: pick one more');
    expect(tray.nativeElement.querySelector('[data-testid="compare-open"]')).toBeNull();
    for (const t of ticks.slice(1)) toggle(t);
    tray.detectChanges();
    expect(JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]').map((p: { id: number }) => p.id)).toEqual([1, 2, 3, 4]);
    expect(ticks[4].nativeElement.textContent).toContain('Compare up to 4. Remove one first.');
    expect((tray.nativeElement.querySelector('[data-testid="compare-open"]') as HTMLAnchorElement).getAttribute('href')).toBe('/compare?ids=1,2,3,4');
    // unticking takes it out; Clear empties the list
    toggle(ticks[1]);
    expect(TestBed.inject(Comparing).picks().map((p) => p.id)).toEqual([1, 3, 4]);
    (tray.nativeElement.querySelector('button') as HTMLButtonElement).click();
    tray.detectChanges();
    expect(localStorage.getItem(COMPARE_KEY)).toBe('[]');
    expect(tray.nativeElement.querySelector('[data-testid="compare-tray"]')).toBeNull();
  });
});
