import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import { COMPARE_PAGE } from '@/lib/pageWords';
import { compareIds } from '@/lib/compare';
import { marketCompareRows, type CompareLot } from '@/lib/compareRows';
import { Api, type CardLot } from '../core/api';
import { pageMeta } from '../core/meta';
import { CarArt } from '../shared/car-art';
import { Comparing } from '../shared/compare';
import { Photo } from '../shared/photo';

/**
 * Compare (the first website's /compare, the marketplace's rows: src/lib/compareRows.ts): up to four listings side by
 * side, from the address (?ids=), the way the tray at the bottom of the screen opens it. What each costs now (there are no
 * buyer fees), how it's selling, the facts the sellers gave, how it gets to the buyer and how they pay. Times are the
 * reader's own. Kept out of search engines.
 */
@Component({
  selector: 'tb-compare-page',
  imports: [RouterLink, CarArt, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (lots(); as list) {
      @if (list.length < 2) {
        <div class="wrap" style="max-width:720px;padding-block:clamp(48px,8vw,96px);display:flex;flex-direction:column;gap:18px" data-testid="compare-empty">
          <h1 class="d2">{{ w.emptyHeading }}</h1>
          <p class="lede" style="margin:0">{{ w.empty }}</p>
          <a class="btn btn-blue" routerLink="/auctions" style="align-self:flex-start">{{ w.browse }}</a>
        </div>
      } @else {
        <div class="wrap" style="padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:24px">
          <h1 class="d2">{{ w.heading }}</h1>
          <div class="cmp-wrap">
            <table class="cmp-table" data-testid="compare-table">
              <thead><tr><th scope="col"><span class="sr-only">Listing</span></th>
                @for (l of list; track l.id) {
                  <th scope="col">
                    <a [routerLink]="['/lot', l.id]" [class]="'cmp-ph stage bg-' + l.backdrop" [attr.aria-label]="l.title">@if (l.cover_url) { <img [tbPhoto]="l.cover_url" photoSizes="300px" alt="" /> } @else { <tb-car-art [type]="l.vehicle_type" /> }</a>
                    <a [routerLink]="['/lot', l.id]" class="cmp-t">{{ l.title }}</a>
                    <a class="linkbtn" style="font-size:14px" [routerLink]="without(l.id).path" [queryParams]="without(l.id).query" (click)="forget(l.id)" [attr.aria-label]="w.remove + ': ' + l.title" [attr.data-testid]="'compare-remove-' + l.id">{{ w.remove }}</a>
                  </th>
                }
              </tr></thead>
              <tbody>
                @for (r of rows(); track r.label) {
                  <tr><th scope="row">{{ r.label }}</th>@for (c of r.cells; track $index) { <td>@if (c) {{{ c }}} @else {<span class="muted">{{ w.notSupplied }}</span>}</td> }</tr>
                }
              </tbody>
            </table>
          </div>
          <p class="hint">{{ w.note }}</p>
        </div>
      }
    }
  `,
})
export class ComparePage {
  private readonly api = inject(Api);
  private readonly comparing = inject(Comparing);
  readonly w = COMPARE_PAGE;
  private readonly ids = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => compareIds(q.get('ids')))), { initialValue: [] as number[] });

  /** the listings, in the address's order (a draft or one that's gone isn't there) */
  readonly lots = toSignal<CardLot[] | null>(inject(ActivatedRoute).queryParamMap.pipe(
    map((q) => compareIds(q.get('ids'))),
    switchMap((ids) => (ids.length ? this.api.get<{ lots: CardLot[] }>('/api/lots/cards', { ids: ids.join(',') }).pipe(map((r) => r.lots || []), catchError(() => of(null))) : of([] as CardLot[]))),
  ), { initialValue: null });

  readonly rows = computed(() => marketCompareRows((this.lots() || []) as unknown as CompareLot[], (iso) => new Date(iso).toLocaleString('en-AU', {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })));

  constructor() {
    pageMeta()({ title: COMPARE_PAGE.title, noindex: true });
  }

  /** the page without one listing: the rest, or search when one would be left */
  without(id: number): { path: string; query: Record<string, string> | null } {
    const rest = this.ids().filter((x) => x !== id);
    return rest.length > 1 ? { path: '/compare', query: { ids: rest.join(',') } } : { path: '/auctions', query: null };
  }

  /** and out of the browser's list too */
  forget(id: number): void {
    this.comparing.set(this.comparing.picks().filter((p) => p.id !== id));
  }
}
