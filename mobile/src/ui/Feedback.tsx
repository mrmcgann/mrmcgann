import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { CHANGE_DAYS, COMMENT_MAX, FEEDBACK_NOT_REMOVED, FEEDBACK_RULES, MEMBER_NAME_HINT, REPORT_PROMISE, RATING_KEYS, commentProblem, memberNameProblem, type FeedbackRow, type Rating } from "@/lib/feedback";
import { dateLong } from "@/lib/format";
import { api, errText } from "~/lib/api";
import { SITE } from "~/lib/env";
import { Button, Field, Notice, Soft, T } from "./kit";
import { C, F } from "./theme";

// Feedback after a marketplace sale (migration 48), the app's version of the website's FeedbackBox: what you leave the
// other member, what they left you, a reply and a report to our team. The same rules and words (src/lib/feedback.ts).

export type SaleFeedbackView = { role: "buyer" | "seller" | null; open_until: string; has_name: boolean; mine: FeedbackRow | null; theirs: FeedbackRow | null };
const LOOK: Record<Rating, [string, string, string]> = { positive: ["Positive", C.mint, C.ink], neutral: ["Neutral", C.panel2, C.ink], negative: ["Negative", C.berry, "#FFFFFF"] };

function Rated({ r }: { r: Rating }) {
  const [label, bg, ink] = LOOK[r];
  return <Text style={[s.tag, { backgroundColor: bg, color: ink }]}>{label}</Text>;
}

