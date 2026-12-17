import Link from "next/link";
import type { Metadata } from "next";
import { HELP as RAW, fillLegal } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { legalDoc } from "@/content/marketplace";
import { HELP_PAGE, HELP_TILES } from "@/lib/pageWords";
import { GRADES } from "@/lib/grades";
import { env } from "@/lib/env";
import { HelpSearch } from "./HelpSearch";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  return isMarketplace(settings.selling as SellingSettings)
    ? { title: HELP_PAGE.title, description: HELP_PAGE.description, alternates: { canonical: "/help" } }
    : { title: "Help centre", description: "How bidding, paying, transferring ownership and collecting work at Tyrebiter, with answers to common questions from buyers and sellers.", alternates: { canonical: "/help" } };
}

export default async function Help() {
  const settings = await getSettingsCached();
  // the marketplace's Help, as the API serves it
  const market = isMarketplace(settings.selling as SellingSettings);
  const HELP = market ? legalDoc("help", settings).sections : fillLegal(RAW, settings, { text: true });
  return (
    <div className="wrap">
      <div className="center hero" style={{ paddingBottom: 0 }}>
        <span className="eyebrow" style={{ color: "var(--blue)" }}>{HELP_PAGE.eyebrow}</span>
        <h1 className="d2">{HELP_PAGE.heading}</h1>
        <p className="lede">{HELP_PAGE.lede}</p>
        <HelpSearch market={market} items={HELP.flatMap(([id, title, qs]) => qs.map(([q, a]) => ({ section: title, id, q, a })))} />
      </div>
      <div className="four" style={{ marginTop: 40 }}>
        {HELP.map(([id, title, qs], i) => (
          // the tile's colour set on it: .tile's own white comes after the bg- colours in the style sheet
          <a key={id} className="tile" href={`#${id}`} style={{ padding: 24, background: `var(--${HELP_TILES[i % HELP_TILES.length]})` }}>
            <h3>{title}</h3><span style={{ fontWeight: 600 }}>{HELP_PAGE.answers(qs.length)}</span>
          </a>
        ))}
      </div>
      {HELP.map(([id, title, qs]) => (
        <section key={id} id={id} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <h2 className="d3" style={{ marginBottom: 16, width: "min(880px,100%)" }}>{title}.</h2>
          <div className="faq">
            {qs.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                {a === "INCREMENTS" ? (
                  <><p>Each auto-bid step depends on the current bid.</p>
                    <div className="cmp" style={{ marginTop: 6 }}><table style={{ minWidth: 0 }}><thead><tr><th scope="col">Current bid</th><th scope="col">Increment</th></tr></thead><tbody><tr><td>Under $5,000</td><td>$100</td></tr><tr><td>$5,000 to $19,999</td><td>$250</td></tr><tr><td>$20,000 and over</td><td>$500</td></tr></tbody></table></div></>
                ) : a === "GRADES" ? (
                  <div className="cmp" style={{ marginTop: 10 }}><table style={{ minWidth: 0 }}><thead><tr><th scope="col">Grade</th><th scope="col">What it means</th></tr></thead><tbody>{GRADES.map(([g, n, d]) => <tr key={g}><td style={{ whiteSpace: "nowrap" }}>{g} · {n}</td><td style={{ textAlign: "left", color: "var(--ink2)" }}>{d}</td></tr>)}</tbody></table></div>
                ) : <p>{a}</p>}
              </details>
            ))}
          </div>
        </section>
      ))}
      <section>
        <div className="panel" style={{ display: "flex", justifyContent: "space-between", gap: 32, flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}><h2 className="d3">{HELP_PAGE.stillTitle}</h2><p className="muted" style={{ fontSize: 18 }}>{HELP_PAGE.still(env.phone, env.supportEmail)}</p></div>
          <Link className="btn btn-dark" href="/terms">{market ? HELP_PAGE.terms : "Read the terms of sale"}</Link>
        </div>
      </section>
    </div>
  );
}
