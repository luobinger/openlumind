"""Port of two pure helpers from mdo v0.14.7 `net.rs`:
- image_size_for_model: snap to provider-supported sizes for gpt-image/dall-e, else pass-through, default auto.
- upstream_error_message: distinguish a real upstream error from noisy `error:null`/empty/blank.

Verify: python test_net_misc.py
"""
import json


def image_size_for_model(model, width, height):
    if width is None or height is None:
        return "auto"
    m = (model or "").lower()
    if "gpt-image" in m or "dall-e" in m or "dall_e" in m:
        if width > height:
            return "1536x1024"
        if height > width:
            return "1024x1536"
        return "1024x1024"
    return f"{width}x{height}"


def upstream_error_message(v):
    e = v.get("error")
    if e is None:
        return None
    if isinstance(e, str):
        m = e.strip()
        return m or None
    if isinstance(e, dict):
        for key in ("message", "msg", "detail"):
            val = e.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        informative = any(
            (val is not None) and (not isinstance(val, str) or val.strip())
            for val in e.values()
        )
        return json.dumps(e, separators=(",", ":")) if informative else None
    return None
