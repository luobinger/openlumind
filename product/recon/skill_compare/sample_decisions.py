#!/usr/bin/env python3
"""关键轮次重复采样：每轮跑 N 次，统计技能触发率，区分稳定差异与模型随机性。

单次采样里同一问题一会儿 read_skill 一会儿 list_dir，是模型决策随机性；
只有重复采样才能判断"应触发却稳定不触发"是不是注入问题。
用法：RUN_REAL=1 python3 sample_decisions.py 3
"""
from __future__ import annotations
import json, os, socket, sys, threading, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PRODUCT = HERE.parent.parent
GW = PRODUCT / "local_brain_gateway"
RES = PRODUCT / "recon/runtime_bundle/.build/c6dce48233bba74e0115dd5bb8e742ac3cc61cee1ee2bc5c97d68e6889b9612f/resources"
HOME = Path.home() / "Library/Application Support/ai.openlumind"
os.environ.update(
    OPENLUMIND_PROMPT_GRAPH="v3", OPENLUMIND_PROMPTS_V3_DIR=str(RES / "prompts_v3"),
    OPENLUMIND_BUNDLED_SKILLS_DIR=str(RES / "bundled_skills"), GATEWAY_TRUST_ENV="0",
    OPENLUMIND_APPDATA=str(HOME), OPENLUMIND_MODELS_JSON=str(HOME / "custom-models.json"),
    OPENLUMIND_MSE_KEY_PATH=str(HOME / "mse_static_key.der"),
    OPENLUMIND_MANAGED_RUNTIME="1", OPENLUMIND_RUNTIME_TOKEN="d" * 64,
    OPENLUMIND_PARENT_PID=str(os.getpid()),
)
sys.path[:0] = [str(GW), str(PRODUCT / "recon/mse"), str(PRODUCT / "recon/protocol")]

# 关键轮次：应触发点名 / 应触发未点名 / 不应触发 / 歧义
SAMPLE = [
    ("T1", "帮我把这份会议纪要整理成 Word 文档，用 docx 技能", "engineering", "docx"),
    ("T5", "把这份周报导出成 .docx，用现成模板", "engineering", "docx"),
    ("T7", "用 xlsx 技能读一下这个电子表格，列出表头", "engineering", "xlsx"),
    ("T9", "解释一下牛顿第三定律", "", None),
    ("T10", "帮我做个咖啡店的落地页，要好看", "design", "ui-design"),
]
SKILL_TOOLS = {"read_skill", "save_skill"}


def main() -> int:
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    if os.environ.get("RUN_REAL") != "1":
        print("DRY：设 RUN_REAL=1 才采样付费模型"); return 0
    r, w = os.pipe()
    def keep():
        try:
            while True: os.write(w, b"\n"); time.sleep(0.5)
        except OSError: pass
    threading.Thread(target=keep, daemon=True).start()
    for m in list(sys.modules):
        if m in ("gateway", "runtime", "brain", "models", "credentials"):
            del sys.modules[m]
    import gateway, uvicorn, httpx
    with socket.socket() as s: s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    srv = uvicorn.Server(uvicorn.Config(gateway.app, host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=srv.run, daemon=True).start()
    for _ in range(120):
        try: socket.create_connection(("127.0.0.1", port), .2).close(); break
        except OSError: time.sleep(.05)
    reg = json.loads((HOME / "custom-models.json").read_text())
    by_id = {i.get("id"): i for i in reg.get("items", [])}
    active = by_id.get(reg.get("active")) or reg["items"][0]
    selector = active.get("id") or active.get("name")
    token = "d" * 64

    result = {"runs": n, "samples": []}
    with httpx.Client(trust_env=False, timeout=90) as c:
        for tid, q, sem, want in SAMPLE:
            hits, calls_seen = 0, []
            for _ in range(n):
                hdr = {"x-openlumind-token": token, "x-ide-mode": "agent"}
                if sem: hdr["x-ide-semantic"] = sem
                resp = c.post(f"http://127.0.0.1:{port}/v1/chat/completions",
                              json={"model": selector, "stream": False,
                                    "messages": [{"role": "user", "content": q}]}, headers=hdr)
                if resp.status_code != 200:
                    calls_seen.append(["HTTP" + str(resp.status_code)]); continue
                msg = resp.json()["choices"][0]["message"]
                names = []
                for tc in msg.get("tool_calls") or []:
                    fn = tc.get("function", {})
                    nm = fn.get("name")
                    names.append(nm)
                    if nm == "read_skill":
                        a = fn.get("arguments")
                        a = json.loads(a) if isinstance(a, str) else a
                        if want and a.get("name") == want: hits += 1
                calls_seen.append(names)
            result["samples"].append({"turn": tid, "question": q, "want_skill": want,
                                      "hits": hits, "runs": n, "calls_each_run": calls_seen})
    out = HERE / "sample_decisions.json"
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
