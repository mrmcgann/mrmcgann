// Signing in, joining and the admins' two-step sign-in: the words and the checks. One place for the website's pages and
// the API's /api/auth answers (the new website and both native apps): api/tools/export-shared.mjs exports them ("auth")
// and exported cases hold the API's checks to these (api/tools/auth-cases.mjs). Pure (no Next or Node imports).
import { BREACHED } from "./passwords.ts";
import { CODE_RE, cleanCode } from "./creators.ts";
import { CROSS_SITE } from "./csrf.ts";
import { EMAIL_MAX, EMAIL_RE, emailOk } from "./emailAddress.ts";
import { whenOn } from "./when.ts";

/** The shortest password allowed (Supabase's Attack Protection is set to the same: README, step 12). */
export const PASSWORD_MIN = 10;
/** An email as the join form checks it. */
export { EMAIL_MAX, EMAIL_RE, emailOk };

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
  // (a forgotten password's has 8, as it opens an account by itself: the API says how many as it sends one)
  allDigits: "Enter all {n} digits.",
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
  // everybody was logged out at once, by our team, to be safe (Admin → Alarms; migration 184)
  everyoneOut: "We've logged everybody out of Tyrebiter, to be safe. Log in again.",
  // (the apps': browsers don't say) asked once each time it starts, on a screen of their own (`AUTH_LABELS.sharingTitle`)
  sharing: "Somebody else may be able to see it, or it's being recorded. If somebody who rang or messaged you asked you to share it, it's a scam, whoever they said they were. Stop sharing and hang up. We never ask to see your screen.",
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
  // every second step lost: they come off a few days later, unless one's used meanwhile (migration 181)
  lostLede: "If you've lost your second steps and your recovery codes, we can take your second steps off your account, so you can log in without them. It takes three days (a week, if you've forgotten your password too), so that whoever's account it is has time to stop it. First, we'll email you a code.",
  lostCode: "We've emailed a code to {to}. Enter it, and we'll start.",
  lostDone: "Done. Your second steps come off at {at}, and we'll email you then. If you find one of them before that, just use it to log in, and nothing will change.",
  checkExpired: "That took too long, or there were too many tries. Log in again.",
  checkMethod: "That way isn't set up for your account. Choose another.",
  recoveryEnter: "Enter one of your recovery codes.",
  passkeyFailed: "Your passkey couldn't be checked. Try again, or choose another way.",
  passkeyTaken: "That passkey is already used by another account.",
  totpHave: "You already have an authenticator app set up. Remove it first to add another.",
  adminNeedsStep: "Staff accounts need an authenticator app or a passkey. Add another before removing this one.",
  factorGone: "That's already been removed.",
  smsNoMobile: "Check your mobile number on your account page first.",
  emailCode: "We've emailed a code to {email}. Enter it to change your email.",
  emailChanged: "Email changed.",
  // members' accounts, locked (migration 181). Passwords tried by scripts: an address is shut to devices it hasn't been used on, in the same
  // words whether or not it has an account; and while somebody's trying a lot of them, such a device has a small sum to do first (puzzle.ts)
  shut: "There have been too many wrong passwords for this email, so new devices can't use one for a while. Log in on a device you've used before, or with a passkey, or reset your password.",
  puzzle: "We couldn't check that in time. Try again.",
  lockedByYou: "This account is locked, because we were told a change to it wasn't made by its owner. To open it, choose a new password with “Forgot your password?”.",
  // another check, before anything somebody who'd got in would change first
  freshFirst: "Check it's you first.",
  staffPasskey: "The staff pages open with a passkey, and you haven't added one yet. Add it under Log-in and security.",
  freshLede: "This changes something that matters, so show us it's you first.",
  staffLede: "Use your passkey, and we'll carry on with what you pressed.",
  staffNoPasskeys: "This browser can't use a passkey, so it can't open the staff pages. Use an up-to-date Chrome, Edge, Safari or Firefox.",
  freshEmail: "We've emailed a code to {to}. Enter it to carry on.",
  freshSms: "We've texted a code to {to}. Enter it to carry on.",
  freshWhatsApp: "We've sent a code to WhatsApp on {to}. Enter it to carry on. If it isn't there, check your archived chats.",
  freshPasskeyAsk: "Use your passkey to carry on.",
  freshExpired: "That took too long, or there were too many tries. Start again.",
  // where they're logged in
  sessionEnded: "Logged out there.",
  sessionsEnded: "Logged out everywhere else.",
  // "This wasn't me": the link in an email about a change
  notMeGone: "That link has run out, or some of it is missing. If you can't get into your account, choose a new password with “Forgot your password?”, or contact us.",
  notMeDone: "Your account is locked and everyone is logged out of it. To open it again, choose a new password: we'll email a code to {email}.",
  notMeAgain: "You've already told us about this one, and your account was locked then. To open it, choose a new password with “Forgot your password?”.",
} as const;

