#!/usr/bin/env bash
# Deploy the local-brain gateway container from the COMMITTED tree (HEAD), not the
# dirty working tree — so uncommitted WIP never gets baked into the production image.
#
# Why a worktree: the Docker build context is ./product; building from the working
# tree would include whatever is uncommitted (e.g. parallel in-progress edits). A
# clean `git worktree` at HEAD builds exactly the committed code. `product/sources/`
# is gitignored, so we copy just the two dirs the Dockerfile needs (prompts/knowledge).
#
# What it does: backup current :latest → build :latest from HEAD worktree →
#   recreate the compose service from that image (--no-build) → wait /health.
# Rollback: docker tag openlumind-local-brain:prev-<ts> openlumind-local-brain:latest && docker compose up -d --no-build
#
# Usage:  bash product/scripts/deploy_gateway_head.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
cd "$ROOT"

WT="$(mktemp -d /tmp/ol-head-XXXXXX)"
cleanup() { git worktree remove --force "$WT" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "[1/5] worktree @ HEAD ($(git rev-parse --short HEAD)) -> $WT"
git worktree add --detach "$WT" HEAD >/dev/null
mkdir -p "$WT/product/sources/Devin-Desktop-0908/server"
cp -R product/sources/Devin-Desktop-0908/server/prompts   "$WT/product/sources/Devin-Desktop-0908/server/"
cp -R product/sources/Devin-Desktop-0908/server/knowledge "$WT/product/sources/Devin-Desktop-0908/server/"

echo "[2/5] backup current :latest"
if docker image inspect openlumind-local-brain:latest >/dev/null 2>&1; then
  TS=$(date +%s); docker tag openlumind-local-brain:latest "openlumind-local-brain:prev-$TS"
  echo "      prev-$TS"
fi

echo "[3/5] build :latest from HEAD worktree"
docker build -t openlumind-local-brain:latest -f "$WT/product/docker/local_brain/Dockerfile" "$WT/product"

echo "[4/5] recreate container from new image (no rebuild of dirty tree)"
docker compose up -d --no-build --force-recreate local-brain

echo "[5/5] wait /health"
for i in $(seq 1 20); do sleep 1; curl -s -m2 http://127.0.0.1:8787/health 2>/dev/null | grep -q '"status":"ok"' && { echo "      healthy (${i}s)"; break; }; done

echo "--- verify ---"
echo -n "skills: "; curl -s -m6 http://127.0.0.1:8787/api/skills | python3 -c "import sys,json;print(len(json.load(sys.stdin).get('skills',[])))"
docker exec openlumind-local-brain python3 -c "import brain; g,_=brain._v3_graph(); print('v3_enabled', brain._v3_enabled(), '| graph_modules', len(g['modules']) if g else 0)"
