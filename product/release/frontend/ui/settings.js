/* 设置页结构增强：左栏分组可折叠、长页高级参数默认折叠、顶部快速跳转条与搜索命中自动展开。 */
(function (rootScope) {
  'use strict';

  var STORAGE_GROUPS_KEY = 'ol_settings_groups_v1';
  var STORAGE_NAV_KEY = 'ol_settings_nav_collapsed_v1';

  // 这些次级/高级参数分组默认折叠，保持首页焦点清晰；命中搜索或手动展开后会记住偏好。
  var DEFAULT_COLLAPSED_TITLES = new Set([
    '团队', 'Team',
    '小戴', 'XiaoDai',
    '应用图标', 'App Icon',
    '软件皮肤', 'App Skin',
    '自动处理', 'Automation',
    '终端', 'Terminal',
    '工作流', 'Workflow', 'Workflows',
    '留下来的工作树', 'Worktrees', 'Remaining Worktrees',
    '工作与数据', 'Work & Data',
    '密钥库', 'Key Vault', 'Secrets',
    'AI 的网络', 'AI Network',
    '我的设备', 'My Devices',
    '运行日志', 'Diagnostics', 'Runtime Logs',
    '截图', 'Screenshots',
    '性能', 'Performance'
  ]);

  function isEn(doc) {
    var lang = (doc && doc.documentElement && doc.documentElement.getAttribute('lang')) || '';
    return /^en\b/i.test(lang);
  }

  function txt(doc, zh, en) {
    return isEn(doc) ? en : zh;
  }

  function readJsonMap(key, storage) {
    var store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store || typeof store.getItem !== 'function') return {};
    try {
      var raw = store.getItem(key);
      if (!raw) return {};
      var obj = JSON.parse(raw);
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function writeJsonMap(key, obj, storage) {
    var store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store || typeof store.setItem !== 'function') return;
    try {
      store.setItem(key, JSON.stringify(obj));
    } catch (_) {}
  }

  function buildChevronSvg(doc, cls) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('class', cls);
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

  function getGroupTitleText(titleEl) {
    if (!titleEl) return '';
    if (titleEl.getAttribute('data-ol-title')) {
      return titleEl.getAttribute('data-ol-title');
    }
    var cloneText = '';
    if (titleEl.childNodes && titleEl.childNodes.length) {
      for (var i = 0; i < titleEl.childNodes.length; i += 1) {
        var n = titleEl.childNodes[i];
        if (n.classList && (n.classList.contains('ol-group-meta') || n.classList.contains('ol-group-chev'))) continue;
        cloneText += n.textContent || '';
      }
    } else {
      cloneText = titleEl.textContent || '';
    }
    cloneText = cloneText.trim();
    if (cloneText) titleEl.setAttribute('data-ol-title', cloneText);
    return cloneText;
  }

  function countGroupItems(groupEl) {
    if (!groupEl) return 0;
    var rows = groupEl.querySelectorAll(':scope > .settings-row, :scope > .tool-row, :scope > .rtg-field');
    var count = 0;
    for (var i = 0; i < rows.length; i += 1) {
      if (!rows[i].hidden && rows[i].getAttribute('hidden') === null) count += 1;
    }
    return count;
  }

  function hasActiveDescendant(groupEl) {
    if (!groupEl) return false;
    return !!(
      groupEl.classList && groupEl.classList.contains('is-focus') ||
      groupEl.querySelector('.is-flash, [aria-expanded="true"], input:focus, select:focus')
    );
  }

  function shouldDefaultCollapseGroup(titleText, indexOnPage) {
    if (!titleText) return false;
    if (DEFAULT_COLLAPSED_TITLES.has(titleText)) return true;
    return indexOnPage >= 3;
  }

  function makeGroupKey(pageName, titleText) {
    return (pageName || 'general') + '::' + titleText;
  }

  function applyGroupCollapsedState(groupEl, titleEl, collapsed) {
    var flag = collapsed ? '1' : '0';
    groupEl.setAttribute('data-ol-collapsible', '1');
    groupEl.setAttribute('data-ol-collapsed', flag);
    if (titleEl) {
      titleEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    }
  }

  function expandContainingGroup(targetEl, doc, storage) {
    if (!targetEl || !targetEl.closest) return false;
    var groupEl = targetEl.closest('.settings-group[data-ol-collapsible="1"]');
    if (!groupEl || groupEl.getAttribute('data-ol-collapsed') !== '1') return false;
    var titleEl = groupEl.querySelector(':scope > .settings-group__title');
    applyGroupCollapsedState(groupEl, titleEl, false);
    var body = groupEl.closest('.feature-panel__body');
    var pageName = body ? body.getAttribute('data-page') || '' : '';
    var titleText = getGroupTitleText(titleEl);
    if (titleText) {
      var saved = readJsonMap(STORAGE_GROUPS_KEY, storage);
      saved[makeGroupKey(pageName, titleText)] = false;
      writeJsonMap(STORAGE_GROUPS_KEY, saved, storage);
    }
    syncJumpToolbarState(body, doc);
    return true;
  }

  function syncJumpToolbarState(body, doc) {
    if (!body) return;
    var bar = body.querySelector(':scope > .ol-settings-toolbar');
    if (!bar) return;
    var groups = body.querySelectorAll(':scope > .settings-group[data-ol-collapsible="1"]');
    var anyCollapsed = false;
    for (var i = 0; i < groups.length; i += 1) {
      if (groups[i].getAttribute('data-ol-collapsed') === '1') {
        anyCollapsed = true;
        break;
      }
    }
    var toggleBtn = bar.querySelector('.ol-settings-toggle-all');
    if (toggleBtn) {
      toggleBtn.setAttribute('data-all-state', anyCollapsed ? 'collapsed' : 'expanded');
      toggleBtn.textContent = anyCollapsed
        ? txt(doc, '展开高级项', 'Expand advanced')
        : txt(doc, '收起高级项', 'Collapse advanced');
    }
  }

  function toggleAllGroups(body, expandAll, doc, storage) {
    if (!body) return;
    var pageName = body.getAttribute('data-page') || '';
    var groups = body.querySelectorAll(':scope > .settings-group[data-ol-collapsible="1"]');
    var saved = readJsonMap(STORAGE_GROUPS_KEY, storage);
    for (var i = 0; i < groups.length; i += 1) {
      var grp = groups[i];
      var titleEl = grp.querySelector(':scope > .settings-group__title');
      var titleText = getGroupTitleText(titleEl);
      var collapsed = expandAll ? false : shouldDefaultCollapseGroup(titleText, i);
      applyGroupCollapsedState(grp, titleEl, collapsed);
      if (titleText) {
        saved[makeGroupKey(pageName, titleText)] = collapsed;
      }
    }
    writeJsonMap(STORAGE_GROUPS_KEY, saved, storage);
    syncJumpToolbarState(body, doc);
  }

  function syncSearchClear(panel, doc) {
    var searchBox = panel.querySelector('.feature-search');
    var input = searchBox ? searchBox.querySelector('.feature-search__input') : null;
    if (!searchBox || !input) return;
    var clearBtn = searchBox.querySelector('.ol-settings-search-clear');
    if (!clearBtn) {
      clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ol-settings-search-clear';
      clearBtn.setAttribute('aria-label', txt(doc, '清空搜索', 'Clear search'));
      clearBtn.textContent = '×';
      clearBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        input.value = '';
        if (typeof Event === 'function') {
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (typeof input.focus === 'function') input.focus();
      });
      searchBox.appendChild(clearBtn);
      input.addEventListener('input', function () {
        clearBtn.hidden = !String(input.value || '').trim();
      });
    }
    clearBtn.hidden = !String(input.value || '').trim();
  }

  function syncNavGroups(panel, doc, storage, isGame) {
    var tabsBox = panel.querySelector('.feature-panel__tabs');
    if (!tabsBox) return;
    var kids = tabsBox.children;
    var navState = readJsonMap(STORAGE_NAV_KEY, storage);
    var curGroupKey = '';
    var curTabs = [];

    function flushGroup() {
      if (!curGroupKey || !curTabs.length) return;
      var hasActive = false;
      for (var j = 0; j < curTabs.length; j += 1) {
        if (curTabs[j].classList.contains('is-active')) {
          hasActive = true;
          break;
        }
      }
      var collapsed = !isGame && !hasActive && navState[curGroupKey] === true;
      for (var k = 0; k < curTabs.length; k += 1) {
        if (collapsed) curTabs[k].classList.add('is-ol-nav-hidden');
        else curTabs[k].classList.remove('is-ol-nav-hidden');
      }
    }

    var currentHeader = null;
    for (var i = 0; i < kids.length; i += 1) {
      var el = kids[i];
      if (el.classList.contains('feature-tab__group')) {
        flushGroup();
        curGroupKey = getGroupTitleText(el);
        curTabs = [];
        currentHeader = el;
        if (isGame) {
          el.removeAttribute('data-ol-nav-collapsible');
          el.removeAttribute('data-ol-nav-collapsed');
          el.removeAttribute('aria-expanded');
          el.removeAttribute('tabindex');
          el.removeAttribute('role');
          var oldChev = el.querySelector(':scope > .ol-nav-group__chev');
          if (oldChev) oldChev.remove();
          continue;
        }
        el.setAttribute('data-ol-nav-collapsible', '1');
        if (!el.getAttribute('role')) el.setAttribute('role', 'button');
        if (!el.getAttribute('tabindex')) el.setAttribute('tabindex', '0');
        if (!el.querySelector(':scope > .ol-nav-group__chev')) {
          el.appendChild(buildChevronSvg(doc, 'ic ol-nav-group__chev'));
        }
        var isCollapsed = navState[curGroupKey] === true;
        // 若当前选中项在该组内，强行保持展开防止误藏当前页签
        for (var m = i + 1; m < kids.length; m += 1) {
          if (kids[m].classList.contains('feature-tab__group')) break;
          if (kids[m].classList.contains('is-active')) {
            isCollapsed = false;
            break;
          }
        }
        el.setAttribute('data-ol-nav-collapsed', isCollapsed ? '1' : '0');
        el.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');

        if (!el.getAttribute('data-ol-nav-bound')) {
          el.setAttribute('data-ol-nav-bound', '1');
          (function (hdr) {
            var handleToggle = function () {
              var gKey = getGroupTitleText(hdr);
              if (!gKey) return;
              var cur = readJsonMap(STORAGE_NAV_KEY, storage);
              var next = hdr.getAttribute('data-ol-nav-collapsed') !== '1';
              cur[gKey] = next;
              writeJsonMap(STORAGE_NAV_KEY, cur, storage);
              syncNavGroups(panel, doc, storage, false);
            };
            hdr.addEventListener('click', handleToggle);
            hdr.addEventListener('keydown', function (ev) {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                handleToggle();
              }
            });
          })(currentHeader);
        }
      } else if (el.classList.contains('feature-tab')) {
        curTabs.push(el);
      }
    }
    flushGroup();
  }

  function unwrapBodyGroups(body) {
    if (!body) return;
    var bar = body.querySelector(':scope > .ol-settings-toolbar');
    if (bar) bar.remove();
    var groups = body.querySelectorAll(':scope > .settings-group[data-ol-collapsible]');
    for (var i = 0; i < groups.length; i += 1) {
      var grp = groups[i];
      grp.removeAttribute('data-ol-collapsible');
      grp.removeAttribute('data-ol-collapsed');
      var titleEl = grp.querySelector(':scope > .settings-group__title');
      if (titleEl) {
        titleEl.removeAttribute('aria-expanded');
        titleEl.removeAttribute('role');
        titleEl.removeAttribute('tabindex');
        var meta = titleEl.querySelector(':scope > .ol-group-meta');
        if (meta) meta.remove();
        var chev = titleEl.querySelector(':scope > .ol-group-chev');
        if (chev) chev.remove();
      }
    }
  }

  function syncSettingsUi(doc, storage) {
    if (!doc || !doc.documentElement) return false;
    var panel = doc.querySelector('.feature-panel');
    if (!panel || panel.hidden || panel.getAttribute('hidden') !== null) return false;

    var isGame = doc.documentElement.getAttribute('data-game') === 'on';
    syncNavGroups(panel, doc, storage, isGame);

    var body = panel.querySelector('.feature-panel__body');
    if (!body) return false;
    if (isGame) {
      unwrapBodyGroups(body);
      return true;
    }

    syncSearchClear(panel, doc);

    var pageName = body.getAttribute('data-page') || '';
    var saved = readJsonMap(STORAGE_GROUPS_KEY, storage);
    var allGroups = body.querySelectorAll(':scope > .settings-group');
    var titledGroups = [];

    for (var i = 0; i < allGroups.length; i += 1) {
      var grp = allGroups[i];
      if (grp.hidden || grp.getAttribute('hidden') !== null) continue;
      var titleEl = grp.querySelector(':scope > .settings-group__title');
      if (!titleEl) continue;
      var titleText = getGroupTitleText(titleEl);
      if (!titleText) continue;

      var itemCount = countGroupItems(grp);
      // 至少保留含可见条目或说明卡的标题分组可折叠
      var hasVisibleBody = false;
      for (var c = 0; c < grp.children.length; c += 1) {
        var ch = grp.children[c];
        if (ch !== titleEl && !ch.hidden && ch.getAttribute('hidden') === null) {
          hasVisibleBody = true;
          break;
        }
      }
      if (!hasVisibleBody) continue;

      var idx = titledGroups.length;
      titledGroups.push({ group: grp, titleEl: titleEl, title: titleText, count: itemCount });

      if (!titleEl.getAttribute('role')) titleEl.setAttribute('role', 'button');
      if (!titleEl.getAttribute('tabindex')) titleEl.setAttribute('tabindex', '0');

      var metaSpan = titleEl.querySelector(':scope > .ol-group-meta');
      if (itemCount > 0) {
        if (!metaSpan) {
          metaSpan = doc.createElement('span');
          metaSpan.className = 'ol-group-meta';
          titleEl.appendChild(metaSpan);
        }
        var label = txt(doc, itemCount + ' 项', itemCount + (itemCount === 1 ? ' item' : ' items'));
        if (metaSpan.textContent !== label) metaSpan.textContent = label;
      } else if (metaSpan) {
        metaSpan.remove();
      }

      var chev = titleEl.querySelector(':scope > .ol-group-chev');
      if (!chev) {
        chev = buildChevronSvg(doc, 'ic ol-group-chev');
        titleEl.appendChild(chev);
      } else if (chev.parentNode === titleEl && titleEl.lastElementChild !== chev) {
        titleEl.appendChild(chev);
      }

      var gKey = makeGroupKey(pageName, titleText);
      var collapsed;
      if (hasActiveDescendant(grp)) {
        collapsed = false;
      } else if (Object.prototype.hasOwnProperty.call(saved, gKey)) {
        collapsed = !!saved[gKey];
      } else {
        collapsed = shouldDefaultCollapseGroup(titleText, idx);
      }
      applyGroupCollapsedState(grp, titleEl, collapsed);

      if (!titleEl.getAttribute('data-ol-group-bound')) {
        titleEl.setAttribute('data-ol-group-bound', '1');
        (function (gEl, tEl) {
          var onToggle = function () {
            var curPage = body.getAttribute('data-page') || '';
            var tText = getGroupTitleText(tEl);
            var next = gEl.getAttribute('data-ol-collapsed') !== '1';
            applyGroupCollapsedState(gEl, tEl, next);
            if (tText) {
              var map = readJsonMap(STORAGE_GROUPS_KEY, storage);
              map[makeGroupKey(curPage, tText)] = next;
              writeJsonMap(STORAGE_GROUPS_KEY, map, storage);
            }
            syncJumpToolbarState(body, doc);
          };
          tEl.addEventListener('click', onToggle);
          tEl.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              onToggle();
            }
          });
        })(grp, titleEl);
      }
    }

    // 顶部快速跳转条：仅在含 2 个及以上可折叠分组的长页面出现
    var existingBar = body.querySelector(':scope > .ol-settings-toolbar');
    if (titledGroups.length < 2) {
      if (existingBar) existingBar.remove();
      return true;
    }

    var sig = pageName + '|' + titledGroups.map(function (item) { return item.title; }).join('|');
    if (!existingBar || existingBar.getAttribute('data-ol-sig') !== sig) {
      if (existingBar) existingBar.remove();
      var bar = doc.createElement('div');
      bar.className = 'ol-settings-toolbar';
      bar.setAttribute('data-ol-sig', sig);

      var jumps = doc.createElement('div');
      jumps.className = 'ol-settings-jumps';
      for (var j = 0; j < titledGroups.length; j += 1) {
        (function (entry) {
          var pill = doc.createElement('button');
          pill.type = 'button';
          pill.className = 'ol-settings-jump';
          pill.textContent = entry.title;
          pill.addEventListener('click', function () {
            if (entry.group.getAttribute('data-ol-collapsed') === '1') {
              applyGroupCollapsedState(entry.group, entry.titleEl, false);
              var curPage = body.getAttribute('data-page') || '';
              var map = readJsonMap(STORAGE_GROUPS_KEY, storage);
              map[makeGroupKey(curPage, entry.title)] = false;
              writeJsonMap(STORAGE_GROUPS_KEY, map, storage);
              syncJumpToolbarState(body, doc);
            }
            var siblings = jumps.querySelectorAll('.ol-settings-jump');
            for (var s = 0; s < siblings.length; s += 1) siblings[s].classList.remove('is-active');
            pill.classList.add('is-active');
            if (typeof entry.group.scrollIntoView === 'function') {
              entry.group.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          });
          jumps.appendChild(pill);
        })(titledGroups[j]);
      }

      var toggleAllBtn = doc.createElement('button');
      toggleAllBtn.type = 'button';
      toggleAllBtn.className = 'ol-settings-toggle-all';
      toggleAllBtn.addEventListener('click', function () {
        var isAllExpanded = toggleAllBtn.getAttribute('data-all-state') === 'expanded';
        toggleAllGroups(body, !isAllExpanded, doc, storage);
      });

      bar.appendChild(jumps);
      bar.appendChild(toggleAllBtn);

      var head = body.querySelector(':scope > .tool-head');
      if (head && head.nextSibling) body.insertBefore(bar, head.nextSibling);
      else if (head) body.appendChild(bar);
      else body.insertBefore(bar, body.firstChild);
    }

    syncJumpToolbarState(body, doc);
    return true;
  }

  function install(doc, win) {
    if (!doc || !doc.documentElement || typeof MutationObserver !== 'function') return function () {};
    var applying = false;
    var scheduled = false;
    var panelObs = null;
    var boundPanel = null;

    function runSync() {
      scheduled = false;
      if (applying) return;
      applying = true;
      try {
        syncSettingsUi(doc, win && win.localStorage);
      } finally {
        applying = false;
      }
      bindPanelObserver();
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

    panelObs = new MutationObserver(function (records) {
      if (applying) return;
      for (var i = 0; i < records.length; i += 1) {
        var r = records[i];
        if (r.type === 'attributes' && r.attributeName === 'class') {
          var t = r.target;
          if (t && t.classList && t.classList.contains('is-flash')) {
            applying = true;
            try {
              if (expandContainingGroup(t, doc, win && win.localStorage) && typeof t.scrollIntoView === 'function') {
                t.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            } finally {
              applying = false;
            }
          }
          continue;
        }
        if (r.type === 'attributes' && (r.attributeName === 'hidden' || r.attributeName === 'data-page')) {
          scheduleSync();
          return;
        }
        if (r.type === 'childList') {
          scheduleSync();
          return;
        }
      }
    });

    function bindPanelObserver() {
      var panel = doc.querySelector('.feature-panel');
      if (panel === boundPanel) return;
      panelObs.disconnect();
      boundPanel = panel || null;
      if (boundPanel) {
        panelObs.observe(boundPanel, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['hidden', 'data-page', 'class']
        });
      }
    }

    var bodyObs = new MutationObserver(function () {
      if (applying) return;
      if (!boundPanel || !boundPanel.isConnected) {
        scheduleSync();
      }
    });

    var attrObs = new MutationObserver(function () {
      if (!applying) scheduleSync();
    });

    var start = function () {
      runSync();
      if (doc.body) {
        bodyObs.observe(doc.body, { childList: true });
      }
      attrObs.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['data-game', 'lang']
      });
    };

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }

    return function () {
      if (panelObs) panelObs.disconnect();
      bodyObs.disconnect();
      attrObs.disconnect();
    };
  }

  var api = {
    STORAGE_GROUPS_KEY: STORAGE_GROUPS_KEY,
    STORAGE_NAV_KEY: STORAGE_NAV_KEY,
    DEFAULT_COLLAPSED_TITLES: DEFAULT_COLLAPSED_TITLES,
    shouldDefaultCollapseGroup: shouldDefaultCollapseGroup,
    expandContainingGroup: expandContainingGroup,
    toggleAllGroups: toggleAllGroups,
    syncSettingsUi: syncSettingsUi,
    install: install
  };

  if (rootScope) {
    rootScope.__olSettings = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    install(document, window);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
