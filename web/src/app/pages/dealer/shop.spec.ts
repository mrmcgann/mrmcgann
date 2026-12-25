import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError, type Observable } from 'rxjs';
import { SHOP_CANT, SHOP_HELD, SHOP_PAGE, SHOP_SAID, SHOP_STATES, type ShopHome, type ShopItems, type ShopLink } from '@/lib/shopWords';
import { Api } from '../../core/api';
import { DealerShopPage } from './shop';

const wait = () => new Promise((r) => setTimeout(r, 0));

const link: ShopLink = {
  id: 7, platform: 'shopify', shop: 'pia-parts.myshopify.com', name: 'Pia Parts', currency: 'AUD', status: 'on',
  settings: { category: 'car-parts', kind: 'engine', condition: 'new', template: 3, auto: false, round: 'nearest', adjust: 0, map: { Audio: { category: 'car-stereos', kind: 'head-unit' } } },
  made_at: '2026-12-20T00:00:00Z', on_at: '2026-12-20T00:00:00Z', synced_at: new Date(Date.now() - 4 * 60000).toISOString(), read_at: '2026-12-25T00:00:00Z', reading: false,
  problem: null, failing_since: null, sync: { held: null, cant: null, added: 2, changed: 1, down: 0 }, off_at: null, off_why: null, off_note: null, made_by: { name: 'Pia Parts' },
};
const home: ShopHome = {
  access: { role: 'owner', rights: ['reports', 'leads', 'stock', 'spins', 'settings', 'team', 'store'] }, link,
  counts: { all: 3, listed: 2, on: 2, off: 1, problems: 1, out: 0 }, types: [{ type: 'Audio', count: 1 }, { type: 'Brakes', count: 2 }],
  orders: [{ id: 1, status: 'sent', quantity: 1, number: '#1001', problem: null, made_at: '2026-12-25T00:00:00Z', sent_at: '2026-12-25T00:01:00Z', cancelled_at: null, ref: 'TB-12', title: 'Brake pads – Front', lot: 44 },
    { id: 2, status: 'failed', quantity: 2, number: null, problem: 'Variant not found', made_at: '2026-12-25T00:00:00Z', sent_at: null, cancelled_at: null, ref: 'TB-13', title: 'Brake pads – Rear', lot: 45 }],
  templates: [{ id: 3, name: 'Courier parcel' }], ready: { shopify: true, woocommerce: true }, version: '2026-12-25',
};
const items: ShopItems = {
  total: 3, page: 1, per: 50, counts: home.counts!, items: [
    { id: 11, title: 'Brake pads', options: 'Front', sku: 'SKU-1011', price: 59.95, stock: 5, tracked: true, active: true, listed: true, photo: null, url: 'https://piaparts.example/products/101',
      type: 'Brakes', body: 'Genuine part.', my_title: null, my_body: null, my_price: null, my_category: null, my_kind: null, title_here: 'Brake pads – Front', price_here: 60,
      category_here: 'car-parts', kind_here: 'engine', state: 'on', problem: null, lot: 44, lot_status: 'live', sold: 0 },
    { id: 12, title: 'Seat covers', options: null, sku: null, price: 79, stock: 0, tracked: false, active: true, listed: true, photo: null, url: null,
      type: 'Interior', body: null, my_title: null, my_body: null, my_price: null, my_category: null, my_kind: null, title_here: 'Seat covers', price_here: 79,
      category_here: 'car-parts', kind_here: 'engine', state: 'untracked', problem: null, lot: null, lot_status: null, sold: null },
    { id: 13, title: 'Head unit', options: null, sku: null, price: 289, stock: 2, tracked: true, active: true, listed: false, photo: null, url: null,
      type: 'Audio', body: 'Short', my_title: null, my_body: null, my_price: null, my_category: null, my_kind: null, title_here: 'Head unit', price_here: 289,
      category_here: 'car-stereos', kind_here: 'head-unit', state: 'off', problem: 'Write a description of at least 20 characters.', lot: null, lot_status: null, sold: null },
  ],
};

