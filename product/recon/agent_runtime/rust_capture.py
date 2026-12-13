"""双布局命令联测：只传递当前用例的编号和动作，不接收脚本、路径或任意命令。"""
import json
import os
from pathlib import Path
import subprocess
import threading

from chat import require


def test_executable():
    """由当前检出的 Cargo 目标定位测试程序，不能复用目录中碰巧存在的旧程序。"""
    cwd = Path(__file__).resolve().parents[2] / 'app/src-tauri'
    build = subprocess.run(['cargo', 'test', '--locked', '--lib', '--no-run', '--message-format=json'],
                           cwd=cwd, text=True, encoding='utf-8', stdout=subprocess.PIPE, timeout=450)
    items = [json.loads(line) for line in build.stdout.splitlines()]
    if build.returncode:
        for item in items:
            msg = item.get('message', {})
            if msg.get('level') == 'error':
                print(msg.get('rendered'))
        build.check_returncode()
    programs = [m['executable'] for m in items if m.get('executable') and m['target']['name'] == 'lumind_ide_lib']
    require(len(programs) == 1, 'expected one Rust test executable')
    return programs[0]


class RustCapture:
    """一页一进程；进程有 PID 后才允许点击，Rust 校验磁盘和进程树后才回传结果。"""
    def __init__(self, executable, background):
        self.executable = executable
        self.background = background
        self.process = None
        self.done = False
        self.lines = []

    def start(self, capture_id, timeout_secs):
        """将真实 IPC 时限传到执行器，测试自身的退出保护独立于此值。"""
        require(type(timeout_secs) is int and 1 <= timeout_secs <= 7200, 'invalid capture timeout')
        require(self.process is None and type(capture_id) is int and 0 < capture_id < 2**53, 'invalid capture')
        self.capture_id = capture_id
        self.process = subprocess.Popen(
            [self.executable, '--ignored', '--exact', 'tasks::capture_ui_tests::chat_capture', '--nocapture'],
            env=dict(os.environ, OL_TEST_CAPTURE_ID=str(capture_id), OL_TEST_CAPTURE_SECS=str(timeout_secs)),
            text=True, encoding='utf-8',
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        ready = threading.Event()

        def consume():
            for line in self.process.stdout:
                self.lines.append(line.strip())
                if line.strip() == f'OL_READY {capture_id}':
                    ready.set()
            ready.set()

        self.reader = threading.Thread(target=consume, daemon=True)
        self.reader.start()
        require(ready.wait(8) and f'OL_READY {capture_id}' in self.lines, self.lines[-8:])

    def finish(self, capture_id, action):
        require(self.process is not None and not self.done and capture_id == self.capture_id, 'wrong or repeated capture')
        require(action == ('release' if self.background else 'cancel'), 'wrong action for capture')
        self.process.stdin.write(f'{action} {capture_id}\n')
        self.process.stdin.close()
        self.process.wait(timeout=18)
        self.reader.join(timeout=2)
        results = [line.removeprefix('OL_RESULT ') for line in self.lines if line.startswith('OL_RESULT ')]
        require(self.process.returncode == 0 and len(results) == 1 and not self.reader.is_alive(), self.lines[-10:])
        result = json.loads(results[0])
        require(result['cancelled'] is (not self.background) and not result['timedOut'], result)
        self.done = True
        return result

    def close(self):
        """失败时通过 EOF 通知测试程序回收其进程树，不干预其他命令。"""
        if self.process is None:
            return
        if not self.process.stdin.closed:
            self.process.stdin.close()
        self.process.wait(timeout=20)
        self.reader.join(timeout=2)
        self.process.stdout.close()
