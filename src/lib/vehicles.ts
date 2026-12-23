// Everything Tyrebiter can list: the categories Trade Me Motors sells (migration 50, Rory 11 December 2026): Aircraft,
// Boats & marine, Buses, Car parts & accessories, Car stereos, Caravans & motorhomes, Cars (utes and vans are kinds of
// car), Horse floats, Motorbikes, Specialist cars, Trailers, Trucks and Wrecked cars. Utes, vans and machinery stay for
// the agent model and old listings.
// Shared by the browser (search bar, filters) and the server (search API).
// Plain TypeScript with relative imports only, so tests can run it directly.
import { distanceLine } from "./places.ts";

export type CategoryKey = "aircraft" | "boats" | "buses" | "car-parts" | "car-stereos" | "caravans" | "cars" | "horse-floats" | "motorbikes"
  | "specialist-cars" | "trailers" | "trucks" | "wrecked-cars" | "utes" | "vans" | "machinery";
export type VehicleType = "car" | "ute" | "truck" | "van" | "bus" | "bike" | "caravan" | "boat" | "trailer" | "tractor"
  | "plane" | "float" | "part" | "stereo" | "classic" | "wreck";
export type Usage = "km" | "hours" | "none";

export interface Category {
  key: CategoryKey;
  label: string;        // "Caravans & motorhomes"
  short: string;        // "Caravans"
  one: string;          // "caravan" (for sentences)
  silhouette: VehicleType;
  backdrop: string;
  usage: Usage;         // what the meter measures
  kinds: [string, string][]; // [key, label]
  extras: ("lic" | "gvm" | "cc" | "lams" | "berths" | "length" | "hours" | "drive")[];
}

export const CATEGORIES: Category[] = [
  { key: "cars", label: "Cars", short: "Cars", one: "car", silhouette: "car", backdrop: "tangerine", usage: "km", extras: ["drive"],
    kinds: [["sedan", "Sedan"], ["hatch", "Hatchback"], ["wagon", "Wagon"], ["suv", "SUV"], ["coupe", "Coupe"], ["convertible", "Convertible"], ["people-mover", "People mover"], ["ute", "Ute"], ["van", "Van"]] },
  { key: "utes", label: "Utes & 4x4", short: "Utes & 4x4", one: "ute", silhouette: "ute", backdrop: "sky", usage: "km", extras: ["drive"],
    kinds: [["dual-cab", "Dual cab ute"], ["single-cab", "Single cab ute"], ["extra-cab", "Extra cab ute"], ["cab-chassis", "Cab chassis"], ["4wd-wagon", "4WD wagon"]] },
  { key: "vans", label: "Vans", short: "Vans", one: "van", silhouette: "van", backdrop: "lilac", usage: "km", extras: ["drive"],
    kinds: [["van", "Van"], ["crew-van", "Crew van"], ["refrigerated-van", "Refrigerated van"], ["high-roof", "High-roof van"]] },
  { key: "trucks", label: "Trucks", short: "Trucks", one: "truck", silhouette: "truck", backdrop: "lime", usage: "km", extras: ["lic", "gvm", "drive"],
    kinds: [["prime-mover", "Prime mover"], ["tipper", "Tipper"], ["curtainsider", "Curtainsider"], ["tray", "Tray / tabletop"], ["pantech", "Pantech"], ["refrigerated", "Refrigerated"], ["cab-chassis", "Cab chassis"],
      ["tilt-tray", "Tilt tray"], ["beavertail", "Beavertail"], ["crane", "Crane truck"], ["tanker", "Tanker"], ["agitator", "Concrete agitator"], ["hook-lift", "Hook lift / skip"], ["waste", "Waste / compactor"],
      ["vacuum", "Vacuum / sucker"], ["service", "Service body"], ["livestock", "Livestock"], ["car-carrier", "Car carrier"], ["light", "Light truck"], ["rigid", "Rigid truck"]] },
  { key: "trailers", label: "Trailers", short: "Trailers", one: "trailer", silhouette: "trailer", backdrop: "coral", usage: "none", extras: ["gvm", "length"],
    kinds: [["box", "Box trailer"], ["car", "Car trailer"], ["plant", "Plant trailer"], ["tipping", "Tipping trailer"], ["flat-top", "Flat top"], ["semi", "Semi-trailer"], ["horse", "Horse float"], ["boat", "Boat trailer"]] },
  { key: "buses", label: "Buses", short: "Buses", one: "bus", silhouette: "bus", backdrop: "sun", usage: "km", extras: ["lic"],
    kinds: [["minibus", "Minibus"], ["bus", "Bus"], ["coach", "Coach"]] },
  { key: "motorbikes", label: "Motorbikes", short: "Motorbikes", one: "motorbike", silhouette: "bike", backdrop: "berry", usage: "km", extras: ["cc", "lams"],
    kinds: [["road", "Road"], ["sport", "Sport"], ["cruiser", "Cruiser"], ["adventure", "Adventure"], ["dirt", "Dirt & off-road"], ["scooter", "Scooter"], ["atv", "Quad / ATV"], ["utv", "Side-by-side"]] },
  { key: "caravans", label: "Caravans & motorhomes", short: "Caravans", one: "caravan", silhouette: "caravan", backdrop: "mint", usage: "none", extras: ["berths", "length"],
    kinds: [["caravan", "Caravan"], ["pop-top", "Pop-top"], ["camper", "Camper trailer"], ["motorhome", "Motorhome"], ["campervan", "Campervan"], ["fifth-wheeler", "Fifth wheeler"]] },
  { key: "boats", label: "Boats & marine", short: "Boats", one: "boat", silhouette: "boat", backdrop: "blueberry", usage: "hours", extras: ["length", "hours"],
    kinds: [["runabout", "Runabout"], ["tinny", "Tinny"], ["fishing", "Fishing boat"], ["cabin", "Cabin cruiser"], ["jet-ski", "Jet ski"], ["yacht", "Yacht"], ["pontoon", "Pontoon"]] },
  { key: "aircraft", label: "Aircraft", short: "Aircraft", one: "aircraft", silhouette: "plane", backdrop: "sky", usage: "hours", extras: ["hours"],
    kinds: [["aeroplane", "Aeroplanes"], ["helicopter", "Helicopters"], ["glider", "Gliders"], ["microlight", "Microlights & gyrocopters"]] },
  { key: "car-parts", label: "Car parts & accessories", short: "Car parts", one: "part", silhouette: "part", backdrop: "lilac", usage: "none", extras: [],
    kinds: [["wheels-tyres", "Wheels & tyres"], ["engine", "Engine & drivetrain"], ["exterior", "Body & exterior"], ["lighting", "Lights"], ["interior", "Interior"],
      ["performance", "Performance"], ["towing", "Towing & racks"], ["accessories", "Accessories"], ["tools", "Tools & car care"], ["other", "Other parts"]] },
  { key: "car-stereos", label: "Car stereos", short: "Car stereos", one: "stereo", silhouette: "stereo", backdrop: "grape", usage: "none", extras: [],
    kinds: [["head-unit", "Head units"], ["speakers", "Speakers"], ["amplifiers", "Amplifiers"], ["subwoofers", "Subwoofers"], ["navigation", "GPS & navigation"], ["other", "Other"]] },
  { key: "horse-floats", label: "Horse floats", short: "Horse floats", one: "horse float", silhouette: "float", backdrop: "mint", usage: "none", extras: ["gvm"],
    kinds: [["one-horse", "1 horse"], ["two-horse", "2 horse"], ["three-plus", "3 horse or more"], ["gooseneck", "Gooseneck"], ["horse-truck", "Horse truck"]] },
  { key: "specialist-cars", label: "Specialist cars", short: "Specialist cars", one: "car", silhouette: "classic", backdrop: "tangerine", usage: "km", extras: ["drive"],
    kinds: [["classic", "Classic"], ["muscle", "Muscle & performance"], ["hot-rod", "Hot rods & customs"], ["race", "Race & rally"], ["kit", "Kit & replica"], ["vintage", "Vintage"]] },
  { key: "wrecked-cars", label: "Wrecked cars", short: "Wrecked cars", one: "car", silhouette: "wreck", backdrop: "coral", usage: "km", extras: [],
    kinds: [["repairable", "Repairable"], ["parts", "For parts"], ["statutory", "Statutory write-off"]] },
  { key: "machinery", label: "Machinery & farm", short: "Machinery", one: "machine", silhouette: "tractor", backdrop: "grape", usage: "hours", extras: ["hours"],
    kinds: [["tractor", "Tractor"], ["excavator", "Excavator"], ["skid-steer", "Skid steer"], ["loader", "Loader"], ["backhoe", "Backhoe"], ["forklift", "Forklift"], ["telehandler", "Telehandler"], ["mower", "Ride-on mower"]] },
];

