/* 第 04 章 · 做出模型管理
   行号与代码片段以提交 1dcc582 为准；标注“实际输出”的内容来自同日对源码网关的实测。
   页面里出现的密钥全部是演示用的假值。 */
(function () {
  "use strict";
  var C = window.OLCourse;
  var F = window.OLFig;
  C.ready(init);

  function init() {
    entryFigure();
    entryLab();
    C.codeNotes(C.$("#codeValidate"), VALIDATE_NOTES);
    C.codeNotes(C.$("#codeVault"), VAULT_NOTES);
    faultLab();
    syncSequence();
    errorLab();
    discoverLab();
    C.codeNotes(C.$("#codeUrl"), URL_NOTES);
    urlLab();
    C.labReal(C.$("#realLab4"), REAL_LAB);
    C.predict(C.$("#predict4"), PREDICT);
    C.quiz(C.$("#quiz4"), QUIZ);
    C.diagnose(C.$("#diag4"), DIAGNOSE);
  }

  function J(value) {
    return JSON.stringify(value, null, 2);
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

  var RUNTIME_TOKEN = "demo-runtime-token-0123456789abcdef";
  var GATEWAY_PORT = 8787;
  var LOCAL_BASE = "http://127.0.0.1:8787";
  var PROVIDERS = ["openai", "anthropic", "xai", "xai_responses"];
  var OLD_REF = "model:5f0c9d3e-2b41-4c8a-9e77-1a6d0c4b8f12";
  var NEW_REF = "model:9a1e7c44-0d3b-4f6a-8b25-7c9e2d1a60b3";

  /* ---------- 图 4-1：三个位置 ---------- */
  var ENTRY_NODES = {
    form: "用户填的是显示名、真实地址和密钥。<code>ol_model_store.js</code> 把它整理成请求体：<code>baseUrl</code> 固定写成网关地址，真实地址放进 <code>upstreamBase</code>，密钥只放在 <code>upstreamKey</code> 字段里随请求发出，不落浏览器存储。",
    post: "<code>local_api.py</code> 的 upsert 路由：读 JSON，调 <code>models.update_model()</code>。任何异常都被捕获成 <code>400 {\"ok\": false, \"error\": 文案}</code>；成功时返回 <code>{\"ok\": true, \"model\": redact(条目)}</code>。",
    reg: "<code>custom-models.json</code>：<code>{\"items\": […], \"active\": \"…\"}</code>。托管模式的条目里只有 <code>credentialRef</code>，没有密钥本身。写入走临时文件、fsync、<code>os.replace</code>，权限 0600。",
    vault: "<code>model-credentials.json</code>：一张扁平的 <code>{ref: 密钥}</code> 表，键是 <code>model:&lt;uuid4&gt;</code>。0600 权限，<code>mkstemp</code> 后 <code>os.replace</code> 原子替换。文件读不出来时抛错，绝不把故障当成空密钥。",
    ui: "界面上拿到的是 <code>redact()</code> 的结果：<code>apiKey</code>、<code>upstreamKey</code>、<code>credentialRef</code> 都被去掉，只留 <code>hasUpstreamKey</code> 这样的布尔标记。所以编辑框里只能显示占位符。",
    chat: "发对话时 <code>_resolve_route</code> 找到条目，再用 <code>credentialRef</code> 调 <code>resolve_upstream_key()</code> 向凭据库要真密钥。读不到就报 503，不会退回空密钥。",
  };

  function entryFigure() {
    var titles = { form: "设置表单", post: "POST /api/custom-models", reg: "custom-models.json", ui: "界面回显", chat: "发对话时", vault: "model-credentials.json" };
    var fig = F.flow(C.$("#entryFig"), {
      w: 1040,
      h: 300,
      dim: false,
      label: "托管模式：一次保存写到三个位置",
      nodes: [
        { id: "form", x: 26, y: 34, w: 196, h: 74, title: "设置表单", sub: "明文密钥只在内存里" },
        { id: "post", x: 290, y: 34, w: 196, h: 74, title: "POST /api/custom-models", sub: "local_api.py · upsert" },
        { id: "reg", x: 554, y: 34, w: 196, h: 74, title: "custom-models.json", sub: "注册表：条目不含密钥" },
        { id: "ui", x: 818, y: 34, w: 196, h: 74, title: "界面回显", sub: "redact() 之后的结果" },
        { id: "chat", x: 26, y: 186, w: 196, h: 74, title: "发对话时", sub: "_resolve_route" },
        { id: "vault", x: 554, y: 186, w: 196, h: 74, title: "model-credentials.json", sub: "凭据库：ref → 密钥 · 0600" },
      ],
      edges: [
        { from: "form", to: "post", label: "请求体", labelDy: -8 },
        { from: "post", to: "reg", label: "写条目", kind: "solid", labelDy: -8 },
        { from: "post", to: "vault", label: "store(secret)", kind: "solid", exit: "bottom", enter: "top" },
        { from: "reg", to: "ui", label: "GET 列表", kind: "return", labelDy: -8 },
        { from: "vault", to: "chat", label: "resolve_upstream_key", kind: "return" },
      ],
      onPick: function (id) {
        fig.set([id]);
        C.$("#entryDetail").innerHTML = "<strong class='title'>" + C.escape(titles[id]) + "</strong><p>" + ENTRY_NODES[id] + "</p>";
      },
    });
    fig.set(["reg"]);
    C.$("#entryDetail").innerHTML = "<strong class='title'>custom-models.json</strong><p>" + ENTRY_NODES.reg + "</p>";
  }

  /* ---------- 实验 1：保存一条模型（_update_unlocked 的等价移植） ---------- */
  function UpstreamBase(base) {
    var u;
    try {
      u = new URL(base);
    } catch (error) {
      throw new Error("上游地址必须是无账号、查询参数或片段的 HTTP(S) URL");
    }
    if (!/^https?:$/.test(u.protocol) || !u.hostname || u.port === "0") {
      throw new Error("上游地址必须是无账号、查询参数或片段的 HTTP(S) URL");
    }
    if (u.username || u.password || u.search || u.hash) {
      throw new Error("上游地址必须是无账号、查询参数或片段的 HTTP(S) URL");
    }
    return base.replace(/\/+$/, "");
  }
  function isLoopbackHost(host) {
    var h = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (h === "localhost" || h === "localhost." || h === "0.0.0.0" || h === "::" || h === "0.0.0.0.0") return true;
    if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (h === "::1") return true;
    if (/^::ffff:127\./.test(h)) return true;
    return false;
  }
  function isGatewayUrl(base) {
    var u;
    try {
      u = new URL(String(base == null ? "" : base).trim());
    } catch (error) {
      return false;
    }
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return false;
    if (!isLoopbackHost(u.hostname)) return false;
    var port = u.port ? Number(u.port) : u.protocol === "http:" ? 80 : 443;
    return port === GATEWAY_PORT;
  }
  function pyInt(value) {
    var text = String(value).trim();
    if (!/^[+-]?\d+$/.test(text)) throw new Error("reportedContext 必须是正整数");
    return Number(text);
  }

  function updateModel(managed, model, old) {
    var mid = String(model.id == null ? "" : model.id).trim();
    if (!mid) throw new Error("id required");
    mid = mid.indexOf("custom:") === 0 ? mid : "custom:" + mid;

    var rawBase = String(model.baseUrl || old.baseUrl || "").trim();
    if (!rawBase) throw new Error("baseUrl required");
    rawBase = UpstreamBase(rawBase);

    var upstream = String(model.upstreamBase || old.upstreamBase || "").trim();
    if (!isGatewayUrl(rawBase)) upstream = rawBase;
    if (upstream) upstream = UpstreamBase(upstream);
    if (managed && (!upstream || isGatewayUrl(upstream))) {
      throw new Error("请填写真实云端模型地址，不能使用本机网关地址");
    }

    var proto = String(model.protocol || old.protocol || "openai").trim().toLowerCase();
    if (proto === "xai") proto = "xai_responses";
    if (PROVIDERS.indexOf(proto) < 0) {
      if (managed) throw new Error("不支持的模型协议");
      proto = "openai";
    }

    var context;
    try {
      context = pyInt(model.reportedContext || old.reportedContext || 200000);
      if (context <= 0) throw new Error("reportedContext 必须是正整数");
    } catch (error) {
      throw new Error("reportedContext 必须是正整数");
    }

    var item = {
      id: mid,
      group: String(model.group || old.group || "自定义模型").trim(),
      name: String(model.name || old.name || mid).trim(),
      baseUrl: LOCAL_BASE,
      protocol: proto,
      reportedContext: context,
    };
    if (upstream) item.upstreamBase = upstream;
    var upstreamModel = String(model.upstreamModel || old.upstreamModel || "").trim();
    if (upstreamModel) item.upstreamModel = upstreamModel;

    /* ---- _commit_model ---- */
    var secret = String(model.upstreamKey || model.apiKey || "").trim();
    if (managed && secret === RUNTIME_TOKEN) secret = "";
    var clear = model.clearUpstreamKey === true;
    if (clear && secret) throw new Error("不能同时设置和清空上游密钥");
    var vault = null;
    var oldRef = old.credentialRef;
    if (managed) {
      if (secret) {
        item.credentialRef = NEW_REF;
        vault = {};
        vault[NEW_REF] = secret;
      } else if (oldRef && !clear) {
        item.credentialRef = oldRef;
      }
    } else {
      item.apiKey = String(model.apiKey || old.apiKey || "");
      var key = String(model.upstreamKey || old.upstreamKey || "");
      if (!key && !isGatewayUrl(model.baseUrl || LOCAL_BASE)) key = secret;
      if (key && !clear) item.upstreamKey = key;
      if (oldRef && !clear) item.credentialRef = oldRef;
    }
    return { item: item, vault: vault, secretDropped: managed && String(model.upstreamKey || "").trim() === RUNTIME_TOKEN };
  }

  function redact(managed, item) {
    var hidden = { apiKey: 1, upstreamKey: 1, credentialRef: 1 };
    if (!managed) hidden.upstreamBase = 1; // 旧版开发者界面的约定
    var out = {};
    Object.keys(item).forEach(function (key) {
      if (!hidden[key]) out[key] = item[key];
    });
    out.apiKey = managed ? "（网关的运行时令牌）" : "";
    out.hasUpstream = Boolean(item.upstreamBase);
    out.hasUpstreamKey = Boolean(item.credentialRef || item.upstreamKey);
    return out;
  }

  function entryLab() {
    var managed = true;
    function modeButton(button) {
      button.setAttribute("aria-pressed", String((button.getAttribute("data-mode4") === "managed") === managed));
    }
    C.$$("[data-mode4]").forEach(function (button) {
      button.addEventListener("click", function () {
        managed = button.getAttribute("data-mode4") === "managed";
        C.$$("[data-mode4]").forEach(modeButton);
        render();
      });
    });
    function val(id) {
      return C.$(id).value;
    }
    function render() {
      var old = {};
      if (C.$("#mOld").checked) {
        old = managed ? { credentialRef: OLD_REF } : { upstreamKey: "sk-old-demo-key" };
      }
      var model = {
        id: val("#mId"),
        name: val("#mName"),
        group: "自定义模型",
        baseUrl: LOCAL_BASE,
        upstreamBase: val("#mBase"),
        protocol: val("#mProto"),
        reportedContext: val("#mCtx"),
        upstreamModel: val("#mModel"),
        upstreamKey: val("#mKey"),
        clearUpstreamKey: C.$("#mClear").checked,
      };
      C.$("#mLocal").textContent = LOCAL_BASE;
      var out = C.$("#mOut");
      try {
        var result = updateModel(managed, model, old);
        var html =
          '<div><div class="field-label">① custom-models.json 里的条目</div>' + codeBlock("json", J(result.item)) + "</div>";
        html += managed
          ? '<div><div class="field-label">② model-credentials.json 新增的一行</div>' +
            codeBlock("json", result.vault ? J(result.vault) : "（本次没有写入新密钥）") + "</div>"
          : '<div><div class="field-label">② 凭据库</div><div class="state-box note">非托管模式不使用凭据库，密钥明文留在了 ① 里。</div></div>';
        html += '<div><div class="field-label">③ 界面拿到的回显（redact 之后）</div>' + codeBlock("json", J(redact(managed, result.item))) + "</div>";
        if (result.secretDropped) {
          html += '<div class="state-box warn">提交的“密钥”等于网关的运行时令牌，已被当成空值（models.py 第 233–234 行）。</div>';
        }
        out.innerHTML = html;
      } catch (error) {
        out.innerHTML =
          '<div class="state-box error"><strong>400 · 保存被拒绝</strong><p>界面最终会显示：模型配置未保存 (400)：' +
          C.escape(error.message) + "</p></div>" +
          '<div class="field-label">网关返回的响应体</div>' +
          codeBlock("json", J({ ok: false, error: error.message }));
      }
    }
    ["#mId", "#mName", "#mBase", "#mProto", "#mCtx", "#mModel", "#mKey"].forEach(function (id) {
      C.$(id).addEventListener("input", render);
      C.$(id).addEventListener("change", render);
    });
    ["#mClear", "#mOld"].forEach(function (id) {
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 校验原文 ---------- */
  var VALIDATE_NOTES = {
    file: "product/local_brain_gateway/models.py",
    ref: "_update_unlocked() · 提交 1dcc582 的 187–216 行",
    lang: "py",
    lines: [
      [187, '    mid = str(model.get("id") or "").strip()'],
      [188, "    if not mid:"],
      [189, '        raise ValueError("id required")'],
      [190, '    mid = mid if mid.startswith("custom:") else "custom:" + mid'],
      [191, "    data = _load_unlocked()"],
      [192, '    old = next((item for item in data["items"] if item.get("id") == mid), {})'],
      [193, '    raw_base = str(model.get("baseUrl") or old.get("baseUrl") or "").strip()'],
      [194, "    if not raw_base:"],
      [195, '        raise ValueError("baseUrl required")'],
      [196, "    raw_base = _upstream_base(raw_base)"],
      [197, '    upstream = str(model.get("upstreamBase") or old.get("upstreamBase") or "").strip()'],
      [198, "    if not _is_gateway(raw_base):"],
      [199, "        upstream = raw_base"],
      [200, "    if upstream:"],
      [201, "        upstream = _upstream_base(upstream)"],
      [202, "    if managed() and (not upstream or _is_gateway(upstream)):"],
      [203, '        raise ValueError("请填写真实云端模型地址，不能使用本机网关地址")'],
      [204, '    proto = str(model.get("protocol") or old.get("protocol") or "openai").strip().lower()'],
      [205, '    if proto == "xai":'],
      [206, '        proto = "xai_responses"'],
      [207, "    if proto not in PROVIDERS:"],
      [208, "        if managed():"],
      [209, '            raise ValueError("不支持的模型协议")'],
      [210, '        proto = "openai"'],
      [211, "    try:"],
      [212, '        context = int(model.get("reportedContext") or old.get("reportedContext") or 200000)'],
      [213, "        if context <= 0:"],
      [214, "            raise ValueError"],
      [215, "    except (TypeError, ValueError):"],
      [216, '        raise ValueError("reportedContext 必须是正整数") from None'],
    ],
    notes: [
      { line: 190, text: "id 自动补上 custom: 前缀。之后所有地方（注册表、/v1/models 的 local_id、删除接口的路径）用的都是带前缀的完整 id。" },
      { line: 192, text: "按 id 找出已有条目作为 old。表单里没填的字段，沿用 old 里的值——这就是“未填密钥保持原值”的实现方式。" },
      { line: 196, text: "_upstream_base 管第一道：必须是 http/https、有主机名、端口不为 0，且不能带账号、查询参数或片段（75–85 行）。" },
      { line: 202, text: "第二道只在托管模式生效：上游必须填了，且不能是网关自己。_is_gateway = is_gateway_url，判据是“回环主机 + 与网关相同的端口”（53–69 行）。" },
      { line: 205, text: "xai 是旧写法，统一改成 xai_responses。protocol.rs 的 Wire::of() 还认 xai-responses 与 responses 两种手填写法。" },
      { line: 212, text: "上下文窗口必须是正整数。int() 失败或结果 ≤ 0 都归到同一句报错。注意 0 是假值，会落到 old 或默认的 200000。" },
    ],
  };

  /* ---------- 凭据库原文 ---------- */
  var VAULT_NOTES = {
    file: "product/local_brain_gateway/credentials.py",
    ref: "FileVault · 提交 1dcc582 的 60–97 行",
    lang: "py",
    lines: [
      [60, "        except (OSError, ValueError):"],
      [61, "            # 文件坏了不能静默当成「没有密钥」——那样会把存储故障伪装成 401。"],
      [62, '            raise CredentialError("模型密钥文件无法读取，请重新设置模型密钥") from None'],
      [63, "        return {str(key): str(value) for key, value in data.items()}"],
      [64, ""],
      [65, "    def _save(self, data: dict):"],
      [66, '        directory = os.path.dirname(STORE) or "."'],
      [67, "        os.makedirs(directory, exist_ok=True)"],
      [68, '        fd, temp = tempfile.mkstemp(dir=directory, prefix=".credentials-", suffix=".json")'],
      [69, "        try:"],
      [70, "            os.fchmod(fd, 0o600)"],
      [71, '            with os.fdopen(fd, "w", encoding="utf-8") as sink:'],
      [72, "                json.dump(data, sink)"],
      [73, "            os.replace(temp, STORE)"],
      [74, "        except BaseException:"],
      [75, "            try:"],
      [76, "                os.unlink(temp)"],
      [77, "            except OSError:"],
      [78, "                pass"],
      [79, "            raise"],
      [80, ""],
      [81, "    def get(self, ref):"],
      [82, "        with _LOCK:"],
      [83, "            return self._load().get(ref)"],
      [84, ""],
      [85, "    def set(self, ref, value):"],
      [86, "        with _LOCK:"],
      [87, "            data = self._load()"],
      [88, "            data[ref] = value"],
      [89, "            self._save(data)"],
      [90, ""],
      [91, "    def delete(self, ref):"],
      [92, "        with _LOCK:"],
      [93, "            data = self._load()"],
      [94, "            if ref not in data:"],
      [95, "                return"],
      [96, "            del data[ref]"],
      [97, "            self._save(data)"],
    ],
    notes: [
      { line: 61, text: "读不出来就报错，而不是返回空表。如果静默当成“没有密钥”，上游会收到一个空 Bearer，用户看到的是 401，排查方向从“磁盘坏了”被带偏到“密钥错了”。" },
      { line: 68, text: "临时文件建在同一个目录下——os.replace 只有在同一文件系统内才是原子的。目录不同就可能退化成“先复制再删除”，中间崩溃会留下半个文件。" },
      { line: 70, text: "mkstemp 创建的文件默认就是 0600，这里再显式设一次。注册表那边的 _save() 用的是 os.open(…, 0o600)，效果相同。" },
      { line: 73, text: "整张表读进来、改一行、整体写回。表很小（一个用户、几条到几十条模型），所以不需要数据库。" },
    ],
  };

  /* ---------- 实验 2：提交顺序模拟器 ---------- */
  var FAULTS = {
    none: {
      log: [
        ["ok", "① credentials.store(新密钥)        ✓ 凭据库多了一行 " + NEW_REF],
        ["ok", "② _save(data)                      ✓ 注册表写入新条目，指向新引用"],
        ["ok", "③ credentials.remove(旧引用)       ✓ 旧密钥删除"],
        ["ok", "→ 返回 {\"ok\": true, \"model\": redact(新条目)}"],
      ],
      states: [
        ["新密钥", "已写入，被新条目引用", "good"],
        ["注册表", "新条目", "good"],
        ["旧密钥", "已删除", "good"],
      ],
      note: "正常路径：三步全部成功。任何时刻注册表里的条目都能找到一个有效的引用。",
    },
    store: {
      log: [
        ["err", "① credentials.store(新密钥)        ✗ 抛出异常"],
        ["dim", "② _save(data)                      — 没有执行"],
        ["dim", "③ credentials.remove(旧引用)       — 没有执行"],
        ["err", "→ 异常一路向上，界面收到 400 与错误文案"],
      ],
      states: [
        ["新密钥", "没有写入", "note"],
        ["注册表", "保持原样（旧条目）", "good"],
        ["旧密钥", "保留，仍然可用", "good"],
      ],
      note: "第一步在 try 之外，异常直接向上抛。什么都没改，旧条目照常工作——这是最安全的失败点。",
    },
    save: {
      log: [
        ["ok", "① credentials.store(新密钥)        ✓ 凭据库多了一行 " + NEW_REF],
        ["err", "② _save(data)                      ✗ 抛出异常"],
        ["ok", "│  except：credentials.remove(新引用) ✓ 刚存的新密钥被回收"],
        ["err", "→ raise：界面收到 400 与错误文案"],
      ],
      states: [
        ["新密钥", "已回收", "note"],
        ["注册表", "保持原样（旧条目）", "good"],
        ["旧密钥", "保留，仍然可用", "good"],
      ],
      note: "注册表写失败时，except 分支先把刚存的新密钥删掉再抛错。否则凭据库里会留下一个没有任何条目引用的孤儿密钥，而且永远不会被回收。",
    },
    remove: {
      log: [
        ["ok", "① credentials.store(新密钥)        ✓ 凭据库多了一行 " + NEW_REF],
        ["ok", "② _save(data)                      ✓ 注册表写入新条目"],
        ["err", "③ credentials.remove(旧引用)       ✗ 抛出异常（系统拒绝删除）"],
        ["warnl", "│  except：_save(original)        ✓ 注册表恢复成保存前的快照"],
        ["ok", "│  except：credentials.remove(新引用) ✓ 新密钥被回收"],
        ["err", "→ raise：界面收到 400 与错误文案"],
      ],
      states: [
        ["新密钥", "已回收", "note"],
        ["注册表", "已恢复为旧条目", "good"],
        ["旧密钥", "仍在（删除失败）", "warn"],
      ],
      note: "旧密钥删不掉时，条目不能指向一个“也许还在”的旧引用。所以整体回退：注册表恢复快照、新密钥回收，再报错。下次保存重来。",
    },
  };

  function faultLab() {
    function render() {
      var fault = FAULTS[C.$("#faultAt").value];
      logLines(C.$("#faultLog"), fault.log);
      C.$("#faultState").innerHTML = fault.states
        .map(function (row) {
          return '<div class="state-box ' + row[2] + '"><strong>' + C.escape(row[0]) + "</strong><p>" + C.escape(row[1]) + "</p></div>";
        })
        .join("");
      C.$("#faultNote").textContent = fault.note;
    }
    C.$("#faultAt").addEventListener("change", render);
    render();
  }

  /* ---------- 图 4-2：保存时序 ---------- */
  var SYNC_STEPS = [
    { from: "dlg", to: "store", label: "save(items)", note: "表单处理函数 await 这个 Promise。它不 resolve，后面的成功提示、表单重置都不会执行。" },
    { from: "store", to: "gw", label: "GET /api/custom-models", note: "先取当前注册表，逐条比较，算出哪些条目真的变了。没变的条目不会重复 POST。" },
    { from: "store", to: "gw", label: "POST /api/custom-models（有变化的）", note: "请求体里 baseUrl 是网关地址，真实地址在 upstreamBase，密钥在 upstreamKey。刚从磁盘镜像里读回来的旧条目只合并已确认状态，不会再 POST 一次旧密钥。" },
    { from: "gw", to: "reg", label: "update_model()", note: "存密钥、写注册表、回收旧引用，顺序见上一节的模拟器。" },
    { from: "reg", to: "gw", label: "新条目", kind: "ret", note: "注册表里的条目带着 credentialRef，密钥本身不离开网关。" },
    { from: "gw", to: "store", label: '{"ok": true, "model": redact(条目)}', kind: "ret", note: "redact() 去掉了 apiKey、upstreamKey、credentialRef，只留 hasUpstreamKey 这类标记。" },
    { from: "store", to: "ls", label: "只写 safe() 之后的结果", note: "浏览器的 localStorage 与磁盘镜像里，从此只有脱敏后的条目。旧的明文镜像在初始化时就会被覆盖。" },
    { from: "store", to: "dlg", label: "resolve → 成功提示", kind: "ret", note: "失败时这里改为 reject：弹窗提示“模型配置尚未保存”，密钥仅保留在本次窗口内并自动重试。" },
  ];

  function syncSequence() {
    var seq = F.sequence(C.$("#syncSeq"), {
      actors: [
        { id: "dlg", name: "设置弹窗", sub: "表单" },
        { id: "store", name: "ol_model_store", sub: "接管保存" },
        { id: "gw", name: "网关 local_api", sub: "/api/custom-models" },
        { id: "reg", name: "注册表 + 凭据库", sub: "两个 JSON 文件" },
        { id: "ls", name: "localStorage", sub: "与磁盘镜像" },
      ],
      steps: SYNC_STEPS,
      label: "保存一条模型的往返",
      onPick: function (index) {
        seq.set(index);
        C.$("#syncDetail").innerHTML =
          "<strong class='title'>" + (index + 1) + ". " + C.escape(SYNC_STEPS[index].label) + "</strong><p>" + SYNC_STEPS[index].note + "</p>";
      },
    });
    seq.set(6);
    C.$("#syncDetail").innerHTML = "<strong class='title'>7. 只写 safe() 之后的结果</strong><p>" + SYNC_STEPS[6].note + "</p>";
  }

  /* ---------- 实验 3：错误文案从哪来 ---------- */
  var ERROR_BODIES = [
    {
      body: '{"ok":false,"error":"请填写真实云端模型地址，不能使用本机网关地址"}',
      origin: "local_api.py 的 upsert 路由自己捕获异常后的写法（第 127 行）。",
    },
    {
      body: '{"detail":"请求体不是合法 JSON"}',
      origin: "FastAPI HTTPException 的写法，例如 chat() 入口的 _read_json_object()。",
    },
  ];

  function errorLab() {
    var current = 0;
    function render() {
      var spec = ERROR_BODIES[current];
      C.$$("[data-body4]").forEach(function (button, index) {
        button.setAttribute("aria-pressed", String(index === current));
      });
      C.$("#errBody").textContent = spec.body;
      var payload = JSON.parse(spec.body);
      var oldDetail = payload.detail || "";
      var newDetail = payload.detail || payload.error || "";
      C.$("#errOut").innerHTML =
        '<p class="muted" style="font-size:13px">' + C.escape(spec.origin) + "</p>" +
        '<div class="state-box ' + (oldDetail ? "" : "warn") + '"><strong>旧写法 · 只读 detail</strong><p>' +
        (oldDetail
          ? "模型配置未保存 (400)：" + C.escape(String(oldDetail))
          : "模型配置未保存 (400)　← 原因丢了，用户只看到一个数字") +
        "</p></div>" +
        '<div class="state-box ' + (newDetail ? "note" : "warn") + '"><strong>现在 · detail || error</strong><p>' +
        (newDetail ? "模型配置未保存 (400)：" + C.escape(String(newDetail)) : "模型配置未保存 (400)") +
        "</p></div>" +
        '<p class="lab-note">上面两行是用 JSON.parse 实际算出来的，与 ol_model_store.js 第 49 行的表达式一致。</p>';
    }
    C.$$("[data-body4]").forEach(function (button, index) {
      button.addEventListener("click", function () {
        current = index;
        render();
      });
    });
    render();
  }

  /* ---------- 实验 4：拉取模型走哪条路 ---------- */
  var D_BASES = {
    cloud: "https://api.example.com/v1",
    root: "https://api.example.com",
    gw: "http://127.0.0.1:8787",
    bad: "ftp://api.example.com/v1",
  };

  function discoverLab() {
    function render() {
      var keyKind = C.$("#dKey").value;
      var baseKey = C.$("#dBase").value;
      var base = D_BASES[baseKey];
      var upstream = C.$("#dUp").value;
      var inRegistry = C.$("#dReg").value === "yes";
      var rows = [];
      var finish = function (status, text, tone) {
        rows.push([tone || "ok", "→ HTTP " + status + "  " + text]);
      };

      if (keyKind === "masked") {
        rows.push(["", "[客户端] 密钥框里是占位符：isMaskedKey() 为真，它不是凭据"]);
        rows.push(["", "[客户端] 改走网关：GET /v1/models，带 x-ide-byo-base 与 x-ide-byo-key: ****"]);
        if (baseKey === "bad") {
          rows.push(["err", "[网关] _validate_byo_base：协议不是 http/https"]);
          finish(400, '{"error": "上游地址必须是合法的 HTTP(S) URL"}', "err");
          rows.push(["warnl", "[界面] 本地网关未能拉取模型（HTTP 400）"]);
        } else if (baseKey === "gw") {
          rows.push(["", "[网关] 地址就是网关自己：再问一次等于自己转发给自己"]);
          rows.push(["", "[网关] 跳过上游，直接返回本地清单 catalog_models_payload()"]);
          finish(200, '{"object": "list", "data": [注册表里的全部模型]}');
          rows.push(["ok", "[界面] 列出注册表里已有的模型"]);
        } else {
          rows.push(["", "[网关] _probe_key：byo_key 是 ****，属于占位符，回注册表按地址精确匹配"]);
          if (!inRegistry) {
            rows.push(["err", "[网关] 没有匹配的条目，拿不到真密钥"]);
            finish(400, '{"error": "这个地址没有可用密钥，请先在「接口」里填写"}', "err");
            rows.push(["warnl", "[界面] 这个地址没有可用密钥，请先在「接口」里填写"]);
          } else {
            var targets = [base + "/models"];
            if (!/\/v1$/.test(base.replace(/\/+$/, ""))) targets.push(base + "/v1/models");
            rows.push(["ok", "[网关] 命中条目，resolve_upstream_key 取到真密钥"]);
            rows.push(["", "[网关] 目标：" + targets.join(" ，再试 ")]);
            if (upstream === "200") {
              finish(200, '{"object": "list", "data": [{"id": "demo-large"}]}');
              rows.push(["ok", "[界面] 下拉框里出现 demo-large"]);
            } else if (upstream === "401") {
              rows.push(["err", "[网关] 上游 401：状态码 ≥ 400 原样透传，不做包装"]);
              finish(401, "（上游的原始错误体）", "err");
              rows.push(["warnl", "[界面] 密钥不对，或这个密钥没有列模型的权限（keyRejected）"]);
            } else if (upstream === "404") {
              if (targets.length > 1) {
                rows.push(["", "[网关] /models 给 404，还有下一个目标，继续试 /v1/models"]);
                finish(200, '{"object": "list", "data": [{"id": "demo-large"}]}');
                rows.push(["ok", "[界面] 下拉框里出现 demo-large"]);
              } else {
                rows.push(["err", "[网关] /models 给 404，没有别的目标，原样透传"]);
                finish(404, "（上游的原始错误体）", "err");
                rows.push(["warnl", "[界面] 本地网关未能拉取模型（HTTP 404）"]);
              }
            } else {
              rows.push(["err", "[网关] httpx.HTTPError"]);
              finish(502, '{"error": "连不上上游：ConnectError"}', "err");
              rows.push(["warnl", "[界面] 连不上上游：ConnectError"]);
            }
          }
        }
      } else if (keyKind === "real") {
        rows.push(["", "[客户端] 密钥是可打印 ASCII，且选择“经服务器转发”"]);
        rows.push(["", "[客户端] POST /api/byo/relay-fetch，base_url 必须是 https"]);
        if (baseKey !== "cloud" && baseKey !== "root") {
          rows.push(["err", "[网关] base_url 的协议不是 https，或地址不合法"]);
          rows.push(["err", '{"status": 0, "error": "模型列表请求或对接地址无效"}']);
          rows.push(["warnl", "[界面] 本地网关未能取得模型列表"]);
        } else if (upstream === "200") {
          rows.push(["ok", "[网关] 目标 " + base + "/models 在允许范围内，请求头只放行 5 个"]);
          rows.push(["ok", '{"status": 200, "body": "{\"data\": [{\"id\": \"demo-large\"}]}"}']);
          rows.push(["ok", "[界面] 下拉框里出现 demo-large"]);
        } else if (upstream === "401") {
          rows.push(["err", "[网关] 上游不成功：只回状态码，不回正文"]);
          rows.push(["err", '{"status": 401, "body": ""}']);
          rows.push(["warnl", "[界面] 模型服务拒绝了请求（HTTP 401）"]);
        } else if (upstream === "404") {
          rows.push(["err", '{"status": 404, "body": ""}']);
          rows.push(["", "[界面] parseModelEnvelope 返回 skip，静默跳过"]);
        } else {
          rows.push(["err", '{"status": 0, "error": "连接模型服务失败：ConnectError"}']);
          rows.push(["warnl", "[界面] 本地网关未能取得模型列表"]);
        }
        rows.push(["dim", "[提示] relay-fetch 只在托管模式开放；源码网关会回 403 仅托管客户端可使用模型发现转发"]);
      } else {
        rows.push(["", "[客户端] 密钥框是空的：既不是占位符，也不是真密钥"]);
        rows.push(["", "[客户端] 不进入托管分支，交给旧版本机直连逻辑"]);
        rows.push(["warnl", "[结果] 直连 " + base + "/models，没有 Authorization，多半得到上游的 401"]);
      }
      logLines(C.$("#dLog"), rows);
    }
    ["#dKey", "#dBase", "#dReg", "#dUp"].forEach(function (id) {
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 地址归一化原文 ---------- */
  var URL_NOTES = {
    file: "product/app/src-tauri/src/protocol.rs",
    ref: "endpoint_url() · 提交 1dcc582 的 110–139 行",
    lang: "rs",
    lines: [
      [110, 'pub fn endpoint_url(wire: Wire, base_url: &str) -> Result<String, String> {'],
      [111, "    let base = base_url.trim().trim_end_matches('/');"],
      [112, '    if !(base.starts_with("http://") || base.starts_with("https://")) {'],
      [113, '        return Err("AI base URL must start with http:// or https://".into());'],
      [114, "    }"],
      [115, "    if wire == Wire::OpenAi {"],
      [116, "        // ↓↓ 从 ai.rs::chat_completions_url **逐字**搬来，一个分支都没动。存量自定义模型"],
      [117, "        // 和网关线路全部落这里，URL 因此不可能变。ai.rs 里那三条既有断言现在钉的是这段。"],
      [118, '        if base.ends_with("/chat/completions") {'],
      [119, "            return Ok(base.to_string());"],
      [120, "        }"],
      [121, '        let api_base = if base.ends_with("/v1") || base.contains("/v1/") {'],
      [122, "            base.to_string()"],
      [123, "        } else {"],
      [124, '            format!("{base}/v1")'],
      [125, "        };"],
      [126, '        return Ok(format!("{api_base}/chat/completions"));'],
      [127, "    }"],
      [128, '    for suffix in ["/chat/completions", "/messages", "/responses"] {'],
      [129, "        if let Some(stripped) = base.strip_suffix(suffix) {"],
      [130, '            return Ok(format!("{stripped}{}", wire.path()));'],
      [131, "        }"],
      [132, "    }"],
      [133, '    let api_base = if base.ends_with("/v1") || base.contains("/v1/") {'],
      [134, "        base.to_string()"],
      [135, "    } else {"],
      [136, '        format!("{base}/v1")'],
      [137, "    };"],
      [138, '    Ok(format!("{api_base}{}", wire.path()))'],
      [139, "}"],
    ],
    notes: [
      { line: 111, text: "先去掉首尾空白与末尾的斜杠。用户粘的地址经常带一个结尾的 /。" },
      { line: 115, text: "OpenAI 线路整段是从 ai.rs 逐字搬来的旧逻辑：地址里已经有 /v1 就不再补，否则补一个 /v1，再拼 /chat/completions。" },
      { line: 121, text: "注意判据是“以 /v1 结尾，或者中间含 /v1/”。https://host/v1beta 两条都不满足，会被补成 /v1beta/v1。" },
      { line: 128, text: "另外两条线路先剥掉三种端点后缀，再拼自己的路径。这就是注释里那次“…/chat/completions/v1/messages”故障的修正。" },
      { line: 133, text: "剥完之后同样按 /v1 的有无决定是否补一段。" },
    ],
  };

  /* ---------- 实验 5：地址归一化计算器 ---------- */
  var WIRE_PATH = { openai: "/chat/completions", anthropic: "/messages", xai_responses: "/responses" };

  function endpointUrl(wire, baseUrl) {
    var base = String(baseUrl).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(base)) throw new Error("AI base URL must start with http:// or https://.");
    if (wire === "openai") {
      if (/\/chat\/completions$/.test(base)) return base;
      var apiBase = /\/v1$/.test(base) || base.indexOf("/v1/") >= 0 ? base : base + "/v1";
      return apiBase + "/chat/completions";
    }
    var suffixes = ["/chat/completions", "/messages", "/responses"];
    for (var i = 0; i < suffixes.length; i++) {
      if (base.slice(-suffixes[i].length) === suffixes[i]) return base.slice(0, -suffixes[i].length) + WIRE_PATH[wire];
    }
    var root = /\/v1$/.test(base) || base.indexOf("/v1/") >= 0 ? base : base + "/v1";
    return root + WIRE_PATH[wire];
  }

  function urlLab() {
    function render() {
      var wire = C.$("#uWire").value;
      var base = C.$("#uBase").value;
      var box = C.$("#uOut");
      try {
        box.className = "state-box";
        box.innerHTML = "<strong>" + C.escape(endpointUrl(wire, base)) + "</strong>";
      } catch (error) {
        box.className = "state-box error";
        box.innerHTML = "<strong>Err</strong><p>" + C.escape(error.message) + "</p>";
      }
      logLines(
        C.$("#uHeaders"),
        wire === "anthropic"
          ? [
              ["ok", "x-api-key: <密钥>"],
              ["ok", "anthropic-version: 2023-06-01"],
              ["ok", "anthropic-beta: effort-2025-11-24,interleaved-thinking-2025-05-14"],
              ["dim", "（Bearer 之外，三个头一起发）"],
            ]
          : [["dim", "（无。只发 Authorization: Bearer <密钥>）"]]
      );
    }
    ["#uWire", "#uBase"].forEach(function (id) {
      C.$(id).addEventListener("input", render);
      C.$(id).addEventListener("change", render);
    });
    render();
  }

  /* ---------- 真实环境实验 ---------- */
  var REAL_LAB = {
    intro: "在仓库根目录开一个终端。如果你的 shell 设置了 http_proxy 之类的变量，给每条 curl 都加上 --noproxy '*'。整个实验不启动任何模型。",
    steps: [
      {
        title: "用一个全新的临时数据目录，在 8799 端口启动源码网关",
        cmd: "mkdir -p /tmp/ol-lab/appdata4 /tmp/ol-lab/skills4\nPYTHONDONTWRITEBYTECODE=1 PORT=8799 \\\nUPSTREAM_BASE=http://127.0.0.1:9901/v1 UPSTREAM_KEY=fake UPSTREAM_MODEL=fake-echo \\\nOPENLUMIND_APPDATA=/tmp/ol-lab/appdata4 OPENLUMIND_SKILLS_DIR=/tmp/ol-lab/skills4 \\\nbash product/local_brain_gateway/run_local.sh",
        expect: "INFO:     Started server process [87741]\nINFO:     Waiting for application startup.\nINFO:     Application startup complete.\nINFO:     Uvicorn running on http://127.0.0.1:8799 (Press CTRL+C to quit)",
        expectLabel: "实际输出",
        note: "数据目录是全新的，所以接下来的输出可以逐字对照。这是非托管模式（没设 OPENLUMIND_MANAGED_RUNTIME），校验更宽松，密钥的处理方式也不同。",
      },
      {
        title: "一开始，注册表里有什么",
        cmd: "curl --noproxy '*' -s http://127.0.0.1:8799/api/custom-models | python3 -m json.tool",
        expect:
          "{\n    \"items\": [\n        {\n            \"id\": \"custom:magpie-local\",\n            \"group\": \"magpie\",\n            \"name\": \"fake-echo\",\n" +
          "            \"baseUrl\": \"http://127.0.0.1:8787\",\n            \"protocol\": \"openai\",\n            \"reportedContext\": 400000,\n" +
          "            \"apiKey\": \"\",\n            \"hasUpstream\": false,\n            \"hasUpstreamKey\": false\n        }\n    ],\n    \"active\": \"custom:magpie-local\"\n}",
        expectLabel: "实际输出（经 python3 -m json.tool 排版）",
        note: "非托管模式一开始就带一条默认条目（models.py 的 DEFAULT_MODEL），它来自三个 UPSTREAM_* 环境变量。apiKey 是空串：redact() 永远不回显密钥。",
      },
      {
        title: "新增一条模型",
        cmd: "curl --noproxy '*' -s -X POST http://127.0.0.1:8799/api/custom-models \\\n  -H 'content-type: application/json' \\\n  -d '{\"id\":\"demo\",\"name\":\"Demo\",\"group\":\"测试\",\"baseUrl\":\"https://api.example.com/v1\",\"upstreamModel\":\"demo-large\",\"protocol\":\"openai\",\"reportedContext\":128000,\"upstreamKey\":\"sk-demo-not-a-real-key\"}'",
        expect:
          "{\"ok\":true,\"model\":{\"id\":\"custom:demo\",\"group\":\"测试\",\"name\":\"Demo\",\"baseUrl\":\"http://127.0.0.1:8799\"," +
          "\"protocol\":\"openai\",\"reportedContext\":128000,\"upstreamModel\":\"demo-large\",\"apiKey\":\"\",\"hasUpstream\":true,\"hasUpstreamKey\":true}}",
        expectLabel: "实际输出",
        note: "观察点：id 被补上 custom: 前缀；baseUrl 被改写成网关自己的地址（8799 来自 PORT 环境变量）；回显里没有 upstreamKey，只有 hasUpstreamKey: true。非托管模式下 redact() 连 upstreamBase 也藏了起来。",
      },
      {
        title: "看一眼磁盘上的文件",
        cmd: "ls -l /tmp/ol-lab/appdata4/custom-models.json\ncat /tmp/ol-lab/appdata4/custom-models.json",
        expect:
          "-rw-------  1 luobinger  wheel  625 Dec  5 08:59 /tmp/ol-lab/appdata4/custom-models.json\n{\n  \"items\": [\n    {\n      \"id\": \"custom:magpie-local\",\n" +
          "      …\n    },\n    {\n      \"id\": \"custom:demo\",\n      \"group\": \"测试\",\n      \"name\": \"Demo\",\n      \"baseUrl\": \"http://127.0.0.1:8799\",\n" +
          "      \"protocol\": \"openai\",\n      \"reportedContext\": 128000,\n      \"upstreamBase\": \"https://api.example.com/v1\",\n" +
          "      \"upstreamModel\": \"demo-large\",\n      \"apiKey\": \"\",\n      \"upstreamKey\": \"sk-demo-not-a-real-key\"\n    }\n  ],\n  \"active\": \"custom:magpie-local\"\n}",
        expectLabel: "实际输出（第一条目从略）",
        note: "两点值得注意：权限是 -rw-------，也就是 0600；非托管模式下密钥以明文留在注册表里。随包应用运行在托管模式，密钥会进凭据库，这里只剩一个 credentialRef。",
      },
      {
        title: "三个会被拒绝的保存",
        cmd: "G=http://127.0.0.1:8799\ncurl --noproxy '*' -s -X POST $G/api/custom-models -H 'content-type: application/json' -d '{\"name\":\"NoId\",\"baseUrl\":\"https://api.example.com/v1\"}'; echo\ncurl --noproxy '*' -s -X POST $G/api/custom-models -H 'content-type: application/json' -d '{\"id\":\"q\",\"baseUrl\":\"https://a.example/v1?x=1\"}'; echo\ncurl --noproxy '*' -s -X POST $G/api/custom-models -H 'content-type: application/json' -d '{\"id\":\"demo\",\"baseUrl\":\"https://api.example.com/v1\",\"upstreamKey\":\"sk-another\",\"clearUpstreamKey\":true}'; echo",
        expect:
          "{\"ok\":false,\"error\":\"id required\"}\n" +
          "{\"ok\":false,\"error\":\"上游地址必须是无账号、查询参数或片段的 HTTP(S) URL\"}\n" +
          "{\"ok\":false,\"error\":\"不能同时设置和清空上游密钥\"}",
        expectLabel: "实际输出（三行，HTTP 状态码都是 400）",
        note: "对照 models.py 的 189、84、237 行。这些文案就是界面弹窗里“模型配置未保存 (400)：”后面的那一句话。",
      },
      {
        title: "把它设为当前模型，再看模型清单",
        cmd: "curl --noproxy '*' -s -X POST $G/api/custom-models/active -H 'content-type: application/json' -d '{\"id\":\"custom:demo\"}'\ncurl --noproxy '*' -s $G/v1/models",
        expect:
          "{\"ok\":true,\"data\":{\"items\":[…],\"active\":\"custom:demo\"}}\n" +
          "{\"object\":\"list\",\"data\":[{\"id\":\"fake-echo\",\"object\":\"model\",\"owned_by\":\"magpie\",\"context_window\":400000,\"display_name\":\"fake-echo\",\"billing_mode\":\"rate\",\"local_id\":\"custom:magpie-local\"}," +
          "{\"id\":\"Demo\",\"object\":\"model\",\"owned_by\":\"测试\",\"context_window\":128000,\"display_name\":\"Demo\",\"billing_mode\":\"rate\",\"local_id\":\"custom:demo\"}]}",
        expectLabel: "实际输出（第一行的 items 从略）",
        note: "清单里的 id 是显示名（Demo），不是 custom:demo。客户端选中后把名字写进请求体的 model 字段，网关再按名字找回条目。",
      },
      {
        title: "删除，再删除一次不存在的",
        cmd: "curl --noproxy '*' -s -X DELETE $G/api/custom-models/custom:demo\ncurl --noproxy '*' -s -X DELETE $G/api/custom-models/custom:nope",
        expect: "{\"ok\":true,\"data\":{\"items\":[…],\"active\":\"custom:magpie-local\"}}",
        expectLabel: "实际输出（两次都返回这一行，items 从略）",
        note: "删除不存在的 id 也返回 ok：remove_model() 对找不到的 id 不报错，删除是幂等的。删掉的正好是当前激活的条目时，active 自动落到剩下的第一条。",
      },
      {
        title: "收尾",
        cmd: "（在网关的终端按 Ctrl+C 停止）\nrm -rf /tmp/ol-lab/appdata4 /tmp/ol-lab/skills4",
        note: "临时数据目录里留着演示用的假密钥，实验完就删掉。",
      },
    ],
  };

  /* ---------- 检验理解 ---------- */
  var PREDICT = {
    q: "先猜一猜：写注册表 JSON 的那一步失败了，刚刚存进凭据库的新密钥会怎样？",
    options: [
      { label: "留着，下次保存还能接着用", ok: false, why: "留着就会产生一个没有任何条目引用的孤儿密钥，而且永远不会被回收。" },
      { label: "立刻删掉，注册表保持原样", ok: true, why: "_save() 抛错后，except 分支先 credentials.remove(new_ref) 再 raise。三处状态回到保存之前，旧条目照常可用。" },
      { label: "把旧密钥删掉，顶替上去", ok: false, why: "旧密钥仍然被注册表里的旧条目引用。删掉它，正在使用的模型会立刻失效。" },
    ],
  };

  var QUIZ = [
    {
      q: "托管模式下，界面保存模型时，云端密钥被写到哪里？",
      options: ["custom-models.json 的 upstreamKey 字段", "model-credentials.json，注册表里只留一个引用", "浏览器的 localStorage"],
      answer: 1,
      why: "托管模式用 credentials.store(secret) 得到一个 model:<uuid4> 引用，条目里只记 credentialRef。localStorage 里只有 safe() 之后的结果。",
    },
    {
      q: "编辑一个已保存的模型，密钥框显示 ••••••••（已保存）。此时点“拉取模型”，网关怎样拿到真密钥？",
      options: ["要求用户重新输入一次", "按请求头里的对接地址回注册表精确匹配，再用 credentialRef 读凭据库", "从浏览器的 localStorage 里读出来"],
      answer: 1,
      why: "界面发的是纯 ASCII 的 x-ide-byo-key: ****。网关的 _probe_key() 认出它是占位符，按 upstreamBase 在注册表里找同地址的条目，再 resolve_upstream_key()。",
    },
    {
      q: "用户把 https://x.com/v1/chat/completions 粘进地址框，线路选了 anthropic。endpoint_url 返回什么？",
      options: ["https://x.com/v1/chat/completions/v1/messages", "https://x.com/v1/messages", "返回错误，要求用户改地址"],
      answer: 1,
      why: "非 OpenAI 线路先剥掉 /chat/completions 后缀，剩下 https://x.com/v1，再拼上 anthropic 的 /messages。",
    },
    {
      q: "源码网关（非托管模式）上，下面哪一项不会导致保存失败？",
      options: ["id 为空", "上游地址是网关自己", "reportedContext 是 0"],
      answer: 1,
      why: "“不能使用本机网关地址”与“不支持的模型协议”都包在 if managed() 里，源码运行时被放行；id 为空和上下文窗口不是正整数在两种模式下都报错。",
    },
  ];

  var DIAGNOSE = {
    symptom: "装包验收（2026-12-03）：在设置页保存一个新模型，弹窗只有一行“模型配置未保存 (400)”，没有任何原因。",
    intro: "网关日志里明明写着原因。问题出在哪一段？",
    evidence:
      "[界面]      alert: 模型配置未保存 (400)\n" +
      "[网关]      POST /api/custom-models  400\n" +
      '            {"ok": false, "error": "请填写真实云端模型地址，不能使用本机网关地址"}\n' +
      '[store]     request(): detail = payload.detail || ""',
    question: "界面上看不到原因，是因为哪一项？",
    choices: [
      { label: "网关没有返回错误原因。", ok: false, why: "日志的第二行就是原因，它一直在响应体里。" },
      {
        label: "客户端只读了 payload.detail，而 upsert 路由把原因放在 payload.error 里。",
        ok: true,
        why: "FastAPI 的 HTTPException 用 detail，local_api.py 自己捕获异常后回的是 error。只读 detail 的话第二类永远是空。ol_model_store.js 的 request() 改成 payload.detail || payload.error 后解决。",
      },
      { label: "上游地址里带了查询参数。", ok: false, why: "那种情况网关回的是另一句文案：上游地址必须是无账号、查询参数或片段的 HTTP(S) URL。" },
      { label: "请求在途中被代理改写，响应体丢了。", ok: false, why: "界面能显示 400，说明响应完整到达了客户端，只是字段读错了。" },
    ],
    resolved:
      "修正：request() 同时读 detail 与 error。而这次保存失败的真正原因——上游地址填成了网关自己——可以在上面的实验 1 里复现：把对接地址改成 http://127.0.0.1:8787 再保存。",
  };
})();
