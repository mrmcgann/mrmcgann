// Which category a title belongs in (build 4 of the comparison, 27 December 2026; register section 105): Start a listing
// asks what it is first, and offers up to three categories for it, the way the reference site's app suggests one from the
// listing's title. The seller chooses: nothing is picked for them, because a listing's category can't change once it's
// live. The year, make and model the title says go with it, so the next step only asks for the rest.
//
// Pure rules, no computer guessing: the plain-English search reader's own words (makes, models, kinds: search.ts) and
// the lists here, which are the names people give things in a title ("tail lights", "bow rider", "wrecking"). What a
// title is about is the thing it names, not what comes with it: "HiLux canopy" is a car part, "2018 HiLux SR5 with
// canopy" is a car, and a title that could be either offers both. A part goes with what it's for: "MT-07 exhaust" is a
// motorbike part, "boat seat" a boat part, and an outboard on its own is a boat part where a tinny with one is a boat. The API runs the same rules for the website and both
// apps (Search/TitleReader.cs), held to these by exported cases.
import { CAT, MAKES, OWN_BRAND, PARTS_CATEGORIES, PART_BRANDS, categoryOf, type CategoryKey } from "./vehicles.ts";
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { norm, parseQuery, readerPhrases } from "./search.ts";

/** A category the title could go in, with its kind when the title says ("" when the seller has to choose it). */
export interface CategoryIdea { category: CategoryKey; kind: string }
/** What a title says: up to three categories, the likeliest first, and its year, make and model ("" when it doesn't say). */
export interface TitleReading { ideas: CategoryIdea[]; year: string; make: string; model: string }

/** The most categories offered, how much of a title is read, and how old a car is before it may be, and then is, a classic. */
export const TITLE_LIMITS = { ideas: 3, chars: 120, maybeClassic: 30, classic: 45, vintage: 1930 } as const;

/** The patterns, run on a title in lower case (the API runs them with JavaScript's meaning). */
export const TITLE_RX = {
  // "w/" is with, "&" and "/" between words are and, and "for sale" isn't what it's for
  withs: /\bw\//g,
  joins: /\s[&/+]\s/g,
  sale: /\bfor (?:sale|swap|swaps|restoration|export|hire|the)\b/g,
  // what comes with it starts here ("with canopy", "inc trailer")
  comes: /\s(?:with|without|inc|incl|include|includes|including|plus|has|comes|fitted|featuring)\s/,
  // where one part of a title ends: a comma, a bracket, a dash between words
  parts: /[,;:!?|()[\]{}\u2022\u00b7\u2013\u2014]|\s-+\s|\.\s/,
  // what a part suits comes after these ("canopy to suit HiLux", "wheels off a Ranger")
  suits: /^(?:suit|suits|fits)$/,
  goes: /^(?:for|fit|off|from)$/,
  and: /^and$/,
  // a size, a number, a condition or a side: it says nothing about what the thing is
  quiet: /^(?:\d.*|x\d*|two|three|four|five|six|to|suitable|new|used|genuine|oem|original|aftermarket|pair|set|sets|full|complete|of|x|the|a|my|left|right|front|rear|lh|rh|lhs|rhs|driver|drivers|passenger|side|black|white|chrome|silver|red|blue|grey|good|great|excellent|as|condition|brand|unused|only|cheap|bargain|inch|mm|cm|kg|suit|genuinely|quality|heavy|duty|universal|custom|led|electric|leather|steel|alloy|aluminium|aluminum|in|box|boxed)$/,
  // names too short to mean a model without its make
  short: /^(?:gs|t7|x[1-9])$/,
  count: /^(?:\d{1,2}|two|three|four|five|six|seven|eight)$/,
  counted: /^(?:door|doors|dr|seat|seats|speed|cylinder)$/,
  year: /^(?:19\d\d|20[0-4]\d)$/,
  km: /\s\d+(?:\.\d+)?\s*k?\s*(?:km|kms|kilometres|kilometers|klms|ks)(?=\s)/,
  cc: /\s\d{2,4}\s*cc(?=\s)/,
  berths: /\s(?:sleeps\s*\d|\d{1,2}\s*(?:berth|berths))(?=\s)/,
  seats: /\s(\d{2})\s*(?:seat|seats|seater)(?=\s)/,
  size: /\s\d{1,2}(?:\.\d)?x\d{1,2}(?:\.\d)?\s(?:\w+\s){0,3}trailers?(?=\s)/,
  // a motorbike by its letters and engine size alone ("CBR600RR", "GSX-R 750", "YZ250F")
  bike: /\s(?:cbr|cbf|crf|vfr|xr|gsx ?r|gsxr|gsx|dr ?z|dr|rm ?z|rm|yzf ?r?|yzf|yz|wr|tt ?r|ttr|xt|pw|mt|kx|klx|klr|zx|ct|r|fz|sv|exc|sx) ?\d{2,4}\w{0,3}(?=\s)/,
} as const;

/** Codes that say which of a make's categories a model is in, when the make sells in more than one. */
export const TITLE_CODES: Record<string, [code: RegExp, category: CategoryKey, kind?: string][]> = {
  Honda: [[/\s(?:cbr?|cbf|cg|crf|ct|cx|gl|msx|nc|nsr|nt|pcx|st|trx|vfr|vt|vtr|vtx|xl|xr|z50|shadow|magna|goldwing|deauville|hornet|grom|monkey)\s?\d*\w*(?=\s)/, "motorbikes"], [/\sbf ?\d{1,3}\w*(?=\s)/, "boat-parts", "outboards"]],
  Suzuki: [[/\sdf ?\d{1,3}\w*(?=\s)/, "boat-parts", "outboards"], [/\s(?:gsx?|gsxr|gsxs|gs|sv|dr|dr ?z|drz|rm|rm ?z|rmz|gn|tl|vl|vz|vs|vx|an|dl|lt ?[azr]?|tu|gw|sfv|jr|v ?strom|intruder|bandit|katana)\s?r?\s?\d{2,4}\w*(?=\s)/, "motorbikes"]],
  BMW: [[/\s(?:[rk]\s?\d{2,4}\s?[a-z]{0,3}|[fgcs]\s?\d{3,4}\s?[a-z]{0,3}|\d{3,4}\s?(?:gs|gsa|rt|rs|rr)|r\s?nine\s?t)(?=\s)/, "motorbikes"], [/\s(?:m\s?\d{1,3}[a-z]{0,3}|\d{3}[a-z]{0,3}|[xz]\d[a-z]?|i\d[a-z]?)(?=\s)/, "cars"]],
  Yamaha: [[/\s(?:\d+ ?hp|(?:f|fl|v|vf|z) ?\d{2,3}[a-z]{0,4})(?=\s)/, "boat-parts", "outboards"], [/\s(?:vx|fx|ex|gp|xl|wave ?blaster|super ?jet)\s?\d*\w*(?=\s)/, "boats", "jet-ski"]],
  Kawasaki: [[/\s(?:ultra|stx|jet ?ski)\s?\d*\w*(?=\s)/, "boats", "jet-ski"]],
  Isuzu: [[/\s(?:n[a-z]{2}|f[a-z]{2}|c[xy]z|gxd|giga|elf)\s?\d{2,4}\w*(?=\s)/, "trucks"]],
  "Mercedes-Benz": [[/\s(?:actros|atego|arocs|axor|econic|1[0-8]\d\d|2[1-9]\d\d|[34]\d{3})(?=\s)/, "trucks"]],
  Volvo: [[/\s(?:f[lhme]x?\d+\w*|vnl\d*)(?=\s)/, "trucks"]],
};

/**
 * What the words in a title name, by category and kind ("" when the word doesn't say which kind). Each also counts with
 * an "s" on its end. The search reader's own kinds ("tipper", "horse float", "jet ski") come after these.
 */