/** Choose a member name (shown with feedback and listings instead of the real name). */
export function MemberName({ onDone, label = "Your member name" }: { onDone: (name: string) => void; label?: string }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save() {
    const problem = memberNameProblem(name);
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr("");
    try { const r = await api<{ name: string }>("/api/member-name", { body: { name } }); onDone(r.name); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  return (
    <View style={{ gap: 8 }} testID="member-name-form">
      <Field label={label} value={name} onChangeText={setName} maxLength={20} autoCapitalize="none" autoCorrect={false} placeholder="e.g. hilux_dave" hint={MEMBER_NAME_HINT} error={err || undefined} testID="member-name" />
      <Button small kind="dark" title={busy ? "Saving…" : "Save"} busy={busy} onPress={save} style={{ alignSelf: "flex-start" }} />
    </View>
  );
}

export function FeedbackBox({ invoiceId, view, other, onChange }: { invoiceId: string; view: SaleFeedbackView; other: "the seller" | "the buyer"; onChange: () => void }) {
  const mine = view.mine, theirs = view.theirs;
  const canChange = !!mine && !mine.removed_at && Date.now() - new Date(mine.created_at).getTime() < CHANGE_DAYS * 86400000;
  const open = !mine && Date.now() < new Date(view.open_until).getTime();
  const [hasName, setHasName] = useState(view.has_name);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState<Rating | "">(mine?.rating || "");
  const [comment, setComment] = useState(mine?.comment || "");
  const [reply, setReply] = useState("");
  const [report, setReport] = useState("");
  const [reporting, setReporting] = useState(false);
  const [rules, setRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function go(body: Record<string, unknown>, problem: string | null) {
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr("");
    try { await api("/api/feedback", { body }); setEditing(false); setReply(""); setReport(""); setReporting(false); onChange(); }
    catch (e) { setErr(errText(e)); }
    setBusy(false);
  }

  const form = (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", gap: 8 }} accessibilityRole="radiogroup">
        {RATING_KEYS.map((k) => (
          <Pressable key={k} testID={`rate-${k}`} accessibilityRole="radio" accessibilityState={{ checked: rating === k }} onPress={() => setRating(k)}
            style={[s.rate, rating === k && { backgroundColor: LOOK[k][1], borderColor: LOOK[k][1] }]}>
            <Text style={[s.rateText, rating === k && { color: LOOK[k][2] }]}>{LOOK[k][0]}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="A few words about the trade" value={comment} onChangeText={setComment} maxLength={COMMENT_MAX} multiline testID="feedback-comment"
        placeholder={other === "the seller" ? "As described, easy to deal with" : "Paid quickly, picked up on time"}
        hint={`${COMMENT_MAX - comment.length} characters left. Anyone can read it on ${other === "the seller" ? "their" : "the buyer's"} profile. You can change it for ${CHANGE_DAYS} days.`} />
      <Text accessibilityRole="button" onPress={() => setRules(!rules)} style={s.link}>{rules ? "Hide the feedback rules" : "The feedback rules"}</Text>
      {rules ? FEEDBACK_RULES.map((r) => <T key={r} v="small">• {r}</T>) : null}
      <Button testID="feedback-send" title={busy ? "Sending…" : mine ? "Save my feedback" : "Leave feedback"} busy={busy}
        onPress={() => go({ invoiceId, rating, comment }, !rating ? "Choose positive, neutral or negative." : commentProblem(comment))} />
    </View>
  );

  return (
    <Soft style={{ gap: 12 }} testID="feedback-box">
      <T v="strong" style={{ fontSize: 18 }}>Feedback</T>
      {!hasName && !mine && open ? <MemberName label="First, choose your member name (it goes with your feedback)" onDone={() => setHasName(true)} /> : null}
      {mine && !editing ? (
        <View style={{ gap: 6 }} testID="feedback-mine">
          <T v="small">{`Your feedback for ${other}:`}</T>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}><Rated r={mine.rating} /><T v="body" style={{ flexShrink: 1 }}>{mine.comment}</T></View>
          {mine.removed_at ? <T v="small">{`We took it down: ${mine.removed_reason}`}</T> : canChange ? <Text accessibilityRole="button" onPress={() => setEditing(true)} style={s.link}>Change it</Text> : null}
        </View>
      ) : null}
      {(!mine && open && hasName) || editing ? form : null}
      {!mine && !open ? <T v="muted">Feedback for this sale has closed.</T> : null}
      {theirs ? (
        <View style={s.theirs} testID="feedback-theirs">
          <T v="small">{`${other === "the seller" ? "The seller's" : "The buyer's"} feedback for you (${dateLong(theirs.created_at)}):`}</T>
          {theirs.removed_at ? <T v="small">{`We took it down: ${theirs.removed_reason}`}</T> : <>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}><Rated r={theirs.rating} /><T v="body" style={{ flexShrink: 1 }}>{theirs.comment}</T></View>
            {theirs.reply ? <T v="muted">{`Your reply: ${theirs.reply}`}</T> : (
              <View style={{ gap: 8 }}>
                <Field label="Reply (once, and anyone can read it)" value={reply} onChangeText={setReply} maxLength={COMMENT_MAX} testID="feedback-reply" />
                <Button small kind="soft" title="Reply" disabled={busy} onPress={() => go({ id: theirs.id, reply }, reply.trim() ? commentProblem(reply) : "Write a short reply.")} style={{ alignSelf: "flex-start" }} />
              </View>
            )}
            {theirs.reported_at ? <T v="small">{`You reported it on ${dateLong(theirs.reported_at)}. ${REPORT_PROMISE}`}</T> : reporting ? (
              <View style={{ gap: 8 }}>
                <T v="small">{`${FEEDBACK_NOT_REMOVED} ${REPORT_PROMISE}`}</T>
                <Field label="Which rule it breaks, and why" value={report} onChangeText={setReport} maxLength={1000} multiline testID="feedback-report" />
                <Button small kind="soft" title="Send the report" disabled={busy} onPress={() => go({ id: theirs.id, report }, report.trim().length < 10 ? "Tell us which rule it breaks, and why." : null)} style={{ alignSelf: "flex-start" }} />
              </View>
            ) : <Text accessibilityRole="button" onPress={() => setReporting(true)} style={s.link}>Report it to our team</Text>}
          </>}
        </View>
      ) : null}
      {err ? <Notice kind="bad">{err}</Notice> : null}
      <Text accessibilityRole="button" onPress={() => WebBrowser.openBrowserAsync(`${SITE}/help#h-feedback`)} style={s.link}>How feedback works ›</Text>
    </Soft>
  );
}

const s = StyleSheet.create({
  tag: { fontFamily: F.heavy, fontSize: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: "hidden" },
  rate: { flex: 1, height: 44, borderRadius: 22, borderWidth: 2, borderColor: C.line, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" },
  rateText: { fontFamily: F.bold, fontSize: 15, color: C.ink },
  link: { fontFamily: F.bold, fontSize: 15, color: C.blue, paddingVertical: 4 },
  theirs: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 12 },
});
