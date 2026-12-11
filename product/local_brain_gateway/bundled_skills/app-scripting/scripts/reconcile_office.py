#!/usr/bin/env python3
"""Deterministic Cross-PDF Voucher/Contract & Excel/CSV Ledger Reconciliation Engine -> Native `.dash.html`.

    python reconcile_office.py --pdfs invoices/ contract_01.pdf --sheet finance/purchase_ledger.xlsx \
        --out reports/reconcile.dash.html [--tolerance 0.01] [--date-window 5]

Why this exists:
  - Pasting dozens of PDF invoices/contracts + hundreds of spreadsheet rows into an LLM prompt leads to
    arithmetic drift, hallucinated row numbers, and missed duplicate reimbursements.
  - This engine extracts every voucher number, total amount, tax and date from real PDFs with exact
    `<file.pdf>#P<page>:L<line>` coordinates, reads `.xlsx`/`.csv`/`.tsv` ledgers with `<file>!Sheet#R<row>`
    coordinates, performs exact cent-level reconciliation (ID match + unique amount/date window match +
    duplicate detection), and writes `reconcile_summary.csv` + `reconcile_items.csv` + an interactive
    `*.dash.html` provenance dashboard where every KPI and table cell links back to its exact source row.
"""
import argparse
import csv
import datetime as dt
import json
import os
import re
import subprocess
import sys
import zlib
from pathlib import Path


def normalize_doc_id(raw):
    return re.sub(r"[\s\-_/#.]+", "", str(raw or "").strip().upper())


def parse_money_cents(val):
    if val is None:
        return None
    if isinstance(val, (int, float)):
        if val != val:  # NaN
            return None
        return int(round(float(val) * 100))
    s = str(val).strip()
    if not s:
        return None
    s = re.sub(r"[¥￥$€£,，\s]|RMB|CNY|USD", "", s, flags=re.I).replace("−", "-")
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return int(round(float(m.group(0)) * 100))
    except ValueError:
        return None


def parse_iso_date(raw):
    if isinstance(raw, (dt.date, dt.datetime)):
        return raw.strftime("%Y-%m-%d"), (dt.date(raw.year, raw.month, raw.day) - dt.date(1970, 1, 1)).days
    s = str(raw or "").strip()
    m = re.search(r"(20\d{2}|19\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})", s)
    if not m:
        return "", None
    try:
        d = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        return d.strftime("%Y-%m-%d"), (d - dt.date(1970, 1, 1)).days
    except ValueError:
        return "", None


def _extract_pdf_pages_fallback(pdf_bytes):
    """Minimal pure-Python PDF page stream text extractor when pypdf/pdfplumber/pdftotext are unavailable."""
    pages = []
    # Decompress Flate streams and scan Tj / TJ text operators
    for m in re.finditer(rb"stream\r?\n([\s\S]*?)\r?\nendstream", pdf_bytes):
        chunk = m.group(1)
        for raw in (chunk,):
            try:
                dec = zlib.decompress(raw)
            except Exception:
                dec = raw
            if b"BT" not in dec and b"Tj" not in dec and b"TJ" not in dec:
                continue
            txt_lines = []
            for blk in re.findall(rb"BT([\s\S]*?)ET", dec):
                pieces = []
                for lit in re.finditer(rb"\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f]+)>", blk):
                    if lit.group(1) is not None:
                        val = lit.group(1).replace(rb"\(", b"(").replace(rb"\)", b")").replace(rb"\\", b"\\")
                        pieces.append(val.decode("utf-8", "ignore"))
                    elif lit.group(2) is not None:
                        hx = lit.group(2)
                        if len(hx) % 2 == 0:
                            raw_b = bytes.fromhex(hx.decode("ascii"))
                            try:
                                pieces.append(raw_b.decode("utf-16-be") if len(raw_b) % 2 == 0 and b"\x00" in raw_b else raw_b.decode("utf-8", "ignore"))
                            except Exception:
                                pass
                if pieces:
                    txt_lines.append("".join(pieces))
            if txt_lines:
                pages.append("\n".join(txt_lines))
    return pages


