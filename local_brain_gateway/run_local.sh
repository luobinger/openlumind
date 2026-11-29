#!/usr/bin/env bash
# OpenLumind local brain gateway pointed at a CUSTOM model (default: local magpie).
# Client base_url = http://127.0.0.1:${PORT:-8787}/v1
set -eu
cd "$(dirname "$0")"
export PROMPTS_DIR="${PROMPTS_DIR:-$HOME/projects/10.openlumind/sources/Devin-Desktop-0908/server/prompts}"
export KNOWLEDGE_DIR="${KNOWLEDGE_DIR:-$HOME/projects/10.openlumind/sources/Devin-Desktop-0908/server/knowledge}"
export UPSTREAM_BASE="${UPSTREAM_BASE:-http://127.0.0.1:3425/v1}"
export UPSTREAM_KEY="${UPSTREAM_KEY:-magpie}"
export UPSTREAM_MODEL="${UPSTREAM_MODEL:-grok/grok-4.7@500k}"
export PORT="${PORT:-8787}"
export GATEWAY_TRUST_ENV="${GATEWAY_TRUST_ENV:-0}"   # local direct; ignore host proxy env
exec ./.venv/bin/python gateway.py
