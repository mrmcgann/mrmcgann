// What the apps read at start-up (/api/app/config), worked out from the public settings and the site's own details.
// Pure, so the C# API (api/src/Tyrebiter.Api/Services/AppConfig.cs) is held to it: api/tools/export-words.mjs runs this
// over sample settings and the API's tests check it gives the same answers.
import { DEFAULT_FEES } from "./types.ts";
import { mechanicFee, mechanicOn } from "./inspections.ts";
import { sellCategories, sellStates, unregisteredOnly } from "./vehicles.ts";
import { auctionFormat, weeklyLine } from "./auctionFormat.ts";
import { isMarketplace, marketplaceSettings } from "./marketplace.ts";
import { balanceRules } from "./balance.ts";

/** The site's own details (environment, not settings). */
export interface AppEnv {
  siteUrl: string; phone: string; supportEmail: string; legalName: string; abn: string; testMode: boolean;
  /** card payments are set up (Stripe's secret and publishable keys) */
  stripe: boolean;
  /** mobile checks by SMS are set up (Twilio Verify) */
  sms: boolean;
  iosStore: string | null; androidStore: string | null;
  /** the status page kept apart from the site (https://status.<domain>), once it's set up (docs/legal-basis.md
   *  section 56): the apps keep it, to send members there when they can't reach Tyrebiter (section 59) */
  status?: string | null;
  /** searching with a photo is set up (Claude's key, and not switched off: register section 82) */
  photo?: boolean;
  /** writing a listing's description with Claude is set up (Claude's key, and not switched off: register section 92) */
  describe?: boolean;
  /** background checks on vehicles are set up (a supplier's connected, and they're not switched off: migration 157), and
   *  whether money owing can be read too */
  background?: { on: boolean; owing: boolean } | null;
  /** before you buy, and another check (migrations 159 and 160): what one more background check and a history report cost
   *  while each can be bought, and whether there's anyone to book an inspection or a mechanic with */
  vehicle?: { check: number | null; report: number | null; inspections: boolean; mechanics: boolean } | null;
  /** Value my car (migration 161): the page is on, it's in the menus (it can price enough models to be any use, or our team
   *  says so), and number plates can be valued too */
  value?: { on: boolean; shown: boolean; plates: boolean } | null;
  /** couriers (migration 162): what one costs can be shown, and one booked (a courier company's connected, and it's not
   *  switched off) */
  couriers?: boolean;
  /** there's something to read in Reviews & advice (migration 168) */
  reading?: boolean;
  /** the New Car Showroom (migration 168): ours, a partner's own at their address, or null while it isn't shown */
  showroom?: { show: "ours" } | { show: "partner"; name: string; url: string } | null;
}

type Settings = Record<string, Record<string, unknown> | undefined>;

/** Whether app version `a` is older than `b` ("1.2.3": the first three numbers, a missing one counting as 0). */
export function versionOlder(a: string, b: string): boolean {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); }
  return false;
}
/** The screen a build older than "minVersion" shows, and where its button goes when the API gives no store link. */
export const UPDATE_WORDS = {
  title: "Time for an update.",
  line: "This version of Tyrebiter is too old to bid safely. Update to the latest version to keep going.",
  button: "Update Tyrebiter",
};
export const STORE_FALLBACK = { ios: "https://apps.apple.com/au/search?term=tyrebiter", android: "market://details?id=au.com.tyrebiter.app" };

/** The app's settings. `raw` is the public settings (the marketplace's overlay is applied here, and applying it twice
 *  changes nothing). "minVersion" (settings key "app") asks people on a very old build to update. */
