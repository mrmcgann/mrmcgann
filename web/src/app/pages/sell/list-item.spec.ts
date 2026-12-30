import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { COURIER_PLACES, estimateChoices } from '@/lib/courier';
import { BLANK_LISTING, type ListingForm } from '@/lib/listItem';
import { CONDITION_ERRORS } from '@/lib/newOrUsed';
import type { ShippingTemplate } from '@/lib/shipTemplates';
import { VIDEO_WORDS, youtubeWatch } from '@/lib/listingVideo';
import { PRICE_STEP, PRICE_WAY_ERRORS } from '@/lib/priceWays';
import { Api } from '../../core/api';
import { fakeApi } from '../../../testing/fake-api';
import { Session, type Me } from '../../core/session';
import { ListItemPage } from './list-item';

const wait = () => new Promise((r) => setTimeout(r, 0));
const COURIER: ShippingTemplate = { id: 7, name: 'Courier parcel', pickup: 'allowed', ship_free: false, ship_arrange: false, ship_per: 'order', combine: 2, listings: 3,
  shipping: [{ label: 'Courier Australia-wide', cost: 15 }] };
const FORM: ListingForm = { ...BLANK_LISTING, category: 'car-parts', kind: 'engine', title: 'Bosch alternator 12V 90A', description: 'Tested and working. Fits a HiLux from 2005 to 2015.',
  condition: 'used', make: 'Toyota', model: 'HiLux', suburb: 'Eagle Farm', state: 'QLD', postcode: '4009', sale: 'buynow', buy_now: '100', quantity: '5',
  pickup: 'allowed', shipping: [{ label: 'Own courier', cost: 20 }], pay_methods: ['bank'] };
const ME = { user: { id: 'u1' }, profile: { first_name: 'Tia', last_name: 'Template', membership: 'personal', mobile: '0491570096' }, missing: [] } as unknown as Me;

async function open(shipTemplate: number | null = null, o: { step?: string; fresh?: boolean; me?: Me; form?: ListingForm; draft?: Record<string, unknown>; answer?: (path: string, body: Record<string, unknown>) => unknown;
  config?: Record<string, unknown>; templates?: ShippingTemplate[]; query?: Record<string, string>; out?: string[] } = {}) {
  const sent: Record<string, unknown>[] = [];
  const paths: string[] = [];
  const me = o.me ?? ME;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(o.query ?? { ...(o.fresh ? {} : { id: '501' }), step: o.step ?? 'delivery' }) } } },
      { provide: Session, useValue: { me: signal(me), member: async (back: string) => (o.out ? (o.out.push(back), null) : me), load: async () => me } },
      {
        provide: Api,
        useValue: fakeApi({
          get: (path: string) => of(path === '/api/seller/shipping-templates' ? { max: 20, templates: o.templates ?? [COURIER] } : path === '/api/app/config' ? o.config ?? {}
            : { id: 501, status: 'draft', form: o.form ?? FORM, photos: [], confirmed: false, address: '', addressNotes: '', bank: null, mediaMax: 10, edit: null, shipTemplate, ...o.draft }),
          post: (path: string, body: Record<string, unknown>) => { sent.push(body); paths.push(path); return of(o.answer?.(path, body) ?? { id: 501 }); },
        }),
      },
    ],
  });
  const f = TestBed.createComponent(ListItemPage);
  f.detectChanges();
  const settle = async () => { for (let i = 0; i < 5; i++) { await wait(); f.detectChanges(); } };
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { f, q, sent, paths, settle };
}

describe('List an item: a shipping template (migration 92)', () => {
  it('fills the step from the template chosen, and says it\'s on it', async () => {
    const { q, settle, sent } = await open();
    const pick = q('li-template') as HTMLSelectElement;
    expect([...pick.options].map((o) => o.textContent)).toEqual(['None: set it here', 'Courier parcel']);
    pick.value = '7';
    pick.dispatchEvent(new Event('change'));
    await settle();
    expect(q('li-template-on')!.textContent).toBe('On your template Courier parcel. Change anything here and it comes off the template.');
    expect((q('li-ship-label-0') as HTMLInputElement).value).toBe('Courier Australia-wide');
    q('li-next')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'save', id: 501, step: 'delivery', shipTemplate: 7 });
    expect((sent[0]['form'] as ListingForm).shipping).toEqual([{ label: 'Courier Australia-wide', cost: 15 }]);
    expect((sent[0]['form'] as ListingForm).ship_per).toBe('order');
  });

  it('a template\'s option for one state says so as soon as it\'s chosen, and is sent with it', async () => {
    TestBed.resetTestingModule();
    const { q, settle, sent } = await open(null, { templates: [{ ...COURIER, shipping: [{ label: 'Brisbane metro', cost: 8, to: 'QLD' }, { label: 'Courier Australia-wide', cost: 15, to: 'AU' }] }] });
    const pick = q('li-template') as HTMLSelectElement;
    pick.value = '7';
    pick.dispatchEvent(new Event('change'));
    await settle();
    expect(q('li-ship-to-0')!.textContent).toBe('Queensland only');
    expect(q('li-ship-to-1')).toBeNull();
    q('li-next')!.click();
    await settle();
    expect((sent[0]['form'] as ListingForm).shipping).toEqual([{ label: 'Brisbane metro', cost: 8, to: 'QLD' }, { label: 'Courier Australia-wide', cost: 15, to: 'AU' }]);
  });

  it('a listing on one shows it; changing its shipping takes it off', async () => {
    const { q, settle, sent } = await open(7);
    expect((q('li-template') as HTMLSelectElement).value).toBe('7');
    q('li-ship-later')!.click();
    await settle();
    expect(q('li-template-on')).toBeNull();
    q('li-next')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'save', shipTemplate: null });
  });

  it('links to the templates page', async () => {
    const { q } = await open();
    expect(q('li-templates')!.getAttribute('href')).toBe('/sell/shipping-templates');
  });
});

