import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CostInput } from './cost-input';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CostInput],
  template: `<input [tbCost]="cost()" (tbCostChange)="cost.set($event)" />`,
})
class Box {
  readonly cost = signal<number | null>(8.5);
}

describe('CostInput', () => {
  it('stays as it is typed, and reads as money once it is left', async () => {
    const f = TestBed.createComponent(Box);
    await f.whenStable();
    const box = (f.nativeElement as HTMLElement).querySelector('input')!;
    const type = async (s: string) => { box.value = s; box.dispatchEvent(new Event('input')); await f.whenStable(); };
    expect(box.value).toBe('8.50');
    await type('9.');
    expect([box.value, f.componentInstance.cost()]).toEqual(['9.', 9]);
    await type('9.7');
    expect([box.value, f.componentInstance.cost()]).toEqual(['9.7', 9.7]);
    box.dispatchEvent(new Event('blur'));
    expect(box.value).toBe('9.70');
    // emptied, it's empty while they're in it, and free once they leave
    await type('');
    expect([box.value, f.componentInstance.cost()]).toEqual(['', 0]);
    box.dispatchEvent(new Event('blur'));
    expect(box.value).toBe('0');
    // and it follows a cost that changes some other way (a shipping template chosen)
    f.componentInstance.cost.set(15);
    await f.whenStable();
    expect(box.value).toBe('15');
    f.componentInstance.cost.set(null);
    await f.whenStable();
    expect(box.value).toBe('');
  });
});
