#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# The wrapper is a source-mode helper; the packaged host is frozen. Keep the
# release log path byte-for-byte and give the explicit Next profile its own
# isolated log directory so a trial never writes under ~/.openlumind.
PROFILE="release"
PREV=""
for ARG in "$@"; do
  if [ "$PREV" = "--profile" ]; then
    PROFILE="$ARG"
  fi
  case "$ARG" in
    --profile=*) PROFILE="${ARG#--profile=}" ;;
  esac
  PREV="$ARG"
done
case "$PROFILE" in
  release) LOG_DIR="$HOME/.openlumind/logs" ;;
  next) LOG_DIR="$HOME/.openlumind-next/.openlumind/logs" ;;
  *) echo "unknown browser bridge profile: $PROFILE" >&2; exit 2 ;;
esac
mkdir -p "$LOG_DIR"
exec "$ROOT/product/local_brain_gateway/.venv/bin/python" \
  "$ROOT/product/openlumind_browser/native_host.py" "$@" \
  2>>"$LOG_DIR/native_host.err"
