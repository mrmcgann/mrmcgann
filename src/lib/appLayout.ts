// How both apps lay themselves out on more than a phone held upright: an iPad or a tablet either way up, a folding phone
// opened out, a phone on its side, a Chromebook, and a window on any of them dragged to any shape.
//
// They go by the window's own width, never by what the device is called or which way it's held: Android 17 gives every app
// any size on a big screen, iPadOS puts every app in a window, and an open iPhone Duo is an iPhone with an iPad's room. So a
// narrow window on an iPad is laid out as a phone is, and a folding phone opened out as a small tablet.
//
// Up to `side` it's the phone's layout, as it always was. From there the four tabs go down the side; from `two`, measured on
// what a screen gets beside that menu, a screen with two things to show puts them next to each other (a listing's photos and
// its price, the filters and the results, My Tyrebiter's menu and its page). Words never run right across a wide window:
// each screen says how far its own may spread.
//
// scripts/export-native-art.mjs writes all of it into both apps (Android's ui/Layouts.kt, the iPhone's
// Generated/Layouts.swift), so the two change at the same widths. In points on iPhone and iPad, dp on Android.

/** The widths where the layout changes, and what the parts beside each other get. */
export const LAYOUT = {
  /** from here the tabs go down the side, not along the bottom */
  side: 600,
  /** from here the side menu has each tab's name beside its icon, while the window's at least `namedTall` high */
  named: 1440,
  namedTall: 560,
  /** under this a window's too low for the logo over the side menu's tabs: a phone on its side */
  low: 480,
  /** from here a screen has room for two columns (its own width, once the side menu has had its share); a listing's photos
   *  and price go side by side from `side` already, in a window that's wider than it's tall */
  two: 840,
  /** the side menu, with icons over their names, and with names beside them */
  menu: 88,
  menuNamed: 232,
  /** a listing's price and bidding, beside its photos */
  price: 400,
  /** the filters, beside the results */
  filters: 320,
  /** My Tyrebiter's menu, beside its page */
  account: 320,
  /** between two columns */
  between: 32,
  /** a page's margin, on a phone and wider */
  gutter: 20,
  gutterWide: 32,
  /** the narrowest a listing's card gets in a grid */
  card: 240,
  /** the widest a dialog gets */
  sheet: 560,
  /** under this, counted in words at the size most people have them, there's no room for two things side by side: they go one under the other, and a row
   *  that's swiped along goes on as many lines as it needs (a phone with its words half as big again, or bigger) */
  beside: 310,
} as const;

/** How far a screen's words and boxes may spread. */
export const SPREADS = {
  /** a grid, or two columns: the whole window, up to where lines of cards get too long to follow */
  full: 1360,
  /** something read or followed down the page */
  page: 720,
  /** something filled in */
  form: 600,
  /** logging in and joining, on their own over everything */
  narrow: 480,
} as const;
export type Spread = keyof typeof SPREADS;

/** Every screen in the apps, by the name both know it by (each app's Route), and how far it spreads. */
export const SCREENS: Record<string, Spread> = {
  discover: 'full', categories: 'full', results: 'full', listing: 'full', watchlists: 'full', recentlyViewed: 'full',
  stores: 'full', store: 'full', compare: 'full', member: 'full', myListings: 'full', chats: 'full', value: 'full',
  reading: 'full', readingList: 'full', showroom: 'full', showroomMake: 'full', showroomModel: 'full',
  search: 'page', notifications: 'page', savedSearches: 'page', purchases: 'page', purchase: 'page', chat: 'page', lotChat: 'page',
  listItem: 'page', myListing: 'page', shippingTemplates: 'page', dispute: 'page', legal: 'page', help: 'page', finance: 'page', insurance: 'page',
  inspections: 'page', mechanics: 'page', article: 'page', reports: 'page', report: 'page', couriers: 'page', courier: 'page',
  dealerSpins: 'page', dealerSpin: 'page',
  account: 'form', details: 'form', alerts: 'form', balance: 'form', deleteAccount: 'form', security: 'form', savedCards: 'form', fileDispute: 'form', newCourier: 'form',
  signIn: 'narrow', join: 'narrow', forgot: 'narrow',
};

/**
 * The member's own (build 29): their money, how they log in, what they've bought and who they've talked to. While one of these is up, the
 * picture the device keeps of the app as it's put away is our logo, never what was on it; no other app can draw over it or read it; and if
 * the screen's being shared or recorded, they're asked whether they meant to (`AUTH_WORDS.sharing`).
 */
export const PRIVATE = [
  'account', 'details', 'balance', 'savedCards', 'security', 'deleteAccount', 'purchases', 'purchase', 'myListing', 'chats', 'chat', 'lotChat',
  'dispute', 'fileDispute', 'reports', 'report', 'couriers', 'courier', 'newCourier', 'signIn', 'join', 'forgot',
] as const;
