#!/usr/bin/env python3
import os, sys
os.environ.pop("PROMPTS_DIR", None)
os.environ.pop("KNOWLEDGE_DIR", None)
import brain, knowledge

P = 0; F = 0
def ok(cond, msg):
    global P, F
    if cond: P += 1; print(f"  PASS  {msg}")
    else: F += 1; print(f"  FAIL  {msg}")

idx = brain.knowledge_index()
print("== 1. 索引 ==")
ok(len(idx.docs) >= 800, f"chunks indexed = {len(idx.docs)} (>=800)")
ok(len(idx.domains) >= 20, f"domains = {len(idx.domains)} (>=20)")

print("== 2. BM25 检索命中域 + 阈值 ==")
for q, want in [("godot physics game loop","gaming"),
                ("database selection postgres vs mysql","database"),
                ("react hooks useEffect","web-frontend")]:
    hits = idx.search(q, exclude=knowledge.GENERAL_EXCLUDE, top_k=3)
    ok(bool(hits) and hits[0]["domain"] == want and hits[0]["score"] >= 3.0,
       f"'{q}' -> {hits[0]['domain']} score={hits[0]['score']}")

print("== 3. block_for 语义 ==")
blk = idx.block_for("agent", "database selection postgres vs mysql")
ok(blk is not None and "平台知识库" in blk and "【1｜" in blk and "database/" in blk, "agent 模式生成知识块(含 database)")
ok(idx.block_for("chat", "database selection") is None, "chat 模式不注入(None)")
blkd = idx.block_for("plan", "设计 配色 阴影 glassmorphism", domain="michael-design")
ok(blkd is not None and "michael-design/" in blkd, "指定 domain=michael-design 命中设计")

print("== 4. allowed_static_tool 策略 ==")
ok(brain.allowed_static_tool("subagent","read_file") is True, "subagent 允许 read_file")
ok(brain.allowed_static_tool("subagent","deploy_site") is False, "subagent 拒绝 deploy_site")
ok(brain.allowed_static_tool("subagent","git_push") is False, "subagent 拒绝 git_push")
ok(brain.allowed_static_tool("plan","write_file") is False, "plan 拒绝 write_file")
ok(brain.allowed_static_tool("chat","read_file") is False, "chat 拒绝 read_file")
ok(brain.allowed_static_tool("agent","write_file") is True, "agent 允许 write_file")

print("== 5. 子代理人格注入 ==")
body = {"messages":[{"role":"user","content":"investigate bug"}], "tools":[]}
hdr = {"x-ide-mode":"subagent", "x-ide-tools":"read_file,deploy_site,git_push"}
out = brain.prepare(body, hdr)
sysmsg = out["messages"][0]
ok(sysmsg["role"]=="system" and "read-only research sub-agent" in (sysmsg["content"] or ""), "subagent 注入 research 人格")
names = [ (t.get('function',t)).get('name') for t in out.get("tools",[]) ]
ok("read_file" in names, "subagent 注入 read_file")
ok("deploy_site" not in names and "git_push" not in names, "subagent 拒绝 deploy_site/git_push 注入")
rf = [t for t in out.get("tools",[]) if (t.get('function',t)).get('name')=='read_file'][0]
ok(len((rf.get('function',rf).get('description') or ''))>50, "read_file 描述被回填(>50字符)")

hdr2 = {"x-ide-mode":"subagent","x-ide-subagent-role":"worker","x-ide-tools":"read_file"}
out2 = brain.prepare({"messages":[{"role":"user","content":"do task"}]}, hdr2)
ok("worker sub-agent" in (out2["messages"][0].get("content") or ""), "worker 角色注入 worker_system")

print("== 6. agent 模式：system+知识块+工具回填 ==")
body = {"messages":[{"role":"user","content":"database selection postgres vs mysql"}],
        "tools":[{"type":"function","function":{"name":"read_file","description":""}}]}
