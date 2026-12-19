"""在 run_offline.sh 自动发现的入口运行宿主回归。OPENLUMIND_CHAT_E2E=1 另需 Chrome 和带 Playwright 的 python3。"""
import os
from pathlib import Path
import re
import subprocess
import sys

PRODUCT = Path(__file__).resolve().parents[2]


def run(args, *, timeout=90):
    """固定 argv，失败时带回具体测试输出，不把输出中的部分通过当作整组通过。"""
    env = dict(os.environ, OPENLUMIND_WAVE3_A_RESOURCES=str(PRODUCT / 'local_brain_gateway/bundled_skills'))
    result = subprocess.run(args, cwd=PRODUCT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, env=env, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[-1]} exited {result.returncode}\n{result.stdout[-1800:]}')
    return result.stdout


def check_tap(output, minimum):
    """逐文件检查 TAP 终态，避免一个文件零用例被其他文件通过数抵消。"""
    pairs = re.findall(r'^# (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$', output, re.M)
    counts = {k: int(v) for k, v in pairs}
    n = counts.get('tests', 0)
    if len(pairs) != 6 or n < minimum or counts != dict(tests=n, **{'pass':n}, fail=0, skipped=0, cancelled=0, todo=0):
        raise ValueError(f'incomplete runtime TAP: {counts}')


def check_wire(lines, layouts):
    """防止只跑一个布局、漏掉一条协议或把普通 502 也一律禁用重试。"""
    expected = []
    for layout in layouts:
        expected.extend(f'WIRE {layout} {protocol} {case}' for protocol in ('chat', 'responses', 'messages')
                        for case in ('normal', 'partial', 'truncated'))
        expected.extend([f'WIRE {layout} control legacy', f'WIRE {layout} control retry'])
    if ([line for line in lines if line.startswith('WIRE ')] != expected or
            lines.count('PASS wire UI ide agent') != 1):
        raise ValueError('missing, repeated or unexpected wire scenario')


