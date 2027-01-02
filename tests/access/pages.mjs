// Every page of the website, and who opens it: [name, address, what's pressed first]. tests/unit/access.test.mjs holds this to the website's own
// routes, so a page that's added is looked at too. `laid` is one of saved.mjs's (somebody's own page, with answers of the API's that were kept).
import { LISTINGS, MINE } from './saved.mjs';

/** What anybody can open. */
export const PUBLIC = [
  ['home', '/'], ['search', '/auctions'], ['search-utes', '/auctions?cat=cars&type=ute'], ['search-filters', '/auctions?cat=cars', ['filters']], ['search-none', '/auctions?q=zzzzqqq'], ['search-parts', '/auctions?cat=car-parts'],
  ['listing', '/lot/900101'], ['listing-auction', '/lot/900701'], ['listing-sold', '/lot/900703'],
  ['signin', '/signin'], ['join', '/join'], ['join-business', '/join?as=business'], ['forgot', '/forgot'], ['reset', '/reset'], ['not-me', '/not-me?t=x'], ['callback', '/auth/callback'],
  ['member', '/members/westside_trucks'], ['sell', '/sell'], ['stores', '/stores'], ['store', '/stores/westside-trucks'],
  ['dealers', '/dealers'], ['dealers-place', '/dealers/qld'], ['dealers-kind', '/dealers/trucks'], ['dealers-suburb', '/dealers/qld/wacol'], ['dealers-make', '/dealers/make/isuzu'], ['dealers-make-state', '/dealers/make/isuzu/qld'], ['dealers-all', '/dealers/all-categories'],
  ['for-sale', '/for-sale/trucks'], ['for-sale-state', '/for-sale/cars/qld'], ['help', '/help'], ['terms', '/terms'], ['seller-terms', '/seller-agreement'], ['website-terms', '/website-terms'], ['api-terms', '/api-terms'], ['privacy', '/privacy'],
  ['contact', '/contact'], ['accessibility', '/accessibility'], ['advertise', '/advertise'], ['delete-account', '/delete-account'], ['security-policy', '/security-policy'], ['status', '/status'], ['developers', '/developers'], ['developers-api', '/developers/api'],
  ['finance', '/finance'], ['insurance', '/insurance'], ['history-report', '/history-report'], ['inspections', '/inspections'], ['mechanics', '/mechanics?near=Wacol,%20QLD%204076'], ['value', '/value-my-car'],
  ['reading', '/reviews-advice'], ['reading-search', '/reviews-advice/search?q=ute'], ['reading-section', '/reviews-advice/buying'], ['article', '/reviews-advice/buying/what-to-check-on-a-used-ute'],
  ['new-cars', '/new-cars'], ['new-cars-make', '/new-cars/isuzu'], ['new-cars-model', '/new-cars/isuzu/npr'], ['compare', '/compare?ids=900101,900102,10432'], ['makes', '/makes'], ['make', '/makes/toyota'], ['model', '/makes/toyota/corolla'],
  ['alerts-link', '/u/x'], ['two-step', '/security/two-step'], ['not-found', '/no-such-page'], ['authorise', '/oauth/authorise?client_id=x'],
  ...Object.entries(LISTINGS).map(([at, [name]]) => [name, `/lot/${at}`]),
];

/** Annie's own pages, as they are. */
export const MEMBER = [
  ['account', '/account'], ['notifications', '/account/notifications'], ['balance-real', '/account/balance'], ['cards-real', '/account/cards'], ['autopay', '/account/autopay'], ['security', '/account/security'], ['recently-viewed-real', '/account/recently-viewed'],
  ['watchlist', '/watchlist'], ['searches', '/watchlist#searches'], ['my-listings', '/sell/dashboard'], ['list-item', '/sell/new'], ['list-item-draft', '/sell/new?id=900704'], ['list-item-live', '/sell/new?id=900701'], ['templates-real', '/sell/shipping-templates'],
  ['won', '/account/invoices/00000000-0000-4000-8000-000000900802'], ['dispute-new', '/account/invoices/00000000-0000-4000-8000-000000900802/dispute'], ['dispute-real', '/account/disputes/900811'],
  ['chats-real', '/account/chats'], ['chat-real', '/account/chats/900300'], ['store-setup', '/account/store'], ['teams', '/account/teams'], ['warning', '/account/warning/900831'], ['creator', '/account/creator'], ['couriers-real', '/account/couriers'], ['courier-new', '/account/couriers/new'], ['reports-real', '/account/reports'],
  ['home-member', '/'], ['listing-member', '/lot/10588'],
];

/** And the same, with answers that were kept. */
export const SAVED = Object.entries(MINE).filter(([k]) => !k.startsWith('dealer')).map(([k, [at]]) => [`${k}`, at, [], k]);

/** Wes's: a business's own pages. */
export const BUSINESS = [
  ['store-edit', '/account/store'], ['invoicing', '/account/invoicing'], ['api', '/account/api'], ['advertising', '/account/advertising'],
  ...['', 'inbox', 'inbox?lead=900201', 'chat', 'chat?c=900300', 'special-offers', 'offers', 'boosts', 'enquiry-forms', 'listing-text', 'services', 'locations', 'makes', 'stock', 'top-picks', 'upload', 'shop', 'spins', 'insights', 'leads', 'aged', 'popular', 'time-to-sell', 'audience', 'searches', 'team', 'software'].map((x) => [`dealer${x ? `-${x.replace(/[?=]/g, '-')}` : ''}`, `/dealer${x ? `/${x}` : ''}`]),
  ['dealer-spins-saved', '/dealer/spins', [], 'dealer-spins'],
];

/** Olive's: the staff pages. */
export const STAFF = ['', 'queue', 'waits', 'month-end', 'customers', 'listings', 'listings/900101', 'listings/900701', 'balances', 'money', 'prices', 'invoicing', 'invoicing?a=900591', 'sales-problems', 'disputes', 'disputes?d=900811', 'reports', 'checks', 'questions', 'feedback', 'users', 'users/{annie}', 'stores', 'messages', 'leads', 'partners', 'car-ratings', 'vehicle-checks', 'couriers', 'articles', 'new-cars', 'ads', 'ads?c=new', 'ads?c=900971', 'ads?r=900972', 'creators', 'newsletter', 'settings', 'security', 'staff', 'two-people', 'insights', 'seo', 'health', 'health/errors/900951', 'updates', 'early-warning', 'backup-city', 'on-call', 'alarms', 'site-status', 'api-apps', 'api-apps?a=900882']
  .map((x) => [`admin${x ? `-${x.replace(/[^a-z0-9]+/gi, '-')}` : ''}`, `/admin${x ? `/${x}` : ''}`]);

/** Pages nobody's sent to on their own: they send you on, or can't be opened without something this robot has no way to have. */
export const ELSEWHERE = { '/value': 'goes to /value-my-car', '/admin/chats/:id': "only while a chat's been reported", '/admin/lots': 'goes to /admin/listings', '/admin/lots/:id': 'goes to /admin/listings/:id' };

export const ALL = [['nobody', PUBLIC], ['annie', MEMBER], ['annie', SAVED], ['wes', BUSINESS], ['olive', STAFF]];
