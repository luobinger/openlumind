/* 只改变两种布局继承的阅读变量，不改历史、流式片段或输入框草稿。 */
(() => {
  'use strict';
  const root = document.documentElement;
  const storageKey = 'openlumind.reading.v1';
  const fields = {
    font: ['正文字体', ['系统黑体', '宋体', '楷体']],
    size: ['字号', [14, 15, 16, 17, 18, 19, 20], ' px'],
    density: ['阅读密度', ['紧凑', '标准', '舒适', '自定义']],
    width: ['阅读宽度', [34, 38, 42, 48, 56], ' 字'],
    leading: ['行距', [1.5, 1.6, 1.7, 1.8, 1.9, 2], ' 倍'],
    gap: ['段间距', [8, 10, 12, 14, 16, 18, 20, 24], ' px'],
    palette: ['主标题 / 小标题', ['暖橘 / 青绿', '青绿 / 暖橘', '单色']],
    code: ['代码主题', ['跟随界面', '瓷白', '石墨']],
  };
  const defaults = { font: '系统黑体', size: 16, width: 42, leading: 1.8, gap: 14, palette: '暖橘 / 青绿', code: '跟随界面' };
  const densities = { '紧凑': [1.6, 10], '标准': [1.8, 14], '舒适': [2, 18] };
  const state = { ...defaults };

  // 旧选项或损坏的存储只回退对应字段，避免把未经验证的值写进 CSS。
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    for (const key of Object.keys(defaults)) {
      if (fields[key][1].includes(saved?.[key])) state[key] = saved[key];
    }
  } catch { /* 禁用存储时仍可在当前窗口调节。 */ }

  /** 将已验证的选项应用到两种模式；配色用属性切换以响应原生明暗主题。 */
  function applyReadingStyle() {
    for (const [key, unit] of Object.entries({ size: 'px', leading: '', gap: 'px', width: 'em' })) {
      root.style.setProperty(`--ol-${key}`, state[key] + unit);
    }
    root.dataset.olFont = state.font;
    root.dataset.olPalette = state.palette;
    root.dataset.olCode = state.code;
  }
  applyReadingStyle();


  const entry = document.createElement('button');
  entry.type = 'button';
  entry.className = 'assistant__action ol-reading-button';
  entry.textContent = 'Aa';
  entry.title = '阅读设置';
  entry.setAttribute('aria-label', entry.title);
  entry.setAttribute('aria-haspopup', 'dialog');
  entry.setAttribute('aria-controls', 'ol-reading');

  /** 桌面组件异步挂载，模式切换可能重建工具栏；不要对每个回复片段重新扫描页面。 */
  function mountReadingButton() {
    if (entry.isConnected) return;
    document.querySelector('.panel.assistant > .panel__head--assistant .assistant__actions')?.prepend(entry);
  }
  const observer = new MutationObserver(mountReadingButton);
  observer.observe(document.body, { childList: true, subtree: true });
  mountReadingButton();

  /** 按需创建，关闭即销毁，避免其他统计消息数的功能把预览当作会话记录。 */
  function openPreferences() {
    const dialog = document.createElement('dialog');
    dialog.id = 'ol-reading';
    dialog.setAttribute('aria-labelledby', 'ol-reading-title');
    dialog.innerHTML = `
      <header><h2 id="ol-reading-title">阅读设置</h2><span>IDE 和 Agent 共用</span></header>
      <div class="ol-reading-layout">
        <div class="ol-reading-fields"></div>
        <section class="ol-reading-preview" aria-label="排版示例">
          <div class="ol-reading-label">实时预览 · 示例</div>
          <div class="msg assistant"><div class="msg__body"><div class="agent-seg">
            <h1>泵站流量复测</h1>
            <p>出口压力相同时，第二次流量降低了 <mark>6.7%</mark>，两次油温相差 <strong>8 °C</strong>。</p>
            <h2>如何排除温度影响</h2>
            <p>先核对转速，再把油温稳定在同一范围内。</p>
            <p>记录两次测量值并计算差值。</p>
            <pre><code>ΔQ = Q₂ − Q₁</code></pre>
          </div></div></div>
        </section>
      </div>
      <footer><button type="button">恢复默认</button><span role="status"></span><button type="button">完成</button></footer>`;
    const controls = {};
    const status = dialog.querySelector('[role="status"]');
    const container = dialog.querySelector('.ol-reading-fields');
    for (const [key, [label, values, suffix = '']] of Object.entries(fields)) {
      const row = document.createElement('label');
      row.textContent = label;
      const control = document.createElement('select');
      control.name = key;
      for (const value of values) {
        const option = new Option(value + suffix, value);
        option.disabled = value === '自定义';
        control.add(option);
      }
      control.addEventListener('change', () => {
        if (key === 'density') [state.leading, state.gap] = densities[control.value];
        else state[key] = values[control.selectedIndex];
        update();
      });
      row.append(control);
      controls[key] = control;
      container.append(row);
    }

    /** 密度是行距和段距的组合；手动调整后不能还显示之前的预设。 */
    function refreshControls() {
      for (const key of Object.keys(state)) controls[key].value = state[key];
      controls.density.value = Object.keys(densities).find(name => {
        const [leading, gap] = densities[name];
        return state.leading === leading && state.gap === gap;
      }) || '自定义';
    }

    /** 浏览器禁用存储时仍保留即时预览，并明确提示只在本次生效。 */
    function update() {
      refreshControls();
      applyReadingStyle();
      try {
        localStorage.setItem(storageKey, JSON.stringify(state));
        status.textContent = '已保存到本机';
      } catch {
        status.textContent = '无法保存，仅本次生效';
      }
    }
    refreshControls();
    dialog.querySelector('footer button').onclick = () => {
      Object.assign(state, defaults);
      update();
    };
    dialog.querySelector('footer button:last-child').onclick = () => dialog.close();
    // Esc 交给原生 dialog，阻止同时触发底层聊天或编辑器的快捷操作。
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('close', () => {
      dialog.remove();
      entry.focus({ preventScroll: true });
    });
    document.body.append(dialog);
    dialog.showModal();
  }
  entry.addEventListener('click', openPreferences);
})();