/** What buttons and headings say on our own log-in's pages (labels, not sentences): the website and both apps. */
export const AUTH_LABELS = {
  checkTitle: "Check it's you",
  sharingTitle: "Your screen's being shared",
  sharingMine: "It's only me",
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
  cancel: "Cancel",
  again: "Try again",
  passkeyLogin: "Log in with a passkey",
  methodPasskey: "A passkey",
  methodTotp: "An authenticator app",
  methodSms: "A code by text message",
  methodWhatsApp: "A code by WhatsApp",
  lost: "I can't use any of these",
  lostSend: "Email me a code",
} as const;

/**
 * The security page (the website's /account/security and the apps' own): how a member logs in, the reference site's way. A second
 * step they add, once they've shown it's them; recovery codes for a lost phone; where they're logged in, and what's been changed
 * lately. Blanks: {date}, {to}, {n}.
 */
export const LOGIN_SECURITY = {
  title: "Log-in and security",
  heading: "Log-in and security.",
  lede: "Add a second step, so your password alone can't open your account. We'll ask for it each time you log in.",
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
  // everywhere they're logged in, and what's been changed lately (migration 181)
  whereHeading: "Where you're logged in",
  whereLede: "If there's anything here you don't know, log it out, then change your password.",
  here: "This device",
  unknownDevice: "A device we can't name",
  began: "Logged in {date}",
  seen: "Last used {date}",
  logOut: "Log out",
  logOutRest: "Log out everywhere else",
  changesHeading: "Changed lately",
  changesLede: "We email you about each of these. If one wasn't you, press “This wasn't me” in that email.",
} as const;

/** What each change to an account is called, on the security page ({what}: a step's name, an email, a bank account's last three numbers). */
export const ACCOUNT_CHANGES = {
  password: "Password changed",
  reset: "Password reset",
  email_asked: "Asked to change the email to {what}",
  email: "Email changed to {what}",
  step_added: "Second step added: {what}",
  step_removed: "Second step removed: {what}",
  lost_steps_asked: "Asked for every second step to be taken off",
  lost_steps: "Every second step taken off",
  recovery: "New recovery codes made",
  device: "Logged in on a new device",
  mobile: "Mobile changed to {what}",
  bank: "The account buyers pay changed to one ending {what}",
  cashout: "Cash-out asked for, to an account ending {what}",
  software: "Something else allowed to use the account: {what}",
  business: "Business details changed",
  locked: "Account locked: “This wasn't me” was pressed",
  opened: "Account opened again with a new password",
} as const;

/** The page that link opens (/not-me): nothing happens until the button's pressed, since programs that check emails open every link. */
export const NOT_ME = {
  title: "This wasn't me",
  heading: "This wasn't you?",
  looking: "Looking that up…",
  does: "If that wasn't you, lock your account now:",
  points: [
    "everyone is logged out of it, everywhere",
    "anything that was changed around then is undone, and nothing can be paid out of your balance",
    "nobody gets in again without a code sent to your own email and a new password",
    "our team looks at what happened",
  ],
  button: "Lock my account",
  busy: "Locking it…",
  keep: "It was me",
  kept: "Good. There's nothing else to do.",
  next: "Choose a new password",
  sales: "A buyer may be about to pay you. Call them, and check they have the right bank account.",
  /** the account buyers pay them into had been changed, and it's what it was again (signin.not_me()) */
  bank: "We've put back the bank account your buyers pay you into, and told any who still have to pay. Check it's right once you're back in.",
} as const;

/**
 * The emails our own log-in sends ({code}, {minutes}, {device}, {email}, {what}): the API sends them
 * (Services/OwnSignIn.cs), from these words. A code's subject starts with the code, so a phone shows it straight away.
 */
