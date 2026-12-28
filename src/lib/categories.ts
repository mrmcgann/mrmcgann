// The categories Tyrebiter lists (the reference site's list, migration 50), how the menus group them, and the menus
// themselves: the little the header, the footer and the search box need on every page. Kept apart from vehicles.ts (the
// makes and models, the details and the facts, which re-exports all of this), so the website's first download carries
// only this and never the makes list.
// Plain TypeScript with no imports, so tests can run it directly.

export type CategoryKey = "aircraft" | "boat-parts" | "boats" | "buses" | "car-parts" | "car-stereos" | "caravans" | "cars" | "horse-floats"
  | "motorbike-gear" | "motorbike-parts" | "motorbikes" | "specialist-cars" | "trailers" | "trucks" | "wrecked-cars" | "utes" | "vans" | "machinery";
export type VehicleType = "car" | "ute" | "truck" | "van" | "bus" | "bike" | "caravan" | "boat" | "trailer" | "tractor"
  | "plane" | "float" | "part" | "stereo" | "classic" | "wreck" | "sprocket" | "helmet" | "propeller";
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
  // the reference site keeps these three under Motorbikes and Boats & marine (its "Parts for sale", "Helmets, clothing &
  // footwear" and "Parts & accessories"); here they're categories of their own, with its lists in fewer kinds (migration 155)
  { key: "motorbike-parts", label: "Motorbike parts & accessories", short: "Motorbike parts", one: "motorbike part", silhouette: "sprocket", backdrop: "coral", usage: "none", extras: [],
    kinds: [["wheels-tyres", "Wheels & tyres"], ["brakes", "Brakes"], ["engine", "Engines & engine parts"], ["clutch-gearbox", "Clutch & gearbox"], ["chains", "Chains & sprockets"], ["exhausts", "Exhausts"],
      ["fairings", "Fairings & bodywork"], ["handlebars", "Handlebars & levers"], ["mirrors", "Mirrors"], ["seats", "Seats"], ["suspension", "Suspension"], ["frames", "Frames & foot pegs"], ["fuel-cooling", "Fuel tanks & radiators"],
      ["electrics", "Electrics & batteries"], ["lights", "Lights"], ["gauges", "Gauges & clocks"], ["luggage", "Luggage & panniers"], ["locks", "Locks & alarms"], ["performance", "Performance"],
      ["oils-filters", "Oils & filters"], ["stands-tools", "Stands, ramps & tools"], ["manuals-decals", "Manuals & decals"], ["wrecking", "Wrecking bikes"], ["other", "Other parts"]] },
  { key: "motorbike-gear", label: "Motorbike helmets & clothing", short: "Motorbike gear", one: "item", silhouette: "helmet", backdrop: "sun", usage: "none", extras: [],
    kinds: [["helmets", "Helmets"], ["jackets", "Jackets"], ["pants", "Pants"], ["suits", "Jacket & pant sets"], ["gloves", "Gloves"], ["boots", "Boots"], ["goggles", "Goggles"], ["armour", "Armour"],
      ["jerseys", "Jerseys & shirts"], ["kids", "Kids' gear"], ["other", "Other gear"]] },
  { key: "boat-parts", label: "Boat parts & accessories", short: "Boat parts", one: "boat part", silhouette: "propeller", backdrop: "blueberry", usage: "none", extras: [],
    kinds: [["outboards", "Outboards"], ["engine", "Engine parts"], ["propellers", "Propellers"], ["fish-finders", "Fish finders"], ["navigation", "Navigation & GPS"], ["radios", "Radios & electronics"],
      ["anchors", "Anchors & rope"], ["fenders", "Buoys & fenders"], ["deck", "Deck hardware & fittings"], ["winches", "Winches"], ["sails", "Sails & rigging"], ["seats-covers", "Seats & covers"], ["lights", "Lights"],
      ["pumps-tanks", "Pumps & tanks"], ["safety", "Safety gear"], ["jet-ski", "Jet ski parts"], ["trailer", "Boat trailer parts"], ["paint", "Paint, glue & resin"], ["other", "Other parts"]] },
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

/** How the categories are grouped in the menus (the header, the phone sheet). Browsing only: a search still
 *  filters on one category at a time (`cat`), so a group is a menu of its categories, never a filter of its own.
 *  Every category belongs to exactly one group, which `tests/unit/search.test.mjs` checks. */
export interface CategoryGroup { key: string; label: string; cats: CategoryKey[] }
export const CATEGORY_GROUPS: CategoryGroup[] = [
  { key: "light", label: "Cars & bikes", cats: ["cars", "specialist-cars", "wrecked-cars", "utes", "vans", "motorbikes"] },
  { key: "heavy", label: "Trucks & trailers", cats: ["trucks", "trailers", "horse-floats", "buses", "machinery"] },
  { key: "leisure", label: "Caravans, boats & aircraft", cats: ["caravans", "boats", "aircraft"] },
  { key: "parts", label: "Parts & gear", cats: ["car-parts", "motorbike-parts", "motorbike-gear", "boat-parts", "car-stereos"] },
];

/** Parts and gear (parts_categories() in the database): free to list with a success fee when it sells, described by its
 *  condition and kind, sold by auction or Buy Now only (never with an asking price), and sent as often as it's picked up. */
export const PARTS_CATEGORIES: CategoryKey[] = ["car-parts", "motorbike-parts", "motorbike-gear", "boat-parts", "car-stereos"];

/** Road vehicles: what someone registers, so what a listing says is registered or not, and what has a number plate or a VIN for
 *  its background check (background_categories() in the database; background.ts). */
export const ROAD_VEHICLES: CategoryKey[] = ["cars", "specialist-cars", "wrecked-cars", "motorbikes", "trucks", "buses", "caravans", "trailers", "horse-floats"];

/** What goes with a category, the way the reference site lists a motorbike's parts and gear under Motorbikes: its search
 *  offers these beside its own listings, and they offer it back. */
export const GOES_WITH: Partial<Record<CategoryKey, CategoryKey[]>> = {
  cars: ["car-parts", "car-stereos"], "car-parts": ["car-stereos", "cars"], "car-stereos": ["car-parts", "cars"],
  "specialist-cars": ["car-parts"], "wrecked-cars": ["car-parts"], trucks: ["car-parts"],
  motorbikes: ["motorbike-parts", "motorbike-gear"], "motorbike-parts": ["motorbike-gear", "motorbikes"], "motorbike-gear": ["motorbike-parts", "motorbikes"],
  boats: ["boat-parts"], "boat-parts": ["boats"],
};
/** Parts and gear whose make is its own brand (a Shoei helmet, a Yamaha outboard, a Pioneer head unit), not what it suits (a
 *  bull bar for a HiLux). */
export const OWN_BRAND: CategoryKey[] = ["motorbike-gear", "boat-parts", "car-stereos"];
/** The words before what goes with a category. */
export const GOES_WITH_LEAD = "Also see";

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
