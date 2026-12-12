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

/** The ways a member can hear from us. The marketplace sends email and push only, the way Trade Me sends its alerts,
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
