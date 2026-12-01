#!/usr/bin/env python3
"""knowledge 语料检索（BM25，零依赖）。

用法:
    python3 kb_search.py "磁吸按钮"
    python3 kb_search.py "按钮反馈" -k 3 --full
    python3 kb_search.py "连接池" -d database
    python3 kb_search.py "滚动叙事" --domains          # 列出全部域
    python3 kb_search.py "帮我做个直播弹幕" --min-norm 0.3   # 低置信时不硬给
    python3 kb_search.py "表单校验" --shape 约束型        # 只要照做清单，不要原理讲解
    python3 kb_search.py "表单校验" --brief 900 --no-reorder  # 关闭约束优先重排

设计要点（照搬上游 server/src/knowledge.rs 的三条判据）:
1. 按 `##` 切块，块是最小检索单位。
2. 中文查询必须过 `_zh_terms.json` 桥接，否则会在 lumind-design 上噪声命中。
   实测：无桥接查「数据库连接池」会命中 lumind-design 的「数字滚动」。
3. lumind-design 默认排除（占全库约 88% 字节，会淹没通用域），
   需要时用 -d lumind-design 显式指定。
4. 每条命中附带置信度 norm（BM25 分 / 查询 IDF 上界，对查询长度归一化）。
   词袋模型分不清「语义相近但主题不同」，故 norm 是提示而非判决；
   需要硬拒答时用 --min-norm。实测代价见 tools/eval/README.md 第六节。
5. 每条命中附带小节形态（约束型 / 讲解型，见 classify_shape）。这是**纯形式化**判据，
   只回答「这一节读起来是照做清单还是原理讲解」，不涉及「模型是否已知」——
   后者是（内容 × 消费者）属性，无法从文本判定（2026-09-11 三轮实测，移出结论在
   6 / 14 / 17 篇之间反复且互相矛盾；详见 tools/eval/README.md 第八节）。
   --brief 默认把约束型排到前面：清单的价值在强制遵从，与模型是否知道无关。
   形态标注与重排都不改 BM25 打分，故 Recall@2 基线逐位不变。

语料来源: github.com/vt9cvt656j-ai/Devin-Desktop-0908 分支 multi-route-allocation
(MIT License, Copyright (c) 2026 weiligon)
"""

import argparse
import json
import math
import os
import re
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
# 资产库布局（本脚本在 <仓库根>/tools/）：语料位于 <仓库根>/knowledge。
# 依次回退到历史布局 <仓库根>/catalog/knowledge，最后退回脚本同级目录（独立放置场景）。
_PARENT = os.path.dirname(HERE)
DEFAULT_ROOT = next(
    (
        p
        for p in (
            os.path.join(_PARENT, "knowledge"),
            os.path.join(_PARENT, "catalog", "knowledge"),
        )
        if os.path.isdir(p)
    ),
    HERE,
)
EXCLUDED = {"lumind-design", "penetration-testing", "reverse-engineering"}

# 中文停用单字：两字**均属此表**的两字组合视为虚词噪声（如「一个」「个会」）。
# 只滤 bigram、不滤单字，故「会员」「系统」等实词不受影响。
ZH_STOP = frozenset(
    "的了一是个会是就都而及等这那有要能可为对从到把被让使你我他们吗呢吧啊上下中"
    "时不没更最也还只但如若或且因由于之其此该做想好多样么多少来去说看给用点非常和在与"
)

# 中文 bigram 的 df 平滑量。本库以英文语料为主，中文两字组合天然罕现（df 普遍 1~5），
# 直接套 BM25 会让跨词边界的伪 bigram（「往下」「的助」「动重」）拿到虚高的 IDF，
# 从而用无关内容挤掉真实命中。平滑项只作用于中文 bigram，英文词完全不受影响。
# 实测（219 条评测集）：0 -> 30 使 clean Recall@2 由 84.9% 升至 86.7%，
# 30~150 区间平坦，对取值不敏感。
ZH_DF_SMOOTH = 30.0


def die(msg):
    sys.stderr.write("error: %s\n" % msg)
    sys.exit(1)


