// Stock uploads and dealer feeds (migration 77; register section 31), the way the reference site's dealer tool takes a dealer's
// stock: from a spreadsheet, or straight from the dealer's own software. Each row is a listing with an asking price,
// matched by the dealer's stock number; parts and gear are listed Buy Now only, with how many there are and
// their shipping (migration 91; register section 45), the way the reference site's bulk listing tool takes a seller's products. This is the file's layout (its columns and the names each goes by in dealer
// software's exports), the words each cell is read from, the declarations a business accepts once for every listing
// its file makes, and what the upload page and the API say. The API reads files with these (shared.json "stock",
// Words/Stock.cs): never retype them. Pure: no Next, Node or Angular imports.
import { CATEGORIES, STATE_NAMES } from "./vehicles.ts";
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { toCsv } from "./csv.ts";
import { SUBTITLE_MAX, WORD_MAX } from "./listingWords.ts";

/** How big a file can be, how many photos a row can bring, how long a stock number is and when a feed is read. */
export const STOCK_LIMITS = { rows: 2000, bytes: 6 * 1024 * 1024, photos: 20, photoBytes: 8 * 1024 * 1024, refChars: 40, feedHours: 1, endedDays: 30, downShare: 0.5, downFrom: 5 };

export interface StockColumn { key: string; head: string; names: string[]; what: string; example: string; need?: true }

/** The template's columns, in its order, and the other names dealer software gives them (the first row of a file names
 *  its columns; any order, any of these names, capitals and punctuation aside). */
