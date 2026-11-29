import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import office_xlsx_style as S

def test_color():
    assert S.color_of("#FF0000") == ("rgb", 0xFF0000)
    assert S.color_of("f00") == ("rgb", 0xFF0000)
    assert S.color_of("80FF0000") == ("rgb", 0xFF0000)  # ARGB drop alpha
    assert S.color_of("red") == ("named", "red")
    assert S.color_of("grey") == ("named", "gray")
    assert S.color_of("#zzzzzz") is None
    assert S.color_of("notacolor") is None

def test_num_format():
    assert S.num_format_of("percent") == "0.00%"
    assert S.num_format_of("currency") == "¥#,##0.00"
    assert S.num_format_of("date") == "yyyy-mm-dd"
    assert S.num_format_of("0.00E+00") == "0.00E+00"  # passthrough

def test_align_and_border():
    assert S.align_h("center") == "Center" and S.align_h("start") == "Left"
    assert S.align_v("vcenter") == "VerticalCenter" and S.align_v("bottom") == "Bottom"
    assert S.align_h("nope") is None
    assert S.border_of("dash-dot") == "DashDot" and S.border_of("THIN") == "Thin"
    assert S.border_of("nope") is None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
