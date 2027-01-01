// Only what we built can ever run (build 29; CLAUDE.md, "Security"): everything somebody else made is named by what's in it, none of it gets
// to run anything as it's installed, nothing that's just come out goes in, and nothing that isn't signed can be started.
import fs from 'fs';
import { KNOWN, foundIn, judge } from '../../scripts/scan-found.mjs';
import { LISTS, WAIT_DAYS, actionParts, everyPart, gradleParts, howBad, imageParts, known, newParts, npmParts, nugetParts, oldEnough, stops, swiftParts, terraformParts } from '../../scripts/parts.mjs';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) pass++; else fails.push(`${n}${x ? ` — ${String(x).slice(0, 500)}` : ''}`); };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const A = 'a'.repeat(40), D = `sha256:${'b'.repeat(64)}`;

// ---- what our workflows run
const flows = fs.readdirSync(new URL('../../.github/workflows', import.meta.url)).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(`.github/workflows/${f}`)]);
const without = (s) => s.replace(/^\s*#.*$/gm, '');
const commands = (text) => [...without(text).matchAll(/^(\s*)(?:- )?run: *(?:[|>]-?\n((?:\1\s+[^\n]*\n|\s*\n)*)|([^\n]*))/gm)].map((m) => m[2] ?? m[3]);
const typedIn = (text) => commands(text).flatMap((c) => [...c.matchAll(/\$\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1])).filter((x) => !/^(?:github\.(?:sha|repository|run_id|token)|steps\.[\w-]+\.outputs\.[\w-]+|env\.\w+|runner\.\w+)$/.test(x));
ok('what is typed is told from what is ours', typedIn('      - run: echo ${{ github.event.issue.title }}\n').length === 1 && typedIn('      - name: x\n        env:\n          A: ${{ inputs.why }}\n        run: |\n          echo "$A"\n          echo ${{ github.sha }} ${{ inputs.why }}\n').join() === 'inputs.why' && commands('      - run: a\n      - run: |\n          b\n          c\n      - uses: x\n').length === 2);
for (const [f, text] of flows) {
  const used = actionParts(text);
  ok(`${f}: everything it uses is named by its commit, with its version beside it`, used.length > 0 && used.every((p) => p.holds && /^v\d+\.\d+\.\d+$/.test(p.version)) && used.length === (text.match(/^\s*(?:- )?uses:/gm) ?? []).length, used.filter((p) => !p.holds).map((p) => p.name).join());
  ok(`${f}: says what it may do on GitHub`, /^permissions:/m.test(text) || [...text.split(/^jobs:\n/m)[1].matchAll(/^  [\w-]+:\n([\s\S]*?)(?=^  [\w-]+:\n|(?![\s\S]))/gm)].every((j) => /^    permissions:/m.test(j[1])));
  ok(`${f}: never leaves its sign-in lying about for what runs after`, [...text.matchAll(/uses: actions\/checkout@[^\n]*\n((?:\s+(?:with|[\w-]+):[^\n]*\n)*)/g)].every((m) => /persist-credentials: false/.test(m[1])));
  // (what somebody typed reaches a script as a setting, never inside the command, where it could be one)
  ok(`${f}: never runs what somebody outside wrote`, !/pull_request_target/.test(without(text)) && typedIn(text).length === 0, typedIn(text).join());
  ok(`${f}: nothing installed gets to run anything as it's installed`, [...text.matchAll(/npm (?:ci|install|i)\b[^\n&|]*/g)].every((m) => m[0].includes('--ignore-scripts')) && !/npx (?:--yes|-y)\b|npm (?:exec|x) |npm (?:install|i) (?:-g|--global)/.test(without(text)));
  // (a download that's run, or unpacked to be run, adds up to what it says here)
  const runs = without(text);
  ok(`${f}: a tool it downloads is checked before it's used`, !/curl [^\n]*\|\s*(?:tar|sh|bash|sudo)/.test(runs) && [...runs.matchAll(/curl [^\n]*-o "\$RUNNER_TEMP\/([^"]+)"/g)].every((m) => new RegExp(`[0-9a-f]{64}  \\$RUNNER_TEMP/${m[1].replaceAll('.', '\\.')}" \\| sha256sum --check --strict`).test(runs)));
}
ok('an action is read by its commit, and never as one without', actionParts(`      - uses: a/b/c@${A} # v1.2.3\n      - uses: d/e@v4\n      - uses: ./here@x\n`).map((p) => `${p.name} ${p.version} ${p.holds.length}`).join() === 'a/b v1.2.3 40,d/e v4 0');

// ---- putting a version together, and sending it
const ship = read('.github/workflows/ship.yml');
const job = (name) => ship.split(`\n  ${name}:\n`)[1].split(/\n  [\w-]+:\n/)[0];
ok("it's put together where nothing can be signed in to", /permissions:\n\s+contents: read\n\s+env:\n\s+RELEASE: [^\n]*\n\s+steps:/.test(job('build')) && !/id-token|google-github-actions|secrets\./.test(job('build')) && /docker build/.test(job('build')) && /scripts\/parts\.mjs list api\/src\/Tyrebiter\.Api\/Security\/parts\.json/.test(job('build')));
ok('and sent from where nothing anybody else wrote is run', /id-token: write/.test(job('ship')) && !/docker build |npm |ng build|dotnet /.test(job('ship')) && /needs: \[ready, build\]/.test(job('ship')));
ok('each signed by what is in it, in both cities, before the updater has it', /signed "\$is"/.test(job('ship')) && /signed "\$OTHER\/\$name@\$\{is#\*@\}"/.test(job('ship')) && job('ship').indexOf('signed "$is"') < job('ship').indexOf('To the updater'));
ok('nothing kept from an earlier run is used to make one', !/actions\/cache|cache:/.test(ship));
ok('a job that can sign in to Google runs nothing that was installed', flows.filter(([, t]) => /id-token: write/.test(t)).every(([f, t]) => f === 'claude.yml' || !/npm ci|npm install/.test(t)));

// ---- the images
for (const f of ['api/Dockerfile', 'web/Dockerfile']) {
  const text = read(f), images = imageParts(text);
  ok(`${f}: built on the very images it names`, images.length === 2 && images.every((p) => p.holds), images.map((p) => `${p.name}:${p.version}`).join());
  const runs = [...text.matchAll(/^RUN (.*)$/gm)].map((m) => m[1]);
  ok(`${f}: once its packages are in, nothing can reach the internet`, runs.length === 2 && /^(?:npm ci --ignore-scripts|dotnet restore .*--locked-mode)/.test(runs[0]) && runs[1].startsWith('--network=none '), runs.join(' | '));
}
ok('what runs in front of people has no shell to look round with', /^FROM gcr\.io\/distroless\/[^\n]*:nonroot@/m.test(read('web/Dockerfile')) && /^FROM mcr\.microsoft\.com\/dotnet\/aspnet:[^\n]*chiseled/m.test(read('api/Dockerfile')));
ok('an image is read whole', imageParts(`FROM --platform=linux/amd64 a.b/c/d:1.2-x@${D} AS build\nFROM build\nFROM e:5\n`).map((p) => `${p.name}|${p.version}|${!!p.holds}`).join() === 'a.b/c/d|1.2-x|true,e|5|false');

// ---- and Google starts nothing else
const infra = fs.readdirSync(new URL('../../infra', import.meta.url)).filter((f) => f.endsWith('.tf')).map((f) => read(`infra/${f}`)).join('\n');
const servers = [...infra.matchAll(/^resource "google_cloud_run_v2_(?:service|job)" "(\w+)" \{\n([\s\S]*?)^\}/gm)];
ok('everything that runs there has to be signed', servers.length === 7 && servers.every((m) => /^  binary_authorization \{\n    use_default = true\n  \}/m.test(m[2])), servers.filter((m) => !/binary_authorization/.test(m[2])).map((m) => m[1]).join());
ok("and only GitHub's own account for it, from main, can have one signed", /resource "google_kms_crypto_key_iam_member" "ship"/.test(infra) && (infra.match(/roles\/cloudkms\.signer\w*/g) ?? []).length === 1 && /evaluation_mode\s+= local\.signed \? "REQUIRE_ATTESTATION" : "ALWAYS_ALLOW"/.test(infra) && /enforcement_mode\s+= "ENFORCED_BLOCK_AND_AUDIT_LOG"/.test(infra));

// ---- the lists themselves
const all = everyPart();
const by = (kind) => all.filter((p) => p.kind === kind);
ok('every list is there', LISTS.every((l) => fs.existsSync(new URL(`../../${l.file}`, import.meta.url))), LISTS.filter((l) => !fs.existsSync(new URL(`../../${l.file}`, import.meta.url))).map((l) => l.file).join());
ok('every kind of part is in them', ['npm', 'NuGet', 'Maven', 'Swift', 'Terraform', 'image'].every((k) => by(k).length > 0), ['npm', 'NuGet', 'Maven', 'Swift', 'Terraform', 'image'].map((k) => `${k} ${by(k).length}`).join());
ok('each says what it has to add up to', all.every((p) => p.holds || p.within), all.filter((p) => !p.holds && !p.within).slice(0, 5).map((p) => `${p.in}: ${p.name} ${p.version}`).join());
ok("npm's come from npm, by a hash nobody can make another for", by('npm').every((p) => p.within || (p.from.startsWith('https://registry.npmjs.org/') && p.holds.startsWith('sha512-'))), by('npm').filter((p) => !p.from.startsWith('https://registry.npmjs.org/')).slice(0, 5).map((p) => p.name).join());
ok("NuGet's come from nuget.org alone", /<clear \/>/.test(read('api/nuget.config')) && (read('api/nuget.config').match(/<add key=/g) ?? []).length === 1 && /RestoreLockedMode Condition="'\$\(CI\)' == 'true'">true</.test(read('api/Directory.Build.props')));
ok("Gradle's are checked as they're fetched", /<verify-metadata>true<\/verify-metadata>/.test(read('android/gradle/verification-metadata.xml')) && /^distributionSha256Sum=[0-9a-f]{64}$/m.test(read('android/gradle/wrapper/gradle-wrapper.properties')));
// (every part the app's own list names is in there, at that version)
const versions = Object.fromEntries([...read('android/gradle/libs.versions.toml').split('[libraries]')[0].matchAll(/^(\w+) = "([^"]+)"/gm)].map((m) => [m[1], m[2]]));
const libs = [...read('android/gradle/libs.versions.toml').matchAll(/group = "([^"]+)", name = "([^"]+)", version\.ref = "(\w+)"/g)].map((m) => `${m[1]}:${m[2]} ${versions[m[3]]}`);
ok("each of the Android app's own parts is one that's checked", libs.length > 15 && libs.every((l) => by('Maven').some((p) => `${p.name} ${p.version}` === l)), libs.filter((l) => !by('Maven').some((p) => `${p.name} ${p.version}` === l)).join());
ok('what runs in front of people is told from what only builds it', all.some((p) => p.ships && p.in === 'API' && p.name === 'Npgsql') && all.some((p) => p.ships && p.in === 'website' && p.name === '@angular/core') && !all.some((p) => p.ships && ['the first website', 'the first app', 'Terraform', "the API's tests"].includes(p.in)));

// ---- kept up to date
const bot = read('.github/dependabot.yml');
ok('GitHub offers newer ones of every kind', ['npm', 'nuget', 'gradle', 'docker', 'terraform', 'github-actions'].every((e) => bot.includes(`package-ecosystem: ${e}`)) && ['"/web"', '"/api"', '"/android"', '"/infra"', '"/watcher"', '["/api", "/web"]'].every((d) => bot.includes(d)));
ok('and never one that has only just come out', bot.split('- package-ecosystem:').slice(1).filter((x) => !x.includes('"/mobile"')).every((x) => x.includes(`cooldown: { default-days: ${WAIT_DAYS} }`)));
ok('every change is asked about', ['new "$BASE"', 'known', 'pins'].every((x) => read('.github/workflows/ci.yml').includes(`node scripts/parts.mjs ${x}`)));

// ---- reading each kind
ok("npm's", JSON.stringify(npmParts(JSON.stringify({ packages: { '': { version: '1' }, 'node_modules/@a/b': { version: '2.0.0', integrity: 'sha512-x', dev: true, hasInstallScript: true }, 'node_modules/c/node_modules/d': { version: '3.1.0', integrity: 'sha512-y' }, 'node_modules/e': { link: true, resolved: 'x' } } })).map((p) => [p.name, p.version, p.builds, p.scripts])) === '[["@a/b","2.0.0",true,true],["d","3.1.0",false,false]]');
ok("NuGet's", JSON.stringify(nugetParts(JSON.stringify({ dependencies: { 'net10.0': { A: { type: 'Direct', resolved: '1.2', contentHash: 'h' }, mine: { type: 'Project' } } } })).map((p) => [p.name, p.version, p.holds])) === '[["A","1.2","h"]]');
ok("Gradle's", JSON.stringify(gradleParts('<component group="a.b" name="c" version="1"><artifact name="c-1.aar"><sha256 value="ff"/></artifact></component>').map((p) => [p.name, p.version, p.holds])) === '[["a.b:c","1","ff"]]');
ok("Swift's", JSON.stringify(swiftParts(`  S:\n    url: https://github.com/s/t\n    # why\n    revision: ${A} # 1.2.3\n  U:\n    url: https://github.com/u/v\n    from: 2.0.0\n`).map((p) => [p.name, p.version, !!p.holds])) === '[["s/t","1.2.3",true],["u/v","2.0.0",false]]');
ok("Terraform's", JSON.stringify(terraformParts('provider "r/h/google" {\n  version     = "8.1"\n  constraints = "~> 8"\n  hashes = [\n    "h1:abc=",\n  ]\n}\n').map((p) => [p.name, p.version, p.holds])) === '[["r/h/google","8.1","h1:abc="]]');

// ---- what's new, and how long it's been out
const now = Date.parse('2027-01-10T00:00:00Z'), part = { kind: 'npm', name: 'x', version: '1.0.1' };
ok('the same part somewhere else is not a new one', newParts([{ ...part, in: 'a' }, { ...part, in: 'b' }, { ...part, version: '1.0.0' }], [{ ...part, version: '1.0.0' }]).length === 1);
ok('a week, to the moment', oldEnough(part, '2027-01-03T00:00:00Z', now) && !oldEnough(part, '2027-01-03T00:00:01Z', now));
ok("one nobody can say the day of isn't let in", !oldEnough(part, null, now));
ok("unless somebody's said why it can't wait", oldEnough(part, '2027-01-09T00:00:00Z', now, [{ name: 'x', version: '1.0.1', why: 'the fix for GHSA-x, being used' }]) && !oldEnough(part, '2027-01-09T00:00:00Z', now, [{ name: 'x', version: '1.0.1', why: 'x' }]) && !oldEnough(part, '2027-01-09T00:00:00Z', now, [{ name: 'x', version: '1.0.2', why: 'the fix for GHSA-x, being used' }]));

// ---- what's known against one
ok("a trap's a trap whatever it's listed as", howBad({ id: 'MAL-2026-1' }) === 'trap' && howBad({ id: 'GHSA-x', aliases: ['MAL-2026-1'], database_specific: { severity: 'LOW' } }) === 'trap');
ok('how bad, as whoever listed it says', howBad({ id: 'G', database_specific: { severity: 'MODERATE' } }) === 'moderate' && howBad({ id: 'G', database_specific: { severity: 'CRITICAL' } }) === 'critical' && howBad({ id: 'G' }) === 'unsaid');
ok('what stops a change', stops({ ships: false }, 'trap') && stops({ ships: true }, 'high') && stops({ ships: true }, 'unsaid') && !stops({ ships: true }, 'moderate') && !stops({ ships: false }, 'critical'));
{
  const asked = [];
  const answers = async (url, o) => {
    asked.push([url, o?.body && JSON.parse(o.body).queries]);
    return { ok: true, json: async () => (url.endsWith('querybatch') ? { results: [{ vulns: [{ id: 'GHSA-1' }] }, {}] } : { id: 'GHSA-1', summary: 'It falls over', database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'github.com/s/t' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.3.0' }] }] }] }) };
  };
  const found = await known([{ kind: 'Swift', name: 's/t', version: 'v1.2.3', ships: true }, { kind: 'NuGet', name: 'N', version: '2', ships: true }, { kind: 'Terraform', name: 'z', version: '1' }], answers);
  ok("asked by its own list's names", JSON.stringify(asked[0][1]) === '[{"version":"1.2.3","package":{"ecosystem":"SwiftURL","name":"github.com/s/t"}},{"version":"2","package":{"ecosystem":"NuGet","name":"N"}}]', JSON.stringify(asked[0][1]));
  ok('and said with what fixes it', found.length === 1 && found[0].bad === 'high' && found[0].fixed.join() === '1.3.0' && found[0].what === 'It falls over');
}

// ---- what GitHub's scanner finds in our own code
{
  const at = (uri, startLine) => [{ physicalLocation: { artifactLocation: { uri }, region: { startLine } } }];
  const sarif = { runs: [{ tool: { driver: { rules: [] }, extensions: [{ rules: [{ id: 'js/a', properties: { 'security-severity': '7.8' } }, { id: 'js/b', properties: { 'security-severity': '2.1' } }, { id: 'js/c', properties: {} }] }] },
    results: [{ ruleId: 'js/a', locations: at('x.ts', 3) }, { rule: { id: 'js/a' }, locations: at('y.ts', 4) }, { ruleId: 'js/b', locations: at('y.ts', 5) }, { ruleId: 'js/c', locations: at('z.ts', 1) }] }] };
  const found = foundIn(sarif), before = judge(found, []), one = judge(found, [{ rule: 'js/a', file: 'x.ts', why: '' }]), both = judge(found, [{ rule: 'js/a', file: 'x.ts', why: '' }, { rule: 'js/a', file: 'y.ts', why: '' }]);
  ok('scanned: each is read with how bad it is and where', found.map((f) => `${f.rule} ${f.bad} ${f.file}:${f.line}`).join() === 'js/a 7.8 x.ts:3,js/a 7.8 y.ts:4,js/b 2.1 y.ts:5,js/c 0 z.ts:1');
  ok("scanned: one that matters stops a version going up until somebody's been through it, and a small one doesn't", !before.ok && !one.ok && both.ok && /^1 to go through/.test(one.lines.at(-1)) && both.lines[0] === 'js/a (7.8 out of 10): 2, 2 gone through already');
  ok('scanned: how many is said, never where, as anybody can read it', ![before, one].some((j) => /\.ts/.test(j.lines.join(' '))));
  ok('scanned: nothing at all is fine', judge(foundIn({ runs: [{ tool: { driver: {} }, results: [] }] })).ok);
  ok("scanned: each that isn't a hole says why, and is still there", KNOWN.every((k) => k.why.length >= 40 && fs.existsSync(new URL(`../../${k.file}`, import.meta.url)) && /^(?:js|cs|actions)\//.test(k.rule)), KNOWN.map((k) => k.file).join());
  const scan = read('.github/workflows/codeql.yml');
  ok('scanned: the website, the API and the workflows, in full, and read before a version goes', /language: \[javascript-typescript, csharp, actions\]/.test(scan) && /output: found\n/.test(scan) && /run: node scripts\/scan-found\.mjs found/.test(scan) && !/continue-on-error/.test(scan));
}

console.log(`builtfrom: ${pass} passed, ${fails.length} failed`);
fails.forEach((f) => console.log('FAIL: ' + f));
process.exit(fails.length ? 1 : 0);
