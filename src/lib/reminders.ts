// Watchlist reminders and favourite sellers, the reference site's way (migration 54; register section 27). Pure: the website,
// the server and the app. The reminder's title is word for word with reminder_title() in the database, and a favourite
// seller's alert with notify_favourite_followers() (tests/unit/reminders.test.mjs holds them together).

export type RemindHours = 1 | 12 | 24;
export const REMIND_HOURS: RemindHours[] = [1, 12, 24];

/** The choices, as the watchlist and the alert settings show them (null: no reminder). */
export const REMIND_CHOICES: [RemindHours | null, string][] = [[null, "No reminder"], [1, "1 hour before"], [12, "12 hours before"], [24, "24 hours before"]];
/** Short, for a row of chips on a phone. */
export const REMIND_SHORT: [RemindHours | null, string][] = [[null, "Off"], [1, "1 hr"], [12, "12 hrs"], [24, "24 hrs"]];

export const isRemindHours = (v: unknown): v is RemindHours => v === 1 || v === 12 || v === 24;

/** "1 hour before", "12 hours before", "No reminder". */
export const remindLabel = (h: number | null | undefined) => REMIND_CHOICES.find(([k]) => k === (isRemindHours(h) ? h : null))?.[1] || "No reminder";

/** The reminder's title (reminder_title() in the database). */
export function reminderTitle(hours: number, title: string): string {
  const lead = hours === 24 ? "Closing within 24 hours" : hours === 12 ? "Closing within 12 hours" : "Closing within the hour";
  return `${lead}: ${title}`;
}

/** Beside the choice, in the watchlist and the alert settings. */
/** A reminder choice as the watchlist's picker says it: "Remind 12 hrs before", "No reminder". */
export const remindOption = (hours: RemindHours | null, label: string) =>
  hours ? `Remind ${label.replace(/hours?/, (w) => (w === "hour" ? "hr" : "hrs"))}` : label;
/** What the choice is for (the apps' row of chips), "Always use this" (the reference site's "Always use this option") and what it says after. */
export const REMIND_WORDS = {
  label: "Remind me before it closes",
  always: "Always use this",
  alwaysSaved: "Saved for everything you watch from now on.",
  failed: "Couldn't save that. Try again.",
};
export const REMIND_HINT = "We remind you this long before something on your watchlist closes, and again in its last hour. Anything you bid on is added to your watchlist.";

/** A favourite seller's alert (notify_favourite_followers() in the database). */
export const favouriteTitle = (name: string) => `${name} listed something new`;

export const FAVOURITE_HINT = "Save a seller and we'll tell you when they list something new, at most once a day for each seller.";

/** The database's refusals, in words. */
export function favouriteError(message: string | null | undefined): string {
  const m = String(message || "");
  if (/own_account/.test(m)) return "That's you: you can't save yourself.";
  if (/no_such_member/.test(m)) return "We couldn't find that member.";
  if (/too_many_favourites/.test(m)) return "That's 500 favourite sellers: remove some first.";
  if (/not_signed_in/.test(m)) return "Log in first.";
  return "That didn't work. Try again.";
}

/** The longest private note on a watched listing (only the member sees it). */
export const WATCH_NOTE_MAX = 500;
/** A note as it's kept (the API keeps it the same way): trimmed, a broken half of a character replaced, cut to 500
 *  without splitting one, and nothing at all for none. */
export function watchNote(raw: string): string | null {
  const s = String(raw).trim().replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd").slice(0, WATCH_NOTE_MAX);
  const t = (/[\ud800-\udbff]$/.test(s) ? s.slice(0, -1) : s).trim();
  return t || null;
}
