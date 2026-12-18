// node --experimental-strip-types --no-warnings api/tools/export-shared.mjs [--check]
// The shared lists, taken from the rules in src/lib so the website, the API and both native apps never disagree:
// the API's filter checks (api/src/Tyrebiter.Api/Search/shared.json) and the apps' categories, in Trade Me's order
// (android/app/src/main/assets/shared.json, ios/Tyrebiter/Resources/shared.json). CI fails if any is out of date.
import fs from 'node:fs';
import { FILTER_KEYS, SORTS, HOW_SOLD, WRITE_OFFS, ENDINGS } from '../../src/lib/search.ts';
import { READER_RX, KIND_WORDS, FLAG_WORDS, STOP, GENERIC_MODELS, GENERIC_MAKES, MODEL_NICKNAMES } from '../../src/lib/search.ts';
import { CAT, CATEGORIES, STATE_NAMES, FUELS, LICENCES, TRANS } from '../../src/lib/vehicles.ts';
import { MAKES, MAKE_ALIASES, STATE_WORDS } from '../../src/lib/vehicles.ts';
import { DISCOVER_ORDER, MARKET_CATEGORIES, MARKET_STATES, MARKET_FEES } from '../../src/lib/marketplace.ts';
import { DEFAULT_FEES } from '../../src/lib/types.ts';
import { MECHANIC_FEE_DEFAULT } from '../../src/lib/inspections.ts';
import { BLANK_LISTING, LIST_STEPS, STATES as LIST_STATES, PAY_METHODS, PICKUP, isRoadVehicle } from '../../src/lib/listItem.ts';
import { MARKET_SELLER_ACKS } from '../../src/lib/marketplace.ts';
import { MARKET_TERMS_VERSION, LEGAL_DOCS } from '../../src/content/marketplace.ts';
import { PACKAGES, EXTRAS, INCLUDED, PACKAGE_KEYS, EXTRA_KEYS, RUN_DAYS_MIN, RUN_DAYS_MAX, SUBTITLE_MAX, PARTS_BAND, DEFAULT_BANDS } from '../../src/lib/listingPlans.ts';
import { TZ, ZONE, FEATURED_LABEL } from '../../src/lib/listingPlans.ts';
import { PICKUP_LINE, PAY_LABEL, isPartsCategory } from '../../src/lib/listItem.ts';
import { AUTH_FREE } from '../../src/lib/balance.ts';
import { ALERT_KINDS } from '../../src/lib/alerts.ts';
import { REMIND_HOURS } from '../../src/lib/reminders.ts';
import { STORE_STATES } from '../../src/lib/stores.ts';
import { STATES as PROFILE_STATES } from '../../src/lib/grades.ts';
import { IMAGE_EXT, IMAGE_MIME, AD_SPOT_KEYS, AD_LINK, AD_DEFAULTS, AD_EMAIL, AD_SIZES, AD_SPOTS, AD_CHECK_KEYS, AD_ERRORS, AD_IMAGE_NEEDED, AD_IMAGE_PATH, AD_IMAGE_MAX } from '../../src/lib/ads.ts';
import { ACTION_WORDS, CORRECTABLE, ID_STATUSES, LEAD_STATUSES, PARTNER_KINDS, PARTNER_LABELS, PARTNER_NUMBERS, PARTNER_TEXTS } from '../../src/lib/adminActions.ts';
import { INSURANCE_FEATURES, WARRANTY_FEATURES } from '../../src/lib/finance.ts';
import { SOLD_WINDOW_DAYS } from '../../src/lib/seo.ts';
import { LEAD_KINDS, LEAD_FIELDS, KIND_NOUN } from '../../src/lib/partners.ts';
import { OPTIONAL } from '../../src/lib/outboxWords.ts';
import { SOURCES, SEARCH, SOCIAL, WEBMAIL, TABLET, MOBILE, BOT, LOT_PATH, PAGES, PRIVATE, APP_AGENT, AU_REGIONS, BROWSERS, LINK_BOT, PREFETCH } from '../../src/lib/traffic.ts';
import { URL_QUERY, OWN_ASSETS, EMAIL, JWT, BEARER, SECRET, UUID, IS_UUID, LONG_TOKEN, NUMBER, NORMALISE, NOISE, DIGITS } from '../../src/lib/errorTrack.ts';
import { PAPER_CHARS, PAPER_FONTS } from '../../src/lib/paper.ts';
import { INSIGHT_PERIODS, INSIGHT_SERIES, KPIS, MARKET_KPIS, SOURCE_LABELS } from '../../src/lib/metrics.ts';
import { MOVERS, MARKET_MOVERS, RATIO_KPIS, HEADLINE } from '../../src/lib/insightWords.ts';
import { HOST_WORDS } from '../../src/lib/healthChecks.ts';
import { AUTH_WORDS, PASSWORD_MIN, EMAIL_RE } from '../../src/lib/authWords.ts';
import { CODE_RE } from '../../src/lib/creators.ts';
import { ADMIN_WORDS, AUDIT_TARGETS, SETTING_KEYS } from '../../src/lib/adminWords.ts';
import { ASK_WORDS, ASK_PROMPT, askBase, askTools } from '../../src/lib/askWords.ts';
import { FIX_WORDS, ISSUE_HOW, SENSITIVE, READABLE } from '../../src/lib/claudeBrief.ts';
import { SECRET as AUDIT_SECRET } from '../../src/lib/redact.ts';
import { QUICK_FIXES } from '../../src/lib/healthChecks.ts';

