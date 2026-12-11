import type { Metadata } from "next";
import { SellForm } from "./SellForm";
import { PHOTO_RULES, VIDEO_STEPS } from "@/lib/sellForm";
import { HELP as RAW, SELLER_AGREEMENT, fillLegal, legalValues } from "@/content/legal";
import { getSettingsCached } from "@/lib/cache";
import { CAT, sellCategories, sellStates } from "@/lib/vehicles";
import { env } from "@/lib/env";
import Link from "next/link";
import { isMarketplace, type SellingSettings } from "@/lib/marketplace";
import { MARKET_HELP, MARKET_SELLER_TERMS, marketLegal } from "@/content/marketplace";
import { extrasText, freeRelistDays, packagePrice, pricesText } from "@/lib/listingPlans";
import { storePrice } from "@/lib/stores";
import { MarketSell } from "./MarketSell";
import type { BalanceSettings } from "@/lib/balance";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettingsCached().catch(() => ({} as Record<string, Record<string, unknown>>));
  return isMarketplace(settings.selling as SellingSettings)
    ? { title: "Sell", description: "Sell anything with tyres yourself: cars, trucks, bikes, boats, caravans and parts. You set the price and how long it runs, and buyers pay you directly. Vehicles from $19 to list; parts free." }
    : { title: "Sell your truck", description: "Sell your truck in our weekly online auction to verified buyers. One short form, your phone photos and a short video. Buyers view it at your place by appointment, pay us first, then collect it from you." };
}

// The marketplace (migrations 44 to 49): the owner sells, chooses how long it runs, pays to list; the buyer pays them
const MARKET_STEPS: [string, string, string, string][] = [
  ["1", "Tell us about it", "What it is, how it's going, your phone photos and your reserve or Buy Now price. About 10 minutes.", "tangerine"],
  ["2", "Verify and set up", "We text you a link: verify your ID in your browser, choose your member name, and add the account your buyer pays you into.", "sun"],
  ["3", "Your video, our checks", "You film a short walkaround (we tell you exactly what). We check your photos, video and papers and do the PPSR search from here: no visit needed.", "lime"],
  ["4", "Choose how it runs", "2 to 30 days, closing at the time you pick, and how it's shown (Basic, Standard or Premium). Pay to list, and it goes live.", "sky"],
  ["5", "Sold: paid directly", "Your buyer pays into your account. Confirm it in your dashboard, hand it over, and leave each other feedback.", "grape"],
];
const MARKET_CMP = [["Who deals with buyers", "You", "The dealer", "You, with every buyer ID-verified"], ["Price achieved", "What you can negotiate", "Usually trade price", "What buyers compete to pay in your auction"], ["Photos and listing", "Your own", "Not needed", "Your phone photos and video, checked by us"], ["Visitors to your yard", "Anyone who rings", "None", "Verified members only, at times you agree"], ["Payment", "Scams and bounced transfers", "Low risk", "Straight into your account; hand it over once it's arrived"], ["What it costs", "Ads add up", "The dealer's margin", "From $19 to list, nothing off the price"]];

const steps = (v: Record<string, string>) => [
  ["1", "Fill in and sign", "What it is, how it's going, your phone photos, reserve or no reserve, then sign with your finger. About 10 minutes.", "tangerine"],
  ["2", "We call you", "Within 1 business day, with the auction estimate we'd put on it. Then you verify your ID in your browser: about 2 minutes.", "sun"],
  ["3", "Your video, our checks", "You film a short walkaround (we tell you exactly what). We check your photos, video and papers from here: we don't need to visit to list it.", "lime"],
  ["4", "Viewings and the auction", "Verified buyers can view it at your place by appointment: we agree every visit with you and tell you who's coming. Then it goes into our weekly online auction: bidding opens Monday 11am and closes Thursday from 8pm. You can lower your reserve until it closes.", "sky"],
  ["5", "Handover and payout", `The buyer pays Tyrebiter in full first. Then they collect it from you with a release code, at a time we agree with you. You're paid within ${v.PAYOUT_DAYS} business days after their claim window closes.`, "grape"],
];
const CMP = [["Who deals with buyers", "You", "The dealer", "Tyrebiter"], ["Price achieved", "What you can negotiate", "Usually trade price", "What buyers compete to pay, live"], ["Photos and listing", "Your own", "Not needed", "Your phone photos and video, checked and written up by us"], ["Visitors to your yard", "Anyone who rings", "None", "Verified buyers only, by appointment, named to you first"], ["Payment risk", "Scams and bounced transfers", "Low", "Low: the buyer pays us in full before they collect"], ["Paperwork", "All yours", "Handled", "Handled, including your notice of disposal"]];

