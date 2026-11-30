"""Port of mse.rs `establish` (P-384 handshake) — offline-verifiable.

establish_from_pubkey(pk): given server pubkey JSON {kid, pub(b64u SPKI), session_ttl?,
server_time?}, generate client ephemeral P-384, derive z, sid, tx, k_c2s/k_s2c per:
  sid = b64u(SHA384(epk_spki)[:18])
  tx  = SHA384(epk_spki || server_spki)
  k   = HKDF-SHA384(ikm=z, salt=None, info="MSE1/v1|" + dir + "|" + kid + "|" + tx)
Returns (session dict, client_private_key).

Verify: python test_mse_establish.py (loopback pubkey server + both-side derive + seal).
"""
from __future__ import annotations
import base64, hashlib, json, time, urllib.request
from cryptography.hazmat.primitives.serialization import (
    load_der_public_key, Encoding, PublicFormat)
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes

def b64u(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def b64u_d(s): return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))

def info_for(direction, kid, tx):
    return b"MSE1/v1|" + direction.encode() + b"|" + kid.encode() + b"|" + tx

def _derive(eph_priv, server_pub_der, kid):
    client_pub_der = eph_priv.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
    server_pub = load_der_public_key(server_pub_der)
    z = eph_priv.exchange(ec.ECDH(), server_pub)
    sid = b64u(hashlib.sha384(client_pub_der).digest()[:18])
    tx = hashlib.sha384(client_pub_der + server_pub_der).digest()
    k_c2s = HKDF(algorithm=hashes.SHA384(), length=32, salt=None, info=info_for("c2s", kid, tx)).derive(z)
    k_s2c = HKDF(algorithm=hashes.SHA384(), length=32, salt=None, info=info_for("s2c", kid, tx)).derive(z)
    return {"kid": kid, "sid": sid, "k_c2s": k_c2s, "k_s2c": k_s2c, "epk_b64u": b64u(client_pub_der),
            "z": z, "tx": tx, "client_pub_der": client_pub_der}

def establish_from_pubkey(pk, eph_priv=None):
    eph_priv = eph_priv or ec.generate_private_key(ec.SECP384R1())
    kid = (pk.get("eph") or {}).get("id") if pk.get("eph") else pk.get("kid")
    pub = (pk.get("eph") or {}).get("pub") if pk.get("eph") else pk.get("pub")
    server_pub_der = b64u_d(pub)
    now_ms = int(time.time() * 1000)
    sess = _derive(eph_priv, server_pub_der, kid)
    sess["expires_at"] = int(time.time()) + (pk.get("session_ttl") or 1800) - 30
    sess["server_time_offset"] = (pk.get("server_time") or now_ms) - now_ms
    return sess, eph_priv

def fetch_pubkey(base):
    with urllib.request.urlopen(base.rstrip("/") + "/api/crypto/pubkey", timeout=8) as r:
        return json.loads(r.read())

def establish_http(base):
    return establish_from_pubkey(fetch_pubkey(base))
