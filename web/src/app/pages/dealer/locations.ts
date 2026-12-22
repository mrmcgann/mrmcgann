import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LOCATIONS_PAGE, LOCATION_ERRORS, locationPlace, locationSlug, type LocationsData, type LocationWaiting } from '@/lib/dealerWords';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Site } from '../../core/site';

/**
 * Other locations (/dealer/locations; migration 109, "Explore our ranges at other locations" on a Trade Me Motors dealer's
 * Micro-Site): a business with more than one location, each a store of its own, links them as a group. Its locations
 * (unlinking this store asked on the page), the asks waiting for it (accepted or declined, with the stores the asking one
 * is linked with already), asking another store by its page's address, and the asks it sent (taken back while they're
 * open). Each store's page then lists the group's others on show. Its owner's and managers' (its settings).
 */
@Component({
  selector: 'tb-dealer-locations-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .lc-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .lc-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .lc-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .lc-row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .lc-row:last-child{border-bottom:0}
    .lc-who{display:flex;flex-direction:column;gap:2px;flex:1 1 260px;min-width:0;overflow-wrap:anywhere}
    .lc-acts{display:flex;gap:8px;flex-wrap:wrap}
    .lc-small{height:40px;padding:0 14px;font-size:14px}
    .lc-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .lc-ask span{flex:1 1 260px;font-weight:600}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="lc-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (data(); as d) {
      @if (!d.store.live) { <div class="notice" data-testid="lc-not-live">{{ w.notLive }}</div> }
      @if (d.removed; as r) {
        <div class="notice bad" role="status" style="display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center" data-testid="lc-removed">
          <span style="flex:1 1 280px">{{ w.removed(day(r.at), r.why) }}</span>
          <a class="blue" routerLink="/contact" style="font-weight:700">{{ w.contact }}</a>
        </div>
      }
      @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="lc-said">{{ s }}</p> }
      @if (problem(); as p) { <p class="errmsg" role="alert" style="margin:0" data-testid="lc-problem">{{ p }}</p> }

      <div class="admin-card lc-card" role="region" aria-labelledby="lc-group-h" data-testid="lc-group">
        <h3 id="lc-group-h">{{ w.group }}</h3>
        @if (!d.group.length) {
          <p class="muted" style="margin:0" data-testid="lc-none">{{ w.none }}</p>
        } @else {
          <ul class="lc-list">
            @for (g of d.group; track g.slug) {
              <li class="lc-row" [attr.data-testid]="'lc-store-' + g.slug">
                <div class="lc-who">
                  @if (g.you) { <b>{{ g.name }}</b> } @else { <a class="blue" style="font-weight:700" [routerLink]="['/stores', g.slug]">{{ g.name }}</a> }
                  <span class="muted">{{ storeLine(g) }}</span>
                </div>
              </li>
            }
          </ul>
          @if (leaving()) {
            <div class="lc-ask" role="alert" data-testid="lc-leave-ask">
              <span>{{ w.leaveAsk(d.store.name) }}</span>
              <button type="button" class="btn btn-dark lc-small" [disabled]="busy()" (click)="leave()" data-testid="lc-leave-yes">{{ w.leaveYes }}</button>
              <button type="button" class="btn btn-soft lc-small" (click)="leaving.set(false)" data-testid="lc-leave-no">{{ w.leaveNo }}</button>
            </div>
          } @else {
            <div><button type="button" class="btn btn-soft lc-small" [disabled]="busy()" (click)="leaving.set(true)" data-testid="lc-leave">{{ w.leave }}</button></div>
          }
        }
        @if (d.store.live) { <a class="blue" style="font-weight:700" [routerLink]="['/stores', d.store.slug]" data-testid="lc-store-link">{{ w.storeLink }} ›</a> }
      </div>

      @if (d.waiting.length) {
        <div class="admin-card lc-card" role="region" aria-labelledby="lc-waiting-h" data-testid="lc-waiting">
          <h3 id="lc-waiting-h">{{ w.waiting }}</h3>
          <ul class="lc-list">
            @for (k of d.waiting; track k.id) {
              <li class="lc-row" [attr.data-testid]="'lc-wait-' + k.id">
                <div class="lc-who">
                  <b>{{ w.asks(k.name, place(k)) }}</b>
                  <span>{{ joining(k) }}</span>
                  <span class="hint"><a class="blue" [routerLink]="['/stores', k.slug]">{{ '/stores/' + k.slug }}</a> · {{ w.openUntil(day(k.expires_at)) }}</span>
                </div>
                <span class="lc-acts">
                  <button type="button" class="btn btn-dark lc-small" [disabled]="busy() || stuck(k)" (click)="answer(k, true)" [attr.aria-label]="w.acceptLabel(k.name)"
                    [attr.data-testid]="'lc-accept-' + k.id">{{ w.accept }}</button>
                  <button type="button" class="btn btn-soft lc-small" [disabled]="busy()" (click)="answer(k, false)" [attr.aria-label]="w.declineLabel(k.name)"
                    [attr.data-testid]="'lc-decline-' + k.id">{{ w.decline }}</button>
                </span>
              </li>
            }
          </ul>
        </div>
      }

      <form class="admin-card lc-card" (submit)="ask($event)" novalidate role="region" aria-labelledby="lc-add-h" data-testid="lc-add">
        <h3 id="lc-add-h">{{ w.add }}</h3>
        <label class="field" style="max-width:520px"><span>{{ w.address }}</span>
          <input class="input" type="text" inputmode="url" autocomplete="off" maxlength="300" [value]="address()" (input)="address.set($any($event.target).value)"
            [attr.aria-invalid]="!!error()" data-testid="lc-address" />
          <span class="hint">{{ w.addressHint(host) }}</span>
        </label>
        <div><button class="btn btn-dark" [disabled]="busy()" data-testid="lc-ask">{{ busy() ? w.asking : w.ask }}</button></div>
        @if (error(); as e) { <span class="errmsg" role="alert" data-testid="lc-error">{{ e }}</span> }
        @if (d.asked.length) {
          <b style="margin-top:6px">{{ w.sent }}</b>
          <ul class="lc-list">
            @for (k of d.asked; track k.id) {
              <li class="lc-row" [attr.data-testid]="'lc-sent-' + k.id">
                <div class="lc-who">
                  <a class="blue" style="font-weight:700" [routerLink]="['/stores', k.slug]">{{ k.name }}</a>
                  <span class="muted">{{ w.sentLine(k.by, day(k.expires_at)) }}</span>
                </div>
                <button type="button" class="btn btn-soft lc-small" [disabled]="busy()" (click)="cancel(k.id)" [attr.aria-label]="w.cancelLabel(k.name)"
                  [attr.data-testid]="'lc-cancel-' + k.id">{{ w.cancel }}</button>
              </li>
            }
          </ul>
        }
        <p class="hint" style="margin:0">{{ w.rules }}</p>
      </form>
    } @else {
      <p class="muted">{{ w.loading }}</p>
    }
  `,
})
export class DealerLocationsPage {
  private readonly api = inject(Api);
  readonly w = LOCATIONS_PAGE;
  /** the site's own address as a person copies it ("tyrebiter.com.au") */
  readonly host = inject(Site).config.publicOrigin.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  readonly data = signal<LocationsData | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly address = signal('');
  /** what was wrong with an ask (beside its address), and with anything else (at the top) */
  readonly error = signal<string | null>(null);
  readonly problem = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly leaving = signal(false);
  /** whether this store is in a group already */
  private readonly grouped = computed(() => (this.data()?.group.length ?? 0) > 0);

  constructor() {
    afterNextRender(() => void this.load());
  }

  readonly day = teamDay;
  readonly place = locationPlace;

  storeLine(g: LocationsData['group'][number]): string {
    return [g.you ? this.w.thisStore : null, locationPlace(g), g.live ? null : this.w.notShown].filter(Boolean).join(' · ');
  }

  /** what accepting does: it joins this store's group, or this store joins its */
  joining(k: LocationWaiting): string {
    if (this.stuck(k)) return this.w.bothGrouped;
    return k.with.length ? this.w.joinsThem(k.with) : this.w.joinsYou;
  }

  /** both are in a group already, so it can't be accepted (groups never merge) */
  stuck(k: LocationWaiting): boolean {
    return this.grouped() && k.with.length > 0;
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.get<LocationsData>('/api/dealer/locations')));
    } catch {
      this.failed.set(true);
    }
  }

  private async send(body: { op: 'ask' | 'cancel' | 'answer' | 'leave'; store?: string; id?: number; accept?: boolean }, said: (d: LocationsData) => string | null): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.problem.set(null);
    this.said.set(null);
    try {
      const d = await firstValueFrom(this.api.post<LocationsData>('/api/dealer/locations', body));
      this.data.set(d);
      this.said.set(said(d));
      return true;
    } catch (x) {
      (body.op === 'ask' ? this.error : this.problem).set(errorText(x));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async ask(e: Event): Promise<void> {
    e.preventDefault();
    this.said.set(null);
    this.problem.set(null);
    const slug = locationSlug(this.address());
    if (!slug) { this.error.set(LOCATION_ERRORS.address); return; }
    const sent = await this.send({ op: 'ask', store: this.address().trim() }, (d) => {
      const asked = d.asked.find((k) => k.slug === slug);
      return asked ? this.w.askedNote(asked.name) : null;
    });
    if (sent) this.address.set('');
  }

  async cancel(id: number): Promise<void> {
    await this.send({ op: 'cancel', id }, () => this.w.cancelled);
  }

  async answer(k: LocationWaiting, accept: boolean): Promise<void> {
    await this.send({ op: 'answer', id: k.id, accept }, () => (accept ? this.w.accepted(k.name) : this.w.declined(k.name)));
  }

  async leave(): Promise<void> {
    if (await this.send({ op: 'leave' }, () => this.w.left)) this.leaving.set(false);
  }
}
