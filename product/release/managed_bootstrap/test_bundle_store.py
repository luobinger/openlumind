"""提取正式发布 bg 及初始化接线，验证原生磁盘镜像不会先收到云端密钥。"""
from pathlib import Path
import json
import os
import subprocess
import sys

PRODUCT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PRODUCT / 'scripts'))
import decode_client_strings as decoder
from patch_managed_models import patch

dist = Path(os.environ.get('OPENLUMIND_DIST', PRODUCT / 'app/dist')).resolve()
os.environ['OPENLUMIND_DIST'] = str(dist)
html = (dist / 'index.html').read_text()
scripts = ('<script src="/assets/ol_model_store.js"></script>',
           '<script src="/assets/ol_bootstrap.js"></script>')
assert all(html.count(tag) == 1 for tag in scripts) and html.index(scripts[0]) < html.index(scripts[1]), \
    'published model store must load once before bootstrap'
paths = [path for path in (dist / 'assets').glob('main-*.js') if 'function bg(' in path.read_text()]
assert len(paths) == 1, 'expected one published model store'
source = paths[0].read_text()
patched = patch(source)
assert patched == source, 'prepare_dist must apply the managed patch first'
parts = decoder._extract(source)
assert parts
store_code = source[source.index('function HYe('):source.index('var KYe=')]
init_code = source[source.index('nH=bg('):source.index('function Gzn(){')]
config_code = source[source.index('function Ljn('):source.index('function Rjn(')]
# 取设置表单真正调用的保存入口，不在测试中重写它到 bg 的接线。
save_entry = source[source.index("'saveCustomModels':async"):source.index(",'customPrefix':", source.index("'saveCustomModels':async"))]
assert '__olSaveModelsAndRefresh(' in save_entry, 'published settings did not wire the source save callback'
save_model = source[source.index('function Kzn('):source.index('async function qzn(')]
payload = dict(decoder='\n'.join(parts), store=store_code, init=init_code, config=config_code,
               save_entry=save_entry, save_model=save_model,
               dialog=(dist / 'assets' / 'ol_model_dialog.js').as_uri())
result = subprocess.run(['node', str(Path(__file__).with_name('bundle_store.cjs'))],
                        input=json.dumps(payload), text=True, capture_output=True)
print(result.stdout, end='')
if result.returncode:
    print(result.stderr, file=sys.stderr)
else:
    print('1/1 passed')
raise SystemExit(result.returncode)
