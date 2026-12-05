/* 第 05 章 · 给聊天加入行动（工具与 Agent 循环）
   行号与代码片段以提交 1dcc582 为准；标注“实际输出”的内容来自同日对源码网关的实测。 */
(function () {
  "use strict";
  var C = window.OLCourse;
  var F = window.OLFig;
  C.ready(init);

  function init() {
    schemaLab();
    selectFigure();
    C.codeNotes(C.$("#codeNames"), NAMES_NOTES);
    C.codeNotes(C.$("#codeBudget"), BUDGET_NOTES);
    selectLab();
    loopFigure();
    streamLab();
    C.codeNotes(C.$("#codeLoopBudget"), LOOP_BUDGET_NOTES);
    C.codeNotes(C.$("#codeIdle"), IDLE_NOTES);
    idleLab();
    C.labReal(C.$("#realLab5"), REAL_LAB);
    C.predict(C.$("#predict5"), PREDICT);
    C.quiz(C.$("#quiz5"), QUIZ);
    C.diagnose(C.$("#diag5"), DIAGNOSE);
  }

  function fmt(n) {
    return C.fmt(n);
  }
  function codeBlock(lang, text) {
    return '<div class="code-inline"><pre><code>' + C.highlight(text, lang) + "</code></pre></div>";
  }
  function logLines(target, rows) {
    target.innerHTML = rows
      .map(function (row) {
        return row ? '<span class="' + (row[0] || "") + '">' + C.escape(row[1]) + "</span>" : " ";
      })
      .join("\n");
  }
  function states(rows) {
    return rows
      .map(function (row) {
        return '<div class="state-box ' + row[2] + '"><strong>' + C.escape(row[0]) + "</strong><p>" + C.escape(row[1]) + "</p></div>";
      })
      .join("");
  }

  /* ---------- 实验 1：说明书观察台 ---------- */
  function schemaLab() {
    function render() {
      var name = C.$("#schemaTool").value;
      var tool = window.OLToolSamples[name];
      var compact = JSON.stringify(tool);
      var bytes = new TextEncoder().encode(compact).length;
      var params = tool.function.parameters || {};
      var props = Object.keys(params.properties || {});
      var required = params.required || [];
      C.$("#schemaOut").innerHTML = "<pre><code>" + C.highlight(JSON.stringify(tool, null, 2), "json") + "</code></pre>";
      C.$("#schemaStat").innerHTML =
        '<div class="kv"><span class="k">紧凑 JSON</span><span class="v">' + fmt(bytes) + " 字节</span></div>" +
        '<div class="kv"><span class="k">估算 token</span><span class="v">约 ' + fmt(C.estimateTokens(compact)) + "</span></div>" +
        '<div class="kv"><span class="k">参数</span><span class="v">' + props.length + " 个</span></div>" +
        '<div class="kv"><span class="k">必填</span><span class="v">' + (required.length ? required.join("、") : "无") + "</span></div>" +
        '<p class="lab-note">token 数是用第 01 章的估算规则（ASCII 约 3 字符一个 token，其余 1 字符一个）算出来的近似值，不是任何账单。' +
        "说明文字越长，模型越知道什么时候该用、什么时候不该用——这也是整张清单有 160 KB 的原因。</p>";
    }
    C.$("#schemaTool").addEventListener("change", render);
    render();
  }

  /* ---------- 图 5-1：四道处理 ---------- */
  var SELECT_STAGES = [
    ["names", "_names()", "去后缀、去重", "<code>x-ide-tools</code> 是逗号分隔的名字。每个名字去掉首尾空白，再砍掉 @ 后面的部分：<code>read_file@media</code> 读作 <code>read_file</code>。空名丢弃，重复的只留第一次出现的。"],
    ["policy", "allowed_static_tool_v3", "按模式过滤", "chat 模式只放行 14 个工具（搜索、抓取、知识检索、ask_user 等）；plan / explorer / reviewer 三个只读模式用一张 48 项的拒绝表；subagent 另有 16 项拒绝表；agent 与 ui 全部放行。不在清单里的名字直接丢弃，不报错。"],
    ["inject", "inject_static_tools", "合并进请求体", "请求体里已有的工具保持不动，清单里选中的工具按顺序追加，同名的不重复加。所以客户端自带的 MCP 工具与网关的静态工具可以共存。"],
    ["refill", "refill_tool_descriptions", "补全过短的描述", "描述短于 20 个字符的工具，整条换成清单里的完整定义。客户端为了省流量，有时只发名字和一句占位描述。"],
    ["budget", "enforce_final_tool_budget", "220 个 / 256 KiB", "最后一道闸：同名去重，最多 220 个工具，总量不超过 256 × 1024 字节（按 UTF-8 计）。超出的条目整条跳过，不截断。144 条全带也只有约 160 KB，离上限还远。"],
  ];

  function selectFigure() {
    var fig = F.pipeline(C.$("#selectFig"), {
      w: 1040,
      stages: SELECT_STAGES.map(function (stage) {
        return { id: stage[0], title: stage[1], sub: stage[2] };
      }),
      label: "从请求头到最终的 tools 数组",
      dim: false,
      onPick: function (id, index) {
        var stage = SELECT_STAGES[index];
        fig.set(index);
        C.$("#selectDetail").innerHTML = "<strong class='title'>" + stage[1] + " · " + stage[2] + "</strong><p>" + stage[3] + "</p>";
      },
    });
    fig.set(1);
    C.$("#selectDetail").innerHTML =
      "<strong class='title'>" + SELECT_STAGES[1][1] + " · " + SELECT_STAGES[1][2] + "</strong><p>" + SELECT_STAGES[1][3] + "</p>";
  }

  /* ---------- 原文：解析与注入 ---------- */
  var NAMES_NOTES = {
    file: "product/local_brain_gateway/brain.py",
    ref: "_names() 与 inject_static_tools() · 提交 1dcc582 的 390–409 行",
    lang: "py",
    lines: [
      [390, "def _names(header_val):"],
      [391, "    out, seen = [], set()"],
      [392, '    for raw in (header_val or "").split(","):'],
      [393, "        s = raw.strip()"],
      [394, "        if not s:"],
      [395, "            continue"],
      [396, '        base = s.split("@", 1)[0].strip()'],
      [397, "        if base and base not in seen:"],
      [398, "            seen.add(base)"],
      [399, "            out.append(base)"],
      [400, "    return out"],
      [401, ""],
      [402, "def inject_static_tools(mode, names, body, tool_by_name=None, policy=None):"],
      [403, "    tbn = tool_by_name if tool_by_name is not None else TOOL_BY_NAME"],
      [404, "    pol = policy if policy is not None else allowed_static_tool"],
      [405, "    picked = [tbn[n] for n in names if n in tbn and pol(mode, n)]"],
      [406, "    if not picked: return"],
      [407, '    existing = body.get("tools") or []'],
      [408, '    have = {(t.get("function", t)).get("name") for t in existing}'],
      [409, '    body["tools"] = list(existing) + [t for t in picked if (t.get("function", t)).get("name") not in have]'],
    ],
    notes: [
      { line: 396, text: "@ 后面是能力标签（比如 read_file@media），不是名字的一部分。只认 @ 之前的部分。" },
      { line: 399, text: "先出现的优先。后面重复出现的同名工具被静默忽略。" },
      { line: 405, text: "两个条件同时满足才保留：在清单里，并且策略允许。不认识的名字在这里被悄悄丢掉——没有报错，也没有日志。" },
      { line: 408, text: "请求体里已有的工具原样保留，只追加缺少的。MCP 工具与静态工具因此可以并存。" },
    ],
  };

  /* ---------- 原文：补描述与预算 ---------- */
  var BUDGET_NOTES = {
    file: "product/local_brain_gateway/brain.py",
    ref: "refill_tool_descriptions() 与 enforce_final_tool_budget() · 提交 1dcc582 的 411–437 行",
    lang: "py",
    lines: [
      [411, "def refill_tool_descriptions(body, tool_by_name=None):"],
      [412, "    tbn = tool_by_name if tool_by_name is not None else TOOL_BY_NAME"],
      [413, '    arr = body.get("tools")'],
      [414, "    if not isinstance(arr, list): return"],
      [415, "    out = []"],
      [416, "    for t in arr:"],
      [417, '        fn = t.get("function", t); name = fn.get("name"); desc = (fn.get("description") or "").strip()'],
      [418, "        out.append(tbn[name] if (name in tbn and len(desc) < 20) else t)"],
      [419, '    body["tools"] = out'],
      [420, ""],
      [421, "MAX_FINAL_TOOLS_PER_REQUEST = 220"],
      [422, "MAX_FINAL_TOOL_SCHEMA_BYTES = 256 * 1024"],
      [423, "def enforce_final_tool_budget(body):"],
      [424, '    tools = body.get("tools")'],
      [425, "    if not isinstance(tools, list): return (0, 0)"],
      [426, "    bounded, names, total = [], set(), 2"],
      [427, "    for t in tools:"],
      [428, '        fn = t.get("function", t); name = fn.get("name")'],
      [429, "        if name is not None and name in names: continue"],
      [430, "        if len(bounded) >= MAX_FINAL_TOOLS_PER_REQUEST: continue"],
      [431, '        tb = len(json.dumps(t, ensure_ascii=False).encode("utf-8"))'],
      [432, "        sep = 1 if bounded else 0"],
      [433, "        if total + sep + tb > MAX_FINAL_TOOL_SCHEMA_BYTES: continue"],
      [434, "        if name is not None: names.add(name)"],
      [435, "        total += sep + tb; bounded.append(t)"],
      [436, '    body["tools"] = bounded'],
      [437, "    return (len(tools), len(bounded))"],
    ],
    notes: [
      { line: 418, text: "描述不到 20 个字符，就认为客户端只发了占位，整条换成清单里的完整定义。" },
      { line: 426, text: "total 从 2 起步：那是 JSON 数组的两个方括号。之后每个工具再算 1 个逗号。" },
      { line: 431, text: "按 UTF-8 字节算。清单里有 108 条工具的说明含非 ASCII 字符，按字符数算会偏小。" },
      { line: 433, text: "放不下的条目整条跳过，而不是截断描述——半截的参数结构比没有更糟。" },
    ],
  };

  /* ---------- 实验 2：工具筛选器 ---------- */
  var CHAT_ALLOW = ["web_search", "web_fetch", "knowledge_search", "wiki_search", "arxiv_search", "crossref_search", "openalex_search", "pubmed_search", "pubchem_search", "clinical_trials_search", "steam_search", "local_discovery", "live_environment", "ask_user"];
  var RO_DENY = ["write_file", "edit_file", "multi_edit", "delete_path", "move_path", "run_worker", "create_dir", "copy_path", "format_file", "run_cmd", "run_in_terminal", "deploy_site", "git_commit", "git_branch", "git_push", "git_clone", "git_pull", "git_stash", "git_stash_pop", "gh_pr_create", "gh_pr_reply", "generate_wiki", "game_scaffold", "web_scaffold", "generate_image", "generate_3d", "generate_sound", "generate_music", "generate_voice", "auto_rig", "generate_motion", "generate_texture", "download_file", "download_asset", "computer", "stop_demo", "visual_explain", "save_skill", "learn_design", "office_write", "office_edit", "ui_click", "db_query", "create_project", "docker_compose_up", "capture_replay", "capture_start"];
  var SUBAGENT_DENY = ["deploy_site", "git_commit", "git_push", "git_branch", "git_clone", "git_pull", "git_stash", "git_stash_pop", "gh_pr_create", "gh_pr_reply", "remote", "automation", "ui_click", "worktree", "delete_path", "move_path"];

  function allowed(mode, name) {
    if (mode === "chat") return CHAT_ALLOW.indexOf(name) >= 0;
    if (mode === "plan" || mode === "explorer" || mode === "reviewer") return RO_DENY.indexOf(name) < 0;
    if (mode === "agent" || mode === "ui") return true;
    if (mode === "subagent") return SUBAGENT_DENY.indexOf(name) < 0;
    return false;
  }
  function parseNames(header) {
    var out = [];
    (header || "").split(",").forEach(function (raw) {
      var s = raw.trim();
      if (!s) return;
      var base = s.split("@")[0].trim();
      if (base && out.indexOf(base) < 0) out.push(base);
    });
    return out;
  }

  function selectLab() {
    var catalog = {};
    window.OLToolCatalog.forEach(function (pair) {
      catalog[pair[0]] = pair[1];
    });
    function render() {
      var mode = C.$("#selMode").value;
      var names = parseNames(C.$("#selTools").value);
      var existing = (C.$("#selExisting").value || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
      var rows = [];
      var kept = [];
      rows.push(["", "① _names()  →  [" + names.join(", ") + "]"]);
      if (!names.length) {
        /* prepare()：没带 x-ide-tools 时，tnames = list(_tbn.keys())，整张清单都上 */
        var dropped = 0;
        Object.keys(catalog).forEach(function (name) {
          if (allowed(mode, name)) kept.push(name);
          else dropped++;
        });
        rows.push(["warnl", "   请求头为空：prepare() 改成带上整张清单，144 条"]);
        rows.push(["ok", "   ✓ " + mode + " 模式下保留 " + kept.length + " 条，策略去掉 " + dropped + " 条（逐条从略）"]);
      } else {
        names.forEach(function (name) {
          if (!(name in catalog)) {
            rows.push(["err", "   ✗ " + name + "  不在清单里，丢弃"]);
          } else if (!allowed(mode, name)) {
            rows.push(["err", "   ✗ " + name + "  " + mode + " 模式不允许，丢弃"]);
          } else {
            kept.push(name);
            rows.push(["ok", "   ✓ " + name + "  保留，" + fmt(catalog[name]) + " 字节"]);
          }
        });
      }
      var merged = existing.slice();
      kept.forEach(function (name) {
        if (merged.indexOf(name) < 0) merged.push(name);
      });
      rows.push(["", "② 合并进请求体  →  [" + merged.join(", ") + "]"]);
      if (existing.length) rows.push(["dim", "   请求体自带的工具排在前面；它们的大小未知，下面的字节数没有计入"]);
      var total = 2;
      var counted = 0;
      merged.forEach(function (name) {
        if (name in catalog) {
          total += (counted ? 1 : 0) + catalog[name];
          counted++;
        }
      });
      var fits = merged.length <= 220 && total <= 256 * 1024;
      rows.push(["", "③ 预算  →  " + merged.length + " / 220 个，" + fmt(total) + " / 262,144 字节（" + (total / 2621.44).toFixed(1) + "%）"]);
      rows.push([fits ? "ok" : "err", fits ? "   全部放行" : "   有条目会被整条跳过"]);
      logLines(C.$("#selLog"), rows);
    }
    ["#selMode", "#selTools", "#selExisting"].forEach(function (id) {
      C.$(id).addEventListener("input", render);
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 图 5-2：Agent 循环 ---------- */
  var LOOP_NODES = {
    user: "一切从一条用户消息开始。前端把它和历史消息、模式、工具列表一起整理好。",
    assemble: "前端先调 <code>POST /api/ide/assemble</code>：网关的 <code>brain.prepare()</code> 装配 system 提示词，并按 <code>x-ide-tools</code> 返回工具子集。随后前端剥掉所有 <code>x-ide-*</code> 头再发对话请求。",
    model: "<code>POST /v1/chat/completions</code>（流式）。模型这一轮可以只说话，也可以给出一个或多个 <code>tool_calls</code>。",
    judge: "流结束时客户端看本轮有没有工具调用。有就逐个执行；没有就进入收尾。",
    exec: "<code>_executeToolStep()</code>：唯一权限检查点 <code>_approveToolCall</code> 在这里——授权判定只需要插在这一个地方。被用户拒绝不计入失败次数。",
    append: "每个工具的结果包成 <code>role: \"tool\"</code> 消息，带上对应的 <code>tool_call_id</code>，追加到对话里。",
    finish: "模型不再调用工具，流以 <code>finish_reason: stop</code> 结束。之后还有一道收尾评审与验收契约。",
  };

  function loopFigure() {
    var fig = F.flow(C.$("#loopFig"), {
      w: 1040,
      h: 320,
      dim: false,
      label: "Agent 循环的一圈",
      nodes: [
        { id: "user", x: 26, y: 34, w: 222, h: 74, title: "用户消息", sub: "这一轮的任务" },
        { id: "assemble", x: 281, y: 34, w: 222, h: 74, title: "装配上下文", sub: "/api/ide/assemble" },
        { id: "model", x: 536, y: 34, w: 222, h: 74, title: "模型这一轮", sub: "流式响应" },
        { id: "judge", x: 791, y: 34, w: 222, h: 74, title: "有 tool_calls？", sub: "流结束了" },
        { id: "append", x: 281, y: 196, w: 222, h: 74, title: "结果回填", sub: "role: tool" },
        { id: "exec", x: 536, y: 196, w: 222, h: 74, title: "执行工具", sub: "_executeToolStep" },
        { id: "finish", x: 791, y: 196, w: 222, h: 74, title: "收尾回答", sub: "finish_reason: stop" },
      ],
      edges: [
        { from: "user", to: "assemble" },
        { from: "assemble", to: "model" },
        { from: "model", to: "judge" },
        { from: "judge", to: "finish", exit: "b", enter: "t", p1: [961, 108], p2: [961, 196], label: "没有", labelDx: 30, kind: "solid" },
        { from: "judge", to: "exec", exit: "b", enter: "t", p1: [843, 108], via: [[843, 152], [647, 152]], label: "有", labelDy: -7, kind: "solid" },
        { from: "exec", to: "append", kind: "solid" },
        { from: "append", to: "model", exit: "t", enter: "b", p1: [392, 196], via: [[392, 152], [596, 152]], label: "再来一轮", kind: "return" },
      ],
      captions: [
        { x: 647, y: 296, text: "每执行一个工具，对话就多一条结果消息", anchor: "middle", cls: "dg-sub" },
        { x: 137, y: 296, text: "循环的出口只有图中两条：模型收手，或被叫停（见下一节）", anchor: "middle", cls: "dg-sub" },
      ],
      onPick: function (id) {
        fig.set([id]);
        C.$("#loopDetail").innerHTML = "<strong class='title'>" + C.escape(titles[id]) + "</strong><p>" + LOOP_NODES[id] + "</p>";
      },
    });
    var titles = { user: "用户消息", assemble: "装配上下文", model: "模型这一轮", judge: "有 tool_calls？", exec: "执行工具", append: "结果回填", finish: "收尾回答" };
    fig.set(["exec"]);
    C.$("#loopDetail").innerHTML = "<strong class='title'>执行工具</strong><p>" + LOOP_NODES.exec + "</p>";
  }

  /* ---------- 实验 3：流式工具参数拼接 ---------- */
  var TC_EVENTS = [
    { delta: { role: "assistant", content: null }, finish: null, note: "开场：角色是 assistant，还没有内容" },
    { call: { index: 0, id: "call_7f3a", type: "function", fn: { name: "read_file", arguments: "" } }, note: "第 0 个调用出现：id 和工具名到了，参数还是空的" },
    { call: { index: 0, fn: { arguments: '{"path":' } }, note: "参数片段 1" },
    { call: { index: 0, fn: { arguments: '"README.md","offset":1,' } }, note: "参数片段 2" },
    { call: { index: 0, fn: { arguments: '"limit":80}' } }, note: "参数片段 3：JSON 闭合" },
    { delta: {}, finish: "tool_calls", note: "结束原因：tool_calls，不是 stop" },
    { done: true, note: "结束哨兵，只是约定" },
  ];

  function eventText(event) {
    if (event.done) return "[DONE]";
    var delta = {};
    if (event.delta) Object.keys(event.delta).forEach(function (k) { delta[k] = event.delta[k]; });
    if (event.call) {
      delta.tool_calls = [
        {
          index: event.call.index,
          id: event.call.id,
          type: event.call.type,
          function: event.call.fn,
        },
      ];
    }
    return JSON.stringify({ choices: [{ index: 0, delta: delta, finish_reason: event.finish === undefined ? null : event.finish }] });
  }

  function streamLab() {
    function render() {
      var k = Number(C.$("#tcRange").value);
      var cut = C.$("#tcCut").checked;
      var limit = cut ? 4 : TC_EVENTS.length;
      if (k > limit) {
        k = limit;
        C.$("#tcRange").value = String(k);
      }
      C.$("#tcRange").max = String(limit);
      C.$("#tcK").textContent = k + " / " + limit;
      var slots = {};
      var rows = [];
      var finished = false;
      var done = false;
      TC_EVENTS.slice(0, k).forEach(function (event, i) {
        if (event.call) {
          var slot = slots[event.call.index] || (slots[event.call.index] = { id: "", name: "", args: "" });
          if (event.call.id) slot.id = event.call.id;
          if (event.call.fn.name) slot.name = event.call.fn.name;
          if (event.call.fn.arguments) slot.args += event.call.fn.arguments;
        }
        if (event.finish) finished = event.finish;
        if (event.done) done = true;
        rows.push([event.call ? "ok" : event.finish || event.done ? "warnl" : "dim", (i + 1) + ". data: " + eventText(event)]);
      });
      if (k < limit) rows.push(["dim", "…（还有 " + (limit - k) + " 个事件没到）"]);
      else if (cut) rows.push(["err", "✗ 连接在这里被关闭：没有 finish_reason，也没有 [DONE]"]);
      logLines(C.$("#tcLog"), rows);

      var html = "";
      Object.keys(slots).forEach(function (index) {
        var slot = slots[index];
        var valid = false;
        var parsed = null;
        try {
          parsed = JSON.parse(slot.args);
          valid = true;
        } catch (error) {
          valid = false;
        }
        html +=
          '<div class="state-box ' + (valid ? "note" : "") + '"><strong>调用 #' + index + " · " + C.escape(slot.name || "（名字还没到）") + "</strong><p><code>" +
          C.escape(slot.id || "id: …") + "</code></p>" + codeBlock("json", slot.args || "（参数还是空的）") + "</div>";
        var verdict;
        var tone;
        if (!k) {
          verdict = "还没开始接收。";
          tone = "note";
        } else if (finished === "tool_calls" && valid) {
          verdict = "流正常结束，参数是合法 JSON：可以执行 read_file(" + JSON.stringify(parsed) + ")。";
          tone = "good";
        } else if (finished === "tool_calls" && !valid) {
          verdict = "流结束了，但参数拼不出合法 JSON：这次调用按无效调用处理，不会执行。";
          tone = "error";
        } else if (cut && k >= limit) {
          verdict = "流在半路断了。此时手里的参数是 \"" + slot.args + "\"，不是完整的 JSON——这次调用不会执行，本轮按被截断处理。";
          tone = "error";
        } else {
          verdict = "还在接收，暂时不判断。此刻的片段" + (valid ? "恰好是合法 JSON，但" : "不是合法 JSON；") + "真正的校验要等流结束。";
          tone = "warn";
        }
        html += '<div class="state-box ' + tone + '"><strong>判断</strong><p>' + C.escape(verdict) + "</p></div>";
      });
      if (!Object.keys(slots).length) {
        html = '<div class="state-box note"><strong>还没有工具调用</strong><p>' + (k ? "第 1 个事件只是开场。" : "") + "</p></div>";
      }
      C.$("#tcState").innerHTML = html;
    }
    ["#tcRange", "#tcCut"].forEach(function (id) {
      C.$(id).addEventListener("input", render);
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 原文：步数预算已拆除 ---------- */
  var LOOP_BUDGET_NOTES = {
    file: "product/app/src/main.js",
    ref: "_runAgenticLoop() 开头 · 提交 1dcc582 的 52267–52273 行",
    lang: "js",
    lines: [
      [52267, "  let _idleIters = 0, _idleProgressMark = -1;"],
      [52268, "  const _progress = createProgressLedger();   // 空转判据的进展度量，两个坑的说明见该模块"],
      [52269, "  const _IDLE_ITER_LIMIT = _idleIterLimit();"],
      [52270, '  let _lastQuietText = "";'],
      [52271, "  // 步数预算已拆除：结束由 AI 自主判定（做完→静默→finish gate），不设步数天花板。"],
      [52272, "  // budget 仅作为 token 预算超限时的收尾钳位句柄（Math.min(Infinity, iter+3) 有效）。"],
      [52273, "  let budget = Infinity;"],
    ],
    notes: [
      { line: 52267, text: "_idleIters 是连续多少轮没有进展；_idleProgressMark 是上一次见到进展时的账本读数。" },
      { line: 52269, text: "阈值来自设置项 agentIdleLimit，默认 12。" },
      { line: 52273, text: "无限。步数不再是上限，循环可以跑几十轮、上百轮，只要每几轮都有进展。" },
    ],
  };

  /* ---------- 原文：空转断路器 ---------- */
  var IDLE_NOTES = {
    file: "product/app/src/main.js",
    ref: "_runAgenticLoop() 每轮末尾 · 提交 1dcc582 的 56446–56455 行",
    lang: "js",
    lines: [
      [56446, "      {"],
      [56447, "        const _progressNow = _progress.total(_novelEvidenceCount);"],
      [56448, "        if (_progressNow > _idleProgressMark) { _idleProgressMark = _progressNow; _idleIters = 0; }"],
      [56449, "        else _idleIters++;"],
      [56450, "        if (_idleIters >= _IDLE_ITER_LIMIT && _live()) {"],
      [56451, '          run._incompleteReason = "no_progress";'],
      [56452, "          runHadTrouble = true;"],
      [56453, "          break;"],
      [56454, "        }"],
      [56455, "      }"],
    ],
    notes: [
      { line: 56447, text: "进展 = 实际改动 + 运行时操作 + 外部副作用 + 新证据数。注释特意说明：一个真在取证的 plan 轮次，每读一份新东西这个数就会涨。" },
      { line: 56448, text: "读数涨了，说明这一轮有进展：记下新读数，空转计数清零。否则加一。" },
      { line: 56453, text: "连续 12 轮没有进展，跳出循环，并把原因记成 no_progress。注释里写着，这是循环里唯一一条由程序主动叫停的路。" },
    ],
  };

  /* ---------- 实验 4：空转断路器 ---------- */
  function idleLab() {
    var LIMIT = 12;
    var state;
    function reset() {
      state = { iter: 0, idle: 0, mark: -1, total: 0, rows: [], tripped: false };
      render("新一轮开始。点上面的按钮，代表模型跑完一轮。", "dim");
    }
    function render(line, tone) {
      if (line) state.rows.push([tone, "第 " + String(state.iter).padStart(2, " ") + " 轮  " + line + "  →  账本 " + state.total + "，连续空转 " + state.idle + "/" + LIMIT]);
      var shown = state.rows.slice(-9);
      logLines(C.$("#idleLog"), shown);
      C.$("#idleState").innerHTML =
        '<div class="stat"><small>已经跑了几轮（没有上限）</small><div class="big">' + state.iter + "</div></div>" +
        '<div class="progress-track" role="img" aria-label="连续空转 ' + state.idle + " 轮，上限 " + LIMIT + ' 轮"><i style="width:' + Math.min(100, (state.idle / LIMIT) * 100) + '%"></i></div>' +
        states([
          ["进展账本", "读数 " + state.total + "，上次见到进展时是 " + Math.max(0, state.mark), state.total > Math.max(0, state.mark) ? "warn" : "note"],
          [
            "结果",
            state.tripped
              ? "break：run._incompleteReason = \"no_progress\"。连续 " + LIMIT + " 轮既无产出也无新证据，程序主动叫停。"
              : state.idle
                ? "还在跑，但已经连续 " + state.idle + " 轮没有进展。"
                : "还在跑。",
            state.tripped ? "error" : state.idle >= LIMIT - 3 ? "warn" : "good",
          ],
        ]);
    }
    function step(kind) {
      if (state.tripped) {
        state.rows.push(["dim", "（循环已经结束，这一轮不会发生）"]);
        render();
        return;
      }
      state.iter++;
      if (kind === "idle") {
        state.idle++;
        render("空转：没有产出，也没有新证据", "err");
      } else {
        state.total++;
        state.idle = 0;
        state.mark = state.total;
        render(kind === "output" ? "有产出：改了文件、跑了命令" : "新证据：读到或搜到了没见过的东西", "ok");
      }
      if (state.idle >= LIMIT) {
        state.tripped = true;
        state.rows.push(["err", "→ break：连续 " + LIMIT + " 轮没有进展，循环结束，原因记为 no_progress"]);
        render();
      }
    }
    C.$$("[data-idle]").forEach(function (button) {
      button.addEventListener("click", function () {
        step(button.getAttribute("data-idle"));
      });
    });
    C.$("#idleReset").addEventListener("click", reset);
    reset();
  }

  /* ---------- 真实环境实验 ---------- */
  var REAL_LAB = {
    intro: "沿用第 04 章的办法：在仓库根目录用一个全新的临时数据目录启动源码网关。如果 shell 设置了 http_proxy 之类的变量，curl 上的 --noproxy '*' 不能省。整个实验不需要模型。",
    steps: [
      {
        title: "启动源码网关（8799 端口，非托管模式）",
        cmd: "mkdir -p /tmp/ol-lab/appdata4 /tmp/ol-lab/skills4\nPYTHONDONTWRITEBYTECODE=1 PORT=8799 \\\nUPSTREAM_BASE=http://127.0.0.1:9901/v1 UPSTREAM_KEY=fake UPSTREAM_MODEL=fake-echo \\\nOPENLUMIND_APPDATA=/tmp/ol-lab/appdata4 OPENLUMIND_SKILLS_DIR=/tmp/ol-lab/skills4 \\\nbash product/local_brain_gateway/run_local.sh",
        note: "第 04 章的网关如果还开着，可以直接沿用，不必重启。",
      },
      {
        title: "开另一个终端：定义两个小工具",
        cmd: "G=http://127.0.0.1:8799\nBODY='{\"messages\":[{\"role\":\"system\",\"content\":\"You are helpful.\"},{\"role\":\"user\",\"content\":\"读一下 README\"}],\"stream\":true}'\nasm() { curl --noproxy '*' -s -X POST $G/api/ide/assemble -H 'content-type: application/json' \"$@\"; }\npeek() { python3 -c \"import json,sys; d=json.load(sys.stdin); s=d['messages'][0]['content']; print('roles', [m['role'] for m in d['messages']], '| tools', [t['function']['name'] for t in d['tools']], '| system chars', len(s))\"; }",
        note: "asm 发装配请求；peek 只打印三个数：消息的角色序列、返回的工具名、装配后 system 的字符数。",
      },
      {
        title: "清单总览",
        cmd: "curl --noproxy '*' -s $G/api/ide-prompts | python3 -c \"import json,sys; d=json.load(sys.stdin); print('version', d['version'], '| prompts', len(d['prompts']), '| tools', len(d['tools']), '| bytes', len(json.dumps(d['tools'], ensure_ascii=False).encode()))\"",
        expect: "version 0dc6858f668a08c5 | prompts 51 | tools 144 | bytes 164920",
        expectLabel: "实际输出",
        note: "这里的字节数是 Python 默认分隔符下的统计（164,920），比页面上的紧凑 JSON 多出约 4.8 KB 的空格。version 是提示词文件内容的哈希前 16 位。",
      },
      {
        title: "不带 x-ide-tools：什么都不动",
        cmd: "asm -d \"$BODY\" | peek",
        expect: "roles ['system', 'user'] | tools [] | system chars 16",
        expectLabel: "实际输出",
        note: "没有 x-ide-mode、x-ide-tools、语义标志，也没有“已装配”指纹：prepare() 判定这是辅助调用，原样返回。客户端自己那句 16 个字符的 system 没被改写。",
      },
      {
        title: "带两个工具",
        cmd: "asm -H 'x-ide-tools: read_file,run_cmd' -d \"$BODY\" | peek",
        expect: "roles ['system', 'user'] | tools ['read_file', 'run_cmd'] | system chars 35916",
        expectLabel: "实际输出",
        note: "35916 = 35898 个字符的 agent 核心提示词 + 两个换行 + 客户端原来那 16 个字符。装配出来的内容被前置到原有 system 之前。",
      },
      {
        title: "后缀、重名、不存在的名字",
        cmd: "asm -H 'x-ide-tools: read_file@media,no_such_tool,run_cmd,run_cmd' -d \"$BODY\" | peek",
        expect: "roles ['system', 'user'] | tools ['read_file', 'run_cmd'] | system chars 35916",
        expectLabel: "实际输出",
        note: "read_file@media 的后缀被砍掉；run_cmd 重复出现只算一次；no_such_tool 不在清单里，被悄悄丢掉，没有任何报错。",
      },
      {
        title: "换成 chat 模式",
        cmd: "asm -H 'x-ide-mode: chat' -H 'x-ide-tools: read_file,web_search,ask_user,run_cmd' -d \"$BODY\" | peek",
        expect: "roles ['system', 'user'] | tools ['web_search', 'ask_user'] | system chars 13373",
        expectLabel: "实际输出",
        note: "chat 模式只放行 14 个工具：read_file 与 run_cmd 被策略去掉，web_search 与 ask_user 留下。system 也短得多——聊天模式用的是另一组提示词模块。",
      },
      {
        title: "换成 plan 与 subagent 模式",
        cmd: "asm -H 'x-ide-mode: plan' -H 'x-ide-tools: read_file,write_file,run_cmd' -d \"$BODY\" | peek\nasm -H 'x-ide-mode: subagent' -H 'x-ide-tools: read_file,run_cmd,git_push' -d \"$BODY\" | peek",
        expect:
          "roles ['system', 'user'] | tools ['read_file'] | system chars 41180\n" +
          "roles ['system', 'user'] | tools ['read_file', 'run_cmd'] | system chars 23632",
        expectLabel: "实际输出（两行）",
        note: "plan 是只读模式：write_file 与 run_cmd 在 48 项拒绝表里。subagent 模式下 git_push 被去掉，system 则变成了客户端原句加一份技能清单。",
      },
      {
        title: "坏 JSON",
        cmd: "asm -H 'x-ide-tools: read_file' -d '{oops'",
        expect: '{"error":"invalid json payload"}',
        expectLabel: "实际输出（HTTP 400）",
        note: "装配接口的错误形状是 {\"error\": …}，与注册表接口的 {\"ok\": false, \"error\": …} 不同。",
      },
      {
        title: "收尾",
        cmd: "（在网关的终端按 Ctrl+C 停止）\nrm -rf /tmp/ol-lab/appdata4 /tmp/ol-lab/skills4",
      },
    ],
  };

  /* ---------- 检验理解 ---------- */
  var PREDICT = {
    q: "先猜一猜：客户端在 x-ide-tools 里写了 read_file@media。网关会怎样处理它？",
    options: [
      { label: "当成一个叫 read_file@media 的新工具，清单里没有，丢弃", ok: false, why: "@ 后面只是能力标签。_names() 先按 @ 切开，只取前半部分，所以它读作 read_file。" },
      { label: "砍掉 @ 后面的部分，按 read_file 处理", ok: true, why: "第 396 行：base = s.split(\"@\", 1)[0].strip()。之后再去过策略、补描述、算预算。" },
      { label: "返回 400，要求客户端改成规范名字", ok: false, why: "装配接口对工具名非常宽容：不认识的名字直接丢弃，不报错。" },
    ],
  };

  var QUIZ = [
    {
      q: "x-ide-mode 是 chat 时，write_file 会怎样？",
      options: ["保留，但描述会被换成完整版", "被策略去掉：chat 只放行 14 个工具，write_file 不在其中", "保留，但执行前会弹窗确认"],
      answer: 1,
      why: "allowed_static_tool_v3() 对 chat 用的是允许表。策略不通过的条目在 inject_static_tools() 里就被丢掉，根本到不了模型面前。",
    },
    {
      q: "最终的 tools 数组有哪两条预算？",
      options: ["100 个工具、64 KiB", "220 个工具、256 KiB（UTF-8 字节）", "144 个工具、1 MiB"],
      answer: 1,
      why: "MAX_FINAL_TOOLS_PER_REQUEST = 220，MAX_FINAL_TOOL_SCHEMA_BYTES = 256 * 1024。放不下的条目整条跳过。",
    },
    {
      q: "下面哪一项不是 Agent 循环的出口？",
      options: ["模型不再调用工具", "用户按停", "步数超过 12", "连续 12 轮既无产出也无新证据"],
      answer: 2,
      why: "步数上限已经拆除（budget = Infinity）。12 这个数字是连续空转的轮数，不是总步数。",
    },
    {
      q: "流式响应在工具参数传到一半时断了。客户端会怎样？",
      options: ["用已有的半个参数尽量执行", "这次调用不会执行：流结束时参数不是合法 JSON", "自动重发整轮请求"],
      answer: 1,
      why: "参数是流结束时才整体校验的。拼接结果不是合法 JSON，就按无效调用处理，不会拿着残缺的参数去动文件。",
    },
  ];

  var DIAGNOSE = {
    symptom: "一个长任务跑到一半自己停了，界面上写着“任务未完成”。日志里有 run._incompleteReason = \"no_progress\"。",
    intro: "这次运行一共走了 47 轮工具调用，远没有到任何“上限”。为什么会停？",
    evidence:
      "[loop]  iter 47  budget = Infinity\n" +
      "[loop]  _progress.total = 31   _idleProgressMark = 31\n" +
      "[loop]  _idleIters = 12   _IDLE_ITER_LIMIT = 12\n" +
      '[loop]  最后 12 轮调用：read_file(a.ts) ×4, search(\"state\") ×5, list_dir ×3',
    question: "根因是哪一项？",
    choices: [
      { label: "总步数超过了 12 轮的上限。", ok: false, why: "步数上限已经拆除。这次跑了 47 轮，前 35 轮都因为有进展而一路放行。" },
      { label: "连续 12 轮既没有产出，也没有读到新东西，空转断路器跳出循环。", ok: true, why: "账本读数停在 31 不再上涨，_idleIters 一路加到 12。最后 12 轮反复读同一批文件、搜同一个词，没有新的证据。" },
      { label: "token 预算用完了。", ok: false, why: "那条路径的收尾原因不是 no_progress，而且 budget 只有在设了 token 预算时才会被钳位。" },
      { label: "模型服务超时，请求失败。", ok: false, why: "超时会表现为一次报错或重试，不会把原因记成“没有进展”。" },
    ],
    resolved:
      "这是设计中的保护，不是故障。对付它的办法不是调高阈值，而是让模型换策略：断路器的注释里说得很直接——“正当的长任务一步都不会被砍掉”，被砍掉的是原地打转。",
  };
})();
