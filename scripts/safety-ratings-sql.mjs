// Writes the safety ratings a car's listing shows (migration 158) from the Used Car Safety Ratings' open data file, so a
// newer edition can be loaded the same way in a later migration (a migration that's been applied is never changed).
//
//   node scripts/safety-ratings-sql.mjs sql   > ratings.sql     the migration's rows
//   node scripts/safety-ratings-sql.mjs table                   every row as it's matched, to read through
//
// The file: "Used Car Safety Ratings", Transport for NSW's Open Data Hub, the 2021 update, under the Creative Commons
// Attribution licence (https://opendata.transport.nsw.gov.au/data/dataset/used-car-safety-ratings; docs/legal-basis.md,
// section 112). scripts/data/used-car-safety-ratings-2021.csv is that spreadsheet's rows as published, saved as text.
// The ratings are the Monash University Accident Research Centre's, from police-reported crashes in Australia and New Zealand.
//
// What we change: which of our makes and models each rated model is (MODELS below: "3/Axela" is a Mazda3), and which
// years it's matched on. A rating is one generation of a model, and in the year one generation takes over from another
// both are sold; so a rating's first year is only used when nothing older of its name was still being sold (or the older
// one is rated too), and its last year only when nothing newer was. A listing that names the series (a "VE" Commodore, a
// "PX" Ranger) is matched by it, over every year the file gives. The stars are never changed.
import { readFileSync } from "node:fs";

export const EDITION = 2021;
export const FILE = new URL("./data/used-car-safety-ratings-2021.csv", import.meta.url);

/** The kinds of car (src/lib/categories.ts) that aren't a ute or a van. */
const CAR = ["sedan", "hatch", "wagon", "suv", "coupe", "convertible", "people-mover"];

/**
 * Each rated model, by the file's own code: the makes and models it is on Tyrebiter, then the words in a listing that
 * settle it ("| VE"), then its series as it's shown ("| VE").
 *   ^ after a model   nothing older of that name was still being sold in its first year
 *   $ after a model   nothing newer of that name was being sold yet in its last year
 *   [ute]             only that kind of car ([car]: any but a ute or a van)
 *   {EURO}            only when the listing says that word (an "Accord" that's an Accord Euro)
 *   <2001-2005>       the years, where the file's take in something else sold under another name
 */
