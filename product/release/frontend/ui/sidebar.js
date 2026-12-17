/* 侧栏结构增强：为 Agent「近期对话」按时间段做可折叠分组，兼容桌面交互与游戏模式旁路。 */
(function (rootScope) {
  'use strict';

  var STORAGE_KEY = 'ol_sidebar_time_collapsed_v1';
  var BUCKET_ORDER = ['today', 'yesterday', 'week', 'earlier'];
  var LABELS = {
    zh: { today: '今天', yesterday: '昨天', week: '本周', earlier: '更早' },
    en: { today: 'Today', yesterday: 'Yesterday', week: 'This week', earlier: 'Earlier' }
  };

  function getLangKey(doc) {
    var lang = (doc && doc.documentElement && doc.documentElement.getAttribute('lang')) || '';
    return /^zh\b/i.test(lang) || !lang ? 'zh' : 'en';
  }

  function classifyAge(ageText) {
    var text = String(ageText == null ? '' : ageText).trim().toLowerCase();
    if (!text) return 'today';
    if (/^(now|just\s*now|刚刚|刚才|今天|today)$/.test(text)) return 'today';
    if (/^\d+\s*(s|sec|m|min|h|hr|hrs|秒|分钟?|小时)$/.test(text)) return 'today';
    if (/^(1\s*(d|day|天)|yesterday|昨天)$/.test(text)) return 'yesterday';
    var daysMatch = text.match(/^(\d+)\s*(d|days|天)$/);
    if (daysMatch) {
      var days = Number(daysMatch[1]);
      if (days >= 2 && days <= 6) return 'week';
      return days <= 1 ? (days === 1 ? 'yesterday' : 'today') : 'earlier';
    }
    if (/^(this\s*week|本周)$/.test(text)) return 'week';
    return 'earlier';
  }

  function readCollapsed(storage) {
    var store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store || typeof store.getItem !== 'function') return new Set();
    try {
      var raw = store.getItem(STORAGE_KEY);
      if (!raw) return new Set();
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.filter(function (x) { return typeof x === 'string'; })) : new Set();
    } catch (_) {
      return new Set();
    }
  }

  function writeCollapsed(collapsedSet, storage) {
    var store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store || typeof store.setItem !== 'function') return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(Array.from(collapsedSet)));
    } catch (_) {}
  }

  function unwrapChatGroups(chatsEl) {
    if (!chatsEl) return;
    var groups = chatsEl.querySelectorAll(':scope > .ol-time-group');
    if (!groups || !groups.length) return;
    var frag = chatsEl.ownerDocument.createDocumentFragment();
    var sessions = chatsEl.querySelectorAll('.desk-sess');
    for (var i = 0; i < sessions.length; i += 1) {
      frag.appendChild(sessions[i]);
    }
    chatsEl.textContent = '';
    chatsEl.appendChild(frag);
  }

  function buildChevronSvg(doc) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ic ol-time-group__chev');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    var path = doc.createElementNS(ns, 'path');
    path.setAttribute('d', 'M6 4l4 4-4 4');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function needsRegroup(chatsEl, plan, langKey) {
    var children = chatsEl.children;
    if (children.length !== plan.length) return true;
    for (var i = 0; i < plan.length; i += 1) {
      var groupEl = children[i];
      if (!groupEl.classList || !groupEl.classList.contains('ol-time-group')) return true;
      if (groupEl.getAttribute('data-bucket') !== plan[i].bucket) return true;
      if (groupEl.getAttribute('data-lang') !== langKey) return true;
      var listEl = groupEl.querySelector(':scope > .ol-time-group__list');
      if (!listEl || listEl.children.length !== plan[i].items.length) return true;
      for (var j = 0; j < plan[i].items.length; j += 1) {
        if (listEl.children[j] !== plan[i].items[j]) return true;
      }
    }
    return false;
  }

  function syncChatTimeGroups(doc, storage) {
    if (!doc || !doc.documentElement) return false;
    var rootEl = doc.documentElement;
    var isDesktop = rootEl.getAttribute('data-ui-mode') === 'desktop';
    var isGame = rootEl.getAttribute('data-game') === 'on';
    var chatsEls = doc.querySelectorAll('.panel.assistant > .desk-side .desk-chats');
    if (!chatsEls || !chatsEls.length) return false;

    var changed = false;
    var langKey = getLangKey(doc);
    var dict = LABELS[langKey] || LABELS.zh;
    var collapsed = readCollapsed(storage);

    for (var c = 0; c < chatsEls.length; c += 1) {
      var chatsEl = chatsEls[c];
      if (!isDesktop || isGame) {
        if (chatsEl.querySelector(':scope > .ol-time-group')) {
          unwrapChatGroups(chatsEl);
          changed = true;
        }
        continue;
      }

      var sessions = Array.prototype.slice.call(chatsEl.querySelectorAll('.desk-sess'));
      if (!sessions.length) {
        if (chatsEl.querySelector(':scope > .ol-time-group')) {
          chatsEl.textContent = '';
          changed = true;
        }
        continue;
      }

      var buckets = { today: [], yesterday: [], week: [], earlier: [] };
      for (var i = 0; i < sessions.length; i += 1) {
        var sess = sessions[i];
        var ageEl = sess.querySelector('.desk-sess__age');
        var bucket = classifyAge(ageEl ? ageEl.textContent : '');
        buckets[bucket].push(sess);
      }

      var plan = [];
      for (var b = 0; b < BUCKET_ORDER.length; b += 1) {
        var key = BUCKET_ORDER[b];
        if (buckets[key].length) {
          plan.push({ bucket: key, label: dict[key], items: buckets[key] });
        }
      }

      if (!needsRegroup(chatsEl, plan, langKey)) {
        // 同步折叠态与计数，避免本地状态与 DOM 漂移
        for (var gIdx = 0; gIdx < chatsEl.children.length; gIdx += 1) {
          var existing = chatsEl.children[gIdx];
          var bk = existing.getAttribute('data-bucket');
          var isCol = collapsed.has(bk);
          existing.setAttribute('data-collapsed', isCol ? '1' : '0');
          var btn = existing.querySelector(':scope > .ol-time-group__head');
          if (btn) btn.setAttribute('aria-expanded', isCol ? 'false' : 'true');
        }
        continue;
      }

      var frag = doc.createDocumentFragment();
      for (var p = 0; p < plan.length; p += 1) {
        var item = plan[p];
        var isCollapsed = collapsed.has(item.bucket);
        var groupEl = doc.createElement('div');
        groupEl.className = 'ol-time-group';
        groupEl.setAttribute('data-bucket', item.bucket);
        groupEl.setAttribute('data-lang', langKey);
        groupEl.setAttribute('data-collapsed', isCollapsed ? '1' : '0');

        var headBtn = doc.createElement('button');
        headBtn.type = 'button';
        headBtn.className = 'ol-time-group__head';
        headBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
        headBtn.appendChild(buildChevronSvg(doc));

        var titleSpan = doc.createElement('span');
        titleSpan.className = 'ol-time-group__label';
        titleSpan.textContent = item.label;
        headBtn.appendChild(titleSpan);

        var countSpan = doc.createElement('span');
        countSpan.className = 'ol-time-group__count';
        countSpan.textContent = String(item.items.length);
        headBtn.appendChild(countSpan);

        (function (grp, hd, bkKey) {
          // 阻止 pointerdown 冒泡到 desktop-mode 的 .desk-folders 委托，避免其捕获态单次 click 拦截吞掉紧随其后的 click。
          hd.addEventListener('pointerdown', function (ev) {
            if (!ev || ev.button === undefined || ev.button === 0) {
              if (ev && ev.stopPropagation) ev.stopPropagation();
            }
          });
          hd.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var nextCollapsed = grp.getAttribute('data-collapsed') !== '1';
            grp.setAttribute('data-collapsed', nextCollapsed ? '1' : '0');
            hd.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
            var cur = readCollapsed(storage);
            if (nextCollapsed) cur.add(bkKey);
            else cur.delete(bkKey);
            writeCollapsed(cur, storage);
          });
        })(groupEl, headBtn, item.bucket);

        var listEl = doc.createElement('div');
        listEl.className = 'ol-time-group__list';
        for (var k = 0; k < item.items.length; k += 1) {
          listEl.appendChild(item.items[k]);
        }

        groupEl.appendChild(headBtn);
        groupEl.appendChild(listEl);
        frag.appendChild(groupEl);
      }

      chatsEl.textContent = '';
      chatsEl.appendChild(frag);
      changed = true;
    }

    return changed;
  }

  function install(doc, win) {
    if (!doc || !doc.documentElement || typeof MutationObserver !== 'function') return function () {};
    var applying = false;
    var scheduled = false;
    var observedFolders = null;

    function runSync() {
      scheduled = false;
      if (applying) return;
      applying = true;
      try {
        syncChatTimeGroups(doc, win && win.localStorage);
      } finally {
        applying = false;
      }
      bindFoldersObserver();
    }

    function scheduleSync() {
      if (applying || scheduled) return;
      scheduled = true;
      if (win && typeof win.requestAnimationFrame === 'function') {
        win.requestAnimationFrame(runSync);
      } else {
        setTimeout(runSync, 0);
      }
    }

    var foldersObserver = new MutationObserver(function () {
      if (!applying) scheduleSync();
    });

    function bindFoldersObserver() {
      var target = doc.querySelector('.panel.assistant > .desk-side .desk-folders');
      if (target === observedFolders) return;
      foldersObserver.disconnect();
      observedFolders = target || null;
      if (observedFolders) {
        foldersObserver.observe(observedFolders, { childList: true, subtree: true });
      }
    }

    // 仅在尚未挂上 .desk-folders 或侧栏整体切换时监听 body
    var shellObserver = new MutationObserver(function (records) {
      if (applying) return;
      for (var i = 0; i < records.length; i += 1) {
        var t = records[i].target;
        if (!observedFolders || (t && t.closest && (t.closest('.desk-side') || t.classList && t.classList.contains('assistant')))) {
          scheduleSync();
          return;
        }
      }
    });

    var attrObserver = new MutationObserver(function () {
      if (!applying) scheduleSync();
    });

    var start = function () {
      runSync();
      if (doc.body) {
        shellObserver.observe(doc.body, { childList: true, subtree: true });
      }
      attrObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['data-ui-mode', 'data-game', 'lang', 'data-desk-group']
      });
    };

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }

    return function () {
      foldersObserver.disconnect();
      shellObserver.disconnect();
      attrObserver.disconnect();
    };
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    BUCKET_ORDER: BUCKET_ORDER,
    classifyAge: classifyAge,
    syncChatTimeGroups: syncChatTimeGroups,
    unwrapChatGroups: unwrapChatGroups,
    install: install
  };

  if (rootScope) {
    rootScope.__olSidebar = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    install(document, window);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
