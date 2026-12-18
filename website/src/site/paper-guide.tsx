import { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Copy } from 'lucide-react';
import './paper-guide.css';

const examples = [
  { title: '整理文件', prompt: '把这个文件夹里的发票按月份归类。先给我一份新旧路径对照表，日期不明确的单独列出，等我确认后再移动。' },
  { title: '查阅资料', prompt: '查阅苹果官网，比较在售 MacBook Air 和 MacBook Pro 的重量、接口和续航。整理成表格，每一项都附上原文链接。' },
  { title: '修改代码', prompt: '找到这个项目里处理表单提交的代码。修复连续点击导致重复提交的问题，补一条回归测试，再告诉我测试结果。' },
];

/** 每次换场景重新挂载，让上一个场景的复制回执留在原处。 */
function CopyText({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult('已复制');
    } catch {
      setResult('请选中文字手动复制');
    }
  }
  return <button type="button" className="pg-copy inline-flex items-center gap-2" onClick={copy} aria-live="polite">
    {result === '已复制' ? <Check size={16} /> : <Copy size={16} />}{result || label}
  </button>;
}

export function PaperGuide({ onNotes }: { onNotes: () => void }) {
  const [example, setExample] = useState(examples[0]);
  return <div className="paper-wrap paper-guide">
    <section id="features" className="pg-block" aria-labelledby="pg-features-title">
      <h2 id="pg-features-title">试着这样交代任务。</h2>
      <div id="workflow" className="pg-examples grid items-center">
        <div role="group" aria-label="选择使用场景" className="pg-options flex flex-col">
          {examples.map(item => <button
            type="button"
            key={item.title}
            className="group flex items-center justify-between border-b border-border text-(color:--copy) aria-pressed:border-(color:--link) aria-pressed:text-(color:--link) aria-pressed:font-semibold"
            aria-pressed={item === example}
            onClick={() => setExample(item)}
          >
            {item.title}<ArrowRight className="invisible group-aria-pressed:visible" size={20} />
          </button>)}
        </div>
        <div className="pg-sample">
          <blockquote aria-live="polite">{example.prompt}</blockquote>
          <CopyText key={example.title} text={example.prompt} label="复制指令" />
        </div>
      </div>
    </section>
    <div className="pg-block pg-pair grid grid-cols-2" id="architecture">
      <section id="models" aria-labelledby="pg-model-title">
        <h2 id="pg-model-title">接入自己的模型</h2>
        <p>从模型服务商处获取 <strong>API 地址、模型名称和 API 密钥</strong>，在 OpenLumind 桌面应用的模型设置中填写并保存。调用费用按服务商的规则计算。</p>
      </section>
      <section id="privacy" aria-labelledby="pg-privacy-title">
        <h2 id="pg-privacy-title">数据与隐私</h2>
        <p>密钥保存在你的 Mac 上。调用云端模型时，<strong>对话和任务所需的文件内容</strong>可能会发送给服务商。搜索和访问网页也会联网。</p>
        <p>本页的笔记示例只在浏览器内处理，不调用模型。</p>
      </section>
    </div>
    <section id="download" className="pg-block pg-split grid" aria-labelledby="pg-start-title">
      <div>
        <h2 id="pg-start-title">快速上手</h2>
        <button type="button" className="paper-btn" onClick={onNotes}>试试整理笔记 <ArrowRight size={17} /></button>
      </div>
      <div>
        <ol>
          <li>在 Mac 上打开 OpenLumind。应用自带本地网关，无需另外启动服务。</li>
          <li>按<a href="#models">模型接入说明</a>保存配置，选择要使用的模型。</li>
          <li>打开工作文件夹，粘贴一条<a href="#features">示例指令</a>，把文件名和任务换成自己的。</li>
        </ol>
        <details>
          <summary className="flex items-center justify-between gap-2">从源码构建 macOS 应用 <ChevronDown size={18} /></summary>
          <p>如果你已有源码和构建环境，在仓库根目录运行下方命令。它只生成应用包，不会覆盖已安装的版本。</p>
          <div className="pg-command flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <code>bash product/scripts/install_app.sh build</code>
            <CopyText text="bash product/scripts/install_app.sh build" label="复制命令" />
          </div>
          <p>生成的应用位于 <code>product/app/target/release/bundle/macos/OpenLumind.app</code>。</p>
        </details>
      </div>
    </section>
  </div>;
}
