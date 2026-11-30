"""Replays stream_draft.rs #[test] vectors + a file-IO roundtrip."""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stream_draft as sd  # noqa: E402


def test_same_gen_both():
    v = sd.combine("s", 3, "正文", "", (3, 99, "<div>x</div>"))
    assert v["text"] == "正文" and v["html"] == "<div>x</div>" and v["htmlAt"] == 99


def test_old_snap_not_paired_with_new_text():
    v = sd.combine("s", 4, "新轮正文", "", (3, 1, "<div>旧</div>"))
    assert v["text"] == "新轮正文" and v["html"] is None


def test_new_gen_only_snap_discards_old_text():
    v = sd.combine("s", 3, "旧", "", (4, 1, "<div>新</div>"))
    assert v["text"] == "" and v["gen"] == 4 and v["html"] == "<div>新</div>"


def test_only_snap_counts_all_empty_none():
    assert sd.combine("s", 0, "", "", (2, 1, "<div/>")) is not None
    assert sd.combine("s", 0, "  ", "", None) is None


def test_reconstruct_latest_gen():
    log = ('{"g":1,"t":"旧","r":""}\n{"g":1,"t":"内容","r":"思考A"}\n'
           '{"g":2,"t":"新的","r":""}\n{"g":2,"t":"回答","r":"思考B"}\n')
    g, t, r = sd.reconstruct(log)
    assert (g, t, r) == (2, "新的回答", "思考B")


def test_half_line_skipped():
    log = '{"g":1,"t":"完整","r":""}\n{"g":1,"t":"再来","r":""}\n{"g":1,"t":"半行没写完'
    g, t, r = sd.reconstruct(log)
    assert t == "完整再来"


def test_only_reasoning():
    g, t, r = sd.reconstruct('{"g":3,"t":"","r":"只思考了"}\n')
    assert t == "" and r == "只思考了"


def test_safe_name_traversal():
    assert sd.safe_name("../../etc/passwd") == "etcpasswd"
    assert sd.safe_name("sess_ABC-123") == "sess_ABC-123"
    assert sd.safe_name("会话/x") == "x"


def test_file_roundtrip_and_clear():
    d = tempfile.mkdtemp()
    sd.append(d, "sess1", 1, "旧", "r0")
    sd.append(d, "sess1", 2, "新", "r1")
    sd.append(d, "sess1", 2, "回答", "")
    sd.snapshot(d, "sess1", 2, 123, "<div>hi</div>")
    out = sd.read_all(d)
    assert len(out) == 1
    e = out[0]
    assert e["sessionId"] == "sess1" and e["gen"] == 2
    assert e["text"] == "新回答" and e["reasoning"] == "r1"
    assert e["html"] == "<div>hi</div>" and e["htmlAt"] == 123
    sd.clear(d, "sess1")
    assert sd.read_all(d) == []


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
