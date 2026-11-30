#!/usr/bin/env bash
# Build OpenLumind client: frontend (Vite) then Rust/Tauri backend.
set -eu
cd "$(dirname "$0")"
echo "[1/3] frontend deps"; ( cd product/app && pnpm install --frozen-lockfile )
echo "[2/3] frontend build (web)"; ( cd product/app && pnpm build:web )
echo "[3/3] rust backend (needs rustup/cargo)"; ( cd product/app/src-tauri && cargo build --release )
echo "done."
