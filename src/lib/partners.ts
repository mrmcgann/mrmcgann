// Wording shared by the website, the app and the server for partner referrals (finance, insurance,
// mechanical inspections, transport, warranties). The exact consent text is saved with each lead.
import type { Partner, PartnerKind } from "./types";
import { WARRANTY_RIGHTS } from "./listing.ts";

/** The kinds a member can send an enquiry to: a mechanic is booked on its own site (beforeYouBuy.ts), and so is an
 *  inspection in the marketplace. */
export type LeadKind = Exclude<PartnerKind, "mechanic">;
/** The kinds of enquiry a member can send a partner (/api/leads), and what each may carry to the partner: the consent
 *  text below lists the same things. */
export const LEAD_FIELDS: Record<LeadKind, string[]> = {
  finance: ["amount", "deposit", "term_months", "balloon", "frequency"],
  insurance: ["cover", "vehicle"],
  inspection: ["notes"],
  transport: ["notes"],
  warranty: ["vehicle", "odometer", "notes"],
};
export const LEAD_KINDS = Object.keys(LEAD_FIELDS) as LeadKind[];

export const KIND_NOUN: Record<LeadKind, string> = {
  finance: "finance", insurance: "an insurance quote", inspection: "a mechanical inspection of this vehicle",
  transport: "a transport quote for this vehicle", warranty: "a warranty or roadside assistance quote",
};

/** What the person agrees to before we pass their details to a partner (Privacy Act, Spam Act, NCCP referrer rules).
 *  It lists exactly what /api/leads sends to the partner for that kind of enquiry. */
export function consentText(p: Pick<Partner, "name" | "licence" | "commission_note" | "kind">, withVehicle = true) {
  const who = p.licence ? `${p.name} (${p.licence})` : p.name;
  const fee = p.commission_note ? ` ${p.commission_note.replace(/\s*$/, "").replace(/([^.])$/, "$1.")}` : "";
  const extra = p.kind === "finance" ? ", the loan amount, deposit, term and balloon I've entered"
    : p.kind === "insurance" ? ", the cover I've chosen"
    : p.kind === "transport" ? ", any notes I add, and the suburb the vehicle is collected from"
    : p.kind === "warranty" ? ", the vehicle's odometer reading and any notes I add"
    : ", any notes I add, and the vehicle's location";
  const pc = p.kind === "transport" ? "the postcode I want it delivered to" : "postcode";
  const what = `my name, mobile, email, ${pc}${withVehicle ? ", the item I'm looking at" : ""}${extra}`;
  return `I agree that Tyrebiter can share ${what} with ${who} so they can contact me by phone, SMS and email about ${KIND_NOUN[p.kind as LeadKind]}.${fee} ${p.name}'s privacy policy applies to what they do with my details.`;
}

export const REFERRER_NOTE = {
  finance: "Tyrebiter isn't a lender or credit broker and doesn't hold an Australian Credit Licence. We don't recommend any loan. We can refer you to the licensed lenders and brokers shown, and may receive a fee from them, as stated.",
  insurance: "Any advice here is general and doesn't take into account your objectives, financial situation or needs, so consider whether it's right for you. Tyrebiter isn't an insurer and doesn't recommend any policy. Read the Product Disclosure Statement (PDS) and Target Market Determination (TMD) before you buy. We don't compare every insurer, and may receive a commission from those shown.",
  inspection: "Inspections are done by an independent provider, not by Tyrebiter. Their report is their opinion of the vehicle's condition on the day.",
  // booked on their own sites (migration 160): who does it, and that we may be paid for it
  booking: "Each one is a separate company: you book with it and pay it, and its own terms and privacy policy apply. Its report is its opinion on the day, not Tyrebiter's. We don't recommend one over another, we haven't compared every company, and we may be paid a commission, as each one says.",
  // and a company that books a workshop: there's no report in it
  mechanic: "Each one is a separate company: you book with it and pay it, and its own terms and privacy policy apply. We don't recommend one over another, we haven't compared every company, and we may be paid a commission, as each one says.",
  transport: "Transport is arranged and carried out by an independent carrier, not by Tyrebiter. Their quote, terms and transit insurance apply. We may receive a referral fee from them, as stated.",
  warranty: `Any advice here is general and doesn't take into account your objectives, financial situation or needs. Tyrebiter doesn't sell or recommend any warranty and may receive a commission from those shown. Read the Product Disclosure Statement (PDS) or terms before you buy. ${WARRANTY_RIGHTS}`,
} as const;

/** "Ask them to call me": the form that sends a partner the member's verified details, with their permission, both
 *  websites' (finance and insurance; the agent model's inspections, transport and warranties too). */
export const LEAD_WORDS = {
  title: (kind: PartnerKind, name: string) =>
    kind === "inspection" ? "Order a mechanical inspection." : kind === "finance" ? `Talk to ${name}.` : kind === "transport" ? `Get a transport quote from ${name}.` : `Get a quote from ${name}.`,
  sentTitle: "Sent.",
  signIn: "Log in or sign up first. We only pass on details you've verified, and only with your permission.",
  mobile: (name: string) => `Add your details and verify your mobile first, so ${name} can reach you.`,
  verify: "Finish setting up your account (your mobile and ID) before ordering an inspection. It's the same check as bidding.",
  direct: (name: string) => `Or go straight to ${name}'s site without sharing anything with us: use "Check your rate" or "Get a quote".`,
  signInButton: "Log in",
  joinButton: "Sign up",
  continueButton: "Continue",
  sent: (name: string, kind: PartnerKind) =>
    `${name} will be in touch${kind === "inspection" ? " to confirm the price and a time. The report comes to you by email" : kind === "transport" ? " with a quote" : ""}.`,
  reference: "Your reference is",
  emailed: "We've emailed you a copy.",
  done: "Done",
  about: "For:",
  name: "Name",
  mobileLabel: "Mobile",
  email: "Email",
  postcode: (kind: PartnerKind, needed: boolean) => `${kind === "transport" ? "Deliver to (postcode)" : "Postcode"}${needed ? "" : " (optional)"}`,
  notes: (kind: PartnerKind) => (kind === "inspection" ? "Anything to check in particular? (optional)" : kind === "transport" ? "Anything the carrier should know? (optional)" : "Anything else? (optional)"),
  notesHint: (kind: PartnerKind) => (kind === "transport" ? "e.g. doesn't start, needs a tilt tray" : ""),
  ourPrivacy: "Our privacy policy ›",
  theirPrivacy: (name: string) => `${name} privacy policy ›`,
  badPostcode: "Enter a 4-digit postcode.",
  tick: "Tick the box so we can pass your details on.",
  failed: "Couldn't send that. Please try again.",
  send: (kind: PartnerKind) => (kind === "inspection" ? "Order the inspection" : "Send my details"),
  sending: "Sending…",
};

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
export const isPhone = (s: string) => /^(\+?61|0)[2-478](\s?\d){8}$/.test(s.replace(/[\s()-]/g, ""));
export const isPostcode = (s: string) => /^\d{4}$/.test(s);