export const CAT: Record<string, Category> = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

/** Truck specifications: the words for the listing and the choices in the editor (migration 37). */
export const CONFIGURATIONS = ["4x2", "4x4", "6x2", "6x4", "6x6", "8x4", "10x4"];
export const CAB_LABEL: Record<string, string> = { day: "Day cab", sleeper: "Sleeper cab", crew: "Crew cab" };
export const SUSPENSION_LABEL: Record<string, string> = { air: "Airbag", spring: "Spring", mixed: "Airbag and spring" };
/** Brakes and fitted features (migration 38), word for word with truck_detail_label() in the database. */
export const BRAKES: [string, string][] = [["abs_disc", "ABS, disc"], ["abs_drum", "ABS, drum"], ["abs_disc_drum", "ABS, disc front and drum rear"],
  ["disc", "Disc"], ["drum", "Drum"], ["disc_drum", "Disc front, drum rear"]];
export const BRAKES_LABEL: Record<string, string> = Object.fromEntries(BRAKES);
export const TRUCK_FEATURES: [string, string][] = [["aircon", "Air conditioning"], ["uhf", "UHF radio"], ["cruise", "Cruise control"],
  ["engine_brake", "Engine brake"], ["retarder", "Retarder"], ["diff_locks", "Diff locks"], ["pto", "PTO"], ["tow_coupling", "Tow coupling"],
  ["fifth_wheel", "Fifth wheel"], ["tailgate_loader", "Tailgate loader"], ["crane", "Crane"], ["reversing_camera", "Reversing camera"],
  ["bullbar", "Bullbar"], ["fridge", "Cab fridge"]];
export const FEATURE_LABEL: Record<string, string> = Object.fromEntries(TRUCK_FEATURES);
/** A truck's fitted features, in the order of the list. */
export const truckFeatures = (features?: string[] | null) => TRUCK_FEATURES.filter(([k]) => (features || []).includes(k)).map(([, label]) => label);

