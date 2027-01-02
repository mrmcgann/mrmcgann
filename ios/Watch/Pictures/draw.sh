#!/bin/bash
# Opens the watch app's main screens on a simulator, one at a time, and photographs each: into ios/build/watch-pictures, or the
# folder named. A long screen has several, numbered down its length. It needs a Mac with Xcode and xcodegen. It fails, once
# the rest are drawn, when a screen stops the app.
#
# DEVICE  another simulator's name ("Apple Watch SE 3 (40mm)", the smallest)
# ONLY    just the pictures whose names start with one of these ("Listing|Bid")
# PAGES   how many screenfuls of each
# BIG     1: with somebody's words as big as a watch has them, and a box round any that are cut short or broken in two
set -euo pipefail
cd "$(dirname "$0")/../.."
out="${1:-$PWD/build/watch-pictures}"
app=au.com.tyrebiter.watchpictures
mkdir -p "$out"
xcodegen generate --quiet

# the newest watchOS here with that watch, else the first there is
device=$(xcrun simctl list devices available --json | python3 -c '
import json, sys
want = sys.argv[1]
found = [(r, d) for r, ds in json.load(sys.stdin)["devices"].items() if "SimRuntime.watchOS-" in r for d in ds]
found.sort(key=lambda x: [int(n) for n in x[0].split("watchOS-")[1].split("-")], reverse=True)
named = [d for _, d in found if d["name"] == want] or [d for _, d in found]
print(named[0]["name"], file=sys.stderr)
print(named[0]["udid"])' "${DEVICE:-Apple Watch Series 11 (46mm)}")

xcodebuild build -quiet -project Tyrebiter.xcodeproj -scheme TyrebiterWatchPictures -destination "id=$device" \
  -derivedDataPath build/derived-watch CODE_SIGNING_ALLOWED=NO
xcrun simctl boot "$device" 2>/dev/null || true
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" build/derived-watch/Build/Products/Debug-watchsimulator/TyrebiterWatchPictures.app

xcrun simctl launch --console-pty "$device" "$app" 2>&1 | grep '^picture ' | tr -d '\r' > "$out/list.txt" || true
cat "$out/list.txt"
[ -s "$out/list.txt" ] || { echo "The app didn't start."; exit 1; }

stopped=0
export SIMCTL_CHILD_TYREBITER_BIG="${BIG:-}"
while read -r _ n name; do
  if [ -n "${ONLY:-}" ] && ! grep -qE "^(${ONLY})" <<<"$name"; then continue; fi
  for ((page = 0; page < ${PAGES:-4}; page++)); do
    xcrun simctl terminate "$device" "$app" 2>/dev/null || true
    pid=$(xcrun simctl launch "$device" "$app" "$n" "$page" < /dev/null | grep -oE '[0-9]+$' || true)
    sleep "${WAIT:-4}"
    xcrun simctl io "$device" screenshot "$out/$name, $((page + 1)).png" < /dev/null 2> /dev/null || true
    # a simulator's apps are the Mac's own processes
    if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then echo "\"$name\" stopped the app."; stopped=1; break; fi
  done
done < "$out/list.txt"
exit "$stopped"
