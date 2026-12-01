#!/usr/bin/env python3
"""knowledge 检索回归评测：Recall@2 + 负例空手率。

用法:
    python3 run_eval.py                    # 默认口径，输出全量报告
    python3 run_eval.py --min-norm 0.30    # 启用置信度门限后重测
    python3 run_eval.py --sweep            # 门限扫描，找操作点
    python3 run_eval.py --failures         # 列出未命中明细

口径（务必遵守，详见 README 第三节）:
    clean   标注全在保留域   → 计入 Recall@2 分母
    mixed   部分标注在排除域 → 单列，不进主指标
    all_ex  标注全在排除域   → 默认策略下设计上不可答，必须剔出分母
    neg     relevant 为空    → 量「该说不知道时有没有乱给」，不进召回分母

判据是 Recall@2，因为 -k 默认只给 2 个名额，排第 3 的命中对用户不存在。
"""
import argparse
import collections
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
ROOT = os.path.dirname(TOOLS)
KB = os.path.join(TOOLS, "kb_search.py")
EVAL = os.path.join(HERE, "knowledge_eval.jsonl")

# 2026-09-10 首读基线（未加置信度门限时实测），用于回归对照。
BASELINE = {"clean": (166, 140), "new": (140, 121), "orig": (26, 19), "mixed": (2, 2), "neg": (14, 2)}


def load_kb():
    spec = importlib.util.spec_from_file_location("kbs", KB)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def kind_of(rel, excluded):
    if not rel:
        return "neg"
    doms = set(r.split("/")[0] for r in rel)
    if doms <= excluded:
        return "all_ex"
    if doms & excluded:
        return "mixed"
    return "clean"


def main():
    ap = argparse.ArgumentParser(description="knowledge 检索回归评测")
    ap.add_argument("--min-norm", type=float, default=0.0, metavar="F",
                    help="置信度门限，默认 0（不过滤）")
    ap.add_argument("--sweep", action="store_true", help="扫描门限，输出操作点对照表")
    ap.add_argument("--failures", action="store_true", help="列出未命中明细")
    ap.add_argument("--top", type=int, default=2, help="名额数，默认 2")
    args = ap.parse_args()

    kbs = load_kb()
    root = os.path.join(ROOT, "knowledge")
    if not os.path.isdir(root):
        sys.exit("error: 语料目录不存在: %s" % root)

    chunks = [c for c in kbs.load_chunks(root) if c["domain"] not in kbs.EXCLUDED]
    bridge = kbs.load_bridge(root)
    idx = kbs.Index(chunks, bridge)
    excluded = kbs.EXCLUDED

    queries = []
    with open(EVAL, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                o = json.loads(line)
                if "q" in o:
                    queries.append(o)

    def label_of(c):
        return "%s/%s" % (c["domain"], c["file"][:-3])

    def run(min_norm):
        stat = collections.defaultdict(lambda: [0, 0])
        missed = []
        for o in queries:
            k = kind_of(o.get("relevant", []), excluded)
            hits = idx.search_ex(o["q"], None, args.top, min_norm)
            files = [label_of(chunks[i]) for _, i, _ in hits]
            if k == "neg":
                stat["neg"][0] += 1
                if not files:
                    stat["neg"][1] += 1
                else:
                    missed.append((o["q"], "neg 被硬塞: " + ", ".join(files)))
                continue
            stat[k][0] += 1
            if set(files) & set(o.get("relevant", [])):
                stat[k][1] += 1
            elif k == "clean":
                missed.append((o["q"], " | ".join(files) if files else "(空手)"))
        return stat, missed

    def line(name, n, h, note=""):
        r = ("%5.1f%%" % (100.0 * h / n)) if n else "    —"
        return "  %-10s %4d  %8s   %s%s" % (name, n, r, ("(%d/%d)" % (h, n)).ljust(10), note)

    if args.sweep:
        print("=" * 76)
        print("门限扫描（上限 %d 名额）" % args.top)
        print("=" * 76)
        print("  %-10s %-14s %-14s %-14s" % ("min_norm", "clean Recall", "neg 空手率", "误伤 clean"))
        for thr in (0.0, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40):
            s, _ = run(thr)
            cn, ch = s["clean"]
            nn, nh = s["neg"]
            base = BASELINE["clean"][1]
            print("  %-10.2f %-14s %-14s %-14s" % (
                thr,
                "%.1f%% (%d/%d)" % (100.0 * ch / cn, ch, cn),
                "%.1f%% (%d/%d)" % (100.0 * nh / nn, nh, nn),
                "%d 条" % (base - ch)))
        print()
        print("  注：负例仅 14 条，相邻档位差 1 条 = 7.1 个百分点，样本量不足以做阈值优化。")
        print("      见 README 第六节：此处只给代价，不给推荐值。")
        return

    stat, missed = run(args.min_norm)

    print("=" * 76)
    print("knowledge 检索回归")
    print("=" * 76)
    print("  语料      %d 小节 / %d 域" % (len(chunks), len(set(c["domain"] for c in chunks))))
    print("  默认排除  %s" % ", ".join(sorted(excluded)))
    print("  评测集    %d 条查询" % len(queries))
    print("  名额       top-%d" % args.top)
    print("  门限       min_norm = %.2f%s" % (args.min_norm, "（不过滤）" if not args.min_norm else ""))
    print()

    print("  类别        条数   Recall@2")
    print("  " + "-" * 62)
    cn, ch = stat["clean"]
    print(line("clean", cn, ch, "← 主指标"))
    for b in ("new", "orig"):
        bn = bh = 0
        for o in queries:
            if kind_of(o.get("relevant", []), excluded) != "clean" or o.get("batch") != b:
                continue
            bn += 1
            hits = idx.search_ex(o["q"], None, args.top, args.min_norm)
            if set(label_of(chunks[i]) for _, i, _ in hits) & set(o["relevant"]):
                bh += 1
        print(line("  ├ " + b, bn, bh))
    mn, mh = stat["mixed"]
    print(line("mixed", mn, mh, "不进主指标"))
    an, ah = stat["all_ex"]
    print(line("all_ex", an, ah, "设计上不可答，剔出分母"))
    nn, nh = stat["neg"]
    print(line("neg", nn, nh, "← 空手率，越高越好"))
    print()

    base_n, base_h = BASELINE["clean"]
    delta = ch - base_h
    sign = "+" if delta >= 0 else ""
    print("  对照 2026-09-10 基线 clean： %d/%d → %d/%d  (%s%d 条)" % (base_h, base_n, ch, cn, sign, delta))

    if args.failures and missed:
        print()
        print("=" * 76)
        print("未命中明细 (%d)" % len(missed))
        print("=" * 76)
        for q, why in missed:
            print("  %-52s %s" % (q[:50], why[:70]))


if __name__ == "__main__":
    main()