out = brain.prepare(body, {"x-ide-mode":"agent","x-ide-semantic":"engineering","x-ide-tools":"read_file,list_dir"})
sysc = out["messages"][0]["content"] or ""
ok("agent_core" in sysc or "Mr. Day One" in sysc or len(sysc)>10000, f"agent system 拼装(len={len(sysc)})")
ok("平台知识库" in sysc, "agent system 含自动知识块")
names = [ (t.get('function',t)).get('name') for t in out.get("tools",[]) ]
ok("read_file" in names and "list_dir" in names, "x-ide-tools 注入 read_file/list_dir")
rf = [t for t in out["tools"] if (t.get('function',t)).get('name')=='read_file'][0]
ok(len((rf.get('function',rf).get('description') or ''))>50, "空描述 read_file 被回填完整描述")

print("== 6b. 技能清单进 system prompt（read_skill 的契约） ==")
# 这条断言钉的是「工具存在但没人把清单放进 system prompt」这个缺陷：read_skill
# 的描述承诺清单在里面，模型缺了它只能猜技能名。断言走 prepare 的真实装配，
# 而不是去查 brain.py 里有没有 import local_skills。
cat = brain.skills_catalog_block()
ok(cat is not None and "available skills" in cat, "技能目录块生成(name: description)")
_live = brain.local_skills.list_skills()
_names = [s["name"] for s in _live if s.get("name")]
body = {"messages":[{"role":"user","content":"用 blender 做个模型"}]}
out = brain.prepare(body, {"x-ide-mode":"agent"})
sysc = out["messages"][0]["content"] or ""
ok("available skills" in sysc, "agent system 含技能清单")
ok(all(n in sysc for n in _names), f"system 列出全部 {len(_names)} 个已安装技能名")
ab = brain.prepare_anthropic({"messages":[{"role":"user","content":"hi"}]}, {"x-ide-mode":"agent"})
ok("available skills" in (ab.get("system") or ""), "anthropic system 含技能清单")
# 空目录时不注入：把模块级目录指到空临时目录，防止以后有人把空清单也塞进去白占字节。
import tempfile
with tempfile.TemporaryDirectory() as empty:
    old = brain.local_skills.BUNDLED_SKILLS_DIR, brain.local_skills.SKILLS_DIR
    brain.local_skills.BUNDLED_SKILLS_DIR = empty
    brain.local_skills.SKILLS_DIR = empty
    try:
        ok(brain.skills_catalog_block() is None, "空技能目录不生成目录块")
        o = brain.prepare({"messages":[{"role":"user","content":"hi"}]}, {"x-ide-mode":"agent"})
        ok("available skills" not in (o["messages"][0].get("content") or ""), "空技能目录时 system 不占字节")
    finally:
        brain.local_skills.BUNDLED_SKILLS_DIR, brain.local_skills.SKILLS_DIR = old

print("== 7. zh_terms 中文扩展 ==")
import knowledge as _K
ok(_K.expand_query("玻璃拟态").find("glassmorphism")>=0, "expand: 玻璃拟态->glassmorphism")
ok(_K.expand_query("数据库 选型").find("database")>=0 and "selection" in _K.expand_query("数据库 选型"), "expand: 数据库选型->database/selection")
d_exp=idx.block_for("agent","玻璃拟态 阴影",domain="michael-design")
ok(d_exp is not None and "michael-design/" in d_exp, "中文设计查询(扩展后)命中 michael-design")
db_e=idx.search("数据库 选型",domain="database",top_k=1)
ok(bool(db_e) and db_e[0]["domain"]=="database", f"中文工程查询(扩展后)->database {db_e[0]['score'] if db_e else '-'}")

print("== 8. design 专属知识通道 ==")
body = {"messages":[{"role":"user","content":"做个 咖啡店 官网 landing page"}]}
out = brain.prepare(body, {"x-ide-mode":"agent","x-ide-semantic":"design"})
sysc = out["messages"][0]["content"]
ok("michael-design blueprint" in sysc, "design 任务注入 blueprint 块")
ok("主蓝本" in sysc and "michael-design/" in sysc, "含主蓝本(michael-design)")
# v3 has its own graph and does not emit the v2 module wrapper tags.
# Check v2 against the bytes actually loaded by that mode without printing them.
from unittest.mock import patch
with patch.dict(os.environ, {"OPENLUMIND_PROMPT_GRAPH": "v2"}):
    v2_system = brain.prepare({"messages": [{"role": "user", "content": "做个咖啡店官网"}]},
                              {"x-ide-mode": "agent", "x-ide-semantic": "design"})["messages"][0]["content"]
    ok("<design_core>" in v2_system and "<design_tokens>" in v2_system,
       "v2 兼容装配确实注入设计模块")
