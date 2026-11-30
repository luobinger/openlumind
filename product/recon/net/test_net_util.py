import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import net_util as N

def test_addr_blocked_ssrf_targets():
    for ip in ["169.254.169.254", "fe80::1", "224.0.0.1", "255.255.255.255", "0.0.0.0", "::"]:
        assert N.addr_blocked(ip), ip

def test_addr_allowed_loopback_and_private():
    for ip in ["127.0.0.1", "192.168.1.1", "10.0.0.5", "8.8.8.8", "2001:db8::1"]:
        assert not N.addr_blocked(ip), ip

def test_decode_legacy_chinese_charset():
    text, enc = N.decode_body_text(bytes([0xD6, 0xD0, 0xCE, 0xC4]), "text/html; charset=gb2312")
    assert text == "中文" and "GB" in enc

def test_decode_charset_from_meta():
    body = b'<html><head><meta charset="gbk"></head><body>' + bytes([0xD6, 0xD0, 0xCE, 0xC4]) + b'</body></html>'
    text, enc = N.decode_body_text(body, "text/html")
    assert "中文" in text and "GB" in enc

def test_charset_from_content_type():
    assert N.charset_from_content_type('text/html; charset="UTF-8"') == "UTF-8"
    assert N.charset_from_content_type('application/json') is None

def test_is_probably_textual():
    assert N.is_probably_textual("application/json")
    assert N.is_probably_textual("text/plain")
    assert not N.is_probably_textual("image/png")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
