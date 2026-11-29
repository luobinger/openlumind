import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ps_util as U

def test_ps_quote_escapes_single_quotes():
    assert U.ps_quote("O'Brien") == "'O''Brien'"
    assert U.ps_quote("plain") == "'plain'"
    assert U.ps_quote("'; rm -rf /") == "'''; rm -rf /'"

def test_ps_array():
    assert U.ps_array(["a", "O'Brien"]) == "@('a','O''Brien')"

def test_apple_events_denial_positive():
    for t in ["osascript error: -1743", "Error -25211", "Not authorized to send Apple events",
              "app is not allowed assistive access"]:
        assert U.looks_like_apple_events_denial(t), t

def test_apple_events_denial_negative():
    # bare code without error context, or a window title that merely contains a number
    for t in ["window -1743 found", "success", "menu item not found", ""]:
        assert not U.looks_like_apple_events_denial(t), t

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
