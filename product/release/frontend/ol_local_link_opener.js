/* Conversation links to local services open through the desktop's system opener. */
(function installLocalLinkOpener() {
  'use strict';

  function nativeInvoke() {
    var ti = window.__TAURI_INTERNALS__;
    if (ti && typeof ti.invoke === 'function') return ti.invoke.bind(ti);
    if (typeof window.__TAURI_INVOKE__ === 'function') return window.__TAURI_INVOKE__;
    return null;
  }

  function localHttpUrl(href) {
    if (typeof href !== 'string') return null;
    var raw = href.trim();
    if (!/^https?:\/\//i.test(raw)) return null;
    try {
      var url = new URL(raw);
      return /^https?:$/.test(url.protocol) &&
        /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(url.hostname) ? url : null;
    } catch (e) {
      return null;
    }
  }

  function openLocalLink(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    var url = link && localHttpUrl(link.getAttribute('href'));
    if (!url) return;
    var invoke = nativeInvoke();
    if (!invoke) return;
    // Capture before the conversation renderer can try to open a browser panel.
    event.preventDefault();
    event.stopPropagation();
    try { Promise.resolve(invoke('plugin:opener|open_url', { url: url.href })).catch(function () {}); } catch (e) {}
  }

  document.addEventListener('click', openLocalLink, true);
})();
