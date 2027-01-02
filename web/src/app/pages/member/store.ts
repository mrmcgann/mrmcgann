import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ID_CHECK, STORE_COLOURS, STORE_PAGE_BODY_MAX, STORE_PAGE_IDEAS, STORE_PAGE_TITLE_MAX, STORE_PAGES_MAX, STORE_PAY_LINE, STORE_PERKS, STORE_PROMO_ALT_MAX, STORE_PROMO_Q_MAX,
  STORE_PROMOS_MAX, STORE_STATES, STORE_WORDS, storeProblem, textOn, type StoreForm, type StoreInfoPage, type StorePromo } from '@/lib/stores';
import { DISCOVER_ORDER } from '@/lib/marketplace';
import { dealerPayLine, isDealerTier, planPrice } from '@/lib/dealers';
import { ACCOUNT_PAY } from '@/lib/billing';
import { CAT } from '@/lib/vehicles';
import { formatAbn } from '@/lib/abn';
import { dateLong, money } from '@/lib/format';
import { Api } from '../../core/api';
import { Session, type Me } from '../../core/session';
import { Site } from '../../core/site';
import { privatePage } from '../../core/page';
import { errorText } from '../../core/errors';
import { AccountNav } from '../../shared/account-nav';
import { DealerPackage, type DealerFacts } from '../../shared/dealer-package';
import { PinEditor } from '../../shared/pin-editor';
import { pinAddress, type StorePin } from '@/lib/storeMap';
import { Photo } from '../../shared/photo';

/** The member's own store (GET /api/account/store). */
interface Mine {
  store: (StoreForm & { id: number; slug: string; colour: string; status: 'draft' | 'active' | 'suspended'; approval: 'asked' | 'approved' | 'declined'; paid_until: string | null; live: boolean;
    /** its pin on the map (migration 166), or null */
    lat?: number | null; lng?: number | null }) | null;
  private: { dealer_licence: string | null; dealer_licence_state: string | null; licence_checked_at: string | null; cancel_at: string | null; note: string | null; declined_why: string | null;
    // its plan (migration 75): the store on its own or a dealer package, a cheaper one waiting, and whether our team has cleared it for one
    plan: string | null; listing_limit: number | null; next_plan: string | null; next_limit: number | null; next_from: string | null; cleared: boolean } | null;
  payments: { id: number; amount: number; setup: number; period_start: string | null; period_end: string | null; paid_at: string; status: string; plan?: string | null; part?: boolean;
    /** on the business's monthly invoice (migration 82), and its number once issued */
    account?: boolean; invoice?: string | null }[];
  setup_due: boolean;
  business: { company_name: string | null; abn: string | null; id_status: string; first_name: string | null; last_name: string | null } | null;
  price: number;
  setup: number;
  /** dealer packages: each level's price a listing, the fewest and most listings, and how many the package covers now */
  dealer?: { packages: Record<string, number> | null; limits: { min?: number; max?: number } | null; used: number };
  /** whether there's a map to put its pin on (migration 166) */
  maps?: boolean;
}

const BLANK: StoreForm = { slug: '', name: '', colour: STORE_COLOURS[0][0], pages: [] };
const FIELDS: (keyof StoreForm)[] = ['slug', 'name', 'tagline', 'about', 'colour', 'phone', 'website', 'suburb', 'state', 'street', 'postcode', 'dealer_licence', 'dealer_licence_state', 'logo_path', 'banner_path', 'pages', 'promos', 'stats_email'];

/**
 * Your store (the first website's /account/store), for a business: its business details and ID first, then the store's
 * page set up (its name and web address, branding, words, banners, contact details and licence, with a preview), which
 * asks our team to approve it (migration 66), then paid for by the month on Stripe's page (or straight away in test
 * mode), stopped at the end of a month, and its payments with their tax invoices. Every write goes through the API.
 */
