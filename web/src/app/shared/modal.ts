import { ChangeDetectionStrategy, Component, ElementRef, HostListener, afterNextRender, inject, input, output } from '@angular/core';

/** A dialog over the page: its title, what's inside, closed by Escape, the backdrop or the parent. `described` names the
 *  element that says what it's about, read out with the title when the keyboard lands on its first field. */
@Component({
  selector: 'tb-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div id="modal" (click)="backdrop($event)">
      <div class="box" role="dialog" aria-modal="true" aria-labelledby="mtitle" [attr.aria-describedby]="described()">
        <h2 id="mtitle" style="font-size:30px;font-weight:800;letter-spacing:-0.04em">{{ title() }}</h2>
        <ng-content />
      </div>
    </div>
  `,
})
export class Modal {
  readonly title = input.required<string>();
  readonly described = input<string | null>(null);
  readonly closed = output<void>();
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  constructor() {
    // the first field or button, so the keyboard starts in the dialog
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.box input,.box select,.box textarea,.box button')?.focus());
  }

  @HostListener('document:keydown.escape')
  escape() { this.closed.emit(); }

  backdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) this.closed.emit();
  }
}
