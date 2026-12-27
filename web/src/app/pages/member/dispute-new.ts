import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DISPUTE_ERRORS, DISPUTE_LIMITS, DISPUTE_REASONS, DISPUTE_WORDS, disputeTextProblem } from '@/lib/disputes';
import { cleanPhoto } from '@/lib/photoPrep';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';

/** dispute_reasons(): the purchase, a report already open, and each reason with why it can't be chosen yet. */
type Form = {
  invoice: string; ref: string; lot: number; title: string; quantity: number; status: string; open: number | null;
  reasons: { key: string; problem: string | null }[];
};
type Picked = { name: string; blob: Blob };

/**
 * Filing a dispute report (migration 96), the reference site's way: what's wrong (each reason open when it can be, saying when
 * otherwise), what's happened and what the buyer's done, and up to 5 pictures, each redrawn here first (only the
 * picture: never where or when it was taken). The seller is told straight away; the report opens once it's sent.
 */
@Component({
  selector: 'tb-dispute-new-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .dn-reasons{display:flex;flex-direction:column;gap:8px;border:0;padding:0;margin:0}
    .dn-reason{display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border:2px solid var(--line);border-radius:16px;cursor:pointer;background:#fff}
    .dn-reason:has(input:checked){border-color:var(--ink)}
    .dn-reason.off{cursor:default;opacity:.6}
    .dn-reason input{margin-top:4px}
    .dn-reason span{display:flex;flex-direction:column;gap:2px}
    .dn-pics{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
    .dn-pics li{display:flex;gap:10px;align-items:center}
  `,
  template: `
    <div class="wrap" style="max-width:820px">
      @if (form(); as f) {
        <div style="display:flex;flex-direction:column;gap:24px">
          <a class="more" style="font-size:16px" [routerLink]="['/account/invoices', f.invoice]">‹ {{ w.back }}</a>
          <h1 class="d2" style="font-size:clamp(32px,4.5vw,52px)">{{ w.formTitle }}.</h1>
          <span class="hint" style="margin:0">{{ f.quantity > 1 ? f.quantity + ' × ' : '' }}{{ f.title }} · {{ f.ref }}</span>
          @if (f.open) {
            <div class="notice" style="display:flex;flex-direction:column;gap:6px;margin:0" data-testid="dispute-open-already">
              <span>{{ w.openAlready }}</span>
              <a class="blue" [routerLink]="['/account/disputes', f.open]">{{ w.see }}</a>
            </div>
          } @else {
            <p style="margin:0">{{ w.formLead }}</p>
            <form style="display:flex;flex-direction:column;gap:22px" (submit)="$event.preventDefault(); send()" data-testid="dispute-form">
              <fieldset class="dn-reasons">
                <legend style="font-weight:700;margin-bottom:8px">{{ w.what }}</legend>
                @for (r of reasons(); track r.key) {
                  <label class="dn-reason" [class.off]="!!r.problem" [attr.data-testid]="'dispute-reason-' + r.key">
                    <input type="radio" name="reason" [value]="r.key" [checked]="reason() === r.key" [disabled]="!!r.problem" (change)="reason.set(r.key)" />
                    <span>
                      <b>{{ r.label }}</b>
                      <span class="muted" style="font-size:14px">{{ r.problem ? why(r.problem) : r.hint }}</span>
                    </span>
                  </label>
                }
              </fieldset>
              <label class="field"><span>{{ w.tell }}</span>
                <textarea class="input" rows="7" [attr.maxlength]="max" [value]="body()" (input)="body.set($any($event.target).value)" data-testid="dispute-body"></textarea>
                <span class="hint" style="margin:0">{{ w.tellHint }} {{ body().length }} / {{ max }}</span>
              </label>
              <div style="display:flex;flex-direction:column;gap:8px">
                <b>{{ w.pictures }}</b>
                <span class="hint" style="margin:0">{{ w.picturesHint }}</span>
                @if (picked().length) {
                  <ul class="dn-pics" data-testid="dispute-pictures">
                    @for (p of picked(); track $index) {
                      <li><span>{{ w.picture($index + 1) }} ({{ size(p.blob.size) }})</span>
                        <button type="button" class="linkbtn" (click)="drop($index)">{{ w.remove }}</button></li>
                    }
                  </ul>
                }
                @if (picked().length < perMessage) {
                  <label class="btn btn-soft" style="align-self:flex-start;cursor:pointer">{{ preparing() ? '…' : w.addPictures }}
                    <input type="file" accept="image/*" multiple style="display:none" (change)="add($any($event.target))" data-testid="dispute-file" />
                  </label>
                }
              </div>
              <p class="hint" style="margin:0">{{ w.noMoney }}</p>
              @if (err()) { <div class="notice bad" role="alert" data-testid="dispute-error">{{ err() }}</div> }
              <button type="submit" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy() || preparing()" data-testid="dispute-send">{{ busy() ? w.sending : w.send }}</button>
            </form>
          }
        </div>
      } @else if (missing()) {
        <div class="empty" style="margin:80px 0"><b>{{ e.noPurchase }}</b><a class="btn btn-blue" routerLink="/account" fragment="invoices">{{ w.home }}</a></div>
      } @else {
        <div class="card" style="min-height:420px;background:var(--panel);border-radius:32px;margin:80px 0" aria-busy="true"></div>
      }
    </div>
  `,
})
export class DisputeNewPage {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') || '';
  readonly w = DISPUTE_WORDS;
  readonly e = DISPUTE_ERRORS;
  readonly max = DISPUTE_LIMITS.max;
  readonly perMessage = DISPUTE_LIMITS.pictures;
  readonly form = signal<Form | null>(null);
  readonly missing = signal(false);
  readonly reason = signal('');
  readonly body = signal('');
  readonly picked = signal<Picked[]>([]);
  readonly preparing = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');
  /** each reason as the buyer sees it, with why it can't be chosen yet */
  readonly reasons = computed(() => {
    const open = new Map((this.form()?.reasons ?? []).map((r) => [r.key, r.problem]));
    return DISPUTE_REASONS.map(([key, label, hint]) => ({ key, label, hint, problem: open.get(key) ?? null }));
  });

  constructor() {
    privatePage(DISPUTE_WORDS.formTitle);
    afterNextRender(() => void this.start());
  }

  private async start() {
    if (!(await this.session.member(`/account/invoices/${this.id}/dispute`))) return;
    try {
      this.form.set(await firstValueFrom(this.api.get<Form>(`/api/purchases/${encodeURIComponent(this.id)}/dispute`)));
    } catch {
      this.missing.set(true);
    }
  }

  /** the database's reason it can't be chosen, as a sentence ("From Monday 4 January, …") */
  why(problem: string) { return problem.charAt(0).toUpperCase() + problem.slice(1) + (/[.!?]$/.test(problem) ? '' : '.'); }
  size(n: number) { return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`; }
  drop(i: number) { this.picked.update((x) => x.filter((_, k) => k !== i)); }

  /** each picture redrawn here (never where or when it was taken), up to 5 */
  async add(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []).slice(0, Math.max(this.perMessage - this.picked().length, 0));
    this.err.set('');
    this.preparing.set(true);
    try {
      const out: Picked[] = [];
      for (const f of files) out.push({ name: f.name, blob: await cleanPhoto(f, 1600) });
      this.picked.update((x) => [...x, ...out].slice(0, this.perMessage));
    } catch (x) {
      this.err.set(x instanceof Error ? x.message : String(x));
    } finally {
      this.preparing.set(false);
      input.value = '';
    }
  }

  async send() {
    const problem = !this.reason() ? this.w.chooseReason : disputeTextProblem(this.body(), true);
    if (problem) { this.err.set(problem); return; }
    this.err.set('');
    this.busy.set(true);
    try {
      const body = new FormData();
      body.append('invoiceId', this.id);
      body.append('reason', this.reason());
      body.append('body', this.body());
      this.picked().forEach((p, i) => body.append('picture', p.blob, `picture-${i + 1}.jpg`));
      const d = await firstValueFrom(this.api.post<{ id: number; pictures: string | null }>('/api/disputes', body));
      await this.router.navigate(['/account/disputes', d.id], d.pictures ? { queryParams: { pictures: 'no' } } : {});
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
