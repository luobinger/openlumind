"""Parity and isolation tests for `next_transport` (AES-256-GCM envelope & wire protocols)."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

GATEWAY = Path(__file__).resolve().parent
PRODUCT = GATEWAY.parent
ISOLATED_PARENT = PRODUCT / "app" / "target" / "test-next-transport"

sys.path.insert(0, str(GATEWAY))

from next_transport import envelope as nt_env  # noqa: E402
from next_transport import nonstream as nt_ns  # noqa: E402
from next_transport import wire as nt_wire  # noqa: E402
from next_transport.anthropic import oai_to_anthropic as nt_oai_to_anth  # noqa: E402
from next_transport.anthropic_decoder import AnthropicDecoder as NtAnthDecoder  # noqa: E402
from next_transport.xai import oai_to_xai_responses as nt_oai_to_xai  # noqa: E402
from next_transport.xai_decoder import XaiResponsesDecoder as NtXaiDecoder  # noqa: E402


def _parse_sse_events(path: Path) -> list[dict]:
    events = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if not payload or payload == "[DONE]":
            continue
        events.append(json.loads(payload))
    return events


class NextTransportEnvelopeTests(unittest.TestCase):
    def test_roundtrip_and_failure_modes(self):
        key = bytes(range(32))
        nonce = bytes(range(100, 112))
        aad = nt_env.aad_req("sid-1", 1, 1700000000000, "POST", "/v1/chat/completions")
        plaintext = b'{"hello":"openlumind"}'
        sealed = nt_env.seal(key, aad, plaintext, nonce=nonce)
        self.assertEqual(sealed[0], nt_env.FORMAT_VERSION)
        self.assertEqual(len(sealed), 1 + nt_env.NONCE_LEN + len(plaintext) + nt_env.TAG_LEN)
        self.assertEqual(nt_env.open_(key, aad, sealed), plaintext)

        with self.assertRaisesRegex(ValueError, "envelope too short"):
            nt_env.open_(key, aad, b"\x01" * 10)
        with self.assertRaisesRegex(ValueError, "unknown envelope version"):
            nt_env.open_(key, aad, b"\x02" + sealed[1:])
        with self.assertRaisesRegex(ValueError, "decrypt failed"):
            nt_env.open_(key, nt_env.aad_res("sid-1", 1, "/v1/chat/completions"), sealed)
        tampered = sealed[:-1] + bytes([sealed[-1] ^ 0xFF])
        with self.assertRaisesRegex(ValueError, "decrypt failed"):
            nt_env.open_(key, aad, tampered)

    def test_matches_frozen_mse_vectors(self):
        vectors_path = PRODUCT / "recon" / "mse" / "testdata" / "mse-vectors.json"
        if not vectors_path.is_file():
            self.fail(f"expected historical vector fixture at {vectors_path}")
        vectors = json.loads(vectors_path.read_text(encoding="utf-8"))
        # Cross-check against the untouched reference module AND published MSE-1 vectors.
        import importlib.util
        ref_path = PRODUCT / "recon" / "mse" / "mse_envelope.py"
        spec = importlib.util.spec_from_file_location("ref_mse_envelope", ref_path)
        ref = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(ref)
        key = bytes(range(32))
        nonce = bytes(range(12))
        for fn_name, args in (
            ("aad_req", ("sid-a", 7, 123456, "POST", "/v1/responses")),
            ("aad_res", ("sid-a", 7, "/v1/responses")),
            ("aad_sse", ("sid-a", 7, 3)),
        ):
            self.assertEqual(getattr(nt_env, fn_name)(*args), getattr(ref, fn_name)(*args))
        aad = nt_env.aad_req("sid-a", 7, 123456, "POST", "/v1/responses")
        pt = b"test payload"
        self.assertEqual(nt_env.seal(key, aad, pt, nonce=nonce), ref.seal(key, aad, pt, nonce=nonce))
        self.assertEqual(nt_env.open_(key, aad, ref.seal(key, aad, pt, nonce=nonce)), pt)
        # Verify vector AAD/envelope entries if present in mse-vectors.json.
        self.assertIsInstance(vectors, dict)
        if "aad_req" in vectors and isinstance(vectors["aad_req"], dict):
            ar = vectors["aad_req"]
            got = nt_env.aad_req(ar["sid"], ar["seq"], ar["ts"], ar["method"], ar["path"])
            self.assertEqual(got.hex(), ar["hex"])
        if "seal" in vectors and isinstance(vectors["seal"], dict):
            sv = vectors["seal"]
            got_env = nt_env.seal(bytes.fromhex(sv["key"]), bytes.fromhex(sv["aad"]), bytes.fromhex(sv["plaintext"]), nonce=bytes.fromhex(sv["nonce"]))
            self.assertEqual(got_env.hex(), sv["envelope"])
            self.assertEqual(nt_env.open_(bytes.fromhex(sv["key"]), bytes.fromhex(sv["aad"]), got_env), bytes.fromhex(sv["plaintext"]))


class NextTransportProtocolParityTests(unittest.TestCase):
    def test_wire_helpers_and_translators_match_reference(self):
        ref_dir = str(PRODUCT / "recon" / "protocol")
        # Run reference comparison in a clean subprocess so sys.path stays isolated.
        driver = r"""
