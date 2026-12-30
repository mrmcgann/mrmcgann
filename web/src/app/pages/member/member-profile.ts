import { ChangeDetectionStrategy, Component, DestroyRef, RESPONSE_INIT, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { catchError, combineLatest, of, switchMap, tap } from 'rxjs';
import { RATINGS, RATING_KEYS, sinceLine, summaryLine, type MemberProfile } from '@/lib/feedback';
import { MEMBERSHIP_WORDS } from '@/lib/memberWords';
import { dateLong } from '@/lib/format';
import { Api, type ListLot } from '../../core/api';
import { notThere } from '../../core/steady';
import { LotCard } from '../../shared/lot-card';
import { FavouriteSeller } from '../../shared/favourite-seller';

type Member = MemberProfile & { lots: ListLot[] };

/**
 * A member's profile (migration 48): who they are on Tyrebiter (their member name), their feedback from the people
 * they've traded with, 20 at a time, and what they're selling now. Rendered on the server for everyone; search engines
 * are told not to index it (member names can be people's own).
 */
@Component({
  selector: 'tb-member-page',
  imports: [RouterLink, LotCard, FavouriteSeller],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (member(); as m) {
      <div class="wrap" style="max-width:1100px;padding:clamp(40px,6vw,72px) 16px;display:flex;flex-direction:column;gap:28px">
        <div style="display:flex;flex-direction:column;gap:10px">
          <span class="eyebrow" style="color:var(--grape)">Member</span>
          <h1 class="d2" style="word-break:break-word" data-testid="member-name">{{ m.name }}</h1>
          <div class="stat-row" style="justify-content:flex-start;flex-wrap:wrap">
            <span>{{ since(m.since) }}</span>
            @if (m.business) { <span data-testid="member-business">{{ businessLabel }}</span> }
            @if (m.id_verified) { <span>ID verified</span> }
            @if (m.mobile_verified) { <span>Mobile verified</span> }
          </div>
          @if (m.suspended) {
            <div class="notice bad">This member's account is suspended.</div>
          } @else {
            <tb-favourite-seller [name]="m.name" [hint]="true" />
          }
        </div>
        <div class="soft" style="display:flex;flex-direction:column;gap:12px" data-testid="member-summary">
          <b style="font-size:22px">{{ summary(m.summary) }}</b>
          <div class="pill-row">
            @for (k of keys; track k) {
              <span class="tag" [style.background]="ratings[k].colour" [style.color]="k === 'negative' ? '#FFFFFF' : 'var(--ink)'">{{ ratings[k].label }} {{ m.summary[k] }}</span>
            }
          </div>
          <span class="hint" style="margin:0">Feedback is left by the other person after a sale on Tyrebiter, and anyone can reply once. <a class="blue" routerLink="/help" fragment="h-feedback">How feedback works</a></span>
        </div>
        <section style="display:flex;flex-direction:column;gap:12px;padding-block:0" aria-label="Feedback" data-testid="member-feedback">
          @for (f of m.feedback; track f.id) {
            <div class="soft white" style="border:1px solid var(--line);gap:6px">
              <span><span class="tag" [style.background]="ratings[f.rating].colour" [style.color]="f.rating === 'negative' ? '#FFFFFF' : 'var(--ink)'">{{ ratings[f.rating].label }}</span> {{ f.comment }}</span>
              <span class="muted" style="font-size:14px">From {{ f.from_role === 'buyer' ? 'their buyer' : 'their seller' }} {{ f.from_name }} · {{ f.lot_title }} · {{ dateLong(f.created_at) }}{{ f.edited_at ? ' (changed)' : '' }}</span>
              @if (f.reply) { <span style="font-size:15px"><b>{{ m.name }} replied:</b> {{ f.reply }}</span> }
            </div>
          } @empty {
            <div class="empty"><b>No feedback {{ page() > 1 ? 'on this page' : 'yet' }}.</b></div>
          }
          <div class="pill-row">
            @if (page() > 1) { <a class="pill pill-soft" [routerLink]="['/members', m.name]" [queryParams]="{ page: page() - 1 }">Newer</a> }
            @if (m.feedback.length === 20) { <a class="pill pill-soft" [routerLink]="['/members', m.name]" [queryParams]="{ page: page() + 1 }">Older</a> }
          </div>
        </section>
        @if (m.lots.length) {
          <section style="display:flex;flex-direction:column;gap:20px;padding-block:0;margin-top:20px" data-testid="member-selling">
            <h2 class="d3">Selling now.</h2>
            <div class="grid">@for (l of m.lots; track l.id) { <tb-lot-card [lot]="l" [brand]="false" /> }</div>
          </section>
        }
      </div>
    } @else if (missing()) {
      <div class="wrap" style="padding:80px 16px"><div class="empty"><b>We can't find that member.</b><span class="muted">They may have changed their member name, or it's spelt differently.</span><a class="btn btn-blue" routerLink="/auctions">Search everything</a></div></div>
    } @else {
      <div class="wrap" style="padding:80px 16px" aria-busy="true"><div class="card" style="min-height:320px;background:var(--panel);border-radius:32px"></div></div>
    }
  `,
})
export class MemberPage {
  private readonly api = inject(Api);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly response = inject(RESPONSE_INIT, { optional: true });
  private readonly route = inject(ActivatedRoute);
  readonly ratings = RATINGS;
  readonly keys = RATING_KEYS;
  readonly since = sinceLine;
  /** a business membership (migration 87): the reference site's in-trade label */
  readonly businessLabel = MEMBERSHIP_WORDS.label;
  readonly summary = summaryLine;
  readonly dateLong = dateLong;
  readonly missing = signal(false);

  private readonly params = toSignal(combineLatest([this.route.paramMap, this.route.queryParamMap]));
  readonly page = computed(() => Math.max(1, Math.min(250, Number(this.params()?.[1].get('page')) || 1)));

  readonly member = toSignal<Member | null>(combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(
    switchMap(([p, q]) => {
      const name = (p.get('name') || '').trim();
      const page = Math.max(1, Math.min(250, Number(q.get('page')) || 1));
      this.missing.set(false);
      // member names are kept out of search engines either way
      this.meta.updateTag({ name: 'robots', content: 'noindex, follow' });
      if (!name || name.length > 40) { this.notFound(); return of(null); }
      return this.api.get<Member>(`/api/members/${encodeURIComponent(name)}`, page > 1 ? { page: String(page) } : undefined).pipe(
        tap((m) => this.title.setTitle(`${m.name}'s feedback · Tyrebiter`)),
        catchError((e) => { if (notThere(e)) this.notFound(); return of(null); }),
      );
    }),
  ), { initialValue: null });

  private notFound() {
    this.missing.set(true);
    if (this.response) this.response.status = 404;
    this.title.setTitle('Member not found · Tyrebiter');
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.meta.removeTag('name="robots"'));
  }
}