export const STOCK_COLUMNS: StockColumn[] = [
  { key: "stock_ref", head: "Stock number", need: true, example: "U4521",
    names: ["stock no", "stock num", "stock id", "stock ref", "stock reference", "stock code", "stock", "stockno", "stock nbr", "reference", "ref", "dealer reference", "dealer ref", "listing reference"],
    what: "Your own number for it, up to 40 characters. It's how we match each row to its listing, so keep it the same while it's for sale." },
  { key: "category", head: "Category", example: "Cars",
    names: ["listing category", "item category", "vehicle category"],
    what: "Cars, Motorbikes, Boats & marine, Car parts & accessories, Motorbike gear, Boat parts, Trucks and so on. Without it, each row is a car." },
  { key: "kind", head: "Body style", need: true, example: "Ute",
    names: ["kind", "body type", "body", "body shape", "style", "type", "part type", "item type", "product type"],
    what: "For a car, its body style (Sedan, Hatchback, Wagon, SUV, Ute, Van and so on); for a motorbike, its style; for parts and gear, their type (Wheels & tyres, Exhausts, Helmets, Outboards, Head units and so on); for anything else, its type." },
  { key: "title", head: "Title", example: "",
    names: ["listing title", "heading", "headline"],
    what: `Up to 80 characters, each word up to ${WORD_MAX}. Leave it empty and the title is the year, make, model and variant.` },
  { key: "subtitle", head: "Subtitle", example: "",
    names: ["sub title", "sub heading", "subheading"],
    what: `Up to ${SUBTITLE_MAX} characters, each word up to ${WORD_MAX}, shown when its listing includes a subtitle.` },
  { key: "description", head: "Description", need: true, example: "One owner, full service history, new tyres. Tow bar and canopy.",
    names: ["comments", "dealer comments", "seller comments", "listing description", "details", "features and comments"],
    what: "What it is, its condition and anything a buyer should know, up to 6,000 characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter. And nothing saying buyers can't get a refund, repair or replacement, or that it's sold as is: their rights under the Australian Consumer Law apply whatever a listing says." },
  { key: "make", head: "Make", need: true, example: "Toyota", names: ["manufacturer", "brand"], what: "Toyota, Yamaha, Jayco and so on. For a car or motorbike part, the make it fits, if it's for one; for a boat part, motorbike gear or a car stereo, its brand." },
  { key: "model", head: "Model", example: "HiLux", names: ["model name"], what: "HiLux, MT-07, Journey and so on. For a car or motorbike part, the model it fits, if it's for one." },
  { key: "variant", head: "Variant", example: "SR5", names: ["badge", "trim", "grade", "model variant", "series", "size", "clothing size", "helmet size"], what: "The badge or trim. For motorbike gear, its size." },
  { key: "year", head: "Year", need: true, example: "2019", names: ["build year", "year built", "year of manufacture", "model year", "build date"], what: "The year it was built (not for parts and gear)." },
  { key: "condition", head: "Condition", example: "Used", names: ["item condition", "stock condition", "new or used", "new used", "new used demo", "new demo used", "is new"],
    what: "New, Demo or Used: New has never been registered or used, and Demo is your own demonstrator. Parts and gear are New or Used. One that doesn't say is listed without it, and a search for new or demonstrators won't find it." },
  { key: "odometer", head: "Kilometres", example: "84500", names: ["odometer", "kms", "km", "kilometers", "odometer km", "mileage", "odo"], what: "Its odometer reading, in kilometres." },
  { key: "hours", head: "Hours", example: "", names: ["engine hours", "hours used", "hour meter"], what: "For a boat, aircraft or machine: its hours." },
  { key: "transmission", head: "Transmission", example: "Automatic", names: ["gearbox", "trans", "transmission type"], what: "Automatic or Manual." },
  { key: "fuel", head: "Fuel", example: "Diesel", names: ["fuel type"], what: "Petrol, Diesel, Hybrid, Electric or LPG." },
  { key: "colour", head: "Colour", example: "White", names: ["color", "exterior colour", "exterior color", "body colour", "body color", "paint"], what: "Its colour." },
  { key: "engine_cc", head: "Engine size", example: "", names: ["engine cc", "engine capacity", "cc", "capacity", "engine size cc", "engine size l", "engine litres"], what: "In cc, or litres (2.8)." },
  { key: "gvm_kg", head: "GVM", example: "", names: ["gvm kg", "gross vehicle mass", "atm", "atm kg"], what: "For a truck, trailer or horse float: its GVM (or ATM), in kg." },
  { key: "berths", head: "Berths", example: "", names: ["sleeps", "sleeping berths"], what: "For a caravan or motorhome: how many it sleeps." },
  { key: "length_m", head: "Length", example: "", names: ["length m", "length metres", "length meters", "overall length"], what: "For a boat, caravan or trailer: its length in metres." },
  { key: "lams", head: "LAMS", example: "", names: ["lams approved", "learner approved"], what: "For a motorbike: Yes if it's approved for learners." },
  { key: "registered", head: "Registered", example: "Yes", names: ["registration status", "rego status", "is registered"], what: "Yes or No. A row with a plate or an expiry date is registered." },
  { key: "rego_plate", head: "Rego", example: "123ABC", names: ["registration", "registration number", "rego number", "rego no", "registration no", "plate", "number plate", "plate number"], what: "Its plate number." },
  { key: "rego_expiry", head: "Rego expiry", example: "2027-08-31", names: ["registration expiry", "rego expires", "registration expires", "rego expiry date", "registration expiry date", "rego due"], what: "The day its registration runs out (31/08/2027 or 2027-08-31)." },
  { key: "rego_state", head: "Rego state", example: "", names: ["registration state", "state of registration", "state registered", "plate state"], what: "The state it's registered in, when that isn't the state it's in." },
  { key: "vin", head: "VIN", example: "", names: ["vin number", "vin no", "vin chassis", "vin or chassis number", "vin chassis number", "chassis", "chassis number", "chassis no", "vehicle identification number"],
    what: "Its VIN (17 letters and numbers), or its chassis number if it's older or imported. It's what its background check is done by when it isn't registered, and it's shown on its listing." },
  { key: "suburb", head: "Suburb", example: "Eagle Farm", names: ["location", "city", "town", "yard suburb"], what: "Where it is. Leave it out to use your stock settings' suburb." },
  { key: "state", head: "State", example: "QLD", names: ["yard state"], what: "QLD, NSW, VIC, WA, SA, TAS, ACT or NT." },
  { key: "postcode", head: "Postcode", example: "4009", names: ["post code", "postal code", "zip"], what: "Where it is, 4 digits." },
  { key: "asking_price", head: "Price", need: true, example: "52990",
    names: ["drive away price", "driveaway price", "drive away", "asking price", "buy now price", "buy now", "price", "sale price", "retail price", "advertised price", "list price"],
    what: "The single price a buyer pays for it, in whole dollars, including every charge they must pay to buy it. For parts and gear, the Buy Now price for one (shipping is shown beside it). For a new truck, bus, trailer or boat, POA if its price is on application." },
  // plus GST (migration 164): dealer software gives a truck's price before it
  { key: "price_before_gst", head: "Price before GST", example: "",
    names: ["price ex gst", "price excl gst", "price excluding gst", "price exc gst", "price plus gst", "price exgst", "ex gst price", "ex gst", "excl gst price", "excluding gst price", "gst exclusive price", "price gst exclusive"],
    what: "For a truck, bus or trailer whose price shows plus GST: its price before GST, in whole dollars. Buyers see it with the full price beside it. Given with Price, it's the same price before its GST." },
  { key: "quantity", head: "Quantity", example: "",
    names: ["qty", "quantity available", "available quantity", "qty available", "stock level", "stock on hand", "soh", "stock amount", "stock qty", "units", "units available"],
    what: "For parts and gear: how many identical ones you have for sale now, up to 1,000 (one, if it's empty). 0 takes the listing down." },
  { key: "near_offer", head: "Or near offer", example: "No", names: ["near offer", "ono", "or nearest offer", "negotiable"], what: "Yes to say you'll take a fair offer near the price." },
  { key: "pickup", head: "Pick-up", example: "", names: ["pickup", "pick up", "pickup allowed", "delivery pickup allowed", "collection", "click and collect", "local pickup"],
    what: "For parts and gear: Yes if buyers can pick it up, No if they can't, or Only if they must." },
  { key: "shipping", head: "Shipping", example: "",
    names: ["shipping options", "shipping costs", "shipping cost", "shipping price", "delivery price", "delivery options", "delivery", "postage", "freight"],
    what: "For parts and gear: each shipping cost and what it is, with a semicolon between them, up to 10 (15=Courier Australia-wide; 8=Brisbane metro). Free for free shipping Australia-wide, None for pick-up only, the name of one of your shipping templates, or leave it empty for shipping you arrange after the sale." },
  { key: "ship_per", head: "Shipping per item", example: "",
    names: ["ship per item", "postage per item", "shipping per quantity", "is shipping price per quantity sold", "shipping price per item"],
    what: "For parts and gear with several the same: Yes to charge each shipping cost for each item bought, No to charge it once for the order." },
  { key: "ship_template", head: "Shipping template", example: "",
    names: ["shipping template name", "delivery template", "shipping policy", "shipping profile", "postage template", "freight template"],
    what: "For parts and gear: the name of one of your shipping templates. It takes that template's pick-up and shipping, whatever else it says about them." },
  { key: "status", head: "Status", example: "For sale", names: ["listing status", "stock status", "availability"], what: "Leave it empty, or Sold (we mark its listing sold), or Withdrawn (we take it down)." },
  { key: "photos", head: "Photos", example: "https://example.com/u4521-1.jpg; https://example.com/u4521-2.jpg",
    names: ["photo", "images", "image", "pictures", "picture", "photo urls", "photo url", "image urls", "image url", "photo links", "image links"],
    what: "The web addresses (https://) of its photos, in order, with a semicolon between them; the first is the cover. Or a column for each: Photo 1, Photo 2 and so on." },
  // a listing's video (migration 126): the reference site's bulk listing tool takes a YouTube video's key code (youtube_video_key), and
  // dealer software keeps each vehicle's YouTube video id (Motorcentral's "YouTube Video Id")
  { key: "video", head: "Video", example: "",
    names: ["youtube", "youtube video", "youtube video key", "youtube video id", "youtube video url", "youtube video link", "youtube key", "youtube id", "youtube url",
      "youtube link", "video url", "video link", "video id", "video key", "videos"],
    what: "Its YouTube video, if it has one: the link from YouTube's Share button, or the video's key (the 11 characters after v= in its address). It's one of its photos and videos, so when there isn't room beside them it takes the place of the last photo. Leave it empty to take off a video your file put on (one you added on Tyrebiter stays)." },
];

