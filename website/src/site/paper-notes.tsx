import { useState, type RefObject } from 'react';
import { Copy, Download, RotateCcw, X } from 'lucide-react';
import './paper-notes.css';

const sample = `秋季发布会，场地已经确认。
待办：小陆周三前定稿邀请函
待办：阿禾整理嘉宾名单
下次碰面再聊海报。
待办：周五下午一起走台`;

/** 同一份纯文本用于复制和下载，导出时不夹带原笔记。 */
function downloadList(text: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  link.download = '会议待办.txt';
  link.click();
  // 等浏览器接手下载后再释放 URL，避免抢先撤销导致文件为空。
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** 父页面负责 showModal，关闭窗口不会销毁本次编辑。 */
export function Notes({ dialogRef }: { dialogRef: RefObject<HTMLDialogElement | null> }) {
  const [notes, setNotes] = useState(sample);
  const [message, setMessage] = useState('');
  const tasks = notes.split('\n').map(line => /^\s*待办[:：](.*)$/.exec(line)?.[1].trim()).filter(Boolean);
  const text = tasks.map(task => `- [ ] ${task}`).join('\n');

  async function copyList() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('已复制清单');
    } catch {
      setMessage('无法访问剪贴板，请下载清单。');
    }
  }

  return (
    <dialog ref={dialogRef} className="paper-notes" aria-labelledby="notes-title" aria-describedby="notes-tip"
      onClose={() => setMessage('')} onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="notes-sheet flex flex-col">
        <div className="notes-intro relative shrink-0">
          <h2 id="notes-title" tabIndex={-1}>从会议笔记到待办清单</h2>
          <p id="notes-tip">试着加一行以「待办：」开头的文字。网页仅在浏览器内按标记提取，不调用模型。</p>
          <button className="notes-close absolute grid size-11 place-items-center rounded-full" onClick={() => dialogRef.current?.close()} aria-label="关闭示例"><X size={20} /></button>
        </div>
        <div className="notes-body overflow-auto overscroll-contain">
          <div className="notes-line flex items-center justify-between gap-2 font-semibold">
            <label htmlFor="notes-input">会议笔记</label>
            <button className="flex min-h-11 items-center gap-1.5 font-medium" onClick={() => { setNotes(sample); setMessage(''); }} disabled={notes === sample}>
              <RotateCcw size={15} />恢复示例
            </button>
          </div>
          <textarea className="mb-5 block w-full resize-y px-4 py-3" id="notes-input" value={notes} spellCheck={false} autoComplete="off" rows={5}
            onChange={event => { setNotes(event.target.value); setMessage(''); }}
            placeholder="待办：周一发送会议纪要" />
          <div className="notes-line flex items-center justify-between gap-2 font-semibold" aria-live="polite">待办清单 · {tasks.length} 项</div>
          {tasks.length ? (
            <ul>{tasks.map((task, index) => <li className="mt-2.5 flex gap-3" key={index}>{task}</li>)}</ul>
          ) : (
            <p className="notes-empty">还没有待办。输入「待办：周一发送会议纪要」试试。</p>
          )}
        </div>
        <div className="notes-actions flex shrink-0 items-center justify-between gap-2">
          <p role="status">{message}</p>
          <div className="notes-tools flex items-center gap-2">
            <button className="paper-btn" disabled={!text} onClick={() => downloadList(text)}><Download size={16} />下载清单</button>
            <button className="paper-btn primary" disabled={!text} onClick={copyList}><Copy size={16} />复制清单</button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
