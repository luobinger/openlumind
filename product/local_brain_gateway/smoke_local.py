"""Smoke test: run local brain gateway against the configured custom model.

Spawns gateway.py on a free port, waits /health, POSTs one chat, asserts a
non-empty answer. Uses UPSTREAM_* env (defaults to local magpie). Run manually:
    GATEWAY_TRUST_ENV=0 python smoke_local.py
"""
import json, os, socket, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))

def _free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

def main():
    port = _free_port()
    env = dict(os.environ)
    env.setdefault("PROMPTS_DIR", os.path.expanduser("~/projects/10.openlumind/sources/Devin-Desktop-0908/server/prompts"))
    env.setdefault("KNOWLEDGE_DIR", os.path.expanduser("~/projects/10.openlumind/sources/Devin-Desktop-0908/server/knowledge"))
    env.setdefault("UPSTREAM_BASE", "http://127.0.0.1:3425/v1")
    env.setdefault("UPSTREAM_KEY", "magpie")
    env.setdefault("UPSTREAM_MODEL", "grok/grok-4.7@500k")
    env["GATEWAY_TRUST_ENV"] = "0"; env["PORT"] = str(port)
    py = os.path.join(HERE, ".venv", "bin", "python")
    proc = subprocess.Popen([py, "gateway.py"], cwd=HERE, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(40):
            try:
                if urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1).status == 200:
                    break
            except Exception:
                time.sleep(0.25)
        body = json.dumps({"model": env["UPSTREAM_MODEL"],
                           "messages": [{"role": "user", "content": "reply with OK"}],
                           "max_tokens": 16}).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions", data=body,
                                     headers={"Content-Type": "application/json", "x-ide-mode": "agent"}, method="POST")
        v = json.loads(urllib.request.urlopen(req, timeout=60).read())
        content = v["choices"][0]["message"]["content"]
        assert content and content.strip(), v
        print("SMOKE OK:", content[:80])
    finally:
        proc.terminate()
    return 0

if __name__ == "__main__":
    sys.exit(main())
