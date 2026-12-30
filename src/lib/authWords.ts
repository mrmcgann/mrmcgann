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
  emailTaken: "That email already has an account. Log in instead.",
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
  linkElsewhere: "That link was opened in a different browser, or has expired. Log in here, or ask for a new code.",
  // the account page
  passwordChanged: "Password changed.",
  samePassword: "That's the password you have now. Choose a different one.",
  emailCheck: "Check {email} (and {old}) for a confirmation link.",
  emailInUse: "That email is already used by another account.",
  // the admins' two-step sign-in
  totpEnter: "Enter the 6-digit code from your authenticator app.",
  totpWrong: "That code didn't match. Codes change every 30 seconds: use the one showing now.",
  totpSetupFailed: "Two-step sign-in couldn't be set up. Try again in a minute.",
  totpSignInAgain: "Log in again, then come back to this page.",
  totpAdmins: "Two-step sign-in is for admin accounts.",
  // anywhere
  signInAgain: "Log in again.",
  signInFresh: "Log in again first: it's been a while since you did.",
  tooMany: "Too many tries. Wait a few minutes, then try again.",
  down: "Logging in isn't working right now. Try again in a minute.",
  // the company that sends our emails, or our codes to mobiles, isn't answering: never the member's doing
  mailDown: "We can't send emails just now, so we can't send your code. Try again in a few minutes.",
  codesDown: "We can't send or check codes to mobiles just now. There's nothing wrong with your number. Try again in a few minutes.",
  crossSite: CROSS_SITE,
  // our own log-in (Services/OwnSignIn.cs; docs/ecosystem-plan.md, stage 1), the reference site's way: a second step a member
  // can add (a passkey, an authenticator app, a code to their mobile by WhatsApp or text message), a code we email when
  // a device is new, recovery codes
  locked: "Too many wrong passwords. Wait 15 minutes, or reset your password.",
  longPassword: "Use a password of 72 characters or fewer.",
  checkEmail: "We've emailed a code to {to}. Enter it to log in.",
  checkSms: "We've texted a code to {to}. Enter it to log in.",
  checkWhatsApp: "We've sent a code to WhatsApp on {to}. Enter it to log in. If it isn't there, check your archived chats.",
  checkTotp: "Enter the 6-digit code from your authenticator app.",
  checkPasskeyAsk: "Use your passkey to finish logging in.",
  checkSmsAsk: "We'll text a code to your checked mobile.",
  checkWhatsAppAsk: "We'll send a code to WhatsApp on your checked mobile.",
  whatsAppDown: "We couldn't send it by WhatsApp. Send it by text instead.",
  checkWrong: "That code doesn't match. Check it and try again.",
  checkExpired: "That took too long, or there were too many tries. Log in again.",
  checkMethod: "That way isn't set up for your account. Choose another.",
  recoveryEnter: "Enter one of your recovery codes.",
  passkeyFailed: "Your passkey couldn't be checked. Try again, or choose another way.",
  passkeyTaken: "That passkey is already used by another account.",
  manageCode: "We've emailed a code to {email}. Enter it to change how you log in.",
  manageFirst: "Enter the code we emailed you first.",
  totpHave: "You already have an authenticator app set up. Remove it first to add another.",
  adminNeedsStep: "Staff accounts need an authenticator app or a passkey. Add another before removing this one.",
  factorGone: "That's already been removed.",
  smsNoMobile: "Check your mobile number on your account page first.",
  emailCode: "We've emailed a code to {email}. Enter it to change your email.",
  emailChanged: "Email changed.",
} as const;