@Component({
  selector: 'tb-your-store',
  imports: [RouterLink, AccountNav, DealerPackage, PinEditor, Photo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <div class="acctgrid">
        <tb-account-nav current="store" [profile]="me()?.profile ?? null" />
        <div class="ystore" data-testid="your-store">
          <h1 class="d2">{{ w.title }}</h1>
          <p class="lede" style="margin:0">{{ w.lede }}</p>
          <ul class="ystore-perks">@for (x of perks; track x) { <li>{{ x }}</li> }</ul>
          @if (m(); as m) {
            <p class="muted" style="margin:0">{{ payLine() }} {{ w.approvalLine }}</p>
            @if (msg(); as x) { <div class="notice" [class.ok]="x.ok" [class.bad]="!x.ok" role="status" data-testid="store-msg">{{ x.text }}</div> }
            @if (!business()) {
              <div class="notice" data-testid="store-needs-business">{{ w.needsBusiness }} <a class="blue" routerLink="/account" fragment="business" style="font-weight:700">{{ w.businessLink }}</a></div>
            } @else if (!idChecked()) {
              <div class="soft ystore-id" data-testid="store-id-check">
                <h2 class="boxh" style="font-size:22px">{{ id.title }}</h2>
                <span>{{ id.sub }}</span>
                <span>{{ id.how }}</span>
                <span style="font-size:14px">{{ id.checking(fullName()) }} <a class="blue" routerLink="/account">{{ id.wrong }}</a></span>
                @if (idStatus() === 'pending') { <div class="notice">{{ id.pending }} <button type="button" class="linkbtn" (click)="checkId()" data-testid="store-id-again">{{ id.again }}</button></div> }
                @if (idStatus() === 'failed') { <div class="notice bad">{{ id.failed }}</div> }
                <button type="button" class="btn btn-blue" style="align-self:flex-start" [disabled]="busy()" (click)="startId()" data-testid="store-id-start">{{ busy() ? id.opening : id.start(!me()?.config?.stripe) }}</button>
                <span class="hint" style="margin:0">{{ id.hint }}</span>
              </div>
            } @else {
              @if (m.store?.status === 'suspended') { <div class="notice bad">{{ w.suspended(m.private?.note) }}</div> }
              @else if (m.store?.approval === 'asked') { <div class="notice" role="status" data-testid="store-asked">{{ w.asked }}</div> }
              @else if (m.store?.approval === 'declined') { <div class="notice bad" data-testid="store-declined">{{ w.declined(m.private?.declined_why) }}</div> }
              @else if (m.store?.approval === 'approved' && !m.store?.paid_until) { <div class="notice ok" data-testid="store-approved">{{ w.approved }}</div> }
              @if (m.store?.live) {
                <div class="notice ok" style="overflow-wrap:anywhere" data-testid="store-live">{{ w.live }}&nbsp;<a class="blue" [routerLink]="['/stores', m.store!.slug]" style="font-weight:700">tyrebiter.com.au/stores/{{ m.store!.slug }}</a>. {{ liveLine() }}</div>
              }
              <span class="muted">{{ w.forBusiness(m.business?.company_name || '', abn()) }}@if (licenceLine()) {<span> {{ licenceLine() }}</span>}</span>

              <form class="ystore-form" (submit)="save($event)" novalidate data-testid="store-editor">
                @let f = form();
                <div class="ystore-preview" [attr.aria-label]="w.preview">
                  <div class="ystore-banner" [style.background]="banner()"></div>
                  <div class="ystore-head" [style.background]="f.colour || '#1D1D1F'" [style.color]="ink()">
                    @if (f.logo_path) { <img [tbPhoto]="site.storeImage(f.logo_path)" photoSizes="56px" alt="" width="56" height="56" /> } @else { <span class="ystore-nologo"></span> }
                    <span style="display:flex;flex-direction:column;min-width:0"><b style="font-size:22px">{{ f.name || w.previewName }}</b><span style="opacity:.85">{{ f.tagline || w.previewTagline }}</span></span>
                  </div>
                </div>
                <div class="grid2">
                  <label class="field"><span>{{ w.name }}</span><input class="input" [value]="f.name" maxlength="60" (input)="set('name', $event)" data-testid="store-name" />
                    @if (m.store?.approval === 'approved') { <span class="hint" data-testid="store-name-hint">{{ w.nameHint }}</span> }</label>
                  <label class="field"><span>{{ w.slug }}</span><input class="input" [value]="f.slug" maxlength="40" [disabled]="fixed()" (input)="setSlug($event)" data-testid="store-slug" />
                    <span class="hint">{{ w.slugHint(f.slug, fixed()) }}</span></label>
                </div>
                <label class="field"><span>{{ w.tagline }}</span><input class="input" [value]="f.tagline || ''" maxlength="90" [placeholder]="w.taglinePlaceholder" (input)="set('tagline', $event)" data-testid="store-tagline" /></label>
                <label class="field"><span>{{ w.about }}</span><textarea class="input" rows="5" [value]="f.about || ''" maxlength="2000" (input)="set('about', $event)"></textarea></label>
                <div class="field" data-testid="store-pages-editor">
                  <span>{{ w.pages }}</span>
                  <span class="hint" style="margin:0">{{ w.pagesHint }}</span>
                  @for (pg of pages(); track $index) {
                    <div class="soft" style="gap:8px;padding:16px" role="group" [attr.aria-label]="'Page ' + ($index + 1)">
                      <input class="input" [value]="pg.title" [attr.maxlength]="titleMax" [placeholder]="w.pageTitle" [attr.aria-label]="w.pageTitle" (input)="setPage($index, 'title', $event)" />
                      <textarea class="input" rows="4" [value]="pg.body" [attr.maxlength]="bodyMax" [placeholder]="w.pageBody" [attr.aria-label]="w.pageBody" (input)="setPage($index, 'body', $event)"></textarea>
                      <button type="button" class="linkbtn" style="align-self:flex-start" [attr.aria-label]="w.pageRemove + ': ' + (pg.title || $index + 1)" (click)="removePage($index)">{{ w.pageRemove }}</button>
                    </div>
                  }
                  @if (pages().length < pagesMax) {
                    <div class="pill-row">
                      @for (t of ideas(); track t) { <button type="button" class="chip" (click)="addPage(t)">{{ w.pageIdea(t) }}</button> }
                      <button type="button" class="chip" (click)="addPage('')" data-testid="store-page-own">{{ w.pageOwn }}</button>
                    </div>
                  } @else {
                    <span class="hint" style="margin:0">{{ w.pagesFull }}</span>
                  }
                </div>
                <div class="field" data-testid="store-promos-editor">
                  <span>{{ w.promos }}</span>
                  <span class="hint" style="margin:0">{{ w.promosHint }}</span>
                  @for (pr of promos(); track pr.path; let i = $index) {
                    <div class="soft ystore-promo" style="gap:10px;padding:16px" role="group" [attr.aria-label]="'Banner ' + (i + 1)">
                      <img [tbPhoto]="pr.url || site.storeImage(pr.path)" photoSizes="(max-width: 640px) 100vw, 560px" alt="" />
                      <label class="field"><span>{{ w.promoAlt }}</span>
                        <input class="input" [value]="pr.alt" [attr.maxlength]="altMax" (input)="setPromo(i, { alt: $any($event.target).value })" [attr.data-testid]="'store-promo-alt-' + i" />
                        <span class="hint">{{ w.promoAltHint }}</span></label>
                      <div class="grid2">
                        <label class="field"><span>{{ w.promoTo }}</span>
                          <select class="input" (change)="setLink(i, $any($event.target).value)" [attr.data-testid]="'store-promo-to-' + i">
                            <option value="" [selected]="linkOf(pr) === ''">{{ w.promoNowhere }}</option>
                            <option value="cat" [selected]="linkOf(pr) === 'cat'">{{ w.promoCategory }}</option>
                            <option value="q" [selected]="linkOf(pr) === 'q'">{{ w.promoSearch }}</option>
                          </select></label>
                        @if (linkOf(pr) === 'cat') {
                          <label class="field"><span>{{ w.promoCategory }}</span>
                            <select class="input" (change)="setPromo(i, { cat: $any($event.target).value })">
                              @for (k of cats; track k) { <option [value]="k" [selected]="pr.cat === k">{{ catName(k) }}</option> }
                            </select></label>
                        }
                        @if (linkOf(pr) === 'q') {
                          <label class="field"><span>{{ w.promoSearchWords }}</span>
                            <input class="input" [value]="pr.q || ''" [attr.maxlength]="qMax" (input)="setPromo(i, { q: $any($event.target).value })" [attr.data-testid]="'store-promo-q-' + i" /></label>
                        }
                      </div>
                      <span class="pill-row">
                        @if (i > 0) { <button type="button" class="linkbtn" (click)="movePromoUp(i)">{{ w.promoUp }}</button> }
                        <button type="button" class="linkbtn" [attr.aria-label]="w.promoRemove + ': ' + (pr.alt || i + 1)" (click)="removePromo(i)">{{ w.promoRemove }}</button>
                      </span>
                    </div>
                  }
                  @if (promos().length < promosMax) {
                    <label class="drop"><b>{{ uploading() === 'promo' ? w.uploading : w.promoAdd(promos().length > 0) }}</b>
                      <input type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="upload('promo', $event)" data-testid="store-promo-file" /></label>
                  } @else {
                    <span class="hint" style="margin:0">{{ w.promosFull }}</span>
                  }
                </div>
                <div class="field"><span>{{ w.colour }}</span>
                  <div class="pill-row" role="radiogroup" [attr.aria-label]="w.colour">
                    @for (c of colours; track c[0]) {
                      <button type="button" role="radio" class="ystore-swatch" [attr.aria-checked]="f.colour === c[0]" [attr.aria-label]="c[1]" [title]="c[1]" [style.background]="c[0]"
                        [class.on]="f.colour === c[0]" (click)="patch({ colour: c[0] })" [attr.data-testid]="'store-colour-' + c[1].toLowerCase()"></button>
                    }
                  </div>
                </div>
                <div class="grid2">
                  <label class="drop"><b>{{ uploading() === 'logo' ? w.uploading : w.logo(!!f.logo_path) }}</b><span class="hint">{{ w.logoHint }}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="upload('logo', $event)" data-testid="store-logo" /></label>
                  <label class="drop"><b>{{ uploading() === 'banner' ? w.uploading : w.banner(!!f.banner_path) }}</b><span class="hint">{{ w.bannerHint }}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="upload('banner', $event)" data-testid="store-banner" /></label>
                </div>
                <div class="grid2">
                  <label class="field"><span>{{ w.phone }}</span><input class="input" inputmode="tel" [value]="f.phone || ''" (input)="set('phone', $event)" data-testid="store-phone" /></label>
                  <label class="field"><span>{{ w.website }}</span><input class="input" inputmode="url" placeholder="https://" [value]="f.website || ''" (input)="set('website', $event)" data-testid="store-website" /></label>
                </div>
                <div class="grid2">
                  <label class="field"><span>{{ w.suburb }}</span><input class="input" [value]="f.suburb || ''" maxlength="60" (input)="set('suburb', $event)" data-testid="store-suburb" /></label>
                  <label class="field"><span>{{ w.state }}</span>
                    <select class="input" [value]="f.state || ''" (change)="set('state', $event)" data-testid="store-state"><option value="">{{ w.choose }}</option>@for (s of states; track s) { <option [value]="s" [selected]="f.state === s">{{ s }}</option> }</select></label>
                </div>
                <div class="grid2">
                  <label class="field"><span>{{ w.street }}</span><input class="input" autocomplete="street-address" [value]="f.street || ''" maxlength="100" (input)="set('street', $event)" data-testid="store-street" /></label>
                  <label class="field"><span>{{ w.postcode }}</span><input class="input" inputmode="numeric" autocomplete="postal-code" [value]="f.postcode || ''" maxlength="4" (input)="set('postcode', $event)" data-testid="store-postcode" /></label>
                </div>
                <span class="hint" style="margin-top:-8px">{{ w.addressHint }}</span>
                @if (m.maps) { <tb-pin-editor [address]="f" [pin]="pin()" [moved]="pinLeft()" [removed]="f.pin === null" (changed)="setPin($event)" /> }
                <div class="grid2">
                  <label class="field"><span>{{ w.licence }}</span><input class="input" [value]="f.dealer_licence || ''" maxlength="40" (input)="set('dealer_licence', $event)" /></label>
                  <label class="field"><span>{{ w.licenceState }}</span>
                    <select class="input" [value]="f.dealer_licence_state || ''" (change)="set('dealer_licence_state', $event)"><option value="">{{ w.choose }}</option>@for (s of states; track s) { <option [value]="s" [selected]="f.dealer_licence_state === s">{{ s }}</option> }</select>
                    <span class="hint">{{ w.licenceHint }}</span></label>
                </div>
                <div class="field">
                  <label class="checkrow"><input type="checkbox" [checked]="f.stats_email !== false" (change)="patch({ stats_email: $any($event.target).checked })" data-testid="store-stats-email" />{{ w.statsEmail }}</label>
                  <span class="hint">{{ w.statsEmailHint }}</span>
                </div>
                <button class="btn btn-blue" [disabled]="busy()" data-testid="store-save">{{ busy() ? w.saving : w.save }}</button>
              </form>

              @if (m.store && m.store.status !== 'suspended' && m.store.approval === 'approved') {
                <tb-dealer-package [facts]="dealer()" (saved)="reload()" />
                <div class="ystore-pay">
                  @if (!m.store.live || cancelled()) {
                    <button type="button" class="btn btn-blue" [disabled]="busy()" (click)="subscribe()" data-testid="store-subscribe">{{ paying() ? w.opening : cancelled() ? w.keep(planNow()) : onAccount() ? a.storeStart : w.start(planNow(), m.setup_due && !dealerPlan() ? m.setup : 0) }}</button>
                    @if (onAccount() && !cancelled()) { <span class="hint" data-testid="store-on-account">{{ a.storeNote }}</span> }
                  }
                  @if (m.store.live && !cancelled()) {
                    @if (stopping()) {
                      <span class="pill-row"><button type="button" class="btn btn-soft" [disabled]="busy()" (click)="cancel()" data-testid="store-cancel-yes">{{ w.stopYes }}</button><button type="button" class="linkbtn" (click)="stopping.set(false)">{{ w.stopNo }}</button></span>
                    } @else {
                      <button type="button" class="linkbtn" style="align-self:flex-start" (click)="stopping.set(true)" data-testid="store-cancel">{{ w.stop }}</button>
                    }
                  }
                </div>
              }
              @if (m.payments.length) {
                <div class="soft" style="gap:8px" data-testid="store-payments">
                  <b>{{ w.payments }}</b>
                  <div class="rows">
                    @for (x of m.payments; track x.id) {
                      <div><span class="muted">{{ day(x.paid_at) }}@if (x.period_end) {<span>{{ w.paymentTo(day(x.period_end)) }}</span>}</span><b>{{ cents(x.amount) }}</b>@if (!x.account) {<a class="blue" [href]="'/api/stores/invoice/' + x.id" target="_blank" rel="noreferrer">{{ w.invoice }}</a>} @else if (x.invoice) {<a class="blue" [href]="'/api/stores/invoice/' + x.id" target="_blank" rel="noreferrer">{{ a.onInvoice(x.invoice) }}</a>} @else {<span class="muted">{{ a.nextInvoice }}</span>}</div>
                    }
                  </div>
                </div>
              }
            }
          } @else {
            <p class="muted" data-testid="store-loading">Loading…</p>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    .ystore{display:flex;flex-direction:column;gap:24px;min-width:0;max-width:860px}
    .ystore-perks{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px}
    .ystore-id{gap:12px}
    .ystore-form{display:flex;flex-direction:column;gap:16px}
    .ystore-preview{border-radius:24px;overflow:hidden;border:1px solid var(--line)}
    .ystore-banner{height:120px}
    .ystore-head{display:flex;gap:14px;align-items:center;padding:16px}
    .ystore-head img{width:56px;height:56px;border-radius:14px;object-fit:cover;background:#FFFFFF}
    .ystore-nologo{width:56px;height:56px;border-radius:14px;background:rgba(255,255,255,.2);flex:none}
    .ystore-swatch{width:36px;height:36px;border-radius:18px;border:2px solid var(--line);padding:0}
    .ystore-swatch.on{border:3px solid var(--blue)}
    .ystore-pay{display:flex;flex-direction:column;gap:10px}
  `,
})
export class YourStorePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  readonly site = inject(Site);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly w = STORE_WORDS;
  readonly id = ID_CHECK;
  readonly perks = STORE_PERKS;
  readonly colours = STORE_COLOURS;
  readonly states = STORE_STATES;
  readonly cents = (n: number) => money(n, true);
  readonly day = (iso: string) => dateLong(iso);

  readonly me = signal<Me | null>(null);
  readonly m = signal<Mine | null>(null);
  readonly form = signal<StoreForm>(BLANK);
  readonly busy = signal(false);
  readonly paying = signal(false);
  readonly uploading = signal<'logo' | 'banner' | 'promo' | null>(null);
  readonly stopping = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  /** what the ID check said just now (the account says the rest) */
  private readonly idNow = signal<string | null>(null);

  readonly business = computed(() => !!this.m()?.business?.company_name && !!this.m()?.business?.abn);
  readonly idStatus = computed(() => this.idNow() ?? this.m()?.business?.id_status ?? 'none');
  readonly idChecked = computed(() => this.idStatus() === 'verified');
  readonly fullName = computed(() => [this.m()?.business?.first_name, this.m()?.business?.last_name].filter(Boolean).join(' '));
  readonly abn = computed(() => formatAbn(this.m()?.business?.abn));
  /** the plan the next payment is for (migration 75), and its price by the month */
  readonly dealerPlan = computed(() => { const p = this.m()?.private; return isDealerTier(p?.plan) && p?.listing_limit ? p.plan : null; });
  readonly planNow = computed(() => {
    const m = this.m();
    const tier = this.dealerPlan();
    return tier ? planPrice(tier, m?.private?.listing_limit, { dealer_packages: m?.dealer?.packages }) : m?.price ?? 0;
  });
  readonly payLine = computed(() => {
    const tier = this.dealerPlan();
    return tier ? dealerPayLine(tier, this.m()?.private?.listing_limit ?? 0, this.planNow()) : STORE_PAY_LINE(this.m()?.price ?? 0, this.m()?.setup ?? 0);
  });
  readonly dealer = computed<DealerFacts>(() => {
    const m = this.m();
    const p = m?.private;
    const running = !!m?.store?.paid_until && new Date(m.store.paid_until).getTime() > Date.now();
    return { plan: p?.plan ?? 'store', listing_limit: p?.listing_limit ?? null, next_plan: p?.next_plan ?? null, next_limit: p?.next_limit ?? null, next_from: p?.next_from ?? null,
      cleared: !!p?.cleared, packages: m?.dealer?.packages ?? null, limits: m?.dealer?.limits ?? null, used: m?.dealer?.used ?? 0, storePrice: m?.price ?? 0,
      running, cancelled: !!p?.cancel_at };
  });
  readonly cancelled = computed(() => !!this.m()?.private?.cancel_at);
  /** monthly invoicing is on (migration 82): its months go on the business's monthly invoice */
  readonly onAccount = computed(() => this.me()?.profile?.invoicing?.status === 'open');
  readonly a = ACCOUNT_PAY;
  /** the web address stays once the store has been paid for */
  readonly fixed = computed(() => !!this.m()?.store?.paid_until);
  readonly liveLine = computed(() => {
    const m = this.m();
    if (!m?.store?.paid_until) return '';
    return m.private?.cancel_at ? this.w.stopping(dateLong(m.private.cancel_at)) : this.w.paidTo(dateLong(new Date(new Date(m.store.paid_until).getTime() - 3 * 86_400_000).toISOString()));
  });
  readonly licenceLine = computed(() => {
    const p = this.m()?.private;
    return p?.dealer_licence ? (p.licence_checked_at ? this.w.licenceShown : this.w.licenceChecking) : '';
  });
  readonly ink = computed(() => textOn(this.form().colour));
  readonly banner = computed(() => { const f = this.form(); return f.banner_path ? `center/cover url("${this.site.storeImage(f.banner_path)}")` : f.colour || '#1D1D1F'; });

  constructor() {
    privatePage('Your store');
    afterNextRender(() => void this.start());
  }

  private async start() {
    const me = await this.session.member(this.router.url);
    if (!me) return;
    this.me.set(me);
    // back from Stripe's page (a store's first month), or from the ID check
    const sid = this.query.get('session');
    const identity = this.query.get('identity') === 'return';
    if (sid && /^cs_[A-Za-z0-9_]+$/.test(sid)) await firstValueFrom(this.api.post('/api/stores/subscribe', { sessionId: sid })).catch(() => null);
    if (identity) await this.refreshId();
    if (sid || identity) await this.router.navigateByUrl('/account/store', { replaceUrl: true });
    await this.reload(true);
  }

  async reload(fill = false) {
    const m = await firstValueFrom(this.api.get<Mine>('/api/account/store'));
    this.m.set(m);
    if (fill || !this.form().slug) {
      const s = m.store;
      this.form.set(s ? { ...Object.fromEntries(FIELDS.map((k) => [k, (s as unknown as Record<string, unknown>)[k] ?? ''])) as unknown as StoreForm,
        colour: s.colour || BLANK.colour, dealer_licence: m.private?.dealer_licence || '', dealer_licence_state: m.private?.dealer_licence_state || '' } : { ...BLANK });
    }
  }

  patch(p: Partial<StoreForm>) {
    this.form.update((f) => ({ ...f, ...p }));
  }

  /** its pin on the map (migration 166), and the address it was put on for: a different address leaves it behind */
  private readonly pinFor = signal('');
  private readonly savedPin = computed<StorePin | null>(() => { const s = this.m()?.store; return typeof s?.lat === 'number' && typeof s.lng === 'number' ? { lat: s.lat, lng: s.lng } : null; });
  readonly pin = computed<StorePin | null>(() => {
    const f = this.form(), here = pinAddress(f);
    if (f.pin === null) return null;
    if (f.pin) return this.pinFor() === here ? f.pin : null;
    return this.savedPin() && here && here === pinAddress(this.m()?.store ?? {}) ? this.savedPin() : null;
  });
  readonly pinLeft = computed(() => this.form().pin !== null && !this.pin() && (!!this.form().pin || !!this.savedPin()));
  setPin(pin: StorePin | null) {
    this.pinFor.set(pinAddress(this.form()));
    this.patch({ pin });
  }

  /** the store's own pages (migration 65): up to 5, the usual ones offered by name */
  readonly pagesMax = STORE_PAGES_MAX;
  readonly titleMax = STORE_PAGE_TITLE_MAX;
  readonly bodyMax = STORE_PAGE_BODY_MAX;
  readonly pages = computed<StoreInfoPage[]>(() => { const p = this.form().pages; return Array.isArray(p) ? p : []; });
  readonly ideas = computed(() => STORE_PAGE_IDEAS.filter((t) => !this.pages().some((p) => p.title.trim().toLowerCase() === t.toLowerCase())));

  /** the banners (migration 66): each one's picture, what it says, and where it takes buyers (a category, a search, or nowhere) */
  readonly promosMax = STORE_PROMOS_MAX;
  readonly altMax = STORE_PROMO_ALT_MAX;
  readonly qMax = STORE_PROMO_Q_MAX;
  readonly cats = DISCOVER_ORDER;
  readonly promos = computed<StorePromo[]>(() => { const p = this.form().promos; return Array.isArray(p) ? p : []; });
  catName(k: string): string {
    return CAT[k]?.label || k;
  }
  linkOf(p: StorePromo): '' | 'cat' | 'q' {
    return p.cat ? 'cat' : p.q != null ? 'q' : '';
  }
  setPromo(i: number, patch: Partial<StorePromo>) {
    this.patch({ promos: this.promos().map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  }
  setLink(i: number, to: string) {
    this.setPromo(i, to === 'cat' ? { cat: DISCOVER_ORDER[0], q: undefined } : to === 'q' ? { cat: undefined, q: '' } : { cat: undefined, q: undefined });
  }
  movePromoUp(i: number) {
    const p = this.promos();
    this.patch({ promos: p.map((x, j) => (j === i - 1 ? p[i] : j === i ? p[i - 1] : x)) });
  }
  removePromo(i: number) {
    this.patch({ promos: this.promos().filter((_, j) => j !== i) });
  }

  addPage(title: string) {
    this.patch({ pages: [...this.pages(), { title, body: '' }] });
  }

  removePage(i: number) {
    this.patch({ pages: this.pages().filter((_, j) => j !== i) });
  }

  setPage(i: number, k: 'title' | 'body', e: Event) {
    const v = (e.target as HTMLInputElement).value;
    this.patch({ pages: this.pages().map((p, j) => (j === i ? { ...p, [k]: v } : p)) });
  }

  set(k: keyof StoreForm, e: Event) {
    this.patch({ [k]: (e.target as HTMLInputElement).value });
  }

  setSlug(e: Event) {
    const input = e.target as HTMLInputElement;
    const v = input.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (input.value !== v) input.value = v;
    this.patch({ slug: v });
  }

  async upload(kind: 'logo' | 'banner' | 'promo', e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.uploading.set(kind);
    this.msg.set(null);
    const body = new FormData();
    body.set('kind', kind);
    body.set('file', file);
    try {
      const d = await firstValueFrom(this.api.post<{ path: string }>('/api/stores/image', body));
      if (kind === 'promo') this.patch({ promos: [...this.promos(), { path: d.path, alt: '' }] });
      else this.patch(kind === 'logo' ? { logo_path: d.path } : { banner_path: d.path });
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x, this.w.imageFailed) });
    } finally {
      this.uploading.set(null);
    }
  }

  async save(e: Event) {
    e.preventDefault();
    const f = this.form();
    const problem = storeProblem(f);
    if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    this.busy.set(true);
    this.msg.set(null);
    try {
      // the pin goes only when it's been touched here, for the address it was put on (else the database keeps it, or lets it go with the address)
      const pin = f.pin === null || (f.pin && this.pin()) ? { pin: f.pin } : {};
      await firstValueFrom(this.api.post('/api/stores', { ...Object.fromEntries(FIELDS.map((k) => [k, f[k] ?? ''])), ...pin }));
      this.patch({ pin: undefined });
      const st = this.m()?.store;
      const state = st?.paid_until ? 'live' : st?.approval === 'approved' ? 'approved' : 'asked';
      await this.reload();
      this.msg.set({ ok: true, text: this.w.saved(state) });
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x, this.w.saveFailed) });
    } finally {
      this.busy.set(false);
    }
  }

  async subscribe() {
    this.busy.set(true);
    this.paying.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ url?: string; live?: boolean }>('/api/stores/subscribe', {}));
      if (d.url) { location.href = d.url; return; }
      await this.reload();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x, this.w.failed) });
    }
    this.busy.set(false);
    this.paying.set(false);
  }

  async cancel() {
    this.busy.set(true);
    this.msg.set(null);
    try {
      await firstValueFrom(this.api.post('/api/stores/cancel', {}));
      this.stopping.set(false);
      await this.reload();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }

  private async refreshId() {
    const d = await firstValueFrom(this.api.post<{ status: string | null }>('/api/identity/refresh', {})).catch(() => null);
    if (d?.status) this.idNow.set(d.status);
  }

  async checkId() {
    await this.refreshId();
    await this.reload();
  }

  async startId() {
    this.busy.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ url?: string; test?: boolean }>('/api/identity/start', { returnTo: '/account/store?identity=return' }));
      if (d.url) { location.href = d.url; return; }
      this.idNow.set(null);
      await this.reload();
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    }
    this.busy.set(false);
  }
}
