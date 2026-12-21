import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DISPUTE_ERRORS, DISPUTE_LIMITS, DISPUTE_WORDS, disputeTextProblem, disputeWhen, outcomeWords, reasonLabel } from '@/lib/disputes';
import { CANCEL_WORDS, cancelledLine, trackingLine } from '@/lib/shipping';
import { enquiryDay } from '@/lib/enquiries';
import { moneyAuto } from '@/lib/format';
import { cleanPhoto } from '@/lib/photoPrep';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';

type Party = { name: string; company: string | null; member: string | null; mobile: string | null; email: string | null } | null;
/** dispute_view(): the report as the buyer, the seller or our team sees it. */
export type DisputeView = {
  id: number; invoice: string; ref: string; lot: number; title: string; quantity: number; reason: string; status: string;
  outcome: string | null; outcome_note: string | null; created_at: string; closed_at: string | null; closed_by: string | null;
  sale_cancelled: boolean; account_closed: boolean | null; role: 'buyer' | 'seller' | 'staff'; buyer: Party; seller: Party;
  sale: {
    price: number; unit_price: number | null; shipping: number | null; total: number; delivery: string | null; kind: string | null; status: string;
    bought_at: string; paid_at: string | null; buyer_says_paid_at: string | null; send_by: string | null; sent_at: string | null;
    sent_courier: string | null; sent_number: string | null; cancelled_at: string | null; cancelled_by: string | null; seller_refunded_at: string | null;
  };
  messages: { id: number; role: 'buyer' | 'seller' | 'staff'; to: 'both' | 'buyer' | 'seller'; body: string; at: string; mine: boolean;
    pictures: { id: number; width: number; height: number }[] }[];
  can: { add: boolean; sorted: boolean };
  review_by: string | null;
};

/**
 * What a report holds, for the buyer, the seller and our team: the sale as it is, and everything said, oldest first,
 * each with its pictures (read through the API, never public, never kept by a browser). Staff pages use it too.
 */
