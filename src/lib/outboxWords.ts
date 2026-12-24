// What a queued message says when it's sent (src/lib/outbox.ts sends it): an email's text and HTML with its opt-out
// link and headers, and a text message's words. Pure (the business's details and the link signer are passed in), so
// the API's sender is held to it word for word by exported cases (api/tools/export-words.mjs).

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
// business's automatic reply, migration 79)
export const OPTIONAL = new Set(["ending", "searches", "marketing", "outbid", "favourites", "price_drop", "question", "dealer_reply", "watch_offer", "fixed_offer"]);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// Branded, simple HTML that renders well in every mail app.
export function mailHtmlFor(b: Business, title: string, body: string, link?: string, linkLabel = "Open Tyrebiter", footer?: string) {
  // Links to our own site in the text become clickable (the text is escaped first).
  const site = b.siteUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const linkify = (t: string) => t.replace(new RegExp(`(${site}/[^\\s<]*)`, "g"), '<a href="$1" style="color:#2F5BFF">$1</a>');
  const paras = esc(body).split(/\n{1,2}/).map((p) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#1D1D1F">${linkify(p)}</p>`).join("");
  return `<!doctype html><html><body style="margin:0;background:#F5F5F7;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif">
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
  const extra = emailExtra(r.meta);
  const body = extra ? `${r.body}\n\n${extra}` : r.body;
  const text = `${body}\n\n${url}\n\n${b.legalName} · ABN ${b.abn}${manage ? `\nManage alerts or unsubscribe: ${manage}` : ""}`;
  const from = r.kind === "dealer_reply" ? fromName(r.meta) : null;
  return {
    to: r.to_addr,
    ...(from ? { fromName: from } : {}),
    subject: r.title,
    text,
    html: mailHtmlFor(b, r.title, body, url, r.kind === "won" ? "View invoice and collection" : r.kind === "dealer_reply" || r.kind === "watch_offer" || r.kind === "fixed_offer" ? "See the listing" : "Open Tyrebiter",
      manage ? `<a href="${manage}" style="color:#6E6E73">Manage alerts or unsubscribe</a>` : undefined),
    headers: token || reply ? {
      ...(reply ? { "Reply-To": reply } : {}),
      ...(token ? { "List-Unsubscribe": `<${b.siteUrl}/api/unsubscribe?t=${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}),
    } : undefined,
  };
}
