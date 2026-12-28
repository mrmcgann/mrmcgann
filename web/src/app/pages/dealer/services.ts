import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SERVICES_PAGE, type ServicesData } from '@/lib/dealerWords';
import { DEALER_SERVICES, REPAIR_LICENCE_MAX, SERVICE_LINK_MAX, repairLicenceNeeded, servicesProblem, type DealerService } from '@/lib/dealerServices';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { DealerServices } from '../../shared/dealer-services';
import { DealerData } from './data';

/**
 * Dealer services (/dealer/services; migration 107, the reference site's Dealer Services): what else the business offers
 * (its workshop, parts, trade-ins, finance, warranties and insurance), each with its own page on its website if it likes,
 * shown on its store's page and every one of its listings while its store is on show with an Enhanced, Premium or
 * Ultimate dealer package. A workshop gives its motor vehicle repairer licence number, which has to be shown in New South
 * Wales, Western Australia and the ACT (migration 160). Ticked here, previewed as buyers see them, checked here and by store_services_save() in the
 * same words, and saved together. Its owner's and managers' (the settings); the owner can change the package from here.
 */
@Component({
  selector: 'tb-dealer-services-page',
  imports: [RouterLink, DealerServices],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sv-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .sv-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .sv-rows{display:flex;flex-direction:column;gap:12px;margin:0;padding:0;list-style:none}
    .sv-row{display:flex;flex-direction:column;gap:8px;padding:12px 0;border-top:1px solid var(--line);min-width:0}
    .sv-row:first-child{border-top:0;padding-top:0}
    .sv-link{max-width:560px;margin-left:30px}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="sv-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!data()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @if (!data()!.store.live) {
        <div class="notice" data-testid="sv-not-live">{{ w.notLive }}</div>
      } @else if (!data()!.branded) {
        <div class="notice" data-testid="sv-not-branded" style="display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center">
          <span>{{ w.notBranded }}</span>
          @if (owner()) { <a class="blue" style="font-weight:700" routerLink="/account/store" data-testid="sv-package">{{ w.changePackage }}</a> }
        </div>
      }
      <form (submit)="save($event)" novalidate style="display:flex;flex-direction:column;gap:28px">
        <div class="admin-card sv-card" role="region" aria-labelledby="sv-pick-h" data-testid="sv-pick">
          <h3 id="sv-pick-h">{{ w.pick }}</h3>
          <span class="hint" style="margin:0">{{ w.pickHint }}</span>
          <ul class="sv-rows">
            @for (k of kinds; track k.key) {
              <li class="sv-row">
                <label class="checkrow"><input type="checkbox" [checked]="has(k.key)" (change)="tick(k.key, $any($event.target).checked)" [attr.data-testid]="'sv-' + k.key" />{{ k.name }}</label>
                @if (has(k.key)) {
                  <label class="field sv-link"><span>{{ w.link }}</span>
                    <input class="input" type="url" inputmode="url" autocomplete="off" placeholder="https://" [attr.maxlength]="max" [value]="links()[k.key] ?? ''"
                      (input)="setLink(k.key, $any($event.target).value)" [attr.data-testid]="'sv-link-' + k.key" />
                  </label>
                  @if (k.key === 'workshop') {
                    <label class="field sv-link"><span>{{ w.licence }}{{ licenceNeeded() ? '' : ' ' + w.licenceOptional }}</span>
                      <input class="input" autocomplete="off" [attr.maxlength]="licenceMax" [value]="licence()" (input)="setLicence($any($event.target).value)" data-testid="sv-licence" />
                      <span class="hint">{{ w.licenceHint }}</span>
                    </label>
                    <span class="hint sv-link" style="margin-top:0" data-testid="sv-mechanics">{{ w.mechanics }}</span>
                  }
                }
              </li>
            }
          </ul>
          <span class="hint" style="margin:0;max-width:72ch">{{ w.linkHint }}</span>
          <p class="hint" style="margin:0;max-width:72ch" data-testid="sv-rules">{{ w.rules }}</p>
        </div>
        <div class="admin-card sv-card" role="region" aria-labelledby="sv-preview-h" data-testid="sv-preview">
          <h3 id="sv-preview-h">{{ w.preview }}</h3>
          @if (chosen().length) {
            <tb-dealer-services [services]="chosen()" [still]="true" />
          } @else {
            <p class="muted" style="margin:0">{{ w.previewNone }}</p>
          }
        </div>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:48px" [disabled]="saving()" data-testid="sv-save">{{ saving() ? w.saving : w.save }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="sv-error">{{ e }}</span> }
          @if (saved(); as said) { <span class="notice ok" role="status" style="margin:0" data-testid="sv-saved">{{ said }}</span> }
        </div>
      </form>
    }
  `,
})
export class DealerServicesPage {
  private readonly api = inject(Api);
  private readonly dealer = inject(DealerData);
  readonly w = SERVICES_PAGE;
  readonly kinds = DEALER_SERVICES;
  readonly max = SERVICE_LINK_MAX;
  readonly licenceMax = REPAIR_LICENCE_MAX;
  readonly data = signal<ServicesData | null>(null);
  readonly failed = signal(false);
  /** the services ticked, and each one's link as typed (kept while one is unticked and ticked again) */
  readonly ticked = signal<ReadonlySet<string>>(new Set());
  readonly links = signal<Record<string, string>>({});
  /** the workshop's motor vehicle repairer licence number (migration 160), and whether it's needed where the store is */
  readonly licence = signal('');
  readonly licenceNeeded = computed(() => repairLicenceNeeded(this.data()?.store.state));
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal<string | null>(null);
  readonly owner = computed(() => this.dealer.access()?.role === 'owner');
  /** what would be saved, in the reference site's order: each ticked one, and its link with spaces either side taken off */
  readonly chosen = computed<DealerService[]>(() => this.kinds.filter((k) => this.ticked().has(k.key))
    .map((k) => ({ kind: k.key, link: (this.links()[k.key] ?? '').trim() || null, ...(k.key === 'workshop' && this.licence().trim() ? { licence: this.licence().trim() } : {}) })));

  constructor() {
    afterNextRender(() => void this.load());
  }

  has(key: string): boolean { return this.ticked().has(key); }

  tick(key: string, on: boolean): void {
    this.ticked.update((t) => { const next = new Set(t); if (on) next.add(key); else next.delete(key); return next; });
    this.saved.set(null);
  }

  setLink(key: string, value: string): void {
    this.links.update((l) => ({ ...l, [key]: value }));
    this.saved.set(null);
  }

  setLicence(value: string): void {
    this.licence.set(value);
    this.saved.set(null);
  }

  private fill(d: ServicesData): void {
    this.data.set(d);
    this.ticked.set(new Set(d.services.map((s) => s.kind)));
    this.links.set(Object.fromEntries(d.services.map((s) => [s.kind, s.link ?? ''])));
    this.licence.set(d.services.find((s) => s.kind === 'workshop')?.licence ?? '');
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.fill(await firstValueFrom(this.api.get<ServicesData>('/api/dealer/services')));
    } catch {
      this.failed.set(true);
    }
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    this.error.set(null);
    this.saved.set(null);
    const services = this.chosen();
    const problem = servicesProblem(services, this.data()?.store.state);
    if (problem) { this.error.set(problem); return; }
    this.saving.set(true);
    try {
      const d = await firstValueFrom(this.api.post<ServicesData>('/api/dealer/services', { services }));
      this.fill(d);
      this.saved.set(d.branded && d.store.live ? this.w.saved : this.w.savedLater);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }
}
