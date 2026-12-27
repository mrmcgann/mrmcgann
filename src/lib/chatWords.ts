// Live chat (migration 137; register section 86): a buyer on a live listing of a business whose store is on show chats
// with the people on its team who answer its inbox, the way the reference site's dealers offer live chat on their listings
// through its Drive Chat integration (answered by the dealer's own team). Built here, never an outside service's script:
// the business's team answers from the dealer dashboard's Live chat page; nobody's a bot, and each answer says who on
// the team wrote it; it's never a pop-up. The rules are the database's (chat_start(), chat_send() and the rest); these
// are its limits and words, word for word (tests/unit/chat.test.mjs holds them to the migration), shared with the API
// (shared.json "chat") and both apps (shared.json words.chat, app.json's chat cases). Pure and import-free.

/** chat_limits() in the database, word for word (its keys in snake_case there), and how often a chat that's open asks
 *  what's new: every 3 seconds, every 10 once nothing's happened for 2 minutes; the team's list every 5 seconds, and
 *  the team saying they're answering every 30 (they show as away 90 seconds after the last). */
export const CHAT_LIMITS = {
  message: 1000, greeting: 200, startsADay: 10, burst: 30, burstMinutes: 10, most: 500,
  onlineSeconds: 90, hereSeconds: 60, tellAfterSeconds: 60, tellEveryMinutes: 10, idleDays: 30, keepDays: 365,
  note: 500, why: 300,
  poll: 3, pollQuiet: 10, quietAfter: 120, listPoll: 5, here: 30,
} as const;

/** A message as the database keeps it (chat_clean()): each line break one \n, tabs as spaces, no other control
 *  characters, at most one empty line in a row, and no spaces or empty lines at either end. Trims by counting, never a
 *  pattern anchored at the end (CodeQL's polynomial patterns). */
export function chatClean(s: unknown): string {
  const t = String(s ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\x00-\x08\x0B-\x1F\x7F]/g, "").replace(/\n{3,}/g, "\n\n");
  let a = 0, b = t.length;
  while (a < b && (t[a] === " " || t[a] === "\n")) a++;
  while (b > a && (t[b - 1] === " " || t[b - 1] === "\n")) b--;
  return t.slice(a, b);
}

/** How long it is as the database counts it (characters, not UTF-16 halves: an emoji is one). */
export const chatLength = (s: string) => Array.from(s).length;

/** What's wrong with a message (chat_body_check()), null when nothing is. */
export function chatProblem(body: unknown): string | null {
  const t = chatClean(body);
  if (!t) return "Write a message first.";
  if (chatLength(t) > CHAT_LIMITS.message) return "A message is up to 1,000 characters.";
  return null;
}

/** A greeting as the database keeps it (one line: each run of spaces and line breaks one space, none at the ends), and
 *  what's wrong with it first, as dealer_chat_save() says it. */
export function greetingClean(s: unknown): string {
  return String(s ?? "").split(/\s+/).filter(Boolean).join(" ");
}

/** Why someone can't start a chat (chat_why_not()), in chat_why_words()' words. */
export type ChatWhy = "login" | "off" | "closed" | "own" | "suspended" | "blocked";
export const CHAT_WHY: Record<ChatWhy, string> = {
  login: "Log in to chat.",
  off: "This business isn't taking chats right now. You can email them from the listing.",
  closed: "You can chat with a business while its listing is live.",
  own: "That's your own business's listing.",
  suspended: "Your account is suspended, so you can't chat. Contact us.",
  blocked: "You can't chat with this business. You can still email them from the listing.",
};

/** What's wrong, when someone reports a chat (chat_report()), in the order they're offered. */
export const CHAT_REPORT_REASONS: [string, string][] = [
  ["scam", "It looks like a scam"], ["abuse", "Abusive or threatening"], ["spam", "Spam"], ["other", "Something else"],
];

/** Who ended a chat (closed_by, and an "ended" note's body). */
export type ChatEnder = "buyer" | "team" | "staff" | "idle";

/** The buyer's side: the button on a listing, the chat itself, and their chats (My Tyrebiter → Chats). Sentences with
 *  blanks ({store}, {title}, {name}, {n}) as fillChat() fills them, so both apps say them the same. */