export const TITLE_WORDS: Partial<Record<CategoryKey, Record<string, string[]>>> = {
  "car-parts": {
    "wheels-tyres": ["wheel", "tyre", "tire", "rim", "mags", "mag wheel", "alloys", "alloy wheel", "steel wheel", "steelies", "hubcap", "hub cap", "wheel trim", "wheel cover", "wheel nut", "wheel spacer",
      "spare wheel", "centre cap", "center cap", "beadlock", "snow chain"],
    engine: ["engine", "motor", "gearbox", "transmission", "clutch", "clutch kit", "diff", "differential", "turbocharger", "turbo kit", "turbo", "intercooler", "radiator", "alternator", "starter motor", "fuel pump", "water pump",
      "injector", "fuel tank", "long range tank", "long range fuel tank", "cylinder head", "head gasket", "timing belt", "timing chain", "camshaft", "crankshaft", "piston", "carburettor", "carburetor", "carby", "manifold",
      "air filter", "oil filter", "fuel filter", "filter kit", "spark plug", "ignition coil", "coil pack", "ecu", "driveshaft", "drive shaft", "tailshaft", "tail shaft", "cv joint", "cv shaft", "axle", "transfer case",
      "engine rebuild kit", "rebuild kit", "gasket kit", "gasket set", "prop shaft", "propshaft", "engine mount", "gearbox mount", "oil cooler", "thermo fan", "flywheel", "torque converter", "long motor", "short motor", "crate engine", "crate motor", "rocker cover", "sump", "conversion kit"],
    exterior: ["bonnet", "boot lid", "bootlid", "tailgate", "tail gate", "fender", "guard", "quarter panel", "bumper", "bumper bar", "front bar", "rear bar", "bull bar", "bullbar", "nudge bar", "side step", "running board",
      "rock slider", "scrub bar", "brush bar", "snorkel", "canopy", "canopies", "tub", "tub liner", "ute tray", "alloy tray", "aluminium tray", "aluminum tray", "steel tray", "tray body", "tonneau", "tonneau cover", "hard lid", "ute lid", "ute cover",
      "roller cover", "roller shutter", "sports bar", "spoiler", "rear wing", "body kit", "bodykit", "flare", "fender flare", "guard flare", "side skirt", "front lip", "diffuser", "weather shield", "weathershield",
      "bonnet protector", "bonnet scoop", "mud flap", "mudflap", "bash plate", "door handle", "wiper", "wiper blade", "grille", "grill", "mirror", "side mirror", "wing mirror", "windscreen", "windshield",
      "front end", "door", "tray", "window", "panel", "hard top", "hardtop roof", "badge"],
    lighting: ["headlight", "head light", "headlamp", "head lamp", "taillight", "tail light", "tail lamp", "fog light", "driving light", "spotlight", "spot light", "spotties", "light bar", "lightbar", "led bar",
      "indicator", "hid kit", "beacon", "work light", "brake light", "reversing light", "lights"],
    interior: ["seat cover", "car seat cover", "floor mat", "car mat", "dashboard", "dash mat", "dashmat", "dash pad", "steering wheel", "gear knob", "gear stick", "gearstick", "shift knob", "gear shifter", "console lid", "door trim", "door card", "roof lining",
      "headlining", "head lining", "sun visor", "sun shade", "sunshade", "instrument cluster", "speedo", "speedometer", "glovebox", "glove box", "seat belt", "seatbelt", "armrest", "arm rest", "cargo barrier", "boot liner",
      "cargo liner", "cargo mat", "cargo cover", "cargo blind", "cargo net", "parcel shelf", "boot mat", "truck seat", "bus seat", "bench seat", "bucket seat", "seat", "dash", "console", "carpet", "air bag", "airbag", "gauge"],
    performance: ["exhaust", "exhaust system", "cat back", "catback", "extractor", "headers", "muffler", "coilover", "coil over", "lowering spring", "suspension kit", "lift kit", "big brake kit", "brake kit",
      "cold air intake", "air intake", "pod filter", "blow off valve", "bov", "boost controller", "boost gauge", "roll cage", "race seat", "racing seat", "strut brace", "catch can", "supercharger", "performance chip",
      "throttle controller", "downpipe", "down pipe", "dump pipe", "suspension"],
    towing: ["motorbike carrier", "motorcycle carrier", "motorbike rack", "motorcycle rack", "dirt bike rack", "dirt bike carrier", "tow chain", "safety chain", "trailer chain", "tow bar", "towbar", "tow ball", "towball", "tow hitch", "tow kit", "hitch", "hitch receiver", "roof rack", "roof rail", "roof bar", "roof platform", "rhino rack", "ladder rack", "bike rack", "bike carrier", "ski rack", "kayak carrier",
      "kayak rack", "surfboard rack", "roof box", "roof pod", "roof basket", "trailer plug", "brake controller", "towing mirror", "jockey wheel", "trailer coupling", "trailer part", "racks"],
    accessories: ["car cover", "caravan cover", "water tank", "tie down", "ratchet strap", "recovery chain", "roof top tent", "rooftop tent", "swag", "awning", "annexe", "annex", "fridge slide", "car fridge", "fridge freezer", "12v fridge", "engel", "fridge", "drawer system", "drawers", "winch",
      "recovery track", "recovery kit", "snatch strap", "maxtrax", "uhf", "uhf radio", "cb radio", "dash cam", "dashcam", "reversing camera", "reverse camera", "phone holder", "phone mount", "jerry can", "solar panel",
      "dual battery system", "dual battery kit", "key fob", "remote key", "car key", "tool box", "toolbox", "ute box", "baby seat", "child seat", "booster seat", "car seat"],
    tools: ["trolley jack", "car jack", "bottle jack", "floor jack", "high lift jack", "hi lift jack", "axle stand", "jack stand", "car ramp", "loading ramp", "ramps", "car hoist", "post hoist", "hoist", "engine crane", "engine stand", "socket set",
      "tool kit", "toolkit", "tool set", "tools", "battery charger", "jump starter", "scan tool", "obd2 scanner", "obd scanner", "obd2", "torque wrench", "polisher", "pressure washer", "air compressor", "tyre inflator",
      "impact wrench", "rattle gun", "spanner set", "tyre changer", "wheel balancer", "car polish", "car wax"],
    other: ["parts", "car part", "spare part", "spares", "front cut", "half cut", "brake pad", "brake rotor", "brake disc", "brake caliper", "caliper", "shock absorber", "shock", "strut", "gas strut", "leaf spring", "coil spring", "sway bar", "control arm", "ball joint",
      "tie rod", "wheel bearing", "workshop manual", "owners manual", "service manual", "repair manual", "battery", "batteries", "fuse box", "wiring loom", "wiring harness", "abs pump", "abs module", "master cylinder", "brake booster",
      "steering rack", "steering box", "power steering pump", "ignition barrel", "window regulator", "window motor", "sensor", "brakes", "springs"],
  },
  "car-stereos": {
    "head-unit": ["head unit", "headunit", "head deck", "car stereo", "stereo", "car radio", "radio", "cd player", "dvd player", "double din", "single din", "touch screen", "touchscreen", "android auto", "carplay", "apple carplay", "cassette player"],
    speakers: ["speaker", "car speaker", "tweeter", "6x9", "component speaker", "coaxial speaker"],
    amplifiers: ["amplifier", "car amp", "amp", "monoblock"],
    subwoofers: ["subwoofer", "sub woofer", "sub", "sub box"],
    navigation: ["gps", "sat nav", "satnav", "navman", "tomtom", "garmin"],
    other: ["sound deadening", "wiring kit", "amp kit", "fascia kit", "aerial", "antenna"],
  },
  // the words a motorbike's part and a car's share are in both: what the title says it's for decides (partIdeas())
  "motorbike-parts": {
    "wheels-tyres": ["motorbike tyre", "motorcycle tyre", "bike tyre", "knobby", "knobbies", "knobby tyre", "rim lock", "wheel", "tyre", "tire", "rim"],
    brakes: ["brake lever", "braided line", "braided brake line", "brake pad", "brake rotor", "brake disc", "brake caliper", "caliper", "master cylinder", "brakes", "brake kit"],
    engine: ["engine rebuild kit", "rebuild kit", "gasket kit", "gasket set", "stator", "big bore kit", "top end kit", "crankcase", "reed valve", "engine case", "engine", "motor", "cylinder head", "head gasket", "camshaft", "crankshaft", "piston", "carburettor", "carburetor", "carby", "manifold"],
    "clutch-gearbox": ["clutch lever", "clutch cable", "clutch cover", "gear lever", "quickshifter", "quick shifter", "gearbox", "transmission", "clutch", "clutch kit", "gear shifter"],
    chains: ["sprocket", "chain and sprocket", "chain and sprocket kit", "chain and sprockets", "chain kit", "sprocket kit", "chain guard", "motorbike chain", "chain"],
    exhausts: ["slip on exhaust", "slip on muffler", "slip on", "link pipe", "silencer", "expansion chamber", "end can", "exhaust", "exhaust system", "headers", "muffler", "downpipe", "down pipe"],
    fairings: ["fairing", "fairing kit", "plastics", "plastics kit", "belly pan", "fly screen", "tail tidy", "fender eliminator", "mudguard", "side cover", "radiator shroud", "fender", "windscreen", "windshield", "cowl"],
    handlebars: ["handlebar", "handle bar", "clip ons", "hand grip", "bar end", "bar riser", "handguard", "hand guard", "bark buster", "barkbuster", "heated grip", "ape hanger", "lever", "lever set", "grips"],
    mirrors: ["bar end mirror", "mirror", "side mirror"],
    seats: ["pillion seat", "sissy bar", "comfort seat", "gel seat", "motorbike seat", "seat", "seat cover"],
    suspension: ["fork", "front forks", "fork seal", "fork spring", "fork leg", "steering damper", "triple clamp", "triple tree", "lowering link", "suspension", "suspension kit", "shock", "shock absorber", "springs"],
    frames: ["swingarm", "swing arm", "subframe", "foot peg", "footpeg", "rearset", "rear set", "crash bar", "engine guard", "frame slider", "highway bar", "highway peg", "kick stand", "kickstand", "centre stand", "side stand",
      "bash plate", "skid plate", "frame"],
    "fuel-cooling": ["petrol tank", "fuel tank", "long range tank", "radiator", "fuel pump", "tank"],
    electrics: ["cdi", "rectifier", "regulator rectifier", "lithium battery", "battery", "batteries", "ecu", "ignition coil", "wiring loom", "wiring harness", "starter motor", "spark plug", "ignition barrel"],
    lights: ["headlight", "head light", "headlamp", "tail light", "taillight", "indicator", "spotlight", "lights"],
    gauges: ["tacho", "tachometer", "speedo", "speedometer", "instrument cluster", "gauge", "dash"],
    luggage: ["saddlebag", "saddle bag", "pannier", "pannier rack", "pannier set", "top box", "topbox", "tail bag", "tank bag", "luggage rack", "tour pack", "tourpak"],
    locks: ["disc lock", "chain lock", "motorbike lock", "motorcycle lock", "motorbike alarm"],
    performance: ["power commander", "pod filter", "air filter", "performance chip", "air intake"],
    "oils-filters": ["fork oil", "chain lube", "oil filter"],
    "stands-tools": ["motorbike ramp", "motorcycle ramp", "bike ramp", "tie down", "paddock stand", "bike stand", "motorbike stand", "motorcycle stand", "lift stand", "bike lift", "motorbike lift", "motorcycle lift", "wheel chock", "chain breaker", "loading ramp", "ramps", "tool kit", "tools"],
    "manuals-decals": ["graphics kit", "decal kit", "sticker kit", "workshop manual", "service manual", "owners manual", "repair manual"],
    other: ["motorbike part", "motorcycle part", "bike part", "dirt bike part", "motorbike cover", "motorcycle cover", "bike cover", "motorbike accessories", "motorcycle accessories", "parts"],
  },
  "motorbike-gear": {
    helmets: ["helmet", "motorbike helmet", "motorcycle helmet", "full face helmet", "open face helmet", "modular helmet", "flip up helmet", "motocross helmet", "mx helmet", "bike helmet"],
    jackets: ["jacket", "motorbike jacket", "motorcycle jacket", "bike jacket", "riding jacket", "leather jacket", "textile jacket", "mesh jacket", "motorcycle vest", "leather vest", "airbag vest"],
    pants: ["motorbike pants", "motorcycle pants", "riding pants", "leather pants", "motocross pants", "mx pants", "kevlar jeans", "riding jeans", "motorbike jeans", "motorcycle jeans", "draggin jeans", "jeans"],
    suits: ["leathers", "race leathers", "racing leathers", "leather suit", "race suit", "riding suit", "one piece suit", "1 piece suit", "two piece suit", "2 piece suit", "one piece leathers", "two piece leathers",
      "1 piece leathers", "2 piece leathers", "rain suit", "wet weather suit", "jacket and pants", "jacket and pant", "jacket pants"],
    gloves: ["glove", "motorbike glove", "motorcycle glove", "riding glove", "race glove"],
    boots: ["motorbike boots", "motorbike boot", "motorcycle boots", "motorcycle boot", "riding boots", "riding boot", "race boots", "adventure boots", "motocross boots", "mx boots", "dirt bike boots", "boots"],
    goggles: ["goggle", "mx goggle", "motocross goggle"],
    armour: ["body armour", "body armor", "chest protector", "back protector", "knee guard", "knee brace", "neck brace", "elbow guard", "kidney belt", "armour"],
    jerseys: ["jersey", "mx jersey", "motocross jersey"],
    kids: ["kids helmet", "youth helmet", "kids motorbike helmet", "kids mx helmet", "kids motocross helmet", "kids mx gear", "kids riding gear", "kids motorbike gear", "kids motorbike boots", "kids mx boots"],
    other: ["wet weather gear", "rain gear", "motorbike gear", "motorcycle gear", "riding gear", "mx gear", "motocross gear", "dirt bike gear", "motorbike clothing", "motorcycle clothing", "balaclava", "helmet intercom", "bluetooth intercom", "motorbike intercom",
      "motorcycle intercom", "helmet visor"],
  },
  "boat-parts": {
    outboards: ["outboard", "outboard motor", "outboard engine", "boat motor", "trolling motor", "bow mount motor", "motor", "engine"],
    engine: ["mercruiser", "volvo penta", "lower unit", "gearcase", "powerhead", "impeller", "sterndrive", "stern drive", "inboard engine", "inboard motor", "marine engine", "marine diesel", "marine motor", "boat engine", "alternator", "starter motor",
      "water pump", "carburettor", "carby", "ecu", "gearbox"],
    propellers: ["propeller", "boat prop", "outboard prop", "stainless prop", "stainless steel prop", "3 blade prop", "4 blade prop", "prop 3 blade", "prop 4 blade", "prop"],
    "fish-finders": ["fish finder", "fishfinder", "sounder", "depth sounder", "transducer"],
    navigation: ["chartplotter", "chart plotter", "marine gps", "marine radar", "radar dome", "autopilot", "boat compass", "marine compass", "gps"],
    radios: ["marine battery", "boat battery", "marine radio", "vhf radio", "vhf", "marine vhf", "marine stereo", "boat stereo", "marine speaker", "boat speaker", "radio", "stereo", "speaker"],
    anchors: ["anchor", "anchor chain", "anchor rope", "anchor kit", "sand anchor", "reef anchor", "mooring", "mooring line", "dock line", "boat rope", "marine rope", "dock rope"],
    fenders: ["boat fender", "mooring buoy", "buoy", "fender"],
    deck: ["cleat", "shackle", "rod holder", "bow roller", "bow rail", "boat ladder", "boarding ladder", "swim platform", "bait board", "deck hatch", "boat hatch", "duckboard"],
    winches: ["anchor winch", "windlass", "drum winch", "yacht winch", "sheet winch", "boat winch", "winch"],
    sails: ["mainsail", "main sail", "spinnaker", "genoa", "sail", "yacht mast"],
    "seats-covers": ["boat seat", "boat cover", "bimini", "bimini top", "boat canopy", "boat carpet", "marine carpet", "boat clears", "seat", "seat cover", "bucket seat", "carpet", "canopy", "windscreen", "windshield", "steering wheel"],
    lights: ["navigation light", "nav light", "underwater light", "boat light", "spotlight", "lights", "light bar"],
    "pumps-tanks": ["bilge pump", "bait tank", "live bait tank", "boat fuel tank", "tote tank", "deck wash", "fuel tank", "fuel pump", "tank"],
    safety: ["life jacket", "lifejacket", "life vest", "pfd", "inflatable life jacket", "epirb", "life raft", "liferaft"],
    "jet-ski": ["jet ski part", "jetski part", "jet ski cover", "jetski cover", "jet ski battery", "jet ski seat"],
    trailer: ["boat trailer winch", "boat trailer roller", "keel roller", "boat trailer part", "boat trailer wheel", "boat trailer guide", "boat trailer axle", "jockey wheel"],
    paint: ["antifoul", "anti foul", "antifouling", "anti fouling", "marine paint", "epoxy resin", "fibreglass resin", "gelcoat", "gel coat"],
    other: ["boat part", "marine part", "boat accessories", "marine accessories", "boat spares", "parts"],
  },
  cars: {
    "": ["motor car", "cars", "pt cruiser"],
    sedan: ["saloon"],
    hatch: ["liftback", "sportback"],
    wagon: ["estate"],
    suv: ["4wd", "4x4", "troopy", "troopie", "troop carrier", "troopcarrier", "76 series", "lc76", "vdj76", "78 series", "lc78", "vdj78", "80 series", "100 series", "105 series", "60 series", "40 series",
      "fj40", "bj40", "hj47", "hj60", "fj60", "fj62", "hj75", "lc200", "lc300", "jackaroo", "4runner", "hilux surf"],
    coupe: ["fastback"],
    convertible: ["roadster", "cabrio", "soft top", "drop top"],
    "people-mover": ["peoplemover", "people carrier", "mpv", "minivan", "mini van", "8 seater", "eight seater"],
    ute: ["79 series", "lc79", "vdj79", "hzj79", "tray ute", "flat tray ute", "pikup", "pik up"],
    van: ["kombi", "commercial van", "delivery van"],
  },
  "specialist-cars": {
    classic: ["classic holden", "classic ford", "monaro", "torana", "kingswood", "gt falcon", "falcon gt", "xy falcon", "xw falcon", "xa falcon", "xb falcon", "xm falcon", "xp falcon", "xk falcon", "eh holden", "ej holden", "ek holden",
      "fj holden", "fx holden", "fc holden", "fb holden", "hq holden", "hj holden", "hz holden", "hx holden", "hr holden", "hd holden", "hk holden", "hg holden", "ht holden", "holden hq", "holden eh", "holden fj", "holden hr", "holden hz",
      "holden hj", "holden ej", "premier hq", "mgb", "mg b", "mg midget", "chrysler valiant", "e type", "austin healey", "morris minor", "datsun 1600", "datsun 240z", "240z", "260z", "vw beetle", "volkswagen beetle", "charger e38", "valiant charger", "leyland p76", "p76"],
    muscle: ["muscle car"],
    "hot-rod": ["hot rod", "hotrod", "street rod", "streetrod", "rat rod", "lowrider"],
    race: ["race car", "racing car", "rally car", "drift car", "track car", "burnout car", "drag car", "speedway car", "sprintcar", "sprint car", "speedway", "race ute", "formula ford", "circuit car", "go kart", "gokart"],
    kit: ["kit car", "cobra replica", "beach buggy", "replica"],
    vintage: ["vintage car", "veteran car", "model t ford", "ford model t", "ford model a", "model a ford"],
  },
  motorbikes: {
    "": ["motor cycle", "trike", "motorised bike"],
    road: ["postie", "postie bike", "cafe racer", "naked bike", "touring bike", "sports tourer"],
    sport: ["superbike", "super bike", "super sport"],
    cruiser: ["chopper", "bobber", "bagger"],
    adventure: ["adventure motorbike", "adventure motorcycle", "dual sport"],
    dirt: ["pit bike", "farm bike", "ag bike", "trials bike", "mx bike", "motocross bike", "mini bike", "minibike", "pee wee", "peewee", "kids motorbike", "enduro bike"],
    scooter: ["motor scooter", "maxi scooter"],
    atv: ["quadbike", "4 wheeler", "four wheeler"],
    utv: ["sxs", "ssv", "side x side", "side by side buggy", "golf buggy", "golf cart", "off road buggy", "dune buggy"],
  },
  caravans: {
    "": ["hybrid caravan"],
    caravan: ["family caravan", "off road caravan", "bunk van", "tourer caravan"],
    camper: ["slide on camper", "slide on", "tray top camper", "teardrop", "teardrop camper", "teardrop trailer"],
    campervan: ["campavan", "kombi camper", "camper conversion"],
    "fifth-wheeler": ["fifth wheel caravan", "5th wheel caravan", "5th wheel"],
  },
  boats: {
    "": ["boat motor trailer", "boat motor and trailer", "boat trailer and motor", "boat trailer motor", "boat and trailer", "boat and motor", "trailer boat", "inflatable boat", "dinghy", "kayak", "canoe", "houseboat", "house boat", "punt", "barge", "motor boat", "row boat"],
    runabout: ["bow rider", "bowrider", "speed boat", "speedboat", "ski boat", "wake boat", "wakeboard boat"],
    tinny: ["aluminum boat", "ally boat", "alloy boat", "tinnies"],
    fishing: ["fishing boat", "plate boat"],
    cabin: ["cuddy cabin", "cuddy", "walkaround", "walk around", "flybridge", "motor yacht", "sports cruiser", "motor cruiser"],
    yacht: ["sail boat", "sailing boat", "sailing dinghy", "catamaran", "trimaran", "trailer sailer", "trailer sailor", "hobie cat"],
    "jet-ski": ["personal watercraft"],
  },
  trailers: {
    "": ["motorbike trailer", "motorcycle trailer", "bike trailer", "enclosed trailer", "food trailer", "cargo trailer"],
    box: ["cage trailer", "caged trailer", "tradie trailer", "tradesman trailer", "tradesmans trailer", "garden trailer", "luggage trailer", "utility trailer", "domestic trailer"],
    car: ["car dolly", "tow dolly", "enclosed car trailer", "race car trailer", "car hauler", "car float"],
    plant: ["low loader", "plant float", "machinery float", "excavator trailer", "bobcat trailer", "digger trailer", "mower trailer"],
    tipping: ["tip trailer", "tipper dog", "dog trailer", "hydraulic trailer"],
    "flat-top": ["flat bed trailer", "flatbed trailer", "flat deck trailer", "drop deck", "drop deck trailer", "skel trailer", "skeletal trailer"],
    semi: ["curtainsider trailer", "tautliner trailer", "road train trailer", "a trailer and b trailer"],
    boat: ["jet ski trailer", "jetski trailer", "yacht trailer", "tinny trailer"],
  },
  trucks: {
    "": ["fire truck", "food truck", "army truck", "fuso", "canter", "louisville"],
    light: ["dyna", "toyoace"],
    tanker: ["water cart"],
    crane: ["cherry picker", "bucket truck"],
  },
  buses: {
    minibus: ["rosa", "civilian", "commuter bus", "mini coach"],
    bus: ["double decker", "double decker bus", "city bus", "party bus"],
    coach: ["tour bus", "tour coach"],
  },
  "horse-floats": {
    "": ["angle load", "straight load"],
    "one-horse": ["1 horse", "one horse", "single horse"],
    "two-horse": ["2 horse", "two horse", "double horse"],
    "three-plus": ["3 horse", "three horse", "4 horse", "four horse", "5 horse", "6 horse"],
    gooseneck: ["gooseneck horse float", "horse gooseneck", "gooseneck horse"],
  },
  aircraft: {
    aeroplane: ["light aircraft", "biplane", "jabiru aircraft", "jabiru j160", "jabiru j170", "jabiru j230"],
    helicopter: ["robinson r22", "robinson r44", "r22 beta", "bell 206", "jetranger", "gyrocopter"],
    glider: ["sailplane", "hang glider", "paraglider"],
    microlight: ["ultralight", "ultralight trike", "microlight trike", "paramotor", "weight shift"],
  },
};
/** Parts that are as often said of the whole vehicle ("4 door", "HiLux tray", "GPS"): they're only what's for sale when
 *  the title starts or ends with them. */