# ---- 小节形态判定（约束型 / 讲解型）----
# 检索面里混着两类内容，用途不同：
#   约束型 —— 照做清单：条目化的 bullet / 表格 / 粗体标签行，或高密度的 must·never 句式。
#             它的用途是**强制模型照做**，价值与「模型是否已知」无关。
#   讲解型 —— 连续散文：讲原理、讲取舍、讲背景。
# 若只按「有没有新事实」筛语料，会把清单型内容误杀（实测：security/appsec.md 427 行
# 正文含 35 行硬约束、backend-api/api-design.md 544 行含 26 行，价值在遵从不在事实）。
# 故此处只做形态判定，不做价值判定。
BULLET = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s")
TABLE_ROW = re.compile(r"^\s*\|")
BOLD_LABEL = re.compile(r"^\s*\*\*[^*]{2,44}\*\*")
RULE_WORD = re.compile(
    r"(?i)(\bmust\b|\bnever\b|\balways\b|\bdo not\b|\bdon't\b|\bavoid\b|\bonly\b|"
    r"\bprefer\b|\bat most\b|\bno more than\b|\bensure\b|\bunless\b|\brequired?\b|\bwithout\b|"
    r"必须|严禁|不要|避免|一律|绝不|务必|应当|禁止|不得|勿|上限|不超过|至少|最少|只能|优先)")
# 阈值实测（892 小节）：条目率 >=60% 或 约束词密度 >=25% 判约束型，得 36.2% 约束 / 63.8% 讲解。
# 自检 12 例（Common Amateur Mistakes / Mandatory Rules / 绝对禁止 / Pagination / viewBox …）12 中 12。
SHAPE_STRUCT_MIN = 60.0
SHAPE_RULE_MIN = 25.0


def classify_shape(text):
    """返回 (形态, 条目率%, 约束词密度%)。形态 ∈ {"约束型", "讲解型"}。"""
    lines = [l for l in text.split("\n") if l.strip()]
    n = max(1, len(lines))
    st = sum(1 for l in lines if BULLET.match(l) or BOLD_LABEL.match(l) or TABLE_ROW.match(l))
    ru = sum(1 for l in lines if RULE_WORD.search(l))
    sd, rd = 100.0 * st / n, 100.0 * ru / n
    shape = "约束型" if (sd >= SHAPE_STRUCT_MIN or rd >= SHAPE_RULE_MIN) else "讲解型"
    return shape, sd, rd


def is_zh_bigram(t):
    return len(t) == 2 and "\u4e00" <= t[0] <= "\u9fff" and "\u4e00" <= t[1] <= "\u9fff"