@Component({
  selector: 'tb-dispute-thread',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .dt-sale{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0}
    .dt-sale dt{color:var(--muted)}
    .dt-sale dd{margin:0}
    .dt-list{display:flex;flex-direction:column;gap:14px;margin:0;padding:0;list-style:none}
    .dt-msg{display:flex;flex-direction:column;gap:6px;padding:16px 18px;border-radius:18px;background:var(--panel)}
    .dt-msg.mine{background:#fff;border:2px solid var(--line)}
    .dt-msg.staff{background:var(--sky)}
    .dt-body{white-space:pre-wrap;overflow-wrap:anywhere}
    .dt-pics{display:flex;flex-wrap:wrap;gap:8px}
    .dt-pics img{width:120px;height:90px;object-fit:cover;border-radius:10px;background:#fff}
  `,
  template: `
    @let d = view();
    <div class="soft" style="gap:10px" data-testid="dispute-sale">
      <b>{{ w.sale }}</b>
      <dl class="dt-sale">
        <dt>{{ w.total }}</dt><dd>{{ money(d.sale.total) }}@if (d.sale.delivery) { · {{ d.sale.delivery }}}</dd>
        <dt>{{ w.paid }}</dt><dd>{{ d.sale.paid_at ? when(d.sale.paid_at) : d.sale.buyer_says_paid_at ? when(d.sale.buyer_says_paid_at) : '–' }}</dd>
        @if (d.sale.kind && d.sale.kind !== 'pickup') {
          <dt>{{ w.sent }}</dt><dd>{{ d.sale.sent_at ? when(d.sale.sent_at) + (tracking() ? ' · ' + tracking() : '') : w.notSent }}</dd>
        }
        @if (d.sale.status === 'cancelled') {
          <dt>{{ w.cancelled }}</dt><dd>{{ cancelled() }}</dd>
          <dt>{{ w.refunded }}</dt><dd>{{ d.sale.seller_refunded_at ? when(d.sale.seller_refunded_at) : '–' }}</dd>
        }
      </dl>
    </div>
    <ol class="dt-list" data-testid="dispute-messages">
      @for (m of d.messages; track m.id) {
        <li class="dt-msg" [class.mine]="m.mine" [class.staff]="m.role === 'staff'" [attr.data-testid]="'dispute-message-' + m.id">
          <span class="muted" style="font-size:14px"><b>{{ m.mine ? w.you : who(m.role) }}</b>@if (m.role === 'staff' && m.to !== 'both') { ({{ m.to === 'buyer' ? w.toBuyer : w.toSeller }})} · {{ when(m.at) }}</span>
          <span class="dt-body">{{ m.body }}</span>
          @if (m.pictures.length) {
            <div class="dt-pics">
              @for (p of m.pictures; track p.id; let i = $index) {
                <a [href]="picture(p.id)" target="_blank" rel="noopener" [attr.aria-label]="w.picture(i + 1)">
                  <img [src]="picture(p.id)" [alt]="w.picture(i + 1)" loading="lazy" [width]="120" [height]="90" />
                </a>
              }
            </div>
          }
        </li>
      }
    </ol>
  `,
})
export class DisputeThread {
  readonly view = input.required<DisputeView>();
  readonly w = DISPUTE_WORDS;
  readonly money = moneyAuto;
  when(iso: string) { return disputeWhen(iso); }
  who(role: string) { return role === 'buyer' ? this.w.buyer : role === 'seller' ? this.w.seller : this.w.us; }
  picture(id: number) { return `/api/disputes/${this.view().id}/pictures/${id}`; }
  readonly tracking = computed(() => trackingLine(this.view().sale.sent_courier, this.view().sale.sent_number));
  readonly cancelled = computed(() => cancelledLine(null, this.view().sale.cancelled_by, this.view().role === 'seller'));
}

/** Adding to a report: words and up to 5 pictures, each redrawn here first. */
@Component({
  selector: 'tb-dispute-add',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <form class="soft" style="gap:12px" (submit)="$event.preventDefault(); send()" data-testid="dispute-add">
      <label class="field"><span>{{ w.add }}</span>
        <textarea class="input" rows="4" [attr.maxlength]="max" [value]="body()" (input)="body.set($any($event.target).value)" data-testid="dispute-add-body"></textarea>
        <span class="hint" style="margin:0">{{ w.addLead }}</span>
      </label>
      @if (picked().length) {
        <ul style="display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none">
          @for (p of picked(); track $index) {
            <li><span>{{ w.picture($index + 1) }}</span>&nbsp;<button type="button" class="linkbtn" (click)="drop($index)">{{ w.remove }}</button></li>
          }
        </ul>
      }
      <div class="pill-row">
        @if (picked().length < perMessage) {
          <label class="btn btn-soft" style="cursor:pointer">{{ preparing() ? '…' : w.addPictures }}
            <input type="file" accept="image/*" multiple style="display:none" (change)="add($any($event.target))" />
          </label>
        }
        <button type="submit" class="btn btn-blue" [disabled]="busy() || preparing()" data-testid="dispute-add-send">{{ busy() ? w.sending : w.addSend }}</button>
      </div>
      @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
    </form>
  `,
})
export class DisputeAdd {
  private readonly api = inject(Api);
  readonly dispute = input.required<number>();
  readonly added = output<void>();
  readonly w = DISPUTE_WORDS;
  readonly max = DISPUTE_LIMITS.max;
  readonly perMessage = DISPUTE_LIMITS.pictures;
  readonly body = signal('');
  readonly picked = signal<Blob[]>([]);
  readonly preparing = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');

  drop(i: number) { this.picked.update((x) => x.filter((_, k) => k !== i)); }

  async add(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []).slice(0, Math.max(this.perMessage - this.picked().length, 0));
    this.err.set('');
    this.preparing.set(true);
    try {
      const out: Blob[] = [];
      for (const f of files) out.push(await cleanPhoto(f, 1600));
      this.picked.update((x) => [...x, ...out].slice(0, this.perMessage));
    } catch (x) {
      this.err.set(x instanceof Error ? x.message : String(x));
    } finally {
      this.preparing.set(false);
      input.value = '';
    }
  }

  async send() {
    const problem = disputeTextProblem(this.body(), false);
    if (problem) { this.err.set(problem); return; }
    this.err.set('');
    this.busy.set(true);
    try {
      const body = new FormData();
      body.append('op', 'add');
      body.append('body', this.body());
      this.picked().forEach((p, i) => body.append('picture', p, `picture-${i + 1}.jpg`));
      const d = await firstValueFrom(this.api.post<{ pictures: string | null }>(`/api/disputes/${this.dispute()}`, body));
      this.body.set('');
      this.picked.set([]);
      if (d.pictures) this.err.set(d.pictures);
      this.added.emit();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * A dispute report (migration 96) as the buyer or the seller sees it: what's wrong, where it's up to, the sale, what's
 * been said (with pictures), adding to it, and the buyer closing it once it's sorted out (asked on the page).
 */
@Component({
  selector: 'tb-dispute-page',
  imports: [RouterLink, DisputeThread, DisputeAdd],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:820px">
      @if (view(); as d) {
        <div style="display:flex;flex-direction:column;gap:24px">
          @if (d.role === 'seller') {
            <a class="more" style="font-size:16px" routerLink="/sell/dashboard">‹ {{ w.backSale }}</a>
          } @else {
            <a class="more" style="font-size:16px" [routerLink]="['/account/invoices', d.invoice]">‹ {{ w.back }}</a>
          }
          <div style="display:flex;flex-direction:column;gap:6px">
            <span class="muted">{{ w.heading }} · {{ d.ref }}</span>
            <h1 class="d2" style="font-size:clamp(30px,4.2vw,48px)">{{ label() }}.</h1>
            <span>{{ d.quantity > 1 ? d.quantity + ' × ' : '' }}<a class="blue" [routerLink]="['/lot', d.lot]">{{ d.title }}</a> · {{ w.filedOn(filed()) }}</span>
          </div>
          @if (picturesFailed) { <div class="notice" role="status">{{ w.picturesFailed }}</div> }
          @if (d.status === 'closed') {
            <div class="notice" style="display:flex;flex-direction:column;gap:6px;margin:0" data-testid="dispute-closed">
              <b>{{ w.closed }}</b>
              @if (d.outcome) { <span>{{ outcome() }}</span> }
              @if (d.outcome_note) { <span>{{ d.outcome_note }}</span> }
            </div>
          } @else if (reviewBy(); as rb) {
            <span class="hint" style="margin:0" data-testid="dispute-review-by">{{ w.reviewBy(rb) }}</span>
          }
          @if (other(); as o) {
            <div class="soft" style="gap:4px" data-testid="dispute-other">
              <b>{{ d.role === 'buyer' ? w.seller : w.buyer }}</b>
              <span>{{ o.company ? o.company + ' (' + o.name + ')' : o.name }}</span>
              @if (o.mobile) { <span><a class="blue" [href]="'tel:' + o.mobile">{{ o.mobile }}</a></span> }
              @if (o.email) { <span>{{ o.email }}</span> }
            </div>
          }
          <tb-dispute-thread [view]="d" />
          @if (d.can.add) { <tb-dispute-add [dispute]="d.id" (added)="load()" /> }
          @if (d.can.sorted) {
            @if (!closing()) {
              <button type="button" class="btn btn-soft" style="align-self:flex-start" (click)="closing.set(true)" data-testid="dispute-sorted">{{ w.sorted }}</button>
            } @else {
              <div class="soft" style="gap:10px;border:2px solid var(--line)" data-testid="dispute-sorted-confirm">
                <span>{{ w.sortedConfirm }}</span>
                <div class="pill-row">
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="sorted()" data-testid="dispute-sorted-yes">{{ w.sortedYes }}</button>
                  <button type="button" class="btn btn-soft" (click)="closing.set(false)">{{ cw.keep }}</button>
                </div>
              </div>
            }
          }
          @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
        </div>
      } @else if (missing()) {
        <div class="empty" style="margin:80px 0"><b>{{ e.notFound }}</b><a class="btn btn-blue" routerLink="/account" fragment="invoices">{{ w.home }}</a></div>
      } @else {
        <div class="card" style="min-height:420px;background:var(--panel);border-radius:32px;margin:80px 0" aria-busy="true"></div>
      }
    </div>
  `,
})
export class DisputePage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly route = inject(ActivatedRoute);
  private readonly id = this.route.snapshot.paramMap.get('id') || '';
  readonly picturesFailed = this.route.snapshot.queryParamMap.get('pictures') === 'no';
  readonly w = DISPUTE_WORDS;
  readonly e = DISPUTE_ERRORS;
  readonly cw = CANCEL_WORDS;
  readonly view = signal<DisputeView | null>(null);
  readonly missing = signal(false);
  readonly busy = signal(false);
  readonly closing = signal(false);
  readonly err = signal('');
  readonly label = computed(() => reasonLabel(this.view()?.reason));
  readonly outcome = computed(() => outcomeWords(this.view()?.outcome));
  readonly filed = computed(() => disputeWhen(this.view()?.created_at || ''));
  readonly reviewBy = computed(() => enquiryDay(String(this.view()?.review_by ?? '')));
  readonly other = computed(() => { const d = this.view(); return d ? (d.role === 'buyer' ? d.seller : d.buyer) : null; });

  constructor() {
    privatePage(DISPUTE_WORDS.heading);
    afterNextRender(() => void this.start());
  }

  private async start() {
    if (!(await this.session.member(`/account/disputes/${this.id}`))) return;
    await this.load();
  }

  async load() {
    try {
      this.view.set(await firstValueFrom(this.api.get<DisputeView>(`/api/disputes/${encodeURIComponent(this.id)}`)));
    } catch {
      if (!this.view()) this.missing.set(true);
    }
  }

  async sorted() {
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post(`/api/disputes/${encodeURIComponent(this.id)}`, { op: 'sorted' }));
      this.closing.set(false);
      await this.load();
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
