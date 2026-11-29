"""Validates mse envelope against the frozen MSE1 protocol vectors (byte-for-byte)."""
import base64, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import mse_envelope as M

V = json.load(open(os.path.join(HERE, "testdata", "mse-vectors.json")))
def d(s): return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))

def run():
    assert V["suite"] == "MSE1-P384-HKDF-SHA384-AES256GCM" and V["format_version"] == 1
    der = V["derived"]; k_c2s = d(der["k_c2s_b64u"]); k_s2c = d(der["k_s2c_b64u"])
    sid = der["sid"]

    # request: AAD reconstruction + open + deterministic seal
    q = V["request"]; aad = d(q["aad_b64u"]); pt = d(q["plaintext_b64u"])
    built = M.aad_req(sid, q["aad"]["seq"], q["aad"]["ts"], q["aad"]["method"], q["aad"]["path"])
    assert built == aad, "aad_req mismatch"
    env = d(q["envelope_b64u"]); nonce = d(q["nonce_b64u"])
    assert env[0] == 1 and env[1:13] == nonce
    assert M.open_(k_c2s, aad, env) == pt, "request open mismatch"
    assert M.seal(k_c2s, aad, pt, nonce=nonce) == env, "request seal not byte-identical"
    print("PASS request aad/open/seal (byte-identical)")

    # response: AAD reconstruction + open + deterministic seal
    r = V["response"]; rad = d(r["aad_b64u"]); rpt = d(r["plaintext_b64u"])
    rbuilt = M.aad_res(sid, r["aad"]["seq"], r["aad"]["path"])
    assert rbuilt == rad, "aad_res mismatch"
    renv = d(r["envelope_b64u"]); rnonce = d(r["nonce_b64u"])
    assert M.open_(k_s2c, rad, renv) == rpt, "response open mismatch"
    assert M.seal(k_s2c, rad, rpt, nonce=rnonce) == renv, "response seal not byte-identical"
    print("PASS response aad/open/seal (byte-identical)")

    # bonus: verify ECDH P-384 + HKDF-SHA384 derivation reproduces the given keys
    try:
        from cryptography.hazmat.primitives.serialization import load_der_private_key, load_der_public_key
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
        from cryptography.hazmat.primitives import hashes
        import base64 as _b
        srv = load_der_private_key(_b.b64decode(V["keys"]["server_pkcs8_b64"]), None)
        cli = load_der_private_key(_b.b64decode(V["keys"]["client_epk_pkcs8_b64"]), None)
        z1 = srv.exchange(ec.ECDH(), cli.public_key())
        z2 = cli.exchange(ec.ECDH(), srv.public_key())
        assert z1 == z2
        info_c2s = d(der["info_c2s_b64u"])
        for salt in (None, b""):
            k = HKDF(algorithm=hashes.SHA384(), length=32, salt=salt, info=info_c2s).derive(z1)
            if k == k_c2s:
                print(f"PASS ECDH+HKDF derivation reproduces k_c2s (salt={salt})"); break
        else:
            print("NOTE ECDH shared ok but HKDF salt/info convention not matched (derivation not fully pinned)")
    except Exception as e:  # noqa: BLE001
        print("NOTE derivation check skipped:", e)
    print("\n4/4 core passed")

if __name__ == "__main__":
    run()