export type TruckLot = {
  year?: number | null; make?: string | null; model?: string | null; variant?: string | null; category?: string | null; kind?: string | null;
  body?: string | null; engine?: string | null; transmission?: string | null; fuel?: string | null; odometer?: number | null; hours?: number | null;
  colour?: string | null; seats?: number | null; keys?: number | null; gvm_kg?: number | null; registration?: string | null;
  rego_state?: string | null; rego_expiry?: string | null; id?: number | null;
  configuration?: string | null; gcm_kg?: number | null; tare_kg?: number | null; engine_hp?: number | null; cab?: string | null;
  suspension?: string | null; emissions?: string | null; gearbox?: string | null; rear_axles?: string | null; brakes?: string | null;
  wheelbase_mm?: number | null; fuel_capacity_l?: number | null; body_size?: string | null; features?: string[] | null;
};
const kgs = (n?: number | null) => (n ? `${n.toLocaleString("en-AU")} kg` : null);
/** The truck rows for a listing's specifications (empty values left out by the caller). */
export function truckSpecs(l: TruckLot): [string, string | null][] {
  return [["Configuration", l.configuration || null], ["GCM", kgs(l.gcm_kg)], ["Tare", kgs(l.tare_kg)], ["Power", l.engine_hp ? `${l.engine_hp} hp` : null],
    ["Cab", l.cab ? CAB_LABEL[l.cab] || l.cab : null], ["Rear suspension", l.suspension ? SUSPENSION_LABEL[l.suspension] || l.suspension : null], ["Emissions", l.emissions || null]];
}

export type SpecGroup = { key: string; title: string; rows: [string, string][] };
/** A truck's details the way truck buyers read them (the truck sites' "listing details" and "further details"): the
 *  listing itself, the engine and driveline, weights and size, and the cab. Empty rows are left out, and so is an
 *  empty group. `where` is the place line the listing already shows ("Wacol, QLD"), under `whereLabel`. */