/** Columns named "Photo 1", "Image URL 2", "Picture3" and so on: one photo each, in their numbers' order. */
export const STOCK_PHOTO_COLUMN = /^(?:photo|image|picture|pic|img)s? ?(?:url|link|address)? ?(\d{1,2})$/;

const lower = (s: string) => s.toLowerCase();

/** What each cell can say, as the names dealer software uses (matched as each column's name is, capitals and
 *  punctuation aside). A category's own key, name and short name, and its kinds' keys and names, always count too. */
export const STOCK_VALUES = {
  yes: ["yes", "y", "true", "1", "on", "registered"],
  no: ["no", "n", "false", "0", "off", "unregistered", "not registered", "none"],
  /** a status that marks its listing sold, or takes it down; anything else is for sale */
  sold: ["sold", "sold pending delivery", "sold awaiting delivery", "delivered"],
  off: ["withdrawn", "not for sale", "unavailable", "inactive", "hidden", "deleted", "removed", "archived", "on hold", "hold", "deposit taken", "under offer", "in transit", "coming soon", "incoming", "draft"],
  /** a category's other names; "cars:ute" is the category and its kind */
  categories: {
    car: "cars", passenger: "cars", "passenger car": "cars", "passenger vehicle": "cars", sedan: "cars:sedan", hatchback: "cars:hatch", wagon: "cars:wagon", suv: "cars:suv",
    "4x4": "cars:suv", "4wd": "cars:suv", ute: "cars:ute", utes: "cars:ute", "utes 4x4": "cars:ute", "light commercial": "cars:ute", van: "cars:van", vans: "cars:van",
    motorcycle: "motorbikes", motorcycles: "motorbikes", bike: "motorbikes", bikes: "motorbikes", "motor bike": "motorbikes", scooter: "motorbikes:scooter",
    atv: "motorbikes:atv", quad: "motorbikes:atv", boat: "boats", marine: "boats", "jet ski": "boats:jet-ski", pwc: "boats:jet-ski",
    caravan: "caravans", motorhome: "caravans:motorhome", motorhomes: "caravans:motorhome", campervan: "caravans:campervan", "camper trailer": "caravans:camper",
    rv: "caravans", truck: "trucks", trailer: "trailers", bus: "buses", plane: "aircraft", aeroplane: "aircraft", helicopter: "aircraft:helicopter",
    "horse float": "horse-floats", float: "horse-floats", classic: "specialist-cars:classic", "classic car": "specialist-cars:classic",
    wrecked: "wrecked-cars", "repairable write off": "wrecked-cars:repairable",
    "motorbike part": "motorbike-parts", "motorcycle parts": "motorbike-parts", "motorcycle part": "motorbike-parts", "bike parts": "motorbike-parts", "motorcycle parts and accessories": "motorbike-parts",
    "motorbike accessories": "motorbike-parts", "motorcycle accessories": "motorbike-parts",
    "motorcycle gear": "motorbike-gear", "riding gear": "motorbike-gear", "motorbike clothing": "motorbike-gear", "motorcycle clothing": "motorbike-gear", "motorcycle apparel": "motorbike-gear",
    "motorbike helmets": "motorbike-gear:helmets", "motorcycle helmets": "motorbike-gear:helmets", helmets: "motorbike-gear:helmets", helmet: "motorbike-gear:helmets",
    "marine parts": "boat-parts", "marine accessories": "boat-parts", "boat accessories": "boat-parts", "boating accessories": "boat-parts", outboard: "boat-parts:outboards", outboards: "boat-parts:outboards",
    "outboard motors": "boat-parts:outboards", "outboard motor": "boat-parts:outboards", "jet ski parts": "boat-parts:jet-ski", "fish finders": "boat-parts:fish-finders",
    parts: "car-parts", "car part": "car-parts", "auto parts": "car-parts", "spare parts": "car-parts", "car accessories": "car-parts", accessories: "car-parts",
    "parts and accessories": "car-parts", wheels: "car-parts:wheels-tyres", tyres: "car-parts:wheels-tyres", "wheels and tyres": "car-parts:wheels-tyres",
    "car audio": "car-stereos", "car stereo": "car-stereos", stereo: "car-stereos", "head unit": "car-stereos:head-unit", speakers: "car-stereos:speakers",
  } as Record<string, string>,
  /** each category's kinds by their other names */
  kinds: {
    cars: {
      hatchback: "hatch", liftback: "hatch", sportback: "hatch", estate: "wagon", "station wagon": "wagon", "4x4": "suv", "4wd": "suv", "4wd wagon": "suv",
      "sports utility": "suv", "sports utility vehicle": "suv", utility: "ute", "pick up": "ute", pickup: "ute", "cab chassis": "ute", "dual cab": "ute",
      "dual cab ute": "ute", "dual cab utility": "ute", "double cab": "ute", "crew cab": "ute", "single cab": "ute", "single cab chassis": "ute",
      "extra cab": "ute", "space cab": "ute", "king cab": "ute", "freestyle cab": "ute", "super cab": "ute", tray: "ute", "tray back": "ute",
      "people mover": "people-mover", peoplemover: "people-mover", mpv: "people-mover", minivan: "people-mover", cabriolet: "convertible",
      roadster: "convertible", "soft top": "convertible", "panel van": "van", "commercial van": "van", "van low roof": "van", "van high roof": "van",
      fastback: "coupe", "2 door coupe": "coupe",
    },
    motorbikes: {
      naked: "road", touring: "road", commuter: "road", "road bike": "road", sports: "sport", supersport: "sport", "sports tourer": "sport",
      "adventure touring": "adventure", "dual sport": "adventure", enduro: "dirt", motocross: "dirt", trail: "dirt", "off road": "dirt", "dirt bike": "dirt",
      quad: "atv", "side by side": "utv", buggy: "utv",
    },
    caravans: { "pop top": "pop-top", poptop: "pop-top", "camper trailer": "camper", "fifth wheel": "fifth-wheeler", "5th wheeler": "fifth-wheeler", campervan: "campervan", "motor home": "motorhome" },
    boats: { "jetski": "jet-ski", pwc: "jet-ski", "personal watercraft": "jet-ski", "tinnie": "tinny", "half cabin": "cabin", "cabin cruiser": "cabin", "bowrider": "runabout", "centre console": "fishing", sailboat: "yacht", "pontoon boat": "pontoon" },
    trucks: { "prime mover": "prime-mover", "tip truck": "tipper", "curtain sider": "curtainsider", "table top": "tray", tabletop: "tray", "pan tech": "pantech", "fridge": "refrigerated", "tilt slide": "tilt-tray", "crane": "crane", "skip": "hook-lift", "light truck": "light", "rigid": "rigid" },
    trailers: { "box": "box", "car carrier": "car", "car trailer": "car", "plant": "plant", "tipper": "tipping", "flat top": "flat-top", "semi trailer": "semi", "horse": "horse", "boat": "boat" },
    "car-parts": { wheels: "wheels-tyres", tyres: "wheels-tyres", rims: "wheels-tyres", engine: "engine", drivetrain: "engine", transmission: "engine", body: "exterior", "body panels": "exterior",
      panels: "exterior", lights: "lighting", headlights: "lighting", seats: "interior", "floor mats": "interior", towbar: "towing", "tow bar": "towing", "roof racks": "towing", tools: "tools", "car care": "tools" },
    "motorbike-parts": { wheels: "wheels-tyres", tyres: "wheels-tyres", wheel: "wheels-tyres", tyre: "wheels-tyres", brake: "brakes", "brake pads": "brakes", engine: "engine", engines: "engine", "engine parts": "engine",
      clutch: "clutch-gearbox", gearbox: "clutch-gearbox", transmission: "clutch-gearbox", chain: "chains", sprocket: "chains", sprockets: "chains", drivetrain: "chains", drive: "chains", exhaust: "exhausts", muffler: "exhausts",
      mufflers: "exhausts", fairing: "fairings", bodywork: "fairings", body: "fairings", plastics: "fairings", handlebar: "handlebars", bars: "handlebars", levers: "handlebars", controls: "handlebars", mirror: "mirrors",
      seat: "seats", shocks: "suspension", forks: "suspension", frame: "frames", "foot pegs": "frames", "fuel tank": "fuel-cooling", radiator: "fuel-cooling", radiators: "fuel-cooling", electrical: "electrics",
      battery: "electrics", batteries: "electrics", lighting: "lights", light: "lights", gauge: "gauges", instruments: "gauges", panniers: "luggage", "top box": "luggage", "saddle bags": "luggage", security: "locks", alarm: "locks",
      oil: "oils-filters", filters: "oils-filters", lubricants: "oils-filters", stands: "stands-tools", tools: "stands-tools", ramps: "stands-tools", manuals: "manuals-decals", decals: "manuals-decals", stickers: "manuals-decals",
      wrecking: "wrecking", accessories: "other", parts: "other" },
    "motorbike-gear": { helmet: "helmets", "full face helmet": "helmets", jacket: "jackets", trousers: "pants", jeans: "pants", "riding jeans": "pants", leathers: "suits", suit: "suits", "race suit": "suits", glove: "gloves",
      boot: "boots", footwear: "boots", goggle: "goggles", eyewear: "goggles", armor: "armour", protection: "armour", "body armour": "armour", jersey: "jerseys", shirts: "jerseys", tops: "jerseys", kids: "kids", youth: "kids",
      children: "kids", accessories: "other", clothing: "other" },
    "boat-parts": { outboard: "outboards", "outboard motor": "outboards", "outboard motors": "outboards", motor: "outboards", motors: "outboards", engines: "engine", propeller: "propellers", prop: "propellers", props: "propellers",
      "fish finder": "fish-finders", fishfinder: "fish-finders", fishfinders: "fish-finders", sounder: "fish-finders", sounders: "fish-finders", gps: "navigation", chartplotter: "navigation", chartplotters: "navigation", radio: "radios",
      electronics: "radios", electrical: "radios", anchor: "anchors", rope: "anchors", ropes: "anchors", chain: "anchors", fender: "fenders", buoy: "fenders", buoys: "fenders", hardware: "deck", fittings: "deck", winch: "winches",
      sail: "sails", rigging: "sails", seat: "seats-covers", seats: "seats-covers", seating: "seats-covers", cover: "seats-covers", covers: "seats-covers", bimini: "seats-covers", lighting: "lights", light: "lights", pump: "pumps-tanks",
      pumps: "pumps-tanks", "bilge pump": "pumps-tanks", "fuel tank": "pumps-tanks", tanks: "pumps-tanks", "life jackets": "safety", "life jacket": "safety", lifejackets: "safety", "safety equipment": "safety", "jet ski": "jet-ski",
      jetski: "jet-ski", pwc: "jet-ski", "trailer parts": "trailer", paints: "paint", antifoul: "paint", accessories: "other", parts: "other" },
    "car-stereos": { "head unit": "head-unit", stereo: "head-unit", "car stereo": "head-unit", speaker: "speakers", amp: "amplifiers", amplifier: "amplifiers", sub: "subwoofers", subwoofer: "subwoofers",
      gps: "navigation", "sat nav": "navigation" },
  } as Record<string, Record<string, string>>,
  fuels: {
    petrol: ["petrol", "unleaded", "ulp", "premium unleaded", "pulp", "unleaded petrol", "e10", "petrol unleaded"],
    diesel: ["diesel", "turbo diesel", "diesel turbo"],
    hybrid: ["hybrid", "petrol hybrid", "petrol electric", "plug in hybrid", "phev", "hev", "diesel hybrid"],
    electric: ["electric", "ev", "bev", "battery electric", "electric battery"],
    lpg: ["lpg", "gas", "dual fuel", "lpg dual fuel", "petrol lpg"],
  } as Record<string, string[]>,
  transmissions: {
    auto: ["automatic", "auto", "cvt", "dct", "dual clutch", "sports automatic", "sports auto", "tiptronic", "semi automatic", "automated manual", "constantly variable", "continuous variable", "auto transmission"],
    manual: ["manual", "man", "manual transmission", "stick"],
  } as Record<string, string[]>,
  /** a price cell that says the price is on application (migration 164) */
  poa: ["poa", "p o a", "price on application", "on application", "price on request", "price on enquiry", "on request", "por", "contact for price", "contact us for price", "call for price", "ask for price", "price upon application"],
  /** what follows a price that's before its GST ("$45,000 + GST", "45000 ex GST"), or says it's in it ("$49,500 inc GST") */
  plusGst: ["gst", "plus gst", "ex gst", "excl gst", "exc gst", "excluding gst", "exgst", "before gst", "gst exclusive", "gst excl"],
  withGst: ["inc gst", "incl gst", "including gst", "gst inc", "gst incl", "gst included", "gst inclusive", "inclusive of gst"],
  /** and what says there's more to pay on top of it ("$45,000 + on road costs", "45,000 excl. charges"): it isn't the full price */
  priceMore: ["plus", "ex", "excl", "exc", "excluding", "exclusive", "egc"],
  /** charges named without saying they're in it ("$45,000 ORC"), and the words that say they are ("inc. on road costs", "drive away") */
  priceCharges: ["orc", "orcs", "on road", "on roads", "onroad", "onroads", "govt charges", "government charges"],
  priceIncluded: ["inc", "incl", "including", "includes", "included", "inclusive", "with", "no", "nil", "drive away", "driveaway"],
  /** new, a demonstrator or used (the reference site's is_new: Yes or No); a part or gear someone tried out is used */
  conditions: {
    new: ["new", "brand new", "new in box", "new old stock", "nos", "unused", "sealed"],
    demo: ["demo", "demonstrator", "ex demo", "ex demonstrator", "dealer demo", "dealer demonstrator", "demo vehicle"],
    used: ["used", "second hand", "secondhand", "pre owned", "preowned", "refurbished", "reconditioned", "recon", "good used"],
  } as Record<string, string[]>,
  /** pick-up only (and its other names): a buyer must pick it up */
  pickupOnly: ["only", "must", "pick up only", "pickup only", "collect only", "collection only", "must pick up", "must collect", "local pickup only"],
  /** a shipping cell that says free shipping, no shipping, or shipping arranged after the sale */
  shipFree: ["free", "free shipping", "free delivery", "free postage", "free freight", "free shipping australia wide", "free australia wide", "free nationwide"],
  shipNone: ["none", "no", "no shipping", "pick up only", "pickup only", "collect only", "n a", "na"],
  shipLater: ["later", "arrange later", "arrange shipping later", "i ll arrange shipping later", "tbc", "to be confirmed", "poa", "on request", "ask", "contact us", "unknown", "quote", "calculated later"],
  /** the states by name as well as by code */
  states: Object.fromEntries(Object.entries(STATE_NAMES).flatMap(([code, name]) => [[lower(code), code], [lower(name), code]])) as Record<string, string>,
};

