import { adminApi, audit } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail } from "@/lib/api";
import { QUICK_FIXES, quickFix, runHealth } from "@/lib/health";
import { closeFix, createFix, mergeFix, openPull, previewFix, replyToFix, syncFix } from "@/lib/fixes";
import { HOST_WORDS, type QuickFix } from "@/lib/healthChecks";
import { ADMIN_WORDS, errorStatusMessage, healthSettings, runMessage } from "@/lib/adminWords";
import { FIX_WORDS } from "@/lib/claudeBrief";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Admin → Site health: run the checks, the one-press fixes, error status, and everything to do with Claude Code.
export async function POST(req: Request) {
  const { s: sess, error: denied } = await adminApi();
  if (denied) return denied;
  const { user, profile } = sess;
  if (!user || !profile) return fail(ADMIN_WORDS.adminsOnly, 403);
  await audit(user.id, "site health", null, await req.clone().json().catch(() => ({})), "ok");
  const b = await req.json().catch(() => ({}));
  const db = supabaseAdmin();
  const id = Number(b.id) || 0;
  try {
    switch (b.action) {
      case "run": {
        const r = await runHealth({ probe: true });
        const bad = r.checks.filter((c) => c.status === "fail").length, watch = r.checks.filter((c) => c.status === "warn").length;
        return json({ ok: true, message: runMessage(bad, watch) });
      }
      case "quick-fix": {
        if (typeof b.fix !== "string" || !Object.hasOwn(QUICK_FIXES, b.fix)) return fail(ADMIN_WORDS.unknownFix);
        return json({ ok: true, message: await quickFix(b.fix as QuickFix) });
      }
      case "error-status": {
        if (!["open", "fixed", "ignored"].includes(b.status)) return fail(ADMIN_WORDS.unknownStatus);
        await db.from("app_errors").update({ status: b.status, status_at: new Date().toISOString(), status_by: user.id, ...(b.status !== "open" ? { regressed: false } : {}) }).eq("id", id);
        return json({ ok: true, message: errorStatusMessage(b.status) });
      }
      case "settings": {
        const { data: cur } = await db.from("settings").select("value").eq("key", "health").maybeSingle();
        await db.from("settings").upsert({ key: "health", value: healthSettings(cur?.value, b) });
        return json({ ok: true, message: ADMIN_WORDS.saved });
      }
      case "fix-preview": return json({ ok: true, ...(await previewFix({ task: String(b.task || ""), errorId: Number(b.errorId) || null, checkKey: b.checkKey || null })) });
      case "fix-create": {
        const f = await createFix({ task: String(b.task || ""), errorId: Number(b.errorId) || null, checkKey: b.checkKey || null, userId: user.id });
        return json({ ok: true, fix: f, message: FIX_WORDS.sent });
      }
      case "fix-sync": return json({ ok: true, fix: await syncFix(id, { detail: true }) });
      case "fix-reply": { await replyToFix(id, String(b.text || "")); return json({ ok: true, message: FIX_WORDS.replySent }); }
      case "fix-pr": return json({ ok: true, fix: await openPull(id), message: HOST_WORDS.vercel.prOpened });
      case "fix-merge": return json({ ok: true, message: await mergeFix(id, user.id, String(b.sha || "")) });
      case "fix-close": { await closeFix(id); return json({ ok: true, message: FIX_WORDS.closed }); }
    }
    return fail(ADMIN_WORDS.unknownRequest);
  } catch (e) {
    return fail((e as Error).message || ADMIN_WORDS.didntWork, 400);
  }
}
