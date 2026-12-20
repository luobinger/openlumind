"""Offline R01–R08 observations. Run `python3 -B product/recon/agent_resources/audit.py`.

Gateway runs in a clean child. Only this driver's structured projections leave it.
"""
import ast
import asyncio
import contextlib
import io
import importlib.machinery
from collections import Counter, defaultdict
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

HERE = Path(__file__).resolve().parent
PRODUCT = HERE.parents[1]
GW = PRODUCT / 'local_brain_gateway'
BUNDLED = GW / 'bundled_skills'
PROMPTS = PRODUCT / 'server/prompts'
KNOWLEDGE = PRODUCT / 'server/knowledge'
FIX = HERE / 'fixtures'
ADDITIONS = '''build-app run driver ego-browser find-bugs verify review dep-audit cve
 game-dev design-canvas native-ui-design slides docs dashboard doc-translate
 wechat-article xiaohongshu miniprogram harmonyos video-edit workflow-authoring
 macos-app-location-permission'''.split()
PRIORITY = 'scaffold preview screenshot run_subagent run_worker generate workflow test_flow'.split()
MODES = ['agent', 'plan', 'chat', 'explorer', 'reviewer', 'subagent']
QUERY = 'olofflinefixturexq7601'


def digest(path):
    with path.open('rb') as source:
        h = sha256()
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
        return h.hexdigest()


def load(path):
    return json.loads(path.read_text(encoding='utf-8'))


def prepare(mode='agent', names=None, query=QUERY, tools=None, **flags):
    """只走网关组装，保留工具空串和未指定两种输入。"""
    import brain
    headers = {'x-ide-mode': mode, **{'x-ide-' + k: v for k, v in flags.items()}}
    if names is not None:
        headers['x-ide-tools'] = names
    body = {'model': 'offline', 'messages': [{'role': 'user', 'content': query}]}
    if tools is not None:
        body['tools'] = tools
    return brain.prepare(body, headers)


def tool_names(body):
    return [tool['function']['name'] for tool in body.get('tools', [])]


def system(body):
    return '\n'.join(m['content'] for m in body['messages'] if m['role'] == 'system')


async def skill_probe(client, name, expected):
    """通过实际 ASGI 路由核对读取来源和全文，正文与机器路径不得出子进程。"""
    response = await client.get('/api/skills/' + name)
    if response.status_code != 200 or not expected.is_file():
        return False
    obj = response.json()
    text = expected.read_text(encoding='utf-8')
    return (bool(text.strip()) and obj.get('name') == name and obj.get('path') == str(expected)
            and obj.get('body', '').startswith(text))