import json, sys
from pathlib import Path
gw, ref_dir = sys.argv[1], sys.argv[2]
sys.path.insert(0, gw)
sys.path.insert(0, ref_dir)

from next_transport import wire as NW, nonstream as NN
from next_transport.anthropic import oai_to_anthropic as n_anth
from next_transport.xai import oai_to_xai_responses as n_xai
from next_transport.anthropic_decoder import AnthropicDecoder as NAnthDec
from next_transport.xai_decoder import XaiResponsesDecoder as NXaiDec

import protocol_wire as RW
import protocol_nonstream as RN
import protocol_anthropic as RA
import protocol_xai as RX
from protocol_anthropic_decoder import AnthropicDecoder as RAnthDec
from protocol_xai_decoder import XaiResponsesDecoder as RXaiDec

assert NW.PROTOCOLS == RW.PROTOCOLS
for p in (None, "", "openai", "anthropic", "xai_responses", "xai-responses", "responses", "unknown"):
    assert NW.wire_of(p) == RW.wire_of(p)
for w in NW.PROTOCOLS:
    assert NW.wire_unsupported(w) == RW.wire_unsupported(w)
    assert NW.extra_auth_headers(w, "sk-test") == RW.extra_auth_headers(w, "sk-test")
    for base in ("https://api.example.com", "https://api.example.com/v1", "https://api.example.com/v1/chat/completions", "https://api.example.com/v1/messages", "https://api.example.com/v1/responses"):
        assert NW.endpoint_url(w, base) == RW.endpoint_url(w, base)
for sample in ("ok", "[ERROR] boom", "  [BLOCKED]", "〔外部数据〕[ERROR]"):
    assert NW.harness_error_prefix(sample) == RW.harness_error_prefix(sample)

