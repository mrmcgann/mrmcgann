import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { STORES_PAGE, storePlace } from '@/lib/pageWords';
import { textOn } from '@/lib/stores';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';
import { Photo } from '../shared/photo';

/** A store as the list shows it (GET /api/stores). */
interface StoreCard { slug: string; name: string; tagline: string | null; logo_url: string | null; colour: string; suburb: string | null; state: string | null; licence: string | null }

/** Every store on show (the first website's /stores), newest first: each in its own colours, linking to its page. */
@Component({
  selector: 'tb-stores-page',
  imports: [RouterLink, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
      <div class="center" style="gap:10px">
        <h1 class="d2">{{ w.heading }}</h1>
        <p class="lede">{{ w.lede }} <a class="blue" routerLink="/account/store">{{ w.open }}</a></p>
        <a class="pill pill-soft" routerLink="/dealers" data-testid="stores-directory">{{ w.directory }}</a>
      </div>
      @if (stores(); as list) {
        <div class="grid" data-testid="stores">
          @for (s of list; track s.slug) {
            <a [routerLink]="['/stores', s.slug]" class="soft store-card" [style.background]="s.colour" [style.color]="ink(s.colour)" [attr.data-testid]="'store-' + s.slug">
              @if (s.logo_url) { <img [tbPhoto]="s.logo_url" photoSizes="64px" alt="" width="64" height="64" class="store-logo" /> }
              <h2 class="boxh" style="font-size:22px">{{ s.name }}</h2>
              @if (s.tagline) { <span style="opacity:.9">{{ s.tagline }}</span> }
              <span style="opacity:.8;font-size:14px">{{ place(s) }}</span>
            </a>
          }
          @if (!list.length) { <div class="empty"><b>{{ w.empty }}</b><a class="btn btn-blue" routerLink="/account/store">{{ w.openFirst }}</a></div> }
        </div>
      }
    </div>
  `,
  styles: `
    .store-card{gap:12px;min-width:0}
    .store-logo{width:64px;height:64px;border-radius:16px;object-fit:cover;background:#FFFFFF}
  `,
})
export class StoresPage {
  readonly w = STORES_PAGE;
  readonly ink = textOn;
  private readonly served = toSignal(inject(Api).get<StoreCard[]>('/api/stores').pipe(catchError(() => of(null))), { initialValue: null });
  readonly stores = computed(() => this.served());

  place(s: StoreCard): string { return storePlace(s); }

  constructor() {
    pageMeta()({ title: STORES_PAGE.title, description: STORES_PAGE.description, path: '/stores' });
  }
}
