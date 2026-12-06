"use client";
import { createContext, useContext } from "react";
import { AD_DEFAULTS, candidates, type AdSettings, type AdSpot, type Banner } from "@/lib/ads";

// Our ad spots' settings and the banners running now (settings key 'ads' and ad_banners, migration 43), passed down
// once from the root layout, like SiteSettings.
type Ads = { settings: AdSettings; banners: Banner[] };
const Ctx = createContext<Ads>({ settings: AD_DEFAULTS, banners: [] });

export function AdsProvider({ settings, banners, children }: Ads & { children: React.ReactNode }) {
  return <Ctx.Provider value={{ settings, banners }}>{children}</Ctx.Provider>;
}

export const useAds = () => useContext(Ctx);

/** Whether a spot shows anything at all (a banner, or the "Ad space" card), the same on the server and in the browser:
 *  the search page only makes room for the rail when it does. */
export function useAdShows(spot: AdSpot) {
  const { settings, banners } = useAds();
  return settings.spots[spot] && (candidates(spot, settings, banners, null).length > 0 || settings.placeholder[spot]);
}
