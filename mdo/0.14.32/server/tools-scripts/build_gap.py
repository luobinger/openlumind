import json,re,difflib,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
OL=Path('product/server/prompts')
# load OL paragraphs
ol={}
for p in OL.glob('*.txt'):
    ol[p.name]=[x.strip() for x in p.read_text(encoding='utf-8',errors='replace').split('\n\n') if len(x.strip())>60]
flat=[(f,i,x) for f,v in ol.items() for i,x in enumerate(v)]
def best(par):
    r=0; hit=None
    for f,i,x in flat:
        if x[:30]!=par[:30]: continue
        q=difflib.SequenceMatcher(None,x[:4000],par[:4000]).ratio()
        if q>r: r=q; hit=(f,i)
    return r,hit
TARGET={
 '指令层级':'system_invariants.txt',
 '两条下限':'system_invariants.txt + new prompt_boundaries',
 '身份':'agent_core.txt (Identity)',
 '系统标签':'truth_core.txt + system_invariants',
 'Doing the task':'agent_core.txt (split: execution / tool_batching / research_core)',
 'Reasoning discipline':'reasoning.txt',
 'Delivering work':'agent_core.txt + new delivery_contract',
 'Corrections':'new corrections.txt',
 'Committing changes with git':'git_guide.txt',
 'Creating pull requests':'git_guide.txt + new pr_guide',
 'Other common operations':'git_guide.txt',
 'Other git rules':'git_guide.txt',
 'Truthfulness and evidence discipline':'truth_core.txt',
 'Professional answer synthesis':'answer_professional.txt',
 'Temperament':'new temperament.txt',
 'Humor':'new humor.txt',
 'Praise and verdicts':'no_flattery.txt',
 'How a reply reads':'voice.txt',
 'Lateral craft':'rule_leverage.txt + new lateral_craft',
 'Attribution for commits and pull requests':'new attribution.txt (OL branding, not MDO)',
 'No flattery':'no_flattery.txt',
 'What makes an answer good':'chat.txt',
 'When to look something up':'truth_sources.txt / research_core',
 'Chat is read-only':'chat.txt',
 'Sources and time fields':'truth_sources.txt',
 'How to sound like a person':'voice.txt',
 'Method':'plan.txt',
 'The plan should cover':'plan.txt',
 'Output':'plan.txt',
}
out=[]
out.append('# 服务端装配提示词 vs OL 覆盖矩阵\n')
out.append('来源：`mdo/0.14.32/server/prompts/<mode>/full.md`（2026-12-12 抓取，详见 `../audit/ANTI-DISTILLATION-AUDIT.md`）。\n')
out.append('判定口径：把服务端每个段落与 OL `product/server/prompts/*.txt` 的全部段落做相似度匹配；`<0.78` 视为 OL 未覆盖。该阈值是检索辅助，最终以人工语义判断为准。\n')
for mode in ['agent','chat','plan']:
    full=(ROOT/'prompts'/mode/'full.md').read_text(encoding='utf-8')
    # sections from files
    secs=[]
    for p in sorted((ROOT/'prompts'/mode).glob('[0-9][0-9]-*.md')):
        t=p.read_text(encoding='utf-8')
        title=t.splitlines()[0].lstrip('# ').strip()
        body='\n'.join(t.splitlines()[1:]).strip()
        paras=[x.strip() for x in re.split(r'\n\s*\n',body) if len(x.strip())>80]
        scores=[best(x) for x in paras]
        matched=sum(1 for r,h in scores if r>=0.78)
        out.append(f'\n## {mode} · {title}\n')
        out.append(f'- 文件：`prompts/{mode}/{p.name}` · {len(body)} 字符 · 段落 {len(paras)} · 已覆盖 {matched}/{len(paras)}')
        # target lookup by keyword
        target='待定'
        for k,v in TARGET.items():
            if k.lower() in title.lower(): target=v; break
        out.append(f'- OL 落点：{target}')
        if paras:
            avg=sum(r for r,h in scores)/len(scores)
            out.append(f'- 最高匹配：{max(scores,key=lambda x:x[0])[0]:.2f} · 平均：{avg:.2f}')
    out.append(f'\n### {mode} 未覆盖段落明细\n')
    for p in sorted((ROOT/'prompts'/mode).glob('[0-9][0-9]-*.md')):
        t=p.read_text(encoding='utf-8'); title=t.splitlines()[0].lstrip('# ').strip()
        body='\n'.join(t.splitlines()[1:]).strip()
        paras=[x.strip() for x in re.split(r'\n\s*\n',body) if len(x.strip())>80]
        lows=[]
        for x in paras:
            r,h=best(x)
            if r<0.78: lows.append((r,h,x))
        if lows:
            out.append(f'\n#### {title}')
            for r,h,x in lows:
                hs=f'`{h[0]}`' if h else '无'
                out.append(f'- [{r:.2f} vs {hs}] {x}')
(ROOT/'alignment'/'SERVER-PROMPT-GAP.md').write_text('\n'.join(out)+'\n',encoding='utf-8')
print('wrote',ROOT/'alignment'/'SERVER-PROMPT-GAP.md', len('\n'.join(out)))
