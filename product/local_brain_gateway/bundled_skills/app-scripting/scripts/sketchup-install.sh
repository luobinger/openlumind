#!/bin/bash
# Mac: put the OpenLumind bridge into every SketchUp on this computer, then say what is left before it answers.
#
#   bash sketchup-install.sh            install / update, report
#   bash sketchup-install.sh --launch   also open SketchUp if it is not running and wait up to 90 s for the bridge
#
# Exit status is the answer: 0 the bridge answers on 127.0.0.1:47621 now; 3 installed but not answering yet (the last
# lines say what to do); 2 no SketchUp desktop app here; 1 something failed.
# Written for the bash 3.2 that macOS ships (no mapfile, no associative arrays).
# OPENLUMIND_APPS_DIRS (colon-separated, default /Applications:~/Applications) and OPENLUMIND_SKETCHUP_PORT exist only for the tests.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
BRIDGE="$HERE/../bridges/sketchup.rb"
PORT="${OPENLUMIND_SKETCHUP_PORT:-47621}"
AUTH="$HOME/.openlumind/app-bridges/auth-header"
LAUNCH=0
[ "${1:-}" = "--launch" ] && LAUNCH=1

[ -f "$BRIDGE" ] || { echo "bridge file missing: $BRIDGE" >&2; exit 1; }

# SketchUp installs as /Applications/SketchUp 20XX/SketchUp.app (LayOut and Style Builder sit next to it).
APPS=()
IFS=: read -r -a ROOTS <<< "${OPENLUMIND_APPS_DIRS:-/Applications:$HOME/Applications}"
for root in "${ROOTS[@]}"; do
  for app in "$root"/SketchUp\ 20*/SketchUp.app; do
    [ -d "$app" ] && APPS+=("$app")
  done
done
if [ "${#APPS[@]}" -eq 0 ]; then
  echo "No SketchUp desktop app on this Mac (looked for /Applications/SketchUp 20XX/SketchUp.app)."
  echo "Ruby bridges need SketchUp Pro / Studio for desktop. SketchUp for Web and SketchUp Go run no Ruby."
  exit 2
fi

year_of() { basename "$(dirname "$1")" | sed -n 's/.*\(20[0-9][0-9]\).*/\1/p'; }
plugins_of() { echo "$HOME/Library/Application Support/SketchUp $1/SketchUp/Plugins"; }

NEWEST=""
for app in "${APPS[@]}"; do
  year="$(year_of "$app")"
  [ -n "$year" ] || continue
  dir="$(plugins_of "$year")"
  dest="$dir/openlumind_bridge.rb"
  mkdir -p "$dir" || { echo "could not create $dir" >&2; exit 1; }
  if cmp -s "$BRIDGE" "$dest"; then
    echo "SketchUp $year: bridge already in $dest"
  else
    cp "$BRIDGE" "$dest" || { echo "could not copy the bridge to $dest" >&2; exit 1; }
    echo "SketchUp $year: bridge installed as $dest"
  fi
  if [ -z "$NEWEST" ] || [ "$year" \> "$(year_of "$NEWEST")" ]; then NEWEST="$app"; fi
done

answering() {
  [ -f "$AUTH" ] || return 1
  [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' -H @"$AUTH" "http://127.0.0.1:$PORT/ping" 2>/dev/null)" = "200" ]
}

say_ok() {
  echo "The bridge answers on 127.0.0.1:$PORT: $(curl -s -m 3 -H @"$AUTH" "http://127.0.0.1:$PORT/ping")"
  exit 0
}

answering && say_ok

RUNNING="$(pgrep -f '/SketchUp.app/Contents/MacOS/SketchUp' | head -1)"
if [ -n "$RUNNING" ]; then
  open_app="$(ps -o command= -p "$RUNNING" | sed -n 's|^\(.*/SketchUp.app\)/Contents/MacOS/SketchUp.*|\1|p')"
  year="$(year_of "${open_app:-$NEWEST}")"
  echo "SketchUp ${year} is open, but the bridge is not running in it (SketchUp only loads Plugins when it starts)."
  echo "Start it without restarting: in SketchUp open the Ruby Console (Window menu in older versions, Extensions > Developer in newer ones) and run:"
  echo "  load \"$(plugins_of "$year")/openlumind_bridge.rb\""
  echo "Or ask the user to quit and reopen SketchUp (save their work first)."
  exit 3
fi

if [ "$LAUNCH" -eq 0 ]; then
  echo "SketchUp is not open. Open it (the bridge starts with it): open \"$NEWEST\" — or run this script with --launch."
  exit 3
fi

open "$NEWEST" || { echo "could not open $NEWEST" >&2; exit 1; }
echo "Opening $NEWEST, waiting for the bridge..."
for _ in $(seq 1 90); do
  answering && say_ok
  sleep 1
done
echo "SketchUp is starting but the bridge has not answered in 90 s. Look at SketchUp's window: a sign-in or license"
echo "screen (signing in is the user's to do), the welcome screen (pick a template), or a list of unidentified"
echo "extensions to approve. If SketchUp is fully open and still nothing answers, its extension loading policy blocked"
echo "the unsigned bridge: load it from the Ruby Console as above, or ask the user to approve it."
exit 3
