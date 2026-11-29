"""Port of pure style parsing from mdo v0.14.7 `office_xlsx.rs`.

- color_of: "#RRGGBB"/"#AARRGGBB"(drop alpha)/"#RGB" -> ('rgb', int) ; named -> ('named', name) ; else None.
- num_format_of: friendly alias -> Excel number-format string (else passthrough).
- align_h / align_v / border_of: alias -> canonical enum name (else None).

Verify: python test_office_xlsx_style.py
"""

_NAMED = {"black","blue","brown","cyan","gray","grey","green","lime","magenta","navy",
          "orange","pink","purple","red","silver","white","yellow"}


def color_of(v):
    t = v.strip()
    h = t.lstrip("#")
    is_hex = all(c in "0123456789abcdefABCDEF" for c in h) if h else False
    if len(h) in (6, 8) and is_hex:
        hh = h[2:] if len(h) == 8 else h  # 8 hex = ARGB, drop alpha
        return ("rgb", int(hh, 16))
    if len(h) == 3 and is_hex:
        doubled = "".join(c * 2 for c in h)
        return ("rgb", int(doubled, 16))
    low = t.lower()
    if low in _NAMED:
        return ("named", "gray" if low == "grey" else low)
    return None


_NUMFMT = {
    "percent": "0.00%", "%": "0.00%", "percent0": "0%", "percent1": "0.0%",
    "int": "0", "integer": "0", "number": "#,##0.00", "num": "#,##0.00",
    "number0": "#,##0", "number1": "#,##0.0", "decimal": "0.00", "0.00": "0.00",
    "currency": "¥#,##0.00", "cny": "¥#,##0.00", "rmb": "¥#,##0.00", "yuan": "¥#,##0.00",
    "usd": "$#,##0.00", "dollar": "$#,##0.00", "eur": "€#,##0.00", "euro": "€#,##0.00",
    "accounting": "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)",
    "date": "yyyy-mm-dd", "date_cn": 'yyyy"年"m"月"d"日"', "datecn": 'yyyy"年"m"月"d"日"',
    "datetime": "yyyy-mm-dd hh:mm", "datetime_s": "yyyy-mm-dd hh:mm:ss",
    "datetimes": "yyyy-mm-dd hh:mm:ss", "time": "hh:mm", "time_s": "hh:mm:ss",
    "times": "hh:mm:ss", "month": "yyyy-mm", "text": "@", "string": "@", "@": "@",
    "scientific": "0.00E+00", "fraction": "# ?/?", "thousands": '#,##0,"K"',
    "millions": '#,##0.0,,"M"',
}


def num_format_of(v):
    t = v.strip()
    return _NUMFMT.get(t, t)


_H = {"left": "Left", "start": "Left", "center": "Center", "centre": "Center", "middle": "Center",
      "right": "Right", "end": "Right", "fill": "Fill", "justify": "Justify",
      "centeracross": "CenterAcross", "center_across": "CenterAcross", "across": "CenterAcross",
      "distributed": "Distributed", "general": "General"}
_V = {"top": "Top", "middle": "VerticalCenter", "center": "VerticalCenter", "centre": "VerticalCenter",
      "vcenter": "VerticalCenter", "bottom": "Bottom", "justify": "VerticalJustify",
      "vjustify": "VerticalJustify", "distributed": "VerticalDistributed", "vdistributed": "VerticalDistributed"}
_B = {"thin": "Thin", "true": "Thin", "1": "Thin", "medium": "Medium", "thick": "Thick",
      "dashed": "Dashed", "dash": "Dashed", "dotted": "Dotted", "dot": "Dotted", "double": "Double",
      "hair": "Hair", "hairline": "Hair", "mediumdashed": "MediumDashed", "dashdot": "DashDot",
      "mediumdashdot": "MediumDashDot", "dashdotdot": "DashDotDot", "mediumdashdotdot": "MediumDashDotDot",
      "slantdashdot": "SlantDashDot", "none": "None", "false": "None", "0": "None"}


def align_h(v):
    return _H.get(v.strip().lower())


def align_v(v):
    return _V.get(v.strip().lower())


def border_of(v):
    return _B.get(v.strip().lower().replace("_", "").replace("-", ""))