def load_chunks(root):
    chunks = []
    for dom in sorted(os.listdir(root)):
        d = os.path.join(root, dom)
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(".md"):
                continue
            path = os.path.join(d, fn)
            sec, buf = None, []
            with open(path, encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    if line.startswith("## "):
                        if sec is not None:
                            chunks.append(_chunk(dom, fn, sec, "".join(buf)))
                        sec, buf = line[3:].strip(), []
                    elif sec is not None:
                        buf.append(line)
            if sec is not None:
                chunks.append(_chunk(dom, fn, sec, "".join(buf)))
    return chunks


def _chunk(dom, fn, sec, text):
    shape, sd, rd = classify_shape(text)
    return {"domain": dom, "file": fn, "section": sec, "text": text,
            "shape": shape, "struct": sd, "rule": rd}


def load_bridge(root):
    p = os.path.join(root, "_zh_terms.json")
    if not os.path.exists(p):
        die("_zh_terms.json 缺失，中文查询会退化成噪声匹配")
    with open(p, encoding="utf-8") as fh:
        raw = json.load(fh)
    by_dom = {}
    for k, words in raw.items():
        dom = k.split("/", 1)[0]
        by_dom.setdefault(dom, []).append((k.split("#", 1)[-1], words))
    return by_dom


def tokenize(t):
    words = re.findall(r"[a-z0-9]+", t.lower())
    zh = re.findall(r"[\u4e00-\u9fff]+", t)
    bg = []
    for s in zh:
        bg.extend([s[i:i + 2] for i in range(len(s) - 1)] or [s])
    # 剔除两字均为虚词的 bigram（「一个」「个会」），它们对判别主题无贡献
    bg = [w for w in bg if not (len(w) == 2 and w[0] in ZH_STOP and w[1] in ZH_STOP)]
    return words + bg


def _idf(df_w, n, zh=False):
    d = df_w + (ZH_DF_SMOOTH if zh else 0.0)
    return math.log(1 + (n - d + 0.5) / (d + 0.5))


class Index:
    def __init__(self, chunks, bridge):
        self.chunks = chunks
        self.docs = []
        for c in chunks:
            t = c["section"] + " " + c["text"]
            for sec, words in bridge.get(c["domain"], []):
                head = c["section"].split(" —")[0].strip()
                if sec == c["section"] or (head and sec.startswith(head)):
                    t += " " + " ".join(words)
            self.docs.append(tokenize(t))
        self.n = len(self.docs)
        if self.n == 0:
            die("未索引到任何小节，检查语料目录")
        self.df = Counter()
        for d in self.docs:
            self.df.update(set(d))
        self.avg = sum(len(d) for d in self.docs) / self.n

    def search_ex(self, query, domain=None, top_k=3, min_norm=0.0, k1=1.5, b=0.75):
        """返回 [(score, index, norm)]。norm 是置信度，用于判断「该不该给」。

        norm 口径：BM25 分 / 该查询的 IDF 上界（所有查询词都命中、词频饱和 f=1、
        文档长度取均值时的理论满分）。分母内含全部查询词，故对查询长度天然归一化，
        不会像「命中词绝对个数」那样偏袒长查询。1.0 ≈ 查询词面被完整覆盖；
        越低越可能是「语料里其实没有，只是几个词被误匹配」。

        min_norm > 0 时丢弃低于该置信度的命中（先过滤再截断到 top_k）。
        """
        qt = tokenize(query)
        # 理论最大 BM25 上界：纳入查询中全部词汇（未收录生词按 df=0 计算最大理论 IDF），
        # 词频饱和系数取 (k1 + 1)，确保 norm 严格归一至 [0.0, 1.0]，且生词越多置信度越低。
        ceiling = sum(_idf(self.df.get(w, 0), self.n, is_zh_bigram(w)) * (k1 + 1)
                      for w in set(qt))
        out = []
        for i, d in enumerate(self.docs):
            if domain and self.chunks[i]["domain"] != domain:
                continue
            tf = Counter(d)
            ld = len(d)
            s = 0.0
            for w in qt:
                if w not in self.df:
                    continue
                f = tf.get(w, 0)
                s += (_idf(self.df[w], self.n, is_zh_bigram(w))
                      * (f * (k1 + 1)) / (f + k1 * (1 - b + b * ld / self.avg)))
            if s > 0:
                out.append((s, i))
        out.sort(reverse=True)
        res = []
        for s, i in out:
            nm = min(1.0, s / ceiling) if ceiling > 0 else 0.0
            if min_norm and nm < min_norm:
                continue
            res.append((s, i, nm))
            if len(res) >= top_k:
                break
        return res

    def search(self, query, domain=None, top_k=3, k1=1.5, b=0.75):
        """向后兼容入口：返回 [(score, index)]，行为与引入置信度之前完全一致。"""
        return [(s, i) for s, i, _ in self.search_ex(query, domain, top_k, 0.0, k1, b)]


NUMERIC = re.compile(r"\d+\s?(px|ms|s\b|%|kB|rem|em|deg|x\b|k\b)")
# 判据句识别复用 RULE_WORD（单一来源），避免此处与形态判定各留一份正则后悄悄分叉。
CONSTRAINT = RULE_WORD


def strip_code(t):
    return re.sub(r"```.*?```", " ", t, flags=re.S)


def build_brief(hits, chunks, limit, reorder=True):
    """把命中小节压成可注入生成 prompt 的约束清单：去代码块，只留带数值或判据的句子。

    reorder=True 时把「约束型」小节排到前面（组内仍保持 BM25 顺序）。理由：清单的用途是
    强制模型照做，而模型的典型失效是「知道但不用」；把清单顶到前面比多塞一条原理更能纠正行为。
    """
    if reorder:
        hits = sorted(hits, key=lambda h: 0 if chunks[h[1]]["shape"] == "约束型" else 1)
    out = []
    for rank, (score, i, norm) in enumerate(hits, 1):
        c = chunks[i]
        body = strip_code(c["text"])
        sents = re.split(r"(?<=[.!?。！？])\s*", body)
        keep = [s.strip() for s in sents if NUMERIC.search(s) or CONSTRAINT.search(s)]
        txt = " ".join(keep) if keep else " ".join(body.split())[:400]
        head = c["section"].split(" [")[0]
        out.append("[%d] %s  %s  (%.1f / 置信 %.2f)\n%s" % (
            rank, c["shape"], head, score, norm, txt))
    s = "\n\n".join(out)
    if len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0] + " …"
    return s