export const AUTH_MAIL = {
  joinMailSubject: "{code} is your Tyrebiter code",
  joinMailText: "Welcome to Tyrebiter. Enter this code to confirm your email address:\n\n{code}\n\nThe code works for {minutes} minutes. If you didn't sign up, ignore this email.",
  resetMailSubject: "{code} is your code to reset your Tyrebiter password",
  resetMailText: "Enter this code to choose a new password:\n\n{code}\n\nThe code works for {minutes} minutes. Never give it to anyone: nobody from Tyrebiter will ever ask you for it. If you didn't ask for it, ignore this email: your password hasn't changed.",
  checkMailSubject: "{code} is your Tyrebiter log-in code",
  checkMailText: "Someone is logging in to your Tyrebiter account on {device}. If it's you, enter this code:\n\n{code}\n\nThe code works for {minutes} minutes. Never give it to anyone: nobody from Tyrebiter will ever ask you for it. If it isn't you, change your password now: someone else knows it.",
  emailMailSubject: "{code} is your code to change your Tyrebiter email",
  emailMailText: "Enter this code to make this your Tyrebiter email address:\n\n{code}\n\nThe code works for {minutes} minutes. Never give it to anyone: nobody from Tyrebiter will ever ask you for it. If you didn't ask for this, ignore this email.",
  lostMailSubject: "{code} is your Tyrebiter code",
  lostMailText: "Someone logging in to your Tyrebiter account on {device} says they've lost their second steps, and wants them taken off. If it's you, enter this code:\n\n{code}\n\nThe code works for {minutes} minutes. Never give it to anyone: nobody from Tyrebiter will ever ask you for it. If it isn't you, change your password now: someone else knows it.",
  freshMailSubject: "{code} is your Tyrebiter security code",
  freshMailText: "Someone who's logged in to your Tyrebiter account on {device} is changing something that matters. If it's you, enter this code:\n\n{code}\n\nThe code works for {minutes} minutes. Never give it to anyone: nobody from Tyrebiter will ever ask you for it. If it isn't you, change your password now.",
  moveTakenMailSubject: "This email address has a Tyrebiter account already",
  moveTakenMailText: "Someone, probably you, asked to change another Tyrebiter account to this email address. It has an account of its own already, so nothing was changed.\n\nIf it was you, log in to the one you have with this address, or choose a new password if you've forgotten yours:\n{link}\n\nIf it wasn't you, there's nothing to do.",
  joinTakenMailSubject: "You already have a Tyrebiter account",
  joinTakenMailText: "Someone, probably you, tried to join Tyrebiter with this email address. It already has an account, so nothing was changed.\n\nLog in, or choose a new password if you've forgotten yours:\n{link}\n\nIf it wasn't you, there's nothing to do.",
  // a change, and how to say it wasn't them: {where} is " on Chrome on Mac, in Queensland" (or nothing)
  noticeMailSubject: "A change to your Tyrebiter log-in",
  noticeMailText: "{what}\n\nIt was done{where}. If that was you, there's nothing to do.\n\nIf it wasn't you, press this and lock your account. Everyone is logged out, and what was changed is undone:\n{link}",
  noticeMoneyMailSubject: "A change to your Tyrebiter account",
  noticePlainMailSubject: "Your Tyrebiter log-in",
  noticePlainMailText: "{what}",
  // the same change, on their phones and in their notifications: somebody reading their email can't hide that
  noticeBell: "{what} It was done{where}. If it wasn't you, go to Log-in and security now and log out everywhere else, or press “This wasn't me” in the email we've sent.",
  // the address it had been changed to, when "This wasn't me" puts it back: if that was the member after all, they know who to ask
  putBackMailSubject: "Your Tyrebiter email address was changed back",
  putBackMailText: "Someone with the email address your Tyrebiter account had before told us the change to this one wasn't made by its owner. So we've changed it back, logged everyone out and locked the account.\n\nIf you're the owner and you did change it, contact us and we'll sort it out with you:\n{link}",
  noticePassword: "Your Tyrebiter password was changed.",
  noticeReset: "Your Tyrebiter password was reset, using a code sent to this email address.",
  noticeEmailAsked: "Someone asked to change your Tyrebiter email address to {email}.",
  noticeEmail: "Your Tyrebiter email address was changed to {email}.",
  noticeDevice: "Your Tyrebiter account was logged in to on a device you haven't used before.",
  noticeMobile: "The mobile on your Tyrebiter account was changed to {to}.",
  noticeBank: "The bank account your buyers pay was changed to one ending {to}.",
  noticeCashout: "A cash-out of {amount} was asked for, to a bank account ending {to} that hasn't been used before.",
  noticeSoftware: "{name} was allowed to use your Tyrebiter account.",
  noticeBusiness: "Your business details on Tyrebiter were changed.",
  noticeAdded: "{method} was added to how you log in to Tyrebiter.",
  noticeCodesSms: "Your Tyrebiter log-in codes now go to {to} by text message.",
  noticeCodesWhatsApp: "Your Tyrebiter log-in codes now go to WhatsApp on {to}.",
  noticeRemoved: "{method} was removed from how you log in to Tyrebiter.",
  noticeLostAsked: "Someone with your password, or a code from this email address, asked us to take the second steps off your Tyrebiter account, because they've lost them. They come off at {at}.\n\nIf you use one of them to log in before then, nothing will change.",
  noticeLost: "Your second steps have been taken off your Tyrebiter account, as you asked. Log in with your password: we'll email you a code on a new device. Then add a new second step under Log-in and security.",
  noticeEmailLost: "Someone told us they've lost this email address, and asked us to move your Tyrebiter account to {email}. It happens at {at}.\n\nIf you log in before then, nothing will change.",
  noticeEmailComing: "We've been asked to move a Tyrebiter account to this email address. It happens at {at}: then we'll email you how to open it.",
  noticeEmailMoved: "Your Tyrebiter account is now under this email address. To open it, choose a new password with “Forgot your password?” on the log-in page.",
  noticeEmailStayed: "Your Tyrebiter account was going to be moved to another email address, because we were told this one was lost. Somebody's used the account since, so we haven't changed anything.",
  noticeRecovery: "New recovery codes were made for your Tyrebiter account. The old ones no longer work.",
} as const;