def deps(folder, catalog):
    """附件仅做静态扫描。依赖候选不能证明脚本曾经成功调用。"""
    files = [p for p in folder.rglob('*') if p.is_file() and p != folder / 'SKILL.md']
    text = (folder / 'SKILL.md').read_text(encoding='utf-8')
    imports = set()
    skipped = 0
    for file in files:
        if file.suffix != '.py':
            continue
        try:
            nodes = ast.walk(ast.parse(file.read_bytes()))
        except SyntaxError:
            skipped += 1
            continue
        for node in nodes:
            if isinstance(node, ast.Import):
                imports.update(alias.name.split('.')[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
                imports.add(node.module.split('.')[0])
    binaries = 'node npm npx pnpm python3 ffmpeg ffprobe soffice pdftoppm hvigorw hdc swift xcodebuild'.split()
    tokens = set(re.findall(r'[a-z][a-z0-9_-]*', text.lower()))
    modules = imports - sys.stdlib_module_names - {f.stem for f in files}
    return {'attachments': len(files), 'python_unparsed': skipped,
            'python_imports_found_in_gateway': {key: importlib.machinery.PathFinder.find_spec(key) is not None
                                                for key in sorted(modules)},
            'mentioned_bins_on_fixed_path': {k: bool(shutil.which(k)) for k in binaries if k in tokens},
            'mentioned_tool_count': len(tokens.intersection(catalog)),
            'dependency_review': 'partial_static', 'action': 'not_run', 'artifact': 'unknown'}


async def skills(client, inputs):
    """全量按名字验，避免替补条目掩盖丢失。用户副本由独立进程验证。"""
    import local_skills
    import brain
    all_rows = local_skills.list_skills()
    text = system(prepare(names='read_skill'))
    rows = {}
    for name in ADDITIONS:
        matches = [r for r in all_rows if r['name'] == name]
        path = BUNDLED / name / 'SKILL.md'
        rows[name] = {'bundled': [r['source'] for r in matches] == ['bundled'],
                      'chars': sum(r['bodyChars'] for r in matches),
                      'visible_once': text.count('\n- ' + name + ':') == 1,
                      'read': await skill_probe(client, name, path),
                      'in_build': inputs.get('bundled_skills/' + name + '/SKILL.md') == path.read_bytes(),
                      **deps(path.parent, brain.active_tool_catalog())}
    return {'listed': len(all_rows), 'rows': rows, 'license': 'unverified',
            'native-ui-design': 'local_rewrite', 'client_read_skill': 'unverified',
            'not_found': (await client.get('/api/skills/olofflinefixturexq7601')).status_code}


def tool_stats():
    """分母按每工具首个 action/kind/source/op 枚举，否则单计。独立记录组装和动作。"""
    import brain
    catalog = brain.active_tool_catalog()
    modes = {mode: set(tool_names(prepare(mode))) for mode in MODES}
    rows = {}
    for name, item in sorted(catalog.items()):
        props = item['function']['parameters'].get('properties', {})
        field = next((k for k in ('action', 'kind', 'source', 'op') if props.get(k, {}).get('enum')), None)
        actions = props[field]['enum'] if field else [None]
        rows[name] = {'field': field, 'actions': actions,
                      'visible': [mode for mode, names in modes.items() if name in names],
                      'allowed': [m for m in MODES if brain.allowed_static_tool_v3(m, name)]}
    loadable = prepare(names='search_tools', loadable=','.join(PRIORITY))
    overloaded = [{'type': 'function', 'function': {'name': f'fixture{i}'}}
                  for i in range(brain.MAX_FINAL_TOOLS_PER_REQUEST)]
    limited = tool_names(prepare(names='read_skill', tools=overloaded))
    required = {'type': 'function', 'function': {'name': 'write_file'}}
    return {'active': len(rows), 'legacy': len(brain.TOOL_BY_NAME_V3),
            'legacy_only': len(brain.TOOL_BY_NAME_V3.keys() - catalog.keys()),
            'rows': rows, 'action_slots': sum(len(row['actions']) for row in rows.values()),
            'agent_visible_slots': sum(len(row['actions']) for row in rows.values() if 'agent' in row['visible']),
            'executor_verification': 'pending_all', 'legacy_mapping': 'pending',
            'priority_deferred': [n for n in PRIORITY if n in ''.join(re.findall(
                r'<loadable_tools>(.*?)</loadable_tools>', system(loadable), re.S)).strip().split(', ')],
            'omitted': len(modes['agent']), 'empty_header': len(tool_names(prepare(names=''))),
            'plan_retains_client_write_schema': 'write_file' in tool_names(prepare('plan', 'read_file', tools=[required])),
            'required_survives_full_budget': 'read_skill' in limited}


def prompt_stats():
    """仅回传文件结构 ID 与装配计量，mode 列表顺序即配置顺序。"""
    import prompt_graph_v3 as graph
    spec, root = graph.load_default_graph()
    refs = defaultdict(list)
    for mode, names in {'agent': spec['core'], **spec['modes']}.items():
        for order, name in enumerate(names):
            refs[name].append([mode, order])
    for order, mod in enumerate(spec['modules']):
        for name in mod.get('files', []):
            refs[name].append([mod['id'], order, [k for k in ('head', 'tail', 'pull') if mod.get(k)]])
    for role in ('worker', 'subagent'):
        refs[role + '_system'].append(['persona', role])
    refs['model_notes'].append(['family'])
    files = {p.stem: refs.get(p.stem.split('@')[0], ['unknown']) for p in sorted(Path(root).glob('*.txt'))}
    scenarios = {'minimal': prepare(names='read_file'), 'with_catalog': prepare(names='read_skill'),
                 'deferred': prepare(names='search_tools', loadable='preview'),
                 'reader': prepare('subagent', 'read_file'),
                 'worker': prepare('subagent', 'read_file', **{'subagent-role': 'worker'})}
    return {'files': files, 'other_product': 'unknown', 'measurement': 'UTF-8 bytes, fresh offline messages',
            'scenarios': {k: {'system': len(system(v).encode()), 'tools': len(tool_names(v)),
                              'build_app_entries': system(v).count('\n- build-app:')}
                          for k, v in scenarios.items()}}


def knowledge_stats(inputs):
    """以冷启动索引实测逐域检索与网关注入。查询来自索引词，只覆盖机械召回。"""
    import brain
    import knowledge
    index = brain.knowledge_index()
    snapshot = set(load(KNOWLEDGE / '_cloud_knowledge_manifest.json')['files'])
    files = {p.relative_to(KNOWLEDGE).as_posix(): p for p in KNOWLEDGE.rglob('*.md')}
    hashes = {key: digest(p) for key, p in files.items()}
    chunks = Counter((d, t) for d, t, _, _ in index.docs)
    domains = {}
    for domain in index.domains:
        words = {word for i, row in enumerate(index.docs) if row[0] == domain
                 for word in index.toks[i] if 2 <= len(word) <= 24}
        query = ' '.join(sorted(words, key=lambda w: (len(index.inv[w]), w))[:4])
        hits = index.search(query, domain=domain, top_k=1)
        expected = index.block_for('agent', query, domain)
        request = prepare(names='knowledge_search', query=query, semantic='v3:domain:' + domain)
        neutral = prepare(names='knowledge_search', query=query)
        domains[domain] = {
            'chunks': sum(1 for row in index.docs if row[0] == domain),
            'positive': bool(hits and hits[0]['domain'] == domain and expected and hits[0]['text'] in expected),
            'negative_empty': not index.search(QUERY, domain=domain),
            'tail_once': sum(m.get('content') == expected for m in request['messages']) == 1,
            'excluded_from_general': domain in knowledge.GENERAL_EXCLUDE,
            'in_general': any('｜' + domain + '/' in m['content'] for m in neutral['messages'])}
    def _mapped_key(rel_key):
        parts = rel_key.split('/')
        if parts:
            domain_dir = KNOWLEDGE / parts[0]
            if (domain_dir / 'enterprise-standard.md').is_file():
                parts[0] = 'openlumind-design'
            elif (domain_dir / 'agent-modes.zh.md').is_file():
                parts[0] = 'openlumind'
        return 'knowledge/' + '/'.join(parts)

    return {'snapshot_paths': len(snapshot), 'paths_matched': len(snapshot & files.keys()),
            'local': len(files), 'in_build': sum(inputs.get(_mapped_key(k)) == p.read_bytes() for k, p in files.items()),
            'chunks': len(index.docs), 'unindexed': sum(not chunks[k.split('/')[0], p.stem] for k, p in files.items()),
            'duplicates': len(files) - len(set(hashes.values())), 'domains': domains,
            'snapshot_digest': sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest(),
            'rights_version_freshness_semantics': 'unknown'}


OFFICE = PRODUCT / 'reference/office-templates'


def office_index_valid(index):
    """按参考目录 README 的字节、MiB 舍入及摘要前缀规则核对，不依赖本机缓存。"""
    from datetime import date
    try:
        date.fromisoformat(index['collected_at'])
        rows = index['templates']
        if not isinstance(rows, list) or not rows or type(index['count']) is not int or index['count'] != len(rows):
            return False
        paths = set()
        for row in rows:
            name = row['file']
            if not name.endswith('.pptx') or name in paths or name != Path(name).name or '\\' in name:
                return False
            paths.add(name)
            if type(row['bytes']) is not int or row['bytes'] <= 0 or row['mb'] != round(row['bytes'] / 1048576, 1):
                return False
            if not re.fullmatch('[0-9a-f]{16}', row['sha256']):
                return False
        return index['total_mb'] == round(sum(r['bytes'] for r in rows) / 1048576, 1)
    except (AttributeError, TypeError, KeyError, ValueError):
        return False


def office_stats(inputs, root=OFFICE):
    """参考目录是可选缓存，只核本地清单、哈希和容器结构，不加载宏或脚本。"""
    names = ('.pptx', '.docx', '.xlsx')
    index = load(OFFICE / 'index.json')
    if not office_index_valid(index):
        raise ValueError('office index')
    entries = index['templates']
    files = [f for f in root.rglob('*') if f.suffix.lower() in names and f.is_file() and not f.is_symlink()]
    hashes = {p: digest(p) for p in files}
    found = {(p.name, p.stat().st_size, h[:16]) for p, h in hashes.items() if p.parent == root / 'ppt'}
    expected = {(e['file'], e['bytes'], e['sha256']) for e in entries}
    present = len({r[0] for r in expected} & {r[0] for r in found})
    valid = pages = 0
    for p in files:
        if p.suffix.lower() != '.pptx':
            continue
        try:
            with zipfile.ZipFile(p) as archive:
                parts = set(archive.namelist())
                slides = sum(bool(re.fullmatch(r'ppt/slides/slide\d+\.xml', item)) for item in parts)
                if slides and {'[Content_Types].xml', 'ppt/presentation.xml'} <= parts:
                    valid += 1
                    pages += slides
        except zipfile.BadZipFile:
            continue
    return {'local': {ext: sum(p.suffix.lower() == ext for p in files) for ext in names},
            'index_valid': True, 'catalog_entries': len(entries), 'sha256_prefix_chars': 16,
            'cache_missing': len(entries) - present, 'cache_mismatches': present - len(expected & found),
            'prefix_size_name_matches': len(expected & found),
            'pptx_containers': valid, 'slide_parts': pages,
            'gateway_build_by_suffix': {ext: sum(k.lower().endswith(ext) for k in inputs) for ext in names},
            'gateway_matches': len({sha256(v).hexdigest() for k, v in inputs.items() if k.lower().endswith(names)}
                                   & set(hashes.values())),
            'rights': 'unknown', 'render_and_export': 'not_run'}


def mcp_stats():
    """源码注册只说明有通用通道，无法证明任何指定服务已安装。"""
    rust = (PRODUCT / 'app/src-tauri/src/lib.rs').read_text(encoding='utf-8')
    code = re.sub(r'//[^\n]*|/\*.*?\*/', '', rust, flags=re.S)
    return {'generic_source_registrations': sorted(set(re.findall(r'\bmcp::mcp_(\w+),', code))),
            'desktop_services': {k: 'blocked_external' for k in 'context7 deepwiki exa grep captae'.split()},
            'pending': ['configuration', 'discovery', 'call', 'cancel', 'restart', 'disable']}


async def child(phase):
    """隔离进程先核对路径，再装入正式模块。三个干净进程模拟启用和撤回用户目录。"""
    if Path.home() != FIX or Path.cwd() != GW or phase not in ('base', 'override', 'fallback'):
        raise RuntimeError('unexpected environment')
    user = FIX / ('override' if phase == 'override' else 'user')
    for key, path in env_paths(user).items():
        if Path(os.environ[key]).resolve() != path:
            raise RuntimeError('unexpected root')
    sys.path[:0] = [str(GW), str(PRODUCT / 'scripts')]
    import gateway
    import httpx
    import build_brain
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app), base_url='http://localhost') as client:
        expected = user if phase == 'override' else BUNDLED
        candidates = [s['source'] for s in gateway.local_skills.list_skills() if s['name'] == 'build-app']
        check = {'sources': candidates, 'read_expected': await skill_probe(client, 'build-app', expected / 'build-app/SKILL.md'),
                 'original': digest(BUNDLED / 'build-app/SKILL.md')}
        if phase != 'base':
            return check
        inputs = build_brain.collect_resources(None)
        build_brain.validate_inputs(inputs)
        tools = tool_stats() if os.getenv('AUDIT_TOOLS') == '1' else {'status': 'pending_retest'}
        result = {'R01': prompt_stats(), 'R02': await skills(client, inputs), 'R03': tools,
                  'R04': mcp_stats(), 'R05': knowledge_stats(inputs), 'R06': office_stats(inputs)}
        result['R02']['precedence'] = [check]
        return result