describe('List an item: how an asking price shows (migration 164)', () => {
  const TRUCK: ListingForm = { ...BLANK_LISTING, category: 'trucks', kind: 'tipper', title: '2027 Isuzu FRR 110-240 tipper', description: 'Factory tipper body with a towbar and a toolbox. Ready to work.', make: 'Isuzu', model: 'FRR 110-240',
    registration: 'unregistered', suburb: 'Yatala', state: 'QLD', postcode: '4207', sale: 'classified', asking_price: '49500', pickup: 'allowed' };
  const DEALER = { ...ME, profile: { ...ME.profile, membership: 'business', company_name: 'Saltbush Trucks Pty Ltd' } } as unknown as Me;
  const all = ['asking', 'plus_gst', 'poa'];
  const typed = (q: (id: string) => HTMLElement | null, id: string, v: string) => { const i = q(id) as HTMLInputElement; i.value = v; i.dispatchEvent(new Event('input')); };

  it('only a dealer with a package chooses: everyone else gives the full price', async () => {
    const { q, settle, sent } = await open(null, { step: 'price', form: TRUCK });
    expect(q('li-way-poa')).toBeNull();
    expect((q('li-asking') as HTMLInputElement).value).toBe('49500');
    q('li-next')!.click();
    await settle();
    expect((sent[0]['form'] as ListingForm).price_type).toBe('asking');
  });

  it('plus GST: the price before it, what buyers will see, and back again with the same price', async () => {
    const { q, settle, sent } = await open(null, { step: 'price', form: TRUCK, me: DEALER, draft: { priceWays: all } });
    expect(['asking', 'plus_gst', 'poa'].map((t) => q(`li-way-${t}`)!.textContent)).toEqual(['The full price', 'Plus GST', 'Price on application']);
    q('li-way-plus_gst')!.click();
    await settle();
    expect(q('li-asking')).toBeNull();
    expect((q('li-before-gst') as HTMLInputElement).value).toBe('45000');
    expect(q('li-shows')!.textContent).toBe('Buyers see $45,000 + GST, and $49,500 including GST.');
    expect(q('li-way-line')!.textContent).toBe(PRICE_STEP.lines.plus_gst);
    typed(q, 'li-before-gst', '52,000');
    await settle();
    expect(q('li-shows')!.textContent).toBe('Buyers see $52,000 + GST, and $57,200 including GST.');
    q('li-way-asking')!.click();
    await settle();
    expect((q('li-asking') as HTMLInputElement).value).toBe('57200');
    q('li-way-plus_gst')!.click();
    await settle();
    q('li-next')!.click();
    await settle();
    expect(sent[0]['form']).toMatchObject({ price_type: 'plus_gst', price_before_gst: '52000' });
  });

  it('on application: only something new, with no price guide and no offer near it', async () => {
    const { q, settle, sent } = await open(null, { step: 'price', form: { ...TRUCK, near_offer: true }, me: DEALER, draft: { priceWays: all } });
    q('li-way-poa')!.click();
    await settle();
    expect(['li-asking', 'li-before-gst', 'li-near-offer', 'price-guide'].map(q)).toEqual([null, null, null, null]);
    q('li-next')!.click();
    await settle();
    expect(sent).toEqual([]);
    expect(q('li-error')!.textContent).toBe(PRICE_WAY_ERRORS.isNew);
    (q('li-is-new') as HTMLInputElement).click();
    await settle();
    q('li-next')!.click();
    await settle();
    expect(sent[0]['form']).toMatchObject({ price_type: 'poa', condition: 'new' });
  });

  it("a dealer that hasn't said it's registered for GST is told where, and a boat is never plus GST", async () => {
    let { q } = await open(null, { step: 'price', form: TRUCK, me: DEALER, draft: { priceWays: ['asking', 'poa'] } });
    expect(q('li-way-plus_gst')).toBeNull();
    expect(q('li-way-gst')!.querySelector('a')!.getAttribute('href')).toBe('/account#business');
    TestBed.resetTestingModule();
    ({ q } = await open(null, { step: 'price', form: { ...TRUCK, category: 'boats', kind: 'tinny' }, me: DEALER, draft: { priceWays: ['asking', 'poa'] } }));
    expect(q('li-way-poa')).not.toBeNull();
    expect(q('li-way-gst')).toBeNull();
  });

  it('a category that can\'t show it that way goes back to the full price', async () => {
    const { q, settle, sent } = await open(null, { step: 'category', form: { ...TRUCK, price_type: 'plus_gst', price_before_gst: '52000' }, me: DEALER, draft: { priceWays: all } });
    q('li-cat-cars')!.click();
    await settle();
    q('li-kind-ute')!.click();
    await settle();
    q('li-next')!.click();
    await settle();
    // the title's own question goes first
    expect(sent.find((x) => x['op'] === 'save')!['form']).toMatchObject({ category: 'cars', price_type: 'asking', asking_price: '57200' });
  });
});

