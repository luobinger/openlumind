#!/usr/bin/env bash
# OpenLumind local brain gateway pointed at a CUSTOM model (default: local magpie).
# Client base_url = http://127.0.0.1:${PORT:-8787}/v1
set -eu
cd "$(dirname "$0")"
export PROMPTS_DIR="${PROMPTS_DIR:-$HOME/projects/10.openlumind/product/sources/Devin-Desktop-0908/server/prompts}"
export KNOWLEDGE_DIR="${KNOWLEDGE_DIR:-$HOME/projects/10.openlumind/product/sources/Devin-Desktop-0908/server/knowledge}"
export UPSTREAM_BASE="${UPSTREAM_BASE:-http://127.0.0.1:3425/v1}"
export UPSTREAM_KEY="${UPSTREAM_KEY:-magpie}"
export UPSTREAM_MODEL="${UPSTREAM_MODEL:-grok/grok-4.7@500k}"
export PORT="${PORT:-8787}"
export GATEWAY_TRUST_ENV="${GATEWAY_TRUST_ENV:-0}"   # local direct; ignore host proxy env

# 重复启动时复用已健康的本地大脑。旧脚本直接 exec uvicorn，端口被自己占用时
# 报 Errno 48 后退出；实际服务仍在跑，用户误以为启动失败。
if curl -s -m 2 "http://127.0.0.1:${PORT}/health" 2>/dev/null | grep -q '"gateway":"local-brain"'; then
  if [ "${OPENLUMIND_RESTART:-0}" = "1" ]; then
    OLD_PID=$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)
    if [ -n "${OLD_PID}" ]; then
      echo "[local-brain-gateway] restarting; killing old pid ${OLD_PID}"
      kill ${OLD_PID}
      sleep 1
    fi
  else
    echo "[local-brain-gateway] already healthy on 127.0.0.1:${PORT}; reuse it (OPENLUMIND_RESTART=1 to restart)"
    exit 0
  fi
fi

# 端口被非本服务占用时明确报出持有者，避免只丢一个 Errno 48。
if lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[local-brain-gateway] port ${PORT} is occupied by another process:" >&2
  lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >&2 || true
  exit 1
fi

exec ./.venv/bin/python gateway.py
