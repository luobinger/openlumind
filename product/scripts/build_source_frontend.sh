#!/usr/bin/env bash
# Build the SOURCE frontend (app/src) and stage it as the Tauri frontendDist,
# keeping the official 0.14.31 bundle as a restorable backup.
#
# Why this shape:
#  * vite build:web emits base=/app/ absolute paths — correct for the website,
#    404 under tauri://localhost. A second build with --base=./ is the Tauri one.
#  * The source has no login-free seed (michael_token/custom models live in the
#    official-bundle's injected ol_bootstrap.js) — the same bootstrap is copied
#    in and injected BEFORE the module script (plain script tags run first).
#  * The official bundle is moved to dist-official-bundle, NOT deleted: the
#    source baseline is 0.14.7, swapping is a product change, and rollback must
#    be one mv away.
#
# Usage: scripts/build_source_frontend.sh [--restore-official]
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--restore-official" ]; then
  if [ -d app/dist-official-bundle ]; then
    rm -rf app/dist
    mv app/dist-official-bundle app/dist
    echo "[restore] official bundle back in app/dist"
  else
    echo "no app/dist-official-bundle present"; exit 1
  fi
  exit 0
fi

echo "[1/5] build source frontend (website variant, base=/app/)"
( cd app && pnpm build:web >/dev/null )

echo "[2/5] build tauri variant (base=./ -> app/dist-src)"
( cd app && pnpm exec vite build --base=./ --outDir dist-src --emptyOutDir >/dev/null )

echo "[3/5] inject local bootstrap (token/gateway/custom-model seed)"
cp recon/frontend_extract/ol_bootstrap.js app/dist-src/assets/ol_bootstrap.js
python3 - <<'PY'
p = "app/dist-src/index.html"
s = open(p, encoding="utf-8").read()
if "ol_bootstrap.js" not in s:
    # BEFORE the module script: plain scripts execute in order, modules defer.
    marker = '<script type="module" crossorigin'
    i = s.find(marker)
    assert i >= 0, "main module script tag not found in built index.html"
    s = s[:i] + '<script src="./assets/ol_bootstrap.js"></script>\n    ' + s[i:]
    open(p, "w", encoding="utf-8").write(s)
    print("  bootstrap injected before main module")
else:
    print("  bootstrap already present")
PY

echo "[4/5] swap frontendDist (official preserved at app/dist-official-bundle)"
if [ ! -d app/dist-official-bundle ]; then
  mv app/dist app/dist-official-bundle
  echo "  official bundle preserved"
fi
rm -rf app/dist
cp -R app/dist-src app/dist
echo "  app/dist now serves the SOURCE build"

echo "[5/5] sanity"
grep -c "ol_bootstrap.js" app/dist/index.html
grep -rl "127.0.0.1:8787" app/dist/assets/*.js | head -2
echo "done. Next: cd app && pnpm tauri build, then install + verify."
