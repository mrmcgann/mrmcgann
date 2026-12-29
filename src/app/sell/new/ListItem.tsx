"use client";
import { Fragment, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CarArt } from "@/components/CarArt";
import { CAT, CATEGORIES, makesFor, modelsFor, partMakes, partModels } from "@/lib/vehicles";
import { FUELS, TRANSMISSIONS } from "@/lib/sellForm";
import { MARKET_CATEGORIES, MARKET_SELLER_ACKS } from "@/lib/marketplace";
import {
  BLANK_LISTING, EDIT_NOTE, EDIT_NOTE_ASKING, LIST_STEPS, PAY_METHODS, PICKUP, SALE_KINDS, STATES, detailFields, editLockHint, editProblem, isPartsCategory,
  listingProblem, stepProblem, suggestTitle, type ListingForm, type PayMethod, type ShipOption,
} from "@/lib/listItem";
import { conditionsFor } from "@/lib/newOrUsed";
import { moneyAuto } from "@/lib/format";
import { SHIP_MAX } from "@/lib/shipping";
import { LIST_WORDS as W, partAsks } from "@/lib/sellWords";
import { RUN_DAYS_MAX, RUN_DAYS_MIN, closeAt, closeLabel, hourLabel } from "@/lib/listingPlans";
import { cleanPhoto } from "@/lib/photoPrep";
import { photoUrl } from "@/lib/photos";

type Step = (typeof LIST_STEPS)[number][0];
type Photo = { id: string; path: string; sort: number };
export interface ListItemProps {
  id: number | null; step: Step; form: ListingForm | null; photos: Photo[]; confirmed: boolean;
  address: string; addressNotes: string; memberName: string | null; fullName: string;
  bank: { name: string; bsb: string; account: string; payid: string } | null;
  mediaMax: number;
  /** A live listing being changed (migration 57): what stays as it is, and when it closes. */
  edit?: { locks: string[]; closes: string | null } | null;
  /** The seller's checked mobile, as an asking-price listing shows it (migration 64), and how long one runs. */
  mobile?: string; askingDays?: number;
}

type SetField = <K extends keyof ListingForm>(k: K, v: ListingForm[K]) => void;
type Locks = readonly (keyof ListingForm)[];
const EDIT_STEPS: Step[] = ["details", "photos", "price", "delivery"];

const carsLike = (c: string) => ["cars", "specialist-cars", "wrecked-cars"].includes(c);
const makesOf = (c: string) => (carsLike(c) ? [...new Set([...makesFor("cars"), ...makesFor("utes"), ...makesFor("vans")])].sort() : isPartsCategory(c) ? partMakes(c) : makesFor(c));
const modelsOf = (make: string, c: string) => (isPartsCategory(c) ? partModels(make, c) : carsLike(c) ? [...new Set([...modelsFor(make, "cars"), ...modelsFor(make, "utes"), ...modelsFor(make, "vans")])] : modelsFor(make, c));

