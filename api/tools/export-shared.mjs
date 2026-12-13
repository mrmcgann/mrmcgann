// node --experimental-strip-types --no-warnings api/tools/export-shared.mjs [--check]
// The shared lists, taken from the rules in src/lib so the website, the API and both native apps never disagree:
// the API's filter checks (api/src/Tyrebiter.Api/Search/shared.json) and the apps' categories, in Trade Me's order
// (android/app/src/main/assets/shared.json, ios/Tyrebiter/Resources/shared.json). CI fails if any is out of date.
import fs from 'node:fs';
import { FILTER_KEYS, SORTS, HOW_SOLD, WRITE_OFFS, ENDINGS } from '../../src/lib/search.ts';
import { CAT, CATEGORIES, STATE_NAMES, FUELS, LICENCES, TRANS } from '../../src/lib/vehicles.ts';
import { DISCOVER_ORDER, MARKET_CATEGORIES, MARKET_STATES, MARKET_FEES } from '../../src/lib/marketplace.ts';
import { DEFAULT_FEES } from '../../src/lib/types.ts';
import { MECHANIC_FEE_DEFAULT } from '../../src/lib/inspections.ts';
import { PACKAGES, EXTRAS, INCLUDED, PACKAGE_KEYS, EXTRA_KEYS, RUN_DAYS_MIN, RUN_DAYS_MAX, SUBTITLE_MAX, PARTS_BAND, DEFAULT_BANDS } from '../../src/lib/listingPlans.ts';
import { TZ, ZONE, FEATURED_LABEL } from '../../src/lib/listingPlans.ts';
import { PICKUP_LINE, PAY_LABEL, isPartsCategory } from '../../src/lib/listItem.ts';
import { AUTH_FREE } from '../../src/lib/balance.ts';
import { ALERT_KINDS } from '../../src/lib/alerts.ts';
import { REMIND_HOURS } from '../../src/lib/reminders.ts';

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
  // the listing packages and extras (src/lib/listingPlans.ts; Plans.cs)
  plans: {
    packageKeys: PACKAGE_KEYS, extraKeys: EXTRA_KEYS, included: INCLUDED,
    packageNames: Object.fromEntries(Object.entries(PACKAGES).map(([k, v]) => [k, v.name])), extraNames: Object.fromEntries(Object.entries(EXTRAS).map(([k, v]) => [k, v.name])),
    runDaysMin: RUN_DAYS_MIN, runDaysMax: RUN_DAYS_MAX, subtitleMax: SUBTITLE_MAX, partsBand: PARTS_BAND, defaultBands: DEFAULT_BANDS,
  },
  // what the apps' settings are made from (src/lib/appConfig.ts; AppConfig.cs)
  appConfig: { defaultFees: DEFAULT_FEES, marketFees: MARKET_FEES, marketCategories: MARKET_CATEGORIES, marketStates: MARKET_STATES, mechanicFeeDefault: MECHANIC_FEE_DEFAULT },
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