export const CHAT_WORDS = {
  button: "Chat with {store}",
  online: "Online now",
  offline: "Leave a message",
  title: "Chat with {store}",
  about: "About the {title}",
  people: "People from {store} answer here, never a bot.",
  away: "Nobody's answering right now. Send a message and they'll reply here; we'll let you know when they do.",
  placeholder: "Write a message",
  send: "Send",
  sending: "Sending…",
  share: "Share my mobile and email",
  shareAsk: "Share your mobile and email with {store}? They'll see them in this chat and in their inbox.",
  shareYes: "Yes, share them",
  notNow: "Not now",
  shared: "You shared your mobile and email.",
  end: "End chat",
  endAsk: "End this chat? Nothing more can be written in it. You can start a new one from the listing.",
  endYes: "Yes, end it",
  keep: "Keep chatting",
  newChat: "Start a new chat",
  report: "Report this chat",
  reportLede: "Tell our team what's wrong. They read a chat only when it's reported, and look the next business day.",
  reportNote: "What happened",
  reportSend: "Send report",
  reported: "Reported. Our team will look at it.",
  seen: "Seen",
  logIn: "Log in to chat",
  loading: "Getting the chat…",
  failed: "The chat didn't load.",
  again: "Try again",
  close: "Close",
  safe: "Never pay before you've seen it, and keep your bank and card details out of chats.",
  safeLink: "How to buy safely",
  listing: "See the listing",
  chats: "Chats",
  chatsLede: "Your chats with businesses about their listings. They're kept for 12 months after the last message.",
  menuSub: "With businesses, about their listings",
  none: "No chats yet. You can chat with a business from its live listings.",
  browse: "Browse listings",
  pick: "Choose a chat to read it.",
  you: "You",
  unread: "{n} new",
  ended: "Ended",
  open: "Open",
} as const;

/** What the team sees on the dealer dashboard's Live chat page (the website's only). */
export const DEALER_CHAT_PAGE = {
  title: "Live chat",
  menu: "Live chat",
  lede: "Buyers chat with your team from your live listings. Answer here: buyers see your first name beside each answer. Every chat is in your inbox too.",
  available: "I'm answering chats",
  availableHint: "Buyers see you're online while this page is open. Close it and you show as away within a minute and a half.",
  onlineNow: "Online now: {names}.",
  nobody: "Nobody's online: buyers can still leave a message, and the team hears about it a minute later.",
  waiting: "Waiting",
  open: "Open",
  ended: "Ended",
  noneWaiting: "Nobody's waiting on an answer.",
  noneOpen: "No open chats.",
  noneEnded: "No ended chats.",
  pick: "Choose a chat to read it.",
  off: "Live chat is off, so buyers can't start a chat. Turn it on below.",
  offTeam: "Live chat is off, so buyers can't start a chat. Your business's owner or a manager can turn it on.",
  notLive: "Your store isn't on show, so buyers can't chat with you yet.",
  reply: "Write a reply",
  send: "Send",
  here: "In the chat now",
  gone: "Away",
  answeredBy: "Answered by {name}",
  shared: "{name} shared their mobile and email.",
  member: "Member name: {member}",
  forgotten: "This member deleted their account.",
  aMember: "A member",
  yourTeam: "Your team",
  block: "Stop them chatting with us",
  blockAsk: "Stop this member chatting with your business? This chat ends, and they can't start another. They can still email you from a listing.",
  blockWhy: "Why (only your team sees this)",
  blockYes: "Yes, stop them",
  unblock: "Let them chat again",
  blocked: "Stopped from chatting with you",
  blockedList: "Members stopped from chatting",
  end: "End chat",
  endAsk: "End this chat? Nothing more can be written in it. They can start a new one from the listing.",
  report: "Report this chat",
  inbox: "In your inbox",
  listing: "See the listing",
  back: "Back to your chats",
  settings: "Live chat on your listings",
  settingsLede: "Turn it on and buyers see \"Chat with {store}\" on your live listings. Whoever on your team has the inbox can answer: you, your managers and your sales team.",
  on: "Turn on live chat",
  greeting: "Greeting",
  greetingHint: "The first thing a buyer sees in a chat, up to 200 characters. No phone numbers, emails or websites: buyers have them on the listing.",
  greetingPlaceholder: "Hi! Ask us anything about this one.",
  save: "Save",
  saving: "Saving…",
  saved: "Saved.",
  rules: "Answer honestly and promptly, keep it about what you're selling, and never send marketing to someone who didn't ask. Like everything you write to buyers, never say they have no refunds, returns, warranty or guarantees, or that it's sold as is: their rights under the Australian Consumer Law apply whatever you write.",
} as const;