export function truckDetails(l: TruckLot, where?: string | null, whereLabel = "Where it's kept"): SpecGroup[] {
  const regoUntil = l.rego_expiry ? new Date(`${String(l.rego_expiry).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-AU", { month: "short", year: "numeric", timeZone: "UTC" }) : null;
  const rego = l.registration === "unregistered" ? "Sold without plates"
    : l.registration === "registered" ? [`Registered${l.rego_state ? ` in ${l.rego_state}` : ""}`, regoUntil ? `until ${regoUntil}` : null].filter(Boolean).join(", ") : null;
  const groups: [string, string, [string, string | number | null | undefined][]][] = [
    ["listing", "Listing details", [["Year", l.year], ["Make", l.make], ["Model", [l.model, l.variant].filter(Boolean).join(" ")],
      ["Type", kindLabel(l.category, l.kind)], ["Odometer", l.odometer != null ? `${l.odometer.toLocaleString("en-AU")} km` : null],
      ["Hours", l.hours != null ? `${l.hours.toLocaleString("en-AU")} hrs` : null], ["Registration", rego], [whereLabel, where], ["Lot", l.id]]],
    ["driveline", "Engine and driveline", [["Engine", l.engine], ["Power", l.engine_hp ? `${l.engine_hp} hp` : null], ["Fuel", l.fuel],
      ["Fuel capacity", l.fuel_capacity_l ? `${l.fuel_capacity_l.toLocaleString("en-AU")} litres` : null], ["Emissions", l.emissions],
      ["Transmission", l.transmission], ["Gearbox", l.gearbox], ["Configuration", l.configuration], ["Rear axles", l.rear_axles],
      ["Rear suspension", l.suspension ? SUSPENSION_LABEL[l.suspension] || l.suspension : null], ["Brakes", l.brakes ? BRAKES_LABEL[l.brakes] || l.brakes : null]]],
    ["weights", "Weights and size", [["GVM", kgs(l.gvm_kg)], ["GCM", kgs(l.gcm_kg)], ["Tare", kgs(l.tare_kg)],
      ["Wheelbase", l.wheelbase_mm ? `${l.wheelbase_mm.toLocaleString("en-AU")} mm` : null], ["Body", l.body], ["Body size", l.body_size]]],
    ["cab", "Cab", [["Cab", l.cab ? CAB_LABEL[l.cab] || l.cab : null], ["Seats", l.seats], ["Keys", l.keys], ["Colour", l.colour]]],
  ];
  return groups.map(([key, title, rows]) => ({ key, title,
    rows: rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, String(v)] as [string, string]) }))
    .filter((g) => g.rows.length > 0);
}

/** The categories we sell now (settings selling.categories; trucks to start). Unknown names are dropped, and an empty
 *  or missing setting means trucks, so a typo can never open the site to everything. */
export function sellCategories(selling?: { categories?: unknown } | null): CategoryKey[] {
  const raw = Array.isArray(selling?.categories) ? (selling!.categories as unknown[]) : [];
  const ok = raw.map(String).filter((k): k is CategoryKey => !!CAT[k]);
  return ok.length ? ok : ["trucks"];
}
export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);

/** The states we sell in now (settings selling.states; Queensland to start, then New South Wales and Western
 *  Australia). Unknown codes are dropped, and an empty or missing setting means Queensland. */
const STATE_CODES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];
export function sellStates(selling?: { states?: unknown } | null): string[] {
  const raw = Array.isArray(selling?.states) ? (selling!.states as unknown[]) : [];
  const ok = [...new Set(raw.map((x) => String(x).toUpperCase()).filter((x) => STATE_CODES.includes(x)))];
  return ok.length ? ok : ["QLD"];
}

/** Every truck is sold unregistered, the way Truck Dealers Australia sells (settings selling.unregistered_only,
 *  migration 41; SQL unregistered_only()): the owner cancels the registration and hands in the plates before it goes
 *  live, and the buyer registers it. Off (or missing), a listing can be registered under the earlier rules. */
export function unregisteredOnly(selling?: { unregistered_only?: unknown } | null): boolean {
  return selling?.unregistered_only === true;
}

/** What we sell, in a word for sentences ("Sell your truck"): the category's own word when we sell one category,
 *  otherwise "vehicle". */
export function sellNoun(cats: CategoryKey[]): string {
  return cats.length === 1 && CAT[cats[0]] ? CAT[cats[0]].one : "vehicle";
}

/** Where the vehicles we sell are kept, in words: "Queensland", or "Queensland, New South Wales and Western
 *  Australia", and "Australia" once it's every state and territory (the marketplace). Never "Australia-wide" while we
 *  sell in some states only. */
export function sellPlace(states: string[]): string {
  // every state and territory (the marketplace): Australia, never all eight named one by one
  if (Object.keys(STATE_NAMES).every((s) => states.includes(s))) return "Australia";
  const names = (states.length ? states : ["QLD"]).map((s) => STATE_NAMES[s] || s);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** How the categories are grouped in the menus (the header, the phone sheet). Browsing only: a search still
 *  filters on one category at a time (`cat`), so a group is a menu of its categories, never a filter of its own.
 *  Every category belongs to exactly one group, which `tests/unit/search.test.mjs` checks. */
export interface CategoryGroup { key: string; label: string; cats: CategoryKey[] }
export const CATEGORY_GROUPS: CategoryGroup[] = [
  { key: "light", label: "Cars & bikes", cats: ["cars", "specialist-cars", "wrecked-cars", "utes", "vans", "motorbikes"] },
  { key: "heavy", label: "Trucks & trailers", cats: ["trucks", "trailers", "horse-floats", "buses", "machinery"] },
  { key: "leisure", label: "Caravans, boats & aircraft", cats: ["caravans", "boats", "aircraft"] },
  { key: "parts", label: "Parts & stereos", cats: ["car-parts", "car-stereos"] },
];
/** A category from a lookup or an import, as one we sell: utes and vans are kinds of car on the marketplace (the Trade Me
 *  Motors list has no ute or van category), so they become cars when utes or vans aren't sold. Null when it isn't sold. */
export function sellingCategory(cat: string | null | undefined, selling: readonly string[]): CategoryKey | null {
  const c = String(cat || "");
  if (selling.includes(c)) return c as CategoryKey;
  if ((c === "utes" || c === "vans") && selling.includes("cars")) return "cars";
  return null;
}

/** The categories of a group, in the order they're listed. */
export const groupCats = (g: CategoryGroup): Category[] => g.cats.map((k) => CAT[k]).filter(Boolean);

/** The menus for the header and the phone menu: only what we sell. With one category (trucks), its types are the
 *  menu, the way the truck sites list prime movers, tippers and curtainsiders; with several, the groups, trimmed to
 *  the categories we sell. Each item is [label, link]. */
export type NavMenu = { key: string; label: string; href: string; items: [string, string][] };
export function navMenus(selling: CategoryKey[]): NavMenu[] {
  const cats = selling.filter((k) => CAT[k]);
  if (cats.length === 1) {
    const c = CAT[cats[0]];
    return [{ key: c.key, label: c.label, href: `/auctions?cat=${c.key}`, items: [[`All ${c.label.toLowerCase()}`, `/auctions?cat=${c.key}`], ...c.kinds.map(([k, l]) => [l, `/auctions?cat=${c.key}&type=${k}`] as [string, string])] }];
  }
  return CATEGORY_GROUPS.map((g) => ({ key: g.key, label: g.label, href: "/auctions", items: groupCats(g).filter((c) => cats.includes(c.key)).map((c) => [c.label, `/auctions?cat=${c.key}`] as [string, string]) }))
    .filter((m) => m.items.length > 0);
}
export const VEHICLE_TYPES: VehicleType[] = ["car", "ute", "truck", "van", "bus", "bike", "caravan", "boat", "trailer", "tractor"];

export function kindLabel(cat: string | null | undefined, kind: string | null | undefined) {
  if (!kind) return null;
  const c = cat ? CAT[cat] : null;
  const hit = (c ? c.kinds : CATEGORIES.flatMap((x) => x.kinds)).find((k) => k[0] === kind);
  return hit ? hit[1] : kind;
}

// Makes and their popular models in Australia, by category. Order = popularity,
// which also decides ties when a model name belongs to more than one make.
export const MAKES: Record<string, Partial<Record<CategoryKey, string[]>>> = {
  Toyota: { cars: ["Corolla", "Camry", "Yaris", "RAV4", "Kluger", "C-HR", "86", "Prius", "Aurion", "Echo", "Supra", "Tarago", "Yaris Cross", "Corolla Cross"], utes: ["HiLux", "LandCruiser", "LandCruiser 70", "LandCruiser Prado", "Fortuner", "FJ Cruiser"], vans: ["HiAce"], buses: ["Coaster"], machinery: ["Forklift"] },
  Ford: { cars: ["Falcon", "Territory", "Focus", "Fiesta", "Mustang", "Escape", "Kuga", "Puma", "Mondeo", "Endura"], utes: ["Ranger", "Everest", "Falcon Ute", "F-150"], vans: ["Transit", "Transit Custom"] },
  Mazda: { cars: ["Mazda2", "Mazda3", "Mazda6", "CX-3", "CX-30", "CX-5", "CX-8", "CX-9", "CX-60", "MX-5"], utes: ["BT-50"] },
  Hyundai: { cars: ["i30", "i20", "Accent", "Elantra", "Tucson", "Santa Fe", "Kona", "Venue", "Ioniq 5", "Getz", "Sonata", "Palisade"], vans: ["iLoad", "Staria"] },
  Mitsubishi: { cars: ["Lancer", "Outlander", "ASX", "Eclipse Cross", "Mirage"], utes: ["Triton", "Pajero", "Pajero Sport", "Challenger"], vans: ["Express"] },
  Holden: { cars: ["Commodore", "Cruze", "Barina", "Astra", "Captiva", "Trax", "Calais", "Statesman", "Caprice", "Equinox", "Acadia"], utes: ["Colorado", "Rodeo", "Commodore Ute", "Trailblazer"] },
  Nissan: { cars: ["X-Trail", "Qashqai", "Pulsar", "Micra", "Leaf", "Juke", "Murano", "370Z", "Skyline", "Maxima", "Tiida", "Dualis"], utes: ["Navara", "Patrol", "Pathfinder"], vans: ["Urvan", "NV200"] },
  Kia: { cars: ["Cerato", "Rio", "Picanto", "Sportage", "Sorento", "Seltos", "Stinger", "Carnival", "Stonic", "EV6", "Niro"] },
  Volkswagen: { cars: ["Golf", "Polo", "Passat", "Tiguan", "T-Roc", "Touareg", "Jetta", "Arteon"], utes: ["Amarok"], vans: ["Transporter", "Crafter", "Caddy", "Multivan"] },
  Isuzu: { utes: ["D-Max", "MU-X"], trucks: ["NPR", "NLR", "NNR", "NQR", "NPS", "FRR", "FSR", "FVR", "FVZ", "FYH", "Giga"] },
  Subaru: { cars: ["Forester", "Outback", "XV", "Impreza", "WRX", "Liberty", "BRZ", "Crosstrek"] },
  Honda: { cars: ["Civic", "CR-V", "Jazz", "Accord", "HR-V", "Odyssey", "City", "CR-Z"], motorbikes: ["CBR500R", "CB650R", "CRF250L", "CRF300L", "CRF450R", "CRF110F", "Africa Twin", "NC750X", "PCX150", "CT125", "XR150L", "Rebel 500", "Gold Wing", "TRX420"] },
  Suzuki: { cars: ["Swift", "Vitara", "Jimny", "Grand Vitara", "Baleno", "S-Cross", "Ignis", "Alto"], motorbikes: ["V-Strom 650", "DR650", "GSX-R750", "GSX-S750", "RM-Z250", "DR-Z400", "Hayabusa", "Boulevard", "Burgman", "LT-Z400"] },
  "Mercedes-Benz": { cars: ["A-Class", "C-Class", "E-Class", "S-Class", "GLA", "GLC", "GLE", "ML", "CLA", "B-Class"], utes: ["X-Class"], vans: ["Sprinter", "Vito", "Valente"], trucks: ["Actros", "Atego", "Arocs"], buses: ["Sprinter Bus"] },
  BMW: { cars: ["1 Series", "2 Series", "3 Series", "5 Series", "X1", "X3", "X5", "X6", "M3", "Z4", "i3"], motorbikes: ["R 1250 GS", "F 850 GS", "S 1000 RR", "G 310 R", "R nineT", "F 900 R"] },
  Audi: { cars: ["A1", "A3", "A4", "A5", "A6", "Q2", "Q3", "Q5", "Q7", "TT", "RS3", "S3"] },
  Tesla: { cars: ["Model 3", "Model Y", "Model S", "Model X"] },
  BYD: { cars: ["Atto 3", "Seal", "Dolphin", "Sealion 6"], utes: ["Shark 6"] },
  MG: { cars: ["MG3", "ZS", "HS", "MG4"] },
  GWM: { cars: ["Haval H6", "Haval Jolion", "Tank 300"], utes: ["Cannon", "Ute"] },
  LDV: { utes: ["T60", "T60 Max"], vans: ["Deliver 9", "G10", "Deliver 7"] },
  Jeep: { cars: ["Compass", "Renegade", "Cherokee"], utes: ["Wrangler", "Grand Cherokee", "Gladiator"] },
  "Land Rover": { cars: ["Range Rover", "Range Rover Sport", "Range Rover Evoque", "Discovery Sport", "Freelander"], utes: ["Defender", "Discovery"] },
  Lexus: { cars: ["IS", "RX", "NX", "ES", "GS", "UX"], utes: ["LX"] },
  Volvo: { cars: ["XC40", "XC60", "XC90", "S60", "V60"], trucks: ["FH", "FM", "FMX", "FE"], buses: ["B12R"] },
  Porsche: { cars: ["911", "Cayenne", "Macan", "Boxster", "Cayman", "Panamera"] },
  Peugeot: { cars: ["208", "308", "2008", "3008", "5008"], vans: ["Partner", "Expert", "Boxer"] },
  Renault: { cars: ["Clio", "Megane", "Koleos", "Captur"], vans: ["Trafic", "Master", "Kangoo"] },
  Skoda: { cars: ["Octavia", "Superb", "Kodiaq", "Karoq", "Fabia"] },
  Mini: { cars: ["Cooper", "Countryman", "Clubman"] },
  Fiat: { cars: ["500", "Punto"], vans: ["Ducato", "Doblo"] },
  "Alfa Romeo": { cars: ["Giulia", "Giulietta", "Stelvio", "MiTo"] },
  Chrysler: { cars: ["300"] },
  SsangYong: { cars: ["Rexton", "Korando", "Tivoli"], utes: ["Musso"] },
  Chevrolet: { cars: ["Camaro", "Corvette"], utes: ["Silverado"] },
  RAM: { utes: ["1500", "2500"] },
  Daihatsu: { cars: ["Sirion", "Terios", "Charade"] },
  Hino: { trucks: ["300 Series", "500 Series", "700 Series", "Dutro", "Ranger"] },
  "Mitsubishi Fuso": { trucks: ["Canter", "Fighter", "Shogun"], buses: ["Rosa"] },
  UD: { trucks: ["Quon", "Condor", "Croner"] },
  Kenworth: { trucks: ["T401", "T403", "T409", "T410", "T610", "T659", "T909", "K200", "C509"] },
  Mack: { trucks: ["Granite", "Trident", "Super-Liner", "Anthem", "Metro-Liner"] },
  Scania: { trucks: ["R 620", "R 560", "R 500", "G 410", "P 320"], buses: ["K-Series"] },
  Iveco: { trucks: ["Daily", "Eurocargo", "Stralis", "X-Way", "S-Way", "Acco", "Powerstar"], buses: ["Daily Bus"] },
  MAN: { trucks: ["TGS", "TGX", "TGM"] },
  "Western Star": { trucks: ["4800", "4900", "5800", "6900"] },
  Freightliner: { trucks: ["Cascadia", "Argosy", "Coronado", "Century Class"] },
  DAF: { trucks: ["CF", "XF", "LF"] },
  International: { trucks: ["ProStar", "9200"] },
  Yamaha: { motorbikes: ["MT-07", "MT-09", "MT-03", "YZF-R3", "YZF-R1", "WR250F", "YZ250F", "YZ450F", "TT-R125", "TT-R230", "XT250", "Ténéré 700", "Tracer 9", "XV250", "NMAX", "Grizzly 700", "YXZ1000R"], boats: ["WaveRunner VX", "WaveRunner FX", "WaveRunner EX"] },
  Kawasaki: { motorbikes: ["Ninja 400", "Ninja 650", "Z650", "Z900", "KLX300", "KLX230", "KX250", "KX450", "Versys 650", "Vulcan S", "Brute Force 750"], boats: ["Ultra 310", "STX 160"] },
  KTM: { motorbikes: ["390 Duke", "790 Duke", "690 SMC R", "890 Adventure", "1290 Super Adventure", "300 EXC", "250 SX-F", "450 SX-F"] },
  "Harley-Davidson": { motorbikes: ["Street Glide", "Road Glide", "Fat Boy", "Sportster", "Road King", "Softail", "Street Bob", "Iron 883"] },
  Ducati: { motorbikes: ["Monster", "Panigale V4", "Scrambler", "Multistrada", "Diavel"] },
  Triumph: { motorbikes: ["Bonneville", "Street Triple", "Tiger 900", "Speed Twin", "Trident 660"] },
  "Royal Enfield": { motorbikes: ["Classic 350", "Himalayan", "Interceptor 650", "Meteor 350"] },
  Husqvarna: { motorbikes: ["TE 300", "FE 350", "Svartpilen 401", "Vitpilen 401"] },
  Aprilia: { motorbikes: ["RS 660", "Tuono"] },
  Indian: { motorbikes: ["Scout", "Chief", "FTR"] },
  Vespa: { motorbikes: ["Primavera", "GTS 300", "Sprint"] },
  Piaggio: { motorbikes: ["Medley", "Liberty"] },
  Polaris: { motorbikes: ["Sportsman 570", "RZR", "Ranger"] },
  "Can-Am": { motorbikes: ["Outlander", "Maverick", "Defender", "Spyder"] },
  CFMoto: { motorbikes: ["CForce 600", "ZForce", "450NK", "700CL-X"] },
  Jayco: { caravans: ["Swan", "Starcraft", "Journey", "Silverline", "Expanda", "Conquest", "Penguin", "Crosstrak"] },
  Avan: { caravans: ["Aliner", "Cruiseliner", "Applause"] },
  Windsor: { caravans: ["Rapid", "Genesis", "Royale"] },
  Coromal: { caravans: ["Element", "Excel", "Princeton"] },
  Crusader: { caravans: ["Explorer"] },
  Lotus: { caravans: ["Trooper", "Off Grid", "Freelander"] },
  "New Age": { caravans: ["Manta Ray", "Big Red", "Road Owl"] },
  Bushtracker: { caravans: ["19ft", "21ft"] },
  "Zone RV": { caravans: ["Z-17", "Z-21"] },
  MDC: { caravans: ["XT17", "Forbes"] },
  Supreme: { caravans: ["Spirit", "Getaway"] },
  Sunliner: { caravans: ["Pinnacle", "Switch"] },
  Winnebago: { caravans: ["Esperance", "Cottesloe"] },
  Ezytrail: { caravans: ["Stirling", "Parkes"] },
  Quintrex: { boats: ["Hornet", "Renegade", "Top Ender", "Freedom Sport", "Busta"] },
  Stacer: { boats: ["Assault", "Seasprite", "Proline", "Easy Rider"] },
  "Haines Hunter": { boats: ["535 Classic", "650R"] },
  "Bar Crusher": { boats: ["535C", "615HT", "670HT"] },
  Savage: { boats: ["Bay Cruiser", "Jabiru"] },
  "Sea-Doo": { boats: ["Spark", "GTI", "GTX", "RXT"] },
  Riviera: { boats: ["3600", "4000"] },
  Whittley: { boats: ["CR 2180", "Sea Legend"] },
  "Cruise Craft": { boats: ["Explorer 625", "Outsider"] },
  Bayliner: { boats: ["VR5", "Element"] },
  Kubota: { machinery: ["M7040", "L4508", "B2601", "KX040", "U17", "SVL75", "ZD1211"] },
  "John Deere": { machinery: ["5075E", "6120M", "3038E", "X540", "35G", "50G", "310SL"] },
  Caterpillar: { machinery: ["303.5", "305E2", "308", "320D", "262D", "420F", "950H", "D6"] },
  Komatsu: { machinery: ["PC55", "PC138", "PC200", "WA200"] },
  Hitachi: { machinery: ["ZX55", "ZX135", "ZX200"] },
  Bobcat: { machinery: ["S650", "S570", "E35", "T770"] },
  Yanmar: { machinery: ["ViO17", "ViO55", "SV08"] },
  Takeuchi: { machinery: ["TB216", "TB290"] },
  Kobelco: { machinery: ["SK55", "SK135"] },
  "New Holland": { machinery: ["T5", "T4", "Boomer"] },
  "Massey Ferguson": { machinery: ["4708", "5713"] },
  Case: { machinery: ["580", "Farmall"] },
  JCB: { machinery: ["3CX", "8018", "535-95", "1CX"] },
  Mahindra: { machinery: ["4025", "6075"] },
  Hyster: { machinery: ["H2.5"] },
  Manitou: { machinery: ["MT1840"] },
  "Brian James": { trailers: ["A4 Transporter", "Cyclone", "Race Transporter"] },
  "Ifor Williams": { trailers: ["GD105", "HB506"] },
  Maxitrans: { trailers: ["Freighter", "Lusty"] },
  Vawdrey: { trailers: ["B-Double", "Drop Deck"] },
  Krueger: { trailers: ["Flat Top", "Drop Deck"] },
  Barker: { trailers: ["Box", "Plant"] },
  Austrailers: { trailers: ["Car Carrier", "Plant"] },
};

export const MAKE_ALIASES: Record<string, string> = {
  vw: "Volkswagen", volkswagon: "Volkswagen", merc: "Mercedes-Benz", mercedes: "Mercedes-Benz", benz: "Mercedes-Benz", "mercedes benz": "Mercedes-Benz",
  chev: "Chevrolet", chevy: "Chevrolet", landrover: "Land Rover", harley: "Harley-Davidson", "harley davidson": "Harley-Davidson", hd: "Harley-Davidson",
  fuso: "Mitsubishi Fuso", cat: "Caterpillar", deere: "John Deere", jd: "John Deere", seadoo: "Sea-Doo", "sea doo": "Sea-Doo",
  "great wall": "GWM", haval: "GWM", enfield: "Royal Enfield", "can am": "Can-Am", canam: "Can-Am", "massey": "Massey Ferguson", "mf": "Massey Ferguson",
  "ud trucks": "UD", "nissan ud": "UD", "western star": "Western Star", "range rover": "Land Rover",
};

export const STATE_NAMES: Record<string, string> = { QLD: "Queensland", NSW: "New South Wales", VIC: "Victoria", WA: "Western Australia", SA: "South Australia", TAS: "Tasmania", NT: "Northern Territory", ACT: "Australian Capital Territory" };
export const STATE_WORDS: Record<string, string> = {
  qld: "QLD", queensland: "QLD", brisbane: "QLD", "gold coast": "QLD", "sunshine coast": "QLD",
  nsw: "NSW", "new south wales": "NSW", sydney: "NSW",
  vic: "VIC", victoria: "VIC", melbourne: "VIC",
  wa: "WA", "western australia": "WA", perth: "WA",
  sa: "SA", "south australia": "SA", adelaide: "SA",
  tas: "TAS", tasmania: "TAS", hobart: "TAS",
  nt: "NT", "northern territory": "NT", darwin: "NT",
  act: "ACT", canberra: "ACT",
};

export const FUELS: [string, string][] = [["petrol", "Petrol"], ["diesel", "Diesel"], ["hybrid", "Hybrid"], ["electric", "Electric"], ["lpg", "LPG"]];
export const TRANS: [string, string][] = [["auto", "Automatic"], ["manual", "Manual"]];
export const DRIVES: [string, string][] = [["2WD", "2WD"], ["4WD", "4WD"], ["AWD", "AWD"]];
export const LICENCES: [string, string][] = [["C", "Car licence"], ["LR", "Light rigid (LR)"], ["MR", "Medium rigid (MR)"], ["HR", "Heavy rigid (HR)"], ["HC", "Heavy combination (HC)"], ["MC", "Multi combination (MC)"]];

/** For the handover: whoever drives a truck away needs this class or higher (C, LR, MR, HR, HC, MC). Handing the keys
 *  to a driver without it can make the person who hands them over part of the offence, so the owner checks it. */
export function licenceCheckLine(licenceClass?: string | null): string {
  const label = LICENCES.find(([k]) => k === licenceClass)?.[1];
  return label && licenceClass !== "C"
    ? `If they're driving it away, check their driver licence is ${label} or higher. If it isn't, don't give them the keys: they need a driver who has it, or a float.`
    : "If they're driving it away, check their driver licence covers it. If it doesn't, don't give them the keys: they need a driver who does, or a float.";
}

/** Every make that sells in a category (or all makes), in popularity order. */
export function makesFor(cat?: string | null) {
  return Object.keys(MAKES).filter((m) => !cat || cat === "cheap" || MAKES[m][cat as CategoryKey]);
}
/** Models for a make, optionally limited to one category. */
export function modelsFor(make?: string | null, cat?: string | null) {
  if (!make) return [];
  const key = Object.keys(MAKES).find((m) => m.toLowerCase() === make.toLowerCase());
  if (!key) return [];
  const byCat = MAKES[key];
  if (cat && cat !== "cheap" && byCat[cat as CategoryKey]) return byCat[cat as CategoryKey]!;
  return Object.values(byCat).flat();
}
/** Which category a make + model most likely belongs to. */
export function categoryOf(make: string, model?: string | null): CategoryKey | null {
  const byCat = MAKES[make]; if (!byCat) return null;
  const cats = Object.keys(byCat) as CategoryKey[];
  if (model) { const hit = cats.find((c) => byCat[c]!.some((m) => m.toLowerCase() === model.toLowerCase())); if (hit) return hit; }
  return cats.length === 1 ? cats[0] : null;
}
export function canonicalMake(s: string | null | undefined) {
  if (!s) return null;
  const t = s.trim().toLowerCase();
  return Object.keys(MAKES).find((m) => m.toLowerCase() === t) || MAKE_ALIASES[t] || null;
}

/** A fact on a search result's card, with the icon drawn beside it. */
export type CardFactIcon = "place" | "kind" | "condition" | "odometer" | "hours" | "fuel" | "gearbox" | "engine" | "lams" | "berths" | "length" | "weight" | "plates";
export type CardFact = { icon: CardFactIcon; text: string };
/**
 * The facts under a search result's title, the row Trade Me shows ("New Plymouth, Taranaki · 127,287 km · Petrol ·
 * Automatic · 1,798 cc"): where it is, what it is (a car's body only on the listing's own page, where these are its
 * chips under the photos), then what the category measures and the listing has: kilometres or hours, fuel, gearbox,
 * engine size, berths, length and weight, and "Unregistered".
 */
export function cardFacts(l: {
  category?: string | null; suburb?: string | null; state?: string | null; kind?: string | null; condition?: string | null; odometer?: number | null;
  hours?: number | null; fuel?: string | null; transmission?: string | null; engine_cc?: number | null; lams?: boolean | null; berths?: number | null;
  length_m?: number | null; gvm_kg?: number | null; registration?: string | null; distance?: number | null;
}, page = false): CardFact[] {
  const c = CATEGORIES.find((x) => x.key === l.category);
  const n = (v: number) => v.toLocaleString("en-AU");
  const usage = c?.usage;
  const extras: string[] = c?.extras || [];
  const facts: [CardFactIcon, string | null | false | undefined][] = [
    // and how far it is from the place searched near (migration 123: a search's card only)
    ["place", [[l.suburb, l.state].filter(Boolean).join(" "), distanceLine(l.distance)].filter(Boolean).join(" · ")],
    ["kind", (page || l.category !== "cars") && kindLabel(l.category, l.kind)],
    ["condition", l.condition === "new" ? "New" : l.condition === "used" ? "Used" : null],
    ["odometer", usage === "km" && l.odometer != null && `${n(l.odometer)} km`],
    ["hours", (usage === "hours" || extras.includes("hours")) && l.hours != null && `${n(l.hours)} hrs`],
    ["fuel", l.fuel],
    ["gearbox", l.transmission],
    ["engine", !!l.engine_cc && `${n(l.engine_cc)} cc`],
    ["lams", extras.includes("lams") && !!l.lams && "LAMS approved"],
    ["berths", extras.includes("berths") && !!l.berths && `Sleeps ${l.berths}`],
    ["length", extras.includes("length") && !!l.length_m && `${l.length_m} m`],
    ["weight", extras.includes("gvm") && !!l.gvm_kg && `${l.category === "trailers" ? "ATM" : "GVM"} ${n(l.gvm_kg)} kg`],
    ["plates", l.registration === "unregistered" && "Unregistered"],
  ];
  return facts.filter((f): f is [CardFactIcon, string] => !!f[1]).map(([icon, text]) => ({ icon, text }));
}

/** One-line summary under a listing's title, suited to the kind of vehicle. */
export function specLine(l: { category?: string | null; odometer?: number | null; hours?: number | null; transmission?: string | null; fuel?: string | null; engine_cc?: number | null; lams?: boolean | null; berths?: number | null; length_m?: number | null; kind?: string | null; gvm_kg?: number | null; year?: number | null }) {
  const n = (v: number) => v.toLocaleString("en-AU");
  const parts: (string | number | null | false | undefined)[] = [];
  switch (l.category) {
    case "motorbikes": parts.push(l.odometer != null && `${n(l.odometer)} km`, l.engine_cc && `${n(l.engine_cc)} cc`, l.lams && "LAMS"); break;
    case "caravans": parts.push(kindLabel(l.category, l.kind), l.berths && `Sleeps ${l.berths}`, l.length_m && `${l.length_m} m`); break;
    case "boats": parts.push(kindLabel(l.category, l.kind), l.length_m && `${l.length_m} m`, l.hours != null && `${n(l.hours)} hrs`); break;
    case "machinery": parts.push(kindLabel(l.category, l.kind), l.hours != null && `${n(l.hours)} hrs`, l.fuel); break;
    case "trailers": parts.push(kindLabel(l.category, l.kind), l.gvm_kg && `ATM ${n(l.gvm_kg)} kg`, l.length_m && `${l.length_m} m`); break;
    default: parts.push(l.odometer != null && `${n(l.odometer)} km`, l.transmission, l.fuel);
  }
  return parts.filter(Boolean).join(" · ");
}