def env_paths(user):
    return {'HOME': FIX, 'OPENLUMIND_SKILLS_DIR': user, 'OPENLUMIND_APPDATA': FIX / 'legacy',
            'OPENLUMIND_DATA_DIR': FIX / 'data', 'OPENLUMIND_BUNDLED_SKILLS_DIR': BUNDLED,
            'OPENLUMIND_PROMPTS_V3_DIR': PROMPTS, 'KNOWLEDGE_DIR': KNOWLEDGE}


def collect(*, tools=False):
    """不继承个人目录、代理或上游配置。使用只读夹具切换，避免并发测试互相覆盖。"""
    result = {}
    for phase in ('base', 'override', 'fallback'):
        env = env_paths(FIX / ('override' if phase == 'override' else 'user'))
        env['PATH'] = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin'
        env['AUDIT_TOOLS'] = '1' if tools else '0'
        proc = subprocess.run([GW / '.venv/bin/python', '-IB', __file__, phase],
                              cwd=GW, env=env, capture_output=True, timeout=60)
        if proc.returncode:
            raise RuntimeError(f'{phase}: {proc.returncode} {proc.stdout.decode()[:100]}')
        observed = json.loads(proc.stdout)
        if phase == 'base':
            result = observed
        else:
            result['R02']['precedence'].append(observed)
    result['R07'] = {'basis': 'source_build_inputs_only', 'candidate': 'unknown', 'installed': 'unknown',
                     'related': {'T02': 'R03', 'T07': 'R02'}}
    result['R08'] = {'owner': 'account_owner', 'disposition': 'unknown', 'tests': 'out_of_scope'}
    return result


if __name__ == '__main__':
    if sys.argv[1:] in ([], ['--tools']):
        print(json.dumps(collect(tools='--tools' in sys.argv), sort_keys=True, indent=2))
    else:
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                report = asyncio.run(child(sys.argv[1]))
        except Exception as exc:
            import traceback
            print(type(exc).__name__, traceback.extract_tb(exc.__traceback__)[-1].lineno)
            sys.exit(1)
        print(json.dumps(report))