/** What buttons and headings say on our own log-in's pages (labels, not sentences): the website and both apps. */
export const AUTH_LABELS = {
  checkTitle: "Check it's you",
  code: "Code",
  recoveryCode: "Recovery code",
  continue: "Continue",
  checking: "Checking…",
  sendCode: "Send a new code",
  back: "Back",
  checkSmsSend: "Text me a code",
  checkWhatsAppSend: "Send a code to WhatsApp",
  sendSmsInstead: "Send it by text instead",
  sendWhatsAppInstead: "Send it by WhatsApp instead",
  checkPasskey: "Use your passkey",
  checkApp: "Use your authenticator app",
  checkRecovery: "Use a recovery code",
  checkOther: "Use another way",
  passkeyLogin: "Log in with a passkey",
  methodPasskey: "A passkey",
  methodTotp: "An authenticator app",
  methodSms: "A code by text message",
  methodWhatsApp: "A code by WhatsApp",
} as const;

/**
 * The security page (the website's /account/security and the apps' own): how a member logs in, the reference site's way. A second
 * step they add, after a code we email them; recovery codes for a lost phone. Blanks: {date}, {to}, {n}.
 */
export const LOGIN_SECURITY = {
  title: "Log-in and security",
  heading: "Log-in and security.",
  lede: "Add a second step, so your password alone can't open your account. We'll ask for it each time you log in.",
  gate: "To change how you log in, we'll email you a code first.",
  gateButton: "Email me a code",
  stepsHeading: "Your second steps",
  none: "You haven't added a second step yet.",
  added: "Added {date}",
  used: "Last used {date}",
  remove: "Remove",
  addHeading: "Add a second step",
  addPasskey: "Add a passkey",
  passkeyNote: "Log in with your face, fingerprint or screen lock instead of typing a code. The most secure way.",
  addTotp: "Add an authenticator app",
  totpNote: "Google Authenticator, Microsoft Authenticator or Authy shows a new code every 30 seconds.",
  totpScan: "Scan this with your authenticator app, or type the key in. Then enter the 6-digit code it shows.",
  totpKey: "Key",
  totpApp: "Authenticator apps are added on our website, where you scan the QR code with the app.",
  totpOpen: "Open the website",
  addSms: "Add codes to your mobile",
  smsNote: "We text a 6-digit code to your checked mobile each time you log in. Good as a backup.",
  // with WhatsApp on (Twilio:WhatsApp): the member chooses how the codes come, and WhatsApp's own rule is that they
  // say yes to Tyrebiter messaging them there (the line beside the button)
  phoneNote: "We send a 6-digit code to your checked mobile each time you log in, by WhatsApp or text message: you choose. Good as a backup.",
  addWhatsApp: "Get them by WhatsApp",
  addText: "Get them by text message",
  whatsAppOptIn: "With WhatsApp, Tyrebiter sends your log-in codes to WhatsApp on your checked mobile, and nothing else.",
  smsSent: "We've texted a code to {to}.",
  whatsAppSent: "We've sent a code to WhatsApp on {to}. If it isn't there, check your archived chats.",
  toSms: "Get codes by text message instead",
  toWhatsApp: "Get codes by WhatsApp instead",
  notCurrent: "This isn't the mobile on your account now.",
  useNewMobile: "Send codes to my new mobile",
  // the step asked for first when they log in (the reference site's "Set as default authentication method")
  first: "Asked for first when you log in",
  makeFirst: "Ask for this first",
  recoveryHeading: "Recovery codes",
  recoveryLeft: "{n} of 10 left. Each works once, when you can't use your second step.",
  recoveryNew: "Make new codes",
  recoveryShow: "Your recovery codes",
  recoveryKeep: "Keep these somewhere safe, away from your phone. Each works once to log in if you lose it. We won't show them again.",
  recoveryDone: "I've saved them",
  copy: "Copy",
  copied: "Copied",
} as const;

/**
 * The emails our own log-in sends ({code}, {minutes}, {device}, {email}, {what}): the API sends them
 * (Services/OwnSignIn.cs), from these words. A code's subject starts with the code, so a phone shows it straight away.
 */