// a regular expression as the website wrote it (JsRegex.cs runs it with JavaScript's meaning)
const rx = (re) => ({ source: re.source, flags: re.flags });

// the paperwork's fonts as pdf-lib measures them (src/lib/paper.ts; Paper.cs): each character's width, and the kerning
// between each pair of characters that has one
const chars = Array.from(PAPER_CHARS);
const glyphOf = (font, c) => font.encodeTextAsGlyphs(c)[0];
const metricsOf = (font) => ({
  widths: chars.map((c) => font.font.getWidthOfGlyph(glyphOf(font, c).name) || 250),
  kern: Object.fromEntries(chars.flatMap((a) => chars.map((b) => [a + b, font.font.getXAxisKerningForPair(glyphOf(font, a).name, glyphOf(font, b).name) || 0])).filter(([, k]) => k !== 0)),
});

// what the native apps share with the website: the categories in Trade Me Motors' order, each state's clock, and the
// words the listing pages use (the apps never retype them)
const apps = {
  categories: DISCOVER_ORDER.map((k) => ({
    key: k, label: CAT[k].label, short: CAT[k].short, backdrop: CAT[k].backdrop, silhouette: CAT[k].silhouette,
    parts: isPartsCategory(k), kinds: Object.fromEntries(CAT[k].kinds),
  })),
  zones: Object.fromEntries(Object.keys(TZ).map((s) => [s, { tz: TZ[s], name: ZONE[s] }])),
  words: { pickup: PICKUP_LINE, pay: PAY_LABEL, authFree: AUTH_FREE, featured: FEATURED_LABEL },
};

