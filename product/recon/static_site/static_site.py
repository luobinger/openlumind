"""static_site reconstruction (mdo 0.14.25): serve a local directory over HTTP.

- StaticSite(root): start on 127.0.0.1 ephemeral port (threaded), stop().
- Serves index.html, static files, directory listing; 404 for missing; blocks
  path traversal outside root (SimpleHTTPRequestHandler's translate_path).

Verify: python test_static_site.py
"""
from __future__ import annotations
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class _Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class StaticSite:
    def __init__(self, root: str):
        handler = partial(_Quiet, directory=root)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.port = self.httpd.server_address[1]
        self._t = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self._t.start()

    def url(self, path: str = "/") -> str:
        return f"http://127.0.0.1:{self.port}{path}"

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
