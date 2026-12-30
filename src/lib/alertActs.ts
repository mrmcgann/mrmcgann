// What a member can do from an alert itself (migration 174; register section 128), as the reference site's app lets them bid
// again or answer a question from its notifications, on the phone and on a watch. alert_act() works out which one an alert
// has as it's queued (notifications.act: { do, and which listing, question, chat or offer }), the push carries it, and each app
// has the buttons here for it. A button that would bid, buy or answer an offer only opens that step on a screen: nobody
// ever bids or buys from the alert itself. A question and a chat's message are answered in place, typed or dictated.
// Pure: both apps' and the watch's through shared.json's words.acts (blanks in {braces}).

/** What an alert's about, for its buttons: alert_act()'s `do`. */
export type AlertDo = "again" | "bid" | "answer" | "reply" | "offer" | "counter" | "offers";

/** What pressing one does: opens a step of the listing (or of theirs), or sends what's typed. */
export type AlertPress = "bid" | "accept" | "decline" | "counter" | "write";

export interface AlertButton { press: AlertPress; label: string; send?: string; hint?: string }

export const ALERT_BUTTONS: Record<AlertDo, AlertButton[]> = {
  // outbid, and a listing they're watching that closes soon: the bid step, with their next bid in it
  again: [{ press: "bid", label: "Bid again" }],
  bid: [{ press: "bid", label: "Place bid" }],
  // a buyer's question on their listing, and a message in a live chat
  answer: [{ press: "write", label: "Answer", send: "Send", hint: "Everyone sees it on the listing" }],
  reply: [{ press: "write", label: "Reply", send: "Send", hint: "Write a message" }],
  // a seller's Fixed Price Offer or counter-offer to them, and a buyer's offer on their listing: each asks first
  offer: [{ press: "accept", label: "Accept" }, { press: "decline", label: "No thanks" }],
  counter: [{ press: "accept", label: "Accept" }, { press: "decline", label: "No thanks" }],
  offers: [{ press: "accept", label: "Accept" }, { press: "counter", label: "Counter-offer" }, { press: "decline", label: "Decline" }],
};

/** What's said after an answer that was typed in the alert: that it went (Android's alert stays till it's told), or why it didn't, with what they wrote so it isn't lost. */
export const ALERT_SAID = {
  answered: "Your answer's on the listing.",
  replied: "Sent.",
  answerFailed: "Your answer didn't go",
  replyFailed: "Your message didn't go",
  /** the API's own words, then theirs */
  failedLine: "{why} You wrote: “{text}”",
  logIn: "Log in to Tyrebiter, then answer it there.",
  empty: "There was nothing to send.",
} as const;

/** What an alert says when what was typed in it didn't go: the title, and why with what they wrote (if they wrote anything). */
export function alertFailed(act: "answer" | "reply", why: string, text: string): { title: string; body: string } {
  const wrote = text.trim();
  // each blank once, whatever's in them
  const body = wrote ? ALERT_SAID.failedLine.replace(/\{(why|text)\}/g, (_, blank: string) => (blank === "why" ? why : wrote)) : why;
  return { title: act === "answer" ? ALERT_SAID.answerFailed : ALERT_SAID.replyFailed, body };
}
