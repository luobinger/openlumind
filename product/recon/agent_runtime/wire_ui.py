"""V12：本机上游 → 源码网关 → Rust 命令，捕获事件后分别交给两种布局。"""
import json
import os
import select
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from batch_ui import drive
from chat import HERE, require

PRODUCT = HERE.parents[1]
PROTOCOLS = ('chat', 'responses', 'messages')
CASES = ('normal', 'partial', 'truncated')


def capture():
    """逐次比对客户端和本机上游，防止协议降级、重复请求和空跑。"""
    argv = [PRODUCT / 'local_brain_gateway/.venv/bin/python', '-B', HERE.parent / 'agent_policy/wire_provider.py']
    with subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as provider:
        try:
            require(select.select([provider.stdout], [], [], 20)[0], 'gateway startup timeout')
            marker, port = provider.stdout.readline().split()
            require(marker == 'OL_PORT' and 32768 <= int(port) <= 65535, 'unexpected gateway port')
            result = subprocess.run(['cargo', 'test', '--locked', '--lib', 'ai::stream_timeout_tests::wire_tool_capture',
                                     '--', '--exact', '--nocapture'], cwd=PRODUCT / 'app/src-tauri',
                                    env=dict(os.environ, OL_WIRE_PORT=port), capture_output=True, text=True, timeout=300)
            require(result.returncode == 0, (result.stdout[-600:], result.stderr[-600:]))
        finally:
            try:
                output, _ = provider.communicate(timeout=12)
            except subprocess.TimeoutExpired:
                provider.kill()
                provider.communicate()
                raise
    require(provider.returncode == 0, 'wire provider failed')
    calls, = [json.loads(s.removeprefix('OL_CALLS ')) for s in output.splitlines() if s.startswith('OL_CALLS ')]
    rows = [json.loads(s.removeprefix('OL_WIRE ')) for s in result.stdout.splitlines() if s.startswith('OL_WIRE ')]
    expected = [[i, case] for i in range(len(PROTOCOLS)) for case in CASES]
    require(calls == expected == [[r['i'], r['case']] for r in rows], ('wire requests', calls))
    for row in rows:
        events = [e for e in row['events'] if e['kind'] != 'streamMetric']
        if row['case'] == 'normal':
            require(row['error'] is None and events[-2:] == [{'kind':'finishReason', 'reason':'tool_calls'},
                                                              {'kind':'done'}], row)
            parts = events[:-2]
            require(all(e['kind'] == 'toolCall' for e in parts), parts)
            require([e['id'] for e in parts if e.get('id')] == ['write_l', 'write_r'], parts)
            for index in (0, 1):
                require(sum(e['index'] == index and bool(e.get('arguments')) for e in parts) >= 2, parts)
        else:
            # 错误前即使只出现第一份完整工具调用，也有提前写盘风险。
            require('502 Bad Gateway): [OL_STREAM_INCOMPLETE] ' in (row['error'] or '') and
                    events == [{'kind':'error', 'message':row['error']}], row)
    return rows


def controls(browser, layout, normal):
    """两条人工对照只改变首次错误，普通 502 恢复后再送真实 Chat 分片。"""
    def failure(detail):
        message = 'AI request failed (502 Bad Gateway): ' + detail
        return dict(error=message, events=[dict(kind='error', message=message)])

    legacy = failure('模型回复中断或格式错误，无法续传，未释放本次工具调用')
    with TemporaryDirectory(prefix='ol-wire-old-') as tmp:
        drive(browser, Path(tmp).resolve(), layout, 'partial', wire=dict(legacy, case='partial'))
    print('WIRE', layout, 'control legacy', flush=True)
    with TemporaryDirectory(prefix='ol-wire-retry-') as tmp:
        drive(browser, Path(tmp).resolve(), layout, 'normal', wire=normal, transient=failure('上游暂时不可用'))
    print('WIRE', layout, 'control retry', flush=True)


def main():
    """只有写工具这轮来自 Rust。读取和验证仍走原批次夹具，逐页隔离文件和进程。"""
    rows = capture()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            for layout in ('ide', 'agent'):
                for row in rows:
                    protocol, case = PROTOCOLS[row['i']], row['case']
                    with TemporaryDirectory(prefix='ol-wire-ui-') as tmp:
                        drive(browser, Path(tmp).resolve(), layout, case, wire=row)
                    print('WIRE', layout, protocol, case, flush=True)
                controls(browser, layout, rows[0])
        finally:
            browser.close()
    print('PASS wire UI ide agent')


if __name__ == '__main__':
    main()
