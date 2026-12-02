/* 缩小会话内嵌截图，避免图片占满流式草稿和本地应急副本。 */
(function installChatMedia() {
  'use strict';
  if (window.__olMediaSlimmer) return;
  window.__olMediaSlimmer = true;

  var MAX_EDGE = 1600;
  var QUALITY = 0.72;
  var MIN_SRC = 320 * 1024;
  var KEEP_IF_EDGE_OK = 1200 * 1024;
  var MAX_PER_TICK = 2;
  var queue = [];
  var ticking = false;

  /** 仅在压缩确实减小体积时，替换已解码的内嵌图。 */
  function shrink(img) {
    var src = img.currentSrc || img.src || '';
    var edge = Math.max(img.naturalWidth, img.naturalHeight);
    if (img.dataset.olSlim || !img.complete || !img.naturalWidth || !img.naturalHeight ||
        src.slice(0, 11) !== 'data:image/' || src.length < MIN_SRC ||
        (edge <= MAX_EDGE && src.length < KEEP_IF_EDGE_OK)) return;

    var scale = Math.min(1, MAX_EDGE / edge);
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var out;
    try {
      // JPEG 不保留透明度，先垫白以免透明截图整片变黑。
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      out = canvas.toDataURL('image/jpeg', QUALITY);
    } catch (error) { return; }
    if (!out || out.length >= src.length * 0.9) return;
    img.dataset.olSlim = '1';
    img.src = out;
  }

  /** 分批绘制，以免恢复长会话时连续占住主线程。 */
  function enqueue(img) {
    if (queue.length > 200) return;
    queue.push(img);
    if (ticking) return;
    ticking = true;
    setTimeout(function drain() {
      for (var i = 0; i < MAX_PER_TICK && queue.length; i++) shrink(queue.shift());
      if (queue.length) setTimeout(drain, 120);
      else ticking = false;
    }, 120);
  }

  /** 插入节点时尚未解码的图片，需要在 load 后再检查尺寸。 */
  function inspectImage(img) {
    enqueue(img);
    if (img.complete || img.dataset.olSlimWatched) return;
    img.dataset.olSlimWatched = '1';
    img.addEventListener('load', function () { enqueue(img); }, { once: true });
  }

  /** 根节点自身也可能是直接插入的图片。 */
  function inspectNode(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'IMG') inspectImage(node);
    if (!node.querySelectorAll) return;
    var images = node.querySelectorAll('img');
    for (var i = 0; i < images.length; i++) inspectImage(images[i]);
  }

  /** 扫描已恢复的历史，再观察新渲染的截图。 */
  function start() {
    if (!document.body) return;
    try {
      var observer = new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var added = records[i].addedNodes || [];
          for (var j = 0; j < added.length; j++) inspectNode(added[j]);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    } catch (error) { return; }
    inspectNode(document.body);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
