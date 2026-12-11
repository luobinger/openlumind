#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export OPENLUMIND_DIST="${OPENLUMIND_DIST:-$ROOT/product/app/dist}"
PY="${OPENLUMIND_PYTHON:-$ROOT/product/local_brain_gateway/.venv/bin/python}"

bash "$ROOT/product/scripts/prepare_dist.sh" "$@"
"$PY" "$ROOT/product/release/frontend/patch_context_wave3.py" "$@"
"$PY" "$ROOT/product/release/frontend/patch_context_wave3.py" --check
bash "$ROOT/product/scripts/prepare_dist.sh" --check
node --input-type=module --check < "$OPENLUMIND_DIST/assets/ol_context_wave3.js"
