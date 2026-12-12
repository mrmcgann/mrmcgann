import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';

/**
 * The search box: plain words, read by the API the same way everywhere ("HiLux under 30k" is a Toyota HiLux up to
 * $30,000), so the reading isn't shipped to every browser; a listing number goes straight to the listing. A plain form
 * underneath, so it works before the page's script loads.
 */
@Component({
  selector: 'tb-search-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div [class]="'searchbar sb-' + variant()">
      <form role="search" class="sb-form" action="/auctions" method="get" (submit)="submit($event)">
        <svg [attr.width]="variant() === 'hero' ? 22 : 18" [attr.height]="variant() === 'hero' ? 22 : 18" viewBox="0 0 24 24" fill="none" stroke="#6E6E73" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
        <input type="search" name="q" [value]="text()" (input)="text.set($any($event.target).value)" enterkeyhint="search" autocomplete="off" spellcheck="false"
          [attr.placeholder]="'Try “HiLux under 30k”, “tinny in QLD” or “bull bar”'" aria-label="Search cars, trucks, boats, parts and more" [attr.autofocus]="autofocus() ? '' : null" />
        @if (text()) { <button type="button" class="sb-clear" aria-label="Clear search" (click)="text.set('')">×</button> }
        <button class="btn btn-blue sb-go">Search</button>
      </form>
    </div>
  `,
})
export class SearchBox {
  readonly variant = input<'hero' | 'overlay' | 'page'>('page');
  readonly initial = input('');
  readonly autofocus = input(false);
  readonly done = output<void>();
  readonly text = signal('');
  private readonly router = inject(Router);

  ngOnInit() { this.text.set(this.initial()); }

  submit(e: Event) {
    e.preventDefault();
    const t = this.text().trim();
    this.done.emit();
    if (/^#?\d{5,7}$/.test(t)) { void this.router.navigateByUrl(`/lot/${t.replace('#', '')}`); return; }
    void this.router.navigate(['/auctions'], { queryParams: t ? { q: t } : {} });
  }
}