export const TITLE_WEAK = ["engine", "motor", "transmission", "diff", "axle", "door", "tray", "window", "panel", "hard top", "badge", "lights", "seat", "dash", "console", "carpet", "air bag", "airbag", "gauge", "suspension",
  "racks", "brakes", "springs", "sensor", "battery", "batteries", "stereo", "radio", "cd player", "dvd player", "touch screen", "touchscreen", "android auto", "carplay", "apple carplay", "gps", "sat nav", "satnav", "aerial",
  "antenna", "reversing camera", "reverse camera", "dash cam", "dashcam", "uhf", "shock", "swag", "tools", "fridge", "chain", "lever", "grips", "frame", "tank", "fork", "cowl", "vhf", "sounder", "anchor", "sail", "mooring", "prop"];
/** A boat's motor: what's for sale only when the title names no boat ("Yamaha F90 outboard" is a boat part, "Stacer 429
 *  with a 40hp outboard" and "tinny 15hp outboard" are boats). */
export const TITLE_MOTORS = ["outboard", "outboard motor", "outboard engine", "trolling motor", "bow mount motor"];
/** Words that are what's for sale only when the title names nothing else (an XR6 Turbo is a car). */
export const TITLE_FAINT = ["turbo", "replica", "4wd", "4x4"];
/** What people add to a vehicle and then list with it: several in one title are a vehicle's, not parts for one. */
export const TITLE_EXTRAS = ["bull bar", "bullbar", "nudge bar", "canopy", "canopies", "snorkel", "side step", "rock slider", "tonneau", "tonneau cover", "hard lid", "roller cover", "sports bar", "tub liner", "tow bar", "towbar", "roof rack",
  "roof rail", "roof platform", "winch", "awning", "annexe", "light bar", "lightbar", "driving light", "spotlight", "spotties", "lift kit", "suspension", "drawer system", "drawers", "alloys", "alloy wheel", "mags", "uhf", "uhf radio", "dual battery system",
  "solar panel", "roof top tent", "rooftop tent", "body kit", "coilover", "exhaust", "spoiler", "extractor", "brake controller", "long range tank", "weather shield", "bonnet protector", "seat cover", "floor mat", "reversing camera",
  "reverse camera", "dash cam", "gps", "sat nav", "fridge", "sounder", "fish finder", "fishfinder", "bimini", "bait tank", "live bait tank", "marine radio", "vhf", "anchor winch", "bilge pump", "trolling motor", "pannier", "top box",
  "crash bar", "heated grip", "handguard", "hand guard", "bark buster", "barkbuster", "quickshifter", "frame slider", "rearset", "sissy bar", "saddlebag"];
