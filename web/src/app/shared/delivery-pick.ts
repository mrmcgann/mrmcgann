import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { moneyAuto } from '@/lib/format';
import { DELIVERY_WORDS, SHIP_STATES, arriveLine, cleanShipTo, destOnly, reachProblem, shipToLine, shipToProblem, shipTotal, shippingCell, type CombineWith, type DeliveryChoice, type ShipTo } from '@/lib/shipping';

/** An address with nothing in it yet. */
export const BLANK_SHIP_TO: ShipTo = { name: '', line1: '', line2: '', suburb: '', state: '', postcode: '' };

/**
 * How the buyer will get it (migration 90; Trade Me asks as you buy): the listing's ways, from the API (pick-up, free
 * shipping, each of the seller's shipping costs with what it comes to for how many, or shipping the seller prices after
 * the sale), and the address to send it to unless it's picked up. Combined shipping (migration 92) can be chosen only with
 * another purchase from the seller on its way (`combine`, the member's own: my_lot_state() or sale_contacts()), and goes to
 * that purchase's address, so none is asked for. Only the seller sees the address. The choice is the parent's (a model),
 * and so is the address; the database checks both (delivery_choose(), ship_to_clean()).
 */
@Component({
  selector: 'tb-delivery-pick',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host{display:block}
    fieldset{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
    legend{font-weight:800;margin-bottom:6px;padding:0}
    .row{display:flex;align-items:center;gap:10px;padding:10px 12px;border:2px solid var(--line);border-radius:14px;cursor:pointer;background:var(--card, #FFFFFF)}
    .row.on{border-color:var(--ink)}
    .row.off{opacity:.6;cursor:default}
    .with{font-size:13px;color:var(--muted);margin:-2px 0 2px 12px}
    .row input{width:18px;height:18px;margin:0;flex-shrink:0}
    .row .l{flex:1;min-width:0}
    .row .c{font-weight:700;white-space:nowrap}
    .eta{display:block;font-size:13px;color:var(--muted)}
    .addr{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px}
    .addr .wide{grid-column:1/-1}
    .addr label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600;min-width:0}
    .addr input,.addr select{height:44px;border:2px solid var(--line);border-radius:12px;padding:0 10px;font-size:16px;background:var(--card, #FFFFFF);color:var(--ink);min-width:0}
  `,
  template: `
    <fieldset data-testid="delivery-pick">
      <legend>{{ w.title }}</legend>
      @for (c of choices(); track c.key) {
        @let off = c.kind === 'combine' && !combine();
        <label class="row" [class.on]="key() === c.key" [class.off]="off">
          <input type="radio" name="delivery" [value]="c.key" [checked]="key() === c.key" [disabled]="off" (change)="key.set(c.key)" [attr.data-testid]="'delivery-' + c.key" />
          <span class="l">{{ c.label }}@if (only(c); as o) { <small class="eta" [attr.data-testid]="'delivery-to-' + c.key">{{ o }}</small> }@if (eta(c); as e) { <small class="eta" [attr.data-testid]="'delivery-eta-' + c.key">{{ e }}</small> }</span>
          <span class="c">{{ cost(c) }}</span>
        </label>
        @if (c.kind === 'combine') { <span class="with" data-testid="delivery-combine-with">{{ withLine() }}</span> }
      }
      @if (needsAddress()) {
        <div class="addr" data-testid="delivery-address">
          <strong class="wide">{{ w.addressTitle }}</strong>
          <label class="wide">{{ w.name }}<input autocomplete="name" maxlength="80" [value]="address().name" (input)="put('name', $any($event.target).value)" data-testid="ship-name" /></label>
          <label class="wide">{{ w.line1 }}<input autocomplete="address-line1" maxlength="120" [value]="address().line1" (input)="put('line1', $any($event.target).value)" data-testid="ship-line1" /></label>
          <label class="wide">{{ w.line2 }}<input autocomplete="address-line2" maxlength="120" [value]="address().line2 ?? ''" (input)="put('line2', $any($event.target).value)" data-testid="ship-line2" /></label>
          <label class="wide">{{ w.suburb }}<input autocomplete="address-level2" maxlength="60" [value]="address().suburb" (input)="put('suburb', $any($event.target).value)" data-testid="ship-suburb" /></label>
          <label>{{ w.state }}
            <select (change)="put('state', $any($event.target).value)" data-testid="ship-state">
              <option value="" [selected]="!address().state"></option>
              @for (s of states; track s) { <option [value]="s" [selected]="address().state.toUpperCase() === s">{{ s }}</option> }
            </select>
          </label>
          <label>{{ w.postcode }}<input autocomplete="postal-code" inputmode="numeric" maxlength="4" [value]="address().postcode" (input)="put('postcode', $any($event.target).value)" data-testid="ship-postcode" /></label>
          <span class="hint wide" style="margin:0">{{ w.addressNote }}</span>
        </div>
      }
    </fieldset>
  `,
})
export class DeliveryPick {
  readonly choices = input.required<DeliveryChoice[]>();
  readonly quantity = input(1);
  readonly key = model<string | null>(null);
  readonly address = model<ShipTo>(BLANK_SHIP_TO);
  /** the member's other purchase from the seller combined shipping would go with (null: there's none) */
  readonly combine = input<CombineWith | null | undefined>(null);

  readonly w = DELIVERY_WORDS;
  readonly states = SHIP_STATES;
  readonly chosen = computed(() => this.choices().find((c) => c.key === this.key()) ?? null);
  /** a shipped choice's estimated delivery if it's paid now (migration 93: the seller's handling and delivery times) */
  eta(c: DeliveryChoice) { return arriveLine(c.arrive); }
  /** a shipping option for one state says so (migration 94: "Queensland only"); the address must be there */
  only(c: DeliveryChoice) { return c.kind === 'ship' ? destOnly(c.to) : null; }
  readonly needsAddress = computed(() => !!this.chosen() && this.chosen()!.kind !== 'pickup' && this.chosen()!.kind !== 'combine');
  readonly withLine = computed(() => { const w = this.combine(); return w ? DELIVERY_WORDS.combineWith(w.title, w.ref, shipToLine(w.ship_to)) : DELIVERY_WORDS.combineOnly; });

  cost(c: DeliveryChoice) { return c.kind === 'pickup' ? '' : shippingCell(c, shipTotal(c, this.quantity()), this.quantity()); }
  put(k: keyof ShipTo, v: string) { this.address.update((a) => ({ ...a, [k]: v })); }
}

/**
 * A buyer's choice as they buy (the parent's state for DeliveryPick): which way, the address, what's wrong (null when it
 * can go) and what's sent with Buy Now. One way only is chosen for them; the address they last used fills in.
 */
export class DeliveryDraft {
  readonly key = signal<string | null>(null);
  readonly address = signal<ShipTo>(BLANK_SHIP_TO);
  constructor(private readonly choices: () => DeliveryChoice[], private readonly combine: () => CombineWith | null | undefined = () => null) {}

  chosen(): DeliveryChoice | null { return this.choices().find((c) => c.key === this.key()) ?? null; }
  /** a fresh start each time Buy Now opens */
  start(last?: ShipTo | null) {
    const all = this.choices();
    this.key.set(all.length === 1 ? all[0].key : null);
    if (last && !this.address().line1) this.address.set({ ...BLANK_SHIP_TO, ...last });
  }
  problem(): string | null {
    if (!this.choices().length) return null;
    const c = this.chosen();
    if (!c) return DELIVERY_WORDS.chooseFirst;
    // combined shipping goes with the other purchase, to its address
    if (c.kind === 'combine') return this.combine() ? null : DELIVERY_WORDS.combineOnly;
    // and a shipping option for one state goes only to an address in it (migration 94)
    return c.kind === 'pickup' ? null : shipToProblem(this.address()) ?? reachProblem(c, this.address().state);
  }
  body(): { delivery?: string; shipTo?: ShipTo } {
    const c = this.chosen();
    return c ? { delivery: c.key, ...(c.kind === 'pickup' || c.kind === 'combine' ? {} : { shipTo: cleanShipTo(this.address()) }) } : {};
  }
}

/** Buy Now's totals with the shipping chosen: the price, the shipping, and the total to pay the seller. */
@Component({
  selector: 'tb-delivery-total',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @let c = choice();
    @if (c && c.kind !== 'pickup') {
      <div class="tot" style="font-weight:600"><span>{{ w.price }}</span><span>{{ money(price()) }}</span></div>
      <div class="tot" style="font-weight:600" data-testid="buy-shipping"><span>{{ w.shipping }}</span><span>{{ cell() }}</span></div>
    }
    <div class="tot" data-testid="buy-total"><span>{{ label() }}</span><span>{{ money(price() + (ship() ?? 0)) }}</span></div>
  `,
})
export class DeliveryTotal {
  readonly price = input.required<number>();
  readonly choice = input<DeliveryChoice | null>(null);
  readonly quantity = input(1);
  /** the words before the total when nothing's chosen ("You pay the seller") */
  readonly pay = input('');
  readonly w = DELIVERY_WORDS;
  readonly money = moneyAuto;
  readonly ship = computed(() => shipTotal(this.choice(), this.quantity()));
  readonly cell = computed(() => shippingCell(this.choice(), this.ship(), this.quantity()));
  readonly label = computed(() => (this.choice() ? DELIVERY_WORDS.total : this.pay() || DELIVERY_WORDS.total));
}
