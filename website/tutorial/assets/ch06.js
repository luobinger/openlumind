/* 第 06 章 · 构建本地大脑（提示词图 / 按需指南 / BM25 / 技能）
   行号与代码片段以提交 1dcc582 为准；标注“实际输出”的内容来自同日对源码网关的实测。 */
(function () {
  "use strict";
  var C = window.OLCourse;
  var F = window.OLFig;
  var G = window.OLPromptGraph;
  var SIZES = window.OLPromptSizes;
  C.ready(init);

  function init() {
    prepareFigure();
    graphFigure();
    C.codeNotes(C.$("#codeHead"), HEAD_NOTES);
    C.codeNotes(C.$("#codeBuild"), BUILD_NOTES);
    headLab();
    tailLab();
    C.codeNotes(C.$("#codeBm25"), BM25_NOTES);
    bm25Lab();
    C.codeNotes(C.$("#codeInject"), INJECT_NOTES);
    prefixLab();
    skillsLab();
    C.labReal(C.$("#realLab6"), REAL_LAB);
    C.predict(C.$("#predict6"), PREDICT);
    C.quiz(C.$("#quiz6"), QUIZ);
    C.diagnose(C.$("#diag6"), DIAGNOSE);
  }

  function fmt(n) {
    return C.fmt(n);
  }
  function logLines(target, rows) {
    target.innerHTML = rows
      .map(function (row) {
        return row ? '<span class="' + (row[0] || "") + '">' + C.escape(row[1]) + "</span>" : " ";
      })
      .join("\n");
  }
  function byId(id) {
    for (var i = 0; i < G.modules.length; i++) if (G.modules[i].id === id) return G.modules[i];
    return null;
  }
  function fileChars(name) {
    return SIZES.files[name] ? SIZES.files[name][0] : null;
  }

  /* ---------- 图 6-1：prepare() 的七道工序 ---------- */
  var PREPARE = [
    ["aux", "识别辅助调用", "_is_aux_request", "意图裁决、选区改代码这类请求自带专用的 system，不该被强行前置四万字的 Agent 提示词。带了 x-ide-mode、x-ide-tools 或语义标志的请求不算辅助调用；system 以已装配指纹开头的也不算。"],
    ["mode", "模式与标志", "x-ide-mode · x-ide-semantic", "模式默认是 agent。语义标志由客户端的裁决器算好，放在 x-ide-semantic-profile 请求头里带过来，网关只负责照着选模块。"],
    ["head", "装配 system", "build_system_v3", "核心模块、模型注记、被标志选中的模块，用空行连成一段，前置到客户端原有 system 的前面。"],
    ["extra", "追加技能清单", "skills_catalog_block", "read_skill 被策略放行时追加 89 条技能的清单；设计类标志命中时追加设计通道的知识块；设置里的语气选项也会变成一个块。"],
    ["tail", "按需指南", "apply_tail_v3", "扫描历史里的工具调用，把还没给过的尾部模块插到工具结果后面。chat 模式不做。"],
    ["kb", "知识块放尾部", "_inject_knowledge_tail", "用最新一句真实用户的话去查知识库，命中的片段插在这句话之前，而不是放进 system。"],
    ["tools", "工具与预算", "inject_static_tools 等", "第 05 章讲过的四道处理：解析、过滤、合并、预算。"],
  ];

  function prepareFigure() {
    var fig = F.pipeline(C.$("#prepareFig"), {
      w: 1040,
      stages: PREPARE.map(function (stage) {
        return { id: stage[0], title: stage[1], sub: stage[2] };
      }),
      label: "brain.prepare() 的七道工序",
      dim: false,
      onPick: function (id, index) {
        var stage = PREPARE[index];
        fig.set(index);
        C.$("#prepareDetail").innerHTML = "<strong class='title'>" + stage[1] + " · " + C.escape(stage[2]) + "</strong><p>" + stage[3] + "</p>";
      },
    });
    fig.set(2);
    C.$("#prepareDetail").innerHTML = "<strong class='title'>" + PREPARE[2][1] + " · " + PREPARE[2][2] + "</strong><p>" + PREPARE[2][3] + "</p>";
  }

  /* ---------- 图 6-2：三个位置 ---------- */
  var POSITIONS = {
    core: ["核心 / 模式列表", "agent 模式用 core 的 5 个模块：system_invariants、agent_core、memory、truth_core、answer_core。chat / plan / explorer / reviewer 各有一张专属列表（graph 里的 modes）。"],
    notes: ["模型注记", "非 chat 模式下，按 model 字段的名字认出版商，追加 <code>model_notes@家族.txt</code>。目前有 deepseek、glm、grok、openai、qwen 五份。"],
    head: ["标志选中的模块", "按图里的顺序扫描带 head 的模块：模式允许、没有命中 not_flags、命中 flags 之一（或 unjudged 时的默认项）、requires 都已加载。"],
    extra: ["技能清单 · 语气", "技能清单（read_skill 被策略放行时）、设计通道的知识块、语气块，依次追加到 system 末尾；再往后才是客户端原有的 system。"],
    call: ["assistant 发起调用", "模型发出带 tool_calls 的 assistant 消息。<code>plan_tail()</code> 在历史里找这类消息，锚点定在它的工具结果之后。"],
    result: ["工具结果", "工具结果消息（role 为 tool，或者内容全是 tool_result 块的 user 消息）被跳过，不占用锚点。"],
    guide: ["〔按需指南〕", "一条 role 为 user 的消息，以〔系统编排提示…〕开头。客户端把它当作内部消息，不显示给用户。每个模块每次会话只给一次。"],
    pull: ["load_guide", "模型调用 <code>load_guide</code> 并报出 id，27 个模块可以这样整份取回。id 不存在时，回一条可用的 id 列表。"],
  };

  function graphFigure() {
    var fig = F.flow(C.$("#graphFig"), {
      w: 1040,
      h: 300,
      dim: false,
      label: "提示词图的三个位置",
      groups: [
        { x: 14, y: 14, w: 1012, h: 116, label: "system 头部：每一轮都在" },
        { x: 14, y: 158, w: 1012, h: 116, label: "对话进行中：第一次用到才给" },
      ],
      nodes: [
        { id: "core", x: 26, y: 40, w: 196, h: 64, title: "核心 / 模式列表", sub: "core 或 modes[mode]" },
        { id: "notes", x: 290, y: 40, w: 196, h: 64, title: "模型注记", sub: "model_notes@家族" },
        { id: "head", x: 554, y: 40, w: 196, h: 64, title: "标志选中的模块", sub: "head_modules()" },
        { id: "extra", x: 818, y: 40, w: 196, h: 64, title: "技能清单 · 语气", sub: "extra" },
        { id: "call", x: 26, y: 184, w: 196, h: 64, title: "assistant 发起调用", sub: "tool_calls" },
        { id: "result", x: 290, y: 184, w: 196, h: 64, title: "工具结果", sub: "role: tool" },
        { id: "guide", x: 554, y: 184, w: 196, h: 64, title: "〔按需指南〕", sub: "tail · 每次会话一次" },
        { id: "pull", x: 818, y: 184, w: 196, h: 64, title: "load_guide", sub: "pull · 模型主动要" },
      ],
      edges: [
        { from: "core", to: "notes", kind: "solid" },
        { from: "notes", to: "head", kind: "solid" },
        { from: "head", to: "extra", kind: "solid" },
        { from: "call", to: "result", kind: "solid" },
        { from: "result", to: "guide", label: "匹配 tail", kind: "solid" },
        { from: "pull", to: "guide", label: "拉取 pull", kind: "return" },
      ],
      onPick: function (id) {
        fig.set([id]);
        C.$("#graphDetail").innerHTML = "<strong class='title'>" + C.escape(POSITIONS[id][0]) + "</strong><p>" + POSITIONS[id][1] + "</p>";
      },
    });
    fig.set(["head"]);
    C.$("#graphDetail").innerHTML = "<strong class='title'>" + C.escape(POSITIONS.head[0]) + "</strong><p>" + POSITIONS.head[1] + "</p>";
  }

  /* ---------- 原文：head_modules ---------- */
  var HEAD_NOTES = {
    file: "product/local_brain_gateway/prompt_graph_v3.py",
    ref: "head_modules() · 提交 1dcc582 的 104–123 行",
    lang: "py",
    lines: [
      [104, "def head_modules(graph: dict, mode: str, flags: set[str]) -> list[dict]:"],
      [105, "    out: list[dict] = []"],
      [106, "    loaded: set[str] = set()"],
      [107, '    for m in graph.get("modules") or []:'],
      [108, "        head = m.get(\"head\")"],
      [109, "        if not head:"],
      [110, "            continue"],
      [111, '        if not _mode_allowed(head.get("modes"), mode):'],
      [112, "            continue"],
      [113, '        if any(f in flags for f in (head.get("not_flags") or [])):'],
      [114, "            continue"],
      [115, '        by_flag = any(f in flags for f in (head.get("flags") or []))'],
      [116, '        by_default = bool(head.get("unjudged_default")) and ("unjudged" in flags)'],
      [117, "        if not (by_flag or by_default):"],
      [118, "            continue"],
      [119, '        if not all(r in loaded for r in (head.get("requires") or [])):'],
      [120, "            continue"],
      [121, '        loaded.add(m["id"])'],
      [122, "        out.append(m)"],
      [123, "    return out"],
    ],
    notes: [
      { line: 107, text: "按图里的顺序扫描，所以模块在 JSON 里的先后决定了它们在 system 里的先后。" },
      { line: 111, text: "modes 为空表示只对 agent 开放。design 一族的模块同时开放给 agent 和 plan。" },
      { line: 113, text: "not_flags 是一票否决：defects_write 在 defects 标志存在时被排除。" },
      { line: 116, text: "engineering 带 unjudged_default：裁决器没有给出结论（unjudged）时，它作为默认项进入。" },
      { line: 119, text: "requires 看的是 loaded——本次已经进入头部的模块。所以 design_implementation 要求 design 先入选。" },
    ],
  };

  /* ---------- 原文：build_system ---------- */
  var BUILD_NOTES = {
    file: "product/local_brain_gateway/prompt_graph_v3.py",
    ref: "build_system() · 提交 1dcc582 的 404–428 行",
    lang: "py",
    lines: [
      [404, '    if mode == "agent":'],
      [405, '        sys_text = _append_texts(list(graph.get("core") or []), sys_text, blocks, family, prompts_dir)'],
      [406, "    else:"],
      [407, '        mods = (graph.get("modes") or {}).get(mode)'],
      [408, "        if not mods:"],
      [409, '            raise GraphError(f"unsupported IDE prompt mode: {mode}")'],
      [410, '        sys_text = _append_texts(list(mods), sys_text, blocks, family, prompts_dir)'],
      [411, '    if mode != "chat":'],
      [412, "        notes = read_family_notes(family, prompts_dir)"],
      [413, "        if notes:"],
      [414, '            sys_text = (sys_text + "\\n\\n" + notes)'],
      [415, '            blocks.append(MODEL_NOTES_MODULE)'],
      [416, "    routing_flags = set(flags)"],
      [417, '    if ui_env == "0":'],
      [418, '        routing_flags = {f for f in routing_flags if not f.startswith("design")}'],
      [419, '    elif ui_env == "always":'],
      [420, '        routing_flags.add("design")'],
      [421, "    for spec in head_modules(graph, mode, routing_flags):"],
      [422, '        if spec.get("derived"):'],
      [423, '            text = derived(spec["id"], spec["derived"], prompts_dir)'],
      [424, '            if text and spec["derived"] not in blocks:'],
      [425, '                sys_text = (sys_text + "\\n\\n" + text) if sys_text else text'],
      [426, '                blocks.append(spec["derived"])'],
      [427, '        sys_text = _append_texts(list(spec.get("files") or []), sys_text, blocks, family, prompts_dir)'],
      [428, "    return sys_text, blocks"],
    ],
    notes: [
      { line: 404, text: "agent 模式走 core；其余模式各有一张专属列表。子智能体（subagent）不在这里处理，它在 prepare() 里走单独的分支。" },
      { line: 411, text: "模型注记排在模式列表之后、标志模块之前。chat 模式不追加。" },
      { line: 417, text: "环境变量 MICHAEL_UI_GUIDE 是一道总开关：填 0 去掉所有 design* 标志，填 always 强制加上 design。" },
      { line: 422, text: "defects_write 没有自己的文件，正文是从 defect_hunting.txt 里抽出的 5 个小节，现算出来。" },
    ],
  };

  /* ---------- 实验 1：系统提示词装配器 ---------- */
  var FLAGS = ["engineering", "debug", "design", "design_implementation", "design_restyle", "design_scaffold", "design_content", "design_data", "design_verification", "design_motion", "network_capture", "defects", "defects_write", "collaboration", "research", "domain_healthcare", "domain_gaming", "domain_finance", "automation", "git", "unjudged"];

  function modeAllowed(modes, mode) {
    var list = modes || [];
    return list.length ? list.indexOf(mode) >= 0 : mode === "agent";
  }
  function promptFamily(model) {
    var m = String(model || "").toLowerCase();
    function has() {
      for (var i = 0; i < arguments.length; i++) if (m.indexOf(arguments[i]) >= 0) return true;
      return false;
    }
    if (has("claude", "opus", "sonnet", "haiku", "fable", "mythos")) return "claude";
    if (has("deepseek")) return "deepseek";
    if (has("glm", "zhipu")) return "glm";
    if (has("grok")) return "grok";
    if (has("gemini")) return "gemini";
    if (has("kimi", "moonshot")) return "kimi";
    if (has("qwen")) return "qwen";
    if (has("gpt", "codex", "o1-", "o3-", "o4-")) return "openai";
    return null;
  }
  function headModules(mode, flags) {
    var out = [];
    var loaded = [];
    G.modules.forEach(function (m) {
      var head = m.head;
      if (!head) return;
      if (!modeAllowed(head.modes, mode)) return;
      if ((head.not_flags || []).some(function (f) { return flags.has(f); })) return;
      var byFlag = (head.flags || []).some(function (f) { return flags.has(f); });
      var byDefault = Boolean(head.unjudged_default) && flags.has("unjudged");
      if (!(byFlag || byDefault)) return;
      if ((head.requires || []).some(function (r) { return loaded.indexOf(r) < 0; })) return;
      loaded.push(m.id);
      out.push(m);
    });
    return out;
  }
  function catalogBlock() {
    var lines = [
      "--- available skills (name: description) ---",
      "If a skill matches the task, you MUST call read_skill to load its full instructions before answering — do not rely on this one-line summary, and do not guess skill names. Read only the matching one(s).",
    ];
    window.OLSkillCatalog.forEach(function (skill) {
      var desc = String(skill[1] || "").replace(/\s+/g, " ").trim().slice(0, 400);
      lines.push(desc ? "- " + skill[0] + ": " + desc : "- " + skill[0]);
    });
    return lines.join("\n");
  }

  function headLab() {
    var mode = "agent";
    var flags = new Set(["engineering"]);
    var chips = C.$("#flagChips");
    FLAGS.forEach(function (flag) {
      var button = C.node("button", "chip", flag);
      button.type = "button";
      button.setAttribute("data-flag", flag);
      button.addEventListener("click", function () {
        if (flags.has(flag)) flags.delete(flag);
        else flags.add(flag);
        render();
      });
      chips.appendChild(button);
    });
    function render() {
      var model = C.$("#headModel").value;
      var uiEnv = C.$("#headUi").value;
      var family = promptFamily(model);
      C.$$("[data-hmode]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.getAttribute("data-hmode") === mode));
      });
      C.$$("[data-flag]", chips).forEach(function (button) {
        button.className = "chip" + (flags.has(button.getAttribute("data-flag")) ? " on" : "");
      });
      var routing = new Set(flags);
      if (uiEnv === "0") routing = new Set(Array.from(routing).filter(function (f) { return f.indexOf("design") !== 0; }));
      else if (uiEnv === "always") routing.add("design");

      var rows = [];
      var total = 0;
      var parts = 0;
      function add(name, tag, cls, chars) {
        rows.push({ name: name, tag: tag, cls: cls, chars: chars });
        if (chars != null) {
          total += chars;
          parts++;
        }
      }
      (mode === "agent" ? G.core : G.modes[mode]).forEach(function (name) {
        add(name + ".txt", (mode === "agent" ? "核心" : mode + " 列表") + " · " + fmt(fileChars(name)) + " 字符", "", fileChars(name));
      });
      var noteFile = "model_notes@" + family + ".txt";
      if (mode !== "chat" && family && SIZES.notes[noteFile]) {
        add(noteFile, "模型注记 · " + fmt(SIZES.notes[noteFile][0]) + " 字符", "extra", SIZES.notes[noteFile][0]);
      }
      var picked = headModules(mode, routing);
      G.modules.forEach(function (m) {
        var head = m.head;
        if (!head) return;
        var chosen = picked.indexOf(m) >= 0;
        var wanted = (head.flags || []).some(function (f) { return flags.has(f); }) || (head.unjudged_default && flags.has("unjudged"));
        if (chosen) {
          var why = (head.flags || []).filter(function (f) { return routing.has(f); })[0];
          if (m.derived) add(m.derived + "（派生）", "head · 标志 " + why + " · 从 defect_hunting.txt 抽 5 节，长度未计", "extra", null);
          (m.files || []).forEach(function (name) {
            add(name + ".txt", "head · " + (why ? "标志 " + why : "unjudged 默认") + " · " + fmt(fileChars(name)) + " 字符", "extra", fileChars(name));
          });
        } else if (wanted) {
          var reason = !modeAllowed(head.modes, mode)
            ? "不对 " + mode + " 开放"
            : (head.not_flags || []).some(function (f) { return flags.has(f); })
              ? "被 not_flags 否决"
              : "缺少前置：" + (head.requires || []).join("、");
          add((m.files || [m.derived || m.id])[0] + (m.files ? ".txt" : ""), "未进入：" + reason, "off", null);
        }
      });
      if (mode !== "chat") add("〔技能清单 · 89 条〕", "extra · " + fmt(catalogBlock().length) + " 字符", "tail", catalogBlock().length);

      C.$("#headStack").innerHTML = rows
        .map(function (row) {
          return '<div class="module ' + row.cls + '">' + C.escape(row.name) + "<span>" + C.escape(row.tag) + "</span></div>";
        })
        .join("");
      var joined = total + 2 * Math.max(0, parts - 1);
      var familyText = family ? "认出 " + family : "认不出版商";
      C.$("#headTotal").textContent =
        "装配出的 system：" + parts + " 个文本块，" + fmt(joined) + " 个字符（模型 " + model + "，" + familyText + "）。估算约 " +
        fmt(Math.ceil(joined / 3)) + " tok。";
    }
    C.$$("[data-hmode]").forEach(function (button) {
      button.addEventListener("click", function () {
        mode = button.getAttribute("data-hmode");
        render();
      });
    });
    ["#headModel", "#headUi"].forEach(function (id) {
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 实验 2：按需指南投放模拟 ---------- */
  var TAIL_PREFIX = "〔系统编排提示——这不是用户发言，用户看不到；照做即可，不复述、不提及〕\n";
  var PATH_ARGS = ["path", "paths", "file", "files", "dest", "target", "filename"];
  var TAIL_CASES = {
    scaffold: { flags: [], calls: [{ name: "run_cmd", args: { command: "npm create vite@latest my-app", purpose: "scaffold" } }] },
    tsx: { flags: ["design"], calls: [{ name: "write_file", args: { path: "src/App.tsx", content: "…" } }] },
    tsx_plain: { flags: [], calls: [{ name: "write_file", args: { path: "src/App.tsx", content: "…" } }] },
    search: { flags: [], calls: [{ name: "web_search", args: { query: "tauri ipc permission" } }] },
    git: { flags: [], calls: [{ name: "git_commit", args: { message: "feat: add login" } }] },
    subagent: { flags: [], calls: [{ name: "run_subagent", args: { role: "reviewer", prompt: "…" } }] },
    pull: { flags: [], calls: [{ name: "load_guide", args: { id: "git" } }] },
    read: { flags: [], calls: [{ name: "read_file", args: { path: "README.md" } }] },
  };

  function toolMatches(pattern, name) {
    return pattern.slice(-1) === "*" ? name.indexOf(pattern.slice(0, -1)) === 0 : pattern === name;
  }
  function pathMatches(globs, path) {
    var low = String(path).toLowerCase();
    return globs.some(function (g) {
      if (g.charAt(0) === "*") return low.slice(-(g.length - 1)) === g.slice(1).toLowerCase();
      return low === g.toLowerCase();
    });
  }
  function callPaths(args) {
    var out = [];
    PATH_ARGS.forEach(function (key) {
      var v = args[key];
      if (typeof v === "string") out.push(v);
      else if (Array.isArray(v)) out = out.concat(v.filter(function (x) { return typeof x === "string"; }));
    });
    return out;
  }
  function tailMatches(tail, call) {
    var tools = tail.tools || [];
    var toolHit = tools.some(function (p) { return toolMatches(p, call.name); });
    var files = tail.files || [];
    if (files.length) {
      if (tools.length && !toolHit) return { hit: false, why: "工具名不匹配" };
      var paths = callPaths(call.args);
      var ok = paths.some(function (p) { return pathMatches(files, p); });
      return { hit: ok, why: ok ? "路径 " + paths.join("、") + " 命中 " + files[0] + " 一类" : "路径不在文件模式里" };
    }
    if (toolHit) return { hit: true, why: "工具名命中" };
    var commands = tail.commands || [];
    if (commands.length) {
      if (call.name !== "run_cmd" && call.name !== "run_in_terminal") return { hit: false, why: "命令规则只看 run_cmd" };
      var cmd = String(call.args.command || "").toLowerCase();
      var found = commands.filter(function (c) { return cmd.indexOf(c.toLowerCase()) >= 0; })[0];
      return found ? { hit: true, why: "命令含 " + found } : { hit: false, why: "命令不含任何规则子串" };
    }
    return { hit: false, why: tools.length ? "工具名不匹配" : "没有规则" };
  }

  function tailLab() {
    function render() {
      var spec = TAIL_CASES[C.$("#tailCase").value];
      var mode = C.$("#tailMode").value;
      var rows = [];
      if (mode !== "agent") {
        rows.push(["warnl", mode + " 模式：尾部模块的 modes 全是空的，_mode_allowed(空, " + mode + ") 为假"]);
        rows.push(["warnl", "apply_tail_v3() 还对 chat 模式直接返回。这个场景下不会有任何尾部指南。"]);
      }
      var delivered = new Set(headModules(mode, new Set(spec.flags)).map(function (m) { return m.id; }));
      spec.flags.forEach(function (f) {
        if (f === "design" && delivered.has("design")) rows.push(["dim", "〔头部已有〕design 在 system 里，不会再作为尾部重复投放"]);
      });
      var here = [];
      var unknown = [];
      spec.calls.forEach(function (call) {
        rows.push(["", "调用：" + call.name + " " + JSON.stringify(call.args).slice(0, 90)]);
        if (call.name === "load_guide") {
          var rid = String(call.args.id || call.args.name || call.args.guide || "").trim().toLowerCase().replace(/-/g, "_");
          var pulled = byId(rid);
          if (pulled && (pulled.pull || pulled.head || pulled.tail)) {
            if (delivered.has(rid)) rows.push(["dim", "   " + rid + "  已经给过，不重复"]);
            else {
              delivered.add(rid);
              here.push({ id: rid, why: "load_guide 主动拉取" });
              rows.push(["ok", "   ✓ " + rid + "  拉取成功"]);
            }
          } else {
            unknown.push(rid);
            rows.push(["err", "   ✗ 没有名为 " + rid + " 的指南"]);
          }
          return;
        }
        G.modules.forEach(function (m) {
          var tail = m.tail;
          if (!tail) return;
          if (delivered.has(m.id)) {
            var match = tailMatches(tail, call);
            if (match.hit) rows.push(["dim", "   · " + m.id + "  匹配，但本次会话已经给过（或已在头部）"]);
            return;
          }
          if (!modeAllowed(tail.modes, mode)) return;
          if ((tail.requires || []).some(function (r) { return !delivered.has(r); })) {
            rows.push(["dim", "   · " + m.id + "  前置条件未满足：" + (tail.requires || []).join("、")]);
            return;
          }
          var result = tailMatches(tail, call);
          if (result.hit) {
            delivered.add(m.id);
            here.push({ id: m.id, why: result.why });
            rows.push(["ok", "   ✓ " + m.id + "  " + result.why]);
          } else {
            rows.push(["err", "   ✗ " + m.id + "  " + result.why]);
          }
        });
      });
      if (!spec.calls.some(function (c) { return c.name !== "load_guide"; })) {
        rows.push(["dim", "（load_guide 不触发尾部匹配，只走拉取）"]);
      }
      logLines(C.$("#tailLog"), rows);

      var titles = here.map(function (item) { return byId(item.id).title || item.id; });
      var label = titles.length ? "〔按需指南·" + titles.join("、") + "〕" : "〔按需指南〕";
      var html = "";
      if (here.length) {
        var chars = here.reduce(function (sum, item) {
          var m = byId(item.id);
          return sum + (m.files || []).reduce(function (s, name) { return s + (fileChars(name) || 0); }, 0);
        }, 0);
        html +=
          '<div class="state-box note"><strong>' + C.escape(label) + "</strong><p>在工具结果之后插入一条 user 消息。固定前缀 + 标题行 + 模块全文，合计约 " +
          fmt(chars + TAIL_PREFIX.length + label.length) + " 个字符。</p>" +
          codeBlock("txt", TAIL_PREFIX + label + "\n\n" + here.map(function (item) { return "〈" + (byId(item.id).title || item.id) + " 全文〉"; }).join("\n\n")) + "</div>";
      }
      if (unknown.length) {
        var pullable = G.modules.filter(function (m) { return m.pull != null; }).map(function (m) { return m.id; });
        html +=
          '<div class="state-box warn"><strong>〔按需指南〕</strong><p>没有名为 ' + C.escape(unknown.join(" / ")) + " 的指南。回一条可用的 id 列表（" + pullable.length + " 个）。</p></div>";
      }
      if (!here.length && !unknown.length) {
        html = '<div class="state-box good"><strong>不插入任何消息</strong><p>这次调用没有匹配的尾部规则。对话保持原样，不增加一个字符。</p></div>';
      }
      C.$("#tailOut").innerHTML = html;
    }
    C.$("#tailCase").addEventListener("change", render);
    C.$("#tailMode").addEventListener("change", render);
    render();
  }
  function codeBlock(lang, text) {
    return '<div class="code-inline"><pre><code>' + C.highlight(text, lang) + "</code></pre></div>";
  }

  /* ---------- 原文：BM25 ---------- */
  var BM25_NOTES = {
    file: "product/local_brain_gateway/knowledge.py",
    ref: "KnowledgeIndex.search() · 提交 1dcc582 的 83–97 行",
    lang: "py",
    lines: [
      [83, "    def search(self, query, domain=None, top_k=MAX_HITS, exclude=None):"],
      [84, "        qt = tokenize(expand_query(query)); scores = collections.defaultdict(float)"],
      [85, "        N = self.N"],
      [86, "        for w in qt:"],
      [87, "            post = self.inv.get(w)"],
      [88, "            if not post: continue"],
      [89, "            dfi = len(post); idf = math.log(1 + (N - dfi + 0.5) / (dfi + 0.5))"],
      [90, "            for i, f, L in post:"],
      [91, "                d = self.docs[i]"],
      [92, "                if domain and d[0] != domain: continue"],
      [93, "                if _is_excluded(d[0], exclude): continue"],
      [94, "                scores[i] += idf * (f * (self.K1 + 1)) / (f + self.K1 * (1 - self.b + self.b * L / self.avg))"],
      [95, "        hits = sorted(scores.items(), key=lambda x: -x[1])[:top_k]"],
      [96, '        return [{"domain": self.docs[i][0], "topic": self.docs[i][1],'],
      [97, '                 "section": self.docs[i][2], "text": self.docs[i][3], "score": round(s, 3)} for i, s in hits]'],
    ],
    notes: [
      { line: 84, text: "查询先过一遍中文术语扩展（zh_terms.json 里 452 对中英对照），再分词。" },
      { line: 89, text: "idf 衡量一个词有多罕见：出现在越少的片段里，值越大。N 是片段总数，dfi 是含这个词的片段数。" },
      { line: 94, text: "分子的 f 是词在这段里出现的次数；分母用文档长度 L 与平均长度 avg 的比值做归一化——长文档里出现同样次数，权重更低。K1 控制词频饱和，b 控制长度惩罚。" },
      { line: 95, text: "先排序再截断。相关度阈值 3.0 是在 block_for() 里另加的一道。" },
    ],
  };

  /* ---------- 实验 3：迷你 BM25 ---------- */
  function tokenize(s) {
    s = s.toLowerCase();
    var toks = s.match(/[a-z0-9_]+/g) || [];
    var runs = s.match(/[\u4e00-\u9fff]+/g) || [];
    runs.forEach(function (run) {
      for (var i = 0; i < run.length - 1; i++) toks.push(run.slice(i, i + 2));
    });
    return toks;
  }
  function expandQuery(q) {
    var extra = [];
    (window.OLZhTerms || []).forEach(function (pair) {
      if (pair[0] && q.indexOf(pair[0]) >= 0 && pair[1]) extra.push(pair[1]);
    });
    return extra.length ? q + " " + extra.join(" ") : q;
  }
  function miniIndex() {
    var docs = window.OLKnowledgeMini;
    var toks = docs.map(function (d) { return tokenize(d.text); });
    var N = docs.length || 1;
    var avg = toks.reduce(function (s, t) { return s + t.length; }, 0) / N;
    var inv = {};
    toks.forEach(function (t, i) {
      var counts = {};
      t.forEach(function (w) { counts[w] = (counts[w] || 0) + 1; });
      Object.keys(counts).forEach(function (w) {
        (inv[w] = inv[w] || []).push([i, counts[w], t.length]);
      });
    });
    return { docs: docs, toks: toks, N: N, avg: avg, inv: inv };
  }
  function bm25Lab() {
    var index = miniIndex();
    var domains = [];
    index.docs.forEach(function (d) {
      if (domains.indexOf(d.domain) < 0) domains.push(d.domain);
    });
    var select = C.$("#bmDomain");
    ['<option value="">（不限定）</option>'].concat(domains.map(function (d) { return '<option value="' + d + '">' + d + "</option>"; })).forEach(function (html) {
      select.insertAdjacentHTML("beforeend", html);
    });
    function render() {
      var query = C.$("#bmQuery").value;
      var domain = C.$("#bmDomain").value;
      var expanded = expandQuery(query.slice(0, 1200));
      var extra = expanded !== query ? expanded.slice(query.length).trim() : "";
      var qt = tokenize(expanded);
      var scores = {};
      qt.forEach(function (w) {
        var post = index.inv[w];
        if (!post) return;
        var dfi = post.length;
        var idf = Math.log(1 + (index.N - dfi + 0.5) / (dfi + 0.5));
        post.forEach(function (entry) {
          var i = entry[0], f = entry[1], L = entry[2];
          if (domain && index.docs[i].domain !== domain) return;
          scores[i] = (scores[i] || 0) + (idf * (f * 2.5)) / (f + 1.5 * (1 - 0.75 + (0.75 * L) / index.avg));
        });
      });
      var hits = Object.keys(scores)
        .map(function (i) { return { i: Number(i), s: scores[i] }; })
        .sort(function (a, b) { return b.s - a.s; });
      var maxHits = domain ? 4 : 2;
      var kept = hits.filter(function (h, rank) { return h.s >= 3 && rank < maxHits; });
      logLines(
        C.$("#bmTokens"),
        qt.length
          ? [["dim", "共 " + qt.length + " 个词项" + (extra ? "，其中来自中文术语扩展的英文词项：" : "")]].concat(
              extra ? [["warnl", "  " + extra]] : [],
              [[null]],
              qt.map(function (w) { return [/^[\u4e00-\u9fff]+$/.test(w) ? "warnl" : "ok", w]; })
            )
          : [["warnl", "（查询为空）"]]
      );
      C.$("#bmState").innerHTML =
        '<div class="state-box ' + (kept.length ? "note" : "") + '"><strong>' +
        (kept.length ? "注入 " + kept.length + " 段" : "不注入") +
        "</strong><p>" +
        (kept.length
          ? "最多取 " + maxHits + " 段（" + (domain ? "指定了领域" : "未指定领域") + "），每段相关度不低于 3.0。"
          : hits.length ? "有片段命中，但都没到 3.0 的阈值，block_for() 返回 None。" : "没有任何片段命中查询里的词。") +
        "</p></div>" +
        '<p class="lab-note">N = ' + index.N + "，平均长度 " + index.avg.toFixed(1) + " 个词项，K1 = 1.5，b = 0.75。" +
        "真实的知识库有 2,046 段、26 个领域，所以绝对分数不同。</p>";
      var rows = hits.map(function (h) {
        var d = index.docs[h.i];
        var matched = [];
        qt.forEach(function (w) {
          if (index.toks[h.i].indexOf(w) >= 0 && matched.indexOf(w) < 0 && matched.length < 6) matched.push(w);
        });
        var pass = h.s >= 3 && hits.indexOf(h) < maxHits;
        return [pass ? "ok" : h.s >= 3 ? "warnl" : "dim", h.s.toFixed(3).padStart(7) + "  " + d.domain + "/" + d.topic + " · " + d.section.slice(0,44) + "   命中：" + matched.join(" ") + (pass ? "   ✓" : h.s >= 3 ? "   （超过条数）" : "")];
      });
      logLines(C.$("#bmRows"), rows.length ? rows : [["dim", "（没有得分）"]]);
    }
    ["#bmQuery", "#bmDomain"].forEach(function (id) {
      C.$(id).addEventListener("input", render);
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 原文：尾部注入 ---------- */
  var INJECT_NOTES = {
    file: "product/local_brain_gateway/brain.py",
    ref: "_inject_knowledge_tail() · 提交 1dcc582 的 476–496 行",
    lang: "py",
    lines: [
      [476, "    if not kb or not isinstance(body, dict):"],
      [477, "        return"],
      [478, "    msgs = body.get(\"messages\")"],
      [479, "    if not isinstance(msgs, list) or not msgs:"],
      [480, "        return"],
      [481, "    idx = _last_real_user_index(msgs)"],
      [482, "    if idx is None:"],
      [483, "        return"],
      [484, '    if wire == "anthropic":'],
      [485, "        target = msgs[idx]"],
      [486, "        c = target.get(\"content\")"],
      [487, "        if isinstance(c, list):"],
      [488, '            target["content"] = [{"type": "text", "text": kb}] + list(c)'],
      [489, "        elif isinstance(c, str):"],
      [490, '            target["content"] = [{"type": "text", "text": kb}, {"type": "text", "text": c}]'],
      [491, "        else:"],
      [492, '            target["content"] = [{"type": "text", "text": kb}]'],
      [493, "    else:"],
      [494, "        # 不带 x_ide_k，与 apply_tail_v3 一致：客户端 lve() 会原样保留在最新 user 消息之前。"],
      [495, '        msgs.insert(idx, {"role": "user", "content": kb})'],
      [496, '    body["messages"] = msgs'],
    ],
    notes: [
      { line: 481, text: "找最后一条“真实的”用户消息。以 --- 平台知识库 或〔系统编排提示开头的 user 消息是网关自己插的，要跳过，否则知识块会越堆越多。" },
      { line: 484, text: "Anthropic 线路不能连续出现两条 user 消息，所以把知识块并进那条 user 消息的内容块里，放在最前面。" },
      { line: 495, text: "OpenAI 线路直接插一条独立的 user 消息。函数上方的注释记着改到这里的原因：放在头部会击穿历史对话的 KV 缓存。" },
    ],
  };

  /* ---------- 实验 4：前缀稳定性 ---------- */
  var HISTORY = [
    ["user", "帮我看看登录接口"],
    ["assistant", "我先读一下文件"],
    ["user", "接口有越权问题"],
    ["assistant", "已经加上属主校验"],
  ];
  var QUESTIONS = ["帮我看看登录接口", "接口有越权问题", "那再加一个登出"];

  function buildRequest(turn, where, withLoop) {
    var kb = "〔平台知识库·第 " + turn + " 轮〕authentication vs authorization …";
    var msgs = [{ role: "system", text: "〔system：装配出的提示词〕" }];
    for (var j = 0; j < turn - 1; j++) msgs.push({ role: "user", text: QUESTIONS[j] }, { role: "assistant", text: HISTORY[2 * j + 1][1] });
    msgs.push({ role: "user", text: QUESTIONS[turn - 1] });
    if (where === "head") msgs[0].text += "\n\n" + kb;
    else msgs.splice(msgs.length - 1, 0, { role: "user", text: kb });
    if (withLoop) msgs.push({ role: "assistant", text: "〔tool_calls〕read_file …" }, { role: "tool", text: "def login(request): …" });
    return msgs;
  }
  function renderMessages(mount, msgs, shared) {
    mount.innerHTML = msgs
      .map(function (m, i) {
        return '<div class="module ' + (i < shared ? "" : "bad") + '">' + m.role + "<span>" + (i < shared ? "相同" : "不同") + " · " + C.escape(m.text.slice(0, 30)) + "</span></div>";
      })
      .join("");
  }
  function prefixLab() {
    function render() {
      var where = C.$("#pxWhere").value;
      var loop = C.$("#pxPair").value === "loop";
      var a = loop ? buildRequest(3, where, false) : buildRequest(2, where, false);
      var b = loop ? buildRequest(3, where, true) : buildRequest(3, where, false);
      var shared = 0;
      while (shared < a.length && shared < b.length && JSON.stringify(a[shared]) === JSON.stringify(b[shared])) shared++;
      renderMessages(C.$("#pxA"), a, shared);
      renderMessages(C.$("#pxB"), b, shared);
      var verdict;
      var tone;
      if (loop) {
        verdict = "同一轮之内，知识块的位置不变：" + shared + " / " + a.length + " 条完全相同，只有新追加的工具消息是增量。两种做法在这里没有差别。";
        tone = "good";
      } else if (where === "head") {
        verdict = "知识块跟着最新一句话变，而它被拼在 system 里：第 1 条就不同，0 / " + a.length + " 条可复用，整段历史的缓存作废。";
        tone = "error";
      } else {
        verdict = "system 与它之前的历史逐字节不变：" + shared + " / " + a.length + " 条可复用，缓存一直有效到上一轮的提问之前。";
        tone = "good";
      }
      C.$("#pxResult").className = "state-box " + tone;
      C.$("#pxResult").innerHTML = "<strong>" + shared + " / " + a.length + " 条逐字节相同</strong><p>" + C.escape(verdict) + "</p>";
    }
    ["#pxWhere", "#pxPair"].forEach(function (id) {
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 实验 5：技能目录 ---------- */
  function skillsLab() {
    function render() {
      var query = (C.$("#skillQuery").value || "").trim().toLowerCase();
      var all = window.OLSkillCatalog;
      var hits = all.filter(function (skill) {
        return !query || (skill[0] + " " + skill[1]).toLowerCase().indexOf(query) >= 0;
      });
      var block = catalogBlock();
      var maxName = Math.max.apply(null, all.map(function (s) { return s[0].length; }));
      var maxDesc = Math.max.apply(null, all.map(function (s) { return s[1].length; }));
      C.$("#skillStat").textContent =
        (query ? "匹配 " + hits.length + " / " + all.length + " 条。" : "共 " + all.length + " 条。") +
        "常驻 system 的清单块 " + fmt(block.length) + " 个字符（估算约 " + fmt(C.estimateTokens(block)) + " tok）；名字最长 " + maxName + "、描述最长 " + maxDesc + " 个字符。";
      C.$("#skillList").innerHTML = hits
        .slice(0, 12)
        .map(function (skill) {
          return '<div class="term"><strong>' + C.escape(skill[0]) + "<small>正文 " + fmt(skill[2]) + " 字符</small></strong><p>" + C.escape(skill[1]) + "</p></div>";
        })
        .join("");
    }
    C.$("#skillQuery").addEventListener("input", render);
    render();
  }

  /* ---------- 真实环境实验 ---------- */
  var REAL_LAB = {
    intro: "沿用第 05 章的源码网关与两个小工具（asm、peek）。下面标注的输出，是在提交 1dcc582 的源码上实测记录的。",
    steps: [
      {
        title: "启动网关并定义小工具",
        cmd: "mkdir -p /tmp/ol-lab/appdata4 /tmp/ol-lab/skills4\nPYTHONDONTWRITEBYTECODE=1 PORT=8799 \\\nUPSTREAM_BASE=http://127.0.0.1:9901/v1 UPSTREAM_KEY=fake UPSTREAM_MODEL=fake-echo \\\nOPENLUMIND_APPDATA=/tmp/ol-lab/appdata4 OPENLUMIND_SKILLS_DIR=/tmp/ol-lab/skills4 \\\nbash product/local_brain_gateway/run_local.sh\n\nG=http://127.0.0.1:8799\nBODY='{\"messages\":[{\"role\":\"system\",\"content\":\"You are helpful.\"},{\"role\":\"user\",\"content\":\"读一下 README\"}],\"stream\":true}'\nasm() { curl --noproxy '*' -s -X POST $G/api/ide/assemble -H 'content-type: application/json' \"$@\"; }\npeek() { python3 -c \"import json,sys; d=json.load(sys.stdin); s=d['messages'][0]['content']; print('roles', [m['role'] for m in d['messages']], '| tools', [t['function']['name'] for t in d['tools']], '| system chars', len(s))\"; }",
        note: "网关在一个终端里前台运行，小工具定义在另一个终端里。",
      },
      {
        title: "用英文查知识库",
        cmd: "curl --noproxy '*' -s -X POST $G/api/knowledge/search -H 'content-type: application/json' \\\n  -d '{\"query\":\"authentication vs authorization IDOR\",\"top_k\":3}' | python3 -c \"import json,sys; [print(h['score'], '|', h['domain'], '/', h['topic'], '|', h['section'][:60]) for h in json.load(sys.stdin)['results']]\"",
        expect:
          "23.655 | backend-api / api-design | Authentication vs authorization\n" +
          "18.666 | security / appsec | Authorization: Check on Every Request (IDOR is the #1 bug)\n" +
          "18.075 | backend-api / auth-patterns | Authentication & Authorization Patterns",
        expectLabel: "实际输出",
        note: "三个片段都对题。英文按词切分，authentication、authorization、idor 都是很有区分度的词项。",
      },
      {
        title: "换成中文，再换成乱码",
        cmd: "curl --noproxy '*' -s -X POST $G/api/knowledge/search -H 'content-type: application/json' -d '{\"query\":\"如何防止越权访问用户数据\",\"top_k\":3}' | python3 -c \"import json,sys; [print(h['score'], '|', h['domain'], '/', h['topic'], '|', h['section'][:60]) for h in json.load(sys.stdin)['results']]\"\ncurl --noproxy '*' -s -X POST $G/api/knowledge/search -H 'content-type: application/json' -d '{\"query\":\"zzqxj kwvbp\",\"top_k\":3}'",
        expect:
          "12.865 | web-frontend / react-nextjs | Forms: controlled vs uncontrolled, and react-hook-form + zod\n" +
          "12.562 | ecommerce / catalog-and-orders | Checkout Flow\n" +
          "12.47 | backend-api / error-handling | Retry Strategy\n" +
          '{"results":[],"query":"zzqxj kwvbp"}',
        expectLabel: "实际输出",
        note: "中文查询的前三名都不对题：重叠二元组（“用户”“访问”“数据”）在语料里到处都是，区分度低。乱码则一个词项都命中不了，返回空列表。这正是查询扩展（zh_terms.json）存在的原因。",
      },
      {
        title: "三种模式的 system 长度",
        cmd: "asm -H 'x-ide-mode: chat' -d \"$BODY\" | peek\nasm -H 'x-ide-mode: plan' -d \"$BODY\" | peek\nasm -H 'x-ide-tools: read_file' -d \"$BODY\" | peek",
        expect:
          "roles ['system', 'user'] | tools [] | system chars 13373\n" +
          "roles ['system', 'user'] | tools [] | system chars 41180\n" +
          "roles ['system', 'user'] | tools ['read_file'] | system chars 35916",
        expectLabel: "实际输出（三行依次是 chat、plan、agent）",
        note: "chat 最短：13,355 个字符的模式列表，没有技能清单。plan 和 agent 都带着 23,614 个字符的技能清单。每个数字都多出 18：两个换行加客户端自己那 16 个字符的 system。",
      },
      {
        title: "加语义标志",
        cmd: "asm -H 'x-ide-semantic: engineering' -d \"$BODY\" | peek\nasm -H 'x-ide-semantic: debug' -d \"$BODY\" | peek\nasm -H 'x-ide-semantic: design' -d \"$BODY\" | peek",
        expect:
          "roles ['system', 'user'] | tools [] | system chars 40006\n" +
          "roles ['system', 'user'] | tools [] | system chars 37041\n" +
          "roles ['system', 'user'] | tools [] | system chars 51033",
        expectLabel: "实际输出",
        note: "与 agent 的 35,898 相比：engineering 多 4,110（engineering_core.txt 加两个换行），debug 多 1,125，design 多 15,137（design_core.txt 与 design_tokens.txt 两个文件）。",
      },
      {
        title: "换模型，看注记",
        cmd: "for m in fake-echo deepseek-chat gpt-5 claude-sonnet-4-5; do printf '%s: ' $m; asm -H 'x-ide-tools: read_file' -d \"{\\\"model\\\":\\\"$m\\\",\\\"messages\\\":[{\\\"role\\\":\\\"user\\\",\\\"content\\\":\\\"读一下 README\\\"}],\\\"stream\\\":true}\" | python3 -c \"import json,sys; d=json.load(sys.stdin); print(len(d['messages'][0]['content']))\"; done",
        expect: "fake-echo: 35898\ndeepseek-chat: 37043\ngpt-5: 36685\nclaude-sonnet-4-5: 35898",
        expectLabel: "实际输出",
        note: "这次请求体里没有客户端的 system，所以数字就是装配结果本身的长度。deepseek 与 gpt-5 多出的部分是 model_notes@deepseek.txt（1,143）与 model_notes@openai.txt（785）加两个换行；claude 没有注记文件，长度不变。",
      },
      {
        title: "知识块真的被插进去了",
        cmd: "asm -H 'x-ide-tools: read_file' -d '{\"messages\":[{\"role\":\"user\",\"content\":\"如何防止 SQL 注入\"}],\"stream\":true}' | python3 -c \"import json,sys; d=json.load(sys.stdin); ms=d['messages']; print([m['role'] for m in ms], [len(m['content']) for m in ms], [m['content'][:24] for m in ms[1:]])\"",
        expect: "['system', 'user', 'user'] [35898, 4813, 11] ['--- 平台知识库·与真实用户请求相关的工程参考', '如何防止 SQL 注入']",
        expectLabel: "实际输出",
        note: "发进去只有一条 user，回来变成两条：一条 4,813 个字符的知识块，插在用户原话之前。它以“--- 平台知识库”开头，role 是 user——下一轮它会被 _is_harness_user_msg() 认出来并跳过。",
      },
      {
        title: "技能清单、正文与两次失败",
        cmd: "curl --noproxy '*' -s $G/api/skills | python3 -c \"import json,sys; s=json.load(sys.stdin)['skills']; print(len(s), 'skills'); [print(x['id'], '|', x['description'][:50]) for x in s[:3]]\"\ncurl --noproxy '*' -s $G/api/skills/adaptive | python3 -c \"import json,sys; d=json.load(sys.stdin); print('name', d['name'], '| body chars', len(d['body']))\"\ncurl --noproxy '*' -s -w '  [HTTP %{http_code}]\\n' $G/api/skills/no-such-skill\ncurl --noproxy '*' -s -w '  [HTTP %{http_code}]\\n' $G/api/skills/..%2F..%2Fetc%2Fpasswd",
        expect:
          "89 skills\nbundled:adaptive/SKILL.md | Instructions to make or update an app's UI so that\nbundled:algorithmic-art/SKILL.md | Creating algorithmic art using p5.js with seeded r\nbundled:animation/SKILL.md | Make anything that moves, in code, so it looks designed r\n" +
          "name adaptive | body chars 12583\n" +
          '{"detail":"没有名为「no-such-skill」的技能"}  [HTTP 404]\n' +
          '{"ok":false,"local":true,"unhandled":true,"path":"skills/../../etc/passwd"}  [HTTP 404]',
        expectLabel: "实际输出（每条命令的输出依次排列）",
        note: "清单里一条只有名字和描述；adaptive 的正文有 12,583 个字符，要用 read_skill 另取。不存在的名字是 404。带斜杠的路径没有匹配到 {name} 路由，落到了兜底的 404——路径穿越在路由层就被挡住了。",
      },
      {
        title: "收尾",
        cmd: "（在网关的终端按 Ctrl+C 停止）\nrm -rf /tmp/ol-lab/appdata4 /tmp/ol-lab/skills4",
      },
    ],
  };

  /* ---------- 检验理解 ---------- */
  var PREDICT = {
    q: "先猜一猜：用户说“帮我加一个按钮”，裁决器给出 design 标志。模型动手之前，系统提示词里有没有界面实现指南？",
    options: [
      { label: "有。design 一族的模块都在头部", ok: false, why: "头部只收带 head 且被标志选中的模块。design_implementation 没有 design_implementation 标志，进不了头部。" },
      { label: "没有。要等模型第一次写 .tsx 文件，它才作为按需指南追加", ok: true, why: "design_implementation 是尾部模块：工具名是 write_file 一类，文件是 *.tsx 一类，并且要求 design 已投放。模型真动手写界面时，它才出现。" },
      { label: "有。技能清单里带着它", ok: false, why: "技能清单列的是 89 条技能，不是提示词图的模块。两套东西各有各的入口。" },
    ],
  };

  var QUIZ = [
    {
      q: "plan 模式下，模型调用了 web_search。会有尾部指南追加吗？",
      options: ["会，追加调研指南", "不会：尾部模块的 modes 为空，只对 agent 开放", "会，但只追加一次"],
      answer: 1,
      why: "_mode_allowed(空, mode) 只有 mode 是 agent 时才为真。plan 模式下所有尾部模块都被跳过。",
    },
    {
      q: "BM25 里 idf 的作用是什么？",
      options: ["奖励长文档", "衡量词项有多罕见：出现在越少的片段里，值越大", "把中文切成二元组"],
      answer: 1,
      why: "idf = ln(1 + (N − df + 0.5) / (df + 0.5))。到处都有的词几乎没有区分度，分数接近 0。",
    },
    {
      q: "知识块为什么插在最新一条用户消息之前，而不是放进 system？",
      options: ["为了省 token", "为了让 system 和之前的历史跨轮逐字节稳定，不击穿前缀缓存", "Anthropic 线路不允许 system 太长"],
      answer: 1,
      why: "知识块每轮都变。放在头部，messages[0] 就跟着变，整段历史的缓存作废；放在尾部，前面的内容一个字节都不动。",
    },
    {
      q: "模型调用 read_skill 读一条内置技能，客户端本地找不到正文。接下来会发生什么？",
      options: ["报错，技能不可用", "通过 __OPENLUMIND_READ_SKILL__ 向网关的 GET /api/skills/{name} 要一次", "从云端下载"],
      answer: 1,
      why: "89 条内置技能的正文封在网关的安装包里。客户端本地没命中时调这个钩子，网关按名字精确匹配后返回正文。",
    },
  ];

  var DIAGNOSE = {
    symptom: "用户用中文提问，模型回答时引用了一份完全不相关的知识片段（一份关于 React 表单的文档）。",
    intro: "知识检索是自动的。查一查它为什么选了这一段。",
    evidence:
      "[knowledge] query: 如何防止越权访问用户数据\n" +
      "[knowledge] tokens: 如何 何防 防止 止越 越权 权访 访问 问用 用户 户数 数据\n" +
      "[knowledge] top hits:\n" +
      "   12.865  web-frontend/react-nextjs · Forms: controlled vs uncontrolled\n" +
      "   12.562  ecommerce/catalog-and-orders · Checkout Flow\n" +
      "   12.47   backend-api/error-handling · Retry Strategy\n" +
      "[knowledge] MIN_SCORE = 3.0  →  全部通过",
    question: "根因是哪一项？",
    choices: [
      { label: "知识库里没有关于越权的内容。", ok: false, why: "security/appsec 里就有一节“Authorization: Check on Every Request (IDOR)”。英文查询 authentication vs authorization IDOR 能把它检索出来。" },
      { label: "中文被切成重叠二元组，像“用户”“访问”“数据”这样的常见组合区分度很低，得分被噪声片段拿走了。", ok: true, why: "idf 对到处出现的二元组给不了多少权重，而几段长文档各命中几个常见组合，累加起来就压过了真正相关的英文片段。" },
      { label: "阈值 3.0 设得太高，相关片段被过滤掉了。", ok: false, why: "恰恰相反：噪声片段都超过了 3.0，阈值拦不住它们。" },
      { label: "BM25 的 K1 和 b 取值有误。", ok: false, why: "1.5 和 0.75 是常用取值。同一套参数跑英文查询，结果是对题的。" },
    ],
    resolved:
      "缓解办法是查询扩展：zh_terms.json 里有 452 对中英对照，查询里的中文术语会被追加成英文词项再检索（expand_query）。另一个办法是让裁决器给出 domain:* 标志，把检索限定在单个领域里。",
  };
})();