/** Which kind of part one is in another category, when its own words don't say: a car's part for a motorbike or a boat,
 *  and a motorbike's part for a car or truck. */
export const TITLE_PART_KINDS: Record<string, Record<string, Record<string, string>>> = {
  "motorbike-parts": { "car-parts": { "wheels-tyres": "wheels-tyres", engine: "engine", exterior: "fairings", lighting: "lights", performance: "performance", accessories: "other", tools: "stands-tools" } },
  "boat-parts": { "car-parts": { "wheels-tyres": "trailer", engine: "engine", lighting: "lights", interior: "seats-covers", performance: "engine", towing: "trailer" } },
  "car-parts": {
    "motorbike-parts": { "wheels-tyres": "wheels-tyres", engine: "engine", "clutch-gearbox": "engine", chains: "engine", exhausts: "performance", fairings: "exterior", handlebars: "interior", mirrors: "exterior", seats: "interior",
      suspension: "performance", "fuel-cooling": "engine", lights: "lighting", gauges: "interior", luggage: "accessories", locks: "accessories", performance: "performance", "stands-tools": "tools" },
    "boat-parts": { outboards: "engine", engine: "engine", winches: "accessories", lights: "lighting", "seats-covers": "interior", navigation: "accessories", radios: "accessories", trailer: "towing", "pumps-tanks": "accessories" },
  },
};
/** The words for a truck's body (its kind) that are a ute's, or a part, on anything else. */
export const TITLE_TRUCK_KINDS: Record<string, string> = { "cab chassis": "cab-chassis", tray: "tray", "tray back": "tray", trayback: "tray", "alloy tray": "tray", "steel tray": "tray", fridge: "refrigerated" };
/** Words the search reader files under a category that only describe something else in a title ("farm ute", "marine radio"). */
export const TITLE_DESCRIBES = ["machinery", "machine", "plant", "earthmoving", "earth moving", "farm", "marine"];
/** Kinds that are only what's for sale when the title names nothing else ("Yamaha VX Cruiser jet ski"). */
export const TITLE_LOOSE = ["cruiser"];
/** A boat on their own, but a car's part when the title names a car ("VE Commodore centre console"). */
export const TITLE_CONSOLES = ["centre console", "center console"];
/** What a vehicle has, never what's for sale. */
export const TITLE_FEATURES = ["tandem axle", "single axle", "dual axle", "tri axle", "triaxle", "bogie axle", "lazy axle", "electric brake", "override brake", "hydraulic brake", "air brake", "abs brake", "electric window", "power window",
  "power steering", "air con", "aircon", "air conditioning", "air conditioner", "cruise control", "leather interior", "leather trim", "heated seat", "turbo diesel", "diesel turbo", "turbo petrol", "twin turbo", "bi turbo", "biturbo",
  "turbo charged", "front wheel drive", "rear wheel drive", "dual rear wheel", "dual wheel", "sun roof", "sunroof", "panoramic roof", "tow pack", "tow package", "towing package", "sports pack", "matching numbers", "numbers matching",
  "island bed", "wheel base", "wheelbase", "off road", "spare tyre", "two tone", "no trailer"];
/** What people say about a whole vehicle, never about a part of one. */
export const TITLE_WHOLE = ["low kms", "low km", "low ks", "low kilometres", "genuine kms", "genuine km", "one owner", "1 owner", "two owners", "2 owners", "log book", "logbook", "books", "service history", "service book", "rwc", "roadworthy", "road worthy",
  "safety certificate", "rego", "reg", "drives well", "drives great", "runs well", "runs great", "daily driver", "first car", "family car", "work ute", "work van", "deceased estate"];
/** A car that's been written off, wrecked or taken apart, by its kind in Wrecked cars; "damaged" ones may still be cars. */
export const TITLE_WRECK: Record<string, string[]> = {
  parts: ["wrecking", "for wrecking", "for parts", "for spares", "parts car", "parts only", "parting out"],
  statutory: ["statutory write off", "statutory writeoff", "statutory"],
  repairable: ["repairable write off", "repairable writeoff", "repairable", "economic write off", "insurance write off", "write off", "writeoff", "written off", "salvage", "wrecked", "wrecked car", "wreck", "smashed", "accident damaged"],
  damaged: ["damaged", "hail damage", "hail damaged", "front damage", "rear damage", "blown motor", "blown engine", "blown head gasket", "no motor", "no engine", "no gearbox", "not running", "non runner", "doesnt run", "does not run", "needs engine", "needs motor", "needs gearbox",
    "seized engine", "seized motor", "project car", "unfinished project"],
};
/** Things people might list that no category here takes. */
export const TITLE_ELSEWHERE = ["diecast", "die cast", "scale model", "model car", "model truck", "toy car", "toy truck", "toys", "hot wheels", "matchbox", "slot car", "remote control", "rc car", "lego", "mountain bike", "push bike", "pushbike", "road bicycle",
  "bicycle", "bmx", "bmx bike", "e bike", "ebike", "electric bike", "exercise bike", "balance bike", "spin bike", "mobility scooter", "electric scooter", "e scooter", "escooter", "kick scooter", "lawn mower", "lawnmower", "push mower", "chainsaw",
  "chain saw", "generator", "whipper snipper", "line trimmer", "brush cutter", "guitar", "piano", "golf clubs", "golf bag", "golf balls", "drone",
  "horse riding", "work boots", "ski boots", "football boots", "footy boots", "hiking boots", "ugg boots", "gumboots", "cowboy boots", "welding helmet", "ski helmet", "cricket helmet", "boxing gloves", "ski jacket", "puffer jacket",
  "denim jacket", "ski pants", "track pants", "football jersey", "footy jersey", "rugby jersey"];