# 非 design 不应有设计块
out2 = brain.prepare({"messages":[{"role":"user","content":"database selection postgres vs mysql"}]},
                     {"x-ide-mode":"agent","x-ide-semantic":"engineering"})
ok("michael-design blueprint" not in out2["messages"][0]["content"], "非 design 任务不注入设计块")
# 直接测 design_knowledge_block 预算/标签
db = brain.design_knowledge_block("SaaS 后台 dashboard", full=False)
ok(db is not None and "候选蓝本" in db, "design_knowledge_block 含候选蓝本(Focused)")
ok(len(db) <= 9000, f"Focused 整体在合理范围(header+颜色契约+<=5000正文, len={len(db)})")

print("== 9. 全部补全项：颜色契约 / context-only / 工具预算 ==")
# 9.1 颜色契约
d = brain.design_color_direction("做一个咖啡店官网 cafe")
ok(d["id"]=="cafe" and d["palette_kb"]=="cafe", "品类路由 cafe")
cb = brain.design_color_direction_block(d)
ok("runtime-locked colour direction" in cb and "#FFFBF5" in cb, "颜色契约引用真实调色板行(#FFFBF5)")
db = brain.design_knowledge_block("做一个咖啡店官网", full=False)
ok("colour direction" in db.lower(), "设计块内嵌颜色契约")
# 9.2 context-only 早退
o = brain.prepare({"messages":[{"role":"user","content":"我在北京朝阳区建国路88号"}], "tools":[{"type":"function","function":{"name":"read_file"}}]},
                  {"x-ide-mode":"agent"})
ok(o.get("tools") is None or len(o.get("tools") or [])==0, "context-only 摘掉整份工具表(keys removed)")
ok("位置上下文" in o["messages"][0]["content"], "context-only 注入位置上下文 system")
# 工程句不误判
ok(brain.is_context_only_location_statement("我在改这个模块的路径解析 main.js 350 行") is False, "工程句不误判为位置")
# 9.3 工具预算：220 上限 + 去重 + 256KB
big = {"messages":[{"role":"user","content":"hi"}], "tools":[{"type":"function","function":{"name":f"t{i}","description":"d"*50}} for i in range(300)]}
big["tools"] += [{"type":"function","function":{"name":"t0","description":"dup"}}]*5
before,after = brain.enforce_final_tool_budget(big)
ok(after <= brain.MAX_FINAL_TOOLS_PER_REQUEST, f"工具数上限 {after}<={brain.MAX_FINAL_TOOLS_PER_REQUEST}")
names=[(t.get('function',t)).get('name') for t in big["tools"]]
ok(len(names)==len(set(names)), "工具按名去重")

print("== 9.4 上下文预算：短对话不能绕过 ==")
def _budget_rejects(msgs):
    try:
        brain.enforce_context_budget({"messages": msgs}, "openai")
        return False
    except ValueError:
        return True

_huge = "x" * 5_000_000
ok(_budget_rejects([{"role": "system", "content": "s"},
                    {"role": "user", "content": _huge}]),
   "两条消息的 500 万字符请求被预算拒绝")
ok(_budget_rejects([{"role": "user", "content": _huge}]),
   "一条消息的 500 万字符请求被预算拒绝")
ok(not _budget_rejects([{"role": "user", "content": "hi"}]),
   "正常短请求不被预算误拒")
_tc = {"role": "assistant", "content": "",
       "tool_calls": [{"function": {"name": "x", "arguments": "y" * 300_000}}]}
ok(brain._message_tokens(_tc) > 90_000,
   f"tool_calls arguments 计入预算（{brain._message_tokens(_tc)} tok）")

