"""用 OL 自带的两套服务和角色脚本验收。运行 python product/tools/game_engine_check/check.py。"""
import contextlib
import hashlib
import sys
import zipfile
import json
import os
import signal
import socket
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PRODUCT = HERE.parents[1]
RUNTIME = Path.home() / '.openlumind/skill-runtime'
SCRIPTS = PRODUCT / 'local_brain_gateway/bundled_skills/blender/scripts'
BLENDER = RUNTIME / 'bin/blender'
GODOT = RUNTIME / 'bin/godot'


def require(ok, detail):
    if not ok:
        raise RuntimeError(detail)


def command(folder, env, name, *args):
    """引擎的退出码可能为零但脚本失败，保留原始日志核验。"""
    log = folder / (name + '.log')
    with log.open('wb') as stream:
        r = subprocess.run(args, env=env, cwd=folder, stdout=stream,
                           stderr=subprocess.STDOUT, timeout=90)
    text = log.read_text(errors='replace')
    require(r.returncode == 0 and 'SCRIPT ERROR:' not in text and 'Traceback (' not in text,
            f'{name}: exit={r.returncode}\n{text[-1200:]}')


def character(folder, project, env):
    """复用实际交付的 Blender 脚本。每轮新目录，旧产物无法遮住失败。"""
    for name, files in [
        ('character_base', ['hero.blend', '--preset', 'stylized_hero', '--gear', 'helmet,pauldrons']),
        ('rig_character', ['hero.blend', 'rig.blend']),
        ('apply_animations', ['rig.blend', 'motion.blend', '--set', 'idle,walk']),
        ('rig_check', ['motion.blend', '--no-fix']),
        ('export_glb', ['motion.blend', project / 'hero.glb']),
    ]:
        command(folder, env, name, BLENDER, '-b', '--factory-startup', '--python-exit-code',
                '1', '-P', SCRIPTS / f'{name}.py', '--', *files)


@contextlib.contextmanager
def server(folder, name, env, *args):
    """每个服务独占一组进程。工具握手成功后仍要检查实际调用回执。"""
    with (folder / f'{name}.log').open('wb') as log:
        process = subprocess.Popen(args, cwd=folder, env=env, text=True, start_new_session=True,
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log)
        request_id = 0

        def send(method, params, reply=True):
            nonlocal request_id
            request_id += 1
            request = {'jsonrpc': '2.0', 'method': method, 'params': params}
            if reply:
                request['id'] = request_id
            print(json.dumps(request), file=process.stdin, flush=True)
            if reply:
                signal.alarm(120)
                try:
                    for line in process.stdout:
                        response = json.loads(line)
                        if response.get('id') != request_id:
                            continue
                        require('error' not in response, str(response)[:1200])
                        return response['result']
                    raise RuntimeError(f'{name} closed, see {log.name}')
                finally:
                    signal.alarm(0)

        try:
            send('initialize', {'protocolVersion': '2025-03-26', 'capabilities': {},
                                'clientInfo': {'name': 'ol-smoke', 'version': '1'}})
            send('notifications/initialized', {}, False)
            tools = send('tools/list', {})['tools']
            (folder / f'{name}.json').write_text(json.dumps(tools, indent=2))
            print(name, len(tools), 'tools')
            yield send
        finally:
            process.stdin.close()
            try:
                process.wait(8)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGTERM)
                process.wait(8)


def run_game(folder, project, env):
    """同一模型按键前后应同时改变位置、动画名和画面，防止空场景假通过。"""
    (project / 'project.godot').write_text('''config_version=5
[application]
config/name="OL Smoke"
run/main_scene="res://main.tscn"
[display]
window/size/viewport_width=640
window/size/viewport_height=360
''')
    (project / 'main.tscn').write_text('''[gd_scene load_steps=2 format=3]
[ext_resource path="res://scene.gd" type="Script" id="1"]
[node name="Stage" type="Node3D"]
script = ExtResource("1")
''')
    (project / 'scene.gd').write_bytes((HERE / 'scene.gd').read_bytes())
    command(folder, env, 'import', GODOT, '--headless', '--path', project, '--import')
    with server(folder, 'godot', dict(env, GODOT_PATH=str(GODOT)), 'node',
                RUNTIME / 'node/node_modules/godot-mcp-runtime/dist/index.js') as rpc:
        def call(name, **args):
            reply = rpc('tools/call', dict(name=name, arguments=args))
            require(not reply.get('isError'), str(reply)[:1200])
            value = reply.get('structuredContent') or reply['content'][0]['text']
            print(name, str(value)[:350])
            return value

        def snapshot():
            return call('run_script', script='extends RefCounted\nfunc execute(scene_tree: SceneTree) -> Variant:\n    return scene_tree.current_scene.snapshot()')['result']

        call('check_project', projectPath=str(project))
        call('run_project', projectPath=str(project), background=True)
        try:
            before = snapshot()
            idle = Path(call('take_screenshot', responseMode='path_only')['path']).read_bytes()
            call('simulate_input', actions=[{'type': 'key', 'key': 'D'}, {'type': 'wait', 'frames': 5}])
            after = snapshot()
            walk = Path(call('take_screenshot', responseMode='path_only')['path']).read_bytes()
            require(idle.startswith(b'\x89PNG') and walk.startswith(b'\x89PNG') and idle != walk,
                    '缺失截图或按键前后画面未变')
            (folder / 'idle.png').write_bytes(idle)
            (folder / 'walk.png').write_bytes(walk)
            require(before['bones'] > 0 and before['clip'] == 'idle' and after['clip'] == 'walk'
                    and after['x'] - before['x'] > 1 and after['time'] > 0, (before, after))
            # 运行时会将空行也计入 errors，保留所有非空错误。
            debug = call('get_debug_output')
            errors = [e for e in debug['errors'] if e.strip()]
            require(debug['running'] and not errors, errors)
            return {'before': before, 'after': after}
        finally:
            final = call('stop_project')
            require(not any(e.strip() for e in final['finalErrors']), final)


