#!/usr/bin/env python3
"""同组问题逐轮对比：OpenLumind 网关注入 vs 当前 agent 侧技能机制。

这是可复现的注入层对比。对每一轮，用 mock 上游捕获 OpenLumind 实际转发给
模型的请求体（system + tools），核对技能清单完整性、read_skill schema，
以及多轮上下文里清单是否每轮都注入且一致。

当前 agent 侧对照的是机制而非模型自由决策：系统提示常驻 name: description
清单 + read_skill(name,why) 工具，模型自主选择。两侧模型不同，所以脚本不
比较"具体读了哪个技能"（那是模型行为），只比较"决策输入是否等价"。
技能调用决策层的实测另见 design/status/session_log 的技能调用对比表。

用法：python3 compare_skills.py [capture.json]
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
RES = PRODUCT / "recon/runtime_bundle/.build/c6dce48233bba74e0115dd5bb8e742ac3cc61cee1ee2bc5c97d68e6889b9612f/resources"
GW = PRODUCT / "local_brain_gateway"

# 冻结资源：v3 提示词 + 71 技能，与正式包同源。
os.environ.update(
    OPENLUMIND_PROMPT_GRAPH="v3",
    OPENLUMIND_PROMPTS_V3_DIR=str(RES / "prompts_v3"),
    OPENLUMIND_BUNDLED_SKILLS_DIR=str(RES / "bundled_skills"),
    UPSTREAM_BASE="http://127.0.0.1:9913/v1",
    UPSTREAM_KEY="testkey",
    UPSTREAM_MODEL="mock-model",
    GATEWAY_TRUST_ENV="0",
    OPENLUMIND_APPDATA=str(HERE / ".skill_compare_data"),
)
for k in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
    os.environ.pop(k, None)
sys.path[:0] = [str(GW), str(PRODUCT / "recon/mse"), str(PRODUCT / "recon/protocol")]

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

CAPTURED: list[dict] = []
mock = FastAPI()


@mock.post("/v1/chat/completions")
async def up(request: Request):
    CAPTURED.append(await request.json())
    return JSONResponse({"id": "x", "object": "chat.completion",
                         "choices": [{"index": 0, "message": {"role": "assistant", "content": "MOCK"},
                                      "finish_reason": "stop"}], "usage": {}})


import gateway  # noqa: E402  读上面设好的 env


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve(app, port: int):
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=srv.run, daemon=True).start()
    for _ in range(120):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            return srv
        except OSError:
            time.sleep(0.05)
    raise SystemExit(f"端口未起: {port}")


# 问题集：each turn = (id, 用户问题, 语义旗标, 期望类别, 说明)
# 期望类别 only 用于人工判读，不作为脚本断言（技能选择是模型行为）。
TURNS = [
    ("T1", "帮我把这份会议纪要整理成 Word 文档，用 docx 技能", "engineering", "应触发-docx", "单轮·明确点名技能"),
    ("T2", "1+1 等于几？", "", "不应触发", "单轮·通用闲聊"),
    ("T3", "帮我处理一下这个表格数据", "engineering", "歧义-可能xlsx", "相近/歧义·未点名格式"),
    ("T4", "用 blender 建一个齿轮泵的三维模型", "engineering", "应触发-blender", "单轮·明确点名技能"),
    ("T5", "把这份周报导出成 .docx，用现成模板", "engineering", "应触发-docx", "相近表述·docx"),
    ("T6", "刚才那个 Word 文档，再帮我加个目录", "engineering", "上下文延续-docx", "多轮·依赖 T5 上下文"),
    ("T7", "用 xlsx 技能读一下这个电子表格，列出表头", "engineering", "应触发-xlsx", "明确点名技能"),
    ("T8", "继续用刚才那个技能，把表头写成 markdown", "engineering", "上下文延续-xlsx", "多轮·依赖 T7 上下文"),
    ("T9", "解释一下牛顿第三定律", "", "不应触发", "单轮·知识问答"),
    ("T10", "帮我做个咖啡店的落地页，要好看", "design", "歧义-可能ui-design", "相近/歧义·设计类"),
]


def system_text(req: dict) -> str:
    return "\n".join(m.get("content", "") for m in req.get("messages", [])
                     if isinstance(m, dict) and m.get("role") == "system" and isinstance(m.get("content"), str))


def catalog_lines(sys_text: str) -> list[str]:
    """只数 available skills 块内的 `- name: desc` 行。

    块外的提示词正文也有 `- x: y` 项目符号，混进来会把 71 数成 99——夹具
    误报会掩盖真实缺陷，所以先按标记切块再解析。
    """
    lines = sys_text.splitlines()
    start = next((i for i, ln in enumerate(lines) if "available skills (name: description)" in ln), None)
    if start is None:
        return []
    out = []
    for ln in lines[start + 1:]:
        if ln.startswith("--- "):
            break
        if ln.startswith("- "):
            out.append(ln)
    return out


def tool_names(req: dict) -> list[str]:
    out = []
    for t in req.get("tools", []) or []:
        fn = t.get("function", t)
        if isinstance(fn, dict) and fn.get("name"):
            out.append(fn["name"])
    return out


def read_skill_schema(req: dict) -> dict | None:
    for t in req.get("tools", []) or []:
        fn = t.get("function", t)
        if isinstance(fn, dict) and fn.get("name") == "read_skill":
            return fn
    return None


def run(mirror: Path) -> int:
    gw_port = free_port()
    serve(mock, 9913)
    serve(gateway.app, gw_port)
    import httpx

    rows = []
    history: list[dict] = []
    fails = 0
    with httpx.Client(trust_env=False) as c:
        for tid, question, sem, expect, note in TURNS:
            history.append({"role": "user", "content": question})
            body = {"model": "mock-model", "stream": False, "messages": list(history)}
            headers = {"x-ide-mode": "agent"}
            if sem:
                headers["x-ide-semantic"] = sem
            r = c.post(f"http://127.0.0.1:{gw_port}/v1/chat/completions", json=body,
                       headers=headers, timeout=30)
            if r.status_code != 200 or not CAPTURED:
                print(f"FAIL {tid}: 网关未成功注入/捕获 status={r.status_code}")
                fails += 1
                continue
            injected = CAPTURED[-1]
            CAPTURED.clear()
            st = system_text(injected)
            lines = catalog_lines(st)
            names = [ln[2:].split(":", 1)[0].strip() for ln in lines]
            rs = read_skill_schema(injected)
            tools = tool_names(injected)
            row = {
                "turn": tid, "question": question, "semantic": sem, "expect": expect, "note": note,
                "context_turns": len(history) // 2,
                "system_has_catalog": "available skills" in st,
                "catalog_count": len(names),
                "catalog_sample": names[:4],
                "read_skill_present": rs is not None,
                "read_skill_params": sorted((rs or {}).get("parameters", {}).get("properties", {}).keys()),
                "tools_count": len(tools),
                "upstream_got_request": True,
            }
            rows.append(row)
            # 注入层断言：每轮清单在场、71 条、read_skill 可用且参数一致。
            if not row["system_has_catalog"]:
                print(f"FAIL {tid}: system 无技能清单"); fails += 1
            if row["catalog_count"] != 71:
                print(f"FAIL {tid}: 技能清单 {row['catalog_count']} != 71"); fails += 1
            if not row["read_skill_present"]:
                print(f"FAIL {tid}: read_skill 不在工具表"); fails += 1
            if row["read_skill_params"] != ["name", "why"]:
                print(f"FAIL {tid}: read_skill 参数 {row['read_skill_params']}"); fails += 1
            history.append({"role": "assistant", "content": "MOCK"})

    result = {
        "layer": "注入层（可机器重放）",
        "openlumind": rows,
        "agent_side_reference": {
            "catalog": "系统提示常驻 name: description 清单",
            "catalog_count": 71,
            "read_skill": "read_skill(name, why) 可用，模型自主选择",
            "note": "两侧模型不同，决策层的具体技能选择不作注入层断言",
        },
        "fails": fails,
    }
    mirror.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if fails == 0 else 1


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "skill_compare_capture.json"
    sys.exit(run(out))
