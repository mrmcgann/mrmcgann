import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  SHOP_CANT, SHOP_CANT_LINK, SHOP_HELD, SHOP_PAGE, SHOP_PLATFORMS, SHOP_ROUNDING, SHOP_SAID, SHOP_STATES, platformName, shopDomain, shopPrice, wooAddress,
  type ShopHome, type ShopItem, type ShopItems, type ShopLink, type ShopOrder, type ShopPlatform, type ShopSettings,
} from '@/lib/shopWords';
import { CAT } from '@/lib/vehicles';
import { money, moneyAuto } from '@/lib/format';
import { teamDay } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

/** Each kind of car part and car stereo, as one choice ("car-parts:engine"), for a product's category and kind. */
const KINDS = (['car-parts', 'car-stereos'] as const).map((c) => ({
  category: c, name: CAT[c]?.short ?? c, kinds: (CAT[c]?.kinds ?? []).map(([key, name]) => ({ value: `${c}:${key}`, name })),
}));

/**
 * Your online shop (/dealer/shop; migration 139, the reference site's shop connector): a business connects its Shopify or WooCommerce
 * shop (its owner and managers: it goes to the shop to approve Tyrebiter, and comes back), then chooses how its products
 * list (their category and kind, new or used, a shipping template, its prices' rule, a category for each product type),
 * which of its products list, and each one's own title, description, price and category for Tyrebiter, without changing
 * its shop. Where it's up to (reading the shop, what's holding it back), the sales sent to the shop, checking the shop now
 * and disconnecting it, asked on the page. Its stock person (the stock right) chooses the products and settings.
 */