export const MODELS = {
  "AUD C01": "Audi: A4^ | B5",
  "AUD C02": "Audi: A4 | B6 B7",
  "AUD C03": "Audi: A4, S4, RS4, A4 Allroad | B8 | B8",
  "AUD D02": "Audi: A3",
  "AUD D03": "Audi: A3$, RS3$, S3$",
  "AUD G01": "Audi: Q7^$",
  "AUD J01": "Audi: Q5^$, SQ5^$",
  "BMW 101": "BMW: 1 Series^ | E81 E82 E87 E88",
  "BMW 102": "BMW: 1 Series | F20 F21",
  "BMW 301": "BMW: 3 Series | E30",
  "BMW 302": "BMW: 3 Series | E36",
  "BMW 303": "BMW: 3 Series | E46",
  "BMW 304": "BMW: 3 Series <2005-2011> | E90 E91 E92 E93",
  "BMW 503": "BMW: 5 Series | E39",
  "BMW 504": "BMW: 5 Series | E60 E61",
  BMWX302: "BMW: X3 | F25",
  BMWX501: "BMW: X5^ | E53",
  BMWX502: "BMW: X5 | E70",
  "DAE B01": "Daewoo: Cielo^$",
  "DAE D01": "Daewoo: Nubira^$",
  "DAE E01": "Daewoo: Lanos^$",
  "DAI A02": "Daihatsu: Charade",
  "DAI A03": "Daihatsu: Charade$",
  "DAI F01": "Daihatsu: Applause^$",
  "DAI L01": "Daihatsu: Sirion^, Storia^",
  "FOR G01": "Ford: Laser",
  "FOR G02": "Ford: Laser",
  "FOR J01": "Ford: Festiva$",
  "FOR J02": "Ford: Fiesta^ | WP WQ",
  "FOR J03": "Ford: Fiesta$ | WS WT WZ",
  "FOR K01": "Ford: Mondeo^$ | HA HB HC HD HE",
  "FOR K02": "Ford: Mondeo^ | MA MB MC",
  "FOR O01": "Ford: Falcon [car] | XE XF | XE/XF",
  "FOR O02": "Ford: Falcon [car] | EA EB | EA/EB Series I",
  "FOR O03": "Ford: Falcon [car] | EB ED | EB Series II/ED",
  "FOR O04": "Ford: Falcon [car] | EF EL | EF/EL",
  "FOR O05": "Ford: Falcon [car] | AU | AU",
  "FOR O06": "Ford: Falcon [car] | BA BF | BA/BF",
  "FOR O07": "Ford: Falcon [car]$ | FG FGX | FG/FG-X",
  "FOR P01": "Ford: Falcon [van]$, Falcon Panel Van$",
  "FOR Q01": "Ford: Falcon Ute$, Falcon [ute]$ | XF XG",
  "FOR Q02": null, // (the file has no stars for it)
  "FOR Q03": "Ford: Falcon Ute, Falcon [ute] | AU | AU",
  "FOR Q04": "Ford: Falcon Ute, Falcon [ute] | BA BF | BA/BF",
  "FOR Q05": "Ford: Falcon Ute$, Falcon [ute]$ | FG FGX | FG/FG-X",
  "FOR R01": "Ford: Fairlane, LTD",
  "FOR R02": "Ford: Fairlane, LTD",
  "FOR R03": "Ford: Fairlane, LTD",
  "FOR R04": "Ford: Fairlane, LTD | AU | AU",
  "FOR R05": "Ford: Fairlane$, LTD$ | BA BF | BA/BF",
  "FOR S02": "Ford: Transit <2002-2005>",
  "FOR U01": "Ford: Territory^ | SX SY",
  "FOR U02": "Ford: Territory$ | SZ",
  "FOR V01": "Ford: Focus^ | LR",
  "FOR V02": "Ford: Focus | LS LT LV",
  "FOR V04": "Ford: Focus | LW LZ",
  "FOR W02": "Ford: Kuga$ | TF",
  "HOL C01": "Holden: Gemini",
  "HOL D03": "Holden: Statesman, Caprice | VR VS | VR/VS",
  "HOL D04": "Holden: Statesman, Caprice | WH | WH",
  "HOL D05": "Holden: Statesman, Caprice | WK WL | WK/WL",
  "HOL D06": "Holden: Statesman$, Caprice$ | WM WN | WM/WN",
  "HOL E01": "Holden: Commodore [car]^ | VB VC VH VK VL | VB to VL",
  "HOL E02": "Holden: Commodore [car] | VN VP | VN/VP; Toyota: Lexcen^ | VN VP",
  "HOL E03": "Holden: Commodore [car] | VR VS | VR/VS; Toyota: Lexcen$ | VR VS",
  "HOL E04": "Holden: Commodore [car] | VT VX | VT/VX",
  "HOL E05": "Holden: Commodore [car] | VY VZ | VY/VZ",
  "HOL E06": "Holden: Commodore [car] | VE | VE",
  "HOL E07": "Holden: Commodore [car]$ | VF | VF",
  "HOL F02": "Holden: Commodore Ute, Commodore [ute], Ute | VR VS | VR/VS",
  "HOL F03": "Holden: Commodore Ute, Commodore [ute], Ute | VU | VU",
  "HOL F04": "Holden: Commodore Ute, Commodore [ute], Ute | VY VZ | VY/VZ",
  "HOL F05": "Holden: Commodore Ute, Commodore [ute], Ute | VE | VE",
  "HOL G03": "Holden: Rodeo; Isuzu: Pickup",
  "HOL G04": "Holden: Rodeo",
  "HOL G05": "Holden: Rodeo",
  "HOL G06": "Holden: Rodeo$ | RA",
  "HOL H01": "Holden: Colorado^ | RC; Isuzu: D-Max^$",
  "HOL H02": "Holden: Colorado$ | RG",
  "HOL I01": "Holden: Camira^$",
  "HOL J02": "Holden: Jackaroo; Isuzu: Bighorn",
  "HOL J03": "Holden: Jackaroo$; Isuzu: Bighorn$",
  "HOL N01": "Holden: Barina | SB",
  "HOL N02": "Holden: Barina | TK",
  "HOL N04": "Holden: Barina$ | TM",
  "HOL O01": "Holden: Barina <2001-2005> | XC | XC; Holden: Combo^$",
  "HOL Q01": "Holden: Astra^ | TR",
  "HOL Q02": "Holden: Astra | TS",
  "HOL Q03": "Holden: Astra$ | AH",
  "HOL R01": "Holden: Vectra^ | JR JS",
  "HOL R02": "Holden: Vectra$ | ZC",
  "HOL S01": "Holden: Monaro^$",
  "HOL U02": "Holden: Cruze^$ | JG JH",
  "HOL W01": "Holden: Viva^$",
  "HOL Y01": "Holden: Captiva^$",
  "HON A02": "Honda: Prelude",
  "HON A03": "Honda: Prelude",
  "HON B02": "Honda: Civic",
  "HON B03": "Honda: Civic",
  "HON B04": "Honda: Civic",
  "HON B05": "Honda: Civic",
  "HON B06": "Honda: Civic",
  "HON B07": "Honda: Civic",
  "HON B08": "Honda: Civic",
  "HON D01": "Honda: Accord",
  "HON D02": "Honda: Accord",
  "HON D03": "Honda: Accord",
  "HON D04": "Honda: Accord",
  "HON D05": "Honda: Accord",
  "HON D06": "Honda: Accord",
  "HON D07": "Honda: Accord",
  "HON E01": "Honda: Accord Euro^, Accord {EURO}^",
  "HON E02": "Honda: Accord Euro$, Accord {EURO}$",
  "HON G02": "Honda: City^$",
  "HON H03": "Honda: Integra",
  "HON L01": "Honda: Odyssey^",
  "HON L03": "Honda: Odyssey",
  "HON M01": "Honda: CR-V^",
  "HON M02": "Honda: CR-V",
  "HON M03": "Honda: CR-V",
  "HON M04": "Honda: CR-V",
  "HON P01": "Honda: Jazz^, Fit^",
  "HON P02": "Honda: Jazz, Fit",
  "HYU A02": "Hyundai: Excel",
  "HYU A03": "Hyundai: Excel$, Accent",
  "HYU B01": "Hyundai: Sonata",
  "HYU B02": "Hyundai: Sonata",
  "HYU E02": "Hyundai: Lantra$",
  "HYU G01": "Hyundai: Elantra^",
  "HYU G02": "Hyundai: Elantra",
  "HYU G03": "Hyundai: Elantra",
  "HYU I01": "Hyundai: Santa Fe^",
  "HYU I02": "Hyundai: Santa Fe",
  "HYU I03": "Hyundai: Santa Fe",
  "HYU K01": "Hyundai: Accent",
  "HYU K03": "Hyundai: Accent$",
  "HYU N01": "Hyundai: Getz^$",
  "HYU O01": "Hyundai: Tucson^$",
  "HYU O02": "Hyundai: ix35^$",
  "HYU O03": "Hyundai: Tucson^$",
  "HYU P01": "Hyundai: i30^ | FD",
  "HYU P02": "Hyundai: i30 | GD",
  "HYU R01": "Hyundai: iLoad^$",
  "HYU U01": "Hyundai: i20^$",
  "ISU B01": "Isuzu: MU-X^$",
  "JAG H02": "Jaguar: XJ$, XJR$",
  "JEE A01": "Jeep: Cherokee",
  "JEE A02": "Jeep: Cherokee",
  "JEE B04": "Jeep: Grand Cherokee$",
  "JEE C02": "Jeep: Wrangler$",
  "JEE F01": "Jeep: Compass^",
  "KIA A01": "Kia: Sportage$",
  "KIA A03": "Kia: Sportage",
  "KIA E01": "Kia: Rio^",
  "KIA E02": "Kia: Rio | JB",
  "KIA E03": "Kia: Rio | UB",
  "KIA G01": "Kia: Carnival^",
  "KIA G02": "Kia: Carnival$",
  "KIA G03": "Kia: Carnival$",
  "KIA L01": "Kia: Sorento^ | BL",
  "KIA M01": "Kia: Cerato^ | LD",
  "KIA M02": "Kia: Cerato | TD",
  "KIA M03": "Kia: Cerato | YD",
  "LDR B01": "Land Rover: Discovery^$",
  "LDR B04": "Land Rover: Discovery 4^$, Discovery$",
  "LEX D01": "Lexus: IS200^$, IS300^$, IS^",
  "LEX I02": "Lexus: RX, RX270, RX350, RX400h, RX450h",
  "LEX K01": "Lexus: IS, IS250^, IS350^, IS F^",
  "MAZ A01": "Ford: Laser; Mazda: 323, Familia",
  "MAZ A02": "Mazda: 323, Familia, Lantis",
  "MAZ A03": "Mazda: 323, Familia, Lantis",
  "MAZ A04": "Ford: Laser$; Mazda: 323$",
  "MAZ B01": "Ford: Telstar; Mazda: 626, MX-6, Capella",
  "MAZ B02": "Ford: Telstar; Mazda: 626, MX-6, Capella",
  "MAZ B03": "Ford: Telstar$; Mazda: 626, MX-6$, Capella, Cronos^$",
  "MAZ B04": "Mazda: 626$",
  "MAZ D01": "Mazda: 929, Luce",
  "MAZ F01": "Ford: Festiva^ | WA; Mazda: 121^",
  "MAZ F02": "Mazda: 121",
  "MAZ F03": "Mazda: 121$, Demio^",
  "MAZ K01": "Ford: Courier; Mazda: B-Series, Bravo, Bounty, B2500, B2600",
  "MAZ K02": "Ford: Courier$; Mazda: B-Series$, Bravo$, Bounty$, B2500$, B2600$",
  "MAZ M01": "Ford: Escape^; Mazda: Tribute^",
  "MAZ M02": "Ford: Escape <2006-2012>; Mazda: Tribute$ <2006-2008>",
  "MAZ N01": "Mazda: Mazda2^, 2^, Demio | DY",
  "MAZ N02": "Mazda: Mazda2, 2, Demio | DE",
  "MAZ O01": "Mazda: Mazda6^, 6^, Atenza^ | GG GY",
  "MAZ O02": "Mazda: Mazda6$, 6$, Atenza$ | GH",
  "MAZ Q01": "Mazda: Mazda3^, 3^, Axela^ | BK",
  "MAZ Q02": "Mazda: Mazda3, 3, Axela | BL",
  "MAZ Q03": "Mazda: Mazda3, 3, Axela | BM BN",
  "MAZ R01": "Ford: Ranger^ | PJ PK; Mazda: BT-50^ | UN",
  "MAZ R02": "Ford: Ranger | PX; Mazda: BT-50$ | UP UR",
  "MAZ S01": "Mazda: CX-7^$",
  "MAZ T01": "Mazda: CX-9^$",
  "MAZ U01": "Mazda: CX-5^",
  "MER A02": "Mercedes-Benz: E-Class | W124 | W124",
  "MER A03": "Mercedes-Benz: E-Class | W210 | W210",
  "MER A04": "Mercedes-Benz: E-Class | W211 | W211",
  "MER A05": "Mercedes-Benz: E-Class | W212 C207 A207 | W212/C207/A207",
  "MER D02": "Mercedes-Benz: C-Class^ | W202 | W202",
  "MER D03": "Mercedes-Benz: C-Class | W203 | W203",
  "MER D04": "Mercedes-Benz: C-Class | W204 C204 | W204/C204",
  "MER D05": "Mercedes-Benz: C-Class$ | W205 S205 C205 A205 | W205/S205/C205/A205",
  "MER E02": "Mercedes-Benz: CLK$, CLK-Class$ | C209 | C209",
  "MER H03": "Mercedes-Benz: A-Class | W176 | W176",
  "MER I01": "Mercedes-Benz: ML^, ML-Class^ | W163 | W163",
  "MER I02": "Mercedes-Benz: ML, ML-Class, GL^, GL-Class^ | W164 X164 | W164/X164",
  "MER I03": "Mercedes-Benz: ML, ML-Class, GL, GL-Class, GLE, GLE-Class, GLS, GLS-Class | W166 X166 C292 | W166/X166/C292",
  "MER J01": "Mercedes-Benz: Sprinter^",
  "MER J02": "Mercedes-Benz: Sprinter",
  "MER L02": "Mercedes-Benz: Vito, Viano, Valente",
  "MER O02": "Mercedes-Benz: B-Class$ | W246 | W246",
  "MIT A01": "Mitsubishi: Sigma, Galant, Sapporo, Lambda",
  "MIT B02": "Mitsubishi: Starwagon, Delica, Delica Starwagon",
  "MIT D01": "Mitsubishi: Mirage, Colt",
  "MIT D02": "Mitsubishi: Colt^$",
  "MIT F01": "Mitsubishi: Pajero^",
  "MIT F02": "Mitsubishi: Pajero",
  "MIT F04": "Mitsubishi: Pajero",
  "MIT F05": "Mitsubishi: Pajero$",
  "MIT H01": "Mitsubishi: Magna^, Sigma, V3000",
  "MIT H02": "Mitsubishi: Magna, Verada^, V3000, Diamante^",
  "MIT H03": "Mitsubishi: Magna, Verada, Diamante",
  "MIT H04": "Mitsubishi: Magna$, Verada$",
  "MIT I01": "Mitsubishi: Lancer, Mirage",
  "MIT I02": "Mitsubishi: Lancer, Mirage",
  "MIT I03": "Mitsubishi: Lancer, Mirage",
  "MIT I04": "Mitsubishi: Lancer, Mirage$ | CE",
  "MIT I05": "Mitsubishi: Lancer, Cedia^$ | CG",
  "MIT I06": "Mitsubishi: Lancer | CH",
  "MIT I07": "Mitsubishi: Lancer$ | CJ CF",
  "MIT J01": "Mitsubishi: Galant",
  "MIT L01": "Mitsubishi: Express$",
  "MIT M01": "Mitsubishi: Challenger^$",
  "MIT N01": "Mitsubishi: Outlander^ | ZE ZF",
  "MIT N02": "Mitsubishi: Outlander | ZG ZH; Peugeot: 4007^$",
  "MIT N03": "Mitsubishi: Outlander$ | ZJ ZK ZL",
  "MIT P01": "Mitsubishi: 380^$",
  "MIT Q01": "Mitsubishi: Triton | MK",
  "MIT Q02": "Mitsubishi: Triton | ML MN",
  "MIT R01": "Mitsubishi: ASX^$",
  "NIS E01": "Nissan: Bluebird$",
  "NIS E02": "Nissan: Bluebird^$",
  "NIS F02": "Nissan: Patrol [car], Safari [car] | GQ Y60; Ford: Maverick^$",
  "NIS F03": "Nissan: Patrol [car] <1998-2012>, Safari [car] | GU Y61",
  "NIS G01": "Nissan: Skyline",
  "NIS L01": "Holden: Astra^; Nissan: Pulsar, Langley",
  "NIS L02": "Holden: Astra; Nissan: Pulsar, Sentra, Vector",
  "NIS L03": "Nissan: Pulsar, Sentra, Vector",
  "NIS L04": "Nissan: Pulsar, Sentra, Vector",
  "NIS L05": "Nissan: Pulsar$, Bluebird Sylphy, Sylphy | N16",
  "NIS L07": "Nissan: Pulsar [sedan]^$ | B17 | B17 sedan",
  "NIS M01": "Nissan: Pintara^",
  "NIS M02": "Nissan: Pintara$; Ford: Corsair^$",
  "NIS N01": "Nissan: Navara",
  "NIS N02": "Nissan: Navara",
  "NIS N03": "Nissan: Navara | D22",
  "NIS N04": "Nissan: Navara | D40",
  "NIS P02": "Nissan: Maxima, Cefiro",
  "NIS P03": "Nissan: Maxima$",
  "NIS P05": "Nissan: Maxima^ | J31",
  "NIS Q02": "Nissan: Pathfinder, Terrano$",
  "NIS Q03": "Nissan: Pathfinder | R51",
  "NIS Q04": "Nissan: Pathfinder$ | R52",
  "NIS U01": "Nissan: 200SX^$, Silvia$",
  "NIS X01": "Nissan: X-Trail^ | T30",
  "NIS X02": "Nissan: X-Trail | T31",
  "NIS Z02": "Nissan: Murano$ | Z51",
  NISAA01: "Nissan: Tiida^$",
  NISAB01: "Nissan: Dualis^$",
  NISAC02: "Nissan: Micra^$ | K13",
  "PEU E01": "Peugeot: 306^$",
  "PEU G01": "Peugeot: 206^$",
  "PEU H01": "Peugeot: 307^$",
  "PEU L01": "Peugeot: 308^$",
  "SAA A02": "Saab: 900$, 9-3^",
  "SUB B01": "Subaru: Leone [car]$, 1800 [car]$, Omega [car]$",
  "SUB E01": "Subaru: Liberty^, Legacy^",
  "SUB E02": "Subaru: Liberty, Legacy, Outback^",
  "SUB E03": "Subaru: Liberty, Legacy, Outback",
  "SUB E04": "Subaru: Liberty, Legacy, Outback",
  "SUB E05": "Subaru: Liberty, Legacy, Outback, Exiga^",
  "SUB G01": "Subaru: Impreza^",
  "SUB G02": "Subaru: Impreza",
  "SUB G03": "Subaru: Impreza",
  "SUB G04": "Subaru: Impreza, XV^$",
  "SUB H01": "Subaru: Forester^",
  "SUB H02": "Subaru: Forester",
  "SUB H03": "Subaru: Forester",
  "SUB H04": "Subaru: Forester",
  "SUB I01": "Subaru: Tribeca^$",
  "SUB J01": "Subaru: BRZ^$; Toyota: 86^$, GT86^$",
  "SUZ A03": "Holden: Barina <1990-1993>; Suzuki: Swift$, Cultus",
  "SUZ D01": "Holden: Drover^$; Suzuki: Sierra^$, Samurai^$, SJ410^$, SJ413^$",
  "SUZ G01": "Suzuki: Vitara^$, Escudo^",
  "SUZ H01": "Suzuki: Baleno^$, Cultus Crescent^$",
  "SUZ J01": "Suzuki: Grand Vitara^",
  "SUZ J02": "Suzuki: Grand Vitara, Escudo",
  "SUZ J03": "Suzuki: Grand Vitara$",
  "SUZ L01": "Suzuki: Liana^$",
  "SUZ M01": "Suzuki: Swift^",
  "SUZ M02": "Suzuki: Swift",
  "SUZ O01": "Suzuki: SX4^$",
  "TOY A01": "Toyota: Corolla",
  "TOY A02": "Toyota: Corolla",
  "TOY A03": "Toyota: Corolla; Holden: Nova^",
  "TOY A04": "Toyota: Corolla; Holden: Nova$",
  "TOY A05": "Toyota: Corolla, Allex",
  "TOY A06": "Toyota: Corolla",
  "TOY A07": "Toyota: Corolla",
  "TOY A08": "Toyota: Corolla [sedan] <2012-2018>, Corolla [hatch,wagon] <2012-2017>",
  "TOY C03": "Toyota: Celica",
  "TOY C04": "Toyota: Celica",
  "TOY D03": "Toyota: Cressida$, Mark II",
  "TOY E01": "Toyota: HiLux, 4Runner^",
  "TOY E02": "Toyota: HiLux, 4Runner",
  "TOY E03": "Toyota: HiLux, 4Runner$",
  "TOY E04": "Toyota: HiLux",
  "TOY E05": "Toyota: HiLux",
  "TOY E06": "Toyota: HiLux",
  "TOY F01": "Toyota: HiAce, LiteAce",
  "TOY F02": "Toyota: HiAce, LiteAce",
  "TOY F03": "Toyota: HiAce, LiteAce",
  "TOY F04": "Toyota: HiAce, LiteAce$",
  "TOY F05": "Toyota: HiAce",
  "TOY G01": "Toyota: Corona$",
  "TOY H01": "Toyota: LandCruiser [car]",
  "TOY H02": "Toyota: LandCruiser [car]",
  "TOY H03": "Toyota: LandCruiser [car], LandCruiser 100 Series^$; Lexus: LX^, LX470^$",
  "TOY H04": "Toyota: LandCruiser [car]$ | | 200 Series; Toyota: LandCruiser 200 Series^$; Lexus: LX$, LX570^$, LX450d^$",
  "TOY J02": "Holden: Apollo^ | JK JL | JK/JL; Toyota: Camry, Vista",
  "TOY J03": "Holden: Apollo$ | JM JP | JM/JP; Toyota: Camry, Sceptor^$",
  "TOY J04": "Toyota: Camry",
  "TOY J05": "Toyota: Camry | ACV36R MCV36R",
  "TOY J06": "Toyota: Camry | ACV40R",
  "TOY J07": "Toyota: Camry | ASV50R AVV50R",
  "TOY L01": "Toyota: Tarago^",
  "TOY L03": "Toyota: Tarago, Previa, Estima",
  "TOY L04": "Toyota: Tarago, Previa, Estima",
  "TOY L05": "Toyota: Tarago$, Previa$, Estima$",
  "TOY M02": "Toyota: MR2",
  "TOY O01": "Toyota: RAV4^",
  "TOY O02": "Toyota: RAV4",
  "TOY O03": "Toyota: RAV4",
  "TOY O04": "Toyota: RAV4",
  "TOY P01": "Toyota: Starlet^$",
  "TOY Q01": "Toyota: Echo^$",
  "TOY R01": "Toyota: Avalon^$",
  "TOY T02": "Toyota: Prius",
  "TOY T03": "Toyota: Prius",
  "TOY U01": "Toyota: Avensis Verso^$, Avensis^$",
  "TOY V01": "Toyota: LandCruiser Prado^, Prado^ | KZJ95R VZJ95R RZJ95R",
  "TOY V02": "Toyota: LandCruiser Prado, Prado | KZJ120R KDJ120R GRJ120R",
  "TOY V03": "Toyota: LandCruiser Prado$, Prado$ | KDJ150R GRJ150R GDJ150R",
  "TOY W01": "Toyota: Kluger^, Highlander^",
  "TOY W02": "Toyota: Kluger, Highlander",
  "TOY W03": "Toyota: Kluger$, Highlander$",
  "TOY X01": "Toyota: Yaris^, Vitz",
  "TOY X02": "Toyota: Yaris$, Vitz$",
  "TOY Y01": "Toyota: Aurion^ | GSV40R",
  "TOY Y02": "Toyota: Aurion$ | GSV50R",
  "VKS A03": "Volkswagen: Caravelle, Transporter, Multivan",
  "VKS B03": "Volkswagen: Golf, Bora$",
  "VKS B04": "Volkswagen: Golf, Jetta^",
  "VKS B05": "Volkswagen: Golf, Jetta",
  "VKS D01": "Volkswagen: Golf$ | | VII",
  "VKS E03": "Volkswagen: Passat",
  "VKS F04": "Volkswagen: Polo$ | | V",
  "VKS J01": "Volkswagen: Caddy^$",
  "VKS N01": "Volkswagen: Tiguan^",
  "VKS O01": "Volkswagen: Amarok^$",
  "VOL A01": "Volvo: 200 Series^$, 240^$",
  "VOL C01": "Volvo: 700 Series^, 900 Series^, 740^, 760^, 940^, 960^",
  "VOL E01": "Volvo: 850^$, S70^$, V70^, C70^$",
  "VOL F01": "Volvo: S40^, V40^$",
  "VOL J01": "Volvo: XC90^",
  "VOL N01": "Volvo: XC60^",
};

