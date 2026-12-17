import { adminApi } from "@/lib/admin";
import { fail } from "@/lib/api";
import { ask } from "@/lib/claude";
import { ADMIN_WORDS } from "@/lib/adminWords";
import { ASK_WORDS } from "@/lib/askWords";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// "Ask Claude" in Admin → Site health. Answers as a stream of lines (one JSON event each) so the panel can show
// what Claude is looking at while it works.
export async function POST(req: Request) {
  const { s: sess, error: denied } = await adminApi();
  if (denied) return denied;
  const { user, profile } = sess;
  if (!user || !profile) return fail(ADMIN_WORDS.adminsOnly, 403);
  const b = await req.json().catch(() => ({}));
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const ev of ask(b.messages, { errorId: Number(b.errorId) || null, checkKey: typeof b.checkKey === "string" ? b.checkKey : null })) {
          controller.enqueue(enc.encode(`${JSON.stringify(ev)}\n`));
        }
      } catch (e) {
        controller.enqueue(enc.encode(`${JSON.stringify({ type: "error", text: (e as Error).message || ASK_WORDS.wentWrong })}\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
