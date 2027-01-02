import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { SCREEN_PAGE, type ScreenCheck, screenOpen, screenReasonsLine } from '@/lib/screenWords';
import { Api } from '../../core/api';
import { Site } from '../../core/site';
import { staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';
import { Photo } from '../../shared/photo';

/** admin_screen_checks() (migration 98). */
interface Checks { listing: (ScreenCheck & { cleared_by: string | null }) | null; history: ScreenCheck[]; questions: ScreenCheck[] }

/**
 * The automatic checks on a listing's staff page (GET /api/admin/listings/{id}/checks, migration 98): what Claude
 * found when it last looked at the listing's words and photos (the photos it pointed to, shown here), the questions on
 * it that it flagged or couldn't check, and the checks before. Staff say it looks fine, with what they checked, or that it
 * was right, with what they did about it (migration 170: so we know how good the checks are, on Admin → Automatic checks), or
 * have it checked again; nothing here takes the listing down (the tools above do).
 */
@Component({
  selector: 'tb-listing-checks',
  imports: [RouterLink, StaffAction, StaffState, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="admin-listing-checks">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      <span class="hint" style="margin:0">{{ w.lede }}</span>
      <tb-staff-state [loading]="!checks.data()" [failed]="checks.failed()" (again)="checks.load()" />
      @if (checks.data(); as c) {
        @if (c.listing; as l) {
          <div style="display:flex;flex-direction:column;gap:8px" [attr.data-testid]="'check-' + l.id">
            <span [class]="open(l) ? 'notice bad' : ''" data-testid="check-line"><b>{{ line(l) }}</b>@if (l.verdict === 'flag' && l.note) {. {{ l.note }}}</span>
            @if (l.status === 'done') { <span class="muted" style="font-size:14px" data-testid="check-seen">{{ w.photosSeen(l.photo_ids.length, photos().length) }}</span> }
            @if (pointed(l); as shown) { @if (shown.length) {
              <span style="font-size:14px;font-weight:700">{{ w.photosShown }}</span>
              <div class="pill-row" data-testid="check-photos">@for (p of shown; track p.id) { <img [tbPhoto]="site.photo(p.path)" photoSizes="132px" alt="" style="width:132px;height:99px;object-fit:cover;border-radius:8px;outline:3px solid var(--urgent)" /> }</div>
            } }
            @if (l.cleared_at) { <span data-testid="check-cleared">{{ w.cleared(l.cleared_by || w.someone, when(l.cleared_at), l.cleared_note, l.cleared_right) }}</span> }
            <span class="pill-row">
              @if (open(l)) {
                <tb-staff-action action="screen" [payload]="{ do: 'clear', checkId: l.id }" [label]="w.fine" tone="soft" [field]="{ name: 'note', placeholder: w.fineWhy }" testid="check-fine" says (done)="checks.load()" />
                @if (l.verdict === 'flag') { <tb-staff-action action="screen" [payload]="{ do: 'right', checkId: l.id }" [label]="w.right" tone="soft" [field]="{ name: 'note', placeholder: w.rightWhy }" testid="check-right" says (done)="checks.load()" /> }
              }
              @if (l.status === 'done' || l.status === 'failed') {
                <tb-staff-action action="screen" [payload]="{ do: 'again', checkId: l.id }" [label]="w.again" tone="soft" testid="check-again" says (done)="checks.load()" />
              }
            </span>
          </div>
        } @else { <span class="muted" data-testid="check-none">{{ w.none }}</span> }

        @if (c.questions.length) {
          <h3 style="font-size:17px;font-weight:800;margin-top:6px">{{ w.questions }}</h3>
          @for (q of c.questions; track q.id) {
            <div style="display:flex;flex-direction:column;gap:6px" [attr.data-testid]="'check-question-' + q.id">
              <span>"{{ q.question }}"@if (q.answer) {<br /><span class="muted">{{ q.answer }}</span>}</span>
              <span class="notice bad"><b>{{ line(q) }}</b>@if (q.verdict === 'flag' && q.note) {. {{ q.note }}}</span>
              <span class="pill-row">
                <tb-staff-action action="screen" [payload]="{ do: 'clear', checkId: q.id }" [label]="w.fine" tone="soft" [field]="{ name: 'note', placeholder: w.fineWhy }" testid="check-question-fine" says (done)="checks.load()" />
                @if (q.verdict === 'flag') { <tb-staff-action action="screen" [payload]="{ do: 'right', checkId: q.id }" [label]="w.right" tone="soft" [field]="{ name: 'note', placeholder: w.rightWhy }" testid="check-question-right" says (done)="checks.load()" /> }
                <tb-staff-action action="screen" [payload]="{ do: 'again', checkId: q.id }" [label]="w.again" tone="soft" testid="check-question-again" says (done)="checks.load()" />
                <a class="blue" style="font-size:14px" routerLink="/admin/questions" [queryParams]="{ id: q.item }">{{ w.openQuestion }}</a>
              </span>
            </div>
          }
        }

        @if (c.history.length) {
          <details data-testid="check-history"><summary style="cursor:pointer;font-weight:700">{{ w.history }}</summary>
            <div style="display:flex;flex-direction:column;gap:4px;margin-top:8px">@for (h of c.history; track h.id) { <span style="font-size:14px">{{ line(h) }}</span> }</div>
          </details>
        }
      }
    </div>
  `,
})
export class ListingChecks {
  private readonly api = inject(Api);
  readonly site = inject(Site);
  readonly w = SCREEN_PAGE;
  readonly lotId = input.required<number>();
  /** the listing's photos, to show the ones Claude pointed to */
  readonly photos = input<{ id: string | number; path: string }[]>([]);
  readonly checks = staffData(async () => firstValueFrom(this.api.get<Checks>(`/api/admin/listings/${this.lotId()}/checks`)));
  readonly when = (iso: string | null) => (iso ? dateTime(iso) : '');
  readonly open = screenOpen;

  constructor() {
    effect(() => { this.lotId(); void this.checks.load(); });
  }

  /** where it's at, in a line */
  line(c: ScreenCheck): string {
    if (c.status === 'waiting') return this.w.waiting;
    if (c.status === 'skipped') return this.w.skipped;
    if (c.status === 'failed') return this.w.failed(c.note ?? '');
    if (c.verdict === 'flag') return `${this.w.flag(this.when(c.checked_at))}: ${screenReasonsLine(c.reasons) || this.w.flagged}`;
    return this.w.ok(this.when(c.checked_at));
  }

  /** the photos it pointed to, that the listing still has */
  pointed(c: ScreenCheck): { id: string | number; path: string }[] {
    return c.flagged_photos.map((id) => this.photos().find((p) => String(p.id) === id)).filter((p): p is { id: string | number; path: string } => !!p);
  }
}