/** Models the file doesn't rate that sell under a rated one's name: a listing that says one of their words has no rating. */
export const NOT_RATED = [
  // the 70 Series (utes, the Troop Carrier and the 76 wagon) is a LandCruiser too, sold beside the 100 and 200 Series
  ["Toyota", "LandCruiser", "70 75 76 78 79 LC70 LC75 LC76 LC78 LC79 VDJ76R VDJ78R VDJ79R HZJ75 HZJ75R HZJ78R HZJ79R FZJ75 FZJ75R FZJ78R FZJ79R TROOPY TROOPIE TROOPCARRIER TROOP"],
  ["Subaru", "Impreza", "WRX STI"],
];

const keyOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The file's rows, as they are. */
export function readCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const names = head.split(",");
  return lines.map((l) => {
    const cells = l.split(",");
    if (cells.length !== names.length) throw new Error(`a row the file's never had: ${l}`);
    return Object.fromEntries(names.map((n, i) => [n, cells[i]]));
  });
}

/** The years a rating covers, as the file writes them: "07-13", "88-Mar 92", "06-12 / 06-08" (the first of the two). */
export function yearsOf(text) {
  const m = /^(?:[A-Z][a-z]{2} )?(\d\d)-(?:[A-Z][a-z]{2} )?(\d\d)/.exec(text);
  if (!m) throw new Error(`years we can't read: ${text}`);
  const full = (y) => (Number(y) >= 60 ? 1900 : 2000) + Number(y);
  return [full(m[1]), full(m[2])];
}

