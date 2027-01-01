// What the iPhone app declares to Apple (ios/Tyrebiter/Resources/PrivacyInfo.xcprivacy): App Store Connect turns an app away that uses something
// Apple wants a reason for without giving one, so each one the code uses has its reason here, and none that it doesn't.
import fs from 'node:fs';
import path from 'node:path';

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log(`FAIL ${name}${extra === undefined ? '' : `: ${String(extra).slice(0, 600)}`}`); } };
const root = new URL('../../', import.meta.url).pathname;
const swift = (...dirs) => dirs.flatMap(function all(d) { return fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? all(`${d}/${f.name}`) : f.name.endsWith('.swift') ? [fs.readFileSync(path.join(root, d, f.name), 'utf8')] : [])); }).join('\n').replace(/\/\/.*$/gm, '');

// what Apple wants a reason for (developer.apple.com, "Describing use of required reason API"), by how it's written
const WANTED = {
  UserDefaults: /\bUserDefaults\b|@AppStorage\b/,
  SystemBootTime: /\bsystemUptime\b|\bmach_absolute_time\b/,
  FileTimestamp: /\b(?:contentModificationDate|creationDate|fileModificationDate|modificationDate|contentModificationDateKey|creationDateKey)\b|\battributesOfItem\b|\b(?:getattrlist|fstat|lstat)\(/,
  DiskSpace: /\bvolumeAvailableCapacity\w*|\bsystemFreeSize\b|\bstatv?fs\(/,
  ActiveKeyboards: /\bactiveInputModes\b/,
};
const needs = (code) => Object.entries(WANTED).filter(([, re]) => re.test(code)).map(([k]) => k).sort();

const file = fs.readFileSync(path.join(root, 'ios/Tyrebiter/Resources/PrivacyInfo.xcprivacy'), 'utf8');
const given = [...file.matchAll(/<string>NSPrivacyAccessedAPICategory(\w+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>((?:<string>[A-Z0-9]{4}\.1<\/string>)+)<\/array>/g)].map((m) => m[1]).sort();
const app = needs(swift('ios/Tyrebiter', 'ios/Shared', 'ios/TyrebiterKit/Sources'));
ok('the iPhone app: a reason for each thing it uses, and no others', app.length > 0 && JSON.stringify(given) === JSON.stringify(app), `uses ${app}, gives ${given}`);
// (it would need a file of its own)
const watch = needs(swift('ios/Watch', 'ios/Shared', 'ios/TyrebiterKit/Sources'));
ok('the watch app uses nothing that wants one', watch.length === 0, watch);
ok('nobody is tracked', /<key>NSPrivacyTracking<\/key>\s*<false\/>/.test(file) && !/Tracking<\/key>\s*<true\/>/.test(file) && !/ATTrackingManager|ASIdentifierManager/.test(swift('ios/Tyrebiter', 'ios/TyrebiterKit/Sources')));

// what it says is collected: each with whether it's linked and what it's for, in Apple's own words
const types = [...file.matchAll(/<key>NSPrivacyCollectedDataType<\/key>\s*<string>NSPrivacyCollectedDataType(\w+)<\/string>\s*<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<(true|false)\/>\s*<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>\s*<key>NSPrivacyCollectedDataTypePurposes<\/key>\s*<array>((?:<string>NSPrivacyCollectedDataTypePurpose\w+<\/string>)+)<\/array>/g)];
const APPLES = ['Name', 'EmailAddress', 'PhoneNumber', 'PhysicalAddress', 'PaymentInfo', 'PurchaseHistory', 'PhotosorVideos', 'EmailsOrTextMessages', 'OtherUserContent', 'SearchHistory', 'ProductInteraction', 'UserID', 'DeviceID', 'OtherDataTypes', 'AdvertisingData', 'CrashData'];
ok('each kind of thing collected is said in full', types.length === (file.match(/<key>NSPrivacyCollectedDataType<\/key>/g) ?? []).length && JSON.stringify(types.map((t) => t[1]).sort()) === JSON.stringify([...APPLES].sort()), types.map((t) => t[1]));
ok("a crash, and an ad that's seen, aren't anybody's", types.filter((t) => t[2] === 'false').map((t) => t[1]).sort().join() === 'AdvertisingData,CrashData');

// what hears of a crash sends only what Privacy says it does
const crash = fs.readFileSync(path.join(root, 'ios/TyrebiterKit/Sources/TyrebiterKit/Crash.swift'), 'utf8'), kt = fs.readFileSync(path.join(root, 'android/app/src/main/java/au/com/tyrebiter/app/data/Crash.kt'), 'utf8');
ok('a crash says the same few things from either app', JSON.stringify([...crash.matchAll(/"([a-z]+)": (?:\.string|"ios"|"crash")/g)].map((m) => m[1]).sort()) === JSON.stringify([...kt.matchAll(/put\("([a-z]+)"/g)].map((m) => m[1]).sort()));

console.log(`\niosprivacy: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
