"""按 OL 目录中的完整名称下载一个 CC0 压缩包。例：download.py 'Impact Sounds' --dest ./assets"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import urllib.request
from urllib.parse import urlsplit
import zipfile

from sync import DEFAULT_INDEX, normalize, read_rows

BUNDLE = Path(__file__).resolve().parents[2] / 'app/src-tauri/src/game_catalog/catalog.json'


def public_url(url):
    """仅为受支持的作者站点和 GitHub 的公开包取文件。"""
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.netloc not in {'kenney.nl', 'github.com', 'codeload.github.com'}:
        raise ValueError('素材链接来源不受支持，请查看作者页')
    return url


class AuthorRedirect(urllib.request.HTTPRedirectHandler):
    """GitHub 下载会跳转到官方 codeload，跳转目标同样需要校验。"""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, public_url(newurl))


def get(url, limit, referrer):
    request = urllib.request.Request(public_url(url), headers={'Referer': referrer})
    with urllib.request.build_opener(AuthorRedirect).open(request, timeout=30) as response:
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError('素材响应过大')
        return data


def package(item):
    """Kenney 免费入口每次返回临时链接，仅在下载时获取，不写入索引或凭证。"""
    page = item['url']
    if item['source'] == 'kenney':
        html = get(page, 1024 * 1024, page)
        match = re.search(rb'''data-download-id=['"]([0-9a-f]+)['"]''', html)
        if not match:
            raise ValueError('作者页暂未提供下载')
        endpoint = 'https://kenney.nl/download-link/' + match[1].decode('ascii')
        link = json.loads(get(endpoint, 16384, page)).get('url')
        if not isinstance(link, str) or not link.startswith('https://kenney.nl/'):
            raise ValueError('作者页未返回可用的链接')
    else:
        link = item['download_url']
    data = get(link, 128 * 1024 * 1024, page)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        if not files or sum(f.file_size for f in files) > 512 * 1024 * 1024:
            raise ValueError('空包或解压后超过 512 MiB')
        if archive.testzip() is not None:
            raise ValueError('压缩包校验失败')
    return data


def main():
    """只处理精确命中的单个包。来源记录不包含临时链接或密钥。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('name')
    parser.add_argument('--dest', type=Path, required=True)
    parser.add_argument('--sha256', help='已知摘要，提供时必须匹配才落盘')
    args = parser.parse_args()
    items = {}
    for path in [BUNDLE, DEFAULT_INDEX]:
        if path.is_file():
            with path.open('rb') as f:
                for raw in read_rows(f):
                    item = normalize(raw)
                    items[item['url']] = item
    selected = [r for r in items.values() if r['name'].casefold() == args.name.casefold()]
    if len(selected) != 1 or selected[0]['format'] != 'zip':
        parser.error('请使用目录中唯一的 ZIP 素材包全名')
    item = selected[0]
    try:
        data = package(item)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as error:
        raise SystemExit(f'暂无法下载或校验 {type(error).__name__}，请查作者页 {item["url"]}') from None
    digest = hashlib.sha256(data).hexdigest()
    if args.sha256 and args.sha256.lower() != digest:
        raise SystemExit('SHA-256 与预期不符，未保存')
    record = {key: item[key] for key in ['name', 'url', 'source', 'license']}
    record.update(sha256=digest, bytes=len(data), archive='pack.zip')
    args.dest.mkdir(parents=True, exist_ok=False)
    (args.dest / 'pack.zip').write_bytes(data)
    (args.dest / 'source.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(record))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as exc:
        raise SystemExit(f'未能保存素材：{exc}') from None
