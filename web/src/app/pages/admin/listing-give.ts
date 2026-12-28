import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CHECK_EXTRA, EXTRAS, INCLUDED, PACKAGES, PACKAGE_KEYS, PLAN_EXTRAS, mergePlan, planMore, planName, type ExtraKey, type ListingPlan, type PackageKey } from '@/lib/listingPlans';
import { LISTING_PAGE } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

type PlanLike = { package?: unknown; extras?: unknown };

/**
 * A free promotion (migration 83), the way the reference site gives promotional credit: staff give a listing a package or extras
 * on top of what it has and shows, never less, saying why (POST /api/admin/listing-give). The seller is told it's free,
 * has no cash value and lasts as long as the listing; a draft given one lists free, and a later upgrade pays only the
 * difference. It's a credit on the listing's fees, so nothing moves in the books.
 */
@Component({
  selector: 'tb-listing-give',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (!open()) {
      <button type="button" class="btn btn-soft" style="height:38px;font-size:13px;padding:0 14px" (click)="start()" data-testid="give-open">{{ w.give }}</button>
    } @else {
      <form class="admin-card" style="display:flex;flex-direction:column;gap:12px;flex-basis:100%" data-testid="listing-give" (submit)="$event.preventDefault(); save()">
        <h3 style="font-size:19px;font-weight:800">{{ w.giveHeading }}</h3>
        <p class="hint" style="margin:0">{{ w.giveNote }}</p>
        <label class="field"><span>{{ w.givePackage }}</span>
          <select class="input" data-testid="give-package" (change)="choose($any($event.target).value)">
            @for (k of packages; track k) { <option [value]="k" [selected]="k === chosen().package" [disabled]="below(k)">{{ packageName(k) }}</option> }
          </select>
        </label>
        <div class="field" role="group" [attr.aria-label]="w.giveExtras"><span>{{ w.giveExtras }}</span>
          <span class="pill-row">
            @for (e of extraKeys(); track e) {
              <label class="checkrow" [attr.data-testid]="'give-extra-' + e"><input type="checkbox" [checked]="ticked(e)" [disabled]="fixed(e)" (change)="flip(e)" />{{ extraName(e) }}@if (included(e)) {&nbsp;<span class="muted">({{ w.giveIncluded }})</span>}</label>
            }
          </span>
        </div>
        <label class="field"><span>{{ w.giveWhy }}</span><input class="input" name="why" [value]="why()" (input)="why.set($any($event.target).value)" [placeholder]="w.giveWhyExample" maxlength="300" data-testid="give-why" /></label>
        @if (error(); as e) { <span class="notice bad" role="alert" data-testid="give-error">{{ e }}</span> }
        <span style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="submit" class="btn btn-blue" style="height:42px;font-size:14px" [disabled]="busy() || !more()" data-testid="give-save">{{ busy() ? w.giving : w.giveGo(name(chosen())) }}</button>
          <button type="button" class="btn btn-soft" style="height:42px;font-size:14px" (click)="open.set(false)">{{ w.giveCancel }}</button>
        </span>
      </form>
    }
  `,
})
export class ListingGive {
  private readonly api = inject(Api);
  readonly w = LISTING_PAGE;
  readonly packages = PACKAGE_KEYS;
  /** the promotions, and a vehicle's money owing check while there is one (migration 157) */
  readonly extraKeys = computed(() => PLAN_EXTRAS.filter((e) => e !== CHECK_EXTRA || this.owing()));
  readonly lotId = input.required<number>();
  /** what it has, paid for or given (listing_entitled()'s has; null: nothing yet) */
  readonly has = input<PlanLike | null>(null);
  /** what it shows now */
  readonly shows = input<PlanLike | null>(null);
  /** money owing can be checked on it (migration 157) */
  readonly owing = input(false);
  /** what the API said (its note), once it's given */
  readonly done = output<unknown>();
  readonly open = signal(false);
  readonly pick = signal<ListingPlan>({ package: 'basic', extras: [] });
  readonly why = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  /** never less than it has or shows */
  readonly floor = computed(() => mergePlan(this.has() ?? {}, this.shows() ?? {}));
  readonly chosen = computed(() => mergePlan(this.floor(), this.pick()));
  /** more than it has (anything, while it has nothing yet), so there's something to give */
  readonly more = computed(() => { const h = this.has(); return h == null || planMore(h, this.chosen()); });
  readonly name = planName;

  start(): void {
    this.pick.set(this.floor());
    this.why.set('');
    this.error.set(null);
    this.open.set(true);
  }

  packageName(k: PackageKey): string {
    return PACKAGES[k].name;
  }

  extraName(e: ExtraKey): string {
    return EXTRAS[e].name;
  }

  below(k: PackageKey): boolean {
    return PACKAGE_KEYS.indexOf(k) < PACKAGE_KEYS.indexOf(this.floor().package);
  }

  choose(k: string): void {
    this.pick.update((p) => ({ ...p, package: (PACKAGE_KEYS as string[]).includes(k) ? (k as PackageKey) : p.package }));
  }

  included(e: ExtraKey): boolean {
    return INCLUDED[this.chosen().package].includes(e);
  }

  ticked(e: ExtraKey): boolean {
    return this.included(e) || this.chosen().extras.includes(e);
  }

  /** its package's own, or one it already has */
  fixed(e: ExtraKey): boolean {
    return this.included(e) || this.floor().extras.includes(e);
  }

  flip(e: ExtraKey): void {
    if (this.fixed(e)) return;
    this.pick.update((p) => ({ ...p, extras: p.extras.includes(e) ? p.extras.filter((x) => x !== e) : [...p.extras, e] }));
  }

  async save(): Promise<void> {
    if (this.busy() || !this.more()) return;
    this.busy.set(true);
    this.error.set(null);
    const plan = this.chosen();
    try {
      const said = await firstValueFrom(this.api.post<unknown>('/api/admin/listing-give', { lotId: this.lotId(), package: plan.package, extras: plan.extras, why: this.why() }));
      this.open.set(false);
      this.done.emit(said);
    } catch (e) {
      this.error.set(errorText(e, this.w.giveFailed));
    } finally {
      this.busy.set(false);
    }
  }
}
