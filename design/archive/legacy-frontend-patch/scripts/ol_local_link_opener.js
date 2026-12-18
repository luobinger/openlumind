/* Dual-mode conversation link & embedded native browser pane bridge:
 *  - Plain left-click on any http(s) link falls through to the IDE's right-hand
 *    browser pane (backed by a real Tauri child WKWebView via browser_pane_tab
 *    + embedded_browser_sync_bounds).
 *  - Cmd+Click / Ctrl+Click / middle-click on any http(s) link opens directly
 *    in the user's system default browser via `plugin:opener|open_url`.
 *  - Synchronizes the `.lp__mirror` stage rectangle to the child WKWebView and
 *    automatically hides it when occluded by a modal/dialog/overlay.
 */
(function installEmbeddedBrowserBridge() {
  'use strict';

  function nativeInvoke() {
    var ti = window.__TAURI_INTERNALS__;
    if (ti && typeof ti.invoke === 'function') return ti.invoke.bind(ti);
    if (typeof window.__TAURI_INVOKE__ === 'function') return window.__TAURI_INVOKE__;
    return null;
  }

  function httpUrl(href) {
    if (typeof href !== 'string') return null;
    var raw = href.trim();
    if (!/^https?:\/\//i.test(raw)) return null;
    try {
      var url = new URL(raw);
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch (e) {
      return null;
    }
  }

  function openExternalOnModifier(event) {
    if (event.defaultPrevented) return;
    var isMiddle = event.type === 'auxclick' && event.button === 1;
    var isModifierClick = event.type === 'click' && event.button === 0 && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;
    if (!isMiddle && !isModifierClick) return;
    var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    var url = link && httpUrl(link.getAttribute('href'));
    if (!url) return;
    var invoke = nativeInvoke();
    if (!invoke) return;
    event.preventDefault();
    event.stopPropagation();
    try { Promise.resolve(invoke('plugin:opener|open_url', { url: url.href })).catch(function () {}); } catch (e) {}
  }

  document.addEventListener('click', openExternalOnModifier, true);
  document.addEventListener('auxclick', openExternalOnModifier, true);

  /* ---- Child WKWebView geometry & modal occlusion synchronizer ---- */
  var lastKey = '';
  var lastVisible = false;
  var observedEl = null;
  var resizeObs = null;
  var scheduled = false;

  function hasVisibleModalOverlay() {
    if (typeof document.querySelectorAll !== 'function') return false;
    var nodes = document.querySelectorAll('[role="dialog"],[aria-modal="true"],.modal-backdrop,.settings-overlay');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n) continue;
      if (n.closest && n.closest('.lp')) continue;
      if ((n.offsetWidth || 0) > 0 && (n.offsetHeight || 0) > 0) return true;
      if (typeof n.getBoundingClientRect === 'function') {
        var r = n.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) return true;
      }
    }
    return false;
  }

  function isOccludedByOverlay(mirror, rect) {
    if (document.visibilityState === 'hidden') return true;
    if (hasVisibleModalOverlay()) return true;
    if (typeof document.elementFromPoint === 'function') {
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      var hit = document.elementFromPoint(cx, cy);
      if (hit) {
        var pane = mirror.closest ? mirror.closest('.lp') : null;
        var insideMirror = mirror.contains ? mirror.contains(hit) : hit === mirror;
        var insidePane = pane && pane.contains ? pane.contains(hit) : false;
        if (!insideMirror && !insidePane) return true;
      }
    }
    return false;
  }

  function sendBounds(x, y, width, height, visible) {
    var invoke = nativeInvoke();
    if (!invoke) return;
    var rx = visible ? Math.max(0, Math.round(x)) : 0;
    var ry = visible ? Math.max(0, Math.round(y)) : 0;
    var rw = visible ? Math.max(0, Math.round(width)) : 0;
    var rh = visible ? Math.max(0, Math.round(height)) : 0;
    var key = rx + ':' + ry + ':' + rw + ':' + rh + ':' + (visible ? '1' : '0');
    if (key === lastKey) return;
    if (!visible && !lastVisible && lastKey === '') return;
    lastKey = key;
    lastVisible = !!visible;
    try {
      Promise.resolve(invoke('embedded_browser_sync_bounds', {
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        visible: !!visible
      })).catch(function () {});
    } catch (e) {}
  }

  function syncNow() {
    scheduled = false;
    if (typeof document.querySelector !== 'function') return;
    var mirror = document.querySelector('.lp__mirror');
    if (!mirror || mirror.isConnected === false) {
      if (resizeObs && observedEl) {
        try { resizeObs.disconnect(); } catch (e) {}
        observedEl = null;
      }
      sendBounds(0, 0, 0, 0, false);
      return;
    }

    var wait = mirror.querySelector ? mirror.querySelector('.lp__mirror-wait') : null;
    if (wait && wait.style && wait.style.display !== 'none') {
      wait.style.display = 'none';
    }

    if (typeof ResizeObserver === 'function' && observedEl !== mirror) {
      if (resizeObs) {
        try { resizeObs.disconnect(); } catch (e) {}
      }
      try {
        resizeObs = new ResizeObserver(scheduleSync);
        resizeObs.observe(mirror);
        observedEl = mirror;
      } catch (e) {}
    }

    var rect = typeof mirror.getBoundingClientRect === 'function' ? mirror.getBoundingClientRect() : null;
    if (!rect || rect.width < 20 || rect.height < 20 || isOccludedByOverlay(mirror, rect)) {
      sendBounds(0, 0, 0, 0, false);
      return;
    }
    sendBounds(rect.left, rect.top, rect.width, rect.height, true);
  }

  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(syncNow);
    } else {
      setTimeout(syncNow, 0);
    }
  }

  if (typeof MutationObserver === 'function' && document.documentElement) {
    try {
      new MutationObserver(scheduleSync).observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden']
      });
    } catch (e) {}
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', scheduleSync);
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', scheduleSync);
  }
  if (typeof setInterval === 'function') {
    setInterval(function () {
      if (typeof document.querySelector === 'function' && (document.querySelector('.lp__mirror') || lastVisible)) {
        syncNow();
      }
    }, 300);
  }
  window.__OL_EMBEDDED_BROWSER_SYNC__ = syncNow;
})();
