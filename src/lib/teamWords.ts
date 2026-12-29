// Team log-ins (migration 80): a business's staff on its dealer dashboard with log-ins of their own, each with a role,
// the way the reference site's dealer tool users (and eBay's Team access) work. The roles and what each can use are word for word
// with the database's (dealer_rights(), dealer_role_name(), dealer_role_can(): tests/unit/team.test.mjs). Pure: the
// website's pages read them.
import { securityDate } from "./authWords.ts";
import { leadStatusName } from "./dealerWords.ts";

export type TeamRole = "owner" | "manager" | "sales" | "stock";
/** What a part of the dealer dashboard needs: its numbers (every role), the inbox, stock uploads, 360° spins (every
 *  role, as each of the reference site's roles with its 360° spins app: migration 88), the business's settings (the enquiry
 *  forms, the stock settings, the feed's key), the team, and the store itself (the owner's). */
export type TeamRight = "reports" | "leads" | "stock" | "spins" | "settings" | "team" | "store";

export const TEAM_ROLES: { id: TeamRole; name: string; can: string; rights: TeamRight[] }[] = [
  { id: "owner", name: "Owner", can: "everything, with the store page, the package and paying for it", rights: ["reports", "leads", "stock", "spins", "settings", "team", "store"] },
  { id: "manager", name: "Manager", can: "everything on the dealer dashboard: the inbox, live chat, watchlist offers, stock uploads, the online shop, top picks, 360° spins, the enquiry forms and the team",
    rights: ["reports", "leads", "stock", "spins", "settings", "team"] },
  { id: "sales", name: "Sales", can: "the dashboard and reports, the inbox and live chat (the emails, chats and questions buyers send), watchlist offers and 360° spins", rights: ["reports", "leads", "spins"] },
  { id: "stock", name: "Stock", can: "the dashboard and reports, stock uploads, the online shop, top picks and 360° spins", rights: ["reports", "stock", "spins"] },
];

/** The roles someone can be invited with (the owner is the business's own account). */
export const INVITE_ROLES = TEAM_ROLES.filter((r) => r.id !== "owner");

export const roleName = (id: string | null | undefined) => TEAM_ROLES.find((r) => r.id === id)?.name ?? "";
/** What a role can use, as a sentence starts it ("Everything on the dealer dashboard: …"). */
export const roleCan = (id: string | null | undefined) => {
  const can = TEAM_ROLES.find((r) => r.id === id)?.can ?? "";
  return can ? can[0].toUpperCase() + can.slice(1) : "";
};

/** What each page of the dealer dashboard needs: the menu shows a page only to a role that has it, and the page says
 *  so to anyone who comes to it without. */
export const DEALER_PAGE_RIGHTS: [string, TeamRight][] = [
  ["/dealer/inbox", "leads"], ["/dealer/chat", "leads"], ["/dealer/offers", "leads"], ["/dealer/special-offers", "settings"], ["/dealer/enquiry-forms", "settings"], ["/dealer/listing-text", "settings"], ["/dealer/services", "settings"], ["/dealer/locations", "settings"], ["/dealer/makes", "settings"], ["/dealer/top-picks", "stock"], ["/dealer/upload", "stock"], ["/dealer/shop", "stock"],
  ["/dealer/spins", "spins"], ["/dealer/software", "settings"],
];

/** The right a dealer dashboard page needs (its numbers, for every other page). */
export function pageRight(path: string): TeamRight {
  return DEALER_PAGE_RIGHTS.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1] ?? "reports";
}

/** Who the member is to a business (GET /api/dealer/access: dealer_access()). */
export interface DealerAccess {
  store: number; slug: string; name: string; owner: string; role: TeamRole; rights: TeamRight[]; team: number | null;
}

export const hasRight = (a: Pick<DealerAccess, "rights"> | null | undefined, right: TeamRight) => !!a?.rights?.includes(right);

