"""提取正式发布 Av 及初始化接线，验证原生磁盘镜像不会先收到云端密钥。"""
from pathlib import Path
import json
import subprocess
import sys

PRODUCT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PRODUCT / 'scripts'))
import decode_client_strings as decoder
from patch_managed_models import patch

source = Path(decoder.find_bundle(None)).read_text()
patched = patch(source)
assert patched == source, 'prepare_dist must apply the managed patch first'
parts = decoder._extract(source)
assert parts
store_code = source[source.index('function c1e('):source.index('var f1e=')]
init_code = source[source.index('sH=Av('):source.index('function bAn(){')]
config_code = source[source.index('function qCn('):source.index('function JCn(')]
# 取设置表单真正调用的保存入口，不在测试中重写它到 Av 的接线。
save_entry = source[source.index("'saveCustomModels':async"):source.index(",'customPrefix':", source.index("'saveCustomModels':async"))]
save_model = source[source.index('function xAn('):source.index('async function SAn(')]
payload = dict(decoder='\n'.join(parts), store=store_code, init=init_code, config=config_code,
               save_entry=save_entry, save_model=save_model)
result = subprocess.run(['node', str(Path(__file__).with_name('bundle_store.cjs'))],
                        input=json.dumps(payload), text=True, capture_output=True)
print(result.stdout, end='')
if result.returncode:
    print(result.stderr, file=sys.stderr)
raise SystemExit(result.returncode)