/** Makes the search menus don't list, by the category they sell in (their own spelling). */
export const TITLE_MAKES: Partial<Record<CategoryKey, string[]>> = {
  cars: ["Abarth", "Aston Martin", "Bentley", "Cadillac", "Chery", "Citroen", "Cupra", "Daewoo", "Datsun", "Deepal", "Dodge", "Ferrari", "FPV", "Geely", "HSV", "Hummer", "Infiniti", "Jaecoo", "Jaguar", "Lamborghini", "Lancia", "Leapmotor",
    "Maserati", "McLaren", "Omoda", "Opel", "Polestar", "Proton", "Rolls Royce", "Rover", "Saab", "Xpeng", "Zeekr"],
  "specialist-cars": ["Austin", "Buick", "Hillman", "Humber", "Morris", "Oldsmobile", "Packard", "Plymouth", "Pontiac", "Studebaker", "Sunbeam", "Valiant", "Vauxhall", "DeLorean", "Wolseley"],
  motorbikes: ["Arctic Cat", "Benelli", "Bimota", "BSA", "Buell", "Gas Gas", "GasGas", "Husaberg", "Hyosung", "Kymco", "Moto Guzzi", "MV Agusta", "Sherco", "Surron", "Talaria", "Thumpstar", "Ural", "Zontes", "Braaap", "Atomik"],
  caravans: ["Adria", "Blue Tongue", "Cub Camper", "Elddis", "Evernew", "Goldstream", "Kedron", "Kimberley Kamper", "Kokoda", "Millard", "On The Move", "Paramount", "Roadstar", "Royal Flair", "Trakmaster", "Trakka", "Viscount", "Avida", "Austrack"],
  // (outboards' makers, in their own category: a boat with one is still a boat)
  "boat-parts": ["Evinrude", "Tohatsu", "Mercury", "Mariner", "Johnson", "Minn Kota", "MinnKota", "Parsun", "Hidea", "Torqeedo"],
  boats: ["Ally Craft", "Bertram", "Bluefin", "Boston Whaler", "Brooker", "Chaparral", "Edencraft", "Formosa", "Four Winns", "Glastron", "Haines Signature", "Hobie", "Makocraft", "MasterCraft", "Maxum", "Moomba", "Nautique",
    "Northbank", "Polycraft", "Sea Jay", "Sea Ray", "Stabicraft", "Stessco", "Surtees", "Trailcraft", "Yellowfin"],
  trucks: ["Bedford", "Foton", "JAC", "Sitrak", "Nissan Diesel"],
  trailers: ["Fruehauf", "Haulmark", "Tieman"],
  buses: ["BCI", "Bustech", "Denning", "Higer", "Yutong", "King Long"],
  aircraft: ["Beechcraft", "Cessna", "Cirrus", "Mooney", "Piper", "Tecnam", "Foxbat"],
};
/** Models that are everyday words, so the search reader wants their make; a title that says one means this. */
export const TITLE_MODELS: [string, string, string][] = [["ranger", "Ford", "Ranger"], ["defender", "Land Rover", "Defender"], ["liberty", "Subaru", "Liberty"]];

/** The kind each model usually is, by make (a model that comes as several isn't here: the title or the seller says). */
export const MODEL_KINDS: Record<string, Record<string, string[]>> = {
  Toyota: { suv: ["RAV4", "Kluger", "C-HR", "Yaris Cross", "Corolla Cross", "LandCruiser", "LandCruiser Prado", "Fortuner", "FJ Cruiser"], hatch: ["Yaris", "Prius"], sedan: ["Camry", "Aurion"], coupe: ["86", "Supra"],
    "people-mover": ["Tarago"], ute: ["HiLux"], van: ["HiAce"], minibus: ["Coaster"] },
  Ford: { suv: ["Territory", "Escape", "Kuga", "Puma", "Endura", "Everest"], hatch: ["Fiesta"], coupe: ["Mustang"], ute: ["Ranger", "Falcon Ute", "F-150"], van: ["Transit", "Transit Custom"] },
  Mazda: { suv: ["CX-3", "CX-30", "CX-5", "CX-8", "CX-9", "CX-60"], hatch: ["Mazda2"], convertible: ["MX-5"], ute: ["BT-50"] },
  Hyundai: { suv: ["Tucson", "Santa Fe", "Kona", "Venue", "Ioniq 5", "Palisade"], hatch: ["i30", "i20", "Getz"], sedan: ["Elantra", "Sonata"], van: ["iLoad"], "people-mover": ["Staria"] },
  Mitsubishi: { suv: ["Outlander", "ASX", "Eclipse Cross", "Pajero", "Pajero Sport", "Challenger"], hatch: ["Mirage"], ute: ["Triton"], van: ["Express"] },
  Holden: { suv: ["Captiva", "Trax", "Equinox", "Acadia", "Trailblazer"], hatch: ["Barina", "Astra"], sedan: ["Calais", "Statesman", "Caprice"], ute: ["Colorado", "Rodeo", "Commodore Ute"] },
  Nissan: { suv: ["X-Trail", "Qashqai", "Juke", "Murano", "Dualis", "Patrol", "Pathfinder"], hatch: ["Micra", "Leaf", "Tiida"], coupe: ["370Z"], sedan: ["Maxima"], ute: ["Navara"], van: ["Urvan", "NV200"] },
  Kia: { suv: ["Sportage", "Sorento", "Seltos", "Stonic", "EV6", "Niro"], hatch: ["Rio", "Picanto"], sedan: ["Stinger"], "people-mover": ["Carnival"] },
  Volkswagen: { suv: ["Tiguan", "T-Roc", "Touareg"], hatch: ["Golf", "Polo"], sedan: ["Jetta"], ute: ["Amarok"], van: ["Transporter", "Crafter", "Caddy"], "people-mover": ["Multivan"] },
  Isuzu: { ute: ["D-Max"], suv: ["MU-X"] },
  Subaru: { suv: ["Forester", "Outback", "XV", "Crosstrek"], coupe: ["BRZ"] },
  Honda: { suv: ["CR-V", "HR-V"], hatch: ["Jazz"], sedan: ["Accord", "City"], coupe: ["CR-Z"], "people-mover": ["Odyssey"], sport: ["CBR500R"], road: ["CB650R", "NC750X", "CT125"], dirt: ["CRF250L", "CRF300L", "CRF450R", "CRF110F", "XR150L"],
    adventure: ["Africa Twin"], scooter: ["PCX150"], cruiser: ["Rebel 500", "Gold Wing"], atv: ["TRX420"] },
  Suzuki: { suv: ["Vitara", "Jimny", "Grand Vitara", "S-Cross"], hatch: ["Swift", "Baleno", "Ignis", "Alto"], adventure: ["V-Strom 650", "DR650"], sport: ["GSX-R750", "Hayabusa"], road: ["GSX-S750"], dirt: ["RM-Z250", "DR-Z400"],
    cruiser: ["Boulevard"], scooter: ["Burgman"], atv: ["LT-Z400"] },
  "Mercedes-Benz": { suv: ["GLA", "GLC", "GLE", "ML"], hatch: ["A-Class", "B-Class"], sedan: ["S-Class"], ute: ["X-Class"], van: ["Sprinter", "Vito"], "people-mover": ["Valente"], minibus: ["Sprinter Bus"] },
  BMW: { suv: ["X1", "X3", "X5", "X6"], hatch: ["1 Series", "i3"], convertible: ["Z4"], adventure: ["R 1250 GS", "F 850 GS"], sport: ["S 1000 RR"], road: ["G 310 R", "R nineT", "F 900 R"] },
  Audi: { suv: ["Q2", "Q3", "Q5", "Q7"], hatch: ["A1"] },
  Tesla: { sedan: ["Model 3", "Model S"], suv: ["Model Y", "Model X"] },
  BYD: { suv: ["Atto 3", "Sealion 6"], hatch: ["Dolphin"], sedan: ["Seal"], ute: ["Shark 6"] },
  MG: { hatch: ["MG3", "MG4"], suv: ["ZS", "HS"] },
  GWM: { suv: ["Haval H6", "Haval Jolion", "Tank 300"], ute: ["Cannon", "Ute"] },
  LDV: { ute: ["T60", "T60 Max"], van: ["Deliver 9", "Deliver 7"] },
  Jeep: { suv: ["Compass", "Renegade", "Cherokee", "Wrangler", "Grand Cherokee"], ute: ["Gladiator"] },
  "Land Rover": { suv: ["Range Rover", "Range Rover Sport", "Range Rover Evoque", "Discovery Sport", "Freelander", "Defender", "Discovery"] },
  Lexus: { suv: ["RX", "NX", "UX", "LX"], sedan: ["IS", "ES", "GS"] },
  Volvo: { suv: ["XC40", "XC60", "XC90"], sedan: ["S60"], wagon: ["V60"], bus: ["B12R"] },
  Porsche: { suv: ["Cayenne", "Macan"], coupe: ["911", "Cayman"], convertible: ["Boxster"], sedan: ["Panamera"] },
  Peugeot: { suv: ["2008", "3008", "5008"], hatch: ["208", "308"], van: ["Partner", "Expert", "Boxer"] },
  Renault: { suv: ["Koleos", "Captur"], hatch: ["Clio", "Megane"], van: ["Trafic", "Master", "Kangoo"] },
  Skoda: { suv: ["Kodiaq", "Karoq"], hatch: ["Fabia"] },
  Mini: { hatch: ["Cooper"], suv: ["Countryman"], wagon: ["Clubman"] },
  Fiat: { hatch: ["500", "Punto"], van: ["Ducato", "Doblo"] },
  "Alfa Romeo": { sedan: ["Giulia"], hatch: ["Giulietta", "MiTo"], suv: ["Stelvio"] },
  Chrysler: { sedan: ["300"] },
  SsangYong: { suv: ["Rexton", "Korando", "Tivoli"], ute: ["Musso"] },
  Chevrolet: { coupe: ["Camaro", "Corvette"], ute: ["Silverado"] },
  RAM: { ute: ["1500", "2500"] },
  Daihatsu: { hatch: ["Sirion", "Charade"], suv: ["Terios"] },
  "Mitsubishi Fuso": { minibus: ["Rosa"] },
  Iveco: { minibus: ["Daily Bus"] },
  Yamaha: { road: ["MT-07", "MT-09", "MT-03", "Tracer 9"], sport: ["YZF-R3", "YZF-R1"], dirt: ["WR250F", "YZ250F", "YZ450F", "TT-R125", "TT-R230", "XT250"], adventure: ["Ténéré 700"], cruiser: ["XV250"], scooter: ["NMAX"], atv: ["Grizzly 700"],
    utv: ["YXZ1000R"], "jet-ski": ["WaveRunner VX", "WaveRunner FX", "WaveRunner EX"] },
  Kawasaki: { sport: ["Ninja 400", "Ninja 650"], road: ["Z650", "Z900"], dirt: ["KLX300", "KLX230", "KX250", "KX450"], adventure: ["Versys 650"], cruiser: ["Vulcan S"], atv: ["Brute Force 750"], "jet-ski": ["Ultra 310", "STX 160"] },
  KTM: { road: ["390 Duke", "790 Duke", "690 SMC R"], adventure: ["890 Adventure", "1290 Super Adventure"], dirt: ["300 EXC", "250 SX-F", "450 SX-F"] },
  "Harley-Davidson": { cruiser: ["Street Glide", "Road Glide", "Fat Boy", "Sportster", "Road King", "Softail", "Street Bob", "Iron 883"] },
  Ducati: { road: ["Monster", "Scrambler"], sport: ["Panigale V4"], adventure: ["Multistrada"], cruiser: ["Diavel"] },
  Triumph: { road: ["Bonneville", "Street Triple", "Speed Twin", "Trident 660"], adventure: ["Tiger 900"] },
  "Royal Enfield": { road: ["Classic 350", "Interceptor 650"], adventure: ["Himalayan"], cruiser: ["Meteor 350"] },
  Husqvarna: { dirt: ["TE 300", "FE 350"], road: ["Svartpilen 401", "Vitpilen 401"] },
  Aprilia: { sport: ["RS 660"], road: ["Tuono"] },
  Indian: { cruiser: ["Scout", "Chief"] },
  Vespa: { scooter: ["Primavera", "GTS 300", "Sprint"] },
  Piaggio: { scooter: ["Medley", "Liberty"] },
  Polaris: { atv: ["Sportsman 570"], utv: ["RZR", "Ranger"] },
  "Can-Am": { atv: ["Outlander"], utv: ["Maverick", "Defender"] },
  CFMoto: { atv: ["CForce 600"], utv: ["ZForce"], road: ["450NK", "700CL-X"] },
  Jayco: { camper: ["Swan"], caravan: ["Starcraft", "Journey", "Silverline", "Conquest", "Crosstrak"] },
  "Sea-Doo": { "jet-ski": ["Spark", "GTI", "GTX", "RXT"] },
  Riviera: { cabin: ["3600", "4000"] },
};

