// The alerts a member chooses, by kind and channel (profiles.notify; /api/notify-settings keeps exactly these kinds).
// Pure: the website and the app.

export const ALERT_KINDS = ["outbid", "ending", "won", "question", "chat", "searches", "favourites", "price_drop", "fixed_offer", "watch_offer", "discover", "dealer_reply", "suggestions", "marketing"] as const;
export type AlertChannel = "sms" | "email" | "push";
export type AlertPrefs = Record<string, { sms?: boolean; email?: boolean; push?: boolean } | undefined>;

/** The emails that promote listings, off until the member ticks for them (the Spam Act's express consent): the weekly
 *  newsletter (queue_newsletter()) and Listings you might like by email (migration 135: suggest_emails_due()). The
 *  database keeps a record of each yes and no (email_consents). */
export const OFF_BY_DEFAULT: readonly string[] = ["marketing", "suggestions"];

/** A kind the member hasn't set does what the database does with it: email and push on, SMS off (queue_notice_many(),
 *  push_wanted()). News and Listings you might like are off until they choose them (OFF_BY_DEFAULT). */
export function alertDefault(kind: string, ch: AlertChannel): boolean {
  if (OFF_BY_DEFAULT.includes(kind)) return false;
  return ch !== "sms";
}

/** The ways a member can hear from us. The marketplace sends email and push only, the way the reference site sends its alerts,
 *  never a text (migration 55: the database won't queue one); the agent model kept SMS. */
export function alertChannels(marketplace: boolean): AlertChannel[] {
  return marketplace ? ["push", "email"] : ["push", "sms", "email"];
}

/** What the member gets for this kind on this channel: what they set, else the default (never SMS in the marketplace). */
export function alertOn(prefs: AlertPrefs | null | undefined, kind: string, ch: AlertChannel, marketplace = false): boolean {
  if (marketplace && ch === "sms") return false;
  const v = prefs?.[kind]?.[ch];
  return typeof v === "boolean" ? v : alertDefault(kind, ch);
}

/** The alerts a marketplace member can choose, in the order the settings list them: [kind, what it's for]. */
export const MARKET_ALERT_ROWS: [string, string][] = [
  ["outbid", "You've been outbid"], ["ending", "Watchlist reminders: something you're watching closes soon"], ["won", "You've won or bought something"],
  ["question", "Questions: a new one on your listing, or an answer to yours"],
  ["chat", "Live chat: a business replies to you, or a buyer's waiting on your business"], ["searches", "New matches for a saved search: an alert as they go up, and an email once a day at most"],
  ["favourites", "A favourite seller lists something new"], ["price_drop", "Price drop on a watched listing"],
  ["fixed_offer", "Fixed Price Offers on listings you bid on or watched"],
  ["watch_offer", "Offers from businesses on listings you watch"],
  ["discover", "Emails from businesses whose listings you watch or keep looking at"],
  ["dealer_reply", "Automatic replies from businesses you email"],
  ["suggestions", "Listings you might like: an email each week of new ones picked for you"], ["marketing", "News and featured listings"],
];

/** Alerts that only ever come by email (a business's automatic reply, migration 79, its offers to the members watching
 *  its listings, migration 84, the way the reference site sends them, Listings you might like by email, migration 135, and the
 *  emails about a business whose listings a member watches or keeps looking at, migration 148): the app shows no push
 *  switch for them. */
export const EMAIL_ONLY_ALERTS: readonly string[] = ["watch_offer", "discover", "dealer_reply", "suggestions"];

/** Under the marketplace's alert settings: what always goes out, and how. */
export const MARKET_ALERT_NOTE =
  "Messages about what you buy and sell always go out, by email and on the Tyrebiter app. Choose push alerts in the app. We send alerts as fast as we can, but delivery isn't guaranteed, so keep an eye on anything you really want.";
