"""Replays the 'every non-default protocol declares its gaps' + for_wire dispatch tests."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import protocol_wire as P

def test_every_non_default_protocol_declares_gaps():
    assert P.wire_unsupported(P.OPENAI) == []
    for w in (P.ANTHROPIC, P.XAI):
        gaps = P.wire_unsupported(w)
        assert gaps, w
        for g in gaps:
            assert len(g) > 12, g
    for pid in P.PROTOCOLS:
        assert P.wire_of(pid) == pid, pid

def test_for_wire_dispatch():
    assert P.for_wire(P.OPENAI) is None
    assert type(P.for_wire(P.ANTHROPIC)).__name__ == "AnthropicDecoder"
    assert type(P.for_wire(P.XAI)).__name__ == "XaiResponsesDecoder"

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
