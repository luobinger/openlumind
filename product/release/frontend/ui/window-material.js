/* 原生窗口材质：宿主确认 macOS 主窗口铺了系统材质后，才给根元素挂 data-ol-material="on"，
   由 workspace.css 把外框表面改成半透明；材质明暗跟着应用主题走。
   浏览器预览、额外窗口、Windows/Linux、系统“降低透明度”、宿主报错，一律保持实底外框。 */
(() => {
  const ipc = window.__TAURI_INTERNALS__;
  if (!ipc || typeof ipc.invoke !== 'function') return;
  const root = document.documentElement;
  // 与 material.css 的暗色选择器同口径：data-theme="dark"，或 .dark 且未显式指定亮色。
  const themeOf = () => (root.dataset.theme === 'dark'
    || (root.classList.contains('dark') && root.dataset.theme !== 'light')) ? 'dark' : 'light';
  let sent = '';
  let ticket = 0;
  const sync = (force) => {
    const theme = themeOf();
    if (!force && theme === sent) return;
    sent = theme;
    const mine = ++ticket;
    Promise.resolve()
      .then(() => ipc.invoke('window_material_sync', { theme }))
      .then((state) => {
        if (mine !== ticket) return; // 期间主题又变了，以最后一次回执为准
        if (state && state.material === true && state.reduceTransparency !== true) root.dataset.olMaterial = 'on';
        else delete root.dataset.olMaterial;
      }, () => {
        if (mine === ticket) delete root.dataset.olMaterial;
      });
  };
  new MutationObserver(() => sync(false)).observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  // 系统“降低透明度”可能在运行中切换；窗口重新获得焦点时复核一次。
  window.addEventListener('focus', () => sync(true));
  sync(true);
})();
