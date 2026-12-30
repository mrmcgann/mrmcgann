// What a listing's card is sent (src/lib/cardFields.ts): the lists people look through carry these fields alone, so
// everything a card reads, on the website and in both apps, has to be one of them. A card that asked for another would
// find it missing in every list, and only there: its own page still has it.
import fs from 'fs';
import { CARD_FIELDS } from '../../src/lib/cardFields.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
// what the API adds to each: its cover's address (and a Premium one's next two photos), its business's store, its 360° tag, how far away it is
const ADDED = ['cover_url', 'more', 'store', 'spin', 'distance'];
const sent = new Set([...CARD_FIELDS, ...ADDED]);
const missing = (keys) => keys.filter((k) => !sent.has(k));

ok('fields: each once', new Set(CARD_FIELDS).size === CARD_FIELDS.length);
ok("fields: the API's copy is these", JSON.stringify(JSON.parse(read('api/src/Tyrebiter.Api/Search/shared.json')).listCards.fields) === JSON.stringify([...CARD_FIELDS]));

// the iPhone app's card: its coding keys, each as the JSON has it
const swift = read('ios/TyrebiterKit/Sources/TyrebiterKit/Models.swift');
const keys = swift.slice(swift.indexOf('public struct CardLot')).split('enum CodingKeys: String, CodingKey {')[1].split('\n    }')[0];
const ios = keys.split('\n').flatMap((l) => l.trim().replace(/^case /, '').split(',')).map((k) => k.trim()).filter(Boolean).map((k) => /"([^"]+)"/.exec(k)?.[1] ?? k);
ok("the iPhone app's card reads only what lists send", ios.length > 40 && missing(ios).length === 0, missing(ios));

// Android's: each property by its name, or the one it says it has in the JSON
const kotlin = read('android/app/src/main/java/au/com/tyrebiter/app/data/Models.kt');
const card = kotlin.slice(kotlin.indexOf('data class CardLot(')).split('\n) {')[0];
const droid = [...card.matchAll(/^\s+(?:@SerialName\("([^"]+)"\) )?val (\w+):/gm)].map((m) => m[1] ?? m[2]);
ok("Android's card reads only what lists send", droid.length > 40 && missing(droid).length === 0, missing(droid));
ok('both apps read the same', JSON.stringify([...ios].sort()) === JSON.stringify([...droid].sort()), [ios.filter((k) => !droid.includes(k)), droid.filter((k) => !ios.includes(k))]);

// the website's card is typed by them, so one that asks for anything else doesn't compile
const lotCard = read('web/src/app/shared/lot-card.ts');
ok("the website's card is typed by them", /given = input\.required<ListLot>\(\{ alias: 'lot' \}\)/.test(lotCard) && !/input(?:\.required)?<Lot\b/.test(lotCard));
ok('nothing private is ever one of them', !CARD_FIELDS.some((k) => /seller_id|email|phone$|address|reserve_price|leader|winner/.test(k) && k !== 'show_phone'));

console.log(`card fields: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
