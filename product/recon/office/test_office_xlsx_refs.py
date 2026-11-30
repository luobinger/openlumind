import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import office_xlsx_refs as O

def test_parse_cell():
    assert O.parse_cell("A1") == (0, 0)
    assert O.parse_cell("B3") == (2, 1)
    assert O.parse_cell("$B$3") == (2, 1)
    assert O.parse_cell("XFD1048576") == (1048575, 16383)
    for bad in ["", "1", "A", "AAAA1", "A0", "A1048577"]:
        assert O.parse_cell(bad) is None, bad

def test_parse_range():
    assert O.parse_range("A1:C5") == (None, 0, 0, 4, 2)
    assert O.parse_range("Sheet 1!A1:C5") == ("Sheet 1", 0, 0, 4, 2)
    assert O.parse_range("'My Sheet'!A1:C5") == ("My Sheet", 0, 0, 4, 2)
    assert O.parse_range("B2") == (None, 1, 1, 1, 1)
    # reversed normalized
    assert O.parse_range("C5:A1") == (None, 0, 0, 4, 2)
    assert O.parse_range("nope") is None

def test_parse_col_row():
    assert O.column_name_to_number("A") == 0 and O.column_name_to_number("AA") == 26
    assert O.parse_col(1) == 0 and O.parse_col(3) == 2 and O.parse_col("C") == 2 and O.parse_col("3") == 2
    assert O.parse_col(0) is None and O.parse_col(16385) is None
    assert O.parse_row(1) == 0 and O.parse_row("5") == 4 and O.parse_row(0) is None

def test_parse_number():
    assert O.parse_number("1,234.5") == 1234.5
    assert O.parse_number("¥3,000") == 3000.0
    assert O.parse_number("12%") == 0.12
    assert O.parse_number("") is None

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