export const AUTH_MAIL = {
  joinMailSubject: "{code} is your Tyrebiter code",
  joinMailText: "Welcome to Tyrebiter. Enter this code to confirm your email address:\n\n{code}\n\nThe code works for {minutes} minutes. If you didn't sign up, ignore this email.",
  resetMailSubject: "{code} is your code to reset your Tyrebiter password",
  resetMailText: "Enter this code to choose a new password:\n\n{code}\n\nThe code works for {minutes} minutes. If you didn't ask for it, ignore this email: your password hasn't changed.",
  checkMailSubject: "{code} is your Tyrebiter log-in code",
  checkMailText: "Someone is logging in to your Tyrebiter account on {device}. If it's you, enter this code:\n\n{code}\n\nThe code works for {minutes} minutes. If it isn't you, change your password now: someone else knows it.",
  emailMailSubject: "{code} is your code to change your Tyrebiter email",
  emailMailText: "Enter this code to make this your Tyrebiter email address:\n\n{code}\n\nThe code works for {minutes} minutes. If you didn't ask for this, ignore this email.",
  emailOldMailSubject: "Your Tyrebiter email is changing",
  emailOldMailText: "Someone asked to change your Tyrebiter email address to {email}. If it was you, there's nothing more to do. If it wasn't, change your password now and contact us.",
  manageMailSubject: "{code} is your Tyrebiter security code",
  manageMailText: "Enter this code to change how you log in to Tyrebiter:\n\n{code}\n\nThe code works for {minutes} minutes. If you didn't ask for it, change your password now.",
  noticeMailSubject: "A change to your Tyrebiter log-in",
  noticeMailText: "{what}\n\nIf this wasn't you, reset your password now and contact us.",
  noticePassword: "Your Tyrebiter password was changed.",
  noticeAdded: "{method} was added to how you log in to Tyrebiter.",
  noticeCodesSms: "Your Tyrebiter log-in codes now go to {to} by text message.",
  noticeCodesWhatsApp: "Your Tyrebiter log-in codes now go to WhatsApp on {to}.",
  noticeRemoved: "{method} was removed from how you log in to Tyrebiter.",
  noticeRecovery: "New recovery codes were made for your Tyrebiter account. The old ones no longer work.",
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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "19 December 2026": Brisbane's day, with fixed month names (never the system's), so the apps say it the same way. */
export function securityDate(iso: string): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Brisbane", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(iso)).reduce<Record<string, number>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: Number(x.value) }), {});
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** The ways a code can go to a member's mobile: by WhatsApp or by text message (Twilio Verify's channels). */
export const CODE_CHANNELS = ["whatsapp", "sms"] as const;
export type CodeChannel = (typeof CODE_CHANNELS)[number];

/** A second step as the security page names it: "A passkey: Chrome on Mac", "A code by WhatsApp: •••• ••• 678". */
export function stepName(kind: string, name?: string | null, phone?: string | null, channel?: string | null): string {
  if (kind === "passkey") return name && name !== AUTH_LABELS.methodPasskey ? `${AUTH_LABELS.methodPasskey}: ${name}` : AUTH_LABELS.methodPasskey;
  if (kind === "totp") return AUTH_LABELS.methodTotp;
  const method = channel === "whatsapp" ? AUTH_LABELS.methodWhatsApp : AUTH_LABELS.methodSms;
  return phone ? `${method}: ${phone}` : method;
}

/** The other way a code can go ("sms" for "whatsapp"), when both are on offer. */
export function otherChannel(channels: readonly string[], now: string | null | undefined): string | null {
  const here = now ?? channels[0] ?? null;
  return channels.find((c) => c !== here) ?? null;
}

/** When it was added and last used: "Added 19 December 2026 · Last used 20 December 2026". */
export function stepLine(created: string, used?: string | null): string {
  const added = fillAuth(LOGIN_SECURITY.added, { date: securityDate(created) });
  return used ? `${added} · ${fillAuth(LOGIN_SECURITY.used, { date: securityDate(used) })}` : added;
}
