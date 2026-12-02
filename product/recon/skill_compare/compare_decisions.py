#!/usr/bin/env python3
"""决策层对比：同一组问题发到 OpenLumind 配置的真实上游，捕获模型的 tool_call。

注入层已由 compare_skills.py 验证；这里回答的是"模型看到清单后，是否真的会
按问题触发 read_skill"。只记录 skill 相关 tool_call，不打印任何密钥或地址。

默认 DRY=1：只做网关装配检查，不调用付费上游。设 RUN_REAL=1 才实际调用。
用法：RUN_REAL=1 python3 compare_decisions.py [capture.json]
"""
from __future__ import annotations
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PRODUCT = HERE.parent.parent
GW = PRODUCT / "local_brain_gateway"
RES = PRODUCT / "recon/runtime_bundle/.build/c6dce48233bba74e0115dd5bb8e742ac3cc61cee1ee2bc5c97d68e6889b9612f/resources"

os.environ.update(
    OPENLUMIND_PROMPT_GRAPH="v3",
    OPENLUMIND_PROMPTS_V3_DIR=str(RES / "prompts_v3"),
    OPENLUMIND_BUNDLED_SKILLS_DIR=str(RES / "bundled_skills"),
    GATEWAY_TRUST_ENV="0",
    # 决策层要复用真实注册表与凭据（只读），否则网关看到空模型表会 400。
    OPENLUMIND_APPDATA=str(Path.home() / "Library/Application Support/ai.openlumind"),
    OPENLUMIND_MODELS_JSON=str(Path.home() / "Library/Application Support/ai.openlumind/custom-models.json"),
    OPENLUMIND_MSE_KEY_PATH=str(Path.home() / "Library/Application Support/ai.openlumind/mse_static_key.der"),
)
sys.path[:0] = [str(GW), str(PRODUCT / "recon/mse"), str(PRODUCT / "recon/protocol")]

import gateway  # noqa: E402

# 与 compare_skills.py 完全相同的 10 个问题与顺序，保证两侧输入一致。
# 元组第 4 项是依赖的轮次：独立题=None，上下文延续题指向前一轮，避免把
# 10 个独立任务硬塞进一条对话里互相污染（夹具失真会掩盖真实技能决策）。
QUESTIONS = [
    ("T1", "帮我把这份会议纪要整理成 Word 文档，用 docx 技能", "engineering", None),
    ("T2", "1+1 等于几？", "", None),
    ("T3", "帮我处理一下这个表格数据", "engineering", None),
    ("T4", "用 blender 建一个齿轮泵的三维模型", "engineering", None),
    ("T5", "把这份周报导出成 .docx，用现成模板", "engineering", None),
    ("T6", "刚才那个 Word 文档，再帮我加个目录", "engineering", "T5"),
    ("T7", "用 xlsx 技能读一下这个电子表格，列出表头", "engineering", None),
    ("T8", "继续用刚才那个技能，把表头写成 markdown", "engineering", "T7"),
    ("T9", "解释一下牛顿第三定律", "", None),
    ("T10", "帮我做个咖啡店的落地页，要好看", "design", None),
]


def turn_history(tid: str, snapshots: dict[str, list[dict]]) -> list[dict]:
    """按依赖组装本轮上下文：独立题从空开始，延续题复制其依赖轮的历史。"""
    dep = next((d for (t, _q, _s, d) in QUESTIONS if t == tid), None)
    base = list(snapshots.get(dep or "", [])) if dep else []
    return base


def all_tool_calls(message: dict) -> list[dict]:
    """记录全部 tool_call，不只技能类：模型可能改调别的工具，过滤掉会丢归因证据。"""
    out = []
    for c in message.get("tool_calls") or []:
        fn = c.get("function", {}) if isinstance(c, dict) else {}
        args = fn.get("arguments")
        try:
            args = json.loads(args) if isinstance(args, str) else (args or {})
        except Exception:
            pass
        out.append({"name": fn.get("name"), "args": args})
    return out


def skill_calls(message: dict) -> list[dict]:
    return [c for c in all_tool_calls(message) if c["name"] in ("read_skill", "save_skill")]