// ---------------------------------------------------------------------------
// Reading a title
// ---------------------------------------------------------------------------

/** What a word or phrase in a title is. */
interface Say {
  what: "noun" | "vehicle" | "make" | "wreck" | "whole" | "gear" | "fuel" | "elsewhere" | "feature" | "other";
  cat?: string; kind?: string; make?: string;
  /** the words as listed, for the lists of weak and faint ones */
  words?: string;
}
interface TitlePhrase { words: string[]; say: Say; plural: boolean }
interface Hit { i: number; len: number; say: Say }
interface Segment { tokens: string[]; hits: Hit[]; used: boolean[] }

const PARTS = new Set<string>(PARTS_CATEGORIES);
/** The categories a part is fitted from: which of them it goes in is what it's for (gear and stereos are only what they are). */
const FITTED = ["car-parts", "motorbike-parts", "boat-parts"];
const CARS = new Set(["cars", "specialist-cars", "wrecked-cars"]);

let TITLE_PHRASES: TitlePhrase[] | null = null;
/** Everything a title is read with, longest first: the lists above, then the search reader's words. */
function titlePhrases(): TitlePhrase[] {
  if (TITLE_PHRASES) return TITLE_PHRASES;
  const list: TitlePhrase[] = [];
  const add = (text: string, say: Say) => { const words = norm(text).split(" ").filter(Boolean); if (words.length) list.push({ words, say: { ...say, words: words.join(" ") }, plural: true }); };
  TITLE_ELSEWHERE.forEach((w) => add(w, { what: "elsewhere" }));
  TITLE_FEATURES.forEach((w) => add(w, { what: "feature" }));
  TITLE_WHOLE.forEach((w) => add(w, { what: "whole" }));
  Object.entries(TITLE_WRECK).forEach(([kind, words]) => words.forEach((w) => add(w, { what: "wreck", kind })));
  Object.entries(TITLE_WORDS).forEach(([cat, kinds]) => Object.entries(kinds!).forEach(([kind, words]) => words.forEach((w) => add(w, { what: "noun", cat, kind }))));
  Object.entries(TITLE_MAKES).forEach(([cat, makes]) => makes!.forEach((m) => add(m, { what: "make", cat, make: m })));
  for (const p of readerPhrases()) {
    const a = p.act;
    const say: Say = a._make ? { what: "vehicle", make: a._model ? "" : a._make }
      : a.cat && !a.lams ? { what: "noun", cat: a.cat, kind: a.type ?? "" }
      : a.rego || a.runs ? { what: "whole" }
      : a.trans ? { what: "gear" }
      : a.fuel ? { what: "fuel" } : { what: "other" };
    list.push({ words: p.words, say: { ...say, words: p.words.join(" ") }, plural: false });
  }
  // longest first; the lists above come before the reader's own of the same length
  list.sort((a, b) => b.words.length - a.words.length);
  TITLE_PHRASES = list;
  return list;
}

const says = (token: string, p: TitlePhrase, j: number) =>
  token === p.words[j] || (p.plural && j === p.words.length - 1 && token === `${p.words[j]}s`);

/** One part of a title: its words, and what they say. */
function segment(text: string): Segment {
  const tokens = norm(text).split(" ").filter(Boolean);
  const used = new Array<boolean>(tokens.length).fill(false);
  const hits: Hit[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const p = titlePhrases().find((x) => i + x.words.length <= tokens.length && x.words.every((_, j) => says(tokens[i + j], x, j)));
    if (!p) continue;
    // "4 door" and "7 seats" describe a vehicle; a door or a seat on its own is a part
    if (i > 0 && p.words.length === 1 && TITLE_RX.count.test(tokens[i - 1]) && TITLE_RX.counted.test(tokens[i])) { used[i] = true; continue; }
    hits.push({ i, len: p.words.length, say: p.say });
    for (let j = 0; j < p.words.length; j++) used[i + j] = true;
  }
  return { tokens, hits, used };
}

/** Each part's kind by its words, in the categories a part is fitted from. */
let PART_WORDS: Record<string, Map<string, string>> | null = null;
function partWords(cat: string): Map<string, string> {
  PART_WORDS ??= Object.fromEntries(FITTED.map((c) => [c, new Map(Object.entries(TITLE_WORDS[c as CategoryKey] ?? {}).flatMap(([kind, words]) => words.map((w): [string, string] => [norm(w).trim(), kind])))]));
  return PART_WORDS[cat];
}

const naming = (h: Hit) => h.say.what === "noun" || h.say.what === "elsewhere" || h.say.what === "vehicle" || h.say.what === "make";
const isPart = (h: Hit) => h.say.what === "noun" && PARTS.has(h.say.cat!);

/** The make and model a title names, and the category that model (or make) sells in. */
interface Vehicle { make: string; model: string; cats: string[]; kind: string }

function vehicleOf(words: string[], hits: Hit[]): Vehicle | null {
  // short names that need their make said: a "GS" is a BMW's but not only, and "wheels x5" is five of them
  const tokens = words.filter((t) => !(TITLE_RX.short.test(t) && !words.includes("bmw") && !words.includes("yamaha")));
  const text = ` ${tokens.join(" ")} `;
  // (without its years: "D-Max 2021" is a D-Max, not a price of at most 2021)
  const f = parseQuery(tokens.filter((t) => !TITLE_RX.year.test(t)).join(" ")).f;
  let make = f.make ?? "", model = f.model ?? "";
  if (!make) {
    const m = TITLE_MODELS.find(([w]) => tokens.includes(w));
    if (m) { make = m[1]; model = m[2]; }
  }
  // a make the search menus don't list, unless one they do is named too ("Dodge Challenger" isn't a Mitsubishi); a boat's
  // before its outboard's
  const owns = hits.filter((h) => h.say.what === "make"), own = owns.find((h) => h.say.cat !== "boat-parts") ?? owns[0];
  if (own && !hits.some((h) => h.say.what === "vehicle" && h.say.make && h.say.make === make))
    return { make: own.say.make!, model: "", cats: [own.say.cat!], kind: { "specialist-cars": "classic", aircraft: "aeroplane", "boat-parts": "outboards" }[own.say.cat!] ?? "" };
  if (!make) return null;
  // a model that reads like a year, straight after its make ("Peugeot 2008")
  const next = tokens[tokens.indexOf(norm(make)) + 1] ?? "";
  if (!model && TITLE_RX.year.test(next) && Object.values(MAKES[make] ?? {}).flat().includes(next)) model = next;
  const market = (c: string) => (c === "utes" || c === "vans" ? "cars" : c);
  const kind = Object.entries(MODEL_KINDS[make] ?? {}).find(([, models]) => models.includes(model))?.[0] ?? "";
  const known = model ? categoryOf(make, model) : null;
  if (known) return { make, model, cats: [market(known)], kind };
  // a make on its own: what it mostly sells, or what its code says ("CBR600RR", "NPR 45-155")
  const sells = [...new Set(Object.keys(MAKES[make] ?? {}).map(market))].filter((c, i) => i === 0 || (c !== "buses" && c !== "machinery"));
  const coded = (TITLE_CODES[make] ?? []).find(([re]) => re.test(text));
  // (an outboard named with the boat it's on is the boat: "Yamaha 60hp Stacer 449")
  const hull = coded?.[1] === "boat-parts" ? hits.find((h) => h.say.what === "vehicle" && h.say.make && Object.keys(MAKES[h.say.make] ?? {}).join() === "boats") : undefined;
  if (hull) return { make: hull.say.make!, model: "", cats: ["boats"], kind: "" };
  if (coded) return { make, model: "", cats: [coded[1]], kind: coded[2] ?? "" };
  // an engine size in cc is a motorbike's before it's a car's; a make's second category is only offered when it's
  // motorbikes, or when the title says nothing but the make so far
  if (TITLE_RX.cc.test(text)) sells.sort((a, b) => Number(b === "motorbikes") - Number(a === "motorbikes"));
  const alone = tokens.filter((t) => !TITLE_RX.quiet.test(t)).join(" ") === norm(make);
  const both = alone || sells.indexOf("motorbikes") > 0 || TITLE_RX.cc.test(text);
  return { make, model: "", cats: sells.slice(0, both ? 2 : 1), kind: "" };
}

