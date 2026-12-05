/* 第 02 章 · 建立工程地基
   行号与代码片段以提交 1dcc582 为准。 */
(function () {
  "use strict";
  var C = window.OLCourse;
  var F = window.OLFig;
  C.ready(init);

  function init() {
    packageFigure();
    C.codeNotes(C.$("#codeLock"), LOCK_NOTES);
    lockLab();
    fetchSequence();
    loopLab();
    devPipeline();
    C.labReal(C.$("#realLab2"), REAL_LAB);
    C.quiz(C.$("#quiz2"), QUIZ);
    C.diagnose(C.$("#diag2"), DIAGNOSE);
    C.codeNotes(C.$("#codeRunLocal"), RUN_LOCAL);
  }

  /* ---------- 图 2-1：应用包的组成 ---------- */
  var PKG = {
    app: {
      title: "OpenLumind.app",
      from: "安装到 <code>~/Applications/OpenLumind.app</code>。由 <code>pnpm tauri build</code> 产出，再由 <code>install_app.sh install</code> 换入。",
      how: "由三部分拼成：主程序、前端 dist、随包二进制与资源。构建只支持 Apple 芯片的 macOS。",
    },
    main: {
      title: "主程序",
      from: "<code>product/app/src-tauri</code>，crate 名 <code>michael-ide</code>。",
      how: "以 <code>--locked</code> 编译。签名身份由 <code>APPLE_SIGNING_IDENTITY</code> 传入，默认是 <code>Lumind Local Signing</code>；验证时会检查 bundle id、签名链，以及每一个嵌入的可执行文件。",
    },
    dist: {
      title: "前端 dist",
      from: "固定快照 <code>frontend-baseline.zip</code>，加上 <code>product/release</code> 下的维护模块与补丁。",
      how: "<code>prepare_dist.sh</code> 先校验快照的 SHA-256，再物化、打补丁、拷入 <code>ol_*.js</code>，最后逐项核对加载顺序。任何锚点不匹配都会让构建失败。",
    },
    side: {
      title: "随包二进制与资源",
      from: "三个 sidecar，加上一批资源文件。",
      how: "<code>tauri.browser-bridge.conf.json</code> 把三个 <code>externalBin</code> 和浏览器扩展目录列进包。",
    },
    n1: {
      title: "src-tauri/src",
      from: "66 个 Rust 源文件（含 <code>main.rs</code> 与测试辅助），入口是 <code>lib.rs</code> 的 <code>run()</code>。",
      how: "编译进主程序。命令注册在 <code>generate_handler!</code>，提交 1dcc582 时共 356 条。",
    },
    n2: {
      title: "固定快照",
      from: "<code>product/release/frontend-baseline.zip</code>，摘要记录在 <code>frontend-baseline.sha256</code>。",
      how: "共 295 个文件。物化时逐个成员拒绝绝对路径、<code>..</code>、符号链接和重复条目。",
    },
    n3: {
      title: "维护模块与补丁",
      from: "<code>product/release/frontend/ol_*.js</code>、<code>managed_bootstrap/</code> 与各个 <code>patch_*.py</code>。",
      how: "补丁用精确锚点改写快照里的代码；锚点数量不是 1 就报错退出，绝不静默跳过。",
    },
    n4: {
      title: "本地网关",
      from: "<code>local_brain_gateway</code> + <code>recon/mse</code> + <code>recon/protocol</code> + <code>server/prompts</code> + <code>server/knowledge</code> + <code>bundled_skills</code>。",
      how: "<code>build_brain.py</code> 生成资源清单，再由 PyInstaller 冻结成 <code>openlumind-brain</code>。",
    },
    n5: {
      title: "浏览器桥 host",
      from: "<code>product/openlumind_browser/native_host.py</code>。",
      how: "PyInstaller <code>--onefile</code>，随包还带上 Chrome 扩展。",
    },
    n6: {
      title: "自动化服务",
      from: "<code>product/app/automation-framework</code>，crate 名 <code>rust-automation-framework</code>。",
      how: "<code>cargo build --release --features \"system browser\" --bin automation-server</code>，产物拷进 <code>src-tauri/binaries</code>。",
    },
    n7: {
      title: "提示词 · 知识 · 技能",
      from: "<code>server/prompts</code>、<code>server/knowledge</code>、<code>bundled_skills</code>、<code>zh_terms.json</code>。",
      how: "作为网关的资源一起冻结：28 个模块的提示词图、144 条工具定义、195 篇知识、89 个随包技能。",
    },
  };

  function packageFigure() {
    var fig = F.flow(C.$("#pkgFig"), {
      w: 1040,
      h: 520,
      dim: false,
      label: "应用包的组成与来源",
      nodes: [
        { id: "app", x: 360, y: 18, w: 320, h: 70, title: "OpenLumind.app", sub: "已安装的应用包", tiny: "~/Applications/OpenLumind.app" },
        { id: "main", x: 40, y: 150, w: 250, h: 84, title: "主程序", sub: "Rust / Tauri", tiny: "michael-ide" },
        { id: "dist", x: 320, y: 150, w: 310, h: 84, title: "前端 dist", sub: "固定快照 + 维护模块", tiny: "product/app/dist" },
        { id: "side", x: 660, y: 150, w: 340, h: 84, title: "随包二进制与资源", sub: "sidecar · host · resources" },
        { id: "n1", x: 40, y: 310, w: 250, h: 80, title: "src-tauri/src", sub: "66 个 Rust 源文件", tiny: "cargo build --locked" },
        { id: "n2", x: 320, y: 310, w: 145, h: 80, title: "固定快照", sub: "frontend-baseline.zip", tiny: "SHA-256 校验" },
        { id: "n3", x: 485, y: 310, w: 145, h: 80, title: "维护模块", sub: "ol_*.js · patch_*.py", tiny: "prepare_dist.sh" },
        { id: "n4", x: 660, y: 310, w: 162, h: 80, title: "本地网关", sub: "local_brain_gateway", tiny: "→ openlumind-brain" },
        { id: "n5", x: 838, y: 310, w: 162, h: 80, title: "浏览器桥 host", sub: "openlumind_browser", tiny: "→ browser-host" },
        { id: "n6", x: 660, y: 418, w: 162, h: 80, title: "自动化服务", sub: "automation-framework", tiny: "→ automation-server" },
        { id: "n7", x: 838, y: 418, w: 162, h: 80, title: "提示词 · 知识", sub: "prompts · knowledge", tiny: "bundled_skills" },
      ],
      edges: [
        { from: "main", to: "app" },
        { from: "dist", to: "app" },
        { from: "side", to: "app" },
        { from: "n1", to: "main" },
        { from: "n2", to: "dist", p1: [392, 310], p2: [405, 234], via: [[392, 262]] },
        { from: "n3", to: "dist", p1: [557, 310], p2: [545, 234], via: [[557, 262]] },
        { from: "n4", to: "side", p1: [741, 310], p2: [730, 234], via: [[741, 262]] },
        { from: "n5", to: "side", p1: [919, 310], p2: [930, 234], via: [[919, 262]] },
        { from: "n6", to: "side", p1: [660, 458], p2: [700, 234], via: [[640, 458], [640, 262], [700, 262]] },
        { from: "n7", to: "side", p1: [1000, 458], p2: [960, 234], via: [[1018, 458], [1018, 262], [960, 262]] },
      ],
      onPick: function (id) {
        show(id);
        fig.set([id]);
      },
      onPickEdge: function (index, edge) {
        show(edge.from);
        fig.set([edge.from, edge.to]);
      },
    });
    function show(id) {
      var item = PKG[id];
      C.$("#pkgDetail").innerHTML =
        "<strong class='title'>" + item.title + "</strong>" +
        "<p><b>来自：</b>" + item.from + "</p>" +
        "<p><b>怎么进去的：</b>" + item.how + "</p>";
    }
    show("app");
    fig.set(["app"]);
  }

  /* ---------- 版本清单 ---------- */
  var LOCK_NOTES = {
    file: "product/scripts/brain-build-requirements.txt",
    ref: "提交 1dcc582 的 1–12 行",
    lang: "txt",
    lines: [
      [1, "# Runtime versions taken from the working gateway venv; freezer from PyPI."],
      [2, "cryptography==50.0.2"],
      [3, "fastapi==0.165.0"],
      [4, "httpx==0.29.0"],
      [5, "uvicorn==0.55.0"],
      [6, "pyinstaller==6.22.3"],
      [7, "keyring==25.7.0"],
      [8, "jaraco-classes==3.4.0"],
      [9, "jaraco-context==6.1.2"],
      [10, "jaraco-functools==4.6.0"],
      [11, "more-itertools==11.2.1"],
      [12, "# Transitive dependencies resolved in the isolated macOS arm64 build venv."],
    ],
    notes: [
      { line: 2, text: "每一行都是“包名==确切版本”，没有范围。构建虚拟环境用 uv pip sync 安装，装出来的就是这一份。" },
      { line: 3, text: "源码运行的 requirements.txt 里只写了 fastapi，没有版本；这里是把某次可用的环境固定下来的结果。" },
      { line: 6, text: "连冻结工具自己的版本也钉死。PyInstaller 的行为在不同版本间会变，所以它也是依赖的一部分。" },
      { line: 12, text: "直接依赖的传递依赖同样逐个列出，并在隔离的构建环境里解析。清单一共约 30 行。" },
    ],
  };

  /* ---------- 锁定哨兵 ---------- */
  var CASES = [
    {
      id: "js",
      lines: [
        ["[build] pnpm install --frozen-lockfile", "dim"],
        ["ERR  锁文件与 package.json 不一致，拒绝安装", "err"],
        ["[build] 构建在第一步终止", "err"],
      ],
      explain: ["甲被拦下", "冻结模式下，pnpm 只使用锁文件里记录的解析结果。声明一旦对不上就报错，而不是悄悄改写锁文件。修正方法是在本地重新生成 pnpm-lock.yaml，并与 package.json 一起提交。", "warn"],
    },
    {
      id: "rs",
      lines: [
        ["[build] cargo build --locked", "dim"],
        ["ERR  Cargo.lock 需要更新，但传入了 --locked", "err"],
        ["[build] 编译不会开始", "err"],
      ],
      explain: ["乙被拦下", "--locked 的意思是：依赖图如果与 Cargo.lock 不一致，宁可失败也不改动锁文件。新依赖要先在本地解析并提交更新后的 Cargo.lock。", "warn"],
    },
    {
      id: "py",
      lines: [
        ["[build] uv pip sync brain-build-requirements.txt", "dim"],
        ["WARN  清单里出现了版本范围 fastapi>=0.165.0", "warnl"],
        ["[build] 照常安装；今天装到哪个版本，取决于今天的解析结果", ""],
      ],
      explain: ["丙不会被拦下", "这正是危险之处：没有闸会报错，但“这份提交冻结出来的是哪个版本”从此无据可查。保持每个包都是“==确切版本”，靠评审守住。", "warn"],
    },
    {
      id: "ci",
      lines: [
        ["[build] node -v → v20.x", "warnl"],
        ["WARN  持续集成钉的是 Node 26.13.0", "warnl"],
        ["[build] 本机与 CI 的差异，锁文件管不到", ""],
      ],
      explain: ["丁也不会被拦下", "锁文件锁定的是依赖包，不是解释器和编译器本身。CI 的工作流文件把 Node、pnpm、uv、Rust 的版本写死；想与本课程对齐，先把工具链版本对上。", "warn"],
    },
  ];

  function lockLab() {
    var log = C.$("#lockLog");
    var panel = C.$("#lockExplain");
    function render() {
      var checked = C.$$("[data-case]").filter(function (box) {
        return box.checked;
      });
      var active = CASES.filter(function (item) {
        return checked.some(function (box) {
          return box.getAttribute("data-case") === item.id;
        });
      });
      log.innerHTML = "";
      var html = ['<span class="dim">[build] install_app.sh build</span>'];
      if (!active.length) {
        html.push('<span class="ok">OK  pnpm install --frozen-lockfile</span>');
        html.push('<span class="ok">OK  uv pip sync brain-build-requirements.txt</span>');
        html.push('<span class="ok">OK  cargo build --locked</span>');
        html.push('<span class="dim">[build] 继续后续步骤…</span>');
      } else {
        active.forEach(function (item) {
          item.lines.forEach(function (line) {
            html.push('<span class="' + line[1] + '">' + C.escape(line[0]) + "</span>");
          });
        });
      }
      log.innerHTML = html.join("\n");
      panel.innerHTML = active.length
        ? active
            .map(function (item) {
              return '<div class="state-box ' + item.explain[2] + '"><b>' + item.explain[0] + "。</b>" + item.explain[1] + "</div>";
            })
            .join("")
        : '<div class="state-box">什么都没改：三道闸全部通过，构建继续往下走。</div>';
    }
    C.$$("[data-case]").forEach(function (box) {
      box.addEventListener("change", render);
    });
    render();
  }

  /* ---------- 图 2-2：web_fetch 的时序 ---------- */
  var FETCH = [
    { from: "js", to: "rs", label: 'invoke("web_fetch")', note: "经 Tauri IPC 进入 Rust。界面线程立刻返回，不会在这里等结果。" },
    { from: "rs", to: "pool", label: "spawn_blocking(DNS 解析)", note: "域名解析是可能长时间阻塞的系统调用，交给阻塞线程池，异步任务继续干别的。" },
    { from: "net", to: "pool", label: "地址（最多等 5 秒）", note: "外面套着 5 秒超时。到点还没解析出来就失败，不会无限期占用线程。" },
    { from: "pool", to: "rs", label: "IP 地址列表", note: "解析结果回到异步任务，接下来逐个地址做校验。" },
    { from: "rs", to: "rs", label: "逐个地址过 ip_fetch_allowed", note: "只拦链路本地、广播、未指定、文档、组播和 0.x 地址；回环与私网是放行的，函数上方的注释已经过时。" },
    { from: "rs", to: "net", label: "HTTP 请求（连接 6 秒，总 15 秒）", note: "只允许 http 与 https。重定向逐跳重新解析和校验，最多 5 跳。" },
    { from: "net", to: "rs", label: "200，或 403 / 503 / 429", note: "后三种状态码会触发回退：改用无头浏览器再抓一次。" },
    { from: "rs", to: "js", label: "正文（截到 24,000 字符）", note: "结果经 IPC 回到界面。整个过程里，界面线程一直在正常绘制。" },
  ];

  function fetchSequence() {
    var seq = F.sequence(C.$("#fetchSeq"), {
      actors: [
        { id: "js", name: "界面脚本", sub: "事件循环" },
        { id: "rs", name: "Rust 命令", sub: "异步任务" },
        { id: "pool", name: "阻塞线程池", sub: "spawn_blocking" },
        { id: "net", name: "目标网站", sub: "DNS · HTTP" },
      ],
      steps: FETCH,
      bands: [
        { from: 0, to: 3, label: "解析" },
        { from: 4, to: 6, label: "校验与请求" },
        { from: 7, to: 7, label: "返回" },
      ],
      label: "一次 web_fetch 的时序",
      onPick: function (index) {
        seq.set(index);
        var step = FETCH[index];
        C.$("#fetchDetail").innerHTML =
          "<strong class='title'>" + (index + 1) + ". " + C.escape(step.label) + "</strong><p>" + step.note + "</p>";
      },
    });
    seq.set(0);
    C.$("#fetchDetail").innerHTML =
      "<strong class='title'>1. " + C.escape(FETCH[0].label) + "</strong><p>" + FETCH[0].note + "</p>";
  }

  /* ---------- 事件循环实验 ---------- */
  function loopLab() {
    var frames = 0;
    var framesEl = C.$("#loopFrames");
    var bar = C.$("#loopBar");
    var statusEl = C.$("#loopStatus");
    var log = C.$("#loopLog");
    var busy = false;
    function tick() {
      frames++;
      framesEl.textContent = frames;
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    function line(text, cls) {
      var span = document.createElement("div");
      if (cls) span.className = cls;
      span.textContent = text;
      log.appendChild(span);
      while (log.childNodes.length > 9) log.removeChild(log.firstChild);
    }
    C.$("#loopSync").addEventListener("click", function () {
      if (busy) return;
      busy = true;
      var before = frames;
      statusEl.textContent = "即将同步阻塞…";
      bar.style.width = "0%";
      void bar.offsetWidth;
      var started = performance.now();
      while (performance.now() - started < 700) {
        /* 什么都不做，只是占着线程 */
      }
      var held = Math.round(performance.now() - started);
      var after = frames;
      framesEl.textContent = frames;
      statusEl.textContent = "已恢复";
      bar.style.width = "100%";
      busy = false;
      line("同步忙等 " + held + " 毫秒：帧计数 " + before + " → " + after + "，期间绘制了 " + (after - before) + " 帧。", "err");
      C.$("#loopNote").textContent =
        "计数器不是变慢了，而是完全停住：浏览器只有等这段代码跑完，才有机会执行下一帧的回调。" +
        "在 WebView 里，这就是界面卡死的来源。";
    });
    C.$("#loopAsync").addEventListener("click", function () {
      if (busy) return;
      busy = true;
      var before = frames;
      statusEl.textContent = "等待中（界面照常绘制）";
      bar.style.width = "0%";
      var started = performance.now();
      setTimeout(function () {
        var held = Math.round(performance.now() - started);
        var after = frames;
        statusEl.textContent = "已恢复";
        bar.style.width = "100%";
        busy = false;
        line("异步等待 " + held + " 毫秒：帧计数 " + before + " → " + after + "，期间绘制了 " + (after - before) + " 帧。", "ok");
        C.$("#loopNote").textContent =
          "同样的 700 毫秒，这一次事件循环是空的，每一帧都能按时执行。Rust 里的 spawn_blocking 与 Python 里的 asyncio，解决的也是同一类问题：别让等待占住干活的那条线程。";
      }, 700);
    });
    C.predict(C.$("#predictLoop"), {
      q: "先猜一猜：同步忙等的 700 毫秒里，帧计数器会怎样？",
      options: [
        { label: "照常跳动", ok: false, why: "计数器靠 requestAnimationFrame 更新，而回调必须排在当前这段脚本之后。" },
        { label: "完全停住，等代码跑完才继续", ok: true, why: "单线程事件循环同一时刻只做一件事。同步代码不结束，绘制回调就进不来。" },
        { label: "计数器归零", ok: false, why: "阻塞不会丢失状态，只是推迟了回调。" },
      ],
    });
  }

  /* ---------- 图 2-3：install_app.sh dev ---------- */
  var DEV = [
    ["prepare", "生成 dist", "prepare_dist.sh", "固定快照物化、打补丁、校验加载顺序。dev 与 preview 都先把这一步做完，避免接到旧的产物。"],
    ["build", "debug 构建", "tauri build --debug", "带上一段内联配置：identifier 为 ai.openlumind.dev，productName 为 OpenLumind Dev。产物在 product/app/target/debug/bundle/macos/ 下。"],
    ["verify", "验签与核对", "codesign · PlistBuddy", "先 codesign --verify --deep --strict，再用 PlistBuddy 读出 CFBundleIdentifier，必须等于 ai.openlumind.dev。"],
    ["check", "资源自检", "--check-resources", "直接运行包里的 openlumind-brain --check-resources，确认提示词、知识、技能这些资源真的进了包。"],
  ];

  function devPipeline() {
    var fig = F.pipeline(C.$("#devFig"), {
      w: 1040,
      stages: DEV.map(function (stage) {
        return { id: stage[0], title: stage[1], sub: stage[2] };
      }),
      label: "install_app.sh dev 的四个步骤",
      onPick: function (id, index) {
        var stage = DEV[index];
        C.$("#devDetail").innerHTML =
          "<strong class='title'>" + stage[1] + " · <code>" + stage[2] + "</code></strong><p>" + stage[3] + "</p>";
        fig.set(index);
      },
    });
    C.$("#devDetail").innerHTML =
      "<strong class='title'>" + DEV[0][1] + " · <code>" + DEV[0][2] + "</code></strong><p>" + DEV[0][3] + "</p>";
    fig.set(0);
  }

  /* ---------- 真实环境实验 ---------- */
  var REAL_LAB = {
    intro: "以下命令在仓库根目录执行。只有第 2 步会在仓库里生成一个被 git 忽略的 .venv 目录，其余都是读取。",
    steps: [
      {
        title: "对齐工具链版本",
        cmd: "node -v && pnpm -v && uv --version && rustc --version && python3 --version",
        expect:
          "v26.13.0\n12.15.0\nuv 0.12.3 (… aarch64-apple-darwin)\nrustc 1.100.1 (… 2026-11-25)\nPython 3.12.13",
        expectLabel: "2026-12-05 在一台 Apple 芯片 Mac 上的实际输出",
        note: "这五个版本与持续集成里钉死的版本一致。不一致也不一定出错，但排查问题时先对齐它们。",
      },
      {
        title: "按 CI 的做法建网关虚拟环境",
        cmd: "python3 -m venv product/local_brain_gateway/.venv && product/local_brain_gateway/.venv/bin/pip install -r product/local_brain_gateway/requirements.txt",
        expect: "Successfully installed cryptography … fastapi … httpx … keyring … uvicorn …",
        expectLabel: "示意",
        note: "需要联网。这里装的是源码运行用的 requirements.txt，没有钉版本；发布构建用的是另一份钉死的清单。",
      },
      {
        title: "看一眼 8787 端口上有没有人",
        cmd: "lsof -nP -iTCP:8787 -sTCP:LISTEN",
        expect: "openlumind  12345  luobinger  9u  IPv4  0x…  0t0  TCP  127.0.0.1:8787 (LISTEN)",
        expectLabel: "示意：已安装的应用正在运行时",
        note: "没有任何输出说明端口是空的。如果有输出，那多半是已安装应用的随包网关——不要去结束它，下一步换个端口。",
      },
      {
        title: "在另一个端口前台启动源码网关",
        cmd: "PORT=8799 bash product/local_brain_gateway/run_local.sh",
        expect: "INFO:     Started server process […]\nINFO:     Waiting for application startup.\nINFO:     Application startup complete.\nINFO:     Uvicorn running on http://127.0.0.1:8799 (Press CTRL+C to quit)",
        expectLabel: "示意",
        note: "它在前台运行，改完源码要先 Ctrl+C 再重启。数据默认写到 ai.openlumind.dev 目录，与正式应用分开。",
      },
      {
        title: "探活",
        cmd: "curl -s http://127.0.0.1:8799/health | python3 -m json.tool",
        expect:
          '{\n  "status": "ok",\n  "gateway": "…",\n  "prompts": …,\n  "knowledge_chunks": 2046,\n  "tools": 144,\n  "version": …,\n  "managed": false,\n  "runtime_protocol": 1,\n  "pid": …\n}',
        expectLabel: "按源码推断的形态，字段值以你的环境为准",
        note: "观察 managed 字段：源码网关是 false，所以响应里没有 proof，也不会要求 x-openlumind-token。",
      },
    ],
    safety: "实验结束后 Ctrl+C 停掉源码网关。不要对 8787 端口上的进程发送信号——那可能是已安装应用的网关，桌面壳发现它退出会尝试重启。",
  };

  /* ---------- 测验与诊断 ---------- */
  var QUIZ = [
    {
      q: "正式安装包里的前端 dist 是从哪里来的？",
      options: ["product/app/src 下的 React 与 JS 源码", "固定快照加 product/release 下的维护模块与补丁", "source-release 目录的极简界面"],
      answer: 1,
      why: "prepare_dist.sh 从经 SHA-256 校验的快照物化 dist，再叠加维护模块。另外两个目录都不是正式前端的构建输入。",
    },
    {
      q: "pnpm install --frozen-lockfile 在什么情况下会失败？",
      options: ["只要网络不通", "锁文件与 package.json 不一致", "只要 package.json 改过任何字段"],
      answer: 1,
      why: "冻结模式只使用锁文件里的解析结果。改了依赖声明却没更新锁文件，它就报错，而不是悄悄改锁。",
    },
    {
      q: "web_fetch 的 DNS 解析为什么要放进 spawn_blocking？",
      options: ["为了利用多核提高吞吐", "域名解析可能长时间阻塞，放在异步任务里会卡住运行时的工作线程", "因为只有阻塞线程池能访问网络"],
      answer: 1,
      why: "阻塞调用放在异步任务里会占住工作线程。放进阻塞线程池并套上 5 秒超时后，异步任务可以继续处理别的事。",
    },
    {
      q: "开发包与正式包怎样做到互不影响？",
      options: ["开发包不写任何文件", "它们用不同的 bundle identifier，数据目录也各自独立", "开发包运行时会先关闭正式包"],
      answer: 1,
      why: "dev 构建的 identifier 是 ai.openlumind.dev，源码网关的数据目录也默认指向 .dev。两者可以同时存在。",
    },
  ];

  var DIAGNOSE = {
    symptom: "在仓库根目录执行 ./openlumind.sh，网关没有启动，终端打印一行提示后退出。",
    intro: "终端输出如下：",
    evidence: "$ ./openlumind.sh\n[local-brain-gateway] port 8787 occupied; stop your own foreground process or choose another PORT",
    question: "最合理的判断是哪一项？",
    choices: [
      { label: "Python 依赖没有装好，.venv 缺少 fastapi。", ok: false, why: "缺依赖的话报错会来自 Python 的导入阶段。这行提示来自启动脚本自己，在 Python 启动之前就打印了。" },
      {
        label: "8787 端口上已经有一个监听者（很可能是已安装应用的随包网关），脚本拒绝复用。",
        ok: true,
        why: "run_local.sh 第 19–21 行用 lsof 探测端口，被占用就 exit 1。注释写得很清楚：监听者可能属于已安装的应用，不要去查询或向它发信号。",
      },
      { label: "需要用 sudo 运行。", ok: false, why: "绑定 127.0.0.1 上的高端口不需要管理员权限，脚本里也没有任何提权步骤。" },
      { label: "防火墙拦截了回环地址。", ok: false, why: "这一步只是在本机查看端口占用，还没有发生任何网络连接。" },
    ],
    resolved: "修正方法：换一个端口启动，例如 PORT=8799 bash product/local_brain_gateway/run_local.sh。",
  };

  /* ---------- run_local.sh ---------- */
  var RUN_LOCAL = {
    file: "product/local_brain_gateway/run_local.sh",
    ref: "提交 1dcc582 的 1–23 行",
    lang: "sh",
    lines: [
      [1, "#!/usr/bin/env bash"],
      [2, "# Foreground Python source gateway. Restart after edits by stopping this terminal's process first."],
      [3, "set -eu"],
      [4, 'cd "$(dirname "$0")"'],
      [5, "umask 077"],
      [6, "# brain.py uses legacy_resources/prompts and prefers product/server/knowledge."],
      [7, "# Leave PROMPTS_DIR and KNOWLEDGE_DIR unset unless the caller overrides them."],
      [8, 'export OPENLUMIND_APPDATA="${OPENLUMIND_APPDATA:-$HOME/Library/Application Support/ai.openlumind.dev}"'],
      [9, 'export OPENLUMIND_SKILLS_DIR="${OPENLUMIND_SKILLS_DIR:-$HOME/.openlumind/skills}"'],
      [10, "export HOST=127.0.0.1"],
      [11, 'export UPSTREAM_BASE="${UPSTREAM_BASE:-http://127.0.0.1:3425/v1}"'],
      [12, 'export UPSTREAM_KEY="${UPSTREAM_KEY:-magpie}"'],
      [13, 'export UPSTREAM_MODEL="${UPSTREAM_MODEL:-grok/grok-4.7@500k}"'],
      [14, 'export PORT="${PORT:-8787}"'],
      [15, 'export GATEWAY_TRUST_ENV="${GATEWAY_TRUST_ENV:-0}"'],
      [16, ""],
      [17, "# A healthy listener could belong to the installed App. Never query or signal it;"],
      [18, "# uvicorn's bind is still authoritative if a process wins the startup race."],
      [19, 'if lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then'],
      [20, '  echo "[local-brain-gateway] port ${PORT} occupied; stop your own foreground process or choose another PORT" >&2'],
      [21, "  exit 1"],
      [22, "fi"],
      [23, "exec ./.venv/bin/python gateway.py"],
    ],
    notes: [
      { line: 3, text: "任何一步失败、引用未定义变量，脚本立即退出。shell 脚本默认是“出错继续跑”，这两行把它改成失败即停。" },
      { line: 5, text: "之后新建的文件默认只有所有者可读写。网关随后写出的注册表和凭据文件，权限从这个基线开始。" },
      { line: 8, text: "数据目录指向 .dev，与已安装应用的 ai.openlumind 分开。外层已经设过的话，尊重外层。" },
      { line: 11, text: "非托管模式的上游由这三个环境变量决定，可以覆盖。它们只是默认值，不是密钥。" },
      { line: 19, text: "端口被占用就直接退出。上面两行注释解释了原因：占用者可能是已安装的应用，脚本不去动它。" },
      { line: 23, text: "exec 让 Python 进程替换 shell 进程：你在终端按下的 Ctrl+C 会直接送到网关，不会被外层脚本吞掉。" },
    ],
  };
})();
