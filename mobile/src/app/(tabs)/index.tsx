import { useMarket } from "~/lib/session";
import { AgentHome } from "~/ui/AgentHome";
import { MarketDiscover } from "~/ui/MarketDiscover";

/** The Discover tab: the marketplace's (the reference site's) or, with selling.model 'agent', the agent model's home screen. */
export default function Discover() {
  return useMarket() ? <MarketDiscover /> : <AgentHome />;
}
