// What a queued message says when it's sent (src/lib/outbox.ts sends it): an email's text and HTML with its opt-out
// link and headers, and a text message's words. Pure (the business's details and the link signer are passed in), so
// the API's sender is held to it word for word by exported cases (api/tools/export-words.mjs).
import { sizedPhoto } from "./photoSizes.ts";
import { SCAM_WORDS } from "./scamWords.ts";

export interface Business { siteUrl: string; legalName: string; abn: string; address: string; phone: string }

export interface OutboxRow {
  id: number; user_id: string | null; channel: "sms" | "email" | "push"; to_addr: string; kind: string;
  title: string; body: string; link: string | null; meta: Record<string, string> | null;
}

export interface Mail {
  to: string;
  /** the name it's from, when it isn't Tyrebiter's own ("Stella Motors via Tyrebiter": a business's automatic reply) */
  fromName?: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  attachments?: { filename: string; content: string }[]; // base64
}

// Messages people can opt out of (Spam Act): these carry a manage/unsubscribe link.
// (favourite sellers, price drops and questions too: each can be turned off in the alert settings; migration 54; and a
// business's automatic reply, migration 79; and Listings you might like by email, migration 135; and live chat, migration 137;
// and the emails about a business whose listings a member watches or keeps looking at, migration 148)
export const OPTIONAL = new Set(["ending", "searches", "marketing", "outbid", "favourites", "price_drop", "question", "dealer_reply", "watch_offer", "fixed_offer", "suggestions", "chat", "discover"]);

/** A listing in an email (meta.cards: Listings you might like by email, migration 135), shown after the email's first
 *  paragraph: its page on our site, its photo, its title and a line about it, and a mark above its title when it has one
 *  (a business's paid first place, "Sponsored": migration 148). */
export interface MailCard { href: string; img: string | null; title: string; line: string; tag?: string }