/** A listing's categories' own words, for the API's reader: each category's key, name, short name and one, with its
 *  kinds' keys and names. */
export const STOCK_CATEGORY_WORDS = CATEGORIES.filter((c) => MARKET_CATEGORIES.includes(c.key))
  // (not "item", which is what one piece of gear is called in a sentence)
  .map((c) => ({ key: c.key, names: [c.key, c.label, c.short, c.one].filter((n) => n !== "item"), kinds: c.kinds }));

/** What a business declares once for every listing its file makes (each listing's seller_agreements row keeps them,
 *  version and all), in place of a private seller's: it lists its own stock, as a licensed dealer, and its prices are
 *  single prices (register section 31). The seller terms apply to each listing as to one listed by hand. */
export const DEALER_STOCK_ACKS: [key: string, text: string][] = [
  ["stock", "Everything my business lists from a file is its own stock (or its own equipment), sold by my business for itself, not for anyone else, and my business holds any licence its state requires to sell it."],
  ["price", "Each price is the single price a buyer pays for it, including every charge they must pay to buy it (shipping aside: each listing shows its shipping costs beside it), a price before GST is given only as one, and anything with its price on application is new. Each quantity is how many we really have."],
  ["duties", "Where my business holds a licence to sell what it lists, it meets every duty that licence brings on each sale: a statutory warranty, a cooling-off period and the notices that go with them where its state's law requires them, and its licence number in each listing where its state requires it in an advertisement."],
  ["true", "What our file says about each one is true, including the faults we know about. When one sells or changes, we update our file straight away, or take its listing down or correct it on Tyrebiter."],
  ["handover", "We'll answer buyers through Tyrebiter, honestly, and hand each one over only once it's paid for."],
];

