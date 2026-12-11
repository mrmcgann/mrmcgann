import { CarArt, Tick } from "@/components/CarArt";

// [step number, title, detail] in the order they're done: the ID check comes before the bidding deposit (when deposits are on).
export const JSTEPS: [number, string, string][] = [
  [1, "Account", "Email and password"], [2, "Your details", "Name, date of birth, address"], [3, "Verify mobile", "6-digit SMS code"],
  [5, "Verify ID", "A photo of your driver licence or passport"], [4, "Bidding deposit", "Refundable, by PayID or bank transfer"],
];

const PERKS = ["Watchlist with ending-soon and outbid alerts", "Saved searches that ping you on a match", "Auto-bid up to your max, even while you sleep", "Track your own sale, bid by bid"];

// Step 4 in the card-hold mode (migration 40): a credit or debit card on file, held on only when you win.
const CARD_STEP: [number, string, string] = [4, "Add a card", "Credit or debit, held on only if you win"];
// Step 4 on the marketplace (migration 50): authenticated by topping up the Tyrebiter balance.
const TOPUP_STEP: [number, string, string] = [4, "Get authenticated", "Top up your balance with $10 or more"];
export const MARKET_PERKS = ["A watchlist that reminds you before things close", "Saved searches that tell you when something new is listed",
  "Bid on anything with tyres, from a bull bar to a B-double", "Sell your own: buyers pay you directly"];

export function AuthSide({ heading, step, done, steps, perks = PERKS, note = "Joining is free. Registering, watching and bidding cost nothing. Fees only apply to a vehicle you win.", cardStep = false, topupStep = false }: { heading: React.ReactNode; topupStep?: boolean; step?: number; done?: number[]; steps?: number[]; perks?: string[]; note?: string; cardStep?: boolean }) {
  return (
    <div className="side stage">
      <h2 className="d2" style={{ color: "#FFFFFF", fontSize: "clamp(40px,4.6vw,64px)", position: "relative" }}>{heading}</h2>
      {step ? (
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8, position: "relative" }}>
          {JSTEPS.map((x) => (topupStep && x[0] === 4 ? TOPUP_STEP : cardStep && x[0] === 4 ? CARD_STEP : x)).filter(([n]) => !steps || steps.includes(n)).map(([n, t, d], i) => {
            const cur = n === step, ok = done?.includes(n);
            return (
              <li key={t} style={{ display: "flex", gap: 14, alignItems: "center", padding: "12px 16px", borderRadius: 18, background: cur ? "#FFFFFF" : "rgba(255,255,255,.12)", color: cur ? "#1D1D1F" : "#FFFFFF" }}>
                <span style={{ width: 32, height: 32, borderRadius: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, background: ok ? "var(--mint)" : cur ? "var(--sun)" : "rgba(255,255,255,.2)", color: "#1D1D1F" }}>{ok ? <Tick /> : i + 1}</span>
                <span style={{ display: "flex", flexDirection: "column" }}><b>{t}</b><span style={{ fontSize: 13, opacity: 0.85 }}>{d}</span></span>
              </li>
            );
          })}
        </ol>
      ) : (
        <>
          <CarArt />
          <div className="perks">{perks.map((p) => <div key={p}>{p}</div>)}</div>
        </>
      )}
      <p style={{ position: "relative", fontSize: 14, opacity: 0.9 }}>{note}</p>
    </div>
  );
}