// our own page (never another site's: no "//"), and a photo only from an https address; nothing that could break out of
// the attribute it goes in
const CARD_HREF = /^\/(?!\/)[^\s"'<>\\]*$/;
const CARD_IMG = /^https:\/\/[^\s"'<>\\]+$/;
// a card's mark: a word or two in letters
const CARD_TAG = /^[A-Za-z]+( [A-Za-z]+)*$/;

/** The cards an email carries (meta.cards), as they're shown: at most 12, each with a title and our own page, a photo
 *  only from an https address, the title up to 200 and the line up to 300, and a mark of up to 30 letters and spaces.
 *  Anything else is left out. */
export function mailCards(meta: Record<string, unknown> | null | undefined): MailCard[] {
  const v = meta?.cards;
  if (!Array.isArray(v)) return [];
  const out: MailCard[] = [];
  for (const c of v) {
    if (out.length >= 12) break;
    if (!c || typeof c !== "object" || Array.isArray(c)) continue;
    const o = c as Record<string, unknown>;
    const href = typeof o.href === "string" ? o.href : "";
    const title = typeof o.title === "string" ? o.title.trim().slice(0, 200) : "";
    if (!title || href.length > 300 || !CARD_HREF.test(href)) continue;
    const img = typeof o.img === "string" && o.img.length <= 500 && CARD_IMG.test(o.img) ? o.img : null;
    const line = typeof o.line === "string" ? o.line.trim().slice(0, 300) : "";
    const tag = typeof o.tag === "string" ? o.tag.trim() : "";
    out.push({ href, img, title, line, ...(tag.length <= 30 && CARD_TAG.test(tag) ? { tag } : {}) });
  }
  return out;
}

// an email's first paragraph and the rest, where its cards go between
const firstAndRest = (body: string): [string, string] => {
  const i = body.indexOf("\n\n");
  return i < 0 ? [body, ""] : [body.slice(0, i), body.slice(i + 2)];
};

/** A message that reads like a known scam (migration 186): its warning is a paragraph of its own in what's sent, right after what was written. An
 *  email that isn't on any page of ours (one to a seller) says where to tell us as well: meta.warning is the warning's own number. */
export function withWarningLink(b: Business, body: string, meta: Record<string, unknown> | null | undefined): string {
  const id = typeof meta?.warning === "number" ? meta.warning : 0;
  if (!Number.isSafeInteger(id) || id < 1) return body;
  return body.split("\n\n").flatMap((p) => (p.startsWith(SCAM_WORDS.head) ? [p, `If it is one, or it isn't, tell us: ${b.siteUrl}/account/warning/${id}`] : [p])).join("\n\n");
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// A card: the photo (or a "No photo" box in its place, so the cards line up) beside the title and its line, each a link
// to the listing, its mark (Sponsored) above the title. The photo is asked for at twice the 120 pixels it's shown at
// (photoSizes.ts), never as it was uploaded.
const cardHtml = (b: Business, c: MailCard) => {
  const href = esc(b.siteUrl + c.href);
  const pic = c.img
    ? `<a href="${href}"><img src="${esc(sizedPhoto(c.img, 240))}" width="120" height="90" alt="" style="display:block;width:120px;height:90px;object-fit:cover;border:0;border-radius:10px;background:#F5F5F7"></a>`
    : `<a href="${href}" style="display:block;width:120px;height:90px;border-radius:10px;background:#F5F5F7;color:#6E6E73;font-size:12px;line-height:90px;text-align:center;text-decoration:none">No photo</a>`;
  const img = `<td width="120" valign="top" style="width:120px;padding:0 14px 0 0">${pic}</td>`;
  const tag = c.tag ? `<div style="font-size:12px;font-weight:700;line-height:1.3;color:#6E6E73;margin:0 0 2px">${esc(c.tag)}</div>` : "";
  return `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${img}<td valign="top">${tag}<a href="${href}" style="font-size:16px;font-weight:700;line-height:1.3;color:#1D1D1F;text-decoration:none">${esc(c.title)}</a>${c.line ? `<div style="font-size:14px;line-height:1.45;color:#6E6E73;margin-top:4px">${esc(c.line)}</div>` : ""}</td></tr></table></td></tr>`;
};

// Branded, simple HTML that renders well in every mail app; an email's cards (mailCards()) after its first paragraph.
export function mailHtmlFor(b: Business, title: string, body: string, link?: string, linkLabel = "Open Tyrebiter", footer?: string, cards?: MailCard[]) {
  // Links to our own site in the text become clickable (the text is escaped first).
  const site = b.siteUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const linkify = (t: string) => t.replace(new RegExp(`(${site}/[^\\s<]*)`, "g"), '<a href="$1" style="color:#2F5BFF">$1</a>');
  const toParas = (t: string) => esc(t).split(/\n{1,2}/).map((p) => (p.startsWith(SCAM_WORDS.head)
    ? `<p style="margin:0 0 14px;padding:14px 16px;border-radius:14px;background:#FFE9A8;font-size:16px;line-height:1.55;color:#1D1D1F"><b>${SCAM_WORDS.head}</b>${p.slice(SCAM_WORDS.head.length)}</p>`
    : `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#1D1D1F">${linkify(p)}</p>`)).join("");
  let paras = toParas(body);
  if (cards && cards.length) {
    const [first, rest] = firstAndRest(body);
    paras = toParas(first) + `\n<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 12px">${cards.map((c) => cardHtml(b, c)).join("\n")}</table>`
      + (rest ? `\n${toParas(rest)}` : "");
  }
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body style="margin:0;background:#F5F5F7;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:560px;background:#FFFFFF;border-radius:20px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px 28px">
<div style="font-size:22px;font-weight:800;letter-spacing:-0.03em;margin-bottom:22px">Tyrebiter<span style="color:#2F5BFF">.</span></div>
<h1 style="font-size:24px;line-height:1.25;margin:0 0 16px;color:#1D1D1F;letter-spacing:-0.02em">${esc(title)}</h1>
${paras}
${link ? `<p style="margin:22px 0 6px"><a href="${esc(link)}" style="display:inline-block;background:#2F5BFF;color:#FFFFFF;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px">${esc(linkLabel)}</a></p>` : ""}
</td></tr></table>
<p style="max-width:560px;font-size:12px;line-height:1.5;color:#6E6E73;margin:18px auto 0">${esc(b.legalName)} · ABN ${esc(b.abn)} · ${esc(b.address)}<br>
Tyrebiter never sends bank details by email or text. If anyone asks you to pay somewhere new, call ${esc(b.phone)} first.${footer ? `<br>${footer}` : ""}</p>
</td></tr></table></body></html>`;
}

/** A queued text message as it's sent: the title, the link, and the opt-out link for alerts people can turn off. */
/** A page's code (meta.reply_code, migration 103): 4 digits, or none. */
export function replyCode(meta: Record<string, string> | null | undefined): string | null {
  const v = String(meta?.reply_code ?? "");
  return /^[0-9]{4}$/.test(v) ? v : null;
}

/** A text's words. A page carries its problem's code (meta.reply_code) and asks for it back, only when replies can come
 *  back (it's sent from the on-call number, and Twilio hands each reply to the API: replies). */
export function smsText(b: Business, r: OutboxRow, sign: (payload: string) => string, replies = false) {
  const url = r.link ? b.siteUrl + r.link : b.siteUrl;
  const code = replies ? replyCode(r.meta) : null;
  let t = `Tyrebiter: ${r.title}.${code ? ` Reply ${code} if you're on it.` : ""} ${url}`;
  if (OPTIONAL.has(r.kind) && r.user_id) t += ` Opt out: ${b.siteUrl}/u/${sign(`u:${r.user_id}`)}`;
  return t;
}

/** Who a reply goes to (meta.reply_to): an asking-price seller replies straight to the member who emailed them (migration
 *  64). One plain address, or none (the message still says who it's from). */
export function replyTo(meta: Record<string, string> | null | undefined): string | null {
  const v = String(meta?.reply_to ?? "").trim();
  return v.length <= 254 && /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v) ? v : null;
}

/** What only the email says (meta.email_extra), never a push or a text: after a sale, the other side's name, mobile and
 *  email to sort out the payment and the pick-up (sale_contact_meta(), migration 64). */
export function emailExtra(meta: Record<string, string> | null | undefined): string | null {
  const v = String(meta?.email_extra ?? "").trim();
  return v ? v.slice(0, 1000) : null;
}

/** The last line of an email with somebody else's words in it, or that puts two people in touch (migration 185): it comes from our address, and
 *  what's in it doesn't. */
export const SAFE_LINE = {
  theirs: "That's from another member, not from Tyrebiter.",
  never: "We never ask for your password or a code we've sent you, and you never have to pay anything to be paid.",
};

/** Which of them an email ends with: a question or its answer, a chat and a message about a listing are another member's words (unless we send
 *  them for a business, which the email says already); after a sale, and a business's automatic reply, a reply goes to somebody who isn't us. */
export function safeLine(r: OutboxRow): string | null {
  const reply = replyTo(r.meta), sentFor = r.kind === "dealer_reply" || !!emailExtra(r.meta);
  const theirs = !sentFor && (r.kind === "question" || r.kind === "chat" || (!!reply && String(r.link ?? "").startsWith("/lot/")));
  return theirs ? `${SAFE_LINE.theirs} ${SAFE_LINE.never}` : reply || r.kind === "chat" ? SAFE_LINE.never : null;
}

/** Whose name an email goes out under (meta.from_name: a business's automatic reply, migration 79): "Stella Motors via
 *  Tyrebiter". Plain words only (nothing that could break the header or pose as someone else's address), up to 60. */
export function fromName(meta: Record<string, string> | null | undefined): string | null {
  const v = String(meta?.from_name ?? "").replace(/[^\p{L}\p{N} \t\r\n&'.,()-]|[\u{10000}-\u{10FFFF}]/gu, "").replace(/[ \t\r\n]+/g, " ").trim().slice(0, 60).trim();
  return v ? `${v} via Tyrebiter` : null;
}

/** The sender's From with another name in front of its address: "Tyrebiter <hello@…>" and "Stella Motors via Tyrebiter"
 *  make "Stella Motors via Tyrebiter" <hello@…>. */
export function withFromName(from: string, name: string | null | undefined): string {
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from.trim();
  return name ? `"${name.replace(/["\\]/g, "")}" <${address}>` : from;
}

