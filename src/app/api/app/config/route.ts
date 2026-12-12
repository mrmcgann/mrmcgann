import { getSettingsCached } from "@/lib/cache";
import { env, has } from "@/lib/env";
import { appConfig } from "@/lib/appConfig";

// Settings the app reads at start-up (src/lib/appConfig.ts). "minVersion" (settings key "app") lets us ask people on a
// very old build to update, e.g. after a change to the terms or the API:
//   update settings set value = '{"min_ios":"1.2.0","min_android":"1.2.0"}' where key = 'app';
export async function GET() {
  const settings = await getSettingsCached();
  return Response.json(appConfig(settings, {
    siteUrl: env.siteUrl, phone: env.phone, supportEmail: env.supportEmail, legalName: env.legalName, abn: env.abn, testMode: env.testMode,
    stripe: has.stripe && Boolean(env.stripePublishable), sms: has.twilioVerify,
    iosStore: process.env.NEXT_PUBLIC_APP_STORE_URL || null, androidStore: process.env.NEXT_PUBLIC_PLAY_STORE_URL || null,
  }), {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600", "CDN-Cache-Control": "public, s-maxage=300" },
  });
}
