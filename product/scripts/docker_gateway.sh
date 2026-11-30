#!/usr/bin/env bash
# OpenLumind local-brain Docker gateway.
set -eu
cd "$(dirname "$0")/../.."

case "${1:-start}" in
  start)
    echo "[openlumind-docker] stopping host gateway if present"
    # Only kill PYTHON/uvicorn listeners. Docker Desktop's own port-proxy for a
    # leftover container also binds 127.0.0.1:8787; killing it takes the whole
    # Docker backend down (observed: daemon socket died mid-deploy, twice).
    OLD_PIDS=""
    for pid in $(lsof -tiTCP:8787 -sTCP:LISTEN 2>/dev/null || true); do
      cmd="$(ps -o comm= -p "$pid" 2>/dev/null || true)"
      case "$cmd" in
        *python*|*uvicorn*) OLD_PIDS="$OLD_PIDS $pid" ;;
        *) echo "  skip non-python listener pid=$pid cmd=$cmd" ;;
      esac
    done
    if [ -n "${OLD_PIDS}" ]; then
      echo "  kill ${OLD_PIDS}"
      # shellcheck disable=SC2086
      kill $OLD_PIDS || true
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