/** A queued email as it's sent: text and HTML, for alerts people can turn off the manage link and one-click headers, and a
 *  reply address when there is one. */
export function mailFor(b: Business, r: OutboxRow, sign: (payload: string) => string): Mail {
  const url = r.link ? b.siteUrl + r.link : b.siteUrl;
  const optional = OPTIONAL.has(r.kind) && r.user_id;
  const token = optional ? sign(`u:${r.user_id}`) : null;
  const reply = replyTo(r.meta);
  const manage = token ? `${b.siteUrl}/u/${token}` : null;
  const body = [withWarningLink(b, r.body, r.meta), emailExtra(r.meta), safeLine(r)].filter(Boolean).join("\n\n");
  // the cards (Listings you might like by email) go after the first paragraph: in the text, each title (after its mark),
  // line and page
  const cards = mailCards(r.meta);
  let shown = body;
  if (cards.length) {
    const [first, rest] = firstAndRest(body);
    shown = [first, cards.map((c) => [c.tag ? `${c.tag}: ${c.title}` : c.title, c.line, b.siteUrl + c.href].filter(Boolean).join("\n")).join("\n\n"), rest].filter(Boolean).join("\n\n");
  }
  const text = `${shown}\n\n${url}\n\n${b.legalName} · ABN ${b.abn}${manage ? `\nManage alerts or unsubscribe: ${manage}` : ""}`;
  const from = r.kind === "dealer_reply" ? fromName(r.meta) : null;
  return {
    to: r.to_addr,
    ...(from ? { fromName: from } : {}),
    subject: r.title,
    text,
    html: mailHtmlFor(b, r.title, body, url, r.kind === "won" ? "View invoice and collection" : r.kind === "dealer_reply" || r.kind === "watch_offer" || r.kind === "fixed_offer" ? "See the listing"
      : r.kind === "suggestions" ? "See more you might like" : r.kind === "chat" ? "Open the chat" : r.kind === "discover" ? "See all their listings" : "Open Tyrebiter",
      manage ? `<a href="${manage}" style="color:#6E6E73">Manage alerts or unsubscribe</a>` : undefined, cards),
    headers: token || reply ? {
      ...(reply ? { "Reply-To": reply } : {}),
      ...(token ? { "List-Unsubscribe": `<${b.siteUrl}/api/unsubscribe?t=${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}),
    } : undefined,
  };
}
