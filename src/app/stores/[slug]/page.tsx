import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFeesCached, getStoreCached } from "@/lib/cache";
import { supabasePublic } from "@/lib/supabase/anon";
import { StoreLots } from "./StoreLots";
import { storeImageUrl } from "@/lib/photos";
import { textOn } from "@/lib/stores";
import { STORE_PAGE } from "@/lib/pageWords";
import { sinceLine, summaryLine } from "@/lib/feedback";
import { formatAbn } from "@/lib/abn";
import type { Lot } from "@/lib/types";

export const revalidate = 60;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = await getStoreCached(slug);
  if (!p) return { title: "Store", robots: { index: false } };
  return { title: p.store.name, description: p.store.tagline || `${p.store.name} on Tyrebiter.`, alternates: { canonical: `/stores/${p.store.slug}` } };
}

// A business's store page (migration 49): its branding, its words and contact details, its own pages (migration 65), its
// record, its banners taking turns (migration 66) and every listing it has live (searchable once there are a few). What
// the store says is the business's own (website terms); buying works as it does everywhere else.
export default async function Store({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await getStoreCached(slug);
  if (!p) notFound();
  const s = p.store;
  const ink = textOn(s.colour);
  const fees = await getFeesCached();
  const { data: lots } = p.listings.length ? await supabasePublic().from("lots").select("*").in("id", p.listings).eq("status", "live").order("promo_rank", { ascending: false }).order("ends_at").limit(96) : { data: [] };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
      <div style={{ height: "clamp(140px,22vw,300px)", background: s.banner_path ? `center/cover url(${storeImageUrl(s.banner_path)})` : s.colour }} />
      <div className="wrap" style={{ display: "flex", flexDirection: "column", gap: 24, marginTop: -72 }}>
        <div className="soft" style={{ background: s.colour, color: ink, flexDirection: "row", gap: 20, alignItems: "center", flexWrap: "wrap" }} data-testid="store-head">
          {s.logo_path && <img src={storeImageUrl(s.logo_path)} alt={`${s.name} logo`} style={{ width: 96, height: 96, borderRadius: 24, objectFit: "cover", background: "#FFFFFF" }} />}
          <span style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: "1 1 280px" }}>
            <h1 className="d2" style={{ color: ink, wordBreak: "break-word" }}>{s.name}</h1>
            {s.tagline && <span style={{ fontSize: 19, fontWeight: 600 }}>{s.tagline}</span>}
            <span style={{ opacity: 0.85, fontSize: 15 }}>{[[s.suburb, s.state].filter(Boolean).join(" "), s.licence, s.abn ? `ABN ${formatAbn(s.abn)}` : null].filter(Boolean).join(" · ")}</span>
          </span>
        </div>
        <div className="grid2">
          <div className="soft" style={{ gap: 8 }}>
            <b>{STORE_PAGE.about}</b>
            <p style={{ margin: 0, whiteSpace: "pre-line" }}>{s.about || STORE_PAGE.aboutDefault(s.name)}</p>
          </div>
          <div className="soft" style={{ gap: 8 }} data-testid="store-contact">
            <b>{STORE_PAGE.contact}</b>
            {s.phone && <span>{STORE_PAGE.phone} <b style={{ userSelect: "all" }}>{s.phone}</b></span>}
            {s.website && <a className="blue" href={s.website} target="_blank" rel="noopener noreferrer nofollow">{s.website.replace(/^https:\/\//, "")}</a>}
            <span>{summaryLine(p.summary)}{p.member ? <> · <Link className="blue" href={`/members/${encodeURIComponent(p.member)}`}>{STORE_PAGE.feedback}</Link></> : null}</span>
            <span className="muted">{[p.id_verified ? STORE_PAGE.idVerified : null, sinceLine(p.since)].filter(Boolean).join(" · ")}</span>
            {(s.pages || []).length > 0 && (
              <div className="store-info" data-testid="store-pages">
                {(s.pages || []).map((pg) => (
                  <details key={pg.title}><summary>{pg.title}</summary><p>{pg.body}</p></details>
                ))}
              </div>
            )}
            <span className="hint" style={{ margin: 0 }}>{STORE_PAGE.own}</span>
          </div>
        </div>
        <StoreLots lots={(lots || []) as Lot[]} fees={fees} slug={s.slug} promos={s.promos || []} />
      </div>
    </div>
  );
}