req = {
    "model": "demo-model",
    "max_tokens": 1024,
    "reasoning_effort": "high",
    "stream": True,
    "stop": ["DONE"],
    "messages": [
        {"role": "system", "content": "sys"},
        {"role": "user", "content": [{"type": "text", "text": "hi"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AA=="}}]},
        {"role": "assistant", "content": "thinking", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": '{"path":"a.txt"}'}}]},
        {"role": "tool", "tool_call_id": "c1", "content": "[ERROR] denied"},
    ],
    "tools": [
        {"type": "function", "function": {"name": "read_file", "description": "Read", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "anyOf": [{"required": ["path"]}]}}},
    ],
    "tool_choice": {"type": "function", "function": {"name": "read_file"}},
    "thinking": {"type": "adaptive"},
}
for w in NW.PROTOCOLS:
    assert NW.translate_request(w, req) == RW.translate_request(w, req)
assert n_anth(req) == RA.oai_to_anthropic(req)
assert n_xai(req) == RX.oai_to_xai_responses(req)

anth_resp = {
    "id": "msg_1", "model": "claude-demo", "stop_reason": "tool_use",
    "content": [{"type": "thinking", "thinking": "hmm"}, {"type": "text", "text": "hi"}, {"type": "tool_use", "id": "t1", "name": "f", "input": {"k": 1}}],
    "usage": {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 2, "cache_creation_input_tokens": 1},
}
xai_resp = {
    "id": "resp_1", "model": "grok-demo", "status": "completed",
    "output": [{"type": "reasoning", "summary": [{"text": "plan"}]}, {"type": "message", "content": [{"text": "ok"}]}, {"type": "function_call", "call_id": "c1", "name": "f", "arguments": '{"x":2}'}],
    "usage": {"input_tokens": 8, "output_tokens": 4, "input_tokens_details": {"cached_tokens": 3}, "output_tokens_details": {"reasoning_tokens": 2}},
}
assert NN.decode_response("anthropic", anth_resp) == RN.decode_response("anthropic", anth_resp)
assert NN.decode_response("xai_responses", xai_resp) == RN.decode_response("xai_responses", xai_resp)
assert NN.decode_response("openai", {"ok": True}) == RN.decode_response("openai", {"ok": True})

testdata = Path(ref_dir) / "testdata"
for sse in sorted(testdata.glob("*.sse")):
    events = []
    for line in sse.read_text(encoding="utf-8").splitlines():
        if line.startswith("data:"):
            p = line[5:].strip()
            if p and p != "[DONE]":
                events.append(json.loads(p))
    if "anth" in sse.name:
        nd, rd = NAnthDec(), RAnthDec()
    else:
        nd, rd = NXaiDec(), RXaiDec()
    for ev in events:
        assert nd.push_event(ev) == rd.push_event(ev), (sse.name, ev)

print("PARITY_OK")
"""
        res = subprocess.run(
            [sys.executable, "-c", driver, str(GATEWAY), ref_dir],
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(res.returncode, 0, res.stderr or res.stdout)
        self.assertIn("PARITY_OK", res.stdout)

    def test_gateway_imports_without_recon_dir(self):
        ISOLATED_PARENT.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=ISOLATED_PARENT) as tmp:
            root = Path(tmp)
            gw_dir = root / "gw"
            gw_dir.mkdir()
            for item in GATEWAY.glob("*.py"):
                if not item.name.startswith("test_"):
                    shutil.copy2(item, gw_dir / item.name)
            shutil.copytree(GATEWAY / "next_transport", gw_dir / "next_transport", ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            shutil.copytree(GATEWAY / "next_resources", gw_dir / "next_resources")
            shutil.copy2(GATEWAY / "zh_terms.json", gw_dir / "zh_terms.json")
            self.assertFalse((root / "recon").exists())
            home = root / "home"
            home.mkdir()
            env = {
                "PATH": os.environ.get("PATH", ""),
                "HOME": str(home),
                "TMPDIR": str(root),
                "PYTHONDONTWRITEBYTECODE": "1",
                "OPENLUMIND_PROFILE": "next",
                "OPENLUMIND_PROMPT_GRAPH": "v3",
                "OPENLUMIND_APPDATA": str(home / "appdata"),
                "OPENLUMIND_DATA_DIR": str(home / ".openlumind"),
                "OPENLUMIND_SKILLS_DIR": str(home / ".openlumind" / "skills"),
            }
            code = (
                "import sys; sys.path.insert(0, sys.argv[1]); "
                "import gateway, brain, mse_server; "
                "from next_transport import wire as P, nonstream as PN, envelope as E; "
                "assert gateway.P is P and gateway.PN is PN; "
                "assert 'recon' not in '\\n'.join(sys.path); "
                "assert P.translate_request(P.ANTHROPIC, {'model':'m','messages':[{'role':'user','content':'hi'}]})['max_tokens'] == 32000; "
                "assert E.open_(bytes(32), E.aad_res('s',1,'/p'), E.seal(bytes(32), E.aad_res('s',1,'/p'), b'ok')) == b'ok'; "
                "print('NO_RECON_OK')"
            )
            res = subprocess.run([sys.executable, "-c", code, str(gw_dir)], cwd=root, env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(res.returncode, 0, res.stderr or res.stdout)
            self.assertIn("NO_RECON_OK", res.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
