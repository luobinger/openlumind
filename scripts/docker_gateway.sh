#!/usr/bin/env bash
# OpenLumind local-brain Docker gateway.
set -eu
cd "$(dirname "$0")/.."

case "${1:-start}" in
  start)
    echo "[openlumind-docker] stopping host gateway if present"
    OLD_PID=$(lsof -tiTCP:8787 -sTCP:LISTEN 2>/dev/null || true)
    if [ -n "${OLD_PID}" ]; then
      echo "  kill ${OLD_PID}"
      kill ${OLD_PID} || true
      sleep 1
    fi
    echo "[openlumind-docker] build + up"
    docker compose up -d --build local-brain
    ;;
  stop)
    docker compose stop local-brain
    ;;
  restart)
    docker compose restart local-brain
    ;;
  logs)
    docker compose logs -f local-brain
    ;;
  status)
    docker compose ps local-brain
    curl -s http://127.0.0.1:8787/health || true
    ;;
  *)
    echo "usage: $0 {start|stop|restart|logs|status}"
    exit 2
    ;;
esac