/** dealer_team(): everyone on it; for the owner and managers, the invitations waiting, everyone's email and the activity. */
export interface TeamPerson { id: string; name: string; member: string | null; email?: string | null }
export interface TeamMember extends TeamPerson { team: number; role: TeamRole; joined_at: string; you: boolean }
export interface TeamInvite { id: number; email: string; role: TeamRole; invited_at: string; sent_at: string; expires_at: string; by: string | null }
export interface TeamActivity { id: number; at: string; action: string; detail: Record<string, unknown>; who: string }
export interface DealerTeam {
  store: { id: number; name: string; slug: string }; role: TeamRole; rights: TeamRight[]; manage: boolean; limit: number;
  owner: TeamPerson; members: TeamMember[]; invites: TeamInvite[] | null; activity: TeamActivity[] | null;
}

/** team_invites(): the member's own invitations, and the team they're on. */
export interface MyInvite {
  id: number; role: TeamRole; can: string; invited_at: string; expires_at: string; by: string | null;
  store: { name: string; slug: string; logo_path: string | null; suburb: string | null; state: string | null };
}
export interface MyTeams {
  invites: MyInvite[];
  team: { id: number; role: TeamRole; can: string; joined_at: string; store: { name: string; slug: string; logo_path: string | null } } | null;
  owner: boolean;
}

/** A day in words ("21 December 2026"), Brisbane's, with fixed month names. */
export const teamDay = (iso: string) => securityDate(iso);

export const TEAM_PAGE = {
  title: "Your team",
  menu: "Team",
  lede: "Give the people who work for your business their own log-in to this dashboard, each with a role. They use their own Tyrebiter account, so nobody shares a password.",
  ledeMember: (store: string, role: string) => `You're on the ${store} team as ${role}. Its owner and managers choose who's on it.`,
  invite: "Invite someone",
  email: "Their email address",
  emailHint: "The email they log in to Tyrebiter with, or will sign up with.",
  role: "Their role",
  send: "Send invitation",
  sending: "Sending…",
  sent: (email: string) => `Invitation sent to ${email}. It's open for 14 days.`,
  people: "On the team",
  owner: "Owner",
  you: "(you)",
  joined: (iso: string) => `Joined ${teamDay(iso)}`,
  places: (used: number, limit: number) => `${used} of ${limit} places used, counting invitations waiting.`,
  roleFor: (name: string) => `${name}'s role`,
  remove: "Remove",
  removeAsk: (name: string) => `Remove ${name} from the team? They'll lose access to this dashboard straight away.`,
  removeYes: "Yes, remove them",
  keep: "Keep them",
  removed: (name: string) => `${name} is no longer on the team.`,
  changed: (name: string, role: string) => `${name} is now ${role}.`,
  leave: "Leave this team",
  leaveAsk: (store: string) => `Leave the ${store} team? You'll lose access to its dealer dashboard straight away.`,
  leaveYes: "Yes, leave",
  stay: "Stay",
  invites: "Invitations waiting",
  noInvites: "No invitations waiting.",
  sentBy: (by: string | null, iso: string) => (by ? `Sent by ${by} on ${teamDay(iso)}` : `Sent on ${teamDay(iso)}`),
  openUntil: (iso: string) => `Open until ${teamDay(iso)}`,
  again: "Send again",
  sentAgain: (email: string) => `Sent to ${email} again.`,
  cancel: "Cancel invitation",
  cancelled: (email: string) => `The invitation to ${email} is cancelled.`,
  activity: "Recent activity",
  activityHint: "What each person did on this dashboard, newest first. Kept for 12 months.",
  noActivity: "Nothing yet.",
  roles: "What each role can use",
};