describe('List an item: what a courier would cost (migration 162)', () => {
  const STATES = COURIER_PLACES.map((p) => ({ state: p.state, city: { price: 12, days: [1, 2] as [number, number] }, region: p.region ? { price: 18.5, days: [2, 5] as [number, number] } : null }));
  const parcel = { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 };
  const answer = (path: string) => (path === '/api/couriers/estimate' ? { ok: true, from: { suburb: 'Eagle Farm', state: 'QLD', postcode: '4009' }, parcel, states: STATES, choices: estimateChoices(STATES) } : { id: 501 });

  it('puts a courier\'s prices on it in place of what\'s there, and keeps what it\'s sent in', async () => {
    const { q, settle, sent, paths } = await open(null, { config: { couriers: true }, draft: { parcel }, answer });
    // it was measured before: what they said is still there
    q('courier-open')!.click();
    await settle();
    expect((q('parcel-weight') as HTMLInputElement).value).toBe('5');
    q('courier-ask')!.click();
    await settle();
    expect(paths).toEqual(['/api/couriers/estimate']);
    q('courier-use-wide')!.click();
    await settle();
    expect((q('li-ship-label-0') as HTMLInputElement).value).toBe('Own courier');
    expect((q('li-ship-label-1') as HTMLInputElement).value).toBe('Courier Australia-wide');
    expect((q('li-ship-cost-1') as HTMLInputElement).value).toBe('18.50');
    q('li-next')!.click();
    await settle();
    expect(sent[1]).toMatchObject({ op: 'save', id: 501, step: 'delivery', parcel });
    expect((sent[1]['form'] as ListingForm).shipping).toEqual([{ label: 'Own courier', cost: 20 }, { label: 'Courier Australia-wide', cost: 18.5, to: 'AU' }]);
  });

  it('isn\'t there for anything a courier can\'t carry, and what it was sent in is left alone while they\'re off', async () => {
    let x = await open(null, { config: { couriers: true }, form: { ...FORM, category: 'cars', kind: 'ute', year: '2016', sale: 'auction' } });
    expect(x.q('courier-estimate')).toBeNull();
    TestBed.resetTestingModule();
    x = await open(null, { config: { couriers: false }, draft: { parcel } });
    expect(x.q('courier-estimate')).toBeNull();
    x.q('li-next')!.click();
    await x.settle();
    expect(x.sent[0]['op']).toBe('save');
    expect(JSON.parse(JSON.stringify(x.sent[0]))).not.toHaveProperty('parcel');
  });
});

describe('List an item: what a seller writes (migration 112)', () => {
  const asIs = { ...FORM, description: 'Tested and working. Fits a HiLux from 2005 to 2015. Sold as is, no returns.' };
  const business = { ...ME, profile: { ...(ME as unknown as { profile: object }).profile, membership: 'business', company_name: 'Tia Parts Pty Ltd' } } as unknown as Me;

  it('a business can\'t say its buyers have no refunds or that it\'s sold as is, and nothing is sent', async () => {
    const { q, settle, sent } = await open(null, { step: 'details', me: business, form: asIs });
    q('li-next')!.click();
    await settle();
    expect(q('li-error')!.textContent).toBe('Leave out of the description anything saying buyers have no refunds, returns, warranty or guarantees, or that it\'s sold as is: '
      + 'when you sell as a business, your buyers\' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine.');
    expect(sent).toEqual([]);
  });

  it('a private seller can sell as is', async () => {
    const { q, settle, sent } = await open(null, { step: 'details', form: asIs });
    q('li-next')!.click();
    await settle();
    expect(q('li-error')).toBeNull();
    expect(sent[0]).toMatchObject({ op: 'save', id: 501, step: 'details' });
  });

  it('the reference site\'s word rules, for everyone', async () => {
    const { q, settle, sent } = await open(null, { step: 'details', form: { ...FORM, title: 'Bosch-alternator-12V-90A-HiLux' } });
    q('li-next')!.click();
    await settle();
    expect(q('li-error')!.textContent).toBe('Words in the title are up to 20 characters each: put spaces between them.');
    expect(sent).toEqual([]);
  });
});

