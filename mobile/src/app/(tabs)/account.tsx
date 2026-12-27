import { useMarket } from "~/lib/session";
import { AgentAccount } from "~/ui/AgentAccount";
import { MyTyrebiter } from "~/ui/MyTyrebiter";

/** The My Tyrebiter tab (the reference site's account pages), or, with selling.model 'agent', the agent model's account screen. */
export default function Account() {
  return useMarket() ? <MyTyrebiter /> : <AgentAccount />;
}