export default async function Sell() {
  const settings = await getSettingsCached();
  const v = legalValues(settings);
  const HELP = fillLegal(RAW, settings, { text: true });
  const sellFaq = (isMarketplace(settings.selling as SellingSettings) ? marketLegal(MARKET_HELP, settings, { text: true }).find((h) => h[0] === "h-selling")?.[2] : HELP.find((h) => h[0] === "h-sell")?.[2]) || [];
  const market = isMarketplace(settings.selling as SellingSettings);
  const clauses = market ? marketLegal(MARKET_SELLER_TERMS, settings) : fillLegal(SELLER_AGREEMENT, settings);
  const cats = sellCategories(settings.selling as { categories?: unknown } | undefined);
  const what = cats.map((c) => (CAT[c]?.label || c).toLowerCase()).join(", ");
  // the marketplace, the Trade Me way: list it yourself (/sell/new)
  if (market) return <MarketSell selling={settings.selling as Parameters<typeof MarketSell>[0]["selling"]} balance={settings.balance as BalanceSettings} faq={sellFaq as [string, string][]} />;
  return (
    <div className="wrap">
      <div className="center hero">
        <span className="eyebrow" style={{ color: "var(--grape)" }}>Sell your {what}</span>
        <h1 className="d1" style={{ fontSize: "clamp(56px,10vw,124px)" }}>Sold properly.<br /><span className="serif" style={{ color: "var(--grape)" }}>From your yard.</span></h1>
        {market
          ? <p className="lede">Your own online auction, Trade Me style. Send your phone photos and a short video; we check them and the papers. You choose how long it runs (2 to 30 days), your reserve and any Buy Now price. Every buyer is ID-verified and pays you directly, and nothing comes off the price.</p>
          : <p className="lede">Send us your phone photos and a short video. We check them and the papers, write the listing and put it in our next weekly auction. Verified buyers view it at your place by appointment, and the buyer collects it from you once they&apos;ve paid us in full. We sell {what} kept in {v.SELL_STATES}.</p>}
      </div>
      <div className="sf-wrap" id="appraisal">
        <SellForm clauses={clauses} phone={env.phone} categories={cats} states={sellStates(settings.selling as { states?: unknown } | undefined)} market={market} />
      </div>

      <section id="how-sell">
        <h2 className="d2" style={{ textAlign: "center", marginBottom: 56 }}>How selling works.</h2>
        <div className="steps5">{(market ? MARKET_STEPS : steps(v)).map(([n, t, d, c]) => <div key={n}><span className={`dot bg-${c}`} style={c === "grape" ? { color: "#FFFFFF" } : undefined}>{n}</span><h3 style={{ fontSize: 22, fontWeight: 800 }}>{t}</h3><p className="muted">{d}</p></div>)}</div>
      </section>

      <section>
        <div className="panel" data-testid="sell-remote">
          <div className="center" style={{ gap: 16, marginBottom: 48 }}>
            <h2 className="d2">Your phone. <span className="serif">Our checks.</span></h2>
            <p className="lede">We don&apos;t visit to list it: your photos and video are the listing. We check every one against the papers, the rego and the PPSR search before it goes up, and say on the listing what came from you and what we checked.</p>
          </div>
          <div className="two" style={{ gap: 24 }}>
            <div className="soft bg-lime" style={{ gap: 12 }}>
              <b style={{ fontSize: 22 }}>The photos.</b>
              <ul className="sf-rules" style={{ color: "var(--ink)" }}>{PHOTO_RULES.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
            <div className="soft bg-sky" style={{ gap: 12 }}>
              <b style={{ fontSize: 22 }}>The walkaround video.</b>
              <ol className="sf-rules" style={{ color: "var(--ink)" }}>{VIDEO_STEPS.map((r) => <li key={r}>{r}</li>)}</ol>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="d2" style={{ textAlign: "center", marginBottom: 40 }}>Compare your options.</h2>
        <div className="cmp"><table><thead><tr><th scope="col"><span className="hide">Feature</span></th><th scope="col">Private sale</th><th scope="col">Dealer trade-in</th><th scope="col" className="us" style={{ color: "var(--ink)" }}>Tyrebiter</th></tr></thead>
          <tbody>{(market ? MARKET_CMP : CMP).map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="muted">{r[1]}</td><td className="muted">{r[2]}</td><td className="us">{r[3]}</td></tr>)}</tbody></table></div>
      </section>

      {market ? (
      <section id="fees" data-testid="sell-market-fees">
        <div className="center" style={{ gap: 14, marginBottom: 40 }}><h2 className="d2">Simple fees.</h2><p className="lede">Pay to list, by how it&apos;s shown and what it&apos;s worth. No commission: nothing comes off the price.</p></div>
        <div className="fees">
          <div className="bg-sun"><span style={{ fontSize: 18, fontWeight: 700 }}>Listing</span><b>From {`$${packagePrice("basic", 0, settings.selling as Parameters<typeof packagePrice>[2])}`}</b><span>{pricesText(settings.selling as Parameters<typeof pricesText>[0])}.</span></div>
          <div className="bg-sky"><span style={{ fontSize: 18, fontWeight: 700 }}>Extras, if you like</span><b>One by one</b><span>{extrasText(settings.selling as Parameters<typeof extrasText>[0]).replace(/^a/, "A")}. Listing again free within {freeRelistDays(settings.selling as Parameters<typeof freeRelistDays>[0])} days if it doesn&apos;t sell.</span></div>
          <div className="bg-grape" style={{ color: "#FFFFFF" }}><span style={{ fontSize: 18, fontWeight: 700 }}>Commission</span><b>$0</b><span>Your buyer pays you directly, and pays no buyer fees either.</span></div>
        </div>
      </section>
      ) : (
      <section id="fees">
        <div className="center" style={{ gap: 14, marginBottom: 40 }}><h2 className="d2">Simple fees.</h2><p className="lede">Agreed before we list. No sale, no commission.</p></div>
        <div className="fees">
          <div className="bg-sun"><span style={{ fontSize: 18, fontWeight: 700 }}>Listing</span><b>$0</b><span>Our weekly online auction, to buyers Australia-wide.</span></div>
          <div className="bg-sky"><span style={{ fontSize: 18, fontWeight: 700 }}>Checks &amp; condition report</span><b>$0</b><span>We check your photos and video, write the condition report and do the PPSR search.</span></div>
          <div className="bg-grape" style={{ color: "#FFFFFF" }}><span style={{ fontSize: 18, fontWeight: 700 }}>Seller fee</span><b>{v.SELLER_FEE.startsWith("none") ? "$0" : v.SELLER_FEE.split(" of")[0]}</b><span>{v.SELLER_FEE.startsWith("none") ? "Buyers pay our fees. You receive the sale price, less any finance we pay out." : "Only when it sells."}</span></div>
        </div>
      </section>
      )}

      <section id="fleet">
        <div className="panel" style={{ background: "var(--ink)", color: "#FFFFFF", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 32, flexWrap: "wrap" }}>
          {market ? <>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 760 }}><h2 className="d3" style={{ color: "#FFFFFF" }}>Selling as a business?</h2><p style={{ fontSize: 20, color: "#D2D2D7" }}>Open a store: your own branded page with every listing you have live, for {`$${storePrice(settings.selling as { store_price?: unknown })}`} a month. Licensed dealers welcome.</p></div>
            <Link className="btn" style={{ background: "var(--lime)", color: "var(--ink)" }} href="/account/store">Open a store</Link>
          </> : <>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 760 }}><h2 className="d3" style={{ color: "#FFFFFF" }}>Trucks, fleets &amp; estates.</h2><p style={{ fontSize: 20, color: "#D2D2D7" }}>Selling several vehicles, a fleet or a deceased estate? One consultant, one agreement, anywhere in Australia.</p></div>
          <a className="btn" style={{ background: "var(--lime)", color: "var(--ink)" }} href="#appraisal">Start the form above</a>
          </>}
        </div>
      </section>

      <section className="center">
        <h2 className="d2" style={{ marginBottom: 32 }}>Questions.</h2>
        <div className="faq">{sellFaq.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </section>
    </div>
  );
}