describe("List an item: a listing's video (migration 124)", () => {
  const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, path: `lot-photos/501/${i}.jpg`, sort: i }));
  const type = (q: (id: string) => HTMLElement | null, text: string) => {
    const box = q('li-video-link') as HTMLInputElement;
    box.value = text;
    box.dispatchEvent(new Event('input'));
  };

  it('takes a YouTube link on the photos step, says so when it isn\'t one, and takes it off', async () => {
    const answer = (_: string, b: Record<string, unknown>) => b['video'] ? { ok: true, video: 'dQw4w9WgXcQ', said: VIDEO_WORDS.added } : { ok: true, video: null, said: VIDEO_WORDS.removed };
    const { q, settle, sent, paths } = await open(null, { step: 'photos', draft: { videoStore: true }, answer });
    expect(q('li-video')!.textContent).toContain(VIDEO_WORDS.lede);
    type(q, 'https://vimeo.com/76979871');
    await settle();
    q('li-video-add')!.click();
    await settle();
    expect(q('li-video-error')!.textContent).toBe(VIDEO_WORDS.notYouTube);
    expect(paths).toEqual([]);
    type(q, 'https://youtu.be/dQw4w9WgXcQ?si=abc');
    await settle();
    q('li-video-add')!.click();
    await settle();
    expect(paths).toEqual(['/api/listings/video']);
    expect(sent[0]).toEqual({ lotId: 501, video: 'https://youtu.be/dQw4w9WgXcQ?si=abc' });
    expect(q('li-video-said')!.textContent).toBe(VIDEO_WORDS.added);
    expect(q('li-video-on')!.querySelector('a')!.getAttribute('href')).toBe(youtubeWatch('dQw4w9WgXcQ'));
    expect(q('li-video-link')).toBeNull();
    q('li-video-remove')!.click();
    await settle();
    expect(sent[1]).toEqual({ lotId: 501, video: '' });
    expect(q('li-video-said')!.textContent).toBe(VIDEO_WORDS.removed);
    expect(q('li-video-link')).not.toBeNull();
  });

  it('a new listing knows its seller has a store on show as soon as it\'s saved', async () => {
    const { f, q, settle, sent } = await open(null, { fresh: true, step: 'details', draft: { videoStore: true, mediaMax: 20 } });
    f.componentInstance.step.set('details');
    f.componentInstance.f.set(FORM);
    f.detectChanges();
    q('li-next')!.click();
    await settle();
    expect(sent[0]).toMatchObject({ op: 'save', id: null, step: 'details' });
    expect(q('li-video-link')).not.toBeNull();
    expect(q('li-video-parts')).toBeNull();
    expect(f.componentInstance.mediaMax()).toBe(20);
  });

  it("counts as one of its photos and videos, and a car part's is a store's", async () => {
    let { q } = await open(null, { step: 'photos', draft: { videoStore: true, photos: photos(10) } });
    expect(q('li-video-full')!.textContent).toBe(VIDEO_WORDS.noRoom(10));
    TestBed.resetTestingModule();
    ({ q } = await open(null, { step: 'photos', draft: { videoStore: true, photos: photos(9), video: 'dQw4w9WgXcQ' } }));
    expect(q('li-video-on')).not.toBeNull();
    expect(q('li-add-photo')).toBeNull();
    TestBed.resetTestingModule();
    ({ q } = await open(null, { step: 'photos', draft: { videoStore: false } }));
    expect(q('li-video-parts')!.textContent).toBe(VIDEO_WORDS.parts);
    expect(q('li-video-link')).toBeNull();
    TestBed.resetTestingModule();
    ({ q } = await open(null, { step: 'photos', draft: { videoStore: false }, form: { ...FORM, category: 'cars', kind: 'ute' } }));
    expect(q('li-video-link')).not.toBeNull();
  });

  it('can still be changed, with the photos, once there\'s a bid or one has sold, but not once it\'s closed', async () => {
    let { q } = await open(null, { draft: { status: 'live', videoStore: true, edit: { state: 'bids', locks: [], closes: null } } });
    expect(q('li-edit-locked')).not.toBeNull();
    expect(q('li-photos')).not.toBeNull();
    expect(q('li-video-link')).not.toBeNull();
    TestBed.resetTestingModule();
    ({ q } = await open(null, { draft: { status: 'live', videoStore: true, edit: { state: 'sold', locks: [], closes: null } } }));
    expect(q('li-video')).not.toBeNull();
    TestBed.resetTestingModule();
    ({ q } = await open(null, { draft: { status: 'live', videoStore: true, edit: { state: 'closed', locks: [], closes: null } } }));
    expect(q('li-edit-locked')).not.toBeNull();
    expect(q('li-video')).toBeNull();
  });
});