export function appConfig(raw: Settings, env: AppEnv) {
  const settings = marketplaceSettings(raw);
  const app = (settings.app || {}) as { min_ios?: string; min_android?: string; notice?: string };
  return {
    fees: { ...DEFAULT_FEES, ...(settings.fees || {}) },
    minVersion: { ios: app.min_ios || "1.0.0", android: app.min_android || "1.0.0" },
    notice: app.notice || null,
    siteUrl: env.siteUrl,
    phone: env.phone,
    supportEmail: env.supportEmail,
    legalName: env.legalName,
    abn: env.abn,
    testMode: env.testMode,
    stripe: env.stripe,
    sms: env.sms,
    stores: { ios: env.iosStore || null, android: env.androidStore || null },
    // the status page kept apart from the site, once it's set up (the apps keep it for when they can't reach us)
    status: env.status || null,
    // searching with a photo (register section 82): the apps show its camera button only while it's set up
    photoSearch: env.photo === true,
    // writing a listing's description with Claude (register section 92): List an item offers it only while it's set up
    describe: env.describe === true,
    // background checks on vehicles (migration 157): List an item asks for a number plate or VIN, and each package says
    // what its check has, only while they're on; `owing`: money owing can be read, so it's in Standard and Premium
    background: { on: env.background?.on === true, owing: env.background?.on === true && env.background?.owing === true },
    // what can be bought or booked before you buy, or for a listing of your own (migrations 159 and 160): a price while it's
    // for sale (null: it isn't), and whether there's anyone to book with; nothing shows for one that's off
    vehicle: { check: env.vehicle?.check ?? null, report: env.vehicle?.report ?? null, inspections: env.vehicle?.inspections === true, mechanics: env.vehicle?.mechanics === true },
    // Value my car (migration 161): the page, its place in the menus, and by number plate too
    value: { on: env.value?.on === true, shown: env.value?.on === true && env.value?.shown === true, plates: env.value?.on === true && env.value?.plates === true },
    // couriers (migration 162): estimates in Start a listing and on shipping templates, and booking one
    couriers: env.couriers === true,
    // Reviews & advice, once there's something in it, and the New Car Showroom: ours, or a partner's own (migration 168)
    reading: env.reading === true, showroom: env.showroom ?? null,
    // every vehicle is sold only under the hammer (no Buy Now, tenders or offers)
    liveOnly: (settings.auction as { live_only?: boolean } | undefined)?.live_only === true,
    // how the auctions run: "own" (the marketplace: each listing closes when its seller chose), "weekly" or "live"
    auctionFormat: auctionFormat(settings.auction as Parameters<typeof auctionFormat>[0]),
    weeklyLine: weeklyLine(settings.auction as Parameters<typeof weeklyLine>[0]),
    // business days to pay for a vehicle won
    payDays: Number((settings.auction as { payment_days?: number } | undefined)?.payment_days) || 3,
    // our mobile mechanic: whether it's taking bookings, and its fee (including GST)
    mechanic: { on: mechanicOn(settings.selling as { mechanic?: unknown }), fee: mechanicFee(settings.selling as { mechanic_fee?: unknown }) },
    // what we sell and where it's kept: the app's wording follows them; unregisteredOnly: every truck is sold
    // unregistered, so there's no registration filter
    sell: { categories: sellCategories(settings.selling as { categories?: unknown }), states: sellStates(settings.selling as { states?: unknown }),
      unregisteredOnly: unregisteredOnly(settings.selling as { unregistered_only?: unknown }) },
    // Tyrebiter the reference site's way: members list their own, buyers pay sellers directly, and the balance (its top-up
    // minimum and fees) authenticates them
    marketplace: isMarketplace(settings.selling as Parameters<typeof isMarketplace>[0]),
    balance: balanceRules(settings.balance as Parameters<typeof balanceRules>[0]),
    // what listing costs (packages by price band, extras, parts) and a store, for the app's List an item and the new
    // website's sell page: the same public settings the first website's sell page reads (listingPlans.ts and stores.ts
    // work the prices out from them); an asking price's own (migration 64): its prices, how long it runs, its renewal
    // and dealer packages' (migration 75): each level's price a listing, and the fewest and most listings; and what's bought
    // on its own (migration 159): another background check, and a history report
    prices: (({ packages, package_bands, extras, parts, free_relist_days, private_limit, store_price, store_setup, classified_packages, classified_days, renew_days, renew_window_days, dealer_packages, dealer_limits, services }) =>
      ({ packages, package_bands, extras, parts, free_relist_days, private_limit, store_price, store_setup, classified_packages, classified_days, renew_days, renew_window_days, dealer_packages, dealer_limits, services }))(
      (settings.selling || {}) as Record<string, unknown>),
  };
}