/** One line of the activity list: who did what ("Sue Staff answered a question on the 2019 Toyota HiLux SR5"). */
export function activityLine(a: Pick<TeamActivity, "who" | "action" | "detail">): string {
  const d = a.detail || {};
  const s = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
  const about = s("title") ? ` about the ${s("title")}` : "";
  const what = (() => {
    switch (a.action) {
      case "invite": return `invited ${s("email")} as ${roleName(s("role"))}`;
      case "invite_again": return `sent the invitation to ${s("email")} again`;
      case "invite_cancel": return `cancelled the invitation to ${s("email")}`;
      case "join": return `joined the team as ${roleName(s("role"))}`;
      case "decline": return "declined the invitation";
      case "role": return `made ${s("name")} ${roleName(s("role"))}`;
      case "remove": return `removed ${s("name")} from the team`;
      case "leave": return d.own_store === true ? "left the team to open a store of their own" : "left the team";
      case "lead": return s("status") ? `marked an email${about} as ${leadStatusName(s("status"))}` : `wrote a note on an email${about}`;
      case "answer": return `answered a question on the ${s("title") || "listing"}`;
      case "forms": return "changed the enquiry forms";
      case "listing_text": return "changed the standard listing text";
      // 360° spins (migration 88)
      case "spin": return `added a 360° spin to the ${s("title") || "listing"}`;
      case "spin_again": return `made the 360° spin of the ${s("title") || "listing"} again`;
      case "spin_remove": return `took the 360° spin off the ${s("title") || "listing"}`;
      // 360° spins of the inside (migration 136)
      case "inside": return `added a 360° photo of the inside to the ${s("title") || "listing"}`;
      case "inside_again": return `took the 360° photo of the inside of the ${s("title") || "listing"} again`;
      case "inside_remove": return `took the 360° photo of the inside off the ${s("title") || "listing"}`;
      // hotspots and the background blur (migration 144)
      case "spot": {
        const where = s("place") === "inside" ? `the inside of the ${s("title") || "listing"}` : `the 360° spin of the ${s("title") || "listing"}`;
        return s("op") === "change" ? `changed the hotspot "${s("label")}" on ${where}` : `added the hotspot "${s("label")}" to ${where}`;
      }
      case "spot_remove": return `took the hotspot "${s("label")}" off ${s("place") === "inside" ? "the inside of" : "the 360° spin of"} the ${s("title") || "listing"}`;
      case "spin_blur": return `blurred the background of the 360° spin of the ${s("title") || "listing"}`;
      case "spin_blur_off": return `took the blur off the 360° spin of the ${s("title") || "listing"}`;
      case "spin_blur_setting": return d.on === true ? "set new 360° spins to be blurred" : "set new 360° spins not to be blurred";
      // live chat (migration 137): on or off, and stopping a member chatting with the business
      case "chat_settings": return d.on === true ? "turned live chat on" : "turned live chat off";
      case "chat_block": return `stopped a member chatting with the business${about}`;
      case "chat_unblock": return `let a member chat with the business again${about}`;
      // dealer services (migration 107), and top picks (migration 108)
      case "services": return "changed the dealer services";
      case "top_picks": return "changed the top picks";
      // other locations (migration 109): the other store by its name; our team's, Tyrebiter's
      case "location_ask": return `asked ${s("store")} to link your stores`;
      case "location_cancel": return `cancelled the ask to ${s("store")}`;
      case "location_answer": return d.accept === true ? `linked your store with ${s("store")}` : `declined ${s("store")}'s ask to link your stores`;
      case "location_leave": return "unlinked your store from its other locations";
      // authorised makes (migration 111): the make and what for; our team's decisions, Tyrebiter's
      case "make_ask": return `asked us to check ${s("make")} (${s("kind")})`;
      case "make_cancel": return `cancelled the ask to check ${s("make")} (${s("kind")})`;
      case "make_remove": return `took ${s("make")} (${s("kind")}) off the store's authorised makes`;
      case "make_decision": return s("decision") === "approve" ? `added ${s("make")} (${s("kind")}) to the store's authorised makes`
        : s("decision") === "decline" ? `couldn't add ${s("make")} (${s("kind")}) to the store's authorised makes`
        : `took ${s("make")} (${s("kind")}) off the store's authorised makes`;
      // special and finance offers, and the lenders they're with (migration 163); our team's decisions, Tyrebiter's
      case "listing_offer": return `${d.new === true ? "made" : "changed"} the ${s("kind")} offer "${s("name")}"`;
      case "listing_offer_remove": return `took the ${s("kind")} offer "${s("name")}" away`;
      case "listing_offer_off": return `took the ${s("kind")} offer "${s("name")}" off your listings`;
      case "lender_ask": return `asked us to check the lender ${s("name")}`;
      case "lender_off": return `took the lender ${s("name")} off the list`;
      case "lender_decision": return s("decision") === "approve" ? `checked the lender ${s("name")}, so its offers can show`
        : s("decision") === "decline" ? `couldn't add the lender ${s("name")}` : `took the lender ${s("name")} off the list`;
      // its pin on the map (migration 166), taken off by our team
      case "pin_off": return "took your pin off the map";
      case "stock_file": return s("name") ? `brought in the stock file ${s("name")}` : "brought in a stock file";
      case "stock_settings": return "changed the stock settings";
      case "feed_key": return "made a new key for the dealer feed";
      case "feed_key_remove": return "took the dealer feed's key away";
      case "api_connect": return `connected the software ${s("name")}`;
      case "api_disconnect": return `switched off the software ${s("name")}`;
      // a watchlist offer (migration 84): how many it went to and what, never who
      case "offer": {
        const n = typeof d.n === "number" ? d.n : 0;
        return `sent an offer (${s("what") || "an offer"}) to the ${n === 1 ? "member" : `${n} members`} watching the ${s("title") || "listing"}`;
      }
      default: return "made a change";
    }
  })();
  // done by the business's connected software (the partner API, migration 81): the software's name, not its owner's;
  // done by our team (a connection switched off, migration 106): Tyrebiter, never the staff member's name
  if (s("via")) return `${s("via")} (software) ${what}`;
  return d.tyrebiter === true ? `Tyrebiter ${what}` : `${a.who || "Someone"} ${what}`;
}

