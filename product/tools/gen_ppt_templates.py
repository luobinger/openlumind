#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gen_ppt_templates.py — 用 python-pptx 生成原创、授权干净的中文 PPT 模板骨架。

不依赖任何外部账号 / key / 私有库：完全是本地原创资产，可直接进产品或被 fill.py 二次套用。
每套含固定骨架：封面 / 目录 / 章节页 / 内容页 / 数据页 / 结尾，16:9，主题色区分品类。

用法：
  python3 product/tools/gen_ppt_templates.py                       # 全部品类各出一套
  python3 product/tools/gen_ppt_templates.py --out DIR --only 党政党建,年终总结
"""
from __future__ import annotations

import argparse
import os
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn

FONT = "PingFang SC"

# 品类主题：名称, 主色, 辅色, 样例标题, 四个要点, 数据标签, 数据值
THEMES = [
    ("年终总结", "0F2A5C", "D4A017", "2026 年度工作总结",
     ["全年目标完成情况回顾", "关键项目与里程碑", "数据复盘：增长与差距", "明年计划与重点方向"], "年度目标完成率", "108%"),
    ("党政党建", "B22222", "D4AF37", "党建引领 砥砺前行",
     ["学习贯彻重要讲话精神", "党风廉政建设成果", "基层组织建设与队伍建设", "下一步工作部署"], "党员参与率", "96%"),
    ("产品发布", "6C2BD9", "00B8D9", "新品发布 · 重新定义体验",
     ["市场洞察与用户痛点", "核心功能与差异化亮点", "价格与上市节奏", "渠道与推广计划"], "性能提升", "3.2×"),
    ("商务汇报", "1F3A5F", "2E86DE", "季度经营分析汇报",
     ["经营概览与核心指标", "收入结构与成本分析", "重点客户与项目进展", "下季度经营策略"], "季度营收同比", "+24%"),
    ("个人简历", "2C3E50", "16A085", "个人简历 · 求职意向",
     ["个人简介与核心优势", "工作经历与代表成果", "专业技能与证书", "教育背景与自我评价"], "相关经验", "5 年"),
    ("教育幼儿", "2E86C1", "F5B041", "快乐成长 · 儿童启蒙课堂",
     ["课程目标与理念", "教学内容与活动设计", "课堂组织与安全", "家校共育建议"], "课堂参与度", "98%"),
    ("医疗护理", "0089D2", "27AE60", "医疗护理质量提升汇报",
     ["年度护理工作概况", "质量指标与改进措施", "患者安全与满意度", "团队建设与培训计划"], "患者满意度", "99%"),
    ("项目提案", "34495E", "E67E22", "项目提案 · 商业计划",
     ["项目背景与问题定义", "解决方案与产品形态", "市场空间与商业模式", "里程碑与资源需求"], "预计年复合增长", "+35%"),
]


def _rgb(h):
    return h if isinstance(h, RGBColor) else RGBColor.from_string(h)


def _style(run, size, color, bold=False, name=FONT):
    f = run.font
    f.size = Pt(size); f.bold = bold; f.name = name; f.color.rgb = color
    rPr = run._r.get_or_add_rPr()
    ea = rPr.find(qn("a:ea"))
    if ea is None:
        ea = rPr.makeelement(qn("a:ea"), {}); rPr.append(ea)
    ea.set("typeface", name)


def _text(slide, x, y, w, h, lines, size, color, bold=False, align=PP_ALIGN.LEFT,
          spacing=1.0, anchor=MSO_ANCHOR.TOP):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame; tf.word_wrap = True; tf.vertical_anchor = anchor
    for i, ln in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align; p.line_spacing = spacing
        r = p.add_run(); r.text = ln; _style(r, size, color, bold)
    return tb


def _rect(slide, x, y, w, h, color, line=False):
    sp = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    sp.fill.solid(); sp.fill.fore_color.rgb = _rgb(color)
    if not line:
        sp.line.fill.background()
    sp.shadow.inherit = False
    return sp


def _blank(prs): return prs.slides.add_slide(prs.slide_layouts[6])


def build(theme) -> Presentation:
    name, P, A, title, points, stat_label, stat_val = theme
    prs = Presentation()
    prs.slide_width = Inches(13.333); prs.slide_height = Inches(7.5)
    pr = _rgb(P); ac = _rgb(A); white = RGBColor(0xFF, 0xFF, 0xFF)
    dark = RGBColor(0x22, 0x22, 0x22); gray = RGBColor(0x6B, 0x72, 0x80)
    light = RGBColor(0xF3, 0xF4, 0xF6)

    # 1 封面
    s = _blank(prs)
    _rect(s, 0, 0, 13.333, 0.16, A)
    _rect(s, 0.9, 2.05, 1.0, 0.12, A)
    _text(s, 0.85, 2.5, 11.4, 1.7, [title], 46, pr, True, spacing=1.05)
    _text(s, 0.92, 4.35, 10.5, 0.6, ["汇报人：您的姓名    日期：2026.XX.XX"], 18, gray)
    _rect(s, 0, 6.05, 13.333, 1.45, P)
    _text(s, 0.95, 6.55, 11, 0.6, [f"{name} · 原创模板"], 18, RGBColor(0xDD, 0xE6, 0xF2))

    # 2 目录
    s = _blank(prs)
    _text(s, 0.9, 0.8, 6, 0.8, ["目录  CONTENTS"], 30, pr, True)
    _rect(s, 0.95, 1.7, 1.2, 0.1, A)
    for i, pt in enumerate(points):
        y = 2.3 + i * 1.0
        _rect(s, 1.0, y + 0.08, 0.62, 0.62, P)
        _text(s, 1.0, y + 0.12, 0.62, 0.55, [f"0{i+1}"], 16, white, True, PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
        _text(s, 1.9, y + 0.12, 9.5, 0.6, [pt], 22, dark, False, anchor=MSO_ANCHOR.MIDDLE)

    # 3 章节页
    s = _blank(prs)
    _rect(s, 0, 0, 13.333, 7.5, P)
    _text(s, 0.9, 2.1, 4, 2.4, ["01"], 130, _rgb("25386B") if name != "党政党建" else _rgb("8B1A1A"), True)
    _text(s, 1.05, 4.0, 11, 1.0, ["第一部分 · " + points[0]], 34, white, True)
    _rect(s, 1.1, 3.8, 1.4, 0.1, A)

    # 4 内容页
    s = _blank(prs)
    _text(s, 0.9, 0.7, 9, 0.8, [points[1]], 30, pr, True)
    _rect(s, 0.95, 1.55, 1.2, 0.1, A)
    for i, pt in enumerate(points):
        y = 2.15 + i * 0.95
        _rect(s, 1.0, y + 0.12, 0.22, 0.22, A)
        _text(s, 1.45, y, 6.0, 0.7, [pt], 20, dark, anchor=MSO_ANCHOR.MIDDLE)
    _rect(s, 8.2, 1.9, 4.4, 4.4, light)
    _text(s, 8.2, 3.85, 4.4, 0.6, ["图 / 表 占位区"], 16, gray, False, PP_ALIGN.CENTER)

    # 5 数据页
    s = _blank(prs)
    _text(s, 0.9, 0.7, 9, 0.8, [points[2]], 30, pr, True)
    _rect(s, 0.95, 1.55, 1.2, 0.1, A)
    _rect(s, 0.95, 2.3, 5.3, 3.6, P)
    _text(s, 0.95, 3.15, 5.3, 0.7, [stat_label], 20, RGBColor(0xDD, 0xE6, 0xF2), False, PP_ALIGN.CENTER)
    _text(s, 0.95, 3.85, 5.3, 1.3, [stat_val], 66, white, True, PP_ALIGN.CENTER)
    for i, pt in enumerate([points[2], points[3]]):
        _text(s, 6.9, 2.5 + i * 1.7, 5.6, 1.4, ["• " + pt], 20, dark)

    # 6 结尾
    s = _blank(prs)
    _rect(s, 0, 0, 13.333, 7.5, P)
    _rect(s, 5.55, 2.55, 2.2, 0.1, A)
    _text(s, 0, 2.8, 13.333, 1.2, ["谢谢观看"], 52, white, True, PP_ALIGN.CENTER)
    _text(s, 0, 4.15, 13.333, 0.6, [f"{name} 原创模板  ·  THANKS FOR WATCHING"], 18,
          RGBColor(0xDD, 0xE6, 0xF2), False, PP_ALIGN.CENTER)
    return prs


def main(argv=None):
    ap = argparse.ArgumentParser(description="生成原创分类 PPT 模板")
    ap.add_argument("--out", default="product/reference/office-templates/_generated")
    ap.add_argument("--only", default="")
    args = ap.parse_args(argv)
    only = set(x.strip() for x in args.only.split(",") if x.strip())
    made = []
    for t in THEMES:
        if only and t[0] not in only:
            continue
        prs = build(t)
        d = os.path.join(args.out, t[0])
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, f"{t[0]}模板_原创.pptx")
        prs.save(path)
        made.append((path, len(prs.slides._sldIdLst)))
        print(f"[gen] {path}  ({len(prs.slides._sldIdLst)} 页)")
    print(f"[done] 共生成 {len(made)} 套 @ {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
