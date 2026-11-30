var e=Object.freeze([`https://cdnjs.cloudflare.com`,`https://esm.sh`,`https://cdn.jsdelivr.net`,`https://unpkg.com`]),t=[`default-src 'none'`,`script-src ${e.join(` `)} 'unsafe-inline'`,`style-src 'unsafe-inline' ${e.join(` `)} https://fonts.googleapis.com`,`font-src ${e.join(` `)} https://fonts.gstatic.com data:`,`img-src data: blob: ${e.join(` `)}`,`connect-src 'none'`,`form-action 'none'`,`frame-src 'none'`,`object-src 'none'`,`base-uri 'none'`].join(`; `),n=`allow-scripts`,r=Object.freeze({size:`mrday-viz:size`,theme:`mrday-viz:theme`,exportReq:`mrday-viz:export`,prompt:`mrday-viz:prompt`,link:`mrday-viz:link`,stream:`mrday-viz:stream`}),i=8e3,a=5e5,o=1600,s=320,c=Object.freeze({light:Object.freeze([`#2a78d6`,`#eb6834`,`#1baf7a`,`#eda100`,`#e87ba4`,`#008300`,`#4a3aa7`,`#e34948`]),dark:Object.freeze([`#3987e5`,`#d95926`,`#199e70`,`#c98500`,`#d55181`,`#008300`,`#9085e9`,`#e66767`])}),l=Object.freeze({"--viz-good":`#0ca30c`,"--viz-warn":`#fab219`,"--viz-bad":`#d03b3b`}),u=Object.freeze({"--viz-font":`--font`,"--viz-mono":`--mono`,"--viz-text":`--atc-text`,"--viz-dim":`--atc-dim`,"--viz-line":`--atc-border`,"--viz-bg":`--atc-bg`,"--viz-surface":`--popover-surface`,"--viz-accent":`--accent`}),d=Object.freeze({light:Object.freeze({"--viz-font":`-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`,"--viz-mono":`ui-monospace, SFMono-Regular, Menlo, monospace`,"--viz-text":`#1c1c1e`,"--viz-dim":`#6e6e73`,"--viz-line":`rgba(0, 0, 0, 0.09)`,"--viz-bg":`#ffffff`,"--viz-surface":`#ffffff`,"--viz-accent":`#0a84ff`}),dark:Object.freeze({"--viz-font":`-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`,"--viz-mono":`ui-monospace, SFMono-Regular, Menlo, monospace`,"--viz-text":`#d6d6d6`,"--viz-dim":`#8a8a8d`,"--viz-line":`rgba(255, 255, 255, 0.08)`,"--viz-bg":`#1f1f23`,"--viz-surface":`#242429`,"--viz-accent":`#4daafc`})});function f(){return[...Object.keys(u),...Object.keys(l),...c.light.map((e,t)=>`--viz-${t+1}`)]}function p(e,t){let n=t===`dark`?`dark`:`light`,r={};for(let[t,i]of Object.entries(u)){let a=``;try{a=String(e?.(i)??``).trim()}catch{a=``}r[t]=a&&!/[<>{};]/.test(a)?a:d[n][t]}return Object.assign(r,l),c[n].forEach((e,t)=>{r[`--viz-${t+1}`]=e}),{scheme:n,vars:r}}function m(e){let t=e?.scheme===`dark`?`dark`:`light`;return`:root{${Object.entries(e?.vars||{}).filter(([e,t])=>/^--viz-[a-z0-9-]+$/.test(e)&&typeof t==`string`&&!/[<>{};]/.test(t)).map(([e,t])=>`${e}:${t};`).join(``)}color-scheme:${t}}`}function h(e){return m(e)}var g=/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i;function _(e){let t=e&&typeof e==`object`?e:{},n=typeof t.code==`string`?t.code:typeof t.content==`string`?t.content:``;if(!n.trim())return{error:`\u7F3A code\uFF1Akind=svg \u65F6\u7ED9\u4E00\u4E2A <svg> \u5143\u7D20\uFF0Ckind=html \u65F6\u7ED9 HTML \u7247\u6BB5\u3002`};if(n.length>5e5)return{error:`code \u6709 ${n.length} \u4E2A\u5B57\u7B26\uFF0C\u8D85\u8FC7 ${a} \u7684\u4E0A\u9650\u3002\u628A\u6570\u636E\u7CBE\u7B80\uFF08\u805A\u5408\u3001\u62BD\u6837\uFF09\uFF0C\u6216\u8005\u62C6\u6210\u51E0\u5F20\u56FE\u3002`};let r=String(t.kind||``).trim().toLowerCase();if(r||=g.test(n)?`svg`:`html`,r!==`svg`&&r!==`html`)return{error:`kind \u53EA\u80FD\u662F svg \u6216 html\uFF08\u6536\u5230\u7684\u662F\u300C${String(t.kind).slice(0,20)}\u300D\uFF09\u3002Mermaid\u3001Chart.js \u8FD9\u7C7B\u5E93\u7528 kind=html\u3002`};if(r===`svg`&&!g.test(n))return{error:`kind=svg \u65F6 code \u5FC5\u987B\u4EE5\u4E00\u4E2A <svg> \u5143\u7D20\u5F00\u5934\uFF1B\u8981\u5199 HTML \u6216\u811A\u672C\u5C31\u7528 kind=html\u3002`};let i=String(t.title||t.name||``).replace(/\s+/g,` `).trim().slice(0,80),o=Number(t.height),s=Number.isFinite(o)&&o>0?x(o,120):null;return{kind:r,code:n,title:i,height:s}}function v(e){return String(e||``).replace(/^\uFEFF/,``).replace(/^\s*<\?xml[^>]*\?>\s*/i,``).replace(/^(\s*(?:<!--[\s\S]*?-->\s*)*)<!DOCTYPE\s+svg[^>[]*(?:\[[\s\S]*?\])?\s*>/i,`$1`)}function y(e){return JSON.stringify({v:1,kind:e.kind,title:e.title||``,height:e.height??null,code:e.code})}function b(e){let t;try{t=JSON.parse(String(e||``))}catch{return null}if(!t||t.v!==1)return null;let n=_(t);return n.error?null:n}function x(e,t=1){let n=Number(e);return Number.isFinite(n)?Math.round(Math.min(o,Math.max(t,n))):null}function S(e,t,n=null){if(e?.height)return e.height;let r=Number(n);if(Number.isFinite(r)&&r>0)return x(r);if(e?.kind===`svg`){let n=(String(e.code||``).match(/<svg\b[^>]*>/i)||[``])[0],r=n.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i),i=Number(t)>0?Number(t):640;if(r&&Number(r[1])>0&&Number(r[2])>0){let e=Number((n.match(/\swidth\s*=\s*["']?\s*([\d.]+)(?:px)?\s*["'\s>]/i)||[])[1]);return x((e>0?Math.min(i,e):i)*Number(r[2])/Number(r[1]),40)}}return s}function C(e,t){if(!e||e.origin!==`null`)return null;let n=e.data;if(!n||typeof n!=`object`)return null;let a=e.source;if(!a)return null;let o=null;for(let e of t||[]){let t=null;try{t=e?.win?.()||null}catch{t=null}if(t&&t===a){o=e;break}}if(!o)return null;if(n.type===r.size){let e=Number(n.h);return Number.isFinite(e)&&e>=0?{frame:o,type:`size`,h:Math.ceil(e),svg:n.svg===!0}:null}if(n.type===r.prompt){let e=typeof n.text==`string`?n.text.slice(0,i):``;if(!e.trim())return null;let t=(Array.isArray(n.files)?n.files:[]).slice(0,4).filter(e=>e&&typeof e==`object`&&typeof e.dataUrl==`string`&&e.dataUrl.length<=14e6&&/^data:(?:[a-z0-9.+-]+\/[a-z0-9.+-]+)?(?:;[a-z0-9.+-]+=[^;,]*)*;base64,[A-Za-z0-9+/]*=*$/i.test(e.dataUrl)).map(e=>{let t=e.dataUrl.slice(5,e.dataUrl.indexOf(`;`)).toLowerCase()||`application/octet-stream`;return{name:String(e.name||`file`).replace(/[\u0000-\u001f]/g,``).slice(0,120),dataUrl:e.dataUrl,mime:t,image:/^image\/(?:png|jpeg|gif|webp)$/.test(t)}});return{frame:o,type:`prompt`,text:e,files:t}}if(n.type===r.link){let e=``;try{let t=new URL(String(n.url||``));(t.protocol===`http:`||t.protocol===`https:`)&&(e=t.href)}catch{e=``}return e&&e.length<=2048?{frame:o,type:`link`,url:e}:null}return null}function w(e,t){let n=e&&typeof e==`object`?e:{},r=x(t,40);if(r==null)return{...n};let i=n.height??null;if(i==null||r<=i)return{height:r,delta:0,streak:0,growth:0,locked:!1};let a=r-i,o=!!n.delta&&Math.abs(a-n.delta)<=1;if(n.locked)return o?{...n}:{height:r,delta:a,streak:1,growth:a,locked:!1};let s=o?(n.streak||1)+1:1,c=o?(n.growth||0)+a:a;return s>=6&&c>=150?{height:i,delta:a,streak:s,growth:c,locked:!0}:{height:r,delta:a,streak:s,growth:c,locked:!1}}function T(e,t){let n=t===`svg`?`svg`:`png`;return`${String(e||``).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g,` `).replace(/^[\s.]+|[\s.]+$/g,``).replace(/\s+/g,` `).slice(0,60).trim()||`chart`}.${n}`}function E(e,t=4e7){return typeof e==`string`&&e.length<=t&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(e)}function D(e,t=1e7){return typeof e==`string`&&e.length<=t&&g.test(e)}function O(e){let t=Math.max(1,Math.round(String(e?.code||``).length/1024));return`\u5DF2\u5728\u56DE\u7B54\u91CC\u753B\u51FA${e?.title?`\u300C${e.title}\u300D`:`\u8FD9\u5F20\u56FE`}\uFF08${e?.kind===`svg`?`SVG`:`HTML`}\uFF0C\u7EA6 ${t} KB\uFF09\u3002\u7528\u6237\u5728\u5BF9\u8BDD\u91CC\u76F4\u63A5\u770B\u5F97\u5230\u5B83\uFF0C\u4E5F\u80FD\u4E0B\u8F7D PNG / SVG \u6216\u5728\u6D4F\u89C8\u5668\u91CC\u6253\u5F00\u3002\u4E0D\u7528\u518D\u628A\u4EE3\u7801\u8D34\u8FDB\u56DE\u590D\u6216\u63CF\u8FF0\u5B83\u7684\u6837\u5B50\uFF1B\u8981\u6539\u5C31\u5E26\u5B8C\u6574\u4EE3\u7801\u518D\u8C03\u7528\u4E00\u6B21\u3002`}var k=`
*,*::before,*::after{box-sizing:border-box}
:where(html){height:auto;background:transparent;color:var(--viz-text);font:14px/1.5 var(--viz-font);-webkit-font-smoothing:antialiased}
:where(body){margin:0;display:flow-root;background:transparent}
:where(body.mrday-viz-svg > svg:first-of-type){display:block;max-width:100%;height:auto;margin:0 auto}
:where(svg:not([fill])){fill:currentColor}
:where(a){color:var(--viz-accent)}
:where(h1,h2,h3,h4){margin:0 0 8px;line-height:1.3;font-weight:600}
:where(p){margin:0 0 8px}
:where(table){border-collapse:collapse;font-size:13px}
:where(th,td){padding:6px 10px;border-bottom:1px solid var(--viz-line);text-align:left}
:where(th){color:var(--viz-dim);font-weight:500}
:where(code,pre,kbd){font-family:var(--viz-mono);font-size:12px}
:where(button,input,select,textarea){font:inherit;color:inherit}
:where(button){display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--viz-line);background:var(--viz-surface);color:var(--viz-text);cursor:pointer;transition:background-color .12s,border-color .12s}
:where(button:hover){border-color:var(--viz-dim)}
:where(button:disabled){opacity:.45;cursor:default}
:where(input,select,textarea){height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--viz-line);background:var(--viz-surface);outline:none}
:where(input:focus,select:focus,textarea:focus){border-color:var(--viz-accent)}
:where(input[type=range],input[type=checkbox],input[type=radio]){height:auto;padding:0;accent-color:var(--viz-accent)}
#mrday-viz-error{margin:0 0 10px;padding:8px 10px;border-radius:8px;font:12px/1.5 var(--viz-mono);color:var(--viz-bad);background:color-mix(in srgb,var(--viz-bad) 10%,transparent);white-space:pre-wrap;overflow-wrap:anywhere}
`,A=`(function () {
  "use strict";
  var cfg = {};
  try { cfg = JSON.parse(document.getElementById("mrday-viz-cfg").textContent) || {}; } catch (e) {}
  var S = cfg.strings || {}, root = document.documentElement;
  var SIZE = ${JSON.stringify(r.size)}, THEME = ${JSON.stringify(r.theme)}, EXPORT = ${JSON.stringify(r.exportReq)};
  var PROMPT = ${JSON.stringify(r.prompt)}, LINK = ${JSON.stringify(r.link)}, STREAM = ${JSON.stringify(r.stream)};
  var lastH = -1, lastSvg = null, timer = 0;
  function largest(sel) {
    var best = null, area = 0, list = document.querySelectorAll(sel);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (sel === "svg" && el.parentElement && el.parentElement.closest("svg")) continue;
      var r = el.getBoundingClientRect(), a = r.width * r.height;
      if (a > area) { area = a; best = el; }
    }
    return area >= 400 ? best : null;
  }
  function measure() {
    timer = 0;
    var b = document.body;
    if (!b || !innerWidth) return;
    var h = Math.ceil(b.getBoundingClientRect().height), svg = !!largest("svg");
    if (h === lastH && svg === lastSvg) return;
    lastH = h; lastSvg = svg;
    try { parent.postMessage({ type: SIZE, h: h, svg: svg }, "*"); } catch (e) {}
  }
  function schedule() { if (!timer) timer = setTimeout(measure, 30); }
  function watch() {
    schedule();
    if (typeof ResizeObserver !== "function" || !document.body) return;
    var ro = new ResizeObserver(schedule);
    ro.observe(document.body);
    ro.observe(root);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch); else watch();
  addEventListener("load", schedule);
  addEventListener("resize", schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);

  var notes = 0;
  function note(text) {
    if (!document.body) { document.addEventListener("DOMContentLoaded", function () { note(text); }); return; }
    if (notes >= 3) return;
    notes++;
    var box = document.getElementById("mrday-viz-error");
    if (!box) { box = document.createElement("div"); box.id = "mrday-viz-error"; box.setAttribute("role", "alert"); document.body.insertBefore(box, document.body.firstChild); }
    var line = document.createElement("div");
    line.textContent = String(text).slice(0, 300);
    box.appendChild(line);
    schedule();
  }
  addEventListener("error", function (e) {
    var t = e.target;
    if (t && t !== window && t.tagName === "SCRIPT") { note((S.libFailed || "") + " " + (t.getAttribute("src") || "")); return; }
    if (e.message) note((S.scriptError || "") + " " + e.message);
  }, true);
  addEventListener("unhandledrejection", function (e) { var r = e && e.reason; note((S.scriptError || "") + " " + ((r && r.message) || r)); });
  document.addEventListener("securitypolicyviolation", function (e) {
    var d = String(e.effectiveDirective || e.violatedDirective || "");
    if (/^(connect-src|img-src|font-src|script-src|script-src-elem|frame-src|form-action)$/.test(d)) note((S.blocked || "") + " " + (e.blockedURI || d));
  });
  function hostPost(o) { try { parent.postMessage(o, "*"); } catch (x) {} }
  window.sendPrompt = function (text, files) {
    var s = String(text == null ? "" : text);
    if (!s.trim()) return false;
    hostPost({ type: PROMPT, text: s.slice(0, ${i}), files: Array.isArray(files) ? files.slice(0, 4) : [] });
    return true;
  };
  window.openLink = function (url) {
    var u = String(url || "").trim();
    if (!/^https?:[/][/]/i.test(u)) return false;
    hostPost({ type: LINK, url: u.slice(0, 2048) });
    return true;
  };
  addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    if (href.charAt(0) === "#") return;
    e.preventDefault();
    openLink(href);
  }, true);
  function humanize(n) { var t = String(n || "").replace(/_text$/, "").replace(/_/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); }
  function labelFor(form, el, key) {
    var t = el.getAttribute("data-label") || "";
    if (!t && el.id) { var l = form.querySelector('label[for="' + el.id.replace(/"/g, "") + '"]'); if (l) t = l.textContent; }
    if (!t && el.type !== "checkbox" && el.type !== "radio" && el.closest("label")) t = el.closest("label").textContent;
    if (!t) { var g = form.querySelector('[data-label-for="' + key.replace(/"/g, "") + '"]'); if (g) t = g.textContent; }
    t = String(t || "").replace(/\\s+/g, " ").trim();
    return t || humanize(key);
  }
  function answers(form) {
    var keys = [], vals = {}, labels = {}, notes = [], reads = [];
    var els = form.querySelectorAll("input, select, textarea");
    for (var i = 0; i < els.length; i++) {
      var el = els[i], key = el.name || el.getAttribute("data-name") || "";
      if (!key || el.disabled || el.type === "submit" || el.type === "button" || el.type === "reset" || el.type === "hidden") continue;
      if (!(key in vals)) { keys.push(key); vals[key] = []; labels[key] = labelFor(form, el, key); }
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked) { var lab = el.closest("label"); vals[key].push(el.value && el.value !== "on" ? el.value : (lab ? lab.textContent.replace(/\\s+/g, " ").trim() : (S.formYes || "yes"))); }
      } else if (el.tagName === "SELECT") {
        for (var j = 0; j < el.options.length; j++) if (el.options[j].selected && el.options[j].value !== "") vals[key].push(el.options[j].text.trim());
      } else if (el.type === "file") {
        for (var k = 0; k < (el.files || []).length; k++) {
          var f = el.files[k];
          vals[key].push(f.name);
          if (f.size <= 10485760 && reads.length < 4) reads.push(f);
          else notes.push(f.name);
        }
      } else if (String(el.value || "").trim()) vals[key].push(String(el.value).trim());
    }
    var parts = [], tails = [];
    for (var m = 0; m < keys.length; m++) {
      var v = vals[keys[m]].join(", ");
      if (!v) continue;
      if (v.length > 200) { parts.push(labels[keys[m]] + ": (" + v.length + " " + (S.formLong || "characters") + ")"); tails.push(labels[keys[m]] + ":\\n" + v); continue; }
      var flat = v.replace(/\\s*\\n\\s*/g, " / ");
      parts.push(labels[keys[m]] + ": " + (flat.length > 80 ? '"' + flat.replace(/"/g, '\\\\"') + '"' : flat));
    }
    if (!parts.length) return;
    var title = form.getAttribute("data-title") || "";
    var line = (title ? title + " \u2014 " : "") + parts.join(" · ");
    if (notes.length) line += "\\n(" + (S.formNotAttached || "not attached:") + " " + notes.join(", ") + ")";
    if (tails.length) line += "\\n--- " + (S.formFull || "full text") + " ---\\n" + tails.join("\\n\\n");
    if (!reads.length) { sendPrompt(line); return; }
    var files = [], left = reads.length;
    reads.forEach(function (f) {
      var r = new FileReader();
      r.onload = function () { files.push({ name: f.name, dataUrl: String(r.result || "") }); if (--left === 0) sendPrompt(line, files); };
      r.onerror = function () { if (--left === 0) sendPrompt(line, files); };
      r.readAsDataURL(f);
    });
  }
  function submitterOf(t) {
    var b = t && t.closest ? t.closest("button, input") : null;
    if (!b || !b.form || b.disabled) return null;
    var ty = String(b.type || "").toLowerCase();
    return ty === "submit" || ty === "image" ? b : null;
  }
  function submitForm(form, by) {
    if (!form.noValidate && !(by && by.formNoValidate) && form.reportValidity && !form.reportValidity()) return;
    var ev;
    try { ev = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: by || null }); } catch (x) { ev = new Event("submit", { bubbles: true, cancelable: true }); }
    if (form.dispatchEvent(ev)) answers(form);
  }
  addEventListener("click", function (e) {
    if (e.defaultPrevented) return;
    var sk = e.target && e.target.closest ? e.target.closest("[data-skip]") : null;
    if (!sk || !sk.closest("form")) return;
    e.preventDefault();
    sendPrompt(S.formSkipped || "(skipped the form)");
  });
  addEventListener("click", function (e) {
    var by = e.defaultPrevented ? null : submitterOf(e.target);
    if (!by) return;
    e.preventDefault();
    submitForm(by.form, by);
  });
  var TYPED = /^(text|search|url|tel|email|password|number|date|month|week|time|datetime-local)$/;
  addEventListener("keydown", function (e) {
    var el = e.target;
    if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || !el || el.tagName !== "INPUT" || !el.form || !TYPED.test(el.type)) return;
    var list = el.form.elements, typed = 0;
    for (var i = 0; i < list.length; i++) {
      if (submitterOf(list[i])) return;
      if (list[i].tagName === "INPUT" && TYPED.test(list[i].type)) typed++;
    }
    e.preventDefault();
    if (typed === 1) submitForm(el.form, null);
  });
  if (window.HTMLFormElement) HTMLFormElement.prototype.requestSubmit = function (by) { submitForm(this, by || null); };
  addEventListener("submit", function (e) {
    if (!e.isTrusted || !e.target || e.target.tagName !== "FORM") return;
    var stopped = e.defaultPrevented;
    e.preventDefault();
    if (!stopped) answers(e.target);
  });

  function cs(name) { return getComputedStyle(root).getPropertyValue(name).trim(); }
  function varsCss() {
    var out = "", names = cfg.vars || [];
    for (var i = 0; i < names.length; i++) { var v = cs(names[i]); if (v) out += names[i] + ":" + v + ";"; }
    return out;
  }
  function styles(inside) {
    var out = "", list = document.querySelectorAll("style");
    for (var i = 0; i < list.length; i++) if (list[i].id !== "mrday-viz-theme" && !(inside && inside.contains(list[i]))) out += list[i].textContent + "\\n";
    return out;
  }
  function svgText(svg) {
    var clone = svg.cloneNode(true), r = svg.getBoundingClientRect();
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    if (!clone.getAttribute("width")) clone.setAttribute("width", String(Math.round(r.width)));
    if (!clone.getAttribute("height")) clone.setAttribute("height", String(Math.round(r.height)));
    var st = document.createElementNS("http://www.w3.org/2000/svg", "style");
    st.textContent = ":root{" + varsCss() + "color:" + cs("--viz-text") + ";font-family:" + cs("--viz-font") + "}" + styles(svg);
    clone.insertBefore(st, clone.firstChild);
    return new XMLSerializer().serializeToString(clone);
  }
  function paint(w, h, draw) {
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    var g = c.getContext("2d");
    g.fillStyle = cs("--viz-bg") || "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    draw(g, c);
    return c.toDataURL("image/png");
  }
  function imagePng(text, w, h) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" })), img = new Image();
      img.onload = function () {
        try { resolve(paint(w * 2, h * 2, function (g, c) { g.drawImage(img, 0, 0, c.width, c.height); })); }
        catch (e) { reject(e); }
        finally { URL.revokeObjectURL(url); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("image")); };
      img.src = url;
    });
  }
  // \u6574\u9875\uFF08\u4E0D\u6B62\u4E00\u5757\u753B\u5E03\u6216\u4E00\u5F20 SVG\uFF09\uFF1A\u628A body \u514B\u9686\u8FDB foreignObject \u5F53\u56FE\u7247\u753B\u3002\u753B\u5E03\u7684\u50CF\u7D20\u4E0D\u5728 DOM \u91CC\uFF0C
  // \u5148\u5404\u81EA\u6362\u6210\u4E00\u5F20 <img>\u3002\u62FC SVG \u7528 DOM + XMLSerializer\uFF0C\u4E0D\u62FC\u5B57\u7B26\u4E32\u2014\u2014\u6837\u5F0F\u91CC\u7684 < \u548C & \u5728 XML \u91CC\u8981\u8F6C\u4E49\u3002
  function pagePng() {
    var b = document.body, r = b.getBoundingClientRect(), clone = b.cloneNode(true);
    var from = b.querySelectorAll("canvas"), to = clone.querySelectorAll("canvas");
    for (var i = 0; i < from.length && i < to.length; i++) {
      var img = document.createElement("img");
      try { img.src = from[i].toDataURL("image/png"); } catch (e) { continue; }
      img.style.width = from[i].getBoundingClientRect().width + "px";
      to[i].parentNode.replaceChild(img, to[i]);
    }
    var bad = clone.querySelectorAll("script,#mrday-viz-error");
    for (var j = 0; j < bad.length; j++) bad[j].parentNode.removeChild(bad[j]);
    var SVG = "http://www.w3.org/2000/svg", XHTML = "http://www.w3.org/1999/xhtml";
    var svg = document.createElementNS(SVG, "svg"), fo = document.createElementNS(SVG, "foreignObject");
    svg.setAttribute("width", String(Math.ceil(r.width)));
    svg.setAttribute("height", String(Math.ceil(r.height)));
    fo.setAttribute("width", "100%");
    fo.setAttribute("height", "100%");
    var wrap = document.createElementNS(XHTML, "div"), st = document.createElementNS(XHTML, "style");
    st.textContent = ":root,div{" + varsCss() + "}" + styles();
    wrap.setAttribute("style", "color:" + cs("--viz-text") + ";font:14px/1.5 " + cs("--viz-font"));
    wrap.appendChild(st);
    while (clone.firstChild) wrap.appendChild(clone.firstChild);
    fo.appendChild(wrap);
    svg.appendChild(fo);
    return imagePng(new XMLSerializer().serializeToString(svg), r.width, r.height);
  }
  function png() {
    var svg = largest("svg"), cv = largest("canvas"), b = document.body.getBoundingClientRect();
    var area = function (el) { if (!el) return 0; var r = el.getBoundingClientRect(); return r.width * r.height; };
    var whole = b.width * b.height, best = area(cv) >= area(svg) ? cv : svg;
    var one = function () {
      if (!best) return Promise.reject(new Error(S.nothing || "nothing"));
      if (best.tagName === "CANVAS") return Promise.resolve(paint(best.width, best.height, function (g) { g.drawImage(best, 0, 0); }));
      var r = best.getBoundingClientRect();
      return imagePng(svgText(best), r.width, r.height);
    };
    if (cfg.kind === "svg" || (best && area(best) >= whole * 0.7)) return one();
    return pagePng().catch(one);
  }
  function exportTo(port, format) {
    var done = function (m) { try { port.postMessage(m); } catch (e) {} };
    try {
      if (format === "svg") {
        var s = largest("svg");
        if (!s) { done({ ok: false, format: "svg", reason: "no-svg" }); return; }
        done({ ok: true, format: "svg", data: svgText(s) });
        return;
      }
      png().then(function (data) { done({ ok: true, format: "png", data: data }); }, function (e) { done({ ok: false, format: "png", reason: String((e && e.message) || e).slice(0, 200) }); });
    } catch (e) { done({ ok: false, format: format, reason: String((e && e.message) || e).slice(0, 200) }); }
  }
  addEventListener("message", function (e) {
    if (e.source !== parent) return;
    var d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.type === THEME && typeof d.css === "string") {
      var st = document.getElementById("mrday-viz-theme");
      if (st) st.textContent = d.css;
      root.setAttribute("data-theme", d.scheme === "dark" ? "dark" : "light");
      try { dispatchEvent(new CustomEvent("mrday-viz-theme", { detail: { scheme: root.getAttribute("data-theme") } })); } catch (x) {}
      schedule();
      return;
    }
    if (d.type === EXPORT && e.ports && e.ports[0]) exportTo(e.ports[0], d.format);
    if (d.type === STREAM && cfg.stream && typeof d.html === "string" && document.body) {
      document.body.innerHTML = d.html;
      schedule();
    }
  });
})();`,j=e=>String(e).replace(/<\/(script)/gi,`<\\/$1`).replace(/<!--/g,`<\\!--`),M=e=>String(e).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`),N=e=>String(e).replace(/&/g,`&amp;`).replace(/"/g,`&quot;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`);function P(e,n,{strings:r={},standalone:i=!1,stream:a=!1}={}){let o=n?.scheme===`dark`?`dark`:`light`,s=JSON.stringify({kind:e.kind,strings:r,vars:f(),stream:!!a}).replace(/</g,`\\u003c`),c=i?`:where(body){padding:24px;max-width:1040px;margin:0 auto;min-height:100vh;background:var(--viz-bg)}`:``;return`<!doctype html><html data-theme="`+o+`"><head><meta http-equiv="Content-Security-Policy" content="${N(t)}"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="viewport" content="width=device-width,initial-scale=1">`+(e.title?`<title>${M(e.title)}</title>`:``)+`<style id="mrday-viz-theme">${m(n)}</style><style id="mrday-viz-base">${k}${c}</style><script type="application/json" id="mrday-viz-cfg">${s}<\/script><script>${j(A)}<\/script></head><body${e.kind===`svg`?` class="mrday-viz-svg"`:``}>${e.code}</body></html>`}function F(e,r,{strings:i={}}={}){let a=r?.scheme===`dark`?`dark`:`light`,o=r?.vars?.[`--viz-bg`]&&!/[<>{};"]/.test(r.vars[`--viz-bg`])?r.vars[`--viz-bg`]:a===`dark`?`#1f1f23`:`#ffffff`,s=P(e,r,{strings:i,standalone:!0});return`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${N(t)}"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${M(e.title||`Mr. Day One`)}</title><style>html,body{margin:0;height:100%;background:${o};color-scheme:${a}}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe sandbox="${n}" referrerpolicy="no-referrer" title="${N(e.title||``)}" srcdoc="${N(s)}"></iframe></body></html>`}var I=Object.freeze({svg:`svg`,html:`html`,htm:`html`}),L=4e5,R=40,z=new Set([`png`,`jpg`,`jpeg`,`gif`,`webp`,`svg`,`avif`,`bmp`,`ico`]),B=new Set([`woff`,`woff2`,`ttf`,`otf`]);function V(e){return I[String(e||``).split(/[\\/]/).pop().split(`.`).pop().toLowerCase()]||``}function H(e){return String(e||``).split(/[\\/]/).pop()||``}function U(e){let t=String(e||``).trim();return!t||t.startsWith(`#`)||t.startsWith(`/`)||t.startsWith(`\\`)||/^[a-z][a-z0-9+.-]*:/i.test(t)?``:t.replace(/[?#].*$/,``)}function W(e,t){let n=String(e||``).replace(/\\/g,`/`).split(`/`),r=n[0]===``,i=n.filter((e,t)=>e!==``||t===0);for(let e of String(t||``).replace(/\\/g,`/`).split(`/`))if(!(!e||e===`.`))if(e===`..`){if(i.length<=+!!r)return``;i.pop()}else i.push(e);let a=i.join(`/`);return r&&!a.startsWith(`/`)?`/`+a:a}var G=e=>String(e||``).split(`/`).pop().split(`.`).pop().toLowerCase(),K=(e,t)=>{let n=e.match(RegExp(`\\s${t}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,`i`));return n?n[1]??n[2]??n[3]??``:null};function q(e){let t=String(e||``),n=[],r=(e,t)=>{let r=U(t);r&&!n.some(t=>t.kind===e&&t.rel===r)&&n.push({kind:e,rel:r})};for(let e of t.match(/<link\b[^>]*>/gi)||[]){let t=K(e,`rel`),n=K(e,`href`);t&&/\bstylesheet\b/i.test(t)&&G(U(n))===`css`&&r(`css`,n)}for(let e of t.matchAll(/<script\b([^>]*)>\s*<\/script\s*>/gi)){let t=K(e[0],`src`);/^[mc]?js$/.test(G(U(t)))&&r(`js`,t)}for(let e of t.match(/<(?:img|source|image|video|input)\b[^>]*>/gi)||[])for(let t of[`src`,`href`,`xlink:href`,`poster`]){let n=K(e,t.replace(`:`,`\\:`));n!=null&&z.has(G(U(n)))&&r(`data`,n)}for(let e of J(t))r(`data`,e);return n}function J(e){let t=[];for(let n of String(e||``).matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)){let e=U(n[2]),r=G(e);e&&(z.has(r)||B.has(r))&&!t.includes(n[2])&&t.push(n[2])}return t}var Y=e=>String(e).replace(/<\/(style)/gi,`<\\/$1`),X=e=>String(e).replace(/<\/(script)/gi,`<\\/$1`).replace(/<!--/g,`<\\!--`);function Z(e,t){let n=(e,n)=>{let r=t.get(U(n));return r&&r.kind===e?r.text:null},r=String(e||``);return r=r.replace(/<link\b[^>]*>/gi,e=>{let t=K(e,`rel`);if(!t||!/\bstylesheet\b/i.test(t))return e;let r=n(`css`,K(e,`href`));return r==null?e:`<style>${Y(r)}</style>`}),r=r.replace(/<script\b([^>]*)>\s*<\/script\s*>/gi,(e,t)=>{let r=n(`js`,K(e,`src`));return r==null?e:`<script${t.replace(/\s(?:src|integrity|crossorigin|defer|async)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi,``)}>${X(r)}<\/script>`}),r=r.replace(/(<(?:img|source|image|video|input)\b[^>]*?\s(?:src|href|xlink:href|poster)\s*=\s*)(["'])([^"']*)\2/gi,(e,t,r,i)=>{let a=n(`data`,i);return a==null?e:`${t}${r}${a}${r}`}),r=r.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,(e,t,r)=>{let i=n(`data`,r);return i==null?e:`url("${i}")`}),r}async function Q(e,t,{rel:n=e}={}){let r=V(e);if(!r)return{error:`${n} \u4E0D\u662F .svg / .html \u6587\u4EF6\u3002\u56FE\u7247\u7528 view_image\uFF1B\u8981\u753B\u56FE\u5C31\u76F4\u63A5\u7ED9 code\u3002`};let i;try{i=String(await t.readText(e)??``)}catch(e){return{error:`\u8BFB\u4E0D\u5230 ${n}\uFF1A${String(e?.message||e).slice(0,200)}`}}if(!i.trim())return{error:`${n} \u662F\u7A7A\u6587\u4EF6\u3002`};if(i.length>5e5)return{error:`${n} \u6709 ${i.length} \u4E2A\u5B57\u7B26\uFF0C\u8D85\u8FC7 ${a} \u7684\u4E0A\u9650\u3002\u8FD9\u4E48\u5927\u7684\u9875\u9762\u8BA9\u7528\u6237\u5728\u6D4F\u89C8\u5668\u91CC\u6253\u5F00\uFF0C\u522B\u585E\u8FDB\u5BF9\u8BDD\u3002`};r===`svg`&&(i=v(i));let o=String(e).replace(/\\/g,`/`).replace(/\/[^/]*$/,``),s=new Map,c=[],l=a-i.length,u=0,d=async({kind:e,rel:n})=>{if(s.has(n)||c.includes(n))return;if(u>=R){c.push(n);return}let r=W(o,n);if(!r){c.push(n);return}let i=``;try{i=String((e===`data`?await t.readDataUrl(r):await t.readText(r))??``)}catch{i=``}if(!i||e===`data`&&!i.startsWith(`data:`)||i.length>L||i.length>l){c.push(n);return}l-=i.length,u++,s.set(n,{kind:e,text:i})};for(let e of q(i))await d(e);for(let[,e]of[...s])if(e.kind===`css`)for(let t of J(e.text))await d({kind:`data`,rel:U(t)});return{kind:r,code:s.size?Z(i,s):i,title:H(n),inlined:s.size,skipped:c}}export{b as C,m as D,p as E,h as O,_ as S,O as T,T as _,q as a,D as b,H as c,a as d,o as f,F as g,P as h,W as i,t as l,C as m,J as n,U as o,r as p,Q as r,V as s,Z as t,n as u,S as v,y as w,w as x,E as y};