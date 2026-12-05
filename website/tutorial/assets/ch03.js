/* 第 03 章 · 从零实现模型网关
   行号与代码片段以提交 1dcc582 为准；标注“实际输出”的内容来自同日对源码网关的实测。 */
(function () {
  "use strict";
  var C = window.OLCourse;
  var F = window.OLFig;
  C.ready(init);

  function init() {
    stackFigure();
    gateLab();
    pipeline();
    C.codeNotes(C.$("#codeRoute"), ROUTE_NOTES);
    routeLab();
    sseSequence();
    sseLab();
    protoWorkbench();
    C.codeNotes(C.$("#codeSeal"), SEAL_NOTES);
    C.labReal(C.$("#realLab3"), REAL_LAB);
    C.quiz(C.$("#quiz3"), QUIZ);
    C.diagnose(C.$("#diag3"), DIAGNOSE);
  }

  function J(value) {
    return JSON.stringify(value, null, 2);
  }
  function logLines(target, rows) {
    target.innerHTML = rows
      .map(function (row) {
        return row ? '<span class="' + (row[0] || "") + '">' + C.escape(row[1]) + "</span>" : " ";
      })
      .join("\n");
  }

  /* ---------- 图 3-1：中间件栈 ---------- */
  var STACK = [
    ["mse", "_MSEMiddleware", "只在带 x-mse-sid 时工作", "加密封装层。请求带 <code>x-mse-sid</code> 时先解封再重建请求头；非 SSE 的成功响应会被封装，SSE 响应逐事件封帧。状态码 ≥ 400 的响应<strong>不封装</strong>，正文超过 32 MiB 直接 413。"],
    ["auth", "RuntimeAuth", "运行时令牌", "托管模式下检查 <code>x-openlumind-token</code>（或 Bearer）。OPTIONS 与两个只读探测端点免令牌；其余令牌不符一律 401。"],
    ["capture", "_CaptureMiddleware", "抓包，默认关闭", "只有设置了 <code>OPENLUMIND_CAPTURE</code> 指向的文件才启用。写入前把 authorization、cookie、BYO 密钥等请求头记成 <code>&lt;redacted&gt;</code>，以 0600 追加 JSONL。"],
    ["cors", "CORSMiddleware", "只认本机来源", "允许的来源只有 tauri 协议与 localhost / 127.0.0.1 这几个本机地址。它必须在 MSE 之内，因为 MSE 要先读到原始请求体。"],
    ["routes", "路由表", "12 条网关路由 + /api/*", "网关自己注册了 12 条路由；<code>/api/*</code> 的其余部分由 <code>local_api.install</code> 最后挂载，所以前面注册的优先，剩下的落到兜底的 404。"],
  ];

  function stackFigure() {
    var fig = F.pipeline(C.$("#stackFig"), {
      w: 1040,
      stages: STACK.map(function (stage) {
        return { id: stage[0], title: stage[1], sub: stage[2] };
      }),
      label: "中间件栈，从外到内",
      dim: false,
      onPick: function (id, index) {
        var stage = STACK[index];
        C.$("#stackDetail").innerHTML =
          "<strong class='title'>" + stage[1] + " · " + stage[2] + "</strong><p>" + stage[3] + "</p>";
        fig.set(index);
      },
    });
    C.$("#stackDetail").innerHTML =
      "<strong class='title'>" + STACK[0][1] + " · " + STACK[0][2] + "</strong><p>" + STACK[0][3] + "</p>";
    fig.set(0);
  }

  /* ---------- 实验 1：请求闯关 ---------- */
  var TOKEN = "demo-runtime-token-0123456789abcdef";

  function gateLab() {
    var managed = true;
    function render() {
      var method = C.$("#gateMethod").value;
      var path = C.$("#gatePath").value.trim();
      var token = C.$("#gateToken").value.trim();
      var bearer = C.$("#gateBearer").value.trim();
      var rows = [["dim", "[MSE]         没有 x-mse-sid，原样放行"]];
      var stopped = false;
      if (!managed) {
        rows.push(["ok", "[RuntimeAuth] 非托管模式，这道门不生效"]);
      } else if (method === "OPTIONS") {
        rows.push(["ok", "[RuntimeAuth] OPTIONS 预检，放行"]);
      } else if ((method === "GET" || method === "HEAD") && (path === "/health" || path === "/api/crypto/pubkey")) {
        rows.push(["ok", "[RuntimeAuth] 免令牌的只读端点，放行"]);
      } else {
        var supplied = token;
        if (!supplied && bearer.indexOf("Bearer ") === 0) supplied = bearer.slice(7);
        if (TOKEN && supplied === TOKEN) {
          rows.push(["ok", "[RuntimeAuth] 令牌匹配（常量时间比较），放行"]);
        } else {
          rows.push(["err", "[RuntimeAuth] → 401 " + JSON.stringify({ error: "local_runtime_unauthorized" })]);
          stopped = true;
        }
      }
      if (!stopped) {
        rows.push(["dim", "[Capture]     未设置 OPENLUMIND_CAPTURE，关闭"]);
        if (path === "/health") {
          rows.push(["ok", "[路由] GET /health → 200，返回身份信息" + (managed ? "；带 challenge 时附 proof" : "")]);
        } else if (method === "POST" && path === "/v1/chat/completions") {
          rows.push(["ok", "[路由] POST /v1/chat/completions → chat()"]);
        } else if (path.indexOf("/api/") === 0) {
          rows.push(["warnl", "[local_api] → 404 " + JSON.stringify({ ok: false, local: true, unhandled: true, path: path.slice(5) })]);
        } else {
          rows.push(["warnl", "[路由] → 404，没有这个路径"]);
        }
      }
      logLines(C.$("#gateLog"), rows);
      C.$$("[data-gate-mode]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.getAttribute("data-gate-mode") === (managed ? "managed" : "external")));
      });
    }
    ["gateMethod", "gatePath", "gateToken", "gateBearer"].forEach(function (id) {
      C.$("#" + id).addEventListener("input", render);
      C.$("#" + id).addEventListener("change", render);
    });
    C.$$("[data-gate-mode]").forEach(function (button) {
      button.addEventListener("click", function () {
        managed = button.getAttribute("data-gate-mode") === "managed";
        render();
      });
    });
    render();
  }

  /* ---------- 实验 2：chat() 流水线 ---------- */
  var NOTICE = "\n…（原 92000 字符，已按上下文预算截断；需要时重新读取或重新执行）";

  var PIPE = [
    {
      short: "读请求体",
      title: "先确认它是一个 JSON 对象",
      text: "_read_json_object 等待并解析请求体。解析失败是 400，顶层不是对象也是 400。这类错误由网关自己定义，不会交给上游。",
      fact: "网关自己的错误统一是 FastAPI 的 {\"detail\": …} 形态；上游的错误才保留上游的原样。",
      lang: "http",
      data:
        "POST /v1/chat/completions HTTP/1.1\n" +
        "content-type: application/json\n" +
        "x-openlumind-token: demo-runtime-token-…\n" +
        "x-ide-mode: agent\n" +
        "x-ide-tools: read_file,web_search\n" +
        "\n" +
        '{\n  "model": "custom:demo",\n  "messages": [{"role": "user", "content": "读一下 README"}],\n  "stream": true\n}',
      nodes: ["read"],
      edges: [],
      source: "product/local_brain_gateway/gateway.py\n  _read_json_object()  448\n  chat()  458",
    },
    {
      short: "装配上下文",
      title: "brain.prepare 整理模型可见的一切",
      text: "系统提示词、条件模块、知识块、工具定义都在这一步就位。带 x-ide-* 请求头的请求被视为已装配，不会重复注入。",
      fact: "网关到这一步还不知道请求要去哪个上游。装配只看模式、语义标志和工具列表。",
      lang: "json",
      data: {
        model: "custom:demo",
        messages: [
          { role: "system", content: "【指令层级】冲突时按这条排序……（系统提示词）" },
          { role: "user", content: "--- 平台知识库·……（BM25 命中时插在最新用户消息之前）" },
          { role: "user", content: "读一下 README" },
        ],
        tools: [{ type: "function", function: { name: "read_file", description: "Read a file's contents…" } }],
        stream: true,
      },
      nodes: ["prepare"],
      edges: [0],
      source: "product/local_brain_gateway/brain.py\n  prepare()  950",
    },
    {
      short: "执行预算",
      title: "超预算就折叠，折不动就拒绝",
      text: "enforce_context_budget 先估算总量；超了就按“保留最近 8、4、2 条”的顺序折叠更早的消息。折完仍超过 1.5 倍预算，抛出 ValueError。",
      fact: "注释写得很直白：预算是拒绝理由，不是 500。用户需要看到“哪一段太大”。",
      lang: "json",
      data: {
        model: "custom:demo",
        messages: [
          { role: "user", content: "（一份很长的日志，只保留前 1500 字符）" + NOTICE },
          { role: "system", content: "【指令层级】……" },
          { role: "user", content: "读一下 README" },
        ],
        "预算判定": "默认 150000 tok；本次估算 148,220 tok，放行",
        stream: true,
      },
      nodes: ["budget"],
      edges: [1],
      source: "product/local_brain_gateway/gateway.py\n  chat()  462–465  ValueError → HTTP 413\n\nproduct/local_brain_gateway/brain.py\n  enforce_context_budget()  1194",
    },
    {
      short: "选模型名",
      title: "决定“用户要的是哪个模型”",
      text: "优先级是：请求头 x-ide-byo-model，其次请求体里的 model，最后是环境变量 UPSTREAM_MODEL。非托管模式下，custom: 开头的名字会先换成当前激活模型的名字。",
      fact: "这里的名字是“显示名”或条目 id，不一定是上游真正的模型名。",
      lang: "json",
      data: {
        "x-ide-byo-model": "（未带）",
        "body.model": "custom:demo",
        UPSTREAM_MODEL: "（兜底）",
        requested: "custom:demo",
      },
      nodes: ["route"],
      edges: [2],
      source: "product/local_brain_gateway/gateway.py\n  chat()  466–468",
    },
    {
      short: "解析路由",
      title: "_resolve_route 给出四元组",
      text: "它返回线路协议、上游地址、密钥和真正的模型名。随后 body.model 被改写成上游模型名——显示名留在界面，上游只认它自己的名字。",
      fact: "找不到模型、名称重复、缺对接地址都是 400；读不到密钥是 503。",
      lang: "json",
      data: {
        requested: "custom:demo",
        route: { wire: "openai", base: "https://api.example.com/v1", key: "（由凭据引用解析，不回显）", upstream_model: "real-model-name" },
        "body.model": "real-model-name",
      },
      nodes: ["route"],
      edges: [2],
      source: "product/local_brain_gateway/gateway.py\n  _resolve_route()  83–131\n  chat()  469–470",
    },
    {
      short: "协议转换",
      title: "不是 OpenAI 线路，就先翻译请求",
      text: "注册表条目如果是 Anthropic 或 Responses 线路，请求在这里被翻译成对应形态；OpenAI 线路直接跳过这一步。",
      fact: "响应那一侧还有一次反向翻译：上游事件会被解码回 OpenAI 形态的增量。",
      lang: "json",
      data: {
        wire: "openai",
        translate_request: "跳过（仅 anthropic / xai_responses 线路需要）",
        "若是 anthropic 线路": '{ system: "……", messages: […], tools: [{ name, description, input_schema }], max_tokens: … }',
      },
      nodes: ["translate"],
      edges: [3],
      source: "product/recon/protocol/protocol_wire.py\n  translate_request()\n\nproduct/local_brain_gateway/gateway.py\n  chat()  475",
    },
    {
      short: "密钥检查",
      title: "空密钥要说人话",
      text: "没有密钥时直接 400，并点名是哪个模型。源码注释解释了原因：让 HTTP 客户端去拼一个空的 Bearer 头，会抛出一个与问题毫无关系的异常，最后变成一句 500。",
      fact: "错误信息里永远不包含密钥本身。",
      lang: "json",
      data: { key: "sk-…（占位）", "Authorization": "Bearer sk-…（占位）", "若为空": '400 {"detail": "模型「custom:demo」没有可用的密钥：先在「模型」里给它填一个 API Key"}' },
      nodes: ["authz"],
      edges: [4],
      source: "product/local_brain_gateway/gateway.py\n  chat()  479–486",
    },
    {
      short: "发往上游",
      title: "带上超时配置发出请求",
      text: "连接 15 秒、读无上限、写 30 秒、连接池 10 秒。trust_env 由 GATEWAY_TRUST_ENV 控制：源码网关默认忽略环境里的代理设置。",
      fact: "对话请求不重试。连接失败统一映射为 502。",
      lang: "http",
      data:
        "POST https://api.example.com/v1/chat/completions HTTP/1.1\n" +
        "content-type: application/json\n" +
        "authorization: Bearer sk-…（占位）\n" +
        "\n" +
        '{ "model": "real-model-name", "messages": […], "tools": […], "stream": true }',
      nodes: ["send"],
      edges: [5],
      source: "product/local_brain_gateway/gateway.py\n  _UPSTREAM_TIMEOUT  48\n  chat()  488–505",
    },
    {
      short: "流式转发",
      title: "gen() 一边收、一边发",
      text: "上游状态码 ≥ 400 时原样透传；否则返回 StreamingResponse。OpenAI 线路逐块原样 yield，其他线路先切事件、再解码。finally 里关闭上游响应和客户端。",
      fact: "客户端断开时，正是这个 finally 负责把上游连接一并关掉。",
      lang: "http",
      data:
        "HTTP/1.1 200 OK\n" +
        "content-type: text/event-stream\n" +
        "\n" +
        'data: {"choices":[{"index":0,"delta":{"content":"这个项目"}}]}\n' +
        "\n" +
        'data: {"choices":[{"index":0,"delta":{"content":"由三部分组成……"}}]}\n' +
        "\n" +
        "data: [DONE]\n" +
        "\n" +
        "（若上游连不上：502 {\"detail\": \"模型服务连接失败，请检查 API 地址和网络\"}）",
      nodes: ["relay"],
      edges: [6],
      source: "product/local_brain_gateway/gateway.py\n  chat() → gen()  516–561\n  StreamingResponse  562",
    },
  ];

  function pipeline() {
    var fig = F.flow(C.$("#pipeFig"), {
      w: 1040,
      h: 330,
      dim: false,
      label: "chat() 的八个步骤",
      nodes: [
        { id: "read", x: 26, y: 34, w: 222, h: 74, title: "读请求体", sub: "_read_json_object" },
        { id: "prepare", x: 281, y: 34, w: 222, h: 74, title: "装配上下文", sub: "brain.prepare" },
        { id: "budget", x: 536, y: 34, w: 222, h: 74, title: "执行预算", sub: "enforce_context_budget" },
        { id: "route", x: 791, y: 34, w: 222, h: 74, title: "选模型 · 解析路由", sub: "_resolve_route" },
        { id: "translate", x: 791, y: 196, w: 222, h: 74, title: "协议转换", sub: "translate_request" },
        { id: "authz", x: 536, y: 196, w: 222, h: 74, title: "密钥检查", sub: "key 为空 → 400" },
        { id: "send", x: 281, y: 196, w: 222, h: 74, title: "发往上游", sub: "httpx · 超时配置" },
        { id: "relay", x: 26, y: 196, w: 222, h: 74, title: "流式转发", sub: "gen() → StreamingResponse" },
      ],
      edges: [
        { from: "read", to: "prepare" },
        { from: "prepare", to: "budget" },
        { from: "budget", to: "route" },
        { from: "route", to: "translate" },
        { from: "translate", to: "authz" },
        { from: "authz", to: "send" },
        { from: "send", to: "relay" },
      ],
      captions: [
        { x: 137, y: 130, text: "非法 JSON → 400", anchor: "middle", cls: "dg-sub" },
        { x: 647, y: 130, text: "折后仍超预算 → 413", anchor: "middle", cls: "dg-sub" },
        { x: 902, y: 130, text: "找不到模型 → 400", anchor: "middle", cls: "dg-sub" },
        { x: 647, y: 296, text: "没有密钥 → 400 · 读不到密钥 → 503", anchor: "middle", cls: "dg-sub" },
        { x: 137, y: 296, text: "连不上上游 → 502", anchor: "middle", cls: "dg-sub" },
      ],
    });
    var stepper = C.stepper(C.$("#pipeStepper"), {
      steps: PIPE,
      tabs: { data: "这一步的数据", source: "实现入口" },
      onStep: function (index, step) {
        fig.set(step.nodes, step.edges);
        if (step.edges.length && !C.reduced) fig.pulse(step.edges[0]);
      },
    });
    ["read", "prepare", "budget", "route", "translate", "authz", "send", "relay"].forEach(function (id) {
      var index = PIPE.findIndex(function (step) {
        return step.nodes.indexOf(id) >= 0;
      });
      var node = fig.node(id);
      function pick() {
        stepper.go(index);
      }
      node.addEventListener("click", pick);
      node.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") pick();
      });
    });
    C.predict(C.$("#predictPipe"), {
      q: "先猜一猜：网关是在装配提示词之前，还是之后才知道请求要去哪个上游？",
      options: [
        { label: "之前。先选好模型，再按模型装配", ok: false, why: "chat() 先调用 brain.prepare 和预算检查，之后才解析模型名和路由。装配只看模式、语义标志和工具列表。" },
        { label: "之后。先装配和检查预算，再解析路由", ok: true, why: "顺序是 读请求体 → 装配 → 预算 → 选模型名 → _resolve_route。所以一个超预算的请求还没碰到路由就会被 413 拒绝。" },
        { label: "两者同时进行", ok: false, why: "这些步骤在同一条同步调用链上依次执行，没有并发。" },
      ],
    });
  }

  /* ---------- _resolve_route 原文 ---------- */
  var ROUTE_NOTES = {
    file: "product/local_brain_gateway/gateway.py",
    ref: "_resolve_route() · 提交 1dcc582 的 83–131 行",
    lang: "py",
    lines: [
      [83, "def _resolve_route(model_name, headers):"],
      [84, '    """Full upstream route for one request: (wire, base, key).'],
      [85, ""],
      [86, "    Priority: client BYO headers (https relays via gateway relay) > registry"],
      [87, "    entry matching the displayed model name > registry active entry > env."],
      [88, "    Returns (wire, base, key, upstream_model): display name and upstream model"],
      [89, "    identity are separate — one relay may serve the same model over two wires"],
      [90, '    (openai + anthropic entries must coexist), and relays rename models.'],
      [91, '    """'],
      [92, '    if headers.get("x-ide-byo-base"):'],
      [93, "        # 设置页往里填地址时会先「测试调用」，这时模型还没落进注册表；界面带的"],
      [94, "        # 就是刚填的地址与密钥，网关得能直接用。地址填成网关自己则跳过（自转发）。"],
      [95, '        base = headers["x-ide-byo-base"].rstrip("/")'],
      [96, '        if base.endswith("/models"):'],
      [97, '            base = base[: -len("/models")]'],
      [98, "        if base and not model_registry.is_gateway_url(base):"],
      [99, '            key = _probe_key(base, headers.get("x-ide-byo-key") or "")'],
      [100, "            if key:"],
      [101, '                proto = headers.get("x-ide-byo-proto") or "openai"'],
      [102, "                return (P.wire_of(proto), base, key,"],
      [103, '                        headers.get("x-ide-byo-model") or model_name)'],
      [104, "    if runtime.MANAGED:"],
      [105, '        selector = str(headers.get("x-openlumind-model-id") or model_name)'],
      [106, '        items = model_registry.list_models()["items"]'],
      [107, '        matches = [item for item in items if item.get("id") == selector] if selector.startswith("custom:") else [item for item in items if item.get("name") == selector]'],
      [108, "        if not selector and not items:"],
      [109, '            raise HTTPException(400, "尚未配置云端模型，请在设置中添加模型 API")'],
      [110, "        if len(matches) != 1:"],
      [111, '            raise HTTPException(400, "模型配置不存在或名称重复，请重新选择模型")'],
      [112, "        entry = matches[0]"],
      [113, "    else:"],
      [114, "        entry = model_registry.find_by_name(model_name) or model_registry.active_model()"],
      [115, '    if runtime.MANAGED and not entry.get("upstreamBase"):'],
      [116, '        raise HTTPException(400, "尚未配置云端模型，请在设置中添加模型 API")'],
      [117, '    wire = P.wire_of(entry.get("protocol") or "openai")'],
      [118, '    upstream_model = entry.get("upstreamModel") or entry.get("name") or model_name'],
      [119, '    base = (entry.get("upstreamBase") or UPSTREAM_BASE).rstrip("/")'],
      [120, "    # A UI-added entry whose \"对接地址\" is the gateway itself must never become"],
      [121, "    # its own upstream — that is an infinite self-forward (gateway→gateway→…)"],
      [122, "    # and would also hijack every gateway-native seed entry. Env fallback covers"],
      [123, "    # those; real relays carry a different host and pass through unchanged."],
      [124, "    if model_registry.is_gateway_url(base):"],
      [125, "        return wire, UPSTREAM_BASE.rstrip(\"/\"), UPSTREAM_KEY, upstream_model"],
      [126, "    base = _alias_loopback(base)"],
      [127, "    try:"],
      [128, "        key = model_registry.resolve_upstream_key(entry) or UPSTREAM_KEY"],
      [129, "    except Exception:"],
      [130, '        raise HTTPException(503, "无法读取模型密钥，请重新设置模型密钥") from None'],
      [131, "    return wire, base, key, upstream_model"],
    ],
    notes: [
      { line: 92, text: "第一优先级是请求自带的 BYO 请求头：设置页里刚填、还没保存的地址也能先试一下。地址是网关自己则跳过，避免自转发。" },
      { line: 104, text: "托管模式按注册表选条目：custom: 开头按 id 找，否则按显示名找，必须恰好一条。" },
      { line: 114, text: "非托管模式宽松得多：按名字找不到就用当前激活的条目，再找不到就是一个空对象，后面靠环境变量兜底。" },
      { line: 124, text: "条目的上游地址是网关自己时，退回环境变量 UPSTREAM_*。这是自转发的最后一道防线。" },
      { line: 128, text: "先按凭据引用解析真实密钥；任何异常都变成 503，而不是让一个空密钥去拼请求头。" },
    ],
  };

  /* ---------- 实验 3：路由判定器 ---------- */
  var ENV = { base: "https://env.example/v1", key: "env-key", model: "env-model" };
  var ENTRY = { id: "custom:a", name: "Alpha", protocol: "openai", upstreamBase: "https://a.example/v1", upstreamModel: "a-large" };

  function routeLab() {
    var state = { managed: true, matches: 1 };
    function render() {
      var byo = C.$("#routeByo").checked;
      var byoSelf = C.$("#routeByoSelf").checked;
      var byoKey = C.$("#routeByoKey").checked;
      var noBase = C.$("#routeNoBase").checked;
      var vault = C.$("#routeVault").checked;
      var rows = [];
      rows.push(["dim", "示例注册表条目：" + J({ id: ENTRY.id, name: ENTRY.name, protocol: ENTRY.protocol, upstreamBase: noBase ? "（缺）" : ENTRY.upstreamBase, upstreamModel: ENTRY.upstreamModel }).replace(/\n\s*/g, " ")]);
      if (byo) {
        rows.push(["", "[BYO] 带了 x-ide-byo-base：https://byo.example/v1"]);
        if (byoSelf) {
          rows.push(["warnl", "[BYO] 地址就是网关自己 → 跳过 BYO 分支，防止自转发"]);
        } else if (!byoKey) {
          rows.push(["warnl", "[BYO] 探测不到密钥 → BYO 分支不成立，继续往下走"]);
        } else {
          rows.push(["ok", "[BYO] 直接返回（不经注册表）"]);
          rows.push(["ok", "→ (openai, https://byo.example/v1, byo-key, byo-model)"]);
          finish(rows);
          return;
        }
      }
      var entry;
      if (state.managed) {
        var selector = "custom:a";
        rows.push(["", "[注册表] 托管模式：selector = " + selector + "，按 id 匹配"]);
        if (state.matches !== 1) {
          rows.push(["err", "[注册表] 匹配到 " + state.matches + " 条 → 400 模型配置不存在或名称重复，请重新选择模型"]);
          finish(rows);
          return;
        }
        entry = ENTRY;
        rows.push(["ok", "[注册表] 命中 1 条：" + entry.name]);
      } else {
        entry = state.matches === 1 ? ENTRY : {};
        rows.push(["", "[注册表] 非托管模式：按名找不到就用激活条目" + (state.matches === 1 ? "（命中）" : "（落空，得到空对象）")]);
      }
      if (state.managed && noBase) {
        rows.push(["err", "[注册表] 条目缺 upstreamBase → 400 尚未配置云端模型，请在设置中添加模型 API"]);
        finish(rows);
        return;
      }
      var wire = entry.protocol || "openai";
      var upstreamModel = entry.upstreamModel || entry.name || "custom:a";
      var base = (entry.upstreamBase || ENV.base).replace(/\/$/, "");
      rows.push(["", "[组装] wire=" + wire + " · upstream_model=" + upstreamModel + " · base=" + base]);
      if (/127\.0\.0\.1:8787|localhost:8787/.test(base)) {
        rows.push(["warnl", "[自转发防线] 上游是网关自己 → 退回环境变量"]);
        base = ENV.base;
      }
      if (vault) {
        rows.push(["err", "[密钥] 凭据库读取失败 → 503 无法读取模型密钥，请重新设置模型密钥"]);
      } else {
        rows.push(["ok", "[密钥] 按凭据引用解析成功（或退回 UPSTREAM_KEY）"]);
        rows.push(["ok", "→ (" + wire + ", " + base + ", <已解析的密钥>, " + upstreamModel + ")"]);
      }
      finish(rows);
    }
    function finish(rows) {
      logLines(C.$("#routeLog"), rows);
      C.$$("[data-route-mode]").forEach(function (button) {
        button.setAttribute("aria-pressed", String((button.getAttribute("data-route-mode") === "managed") === state.managed));
      });
      C.$$("[data-route-matches]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(Number(button.getAttribute("data-route-matches")) === state.matches));
      });
    }
    ["routeByo", "routeByoSelf", "routeByoKey", "routeNoBase", "routeVault"].forEach(function (id) {
      C.$("#" + id).addEventListener("change", render);
    });
    C.$$("[data-route-mode]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.managed = button.getAttribute("data-route-mode") === "managed";
        render();
      });
    });
    C.$$("[data-route-matches]").forEach(function (button) {
      button.addEventListener("click", function () {
        state.matches = Number(button.getAttribute("data-route-matches"));
        render();
      });
    });
    render();
  }

  /* ---------- 图 3-2：流式往返 ---------- */
  var SSE_STEPS = [
    { from: "up", to: "gw", label: "HTTP/1.1 200 · text/event-stream", note: "先收到状态行和响应头。流式转发不会把 401、429 伪装成一条成功的空回答。" },
    { from: "up", to: "gw", label: 'data: {"delta": …}\\n\\n', note: "一个事件。网络层可能把它拆进两个块，也可能把两个事件合在一个块里。" },
    { from: "gw", to: "gw", label: "OpenAI 线路：原始字节直接 yield", note: "不重新分块，不改一个字节，usage 也原样到达。其他线路在这里切事件、做解码。" },
    { from: "gw", to: "cli", label: "chunk（边界未必与上游相同）", note: "Starlette 把每次 yield 交给 HTTP 层，客户端收到的块大小由整条链路共同决定。" },
    { from: "cli", to: "cli", label: "按行切分，拼接 tool_call 增量", note: "Rust 客户端把字节流按行切开，再把分散在多个增量里的工具参数拼起来，结束时校验它是合法 JSON。" },
    { from: "up", to: "gw", label: "data: [DONE]\\n\\n", note: "OpenAI 线路的结束哨兵。注意它只是约定，响应体真正的结束还要靠连接关闭或分块编码的结束块。" },
    { from: "gw", to: "cli", label: "响应结束 → finally 关闭上游连接", note: "gen() 返回或被取消时，finally 关闭上游响应与客户端。客户端主动取消走的也是这条路。" },
  ];

  function sseSequence() {
    var seq = F.sequence(C.$("#sseSeq"), {
      actors: [
        { id: "up", name: "上游模型", sub: "模型服务" },
        { id: "gw", name: "网关 chat()", sub: "gen() 生成器" },
        { id: "cli", name: "客户端", sub: "Rust ai.rs" },
      ],
      steps: SSE_STEPS,
      label: "一次流式响应的往返",
      onPick: function (index) {
        seq.set(index);
        C.$("#sseDetail").innerHTML =
          "<strong class='title'>" + (index + 1) + ". " + C.escape(SSE_STEPS[index].label) + "</strong><p>" + SSE_STEPS[index].note + "</p>";
      },
    });
    seq.set(2);
    C.$("#sseDetail").innerHTML =
      "<strong class='title'>3. " + C.escape(SSE_STEPS[2].label) + "</strong><p>" + SSE_STEPS[2].note + "</p>";
  }

  /* ---------- 实验 4：SSE 切分 ---------- */
  var SSE_TEXT =
    'data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"content":"你好"}}]}\n\n' +
    ": keep-alive\n\n" +
    'data: {"choices":[{"index":0,"delta":{"content":"，世界"}}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"path\\""}}]}}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n' +
    "data: [DONE]\n\n";

  function sseLab() {
    var bytes = new TextEncoder().encode(SSE_TEXT);
    function render() {
      var size = Number(C.$("#sseSize").value);
      var buffer = [];
      var chunkRows = [];
      var eventRows = [];
      var pending = null;
      var events = 0;
      var spanning = 0;
      var block = 1;
      for (var offset = 0; offset < bytes.length; offset += size) {
        var chunk = Array.prototype.slice.call(bytes.slice(offset, offset + size));
        buffer = buffer.concat(chunk);
        var cuts = [];
        for (var i = 0; i < buffer.length - 1; i++) {
          if (buffer[i] === 10 && buffer[i + 1] === 10) {
            cuts.push(i);
            i++;
          }
        }
        var preview = new TextDecoder("utf-8").decode(new Uint8Array(chunk));
        chunkRows.push([
          "dim",
          "块 " + String(block++).padStart(2, "0") + " [" + chunk.length + " B] " + JSON.stringify(preview.length > 24 ? preview.slice(0, 24) + "…" : preview),
        ]);
        chunkRows.push(["dim", "      " + (cuts.length ? "发现空行，切出 " + cuts.length + " 个事件" : "没有空行，暂存 " + buffer.length + " 字节")]);
        if (!cuts.length) {
          pending = block;
          continue;
        }
        var start = 0;
        cuts.forEach(function (cut) {
          var raw = new TextDecoder("utf-8").decode(new Uint8Array(buffer.slice(start, cut)));
          start = cut + 2;
          events++;
          var joined = pending !== null;
          var parts = raw.split("\n").filter(function (line) {
            return line.indexOf("data:") === 0;
          }).map(function (line) {
            return line.slice(5).trim();
          });
          if (!parts.length) {
            eventRows.push(["", "事件 " + events + "：注释行（以冒号开头），忽略"]);
          } else if (parts[0] === "[DONE]") {
            eventRows.push(["warnl", "事件 " + events + "：[DONE] 结束哨兵"]);
          } else {
            var delta = JSON.parse(parts.join("\n")).choices[0].delta;
            var summary = delta.content != null
              ? 'delta.content = "' + delta.content + '"'
              : delta.tool_calls
                ? "delta.tool_calls … arguments += " + JSON.stringify(delta.tool_calls[0].function.arguments)
                : delta.finish_reason
                  ? "finish_reason = " + delta.finish_reason
                  : "delta.role = " + delta.role;
            eventRows.push(["ok", "事件 " + events + "：" + summary + (joined ? "  ← 由多个块拼成" : "")]);
            if (joined) spanning++;
          }
          pending = null;
        });
        buffer = buffer.slice(start);
        if (buffer.length) pending = block;
      }
      C.$("#sseSizeLabel").textContent = size + " bytes";
      logLines(C.$("#sseChunks"), chunkRows);
      logLines(C.$("#sseEvents"), eventRows);
      C.$("#sseNote").textContent =
        SSE_TEXT.length + " 个字符、" + bytes.length + " 字节，按每块 " + size + " 字节切成 " + (block - 1) +
        " 块；切出 " + events + " 个事件，其中 " + spanning + " 个由多个块拼成。" +
        "块预览里出现的 � 是因为预览把每个块单独解码了；真正的事件从完整的字节缓冲区解码，汉字完好无损。";
    }
    C.$("#sseSize").addEventListener("input", render);
    render();
  }

  /* ---------- 实验 5：协议翻译工作台 ---------- */
  var SAMPLE_REQUEST = {
    model: "claude-sonnet-demo",
    max_tokens: 1024,
    messages: [
      { role: "system", content: "你是一个严谨的代码助手。" },
      { role: "user", content: "读一下 README" },
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"README.md"}' } }] },
      { role: "tool", tool_call_id: "call_1", content: "# OpenLumind\n一个本地优先的桌面应用……" },
    ],
    tools: [
      { type: "function", function: { name: "read_file", description: "读取文件", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
    ],
  };

  function toAnthropic(request) {
    var system = [];
    var messages = [];
    var results = [];
    request.messages.forEach(function (message) {
      if (message.role === "system") {
        system.push(message.content);
        return;
      }
      if (message.role === "tool") {
        results.push({ type: "tool_result", tool_use_id: message.tool_call_id, content: message.content });
        return;
      }
      if (results.length) {
        messages.push({ role: "user", content: results });
        results = [];
      }
      if (message.tool_calls && message.tool_calls.length) {
        var blocks = [];
        if (message.content) blocks.push({ type: "text", text: message.content });
        message.tool_calls.forEach(function (call) {
          blocks.push({ type: "tool_use", id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) });
        });
        messages.push({ role: "assistant", content: blocks });
        return;
      }
      messages.push({ role: message.role, content: message.content });
    });
    if (results.length) messages.push({ role: "user", content: results });
    return {
      model: request.model,
      max_tokens: request.max_tokens,
      system: system.join("\n\n"),
      messages: messages,
      tools: request.tools.map(function (tool) {
        return { name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters };
      }),
    };
  }

  var ANTHROPIC_EVENTS = [
    { type: "message_start", message: { usage: { input_tokens: 12 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "我来" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "读取。" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "read_file", input: {} } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"path":' } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"README.md"}' } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 24 } },
    { type: "message_stop" },
  ];

  function decodeAnthropic(events) {
    var chunks = [];
    var slots = {};
    var args = {};
    events.forEach(function (event, order) {
      var out = null;
      if (event.type === "message_start") {
        out = { choices: [{ index: 0, delta: { role: "assistant" } }] };
      } else if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
        slots[event.index] = Object.keys(slots).length;
        args[event.index] = "";
        out = { choices: [{ index: 0, delta: { tool_calls: [{ index: slots[event.index], id: event.content_block.id, type: "function", function: { name: event.content_block.name, arguments: "" } }] } }] };
      } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        out = { choices: [{ index: 0, delta: { content: event.delta.text } }] };
      } else if (event.type === "content_block_delta" && event.delta.type === "input_json_delta") {
        args[event.index] += event.delta.partial_json;
        out = { choices: [{ index: 0, delta: { tool_calls: [{ index: slots[event.index], function: { arguments: event.delta.partial_json } }] } }] };
      } else if (event.type === "content_block_stop" && event.index in args) {
        try {
          JSON.parse(args[event.index]);
          out = null;
        } catch (error) {
          out = { error: { message: "工具参数不是合法 JSON：" + args[event.index], type: "upstream_stream_error" } };
        }
      } else if (event.type === "message_delta") {
        out = {
          choices: [{ index: 0, delta: {}, finish_reason: event.delta.stop_reason === "tool_use" ? "tool_calls" : "stop" }],
          usage: { output_tokens: event.usage.output_tokens },
        };
      } else if (event.type === "message_stop") {
        chunks.push({ order: order, text: "data: [DONE]" });
        return;
      }
      if (out) chunks.push({ order: order, text: "data: " + JSON.stringify(out) });
    });
    return chunks;
  }

  function protoWorkbench() {
    C.tabs(C.$("#protoTabs"), [
      {
        label: "请求：OpenAI → Anthropic",
        build: function (body) {
          body.innerHTML =
            '<div class="grid2"><div><div class="field-label">OpenAI Chat Completions 形态（客户端发出）</div><div class="code-inline">' +
            "<pre><code>" + C.highlight(J(SAMPLE_REQUEST), "json") + "</code></pre></div></div>" +
            '<div><div class="field-label">翻译后的 Anthropic Messages 形态（发给上游）</div><div class="code-inline">' +
            "<pre><code>" + C.highlight(J(toAnthropic(SAMPLE_REQUEST)), "json") + "</code></pre></div></div></div>" +
            '<p class="lab-note">三处关键变化：system 消息被抽成顶层的 <code>system</code> 字段；工具定义的 <code>parameters</code> 改名 <code>input_schema</code>；' +
            "assistant 的 tool_calls 变成 content 里的 tool_use 块，工具结果则包进下一条 user 消息的 tool_result 块。</p>";
        },
      },
      {
        label: "流：Anthropic → OpenAI",
        build: function (body) {
          body.innerHTML =
            '<p class="muted" style="font-size:13px">拖动滑块，逐个事件查看解码结果。</p>' +
            '<label class="slider-label"><span>处理到第几个上游事件</span><output id="protoK"></output></label>' +
            '<input id="protoRange" type="range" min="1" max="' + ANTHROPIC_EVENTS.length + '" value="' + ANTHROPIC_EVENTS.length + '">' +
            '<div class="grid2" style="margin-top:14px"><div><div class="field-label">上游事件（Anthropic）</div><div class="log-box" id="protoIn" style="max-height:340px"></div></div>' +
            '<div><div class="field-label">解码后的增量（OpenAI 形态）</div><div class="log-box" id="protoOut" style="max-height:340px"></div></div></div>';
          var range = C.$("#protoRange");
          function draw() {
            var k = Number(range.value);
            var events = ANTHROPIC_EVENTS.slice(0, k);
            logLines(C.$("#protoIn"), ANTHROPIC_EVENTS.map(function (event, i) {
              return [i < k ? "" : "dim", (i + 1) + ". " + JSON.stringify(event)];
            }));
            logLines(C.$("#protoOut"), decodeAnthropic(events).map(function (chunk) {
              return [chunk.text.indexOf("[DONE]") >= 0 ? "warnl" : chunk.text.indexOf('"error"') >= 0 ? "err" : "ok", chunk.text];
            }));
            C.$("#protoK").textContent = k + " / " + ANTHROPIC_EVENTS.length;
          }
          range.addEventListener("input", draw);
          draw();
        },
      },
      {
        label: "Responses 线路",
        build: function (body) {
          body.innerHTML =
            '<div class="callout note"><strong class="title">这一条本页不做翻译演示</strong><p>Responses 线路的请求翻译在 <code>protocol_wire.py</code> 的 <code>oai_to_xai_responses</code>，解码在 <code>XaiResponsesDecoder</code>。' +
            "它在项目里的用法有两类：注册表条目可以把 Responses 线路伪装成 Chat Completions；也可以直接调用原生入口 <code>/v1/responses</code>。</p></div>" +
            '<div class="source-list">' +
            '<div class="source-row"><span class="n">原生</span><div><strong><code>POST /v1/responses</code></strong>先装配，再原样转发（<code>_relay_native</code>）。托管模式要求所选模型的线路就是 xai，否则 400“请求协议与模型配置不一致”。</div></div>' +
            '<div class="source-row"><span class="n">伪装</span><div><strong>注册表条目的线路是 xai_responses</strong>调用 <code>/v1/chat/completions</code> 时，请求被翻译成 Responses 形态发给上游，响应再解码回 OpenAI 增量。客户端对此毫无察觉。</div></div>' +
            '<div class="source-row"><span class="n">预算</span><div><strong>无法折叠</strong>Responses 形态的请求在预算检查里只计量、不折叠；超限直接拒绝。</div></div>' +
            "</div>";
        },
      },
    ]);
  }

  /* ---------- 错误不封装（原文） ---------- */
  var SEAL_NOTES = {
    file: "product/local_brain_gateway/gateway.py",
    ref: "_MSEMiddleware.__call__ · 提交 1dcc582 的 905–918 行",
    lang: "py",
    lines: [
      [905, "        # 错误响应不封：seal_response 会把真实状态改成 200（真状态藏在密文的 s 字段里），"],
      [906, "        # 客户端在 200 上按 SSE 流解析这坨密文，首字节不是合法 UTF-8，报"],
      [907, '        # "AI stream contains invalid UTF-8 SSE data: invalid utf-8 sequence of 1 bytes'],
      [908, '        # from index 4" —— 用户看到的是编码错误，真实原因是上游 402（余额不足）之类。'],
      [909, "        # 客户端读错误体走的是 read_ai_error_body（from_utf8_lossy，不解密），所以错误"],
      [910, "        # 体必须是明文；错误文案里没有密钥，不封也不泄露。"],
      [911, "        if status >= 400:"],
      [912, '            out_headers = [(b"content-type", (ct or "application/json").encode("latin-1")),'],
      [913, '                           (b"cache-control", b"no-store"),'],
      [914, '                           (b"content-length", str(len(resp_body)).encode("latin-1"))] + cors_headers'],
      [915, '            await send({"type": "http.response.start", "status": status, "headers": out_headers})'],
      [916, '            await send({"type": "http.response.body", "body": resp_body})'],
      [917, "            return"],
      [918, "        status, media, sealed, extra = mse_server.seal_response(ctx, status, ct, resp_body)"],
    ],
    notes: [
      { line: 905, text: "这段注释保留了一次真实故障的完整因果：封装把 402 变成了 200 加密文，客户端按 SSE 解析密文，报出一个与真因无关的编码错误。" },
      { line: 911, text: "修正：状态码 ≥ 400 一律明文返回。错误文案里没有密钥，所以不封装也不会泄露什么。" },
      { line: 918, text: "只有成功的非流式响应才走封装。流式响应在别处按事件逐帧封装。" },
    ],
  };

  /* ---------- 真实环境实验 ---------- */
  var FAKE_MODEL = [
    "import json, time",
    "from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer",
    "",
    "class Handler(BaseHTTPRequestHandler):",
    '    protocol_version = "HTTP/1.1"',
    "",
    "    def _send(self, body, content_type):",
    "        self.send_response(200)",
    '        self.send_header("content-type", content_type)',
    '        self.send_header("content-length", str(len(body)))',
    "        self.end_headers()",
    "        self.wfile.write(body)",
    "",
    "    def do_GET(self):",
    '        self._send(json.dumps({"object": "list", "data": [{"id": "fake-echo"}]}).encode(), "application/json")',
    "",
    "    def do_POST(self):",
    '        length = int(self.headers.get("content-length", 0))',
    '        request = json.loads(self.rfile.read(length) or b"{}")',
    '        last = request.get("messages", request.get("input", ""))',
    "        if isinstance(last, list) and last:",
    "            last = last[-1]",
    '        text = last.get("content", last) if isinstance(last, dict) else last',
    '        if not request.get("stream"):',
    '            body = {"id": "fake", "object": "chat.completion", "model": "fake-echo",',
    '                    "choices": [{"index": 0, "message": {"role": "assistant", "content": "echo: " + str(text)}, "finish_reason": "stop"}]}',
    '            self._send(json.dumps(body, ensure_ascii=False).encode(), "application/json")',
    "            return",
    "        self.send_response(200)",
    '        self.send_header("content-type", "text/event-stream")',
    '        self.send_header("Connection", "close")',
    "        self.end_headers()",
    '        for word in str(text).split():',
    '            chunk = {"choices": [{"index": 0, "delta": {"content": word + " "}}]}',
    '            self.wfile.write(("data: " + json.dumps(chunk, ensure_ascii=False) + "\\n\\n").encode())',
    "            self.wfile.flush()",
    "            time.sleep(0.2)",
    "        self.wfile.write(b'data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\\n\\n')",
    '        self.wfile.write(b"data: [DONE]\\n\\n")',
    "        self.wfile.flush()",
    "",
    'ThreadingHTTPServer(("127.0.0.1", 9901), Handler).serve_forever()',
  ];

  var REAL_LAB = {
    intro: "准备两个终端，都在仓库根目录操作。如果你的 shell 设置了 http_proxy 之类的变量，给每条 curl 都加上 --noproxy '*'，否则本机请求会被送进代理，流式响应可能永远不返回。",
    steps: [
      {
        title: "终端一：启动假模型服务（只回显你发的最后一句）",
        cmd: "mkdir -p /tmp/ol-lab/appdata /tmp/ol-lab/skills\ncat > /tmp/ol-lab/fake_model.py <<'PY'\n" + FAKE_MODEL.join("\n") + "\nPY\npython3 /tmp/ol-lab/fake_model.py",
        note: "它在 127.0.0.1:9901 上监听。线程化的服务器是必要的：单线程版本只要有一个连接僵住，后面的请求就全都排不上队。",
      },
      {
        title: "终端二：用临时数据目录在 8799 端口启动源码网关",
        cmd: "PYTHONDONTWRITEBYTECODE=1 PORT=8799 \\\nUPSTREAM_BASE=http://127.0.0.1:9901/v1 UPSTREAM_KEY=fake UPSTREAM_MODEL=fake-echo \\\nOPENLUMIND_APPDATA=/tmp/ol-lab/appdata OPENLUMIND_SKILLS_DIR=/tmp/ol-lab/skills \\\nbash product/local_brain_gateway/run_local.sh",
        expect: "INFO:     Started server process [69851]\nINFO:     Waiting for application startup.\nINFO:     Application startup complete.\nINFO:     Uvicorn running on http://127.0.0.1:8799 (Press CTRL+C to quit)",
        expectLabel: "实际输出",
        note: "PYTHONDONTWRITEBYTECODE 让源码目录里不生成 __pycache__。非托管模式的上游由这三个 UPSTREAM_* 变量指定。",
      },
      {
        title: "探活：看看网关报告了什么",
        cmd: "curl --noproxy '*' -s http://127.0.0.1:8799/health | python3 -m json.tool",
        expect:
          "{\n    \"status\": \"ok\",\n    \"gateway\": \"local-brain\",\n    \"prompts\": \"…/product/local_brain_gateway/legacy_resources/prompts\",\n    \"knowledge_chunks\": 2046,\n    \"tools\": 144,\n    \"version\": \"0dc6858f668a08c5\",\n    \"managed\": false,\n    \"runtime_protocol\": 1,\n    \"pid\": 69851\n}",
        expectLabel: "实际输出（路径已缩写）",
        note: "观察点：managed 是 false，所以没有 proof 字段；tools 报的是 v3 的 144 条——注释特意说明这里必须报真正会下发的那张表。",
      },
      {
        title: "发一条流式请求，看它原样穿过网关",
        cmd: "curl --noproxy '*' -N -s http://127.0.0.1:8799/v1/chat/completions \\\n  -H 'content-type: application/json' \\\n  -d '{\"model\":\"fake-echo\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"一 二 三\"}]}'",
        expect:
          'data: {"choices": [{"index": 0, "delta": {"content": "一 "}}]}\n\n' +
          'data: {"choices": [{"index": 0, "delta": {"content": "二 "}}]}\n\n' +
          'data: {"choices": [{"index": 0, "delta": {"content": "三 "}}]}\n\n' +
          'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        expectLabel: "实际输出，约 0.6 秒收尾",
        note: "每个词之间有 0.2 秒的停顿，你能亲眼看到它是逐段到达的。空行是事件分隔符，不是多打了回车。",
      },
      {
        title: "把一个巨大的系统提示词塞进去，触发预算拒绝",
        cmd: "python3 -c \"import json; print(json.dumps({'model':'fake-echo','stream':True,'messages':[{'role':'system','content':'x'*1000000},{'role':'user','content':'hi'}]}))\" > /tmp/ol-lab/huge.json\ncurl --noproxy '*' -s -w '\\nHTTP %{http_code}\\n' http://127.0.0.1:8799/v1/chat/completions \\\n  -H 'content-type: application/json' --data-binary @/tmp/ol-lab/huge.json",
        expect:
          '{"detail":"本次请求约 333333 tok，其中固定前缀（提示词 + 工具表）333333 tok 已超预算 150000：请减少工具或缩短提示词"}\nHTTP 413',
        expectLabel: "实际输出",
        note: "网关终端会同时打印：固定前缀 333333 tok 已超预算 150000，跳过折叠（该降前缀本身）。系统提示词属于“固定前缀”，折叠对话历史救不了它。",
      },
      {
        title: "回到终端一按 Ctrl+C 停掉假模型，再发一次请求",
        cmd: "curl --noproxy '*' -s -w '\\nHTTP %{http_code}\\n' http://127.0.0.1:8799/v1/chat/completions \\\n  -H 'content-type: application/json' \\\n  -d '{\"model\":\"fake-echo\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}'",
        expect: '{"detail":"模型服务连接失败，请检查 API 地址和网络"}\nHTTP 502',
        expectLabel: "实际输出",
        note: "连接失败被映射成一句人话加 502。没有重试，也没有把连接异常的堆栈漏给客户端。",
      },
      {
        title: "（可选）先在终端一重新启动假模型，再试另外两个协议入口",
        cmd: "curl --noproxy '*' -s http://127.0.0.1:8799/v1/messages \\\n  -H 'content-type: application/json' \\\n  -d '{\"model\":\"fake-echo\",\"max_tokens\":64,\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}'\ncurl --noproxy '*' -s http://127.0.0.1:8799/v1/responses \\\n  -H 'content-type: application/json' -d '{\"model\":\"fake-echo\",\"input\":\"hi\"}'",
        expect: "{\"id\": \"fake\", \"object\": \"chat.completion\", … \"content\": \"echo: [{'type': 'text', 'text': '--- 平台知识库·…'}] …}\n{\"id\": \"fake\", \"object\": \"chat.completion\", … \"content\": \"echo: hi\" …}",

        expectLabel: "实际输出（已缩写）",
        note: "源码模式下这两个端点不做协议转换，只装配后原样转发。假模型只会说 OpenAI 方言，所以回的是 OpenAI 形态。观察第一段输出：Anthropic 线路的知识块被并进了最后一条用户消息的开头。",
      },
    ],
    safety: "实验结束后在两个终端分别 Ctrl+C。整个过程没有碰 8787 端口，也没有读写已安装应用的数据目录；/tmp/ol-lab 可以整目录删除。",
  };

  /* ---------- 测验与诊断 ---------- */
  var QUIZ = [
    {
      q: "托管模式下，一个不带任何令牌的 GET /health 会得到什么？",
      options: ["401 local_runtime_unauthorized", "200，它是免令牌的只读探测端点", "403，需要管理员权限"],
      answer: 1,
      why: "OPTIONS 与 GET/HEAD 的 /health、/api/crypto/pubkey 不需要令牌。窗口还没拿到令牌时也要能探活和完成握手。",
    },
    {
      q: "_resolve_route 里优先级最高的是哪一种来源？",
      options: ["注册表里当前激活的条目", "环境变量 UPSTREAM_*", "请求自带的 BYO 请求头（地址不是网关自己，且能拿到密钥）"],
      answer: 2,
      why: "设置页里刚填的地址还没进注册表，要先能“测试调用”。所以 BYO 请求头排第一，其次才是注册表条目，最后是环境变量。",
    },
    {
      q: "OpenAI 线路的流式响应在网关里被怎样处理？",
      options: ["逐事件解析后重新编码", "原始字节直接透传，不重新分块", "先完整缓冲，再一次性发出"],
      answer: 1,
      why: "wire 等于 OPENAI 时，gen() 对 r.aiter_raw() 的每个块直接 yield。只有其他线路才需要切事件和解码。",
    },
    {
      q: "上游因为余额不足返回了 402。客户端最应该收到什么？",
      options: ["一个被封装成 200 的密文", "网关自己的一句“服务暂时不可用”", "上游的 402 与原始错误正文，保持明文"],
      answer: 2,
      why: "状态码 ≥ 400 的响应原样透传，也不做 MSE 封装。把错误封进 200 的密文，会让客户端报出与真因无关的编码错误。",
    },
  ];

  var DIAGNOSE = {
    symptom: "用户发起对话后，界面弹出一条错误：AI stream contains invalid UTF-8 SSE data: invalid utf-8 sequence of 1 bytes from index 4",
    intro: "网关日志里对应的这次请求一切“正常”：状态码 200，响应体有内容。该从哪里查起？",
    evidence:
      "[gateway] POST /v1/chat/completions  200  182 bytes\n" +
      "[gateway] x-mse-sid: 7c1e…  (本次请求走了 MSE 封装)\n" +
      "[upstream]  HTTP 402  {\"error\": {\"message\": \"Insufficient balance\"}}",
    question: "根因是哪一项？",
    choices: [
      { label: "模型输出里含有表情符号，客户端的 UTF-8 解码器不认识。", ok: false, why: "错误说的是“第 4 个字节起就不是合法 UTF-8”，而表情符号是合法 UTF-8。这个位置更像是一段二进制密文的开头。" },
      {
        label: "上游的 402 错误响应被封装成了 200 的密文，客户端把它当成 SSE 流来解析。",
        ok: true,
        why: "seal_response 会把真实状态改成 200，真状态藏在密文里。客户端在 200 上按 SSE 解析，首字节就不是合法 UTF-8。gateway.py 第 905–910 行的注释记录的正是这次事故。",
      },
      { label: "上下文超过了预算，网关截断时切坏了字符。", ok: false, why: "预算超限返回的是明文 413，不会以 200 结束；而且折叠发生在请求侧，与响应流无关。" },
      { label: "网络不稳定，数据包丢失。", ok: false, why: "HTTP 走的是 TCP，丢包会重传，不会把文本变成非法字节序列。" },
    ],
    resolved: "修正：状态码 ≥ 400 的响应一律明文返回，不做封装。这样客户端读到的是上游真正的 402 和它的错误说明。",
  };
})();
