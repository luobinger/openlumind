"""Port of mse.rs handshake derivation primitives (byte-verified vs frozen vectors).

- sid_of(spki_der) = base64url(SHA384(spki)[:18])   (ephemeral public SPKI → session id)
- ecdh_shared(server_priv_der, client_priv_der) = P-384 ECDH z (48 bytes)

Verify: python test_mse_derive.py
"""
import base64, hashlib
from cryptography.hazmat.primitives.serialization import load_der_private_key, Encoding, PublicFormat
from cryptography.hazmat.primitives.asymmetric import ec


def _b64u(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def sid_of(spki_der: bytes) -> str:
    return _b64u(hashlib.sha384(spki_der).digest()[:18])


def ecdh_shared(server_priv_der: bytes, client_priv_der: bytes) -> bytes:
    srv = load_der_private_key(server_priv_der, None)
    cli = load_der_private_key(client_priv_der, None)
    return srv.exchange(ec.ECDH(), cli.public_key())


def client_spki_der(client_priv_der: bytes) -> bytes:
    cli = load_der_private_key(client_priv_der, None)
    return cli.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
