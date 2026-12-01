"""Guard: Python v3 engine must match the Rust prompt_modules.rs oracle byte-for-byte.

Skips (passes) when the oracle binary isn't built (no cargo / clean checkout), so
the offline suite stays green. Build it to arm this guard:
  cd product/scripts/prompt_v3_oracle && cargo build --release
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "scripts", "prompt_v3_oracle"))

import crosscheck as C  # noqa: E402


def test_rust_oracle_matches_python_byte_for_byte():
    if not os.path.isfile(C.BIN):
        print("SKIP oracle binary not built (cargo build --release in product/scripts/prompt_v3_oracle)")
        return
    ok, rows = C.run(report=False)
    bad = [r for r in rows if not (r[1] and r[2] and r[3])]
    assert ok, f"parity failures: {bad}"


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
