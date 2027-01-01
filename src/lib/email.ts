import "server-only";
import { env, has } from "@/lib/env";
import { mailHtmlFor, withFromName, type Business, type Mail } from "@/lib/outboxWords";

export type { Mail } from "@/lib/outboxWords";

export interface SendResult { ok: boolean; status: number; error?: string; test?: boolean }

// Branded, simple HTML that renders well in every mail app (the words: src/lib/outboxWords.ts).
export function mailHtml(title: string, body: string, link?: string, linkLabel = "Open Tyrebiter", footer?: string) {
  return mailHtmlFor(business(), title, body, link, linkLabel, footer);
}

/** The business's details as emails and texts carry them. */
export const business = (): Business => ({ siteUrl: env.siteUrl, legalName: env.legalName, abn: env.abn, address: env.address, phone: env.phone });

export async function sendEmail(m: Mail): Promise<SendResult> {
  if (!has.email) {
    console.log("[email:test]", JSON.stringify({ to: m.to, subject: m.subject, attachments: m.attachments?.length ?? 0 }));
    return { ok: true, status: 200, test: true };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: withFromName(env.emailFrom, m.fromName), to: m.to, subject: m.subject, text: m.text, html: m.html, headers: m.headers, attachments: m.attachments }),
  });
  return { ok: res.ok, status: res.status, error: res.ok ? undefined : (await res.text()).slice(0, 300) };
}

// Up to 100 emails in one request (Resend batch). No attachments.
export async function sendEmailBatch(list: Mail[]): Promise<SendResult> {
  if (!list.length) return { ok: true, status: 200 };
  if (!has.email) {
    list.forEach((m) => console.log("[email:test]", JSON.stringify({ to: m.to, subject: m.subject })));
    return { ok: true, status: 200, test: true };
  }
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(list.map((m) => ({ from: withFromName(env.emailFrom, m.fromName), to: m.to, subject: m.subject, text: m.text, html: m.html, headers: m.headers }))),
  });
  return { ok: res.ok, status: res.status, error: res.ok ? undefined : (await res.text()).slice(0, 300) };
}