/** The kind of car a title says: a body the model never comes in ("Kluger wagon", "X6 coupe") doesn't change what it is. */
function carKind(said: string, usual: string): string {
  if (!said) return usual;
  if (["suv", "ute", "van"].includes(usual) && ["wagon", "coupe", "hatch", "people-mover", "sedan"].includes(said)) return usual;
  return usual === "suv" && said === "convertible" ? usual : said;
}

/**
 * What a listing's title says: the categories it could go in, the likeliest first (none when it doesn't say, or says
 * something nobody can list here), and its year, make and model. The year is this one, Brisbane's, unless it's given.
 */
export function readTitle(title: string, thisYear = Number(new Date().toLocaleDateString("en-AU", { year: "numeric", timeZone: "Australia/Brisbane" }))): TitleReading {
  const none: TitleReading = { ideas: [], year: "", make: "", model: "" };
  const text = ` ${String(title || "").slice(0, TITLE_LIMITS.chars).toLowerCase().replace(TITLE_RX.withs, " with ").replace(TITLE_RX.joins, " and ").replace(TITLE_RX.sale, " ").replace(/\s+/g, " ").trim()} `;
  if (!text.trim()) return none;
  const [first, ...extras] = text.split(TITLE_RX.comes);
  const cut = (t: string) => t.split(TITLE_RX.parts).map(segment).filter((s) => s.tokens.length > 0);
  let segments = cut(first);
  let rest = extras.flatMap(cut);
  // a title that opens with "with …": everything in it counts
  if (!segments.some((s) => s.hits.some(naming))) { segments = [...segments, ...rest]; rest = []; }
  const all = [...segments, ...rest];
  const whole = ` ${all.map((s) => s.tokens.join(" ")).join(" ")} `;

  // the make and model: what the title names once its parts, features and the rest are taken out of it
  const bare = (ss: Segment[]) => ss.flatMap((s) => s.tokens.filter((_, i) => !s.hits.some((h) => i >= h.i && i < h.i + h.len && (isPart(h) || h.say.what === "feature" || h.say.what === "whole" || h.say.what === "elsewhere"))));
  const vehicle = vehicleOf(bare(segments), segments.flatMap((s) => s.hits)) ?? vehicleOf(bare(all), all.flatMap((s) => s.hits));
  const tokens = all.flatMap((s) => s.tokens);
  const year = tokens.find((t) => TITLE_RX.year.test(t) && Number(t) <= thisYear + 1 && t !== vehicle?.model) ?? "";
  // a model's number is only its own when the title says it ("BMW 1200 GS" isn't an R 1250 GS)
  const number = vehicle?.model.match(/\d+/)?.[0];
  const model = vehicle && !(number && vehicle.make !== "Toyota" && !whole.includes(number)) ? vehicle.model : "";

  const ideas: CategoryIdea[] = [];
  for (const x of categoriesOf(segments, rest, vehicle, year, whole, thisYear)) {
    if (!MARKET_CATEGORIES.includes(x.category) || ideas.some((k) => k.category === x.category)) continue;
    ideas.push({ category: x.category, kind: CAT[x.category].kinds.some(([k]) => k === x.kind) ? x.kind : "" });
  }
  ideas.length = Math.min(ideas.length, TITLE_LIMITS.ideas);
  const theirs = vehicle && ideas.length > 0 && belongs(vehicle, ideas, all.flatMap((s) => s.hits));
  if (!ideas.length || !OWN_BRAND.includes(ideas[0].category)) return { ideas, year, make: theirs ? vehicle.make : "", model: theirs ? model : "" };
  // gear, stereos and boat parts have a brand of their own ("Shoei NXR2 helmet", "Lowrance Hook fish finder"), said before
  // what it suits ("Solas propeller to suit Yamaha"); a make can be the brand too ("Honda jacket")
  const fits = tokens.findIndex((t, i) => i > 0 && (TITLE_RX.suits.test(t) || TITLE_RX.goes.test(t)));
  const said = fits > 0 ? tokens.slice(0, fits) : tokens;
  const make = brandIn(PART_BRANDS[ideas[0].category]!, said) || (theirs && (fits < 0 || parseQuery(said.join(" ")).f.make === vehicle.make) ? vehicle.make : "");
  return { ideas, year, make, model: theirs && fits < 0 && make === vehicle.make ? model : "" };
}

