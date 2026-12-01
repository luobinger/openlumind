#!/usr/bin/env python3
"""守卫：云端 `/api/tools/catalog`(86) 与本地工具 schema 的差集必须被逐条定性，不能静默漂移。

背景（P1）：catalog 的 86 个名字里，45 个能对上本地 `server/prompts/tools.json` 的 144 个
叶子 schema（exact / 前缀族 / 后缀族）。剩下 41 个是「server-injected schema 之外」的一层：
云侧编排（session/task/worktree/plan-mode…）、客户端渲染（send_user_file/push_notification…）、
或族别名（fs/bash/pwsh…）。它不是「下载遗漏」，因为本地 agent loop 用自有编排工具
（run_subagent/run_worker/await_subagent/spawn_multiple_agents）。每个都登记在
`catalog_reconciliation.json` 里并写清归类。

本守卫钉住两件事：
  1) 任何云工具：要么被本地 schema 覆盖，要么在 reconciliation 里有明确归类——**新增云端
     工具或本地误删 schema 会红**；
  2) reconciliation 不许有陈旧条目（列了 catalog 里不存在的名字）。

变异验证：从 reconciliation 删掉一个未覆盖的名字（如 task_create）→ 必红；还原 → 绿。
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
CATALOG = ROOT / "design" / "casebook" / "cloud2" / "tools_catalog.json"
LOCAL = ROOT / "product" / "server" / "prompts" / "tools.json"
REC = pathlib.Path(__file__).resolve().parent / "catalog_reconciliation.json"

P = 0
F = 0


def ok(cond, msg):
    global P, F
    if cond:
        P += 1
        print(f"  PASS  {msg}")
    else:
        F += 1
        print(f"  FAIL  {msg}")


if not CATALOG.is_file():
    print("  SKIP  云端 tools_catalog.json 缺失（无 casebook），仅校验 reconciliation 形状")
    catalog = []
else:
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))["tools"]

leaf = set(t["function"]["name"] for t in json.loads(LOCAL.read_text(encoding="utf-8")) if "function" in t)
rec = json.loads(REC.read_text(encoding="utf-8"))["tools"]


def covered(n):
    return n in leaf or any(l.startswith(n + "_") for l in leaf) or any(l.endswith("_" + n) for l in leaf)


ALLOWED = {"orchestration_replaced", "client_side", "family_alias"}

print("== 1. reconciliation 形状 ==")
ok(all(v.get("class") in ALLOWED for v in rec.values()),
   f"每个登记项都有合法 class（{sorted(set(v.get('class') for v in rec.values()))}）")
ok(all((v.get("disposition") or "").strip() for v in rec.values()),
   "每个登记项都有非空 disposition（定责写清，不是只挂个类）")

if catalog:
    print("== 2. 云工具全覆盖（schema 或定性）==")
    undeclared = [c for c in catalog if not covered(c) and c not in rec]
    ok(not undeclared, f"无未登记缺口 (缺: {undeclared})")
    not_cov = [c for c in catalog if not covered(c)]
    ok(sorted(not_cov) == sorted(rec.keys()),
       f"reconciliation 恰好覆盖全部非 schema 名 (非schema={len(not_cov)} 登记={len(rec)})")

    print("== 3. 无陈旧条目 ==")
    stale = [k for k in rec if k not in catalog]
    ok(not stale, f"登记里没有 catalog 已删的名字 (stale: {stale})")
    # 也不该把已被 schema 覆盖的名字误登成「非 schema」
    false_decl = [k for k in rec if covered(k)]
    ok(not false_decl, f"没有把已覆盖的 schema 名误登记 (误登: {false_decl})")

    print("== 4. 规模口径 ==")
    cov = sum(1 for c in catalog if covered(c))
    print(f"  catalog={len(catalog)}  schema覆盖={cov}  定性={(len(rec))}")
    ok(cov + len(rec) == len(catalog), f"{cov}+{len(rec)}=={len(catalog)}")

print(f"\n{P}/{P + F} passed")
sys.exit(0 if F == 0 else 1)