def main():
    ap = argparse.ArgumentParser(description="knowledge 语料 BM25 检索")
    ap.add_argument("query", nargs="?", help="查询词（中文或英文）")
    ap.add_argument("-d", "--domain", help="限定域，如 lumind-design / database")
    ap.add_argument("-k", "--top", type=int, default=3, help="返回条数，默认 3")
    ap.add_argument("--full", action="store_true", help="输出小节正文")
    ap.add_argument("--brief", type=int, nargs="?", const=1200, metavar="N",
                    help="输出可注入生成 prompt 的约束清单（剥离代码块，只留数值与判据，截断到 N 字符）")
    ap.add_argument("--min-norm", type=float, default=0.0, metavar="F",
                    help="置信度门限：丢弃 norm < F 的命中。norm = BM25 分 / 查询 IDF 上界，"
                         "对查询长度归一化。默认 0 不过滤；语料可能无对应内容时建议 0.30")
    ap.add_argument("--domains", action="store_true", help="列出全部域（附约束型/讲解型小节数）")
    ap.add_argument("--shape", choices=["约束型", "讲解型"],
                    help="只保留该形态的小节（形态判定见文件头设计要点 5）")
    ap.add_argument("--no-reorder", action="store_true",
                    help="关闭 --brief 的「约束型优先」重排，仍按 BM25 顺序输出")
    ap.add_argument("--root", default=DEFAULT_ROOT, help="语料根目录")
    args = ap.parse_args()

    if not os.path.isdir(args.root):
        die("语料目录不存在: %s" % args.root)
    chunks = load_chunks(args.root)
    bridge = load_bridge(args.root)

    if args.domains:
        cnt = Counter(c["domain"] for c in chunks)
        sh = {}
        for c in chunks:
            sh.setdefault(c["domain"], Counter())[c["shape"]] += 1
        for d, n in sorted(cnt.items(), key=lambda x: -x[1]):
            flag = " (默认排除)" if d in EXCLUDED else ""
            print("%-26s %3d 小节　约束 %3d / 讲解 %3d%s" % (
                d, n, sh[d]["约束型"], sh[d]["讲解型"], flag))
        return
    if not args.query:
        die("需要提供查询词，或用 --domains 列出域")

    if not args.domain:
        before = len(chunks)
        chunks = [c for c in chunks if c["domain"] not in EXCLUDED]
        if before != len(chunks):
            sys.stderr.write("note: 已排除 %s（用 -d 显式指定）\n" % ", ".join(sorted(EXCLUDED)))
    if args.shape:
        before = len(chunks)
        chunks = [c for c in chunks if c["shape"] == args.shape]
        if not chunks:
            die("该范围内没有「%s」小节（可用 --domains 看分布）" % args.shape)
        sys.stderr.write("note: 已按形态过滤 %s，小节 %d -> %d\n" % (
            args.shape, before, len(chunks)))

    idx = Index(chunks, bridge)
    hits = idx.search_ex(args.query, args.domain, args.top, args.min_norm)
    if not hits:
        if args.min_norm:
            print("无结果：候选全部低于置信度门限 %.2f，疑似语料中无对应内容。" % args.min_norm)
        else:
            print("零命中。")
        return
    if args.brief:
        print(build_brief(hits, chunks, args.brief, reorder=not args.no_reorder))
        return
    for rank, (score, i, norm) in enumerate(hits, 1):
        c = chunks[i]
        print("\n[%d] %.2f  置信 %.2f  %s  %s/%s" % (
            rank, score, norm, c["shape"], c["domain"], c["file"]))
        print("    %s" % c["section"])
        if args.full:
            print()
            for line in c["text"].rstrip().split("\n"):
                print("    " + line)


if __name__ == "__main__":
    main()