/** What a change was: "Second step added: A passkey". */
export const changeTitle = (kind: string, what: string): string => fillAuth((ACCOUNT_CHANGES as Record<string, string>)[kind] ?? ACCOUNT_CHANGES.software, { what });

/** And when and where: "Yesterday, 4:05 pm on Chrome on Mac, in Queensland" (on the reader's own clock). */
export const changeLine = (c: { at: string; device?: string | null; place?: string | null }, places: Record<string, string>, zone: string, now: number = Date.now()): string =>
  `${whenOn(c.at, zone, now)}${doneWhere(c.device, c.place, places)}`;

/** One of the places they're logged in: "Chrome on Mac", "The Tyrebiter app on iPhone". */
export const sessionName = (device: string | null | undefined): string =>
  device && device !== "a new device" ? device[0].toUpperCase() + device.slice(1) : LOGIN_SECURITY.unknownDevice;

/** "In Queensland · Last used 5:03 pm · Logged in 22 December 2026". */
export function sessionLine(s: { began: string; seen: string; place?: string | null }, places: Record<string, string>, zone: string, now: number = Date.now()): string {
  const at = doneWhere(null, s.place, places).trim(), seen = whenOn(s.seen, zone, now);
  return [at && at[0].toUpperCase() + at.slice(1), fillAuth(LOGIN_SECURITY.seen, { date: seen && seen[0].toLowerCase() + seen.slice(1) }), fillAuth(LOGIN_SECURITY.began, { date: securityDate(s.began) })]
    .filter(Boolean).join(" · ");
}

/** Where something was done, as an email or the security page says it: " on Chrome on Mac, in Queensland"; nothing we can't say is said. */
export function doneWhere(device: string | null | undefined, place: string | null | undefined, places: Record<string, string>): string {
  const on = device && device !== "a new device" ? ` on ${device}` : "";
  const at = place === "overseas" ? "outside Australia" : place && places[place] ? `in ${places[place]}` : "";
  return at ? `${on}${on ? "," : ""} ${at}` : on;
}

/** A word with its blanks filled ("{email}"), once each: what's filled in is never read for more blanks. */
export const fillAuth = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (blank: string, key: string) => values[key] ?? blank);

/** The email as typed, without the spaces around it. */
export const cleanEmail = (v: unknown) => String(v ?? "").trim();
/** A code as typed ("123 456"): its digits only. */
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
