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
    palette: ['正文配色', ['分层阅读', '单色', '暖橘 / 青绿', '青绿 / 暖橘']],
    code: ['代码主题', ['跟随界面', '瓷白', '石墨']],
  };
  const defaults = { font: '系统黑体', size: 16, width: 42, leading: 1.7, gap: 12, palette: '分层阅读', code: '跟随界面' };
  const densities = { '紧凑': [1.6, 10], '标准': [1.7, 12], '舒适': [2, 18] };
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
    watchReading();
  }
  // 不拆分文本节点：历史搜索、复制和增量渲染都依赖原来的节点边界。
  // 只接受独立的中文序数引导句和带全角冒号的短标签，排除链接、工具及代码。
  const prose = ':is(.chat, .ol-reading-preview) .msg.assistant .msg__body';
  const sections = `:is(${prose}, ${prose} > .agent-seg, ${prose} > .agent-card-group > .agent-seg)`;
  const candidates = `${sections} > p, ${sections} > :is(ul, ol) > li`;
  const labels = globalThis.Highlight && CSS.highlights ? new Highlight() : null;
  const ranges = new WeakMap();
  const guide = /^第[一二三四五六七八九十0-9]{1,3}(层|步|点|项|部分)是[\p{Script=Han}A-Za-z0-9 ]{2,16}[。：]$/u;
  const label = /^\s*([\p{Script=Han}]{2,8}：)(?=\s*\S)/u;
  const pending = new Set();
  let scheduled = false;

  function updateGuide(block) {
    const previous = ranges.get(block);
    if (previous) {
      labels.delete(previous);
      ranges.delete(block);
    }
    const readable = block.isConnected && block.matches(candidates) && !block.closest('[contenteditable="true"], .agent-tool-step, .think-card');
    if (block.tagName === 'P') {
      const text = readable && !block.childElementCount && block.textContent.length < 36 ? block.textContent.trim() : '';
      block.toggleAttribute('data-ol-guide', guide.test(text));
      return;
    }
    if (!readable || !labels) return;
    const first = block.firstElementChild;
    const node = first?.tagName === 'P' && (block.firstChild === first || !block.firstChild.textContent.trim()) ? first.firstChild : block.firstChild;
    if (node?.nodeType !== Node.TEXT_NODE) return;
    const match = label.exec(node.data.slice(0, 32));
    if (!match) return;
    const range = new StaticRange({ startContainer: node, startOffset: match[0].length - match[1].length,
      endContainer: node, endOffset: match[0].length });
    ranges.set(block, range);
    labels.add(range);
  }

  // 只合并本批变化的段落。删除的列表也要撤销高亮，避免范围持有整段已关闭的历史会话。
  function collect(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches('li, p')) pending.add(node);
    if (node.childElementCount) node.querySelectorAll('li, p').forEach(el => pending.add(el));
  }
  const decoration = new MutationObserver(records => {
    for (const record of records) {
      const parent = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
      const block = parent?.closest('li, p');
      if (block) pending.add(block.closest('li') || block);
      record.removedNodes.forEach(collect);
      if (!parent?.closest('pre, .agent-tool-step, .think-card, .monaco-editor, .xterm')) record.addedNodes.forEach(collect);
    }
    if (scheduled || !pending.size) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      pending.forEach(updateGuide);
      pending.clear();
    });
  });
  let layered = false;
  function watchReading() {
    const enabled = state.palette === '分层阅读';
    if (enabled === layered) return;
    layered = enabled;
    if (!enabled) {
      decoration.disconnect();
      pending.clear();
      labels?.clear();
      CSS.highlights?.delete('ol-reading-label');
      document.querySelectorAll('[data-ol-guide]').forEach(el => el.removeAttribute('data-ol-guide'));
      return;
    }
    if (labels) CSS.highlights.set('ol-reading-label', labels);
    document.querySelectorAll(candidates).forEach(updateGuide);
    decoration.observe(document.body, { childList: true, characterData: true, subtree: true });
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

  // 两种工作区会搬移同一个菜单。更新原节点，避免重复绑定或丢失焦点。
  const quick = document.createElement('div');
  quick.className = 'ol-quick';
  quick.innerHTML = `
    <div role="group" aria-label="界面主题">外观<span>
      <button type="button" data-ol-mode="system" title="跟随系统">系统</button>
      <button type="button" data-ol-mode="light">浅色</button>
      <button type="button" data-ol-mode="dark">深色</button>
    </span></div>
    <div role="group" aria-label="对话字号">对话字号<span>
      <button type="button" aria-label="减小对话字号" data-step="-1">−</button>
      <output></output>
      <button type="button" aria-label="增大对话字号" data-step="1">+</button>
    </span></div>
    <button type="button" aria-haspopup="dialog" class="ol-quick-open">阅读设置<span></span></button>
    <div role="status"></div>`;
  const quickStatus = quick.querySelector('[role="status"]');
  const appearance = document.createElement('button');
  appearance.type = 'button';
  appearance.className = 'ol-appearance-reading';
  appearance.setAttribute('aria-haspopup', 'dialog');
  appearance.addEventListener('click', openPreferences);
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const followKey = 'openlumind.followSystem';
  // 与正式版 ui-font 共用主题键。跟随系统时仍写入已解析的主题，供下次启动首帧读取。
  const themeKey = 'michael-ide.ui-theme';
  let follow = false;
  try { follow = localStorage.getItem(followKey) === '1'; } catch { /* 仅在当前窗口生效。 */ }

  function refreshQuick() {
    const mode = follow ? 'system' : root.dataset.theme;
    for (const button of quick.querySelectorAll('[data-ol-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.olMode === mode));
    }
    quick.querySelector('output').textContent = `${state.size} px`;
    for (const button of quick.querySelectorAll('[data-step]')) {
      button.disabled = !fields.size[1].includes(state.size + Number(button.dataset.step));
    }
    quick.querySelector('.ol-quick-open span').textContent = state.font;
    appearance.textContent = `阅读设置 · ${state.font} · ${state.size} px`;
  }

  function saveReading() {
    applyReadingStyle();
    refreshQuick();
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      quickStatus.textContent = '';
      return '已保存到本机';
    } catch {
      return quickStatus.textContent = '无法保存，仅本次生效';
    }
  }

  function chooseTheme(mode) {
    if (root.dataset.game === 'on') return;
    follow = mode === 'system';
    const theme = follow ? (scheme.matches ? 'dark' : 'light') : mode;
    // 外观页面已挂载时走原控件，以便同步编辑器及主题预览选中态。
    const card = document.querySelector(`.appearance-theme-card--${theme}`);
    if (card && root.dataset.theme !== theme) card.click();
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
    try {
      localStorage.setItem(themeKey, theme);
      localStorage.setItem(followKey, follow ? '1' : '0');
      quickStatus.textContent = '';
    } catch {
      quickStatus.textContent = '无法保存，仅本次生效';
    }
    refreshQuick();
  }
  scheme.addEventListener('change', () => { if (follow) chooseTheme('system'); });
  // 从原生外观卡片显式指定主题，即使与当前系统相同，也应退出跟随。
  document.addEventListener('click', event => {
    if (event.isTrusted && event.target.closest('.appearance-theme-card') && follow) {
      follow = false;
      try { localStorage.removeItem(followKey); } catch { /* 仅当前窗口 */ }
      refreshQuick();
    }
  }, true);
  new MutationObserver(records => {
    if (follow && records.some(record => record.attributeName === 'data-game')) chooseTheme('system');
    else refreshQuick();
  }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-game'] });
  if (follow) chooseTheme('system');
  else refreshQuick();
  quick.addEventListener('click', event => {
    event.stopPropagation();
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.olMode) chooseTheme(button.dataset.olMode);
    else if (button.dataset.step) {
      const next = state.size + Number(button.dataset.step);
      if (fields.size[1].includes(next)) {
        state.size = next;
        saveReading();
      }
    } else openPreferences(event);
  });

  // 流式输出会连续插入片段；只检查新增子树，不扫描已有会话。
  function mount(node) {
    const find = selector => node.matches(selector) ? node : node.querySelector(selector);
    if (!entry.isConnected) find('.panel.assistant > .panel__head--assistant .assistant__actions')?.prepend(entry);
    if (!quick.isConnected) {
      const menu = find('#settingsDropdown');
      if (menu) menu.insertBefore(quick, menu.querySelector(':scope > .settings-dropdown__item'));
    }
    if (!appearance.isConnected) find('.appearance-theme-grid')?.after(appearance);
  }
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && !node.closest('.chat')) mount(node);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  mount(document.body);

  /** 按需创建，关闭即销毁，避免其他统计消息数的功能把预览当作会话记录。 */
  function openPreferences(event) {
    // close 事件在下一帧才派发；关闭后立即从另一入口重开时不能误判为已打开。
    const previous = document.getElementById('ol-reading');
    if (previous?.open) return;
    previous?.remove();
    const opener = event.target.closest('button');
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
            <p>第一步是统一测试条件。</p>
            <ul><li>转速：两次均稳定在相同转速。</li><li>油温：待温度稳定后记录流量。</li></ul>
            <blockquote>仅凭两次流量差，不能判定泵已磨损。</blockquote>
            <div class="md-table"><table><thead><tr><th>工况</th><th align="right">温度</th><th align="right">流量</th></tr></thead>
            <tbody><tr><td>初测</td><td align="right">32 °C</td><td align="right">60 L/min</td></tr>
            <tr><td>复测</td><td align="right">40 °C</td><td align="right">56 L/min</td></tr></tbody></table></div>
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
      status.textContent = saveReading();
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
      if (opener?.isConnected && !document.getElementById('ol-reading')) opener.focus({ preventScroll: true });
    });
    document.body.append(dialog);
    dialog.showModal();
  }
  entry.addEventListener('click', openPreferences);
})();
