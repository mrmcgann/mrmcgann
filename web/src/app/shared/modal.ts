import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, afterNextRender, inject, input, output } from '@angular/core';
import { overPage } from './over-page';

/** A dialog over the page: its title, what's inside, closed by Escape, the backdrop or the parent. `described` names the
 *  element that says what it's about, read out with the title. The keyboard starts in its first box to type in, or on its
 *  title when there's something to read first, or when it's mostly to read (`reading`), so it opens at its top; and it
 *  goes back to what opened it (over-page.ts). */
@Component({
  selector: 'tb-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div id="modal" (click)="backdrop($event)">
      <div class="box" role="dialog" aria-modal="true" aria-labelledby="mtitle" [attr.aria-describedby]="described()">
        <h2 id="mtitle" tabindex="-1" style="font-size:30px;font-weight:800;letter-spacing:-0.04em">{{ title() }}</h2>
        <ng-content />
      </div>
    </div>
  `,
})
export class Modal {
  readonly title = input.required<string>();
  readonly described = input<string | null>(null);
  readonly reading = input(false);
  readonly closed = output<void>();
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  constructor() {
    let back: (() => void) | undefined;
    afterNextRender(() => {
      const box = this.host.nativeElement.querySelector<HTMLElement>('.box')!;
      back = overPage(box.parentElement!);
      const first = box.querySelector<HTMLInputElement>('input,select,textarea,button,a[href]');
      (!this.reading() && first?.matches('select,textarea,input:not([type=checkbox],[type=radio],[type=file])') ? first : box.querySelector<HTMLElement>('#mtitle'))?.focus();
    });
    inject(DestroyRef).onDestroy(() => back?.());
  }

  @HostListener('document:keydown.escape')
  escape() { if (!this.host.nativeElement.closest('[inert]')) this.closed.emit(); }

  backdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) this.closed.emit();
  }
}
