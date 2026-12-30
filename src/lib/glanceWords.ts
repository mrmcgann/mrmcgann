// What a member's told at a glance: by Siri on the iPhone and iPad, and on an Apple Watch (register section 128), as the
// reference site's app has Siri Shortcuts and had a watch app. Both read one answer (GET /api/glance), and neither ever bids
// or buys by itself: Siri answers and opens screens, and the watch asks on its own screen first, as the app does.
//   * SIRI: each shortcut's name and what a member says to it. Apple reads those from the app's code as it's built, so
//     they're written out there (ios/Tyrebiter/Sources/Siri.swift) and held to these word for word by a unit test; what
//     it answers comes from here through shared.json, with its blanks ({title}, {price}, {when}) filled by the kit
//     (Spoken.swift).
//   * WRIST: the watch app's own words, beside the bidding, offers and questions it shares with the iPhone app.
//   * APP_SHORTCUTS: what's under the Android app's icon when it's held.
// Pure: no imports.

/** Siri and the Shortcuts app. In what's said, {app} is Tyrebiter and {search} one of the member's saved searches. */
export const SIRI = {
  shortcuts: {
    bids: {
      title: "Check my bids", short: "My bids", about: "Says which auctions you're winning, where you've been outbid, and what closes first.",
      phrases: ["How are my {app} bids", "Check my bids on {app}", "Am I winning on {app}"],
    },
    closing: {
      title: "What's closing soon", short: "Closing soon", about: "Says which listings you're watching or bidding on close in the next day.",
      phrases: ["What's closing soon on {app}", "What closes next on {app}"],
    },
    search: {
      title: "Search Tyrebiter", short: "Search", about: "Searches for what you say, and shows the results.",
      phrases: ["Search {app}", "Find something on {app}"],
    },
    listings: {
      title: "Check my listings", short: "My listings", about: "Says how your listings are going, and what's waiting for your answer.",
      phrases: ["How are my {app} listings", "Check my listings on {app}"],
    },
    sell: {
      title: "Start a listing", short: "Start a listing", about: "Opens Start a listing, to sell something.",
      phrases: ["Start a {app} listing", "Sell something on {app}"],
    },
    saved: {
      title: "Open a saved search", short: "Saved search", about: "Opens one of your saved searches, with what's new.",
      phrases: ["Open my {search} search on {app}", "Open a saved search on {app}"],
    },
  },
  /** what the search and saved search shortcuts ask for, and are asked with */
  asks: { search: "What are you looking for?", searchName: "Search for", saved: "Which saved search?", savedName: "Saved search", savedKind: "Saved search" },
  /** on Alerts in the app: that it's there, with a way to see and change them all */
  page: { title: "Siri and Shortcuts", line: "Ask Siri “How are my Tyrebiter bids?”, or add Tyrebiter to your own shortcuts. Siri never bids or buys for you." },
  // ---- what it answers
  bids: {
    none: "You haven't bid on anything that's still open.",
    winningOne: "You're winning the {title}, at {price}. It closes {when}.",
    winningAll: "You're winning all {n} auctions you've bid on. The first to close is the {title}, at {price}, {when}.",
    outbidOne: "You've been outbid on the {title}. It's at {price} now, and closes {when}.",
    outbidAll: "You've been outbid on all {n} auctions you've bid on. The first to close is the {title}, at {price}, {when}.",
    mixed: "You've been outbid on {o} of the {n} auctions you've bid on. The first of those to close is the {title}, at {price}, {when}.",
    /** after either, for the listing it named when they're in front but the reserve isn't met */
    reserve: "Its reserve isn't met yet.",
  },
  closing: {
    none: "You're not watching anything that's still open.",
    later: "Nothing you're watching closes in the next day. The next to close is {it}, {when}.",
    one: "One listing you're watching closes in the next day: {it}, {when}.",
    some: "{n} listings you're watching close in the next day. The first is {it}, {when}.",
    then: "Then {it}, {when}.",
  },
  listings: {
    none: "You don't have anything listed right now.",
    one: "You have one listing up: {it}. It closes {when}.",
    some: "You have {n} listings up, and {b} have bids. The next to close is {it}, {when}.",
    someOne: "You have {n} listings up, and one has bids. The next to close is {it}, {when}.",
    someNone: "You have {n} listings up. The next to close is {it}, {when}.",
    answer: "{what} waiting for your answer.",
    question: "One question is", questions: "{n} questions are", offer: "One offer is", offers: "{n} offers are",
  },
  /** a listing ({it}) by its name and price, or its name alone while its price is on application */
  it: "the {title}, at {price}",
  itOnly: "the {title}",
  /** under each listing shown with an answer */
  closes: "Closes {when}",
  /** how long till it closes: never longer than it is */
  when: { now: "any moment now", minute: "in under a minute", minutes: "in {m}", hours: "in {h}", both: "in {h} and {m}", days: "in {d}" },
  logIn: "Open Tyrebiter and log in, then ask again.",
  offline: "Tyrebiter couldn't be reached. Try again in a moment.",
} as const;

