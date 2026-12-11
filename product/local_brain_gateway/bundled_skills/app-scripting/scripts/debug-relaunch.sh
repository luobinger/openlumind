#!/bin/bash
# Mac: open an app built on a web engine (Electron, CEF, Qt WebEngine) with a Chromium debugging port, so the browser tool
# can attach to it and work with its page elements (read the text, click a button by what it is) instead of pixels.
#
#   bash debug-relaunch.sh <app name | /path/App.app>             open it with a debugging port (it must not be running)
#   bash debug-relaunch.sh <app> --restart                         it is running: quit it the normal way, reopen with the port
#   bash debug-relaunch.sh <app> --restore                         quit it and reopen it without the port
#   bash debug-relaunch.sh <app> --quit                            quit it (it was not running before this task)
#
# Exit status is the answer: 0 the port answers (the last line is the attach call to make); 2 no such app, or not built on
# a web engine (use the app tool on its window); 3 it is running and --restart was not given (nothing was touched);
# 4 it opened but no debugging port answered (the app turns it off: use the app tool); 5 it did not quit (a dialog, unsaved
# work, or it keeps running in the menu bar: ask the user to quit it); 1 something else failed.
#
# Never force-quits: a quit the app refuses is the user's to resolve. Written for the bash 3.2 that macOS ships.
# OPENLUMIND_APPS_DIRS (colon-separated) and OPENLUMIND_RELAUNCH_WAIT (seconds for each wait) exist only for the tests.
set -u
QUIT_TRIES=40   # 20 s for the app to quit
PORT_TRIES=80   # 40 s for the port to answer (a big Electron app on a slow disk takes 10-20 s)
if [ -n "${OPENLUMIND_RELAUNCH_WAIT:-}" ]; then QUIT_TRIES=$((OPENLUMIND_RELAUNCH_WAIT * 2)); PORT_TRIES=$((OPENLUMIND_RELAUNCH_WAIT * 2)); fi
TARGET="${1:-}"
MODE="${2:-}"
[ -n "$TARGET" ] || { echo "usage: bash debug-relaunch.sh <app name | /path/App.app> [--restart | --restore]" >&2; exit 1; }
case "$MODE" in ""|--restart|--restore|--quit) ;; *) echo "unknown option $MODE (use --restart, --restore or --quit)" >&2; exit 1 ;; esac

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
plist() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Contents/Info.plist" 2>/dev/null; }

# --- which app ---------------------------------------------------------------------------------------------------------
APP=""
if [ -d "$TARGET" ] && [ -f "$TARGET/Contents/Info.plist" ]; then
  APP="$(cd "$TARGET" && pwd)"
else
  want="$(lower "${TARGET%.app}")"
  CANDIDATES=()
  IFS=: read -r -a ROOTS <<< "${OPENLUMIND_APPS_DIRS:-/Applications:$HOME/Applications:/System/Applications}"
  for root in "${ROOTS[@]}"; do
    for app in "$root"/*.app "$root"/*/*.app; do [ -d "$app" ] && CANDIDATES+=("$app"); done
  done
  # The folder name first, then the names the app shows (Info.plist, and its Chinese localization: 百度网盘, 飞书, ...).
  for app in "${CANDIDATES[@]}"; do
    [ "$(lower "$(basename "$app" .app)")" = "$want" ] && { APP="$app"; break; }
  done
  if [ -z "$APP" ]; then
    for app in "${CANDIDATES[@]}"; do
      names="$(plist "$app" CFBundleDisplayName; echo; plist "$app" CFBundleName)"
      for lp in "$app"/Contents/Resources/zh_CN.lproj "$app"/Contents/Resources/zh-Hans.lproj "$app"/Contents/Resources/zh_TW.lproj "$app"/Contents/Resources/zh-Hant.lproj; do
        [ -f "$lp/InfoPlist.strings" ] && names="$names
$(plutil -p "$lp/InfoPlist.strings" 2>/dev/null | sed -n 's/.*"CFBundle\(Display\)\{0,1\}Name" => "\(.*\)"$/\2/p')"
      done
      while IFS= read -r n; do
        [ -n "$n" ] && [ "$(lower "$n")" = "$want" ] && { APP="$app"; break 2; }
      done <<< "$names"
    done
  fi
  if [ -z "$APP" ]; then
    hits=()
    for app in "${CANDIDATES[@]}"; do
      case "$(lower "$(basename "$app" .app)")" in *"$want"*) hits+=("$app") ;; esac
    done
    [ "${#hits[@]}" -eq 1 ] && APP="${hits[0]}"
    if [ "${#hits[@]}" -gt 1 ]; then
      echo "\"$TARGET\" matches several apps; pass the full path of one:"; printf '  %s\n' "${hits[@]}"; exit 2
    fi
  fi
fi
[ -n "$APP" ] || { echo "No app called \"$TARGET\" in /Applications or ~/Applications. Pass the full path (/Applications/Name.app)."; exit 2; }

BID="$(plist "$APP" CFBundleIdentifier)"
FW="$APP/Contents/Frameworks"
ENGINE=""
if ls "$FW" 2>/dev/null | grep -qiE '^(Electron Framework|Chromium Embedded Framework|.*Chrom(e|ium) Framework|.*Edge Framework)\.framework$'; then
  ENGINE="chromium"
elif ls "$FW" 2>/dev/null | grep -qiE '^QtWebEngineCore\.framework$'; then
  ENGINE="qt"
