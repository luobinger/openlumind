#!/usr/bin/env bash
# 旧 Vite 界面只用于本地预览；正式 app/dist 由 prepare_dist.sh 生成。
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$#" -ne 0 ]; then
  printf '%s\n' '此命令只生成 app/dist-src；恢复 app/dist 请用 prepare_dist.sh。' >&2
  exit 2
fi

( cd app && pnpm exec vite build --base=./ --outDir dist-src --emptyOutDir )
cp release/frontend/{ol_model_store,ol_local_link_opener,ol_chat_storage,ol_chat_media,ol_bootstrap}.js app/dist-src/assets/
python3 - <<'PY'
from pathlib import Path

path = Path('app/dist-src/index.html')
html = path.read_text(encoding='utf-8')
marker = '<script type="module" crossorigin'
if html.count(marker) != 1:
    raise SystemExit('expected exactly one Vite entry script')
# Classic scripts must load in order before Vite starts the preview app.
scripts = ('<script src="./assets/ol_model_store.js"></script>\n    '
           '<script src="./assets/ol_local_link_opener.js"></script>\n    '
           '<script src="./assets/ol_chat_storage.js"></script>\n    '
           '<script src="./assets/ol_chat_media.js"></script>\n    '
           '<script src="./assets/ol_bootstrap.js"></script>\n    ')
path.write_text(html.replace(marker, scripts + marker, 1), encoding='utf-8')
PY
printf '%s\n' '旧界面预览已生成到 product/app/dist-src。'
