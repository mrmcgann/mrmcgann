// Staff notes on a member (migration 129; register section 76): our team writes down what a member asked and what was
// done about it, on the member's own page, as a support desk keeps notes about a customer. A pinned note shows at the
// top of their page and beside anything about them in the queue. Pure and import-free; the limits, the tidying, the
// card-number check and the database's refusals are held to the migration word for word by tests/unit/notes.test.mjs.

/** member_note_limits(): a note's length, how many can be pinned, why a note is removed, and how long a closed account's are kept. */
export const NOTE_LIMITS = { min: 2, max: 2000, pinned: 3, whyMin: 5, whyMax: 300, keepYears: 2 } as const;

/** The database's refusals (member_note:…), as it words them; errorWords() shows them with a capital and a full stop. */
export const NOTE_ERRORS = {
  empty: "write the note first",
  long: "keep a note to 2,000 characters",
  card: "a note can't hold a card number: write only its last four digits",
  pinned: "a member has 3 pinned notes at most: unpin one first",
  gone: "that note isn't there any more",
  deleted: "their account has been deleted, so a note can't be added",
  deletedPin: "their account has been deleted, so a note can't be pinned",
  notYours: "only whoever wrote a note, or an owner, can remove it",
} as const;

/** A refusal as the page shows it (errorWords()'s way: a capital and a full stop). */
export const noteError = (key: keyof typeof NOTE_ERRORS): string => {
  const t = NOTE_ERRORS[key];
  return t[0].toUpperCase() + t.slice(1) + ".";
};

/** member_note_clean(): line breaks kept (at most one empty line in a row), tabs as spaces, other control characters gone, no spaces at a line's end. */
export function noteClean(text: string): string {
  const joined = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .split("\n")
    .map((line) => line.slice(0, line.length - trailing(line, " ")))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  // none at either end (counted, not matched: a pattern for "spaces at the end" is slow on a long run of spaces)
  let a = 0;
  while (a < joined.length && (joined[a] === " " || joined[a] === "\n")) a++;
  let b = joined.length;
  while (b > a && (joined[b - 1] === " " || joined[b - 1] === "\n")) b--;
  return joined.slice(a, b);
}

/** How many of these characters a line ends with. */
function trailing(line: string, ch: string): number {
  let n = 0;
  while (n < line.length && line[line.length - 1 - n] === ch) n++;
  return n;
}

/** A note's length as the database counts it (characters, not UTF-16 units). */
export const noteLength = (text: string): number => [...String(text ?? "")].length;

/** luhn_ok(): the check every card number passes (ISO/IEC 7812), 13 to 19 digits. */
export function luhnOk(digits: string): boolean {
  if (!/^[0-9]{13,19}$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/** member_note_card()'s pattern: 13 to 19 digits on their own, spaces or dashes allowed between them. */
export const NOTE_CARD = /(?<![0-9])[0-9](?:[ -]?[0-9]){12,18}(?![ -]?[0-9])/g;

/** member_note_card(): a card number in the words (a longer run of digits, a tracking number say, isn't one). */
export function hasCardNumber(text: string): boolean {
  for (const m of String(text ?? "").matchAll(NOTE_CARD)) if (luhnOk(m[0].replace(/[ -]/g, ""))) return true;
  return false;
}

/** member_note_problem() on the tidied words, as the page shows it (null: fine). */
export function noteProblem(text: string): string | null {
  const t = noteClean(text);
  const n = noteLength(t);
  if (n < NOTE_LIMITS.min) return noteError("empty");
  if (n > NOTE_LIMITS.max) return noteError("long");
  if (hasCardNumber(t)) return noteError("card");
  return null;
}

/** A note as admin_member_notes() gives it (member_note_doc()). */
export interface MemberNote {
  id: number;
  user_id: string;
  text: string;
  pinned: boolean;
  pinned_at: string | null;
  by: string | null;
  at: string;
  /** whoever is looking wrote it (they can remove it; an owner can remove any) */
  mine: boolean;
  removed: { at: string; why: string; by: string | null } | null;
}

/** A pinned note beside a member in the queue (member_notes_pinned()). */
export interface PinnedNote { id: number; text: string; by: string | null; at: string }

const someone = (name: string | null) => name || "someone on our team";

/** The words on the member's page, the members list and the queue. */
export const NOTES_WORDS = {
  title: "Notes",
  lead: "Only our team sees notes. Members can ask for a copy of what we hold about them, notes included, so write facts, kindly. Never a card number, a password or anything about someone's health.",
  label: "Add a note",
  placeholder: "What they asked, what you did, what to watch for",
  pin: "Pin it to the top of their page",
  pinHint: `A pinned note also shows beside anything about them in the queue, to whoever deals with it (${NOTE_LIMITS.pinned} at most).`,
  add: "Add note",
  adding: "Adding…",
  count: (n: number) => `${n.toLocaleString("en-AU")} of ${NOTE_LIMITS.max.toLocaleString("en-AU")}`,
  pinned: "Pinned",
  pinIt: "Pin to the top",
  unpin: "Unpin",
  remove: "Remove",
  removeWhy: "Why it's being removed",
  removeHint: "Notes are never changed: remove one that's wrong, saying why, and add it again. Only whoever wrote a note, or an owner, can remove it.",
  byLine: (name: string | null, when: string) => `${name || "Someone on our team"}, ${when}`,
  removed: (name: string | null, when: string, by: string | null, removedWhen: string, why: string) =>
    `A note by ${someone(name)} from ${when} was removed by ${someone(by)} on ${removedWhen}: ${why}`,
  none: "No notes yet.",
  deleted: "Their account has been deleted, so notes can't be added.",
  pinnedTitle: "Pinned note",
  /** the members list: a member with a pinned note */
  listTag: "Pinned note",
  listCount: (n: number) => (n === 1 ? "1 note" : `${n.toLocaleString("en-AU")} notes`),
  /** the queue: a pinned note about the member an item is about */
  queueLine: (text: string, by: string | null, when: string) => `Pinned note: ${text} (${by || "someone on our team"}, ${when})`,
} as const;
