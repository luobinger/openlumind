#!/usr/bin/env bash
# Run the built OpenLumind client (Tauri dev/build), plus local brain in another shell via ./openlumind.sh
set -eu
cd "$(dirname "$0")/product/app"
echo "ensure local brain running (./openlumind.sh); client base_url=http://127.0.0.1:8787/v1"
pnpm tauri dev || pnpm dev