fi
if [ -z "$ENGINE" ]; then
  echo "$(basename "$APP" .app) is not built on a web engine (no Electron / CEF / Chromium / Qt WebEngine framework inside): there are no page elements to attach to. Work on its window with the app tool."
  exit 2
fi

# --- is it running, and does it already have a port? -----------------------------------------------------------------
pids() { ps -Ao pid=,args= | while read -r pid args; do case "$args" in "$APP/Contents/MacOS/"*|*" $APP/Contents/MacOS/"*) echo "$pid" ;; esac; done; }
answers() { curl -s -m 2 "http://127.0.0.1:$1/json/version" 2>/dev/null | grep -q '"webSocketDebuggerUrl"'; }
port_of_running() {
  for pid in $(pids); do
    ps -o args= -p "$pid" | tr ' ' '\n' | sed -n 's/^"\{0,1\}--remote-debugging-port=\([0-9][0-9]*\).*/\1/p' | head -1
  done | head -1
}
attach_line() {
  echo "The debugging port answers on 127.0.0.1:$1. Pages in $(basename "$APP" .app):"
  # Embedded pages (<webview>) too: in many apps the main window is only a frame and the real screen is one of those.
  # Cut to one short line each: a splash page can be a data: URL of several kilobytes.
  curl -s -m 3 "http://127.0.0.1:$1/json/list" | tr -d '\n' | tr '{' '\n' | grep -E '"type": *"(page|webview)"' \
    | sed -n 's/.*"title": *"\([^"]*\)".*"type": *"\([a-z]*\)".*"url": *"\([^"]*\)".*/  [\2] \1  \3/p' | cut -c1-150 | head -8
  echo "The port stays open until the app quits; anything on this computer can drive the app through it meanwhile. When done: --restore if it was running before, --quit if you opened it for this task."
  echo "browser(action=\"attach\", port=$1)"
  exit 0
}

quit_app() {
  [ -n "$(pids)" ] || return 0
  local who="application \"$APP\""
  [ -n "$BID" ] && who="application id \"$BID\""
  # The quit Apple Event is Cmd-Q: the app saves or asks about unsaved work itself. macOS asks the user once whether
  # OpenLumind may send it (Automation permission); a "no" comes back as error -1743.
  said="$(osascript -e "with timeout of 15 seconds" -e "tell $who to quit" -e "end timeout" 2>&1 >/dev/null)"
  case "$said" in
    *-1743*|*"Not authorized"*|*"not allowed"*)
      echo "macOS did not let OpenLumind ask $(basename "$APP" .app) to quit (Automation permission, System Settings > Privacy & Security > Automation)."
      echo "Quit it from its own menu with the app tool, or ask the user to, then run this again."
      exit 5 ;;
  esac
  for _ in $(seq 1 "$QUIT_TRIES"); do
    [ -n "$(pids)" ] || return 0
    sleep 0.5
  done
  echo "$(basename "$APP" .app) did not quit within $((QUIT_TRIES / 2)) s: it is showing a dialog (unsaved work?), refused, or keeps running in the menu bar."
  echo "Nothing was forced. Ask the user to quit it (or save what is open), then run this again."
  exit 5
}

running="$(pids)"
if [ "$MODE" = "--quit" ]; then
  [ -n "$running" ] || { echo "$(basename "$APP" .app) is not running."; exit 0; }
  quit_app
  echo "$(basename "$APP" .app) quit; its debugging port is closed."
  exit 0
fi
if [ "$MODE" = "--restore" ]; then
  [ -n "$running" ] || { echo "$(basename "$APP" .app) is not running: no debugging port is open, nothing to restore."; exit 0; }
  quit_app
  open -g "$APP" || { echo "could not reopen $APP" >&2; exit 1; }
  echo "$(basename "$APP" .app) reopened without a debugging port."
  exit 0
fi

if [ -n "$running" ]; then
  existing="$(port_of_running)"
  if [ -n "$existing" ] && answers "$existing"; then attach_line "$existing"; fi
  if [ "$MODE" != "--restart" ]; then
    echo "$(basename "$APP" .app) is running without a debugging port. Reopening it closes its windows: anything in progress"
    echo "(an upload or download, a call, unsaved text) stops. Check with the user, then run this again with --restart."
    exit 3
  fi
  quit_app
fi

# --- open it with a free port ----------------------------------------------------------------------------------------
PORT=""
for _ in $(seq 1 30); do
  p=$((41100 + RANDOM % 900))
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then PORT="$p"; break; fi
done
[ -n "$PORT" ] || { echo "no free port found in 41100-41999" >&2; exit 1; }

if [ "$ENGINE" = "qt" ]; then
  # Qt WebEngine reads its debugging address from the environment, not the command line.
  open -g --env "QTWEBENGINE_REMOTE_DEBUGGING=127.0.0.1:$PORT" "$APP" || { echo "could not open $APP" >&2; exit 1; }
else
  open -g "$APP" --args "--remote-debugging-port=$PORT" || { echo "could not open $APP" >&2; exit 1; }
fi
for _ in $(seq 1 "$PORT_TRIES"); do
  answers "$PORT" && attach_line "$PORT"
  sleep 0.5
done
echo "$(basename "$APP" .app) is open, but nothing answered on debugging port $PORT within $((PORT_TRIES / 2)) s: this app turns the port off"
echo "(or is still starting). Work on its window with the app tool instead."
exit 4
