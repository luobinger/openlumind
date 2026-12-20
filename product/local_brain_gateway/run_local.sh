#!/usr/bin/env bash
# Foreground Python source gateway. Restart after edits by stopping this terminal's process first.
set -eu
cd "$(dirname "$0")"
umask 077
# brain.py uses legacy_resources/prompts and prefers product/server/knowledge.
# Leave PROMPTS_DIR and KNOWLEDGE_DIR unset unless the caller overrides them.
export OPENLUMIND_APPDATA="${OPENLUMIND_APPDATA:-$HOME/Library/Application Support/ai.openlumind.dev}"
export OPENLUMIND_SKILLS_DIR="${OPENLUMIND_SKILLS_DIR:-$HOME/.openlumind/skills}"
export HOST=127.0.0.1
export UPSTREAM_BASE="${UPSTREAM_BASE:-http://127.0.0.1:3425/v1}"
export UPSTREAM_KEY="${UPSTREAM_KEY:-magpie}"
export UPSTREAM_MODEL="${UPSTREAM_MODEL:-grok/grok-4.7@500k}"
export PORT="${PORT:-8787}"
export GATEWAY_TRUST_ENV="${GATEWAY_TRUST_ENV:-0}"

# A healthy listener could belong to the installed App. Never query or signal it;
# uvicorn's bind is still authoritative if a process wins the startup race.
if lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[local-brain-gateway] port ${PORT} occupied; stop your own foreground process or choose another PORT" >&2
  exit 1
fi
# Route the local source gateway through the explicit non-distributed legacy
# compatibility launcher so brain.py stays free of legacy resource defaults.
exec ./.venv/bin/python ../legacy-compat/gateway_profile.py --exec ./.venv/bin/python gateway.py