/** The watch app's own words. */
export const WRIST = {
  outbid: "Outbid",
  answer: "To answer",
  closing: "Closing next",
  latest: "Latest alerts",
  selling: "Your listings",
  // a row's tag beside its price
  winning: "Winning",
  watching: "Watching",
  // nothing to show yet, and why
  nothing: "Nothing here yet",
  nothingLine: "Watch or bid on something in Tyrebiter on your iPhone, and it shows here.",
  logIn: "Log in on your iPhone",
  logInLine: "Open Tyrebiter on your iPhone and log in. Your bids and alerts show here straight after.",
  away: "Your iPhone's out of reach",
  awayLine: "Tyrebiter checks with your iPhone about once an hour. Bring it closer, then try again.",
  offline: "Tyrebiter couldn't be reached. Try again in a moment.",
  again: "Try again",
  loading: "Loading",
  updated: "Updated {when}",
  /** what stops them bidding, and where it's put right */
  stop: {
    suspended: "Your account's suspended, so you can't bid or buy.",
    setup: "Finish joining on your iPhone, then you can bid from here.",
    terms: "The Terms have changed. Accept them on your iPhone, then you can bid from here.",
  },
  // a listing
  gone: "This listing isn't here any more.",
  reserve: { none: "No reserve", met: "Reserve met · will sell", near: "Next bid meets reserve", unmet: "Reserve not met" },
  closed: "Closed",
  watch: "Watch",
  unwatch: "Stop watching",
  yours: "This is your listing.",
  phone: "The rest is on your iPhone",
  phoneLine: "Every photo, the full description and questions: pick up your iPhone, open the app switcher, and this listing is at the bottom.",
  phoneAlert: "Pick up your iPhone, open the app switcher, and it's at the bottom.",
  // a bid
  less: "Less",
  more: "More",
  turn: "Turn the crown to change it.",
  /** the first time they bid on it or buy it */
  readLine: "The watch doesn't show all of it. If you haven't read the rest yet, read it on your iPhone first.",
  next: "Next",
  back: "Back",
  done: "Done",
  sending: "Sending…",
  changed: "Bidding has moved to {price}. Go back and check your bid.",
  // buying, with the ways to get it that the iPhone app has
  toAddress: "To {address}",
  noAddress: "Choose this one on your iPhone, where you can add your address.",
  bought: "It's yours",
  boughtLine: "Pay the seller directly. How, and their details, are under Purchases in the app.",
  arrangeLine: "The seller's name and number are under Purchases in the app.",
  // the seller's: their offers, and a question answered by voice
  sold: "Sold",
  soldLine: "Your buyer's details are under My listings in the app.",
  countered: "Your counter-offer's sent.",
  declined: "Declined.",
  /** an offer, a question or a chat that's no longer waiting */
  answered: "This has been answered already, or it's run out.",
  change: "Change it",
  live: "{n} up",
  withBids: "{n} up, {b} with bids",
  // the watch face
  face: { name: "Closing next", about: "What you're bidding on or watching that closes next, and whether you've been outbid.", none: "Nothing closing", open: "Open Tyrebiter" },
} as const;

/** What's under the Android app's icon when it's held: each opens a screen the app already has. */
export const APP_SHORTCUTS = {
  search: { short: "Search", long: "Search Tyrebiter" },
  watchlist: { short: "Watchlist", long: "What you're watching and bidding on" },
  listings: { short: "My listings", long: "How your listings are going" },
  sell: { short: "Start a listing", long: "Start a listing" },
} as const;
