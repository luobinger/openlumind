"""把源码候选前端放进普通浏览器，用替身桌面通道验证聊天接线。

真桌面窗口在锁屏时无法投输入，而这里要验的是前端这一侧：发送有没有接上
ai_chat_with_tools、流式事件有没有按顺序画进气泡、停止有没有真的调用 cancel_ai。
Rust 侧的 SSE 解析与取消契约另有随包版和 cargo 测试，不在这里重复。

替身只实现候选窗口用到的那几条命令，其它命令直接报错，避免测试悄悄依赖别的东西。
"""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import tempfile

STUB = r"""
<script>
window.isTauri = true;
window.__TAURI_INTERNALS__ = (() => {
  const callbacks = new Map();
  const indexes = new Map();
  const pending = new Map();
  let seq = 1;
  window.__appended = [];
  window.__cancelled = [];
  window.__tools = [];
  function emit(id, event) {
    const entry = callbacks.get(id);
    if (!entry) return;
    const index = indexes.get(id) || 0;
    indexes.set(id, index + 1);
    entry.cb({ index, message: event });
  }
  return {
    transformCallback(cb, once) {
      const id = seq++;
      callbacks.set(id, { cb, once });
      return id;
    },
    unregisterCallback(id) { callbacks.delete(id); },
    invoke(cmd, args) {
      switch (cmd) {
        case 'conversation_sessions_index':
          return Promise.resolve([]);
        case 'conversation_session_load':
          return Promise.resolve(null);
        case 'conversation_transcript_append':
          window.__appended.push(args);
          return Promise.resolve({});
        case 'cancel_ai': {
          window.__cancelled.push(args);
          const reject = pending.get(args.requestId);
          if (reject) reject(new Error('CANCELLED_AI_REQUEST'));
          return Promise.resolve();
        }
        case 'web_search':
          window.__tools.push(['web_search', args.query]);
          return Promise.resolve(`搜索「${args.query}」：找到示例站点 https://example.org/a，摘要：这是一条替身结果。`);
        case 'web_fetch':
          window.__tools.push(['web_fetch', args.url]);
          return Promise.resolve('替身网页正文：齿轮是带齿的轮子。');
        case 'ai_chat_with_tools': {
          const channel = args.onEvent;
          const id = typeof channel === 'string' && channel.startsWith('__CHANNEL__:')
            ? Number(channel.slice('__CHANNEL__:'.length))
            : channel && channel.id;
          const text = JSON.stringify(args.messages || []);
          if (text.includes('报错')) {
            return Promise.reject(new Error('模型服务返回 401 Unauthorized'));
          }
          const hasToolResult = (args.messages || []).some(m => m && m.role === 'tool');
          // 「搜索」触发多轮：第一轮只要 web_search，收到工具结果后再给正文。
          if (text.includes('搜索') && !hasToolResult) {
            emit(id, { kind: 'toolCall', index: 0, id: 'call_search_1', name: 'web_search', arguments: '{"query":"齿轮原理"}' });
            return Promise.resolve();
          }
          const slow = text.includes('慢');
          const pieces = hasToolResult ? ['根据搜索结果，', '齿轮靠齿啮合传动。']
            : slow ? Array.from({ length: 60 }, (_, i) => `慢速片段${i}，`)
            : ['这是', '一段', '真实的', '流式回复。'];
          let offset = 0;
          return new Promise((resolve, reject) => {
            pending.set(args.config.cancelId, reject);
            const timer = setInterval(() => {
              if (offset < pieces.length) emit(id, { kind: 'token', delta: pieces[offset++] });
              else {
                clearInterval(timer);
                pending.delete(args.config.cancelId);
                resolve();
              }
            }, slow ? 300 : 60);
          });
        }
        default:
          return Promise.reject(new Error(`unexpected command: ${cmd}`));
      }
    },
  };
})();
</script>
"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dist', type=Path)
    parser.add_argument('--port', type=int, default=5199)
    args = parser.parse_args()
    source = args.dist.resolve()
    with tempfile.TemporaryDirectory(prefix='ol-source-preview-') as temporary:
        root = Path(temporary) / 'site'
        shutil.copytree(source, root)
        page = (root / 'index.html').read_text(encoding='utf-8')
        page = page.replace('</head>', STUB + '</head>', 1)
        (root / 'index.html').write_text(page, encoding='utf-8')
        handler = lambda *a, **k: Quiet(*a, directory=str(root), **k)  # noqa: E731
        server = ThreadingHTTPServer(('127.0.0.1', args.port), handler)
        print(f'预览：http://127.0.0.1:{args.port}/', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