/** What the API says about a file and its rows (shared.json "stock"; {row}, {n}, {of}, {day} and {why} are filled in). */
export const STOCK_WORDS = {
  // the file
  noFile: "Choose your stock file (a CSV file).",
  empty: "There's nothing in that file.",
  tooBig: "That file's over 6 MB. Split it into smaller files.",
  tooMany: "That's more than 2,000 rows. Split it into smaller files.",
  notCsv: "Save it as a CSV file (in Excel: File, Save as, CSV) and choose that.",
  noHead: "The first row needs each column's name: Stock number, Make, Price and so on. Start from our template.",
  noRefColumn: "Add a Stock number column: it's how we match each row to its listing.",
  noPriceColumn: "Add a Price column: each listing has an asking price (for parts and gear, the Buy Now price).",
  /** the full price a buyer pays, always (migration 164): one that says there's more to pay is never listed as it is */
  priceMore: "Its price says there's more to pay on top. Give the full price a buyer pays, with every charge they must pay to buy it.",
  priceFull: "Its price is before GST. Only trucks, buses and trailers show their price plus GST, so give the full price, with the GST in it.",
  priceGst: "Its price is before GST, but your business isn't registered for GST here. Give the full price, or say it's registered in your account details and your stock settings.",
  priceMatch: "Its two prices don't match: {ex} plus GST is {full}. Fix one, or leave one out.",
  /** and one on application is for something new, of a kind that's often built to order */
  poaNew: "Only a new truck, bus, trailer or boat can have its price on application. Put New in its Condition column, or give its price.",
  // a row
  noRef: "Add its stock number.",
  longRef: "Its stock number is up to 40 characters.",
  // stock numbers like SHOP-123 are an online shop's products' own (migration 139)
  shopRef: "Stock numbers like SHOP-123 are kept for your online shop's products. Give this one another.",
  sameRef: "It has the same stock number as row {row}.",
  noCategory: "Check its category: Cars, Motorbikes, Boats & marine, Car parts & accessories, Motorbike gear, Boat parts, Trucks and so on.",
  noKind: "Add its body style (Sedan, Hatchback, SUV, Ute and so on), or for anything but a car, its type.",
  ended: {
    sold: "You marked it sold on {day}, so it isn't listed again. To list it again, give it a new stock number.",
    taken: "You took it down on {day}, so it isn't listed again. To list it again, give it a new stock number.",
    staff: "Our team took it down on {day}, so it isn't listed again.",
  },
  full: "Waiting for room in your dealer package.",
  gone: "Its listing has closed, so it wasn't changed.",
  // parts and gear (migration 91)
  needPackage: "Listing anything but parts and gear from a file comes with a dealer package. Choose one on Your store.",
  badShipping: "Check its shipping: each cost and what it is, with a semicolon between them (15=Courier Australia-wide; 8=Brisbane metro), up to 10. Or Free, or None, or the name of one of your shipping templates, or leave it empty for shipping you arrange after the sale.",
  // shipping templates (migration 92)
  noTemplate: "There's no shipping template called {name}. Check its name on your Shipping templates page.",
  badPickup: "Check its pick-up: Yes, No, or Only (if buyers must pick it up).",
  wholeDollars: "Give its Buy Now price in whole dollars.",
  soldStays: "It's sold some, so the rest of it stays as buyers saw it: only how many are left changed.",
  soldMax: "It's sold {sold}, so it can have up to {left} left (1,000 in all).",
  soldLocked: "It's sold some, so it stays as buyers saw it: only how many are left can change.",
  // its video (migration 126): the rest of the row goes in, without it
  video: {
    bad: "Its video wasn't added: that isn't a YouTube link. Use the link from YouTube's Share button, or the video's key (the 11 characters after v= in its address).",
    cantPlay: "Its video wasn't added: it's private or deleted, or it doesn't allow playing on other sites. In YouTube Studio, make it Public or Unlisted, with Allow embedding on.",
    room: "Its video wasn't added: the photos you added on Tyrebiter leave no room for it. Remove one on My listings.",
    had: "Its video wasn't added: its listing already has a video.",
    off: "Its video wasn't added: our team took that video off its listing. Add a different one.",
  } as Record<string, string>,
  // its background check (migration 157): the listing goes up either way
  background: {
    vin: "Its VIN wasn't added: a VIN is 17 letters and numbers, and never has I, O or Q (a chassis number is 5 to 20). Its listing has no background check without it.",
    none: "Its listing has no background check: give its rego (its plate), or its VIN if it isn't registered.",
  } as Record<string, string>,
  // what can stop a business loading stock
  cant: {
    no_store: "Stock uploads are for businesses with a store on Tyrebiter. Set yours up first.",
    not_live: "Stock uploads start once your store is on show: approved by our team and paid for.",
    not_authenticated: "Top up your Tyrebiter balance first: listings go live once your account is authenticated.",
    suspended: "Your account is suspended, so nothing can be listed.",
    in_debt: "Your Tyrebiter balance is in debt. Top up to clear it first.",
    acks: "Accept the stock declarations first, in your stock settings.",
    gst: "Say whether your business is registered for GST first, in your stock settings.",
    running: "Your last upload is still being brought in. Try again once it's done.",
  } as Record<string, string>,
  // a photo that couldn't be brought in
  photo: {
    not_image: "It isn't a JPEG, PNG or WebP photo.",
    too_big: "It's over 8 MB.",
    address: "We can't fetch photos from that address (an https:// web address on the internet).",
    unreachable: "We couldn't reach it.",
    status: "Its address answered with an error.",
    limit: "That's as many photos as its listing can have.",
  } as Record<string, string>,
  // a feed
  feed: {
    noKey: "Send your feed's key as a bearer token.",
    badKey: "That feed key isn't one of ours. Make a new one on the dealer dashboard.",
    pullFailed: "We couldn't read your feed's address: {why}",
    why: {
      address: "it isn't an https:// web address on the internet.",
      unreachable: "it didn't answer.",
      status: "it answered with an error.",
      too_big: "the file's over 6 MB.",
    } as Record<string, string>,
    tooManyDown: "Your feed left out {n} of your {of} listings from it, so none were taken down. If they've all gone, take them out with a file upload on the dealer dashboard.",
    badUrl: "Your feed's address is an https:// web address on the internet, up to 500 characters.",
    stopped: "This upload stopped before it finished.",
  },
};