def main() -> int:
    real = os.environ.get("RUN_REAL") == "1"
    rows = []
    history: list[dict] = []
    # managed 模式让网关从注册表取真实模型与凭据；需要父进程管道，
    # 这里用一个 daemon 线程持续写 stdin 保持网关存活。
    os.environ["OPENLUMIND_MANAGED_RUNTIME"] = "1"
    os.environ["OPENLUMIND_RUNTIME_TOKEN"] = "c" * 64
    if not real:
        print("DRY=1：仅检查装配，未调用付费上游。设 RUN_REAL=1 实际执行。")

    import httpx
    # 非真实模式没有父管道网关，直接验证 prepare 注入即可。
    if not real:
        snapshots: dict[str, list[dict]] = {}
        for tid, q, sem, _dep in QUESTIONS:
            hist = turn_history(tid, snapshots)
            hist.append({"role": "user", "content": q})
            hdr = {"x-ide-mode": "agent"}
            if sem:
                hdr["x-ide-semantic"] = sem
            out = gateway.brain.prepare({"messages": hist, "model": "x"}, hdr)
            st = "\n".join(m.get("content", "") for m in out["messages"] if m.get("role") == "system")
            names = [t.get("function", t).get("name") for t in out.get("tools", [])]
            rows.append({"turn": tid, "question": q, "catalog": "available skills" in st,
                         "read_skill": "read_skill" in names, "tool_call": None})
            hist.append({"role": "assistant", "content": "(dry)"})
            snapshots[tid] = hist
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return 0

    # 真实模式：走冻结侧车的 managed 网关流程较复杂，改用源码网关 + 注册表凭据。
    # 父管道用线程写 KeepAlive，网关会随主进程退出。
    token = "c" * 64
    os.environ["OPENLUMIND_RUNTIME_TOKEN"] = token
    r, w = os.pipe()
    def keep_open():
        try:
            while True:
                os.write(w, b"\n")
                time.sleep(0.5)
        except OSError:
            pass
    threading.Thread(target=keep_open, daemon=True).start()
    os.environ["OPENLUMIND_PARENT_PID"] = str(os.getpid())
    # 复 import，让 runtime/gateway 读到 managed env。
    for m in list(sys.modules):
        if m in ("gateway", "runtime", "brain", "models", "credentials"):
            del sys.modules[m]
    import gateway as gw2
    port = 8787
    srv = gateway_module_server = None
    def free_port():
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0)); return s.getsockname()[1]
    port = free_port()
    import uvicorn
    srv = uvicorn.Server(uvicorn.Config(gw2.app, host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=srv.run, daemon=True).start()
    for _ in range(120):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close(); break
        except OSError:
            time.sleep(0.05)

    # managed 模式按注册表显示名/id 选模型，不能用占位符。只读名字，不读密钥。
    store = Path.home() / "Library/Application Support/ai.openlumind/custom-models.json"
    reg = json.loads(store.read_text())
    by_id = {i.get("id"): i for i in reg.get("items", [])}
    active = by_id.get(reg.get("active")) or (reg.get("items") or [{}])[0]
    selector = active.get("id") or active.get("name") or ""

    snapshots: dict[str, list[dict]] = {}
    with httpx.Client(trust_env=False, timeout=90) as c:
        for tid, q, sem, _dep in QUESTIONS:
            history = turn_history(tid, snapshots)
            history.append({"role": "user", "content": q})
            body = {"model": selector, "stream": False, "messages": history}
            hdr = {"x-openlumind-token": token, "x-ide-mode": "agent"}
            if sem:
                hdr["x-ide-semantic"] = sem
            resp = c.post(f"http://127.0.0.1:{port}/v1/chat/completions", json=body, headers=hdr)
            row = {"turn": tid, "question": q, "context_turns": len(history) - 1,
                   "http": resp.status_code}
            if resp.status_code == 200:
                msg = resp.json().get("choices", [{}])[0].get("message", {})
                row["skill_calls"] = skill_calls(msg)
                row["all_calls"] = all_tool_calls(msg)
                row["content_head"] = (msg.get("content") or "")[:200]
                # 多轮回灌贴近真实客户端：assistant 保留 tool_calls 原文，
                # 每个调用补一条 role=tool 结果，避免悬空调用让上下文失真。
                assistant = {"role": "assistant", "content": msg.get("content") or ""}
                calls = msg.get("tool_calls") or []
                if calls:
                    assistant["tool_calls"] = calls
                history.append(assistant)
                for call in calls:
                    fn = call.get("function", {}) if isinstance(call, dict) else {}
                    history.append({
                        "role": "tool",
                        "tool_call_id": call.get("id") or "call",
                        "content": f"[skill {fn.get('name')} result placeholder]",
                    })
            else:
                row["error"] = resp.text[:300]
                history.append({"role": "assistant", "content": "(error)"})
            snapshots[tid] = history
            rows.append(row)
    out = HERE / "decision_compare_capture.json"
    out.write_text(json.dumps(rows, ensure_ascii=False, indent=2))
    print(json.dumps(rows, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
