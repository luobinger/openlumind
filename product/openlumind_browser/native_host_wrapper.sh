#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOG_DIR="$HOME/.openlumind/logs"
mkdir -p "$LOG_DIR"
exec "$ROOT/product/local_brain_gateway/.venv/bin/python" \
  "$ROOT/product/openlumind_browser/native_host.py" "$@" \
  2>>"$LOG_DIR/native_host.err"
