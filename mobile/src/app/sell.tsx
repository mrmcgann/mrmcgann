import { useMarket } from "~/lib/session";
import { AgentSell } from "~/ui/AgentSell";
import { MarketListings } from "~/ui/MarketListings";

/** My listings on the marketplace (the reference site's Selling, Sold and Unsold), or the agent model's selling screen. */
export default function Sell() {
  return useMarket() ? <MarketListings /> : <AgentSell />;
}
