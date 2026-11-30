"""Verify mse handshake derivation against frozen MSE1 vectors (z + sid)."""
import base64, json, os, sys
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import mse_derive as D
V=json.load(open(os.path.join(HERE,"testdata","mse-vectors.json")))
def d(s): return base64.urlsafe_b64decode(s+'='*((4-len(s)%4)%4))
def b64u(b): return base64.urlsafe_b64encode(b).rstrip(b'=').decode()
der=V["derived"]; k=V["keys"]
srv=d(k["server_pkcs8_b64"]); cli=d(k["client_epk_pkcs8_b64"])
def run():
    z=D.ecdh_shared(srv,cli)
    assert b64u(z)==der["z_b64u"], "ECDH z mismatch"
    print("PASS ECDH z matches vector")
    spki=D.client_spki_der(cli)
    assert D.sid_of(spki)==der["sid"], (D.sid_of(spki), der["sid"])
    print("PASS sid_of(client epk spki) matches vector")
    print("\n2/2 passed")
if __name__=="__main__": run()