def extract_pdf_page_texts(pdf_path):
    """Return list of `(page_1_based, [lines...])` from a PDF using pypdf, pdfplumber, pdftotext, or pure-Python fallback."""
    for mod_name in ("pypdf", "PyPDF2"):
        try:
            mod = __import__(mod_name)
            reader = mod.PdfReader(str(pdf_path))
            out = []
            for idx, page in enumerate(reader.pages, 1):
                txt = page.extract_text() or ""
                out.append((idx, [ln.strip() for ln in txt.splitlines() if ln.strip()]))
            if any(lines for _, lines in out):
                return out
        except Exception:
            pass

    try:
        import pdfplumber
        with pdfplumber.open(str(pdf_path)) as pdf:
            out = []
            for idx, page in enumerate(pdf.pages, 1):
                txt = page.extract_text() or ""
                out.append((idx, [ln.strip() for ln in txt.splitlines() if ln.strip()]))
            if any(lines for _, lines in out):
                return out
    except Exception:
        pass

    try:
        r = subprocess.run(["pdftotext", "-layout", str(pdf_path), "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if r.returncode == 0 and r.stdout:
            raw_pages = r.stdout.decode("utf-8", "replace").split("\f")
            out = [(i + 1, [ln.strip() for ln in pg.splitlines() if ln.strip()]) for i, pg in enumerate(raw_pages) if pg.strip()]
            if out:
                return out
    except Exception:
        pass

    fb_pages = _extract_pdf_pages_fallback(Path(pdf_path).read_bytes())
    return [(i + 1, [ln.strip() for ln in pg.splitlines() if ln.strip()]) for i, pg in enumerate(fb_pages)]


_ID_LABELED_RE = re.compile(
    r"(?:发票号码|发票号|单据编号|单号|订单号|合同编号|合同号|流水号|Invoice\s*(?:No\.?|#|ID)?|Order\s*(?:No\.?|#)?|Contract\s*(?:No\.?|#)?|Ref\.?)"
    r"\s*[:：#]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{3,30})",
    re.I,
)
_ID_TOKEN_RE = re.compile(r"\b(?:INV|PO|SO|ORD|HT|FP|CN|BILL)[-_]?[A-Za-z0-9]{3,24}\b|\b\d{8,20}\b", re.I)
_AMT_LABELED_RE = re.compile(
    r"(?:价税合计|小写|合计金额|总金额|实付金额|应付金额|合同总额|金额|Total\s*Amount|Grand\s*Total|Amount\s*Due|Total)"
    r"[^\d\-¥￥$]{0,18}[¥￥$]?\s*(-?\d[\d,]*(?:\.\d{1,2})?)",
    re.I,
)
_AMT_CURRENCY_RE = re.compile(r"[¥￥$]\s*(-?\d[\d,]*\.\d{2})\b")
_PARTY_RE = re.compile(r"(?:销售方|收款方|供应商|乙方|Vendor|Seller|Supplier)\s*(?:名称)?\s*[:：]\s*([^\s|，,。]{2,40})", re.I)


def parse_vouchers_from_pdf(pdf_path):
    """Extract one or more structured vouchers/line-items from a PDF with exact `file.pdf#P<page>:L<line>` provenance."""
    fname = Path(pdf_path).name
    pages = extract_pdf_page_texts(pdf_path)
    vouchers = []

    for page_no, lines in pages:
        if not lines:
            continue
        # First check if a page is a multi-row statement table (multiple lines each having an ID token + money amount)
        row_hits = []
        for l_idx, ln in enumerate(lines, 1):
            id_m = _ID_LABELED_RE.search(ln) or _ID_TOKEN_RE.search(ln)
            amts = re.findall(r"(?<!\d)-?\d[\d,]*\.\d{2}(?!\d)", ln)
            if id_m and amts:
                doc_id = id_m.group(1) if id_m.lastindex else id_m.group(0)
                dt_str, dt_day = parse_iso_date(ln)
                cents = parse_money_cents(amts[-1])
                if cents is not None and abs(cents) > 0:
                    row_hits.append({
                        "id": doc_id,
                        "cents": cents,
                        "date": dt_str,
                        "day": dt_day,
                        "party": "",
                        "trace": f"{fname}#P{page_no}:L{l_idx}",
                    })
        if len(row_hits) >= 2:
            vouchers.extend(row_hits)
            continue

        # Otherwise treat the page as a single voucher / invoice / contract summary page
        doc_id = ""
        id_line = 1
        best_cents = None
        amt_line = 1
        date_str, date_day = "", None
        party = ""

        for l_idx, ln in enumerate(lines, 1):
            if not doc_id:
                m_id = _ID_LABELED_RE.search(ln)
                if m_id:
                    doc_id, id_line = m_id.group(1), l_idx
            if not date_str:
                ds, dd = parse_iso_date(ln)
                if ds:
                    date_str, date_day = ds, dd
            if not party:
                mp = _PARTY_RE.search(ln)
                if mp:
                    party = mp.group(1)
            for m_amt in _AMT_LABELED_RE.finditer(ln):
                c = parse_money_cents(m_amt.group(1))
                if c is not None and (best_cents is None or abs(c) >= abs(best_cents)):
                    best_cents, amt_line = c, l_idx

        if not doc_id:
            for l_idx, ln in enumerate(lines, 1):
                m_tok = _ID_TOKEN_RE.search(ln)
                if m_tok:
                    doc_id, id_line = m_tok.group(0), l_idx
                    break

        if best_cents is None:
            for l_idx, ln in enumerate(lines, 1):
                for m_cur in _AMT_CURRENCY_RE.finditer(ln):
                    c = parse_money_cents(m_cur.group(1))
                    if c is not None and (best_cents is None or abs(c) > abs(best_cents)):
                        best_cents, amt_line = c, l_idx

        if doc_id or best_cents is not None:
            anchor_line = amt_line if best_cents is not None else id_line
            vouchers.append({
                "id": doc_id,
                "cents": best_cents if best_cents is not None else 0,
                "date": date_str,
                "day": date_day,
                "party": party,
                "trace": f"{fname}#P{page_no}:L{anchor_line}",
            })
    return vouchers


def _pick_col(headers, patterns):
    for idx, h in enumerate(headers):
        low = str(h or "").strip().lower()
        if any(re.search(p, low, re.I) for p in patterns):
            return idx
    return -1


def read_ledger_rows(sheet_path, sheet_name=""):
    """Read `.xlsx` / `.csv` / `.tsv` ledger rows with exact `<file>!Sheet#R<row>` provenance."""
    p = Path(sheet_path)
    ext = p.suffix.lower()
    fname = p.name
    raw_tables = []

    if ext in (".xlsx", ".xlsm"):
        import openpyxl
        wb = openpyxl.load_workbook(str(p), data_only=True, read_only=True)
        names = [sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.sheetnames[:1]
        for sn in names:
            ws = wb[sn]
            grid = [list(r) for r in ws.iter_rows(values_only=True)]
            raw_tables.append((f"{fname}!{sn}", grid))
        wb.close()
    else:
        sep = "\t" if ext == ".tsv" else ","
        text = p.read_text(encoding="utf-8-sig", errors="replace")
        grid = list(csv.reader(text.splitlines(), delimiter=sep))
        raw_tables.append((fname, grid))

    out = []
    for prefix, grid in raw_tables:
        header_row_idx = -1
        headers = []
        for r_idx, row in enumerate(grid[:15]):
            non_empty = [str(c).strip() for c in row if c is not None and str(c).strip()]
            if len(non_empty) >= 2:
                header_row_idx = r_idx
                headers = [str(c or "").strip() for c in row]
                break
        if header_row_idx < 0:
            continue

        id_col = _pick_col(headers, [r"发票|单号|编号|订单|合同|流水|invoice|order|doc|voucher|id|ref|no\b"])
        amt_col = _pick_col(headers, [r"价税合计|总金额|实付|金额|合计|amount|total|price|sum|cost"])
        date_col = _pick_col(headers, [r"日期|时间|date|day"])
        party_col = _pick_col(headers, [r"供应商|对方|客户|销售方|收款|商户|vendor|supplier|party|merchant|company"])

        for offset, row in enumerate(grid[header_row_idx + 1 :], start=header_row_idx + 2):
            if not any(c is not None and str(c).strip() for c in row):
                continue
            # Skip summary/total footer rows
            first_cells = " ".join(str(c or "").strip() for c in row[:3])
            if re.search(r"^(?:合计|总计|小计|total|subtotal)\b", first_cells.strip(), re.I):
                continue
            raw_id = str(row[id_col]).strip() if 0 <= id_col < len(row) and row[id_col] is not None else ""
            if raw_id.endswith(".0") and raw_id[:-2].isdigit():
                raw_id = raw_id[:-2]
            cents = parse_money_cents(row[amt_col]) if 0 <= amt_col < len(row) else None
            if not raw_id and cents is None:
                continue
            dt_str, dt_day = parse_iso_date(row[date_col]) if 0 <= date_col < len(row) else ("", None)
            party = str(row[party_col]).strip() if 0 <= party_col < len(row) and row[party_col] is not None else ""
            out.append({
                "id": raw_id,
                "cents": cents,
                "date": dt_str,
                "day": dt_day,
                "party": party,
                "trace": f"{prefix}#R{offset}",
            })
    return out


def reconcile(ledgers, vouchers, tol_cents=1, date_window=5):
    for x in ledgers:
        x["normId"] = normalize_doc_id(x["id"])
        x["used"] = False
    for x in vouchers:
        x["normId"] = normalize_doc_id(x["id"])
        x["used"] = False

    items = []
    seq = 1

    def push(status, label, l, v, note):
        nonlocal seq
        la = round((l["cents"] or 0) / 100.0, 2) if l else 0.0
        va = round((v["cents"] or 0) / 100.0, 2) if v else 0.0
        diff = round(((l["cents"] or 0) if l else 0) - ((v["cents"] or 0) if v else 0), 2) / 100.0
        items.append({
            "row_id": f"REC-{seq:04d}",
            "status": status,
            "status_label": label,
            "doc_no": (l["id"] if l and l["id"] else (v["id"] if v and v["id"] else "—")),
            "date": (l["date"] if l and l["date"] else (v["date"] if v and v["date"] else "—")),
            "counterparty": (l["party"] if l and l["party"] else (v["party"] if v and v["party"] else "—")),
            "sheet_amount": la,
            "pdf_amount": va,
            "diff_amount": round(diff, 2),
            "sheet_trace": l["trace"] if l else "—",
            "pdf_trace": v["trace"] if v else "—",
            "note": note,
        })
        seq += 1

    seen_l = {}
    for l in ledgers:
        if not l["normId"]:
            continue
        if l["normId"] in seen_l:
            l["used"] = True
            push("duplicate", "台账重复入账", l, None, f"与台账 {seen_l[l['normId']]['trace']} 单号重复")
        else:
            seen_l[l["normId"]] = l

    seen_v = {}
    for v in vouchers:
        if not v["normId"]:
            continue
        if v["normId"] in seen_v:
            v["used"] = True
            push("duplicate", "PDF重复票据", None, v, f"与票据 {seen_v[v['normId']]['trace']} 单号重复")
        else:
            seen_v[v["normId"]] = v

    for l in ledgers:
        if l["used"] or not l["normId"]:
            continue
        v = seen_v.get(l["normId"])
        if not v or v["used"]:
            continue
        l["used"] = True
        v["used"] = True
        if l["cents"] is not None and v["cents"] is not None and abs(l["cents"] - v["cents"]) <= tol_cents:
            push("matched", "已平账", l, v, "单号与金额完全一致")
        else:
            delta = ((l["cents"] or 0) - (v["cents"] or 0)) / 100.0
            push("amount_mismatch", "金额差异", l, v, f"单号一致，台账与PDF相差 {delta:+.2f}")

    for l in ledgers:
        if l["used"] or l["cents"] is None:
            continue
        cands = [
            v for v in vouchers
            if not v["used"] and v["cents"] is not None
            and abs(l["cents"] - v["cents"]) <= tol_cents
            and (l["day"] is None or v["day"] is None or abs(l["day"] - v["day"]) <= date_window)
        ]
        if len(cands) == 1:
            v = cands[0]
            l["used"] = True
            v["used"] = True
            push("matched", "已平账", l, v, "按金额+日期窗口唯一溯源匹配")

    for l in ledgers:
        if not l["used"]:
            push("missing_pdf", "有账无票", l, None, "台账已记账，未找到对应 PDF 票据/合同")
    for v in vouchers:
        if not v["used"]:
            push("unrecorded_pdf", "有票漏记账", None, v, "存在 PDF 票据/合同，台账漏登记")

    rank = {"amount_mismatch": 0, "duplicate": 1, "missing_pdf": 2, "unrecorded_pdf": 3, "matched": 4}
    items.sort(key=lambda r: rank.get(r["status"], 9))

    tot_l = sum((x["cents"] or 0) for x in ledgers)
    tot_v = sum((x["cents"] or 0) for x in vouchers)
    matched_n = sum(1 for x in items if x["status"] == "matched")
    summary = {
        "total_items": len(items),
        "matched_count": matched_n,
        "issue_count": len(items) - matched_n,
        "amount_mismatch_count": sum(1 for x in items if x["status"] == "amount_mismatch"),
        "duplicate_count": sum(1 for x in items if x["status"] == "duplicate"),
        "missing_pdf_count": sum(1 for x in items if x["status"] == "missing_pdf"),
        "unrecorded_pdf_count": sum(1 for x in items if x["status"] == "unrecorded_pdf"),
        "sheet_total": round(tot_l / 100.0, 2),
        "pdf_total": round(tot_v / 100.0, 2),
        "net_diff": round((tot_l - tot_v) / 100.0, 2),
    }
    return summary, items


def build_dash_html(title, summary_rel, items_rel):
    today = dt.date.today().strftime("%Y-%m-%d")
    datasets = {
        "summary": {
            "title": "对账汇总勾稽表",
            "description": "台账总额、PDF票据总额、净差额与异常分类计数",
            "source": {"kind": "file", "path": summary_rel},
            "updated": {"at": today, "by": "确定性对账引擎"},
        },
        "items": {
            "title": "逐笔票账溯源明细表",
            "description": "每笔记录精确关联 Excel/CSV 行号与 PDF 页码行号",
            "source": {"kind": "file", "path": items_rel},
            "updated": {"at": today, "by": "确定性对账引擎"},
        },
    }
    esc_t = title.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>{esc_t}</title>
  <script type="application/json" id="dash-datasets">{json.dumps(datasets, ensure_ascii=False, indent=2)}</script>
  <style>
    :root {{ --bg:#f8fafc; --card:#ffffff; --fg:#0f172a; --muted:#64748b; --border:#e2e8f0; --ok-bg:#ecfdf5; --ok-fg:#047857; --warn-bg:#fef2f2; --warn-fg:#b91c1c; --dup-bg:#fffbeb; --dup-fg:#b45309; }}
    @media (prefers-color-scheme: dark) {{ :root:not([data-theme="light"]) {{ --bg:#090d16; --card:#111827; --fg:#f1f5f9; --muted:#94a3b8; --border:#1e293b; --ok-bg:rgba(16,185,129,0.16); --ok-fg:#34d399; --warn-bg:rgba(239,68,68,0.18); --warn-fg:#f87171; --dup-bg:rgba(245,158,11,0.18); --dup-fg:#fbbf24; }} }}
    body {{ background:var(--bg); color:var(--fg); margin:0; padding:32px 40px; font-variant-numeric:tabular-nums; }}
    .wrap {{ max-width:1280px; margin:0 auto; }}
    .hdr {{ display:flex; align-items:baseline; justify-content:space-between; gap:16px; margin-bottom:24px; }}
    .hdr h1 {{ font-size:24px; font-weight:700; margin:0; }}
    .hdr span {{ font-size:13px; color:var(--muted); }}
    .kpis {{ display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:14px; margin-bottom:24px; }}
    .kpi {{ background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px 18px; }}
    .kpi__label {{ font-size:12px; color:var(--muted); margin-bottom:8px; }}
    .kpi__val {{ font-size:24px; font-weight:700; }}
    .panel {{ background:var(--card); border:1px solid var(--border); border-radius:12px; overflow:hidden; }}
    table {{ width:100%; border-collapse:collapse; font-size:13px; }}
    th, td {{ padding:10px 14px; text-align:left; border-bottom:1px solid var(--border); }}
    th {{ font-weight:600; color:var(--muted); background:rgba(148,163,184,0.06); }}
    td.num, th.num {{ text-align:right; }}
    .badge {{ display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:600; }}
    .badge--ok {{ background:var(--ok-bg); color:var(--ok-fg); }}
    .badge--err {{ background:var(--warn-bg); color:var(--warn-fg); }}
    .badge--dup {{ background:var(--dup-bg); color:var(--dup-fg); }}
    code.trace {{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; padding:2px 6px; border-radius:4px; background:rgba(148,163,184,0.14); }}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hdr"><h1>{esc_t}</h1><span>点右上角「来源」可逐笔核查 PDF 页码行号与 Excel/CSV 行号</span></div>
    <div class="kpis">
      <div class="kpi"><div class="kpi__label">台账记账总额</div><div class="kpi__val" id="k-sheet" data-source="summary" data-field="sheet_total" data-row="0">—</div></div>
      <div class="kpi"><div class="kpi__label">PDF 票据总额</div><div class="kpi__val" id="k-pdf" data-source="summary" data-field="pdf_total" data-row="0">—</div></div>
      <div class="kpi"><div class="kpi__label">账票净差额</div><div class="kpi__val" id="k-diff" data-source="summary" data-field="net_diff" data-row="0">—</div></div>
      <div class="kpi"><div class="kpi__label">异常待核笔数</div><div class="kpi__val" id="k-issue" data-source="summary" data-field="issue_count" data-row="0">—</div></div>
      <div class="kpi"><div class="kpi__label">已平账笔数</div><div class="kpi__val" id="k-ok" data-source="summary" data-field="matched_count" data-row="0">—</div></div>
    </div>
    <div class="panel">
      <table data-source="items" data-row-key="row_id">
        <thead>
          <tr>
            <th data-field="status_label">状态</th><th data-field="doc_no">单号 / 发票号</th><th data-field="date">日期</th>
            <th class="num" data-field="sheet_amount">台账金额</th><th class="num" data-field="pdf_amount">PDF 金额</th><th class="num" data-field="diff_amount">差额</th>
            <th data-field="sheet_trace">台账行号出处</th><th data-field="pdf_trace">PDF 页码行号出处</th><th data-field="note">核对结论</th>
          </tr>
        </thead>
        <tbody id="tbody"></tbody>
      </table>
    </div>
  </div>
  <script>
    function fmt(n) {{ return "¥" + Number(n || 0).toLocaleString("en-US", {{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}); }}
    dash.onData(function () {{
      var s = dash.data("summary"), it = dash.data("items");
      if (s.status === "ok" && s.rows[0]) {{
        var r0 = s.rows[0];
        document.getElementById("k-sheet").textContent = fmt(r0.sheet_total);
        document.getElementById("k-pdf").textContent = fmt(r0.pdf_total);
        document.getElementById("k-diff").textContent = fmt(r0.net_diff);
        document.getElementById("k-issue").textContent = String(r0.issue_count);
        document.getElementById("k-ok").textContent = String(r0.matched_count);
      }}
      var tb = document.getElementById("tbody"); tb.innerHTML = "";
      (it.status === "ok" ? it.rows : []).forEach(function (r) {{
        var tr = document.createElement("tr"); tr.setAttribute("data-row-key", r.row_id);
        var cls = r.status === "matched" ? "badge--ok" : r.status === "duplicate" ? "badge--dup" : "badge--err";
        [["status_label", '<span class="badge ' + cls + '">' + r.status_label + '</span>', ""],
         ["doc_no", r.doc_no, ""], ["date", r.date, ""],
         ["sheet_amount", fmt(r.sheet_amount), "num"], ["pdf_amount", fmt(r.pdf_amount), "num"], ["diff_amount", fmt(r.diff_amount), "num"],
         ["sheet_trace", '<code class="trace">' + r.sheet_trace + '</code>', ""], ["pdf_trace", '<code class="trace">' + r.pdf_trace + '</code>', ""],
         ["note", r.note, ""]].forEach(function (c) {{
          var td = document.createElement("td"); td.setAttribute("data-field", c[0]); if (c[2]) td.className = c[2]; td.innerHTML = c[1]; tr.appendChild(td);
        }});
        tb.appendChild(tr);
      }});
    }});
  </script>
</body>
</html>
"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--pdfs", nargs="+", required=True, help="PDF file paths or directories containing PDF invoices/contracts")
    ap.add_argument("--sheet", required=True, help="Excel (.xlsx) or CSV/TSV ledger file path")
    ap.add_argument("--sheet-name", default="", help="optional worksheet name for .xlsx")
    ap.add_argument("--out", required=True, help="output *.dash.html dashboard path")
    ap.add_argument("--title", default="跨 PDF 票据与台账溯源对账看板", help="dashboard title")
    ap.add_argument("--tolerance", type=float, default=0.01, help="amount match tolerance in currency units (default 0.01)")
    ap.add_argument("--date-window", type=int, default=5, help="date window in days for ID-less matching (default 5)")
    a = ap.parse_args()

    pdf_files = []
    for item in a.pdfs:
        p = Path(item)
        if p.is_dir():
            pdf_files.extend(sorted(p.rglob("*.pdf")))
        elif p.is_file() and p.suffix.lower() == ".pdf":
            pdf_files.append(p)
    if not pdf_files:
        raise SystemExit("reconcile_office.py: no .pdf files found in --pdfs")

    vouchers = []
    for pf in pdf_files:
        vouchers.extend(parse_vouchers_from_pdf(pf))
    ledgers = read_ledger_rows(a.sheet, sheet_name=a.sheet_name)

    tol_cents = max(0, int(round(a.tolerance * 100)))
    summary, items = reconcile(ledgers, vouchers, tol_cents=tol_cents, date_window=a.date_window)

    out_dash = Path(a.out).resolve()
    if not str(out_dash).lower().endswith(".dash.html"):
        out_dash = out_dash.with_suffix(".dash.html")
    out_dash.parent.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r"\.dash\.html$", "", out_dash.name, flags=re.I)
    sum_name = f"{stem}_summary.csv"
    itm_name = f"{stem}_items.csv"
    sum_path = out_dash.parent / sum_name
    itm_path = out_dash.parent / itm_name

    s_cols = ["total_items", "matched_count", "issue_count", "amount_mismatch_count", "duplicate_count", "missing_pdf_count", "unrecorded_pdf_count", "sheet_total", "pdf_total", "net_diff"]
    with sum_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=s_cols)
        w.writeheader()
        w.writerow(summary)

    i_cols = ["row_id", "status", "status_label", "doc_no", "date", "counterparty", "sheet_amount", "pdf_amount", "diff_amount", "sheet_trace", "pdf_trace", "note"]
    with itm_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=i_cols)
        w.writeheader()
        w.writerows(items)

    out_dash.write_text(build_dash_html(a.title, sum_name, itm_name), encoding="utf-8")
    report = {
        "dashboard": str(out_dash),
        "summaryCsv": str(sum_path),
        "itemsCsv": str(itm_path),
        "pdfsScanned": len(pdf_files),
        "vouchersExtracted": len(vouchers),
        "ledgerRowsRead": len(ledgers),
        "summary": summary,
    }
    print("RECONCILE_OFFICE " + json.dumps(report, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