/** Our template: every column's name, then a row showing what each takes (Excel-friendly: toCsv()). */
export function stockTemplate(): string {
  return toCsv(STOCK_COLUMNS.map((c) => c.head), [STOCK_COLUMNS.map((c) => c.example)]);
}

const count = (n: number) => n.toLocaleString("en-AU");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** Where a file came from, in words. */
export const STOCK_SOURCES: Record<string, string> = { upload: "Uploaded", push: "Sent by your software", pull: "Read from your feed's address" };

/** The dealer dashboard's Stock upload page (the new website's /dealer/upload). */
export const STOCK_UPLOAD_PAGE = {
  title: "Stock upload",
  lede: "Load your stock from a spreadsheet, or straight from your dealer software. Each row is a listing, matched by its stock number: with an asking price, or for parts and gear, Buy Now only with how many you've got and their shipping. Send the file again whenever your stock changes: we add what's new, change what's changed and, if you choose, take down what's gone.",
  noPackage: "Your store lists parts and gear from a file, free (a success fee when each sells): car, motorbike and boat parts, motorbike helmets and clothing, and car stereos. Anything else from a file comes with a dealer package.",
  noPackageLink: "Choose a package on Your store",
  notLive: "Stock uploads start once your store is on show: approved by our team and paid for.",
  storeLink: "Go to Your store",
  package: (tier: string, used: number, limit: number) => `Your ${tier} dealer package covers ${plural(limit, "listing")} at once. ${count(used)} ${used === 1 ? "is" : "are"} up now.`,
  // the settings
  settingsTitle: "Your stock settings",
  settingsLede: "Set once for every file: where your stock is, GST, and what you declare for each listing a file makes.",
  place: "Where your stock is",
  placeHint: "Used for any row that doesn't say where it is.",
  suburb: "Suburb", state: "State", postcode: "Postcode",
  gst: "Is your business registered for GST?",
  gstHint: "If it is, each listing says its price includes GST.",
  yes: "Yes", no: "No",
  acksTitle: "Your stock declarations",
  acksLede: "These go with each listing your files make, in place of the ones you tick when you list one yourself. The seller terms apply to each listing, as to any other.",
  acksDone: (day: string) => `Accepted on ${day}.`,
  save: "Save my stock settings",
  saving: "Saving…",
  saved: "Saved.",
  change: "Change my stock settings",
  summary: (place: string, gst: boolean) => `${place ? `Stock at ${place}. ` : ""}${gst ? "Registered for GST." : "Not registered for GST."}`,
  // the file
  fileTitle: "Upload your stock file",
  fileLede: "A CSV file (in Excel or Google Sheets, save or download it as CSV). Its first row names the columns: ours, or the names your dealer software gives them.",
  template: "Download our template",
  columnsTitle: "What each column means",
  columnHead: ["Column", "What it is"],
  needed: "Needed",
  choose: "Choose your stock file",
  chosen: (name: string, kb: number) => `${name} (${count(Math.max(1, Math.round(kb)))} KB)`,
  removeMissing: "Take down my listings from earlier files that aren't in this one",
  removeHint: "Leave it unticked to add and change only what's in this file.",
  check: "Check my file",
  checking: "Checking your file…",
  tooBig: "That file's over 6 MB. Split it into smaller files.",
  notText: "We couldn't read that file. Save it as a CSV file and choose that.",
  // the check
  checkTitle: "What this file will do",
  checkLede: "Nothing has changed yet. Bring it in when you're happy with it.",
  counts: { add: "To add", change: "To change", down: "To take down", sold: "To mark sold", same: "Unchanged", full: "Waiting for room", problems: "Rows with a problem" } as Record<string, string>,
  problemsTitle: "Rows with a problem",
  problemsLede: "These rows are left out, and any listing from an earlier file stays as it is. Fix them in your file and upload it again.",
  row: (n: number | null | undefined, ref: string | null | undefined) => [n ? `Row ${n}` : "", ref ? `stock number ${ref}` : ""].filter(Boolean).join(", "),
  addTitle: "New listings",
  changeTitle: "Listings that change",
  downTitle: "Listings that come down",
  fullTitle: "Waiting for room in your package",
  fullLede: "Your package covers no more at once, so these are left for a later file. Take some down, or cover more listings on Your store.",
  sold: "marked sold",
  outOfStock: "out of stock",
  notesTitle: "Worth checking",
  noPhotos: "Your file has no photo column, so new listings won't have photos. Add their web addresses to your file, or add photos on My listings.",
  nothing: "This file changes nothing.",
  bringIn: "Bring it in",
  another: "Choose another file",
  more: (n: number) => `And ${count(n)} more.`,
  // bringing it in
  progressTitle: "Bringing in your stock",
  progress: (done: number, total: number) => `${count(done)} of ${count(total)} done.`,
  doneTitle: "Your file's in",
  stoppedTitle: "This file stopped before it finished",
  result: { added: "Added", changed: "Changed", down: "Taken down", sold: "Marked sold", full: "Waiting for room", failed: "Couldn't be done" } as Record<string, string>,
  photosWaiting: (n: number) => `${plural(n, "photo")} still to come in. Each new listing goes live once its photos are in.`,
  photosFailed: "Photos that couldn't be brought in",
  seeStock: "See your stock",
  // the feed
  feedTitle: "From your dealer software",
  feedLede: "Your dealer software can keep your stock file at a web address we read every hour, or send it to us whenever your stock changes. Either way, it's brought in as an upload is.",
  feedUrl: "Your stock file's web address",
  feedUrlHint: "An https:// address your dealer software keeps the file at.",
  feedRemove: "Take down listings that are no longer in the feed",
  feedRemoveHint: "If your feed leaves out more than half its listings and more than five of them, none are taken down, and we say so here.",
  feedSave: "Save my feed",
  sendTitle: "Or have your software send it",
  sendLede: "Your software sends the file (the body of a POST) to this address, with your key as a bearer token:",
  key: "Make a key",
  newKey: "Make a new key",
  keyOnce: "Copy your key now: it's shown only once, and your old key (if you had one) stops working.",
  keyHint: (hint: string, day: string) => `Your key ends in ${hint}, made ${day}.`,
  removeKey: "Stop this key",
  copy: "Copy",
  copied: "Copied",
  lastRead: (day: string) => `Last read ${day}.`,
  // history
  historyTitle: "Your latest files",
  historyHead: ["When", "How", "Added", "Changed", "Taken down", "Problems"],
  running: "Being brought in",
  stopped: "Stopped",
  none: "No files yet.",
  open: "What it did",
  failedWords: "We couldn't get your stock settings.",
  again: "Try again",
  loading: "Getting your stock settings…",
};
