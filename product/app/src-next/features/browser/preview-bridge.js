// OpenLumind 自有本地测试预览调试桥（单一源码）。
//
// 本文件同时由 Rust 侧 `src-tauri/src/preview_bridge.rs` 通过 `include_str!` 编译期嵌入，
// 并由 `src-tauri` 插件 `js_init_script_on_all_frames` 注入到被预览的子帧中。
// 因此必须是可直接执行的经典脚本（IIFE），不要使用 ES module 的 import/export。
//
// 安全边界：
// 1. 只在子帧（window.parent !== window）安装，绝不介入应用主帧。
// 2. 只在本地回环 HTTP(S) 测试服务（localhost / 127.0.0.1 / 0.0.0.0 / [::1]）激活，
//    任意外部网站直接退出，不挂钩子、不监听消息、不发送任何数据。
// 3. 严格校验宿主 origin（仅接受 OpenLumind 应用源或本地回环开发源），
//    绝不向 "*" 广播日志或拾取结果；若初始拿不到宿主 origin，仅在收到通过来源校验的
//    父窗口 handshake/pick 指令后锁存 hostOrigin 并开始通信。
// 4. 不读取 cookie、localStorage、sessionStorage 或表单控件 value；
//    日志对常见凭据片段脱敏，元素拾取对输入/密码控件隐去文本与 value 属性。

