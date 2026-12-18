"""从授权的素材检索接口或已导出的查询结果增量更新 OL 索引。

python3 sync.py --query character --type model
python3 sync.py --import-json results.json
只读环境变量 MRDAY_API_KEY。导入本地结果时无需密钥。独立运行，不随桌面应用启动。
"""
import argparse
import http.client
import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

MAX_BYTES = 8 * 1024 * 1024
DEFAULT_INDEX = Path.home() / '.openlumind' / 'game_catalog.json'


def read_rows(stream):
    """只接受完整的素材检索回执，错误页或服务提示不应成为可检索数据。"""
    raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError('素材目录超过 8 MiB')
    page = json.loads(raw)
    if not isinstance(page, dict) or not isinstance(page.get('results'), list):
        raise ValueError('检索回执缺少 results 列表')
    return page['results']


def fetch(query, kind):
    """单独使用检索密钥，固定 HTTPS 站点且不跟随重定向。"""
    token = os.environ.get('MRDAY_API_KEY', '').strip()
    if not token:
        raise ValueError('需要从账户中心开通具备检索权限的 MRDAY_API_KEY，或使用 --import-json')
    if not query.strip() or len(query) > 200:
        raise ValueError('请输入 1–200 字的检索词')
    client = http.client.HTTPSConnection('code.mrday.one', timeout=30)
    try:
        client.request('POST', '/v1/game/search-assets', json.dumps({'query': query, 'type': kind}),
                       {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError(f'检索失败 HTTP {response.status}，请检查账户与检索权限')
        return read_rows(response)
    finally:
        client.close()


def asset_url(raw):
    """导入永久公开链接，丢弃非 HTTPS、带身份信息或内部地址的链接。"""
    if not isinstance(raw, str):
        raise ValueError('素材缺少链接')
    parts = urlsplit(raw)
    if parts.scheme != 'https' or parts.username is not None or parts.hostname not in {
            'github.com', 'raw.githubusercontent.com', 'kenney.nl', 'polyhaven.com',
            'dl.polyhaven.org', 'cdn.polyhaven.com', 'ambientcg.com', 'releases.pbr.one',
            'quaternius.com', 'kaylousberg.com'}:
        raise ValueError('素材链接来源未认可')
    return raw


def normalize(row):
    """只保留 CC0 素材的可公开字段和安全的相对路径，避免把回执中的账号数据写入文件。"""
    if not isinstance(row, dict) or row.get('license') != 'CC0':
        raise ValueError('仅能导入 CC0 素材')
    item = {k: row[k] for k in ('name', 'type', 'source', 'license', 'format', 'style', 'description')
            if isinstance(row.get(k), str) and row[k]}
    if not {'type', 'name', 'source'} <= item.keys():
        raise ValueError('素材缺少类别、名称或来源')
    item['url'] = asset_url(row.get('url'))
    if row.get('preview'):
        item['preview'] = asset_url(row['preview'])
    tags = row.get('tags', [])
    if isinstance(tags, list):
        item['tags'] = [tag for tag in tags if isinstance(tag, str)]
    files = row.get('files')
    if item.get('format') == 'zip':
        if item['source'] == 'kenney' and item['url'].startswith('https://kenney.nl/assets/'):
            item['download_method'] = 'kenney_page'
        else:
            item['download_url'] = asset_url(row.get('download_url'))
        if isinstance(files, int):
            item['files'] = files
    elif item.get('format') == 'files' and isinstance(files, list) and files:
        item['files'] = []
        for entry in files:
            path = entry.get('path') if isinstance(entry, dict) else None
            if (not isinstance(path, str) or ':' in path or '\\' in path or
                    any(part in ('', '.', '..') for part in path.split('/'))):
                raise ValueError('多文件素材路径无效')
            item['files'].append({'path': path, 'url': asset_url(entry.get('url'))})
    else:
        raise ValueError('素材缺少可下载内容')
    return item


def main():
    """批次成功才更新目录，重复运行按素材页去重。"""
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--query', action='append')
    source.add_argument('--import-json', type=Path, action='append')
    parser.add_argument('--type', default='all')
    parser.add_argument('--output', type=Path, default=DEFAULT_INDEX)
    args = parser.parse_args()
    pending = []
    for query in args.query or []:
        pending.extend(fetch(query, args.type))
    for path in args.import_json or []:
        with path.open('rb') as f:
            pending.extend(read_rows(f))
    if not pending:
        print('没有返回素材，原目录不变')
        return
    existing = []
    if args.output.exists():
        with args.output.open('rb') as f:
            existing = read_rows(f)
    items = {}
    for raw in existing + pending:
        item = normalize(raw)
        items[item['url']] = item
    data = json.dumps({'results': list(items.values())}, ensure_ascii=False, indent=2).encode()
    if len(data) > MAX_BYTES:
        raise ValueError('增量更新后目录超出 8 MiB，原目录不变')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=args.output.parent, delete=False) as temp:
        temp.write(data)
    os.replace(temp.name, args.output)
    print(f'收到 {len(pending)} 条，去重后共 {len(items)} 条，已更新 {args.output}')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, http.client.HTTPException) as exc:
        raise SystemExit(f'素材同步失败：{exc}') from None
