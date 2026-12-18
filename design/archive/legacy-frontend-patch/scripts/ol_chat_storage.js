/* 会话的本地应急副本优先保住活跃会话文本；完整历史与原始截图由 SQLite 主存档负责。 */
(function installChatStorageGuard() {
  'use strict';

  var proto = window.Storage && window.Storage.prototype;
  if (!proto || !proto.setItem || proto.setItem.__olChatStorageGuard) return;
  var mirror;
  try { mirror = window.localStorage; } catch (error) { return; }
  if (!mirror) return;

  var write = proto.setItem;
  var read = proto.getItem;
  var remove = proto.removeItem;
  var openKey = 'michael-ide.chat-sessions';
  var closedKey = 'michael-ide.chat-sessions.closed';
  var embeddedImage = /data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/gi;
  var imageLimit = 60000;
  var omittedImage = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="40">' +
    '<text x="8" y="25" font-family="system-ui,sans-serif" font-size="12" fill="#9aa0a6">' +
    '（图片太大，本地应急副本未保留）</text></svg>');
  var heavyFields = ['memory', 'fileHistory', 'ctxFloor'];

  function tryWrite(area, key, value) {
    try {
      write.call(area, key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function stripFields(session, fields) {
    if (!session || typeof session !== 'object') return session;
    var copy = {};
    var changed = false;
    for (var k in session) {
      if (!Object.prototype.hasOwnProperty.call(session, k)) continue;
      if (fields.indexOf(k) >= 0) {
        changed = true;
        continue;
      }
      copy[k] = session[k];
    }
    return changed ? copy : session;
  }

  function trimClosedSessions(area, key, parsed) {
    var list = parsed.closedSessions;
    if (!Array.isArray(list) || !list.length) return false;
    // 1) 先剥离已关闭会话里体积最大的派生缓存字段（完整记录在 conversations.sqlite3）。
    var stripped = list.map(function (s) { return stripFields(s, heavyFields); });
    var next = Object.assign({}, parsed, { closedSessions: stripped });
    if (tryWrite(area, key, JSON.stringify(next))) return true;
    // 2) 仍写不下时按时间由旧到新逐步裁短，直至清空应急镜像。
    var keep = stripped.slice();
    while (keep.length > 0) {
      var nextLen = keep.length === 1 ? 0 : Math.floor(keep.length / 2);
      keep = nextLen > 0 ? keep.slice(keep.length - nextLen) : [];
      if (tryWrite(area, key, JSON.stringify(Object.assign({}, parsed, { closedSessions: keep })))) {
        return true;
      }
    }
    return false;
  }

  function trimOpenSessions(area, key, parsed) {
    var list = parsed.sessions;
    if (!Array.isArray(list) || !list.length) return false;
    var activeIdx = typeof parsed.activeIdx === 'number' && parsed.activeIdx >= 0 && parsed.activeIdx < list.length
      ? parsed.activeIdx : 0;
    // 1) 保留当前活跃会话完整不变，仅剥离非活跃会话的派生缓存字段。
    var compactInactive = list.map(function (s, idx) {
      return idx === activeIdx ? s : stripFields(s, heavyFields);
    });
    if (tryWrite(area, key, JSON.stringify(Object.assign({}, parsed, { sessions: compactInactive })))) {
      return true;
    }
    // 2) 再剥离活跃会话的 fileHistory / ctxFloor（保留正文与 memory）。
    var compactAll = compactInactive.map(function (s, idx) {
      return idx === activeIdx ? stripFields(s, ['fileHistory', 'ctxFloor']) : s;
    });
    if (tryWrite(area, key, JSON.stringify(Object.assign({}, parsed, { sessions: compactAll })))) {
      return true;
    }
    // 3) 仍写不下时只保留当前活跃会话及最近会话，并同步修正 activeIdx。
    var activeSession = stripFields(list[activeIdx], heavyFields);
    var others = [];
    for (var i = 0; i < compactAll.length; i++) {
      if (i !== activeIdx) others.push({ idx: i, item: compactAll[i], ts: Number(list[i] && list[i].updatedAt) || i });
    }
    others.sort(function (a, b) { return b.ts - a.ts; });
    var limit = Math.min(others.length, 4);
    while (limit >= 0) {
      var chosen = others.slice(0, limit).concat([{ idx: activeIdx, item: activeSession }]);
      chosen.sort(function (a, b) { return a.idx - b.idx; });
      var newActiveIdx = 0;
      var out = [];
      for (var j = 0; j < chosen.length; j++) {
        if (chosen[j].idx === activeIdx) newActiveIdx = j;
        out.push(chosen[j].item);
      }
      if (tryWrite(area, key, JSON.stringify(Object.assign({}, parsed, { sessions: out, activeIdx: newActiveIdx })))) {
        return true;
      }
      limit = limit === 0 ? -1 : Math.floor(limit / 2);
    }
    return false;
  }

  /**
   * 保持原始写入；触到配额时分级降级应急镜像：
   *   1) 去掉超大内嵌图片；
   *   2) 写活跃会话时先腾出已关闭会话镜像（已落 SQLite 主库）；
   *   3) 剥离非活跃/已关闭会话的派生大字段或按时间裁剪应急镜像。
   */
  function saveChatMirror(key, value) {
    try {
      return write.apply(this, arguments);
    } catch (error) {
      if (this !== mirror || !error || error.name !== 'QuotaExceededError' ||
          (key !== openKey && key !== closedKey) ||
          typeof value !== 'string') throw error;
      // 大次数的正则量词在数 MB 截图上可能耗尽浏览器的正则调用栈。
      var reduced = value.replace(embeddedImage, function (url, data) {
        return data.length >= imageLimit ? omittedImage : url;
      });
      if (reduced !== value && tryWrite(this, key, reduced)) return;

      // 写活跃会话镜像前，先释放已关闭会话的应急镜像（完整历史已存在 SQLite 主库）。
      if (key === openKey && typeof read === 'function' && typeof remove === 'function') {
        try {
          var existingClosed = read.call(mirror, closedKey);
          if (typeof existingClosed === 'string' && existingClosed.length > 64) {
            remove.call(mirror, closedKey);
            if (tryWrite(this, key, reduced)) return;
          }
        } catch (e) {}
      }

      // 结构化分级瘦身，避免纯文本长对话撑满 5 MiB WKWebView localStorage 配额。
      try {
        var parsed = JSON.parse(reduced);
        if (parsed && typeof parsed === 'object') {
          if (key === closedKey && trimClosedSessions(this, key, parsed)) return;
          if (key === openKey && trimOpenSessions(this, key, parsed)) return;
        }
      } catch (e) {}

      throw error;
    }
  }
  saveChatMirror.__olChatStorageGuard = true;
  proto.setItem = saveChatMirror;
})();
