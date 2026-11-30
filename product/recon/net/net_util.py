"""Port of pure logic from mdo v0.14.7 `net.rs` (SSRF guard + body decoding).

- addr_blocked: block link-local/cloud-metadata, multicast, broadcast, unspecified
  (loopback + private intentionally allowed so the agent reaches its dev server).
- charset_from_content_type / charset_from_meta / is_probably_textual / decode_body_text.

Verify: python test_net_util.py
"""
from __future__ import annotations

import codecs
import ipaddress


def addr_blocked(ip_str: str) -> bool:
    ip = ipaddress.ip_address(ip_str)
    if isinstance(ip, ipaddress.IPv4Address):
        return ip.is_link_local or ip.is_multicast or ip.is_unspecified or str(ip) == "255.255.255.255"
    # IPv6: link-local fe80::/10, multicast, unspecified (::)
    return (ip.is_multicast or ip.is_unspecified
            or ip in ipaddress.ip_network("fe80::/10"))


def charset_from_content_type(content_type: str):
    for part in content_type.split(";")[1:]:
        part = part.strip()
        if "=" in part:
            key, value = part.split("=", 1)
            if key.strip().lower() == "charset":
                value = value.strip().strip('"').strip("'").strip()
                if value:
                    return value
    return None


def charset_from_meta(buf: bytes):
    sample = buf[:4096]
    lower = sample.decode("utf-8", "replace").lower()
    idx = lower.find("charset")
    if idx < 0:
        return None
    tail = lower[idx + len("charset"):]
    eq = tail.find("=")
    if eq < 0:
        return None
    value = tail[eq + 1:].lstrip()
    if value[:1] in ('"', "'"):
        value = value[1:]
    charset = ""
    for ch in value:
        if ch.isalnum() or ch in "-_.":
            charset += ch
        else:
            break
    return charset or None


def is_probably_textual(content_type: str) -> bool:
    ct = content_type.lower()
    return (ct.startswith("text/") or "json" in ct or "xml" in ct or "html" in ct
            or "javascript" in ct or "x-www-form-urlencoded" in ct)


def _enc_name(label, lossy):
    return label.upper() + (" (lossy)" if lossy else "")


def decode_body_text(buf: bytes, content_type: str):
    label = charset_from_content_type(content_type) or charset_from_meta(buf)
    if label:
        try:
            codecs.lookup(label)
            try:
                return buf.decode(label), _enc_name(label, False)
            except UnicodeDecodeError:
                return buf.decode(label, "replace"), _enc_name(label, True)
        except LookupError:
            pass
    try:
        return buf.decode("utf-8"), "UTF-8"
    except UnicodeDecodeError:
        if is_probably_textual(content_type):
            return buf.decode("utf-8", "replace"), "UTF-8 (lossy)"
        return f"[二进制响应，{len(buf)} 字节，未作为文本返回]", "binary"
