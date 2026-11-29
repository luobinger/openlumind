import base64, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import mse_establish as E
import mse_envelope as M

# server P-384 key
SRV = ec.generate_private_key(ec.SECP384R1())
SRV_SPKI = SRV.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
PK = {"kid": "test-kid", "pub": E.b64u(SRV_SPKI), "session_ttl": 1800}

def _serve_pubkey(pk):
    body = json.dumps(pk).encode()
    class H(BaseHTTPRequestHandler):
        def log_message(self,*a): pass
        def do_GET(self):
            self.send_response(200); self.send_header("Content-Type","application/json")
            self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    srv=ThreadingHTTPServer(("127.0.0.1",0),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
    return srv, srv.server_address[1]

def test_establish_and_seal_roundtrip():
    srv, port = _serve_pubkey(PK)
    try:
        sess, eph = E.establish_http(f"http://127.0.0.1:{port}")
    finally:
        srv.shutdown(); srv.server_close()
    assert sess["kid"] == "test-kid"
    assert base64.urlsafe_b64decode(sess["sid"] + "="*((4-len(sess['sid'])%4)%4)).__len__() == 18
    # server independently derives same keys
    z2 = SRV.exchange(ec.ECDH(), eph.public_key())
    import hashlib
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    from cryptography.hazmat.primitives import hashes
    tx2 = hashlib.sha384(sess["client_pub_der"] + SRV_SPKI).digest()
    k_c2s2 = HKDF(algorithm=hashes.SHA384(), length=32, salt=None, info=E.info_for("c2s","test-kid",tx2)).derive(z2)
    assert z2 == sess["z"] and k_c2s2 == sess["k_c2s"], "client/server key mismatch"
    # client seals request (k_c2s / aad_req) -> server opens; server seals response (k_s2c / aad_res) -> client opens
    aad_req = M.aad_req(sess["sid"], 0, 1700000000000, "POST", "/api/x")
    env = M.seal(sess["k_c2s"], aad_req, b'{"q":1}')
    assert M.open_(k_c2s2, aad_req, env) == b'{"q":1}'
    aad_res = M.aad_res(sess["sid"], 0, "/api/x")
    renv = M.seal(sess["k_s2c"], aad_res, b'{"s":200}')
    assert M.open_(sess["k_s2c"], aad_res, renv) == b'{"s":200}'
    print("PASS establish derive match + seal roundtrip (sid=%s)" % sess["sid"])

if __name__ == "__main__":
    test_establish_and_seal_roundtrip(); print("1/1 passed")