def main():
    """按独立测试组计数。未要求浏览器时不把 Chrome 场景计入通过数。"""
    suites = [('app/test/agent-runtime-evidence.test.mjs', 33), ('recon/agent_journal/bridge.mjs', 2),
              ('app/test/wave3-context-host.test.mjs', 25), ('app/test/wave2-health.test.mjs', 12),
              ('recon/agent_runtime/rollback.mjs', 5), ('recon/agent_runtime/rounds.mjs', 12)]
    # 旧 app/dist 已于 Phase 4-B2 退役：rollback.mjs 验证 Next 账本/工具循环的回退重验契约，
    # rounds.mjs 读受维护的 release/frontend/agent 运行控制器；两者都不探测 `app/dist`，
    # 否则开发机上残留的旧 dist 会改变跑的用例集合与断言数（P1-3）。
    browser = os.environ.get('OPENLUMIND_CHAT_E2E', '0')
    if browser not in ('0', '1'):
        raise ValueError('OPENLUMIND_CHAT_E2E must be 0 or 1')
    binary = os.environ.get('OPENLUMIND_E2E_BRAIN')
    # Rust 联测需要 Unix、Cargo 和桌面依赖。显式要求时不允许退回 IPC 回放。
    native = os.environ.get('OPENLUMIND_RUST_E2E', '0')
    if native not in ('0', '1') or (native == '1' and browser != '1'):
        raise ValueError('OPENLUMIND_RUST_E2E=1 requires OPENLUMIND_CHAT_E2E=1')
    total = len(suites) + 1 + (17 + 2 * bool(binary)) * int(browser) + int(native)
    passed = 0
    try:
        for path, minimum in suites:
            check_tap(run(['node', '--test', '--test-reporter=tap', path]), minimum)
            passed += 1
        if 'PASS flags, fallback, cache, refresh, HTTP, invalid' not in run(['node', 'recon/agent_policy/test_flags.cjs']):
            raise ValueError('missing policy verdict')
        passed += 1
        if browser == '1':
            layouts = ('ide', 'agent')
            chat = ['python3', '-B', 'recon/agent_runtime/chat.py']
            for flags in ([], ['--compare']):
                trace = run(chat + flags)
                for layout in layouts:
                    for label, outcome in [('success','success None'), ('stale','incomplete CHECK_STALE')]:
                        prefix = rf'^{layout}-{label} [0-9a-f]+ \d+ '
                        if len(re.findall(prefix + rf'outcome {outcome}$', trace, re.M)) != 1:
                            raise ValueError(f'missing or repeated {layout}-{label} outcome')
                        if flags and len(re.findall(prefix + 'acceptance ', trace, re.M)) != 1:
                            raise ValueError('missing acceptance comparison')
                passed += 1
            trace = run(chat + ['--stop-write'])
            for layout in layouts:
                for stage, writes in [('PreToolUse', 0), ('PostToolUse', 1)]:
                    verdict = rf'^{layout}-{stage} [0-9a-f]+ \d+ stopped writes={writes} summaries=1$'
                    if len(re.findall(verdict, trace, re.M)) != 1:
                        raise ValueError(f'missing or repeated {layout}-{stage} stop result')
            passed += 1
            draft = run(['python3', '-B', 'recon/agent_runtime/draft.py']).splitlines()
            if any(draft.count(f'PASS {layout} draft') != 1 for layout in layouts) or draft.count('PASS draft cold reopen') != 1:
                raise ValueError('missing or repeated cold-reopen verdict')
            passed += 1
            if run(['python3', '-B', 'recon/agent_runtime/budget_ui.py']).splitlines().count('PASS budget UI ide agent') != 1:
                raise ValueError('missing budget UI verdict')
            passed += 1
            if run(['python3', '-B', 'recon/agent_runtime/advisor_ui.py']).splitlines().count('PASS advisor UI ide agent') != 1:
                raise ValueError('missing advisor UI verdict')
            passed += 1
            rust = native == '1'
            if rust:
                check_wire(run(['python3', '-B', 'recon/agent_runtime/wire_ui.py'], timeout=540).splitlines(), layouts)
                passed += 1
            command_mode = 'Rust' if rust else 'UI'
            for script, verdict, cases in (
                ('stop_ui', 'PASS stop UI ide agent', ('model', 'stop', 'queue', 'SessionStart', 'UserPromptSubmit')),
                ('stop_tools_ui', 'PASS stop tools UI ide agent', ('approval', 'worker', 'mcp')),
                ('stream_ui', 'PASS stream UI ide agent', ('normal', 'cancel')),
                ('steering_ui', 'PASS steering UI ide agent', ('queued', 'insert')),
                ('side_session_ui', 'PASS side session UI ide agent', ('fresh',)),
                ('session_stop_ui', 'PASS session stop UI ide agent', ('',)),
                ('batch_ui', 'PASS batch UI ide agent', ('normal', 'split', 'same_id', 'changed_id', 'restart', 'partial', 'duplicate', 'missing', 'blank')),
                ('command_stop_ui', f'PASS command stop {command_mode} ide agent', ('foreground', 'background', 'timeout', 'switch')),
            ):
                use_rust = rust and script == 'command_stop_ui'
                argv = ['python3', '-B', f'recon/agent_runtime/{script}.py']
                if use_rust:
                    argv.append('--rust')
                lines = run(argv, timeout=570 if use_rust else 90).splitlines()
                if lines.count(verdict) != 1:
                    raise ValueError(f'missing or repeated {script} verdict')
                for layout in layouts:
                    for case in cases:
                        prefix = f'{layout} {case}'.rstrip() + ' '
                        if sum(line.startswith(prefix) for line in lines) != 1:
                            raise ValueError(f'missing or repeated {script} scenario: {prefix}')
                passed += 1
            # 每项独立开启两页。缺一例、重复一例，或仅执行原循环都不能算通过。
            comparisons = run(['python3', '-B', 'recon/agent_runtime/batch_ui.py', '--compare'], timeout=240).splitlines()
            expected = [f'MATCH {layout} {case}' for layout in layouts for case in
                        ('normal','split','same_id','changed_id','restart','partial','duplicate','missing','blank')]
            if ([line for line in comparisons if line.startswith('MATCH ')] != expected or
                    comparisons.count('PASS independent comparison ide agent') != 1):
                raise ValueError('incomplete independent loop comparison')
            passed += 1
            # 排队与立即插入逐例比较两条驱动；插话与取消的预期差异在脚本内单独断言。
            steering = run(['python3', '-B', 'recon/agent_runtime/steering_ui.py', '--compare'], timeout=300).splitlines()
            expected_steer = [f'MATCH steering {layout} {case}' for layout in layouts for case in ('queued', 'insert')]
            if ([line for line in steering if line.startswith('MATCH steering')] != expected_steer or
                    steering.count('PASS steering compare ide agent') != 1):
                raise ValueError('incomplete steering comparison')
            passed += 1
            archive = run(['python3', '-B', 'recon/agent_runtime/archive_ui.py']).splitlines()
            if any(archive.count(f'PASS {layout} archive fail/fail/ok/fail/ok + cold reopen Plan & draft') != 1 for layout in layouts):
                raise ValueError('missing archive recovery verdict')
            passed += 1
            if binary:
                binary = str(Path(binary).resolve(strict=True))
                greeting = run(['python3', '-B', 'recon/agent_runtime/greeting.py', '--binary', binary])
                if any(len(re.findall(rf'^{layout} {case} ', greeting, re.M)) != 1
                       for layout in layouts for case in ('normal','linked')):
                    raise ValueError('missing greeting verdict')
                passed += 1
                paired = run(chat + ['--paired-binary', binary])
                if any(len(re.findall(rf'^{layout}-{case} [0-9a-f]+ \d+ outcome ', paired, re.M)) != 1
                       for layout in layouts for case in ('repair','missing')):
                    raise ValueError('missing paired verdict')
                passed += 1
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print('FAIL', exc)
    print(f'{passed}/{total} passed')
    return int(passed != total)


if __name__ == '__main__':
    sys.exit(main())
