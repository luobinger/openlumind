/* 会话的本地应急副本优先保住文本；原始截图仍由主存档负责。 */
(function installChatStorageGuard() {
  'use strict';

  var proto = window.Storage && window.Storage.prototype;
  if (!proto || !proto.setItem || proto.setItem.__olChatStorageGuard) return;
  var mirror;
  try { mirror = window.localStorage; } catch (error) { return; }
  if (!mirror) return;

  var write = proto.setItem;
  var embeddedImage = /data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/gi;
  var imageLimit = 60000;
  var omittedImage = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="40">' +
    '<text x="8" y="25" font-family="system-ui,sans-serif" font-size="12" fill="#9aa0a6">' +
    '（图片太大，本地应急副本未保留）</text></svg>');

  /** 保持原始写入；仅在会话镜像触到配额时去掉超大内嵌图片后重试一次。 */
  function saveChatMirror(key, value) {
    try {
      return write.apply(this, arguments);
    } catch (error) {
      if (this !== mirror || !error || error.name !== 'QuotaExceededError' ||
          (key !== 'michael-ide.chat-sessions' && key !== 'michael-ide.chat-sessions.closed') ||
          typeof value !== 'string') throw error;
      // 大次数的正则量词在数 MB 截图上可能耗尽浏览器的正则调用栈。
      var reduced = value.replace(embeddedImage, function (url, data) {
        return data.length >= imageLimit ? omittedImage : url;
      });
      if (reduced !== value) {
        try { return write.call(this, key, reduced); } catch (retryError) { /* 保留调用方原来会收到的错误。 */ }
      }
      throw error;
    }
  }
  saveChatMirror.__olChatStorageGuard = true;
  proto.setItem = saveChatMirror;
})();
