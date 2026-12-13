#!/usr/bin/env bash
# Provision the per-user skill runtime under ~/.openlumind/skill-runtime/.
#
# Skills that ship code (audio synthesis, blender bridges, media tooling) expect a
# runtime next to the app, not whatever happens to be on PATH. MDO ships one; OL
# previously used the system ffmpeg and the frozen gateway, so those skills failed
# on a machine without the exact binaries.
#
# This script is idempotent and safe to re-run:
#   bin/ffmpeg   — prefer a user-provided ffmpeg (PATH or --ffmpeg), else report it
#                  missing (we do NOT curl arbitrary URLs).
#   node/        — the audio dependency set (generaluser / spessasynth_core); installs
#                  with `npm ci` unless --offline.
#   py/          — a uv (or python3 -m venv) environment; skippable with --no-python.
#
# It never silently degrades: a missing required component prints why and exits
# non-zero; `--check` only reports and never writes.
set -euo pipefail

RUNTIME_DIR="${OPENLUMIND_SKILL_RUNTIME:-$HOME/.openlumind/skill-runtime}"
OFFLINE=0
CHECK=0
NO_PYTHON=0
FFMPEG_SRC=""

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
  echo
  echo "Usage: $0 [--runtime DIR] [--check] [--offline] [--no-python] [--ffmpeg PATH]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --runtime) RUNTIME_DIR="$2"; shift 2 ;;
    --check) CHECK=1; shift ;;
    --offline) OFFLINE=1; shift ;;
    --no-python) NO_PYTHON=1; shift ;;
    --ffmpeg) FFMPEG_SRC="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

BIN_DIR="$RUNTIME_DIR/bin"
NODE_DIR="$RUNTIME_DIR/node"
PY_DIR="$RUNTIME_DIR/py"

status=0
note() { printf '%s\n' "$*"; }
fail() { printf 'MISSING: %s\n' "$*" >&2; status=1; }

# ---- ffmpeg ----------------------------------------------------------------
ffmpeg_ok() { [ -x "$BIN_DIR/ffmpeg" ] && "$BIN_DIR/ffmpeg" -version >/dev/null 2>&1; }

provision_ffmpeg() {
  if ffmpeg_ok; then return 0; fi
  local src=""
  if [ -n "$FFMPEG_SRC" ] && [ -x "$FFMPEG_SRC" ]; then
    src="$FFMPEG_SRC"
  elif command -v ffmpeg >/dev/null 2>&1; then
    src="$(command -v ffmpeg)"
  fi
  if [ -z "$src" ]; then
    fail "ffmpeg not found on PATH; pass --ffmpeg /path/to/ffmpeg or install it, then re-run"
    return 1
  fi
  mkdir -p "$BIN_DIR"
  ln -sf "$src" "$BIN_DIR/ffmpeg" 2>/dev/null || cp -f "$src" "$BIN_DIR/ffmpeg"
  note "ffmpeg -> $src"
}

# ---- node audio deps --------------------------------------------------------
provision_node() {
  if [ -d "$NODE_DIR/node_modules" ] && [ -f "$NODE_DIR/package-lock.json" ]; then
    return 0
  fi
  mkdir -p "$NODE_DIR"
  if [ ! -f "$NODE_DIR/package.json" ]; then
    cat >"$NODE_DIR/package.json" <<'JSON'
{
  "private": true,
  "dependencies": {
    "generaluser": "^1.47.1",
    "spessasynth_core": "^4.3.22"
  }
}
JSON
  fi
  if [ "$OFFLINE" = "1" ]; then
    note "offline: skipped npm ci for audio deps (node/)"
    return 0
  fi
  if ! command -v npm >/dev/null 2>&1; then
    fail "npm not found; cannot install audio deps into node/"
    return 1
  fi
  ( cd "$NODE_DIR" && npm ci --no-audit --no-fund ) || { fail "npm ci failed in $NODE_DIR"; return 1; }
  note "installed audio deps into node/"
}

# ---- python env -------------------------------------------------------------
provision_python() {
  if [ "$NO_PYTHON" = "1" ]; then return 0; fi
  if [ -d "$PY_DIR" ] && { [ -x "$PY_DIR/bin/python" ] || [ -x "$PY_DIR/bin/python3" ]; }; then
    return 0
  fi
  if command -v uv >/dev/null 2>&1; then
    ( cd "$RUNTIME_DIR" && uv venv "$PY_DIR" ) || { fail "uv venv failed"; return 1; }
    note "python env (uv) at py/"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -m venv "$PY_DIR" || { fail "python3 -m venv failed"; return 1; }
    note "python env (venv) at py/"
  else
    fail "neither uv nor python3 found; cannot create py/"
    return 1
  fi
}

if [ "$CHECK" = "1" ]; then
  ffmpeg_ok || fail "ffmpeg not provisioned in $BIN_DIR"
  [ -d "$NODE_DIR/node_modules" ] || fail "audio deps not installed in $NODE_DIR/node_modules"
  if [ "$NO_PYTHON" != "1" ]; then
    { [ -x "$PY_DIR/bin/python" ] || [ -x "$PY_DIR/bin/python3" ]; } || fail "python env not provisioned in $PY_DIR"
  fi
  if [ "$status" = "0" ]; then note "OK: skill runtime present at $RUNTIME_DIR"; fi
  exit "$status"
fi

mkdir -p "$RUNTIME_DIR"
provision_ffmpeg || true
provision_node || true
provision_python || true

if [ "$status" != "0" ]; then
  printf '\nskill runtime is INCOMPLETE at %s (see MISSING lines above)\n' "$RUNTIME_DIR" >&2
  exit "$status"
fi
printf '\nskill runtime ready at %s\n' "$RUNTIME_DIR"