print("== 10. Anthropic /v1/messages 形态 ==")
ab = {"messages":[{"role":"user","content":"database selection postgres vs mysql"}], "system":"(client-existing)"}
ao = brain.prepare_anthropic(ab, {"x-ide-mode":"agent","x-ide-semantic":"engineering","x-ide-tools":"read_file"})
ok("平台知识库" in ao.get("system","") and "(client-existing)" in ao["system"], "anthropic: system 注入知识块并保留原有")
ok(any(t.get("name")=="read_file" and "input_schema" in t for t in ao.get("tools",[])), "anthropic: 工具转 {name,input_schema}")
_av3 = brain.prepare_anthropic(
    {"messages": [{"role": "user", "content": "hi"}]},
    {"x-ide-mode": "agent", "x-ide-tools": "load_guide,office_read,read_file"})
_v3names = [t.get("name") for t in _av3.get("tools", [])]
ok("load_guide" in _v3names and "office_read" in _v3names,
   "anthropic v3: 注入 load_guide / office_read（旧实现固定 v2 会漏掉）")
ok("agent_core" not in (_av3.get("system") or "")[:80],
   "anthropic v3: system 不是 v2 的 <agent_core> 包装")
from unittest.mock import patch as _patch
with _patch.dict(os.environ, {"OPENLUMIND_PROMPT_GRAPH": "v2"}):
    _av2 = brain.prepare_anthropic(
        {"messages": [{"role": "user", "content": "hi"}]},
        {"x-ide-mode": "agent", "x-ide-tools": "load_guide,read_file"})
    _v2names = [t.get("name") for t in _av2.get("tools", [])]
    ok("load_guide" not in _v2names and "read_file" in _v2names,
       "anthropic v2 开关仍返回 v2 工具表（回退路径没被破坏）")

print("== 10.5 Responses 装配 ==")
rb = {"model": "grok-4", "instructions": "keep-me",
      "input": [{"role": "user", "content": "hi"}],
      "tools": [{"type": "function", "name": "read_file", "description": "",
                 "parameters": {"type": "object", "properties": {}}}]}
ro = brain.prepare_responses(rb, {"x-ide-mode": "agent", "x-ide-tools": "read_file,load_guide"})
ok("messages" not in ro, "Responses 输出没有多余的 messages 字段")
ok(ro.get("instructions") == "keep-me", "Responses 原生 instructions 未被丢掉")
ok(ro["input"][0].get("role") == "system" and len(str(ro["input"][0].get("content") or "")) > 10000,
   "system 提示词进入 input 首条（不是 messages）")
ok(any(it.get("role") == "user" and it.get("content") == "hi" for it in ro["input"]),
   "原始 user 输入仍在 input 里")
_tools = ro.get("tools") or []
ok(_tools and all("function" not in t for t in _tools), "Responses 工具全部扁平")
_names = [t.get("name") for t in _tools]
ok("read_file" in _names and "load_guide" in _names, "v3 独有工具 load_guide 被注入 Responses")
rs = brain.prepare_responses({"model": "grok", "input": "hello"}, {"x-ide-mode": "agent", "x-ide-tools": "read_file"})
ok(any(it.get("role") == "user" and it.get("content") == "hello" for it in rs["input"]),
   "字符串 input 被归一成 user 条目")
rc = brain.prepare_responses({"model": "grok", "input": [
    {"role": "user", "content": "run"},
    {"type": "function_call", "call_id": "c1", "name": "read_file", "arguments": "{}"},
    {"type": "function_call_output", "call_id": "c1", "output": "ok"},
]}, {"x-ide-mode": "agent", "x-ide-tools": "read_file"})
ok(any(it.get("type") == "function_call" for it in rc["input"]) and
   any(it.get("type") == "function_call_output" for it in rc["input"]),
   "Responses 工具调用/结果往返不丢")
_gw = open(os.path.join(os.path.dirname(__file__), "gateway.py"), encoding="utf-8").read()
ok("brain.prepare_responses(body, h)" in _gw,
   "/v1/responses 路由调用专属装配，而不是只认 messages 的 prepare")

print(f"\n==== RESULT: {P} passed, {F} failed ====")
sys.exit(0 if F==0 else 1)
