"""Replays tabular.rs #[test] vectors against the Python port."""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tabular as T  # noqa: E402

_D = tempfile.mkdtemp(prefix="tabular-tests.")


def _temp(name, data):
    p = os.path.join(_D, name)
    with open(p, "wb") as f:
        f.write(data if isinstance(data, bytes) else data.encode("utf-8"))
    return p


def test_clamp_char_boundary():
    s = "a中b文c"
    b = s.encode("utf-8")
    for n in range(0, len(b) + 5):
        cut = T.clamp_char_boundary(s, n)
        assert cut <= min(n, len(b))
        b[:cut].decode("utf-8")  # must not raise
    assert T.clamp_char_boundary(s, 0) == 0
    assert T.clamp_char_boundary(s, 1000) == len(b)


def test_chinese_64k_boundary_no_panic():
    body = "名称,数量\n"
    while len(body.encode("utf-8")) < 65536 + 16:
        body += "中文中文中文,1\n"
    b = body.encode("utf-8")
    # ensure byte 65536 is inside a multibyte char (invalid boundary)
    try:
        b[:65536].decode("utf-8"); inside = False
    except UnicodeDecodeError:
        inside = True
    assert inside, "sample must land 64KiB inside a character"
    p = _temp("中文数据.csv", b)
    t = T.read_table(p, 10)
    assert len(t["columns"]) == 2 and t["has_header"] and t["columns"][0]["name"] == "名称"


def test_quoted_field_keeps_delimiter():
    p = _temp("quoted.csv", b'name,city\n"Smith, John","Berlin"\n"a ""quoted"" b",x\n')
    t = T.read_table(p)
    assert t["has_header"]
    assert [c["name"] for c in t["columns"]] == ["name", "city"]
    assert t["rows"][0][0] == "Smith, John"
    assert t["rows"][1][0] == 'a "quoted" b'
    assert t["total_rows"] == 2


def test_gbk_decoded_not_broken_utf8():
    text = "城市,人口\n北京,2189\n上海,2487\n"
    p = _temp("gbk.csv", text.encode("gb18030"))
    t = T.read_table(p)
    assert t["columns"][0]["name"] == "城市", (t["columns"][0]["name"], t["encoding"])
    assert t["rows"][0][0] == "北京"
    assert t["encoding"].upper() != "UTF-8"


def test_european_semicolon():
    p = _temp("euro.csv", b"product;price;qty\nwidget;1,50;3\ngadget;2,75;10\n")
    t = T.read_table(p)
    assert t["delimiter"] == ";"
    assert len(t["columns"]) == 3
    assert t["rows"][0][1] == "1,50"


def test_column_typing():
    p = _temp("typed.csv", b"id,when,label,amount\n1,2026-01-02 10:00:00,alpha,$1200.50\n2,2026-01-03 11:30:00,beta,$980\n")
    t = T.read_table(p)
    assert [c["kind"] for c in t["columns"]] == [T.Number, T.Date, T.Text, T.Number]


def test_row_count_describes_file():
    data = "n\n" + "".join(f"{i}\n" for i in range(1200))
    p = _temp("many.csv", data)
    t = T.read_table(p, 100)
    assert len(t["rows"]) == 100
    assert t["total_rows"] == 1200
    assert t["truncated"] and not t["count_is_partial"]


def test_ragged_rows_padded():
    p = _temp("ragged.csv", b"a,b,c\n1,2\n3,4,5,6\n")
    t = T.read_table(p)
    assert len(t["columns"]) == 4
    assert t["rows"][0] == ["1", "2", "", ""]
    assert t["rows"][1] == ["3", "4", "5", "6"]


def test_first_row_data_kept():
    p = _temp("noheader.csv", b"1,2,3\n4,5,6\n")
    t = T.read_table(p)
    assert not t["has_header"]
    assert t["total_rows"] == 2
    assert t["columns"][0]["name"] == "A"


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
