import { CompareTray } from "@/components/Compare";
import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Fraunces } from "next/font/google";
import "./globals.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { env } from "@/lib/env";
import { ViewerProvider } from "@/components/Viewer";
import { Tracker } from "@/components/Tracker";
import { ErrorReporter } from "@/components/ErrorReporter";
import { SiteSettingsProvider } from "@/components/SiteSettings";
import { getAdBannersCached, getSettingsCached } from "@/lib/cache";
import { AdsProvider } from "@/components/ads/AdsContext";
import { adSettings } from "@/lib/ads";
import { auctionFormat, weeklyLine } from "@/lib/auctionFormat";
import { navMenus, sellCategories, sellStates, unregisteredOnly } from "@/lib/vehicles";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-jakarta" });
const APP_STORE_ID = /id(\d{6,12})/.exec(process.env.NEXT_PUBLIC_APP_STORE_URL || "")?.[1];
const fraunces = Fraunces({ subsets: ["latin"], style: ["italic"], weight: ["500", "600"], variable: "--font-fraunces" });

export const metadata: Metadata = {
  title: { default: "Tyrebiter · Buy and sell anything with tyres", template: "%s · Tyrebiter" },
  description: "Cars, trucks, motorbikes, boats, caravans, parts and more, listed by their owners all over Australia. Bid, Buy Now or make an offer, then pay the seller directly. No buyer fees.",
  metadataBase: new URL(env.siteUrl),
  // iPhone Safari shows an "Open in the app" banner once the app is on the App Store.
  ...(APP_STORE_ID ? { itunes: { appId: APP_STORE_ID } } : {}),
};

export const viewport: Viewport = { themeColor: "#FFFFFF", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [settings, banners] = await Promise.all([getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>)), getAdBannersCached().catch(() => [])]);
  const selling = settings.selling as { categories?: unknown; states?: unknown; unregistered_only?: unknown } | undefined;
  const cats = sellCategories(selling), states = sellStates(selling);
  return (
    <html lang="en-AU" className={`${jakarta.variable} ${fraunces.variable}`}>
      <body>
        <ViewerProvider>
        <SiteSettingsProvider liveOnly={settings.auction?.live_only === true} categories={cats} states={states} unregOnly={unregisteredOnly(selling)}
          format={auctionFormat(settings.auction as Parameters<typeof auctionFormat>[0])} weekly={weeklyLine(settings.auction as Parameters<typeof weeklyLine>[0])}>
        <AdsProvider settings={adSettings(settings.ads)} banners={banners}>
        {env.testMode && (
          <div className="demo">Test mode: <b>no real payments, SMS or ID checks.</b> Use SMS code 123456.</div>
        )}
        <Header menus={navMenus(cats)} />
        <main className="page">{children}</main>
        <Footer />
        <CompareTray />
        <Tracker />
        <ErrorReporter />
        </AdsProvider>
        </SiteSettingsProvider>
        </ViewerProvider>
      </body>
    </html>
  );
}