def distribution(name, digest):
    """与 OL 发布前端使用同一版本与摘要，缓存也逐次校验。"""
    path = HERE / 'runs' / name
    if not path.exists():
        source = 'https://projects.blender.org/lab/blender_mcp/releases/download/v1.0.3/'
        data = subprocess.check_output(['curl', '-qfsSL', '--proto', '=https', '--max-time',
                                        '40', source + name], timeout=45)
        require(hashlib.sha256(data).hexdigest() == digest, name)
        path.write_bytes(data)
    require(hashlib.sha256(path.read_bytes()).hexdigest() == digest, name)
    return path


def blender_bridge(folder, env):
    """在本轮独立配置目录启用官方插件，桥接程序只用私有后台，不接用户窗口。"""
    bundle = distribution('blender-1.0.3.mcpb', 'd6fe04dd17767f7c7fb452142f1f0e6787db575db49f3976a166142683b5b97e')
    addon = distribution('mcp-1.0.3.zip', 'a7a9da816192502e5a0a202a396444e266b47d8fc4f74ad4698048bd43040707')
    with zipfile.ZipFile(bundle) as archive:
        archive.extractall(folder / 'server')
    command(folder, env, 'deps', 'uv', 'pip', 'install', '--target', folder / 'deps',
            '--python', sys.executable, '--index-url', 'https://pypi.org/simple',
            '-r', folder / 'server/requirements.txt')
    command(folder, env, 'extension', BLENDER, '--background', '--factory-startup', '--command',
            'extension', 'install-file', '--repo', 'user_default', '--enable', addon)
    source = next((PRODUCT / 'app/dist/assets').glob('main-*.js')).read_text()
    start = source.index("# OpenLumind: Blender Lab's official MCP server")
    end = source.index('\n`', start)
    bridge = folder / 'bridge.py'
    bridge.write_text(source[start:end])
    # 不传自动安装路径，避免触发桥对用户 Blender 的扩展安装。占住一个不监听的端口以隔离已有窗口。
    with socket.socket() as guard:
        guard.bind(('127.0.0.1', 0))
        isolated = dict(env, BLENDER_PATH=str(BLENDER), MRDAY_BLENDER_HOME=env['BLENDER_USER_RESOURCES'],
                        MRDAY_BLENDER_USER_PORT=str(guard.getsockname()[1]), MRDAY_BLENDER_ADDON_VERSION='1.0.3',
                        PYTHONPATH=os.pathsep.join(str(folder / p) for p in ('server', 'deps')))
        with server(folder, 'blender', isolated, sys.executable, '-S', bridge) as rpc:
            code = f'''import bpy
bpy.ops.wm.open_mainfile(filepath={str(folder / 'motion.blend')!r})
result = {{'background': bpy.app.background, 'actions': list(bpy.data.actions.keys()),
           'bones': len(bpy.data.armatures[0].bones), 'version': bpy.app.version_string}}'''
            reply = rpc('tools/call', dict(name='execute_blender_code', arguments={'code': code}))
            (folder / 'blender_result.json').write_text(json.dumps(reply, indent=2))
            print('Blender MCP', str(reply)[:600])
            require(not reply.get('isError'), reply)
            data = reply.get('structuredContent') or json.loads(reply['content'][0]['text'])
            model = data.get('result', data)
            require(model['background'] and model['bones'] > 0 and {'idle', 'walk'} <= set(model['actions']), data)
            return model


def main():
    """只在独立运行目录中保存日志、角色和截图，退出时关闭两个后台进程。"""
    (HERE / 'runs').mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(dir=HERE / 'runs'))
    print(folder, flush=True)
    env = dict(PATH=os.environ['PATH'], HOME=str(folder), TMPDIR=str(folder), PYTHONDONTWRITEBYTECODE='1',
               BLENDER_USER_RESOURCES=str(folder / 'resources'))
    project = folder / 'game'
    project.mkdir()
    character(folder, project, env)
    report = {'blender': blender_bridge(folder, env), 'godot': run_game(folder, project, env)}
    (folder / 'report.json').write_text(json.dumps(report, indent=2))
    print(report)


if __name__ == '__main__':
    main()