(function () {
  var PROTOCOL_KEY = "__openlumind";
  var INSTALLED_FLAG = "__openlumindPreviewBridge";
  var MAX_LOG_LEN = 600;
  var MAX_TEXT_LEN = 200;
  var MAX_HTML_LEN = 400;

  // 1. 仅限子帧
  if (typeof window === "undefined" || window.parent === window) return;

  // 2. 仅限本地回环 HTTP(S) 测试服务
  var loc = window.location;
  if (!loc || (loc.protocol !== "http:" && loc.protocol !== "https:")) return;

  var LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1)$/i;
  if (!LOOPBACK_HOST_RE.test(String(loc.hostname || ""))) return;

  // 3. 防重复安装
  if (window[INSTALLED_FLAG]) return;

  var ALLOWED_HOST_ORIGIN_RE =
    /^(?:tauri:\/\/localhost|https?:\/\/tauri\.localhost|http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?)$/i;

  function isAllowedHostOrigin(origin) {
    if (typeof origin !== "string" || !origin || origin === "null") return false;
    return ALLOWED_HOST_ORIGIN_RE.test(origin);
  }

  function extractOriginFromUrl(raw) {
    if (typeof raw !== "string" || !raw) return "";
    try {
      return new URL(raw).origin;
    } catch (_err) {
      return "";
    }
  }

  function resolveInitialHostOrigin() {
    var candidate = "";
    try {
      if (loc.ancestorOrigins && loc.ancestorOrigins.length > 0) {
        candidate = String(loc.ancestorOrigins[0] || "");
      }
    } catch (_err) {}
    if (!candidate && typeof document !== "undefined" && document.referrer) {
      candidate = extractOriginFromUrl(document.referrer);
    }
    if (!candidate) {
      // 某些 WebView 沙箱/no-referrer 场景下初始拿不到宿主 origin：
      // 保持 null，等待父窗口显式 handshake 后再锁存，绝不向 "*" 外发。
      return { ok: true, origin: null };
    }
    if (!isAllowedHostOrigin(candidate)) {
      return { ok: false, origin: null };
    }
    return { ok: true, origin: candidate };
  }

  var resolved = resolveInitialHostOrigin();
  if (!resolved.ok) return;

  window[INSTALLED_FLAG] = 1;
  var hostOrigin = resolved.origin;

  function redactSensitive(input) {
    var text = String(input == null ? "" : input);
    text = text.replace(/\bBearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer [REDACTED]");
    text = text.replace(/\bsk-[A-Za-z0-9_\-]{12,}/g, "[REDACTED_KEY]");
    text = text.replace(
      /\b(password|passwd|secret|token|api[_-]?key|authorization|cookie)\s*([:=])\s*([^\s&,;]+)/gi,
      "$1$2[REDACTED]"
    );
    return text;
  }

  function postToHost(payload) {
    if (!hostOrigin || !isAllowedHostOrigin(hostOrigin)) return;
    try {
      window.parent.postMessage(payload, hostOrigin);
    } catch (_err) {}
  }

  function emitReady() {
    var msg = {};
    msg[PROTOCOL_KEY] = "preview-ready";
    postToHost(msg);
  }

  function emitLog(level, rawText, src) {
    var msg = {};
    msg[PROTOCOL_KEY] = "preview-log";
    msg.level = level;
    msg.msg = redactSensitive(rawText).slice(0, MAX_LOG_LEN);
    msg.src = typeof src === "string" ? redactSensitive(src).slice(0, 240) : "";
    postToHost(msg);
  }

  // ---- 控制台与运行时错误转发 ----
  ["error", "warn"].forEach(function (level) {
    var original = console && console[level];
    if (typeof original !== "function") return;
    console[level] = function () {
      try {
        var joined = Array.prototype.map
          .call(arguments, function (arg) {
            if (typeof arg === "string") return arg;
            try {
              return JSON.stringify(arg);
            } catch (_err) {
              return String(arg);
            }
          })
          .join(" ");
        emitLog(level, joined, "");
      } catch (_err) {}
      return original.apply(this, arguments);
    };
  });

  window.addEventListener(
    "error",
    function (ev) {
      var src = ev && ev.filename ? String(ev.filename) + ":" + String(ev.lineno || 0) : "";
      emitLog("error", (ev && ev.message) || "script error", src);
    },
    true
  );

  window.addEventListener("unhandledrejection", function (ev) {
    var reason = ev && ev.reason;
    var text = reason && reason.message ? reason.message : reason;
    emitLog("error", "unhandledrejection: " + String(text));
  });

  // ---- 元素拾取 ----
  var highlightBox = null;
  var picking = false;

  function ensureHighlightBox() {
    if (highlightBox) return highlightBox;
    highlightBox = document.createElement("div");
    highlightBox.setAttribute("data-ol-preview-highlight", "true");
    highlightBox.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid rgb(10,132,255);" +
      "background:rgba(10,132,255,.12);border-radius:3px;transition:all .05s;display:none";
    document.documentElement.appendChild(highlightBox);
    return highlightBox;
  }

  function paintHighlight(el) {
    if (!el || typeof el.getBoundingClientRect !== "function") {
      if (highlightBox) highlightBox.style.display = "none";
      return;
    }
    var rect = el.getBoundingClientRect();
    var node = ensureHighlightBox();
    node.style.display = "block";
    node.style.left = rect.left + "px";
    node.style.top = rect.top + "px";
    node.style.width = rect.width + "px";
    node.style.height = rect.height + "px";
  }

  function buildSelector(el) {
    if (el.id) return "#" + el.id;
    var segments = [];
    var current = el;
    var depth = 0;
    while (current && current.nodeType === 1 && depth < 4) {
      var part = String(current.tagName || "").toLowerCase();
      var className =
        typeof current.className === "string"
          ? current.className.trim().split(/\s+/)[0]
          : "";
      if (className) {
        part += "." + className;
      } else if (current.parentElement) {
        var siblings = Array.prototype.filter.call(
          current.parentElement.children,
          function (child) {
            return child.tagName === current.tagName;
          }
        );
        if (siblings.length > 1) {
          part += ":nth-of-type(" + (siblings.indexOf(current) + 1) + ")";
        }
      }
      segments.unshift(part);
      if (current.id) {
        segments[0] = "#" + current.id;
        break;
      }
      current = current.parentElement;
      depth += 1;
    }
    return segments.join(" > ");
  }

  function findSourceLocation(el) {
    var node = el;
    for (var i = 0; i < 6 && node; i += 1) {
      var attr =
        node.getAttribute &&
        (node.getAttribute("data-source") ||
          node.getAttribute("data-v-inspector") ||
          node.getAttribute("data-inspector-file"));
      if (attr) {
        var match = String(attr).match(/^(.*?):(\d+)(?::(\d+))?$/);
        if (match) return { file: match[1], line: Number(match[2]) };
        return { file: String(attr), line: 0 };
      }
      var fiber = node.__reactFiber$;
      var debugSource = node._debugSource || (fiber && fiber._debugSource);
      if (debugSource && debugSource.fileName) {
        return { file: String(debugSource.fileName), line: Number(debugSource.lineNumber || 0) };
      }
      node = node.parentElement;
    }
    return null;
  }

  function isSensitiveElement(el) {
    if (!el || el.nodeType !== 1) return true;
    var tag = String(el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    var autoComplete = el.getAttribute && el.getAttribute("autocomplete");
    if (autoComplete && /password|cc-|one-time-code/i.test(autoComplete)) return true;
    if (el.querySelector && el.querySelector('input[type="password"]')) return true;
    return false;
  }

  function sanitizeOuterHtml(el, sensitive) {
    var tag = String(el.tagName || "").toLowerCase();
    if (sensitive) {
      var safeId = el.id ? ' id="' + String(el.id).replace(/"/g, "&quot;") + '"' : "";
      var safeType =
        el.getAttribute && el.getAttribute("type")
          ? ' type="' + String(el.getAttribute("type")).replace(/"/g, "&quot;") + '"'
          : "";
      return "<" + tag + safeId + safeType + ">[REDACTED_INPUT]</" + tag + ">";
    }
    var raw = String(el.outerHTML || "");
    raw = raw.replace(/\bvalue\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, 'value="[REDACTED]"');
    return redactSensitive(raw).slice(0, MAX_HTML_LEN);
  }

  function describeElement(el) {
    var styles = window.getComputedStyle(el);
    var rect = el.getBoundingClientRect();
    var sensitive = isSensitiveElement(el);
    return {
      tag: String(el.tagName || "").toLowerCase(),
      selector: buildSelector(el),
      text: sensitive ? "" : redactSensitive((el.textContent || "").trim()).slice(0, MAX_TEXT_LEN),
      cls: typeof el.className === "string" ? el.className.slice(0, 200) : "",
      isLeaf: el.children ? el.children.length === 0 : true,
      source: findSourceLocation(el),
      color: styles.color,
      background: styles.backgroundColor,
      fontSize: styles.fontSize,
      fontWeight: styles.fontWeight,
      padding: styles.padding,
      margin: styles.margin,
      borderRadius: styles.borderRadius,
      size: Math.round(rect.width) + "x" + Math.round(rect.height),
      outerHTML: sanitizeOuterHtml(el, sensitive),
    };
  }

  function emitPicked(el) {
    var msg = {};
    msg[PROTOCOL_KEY] = "preview-picked";
    msg.el = el ? describeElement(el) : null;
    postToHost(msg);
  }

  function onMouseMove(ev) {
    if (!picking) return;
    paintHighlight(ev.target);
  }

  function onClick(ev) {
    if (!picking) return;
    ev.preventDefault();
    ev.stopPropagation();
    stopPicking();
    emitPicked(ev.target);
  }

  function onKeyDown(ev) {
    if (picking && ev.key === "Escape") {
      stopPicking();
      emitPicked(null);
    }
  }

  function startPicking() {
    if (picking) return;
    picking = true;
    if (document.documentElement) {
      document.documentElement.style.cursor = "crosshair";
    }
    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown, true);
  }

  function stopPicking() {
    picking = false;
    if (document.documentElement) {
      document.documentElement.style.cursor = "";
    }
    paintHighlight(null);
    window.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKeyDown, true);
  }

  window.addEventListener("message", function (ev) {
    if (!ev || ev.source !== window.parent) return;
    var data = ev.data;
    if (!data || typeof data !== "object") return;
    var kind = data[PROTOCOL_KEY];
    if (kind !== "preview-handshake" && kind !== "preview-pick") return;
    if (!isAllowedHostOrigin(ev.origin)) return;

    if (hostOrigin === null) {
      hostOrigin = ev.origin;
      emitReady();
      emitLog("info", "OpenLumind preview bridge connected", "");
    } else if (ev.origin !== hostOrigin) {
      return;
    }

    if (kind === "preview-handshake") {
      emitReady();
      return;
    }
    if (data.on) startPicking();
    else stopPicking();
  });

  if (hostOrigin !== null) {
    emitReady();
    emitLog("info", "OpenLumind preview bridge connected", "");
  }
})();