describe('List an item: help writing it (register section 92)', () => {
  it('writes a description from what the seller picks, and replaces theirs only once they use it', async () => {
    const answer = (path: string) => (path === '/api/listings/describe' ? { ok: true, description: 'A tested Bosch alternator to suit a HiLux.' } : undefined);
    let { q, settle, paths } = await open(null, { step: 'details', answer });
    expect(q('describe-open')).toBeNull();
    TestBed.resetTestingModule();
    ({ q, settle, paths } = await open(null, { step: 'details', answer, config: { describe: true } }));
    q('describe-open')!.click();
    await settle();
    q('describe-tag-tested')!.click();
    await settle();
    q('describe-write')!.click();
    await settle();
    expect(paths).toEqual(['/api/listings/describe']);
    expect((q('li-description') as HTMLTextAreaElement).value).toBe(FORM.description);
    q('describe-use')!.click();
    await settle();
    expect((q('li-description') as HTMLTextAreaElement).value).toBe('A tested Bosch alternator to suit a HiLux.');
  });

  it("puts the guide's price in its field, and isn't there while a live listing is changed", async () => {
    const guide = { parts: true, how: 'words_make', sold: { n: 5, low: 210, mid: 220, high: 230 }, auctions: null, for_sale: null,
      search: '/auctions?q=bosch+alternator+hilux&cat=car-parts&type=engine', closed: '/auctions?q=bosch+alternator+hilux&cat=car-parts&type=engine&view=closed' };
    let { q, settle, paths } = await open(null, { step: 'price', answer: (path) => (path === '/api/listings/price-guide' ? guide : undefined) });
    await new Promise((r) => setTimeout(r, 400));
    await settle();
    expect(paths).toEqual(['/api/listings/price-guide']);
    expect(q('price-guide-use')!.textContent!.trim()).toBe('Use $220 as my Buy Now price');
    q('price-guide-use')!.click();
    await settle();
    expect((q('li-buy-price') as HTMLInputElement).value).toBe('220');
    TestBed.resetTestingModule();
    ({ q, settle, paths } = await open(null, { step: 'price', draft: { status: 'live', edit: { state: 'open', locks: [], closes: null } } }));
    await new Promise((r) => setTimeout(r, 400));
    await settle();
    expect(q('price-guide')).toBeNull();
    expect(paths).toEqual([]);
  });
});

describe('Start a listing: letting buyers make an offer (migration 150)', () => {
  const PRICED: ListingForm = { ...FORM, sale: 'auction', start_price: '50', buy_now: '', quantity: '1' };
  it('a private seller\'s choice on the price step, saved with it, and said for an auction', async () => {
    const { q, settle, sent } = await open(null, { step: 'price', form: PRICED });
    const tick = q('li-takes-offers') as HTMLInputElement;
    expect(tick.checked).toBe(false);
    expect(tick.closest('label')!.textContent).toContain('Let buyers make you an offer');
    expect(tick.closest('label')!.textContent).toContain('On an auction, buyers can make offers until bidding meets your reserve.');
    tick.checked = true;
    tick.dispatchEvent(new Event('change'));
    await settle();
    q('li-next')!.click();
    await settle();
    expect((sent[0]['form'] as ListingForm).takes_offers).toBe(true);
  });

  it('says the auction\'s part only on an auction', async () => {
    const { q } = await open(null, { step: 'price' });
    expect(q('li-takes-offers')!.closest('label')!.textContent).not.toContain('On an auction');
  });

  it('a new listing takes them unless its seller says otherwise', async () => {
    const { f } = await open(null, { fresh: true });
    expect(f.componentInstance.f().takes_offers).toBe(true);
    TestBed.resetTestingModule();
    const business = await open(null, { fresh: true, me: { ...ME, profile: { ...ME.profile, membership: 'business' } } as unknown as Me });
    expect(business.f.componentInstance.f().takes_offers).toBe(false);
  });

  it('is never offered to a business', async () => {
    const { q } = await open(null, { step: 'price', form: PRICED, me: { ...ME, profile: { ...ME.profile, membership: 'business', company_name: 'Tia Parts' } } as unknown as Me });
    expect(q('li-takes-offers')).toBeNull();
  });
});

