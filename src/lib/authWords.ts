// Signing in, joining and the admins' two-step sign-in: the words and the checks. One place for the website's pages and
// the API's /api/auth answers (the new website and both native apps): api/tools/export-shared.mjs exports them ("auth")
// and exported cases hold the API's checks to these (api/tools/auth-cases.mjs). Pure (no Next or Node imports).
import { BREACHED } from "./passwords.ts";
import { CODE_RE, cleanCode } from "./creators.ts";
import { CROSS_SITE } from "./csrf.ts";

/** The shortest password allowed (Supabase's Attack Protection is set to the same: README, step 12). */
export const PASSWORD_MIN = 10;
/** An email as the join form checks it: something, an @, something, a dot, something, and no spaces. */
export const EMAIL_RE = /^\S+@\S+\.\S+$/;

export const AUTH_WORDS = {
  // signing in
  enterBoth: "Enter your email and password.",
  badLogin: "That email and password don't match. Try again or reset your password.",
  confirmFirst: "Confirm your email first, using the code or the link we sent you.",
  // joining
  badEmail: "Enter a valid email.",
  shortPassword: `Use at least ${PASSWORD_MIN} characters.`,
  breached: BREACHED,
  emailTaken: "That email already has an account. Sign in instead.",
  creatorCode: "Check the code: letters, numbers and hyphens only.",
  terms: "Tick the box to confirm you’re 18 or over and agree to the terms.",
  // the code we email
  sixDigits: "Enter all 6 digits.",
  badCode: "That code doesn't match or has expired. Check your email or send a new one.",
  newCode: "New code sent.",
  // a forgotten password: the code (the API's pages and apps), or the link (this website's page)
  resetSent: "If an account exists for {email}, we've emailed a code to reset your password.",
  resetLinkSent: "If an account exists for {email}, we've emailed a link to reset your password.",
  resetExpired: "That reset link has expired. Request a new one.",
  linkElsewhere: "That link was opened in a different browser, or has expired. Sign in here, or ask for a new code.",
  // the account page
  passwordChanged: "Password changed.",
  samePassword: "That's the password you have now. Choose a different one.",
  emailCheck: "Check {email} (and {old}) for a confirmation link.",
  emailInUse: "That email is already used by another account.",
  // the admins' two-step sign-in
  totpEnter: "Enter the 6-digit code from your authenticator app.",
  totpWrong: "That code didn't match. Codes change every 30 seconds: use the one showing now.",
  totpSetupFailed: "Two-step sign-in couldn't be set up. Try again in a minute.",
  totpSignInAgain: "Sign in again, then come back to this page.",
  totpAdmins: "Two-step sign-in is for admin accounts.",
  // anywhere
  signInAgain: "Sign in again.",
  signInFresh: "Sign in again first: it's been a while since you did.",
  tooMany: "Too many tries. Wait a few minutes, then try again.",
  down: "Signing in isn't working right now. Try again in a minute.",
  crossSite: CROSS_SITE,
} as const;

/** A word with its blanks filled ("{email}"), once each: what's filled in is never read for more blanks. */
export const fillAuth = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (blank: string, key: string) => values[key] ?? blank);

/** The email as typed, without the spaces around it. */
export const cleanEmail = (v: unknown) => String(v ?? "").trim();
export const emailOk = (email: string) => EMAIL_RE.test(email);
/** A 6-digit code as typed ("123 456"): its digits only. */
export const codeDigits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export type JoinForm = { email: string; password: string; creator: string; terms: boolean };

/** The join form as it's sent: the email without spaces around it, the creator's code tidied (cleanCode). */
export const joinForm = (v: { email?: unknown; password?: unknown; creator?: unknown; terms?: unknown }): JoinForm => ({
  email: cleanEmail(v.email), password: String(v.password ?? ""), creator: cleanCode(v.creator), terms: v.terms === true,
});

/** What's wrong with joining, field by field (nothing when it can go). */
export function joinProblems(f: JoinForm): Record<string, string> {
  const err: Record<string, string> = {};
  if (!emailOk(f.email)) err.email = AUTH_WORDS.badEmail;
  if (f.password.length < PASSWORD_MIN) err.password = AUTH_WORDS.shortPassword;
  if (f.creator && !CODE_RE.test(f.creator)) err.creator = AUTH_WORDS.creatorCode;
  if (!f.terms) err.terms = AUTH_WORDS.terms;
  return err;
}

/** Supabase gives the two-step QR code as "data:image/svg+xml;utf-8,<svg…>"; a character like # in raw SVG would cut
 *  the picture short, so it's sent on encoded. */
export function twoStepQr(qr: string): string {
  const raw = qr.replace(/^data:image\/svg\+xml;utf-8,/, "");
  return raw.startsWith("<") ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}` : qr;
}
