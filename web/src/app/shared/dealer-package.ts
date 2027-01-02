import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DEALER_LEVELS, DEALER_PERKS, DEALER_TIERS, DEALER_WORDS, dealerLimits, dealerName, dealerPrices, isDealerTier, isStorePlan, planPrice,
  type StorePlan } from '@/lib/dealers';
import { dateLong } from '@/lib/format';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/** What Your store knows of its plan (GET /api/account/store's private and dealer). */
export interface DealerFacts {
  plan: string | null; listing_limit: number | null; next_plan: string | null; next_limit: number | null; next_from: string | null; cleared: boolean;
  packages: Record<string, number> | null; limits: { min?: number; max?: number } | null; used: number; storePrice: number;
  /** a month is being paid for now, and whether the owner has stopped paying */
  running: boolean; cancelled: boolean;
}

/** What a change would do (POST /api/stores/plan with dry). */
interface Preview { when: 'now' | 'next' | 'kept' | 'set'; price: number; from_price?: number; until?: string | null; over?: number }

/**
 * A store's dealer package (migration 75), on Your store: the store on its own or one of the reference site's five levels, and how
 * many listings it covers at once. While no month is running the choice is saved for the next payment; while one is,
 * a change is checked first (what it costs, and when it starts), then made: dearer straight away (the rest of the month
 * charged to the card), cheaper with the next month. Every write goes through the API.
 */