// List an item, the reference site's way (migration 52): a category, the details, photos, the price and how long it runs,
// pick-up and payment, then the seller terms, and (on the page, once confirmed) how it's shown and paying to list.
export function ListItem(p: ListItemProps) {
  const router = useRouter();
  const [f, setF] = useState<ListingForm>(p.form || BLANK_LISTING);
  const [id, setId] = useState<number | null>(p.id);
  const [step, setStep] = useState<Step>(p.step);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof ListingForm>(k: K, v: ListingForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const at = LIST_STEPS.findIndex(([k]) => k === step);

  // how its price shows (migration 164) is chosen on the new website: one shown another way stays that way until its price is typed here
  const kept = { ways: [f.price_type] };
  async function save(next: Step) {
    const problem = stepProblem(step, f, kept);
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr("");
    const res = await fetch("/api/listings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "save", id, step, form: f }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error || W.saveFailed); return; }
    setId(d.id);
    setStep(next);
    router.replace(`/sell/new?id=${d.id}&step=${next}`, { scroll: false });
    if (next === "confirm") router.refresh();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const back = () => { const prev = LIST_STEPS[Math.max(at - 1, 0)][0]; setErr(""); setStep(prev); if (id) router.replace(`/sell/new?id=${id}&step=${prev}`, { scroll: false }); };
  const nextOf = (s: Step) => LIST_STEPS[LIST_STEPS.findIndex(([k]) => k === s) + 1]?.[0] || "confirm";

  // a live listing (migration 57): every part in one place, saved together; what stays is shown as it is
  const locks = (p.edit?.locks || []) as Locks;
  const [fee, setFee] = useState<{ due: number; text: string } | null>(null);
  const [saved, setSaved] = useState<{ closes: string | null; extended: boolean; paid: number } | null>(null);
  const show = (k: Step) => { setErr(""); setStep(k); if (id) router.replace(`/sell/new?id=${id}&step=${k}`, { scroll: false }); };
  async function saveEdit(pay?: number) {
    const whole = listingProblem(f, kept);
    const problem = whole?.problem || (p.form ? editProblem(p.form, f, locks) : null);
    if (problem) {
      if (whole && whole.step !== step) show(whole.step === "category" ? "details" : whole.step);
      setErr(problem); setFee(null); return;
    }
    setBusy(true); setErr(""); setSaved(null);
    const res = await fetch("/api/listings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "edit", id, form: f, ...(pay ? { pay } : {}) }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.status === 402 && d.code === "edit_fee") { setFee({ due: Number(d.due), text: String(d.error || "") }); return; }
    setFee(null);
    if (!res.ok) { setErr(d.error || W.saveFailed); return; }
    setSaved({ closes: d.ends_at ?? null, extended: !!d.extended, paid: Number(d.paid) || 0 });
    router.refresh();
  }

  if (p.edit && id) {
    return (
      <div className="li" data-testid="list-item-edit">
        <p className="muted" style={{ margin: 0 }}>{p.form?.sale === "classified" ? EDIT_NOTE_ASKING : EDIT_NOTE}</p>
        <nav className="seg" aria-label="Your listing" style={{ alignSelf: "flex-start" }}>
          {EDIT_STEPS.map((k) => (
            <button key={k} type="button" className={k === step ? "on" : ""} aria-current={k === step ? "step" : undefined} onClick={() => show(k)} data-testid={`li-tab-${k}`}>
              {LIST_STEPS.find(([x]) => x === k)?.[1]}
            </button>
          ))}
        </nav>
        {step === "details" && <Details f={f} set={set} locks={locks} editing />}
        {step === "photos" && <Photos lotId={id} initial={p.photos} max={p.mediaMax} category={f.category} />}
        {step === "price" && <Price f={f} set={set} locks={locks} closes={p.edit.closes} mobile={p.mobile} askingDays={p.askingDays} />}
        {step === "delivery" && <Delivery f={f} set={set} />}
        {err && <div className="notice bad" role="alert" data-testid="li-error">{err}</div>}
        {fee && (
          <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 10 }} role="alert" data-testid="li-fee">
            <span>{fee.text}</span>
            <span style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-blue" style={{ height: 44 }} onClick={() => saveEdit(fee.due)} disabled={busy} data-testid="li-fee-pay">{busy ? W.saving : W.payAndSave(fee.due)}</button>
              <button type="button" className="btn btn-soft" style={{ height: 44 }} onClick={() => setFee(null)} disabled={busy}>{W.keepPrice}</button>
            </span>
          </div>
        )}
        {saved && (
          <div className="notice ok" role="status" data-testid="li-saved">
            {W.saved(saved.paid ? moneyAuto(saved.paid) : null, saved.extended && saved.closes ? closeLabel(saved.closes, f.state || null) : null)} <Link className="blue" href={`/lot/${id}`} style={{ fontWeight: 700 }}>{W.seeIt}</Link>
          </div>
        )}
        <div className="li-nav">
          <Link className="btn btn-soft" href="/sell/dashboard?tab=active">My listings</Link>
          <button type="button" className="btn btn-blue" onClick={() => saveEdit()} disabled={busy} data-testid="li-save">{busy ? W.saving : W.save}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="li" data-testid="list-item">
      <ol className="li-steps" aria-label="Steps">
        {LIST_STEPS.map(([k, label], i) => (
          <li key={k} className={i === at ? "on" : i < at ? "li-done" : ""} aria-current={i === at ? "step" : undefined}>
            <span className="n">{i + 1}</span><span className="l">{label}</span>
          </li>
        ))}
      </ol>

      {step === "category" && (
        <div className="li-sec">
          <h2 className="d3">{W.category}</h2>
          <div className="sf-types li-cats" role="group" aria-label="Category">
            {CATEGORIES.filter((c) => MARKET_CATEGORIES.includes(c.key)).map((c) => (
              <button key={c.key} type="button" aria-pressed={f.category === c.key} className={`sf-type${f.category === c.key ? " on" : ""}`}
                onClick={() => setF((x) => ({ ...x, category: c.key, kind: x.category === c.key ? x.kind : "" }))} data-testid={`li-cat-${c.key}`}>
                <span className={`stage bg-${c.backdrop}`}><CarArt type={c.silhouette} /></span>
                <span className="sf-type-l">{c.label}</span>
              </button>
            ))}
          </div>
          {f.category && (
            <div className="field"><span>{W.kind(CAT[f.category]?.one)}</span>
              <div className="chips" role="group" aria-label="Kind">
                {CAT[f.category].kinds.map(([k, label]) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => set("kind", k)} data-testid={`li-kind-${k}`}>{label}</button>)}
              </div>
            </div>
          )}
        </div>
      )}

      {step === "details" && <Details f={f} set={set} />}

      {step === "photos" && (id ? <Photos lotId={id} initial={p.photos} max={p.mediaMax} category={f.category} /> : <p className="muted">{W.photosFirst}</p>)}

      {step === "price" && <Price f={f} set={set} mobile={p.mobile} askingDays={p.askingDays} />}

      {step === "delivery" && <Delivery f={f} set={set} />}

      {step === "confirm" && id && !p.confirmed && (
        <Confirm id={id} f={f} address={p.address} addressNotes={p.addressNotes} memberName={p.memberName} fullName={p.fullName} bank={p.bank} />
      )}

      {err && <div className="notice bad" role="alert" data-testid="li-error">{err}</div>}

      {step !== "confirm" && (
        <div className="li-nav">
          {at > 0 && <button type="button" className="btn btn-soft" onClick={back} disabled={busy}>{W.back}</button>}
          <button type="button" className="btn btn-blue" onClick={() => save(nextOf(step))} disabled={busy || (step === "category" && (!f.category || !f.kind))} data-testid="li-next">
            {busy ? W.saving : step === "delivery" ? W.review : W.next}
          </button>
        </div>
      )}
      {step === "confirm" && !p.confirmed && <div className="li-nav"><button type="button" className="btn btn-soft" onClick={back}>{W.back}</button></div>}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}

function Details({ f, set, locks = [], editing = false }: { f: ListingForm; set: SetField; locks?: Locks; editing?: boolean }) {
  const fields = detailFields(f.category);
  const parts = isPartsCategory(f.category);
  const c = CAT[f.category];
  const suggestion = suggestTitle(f);
  const makes = useMemo(() => makesOf(f.category), [f.category]);
  const models = useMemo(() => (f.make ? modelsOf(f.make, f.category) : []), [f.make, f.category]);
  const has = (k: keyof ListingForm) => fields.includes(k);
  const locked = (k: keyof ListingForm) => locks.includes(k);
  const input = (k: keyof ListingForm, label: string, o: React.InputHTMLAttributes<HTMLInputElement> & { hint?: string } = {}) => {
    const { hint, ...rest } = o;
    return <Field label={label} hint={locked(k) ? editLockHint(k) : hint}><input className="input" value={String(f[k] ?? "")} onChange={(e) => set(k, e.target.value as never)} {...rest} disabled={locked(k)} data-testid={`li-${k}`} /></Field>;
  };
  return (
    <div className="li-sec">
      <h2 className="d3">{W.details}</h2>
      {editing && c && (
        <div className="field"><span>{W.kindLive(c.label, c.one)}</span>
          <div className="chips" role="group" aria-label="Kind">
            {c.kinds.map(([k, label]) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => set("kind", k)} disabled={locked("kind") && f.kind !== k} data-testid={`li-kind-${k}`}>{label}</button>)}
          </div>
          <span className="hint">{locked("kind") ? editLockHint("kind") : W.categoryStays}</span>
        </div>
      )}
      {parts && (
        <div className="field"><span>{W.condition}</span>
          <div className="chips" role="group" aria-label="Condition">
            {conditionsFor(f.category, false).map(([k, label]) => <button key={k} type="button" aria-pressed={f.condition === k} onClick={() => set("condition", k as ListingForm["condition"])} data-testid={`li-cond-${k}`}>{label}</button>)}
          </div>
        </div>
      )}
      {!parts && (
        <div className="li-grid">
          {has("year") && input("year", W.year, { inputMode: "numeric", maxLength: 4, placeholder: "2018" })}
          {input("make", W.make, { list: "li-makes", autoComplete: "off", placeholder: W.makeExample(f.category) })}
          {input("model", W.model, { list: "li-models", autoComplete: "off" })}
          {has("variant") && input("variant", W.variant, { autoComplete: "off" })}
          {has("odometer") && input("odometer", W.odometer, { inputMode: "numeric", placeholder: "84000" })}
          {has("hours") && input("hours", W.hours(f.category, c?.usage), { inputMode: "numeric" })}
          {has("transmission") && <Field label={W.transmission}><select className="input" value={f.transmission} onChange={(e) => set("transmission", e.target.value)}><option value="">{W.choose}</option>{TRANSMISSIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
          {has("fuel") && <Field label={W.fuel}><select className="input" value={f.fuel} onChange={(e) => set("fuel", e.target.value)}><option value="">{W.choose}</option>{FUELS.map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>}
          {has("engine_cc") && input("engine_cc", W.engine, { inputMode: "numeric" })}
          {has("gvm_kg") && input("gvm_kg", W.gvm, { inputMode: "numeric", hint: W.gvmHint })}
          {has("berths") && input("berths", W.berths, { inputMode: "numeric" })}
          {has("length_m") && input("length_m", W.length, { inputMode: "decimal" })}
          {has("colour") && input("colour", W.colour)}
          {has("lams") && <Field label={W.lams}><select className="input" value={f.lams} onChange={(e) => set("lams", e.target.value as ListingForm["lams"])}><option value="">{W.choose}</option><option value="yes">Yes</option><option value="no">No</option></select></Field>}
        </div>
      )}
      {parts && (
        <div className="li-grid">
          {partAsks(f.category).map(([k, label, example]) => (
            <Fragment key={k}>{input(k, label, { list: k === "make" ? "li-makes" : k === "model" ? "li-models" : undefined, autoComplete: "off", placeholder: example })}</Fragment>
          ))}
        </div>
      )}
      <datalist id="li-makes">{makes.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="li-models">{models.map((x) => <option key={x} value={x} />)}</datalist>

      {has("registration") && (
        <div className="field"><span>{W.registration}</span>
          <div className="chips" role="group" aria-label="Registration">
            <button type="button" aria-pressed={f.registration === "registered"} onClick={() => set("registration", "registered")}>{W.registered}</button>
            <button type="button" aria-pressed={f.registration === "unregistered"} onClick={() => set("registration", "unregistered")}>{W.unregistered}</button>
          </div>
          {f.registration === "registered" && (
            <div className="li-grid" style={{ marginTop: 10 }}>
              {input("rego_plate", W.plate, { autoComplete: "off", maxLength: 10 })}
              <Field label={W.regoExpiry}><input className="input" type="date" value={f.rego_expiry} onChange={(e) => set("rego_expiry", e.target.value)} /></Field>
            </div>
          )}
        </div>
      )}

      <Field label={W.title} hint={<>{W.titleHint}{suggestion && suggestion !== f.title && <> <button type="button" className="linkbtn" onClick={() => set("title", suggestion)}>{W.takeTitle(suggestion)}</button></>}</>}>
        <input className="input" value={f.title} maxLength={80} onChange={(e) => set("title", e.target.value)} placeholder={W.titleExample(f.category, suggestion)} data-testid="li-title" />
      </Field>
      <Field label={W.description} hint={W.descriptionHint}>
        <textarea className="input" value={f.description} maxLength={6000} onChange={(e) => set("description", e.target.value)} style={{ minHeight: 180 }} data-testid="li-description" />
      </Field>

      <div className="li-grid">
        {input("suburb", W.suburb, { autoComplete: "address-level2" })}
        <Field label={W.state} hint={locked("state") ? editLockHint("state") : undefined}><select className="input" value={f.state} onChange={(e) => set("state", e.target.value)} disabled={locked("state")} data-testid="li-state"><option value="">{W.choose}</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select></Field>
        {input("postcode", W.postcode, { inputMode: "numeric", maxLength: 4 })}
      </div>
      <span className="hint" style={{ marginTop: -6 }}>{W.where}</span>
    </div>
  );
}

function Photos({ lotId, initial, max, category }: { lotId: number; initial: Photo[]; max: number; category: string }) {
  const [photos, setPhotos] = useState<Photo[]>(initial);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr("");
    const list = Array.from(files).slice(0, Math.max(max - photos.length, 0));
    if (!list.length) { setErr(W.photosMost(max)); return; }
    setBusy(list.length);
    for (const file of list) {
      try {
        const blob = await cleanPhoto(file);
        const body = new FormData();
        body.append("lotId", String(lotId)); body.append("file", blob, "photo.jpg");
        const res = await fetch("/api/listings/photos", { method: "POST", body });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { setErr(d.error || W.photoFailed); break; }
        setPhotos((x) => [...x, d.photo]);
      } catch (e) { setErr(e instanceof Error ? e.message : W.photoUnreadable); }
      setBusy((n) => Math.max(n - 1, 0));
    }
    setBusy(0);
    if (input.current) input.current.value = "";
  }
  async function remove(ph: Photo) {
    const res = await fetch("/api/listings/photos", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, id: ph.id }) });
    if (res.ok) setPhotos((x) => x.filter((y) => y.id !== ph.id));
  }
  async function move(i: number, by: number) {
    const j = i + by;
    if (j < 0 || j >= photos.length) return;
    const next = [...photos]; [next[i], next[j]] = [next[j], next[i]];
    setPhotos(next);
    await fetch("/api/listings/photos", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId, order: next.map((x) => x.id) }) });
  }
  return (
    <div className="li-sec">
      <h2 className="d3">{W.photos}</h2>
      <p className="muted" style={{ margin: 0 }}>{W.photosLine(max, CAT[category]?.one || "item", isPartsCategory(category))}</p>
      <div className="li-photos" data-testid="li-photos">
        {photos.map((ph, i) => (
          <figure key={ph.id} className="li-photo">
            <img src={photoUrl(ph.path)} alt={`Photo ${i + 1}`} />
            {i === 0 && <span className="li-cover">{W.cover}</span>}
            <span className="li-photo-acts">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move earlier">‹</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === photos.length - 1} aria-label="Move later">›</button>
              <button type="button" onClick={() => remove(ph)} aria-label="Remove">✕</button>
            </span>
          </figure>
        ))}
        {photos.length < max && (
          <button type="button" className="li-add" onClick={() => input.current?.click()} disabled={busy > 0} data-testid="li-add-photo">
            {busy ? W.adding(busy) : W.addPhotos}
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => add(e.target.files)} />
      {err && <div className="notice bad" role="alert">{err}</div>}
      <span className="hint">{W.photosPrivacy}</span>
    </div>
  );
}

