import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowUp, Play } from 'lucide-react';
import { PaperHeader, PaperHero } from './site/paper-cover';
import { PaperGuide } from './site/paper-guide';
import { Notes } from './site/paper-notes';

const Film = lazy(() => import('./promo/ClientPromoFilm').then(m => ({ default: m.ClientPromoFilm })));

/** 两个入口共用同一份笔记，关闭对话框后重新打开仍能继续编辑。 */
export default function App() {
  const notes = useRef<HTMLDialogElement>(null);
  const [film, setFilm] = useState(() => new URLSearchParams(location.search).get('film') === '1');
  const openNotes = () => notes.current?.showModal();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (film || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (notes.current?.open) notes.current.close();
      else openNotes();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [film]);

  return (
    <>
      <div className="paper-site" id="top">
        <a className="sr-only focus:not-sr-only" href="#main">跳到主要内容</a>
        <PaperHeader />
        <main id="main">
          <PaperHero onNotes={openNotes} />
          <PaperGuide onNotes={openNotes} />
        </main>
        <footer className="paper-wrap paper-end">
          <a className="paper-word" href="#top"><img alt="" src="/mark.svg" />OpenLumind</a>
          <nav aria-label="更多资料">
            <button onClick={() => setFilm(true)}><Play size={16} />产品短片</button>
            <a href="#features">产品说明</a>
            <a href="#privacy">数据与隐私</a>
            <a href="#download">快速上手</a>
            <a href="#top">返回顶部 <ArrowUp size={16} /></a>
          </nav>
        </footer>
        <Notes dialogRef={notes} />
      </div>
      {film && <Suspense fallback={<p role="status">正在加载短片…</p>}>
        <Film open={film} onClose={() => setFilm(false)} />
      </Suspense>}
    </>
  );
}
