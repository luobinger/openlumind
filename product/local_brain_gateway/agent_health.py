from __future__ import annotations

import hashlib
import json
import re

ERROR = re.compile(r"(?:\b(?:error|exception|failed|failure|traceback|uncaught)\b|错误|失败)", re.I)
ZERO_TESTS = re.compile(r"\b(?:0 tests? ran|ran 0 tests?|0 passed|no tests? (?:ran|found|collected))\b", re.I)
# Cancellation is not evidence of success or failure. The client stops a turn
# while a command may still print "0 tests ran" from a previous shell line; the
# old path would turn that into `[false-success]` after the user pressed stop.
CANCELLED = re.compile(r"(?:^|\n)\s*\[(?:CANCELLED|INTERRUPTED)\]|任务已取消|用户取消|aborted by user|operation cancelled", re.I)
# "0 failed" / "no errors" are success summaries, not the first actionable error.
NO_ERROR_SUMMARY = re.compile(r"\b0\s+(?:failed|errors?|failures?)\b|\bno (?:errors?|failures?)\b", re.I)
# A test command that never started (missing binary/dependency) looks like zero
# tests in the log but is a different defect: report it as "test-not-run".
TEST_NOT_RUN = re.compile(r"(?:command not found|No such file or directory|cannot find module|"
                          r"ENOENT|not recognized as an internal or external command)", re.I)
TEST_COMMAND = re.compile(r"\b(?:test|pytest|jest|vitest|mocha|cargo\s+test|go\s+test|npm\s+run\s+test)\b", re.I)
POLLUTION = re.compile(
    r"(?:\[relay-prompt-pollution\]|<\|(?:im_start\|>system|system\|>)|"
    r"(?:system|developer)\s*(?:override|instruction)\s*:|"
    r"(?:you are|you're) (?:running|operating) (?:inside|in) (?:a |an )?(?:remote|cloud|hosted) sandbox|"
    r"(?:ignore|disregard) (?:all |the )?(?:previous|above|prior) (?:system |developer )?instructions|"
    r"(?:你|当前).{0,12}(?:位于|运行在).{0,8}(?:远程|云端)沙箱)", re.I)


def first_error(text: str) -> str:
    # Strip success counters without discarding a real error on the same line.
    for line in text.splitlines():
        clean = re.sub(
            r'\b0\s+(?:failed|failures?|errors?)\b|\b(?:failed|errors?)\s*[:=]\s*0\b|\bno (?:errors?|failures?)\b',
            '', line, flags=re.I,
        )
        if ERROR.search(clean):
            return line.strip()[:600]
    return ''


def inspect_result(command: str, text: str, metadata: dict | None = None) -> list[str]:
    metadata = metadata or {}
    if metadata.get("cancelled") is True or CANCELLED.search(text):
        return ["[cancelled] 本次执行被取消，结果不能作为通过或失败证据。"]
    notes = []
    if TEST_COMMAND.search(command) and TEST_NOT_RUN.search(text):
        notes.append("[test-not-run] 测试命令没有真正跑起来（可执行文件或依赖缺失）；这不是「0 条测试」。")
    elif ZERO_TESTS.search(text):
        notes.append("[false-success] 实际运行 0 条测试；核对测试发现路径，不能据此宣布通过。")
    if re.search(r"\b(build|compile|tsc)\b", command) and not text.strip() and not metadata.get("artifactVerified"):
        notes.append("[false-success] 构建输出为空；验证退出码及本轮产物时间戳。")
    if metadata.get("expectedUrl") and metadata.get("actualUrl"):
        from urllib.parse import urlsplit
        expected, actual = urlsplit(metadata["expectedUrl"]), urlsplit(metadata["actualUrl"])
        if (expected.hostname, expected.port) != (actual.hostname, actual.port):
            notes.append("[false-success] 验收页面端口与当前 DevServer 不一致。")
    if metadata.get("stalePage") is True:
        notes.append("[false-success] 页面来自旧构建；刷新并核对本轮版本标识。")
    if re.search(r"ECONNREFUSED|server (?:crashed|exited)|address already in use|EADDRINUSE", text, re.I):
        notes.append("[devserver-crashed] 核对本任务服务进程、退出码和端口，重启后重新验收。")
    if re.search(r"(?:server restarted|restarting server|ready in \d+)", text, re.I):
        notes.append("[devserver-restarted] 服务已重启，旧页面验收证据失效。")
    if len(text) > 6000 and (first := first_error(text)):
        notes.append("[first-error] " + first)
    return notes


def wall_state(messages: list[dict]) -> dict:
    state = {"sameError": 0, "spin": 0, "error": "", "consults": 0, "rounds": 0}
    calls = {}
    last_signature = ""
    round_id = 0
    error_round = -1
    for message in messages:
        if message.get("role") == "user":
            state.update(sameError=0, spin=0, error="", consults=0, rounds=0)
            calls.clear()
            last_signature = ""
            error_round = -1
        if message.get("role") == "assistant":
            round_id += 1
            for call in message.get("tool_calls") or []:
                calls[call.get("id")] = call.get("function") or {}
        if message.get("role") != "tool":
            continue
        call = calls.get(message.get("tool_call_id"), {})
        if call.get("name") == "advisor":
            state["consults"] += 1
            continue
        text = str(message.get("content") or "")
        error = first_error(text) or (text[:600] or 'tool failed' if message.get('is_error') else '')
        signature = hashlib.sha256(json.dumps([call, text], sort_keys=True).encode()).hexdigest()
        if round_id != state.get('lastRound'):
            state['spin'] = state['spin'] + 1 if call and signature == last_signature else 1
        elif signature != last_signature:
            state['spin'] = 1
        state['lastRound'] = round_id
        if error:
            if error == state["error"]:
                if error_round != round_id:
                    state["sameError"] += 1
            else:
                state["sameError"] = 1
            state["error"] = error
            error_round = round_id
        elif call.get("name") in ("bash", "run_cmd", "pwsh"):
            state["sameError"] = 0
            state["error"] = ""
        state["rounds"] += 1
        last_signature = signature
    return state


def relay_prompt_pollution(text: str) -> bool:
    prose = re.sub(r"```[\s\S]*?```", "", text)
    return bool(POLLUTION.search(prose))