@Component({
  selector: 'tb-dealer-shop-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .sh-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .sh-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .sh-choice{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
    .sh-choice legend{font-size:14px;font-weight:700;margin-bottom:8px;padding:0}
    .sh-radio{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
    .sh-radio input{width:20px;height:20px;margin-top:2px;accent-color:#2F5BFF;flex:0 0 auto}
    .sh-radio span{display:flex;flex-direction:column;gap:2px;min-width:0}
    .sh-tick{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
    .sh-tick input{width:20px;height:20px;margin-top:2px;accent-color:#2F5BFF;flex:0 0 auto}
    .sh-row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center}
    .sh-small{height:40px;padding:0 14px;font-size:14px;flex:none}
    .sh-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px 18px}
    .sh-grid .field{min-width:0}
    .sh-tabs{display:flex;gap:6px;flex-wrap:wrap}
    .sh-tabs button{height:40px;padding:0 16px;border-radius:20px;border:0;background:var(--panel);font-size:14px;font-weight:700;color:var(--ink2);cursor:pointer}
    .sh-tabs button[aria-pressed="true"]{background:var(--ink);color:#FFFFFF}
    .sh-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .sh-item{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
    .sh-item:last-child{border-bottom:0}
    .sh-item input[type=checkbox]{width:20px;height:20px;accent-color:#2F5BFF;flex:0 0 auto}
    .sh-item img,.sh-thumb{width:64px;height:48px;flex:none;border-radius:10px;object-fit:cover;background:var(--panel)}
    .sh-what{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 240px;overflow-wrap:anywhere}
    .sh-what .muted,.sh-what .hint{font-size:13px}
    .sh-acts{display:flex;gap:8px;flex-wrap:wrap;flex:none}
    .sh-edit{flex:1 1 100%;display:flex;flex-direction:column;gap:12px;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .sh-edit textarea{min-height:120px}
    .sh-ask{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:var(--panel)}
    .sh-ask span{flex:1 1 260px;font-weight:600}
    .sh-bad{color:var(--red)}
    .sh-types{display:flex;flex-direction:column;gap:10px}
    .sh-type{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center}
    .sh-type b{flex:1 1 180px;min-width:0;overflow-wrap:anywhere}
    .sh-type select{flex:1 1 220px;max-width:360px}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (back(); as b) { <p class="notice" [class.ok]="backOk()" role="status" style="margin:0" data-testid="sh-back">{{ b }}</p> }
    @if (failed()) {
      <div class="empty" data-testid="sh-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!home()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @let h = home()!;
      @let l = h.link;
      @if (l && l.status === 'on') {
        <div class="admin-card sh-card" role="region" aria-labelledby="sh-on-h" data-testid="sh-on">
          <h3 id="sh-on-h">{{ w.connectedTitle(l.name || l.shop) }}</h3>
          <p class="muted" style="margin:0;overflow-wrap:anywhere">{{ platform(l.platform) }} · {{ l.shop }}</p>
          <p style="margin:0" data-testid="sh-since">{{ l.on_at ? w.since(day(l.on_at)) : '' }} {{ l.synced_at ? w.checked(when(l.synced_at)) : w.notChecked }}</p>
          @if (l.reading) { <p class="notice" role="status" style="margin:0" data-testid="sh-reading">{{ w.reading }}</p> }
          @if (l.problem) { <p class="notice bad" style="margin:0" data-testid="sh-problem">{{ w.problem(l.problem) }}</p> }
          @if (l.sync?.held; as held) { <p class="notice" style="margin:0" data-testid="sh-held">{{ heldLine(held) }}</p> }
          @if (l.sync?.cant; as cant) {
            <p class="notice" style="margin:0" data-testid="sh-cant">{{ cantLine(cant) }}
              @if (cant === 'gst' || cant === 'acks') { <a class="blue" routerLink="/dealer/upload" style="font-weight:700">{{ cantLink }} ›</a> }</p>
          }
          @if (l.sync?.fewer; as f) { <p class="notice" style="margin:0" data-testid="sh-fewer">{{ w.fewer(f.seen, f.was) }}</p> }
          @if (l.sync?.running) { <p class="hint" style="margin:0">{{ w.running }}</p> }
          @if (h.counts; as c) { <p style="margin:0;font-weight:600" data-testid="sh-counts">{{ w.counts(c) }} {{ l.sync ? w.synced(l.sync) : '' }}</p> }
          <div class="sh-row">
            <button type="button" class="btn btn-soft sh-small" [disabled]="busy()" (click)="checkNow()" data-testid="sh-check">{{ busy() === 'check' ? w.checkingNow : w.checkNow }}</button>
            @if (canConnect()) {
              <button type="button" class="btn btn-soft sh-small" [disabled]="busy()" (click)="asking.set(true)" data-testid="sh-disconnect">{{ w.disconnect }}</button>
            }
          </div>
          @if (said(); as s) { <p class="notice ok" role="status" style="margin:0" data-testid="sh-said">{{ s }}</p> }
          @if (asking()) {
            <div class="sh-ask" role="alert" data-testid="sh-disconnect-ask">
              <span>{{ w.disconnectAsk }}</span>
              <button type="button" class="btn btn-dark sh-small" [disabled]="busy()" (click)="disconnect()" data-testid="sh-disconnect-yes">{{ w.disconnectYes }}</button>
              <button type="button" class="btn btn-soft sh-small" (click)="asking.set(false)">{{ w.keep }}</button>
            </div>
          }
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="sh-error">{{ e }}</span> }
        </div>

        <form class="admin-card sh-card" (submit)="saveSettings($event)" novalidate role="region" aria-labelledby="sh-set-h" data-testid="sh-settings">
          <h3 id="sh-set-h">{{ w.settingsTitle }}</h3>
          <div class="sh-grid">
            <label class="field"><span>{{ w.kind }}</span>
              <select class="input" [value]="kindOf()" (change)="kindOf.set($any($event.target).value)" data-testid="sh-kind">
                <option value="" [selected]="!kindOf()">{{ w.chooseKind }}</option>
                @for (g of kinds; track g.category) {
                  <optgroup [label]="g.name">
                    @for (k of g.kinds; track k.value) { <option [value]="k.value" [selected]="kindOf() === k.value">{{ k.name }}</option> }
                  </optgroup>
                }
              </select>
            </label>
            <label class="field"><span>{{ w.condition }}</span>
              <select class="input" [value]="condition()" (change)="condition.set($any($event.target).value)" data-testid="sh-condition">
                @for (c of w.conditions; track c[0]) { <option [value]="c[0]" [selected]="condition() === c[0]">{{ c[1] }}</option> }
              </select>
            </label>
            <label class="field"><span>{{ w.template }}</span>
              <select class="input" [value]="template()" (change)="template.set($any($event.target).value)" data-testid="sh-template">
                <option value="" [selected]="!template()">{{ w.noTemplate }}</option>
                @for (t of h.templates; track t.id) { <option [value]="'' + t.id" [selected]="template() === '' + t.id">{{ t.name }}</option> }
              </select>
              <span class="hint">{{ w.templateHint }}
                @if (!h.templates.length) { {{ w.noTemplates }} }
                <a class="blue" routerLink="/sell/shipping-templates" style="font-weight:700">{{ h.templates.length ? w.templatesLink : w.makeTemplate }} ›</a></span>
            </label>
          </div>
          <label class="sh-tick"><input type="checkbox" [checked]="auto()" (change)="auto.set($any($event.target).checked)" data-testid="sh-auto" />
            <span><b>{{ w.auto }}</b><span class="hint">{{ w.autoHint }}</span></span></label>
          <fieldset class="sh-choice">
            <legend>{{ w.prices }}</legend>
            <div class="sh-grid">
              <label class="field"><span>{{ w.adjust }}</span>
                <input class="input" type="number" inputmode="numeric" step="1" [min]="min" [max]="max" [value]="adjust()" (input)="adjust.set($any($event.target).value)" data-testid="sh-adjust" />
                <span class="hint">{{ w.adjustHint }}</span>
              </label>
              <label class="field"><span>{{ w.round }}</span>
                <select class="input" [value]="round()" (change)="round.set($any($event.target).value)" data-testid="sh-round">
                  @for (r of rounding; track r[0]) { <option [value]="r[0]" [selected]="round() === r[0]">{{ r[1] }}</option> }
                </select>
              </label>
            </div>
            <span class="hint" data-testid="sh-example">{{ example() }}</span>
          </fieldset>
          @if ((h.types ?? []).length) {
            <fieldset class="sh-choice">
              <legend>{{ w.types }}</legend>
              <span class="hint">{{ w.typesHint }}</span>
              <div class="sh-types">
                @for (t of h.types; track t.type) {
                  <label class="sh-type"><b>{{ t.type }} ({{ t.count }})</b>
                    <select class="input" [value]="mapOf(t.type)" (change)="setMap(t.type, $any($event.target).value)" [attr.data-testid]="'sh-type-' + $index">
                      <option value="" [selected]="!mapOf(t.type)">{{ w.typeDefault }}</option>
                      @for (g of kinds; track g.category) {
                        <optgroup [label]="g.name">
                          @for (k of g.kinds; track k.value) { <option [value]="k.value" [selected]="mapOf(t.type) === k.value">{{ k.name }}</option> }
                        </optgroup>
                      }
                    </select>
                  </label>
                }
              </div>
            </fieldset>
          }
          <div class="sh-row">
            <button class="btn btn-dark" [disabled]="busy()" data-testid="sh-save">{{ busy() === 'settings' ? w.saving : w.save }}</button>
            @if (setError(); as e) { <span class="errmsg" role="alert" data-testid="sh-set-error">{{ e }}</span> }
            @if (setSaved()) { <span class="notice ok" role="status" style="margin:0" data-testid="sh-set-saved">{{ w.saved }}</span> }
          </div>
        </form>

        <div class="admin-card sh-card" role="region" aria-labelledby="sh-items-h" data-testid="sh-items">
          <h3 id="sh-items-h">{{ w.productsTitle }}</h3>
          <div class="sh-tabs" role="group" [attr.aria-label]="w.productsTitle">
            @for (t of w.shows; track t[0]) {
              <button type="button" [attr.aria-pressed]="show() === t[0]" (click)="pickShow(t[0])" [attr.data-testid]="'sh-show-' + t[0]">{{ t[1] }}{{ countOf(t[0]) }}</button>
            }
          </div>
          <form (submit)="find($event)" class="sh-row" role="search">
            <label class="field" style="flex:1 1 260px;max-width:420px"><span>{{ w.find }}</span>
              <input class="input" type="search" autocomplete="off" maxlength="100" [value]="text()" (input)="text.set($any($event.target).value)" data-testid="sh-find" />
              <span class="hint">{{ w.findHint }}</span>
            </label>
          </form>
          @if (!items()) {
            <p class="muted" style="margin:0">{{ w.loading }}</p>
          } @else {
            @let p = items()!;
            @if (!p.items.length) { <p class="muted" style="margin:0" data-testid="sh-none">{{ p.counts.all ? w.none : w.noneYet }}</p> }
            @if (picked().length) {
              <div class="sh-row" data-testid="sh-bulk">
                <span style="font-weight:700">{{ w.picked(picked().length) }}</span>
                <button type="button" class="btn btn-dark sh-small" [disabled]="busy()" (click)="listMany(true)" data-testid="sh-list-many">{{ w.listMany }}</button>
                <button type="button" class="btn btn-soft sh-small" [disabled]="busy()" (click)="listMany(false)" data-testid="sh-unlist-many">{{ w.unlistMany }}</button>
              </div>
            }
            <ul class="sh-list">
              @for (i of p.items; track i.id) {
                <li class="sh-item" [attr.data-testid]="'sh-item-' + i.id">
                  <input type="checkbox" [checked]="picked().includes(i.id)" (change)="pick(i.id, $any($event.target).checked)" [attr.aria-label]="w.pick(i.title_here)"
                    [attr.data-testid]="'sh-pick-' + i.id" />
                  @if (i.photo) { <img [src]="i.photo" alt="" width="64" height="48" loading="lazy" referrerpolicy="no-referrer" /> } @else { <span class="sh-thumb" aria-hidden="true"></span> }
                  <div class="sh-what">
                    <b>{{ i.title_here }}</b>
                    <span class="muted" [attr.data-testid]="'sh-state-' + i.id">{{ states[i.state] }}</span>
                    <span class="hint">{{ priceLine(i) }} · {{ w.stock(i.stock, i.tracked) }}@if (i.sku) { · {{ i.sku }} }</span>
                    @if (i.problem) { <span class="hint sh-bad" [attr.data-testid]="'sh-problem-' + i.id">{{ i.problem }}</span> }
                  </div>
                  <div class="sh-acts">
                    @if (i.lot && i.lot_status === 'live') { <a class="btn btn-soft sh-small" [routerLink]="['/lot', i.lot]" [attr.data-testid]="'sh-view-' + i.id">{{ w.view }}</a> }
                    <button type="button" class="btn sh-small" [class.btn-dark]="!i.listed" [class.btn-soft]="i.listed" [disabled]="busy()" (click)="setListed(i, !i.listed)"
                      [attr.data-testid]="'sh-listed-' + i.id">{{ i.listed ? w.unlist : w.list }}</button>
                    <button type="button" class="btn btn-soft sh-small" (click)="edit(i)" [attr.aria-expanded]="editing() === i.id" [attr.data-testid]="'sh-change-' + i.id">{{ w.change }}</button>
                  </div>
                  @if (editing() === i.id) {
                    <form class="sh-edit" (submit)="saveItem($event, i)" novalidate [attr.data-testid]="'sh-edit-' + i.id">
                      <b>{{ w.changeTitle }}</b>
                      <label class="field"><span>{{ w.titleHere }}</span>
                        <input class="input" maxlength="80" [placeholder]="i.title" [value]="eTitle()" (input)="eTitle.set($any($event.target).value)" data-testid="sh-e-title" />
                        <span class="hint">{{ w.titleHint }}</span></label>
                      <label class="field"><span>{{ w.bodyHere }}</span>
                        <textarea class="input" maxlength="6000" [placeholder]="i.body ?? ''" [value]="eBody()" (input)="eBody.set($any($event.target).value)" data-testid="sh-e-body"></textarea>
                        <span class="hint">{{ w.bodyHint }}</span></label>
                      <div class="sh-grid">
                        <label class="field"><span>{{ w.priceHere }}</span>
                          <input class="input" type="number" inputmode="numeric" min="1" step="1" [placeholder]="i.price_here ?? ''" [value]="ePrice()" (input)="ePrice.set($any($event.target).value)" data-testid="sh-e-price" />
                          <span class="hint">{{ w.priceHint }}</span></label>
                        <label class="field"><span>{{ w.categoryHere }}</span>
                          <select class="input" [value]="eKind()" (change)="eKind.set($any($event.target).value)" data-testid="sh-e-kind">
                            <option value="" [selected]="!eKind()">{{ w.categoryDefault }}</option>
                            @for (g of kinds; track g.category) {
                              <optgroup [label]="g.name">
                                @for (k of g.kinds; track k.value) { <option [value]="k.value" [selected]="eKind() === k.value">{{ k.name }}</option> }
                              </optgroup>
                            }
                          </select></label>
                      </div>
                      <div class="sh-row">
                        <button class="btn btn-dark sh-small" [disabled]="busy()" data-testid="sh-e-save">{{ busy() === 'item' ? w.saving : w.saveItem }}</button>
                        <button type="button" class="btn btn-soft sh-small" (click)="editing.set(null)">{{ w.close }}</button>
                        @if (i.url) { <a class="blue" [href]="i.url" target="_blank" rel="noopener noreferrer nofollow" style="font-weight:700">{{ w.inShop }} ›</a> }
                        @if (itemError(); as e) { <span class="errmsg" role="alert" data-testid="sh-e-error">{{ e }}</span> }
                      </div>
                    </form>
                  }
                </li>
              }
            </ul>
            @if (pages() > 1) {
              <div class="sh-row" data-testid="sh-pages">
                <button type="button" class="btn btn-soft sh-small" [disabled]="p.page <= 1" (click)="go(p.page - 1)">{{ w.prev }}</button>
                <span>{{ w.page(p.page, pages()) }}</span>
                <button type="button" class="btn btn-soft sh-small" [disabled]="p.page >= pages()" (click)="go(p.page + 1)">{{ w.next }}</button>
              </div>
            }
            @if (listError(); as e) { <span class="errmsg" role="alert" data-testid="sh-list-error">{{ e }}</span> }
          }
        </div>

        <div class="admin-card sh-card" role="region" aria-labelledby="sh-orders-h" data-testid="sh-orders">
          <h3 id="sh-orders-h">{{ w.ordersTitle }}</h3>
          <p class="hint" style="margin:0">{{ w.ordersLede }}</p>
          @if (!(h.orders ?? []).length) { <p class="muted" style="margin:0">{{ w.noOrders }}</p> }
          <ul class="sh-list">
            @for (o of h.orders ?? []; track o.id) {
              <li class="sh-item" [attr.data-testid]="'sh-order-' + o.id">
                <div class="sh-what">
                  <b>{{ w.orderLine(o.quantity, o.title, o.ref) }}</b>
                  <span [class.sh-bad]="o.status === 'failed'">{{ orderStatus(o) }}</span>
                  @if (o.problem && o.status !== 'sent' && o.status !== 'cancelled') { <span class="hint">{{ o.problem }}</span> }
                </div>
              </li>
            }
          </ul>
        </div>
        <p class="hint" style="margin:0">{{ w.ownListings }}</p>
      } @else {
        @if (l && l.status === 'off') {
          <div class="admin-card sh-card" data-testid="sh-off">
            <h3>{{ w.connectedTitle(l.name || l.shop) }}</h3>
            <p style="margin:0">{{ l.off_at ? w.offOn(day(l.off_at)) : '' }} {{ offWhy(l) }}</p>
            @if (l.platform === 'woocommerce') { <p class="hint" style="margin:0">{{ w.wooKeys }}</p> }
          </div>
        }
        @if (l && l.status === 'checking') {
          <p class="notice" role="status" style="margin:0" data-testid="sh-checking">{{ w.checking }}</p>
        } @else if (l && l.status === 'connecting' && !again()) {
          <div class="admin-card sh-card" data-testid="sh-connecting">
            <p style="margin:0">{{ w.connecting(l.name || l.shop) }}</p>
            <div><button type="button" class="btn btn-soft sh-small" (click)="again.set(true)" data-testid="sh-again">{{ w.startAgain }}</button></div>
          </div>
        } @else if (!canConnect()) {
          <p class="notice" style="margin:0" data-testid="sh-settings-only">{{ w.settingsOnly }}</p>
        } @else {
          <form class="admin-card sh-card" (submit)="connect($event)" novalidate role="region" aria-labelledby="sh-connect-h" data-testid="sh-connect">
            <h3 id="sh-connect-h">{{ w.connectTitle }}</h3>
            <p class="muted" style="margin:0">{{ w.connectLede }}</p>
            <fieldset class="sh-choice">
              <legend>{{ w.platform }}</legend>
              @for (p of platforms; track p.key) {
                <label class="sh-radio">
                  <input type="radio" name="sh-platform" [value]="p.key" [checked]="kind() === p.key" [disabled]="p.key === 'shopify' && !h.ready.shopify"
                    (change)="kind.set(p.key)" [attr.data-testid]="'sh-platform-' + p.key" />
                  <span><b>{{ p.name }}</b>@if (p.key === 'shopify' && !h.ready.shopify) { <span class="hint">{{ w.shopifyOff }}</span> }</span>
                </label>
              }
            </fieldset>
            <label class="field" style="max-width:460px"><span>{{ platformOf().address }}</span>
              <input class="input" autocomplete="url" maxlength="200" [placeholder]="platformOf().example" [value]="address()" (input)="address.set($any($event.target).value)" data-testid="sh-address" />
              <span class="hint">{{ platformOf().hint }}</span>
            </label>
            <p class="hint" style="margin:0">{{ w.needs }}</p>
            <label class="sh-tick"><input type="checkbox" [checked]="agree()" (change)="agree.set($any($event.target).checked)" data-testid="sh-agree" />
              <span>{{ w.agree }} <a class="blue" routerLink="/seller-agreement" fragment="s-store" style="font-weight:700">{{ w.agreeLink }} ›</a></span></label>
            <div><button class="btn btn-dark" [disabled]="busy()" data-testid="sh-connect-go">{{ busy() === 'connect' ? w.going : w.connect }}</button></div>
            @if (error(); as e) { <span class="errmsg" role="alert" data-testid="sh-error">{{ e }}</span> }
          </form>
        }
      }
    }
  `,
})
export class DealerShopPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  readonly w = SHOP_PAGE;
  readonly platforms = SHOP_PLATFORMS;
  readonly rounding = SHOP_ROUNDING;
  readonly states = SHOP_STATES;
  readonly kinds = KINDS;
  readonly cantLink = SHOP_CANT_LINK;
  readonly min = -50;
  readonly max = 100;
  readonly home = signal<ShopHome | null>(null);
  readonly items = signal<ShopItems | null>(null);
  readonly failed = signal(false);
  readonly busy = signal<'connect' | 'check' | 'disconnect' | 'settings' | 'item' | 'list' | null>(null);
  readonly error = signal<string | null>(null);
  readonly said = signal<string | null>(null);
  readonly back = signal<string | null>(null);
  readonly backOk = signal(false);
  readonly asking = signal(false);
  readonly again = signal(false);
  // connecting
  readonly kind = signal<ShopPlatform>('shopify');
  readonly address = signal('');
  readonly agree = signal(false);
  // the settings as they stand on the page
  readonly kindOf = signal('');
  readonly condition = signal<'new' | 'used'>('new');
  readonly template = signal('');
  readonly auto = signal(false);
  readonly adjust = signal<string>('0');
  readonly round = signal<'nearest' | 'up' | 'down'>('nearest');
  readonly map = signal<Record<string, string>>({});
  readonly setError = signal<string | null>(null);
  readonly setSaved = signal(false);
  // the products
  readonly show = signal('all');
  readonly text = signal('');
  readonly page = signal(1);
  readonly picked = signal<number[]>([]);
  readonly listError = signal<string | null>(null);
  readonly editing = signal<number | null>(null);
  readonly eTitle = signal('');
  readonly eBody = signal('');
  readonly ePrice = signal('');
  readonly eKind = signal('');
  readonly itemError = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly canConnect = computed(() => !!this.home()?.access.rights.includes('settings'));
  readonly platformOf = computed(() => SHOP_PLATFORMS.find((p) => p.key === this.kind()) ?? SHOP_PLATFORMS[0]);
  readonly pages = computed(() => { const p = this.items(); return p ? Math.max(1, Math.ceil(p.total / p.per)) : 1; });
  readonly example = computed(() => {
    const a = Number(this.adjust());
    const to = shopPrice(59.95, this.round(), Number.isInteger(a) ? a : 0);
    return this.w.example(money(59.95, true), to == null ? '' : money(to));
  });

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const how = q.get('back');
    if (how) {
      const key = how === 'woocommerce' && q.get('success') === '0' ? 'declined' : how;
      this.back.set(this.w.back[key] ?? null);
      this.backOk.set(key === 'connected' || key === 'woocommerce');
    }
    // opened from Shopify (our app's own page there sends its shop's address): its shop, ready to connect
    const fromShopify = shopDomain(q.get('shop'));
    if (fromShopify) { this.kind.set('shopify'); this.address.set(fromShopify); }
    inject(DestroyRef).onDestroy(() => { if (this.timer) clearTimeout(this.timer); });
    afterNextRender(() => void this.load());
  }

  platform(p: string): string { return platformName(p); }

  day(at: string): string { return teamDay(at); }

  when(at: string): string {
    const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
    return mins < 1 ? 'just now' : mins < 60 ? `${mins} minute${mins === 1 ? '' : 's'} ago` : `on ${teamDay(at)}`;
  }

  heldLine(held: string): string { return SHOP_HELD[held] ?? ''; }

  cantLine(cant: string): string { return SHOP_CANT[cant] ?? ''; }

  offWhy(l: ShopLink): string { return (l.off_why && this.w.offWhy[l.off_why]) || ''; }

  priceLine(i: ShopItem): string {
    return this.w.priceLine(i.price == null ? '—' : moneyAuto(Number(i.price)), i.price_here == null ? null : money(i.price_here));
  }

  countOf(show: string): string {
    const c = this.items()?.counts;
    if (!c) return '';
    const n = show === 'all' ? c.all : show === 'listed' ? c.listed : show === 'off' ? c.off : show === 'problems' ? c.problems : c.out;
    return ` (${n.toLocaleString('en-AU')})`;
  }

  orderStatus(o: ShopOrder): string {
    const s = this.w.orderStatus[o.status] ?? o.status;
    return o.number && o.status === 'sent' ? `${s}: ${this.w.orderNumber(o.number)}` : s;
  }

  mapOf(type: string): string { return this.map()[type] ?? ''; }

  setMap(type: string, value: string): void {
    this.map.update((m) => { const n = { ...m }; if (value) n[type] = value; else delete n[type]; return n; });
    this.setSaved.set(false);
  }

  private fill(h: ShopHome): void {
    this.home.set(h);
    const s: ShopSettings = h.link?.settings ?? {};
    this.kindOf.set(s.category && s.kind ? `${s.category}:${s.kind}` : '');
    this.condition.set(s.condition === 'used' ? 'used' : 'new');
    this.template.set(s.template != null ? String(s.template) : '');
    this.auto.set(!!s.auto);
    this.adjust.set(String(s.adjust ?? 0));
    this.round.set(s.round ?? 'nearest');
    this.map.set(Object.fromEntries(Object.entries(s.map ?? {}).map(([k, v]) => [k, `${v.category}:${v.kind}`])));
    if (h.link?.platform && h.link.status !== 'on') this.kind.set(h.link.platform);
    this.poll(h);
  }

  /** While the shop's keys are checked or its products read, the page asks again every few seconds. */
  private poll(h: ShopHome): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const l = h.link;
    if (l && (l.status === 'checking' || (l.status === 'on' && (l.reading || !l.synced_at)))) {
      this.timer = setTimeout(() => void this.load(true), 5000);
    }
  }

  async load(quiet = false): Promise<void> {
    if (!quiet) this.failed.set(false);
    try {
      const h = await firstValueFrom(this.api.get<ShopHome>('/api/dealer/shop'));
      this.fill(h);
      if (h.link?.status === 'on') await this.loadItems();
    } catch {
      if (!quiet) this.failed.set(true);
    }
  }

  async loadItems(): Promise<void> {
    try {
      const q = new URLSearchParams({ show: this.show(), page: String(this.page()) });
      if (this.text().trim()) q.set('q', this.text().trim());
      this.items.set(await firstValueFrom(this.api.get<ShopItems>(`/api/dealer/shop/products?${q}`)));
      this.picked.update((p) => p.filter((id) => this.items()!.items.some((i) => i.id === id)));
    } catch (x) {
      this.listError.set(errorText(x));
    }
  }

  pickShow(show: string): void {
    this.show.set(show);
    this.page.set(1);
    this.picked.set([]);
    void this.loadItems();
  }

  find(e: Event): void {
    e.preventDefault();
    this.page.set(1);
    void this.loadItems();
  }

  go(page: number): void {
    this.page.set(page);
    void this.loadItems();
  }

  pick(id: number, on: boolean): void {
    this.picked.update((p) => (on ? [...p.filter((x) => x !== id), id] : p.filter((x) => x !== id)));
  }

  /** The browser on to the shop's own page, to approve Tyrebiter. */
  leave(url: string): void { location.href = url; }

  async connect(e: Event): Promise<void> {
    e.preventDefault();
    this.error.set(null);
    const typed = this.address().trim();
    const ok = this.kind() === 'shopify' ? shopDomain(typed) : wooAddress(typed);
    if (!ok) { this.error.set(this.kind() === 'shopify' ? SHOP_SAID.badShopify : SHOP_SAID.badWoo); return; }
    if (!this.agree()) { this.error.set(SHOP_SAID.agree); return; }
    this.busy.set('connect');
    try {
      const a = await firstValueFrom(this.api.post<{ go: string }>('/api/dealer/shop', { op: 'connect', platform: this.kind(), shop: typed, agree: true, version: this.home()?.version }));
      this.leave(a.go);
    } catch (x) {
      this.error.set(errorText(x));
      this.busy.set(null);
    }
  }

  async checkNow(): Promise<void> {
    this.busy.set('check');
    this.error.set(null);
    this.said.set(null);
    try {
      await firstValueFrom(this.api.post('/api/dealer/shop', { op: 'check' }));
      this.said.set(this.w.checkSoon);
      await this.load(true);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(null);
    }
  }

  async disconnect(): Promise<void> {
    this.busy.set('disconnect');
    this.error.set(null);
    try {
      await firstValueFrom(this.api.post('/api/dealer/shop', { op: 'disconnect' }));
      this.asking.set(false);
      this.back.set(this.w.disconnected);
      this.backOk.set(true);
      this.items.set(null);
      await this.load(true);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.busy.set(null);
    }
  }

  async saveSettings(e: Event): Promise<void> {
    e.preventDefault();
    this.setError.set(null);
    this.setSaved.set(false);
    const [category, kind] = this.kindOf().split(':');
    const adjust = Number(this.adjust());
    if (!category || !kind) { this.setError.set(this.w.chooseKindError); return; }
    if (!Number.isInteger(adjust) || adjust < this.min || adjust > this.max) { this.setError.set(this.w.adjustHint); return; }
    const map = Object.fromEntries(Object.entries(this.map()).map(([t, v]) => { const [c, k] = v.split(':'); return [t, { category: c, kind: k }]; }));
    this.busy.set('settings');
    try {
      await firstValueFrom(this.api.post('/api/dealer/shop', {
        op: 'settings',
        settings: { category, kind, condition: this.condition(), template: this.template() ? Number(this.template()) : null, auto: this.auto(), round: this.round(), adjust, map },
      }));
      this.setSaved.set(true);
      await this.load(true);
    } catch (x) {
      this.setError.set(errorText(x));
    } finally {
      this.busy.set(null);
    }
  }

  async setListed(i: ShopItem, listed: boolean): Promise<void> {
    this.busy.set('list');
    this.listError.set(null);
    try {
      await firstValueFrom(this.api.post('/api/dealer/shop', { op: 'item', id: i.id, listed }));
      await this.loadItems();
    } catch (x) {
      this.listError.set(errorText(x));
    } finally {
      this.busy.set(null);
    }
  }

  async listMany(listed: boolean): Promise<void> {
    this.busy.set('list');
    this.listError.set(null);
    try {
      await firstValueFrom(this.api.post('/api/dealer/shop', { op: 'items', ids: this.picked(), listed }));
      this.picked.set([]);
      await this.loadItems();
    } catch (x) {
      this.listError.set(errorText(x));
    } finally {
      this.busy.set(null);
    }
  }

  edit(i: ShopItem): void {
    if (this.editing() === i.id) { this.editing.set(null); return; }
    this.editing.set(i.id);
    this.eTitle.set(i.my_title ?? '');
    this.eBody.set(i.my_body ?? '');
    this.ePrice.set(i.my_price != null ? String(i.my_price) : '');
    this.eKind.set(i.my_category && i.my_kind ? `${i.my_category}:${i.my_kind}` : '');
    this.itemError.set(null);
  }

  async saveItem(e: Event, i: ShopItem): Promise<void> {
    e.preventDefault();
    this.itemError.set(null);
    const title = this.eTitle().trim();
    const body = this.eBody().trim();
    const price = this.ePrice().trim();
    if (title && (title.length < 5 || title.length > 80)) { this.itemError.set(this.w.titleHint); return; }
    if (body && (body.length < 20 || body.length > 6000)) { this.itemError.set(this.w.bodyHint); return; }
    if (price && !/^[1-9][0-9]{0,6}$/.test(price)) { this.itemError.set(this.w.priceHint); return; }
    const [category, kind] = this.eKind() ? this.eKind().split(':') : ['', ''];
    this.busy.set('item');
    try {
      await firstValueFrom(this.api.post('/api/dealer/shop', {
        op: 'item', id: i.id, title: title || null, body: body || null, price: price ? Number(price) : null, category, kind: kind || null,
      }));
      this.editing.set(null);
      await this.loadItems();
    } catch (x) {
      this.itemError.set(errorText(x));
    } finally {
      this.busy.set(null);
    }
  }
}