/** The first of these brands a title names, as we write it ("" when it names none). */
function brandIn(brands: readonly string[], tokens: string[]): string {
  const at = (b: string) => { const w = norm(b).split(" ").filter(Boolean); return tokens.findIndex((_, i) => w.every((x, j) => tokens[i + j] === x)); };
  return brands.map((b) => ({ b, i: at(b) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0]?.b ?? "";
}

/** Whether the make and model are the listing's own: "Golf Savannah caravan" isn't a Volkswagen, and "Lotus Clubman" isn't a Mini. */
function belongs(vehicle: Vehicle, ideas: CategoryIdea[], hits: Hit[]): boolean {
  const top = ideas[0];
  if (PARTS.has(top.category) && vehicle.cats.every((c) => c === "machinery")) return false;
  // a boat isn't its outboard's make
  if (vehicle.cats[0] === "boat-parts" && top.category !== "boat-parts") return false;
  const named = hits.filter((h) => (h.say.what === "vehicle" || h.say.what === "make") && h.say.make).map((h) => h.say.make!);
  if (named.length) return named.includes(vehicle.make);
  if (PARTS.has(top.category) || CARS.has(top.category)) return true;
  return vehicle.cats.includes(top.category) || top.category === "buses" || ["motorhome", "campervan", "horse-truck"].includes(top.kind);
}

const idea = (category: string, kind = ""): CategoryIdea => ({ category: category as CategoryKey, kind });

function categoriesOf(segments: Segment[], rest: Segment[], vehicle: Vehicle | null, year: string, whole: string, thisYear: number): CategoryIdea[] {
  const everything = [...segments, ...rest].flatMap((s) => s.hits);
  const head = segments.find((s) => s.hits.some((h) => naming(h) || h.say.what === "wreck"));
  const wreck = (kind: string) => everything.some((h) => h.say.what === "wreck" && h.say.kind === kind);

  // what the title is about, in its first part that names something: what comes before "to suit", and the first of two
  // things joined by "and"
  let part: Hit | null = null, item: Hit[] = [], suits = false, forIt = false;
  if (head) {
    const { tokens, hits, used } = head;
    const quiet = (i: number) => TITLE_RX.quiet.test(tokens[i]);
    const loud = (from: number, to: number) => tokens.slice(from, to).some((_, k) => !quiet(from + k));
    let start = 0, end = tokens.length;
    for (let i = 0; i < tokens.length; i++) {
      if (used[i]) continue;
      const fits = TITLE_RX.suits.test(tokens[i]) || (tokens[i] === "fit" && tokens[i - 1] === "to") || (tokens[i] === "for" && tokens[i - 1] === "suitable");
      if (!fits && !TITLE_RX.goes.test(tokens[i])) continue;
      if (fits) suits = true;
      if (loud(0, i)) { end = i; forIt = true; }
      break;
    }
    item = hits.filter((h) => h.i < end);
    const and = tokens.findIndex((t, i) => i < end && !used[i] && TITLE_RX.and.test(t) && item.some((h) => h.i < i && naming(h)));
    if (and > 0) {
      const before = item.filter((h) => h.i < and), after = item.filter((h) => h.i > and);
      // "HiLux and trailer" is the HiLux; "Falcon and Territory parts" are parts
      if (before.some((h) => h.say.what === "noun") || !after.some(isPart)) { item = before; end = and; } else { item = after; start = and + 1; }
    }
    // the part: the last one it names, a weak one only when the title starts or ends with it; a boat's motor comes with it
    const boat = !forIt && !suits && (vehicle?.cats[0] === "boats" || item.some((h) => h.say.what === "noun" && h.say.cat === "boats"));
    const sold = item.filter((h) => isPart(h) && !(boat && (TITLE_MOTORS.includes(h.say.words!) || h.say.words === "motor")));
    const strong = sold.filter((h) => !TITLE_WEAK.includes(h.say.words!) && !TITLE_FAINT.includes(h.say.words!));
    const weak = sold.filter((h) => TITLE_WEAK.includes(h.say.words!)
      && (forIt || suits || !loud(h.i + h.len, end) || !loud(start, h.i)));
    part = strong[strong.length - 1] ?? weak[weak.length - 1] ?? null;
    // a car's centre console is a part, a boat with one is a boat
    const console = item.find((h) => TITLE_CONSOLES.includes(h.say.words!));
    if (!part && console && vehicle?.cats[0] === "cars") {
      part = { ...console, say: { what: "noun", cat: "car-parts", kind: "interior", words: console.say.words } };
      item = item.filter((h) => h !== console);
    }
  }

  // what else it names: "4wd" says nothing once there's a model, and "farm" or "marine" only describes something
  const others = item.filter((h) => h.say.what === "noun" && !isPart(h) && !TITLE_DESCRIBES.includes(h.say.words!) && !(TITLE_FAINT.includes(h.say.words!) && (vehicle || part)));
  const nouns = others.some((h) => !TITLE_LOOSE.includes(h.say.words!)) ? others.filter((h) => !TITLE_LOOSE.includes(h.say.words!)) : others;
  // (nobody's bicycle helmet or work boots either)
  if (item.some((h) => h.say.what === "elsewhere") && !nouns.length && (!part || part.say.cat === "motorbike-gear")) return [];
  const thing = thingOf(nouns, vehicle);
  const things = thing === "none" ? [] : vehicleIdeas(thing, nouns, vehicle, item, year, whole, thisYear);
  const isCar = things.length ? CARS.has(things[0].category) : thing !== "none" && !part;

  // written off, wrecked or being taken apart (cars only: a wrecked boat is a boat)
  const wrecked = (list: CategoryIdea[]): CategoryIdea[] => {
    const cars = list.filter((x) => !(x.category === "wrecked-cars"));
    // (a motorbike being wrecked is a motorbike part of its own kind)
    if (!isCar) return !wreck("parts") ? cars : cars[0]?.category === "motorbikes" ? [idea("motorbike-parts", "wrecking"), ...cars]
      : [...cars, idea(["boats", "boat-parts"].includes(cars[0]?.category) ? "boat-parts" : "car-parts", "other")];
    if (wreck("parts")) return [idea("wrecked-cars", "parts"), idea("car-parts", "other"), ...cars];
    if (wreck("statutory")) return [idea("wrecked-cars", "statutory")];
    if (wreck("repairable")) return [idea("wrecked-cars", "repairable"), ...cars];
    if (wreck("damaged")) return [...cars, idea("wrecked-cars", "repairable")];
    return list;
  };
  if (!part) {
    // something that suits a vehicle, whatever it is, is a part
    // ("suits HiLux" on its own says what it suits, not what it is)
    const itself = !(suits && !forIt) && item.some((h) => h.say.what === "vehicle" || h.say.what === "make" || h.say.what === "wreck");
    if ((suits || (forIt && vehicle)) && !nouns.length && !itself) return partIdeas({ what: "noun", cat: "car-parts", kind: "other", words: "" }, vehicle, everything);
    if (things.length || everything.some((h) => h.say.what === "wreck")) return wrecked(things);
    return hinted(everything, whole);
  }
  // (nothing here takes a plane's parts but the planes)
  if (things[0]?.category === "aircraft") return things;
  const parts = partIdeas(part.say, vehicle, everything);
  // "Isuzu NPR tray" is as likely the truck
  if (things[0]?.category === "trucks" && TITLE_TRUCK_KINDS[part.say.words!]) return [idea("trucks", TITLE_TRUCK_KINDS[part.say.words!]), ...parts];
  if (suits || !things.length) return wreck("parts") && things.length ? [...parts, idea("wrecked-cars", "parts")] : parts;
  // how much of the title is about a whole vehicle: what's been added to it, its year before the part, its kilometres,
  // plates, gearbox and body (a gearbox or fuel right before the part is the part's: "diesel injectors")
  const touching = (what: Say["what"]) => everything.some((h) => h.say.what === what && !item.some((x) => x === h && h.i + h.len === part!.i));
  const extras = everything.filter((h) => TITLE_EXTRAS.includes(h.say.words!)).length;
  const evidence = (extras > 1 && vehicle ? extras - 1 + (year ? 1 : 0) : 0)
    + (head!.tokens.some((t, i) => i < part!.i && TITLE_RX.year.test(t)) ? 1 : 0)
    + (TITLE_RX.km.test(whole) ? 2 : 0) + (everything.some((h) => h.say.what === "whole") ? 2 : 0)
    + (touching("gear") ? 1 : 0) + (touching("fuel") ? 1 : 0)
    + (nouns.length && (vehicle || nouns.some((h) => h.i > part!.i)) ? 1 : 0);
  if (forIt || evidence === 0) return wreck("parts") ? [...parts, ...wrecked(things)] : parts;
  return evidence >= 3 ? wrecked(things) : evidence === 2 ? [...wrecked(things), ...parts] : [...parts, ...wrecked(things)];
}

/**
 * Where a part goes: with what it's for. That's the make the title names, or the thing ("boat seat", "motorbike ramp",
 * "marine battery"); a make that sells both ("Honda exhaust") offers each the part's words are in; and a title that
 * doesn't say keeps the part where those words are first ("exhaust" is a car's, "fairing" a motorbike's).
 */
function partIdeas(say: Say, vehicle: Vehicle | null, everything: Hit[]): CategoryIdea[] {
  const cat = say.cat!;
  // gear, stereos and what only a boat has ("Honda outboard") are what they are
  if (!FITTED.includes(cat) || cat === "boat-parts") return [idea(cat, say.kind)];
  const goes = (c: string) => (c === "motorbikes" || c === "motorbike-parts" ? "motorbike-parts" : c === "boats" || c === "boat-parts" ? "boat-parts" : "car-parts");
  const nouns = everything.filter((h) => h.say.what === "noun" && !isPart(h));
  const towsBoat = nouns.some((h) => h.say.cat === "trailers" && h.say.kind === "boat");
  // (an outboard's tank or cover is a boat part too)
  const motor = everything.some((h) => h.say.what === "noun" && h.say.words !== say.words && TITLE_MOTORS.includes(h.say.words!));
  const named = [...new Set([...(motor ? ["boat-parts"] : []), ...nouns.map((h) => (h.say.cat === "trailers" && h.say.kind === "boat" ? "boat-parts" : goes(h.say.cat!)))])];
  const makes = [...new Set((vehicle?.cats ?? []).map(goes))];
  const both = makes.filter((c) => named.includes(c));
  const fits = both.length ? both : makes.length ? makes : named.length ? [named[0]] : [cat];
  const has = fits.filter((c) => partWords(c).has(say.words!));
  const where = has.length ? has : fits.includes(cat) ? [cat] : [fits[0]];
  return where.map((c) => idea(c, c === "boat-parts" && nouns.some((h) => h.say.kind === "jet-ski") ? "jet-ski" : c === "boat-parts" && towsBoat ? "trailer"
    : partWords(c).get(say.words!) ?? (c === cat ? say.kind : TITLE_PART_KINDS[c]?.[cat]?.[say.kind ?? ""] ?? "other")));
}

/** The category of the thing a title names, from its nouns and its make ("none": nothing listed here; null: it names none). */
function thingOf(nouns: Hit[], vehicle: Vehicle | null): string | null {
  if (!nouns.length) return vehicle && vehicle.cats.every((c) => c === "machinery") ? "none" : null;
  // a motorhome or campervan is one whatever it's built on
  const end = nouns[nouns.length - 1], last = end.say.cat!;
  const home = nouns.filter((h) => h.say.cat === "caravans").pop();
  if (home && (last !== "trailers" || home.i + home.len === end.i)) return "caravans";
  if (last === "machinery") return "none";
  // a boat on its trailer is the boat ("tinny 15hp outboard trailer"); "boat trailer" is a trailer
  if (last === "trailers" && ["trailer", "trailers"].includes(end.say.words!)
    && (nouns.some((h) => h.i < end.i && h.say.cat === "boats") || (vehicle?.cats[0] === "boats" && end.i > 2))) return "boats";
  // a truck's cab is a ute's anywhere else ("Hino 300 dual cab")
  const make = vehicle?.cats[0];
  if (last === "cars" && end.say.kind !== "van" && make && !CARS.has(make) && make !== "machinery" && vehicle!.cats.length === 1) return make;
  // a classic, vintage or replica anything but a car is that thing
  if (last === "specialist-cars" && make && !CARS.has(make)) return make;
  const other = nouns.filter((h) => h.say.cat !== "specialist-cars" && h.say.cat !== "machinery").pop();
  if (last === "specialist-cars" && other && !CARS.has(other.say.cat!)) return other.say.cat!;
  return last;
}

/** The ideas for a whole vehicle: its category and kind from its words, else from its make and model. */
function vehicleIdeas(thing: string | null, nouns: Hit[], vehicle: Vehicle | null, item: Hit[], year: string, whole: string, thisYear: number): CategoryIdea[] {
  // (an Iveco Daily van is a van first, and may be listed with the trucks)
  const cats = thing === null ? vehicle?.cats ?? [] : thing === "cars" && vehicle?.cats[0] === "trucks" ? ["cars", "trucks"] : [thing];
  const out: CategoryIdea[] = [];
  for (const cat of cats) {
    const own = nouns.filter((h) => h.say.cat === cat);
    const said = own.filter((h) => h.say.kind).pop()?.say.kind ?? "";
    const usual = vehicle && vehicle.cats.includes(cat) ? vehicle.kind : "";
    if (cat === "cars" || cat === "specialist-cars") {
      const body = carKind(nouns.filter((h) => h.say.cat === "cars" && h.say.kind).pop()?.say.kind ?? "", cat === "cars" ? usual : "");
      const special = nouns.filter((h) => h.say.cat === "specialist-cars").pop()?.say.kind ?? (cat === "specialist-cars" ? usual || "classic" : "");
      const age = year ? thisYear - Number(year) : 0;
      const old = year ? (Number(year) <= TITLE_LIMITS.vintage ? "vintage" : "classic") : "classic";
      const car = idea("cars", body);
      if (special) out.push(idea("specialist-cars", special === "classic" ? old : special), car);
      else if (age >= TITLE_LIMITS.classic) out.push(idea("specialist-cars", old), car);
      else if (age >= TITLE_LIMITS.maybeClassic) out.push(car, idea("specialist-cars", old));
      else out.push(car);
      continue;
    }
    let kind = said || usual;
    if (!kind && cat === "trucks") kind = TITLE_TRUCK_KINDS[item.map((h) => h.say.words!).filter((w) => TITLE_TRUCK_KINDS[w]).pop() ?? ""] ?? "";
    if (!kind && cat === "trailers" && TITLE_RX.size.test(whole)) kind = "box";
    if (!kind && cat === "buses") kind = seated(whole);
    if (!kind && cat === "caravans" && own.some((h) => h.say.words === "caravan" || h.say.words === "caravans")) kind = "caravan";
    out.push(idea(cat, kind));
  }
  return out;
}

/** A bus by how many it seats ("22 seater"), or "" when the title doesn't say. */
function seated(whole: string): string {
  const seats = Number(whole.match(TITLE_RX.seats)?.[1] ?? 0);
  return seats < 10 ? "" : seats < 30 ? "minibus" : "bus";
}

/** A title that names nothing it knows, but says it another way: a motorbike's engine size, a caravan's berths, a bus's seats. */
function hinted(hits: Hit[], whole: string): CategoryIdea[] {
  if (hits.some((h) => h.say.what === "elsewhere")) return [];
  if (TITLE_RX.bike.test(whole) || TITLE_RX.cc.test(whole)) return [idea("motorbikes")];
  if (TITLE_RX.berths.test(whole)) return [idea("caravans")];
  if (seated(whole)) return [idea("buses", seated(whole))];
  // a turbo or a replica with nothing else beside it
  const faint = hits.filter((h) => h.say.what === "noun" && TITLE_FAINT.includes(h.say.words!)).pop();
  return faint ? [idea(faint.say.cat!, faint.say.kind)] : [];
}
