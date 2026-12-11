import { getFeesCached, getSettingsCached } from "@/lib/cache";
import { env, has } from "@/lib/env";
import { mechanicFee, mechanicOn } from "@/lib/inspections";
import { sellCategories, sellStates, unregisteredOnly } from "@/lib/vehicles";
import { auctionFormat, weeklyLine } from "@/lib/auctionFormat";
import { isMarketplace } from "@/lib/marketplace";
import { balanceRules } from "@/lib/balance";

// Settings the app reads at start-up. "minVersion" (settings key "app") lets us ask
// people on a very old build to update, e.g. after a change to the terms or the API:
//   update settings set value = '{"min_ios":"1.2.0","min_android":"1.2.0"}' where key = 'app';
export async function GET() {
  const [fees, settings] = await Promise.all([getFeesCached(), getSettingsCached()]);
  const app = (settings.app || {}) as { min_ios?: string; min_android?: string; notice?: string };
  return Response.json({
    fees,
    minVersion: { ios: app.min_ios || "1.0.0", android: app.min_android || "1.0.0" },
    notice: app.notice || null,
    siteUrl: env.siteUrl,
    phone: env.phone,
    supportEmail: env.supportEmail,
    legalName: env.legalName,
    abn: env.abn,
    testMode: env.testMode,
    stripe: has.stripe && Boolean(env.stripePublishable),
    sms: has.twilioVerify,
    stores: { ios: process.env.NEXT_PUBLIC_APP_STORE_URL || null, android: process.env.NEXT_PUBLIC_PLAY_STORE_URL || null },
    // every vehicle is sold only under the hammer (no Buy Now, tenders or offers)
    liveOnly: (settings.auction as { live_only?: boolean } | undefined)?.live_only === true,
    // how the auctions run (migration 40): "weekly" (Monday to Thursday, timed) or "live"; and the week in words
    auctionFormat: auctionFormat(settings.auction as Parameters<typeof auctionFormat>[0]),
    weeklyLine: weeklyLine(settings.auction as Parameters<typeof weeklyLine>[0]),
    // business days to pay for a vehicle won
    payDays: Number((settings.auction as { payment_days?: number } | undefined)?.payment_days) || 3,
    // our mobile mechanic: whether it's taking bookings, and its fee (including GST)
    mechanic: { on: mechanicOn(settings.selling as { mechanic?: unknown }), fee: mechanicFee(settings.selling as { mechanic_fee?: unknown }) },
    // what we sell and where it's kept (settings selling.categories / selling.states): the app's wording follows them;
    // unregisteredOnly: every truck is sold unregistered (selling.unregistered_only), so there's no registration filter
    sell: { categories: sellCategories(settings.selling as { categories?: unknown }), states: sellStates(settings.selling as { states?: unknown }),
      unregisteredOnly: unregisteredOnly(settings.selling as { unregistered_only?: unknown }) },
    // Tyrebiter the Trade Me way (migrations 44 to 53): members list their own, buyers pay sellers directly, and the
    // balance (its top-up minimum and fees) authenticates them
    marketplace: isMarketplace(settings.selling as Parameters<typeof isMarketplace>[0]),
    balance: balanceRules(settings.balance as Parameters<typeof balanceRules>[0]),
    // what listing costs (packages by price band, extras, parts), for the app's List an item: the same public settings
    // the website's sell page reads (listingPlans.ts works the prices out from them)
    prices: (({ packages, package_bands, extras, parts, free_relist_days, private_limit }) => ({ packages, package_bands, extras, parts, free_relist_days, private_limit }))(
      (settings.selling || {}) as Record<string, unknown>),
  }, {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600", "CDN-Cache-Control": "public, s-maxage=300" },
  });
}