const star = (s) => { const n = Number(s); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };

/** Each rating as a listing is matched to it: one row for each of our makes and models it is. */
export function ratingRows(text = readFileSync(FILE, "utf8")) {
  const rows = [];
  const file = readCsv(text);
  for (const r of file) {
    if (!(r.code in MODELS)) throw new Error(`${r.code} (${r.make} ${r.model}) isn't in MODELS: say which of our models it is`);
    const stars = star(r.driver);
    const entry = MODELS[r.code];
    if (entry === null || !stars) {
      if (entry !== null || stars) throw new Error(`${r.code}: a model without stars is null in MODELS, and only that`);
      continue;
    }
    const [soldFrom, soldTo] = yearsOf(r.years);
    for (const part of entry.split(";")) {
      const [names, codes = "", series = ""] = part.split("|").map((x) => x.trim());
      const [make, models] = names.split(/:\s*/);
      for (const m of models.split(/,\s*(?![^[]*\])/)) {
        const kinds = /\[([^\]]+)\]/.exec(m)?.[1];
        const must = /\{([^}]+)\}/.exec(m)?.[1];
        const years = /<(\d{4})-(\d{4})>/.exec(m);
        const model = m.replace(/\[[^\]]+\]|\{[^}]+\}|<[^>]+>|[$^]/g, "").replace(/\s+/g, " ").trim();
        rows.push({
          // (an Accord that says it's a Euro is shown as one)
          code: r.code, grp: r.group, make, model, series: series || (must ? must[0] + must.slice(1).toLowerCase() : null), sold_from: soldFrom, sold_to: soldTo,
          kinds: kinds ? (kinds === "car" ? CAR : kinds.split(",")) : null,
          codes: [...new Set([...(must ? must.split(" ") : []), ...codes.split(" ").filter(Boolean)])], must: !!must,
          first: years ? Number(years[1]) : null, last: years ? Number(years[2]) : null,
          isNew: m.includes("^"), isLast: m.includes("$"),
          driver: stars, others: star(r.others), avoid: star(r.avoid), pick: r.pick === "Safer Pick",
        });
      }
    }
  }
  // the first and last years: kept when another rated one of the same name takes over (or was taken over from), or when
  // MODELS says nothing older (^) or newer ($) was being sold
  const kindsMeet = (a, b) => !a.kinds || !b.kinds || a.kinds.some((k) => b.kinds.includes(k));
  const out = [];
  for (const r of rows) {
    const same = rows.filter((x) => x !== r && x.must === r.must && keyOf(x.make) === keyOf(r.make) && keyOf(x.model) === keyOf(r.model) && kindsMeet(x, r));
    const before = same.some((x) => x.sold_from < r.sold_from && x.sold_to >= r.sold_from - 1);
    const after = same.some((x) => x.sold_to > r.sold_to && x.sold_from <= r.sold_to + 1);
    const first = r.first ?? (r.isNew || before ? r.sold_from : r.sold_from + 1);
    const last = r.last ?? (r.isLast || after ? r.sold_to : r.sold_to - 1);
    const { isNew: _n, isLast: _l, first: _f, last: _t, ...row } = r;
    out.push({ ...row, first_year: Math.min(first, last), last_year: Math.max(first, last) });
  }
  for (const [make, model, codes] of NOT_RATED) {
    out.push({ code: null, grp: null, make, model, series: null, sold_from: 1950, sold_to: 2100, kinds: null,
      codes: codes.split(" "), must: true, driver: null, others: null, avoid: null, pick: false, first_year: 1950, last_year: 2100 });
  }
  return out;
}

