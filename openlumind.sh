#!/usr/bin/env bash
# OpenLumind local stack launcher: starts the local brain gateway against a custom model.
# Client (mdo or local UI) base_url = http://127.0.0.1:${PORT:-8787}/v1
set -eu
cd "$(dirname "$0")"
exec bash product/local_brain_gateway/run_local.sh
