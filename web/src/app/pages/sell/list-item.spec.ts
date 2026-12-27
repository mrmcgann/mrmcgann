import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { BLANK_LISTING, type ListingForm } from '@/lib/listItem';
import type { ShippingTemplate } from '@/lib/shipTemplates';
import { VIDEO_WORDS, youtubeWatch } from '@/lib/listingVideo';
import { Api } from '../../core/api';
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
  config?: Record<string, unknown> } = {}) {
  const sent: Record<string, unknown>[] = [];
  const paths: string[] = [];
  const me = o.me ?? ME;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ ...(o.fresh ? {} : { id: '501' }), step: o.step ?? 'delivery' }) } } },
      { provide: Session, useValue: { me: signal(me), member: async () => me, load: async () => me } },
      {
        provide: Api,
        useValue: {
          get: (path: string) => of(path === '/api/seller/shipping-templates' ? { max: 20, templates: [COURIER] } : path === '/api/app/config' ? o.config ?? {}
            : { id: 501, status: 'draft', form: o.form ?? FORM, photos: [], confirmed: false, address: '', addressNotes: '', bank: null, mediaMax: 10, edit: null, shipTemplate, ...o.draft }),
          post: (path: string, body: Record<string, unknown>) => { sent.push(body); paths.push(path); return of(o.answer?.(path, body) ?? { id: 501 }); },
        },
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
