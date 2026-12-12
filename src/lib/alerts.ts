// The alerts a member chooses, by kind and channel (profiles.notify; /api/notify-settings keeps exactly these kinds).
// Pure: the website and the app.

export const ALERT_KINDS = ["outbid", "ending", "won", "question", "searches", "favourites", "price_drop", "marketing"] as const;
export type AlertChannel = "sms" | "email" | "push";
export type AlertPrefs = Record<string, { sms?: boolean; email?: boolean; push?: boolean } | undefined>;

/** A kind the member hasn't set does what the database does with it: email and push on, SMS off (queue_notice_many(),
 *  push_wanted()). News is off until they choose it (queue_newsletter()). */
export function alertDefault(kind: string, ch: AlertChannel): boolean {
  if (kind === "marketing") return false;
  return ch !== "sms";
}

/** What the member gets for this kind on this channel: what they set, else the default. */
export function alertOn(prefs: AlertPrefs | null | undefined, kind: string, ch: AlertChannel): boolean {
  const v = prefs?.[kind]?.[ch];
  return typeof v === "boolean" ? v : alertDefault(kind, ch);
}
