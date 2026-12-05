/* 第 01 章 · 看懂整台机器
   行号与代码片段以提交 1dcc582 为准。 */
(function () {
  "use strict";
  var C = window.OLCourse;
  var F = window.OLFig;
  C.ready(init);

  function init() {
    processFigure();
    journey();
    startup();
    assemblyLab();
    streamLab();
    budgetLab();
    C.labReal(C.$("#realLab"), REAL_LAB);
    C.quiz(C.$("#quiz1"), QUIZ);
    C.diagnose(C.$("#diag1"), DIAGNOSE);
    C.codeNotes(C.$("#codeGatewayStream"), STREAM_NOTES);
    C.codeNotes(C.$("#codeRuntimeAuth"), AUTH_NOTES);
  }

  /* ---------- 图 1-1：进程与连接 ---------- */
  var PROC = {
    ui: {
      title: "界面（WebView）",
      duty: "渲染对话与工作台、收集输入，并把模型的工具调用调度成一次次 IPC 请求。",
      tech: "正式界面由固定快照加维护脚本生成。只有运行在 <code>tauri:</code> 或 <code>tauri.localhost</code> 来源的顶层窗口，才会被注入 <code>window.__OPENLUMIND_RUNTIME__</code>（managed、baseUrl、token）。",
      edge: "页面脚本自己碰不到磁盘。所有本机操作都必须经过 invoke 进入 Rust 命令。",
    },
    rust: {
      title: "主进程 · 桌面壳（Rust / Tauri）",
      duty: "窗口与生命周期、IPC 命令、随包进程监管、会话库、字段加密，以及发往网关的模型 HTTP 客户端。",
      tech: "crate 名是 <code>michael-ide</code>。<code>generate_handler!</code> 在提交 1dcc582 注册了 356 条命令，覆盖文件、Git、终端、LSP、MCP、浏览器等能力。",
      edge: "提示词装配与协议转换不在这里，而在网关；文件读写统一要过 <code>require_inside_workspace</code> 的边界检查。",
    },
    brain: {
      title: "网关进程（Python / FastAPI）",
      duty: "校验运行时令牌、装配提示词、执行上下文预算、解析模型路由、转换协议、转发 SSE，并提供知识与技能接口。",
      tech: "PyInstaller 冻结的可执行文件 <code>openlumind-brain</code>，由主进程拉起，监听 <code>127.0.0.1:8787</code>。",
      edge: "它不直接执行文件或终端工具。工具由客户端执行，结果回到对话后才进入下一次请求。",
    },
    fs: {
      title: "本机文件与终端",
      duty: "真正的读写与命令执行，由主进程在通过边界检查后完成。",
      tech: "终端基于 portable_pty；文件路径先做符号链接解析，再与已登记的工作区根比较。",
      edge: "根列表为空时一律拒绝（fail-closed）；临时目录是例外；写操作还要求落在某个明确打开的工作区里，而不只是 HOME。",
    },
    host: {
      title: "浏览器桥 host（Python）",
      duty: "在 Chrome 扩展与桌面壳之间转发受限的浏览器操作。",
      tech: "Native Messaging 主机名 <code>ai.openlumind.browser</code>，由 Chrome 拉起；另开回环控制端口 <code>48630</code>，凭 <code>~/.openlumind/browser-bridge.token</code>（0600）与主进程相认。",
      edge: "只能操作名为“OpenLumind”的标签组。扩展侧禁止读取 Cookie 的 CDP 方法和全部 <code>Browser.*</code>；host 侧校验主进程的令牌。",
    },
    auto: {
      title: "自动化服务（Rust）",
      duty: "把有状态的自动化能力通过 HTTP <code>POST /rpc</code> 暴露给智能体，默认端口 3037。",
      tech: "crate <code>rust-automation-framework</code>，构建时要求 <code>system</code> 与 <code>browser</code> 两个 feature。",
      edge: "作为随包二进制发布；构建脚本会用 <code>lipo</code> 校验它是 arm64 原生可执行文件。",
    },
    model: {
      title: "模型服务",
      duty: "生成文本与工具调用。",
      tech: "你配置的 HTTP API。网关按注册表里的 <code>upstreamBase</code> 和凭据引用去访问它。",
      edge: "它在应用之外，看不到你的磁盘，只能“请求”工具。",
    },
    chrome: {
      title: "Chrome 扩展",
      duty: "用 <code>tabs.*</code>、<code>tabGroups.*</code>、<code>debugger.*</code> 操作页面，并经 Native Messaging 与 host 通信。",
      tech: "扩展随应用打包；它的 id 由打包 manifest 里的公钥推导，注册 host 时只放行这一个来源。",
      edge: "只接受 http/https 与 about:blank 页面；导航、关闭、附加调试器等操作都要求标签页属于 OpenLumind 标签组。",
    },
  };

  function processFigure() {
    var fig = F.flow(C.$("#procFig"), {
      w: 1040,
      h: 430,
      dim: false,
      label: "OpenLumind 的进程与连接关系",
      groups: [
        { x: 10, y: 12, w: 782, h: 406, label: "OpenLumind.app · 随应用发布，在你的机器上运行" },
        { x: 802, y: 12, w: 228, h: 406, label: "应用之外", tone: "amber" },
      ],
      nodes: [
        { id: "ui", x: 26, y: 64, w: 198, h: 76, title: "界面", sub: "输入 · 渲染 · 工具调度", tiny: "WebView" },
        { id: "rust", x: 332, y: 64, w: 198, h: 76, title: "主进程 · 桌面壳", sub: "IPC · 监管 · 本机能力", tiny: "Rust / Tauri" },
        { id: "fs", x: 630, y: 64, w: 142, h: 76, title: "本机文件与终端", sub: "读写 · 命令执行", tiny: "经过边界检查" },
        { id: "host", x: 26, y: 292, w: 198, h: 84, title: "浏览器桥 host", sub: "Python · 回环控制端口", tiny: "openlumind-browser-host" },
        { id: "brain", x: 332, y: 292, w: 198, h: 84, title: "网关进程", sub: "Python / FastAPI", tiny: "openlumind-brain · :8787" },
        { id: "auto", x: 630, y: 292, w: 142, h: 84, title: "自动化服务", sub: "HTTP /rpc", tiny: "automation-server" },
        { id: "model", x: 818, y: 64, w: 196, h: 76, title: "模型服务", sub: "你配置的 HTTP API", tiny: "HTTPS", tone: "amber" },
        { id: "chrome", x: 818, y: 292, w: 196, h: 84, title: "Chrome 扩展", sub: "tabs.* · debugger.*", tiny: "OpenLumind 标签组", tone: "amber" },
      ],
      edges: [
        { from: "ui", to: "rust", label: "invoke", labelDy: -7 },
        { from: "rust", to: "ui", label: "Channel 事件", shift: 24, labelDy: 14 },
        { from: "rust", to: "brain", label: "HTTP :8787 · 令牌 · SSE", labelDx: 10, labelDy: 4, labelAnchor: "start" },
        { from: "rust", to: "fs", label: "系统调用" },
        { from: "rust", to: "host", p1: [370, 140], p2: [125, 292], via: [[370, 216], [125, 216]], label: "回环 TCP :48630" },
        { from: "brain", to: "model", p1: [500, 292], p2: [916, 140], via: [[500, 232], [916, 232]], label: "HTTPS · 流式响应" },
        { from: "chrome", to: "host", p1: [916, 376], p2: [125, 376], via: [[916, 404], [125, 404]], label: "Native Messaging 拉起" },
      ],
      onPick: function (id) {
        showProc(id);
        fig.set([id]);
      },
      onPickEdge: function (index, edge) {
        showProc(edge.from);
        fig.set([edge.from, edge.to]);
      },
    });
    function showProc(id) {
      var item = PROC[id];
      var panel = C.$("#procDetail");
      panel.innerHTML =
        '<strong class="title">' + item.title + "</strong>" +
        "<p><b>职责：</b>" + item.duty + "</p>" +
        "<p><b>实现：</b>" + item.tech + "</p>" +
        "<p><b>边界：</b>" + item.edge + "</p>";
    }
    showProc("ui");
    fig.set(["ui"]);
  }

  /* ---------- 一条消息的旅程 ---------- */
  var TOOL_PROMPT = "读一下 README，解释项目架构。";
  var DIRECT_PROMPT = "用一句话解释什么是网关。";

  function commonStart(prompt) {
    return [
      {
        short: "组织输入",
        title: "界面把意图变成请求",
        text: "输入框里的文字会与当前选择的模型、会话上下文和工作模式一起组织起来。界面还负责展示运行状态，并在后面调度工具调用。",
        fact: "用户看到的显示名、客户端使用的模型标识、上游真实的模型名，可能不是同一个值。",
        data: { model: "custom:demo", messages: [{ role: "user", content: prompt }], stream: true },
        nodes: ["ui"],
        edges: [],
        source:
          "product/release/frontend/ol_model_store.js\n" +
          "  config()  把本地模型条目整理成请求配置\n\n" +
          "product/app/src-tauri/src/ai.rs\n" +
          "  ai_chat_with_tools()",
      },
      {
        short: "跨过 IPC",
        title: "桌面壳承接模型传输",
        text: "WebView 通过 Tauri IPC 调用 Rust 命令。模型传输侧处理请求、流式事件、取消和超时。客户端与本地网关之间仍然是 HTTP。",
        fact: "IPC 是界面与原生能力之间的边界；HTTP 是客户端与网关之间的边界。它们不是同一种连接。",
        data: {
          command: "ai_chat_with_tools",
          config: { baseUrl: "http://127.0.0.1:8787", model: "custom:demo" },
          onEvent: "Tauri Channel",
          credential: "运行时令牌（示例省略）",
        },
        nodes: ["ui", "rust"],
        edges: [0],
        source:
          "product/app/src-tauri/src/ai.rs\n" +
          "  ai_chat_inner() / post_chat_once()\n\n" +
          "product/app/src-tauri/src/local_brain.rs\n" +
          "  authorize()  只对 127.0.0.1:8787 加 x-openlumind-token",
      },
      {
        short: "装配上下文",
        title: "网关组织模型可见的资料",
        text: "网关按模式、语义标志与工具列表装配上下文，并执行预算检查。带 x-ide-* 请求头的请求会被视为已装配，不会重复注入。",
        fact: "这里会注入工具定义，但工具定义本身不会执行任何文件、终端或浏览器操作。",
        data: {
          "x-ide-mode": "agent",
          "x-ide-tools": "为空则使用完整工具表（v3：144 条）",
          assembly: {
            system: "基础规则 + 条件模块",
            knowledge: "BM25 命中时插在最新用户消息之前",
            budget: "默认 150000 Token",
          },
        },
        nodes: ["gateway", "resources"],
        edges: [8],
        source:
          "product/local_brain_gateway/gateway.py\n" +
          "  chat()  458\n\n" +
          "product/local_brain_gateway/brain.py\n" +
          "  prepare()  950\n" +
          "  enforce_final_tool_budget()  423\n" +
          "  enforce_context_budget()  1194",
      },
      {
        short: "解析路由",
        title: "注册表找到真正的模型服务",
        text: "网关根据请求选择模型条目、线路协议、上游地址和凭据。托管模式下条目的 baseUrl 恒为网关自己，真正的上游地址在 upstreamBase。",
        fact: "注册表只保存凭据引用；真实上游密钥由网关从 0600 的凭据文件解析，任何响应都不会回显它。",
        data: {
          requested: "x-ide-byo-model > body.model > UPSTREAM_MODEL",
          selected: "custom:demo",
          wire: "openai",
          upstreamBase: "用户配置的服务地址",
          credentialRef: "model:<uuid4>",
          upstreamKey: "由网关解析，不回显",
        },
        nodes: ["gateway", "model"],
        edges: [4],
        source:
          "product/local_brain_gateway/gateway.py\n" +
          "  _resolve_route()  83\n\n" +
          "product/local_brain_gateway/models.py\n" +
          "  resolve_upstream_key()  330\n\n" +
          "product/local_brain_gateway/credentials.py\n" +
          "  FileVault.get()",
      },
    ];
  }

  var TOOL_ENDING = [
    {
      short: "请求工具",
      title: "模型提出一次结构化工具调用",
      text: "模型判断需要先阅读说明文件，于是在回答里返回工具名与参数。此时文件还没有被读取——返回的是一条执行请求。",
      fact: "工具调用 id 用来把后续的执行结果与这一次调用对应起来。",
      data: {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call_demo_01",
            type: "function",
            function: { name: "read_file", arguments: '{"path":"README.md"}' },
          },
        ],
      },
      nodes: ["gateway", "model"],
      edges: [5],
      source:
        "product/local_brain_gateway/gateway.py\n" +
        "  chat() → gen()  516  流式转发\n\n" +
        "product/app/src-tauri/src/ai.rs\n" +
        "  ai_chat_inner()  把 tool_call 增量逐片发成事件",
    },
    {
      short: "本机执行",
      title: "客户端调用本机能力读取文件",
      text: "客户端的工具调度器把模型工具请求映射到本机能力。文件读取先经过路径边界检查，通过后才产生工具结果。",
      fact: "read_file 是模型看到的工具名；Rust 命令有自己的名字。工具定义、调度映射与原生实现是三层接线。",
      data: {
        role: "tool",
        tool_call_id: "call_demo_01",
        content: "# OpenLumind\n一个本地优先的 macOS 桌面应用……",
        note: "教学内容，并未读取你的 README",
      },
      nodes: ["rust", "tool"],
      edges: [7],
      source:
        "product/app/src-tauri/src/lib.rs\n" +
        "  generate_handler!  命令注册\n\n" +
        "product/app/src-tauri/src/files.rs\n" +
        "  require_inside_workspace()  786\n" +
        "  read_text_file()",
    },
    {
      short: "继续推理",
      title: "工具结果进入下一次模型请求",
      text: "客户端把工具结果放回对话，再请求模型。这一次模型拥有了读到的内容，才能据此生成解释。回复通过流式通道逐步到达界面。",
      fact: "多轮工具执行会不断增加历史消息，上下文预算与取消机制需要覆盖整个循环。",
      data: {
        messages_tail: [
          { role: "tool", tool_call_id: "call_demo_01", content: "README 的教学示例内容" },
        ],
        stream_event: { choices: [{ delta: { content: "这个项目由桌面壳、本地网关和前端组成……" } }] },
      },
      nodes: ["gateway", "model"],
      edges: [4, 5],
      source:
        "product/app/src-tauri/src/ai.rs\n" +
        "  ai_chat_inner()\n\n" +
        "product/local_brain_gateway/gateway.py\n" +
        "  chat() → StreamingResponse  562",
    },
    {
      short: "呈现与保存",
      title: "界面完成一轮，并保存可恢复记录",
      text: "正文、工具结果和回合边界一起构成用户看到的一轮。原始会话事件与整轮渲染快照分别保存，重启后走对应的恢复路径。",
      fact: "有消息文字，不等于工具卡、思考过程和操作栏都能恢复。恢复行为需要单独验证。",
      data: {
        session: "demo-session",
        events: ["user", "assistant.tool_calls", "tool", "assistant"],
        rendered_snapshot: { first_sequence: 1, last_sequence: 3, payload: "lc1:<加密的教学示意>" },
      },
      nodes: ["ui", "storage"],
      edges: [6],
      source:
        "product/app/src-tauri/src/conversation_store.rs\n" +
        "  conversation_transcript_append()\n" +
        "  rendered_put() / rendered_load()\n\n" +
        "product/release/frontend/ol_replay.js\n" +
        "  recover()",
    },
  ];

  var DIRECT_ENDING = [
    {
      short: "直接回答",
      title: "模型直接生成回答",
      text: "不需要外部事实或本机数据时，模型可以直接生成文本。是否调用工具，要看真实请求、可见工具和模型的返回，不能只凭界面模式推断。",
      fact: "并非每次回答都会触发文件读取、搜索或其他工具。",
      data: { role: "assistant", content: "网关是请求的中间层，在这个项目里负责装配、路由和转发。", tool_calls: [] },
      nodes: ["gateway", "model"],
      edges: [4, 5],
      source:
        "product/local_brain_gateway/gateway.py\n" +
        "  chat()\n\n" +
        "product/app/src-tauri/src/ai.rs\n" +
        "  ai_chat_inner()",
    },
    TOOL_ENDING[3],
  ];

  function journey() {
    var arch = F.flow(C.$("#archFig"), {
      w: 1040,
      h: 326,
      dim: false,
      label: "一条消息在五个角色之间的旅程",
      groups: [
        { x: 10, y: 36, w: 760, h: 280, label: "你的机器" },
        { x: 786, y: 36, w: 244, h: 136, label: "你配置的模型服务", tone: "amber" },
      ],
      nodes: [
        { id: "ui", x: 24, y: 64, w: 168, h: 78, title: "界面", sub: "输入 · 渲染 · 工具调度", tiny: "WebView" },
        { id: "rust", x: 300, y: 64, w: 168, h: 78, title: "桌面壳", sub: "IPC · 传输 · 本机能力", tiny: "Rust / Tauri" },
        { id: "gateway", x: 576, y: 64, w: 168, h: 78, title: "本地网关", sub: "装配 · 路由 · 协议适配", tiny: "Python · :8787" },
        { id: "model", x: 852, y: 64, w: 168, h: 78, title: "模型服务", sub: "文本 · 推理 · 工具调用", tiny: "你配置的 HTTP API", tone: "amber" },
        { id: "storage", x: 24, y: 240, w: 168, h: 66, title: "会话与本地状态", tiny: "SQLite · 应用数据目录" },
        { id: "tool", x: 300, y: 240, w: 168, h: 66, title: "本机工具", tiny: "文件 · 终端 · 浏览器 · MCP" },
        { id: "resources", x: 576, y: 240, w: 168, h: 66, title: "提示词与知识", tiny: "prompt graph · BM25 · skills" },
      ],
      edges: [
        { from: "ui", to: "rust", label: "Tauri IPC" },
        { from: "rust", to: "ui", label: "Channel 事件", shift: 26, labelDy: 14 },
        { from: "rust", to: "gateway", label: "HTTP :8787" },
        { from: "gateway", to: "rust", label: "SSE 返回", shift: 26, labelDy: 14 },
        { from: "gateway", to: "model", label: "HTTPS" },
        { from: "model", to: "gateway", label: "流式响应", shift: 26, labelDy: 14 },
        { from: "ui", to: "storage", label: "保存", labelDx: 8, labelDy: 4, labelAnchor: "start" },
        { from: "rust", to: "tool", label: "执行", labelDx: 8, labelDy: 4, labelAnchor: "start" },
        { from: "resources", to: "gateway", label: "装配时读取", labelDx: 8, labelDy: 4, labelAnchor: "start" },
      ],
    });

    C.predict(C.$("#predictJourney"), {
      q: "先猜一猜：模型在回答里返回了 read_file 的工具调用。此时 README 被读取了吗？",
      options: [
        { label: "读取了，模型自己读了文件", ok: false, why: "模型服务只能生成文本和结构化的调用请求，它没有你磁盘的访问权。" },
        { label: "还没有，要等客户端执行完并把结果放回对话", ok: true, why: "工具调用只是一条请求。客户端调度器执行后，把结果作为工具消息回灌，再请求一次模型。" },
        { label: "取决于是否开了流式输出", ok: false, why: "流式只影响文本到达的方式，与谁来执行工具无关。" },
      ],
    });

    var steps = commonStart(TOOL_PROMPT).concat(TOOL_ENDING);
    var stepper = C.stepper(C.$("#journeyStepper"), {
      steps: steps,
      onStep: function (index, step) {
        arch.set(step.nodes, step.edges);
        if (step.edges.length && !C.reduced) arch.pulse(step.edges[0]);
      },
    });

    function onPick(id) {
      var target = id === "resources" ? 2 : -1;
      steps.some(function (step, i) {
        if (step.nodes.indexOf(id) >= 0) {
          target = i;
          return true;
        }
        return false;
      });
      if (target < 0) {
        C.toast("当前场景里这个角色没有独立步骤，切换场景再试试");
        return;
      }
      stepper.go(target);
    }
    ["ui", "rust", "gateway", "model", "storage", "tool", "resources"].forEach(function (id) {
      var node = arch.node(id);
      node.addEventListener("click", function () {
        onPick(id);
      });
      node.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") onPick(id);
      });
    });

    C.$("#scenario").addEventListener("change", function (event) {
      var tool = event.target.value === "tool";
      var start = commonStart(tool ? TOOL_PROMPT : DIRECT_PROMPT);
      steps = tool ? start.concat(TOOL_ENDING) : start.concat(DIRECT_ENDING);
      stepper.setSteps(steps);
    });
  }

  /* ---------- 启动顺序与握手 ---------- */
  var BOOT = [
    ["secure", "收紧数据目录", "权限迁移", "lib.rs:227",
      "data_permissions::secure",
      "先收紧应用数据目录的权限，再启动任何会往里写文件的组件。数据根被设为 0700，文件被设为 0600；老版本留下的宽松权限就在这一步完成迁移。"],
    ["start", "拉起网关", "握手验证身份", "lib.rs:233",
      "local_brain::start",
      "先探测 127.0.0.1:8787 能否绑定——被占用就直接报错，不复用别的进程。随后用环境变量把运行时令牌交给子进程，并在 30 秒内每 100 毫秒轮询一次 /health?challenge=…，直到拿回正确的 SHA-256 证明且 runtime_protocol 等于 1。失败会弹出“OpenLumind 本地大脑启动失败”并退出应用。"],
    ["supervise", "监管重启", "最多 3 次", "lib.rs:240",
      "local_brain::supervise",
      "后台线程每秒查看一次子进程。崩溃后最多重启 3 次，第 4 次向前端发出 openlumind-runtime-error 并停止监管；重启之间没有退避间隔。"],
    ["window", "创建主窗口", "握手通过之后", "lib.rs:244",
      "WebviewWindowBuilder::from_config",
      "网关的身份确认以后才创建主窗口。源码注释写明了原因：窗口如果先建好，启动脚本会在端口身份验证之前把本地令牌发出去。"],
    ["root", "首页与桥令牌", "工作区 · 0600 凭据", "lib.rs:245",
      "files::bootstrap_home_root / ensure_control_token",
      "把 HOME 登记为工作区根，并写好浏览器桥的控制令牌。原生 host 由 Chrome 拉起，不继承应用环境，双方只靠应用目录里的这枚 0600 凭据相认。"],
    ["handoff", "登录交接", "深链 signin", "lib.rs:258",
      "handoff::start / on_open_url",
      "启动一个回环监听供登录交接使用。浏览器那条路已经改走 openlumind://signin?nonce=… 深链：这里只搬运 nonce，不解析令牌，也不碰会话。"],
    ["warm", "预热连接池", "后台进行", "lib.rs:293",
      "ai::start_gateway_transport_warmup",
      "在后台预热到网关的连接池，让第一轮对话不必付出冷启动的 TCP 握手，空闲时也保持连接。"],
    ["crypto", "初始化加密", "主密钥", "lib.rs:298",
      "local_crypto::init",
      "读取或生成本地主密钥（lck.bin，32 字节，权限 0600）。失败只打印警告——这种情况下会话将以明文存储。"],
  ];

  function startup() {
    var fig = F.pipeline(C.$("#bootFig"), {
      stages: BOOT.map(function (stage) {
        return { id: stage[0], title: stage[1], sub: stage[2], tiny: stage[3] };
      }),
      label: "应用启动的八个阶段",
      onPick: function (id, index) {
        showBoot(id);
        fig.set(index);
      },
    });
    function showBoot(id) {
      var stage = BOOT.filter(function (item) {
        return item[0] === id;
      })[0];
      var panel = C.$("#bootDetail");
      panel.innerHTML =
        "<strong class='title'>" + stage[1] + " · <code>" + stage[4] + "</code></strong>" +
        "<p>" + stage[5] + "</p>";
    }
    showBoot("secure");
    fig.set(0);

    var token = C.$("#hsToken");
    var challenge = C.$("#hsChallenge");
    var out = C.$("#hsOut");
    var note = C.$("#hsNote");
    var last = "";
    function run() {
      var material = token.value + ":" + challenge.value;
      if (!(window.crypto && window.crypto.subtle)) {
        out.textContent = "当前环境不提供 Web Crypto。请通过 http://localhost 或 https 打开本页后再试。";
        return;
      }
      window.crypto.subtle
        .digest("SHA-256", new TextEncoder().encode(material))
        .then(function (buffer) {
          var hex = Array.prototype.map
            .call(new Uint8Array(buffer), function (byte) {
              return byte.toString(16).padStart(2, "0");
            })
            .join("");
          out.textContent =
            "输入   sha256( 令牌 + \":\" + 挑战 )\n" +
            "       " + material + "\n" +
            "证明   " + hex + "\n" +
            "       " + buffer.byteLength + " 字节，写成 " + hex.length + " 个十六进制字符";
          note.textContent = last
            ? hex === last
              ? "输入没有变化，证明也相同。"
              : "只改了一点输入，证明已经完全不同。端口上的进程必须真的知道令牌，才算得出桌面壳期待的那个值。"
            : "这就是网关在 /health?challenge=… 的响应里放回的 proof 字段。桌面壳用同样的式子算一遍，两者相等才继续启动。";
          last = hex;
        })
        .catch(function () {
          out.textContent = "计算失败：当前环境不支持 SHA-256 摘要。";
        });
    }
    C.$("#hsRun").addEventListener("click", run);
    C.$("#hsTamper").addEventListener("click", function () {
      var value = token.value;
      var tail = value.charAt(value.length - 1);
      token.value = value.slice(0, -1) + (tail === "f" ? "0" : "f");
      run();
    });
  }

  /* ---------- 提示词装配 ---------- */
  var CORE = {
    agent: ["system_invariants", "agent_core", "memory", "truth_core", "answer_core"],
    plan: [
      "system_invariants", "memory", "plan", "tool_batching", "truth_core",
      "truth_sources", "no_flattery", "answer_core", "answer_professional",
    ],
    chat: ["system_invariants", "chat", "truth_core", "truth_sources", "no_flattery", "answer_core", "voice"],
  };
  var HEAD = [
    { flag: "flagEngineering", id: "engineering", modes: ["agent"], rule: "flags: engineering" },
    { flag: "flagDebug", id: "debugging", modes: ["agent"], rule: "flags: debug" },
    { flag: "flagResearch", id: "research", modes: ["agent"], rule: "flags: research" },
    { flag: "flagDesign", id: "design", modes: ["agent", "plan"], rule: "modes: agent, plan + flags: design" },
  ];
  var MODE_TEXT = {
    agent: "Agent 是默认模式：core 的五个模块常驻，再按语义标志追加 head 模块。没有声明 modes 的模块只在 Agent 模式进入 head。",
    plan: "Plan 模式使用自己的 9 个核心模块，强调规划、真相来源与专业表达。没有声明 modes 的条件模块不会进入；design 对 agent 和 plan 都开放。",
    chat: "Chat 模式最精简：不触发 tail 指南，也不自动注入知识库，没有任何 head 条件模块。",
  };

  function assemblyLab() {
    var mode = "agent";
    function render() {
      var stack = C.$("#moduleStack");
      var rows = CORE[mode].map(function (name) {
        return { name: name, tag: "模式核心", cls: "" };
      });
      HEAD.forEach(function (item) {
        var checked = C.$("#" + item.flag).checked;
        var allowed = checked && item.modes.indexOf(mode) >= 0;
        rows.push({
          name: item.id,
          tag: allowed ? "head · " + item.rule : checked ? "未进入：该模块不对 " + mode + " 开放" : "未勾选",
          cls: allowed ? "extra" : "off",
        });
      });
      stack.innerHTML = rows
        .map(function (row) {
          return '<div class="module ' + row.cls + '">' + row.name + ".txt<span>" + row.tag + "</span></div>";
        })
        .join("");
      var count = rows.filter(function (row) {
        return row.cls !== "off";
      }).length;
      C.$("#moduleCount").textContent = count + " 个进入提示词";
      C.$("#modeExplanation").textContent = MODE_TEXT[mode];
      C.$$("[data-mode]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.getAttribute("data-mode") === mode));
      });
    }
    C.$$("[data-mode]").forEach(function (button) {
      button.addEventListener("click", function () {
        mode = button.getAttribute("data-mode");
        render();
      });
    });
    HEAD.forEach(function (item) {
      C.$("#" + item.flag).addEventListener("change", render);
    });
    render();
  }

  /* ---------- UTF-8 分块 ---------- */
  function streamLab() {
    function render() {
      var size = Number(C.$("#chunkSize").value);
      var sentence = "先读源码，再下结论。工具定义存在，不等于真实执行已经发生。";
      var bytes = new TextEncoder().encode(sentence);
      var streaming = new TextDecoder("utf-8");
      var naive = "";
      var careful = "";
      var blocks = [];
      for (var offset = 0; offset < bytes.length; offset += size) {
        var chunk = bytes.slice(offset, offset + size);
        naive += new TextDecoder("utf-8").decode(chunk);
        careful += streaming.decode(chunk, { stream: true });
        blocks.push(
          String(blocks.length + 1).padStart(2, "0") + "  " +
          Array.prototype.map.call(chunk, function (byte) {
            return byte.toString(16).padStart(2, "0");
          }).join(" ")
        );
      }
      careful += streaming.decode();
      C.$("#chunkSizeLabel").textContent = size + " bytes";
      C.$("#bytePreview").textContent = blocks.join("\n");
      C.$("#badDecode").textContent = naive;
      C.$("#goodDecode").textContent = careful;
      var broken = (naive.match(/\uFFFD/g) || []).length;
      C.$("#decodeNote").textContent =
        "这句话实际编码为 " + bytes.length + " 字节，被切成 " + blocks.length +
        " 块；逐块独立解码产生了 " + broken + " 个替换字符。" +
        (broken
          ? "流式解码器保留了跨块状态，所以能还原原文。"
          : "这个块大小恰好没有切到字符中间，拖动滑块到别的值再看看。");
    }
    C.$("#chunkSize").addEventListener("input", render);
    render();
  }

  /* ---------- Token 与缓存 ---------- */
  var cacheAt = "tail";
  function budgetLab() {
    function render() {
      var count = Number(C.$("#toolCount").value);
      var history = Number(C.$("#historyTokens").value);
      var fixed = 14000;
      var tools = count * 340;
      var latest = 6000;
      var total = fixed + tools + history + latest;
      C.$("#toolCountLabel").textContent = count + " 个";
      C.$("#historyLabel").textContent = C.fmt(history);
      C.$("#totalTokens").textContent = C.fmt(total);
      [["segFixed", fixed], ["segTools", tools], ["segHistory", history], ["segLatest", latest]].forEach(function (pair) {
        var bar = C.$("#" + pair[0]);
        bar.style.width = total ? (pair[1] / total) * 100 + "%" : "0";
        bar.style.display = pair[1] ? "block" : "none";
      });
      var state = C.$("#budgetState");
      if (total > 225000) {
        state.className = "state-box error";
        state.textContent = "超过 225,000：在这个教学模型里，历史已被折到只剩最近几条，仍然越过硬线。真实网关会拒绝转发这类请求（413），而不是硬发给模型。";
      } else if (total > 150000) {
        state.className = "state-box warn";
        state.textContent = "高于 150,000 的默认预算，但还没有越过硬线。真实网关会按“保留最近 8、4、2 条”的顺序尝试折叠更早的消息。";
      } else {
        state.className = "state-box";
        state.textContent = "低于 150,000 的默认预算。预算通过与否，和模型能不能把任务做对，是两个不同的问题。";
      }
      C.$("#cacheSame").style.width = cacheAt === "tail" ? "83%" : "12%";
      C.$("#cacheExplanation").textContent =
        cacheAt === "tail"
          ? "知识靠近最新输入时，前面的 system 和既有历史保持不变，可以继续作为相同前缀。绿色只表示结构，不是测得的命中率。"
          : "知识写进 system 时，差异在很靠前的位置出现；后面的历史即使一字不差，也不再属于原来的相同前缀。实际规则由模型服务商决定。";
      C.$$("[data-cache]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.getAttribute("data-cache") === cacheAt));
      });
    }
    ["toolCount", "historyTokens"].forEach(function (id) {
      C.$("#" + id).addEventListener("input", render);
    });
    C.$$("[data-cache]").forEach(function (button) {
      button.addEventListener("click", function () {
        cacheAt = button.getAttribute("data-cache");
        render();
      });
    });
    render();
  }

  /* ---------- 真实环境实验 ---------- */
  var REAL_LAB = {
    intro: "下面五条命令全部只读，不会修改任何文件。在仓库根目录执行，再和提交 1dcc582 时的输出对一对。",
    steps: [
      { title: "确认当前提交", cmd: "git rev-parse --short HEAD", expect: "1dcc582" },
      {
        title: "看看 product 下有哪些部件",
        cmd: "ls product",
        expect: "README.md\napp\ndocker\nide\nlocal_brain_gateway\nlogo\nopenlumind_browser\nrecon\nreference\nrelease\nruntime\nscripts\nserver",
      },
      {
        title: "数一数三个核心文件的行数",
        cmd: "wc -l product/app/src-tauri/src/lib.rs product/local_brain_gateway/gateway.py product/local_brain_gateway/brain.py",
        expect: "     858 product/app/src-tauri/src/lib.rs\n     952 product/local_brain_gateway/gateway.py\n    1283 product/local_brain_gateway/brain.py\n    3093 total",
        note: "如果你本地有未提交的改动，行数会与这里不同；想看提交当时的数字，可以把命令写在 git show 1dcc582:<路径> 的输出上。",
      },
      {
        title: "数一数 v3 工具表有多少条",
        cmd: "python3 -c \"import json; print(len(json.load(open('product/server/prompts/tools.json'))))\"",
        expect: "144",
        note: "观察点：这个数字和网关 /health 返回的 tools 字段应该是同一个来源。",
      },
      {
        title: "数一数随包技能",
        cmd: "find product/local_brain_gateway/bundled_skills -maxdepth 2 -name SKILL.md | wc -l",
        expect: "      89",
        note: "观察点：该目录的 README 仍写着 71，已经过时。以目录里的实际内容为准。",
      },
    ],
    safety: "这些命令只是读取。不要在本课程练习里运行 install_app.sh 的 install、rollback 等会改动已安装应用的子命令。",
  };

  /* ---------- 测验与诊断 ---------- */
  var QUIZ = [
    {
      q: "模型返回 read_file 的工具调用之后，谁负责实际读取文件？",
      options: [
        "模型服务直接读取用户磁盘",
        "客户端调度工具，通过相应的本机能力完成执行",
        "网关注入了工具 schema，文件就已经被读取",
      ],
      answer: 1,
      why: "模型返回的只是结构化的执行请求。客户端把请求接到本机实现上，执行结果再回到对话。schema 本身不会读取磁盘。",
    },
    {
      q: "每轮都变化的检索知识被放进 system，可能带来什么影响？",
      options: [
        "模型一定回答得更准，缓存命中率也一定更高",
        "只影响输出 Token，与输入缓存无关",
        "靠前的位置先出现差异，后面的历史可能失去前缀复用的机会",
      ],
      answer: 2,
      why: "前缀复用要求前面的内容保持一致。动态知识写在 system 里，差异出现得很早；挪到最新输入附近，前面的稳定结构才保得住。",
    },
    {
      q: "主窗口为什么要在网关握手通过之后才创建？",
      options: [
        "为了加快启动速度",
        "窗口若先建好，启动脚本会在端口身份验证之前把本地令牌发出去",
        "因为 WebView 必须等 Python 进程结束才能启动",
      ],
      answer: 1,
      why: "lib.rs 的注释写得很直白：默认窗口若先建好，bootstrap 会在端口身份验证前发送本地令牌。顺序在这里就是安全边界。",
    },
    {
      q: "要维护当前正式界面的一处接线，首先应该看哪里？",
      options: [
        "固定快照的维护模块、锚点补丁和 prepare_dist 发布链",
        "只改旧的 product/app/src/main.js，正式窗口就会跟着变化",
        "把极简的 source-release 换上，当作等价的完整 IDE",
      ],
      answer: 0,
      why: "正式界面由固定快照加维护模块生成。旧的 src 和极简候选都不是当前发布前端的构建输入。",
    },
  ];

  var DIAGNOSE = {
    symptom: "在设置里保存一个自定义模型，界面提示保存失败，网关返回 400。",
    intro: "下面是那次保存时网关返回的响应体。请找出根因。",
    evidence:
      "POST http://127.0.0.1:8787/api/custom-models        →  400\n" +
      '{ "ok": false,\n' +
      '  "error": "请填写真实云端模型地址，不能使用本机网关地址" }',
    question: "哪一项才是根因？",
    choices: [
      {
        label: "网关进程没有启动，所以请求连不上。",
        ok: false,
        why: "网关启动失败时，应用会弹出“OpenLumind 本地大脑启动失败”然后退出，不会返回带业务文案的 400。",
      },
      {
        label: "模型的“对接地址”填成了本机网关自己的地址（127.0.0.1:8787）。",
        ok: true,
        why: "托管模式下，模型条目的 baseUrl 恒为网关地址，真正的上游在 upstreamBase。上游为空、或者仍然是网关自己，就会形成自转发——models.py:203 直接拒绝。",
      },
      {
        label: "模型名字太长，注册表写不进去。",
        ok: false,
        why: "注册表对名字没有长度校验，写入用的是临时文件加原子替换。这条错误文案与名字无关。",
      },
      {
        label: "需要重新安装应用。",
        ok: false,
        why: "这是配置被业务规则拒绝，不是安装损坏。重装之后填同样的地址，结果一样。",
      },
    ],
    resolved: "修正方法：把对接地址改成模型服务商的真实地址，再保存一次。",
  };

  /* ---------- 两段真实代码 ---------- */
  var STREAM_NOTES = {
    file: "product/local_brain_gateway/gateway.py",
    ref: "chat() → gen() · 提交 1dcc582 的 516–532 行",
    lang: "py",
    lines: [
      [516, "    async def gen():"],
      [517, "        try:"],
      [518, "            if wire == P.OPENAI:"],
      [519, "                async for chunk in r.aiter_raw(): yield chunk"],
      [520, "                return"],
      [521, "            decoder = P.for_wire(wire)"],
      [522, '            buf = b""'],
      [523, "            async for chunk in r.aiter_raw():"],
      [524, "                buf += chunk"],
      [525, "                while True:"],
      [526, "                    cut = None"],
      [527, '                    i = buf.find(b"\\n\\n")'],
      [528, '                    j = buf.find(b"\\r\\n\\r\\n")'],
      [529, "                    for pos, ln in ((i, 2), (j, 4)):"],
      [530, "                        if pos is not None and pos >= 0 and (cut is None or pos < cut[0]):"],
      [531, "                            cut = (pos, ln)"],
      [532, "                    if cut is None: break"],
    ],
    notes: [
      { line: 518, text: "OpenAI 线路：上游的原始字节直接透传，不重新分块，usage 也随之原样到达客户端。" },
      { line: 521, text: "Anthropic 与 xAI Responses 线路：要把上游事件翻译成 OpenAI 形态的 chunk，所以必须先切出完整事件。" },
      { line: 523, text: "缓冲区跨块累积。一个 SSE 事件可能被拆在两个网络块里。" },
      { line: 529, text: "以空行为界切出完整事件（\\n\\n 或 \\r\\n\\r\\n），再逐行解析 data: 行。" },
    ],
  };

  var AUTH_NOTES = {
    file: "product/local_brain_gateway/runtime.py",
    ref: "RuntimeAuth.__call__ · 提交 1dcc582 的 26–52 行",
    lang: "py",
    start: 26,
    code: [
      "class RuntimeAuth:",
      '    """在 MSE 解封后检查凭据；OPTIONS 只用于预检，不能调用业务路由。"""',
      "",
      "    def __init__(self, app):",
      "        self.app = app",
      "",
      "    async def __call__(self, scope, receive, send):",
      '        if not MANAGED or scope["type"] != "http":',
      "            return await self.app(scope, receive, send)",
      '        headers = dict(scope.get("headers", []))',
      '        path = scope.get("path", "")',
      '        method = scope.get("method", "GET")',
      '        if method == "OPTIONS" or (method in ("GET", "HEAD") and path in ("/health", "/api/crypto/pubkey")):',
      "            return await self.app(scope, receive, send)",
      '        supplied = headers.get(b"x-openlumind-token", b"").decode("utf-8", "replace")',
      '        bearer = headers.get(b"authorization", b"").decode("utf-8", "replace")',
      '        if not supplied and bearer.startswith("Bearer "):',
      "            supplied = bearer[7:]",
      "        if TOKEN and hmac.compare_digest(supplied, TOKEN):",
      "            return await self.app(scope, receive, send)",
      '        body = json.dumps({"error": "local_runtime_unauthorized"}).encode()',
      '        origin = headers.get(b"origin", b"").decode("latin-1")',
      '        out_headers = [(b"content-type", b"application/json"), (b"vary", b"origin")]',
      '        if origin and re.fullmatch(r"tauri://localhost|https?://(tauri\\.localhost|localhost|127\\.0\\.0\\.1|\\[::1\\])(:\\d+)?", origin):',
      '            out_headers.append((b"access-control-allow-origin", origin.encode("latin-1")))',
      '        await send({"type": "http.response.start", "status": 401, "headers": out_headers})',
      '        await send({"type": "http.response.body", "body": body})',
    ].join("\n"),
    notes: [
      { line: 33, text: "非托管模式或非 HTTP 请求直接放行：这道门只在桌面壳托管的运行方式下生效。" },
      { line: 38, text: "预检请求和两个只读探测端点不需要令牌。窗口还没拿到令牌时，也要能探活。" },
      { line: 40, text: "令牌可以放在 x-openlumind-token，也可以用标准的 Bearer 形式。" },
      { line: 44, text: "常量时间比较，避免比较耗时泄漏已匹配的前缀长度。" },
      { line: 46, text: "失败时返回 401 和固定的错误码。客户端据此判断是本地网关未授权，而不是网络故障。" },
    ],
  };
})();