/** What our team sees of a chat someone reported (/admin/chats/:id), opened from the queue: only then, and for 90 days
 *  after they dealt with it. */
export const CHAT_STAFF = {
  back: "Back to the queue",
  title: "Chat reported",
  lede: "Our team reads a chat only once someone in it reports it. Read what was said, then say it looks fine or end it, saying what you checked or why: every report waiting on it closes.",
  missing: "This chat isn't there to read: nobody's reported it, or it was dealt with more than 90 days ago.",
  between: "Between {buyer} and {store}",
  about: "About the {title}",
  started: "Started {when}",
  ended: "Ended {when}",
  open: "Still open",
  shared: "The buyer shared their mobile and email.",
  blocked: "The business has stopped the buyer chatting with it.",
  forgotten: "The buyer has deleted their account: their words are gone.",
  messages: "What was said",
  reports: "Reports",
  by: { buyer: "the buyer", team: "the business" } as Record<string, string>,
  reportLine: (reason: string, by: string, when: string) => `${reason}, from ${by}, ${when}`,
  dealtLine: (outcome: string, who: string, when: string, note: string) =>
    `${outcome === "closed" ? "Ended" : "Looks fine"}: ${who}, ${when}${note ? `: ${note}` : ""}`,
  fine: "Looks fine",
  fineConfirm: "Close the reports and leave the chat as it is?",
  fineWhy: "What you checked (5 to 300 characters)",
  close: "End the chat",
  closeConfirm: "End the chat and close the reports? Both sides see that Tyrebiter ended it.",
  closeWhy: "Why (5 to 300 characters)",
  member: "Their page",
  listing: "Its staff page",
  store: "The store",
} as const;

/** A sentence's blanks filled ({store}, {title}, {name}, {names}, {member}, {n}); a blank not given stays as it is. */
export function fillChat(s: string, v: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
}

/** Names in a list: "Sam", "Sam and Jo", "Sam, Jo and Kim". */
export function chatNames(names: readonly string[]): string {
  const n = names.filter(Boolean);
  if (n.length <= 1) return n[0] ?? "";
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** Who's online, on the team's page. */
export const onlineLine = (names: readonly string[]) =>
  names.length ? fillChat(DEALER_CHAT_PAGE.onlineNow, { names: chatNames(names) }) : DEALER_CHAT_PAGE.nobody;

/** How a chat ended, as each side reads it: the buyer, the team, our team, or 30 days with nothing written. */
export function chatEndedLine(by: string | null | undefined, side: "buyer" | "team", store: string, buyer: string | null | undefined): string {
  switch (by) {
    case "buyer": return side === "buyer" ? "You ended the chat." : `${buyer || DEALER_CHAT_PAGE.aMember} ended the chat.`;
    case "team": return side === "team" ? "Your team ended the chat." : `${store} ended the chat.`;
    case "staff": return "Tyrebiter ended the chat.";
    case "idle": return `This chat ended after ${CHAT_LIMITS.idleDays} days with no messages.`;
    default: return "This chat has ended.";
  }
}

/** Who wrote a message, as each side reads it: the buyer reads "You" and "Sam at Westside Trucks" (the business's
 *  name alone without a first name); the team reads "Sam" (whoever on the team wrote it, else "Your team") and the
 *  buyer's first name ("A member" without one). */
export function chatFrom(m: { from: string; name?: string | null }, side: "buyer" | "team", store: string, buyer: string | null | undefined): string {
  if (m.from === "team") return side === "buyer" ? (m.name ? `${m.name} at ${store}` : store) : m.name || DEALER_CHAT_PAGE.yourTeam;
  if (m.from === "buyer") return side === "buyer" ? CHAT_WORDS.you : buyer || DEALER_CHAT_PAGE.aMember;
  return "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The date and time of a time on a clock, as numbers. */
function onClock(t: Date, zone: string) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(t).reduce<Record<string, string>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: x.value }), {});
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: p.minute };
}

/** When a message was sent, on the reader's own clock: "3:04 pm" today, "Yesterday, 3:04 pm", "22 Dec, 3:04 pm" this
 *  year, "22 Dec 2025, 3:04 pm" before. */
