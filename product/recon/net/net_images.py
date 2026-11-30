"""Port of pure helpers from mdo v0.14.7 `net.rs` (image extraction + SSE merge + b64).

- b64_decode_limited: minimal standard-base64 decoder with an output byte limit.
- merge_sse_chat_message: fold OpenAI SSE delta frames back into one message.
- find_image_in_text / extract_image_ref: pull an image URL out of a message.

Verify: python test_net_images.py
"""
from __future__ import annotations


def b64_decode_limited(s: str, limit: int) -> bytes:
    def val(c):
        if 65 <= c <= 90:
            return c - 65
        if 97 <= c <= 122:
            return c - 97 + 26
        if 48 <= c <= 57:
            return c - 48 + 52
        if c == 43:  # '+'
            return 62
        if c == 47:  # '/'
            return 63
        return -1
    out = bytearray()
    buf = 0
    bits = 0
    for c in s.strip().encode():
        if c == 61:  # '='
            break
        dv = val(c)
        if dv < 0:
            continue
        buf = (buf << 6) | dv
        bits += 6
        if bits >= 8:
            bits -= 8
            if len(out) >= limit:
                raise ValueError(f"解码结果超过 {limit} 字节上限")
            out.append((buf >> bits) & 0xFF)
    if not out:
        raise ValueError("解码结果为空")
    return bytes(out)


def merge_sse_chat_message(text: str):
    saw_frame = False
    content = ""
    message = {}
    for line in text.splitlines():
        ln = line.strip()
        if not ln.startswith("data:"):
            continue
        data = ln[5:].strip()
        if data == "[DONE]":
            saw_frame = True
            continue
        import json
        try:
            v = json.loads(data)
        except Exception:  # noqa: BLE001
            continue
        saw_frame = True
        choices = v.get("choices") or []
        delta = choices[0].get("delta", {}) if choices else {}
        if isinstance(delta.get("content"), str):
            content += delta["content"]
        if isinstance(delta, dict):
            for k, val in delta.items():
                if k == "content" and isinstance(val, str):
                    continue
                if val is not None:
                    message[k] = val
    if not saw_frame:
        return None
    if content:
        message["content"] = content
    return {"choices": [{"message": message}]}


def _scan(rest, stops):
    for i, ch in enumerate(rest):
        if ch in stops:
            return i
    return len(rest)


def find_image_in_text(s: str):
    i = s.find("data:image/")
    if i >= 0:
        rest = s[i:]
        end = _scan(rest, set(' \t\r\n)"\''))
        return rest[:end]
    i = s.find("](")
    if i >= 0:
        rest = s[i + 2:]
        j = rest.find(")")
        if j >= 0:
            u = rest[:j].strip()
            if u.startswith("http") or u.startswith("data:"):
                return u
    i = s.find("http")
    if i >= 0:
        rest = s[i:]
        if rest.startswith("http://") or rest.startswith("https://"):
            end = _scan(rest, set(' \t\r\n)"\'>]('))
            return rest[:end]
    return None


def extract_image_ref(v):
    choices = v.get("choices") or []
    msg = choices[0].get("message", {}) if choices else {}
    content = msg.get("content")
    if isinstance(content, str):
        u = find_image_in_text(content)
        if u:
            return u
    if isinstance(content, list):
        for part in content:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "image_url":
                u = (part.get("image_url") or {}).get("url")
                if isinstance(u, str):
                    return u
            t = part.get("text")
            if isinstance(t, str):
                u = find_image_in_text(t)
                if u:
                    return u
    images = msg.get("images")
    if isinstance(images, list) and images:
        f = images[0]
        if isinstance(f, str):
            return f
        if isinstance(f, dict):
            if isinstance(f.get("url"), str):
                return f["url"]
            u = (f.get("image_url") or {}).get("url")
            if isinstance(u, str):
                return u
    return None
