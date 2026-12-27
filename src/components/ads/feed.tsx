import type { ReactNode } from "react";
import { AdSlot } from "@/components/ads/AdSlot";

/** Search results and catalogue grids with the "search" spot between the trucks, the way the reference site puts an ad in its
 *  results: after the 3rd truck on a phone (one column), after the 6th on anything wider (two or three full rows), and
 *  again after the 18th. Each spans the grid's whole row (`.grid > .ad`). Only between trucks, never after the last. */
export function withFeedAds(items: ReactNode[]): ReactNode[] {
  const out: ReactNode[] = [];
  items.forEach((item, i) => {
    out.push(item);
    if (i === 2 && items.length > 3) out.push(<AdSlot key="ad-feed-phone" spot="search" only="phone" />);
    if (i === 5 && items.length > 6) out.push(<AdSlot key="ad-feed-wide" spot="search" only="wide" />);
    if (i === 17 && items.length > 18) out.push(<AdSlot key="ad-feed-more" spot="search" n={1} />);
  });
  return out;
}