export function chatWhen(iso: string | null | undefined, zone: string, now: number = Date.now()): string {
  const t = new Date(iso ?? "");
  if (!iso || Number.isNaN(t.getTime())) return "";
  const a = onClock(t, zone), n = onClock(new Date(now), zone);
  const time = `${a.h % 12 || 12}:${a.min} ${a.h < 12 ? "am" : "pm"}`;
  const day = (x: { y: number; m: number; d: number }) => Date.UTC(x.y, x.m - 1, x.d) / 86_400_000;
  const back = day(n) - day(a);
  if (back === 0) return time;
  if (back === 1) return `Yesterday, ${time}`;
  return a.y === n.y ? `${a.d} ${MONTHS[a.m - 1]}, ${time}` : `${a.d} ${MONTHS[a.m - 1]} ${a.y}, ${time}`;
}

/** What the API says of its own (shared.json "chat"): the rest are the database's words. */
export const CHAT_SAID = {
  logIn: "Log in to chat.",
  which: "Which chat?",
  whichListing: "Which listing?",
  noStore: "Live chat comes with a store on Tyrebiter.",
};

/** A chat as /api/chats/{id} gives it (chat_doc()). */
export interface ChatMessage { id: number; from: "buyer" | "team" | "note"; name: string | null; body: string; kind: "text" | "shared" | "ended"; at: string; mine: boolean }
export interface ChatDoc {
  id: number; role: "buyer" | "team"; status: "open" | "closed"; started_at: string; last_at: string; last_by: "buyer" | "team";
  closed_at: string | null; closed_by: ChatEnder | null; shared: boolean;
  store: { name: string; slug: string; logo_path: string | null; logo_url?: string | null; colour: string | null; online: boolean; greeting: string | null; on: boolean };
  listing: { id: number | null; title: string; status: string | null; method: string | null; price: number | null; cover_path: string | null; cover_url?: string | null; stock_ref: string | null };
  buyer: { first_name: string | null; member: string | null; here: boolean; blocked: boolean; forgotten: boolean } | null;
  answered_by: string | null; lead: number | null; read: { buyer: number; team: number }; reported: boolean;
  messages: ChatMessage[]; last: number;
}
/** /api/chats/lot/{id} (chat_open()): whether the member can start one, the business, and their open one. */
export interface ChatOpen {
  can: boolean; why: ChatWhy | null;
  store: { name: string; slug: string; logo_path: string | null; logo_url?: string | null; colour: string | null; online: boolean; greeting: string | null; on: boolean } | null;
  chat: ChatDoc | null;
}
/** A line of a list (my_chats(), dealer_chats()). */
export interface ChatLine {
  id: number; status: "open" | "closed"; title: string; lot: number | null; started_at: string; last_at: string; last_by: "buyer" | "team";
  last: { from: "buyer" | "team" | "note"; name: string | null; body: string; kind: string; at: string } | null; unread: number;
  store?: { name: string; slug: string; logo_path: string | null; logo_url?: string | null; colour: string | null };
  cover_path?: string | null; cover_url?: string | null;
  buyer?: { first_name: string | null; member: string | null; forgotten: boolean }; here?: boolean; answered_by?: string | null; closed_by?: ChatEnder | null;
}
export interface DealerChats {
  store: { id: number; name: string; slug: string };
  settings: { on: boolean; greeting: string | null; live: boolean };
  manage: boolean; me: { available: boolean }; online: string[];
  counts: { waiting: number; open: number; closed: number };
  chats: ChatLine[];
  blocked: { chat: number | null; first_name: string | null; member: string | null; at: string; why: string | null }[];
}

/** The last message of a chat in a list, as a line: "You: …", "Sam: …", or what happened. */
export function chatLastLine(l: Pick<ChatLine, "last">, side: "buyer" | "team", store: string, buyer: string | null | undefined): string {
  const m = l.last;
  if (!m) return "";
  if (m.kind === "ended") return chatEndedLine(m.body, side, store, buyer);
  if (m.kind === "shared") return side === "buyer" ? CHAT_WORDS.shared : fillChat(DEALER_CHAT_PAGE.shared, { name: buyer || DEALER_CHAT_PAGE.aMember });
  const who = m.from === "team" ? (side === "buyer" ? m.name || store : m.name || DEALER_CHAT_PAGE.yourTeam) : side === "buyer" ? CHAT_WORDS.you : buyer || DEALER_CHAT_PAGE.aMember;
  return `${who}: ${m.body}`;
}