function Price({ f, set, locks = [], closes: live = null, mobile = "", askingDays = 90 }: { f: ListingForm; set: SetField; locks?: Locks; closes?: string | null; mobile?: string; askingDays?: number }) {
  const closes = closeAt(new Date(), Number(f.run_days), Number(f.end_hour), f.state);
  // how it's sold (migration 64): an auction, or an asking price (never for parts); it stays once it's live
  const parts = isPartsCategory(f.category);
  const asking = f.sale === "classified" && !parts;
  const how = (
    <div className="field"><span>{W.saleHow}</span>
      <div className="chips" role="group" aria-label={W.saleHow}>
        {SALE_KINDS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={(asking ? "classified" : "auction") === k} disabled={locks.includes("sale") || (k === "classified" && parts)}
            onClick={() => set("sale", k)} data-testid={`li-sale-${k}`}>{label}</button>
        ))}
      </div>
      <span className="hint">{locks.includes("sale") ? W.saleStays : parts ? W.partsAuction : SALE_KINDS.find(([k]) => k === (asking ? "classified" : "auction"))![2]}</span>
    </div>
  );
  if (asking) {
    return (
      <div className="li-sec">
        <h2 className="d3">{live ? W.priceLive : W.price}</h2>
        {how}
        <div className="li-grid">
          <label className="field"><span>{W.asking}</span>
            <span className="moneyin"><span className="muted">$</span><input inputMode="numeric" value={f.asking_price} onChange={(e) => { const price = e.target.value.replace(/[^0-9]/g, ""); set("asking_price", price); set("price_type", "asking"); set("price_before_gst", ""); }} data-testid="li-asking" /></span>
            <span className="hint">{W.askingHint}</span>
          </label>
        </div>
        <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <input type="checkbox" checked={f.near_offer} onChange={(e) => set("near_offer", e.target.checked)} style={{ width: 20, height: 20 }} data-testid="li-near-offer" /><span>{W.nearOffer}</span>
        </label>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <input type="checkbox" checked={f.show_phone} onChange={(e) => set("show_phone", e.target.checked)} style={{ width: 20, height: 20, flexShrink: 0 }} data-testid="li-show-phone" />
          <span style={{ display: "flex", flexDirection: "column", gap: 2 }}><span>{W.showPhone}</span><span className="hint" style={{ margin: 0 }}>{W.showPhoneHint(mobile)}</span></span>
        </label>
        {!live && <span className="hint" style={{ marginTop: -6 }} data-testid="li-asking-runs">{W.askingRuns(askingDays)}</span>}
      </div>
    );
  }
  const moneyIn = (k: "start_price" | "reserve" | "buy_now", label: string, hint: string, id: string) => (
    <label className="field"><span>{label}</span>
      <span className="moneyin"><span className="muted">$</span><input inputMode="numeric" value={f[k]} onChange={(e) => set(k, e.target.value.replace(/[^0-9]/g, ""))} disabled={locks.includes(k)} data-testid={id} /></span>
      <span className="hint">{locks.includes(k) ? editLockHint(k) : hint}</span>
    </label>
  );
  if (live) {
    return (
      <div className="li-sec">
        <h2 className="d3">{W.priceLive}</h2>
        {how}
        <div className="li-grid">
          {moneyIn("start_price", W.start, W.startHint, "li-start")}
          {moneyIn("reserve", W.reserve, W.reserveHintLive, "li-reserve")}
          {moneyIn("buy_now", W.buyNow, W.buyNowHintLive, "li-buynow")}
        </div>
        <span className="hint" style={{ marginTop: -6 }} data-testid="li-closes">{W.closesLive(closeLabel(live, f.state || null))}</span>
      </div>
    );
  }
  return (
    <div className="li-sec">
      <h2 className="d3">{W.price}</h2>
      {how}
      <div className="li-grid">
        {moneyIn("start_price", W.start, W.startHint, "li-start")}
        {moneyIn("reserve", W.reserve, W.reserveHint, "li-reserve")}
        {moneyIn("buy_now", W.buyNow, W.buyNowHint, "li-buynow")}
      </div>
      <div className="li-grid">
        <Field label={W.runs}><select className="input" value={f.run_days} onChange={(e) => set("run_days", e.target.value)} data-testid="li-days">
          {Array.from({ length: RUN_DAYS_MAX - RUN_DAYS_MIN + 1 }, (_, i) => i + RUN_DAYS_MIN).map((d) => <option key={d} value={d}>{W.days(d, 7)}</option>)}
        </select></Field>
        <Field label={W.closesAt}><select className="input" value={f.end_hour} onChange={(e) => set("end_hour", e.target.value)} data-testid="li-hour">
          {Array.from({ length: 24 }, (_, h) => h).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
        </select></Field>
      </div>
      <span className="hint" style={{ marginTop: -6 }}>{W.closesLine(closeLabel(closes, f.state || null))}</span>
    </div>
  );
}

