#!/bin/bash
# Opens the iPhone app's main screens on a simulator, with the phone set to light and then to dark, and photographs each
# one: into ios/build/pictures, or the folder named. A long screen's pictures sit side by side, down its length. It needs a
# Mac with Xcode and xcodegen. It fails, once the rest are drawn, when a screen stops the app or never finishes.
#
# DEVICE  another simulator's name ("iPad Pro 13-inch (M5)")
# TURNED  1: on its side
# SIZE    in a window of this many points in place of the whole screen ("834x1194", a smaller iPad's)
# ONLY    just the pictures whose names start with one of these ("Listing|Discover")
# LOOKS   just this look ("light")
# TEXT    with somebody's text this big ("accessibility-extra-large")
# STRONG  1: with Increase Contrast on
# WORDS   1: only what's wrong with the words: those cut short or broken in two, with a box round them, the whole way down each
#         screen (TEXT as big as it goes unless it's said)
# AUDIT   1: no pictures: Apple's own accessibility audit goes over each screen (ios/Audit), and what it finds is in audit.txt
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-$PWD/build/pictures}"
mkdir -p "$out"
xcodegen generate --quiet
if [ -n "${TURNED:-}" ]; then
  # an app that only goes on its side opens on its side
  for key in UISupportedInterfaceOrientations "UISupportedInterfaceOrientations~ipad"; do
    plutil -replace "$key" -json '["UIInterfaceOrientationLandscapeRight"]' Pictures/Info.plist
  done
  plutil -replace UIRequiresFullScreen -bool YES Pictures/Info.plist
fi

# the newest iOS here with that device, else the first of its kind
device=$(xcrun simctl list devices available --json | python3 -c '
import json, sys
want = sys.argv[1]
found = [(r, d) for r, ds in json.load(sys.stdin)["devices"].items() if "SimRuntime.iOS-" in r for d in ds]
found.sort(key=lambda x: [int(n) for n in x[0].split("iOS-")[1].split("-")], reverse=True)
named = [d for _, d in found if d["name"] == want] or [d for _, d in found if d["name"].startswith(want.split()[0])]
print(named[0]["name"], file=sys.stderr)
print(named[0]["udid"])' "${DEVICE:-iPhone 17}")

xcrun simctl boot "$device" 2>/dev/null || true
xcrun simctl bootstatus "$device" -b
[ -z "${WORDS:-}" ] || TEXT="${TEXT:-accessibility-extra-extra-extra-large}"
xcrun simctl ui "$device" content_size "${TEXT:-large}"
xcrun simctl ui "$device" increase_contrast "$([ -n "${STRONG:-}" ] && echo enabled || echo disabled)"
if [ -n "${AUDIT:-}" ]; then
  xcrun simctl ui "$device" appearance "$(cut -d' ' -f1 <<<"${LOOKS:-light}")"
  TEST_RUNNER_TYREBITER_AUDIT="$out" TEST_RUNNER_TYREBITER_ONLY="${ONLY:-}" xcodebuild test -project Tyrebiter.xcodeproj -scheme TyrebiterAudit \
    -destination "id=$device" -derivedDataPath build/derived CODE_SIGNING_ALLOWED=NO | grep -E '^looked at|things found|error:|TEST|\*\*' || true
  [ -f "$out/audit.txt" ] || { echo "It never got to the end."; exit 1; }
  cat "$out/audit.txt"
  [ ! -s "$out/audit.txt" ]
  exit
fi
xcodebuild build -quiet -project Tyrebiter.xcodeproj -scheme TyrebiterPictures -destination "id=$device" \
  -derivedDataPath build/derived CODE_SIGNING_ALLOWED=NO
xcrun simctl install "$device" build/derived/Build/Products/Debug-iphonesimulator/TyrebiterPictures.app

stopped=0
export SIMCTL_CHILD_TYREBITER_PICTURES="$out" SIMCTL_CHILD_TYREBITER_SIZE="${SIZE:-}" SIMCTL_CHILD_TYREBITER_ONLY="${ONLY:-}" SIMCTL_CHILD_TYREBITER_WORDS="${WORDS:-}"
for look in ${LOOKS:-light dark}; do
  xcrun simctl ui "$device" appearance "$look"
  from=0
  while :; do
    said=$(xcrun simctl launch --console-pty "$device" au.com.tyrebiter.pictures "$from" 2>&1 || true)
    echo "$said"
    if grep -q '^all drawn' <<<"$said"; then break; fi
    last=$(grep -oE '^drawing [0-9]+' <<<"$said" | tail -1 | grep -oE '[0-9]+' || true)
    if [ -z "$last" ]; then echo "The app didn't start."; exit 1; fi
    if grep -q '^gave up' <<<"$said"; then echo "Screen $last never finished ($look). Carrying on from the next."
    else echo "Screen $last stopped the app ($look). Carrying on from the next."; fi
    stopped=1
    from=$((last + 1))
  done
done
exit "$stopped"