@Component({
  selector: 'tb-dealer-package',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="soft dp" data-testid="dealer-package" aria-labelledby="dp-title">
      <h2 id="dp-title" class="dp-title">{{ w.title }}</h2>
      <p style="margin:0">{{ w.lede }}</p>
      <ul class="dp-perks">@for (x of perks; track x) { <li>{{ x }}</li> }</ul>
      @if (!f().cleared) { <div class="notice" data-testid="dealer-needs-clearing">{{ w.needsClearing }}</div> }
      @if (current(); as c) { <p style="margin:0;font-weight:700" data-testid="dealer-current">{{ c }}</p> }
      @if (waiting(); as x) {
        <div class="notice" data-testid="dealer-waiting">{{ x }} <button type="button" class="linkbtn" [disabled]="busy()" (click)="keep()" data-testid="dealer-keep">{{ w.keepWaiting }}</button></div>
      }
      @if (msg(); as x) { <div class="notice" [class.ok]="x.ok" [class.bad]="!x.ok" role="status" data-testid="dealer-msg">{{ x.text }}</div> }
      @if (f().running && f().cancelled) {
        <p class="muted" style="margin:0" data-testid="dealer-cancelled">{{ w.cancelled }}</p>
      } @else {
        <div class="dp-levels" role="radiogroup" [attr.aria-label]="w.title">
          <label class="dp-level" [class.on]="pick() === 'store'">
            <input type="radio" name="dp-plan" [checked]="pick() === 'store'" (change)="choose('store')" data-testid="dealer-store" />
            <span class="dp-name">{{ w.storeOnly }}</span><span class="muted">{{ w.storeOnlyLine(f().storePrice) }}</span>
          </label>
          @for (t of tiers; track t) {
            <label class="dp-level" [class.on]="pick() === t" [class.off]="!f().cleared">
              <input type="radio" name="dp-plan" [checked]="pick() === t" [disabled]="!f().cleared" (change)="choose(t)" [attr.data-testid]="'dealer-' + t" />
              <span class="dp-name">{{ levels[t].name }} <span class="dp-each">{{ w.each(prices()[t]) }}</span></span>
              <span data-more>{{ levels[t].shown }}</span><span class="muted">{{ levels[t].place }}</span>
              @if (levels[t].extras) { <span data-more [attr.data-testid]="'dealer-extras-' + t">{{ levels[t].extras }}</span> }
            </label>
          }
        </div>
        @if (pick() !== 'store') {
          <label class="field" style="max-width:300px"><span>{{ w.howMany }}</span>
            <input class="input" type="number" inputmode="numeric" step="1" [min]="limits().min" [max]="limits().max" [value]="count()" (input)="setCount($event)" data-testid="dealer-limit" />
            <span class="hint">{{ w.howManyHint(limits().min, limits().max) }}</span></label>
        }
        <b data-testid="dealer-month">{{ w.month(price()) }}</b>
        @if (!f().running) {
          <button type="button" class="btn btn-soft" style="align-self:flex-start" [disabled]="busy() || !changed()" (click)="save()" data-testid="dealer-save">{{ busy() ? w.changing : w.save }}</button>
        } @else if (changed()) {
          @if (preview(); as p) {
            <div class="notice" data-testid="dealer-preview">{{ previewLine(p) }}</div>
            <span class="pill-row">
              <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="change()" data-testid="dealer-confirm">{{ busy() ? w.changing : w.confirm }}</button>
              <button type="button" class="linkbtn" (click)="preview.set(null)">{{ w.back }}</button>
            </span>
          } @else {
            <button type="button" class="btn btn-soft" style="align-self:flex-start" [disabled]="busy()" (click)="check()" data-testid="dealer-check">{{ busy() ? w.changing : w.check }}</button>
          }
        }
      }
    </section>
  `,
  styles: `
    .dp{gap:14px}
    .dp-title{font-size:22px;font-weight:800;margin:0}
    .dp-perks{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px}
    .dp-levels{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
    .dp-level{display:flex;flex-direction:column;gap:4px;padding:14px 16px;border-radius:18px;border:2px solid var(--line);background:var(--bg);cursor:pointer;min-width:0;font-size:14px}
    .dp-level input{position:absolute;opacity:0;pointer-events:none}
    .dp-level.on{border-color:var(--blue)}
    .dp-level:focus-within{outline:2px solid var(--blue);outline-offset:2px}
    .dp-level.off{opacity:.55;cursor:not-allowed}
    .dp-name{font-size:17px;font-weight:800}
    .dp-each{font-size:14px;font-weight:600;color:var(--muted)}
  `,
})
export class DealerPackage {
  private readonly api = inject(Api);
  readonly facts = input.required<DealerFacts>();
  /** the plan was saved or changed: Your store reads itself again */
  readonly saved = output<void>();
  readonly w = DEALER_WORDS;
  readonly perks = DEALER_PERKS;
  readonly tiers = DEALER_TIERS;
  readonly levels = DEALER_LEVELS;

  readonly f = computed(() => this.facts());
  readonly prices = computed(() => dealerPrices({ dealer_packages: this.f().packages }));
  readonly limits = computed(() => dealerLimits({ dealer_limits: this.f().limits }));
  readonly plan = computed<StorePlan>(() => (isStorePlan(this.f().plan) ? (this.f().plan as StorePlan) : 'store'));
  readonly pick = linkedSignal<StorePlan>(() => this.plan());
  readonly count = linkedSignal<number>(() => this.f().listing_limit || this.limits().min);
  readonly preview = signal<Preview | null>(null);
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);

  readonly price = computed(() => planPrice(this.pick(), this.count(), { dealer_packages: this.f().packages, store_price: this.f().storePrice }));
  readonly changed = computed(() => this.pick() !== this.plan() || (this.pick() !== 'store' && this.count() !== this.f().listing_limit));
  readonly current = computed(() => {
    const f = this.f();
    if (!f.running) return '';
    return isDealerTier(f.plan) && f.listing_limit ? `${this.w.current(dealerName(f.plan), f.listing_limit)} ${this.w.inUse(f.used, f.listing_limit)}` : this.w.storeCurrent;
  });
  readonly waiting = computed(() => {
    const f = this.f();
    if (!f.running || !f.next_plan || !f.next_from) return '';
    return this.w.waiting(isDealerTier(f.next_plan) ? dealerName(f.next_plan) : null, f.next_limit, dateLong(f.next_from));
  });

  choose(plan: StorePlan) {
    this.pick.set(plan);
    this.preview.set(null);
  }

  setCount(e: Event) {
    const n = Math.round(Number((e.target as HTMLInputElement).value));
    this.count.set(Number.isFinite(n) ? n : 0);
    this.preview.set(null);
  }

  previewLine(p: Preview): string {
    const over = p.over ? ` ${this.w.over(p.over)}` : '';
    if (p.when === 'now') return this.w.changeNow(p.price, dateLong(p.until)) + over;
    if (p.when === 'next') return this.w.changeNext(p.price, dateLong(p.until)) + over;
    return this.w.changeKept;
  }

  private body(dry = false) {
    return { plan: this.pick(), limit: this.pick() === 'store' ? null : this.count(), dry };
  }

  /** no month running: the plan the next payment is for */
  async save() {
    await this.run(async () => {
      await firstValueFrom(this.api.post('/api/stores/plan', this.body()));
      this.msg.set({ ok: true, text: this.w.saved });
      this.saved.emit();
    });
  }

  /** a month running: what the change would do first */
  async check() {
    await this.run(async () => this.preview.set(await firstValueFrom(this.api.post<Preview>('/api/stores/plan', this.body(true)))));
  }

  async change() {
    await this.run(async () => {
      const d = await firstValueFrom(this.api.post<Preview>('/api/stores/plan', this.body()));
      this.preview.set(null);
      this.msg.set({ ok: true, text: d.when === 'now' ? this.w.changedNow : d.when === 'next' ? this.w.changedNext(dateLong(d.until)) : this.w.changeKept });
      this.saved.emit();
    });
  }

  /** back to the plan it has: the cheaper one waiting won't happen */
  async keep() {
    this.pick.set(this.plan());
    this.count.set(this.f().listing_limit || this.limits().min);
    await this.run(async () => {
      await firstValueFrom(this.api.post<Preview>('/api/stores/plan', { plan: this.plan(), limit: this.f().listing_limit }));
      this.msg.set({ ok: true, text: this.w.changeKept });
      this.saved.emit();
    });
  }

  private async run(step: () => Promise<void>) {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await step();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