function Delivery({ f, set }: { f: ListingForm; set: SetField }) {
  const ship = f.shipping || [];
  const setShip = (i: number, o: Partial<ShipOption>) => set("shipping", ship.map((x, j) => (j === i ? { ...x, ...o } : x)));
  const toggle = (m: PayMethod) => set("pay_methods", f.pay_methods.includes(m) ? f.pay_methods.filter((x) => x !== m) : [...f.pay_methods, m]);
  return (
    <div className="li-sec">
      <h2 className="d3">{W.delivery}</h2>
      <div className="field"><span>{W.pickup}</span>
        <div className="chips" role="group" aria-label="Pick-up">
          {PICKUP.map(([k, l]) => <button key={k} type="button" aria-pressed={f.pickup === k} onClick={() => set("pickup", k)} data-testid={`li-pickup-${k}`}>{l}</button>)}
        </div>
      </div>
      <div className="field"><span>{W.shipping}</span>
        {ship.map((o, i) => (
          <div key={i} className="li-ship">
            <input className="input" value={o.label} maxLength={40} onChange={(e) => setShip(i, { label: e.target.value })} placeholder={W.shipWhere} aria-label="Where to" />
            <span className="moneyin" style={{ height: 52, fontSize: 18 }}><span className="muted">$</span><input inputMode="decimal" value={Number.isFinite(o.cost) ? String(o.cost) : ""} onChange={(e) => setShip(i, { cost: Number(e.target.value.replace(/[^0-9.]/g, "") || 0) })} aria-label="Price" style={{ fontSize: 18 }} /></span>
            <button type="button" className="linkbtn" onClick={() => set("shipping", ship.filter((_, j) => j !== i))}>{W.remove}</button>
          </div>
        ))}
        {ship.length < SHIP_MAX && <button type="button" className="btn btn-soft" style={{ alignSelf: "flex-start", height: 42 }} onClick={() => set("shipping", [...ship, { label: "", cost: 0 }])} data-testid="li-add-ship">{W.addShip}</button>}
        <label style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 6 }}><input type="checkbox" checked={f.ship_arrange} onChange={(e) => set("ship_arrange", e.target.checked)} style={{ width: 20, height: 20 }} /><span>{W.shipArrange}</span></label>
        <span className="hint">{W.shipHint}</span>
      </div>
      <div className="field"><span>{W.payHow}</span>
        <div className="chips" role="group" aria-label="Payment">
          {PAY_METHODS.map(([k, l]) => <button key={k} type="button" aria-pressed={f.pay_methods.includes(k)} onClick={() => toggle(k)} data-testid={`li-pay-${k}`}>{l}</button>)}
        </div>
        {f.pay_methods.includes("other") && <input className="input" value={f.pay_note} maxLength={200} onChange={(e) => set("pay_note", e.target.value)} placeholder={W.payElse} style={{ marginTop: 8 }} />}
        <span className="hint">{f.sale === "classified" && !isPartsCategory(f.category) ? W.payHintAsking : W.payHint}</span>
      </div>
    </div>
  );
}

