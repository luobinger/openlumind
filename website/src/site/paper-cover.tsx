import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, ListChecks, Menu, Paperclip, X } from 'lucide-react';
import './paper-cover.css';

const links = [
  ['#features', '产品功能'],
  ['#models', '模型接入'],
  ['#privacy', '数据与隐私'],
];

/** 窄屏用同一组链接，关闭菜单后把键盘焦点交还给入口。 */
export function PaperHeader() {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const collapse = () => setExpanded(false);

  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !header.current?.contains(event.target)) setExpanded(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [expanded]);

  return (
    <header className="paper-wrap cover-header relative flex items-center justify-between gap-6" ref={header}
      onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          collapse();
          toggle.current?.focus();
        }
      }}>
      <a className="paper-word" href="#top" onClick={collapse}>
        <img src="/mark.svg" alt="" />OpenLumind
      </a>
      <button className="cover-toggle" ref={toggle} aria-expanded={expanded}
        aria-controls="cover-nav" aria-label={expanded ? '关闭菜单' : '打开菜单'}
        onClick={() => setExpanded(open => !open)}>
        {expanded ? <X /> : <Menu />}
      </button>
      <nav id="cover-nav" className="flex items-center gap-4" aria-label="产品介绍">
        {links.map(([href, label]) => <a href={href} key={href} onClick={collapse}>{label}</a>)}
      </nav>
      <a className="paper-btn cover-start" href="#download" onClick={collapse}>
        快速上手 <ArrowUpRight aria-hidden size={17} />
      </a>
    </header>
  );
}

/** 两个入口打开同一份可编辑笔记，浏览器按系统主题只取一张图。 */
export function PaperHero({ onNotes }: { onNotes: () => void }) {
  return (
    <div className="paper-wrap">
      <section className="paper-cover grid grid-cols-[48%_52%] items-center" aria-labelledby="cover-title">
        <div>
          <h1 id="cover-title">把手头的事，<br />交给桌面 AI。</h1>
          <p>OpenLumind 是你的 Mac 工作助手。接入你常用的模型，让它翻阅资料、整理文件，把会议笔记写成一份能照着做的清单。</p>
          <div className="cover-actions flex flex-wrap items-center gap-4">
            <button className="paper-btn primary" onClick={onNotes} aria-haspopup="dialog">
              试试整理笔记 <ArrowRight size={18} aria-hidden />
            </button>
            <a href="#models">如何接入模型？</a>
          </div>
        </div>
        <picture className="w-full">
          <source media="(prefers-color-scheme: dark)" srcSet="/flight-dark.jpg" />
          <img className="block h-auto w-full" src="/flight.jpg" alt="文稿纸折成的翡翠色翠鸟正在展翅" width={1500} height={1320} fetchPriority="high" />
        </picture>
      </section>
      <div className="cover-sample flex items-center justify-between gap-6" id="workbench">
        <span className="flex items-center gap-3"><Paperclip size={19} aria-hidden />会议笔记.txt</span>
        <p>“帮我列出这次会上，还有哪些事要做。”</p>
        <button className="paper-btn" onClick={onNotes} aria-haspopup="dialog">
          <ListChecks size={17} aria-hidden />打开示例
        </button>
      </div>
    </div>
  );
}