function open(get: (url: string) => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = () => of({})) {
  const sent: Record<string, unknown>[] = [];
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Api, useValue: { get: (url: string) => { asked.push(url); return get(url); }, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(DealerShopPage);
  const left: string[] = [];
  fixture.componentInstance.leave = (url: string) => { left.push(url); };
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  const type = (id: string, value: string) => { const i = q(id) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  return { el, q, sent, asked, left, settle, type, fixture };
}

describe('your online shop', () => {
  it('connects a shop: checked here first, the seller terms agreed, then on to the shop to approve Tyrebiter', async () => {
    const none: ShopHome = { ...home, link: null, counts: null, types: null, orders: null };
    const { q, sent, left, settle, type, fixture } = open(() => of(none), () => of({ go: 'https://pia-parts.myshopify.com/admin/oauth/authorize?client_id=x' }));
    await settle();
    expect(q('sh-connect')!.textContent).toContain(SHOP_PAGE.connectTitle);
    expect(q('sh-connect')!.textContent).toContain(SHOP_PAGE.needs);
    type('sh-address', 'not a shop!');
    (q('sh-connect-go') as HTMLButtonElement).click();
    await settle();
    expect(q('sh-error')!.textContent).toBe(SHOP_SAID.badShopify);
    type('sh-address', 'pia-parts');
    (q('sh-connect-go') as HTMLButtonElement).click();
    await settle();
    expect(q('sh-error')!.textContent).toBe(SHOP_SAID.agree);
    expect(sent.length).toBe(0);
    (q('sh-agree') as HTMLInputElement).click();
    fixture.detectChanges();
    (q('sh-connect-go') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'connect', platform: 'shopify', shop: 'pia-parts', agree: true, version: '2026-12-25' });
    expect(left).toEqual(['https://pia-parts.myshopify.com/admin/oauth/authorize?client_id=x']);
  });

  it('offers WooCommerce alone when Shopify isn\'t set up, and only its owner and managers connect', async () => {
    const off: ShopHome = { ...home, link: null, counts: null, types: null, orders: null, ready: { shopify: false, woocommerce: true } };
    const a = open(() => of(off));
    await a.settle();
    expect((a.q('sh-platform-shopify') as HTMLInputElement).disabled).toBe(true);
    expect(a.q('sh-connect')!.textContent).toContain(SHOP_PAGE.shopifyOff);
    TestBed.resetTestingModule();
    const stock: ShopHome = { ...off, access: { role: 'stock', rights: ['reports', 'stock', 'spins'] } };
    const b = open(() => of(stock));
    await b.settle();
    expect(b.q('sh-connect')).toBeNull();
    expect(b.q('sh-settings-only')!.textContent).toBe(SHOP_PAGE.settingsOnly);
  });

  it('shows where it\'s up to, its settings, its products and the sales sent to it; lists, changes and takes them off', async () => {
    const { q, sent, asked, settle, type, fixture } = open((url) => of(url.startsWith('/api/dealer/shop/products') ? items : home), () => of({}));
    await settle();
    expect(q('sh-on')!.textContent).toContain(SHOP_PAGE.connectedTitle('Pia Parts'));
    expect(q('sh-on')!.textContent).toContain('Shopify · pia-parts.myshopify.com');
    expect(q('sh-since')!.textContent).toContain('Last checked 4 minutes ago.');
    expect(q('sh-counts')!.textContent).toContain('3 products in your shop, 2 on Tyrebiter, 1 with a problem.');
    expect(q('sh-counts')!.textContent).toContain('Last time: 2 listed, 1 changed.');
    // its settings as they're kept
    expect((q('sh-kind') as HTMLSelectElement).value).toBe('car-parts:engine');
    expect((q('sh-template') as HTMLSelectElement).value).toBe('3');
    expect((q('sh-type-0') as HTMLSelectElement).value).toBe('car-stereos:head-unit');
    expect(q('sh-example')!.textContent).toBe(SHOP_PAGE.example('$59.95', '$60'));
    type('sh-adjust', '10');
    expect(q('sh-example')!.textContent).toBe(SHOP_PAGE.example('$59.95', '$66'));
    (q('sh-save') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'settings', settings: { category: 'car-parts', kind: 'engine', condition: 'new', template: 3, auto: false, round: 'nearest', adjust: 10,
      map: { Audio: { category: 'car-stereos', kind: 'head-unit' } } } });
    expect(q('sh-set-saved')!.textContent).toBe(SHOP_PAGE.saved);
    // its products, each where it's up to
    expect(asked).toContain('/api/dealer/shop/products?show=all&page=1');
    expect(q('sh-state-11')!.textContent).toBe(SHOP_STATES.on);
    expect(q('sh-item-11')!.textContent).toContain('$59.95 in your shop, $60 on Tyrebiter');
    expect(q('sh-view-11')!.getAttribute('href')).toBe('/lot/44');
    expect(q('sh-state-12')!.textContent).toBe(SHOP_STATES.untracked);
    expect(q('sh-item-12')!.textContent).toContain('Stock not counted');
    expect(q('sh-problem-13')!.textContent).toBe('Write a description of at least 20 characters.');
    (q('sh-listed-13') as HTMLButtonElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'item', id: 13, listed: true });
    // its own words for Tyrebiter, checked here first
    (q('sh-change-13') as HTMLButtonElement).click();
    fixture.detectChanges();
    type('sh-e-body', 'Too short');
    (q('sh-e-save') as HTMLButtonElement).click();
    await settle();
    expect(q('sh-e-error')!.textContent).toBe(SHOP_PAGE.bodyHint);
    type('sh-e-body', 'Pioneer head unit with Apple CarPlay, brand new in its box.');
    type('sh-e-price', '279');
    (q('sh-e-save') as HTMLButtonElement).click();
    await settle();
    expect(sent[2]).toEqual({ op: 'item', id: 13, title: null, body: 'Pioneer head unit with Apple CarPlay, brand new in its box.', price: 279, category: '', kind: null });
    // many at once
    (q('sh-pick-11') as HTMLInputElement).click();
    (q('sh-pick-12') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(q('sh-bulk')!.textContent).toContain(SHOP_PAGE.picked(2));
    (q('sh-unlist-many') as HTMLButtonElement).click();
    await settle();
    expect(sent[3]).toEqual({ op: 'items', ids: [11, 12], listed: false });
    // a tab asks for its own
    (q('sh-show-problems') as HTMLButtonElement).click();
    await settle();
    expect(asked).toContain('/api/dealer/shop/products?show=problems&page=1');
    // the sales sent to the shop
    expect(q('sh-order-1')!.textContent).toContain('1 × Brake pads – Front (TB-12)');
    expect(q('sh-order-1')!.textContent).toContain('In your shop: Order #1001');
    expect(q('sh-order-2')!.textContent).toContain(SHOP_PAGE.orderStatus['failed']);
    expect(q('sh-order-2')!.textContent).toContain('Variant not found');
  });

  it('says what holds its listings back, and disconnects it only once asked on the page', async () => {
    const held: ShopHome = { ...home, link: { ...link, sync: { held: 'template', cant: 'acks' }, problem: 'it didn\'t answer.' } };
    const after: ShopHome = { ...home, link: { ...link, status: 'off', off_at: '2026-12-25T01:00:00Z', off_why: 'owner' }, counts: null };
    let gone = false;
    const { q, sent, settle } = open((url) => of(url.startsWith('/api/dealer/shop/products') ? items : gone ? after : held), (b) => { if (b['op'] === 'disconnect') gone = true; return of({}); });
    await settle();
    expect(q('sh-held')!.textContent).toBe(SHOP_HELD['template']);
    expect(q('sh-cant')!.textContent).toContain(SHOP_CANT['acks']);
    expect(q('sh-cant')!.querySelector('a')!.getAttribute('href')).toBe('/dealer/upload');
    expect(q('sh-problem')!.textContent).toBe(SHOP_PAGE.problem('it didn\'t answer.'));
    (q('sh-disconnect') as HTMLButtonElement).click();
    await settle();
    expect(q('sh-disconnect-ask')!.textContent).toContain(SHOP_PAGE.disconnectAsk);
    expect(sent.length).toBe(0);
    (q('sh-disconnect-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent[0]).toEqual({ op: 'disconnect' });
    expect(q('sh-back')!.textContent).toBe(SHOP_PAGE.disconnected);
    expect(q('sh-off')!.textContent).toContain(SHOP_PAGE.offWhy['owner']);
    expect(q('sh-connect')).not.toBeNull();
  });

  it('says how it went when the shop sends the business back, and when it can\'t load', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'dealer/shop', component: DealerShopPage }]),
        { provide: Api, useValue: { get: () => of({ ...home, link: null, counts: null, types: null, orders: null }), post: () => of({}) } }],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dealer/shop?back=connected', DealerShopPage);
    harness.detectChanges();
    expect((harness.routeNativeElement as HTMLElement).querySelector('[data-testid="sh-back"]')!.textContent).toBe(SHOP_PAGE.back['connected']);
    TestBed.resetTestingModule();
    const failed = open(() => throwError(() => new HttpErrorResponse({ status: 500 })));
    await failed.settle();
    expect(failed.q('sh-failed')!.textContent).toContain(SHOP_PAGE.failed);
  });

  it('opened from Shopify (our app\'s page there sends its shop\'s address): that shop, ready to connect', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'dealer/shop', component: DealerShopPage }]),
        { provide: Api, useValue: { get: () => of({ ...home, link: null, counts: null, types: null, orders: null }), post: () => of({}) } }],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dealer/shop?shop=pia-parts.myshopify.com&hmac=x&timestamp=1', DealerShopPage);
    for (let i = 0; i < 3; i++) { await wait(); harness.detectChanges(); }
    const el = harness.routeNativeElement as HTMLElement;
    expect((el.querySelector('[data-testid="sh-address"]') as HTMLInputElement).value).toBe('pia-parts.myshopify.com');
    expect((el.querySelector('[data-testid="sh-platform-shopify"]') as HTMLInputElement).checked).toBe(true);
  });
});