function Confirm({ id, f, address, addressNotes, memberName, fullName, bank }: {
  id: number; f: ListingForm; address: string; addressNotes: string; memberName: string | null; fullName: string; bank: ListItemProps["bank"];
}) {
  const router = useRouter();
  // an asking price (migration 64): the seller gives a buyer their address and account themselves, so we keep neither
  const asking = f.sale === "classified" && !isPartsCategory(f.category);
  const needsBank = !asking && f.pay_methods.some((m) => m === "bank" || m === "payid");
  const [v, setV] = useState({ memberName: "", address, addressNotes, bankName: bank?.name || fullName, bsb: bank?.bsb || "", account: bank?.account || "", payid: bank?.payid || "", business: false, gst: false, abn: "" });
  const [acks, setAcks] = useState<string[]>([]);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: keyof typeof v, x: string | boolean) => setV((y) => ({ ...y, [k]: x }));
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const res = await fetch("/api/listings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      op: "confirm", id, agree, acknowledgements: acks, memberName: v.memberName, address: v.address, addressNotes: v.addressNotes,
      bank: { name: v.bankName, bsb: v.bsb, account: v.account, payid: v.payid }, business: v.business, gst: v.gst, abn: v.abn,
    }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error || W.saveFailed); return; }
    router.refresh();
  }
  return (
    <form className="li-sec" onSubmit={go} noValidate data-testid="li-confirm">
      <h2 className="d3">{W.confirm}</h2>
      {!memberName && (
        <Field label={W.memberName} hint={W.memberNameHint}>
          <input className="input" value={v.memberName} maxLength={20} onChange={(e) => set("memberName", e.target.value)} autoComplete="off" data-testid="li-member" />
        </Field>
      )}
      {asking ? <p className="muted" style={{ margin: 0 }} data-testid="li-asking-private">{W.askingPrivate}</p> : (
        <>
          <Field label={W.address} hint={W.addressHint}>
            <input className="input" value={v.address} onChange={(e) => set("address", e.target.value)} autoComplete="street-address" data-testid="li-address" />
          </Field>
          <Field label={W.directions}><input className="input" value={v.addressNotes} maxLength={300} onChange={(e) => set("addressNotes", e.target.value)} placeholder={W.directionsExample} /></Field>
        </>
      )}
      {needsBank && (
        <div className="soft" style={{ gap: 12 }}>
          <b>{W.account}</b>
          <div className="li-grid">
            <Field label={W.accountName}><input className="input" value={v.bankName} onChange={(e) => set("bankName", e.target.value)} data-testid="li-bank-name" /></Field>
            <Field label={W.bsb}><input className="input" inputMode="numeric" maxLength={7} value={v.bsb} onChange={(e) => set("bsb", e.target.value)} placeholder="000-000" data-testid="li-bsb" /></Field>
            <Field label={W.accountNumber}><input className="input" inputMode="numeric" maxLength={10} value={v.account} onChange={(e) => set("account", e.target.value)} data-testid="li-account" /></Field>
            {f.pay_methods.includes("payid") && <Field label={W.payid}><input className="input" value={v.payid} onChange={(e) => set("payid", e.target.value)} placeholder={W.payidExample} /></Field>}
          </div>
          <span className="hint" style={{ margin: 0 }}>{W.accountHint}</span>
        </div>
      )}
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><input type="checkbox" checked={v.business} onChange={(e) => set("business", e.target.checked)} style={{ width: 20, height: 20, flexShrink: 0 }} /><span>{W.business}</span></label>
      {v.business && (
        <div className="li-grid">
          <label style={{ display: "flex", gap: 10, alignItems: "center" }}><input type="checkbox" checked={v.gst} onChange={(e) => set("gst", e.target.checked)} style={{ width: 20, height: 20 }} /><span>{W.gst}</span></label>
          {v.gst && <Field label={W.abn}><input className="input" inputMode="numeric" value={v.abn} onChange={(e) => set("abn", e.target.value)} /></Field>}
        </div>
      )}
      <div className="soft" style={{ gap: 10 }}>
        <b>{W.promises}</b>
        {MARKET_SELLER_ACKS.map(([k, text]) => (
          <label key={k} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
            <input type="checkbox" checked={acks.includes(k)} onChange={(e) => setAcks(e.target.checked ? [...new Set([...acks, k])] : acks.filter((x) => x !== k))} style={{ width: 20, height: 20, flexShrink: 0 }} data-testid={`li-ack-${k}`} />
            <span style={{ fontSize: 15 }}>{text}</span>
          </label>
        ))}
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ width: 20, height: 20, flexShrink: 0 }} data-testid="li-agree" />
          <span style={{ fontSize: 15 }}>{W.terms[0]}<Link className="blue" href="/seller-agreement" target="_blank" style={{ fontWeight: 700 }}>{W.terms[1]}</Link>{W.terms[2]}</span>
        </label>
      </div>
      {err && <div className="notice bad" role="alert">{err}</div>}
      <button className="btn btn-blue" disabled={busy} data-testid="li-confirm-go">{busy ? W.saving : W.confirmGo}</button>
    </form>
  );
}
