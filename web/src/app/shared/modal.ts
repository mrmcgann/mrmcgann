import { ChangeDetectionStrategy, Component, ElementRef, HostListener, afterNextRender, inject, input, output } from '@angular/core';

/** A dialog over the page: its title, what's inside, closed by Escape, the backdrop or the parent. `described` names the
 *  element that says what it's about, read out with the title when the keyboard lands on its first field. `reading` is one
 *  that's mostly to read, and may be longer than the screen: the keyboard starts on its title, so it opens at its top. */
@Component({
  selector: 'tb-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div id="modal" (click)="backdrop($event)">
      <div class="box" role="dialog" aria-modal="true" aria-labelledby="mtitle" [attr.aria-describedby]="described()">
        <h2 id="mtitle" [attr.tabindex]="reading() ? -1 : null" style="font-size:30px;font-weight:800;letter-spacing:-0.04em;outline:0">{{ title() }}</h2>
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
    // the first field or button (or the title of one to read), so the keyboard starts in the dialog
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(this.reading() ? '#mtitle' : '.box input,.box select,.box textarea,.box button')?.focus());
  }

  @HostListener('document:keydown.escape')
  escape() { this.closed.emit(); }

  backdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) this.closed.emit();
  }
}
