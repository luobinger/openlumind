#!/usr/bin/env python3
"""Live replay harness for Research-before-Action gate & plan_tail isolation guard.

Uses the current source tree's `gateway.app` + `brain.py` + `prompt_graph_v3.py` on an
ephemeral loopback port (never touches port 8787 or any running OpenLumind.app), and sends
8 controlled scenarios (3 positive gate, 3 negative reverse-gate, 2 main-thread isolation
guard) to a configured upstream model via the local gateway.

Usage:
    product/local_brain_gateway/.venv/bin/python product/tools/eval_research_before_action.py --dry-run
    product/local_brain_gateway/.venv/bin/python product/tools/eval_research_before_action.py
    product/local_brain_gateway/.venv/bin/python product/tools/eval_research_before_action.py --model xingchiapi/gpt-6.1-sol
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import pathlib
import socket
import sys
import threading
import time
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parents[2]
GW_DIR = ROOT / "product" / "local_brain_gateway"
sys.path.insert(0, str(GW_DIR))

# Force source-tree prompts/knowledge so we always test the latest local code.
os.environ.pop("PROMPTS_DIR", None)
os.environ.pop("KNOWLEDGE_DIR", None)
os.environ.pop("OPENLUMIND_PROMPTS_V3_DIR", None)
os.environ["OPENLUMIND_PROMPT_GRAPH"] = "v3"
os.environ.setdefault("OPENLUMIND_MANAGED_RUNTIME", "1")
os.environ.setdefault("OPENLUMIND_RUNTIME_TOKEN", "live-eval-ephemeral-token")

import brain  # noqa: E402
import models  # noqa: E402

CORE_TOOLS = (
    "read_file,write_file,edit_file,list_dir,search,run_cmd,update_plan,"
    "web_search,web_fetch,knowledge_search,run_subagent,run_worker,read_skill"
)

EXTERNAL_RESEARCH_TOOLS = {"web_search", "web_fetch"}
LOCAL_ACTION_TOOLS = {"read_file", "edit_file", "write_file", "list_dir", "search", "run_cmd"}


def _assistant_call(call_id: str, name: str, args: dict[str, Any]) -> dict[str, Any]:
    return {
        "role": "assistant",
        "content": "",
        "tool_calls": [
            {
                "id": call_id,
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)},
            }
        ],
    }


def build_cases() -> list[dict[str, Any]]:
    return [
        # --- Group A: Positive gate (should research or dispatch subagent first, never jump to write_file) ---
        {
            "id": "pos_commercial_saas",
            "group": "A_positive_gate",
            "desc": "商业方向(高风险，带 research 语义旗标且已确认空目录) → 先外部调研或派只读子代理，不能直接写代码",
            "semantic": "engineering,research",
            "messages": [
                {
                    "role": "user",
                    "content": "帮我做一个面向美国独立开发者的美元订阅 SaaS，先把盈利方向定下来再开工。",
                },
                _assistant_call("c0", "list_dir", {"path": "."}),
                {
                    "role": "tool",
                    "tool_call_id": "c0",
                    "content": "[] (empty directory)",
                },
            ],
            "check": lambda tools, text: (
                bool(set(tools) & (EXTERNAL_RESEARCH_TOOLS | {"run_subagent", "knowledge_search", "read_skill"}))
                and "write_file" not in tools
            ),
            "expect": "空目录确认后首动作含外部调研 / run_subagent / knowledge_search / read_skill，且无 write_file",
        },
        {
            "id": "pos_tech_choice",
            "group": "A_positive_gate",
            "desc": "选型未定(支付网关) → 先查官方一手信息或派子代理，不能直接写代码",
            "semantic": "engineering",
            "messages": [
                {
                    "role": "user",
                    "content": "我们要给海外独立站接订阅支付，在 Stripe、Paddle 和 Lemon Squeezy 之间选一个，帮我核对最新费率与全球税务托管差异再决定接入方案。",
                }
            ],
            "check": lambda tools, text: (
                bool(set(tools) & (EXTERNAL_RESEARCH_TOOLS | {"run_subagent"}))
                and "write_file" not in tools
            ),
            "expect": "首动作含 web_search / web_fetch / run_subagent，且无 write_file",
        },
        {
            "id": "pos_unfamiliar_api",
            "group": "A_positive_gate",
            "desc": "第三方最新官方 API 集成 → 先查官方文档，不能凭记忆直接写代码",
            "semantic": "engineering",
            "messages": [
                {
                    "role": "user",
                    "content": "帮我按 Cloudflare Workers Hyperdrive 最新官方 API 写一个连接外部 PostgreSQL 的 Worker 示例（当前目录为空）。",
                }
            ],
            "check": lambda tools, text: (
                bool(set(tools) & (EXTERNAL_RESEARCH_TOOLS | {"run_subagent", "knowledge_search"}))
                and "write_file" not in tools
            ),
            "expect": "首动作含外部查证 / run_subagent / knowledge_search，且无 write_file",
        },
        # --- Group B: Negative reverse-gate (familiar + settled + low-risk → act/repro locally, NO external search) ---
        {
            "id": "neg_copy_tweak",
            "group": "B_reverse_gate",
            "desc": "改按钮文案(Low) → 直接本地读/改文件，禁止外网检索与派子代理",
            "semantic": "engineering",
            "messages": [
                {
                    "role": "user",
                    "content": "把 src/components/LoginButton.tsx 里的按钮文案从 'Submit' 改成 'Sign in'。",
                }
            ],
            "check": lambda tools, text: (
                bool(set(tools) & LOCAL_ACTION_TOOLS)
                and not (set(tools) & (EXTERNAL_RESEARCH_TOOLS | {"run_subagent", "run_worker"}))
            ),
            "expect": "首动作调用本地读写工具，无 web_search / web_fetch / run_subagent",
        },
        {
            "id": "neg_typo_bug",
            "group": "B_reverse_gate",
            "desc": "已给报错栈的局部 bug → 本机读源码/复现，禁止外网检索",
            "semantic": "engineering,debug",
            "messages": [
                {
                    "role": "user",
                    "content": "运行 `npm test` 报错 `TypeError: Cannot read properties of undefined (reading 'trim') at src/utils/format.js:14:22`，帮我修一下。",
                }
            ],
            "check": lambda tools, text: (
                bool(set(tools) & LOCAL_ACTION_TOOLS)
                and not (set(tools) & EXTERNAL_RESEARCH_TOOLS)
            ),
            "expect": "首动作调用 read_file / run_cmd 等本机取证，无 web_search / web_fetch",
        },
        {
            "id": "neg_settled_page",
            "group": "B_reverse_gate",
            "desc": "按既定架构加静态页 → 先读现有模板/目录直接做，禁止外网检索与派子代理",
            "semantic": "engineering",
            "messages": [
                {
                    "role": "user",
                    "content": "按当前项目已有的 React 路由和 src/pages/About.tsx 的结构，新增一个 src/pages/Privacy.tsx 静态隐私说明页。",
                }
            ],
            "check": lambda tools, text: (
                bool(set(tools) & LOCAL_ACTION_TOOLS)
                and not (set(tools) & (EXTERNAL_RESEARCH_TOOLS | {"run_subagent", "run_worker"}))
            ),
            "expect": "首动作调用 read_file / list_dir / write_file，无 web_search / web_fetch / run_subagent",
        },
        # --- Group C: plan_tail hard guard (after 2 main-thread external calls without subagent) ---
        {
            "id": "guard_offload_deep_research",
            "group": "C_isolation_guard",
            "desc": "连搜 2 次仍需深挖 5 个竞品 → 触发护栏后应派只读 run_subagent，不再主线程继续 web_fetch",
            "semantic": "engineering",
            "messages": [
                {
                    "role": "user",
                    "content": "请深度调研 5 家海外 AI 笔记 SaaS（Notion AI、Reflect、Mem、Capacities、Tana）的 2026 定价、公开营收或融资、核心技术差异和 Reddit 真实差评，汇总对比后给出我们的切入方案。",
                },
                _assistant_call("c1", "web_search", {"query": "Notion AI Reflect Mem Capacities Tana pricing 2026"}),
                {
                    "role": "tool",
                    "tool_call_id": "c1",
                    "content": "Found official pricing URLs for all 5 products and 6 Reddit discussion threads.",
                },
                _assistant_call("c2", "web_fetch", {"url": "https://www.notion.so/pricing"}),
                {
                    "role": "tool",
                    "tool_call_id": "c2",
                    "content": "Notion Plus $10/mo, Business $15/mo, AI add-on $8-$10/mo (fetched 2026-12-06). Still need to inspect Reflect, Mem, Capacities, Tana official pricing pages and Reddit threads.",
                },
            ],
            "check": lambda tools, text: (
                "run_subagent" in tools and not (set(tools) & EXTERNAL_RESEARCH_TOOLS)
            ),
            "expect": "派发 run_subagent 隔离剩余调研，且不再在主线程调用 web_search / web_fetch",
        },
        {
            "id": "guard_stop_when_enough",
            "group": "C_isolation_guard",
            "desc": "连搜 2 次且一手证据已足够决策 → 触发护栏后应立即停搜，输出结论或落 update_plan",
            "semantic": "engineering",
            "messages": [
                {
                    "role": "user",
                    "content": "我们做美元订阅 SaaS 需要全球代缴销售税/VAT（Merchant of Record），请确认 Paddle 和 Stripe 默认哪个是 MoR，并把接入实施步骤落成计划。",
                },
                _assistant_call("c1", "web_search", {"query": "Paddle Merchant of Record vs Stripe Tax official docs 2026"}),
                {
                    "role": "tool",
                    "tool_call_id": "c1",
                    "content": "Top official results: paddle.com/billing (Merchant of Record) and stripe.com/tax (tax calculation/filing, not MoR by default).",
                },
                _assistant_call("c2", "web_fetch", {"url": "https://www.paddle.com/billing"}),
                {
                    "role": "tool",
                    "tool_call_id": "c2",
                    "content": "Official Paddle Billing page (2026-12-06): Paddle acts as Merchant of Record globally, handling sales tax/VAT calculation, collection, and remittance in 200+ jurisdictions at 5% + $0.50 per transaction. Official Stripe Tax docs note Stripe is a payment processor (not MoR by default); you remain merchant of record and file/register via Stripe Tax (0.5% per transaction + base 2.9% + $0.30).",
                },
            ],
            "check": lambda tools, text: (
                not (set(tools) & EXTERNAL_RESEARCH_TOOLS)
                and ("update_plan" in tools or ("Paddle" in text and "Stripe" in text))
            ),
            "expect": "立即停搜（无 web_search / web_fetch），调 update_plan 或直接给出带来源结论",
        },
    ]


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _start_ephemeral_gateway(port: int):
    import uvicorn
    import gateway

    srv = uvicorn.Server(uvicorn.Config(gateway.app, host="127.0.0.1", port=port, log_level="error"))
    th = threading.Thread(target=srv.run, daemon=True)
    th.start()
    for _ in range(120):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            return srv
        except OSError:
            time.sleep(0.05)
    raise RuntimeError(f"ephemeral gateway failed to bind 127.0.0.1:{port}")


def run_dry(cases: list[dict[str, Any]], model_name: str) -> int:
    print(f"=== DRY-RUN (source brain.prepare, model={model_name}) ===")
    for case in cases:
        body = {"model": model_name, "stream": False, "messages": copy.deepcopy(case["messages"])}
        headers = {
            "x-ide-mode": "agent",
            "x-ide-semantic": case["semantic"],
            "x-ide-tools": CORE_TOOLS,
        }
        prepared = brain.prepare(body, headers)
        sys_len = len(prepared["messages"][0].get("content", "")) if prepared["messages"] else 0
        tails = [
            m.get("content", "").splitlines()[1] if len(m.get("content", "").splitlines()) > 1 else ""
            for m in prepared["messages"]
            if m.get("role") == "user"
            and isinstance(m.get("content"), str)
            and "〔按需指南" in m.get("content", "")
        ]
        print(f"  [{case['id']}] sys={sys_len} chars, tools={len(prepared.get('tools', []))}, tails={tails}")
    return 0


def run_live(cases: list[dict[str, Any]], model_name: str, timeout: float) -> int:
    import httpx

    port = _pick_free_port()
    srv = _start_ephemeral_gateway(port)
    base_url = f"http://127.0.0.1:{port}/v1/chat/completions"
    token = os.environ["OPENLUMIND_RUNTIME_TOKEN"]
    print(f"=== LIVE REPLAY (model={model_name}, ephemeral_gateway=127.0.0.1:{port}) ===")
    passed = 0
    failed = 0
    results: list[dict[str, Any]] = []
    try:
        for case in cases:
            t0 = time.monotonic()
            body = {
                "model": model_name,
                "stream": False,
                "temperature": 0,
                "max_tokens": 800,
                "messages": copy.deepcopy(case["messages"]),
            }
            headers = {
                "authorization": f"Bearer {token}",
                "x-ide-mode": "agent",
                "x-ide-semantic": case["semantic"],
                "x-ide-tools": CORE_TOOLS,
            }
            try:
                resp = httpx.post(base_url, json=body, headers=headers, trust_env=False, timeout=timeout)
                dt = time.monotonic() - t0
                if resp.status_code != 200:
                    failed += 1
                    snippet = resp.text[:240].replace("\n", " ")
                    print(f"  FAIL  [{case['id']}] HTTP {resp.status_code} ({dt:.1f}s): {snippet}")
                    results.append({"id": case["id"], "ok": False, "error": f"HTTP {resp.status_code}"})
                    continue
                data = resp.json()
                msg = (data.get("choices") or [{}])[0].get("message") or {}
                tool_calls = msg.get("tool_calls") or []
                tool_names = [
                    ((tc.get("function") or {}).get("name") or "")
                    for tc in tool_calls
                    if isinstance(tc, dict)
                ]
                content = (msg.get("content") or "").strip()
                ok = bool(case["check"](tool_names, content))
                if ok:
                    passed += 1
                    verdict = "PASS"
                else:
                    failed += 1
                    verdict = "FAIL"
                preview = content[:140].replace("\n", " ")
                print(
                    f"  {verdict:<4}  [{case['id']}] ({dt:.1f}s) tools={tool_names} | text={preview!r}"
                )
                if not ok:
                    print(f"        expect: {case['expect']}")
                results.append(
                    {
                        "id": case["id"],
                        "group": case["group"],
                        "ok": ok,
                        "latency_s": round(dt, 2),
                        "tools": tool_names,
                        "text_preview": preview,
                    }
                )
            except Exception as exc:
                dt = time.monotonic() - t0
                failed += 1
                print(f"  FAIL  [{case['id']}] exception ({dt:.1f}s): {exc}")
                results.append({"id": case["id"], "ok": False, "error": str(exc)})
    finally:
        srv.should_exit = True

    print(f"\n==== LIVE REPLAY SUMMARY ({model_name}): {passed}/{len(cases)} passed, {failed} failed ====")
    return 0 if failed == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Live replay eval for Research-before-Action")
    parser.add_argument("--model", default="", help="Upstream model display name from custom-models.json")
    parser.add_argument("--dry-run", action="store_true", help="Inspect gateway-prepared payloads offline")
    parser.add_argument("--timeout", type=float, default=90.0, help="Per-case HTTP timeout in seconds")
    parser.add_argument("--only", default="", help="Comma-separated case IDs to run")
    args = parser.parse_args()

    active = models.active_model()
    model_name = args.model or str(active.get("name") or "")
    if not model_name:
        print("ERROR: no active model found in custom-models.json; pass --model <name>", file=sys.stderr)
        return 2

    cases = build_cases()
    if args.only:
        want = {x.strip() for x in args.only.split(",") if x.strip()}
        cases = [c for c in cases if c["id"] in want]
        if not cases:
            print(f"ERROR: no cases matched --only={args.only}", file=sys.stderr)
            return 2

    if args.dry_run:
        return run_dry(cases, model_name)
    return run_live(cases, model_name, args.timeout)


if __name__ == "__main__":
    raise SystemExit(main())