/** The migration's rows. */
export function ratingsSql(rows, batch = 400) {
  const q = (s) => (s === null || s === undefined ? "null" : `'${String(s).replace(/'/g, "''")}'`);
  const list = (a) => (a && a.length ? `'{${a.join(",")}}'` : "null");
  const n = (v) => (v === null || v === undefined ? "null" : String(v));
  const out = [];
  for (let i = 0; i < rows.length; i += batch) {
    const values = rows.slice(i, i + batch).map((r) =>
      `(${q(r.code)},${q(r.grp)},${q(r.make)},${q(r.model)},${q(r.series)},${r.sold_from},${r.sold_to},${r.first_year},${r.last_year},${list(r.kinds)},${list(r.codes)},${r.must},${n(r.driver)},${n(r.others)},${n(r.avoid)},${r.pick})`);
    out.push(`insert into public.safety_ratings (edition, code, grp, make, model, series, sold_from, sold_to, first_year, last_year, kinds, codes, must, driver, others, avoid, pick)
select ${EDITION}, v.code, v.grp, v.make, v.model, v.series, v.sold_from, v.sold_to, v.first_year, v.last_year, v.kinds::text[], v.codes::text[], v.must, v.driver, v.others, v.avoid, v.pick
from (values
${values.join(",\n")}
) v(code, grp, make, model, series, sold_from, sold_to, first_year, last_year, kinds, codes, must, driver, others, avoid, pick);`);
  }
  return out.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const rows = ratingRows();
  if (process.argv[2] === "table") {
    for (const r of rows) {
      console.log([r.code ?? "-", `${r.make} ${r.model}${r.series ? ` ${r.series}` : ""}`, `${r.sold_from}-${r.sold_to}`, r.first_year === r.sold_from && r.last_year === r.sold_to ? "" : `on ${r.first_year}-${r.last_year}`,
        r.kinds ? r.kinds.join("/") : "", r.codes.join(" "), r.must ? "must" : "", `${r.driver ?? "-"} ${r.others ?? "-"} ${r.avoid ?? "-"}${r.pick ? " pick" : ""}`].join(" | "));
    }
  } else process.stdout.write(ratingsSql(rows));
}
