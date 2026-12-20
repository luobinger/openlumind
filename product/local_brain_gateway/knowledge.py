#!/usr/bin/env python3
"""BM25 knowledge index + auto-injection block, faithful to server/src/knowledge.rs
and prompts.rs::auto_knowledge_block_for_semantic_task."""
import os, re, math, pathlib, collections, json
_ZH = []
try:
    _ZH = json.loads((pathlib.Path(__file__).parent / "zh_terms.json").read_text(encoding="utf-8"))
except Exception:
    _ZH = []
def expand_query(q):
    """Append English expansions for CJK terms contained in q (port of expand_query_for)."""
    extra = []
    for cn, en in _ZH:
        if cn and cn in q and en:
            extra.append(en)
    return (q + (" " + " ".join(extra) if extra else ""))

MAX_QUERY_CHARS = 1200
MAX_HITS = 2
DOMAIN_MAX_HITS = 4
MIN_SCORE = 3.0

# 自动注入（block_for 未指定 domain 时）要排除的「非通用工程参考」语料：
# 设计规范有专属设计通道；产品手册与 office-* 是模板/文档目录；
# penetration-testing / reverse-engineering 偏攻击视角，只在 knowledge_search 显式指定 domain
# 时返回，避免每个通用编码回合误召回无关或攻击视角片段。
GENERAL_EXCLUDE = frozenset({
    "openlumind-design",
    "openlumind",
    "manual",
    "office-excel",
    "office-ppt",
    "office-word",
    "penetration-testing",
    "reverse-engineering",
})


def design_domain(root) -> str:
    base = pathlib.Path(root)
    if base.is_dir():
        for child in sorted(base.iterdir()):
            if child.is_dir() and (child / "enterprise-standard.md").is_file():
                return child.name
    return "openlumind-design"


def manual_domain(root) -> str:
    base = pathlib.Path(root)
    if base.is_dir():
        for child in sorted(base.iterdir()):
            if child.is_dir() and (child / "agent-modes.zh.md").is_file():
                return child.name
    return "openlumind"


def _is_excluded(dom: str, exclude) -> bool:
    """exclude 既接受单个域名字符串（旧调用），也接受集合（GENERAL_EXCLUDE）。"""
    if not exclude:
        return False
    if isinstance(exclude, str):
        return dom == exclude
    return dom in exclude

def _chunks(md: str):
    parts = re.split(r'(?m)^##\s+', md)
    out = []
    head = parts[0]
    m = re.search(r'(?m)^#\s+(.+)', head)
    title = m.group(1).strip() if m else "Overview"
    if head.strip():
        out.append((title, head.strip()))
    for seg in parts[1:]:
        lines = seg.split('\n', 1)
        sec = lines[0].strip()
        body = lines[1].strip() if len(lines) > 1 else ''
        out.append((sec, body))
    return out

def tokenize(s: str):
    s = s.lower()
    toks = re.findall(r'[a-z0-9_]+', s)
    for run in re.findall(r'[\u4e00-\u9fff]+', s):
        toks += [run[i:i+2] for i in range(len(run)-1)]  # CJK bigrams
    return toks

class KnowledgeIndex:
    def __init__(self, root):
        self.docs = []   # (domain, topic, section, text)
        root = pathlib.Path(root)
        for f in sorted(root.rglob('*.md')):
            rel = f.relative_to(root)
            dom = rel.parts[0]; topic = f.stem
            try: md = f.read_text(encoding='utf-8', errors='ignore')
            except Exception: continue
            for sec, body in _chunks(md):
                if body.strip():
                    self.docs.append((dom, topic, sec, body))
        self.domains = sorted({d[0] for d in self.docs})
        self.design_dom = design_domain(root)
        self.manual_dom = manual_domain(root)
        self.auto_exclude = GENERAL_EXCLUDE | {self.design_dom, self.manual_dom}
        self.toks = [tokenize(d[3]) for d in self.docs]
        self.N = len(self.docs) or 1
        self.avg = (sum(len(t) for t in self.toks) / self.N) if self.N else 0
        self.inv = {}
        for i, t in enumerate(self.toks):
            tc = collections.Counter(t); L = len(t)
            for w, f in tc.items():
                self.inv.setdefault(w, []).append((i, f, L))
        self.K1, self.b = 1.5, 0.75

    def search(self, query, domain=None, top_k=MAX_HITS, exclude=None):
        qt = tokenize(expand_query(query)); scores = collections.defaultdict(float)
        N = self.N
        for w in qt:
            post = self.inv.get(w)
            if not post: continue
            dfi = len(post); idf = math.log(1 + (N - dfi + 0.5) / (dfi + 0.5))
            for i, f, L in post:
                d = self.docs[i]
                if domain and d[0] != domain: continue
                if _is_excluded(d[0], exclude): continue
                scores[i] += idf * (f * (self.K1 + 1)) / (f + self.K1 * (1 - self.b + self.b * L / self.avg))
        hits = sorted(scores.items(), key=lambda x: -x[1])[:top_k]
        return [{"domain": self.docs[i][0], "topic": self.docs[i][1],
                 "section": self.docs[i][2], "text": self.docs[i][3], "score": round(s, 3)} for i, s in hits]

    def block_for(self, mode, user_request, domain=None):
        """Returns injection block or None. Mirrors auto_knowledge_block_for_semantic_task."""
        if mode not in ("agent", "plan", "reviewer"): return None
        req = (user_request or "").strip()
        if not req: return None
        req = req[:MAX_QUERY_CHARS]
        max_hits = DOMAIN_MAX_HITS if domain else MAX_HITS
        if domain:
            hits = self.search(req, domain=domain, top_k=max_hits)
        else:
            hits = self.search(req, domain=None, top_k=max_hits, exclude=self.auto_exclude)
        hits = [h for h in hits if h["score"] >= MIN_SCORE][:max_hits]
        if not hits: return None
        sections = []
        for i, h in enumerate(hits, 1):
            sections.append("【%d｜%s/%s · %s｜相关度 %.3f】\n%s" %
                            (i, h["domain"], h["topic"], h["section"], h["score"], h["text"]))
        header = ("--- 平台知识库·与真实用户请求相关的工程参考（自动检索，最多 %d 段）---\n"
                  "这些内容用于提醒常见工程约束，不替代当前项目源码、项目约定和真实构建/测试结果；"
                  "发生冲突时以后者为准。未标适用版本或更新时间的片段不能证明当前 API 或社区现状。\n\n" % max_hits)
        return header + "\n\n———\n\n".join(sections)

_CACHE = {}
def get(root):
    root = str(pathlib.Path(root).resolve())
    if root not in _CACHE:
        _CACHE[root] = KnowledgeIndex(root)
    return _CACHE[root]