/** The member's own page of business teams (/account/teams). */
export const TEAMS_PAGE = {
  title: "Business teams",
  menu: "Business teams",
  lede: "When a business on Tyrebiter invites you to its team, it's here. You use its dealer dashboard with your own log-in.",
  invites: "Invitations",
  none: "No invitations waiting. A business invites you with the email you log in with.",
  invitedAs: (store: string, role: string) => `${store} has invited you to its team as ${role}.`,
  by: (name: string) => `Sent by ${name}.`,
  canUse: (can: string) => `You'd be able to use ${can}.`,
  openUntil: (iso: string) => `Open until ${teamDay(iso)}.`,
  accept: "Accept",
  decline: "Decline",
  declined: (store: string) => `You've declined the ${store} invitation.`,
  joined: (store: string) => `You're on the ${store} team.`,
  yours: "Your team",
  onTeam: (store: string, role: string) => `You're on the ${store} team as ${role}.`,
  canNow: (can: string) => `You can use ${can}.`,
  open: "Open its dealer dashboard",
  leave: "Leave this team",
  leaveAsk: (store: string) => `Leave the ${store} team? You'll lose access to its dealer dashboard straight away.`,
  leaveYes: "Yes, leave",
  stay: "Stay",
  left: (store: string) => `You've left the ${store} team.`,
  ownStore: "You have a store of your own, so you can't join another business's team with this account.",
  oneTeam: (store: string) => `You're on the ${store} team. To accept another business's invitation, leave that team first.`,
  loading: "Loading…",
  failed: "Your teams didn't load.",
  again: "Try again",
};

/** The dealer dashboard's own lines for a team member: whose dashboard it is, and a page their role doesn't include. */
export const TEAM_SHELL = {
  onTeam: (store: string, role: string) => `${store} · ${role}`,
  noRight: "Your role on this team doesn't include this page. Ask its owner or a manager.",
  invites: "Invited to a business's team? See your invitations",
  settingsOnly: "The stock settings, the feed and its key are for the business's owner and managers to change.",
};