const out = {
  filterKeys: [...FILTER_KEYS],
  sorts: SORTS.map(([k]) => k),
  howSold: HOW_SOLD.map(([k]) => k),
  categories: Object.keys(CAT),
  states: Object.keys(STATE_NAMES),
  fuels: FUELS.map(([k]) => k),
  licences: LICENCES.map(([k]) => k),
  // the alerts a member chooses (src/lib/alerts.ts) and the watchlist reminders (src/lib/reminders.ts)
  alertKinds: [...ALERT_KINDS],
  remindHours: [...REMIND_HOURS],
  // List an item (src/lib/listItem.ts; ListItem.cs): each category's words and fields, the blank form, the steps
  listItem: {
    categories: Object.fromEntries(Object.entries(CAT).map(([k, c]) => [k, { one: c.one, usage: c.usage, extras: c.extras, silhouette: c.silhouette, backdrop: c.backdrop,
      kinds: c.kinds.map(([kind]) => kind), road: isRoadVehicle(k) }])),
    blank: BLANK_LISTING, steps: LIST_STEPS.map(([k]) => k), states: LIST_STATES, payMethods: PAY_METHODS.map(([k]) => k), pickups: PICKUP.map(([k]) => k),
    sellerAcks: MARKET_SELLER_ACKS.map(([k]) => k), termsVersion: MARKET_TERMS_VERSION,
  },
  // the listing packages and extras (src/lib/listingPlans.ts; Plans.cs)
  plans: {
    packageKeys: PACKAGE_KEYS, extraKeys: EXTRA_KEYS, included: INCLUDED,
    packageNames: Object.fromEntries(Object.entries(PACKAGES).map(([k, v]) => [k, v.name])), extraNames: Object.fromEntries(Object.entries(EXTRAS).map(([k, v]) => [k, v.name])),
    runDaysMin: RUN_DAYS_MIN, runDaysMax: RUN_DAYS_MAX, subtitleMax: SUBTITLE_MAX, partsBand: PARTS_BAND, defaultBands: DEFAULT_BANDS,
  },
  // the ad spots a banner view can be counted in (src/lib/ads.ts)
  ads: {
    spots: AD_SPOT_KEYS, link: rx(AD_LINK), defaults: AD_DEFAULTS, contact: rx(AD_EMAIL),
    // a banner's checks before it's saved (bannerProblem()) and its images (/api/admin/ad-image)
    sizes: Object.fromEntries(Object.entries(AD_SIZES).map(([k, v]) => [k, { w: v.w, h: v.h }])), spotSizes: Object.fromEntries(AD_SPOT_KEYS.map((k) => [k, AD_SPOTS[k].boxes.map(([size]) => size)])),
    checks: AD_CHECK_KEYS, errors: Object.fromEntries(AD_ERRORS), imageNeeded: AD_IMAGE_NEEDED, imagePath: rx(AD_IMAGE_PATH), imageMax: AD_IMAGE_MAX,
  },
  // a member's enquiry to a partner (/api/leads; src/lib/partners.ts; PartnerWords.cs)
  partners: { kinds: LEAD_KINDS, fields: LEAD_FIELDS, kindNoun: KIND_NOUN },
  // the alerts people can turn off: their messages carry the opt-out link (src/lib/outboxWords.ts; OutboxWords.cs)
  outbox: { optional: [...OPTIONAL] },
  // where a visit came from and what kind of page and device it is (src/lib/traffic.ts; Traffic.cs)
  traffic: {
    sources: SOURCES, search: SEARCH.map(([re, s]) => [rx(re), s]), social: SOCIAL.map(([re, s]) => [rx(re), s]), webmail: rx(WEBMAIL), tablet: rx(TABLET),
    mobile: rx(MOBILE), bot: rx(BOT), lotPath: rx(LOT_PATH), pages: PAGES, private: rx(PRIVATE), appAgent: rx(APP_AGENT), regions: AU_REGIONS,
    browsers: BROWSERS.map(([re, s]) => [rx(re), s]), linkBot: rx(LINK_BOT), prefetch: rx(PREFETCH),
  },
  // error reports, cleaned and grouped (src/lib/errorTrack.ts; ErrorTrack.cs)
  errorTrack: {
    urlQuery: rx(URL_QUERY), ownAssets: rx(OWN_ASSETS), email: rx(EMAIL), jwt: rx(JWT), bearer: rx(BEARER), secret: rx(SECRET), uuid: rx(UUID), isUuid: rx(IS_UUID),
    longToken: rx(LONG_TOKEN), number: rx(NUMBER), digits: rx(DIGITS), normalise: NORMALISE.map(([re, to]) => [rx(re), to]),
    noise: Object.fromEntries(Object.entries(NOISE).map(([k, re]) => [k, rx(re)])),
  },
  // a member's details (/api/profile: the state they live in, src/lib/grades.ts)
  profile: { states: PROFILE_STATES },
  // stores (src/lib/stores.ts; Stores.cs) and the pictures they take (imageInfo() in src/lib/ads.ts)
  stores: { states: STORE_STATES, imageExt: IMAGE_EXT, imageMime: IMAGE_MIME },
  // what the apps' settings are made from (src/lib/appConfig.ts; AppConfig.cs)
  appConfig: { defaultFees: DEFAULT_FEES, marketFees: MARKET_FEES, marketCategories: MARKET_CATEGORIES, marketStates: MARKET_STATES, mechanicFeeDefault: MECHANIC_FEE_DEFAULT },
  // the plain-English search reader (parseQuery() in src/lib/search.ts; Search/Reader.cs): its patterns as written, the
  // words it knows (kinds, options, states, makes and their models, nicknames) and the words it leaves out
  reader: {
    rx: Object.fromEntries(Object.entries(READER_RX).map(([k, re]) => [k, rx(re)])),
    kindWords: KIND_WORDS, flagWords: FLAG_WORDS, stop: [...STOP], genericModels: [...GENERIC_MODELS], genericMakes: [...GENERIC_MAKES],
    nicknames: MODEL_NICKNAMES, stateWords: STATE_WORDS, makes: MAKES, makeAliases: MAKE_ALIASES,
    // what the search bar suggests as people type (suggest()): every category with its kinds, and every state's name
    categories: CATEGORIES.map((c) => ({ key: c.key, label: c.label, short: c.short, kinds: c.kinds })), stateNames: STATE_NAMES, sold: MARKET_CATEGORIES,
  },
  // what the sitemap lists (src/lib/sitemap.ts; the API's /api/sitemap): sold listings for this many days
  sitemap: { soldDays: SOLD_WINDOW_DAYS },
  // each state's clock and the name its time goes by ("Perth time"): TZ and ZONE in src/lib/listingPlans.ts
  zones: Object.fromEntries(Object.keys(TZ).map((s) => [s, { tz: TZ[s], name: ZONE[s] }])),
  // the paperwork's characters, their codes in the PDF standard fonts' encoding (WinAnsi) and the fonts' measurements
  paper: { chars: PAPER_CHARS, codes: chars.map((c) => glyphOf(PAPER_FONTS.regular, c).code), regular: metricsOf(PAPER_FONTS.regular), bold: metricsOf(PAPER_FONTS.bold) },
  // the clock's own words: each KPI's name and how it reads (src/lib/metrics.ts; Metrics.cs works each one out), the
  // marketplace's own (MARKET_KPIS), where new members come from, the KPIs the insights engine watches in each model and
  // the briefing's headline (src/lib/insightWords.ts), the marketplace's categories in their order, and where each of
  // Site health's fixes is done on each host (src/lib/healthChecks.ts)
  clock: {
    kpis: KPIS.map(({ key, label, group, fmt, good }) => ({ key, label, group, fmt, good })),
    marketKpis: MARKET_KPIS.map(({ key, label, group, fmt, good }) => ({ key, label, group, fmt, good })), sources: SOURCE_LABELS,
    movers: MOVERS, marketMovers: MARKET_MOVERS, ratio: RATIO_KPIS, headline: HEADLINE, discover: DISCOVER_ORDER, hostWords: HOST_WORDS,
  },
  // signing in, joining and the admins' two-step sign-in (src/lib/authWords.ts; AuthWords.cs): the words /api/auth
  // answers with, the shortest password, and the email and creator code checks
  auth: { words: AUTH_WORDS, passwordMin: PASSWORD_MIN, email: rx(EMAIL_RE), creatorCode: rx(CODE_RE) },
  // admin's words (src/lib/adminWords.ts; AdminWords.cs): the door, Site health's buttons, the settings staff can
  // change, the one-press fixes, Claude Code's fix words (src/lib/claudeBrief.ts) and Ask Claude's prompt by host, its
  // tools (the code tools only with GitHub) and words (src/lib/askWords.ts; AskWords.cs)
  admin: {
    words: ADMIN_WORDS, settingKeys: SETTING_KEYS, quickFixes: QUICK_FIXES, fix: FIX_WORDS, issueHow: ISSUE_HOW, secret: rx(AUDIT_SECRET), sensitive: rx(SENSITIVE), readable: rx(READABLE),
    ask: {
      words: ASK_WORDS, prompt: ASK_PROMPT, base: { vercel: askBase('vercel'), cloud: askBase('cloud') }, tools: askTools(true),
      codeTools: askTools(true).map((t) => t.name).filter((n) => !askTools(false).some((t) => t.name === n)),
    },
    insights: { series: INSIGHT_SERIES, periods: INSIGHT_PERIODS },
    auditTargets: AUDIT_TARGETS,
    // the staff's everyday actions (src/lib/adminActions.ts; AdminActions.cs)
    actions: { words: ACTION_WORDS, leadStatuses: LEAD_STATUSES, idStatuses: ID_STATUSES,
      // partners (the editor's fields and the features each kind compares) and the details staff correct on a listing
      partners: { kinds: PARTNER_KINDS, texts: PARTNER_TEXTS, numbers: PARTNER_NUMBERS, labels: PARTNER_LABELS,
        features: { insurance: INSURANCE_FEATURES, warranty: WARRANTY_FEATURES } },
      correctable: CORRECTABLE },
  },
  // the legal documents as the website writes them, {{TOKENS}} and [[tags]] and all (LEGAL_DOCS in
  // src/content/marketplace.ts): the API fills them the website's way (Words/Legal.cs) and serves them at /api/legal/{doc}
  legal: Object.fromEntries(Object.entries(LEGAL_DOCS).map(([k, d]) => [k, { version: d.version, html: d.html, content: d.content }])),
  // the words a saved search is named with (describe() in src/lib/search.ts; Words.Describe in C#)
  labels: {
    categories: Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label])),
    kinds: CATEGORIES.map((c) => ({ cat: c.key, kinds: Object.fromEntries(c.kinds) })),
    fuels: Object.fromEntries(FUELS), trans: Object.fromEntries(TRANS), writeOffs: Object.fromEntries(WRITE_OFFS),
    howSold: Object.fromEntries(HOW_SOLD), endings: Object.fromEntries(ENDINGS),
  },
};
const files = [
  [new URL('../src/Tyrebiter.Api/Search/shared.json', import.meta.url), out],
  [new URL('../../android/app/src/main/assets/shared.json', import.meta.url), apps],
  [new URL('../../ios/Tyrebiter/Resources/shared.json', import.meta.url), apps],
];
let stale = false;
for (const [file, data] of files) {
  const text = JSON.stringify(data, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error(`${file.pathname} is out of date: run node --experimental-strip-types api/tools/export-shared.mjs`); stale = true; }
  } else {
    fs.mkdirSync(new URL('.', file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log('wrote', file.pathname);
  }
}
if (stale) process.exit(1);
