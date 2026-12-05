/* OpenLumind 交互课堂 · 课程框架
   负责：页面骨架（顶栏/侧栏/翻页）、学习进度、术语表、搜索，
   以及各章复用的实验组件（单步播放器、代码面板、代码导读、预测、诊断、测验）。
   经典脚本（非模块），因此直接双击 file:// 也能打开。 */
(function () {
  "use strict";
  var C = (window.OLCourse = { version: "1.0" });
  var F = window.OLFig;

  /* ---------- 小工具 ---------- */
  function $(selector, root) {
    return (root || document).querySelector(selector);
  }
  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }
  function node(tag, cls, text) {
    var element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    return element;
  }
  C.$ = $;
  C.$$ = $$;
  C.node = node;
  C.escape = function (value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };
  C.fmt = function (value) {
    return Number(value).toLocaleString("zh-CN");
  };
  C.clamp = function (value, low, high) {
    return Math.min(high, Math.max(low, value));
  };
  /* 与网关 enforce_context_budget 同一口径的粗估：ASCII 约 3 字符/Token，CJK 约 1 字符/Token。 */
  C.estimateTokens = function (text) {
    var ascii = 0;
    var cjk = 0;
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code > 0x2e7f) cjk++;
      else if (code > 32) ascii++;
    }
    return Math.ceil(ascii / 3) + cjk;
  };
  C.reduced = false;
  try {
    C.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    C.reduced = false;
  }

  var toastTimer = 0;
  function toast(message) {
    var element = document.getElementById("olToast");
    if (!element) {
      element = node("div", "toast");
      element.id = "olToast";
      element.setAttribute("role", "status");
      document.body.appendChild(element);
    }
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      element.classList.remove("show");
    }, 1700);
  }
  C.toast = toast;

  function copyText(text) {
    function fallback() {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      area.remove();
      toast(ok ? "已复制到剪贴板" : "复制失败，请手动选择文本");
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        function () {
          toast("已复制到剪贴板");
        },
        fallback
      );
    } else {
      fallback();
    }
  }
  C.copy = copyText;

  /* ---------- 就绪队列 ---------- */
  var readyQueue = [];
  var booted = false;
  C.ready = function (fn) {
    if (booted) fn();
    else readyQueue.push(fn);
  };

  /* ---------- 学习进度（只存当前浏览器） ---------- */
  var STORE = "openlumind:tutorial:v1";
  var memory = {};
  function readStore() {
    try {
      var parsed = JSON.parse(localStorage.getItem(STORE) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return memory;
    }
  }
  function writeStore(data) {
    memory = data;
    try {
      localStorage.setItem(STORE, JSON.stringify(data));
    } catch (e) {
      /* 存储被禁用时只在内存中保留 */
    }
  }
  var listeners = [];
  C.progress = {
    isDone: function (id) {
      var data = readStore();
      return !!(data.done && data.done[id]);
    },
    set: function (id, done) {
      var data = readStore();
      data.done = data.done || {};
      if (done) data.done[id] = Date.now();
      else delete data.done[id];
      writeStore(data);
      listeners.forEach(function (fn) {
        fn();
      });
    },
    count: function () {
      var data = readStore();
      return Object.keys(data.done || {}).filter(function (id) {
        return data.done[id];
      }).length;
    },
    last: function () {
      return readStore().last || null;
    },
    touch: function (id) {
      var data = readStore();
      data.last = id;
      writeStore(data);
    },
    onChange: function (fn) {
      listeners.push(fn);
    },
  };

  /* ---------- 语法着色（按行，轻量） ---------- */
  var KW_PY =
    "def|class|return|if|elif|else|for|while|in|not|and|or|is|None|True|False|import|from|as|with|try|except|finally|raise|yield|async|await|lambda|pass|del|global|nonlocal|assert|break|continue";
  var KW_RS =
    "fn|let|mut|const|static|struct|enum|impl|trait|pub|use|mod|match|if|else|loop|while|for|in|return|Some|None|Ok|Err|async|await|move|ref|where|self|crate|super|Result|Option|unsafe|dyn|break|continue";
  var KW_JS =
    "function|return|if|else|for|while|const|let|var|new|import|from|export|async|await|try|catch|finally|throw|typeof|instanceof|class|extends|switch|case|break|continue|null|undefined|true|false|of|in|do";
  var RULES = {
    json: [
      [/^"(?:[^"\\]|\\.)*"(?=\s*:)/y, "tk-k"],
      [/^"(?:[^"\\]|\\.)*"/y, "tk-s"],
      [/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, "tk-n"],
      [/^(?:true|false|null)\b/y, "tk-b"],
    ],
    py: [
      [/^#[^\n]*/y, "tk-c"],
      [/^(?:[rbfRBF]{0,2})"(?:[^"\\]|\\.)*"|^(?:[rbfRBF]{0,2})'(?:[^'\\]|\\.)*'/y, "tk-s"],
      [new RegExp("^(?:" + KW_PY + ")\\b", "y"), "tk-kw"],
      [/^\d+(?:\.\d+)?\b/y, "tk-n"],
      [/^[A-Za-z_]\w*(?=\s*\()/y, "tk-fn"],
    ],
    rs: [
      [/^\/\/[^\n]*/y, "tk-c"],
      [/^"(?:[^"\\]|\\.)*"/y, "tk-s"],
      [new RegExp("^(?:" + KW_RS + ")\\b", "y"), "tk-kw"],
      [/^\d[\d_]*(?:\.\d+)?(?:[iuf](?:8|16|32|64|128|size))?\b/y, "tk-n"],
      [/^[a-z_]\w*(?=\s*!?\()/y, "tk-fn"],
    ],
    js: [
      [/^\/\/[^\n]*/y, "tk-c"],
      [/^"(?:[^"\\\n]|\\.)*"|^'(?:[^'\\\n]|\\.)*'|^`(?:[^`\\]|\\.)*`/y, "tk-s"],
      [new RegExp("^(?:" + KW_JS + ")\\b", "y"), "tk-kw"],
      [/^\d+(?:\.\d+)?\b/y, "tk-n"],
      [/^[A-Za-z_$][\w$]*(?=\s*\()/y, "tk-fn"],
    ],
    sh: [
      [/^#[^\n]*/y, "tk-c"],
      [/^"(?:[^"\\]|\\.)*"|^'[^']*'/y, "tk-s"],
      [/^\$\{?\w+\}?/y, "tk-n"],
      [/^(?:npm|pnpm|npx|cargo|uv|curl|lsof|sqlite3|codesign|spctl|shasum|open|ls|cat|grep|rg|ps|git|python3?|node|bash|sh|cd|ditto|hdiutil|wc|find)\b/y, "tk-kw"],
    ],
    http: [
      [/^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|HTTP\/[\d.]+)\b.*$/y, "tk-kw"],
      [/^[A-Za-z-]+(?=:)/y, "tk-k"],
      [/^> ?/y, "tk-p"],
    ],
    toml: [
      [/^#[^\n]*/y, "tk-c"],
      [/^[ \t]*[\w.-]+(?=\s*[=:])/y, "tk-k"],
      [/^"(?:[^"\\]|\\.)*"|^'[^']*'/y, "tk-s"],
      [/^-?\d+(?:\.\d+)?\b/y, "tk-n"],
      [/^(?:true|false)\b/y, "tk-b"],
    ],
    sql: [
      [/^--[^\n]*/y, "tk-c"],
      [/^'[^']*'/y, "tk-s"],
      [/^(?:CREATE|TABLE|IF|NOT|EXISTS|PRIMARY|KEY|TEXT|INTEGER|UNIQUE|DEFAULT|CURRENT_TIMESTAMP|REFERENCES|ON|DELETE|SET|NULL|INDEX|PRAGMA|SELECT|FROM|INSERT|INTO|VALUES|UPDATE|WHERE|BEGIN|COMMIT|WAL)\b/y, "tk-kw"],
    ],
  };
  C.highlight = function (line, lang) {
    var rules = RULES[lang] || [];
    var src = String(line);
    var out = "";
    var plain = "";
    var pos = 0;
    while (pos < src.length) {
      var hit = false;
      for (var r = 0; r < rules.length; r++) {
        var re = rules[r][0];
        re.lastIndex = pos;
        var m = re.exec(src);
        if (m && m.index === pos && m[0]) {
          out += C.escape(plain) + '<span class="' + rules[r][1] + '">' + C.escape(m[0]) + "</span>";
          plain = "";
          pos += m[0].length;
          hit = true;
          break;
        }
      }
      if (!hit) {
        plain += src[pos];
        pos++;
      }
    }
    return out + C.escape(plain);
  };

  /* 逐行渲染；marks[i] 为 true 表示该行相对上一状态是新增的。 */
  function renderLines(target, text, lang, marks) {
    var lines = String(text).split("\n");
    var html = lines
      .map(function (line, i) {
        var body = C.highlight(line, lang) || "\n";
        if (!marks || !marks[i]) return "<span class=\"ln\">" + body + "</span>";
        return "<span class=\"ln ln-add\">" + body + "</span>";
      })
      .join("");
    target.innerHTML = html;
  }

  /* 最长公共子序列（按行），用来标出“这一步新增了什么”。 */
  function addedLines(prevText, text) {
    var a = prevText ? String(prevText).split("\n") : [];
    var b = String(text).split("\n");
    if (!a.length) {
      return b.map(function () {
        return false;
      });
    }
    var n = a.length;
    var m = b.length;
    if (n * m > 36000) {
      return b.map(function () {
        return false;
      });
    }
    var dp = new Uint16Array((n + 1) * (m + 1));
    for (var i = n - 1; i >= 0; i--) {
      for (var j = m - 1; j >= 0; j--) {
        dp[i * (m + 1) + j] =
          a[i] === b[j]
            ? dp[(i + 1) * (m + 1) + j + 1] + 1
            : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
      }
    }
    var marks = b.map(function () {
      return true;
    });
    var x = 0;
    var y = 0;
    while (x < n && y < m) {
      if (a[x] === b[y]) {
        marks[y] = false;
        x++;
        y++;
      } else if (dp[(x + 1) * (m + 1) + y] >= dp[x * (m + 1) + y + 1]) {
        x++;
      } else {
        y++;
      }
    }
    return marks;
  }

  /* ---------- 代码面板 ---------- */
  function buildCodePanel(parent, labels) {
    var panel = node("div", "code-panel");
    var tabs = node("div", "code-tabs");
    tabs.setAttribute("role", "tablist");
    var tabEls = {};
    Object.keys(labels).forEach(function (id) {
      var button = node("button", "code-tab", labels[id]);
      button.type = "button";
      button.setAttribute("role", "tab");
      button.setAttribute("data-tab", id);
      button.setAttribute("aria-selected", "false");
      tabs.appendChild(button);
      tabEls[id] = button;
    });
    var copy = node("button", "code-copy", "复制");
    copy.type = "button";
    tabs.appendChild(copy);
    var note = node("div", "diff-note");
    note.hidden = true;
    var scroll = node("div", "code-scroll");
    scroll.setAttribute("role", "tabpanel");
    scroll.tabIndex = 0;
    var pre = document.createElement("pre");
    var code = document.createElement("code");
    pre.appendChild(code);
    scroll.appendChild(pre);
    panel.appendChild(tabs);
    panel.appendChild(note);
    panel.appendChild(scroll);
    parent.appendChild(panel);
    return { panel: panel, tabs: tabEls, copy: copy, note: note, code: code };
  }

  C.codePanel = function (mount, tabs) {
    /* tabs: [{ id, label, lang, text }] */
    var ui = buildCodePanel(mount, {});
    var current = tabs[0];
    tabs.forEach(function (tab) {
      var button = node("button", "code-tab", tab.label);
      button.type = "button";
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(tab === current));
      button.addEventListener("click", function () {
        current = tab;
        tabs.forEach(function (other) {
          ui.panel
            .querySelector('[data-tab="' + other.id + '"]')
            .setAttribute("aria-selected", String(other === current));
        });
        renderLines(ui.code, tab.text, tab.lang);
      });
      button.setAttribute("data-tab", tab.id);
      ui.panel.insertBefore(button, ui.copy);
    });
    renderLines(ui.code, current.text, current.lang);
    ui.copy.addEventListener("click", function () {
      copyText(current.text);
    });
    return {
      set: function (id, text) {
        var tab = tabs.filter(function (item) {
          return item.id === id;
        })[0];
        if (!tab) return;
        tab.text = text;
        current = tab;
        renderLines(ui.code, text, tab.lang);
      },
    };
  };

  /* ---------- 单步播放器 ---------- */
  C.stepper = function (mount, opts) {
    var steps = opts.steps;
    var index = 0;
    var tab = "data";
    var timer = 0;
    var labels = opts.tabs || { data: "教学数据", source: "实现入口" };
    var onChange = opts.onStep || function () {};

    mount.innerHTML = "";
    var grid = node("div", "stepper-grid");
    var explain = node("div", "step-explain");
    explain.setAttribute("aria-live", "polite");
    var kicker = node("div", "step-kicker");
    var title = document.createElement("h3");
    var text = document.createElement("p");
    var fact = node("div", "step-fact");
    explain.appendChild(kicker);
    explain.appendChild(title);
    explain.appendChild(text);
    explain.appendChild(fact);
    grid.appendChild(explain);
    var ui = buildCodePanel(grid, labels);
    mount.appendChild(grid);
    var timeline = node("div", "timeline");
    timeline.setAttribute("aria-label", "步骤时间线");
    mount.appendChild(timeline);
    var controls = node("div", "lab-controls");
    var prev = node("button", "btn", "← 上一步");
    var play = node("button", "btn primary", "自动播放");
    var next = node("button", "btn", "下一步 →");
    var reset = node("button", "btn ghost", "重置");
    [prev, play, next, reset].forEach(function (button) {
      button.type = "button";
      controls.appendChild(button);
    });
    controls.appendChild(node("span", "spacer"));
    var speedLabel = node("label", "", "速度 ");
    var speed = document.createElement("select");
    [
      [3200, "慢速"],
      [1800, "正常"],
      [950, "快速"],
    ].forEach(function (pair) {
      var option = node("option", "", pair[1]);
      option.value = String(pair[0]);
      speed.appendChild(option);
    });
    speed.setAttribute("aria-label", "自动播放速度");
    speedLabel.appendChild(speed);
    controls.appendChild(speedLabel);
    mount.appendChild(controls);

    function dataText(step) {
      if (step.data == null) return "";
      return typeof step.data === "string" ? step.data : JSON.stringify(step.data, null, 2);
    }
    function panelText(step) {
      return tab === "data" ? dataText(step) : step.source || "";
    }
    function panelLang(step) {
      return tab === "data" ? step.lang || "json" : "txt";
    }

    function render() {
      var step = steps[index];
      kicker.textContent = "步骤 " + String(index + 1).padStart(2, "0") + " / " + steps.length;
      title.textContent = step.title;
      text.textContent = step.text;
      fact.innerHTML = "";
      fact.appendChild(node("b", "", "记住这一点："));
      fact.appendChild(document.createTextNode(step.fact));
      var body = panelText(step);
      var marks = null;
      if (tab === "data" && index > 0 && !(opts.diff === false)) {
        marks = addedLines(dataText(steps[index - 1]), body);
        var added = marks.filter(Boolean).length;
        ui.note.hidden = false;
        ui.note.textContent = added
          ? "绿色为相对上一步新增的 " + added + " 行"
          : "数据相对上一步没有变化";
      } else {
        ui.note.hidden = true;
      }
      renderLines(ui.code, body, panelLang(step), marks);
      Object.keys(ui.tabs).forEach(function (id) {
        ui.tabs[id].setAttribute("aria-selected", String(id === tab));
      });
      prev.disabled = index === 0;
      next.disabled = index === steps.length - 1;
      timeline.innerHTML = "";
      steps.forEach(function (entry, i) {
        var button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", "跳到第 " + (i + 1) + " 步：" + entry.short);
        if (i === index) button.setAttribute("aria-current", "step");
        if (i < index) button.classList.add("done");
        button.appendChild(node("b", "", String(i + 1).padStart(2, "0")));
        button.appendChild(node("span", "", entry.short));
        button.addEventListener("click", function () {
          api.stop();
          index = i;
          render();
        });
        timeline.appendChild(button);
      });
      onChange(index, step, api);
    }

    var api = {
      el: mount,
      go: function (i) {
        api.stop();
        index = C.clamp(i, 0, steps.length - 1);
        render();
      },
      next: function () {
        api.stop();
        index = Math.min(steps.length - 1, index + 1);
        render();
      },
      prev: function () {
        api.stop();
        index = Math.max(0, index - 1);
        render();
      },
      stop: function () {
        if (timer) clearInterval(timer);
        timer = 0;
        play.textContent = "自动播放";
        play.setAttribute("aria-pressed", "false");
      },
      play: function () {
        api.stop();
        if (index === steps.length - 1) index = 0;
        play.textContent = "暂停";
        play.setAttribute("aria-pressed", "true");
        render();
        timer = setInterval(function () {
          if (index < steps.length - 1) {
            index++;
            render();
          }
          if (index === steps.length - 1) api.stop();
        }, Number(speed.value));
      },
      reset: function () {
        api.go(0);
      },
      setSteps: function (nextSteps) {
        api.stop();
        steps = nextSteps;
        index = 0;
        render();
      },
      setTab: function (id) {
        tab = id;
        render();
      },
      redraw: function () {
        render();
      },
    };
    Object.defineProperty(api, "index", {
      get: function () {
        return index;
      },
    });
    Object.defineProperty(api, "steps", {
      get: function () {
        return steps;
      },
    });

    prev.addEventListener("click", api.prev);
    next.addEventListener("click", api.next);
    play.addEventListener("click", function () {
      if (timer) api.stop();
      else api.play();
    });
    reset.addEventListener("click", api.reset);
    speed.addEventListener("change", function () {
      if (timer) api.play();
    });
    Object.keys(ui.tabs).forEach(function (id) {
      ui.tabs[id].addEventListener("click", function () {
        tab = id;
        render();
      });
    });
    ui.copy.addEventListener("click", function () {
      copyText(panelText(steps[index]));
    });
    mount.addEventListener("keydown", function (event) {
      if (event.key === "ArrowRight" && !event.target.closest("input,select,textarea")) {
        event.preventDefault();
        api.next();
      } else if (event.key === "ArrowLeft" && !event.target.closest("input,select,textarea")) {
        event.preventDefault();
        api.prev();
      }
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) api.stop();
    });
    render();
    return api;
  };

  /* ---------- 代码导读 ---------- */
  C.codeNotes = function (mount, spec) {
    var lines = spec.lines || String(spec.code || "").split("\n").map(function (text, i) {
      return [(spec.start || 1) + i, text];
    });
    var byLine = {};
    (spec.notes || []).forEach(function (note) {
      byLine[note.line] = note.text;
    });
    mount.innerHTML = "";
    var box = node("div", "code-notes");
    var head = node("div", "cn-head");
    head.appendChild(node("span", "cn-file", spec.file));
    if (spec.ref) head.appendChild(node("span", "cn-ref", spec.ref));
    box.appendChild(head);
    var body = node("div", "cn-body");
    var codeWrap = node("div", "cn-code");
    var pre = document.createElement("pre");
    var code = document.createElement("code");
    var width = String(lines[lines.length - 1][0]).length;
    var lineEls = {};
    var noteNumber = 0;
    var notes = [];
    lines.forEach(function (pair) {
      var number = pair[0];
      var content = pair[1];
      var has = byLine[number] != null;
      var noteNo = 0;
      if (has) {
        noteNo = ++noteNumber;
        notes.push({ no: noteNo, text: byLine[number], line: number });
      }
      var row = document.createElement("span");
      row.className = "cn-line" + (has || (spec.focus || []).indexOf(number) >= 0 ? " hl" : "");
      var no = node("span", "no", String(number).padStart(width, " "));
      row.appendChild(no);
      if (has) {
        var mark = node("button", "mk", String(noteNo));
        mark.type = "button";
        mark.setAttribute("aria-label", "查看第 " + noteNo + " 条说明");
        row.appendChild(mark);
      }
      row.insertAdjacentHTML(
        "beforeend",
        C.highlight(content, spec.lang) || "\n"
      );
      code.appendChild(row);
      lineEls[number] = { row: row, note: noteNo };
    });
    pre.appendChild(code);
    codeWrap.appendChild(pre);
    body.appendChild(codeWrap);
    var noteList = node("div", "cn-notes");
    var noteEls = {};
    notes.forEach(function (note) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "cn-note";
      button.appendChild(node("b", "", String(note.no)));
      button.appendChild(document.createTextNode(note.text));
      button.addEventListener("click", function () {
        select(note.no, false);
      });
      button.addEventListener("mouseenter", function () {
        paint(note.no);
      });
      button.addEventListener("mouseleave", function () {
        paint(pinned);
      });
      noteEls[note.no] = button;
      noteList.appendChild(button);
    });
    if (!notes.length) noteList.hidden = true;
    body.appendChild(noteList);
    box.appendChild(body);
    mount.appendChild(box);
    var pinned = 0;
    function paint(active) {
      Object.keys(lineEls).forEach(function (number) {
        var info = lineEls[number];
        var base = (spec.focus || []).indexOf(Number(number)) >= 0;
        info.row.classList.toggle("hl", base || (!!info.note && info.note === active));
      });
      Object.keys(noteEls).forEach(function (no) {
        noteEls[no].classList.toggle("hl", Number(no) === active);
      });
    }
    function select(noteNo, scroll) {
      pinned = pinned === noteNo ? 0 : noteNo;
      paint(pinned);
      if (scroll && noteEls[noteNo]) {
        noteEls[noteNo].scrollIntoView({ block: "nearest", behavior: C.reduced ? "auto" : "smooth" });
      }
    }
    codeWrap.addEventListener("click", function (event) {
      var mark = event.target.closest(".mk");
      if (!mark) return;
      select(Number(mark.textContent), true);
    });
  };

  /* ---------- 预测：先猜，再做实验 ---------- */
  C.predict = function (mount, spec) {
    mount.innerHTML = "";
    mount.classList.add("predict");
    mount.appendChild(node("div", "predict-tag", "运行之前，先猜一猜"));
    mount.appendChild(node("p", "predict-q", spec.q));
    var options = node("div", "predict-options");
    var verdict = node("div", "predict-verdict");
    verdict.hidden = true;
    verdict.setAttribute("role", "status");
    spec.options.forEach(function (option) {
      var button = node("button", option.ok ? "right" : "wrong", option.label);
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", function () {
        $$("button", options).forEach(function (other) {
          other.setAttribute("aria-pressed", String(other === button));
        });
        verdict.hidden = false;
        verdict.className = "predict-verdict " + (option.ok ? "ok" : "miss");
        verdict.textContent = (option.ok ? "猜对了。" : "这次没猜中。") + option.why;
      });
      options.appendChild(button);
    });
    mount.appendChild(options);
    mount.appendChild(verdict);
  };

  /* ---------- 诊断练习 ---------- */
  C.diagnose = function (mount, spec) {
    mount.innerHTML = "";
    var symptom = node("div", "diagnose-symptom");
    symptom.appendChild(node("strong", "", "现象："));
    symptom.appendChild(document.createTextNode(spec.symptom));
    mount.appendChild(symptom);
    if (spec.intro) mount.appendChild(node("p", "muted", spec.intro));
    if (spec.evidence) {
      var box = node("div", "log-box");
      box.innerHTML = String(spec.evidence)
        .split("\n")
        .map(function (line) {
          var cls = /^\[?(ERROR|error|FAIL|Traceback|401|403|413|5\d\d)/.test(line)
            ? "err"
            : /^\[?(WARN|warn|409|429)/.test(line)
              ? "warnl"
              : /^\s*(#|\/\/)/.test(line)
                ? "dim"
                : "";
          return line ? '<span class="' + cls + '">' + C.escape(line) + "</span>" : " ";
        })
        .join("\n");
      mount.appendChild(box);
    }
    if (spec.question) mount.appendChild(node("p", "", spec.question));
    var choices = node("div", "diagnose-choices");
    var feedback = node("div", "diagnose-feedback");
    feedback.hidden = true;
    feedback.setAttribute("role", "status");
    spec.choices.forEach(function (choice) {
      var button = node("button", "", choice.label);
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("data-ok", String(!!choice.ok));
      button.addEventListener("click", function () {
        $$("button", choices).forEach(function (other) {
          other.setAttribute("aria-pressed", String(other === button));
        });
        feedback.hidden = false;
        feedback.className = "diagnose-feedback " + (choice.ok ? "ok" : "no");
        feedback.textContent = choice.ok
          ? "定位正确。" + choice.why + (spec.resolved ? " " + spec.resolved : "")
          : "这不是根因。" + choice.why;
      });
      choices.appendChild(button);
    });
    mount.appendChild(choices);
    mount.appendChild(feedback);
  };

  /* ---------- 测验 ---------- */
  C.quiz = function (mount, questions) {
    mount.innerHTML = "";
    mount.classList.add("quiz");
    var form = document.createElement("form");
    var sets = [];
    questions.forEach(function (question, qi) {
      var fieldset = document.createElement("fieldset");
      var legend = document.createElement("legend");
      legend.textContent = qi + 1 + ". " + question.q;
      fieldset.appendChild(legend);
      var feedback = node("div", "feedback");
      feedback.hidden = true;
      question.options.forEach(function (option, oi) {
        var label = document.createElement("label");
        var input = document.createElement("input");
        input.type = "radio";
        input.name = "q" + qi;
        input.value = String(oi);
        input.addEventListener("change", function () {
          $$("label", fieldset).forEach(function (other) {
            other.classList.toggle("picked", other === label);
          });
        });
        label.appendChild(input);
        label.appendChild(document.createTextNode(option));
        fieldset.appendChild(label);
      });
      fieldset.appendChild(feedback);
      form.appendChild(fieldset);
      sets.push({ fieldset: fieldset, feedback: feedback, question: question });
    });
    var footer = node("div", "lab-controls");
    var submit = node("button", "btn primary", "检查答案");
    submit.type = "submit";
    var result = node("span", "quiz-result");
    result.setAttribute("role", "status");
    footer.appendChild(submit);
    footer.appendChild(result);
    form.appendChild(footer);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (sets.some(function (set) {
        return !set.fieldset.querySelector("input:checked");
      })) {
        result.textContent = "还有题目没有作答。";
        return;
      }
      var score = 0;
      sets.forEach(function (set) {
        var picked = Number(set.fieldset.querySelector("input:checked").value);
        var right = picked === set.question.answer;
        if (right) score++;
        set.feedback.hidden = false;
        set.feedback.className = "feedback " + (right ? "ok" : "no");
        set.feedback.textContent =
          (right ? "正确。" : "再想想。") +
          (set.question.why ||
            "正确答案是：" + set.question.options[set.question.answer]);
      });
      result.textContent =
        score + " / " + questions.length + (score === questions.length ? " · 全部掌握" : " · 看过解析后可以修改再提交");
    });
    mount.appendChild(form);
  };

  /* ---------- 通用标签页 ---------- */
  C.tabs = function (mount, tabs) {
    mount.innerHTML = "";
    var bar = node("div", "segmented");
    bar.setAttribute("role", "tablist");
    var body = node("div", "tab-body");
    var built = {};
    var current = 0;
    function show(i) {
      current = i;
      $$("button", bar).forEach(function (button, bi) {
        button.setAttribute("aria-pressed", String(bi === i));
      });
      if (built[i] == null) {
        built[i] = document.createElement("div");
        // 先挂进文档再构建：build 里常用 C.$("#id") 在 document 里找刚写出的元素
        body.innerHTML = "";
        body.appendChild(built[i]);
        tabs[i].build(built[i]);
        return;
      }
      body.innerHTML = "";
      body.appendChild(built[i]);
    }
    tabs.forEach(function (tab, i) {
      var button = node("button", "", tab.label);
      button.type = "button";
      button.setAttribute("role", "tab");
      button.addEventListener("click", function () {
        show(i);
      });
      bar.appendChild(button);
    });
    mount.appendChild(bar);
    mount.appendChild(body);
    show(0);
    return { show: show, body: body, current: function () { return current; } };
  };

  /* ---------- 真实环境实验 ---------- */
  C.labReal = function (mount, spec) {
    mount.innerHTML = "";
    if (spec.intro) mount.appendChild(node("p", "muted", spec.intro));
    spec.steps.forEach(function (step, i) {
      var block = node("div", "stack");
      block.style.gap = "8px";
      var head = node("div", "field-label");
      head.style.margin = i ? "12px 0 0" : "0";
      head.textContent = (i + 1) + ". " + (step.title || "执行");
      block.appendChild(head);
      var bar = node("div", "code-bar");
      var code = node("div", "code-inline");
      code.innerHTML = '<pre><code>' + C.highlight("$ " + step.cmd, "sh") + "</code></pre>";
      var copy = node("button", "btn sm", "复制命令");
      copy.type = "button";
      copy.addEventListener("click", function () {
        copyText(step.cmd);
      });
      bar.appendChild(code);
      bar.appendChild(copy);
      block.appendChild(bar);
      if (step.note) block.appendChild(node("p", "lab-note", step.note));
      if (step.expect) {
        var details = document.createElement("details");
        details.className = "fold";
        var summary = document.createElement("summary");
        summary.textContent = "查看参考输出（" + (step.expectLabel || "按源码推断的形态") + "）";
        details.appendChild(summary);
        var out = node("div", "log-box");
        out.innerHTML = '<pre><code>' + C.highlight(step.expect, step.expectLang || "txt") + "</code></pre>";
        details.appendChild(out);
        block.appendChild(details);
      }
      mount.appendChild(block);
    });
    if (spec.safety) {
      var callout = node("div", "callout warn");
      callout.appendChild(node("strong", "title", "注意"));
      callout.appendChild(node("p", "", spec.safety));
      mount.appendChild(callout);
    }
  };

  /* ---------- 术语表 ---------- */
  C.glossary = function (mount, searchEl, countEl, chapter) {
    var all = (window.OLCourseData.glossary || []).slice();
    function chapterOf(id) {
      var list = window.OLCourseData.chapters;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return null;
    }
    function render() {
      var query = (searchEl && searchEl.value ? searchEl.value : "").trim().toLowerCase();
      var items = all.filter(function (term) {
        var inChapter = !chapter || term[2] === chapter;
        if (!inChapter) return false;
        return !query || (term[0] + " " + term[1] + " " + (term[2] || "")).toLowerCase().indexOf(query) >= 0;
      });
      var related = query
        ? all.filter(function (term) {
            return chapter && term[2] !== chapter && (term[0] + " " + term[1]).toLowerCase().indexOf(query) >= 0;
          })
        : [];
      mount.innerHTML = "";
      items.concat(related).forEach(function (term) {
        var card = node("div", "term");
        var head = document.createElement("strong");
        head.textContent = term[0];
        var owner = chapterOf(term[2]);
        if (owner && (!chapter || owner.id !== chapter)) {
          head.appendChild(node("small", "", "第 " + owner.id + " 章"));
        }
        card.appendChild(head);
        card.appendChild(node("p", "", term[1]));
        mount.appendChild(card);
      });
      if (countEl) {
        countEl.textContent = items.length + related.length
          ? "显示 " + (items.length + related.length) + " 个术语。"
          : "没有匹配的术语，换个关键词试试。";
      }
    }
    if (searchEl) {
      searchEl.addEventListener("input", render);
      render();
    }
    return { render: render };
  };

  /* ---------- 页面骨架 ---------- */
  function data() {
    return window.OLCourseData || { chapters: [], glossary: [] };
  }

  function renderTopbar() {
    var holder = document.getElementById("topbar");
    if (!holder) return;
    holder.className = "topbar";
    holder.innerHTML =
      '<div class="topbar-inner">' +
      '<a class="brand" href="index.html" aria-label="OpenLumind 交互课堂首页">' +
      F.brand() +
      '<span>Open<span class="lite">Lumind</span></span><i class="brand-divider"></i><small>交互课堂</small></a>' +
      '<div class="top-actions">' +
      '<span class="pill" id="topProgress"></span>' +
      '<a class="top-link" href="index.html#map">课程地图</a>' +
      '<a class="top-link optional" href="index.html#glossary">术语表</a>' +
      '<button class="btn sm ghost" type="button" id="printPage">打印</button>' +
      "</div></div>";
    document.getElementById("printPage").addEventListener("click", function () {
      window.print();
    });
    updateProgress();
  }

  function stateIcon(done) {
    return (
      '<svg class="state ' + (done ? "done" : "new") + '" viewBox="0 0 16 16" aria-hidden="true">' +
      (done
        ? '<circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M5 8.2l2 2 4-4.4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
        : '<circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4"/>') +
      "</svg>"
    );
  }

  function sectionItems(chapter) {
    var inPage = $$('main section.section[id][data-title]').map(function (section) {
      return [section.id, section.getAttribute("data-title")];
    });
    return inPage.length ? inPage : chapter && chapter.sections ? chapter.sections : [];
  }

  function buildChapterList(chapterId) {
    var list = document.createElement("ul");
    list.className = "chapter-list";
    data().chapters.forEach(function (chapter) {
      var item = document.createElement("li");
      var link = document.createElement("a");
      link.href = chapter.file;
      if (chapter.id === chapterId) {
        link.className = "active";
        link.setAttribute("aria-current", "page");
      }
      link.title = chapter.tagline;
      link.innerHTML =
        '<span class="num">' + chapter.id + "</span><span>" + C.escape(chapter.title) + "</span>" + stateIcon(C.progress.isDone(chapter.id));
      item.appendChild(link);
      if (chapter.id === chapterId) {
        var sub = document.createElement("ul");
        sub.className = "section-list";
        sectionItems(chapter).forEach(function (pair, i) {
          var li = document.createElement("li");
          var a = document.createElement("a");
          a.href = "#" + pair[0];
          a.setAttribute("data-spy", pair[0]);
          a.innerHTML = '<span class="num">' + String(i + 1).padStart(2, "0") + "</span>" + C.escape(pair[1]);
          li.appendChild(a);
          sub.appendChild(li);
        });
        item.appendChild(sub);
      }
      list.appendChild(item);
    });
    return list;
  }

  function updateProgress() {
    var total = data().chapters.length;
    var done = C.progress.count();
    var label = document.getElementById("topProgress");
    if (label) label.textContent = "已学 " + done + " / " + total + " 章";
    var side = document.getElementById("sideProgress");
    if (side) {
      $(".progress-track i", side).style.width = total ? (done / total) * 100 + "%" : "0";
      $("strong", side).textContent = done === total && total ? "全部章节已学完" : "已学完 " + done + " / " + total + " 章";
    }
    var mark = document.getElementById("markDone");
    if (mark && document.body.hasAttribute("data-chapter")) {
      var finished = C.progress.isDone(document.body.getAttribute("data-chapter"));
      mark.textContent = finished ? "取消“已学完”标记" : "标记本章已学完";
      mark.setAttribute("aria-pressed", String(finished));
    }
  }

  function renderSidebar(chapterId) {
    var aside = document.getElementById("sidebar");
    if (!aside) return;
    aside.innerHTML = "";
    aside.appendChild(node("div", "nav-label", "课程 · " + data().chapters.length + " 章"));
    aside.appendChild(buildChapterList(chapterId));
    if (chapterId) {
      var toggle = document.createElement("details");
      toggle.className = "toc-toggle";
      toggle.innerHTML = '<summary>本章目录</summary>';
      var sub = document.createElement("ul");
      sub.className = "section-list";
      sectionItems(data().chapters.filter(function (c) { return c.id === chapterId; })[0]).forEach(function (pair, i) {
        var li = document.createElement("li");
        li.innerHTML = '<a href="#' + pair[0] + '"><span class="num">' + String(i + 1).padStart(2, "0") + "</span>" + C.escape(pair[1]) + "</a>";
        sub.appendChild(li);
      });
      toggle.appendChild(sub);
      aside.insertBefore(toggle, aside.firstChild);
    }
    var progress = node("div", "side-progress");
    progress.id = "sideProgress";
    progress.innerHTML = '<strong></strong><div class="progress-track"><i></i></div><small>进度只保存在当前浏览器</small>';
    aside.appendChild(progress);
    aside.appendChild(
      node(
        "div",
        "side-note",
        "内容基线：提交 " + (data().baseline || "—") + "。页面不读取你的项目、密钥或会话库，也不发起模型请求。"
      )
    );
    updateProgress();
  }

  function renderPager(chapterId) {
    var nav = document.getElementById("pager");
    if (!nav) return;
    var list = data().chapters;
    var at = -1;
    list.forEach(function (chapter, i) {
      if (chapter.id === chapterId) at = i;
    });
    nav.innerHTML = "";
    if (at > 0) {
      var prev = list[at - 1];
      nav.innerHTML += '<a href="' + prev.file + '"><small>← 上一章</small><strong>' + C.escape(prev.title) + "</strong></a>";
    } else {
      nav.innerHTML += '<a href="index.html"><small>← 返回</small><strong>课程首页</strong></a>';
    }
    if (at >= 0 && at < list.length - 1) {
      var next = list[at + 1];
      nav.innerHTML += '<a class="next" href="' + next.file + '"><small>下一章 →</small><strong>' + C.escape(next.title) + "</strong></a>";
    } else {
      nav.innerHTML += '<a class="next" href="index.html#map"><small>回到</small><strong>课程地图</strong></a>';
    }
  }

  function spy() {
    var links = $$("a[data-spy]");
    if (!links.length) return;
    var setActive = function (id) {
      links.forEach(function (link) {
        link.classList.toggle("active", link.getAttribute("data-spy") === id);
      });
    };
    links.forEach(function (link) {
      link.addEventListener("click", function () {
        setActive(link.getAttribute("data-spy"));
      });
    });
    if (!("IntersectionObserver" in window)) return;
    var visible = new Map();
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          visible.set(entry.target.id, entry);
        });
        var shown = Array.from(visible.values()).filter(function (entry) {
          return entry.isIntersecting;
        });
        if (!shown.length) return;
        /* 优先选“顶边已经越过阅读线”的最后一个分区；都在阅读线下方时取最靠上的。 */
        var line = 70;
        var passed = shown.filter(function (entry) {
          return entry.boundingClientRect.top <= line;
        });
        var pick = (passed.length ? passed : shown).sort(function (a, b) {
          return passed.length
            ? b.boundingClientRect.top - a.boundingClientRect.top
            : a.boundingClientRect.top - b.boundingClientRect.top;
        })[0];
        setActive(pick.target.id);
      },
      { rootMargin: "-70px 0px -55% 0px", threshold: 0 }
    );
    links.forEach(function (link) {
      var target = document.getElementById(link.getAttribute("data-spy"));
      if (target) observer.observe(target);
    });
  }

  function wireMarkDone() {
    var mark = document.getElementById("markDone");
    if (!mark) return;
    mark.type = "button";
    var status = document.getElementById("progressStatus");
    mark.addEventListener("click", function () {
      var id = document.body.getAttribute("data-chapter");
      var next = !C.progress.isDone(id);
      C.progress.set(id, next);
      if (status) {
        status.textContent = next
          ? "已标记本章学完。"
          : "已取消完成标记。";
      }
    });
  }

  /* ---------- 课程首页 ---------- */
  function cardHtml(chapter) {
    var done = C.progress.isDone(chapter.id);
    return (
      '<a class="chapter-card" href="' + chapter.file + '" data-card="' + chapter.id + '">' +
      '<span class="pill state-pill ' + (done ? "" : "plain") + '">' + (done ? "已学完" : "未开始") + "</span>" +
      '<div class="top"><span class="no">' + chapter.id + "</span><h3>" + C.escape(chapter.title) + "</h3></div>" +
      "<p>" + C.escape(chapter.tagline) + "</p>" +
      '<div class="chips">' +
      chapter.labs.map(function (lab) { return '<span class="chip">' + C.escape(lab) + "</span>"; }).join("") +
      "</div></a>"
    );
  }

  function renderHome() {
    var grid = document.getElementById("chapterGrid");
    if (!grid) return;
    var chapters = data().chapters;
    grid.innerHTML = chapters.map(cardHtml).join("");

    var ring = document.getElementById("homeProgress");
    if (ring) {
      var done = C.progress.count();
      var pct = chapters.length ? Math.round((done / chapters.length) * 100) : 0;
      var cir = 2 * Math.PI * 22;
      ring.className = "ring";
      ring.innerHTML =
        '<svg width="54" height="54" viewBox="0 0 54 54"><circle cx="27" cy="27" r="22" fill="none" stroke="#dbe5e1" stroke-width="5"/><circle cx="27" cy="27" r="22" fill="none" stroke="#0f9678" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + cir + '" stroke-dashoffset="' + cir * (1 - (chapters.length ? done / chapters.length : 0)) + '"/></svg><span class="pct">' + pct + "%</span>";
      ring.setAttribute("aria-label", "课程进度 " + pct + "%");
    }
    var count = document.getElementById("homeCount");
    if (count) count.textContent = "已完成 " + done + " / " + chapters.length + " 章";

    var box = document.getElementById("continueBox");
    if (box) {
      var last = C.progress.last();
      var pending = chapters.filter(function (chapter) { return !C.progress.isDone(chapter.id); });
      var target = pending.filter(function (chapter) { return chapter.id === last; })[0] || pending[0] || chapters[chapters.length - 1];
      box.innerHTML =
        '<a href="' + target.file + '"><span>' + (done === chapters.length ? "回顾：" : pending.length === chapters.length ? "从第一章开始：" : "继续学习：") + C.escape(target.title) + "</span><small>第 " + target.id + " 章 ›</small></a>";
    }

    var body = document.getElementById("roadmapBody");
    if (body) {
      body.innerHTML = chapters
        .map(function (chapter) {
          var sections = chapter.sections || [];
          return (
            '<div class="roadmap-row"><span class="n">' + chapter.id + '</span><strong>' + C.escape(chapter.title) + "</strong>" +
            "<ol>" + sections.map(function (pair) { return "<li>" + C.escape(pair[1]) + "</li>"; }).join("") + "</ol>" +
            '<a href="' + chapter.file + '">' + (C.progress.isDone(chapter.id) ? "再读一遍 ›" : "开始 ›") + "</a></div>"
          );
        })
        .join("");
    }

    var search = document.getElementById("courseSearch");
    var results = document.getElementById("searchResults");
    if (search && results) {
      var run = function () {
        var query = search.value.trim().toLowerCase();
        $$("[data-card]", grid).forEach(function (card) {
          var chapter = chapters.filter(function (c) { return c.id === card.getAttribute("data-card"); })[0];
          var haystack = (chapter.title + " " + chapter.tagline + " " + chapter.labs.join(" ") + " " + chapter.sections.map(function (s) { return s[1]; }).join(" ")).toLowerCase();
          card.hidden = !!query && haystack.indexOf(query) < 0;
        });
        var hits = [];
        if (query) {
          chapters.forEach(function (chapter) {
            (chapter.sections || []).forEach(function (pair) {
              if ((chapter.title + " " + pair[1]).toLowerCase().indexOf(query) >= 0) {
                hits.push('<a href="' + chapter.file + "#" + pair[0] + '"><span>第 ' + chapter.id + " 章 › " + C.escape(pair[1]) + "</span><small>小节</small></a>");
              }
            });
          });
          (data().glossary || []).forEach(function (term) {
            if ((term[0] + " " + term[1]).toLowerCase().indexOf(query) >= 0) {
              hits.push('<a href="#glossary"><span><b>' + C.escape(term[0]) + "</b> · " + C.escape(term[1].slice(0, 44)) + "…</span><small>术语</small></a>");
            }
          });
        }
        results.innerHTML = query
          ? hits.length
            ? '<div class="field-label">相关小节与术语（' + hits.length + "）</div>" + '<div class="path">' + hits.slice(0, 12).join("") + "</div>"
            : '<div class="empty">没有找到与“' + C.escape(search.value.trim()) + "”相关的内容。</div>"
          : "";
      };
      search.addEventListener("input", run);
    }
  }

  /* ---------- 启动 ---------- */
  function boot() {
    if (booted) return;
    booted = true;
    var body = document.body;
    var chapterId = body.getAttribute("data-chapter");
    if (chapterId) C.progress.touch(chapterId);
    renderTopbar();
    if (body.hasAttribute("data-home")) {
      renderHome();
    } else if (chapterId) {
      renderSidebar(chapterId);
      renderPager(chapterId);
      wireMarkDone();
      spy();
    } else {
      renderSidebar(null);
    }
    var glossaryMount = document.getElementById("glossaryMount");
    if (glossaryMount) {
      C.glossary(glossaryMount, document.getElementById("termSearch"), document.getElementById("termCount"), chapterId);
    }
    /* 线性图标 */
    $$("[data-icon]").forEach(function (holder) {
      holder.innerHTML = F.icon(holder.getAttribute("data-icon")) + holder.innerHTML;
    });
    $$("[data-cover]").forEach(function (holder) {
      holder.classList.add("cover");
      F.cover(holder, holder.getAttribute("data-cover"));
    });
    C.progress.onChange(function () {
      updateProgress();
      if (body.hasAttribute("data-home")) renderHome();
    });
    updateProgress();
    readyQueue.forEach(function (fn) {
      fn();
    });
    readyQueue = [];
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
