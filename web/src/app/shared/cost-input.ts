import { Directive, ElementRef, effect, inject, input, output } from '@angular/core';
import { costText } from '@/lib/shipping';

/**
 * A box a cost is typed in: `<input [tbCost]="o.cost" (tbCostChange)="…">`. What they type stays exactly as they type it
 * ("8.", "8.5"), and once they leave the box it reads as money ("8.50").
 */
@Directive({ selector: 'input[tbCost]', host: { inputmode: 'decimal', '(input)': 'typed()', '(blur)': 'tidy()' } })
export class CostInput {
  private readonly el = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  readonly tbCost = input.required<number | null | undefined>();
  readonly tbCostChange = output<number>();
  private typing = false;
  constructor() {
    effect(() => {
      const cost = this.tbCost();
      if (!this.typing) this.el.value = costText(cost);
    });
  }
  typed() {
    this.typing = true;
    this.tbCostChange.emit(Number(this.el.value.replace(/[^0-9.]/g, '') || 0));
  }
  tidy() {
    this.typing = false;
    this.el.value = costText(this.tbCost());
  }
}