describe('List an item: a category from its title (register section 105)', () => {
  const SAYS: Record<string, unknown> = {
    '2018 Toyota HiLux SR5': { ideas: [{ category: 'cars', kind: 'ute' }], year: '2018', make: 'Toyota', model: 'HiLux' },
    '2018 Toyota HiLux canopy': { ideas: [{ category: 'car-parts', kind: 'exterior' }, { category: 'cars', kind: 'ute' }], year: '2018', make: 'Toyota', model: 'HiLux' },
    '2015 Ford Ranger': { ideas: [{ category: 'cars', kind: 'ute' }], year: '2015', make: 'Ford', model: 'Ranger' },
    'Float for two horses': { ideas: [{ category: 'horse-floats', kind: '' }], year: '', make: '', model: '' },
    'Honda generator': { ideas: [], year: '', make: '', model: '' },
  };
  const read = (path: string, body: Record<string, unknown>) => (path === '/api/listings/category' ? SAYS[body['title'] as string] ?? { ideas: [], year: '', make: '', model: '' } : undefined);
  const start = async (answer: (path: string, body: Record<string, unknown>) => unknown = read) => {
    const at = await open(null, { fresh: true, step: 'category', answer });
    const box = () => at.q('li-title-first') as HTMLInputElement;
    /** typed, and read at once (Enter) */
    const title = async (t: string) => {
      box().value = t;
      box().dispatchEvent(new Event('input'));
      await at.settle();
      box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await at.settle();
    };
    const asked = () => at.sent.filter((_, i) => at.paths[i] === '/api/listings/category').map((x) => x['title']);
    const saved = () => at.sent.filter((_, i) => at.paths[i] === '/api/listings').map((x) => x['form'] as ListingForm);
    return { ...at, box, title, asked, saved };
  };

  it('offers what the title could be, and picks nothing for them', async () => {
    const { q, title, asked } = await start();
    expect(q('li-title-first')).not.toBeNull();
    expect(q('li-cat-cars')).not.toBeNull();
    await title('2018 Toyota HiLux canopy');
    expect(asked()).toEqual(['2018 Toyota HiLux canopy']);
    // both things it could be, the likeliest first, each with its kind
    expect([...q('li-idea-car-parts')!.parentElement!.querySelectorAll('button')].map((b) => b.textContent!.trim().replace(/\s+/g, ' ')))
      .toEqual(['Car parts & accessories Body & exterior', 'Cars Ute']);
    expect(q('li-idea-car-parts')!.getAttribute('aria-pressed')).toBe('false');
    expect(q('li-cat-car-parts')!.getAttribute('aria-pressed')).toBe('false');
    expect((q('li-next') as HTMLButtonElement).disabled).toBe(true);
  });

  it('one they pick sets its category and kind, folds the list away, and fills in what the title says', async () => {
    const { q, title, settle, saved } = await start();
    await title('2018 Toyota HiLux SR5');
    q('li-idea-cars')!.click();
    await settle();
    expect(q('li-idea-cars')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('li-kind-ute')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('li-cat-cars')).toBeNull();
    q('li-next')!.click();
    await settle();
    expect(saved()[0]).toMatchObject({ title: '2018 Toyota HiLux SR5', category: 'cars', kind: 'ute', year: '2018', make: 'Toyota', model: 'HiLux' });
    expect(q('li-from-title')!.textContent).toBe('We\'ve filled in what your title says. Check it\'s right.');
    expect((q('li-title') as HTMLInputElement).value).toBe('2018 Toyota HiLux SR5');
    expect((q('li-make') as HTMLInputElement).value).toBe('Toyota');
    // a title from the details is never offered in place of one that already says them
    expect(q('li-title-use')).toBeNull();
  });

  it('the list opens again, a kind can be theirs, and one from the list stays open', async () => {
    const { q, title, settle } = await start();
    await title('Float for two horses');
    q('li-idea-horse-floats')!.click();
    await settle();
    // the title didn't say which kind: they do
    expect((q('li-next') as HTMLButtonElement).disabled).toBe(true);
    q('li-kind-two-horse')!.click();
    await settle();
    expect((q('li-next') as HTMLButtonElement).disabled).toBe(false);
    q('li-cat-other')!.click();
    await settle();
    expect(q('li-cat-horse-floats')!.getAttribute('aria-pressed')).toBe('true');
    q('li-cat-trailers')!.click();
    await settle();
    expect(q('li-cat-trailers')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('li-idea-horse-floats')!.getAttribute('aria-pressed')).toBe('false');
    expect(q('li-cat-other')).toBeNull();
  });

  it('another title later changes what was filled in, never what they typed', async () => {
    const { q, title, settle, saved } = await start();
    await title('2018 Toyota HiLux SR5');
    q('li-idea-cars')!.click();
    await settle();
    q('li-next')!.click();
    await settle();
    const year = q('li-year') as HTMLInputElement;
    year.value = '2017';
    year.dispatchEvent(new Event('input'));
    await settle();
    (([...(q('li-next')!.parentElement!.querySelectorAll('button'))].find((b) => b.textContent!.trim() === 'Back'))!).click();
    await settle();
    // back a step: what it said is still there
    expect(q('li-idea-cars')!.getAttribute('aria-pressed')).toBe('true');
    await title('2015 Ford Ranger');
    q('li-next')!.click();
    await settle();
    expect(saved().at(-1)).toMatchObject({ year: '2017', make: 'Ford', model: 'Ranger' });
  });

  it('Next straight after typing reads the title first', async () => {
    const { q, box, settle, asked, saved } = await start();
    q('li-cat-cars')!.click();
    await settle();
    q('li-kind-ute')!.click();
    await settle();
    box().value = '2015 Ford Ranger';
    box().dispatchEvent(new Event('input'));
    await settle();
    expect(asked()).toEqual([]);
    q('li-next')!.click();
    await settle();
    expect(asked()).toEqual(['2015 Ford Ranger']);
    expect(saved()[0]).toMatchObject({ category: 'cars', year: '2015', make: 'Ford', model: 'Ranger' });
  });

  it('says so when a title says nothing, and the list works when it can\'t answer', async () => {
    const first = await start();
    await first.title('Honda generator');
    expect(first.q('li-ideas-none')!.textContent).toBe('That title doesn\'t tell us where it goes. Choose a category below.');
    expect(first.q('li-cat-cars')).not.toBeNull();
    TestBed.resetTestingModule();
    const down = await start((path) => { if (path === '/api/listings/category') throw new Error('down'); return undefined; });
    await down.title('2018 Toyota HiLux SR5');
    expect(down.q('li-idea-cars')).toBeNull();
    expect(down.q('li-ideas-none')).toBeNull();
    down.q('li-cat-cars')!.click();
    await down.settle();
    down.q('li-kind-ute')!.click();
    await down.settle();
    down.q('li-next')!.click();
    await down.settle();
    expect(down.saved()[0]).toMatchObject({ title: '2018 Toyota HiLux SR5', category: 'cars', kind: 'ute', make: '' });
    expect(down.q('li-from-title')).toBeNull();
  });

  it('a draft opened on this step has them for the title it has, with its category still open in the list', async () => {
    const { q, sent } = await open(null, { step: 'category', form: { ...FORM, title: '2018 Toyota HiLux SR5', category: 'cars', kind: 'ute' }, answer: read });
    expect(sent.map((x) => x['title'])).toEqual(['2018 Toyota HiLux SR5']);
    expect(q('li-idea-cars')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('li-cat-cars')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('li-cat-other')).toBeNull();
  });

  it('one from Value my car starts with its details filled in, keeps them while they log in, and still leaves the category to them (migration 161)', async () => {
    const query = { title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', variant: 'SR5', year: '2018', km: '84,000' };
    const { q, f, settle, sent } = await open(null, { query, answer: read });
    await new Promise((r) => setTimeout(r, 400));
    await settle();
    expect((q('li-title-first') as HTMLInputElement).value).toBe('2018 Toyota HiLux SR5');
    expect(f.componentInstance.f().category).toBe('');
    expect(q('li-idea-cars')).not.toBeNull();
    q('li-idea-cars')!.click();
    await settle();
    q('li-next')!.click();
    await settle();
    const form = sent.find((x) => x['op'] === 'save')!['form'] as ListingForm;
    expect({ category: form.category, kind: form.kind, title: form.title, make: form.make, model: form.model, variant: form.variant, year: form.year, odometer: form.odometer })
      .toEqual({ category: 'cars', kind: 'ute', title: '2018 Toyota HiLux SR5', make: 'Toyota', model: 'HiLux', variant: 'SR5', year: '2018', odometer: '84000' });
    TestBed.resetTestingModule();
    const out: string[] = [];
    await open(null, { query, out });
    expect(new URL(out[0], 'http://x').searchParams.toString()).toBe('title=2018+Toyota+HiLux+SR5&make=Toyota&model=HiLux&variant=SR5&year=2018&km=84%2C000');
  });

  it('a short title is never asked about, and clearing it takes the suggestions away', async () => {
    const { q, title, asked } = await start();
    await title('Hi');
    expect(asked()).toEqual([]);
    await title('2018 Toyota HiLux SR5');
    expect(q('li-idea-cars')).not.toBeNull();
    await title('');
    expect(q('li-idea-cars')).toBeNull();
    expect(q('li-ideas-none')).toBeNull();
  });
});

describe('List an item: its number plate or VIN, while background checks are on (migration 157)', () => {
  const CAR: ListingForm = { ...BLANK_LISTING, category: 'cars', kind: 'suv', title: '2015 Mazda CX-5 Maxx', description: 'One owner, serviced on time, a few stone chips.', year: '2015', make: 'Mazda', model: 'CX-5',
    odometer: '148000', transmission: 'Automatic', fuel: 'Diesel', colour: 'Blue', suburb: 'Toowoomba', state: 'QLD', postcode: '4350' };
  const ON = { background: { on: true, owing: true } };
  const type = (el: HTMLElement | null, v: string) => { (el as HTMLInputElement).value = v; el!.dispatchEvent(new Event('input')); };

  it('a registered one gives its plate and the state it\'s registered in, its own state unless they say', async () => {
    const { q, settle, sent } = await open(null, { step: 'details', form: CAR, config: ON });
    q('li-rego-registered')!.click();
    await settle();
    expect(q('li-plate-hint')!.textContent).toContain('We look it up in the national records');
    expect(q('li-vin')).toBeNull();
    const state = q('li-rego-state') as HTMLSelectElement;
    expect(state.value).toBe('QLD');
    q('li-next')!.click();
    await settle();
    expect(q('li-error')!.textContent).toBe('Add its number plate: we look it up in the national records for buyers.');
    type(q('li-rego_plate'), 'ABC 12D');
    state.value = 'NSW';
    state.dispatchEvent(new Event('change'));
    q('li-next')!.click();
    await settle();
    expect(sent.at(-1)!['form']).toMatchObject({ registration: 'registered', rego_plate: 'ABC 12D', rego_state: 'NSW', vin: '' });
  });

  it('an unregistered one gives its VIN, which goes again if it\'s registered after all', async () => {
    const { q, settle, sent } = await open(null, { step: 'details', form: CAR, config: ON });
    q('li-rego-unregistered')!.click();
    await settle();
    expect(q('li-vin-hint')!.textContent).toContain('17 letters and numbers');
    q('li-next')!.click();
    await settle();
    expect(q('li-error')!.textContent).toBe("Add its VIN, or its chassis number if it's older or imported: we look it up in the national records for buyers.");
    type(q('li-vin'), 'JM0KE1072A0123456');
    q('li-rego-registered')!.click();
    await settle();
    type(q('li-rego_plate'), 'ABC12D');
    q('li-next')!.click();
    await settle();
    expect(sent.at(-1)!['form']).toMatchObject({ registration: 'registered', rego_plate: 'ABC12D', vin: '' });
  });

  it('one that came with a VIN keeps a place to change it', async () => {
    const { q } = await open(null, { step: 'details', form: { ...CAR, registration: 'registered', rego_plate: 'ABC12D', vin: 'JM0KE1072A0123456' }, config: ON });
    expect((q('li-vin') as HTMLInputElement).value).toBe('JM0KE1072A0123456');
  });

  it('while they\'re off the plate is optional, as it was, and a boat is never asked', async () => {
    let x = await open(null, { step: 'details', form: { ...CAR, registration: 'registered' } });
    expect(x.q('li-rego-state')).toBeNull();
    expect(x.q('li-plate-hint')).toBeNull();
    x.q('li-next')!.click();
    await x.settle();
    expect(x.q('li-error')).toBeNull();
    TestBed.resetTestingModule();
    x = await open(null, { step: 'details', form: { ...CAR, category: 'boats', kind: 'tinnies' }, config: ON });
    expect(x.q('li-rego-registered')).toBeNull();
    expect(x.q('li-vin')).toBeNull();
  });
});

describe('Start a listing: new, a demonstrator or used (migration 168)', () => {
  const CAR: ListingForm = { ...BLANK_LISTING, category: 'cars', kind: 'ute', title: '2026 Toyota HiLux SR5', description: 'Never registered, straight off the truck.', make: 'Toyota', model: 'HiLux', year: '2026', odometer: '40', suburb: 'Yatala', state: 'QLD', postcode: '4207', sale: 'classified', asking_price: '61990' };
  const DEALER = { ...ME, profile: { ...ME.profile, membership: 'business', company_name: 'Sample Motors' } } as unknown as Me;
  const choices = (q: (id: string) => HTMLElement | null) => ['li-cond-new', 'li-cond-demo', 'li-cond-used'].map((id) => q(id) && [q(id)!.textContent, q(id)!.getAttribute('aria-pressed')]);

  it("a business says which, and what each means; something new was never registered, so that's answered with it", async () => {
    const { q, settle, sent } = await open(null, { step: 'details', form: CAR, me: DEALER });
    // used, until they say otherwise
    expect(choices(q)).toEqual([['New', 'false'], ['Demonstrator', 'false'], ['Used', 'true']]);
    expect(q('li-cond-hint')).toBeNull();
    q('li-cond-demo')!.click();
    await settle();
    expect(q('li-cond-hint')!.textContent).toContain('your business');
    q('li-cond-new')!.click();
    await settle();
    expect(q('li-cond-hint')!.textContent).toBe("New means it's never been registered and never used.");
    expect(q('li-rego-unregistered')!.getAttribute('aria-pressed')).toBe('true');
    // and it can't be both
    q('li-rego-registered')!.click();
    await settle();
    q('li-next')!.click();
    await settle();
    expect(sent).toEqual([]);
    expect(q('li-error')!.textContent).toBe(CONDITION_ERRORS.registered);
    q('li-rego-unregistered')!.click();
    q('li-next')!.click();
    await settle();
    expect(sent[0]['form']).toMatchObject({ condition: 'new', registration: 'unregistered' });
  });

  it("a private seller has no demonstrator, a part is new or used, and a wreck isn't asked", async () => {
    let x = await open(null, { step: 'details', form: CAR });
    expect(choices(x.q)).toEqual([['New', 'false'], null, ['Used', 'true']]);
    TestBed.resetTestingModule();
    x = await open(null, { step: 'details', form: { ...FORM, condition: '' } });
    expect(choices(x.q)).toEqual([['New', 'false'], null, ['Used', 'false']]);
    TestBed.resetTestingModule();
    x = await open(null, { step: 'details', form: { ...CAR, category: 'wrecked-cars', kind: 'repairable' } });
    expect(choices(x.q)).toEqual([null, null, null]);
  });

  it('another category starts it again: used, or nothing chosen for a part', async () => {
    for (const [cat, kind, condition] of [['trucks', 'tipper', 'used'], ['car-parts', 'engine', ''], ['cars', 'ute', 'new']]) {
      TestBed.resetTestingModule();
      const { q, settle, sent } = await open(null, { step: 'category', form: { ...CAR, condition: 'new' }, me: DEALER });
      q(`li-cat-${cat}`)!.click();
      await settle();
      q(`li-kind-${kind}`)!.click();
      await settle();
      q('li-next')!.click();
      await settle();
      expect((sent.find((x) => x['op'] === 'save')!['form'] as ListingForm).condition).toBe(condition);
    }
  });
});
