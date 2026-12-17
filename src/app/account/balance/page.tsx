import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { payBank } from "@/lib/env";
import { safePath } from "@/lib/safePath";
import { AccountNav } from "../AccountNav";
import { BalanceHome, type GstReceiptMonth, type MyBalance } from "./BalanceHome";

export const metadata: Metadata = { title: "Your balance" };
export const dynamic = "force-dynamic";

export default async function BalancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const back = sp.back ? safePath(sp.back, "") || null : null;
  const { supabase, user, profile } = await getSession();
  if (!user || !profile) redirect(`/signin?next=${encodeURIComponent(`/account/balance${back ? `?back=${encodeURIComponent(back)}` : ""}`)}`);
  const [{ data }, { data: receipts }] = await Promise.all([supabase.rpc("my_balance"), supabase.rpc("my_gst_receipts")]);
  const bank = payBank();
  const session = sp.session && /^cs_[A-Za-z0-9_]+$/.test(sp.session) ? sp.session : null;
  return (
    <div className="wrap">
      <div className="acctgrid">
        <AccountNav current="balance" profile={profile} />
        <BalanceHome b={data as MyBalance} receipts={(receipts || []) as GstReceiptMonth[]} bank={bank.bsb && bank.account ? bank : null} back={back} session={session} name={profile.first_name || ""} fullName={[profile.first_name, profile.last_name].filter(Boolean).join(" ")} />
      </div>
    </div>
  );
}
