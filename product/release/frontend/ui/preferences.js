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
    palette: ['正文配色', ['画廊三原', '宋瓷绯陶', '霁紫鎏金', '单色']],
    code: ['代码主题', ['跟随界面', '瓷白', '石墨']],
  };
  const defaults = { font: '系统黑体', size: 16, width: 42, leading: 1.7, gap: 12, palette: '画廊三原', code: '跟随界面' };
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
    syncMetaHighlight();
  }
  // 不拆分文本节点：历史搜索、复制和增量渲染都依赖原来的节点边界。
  // 只按 Markdown DOM 结构标注标题与导视词，不再扫描纯文本。
  const prose = ':is(.chat, .ol-reading-preview) .msg.assistant .msg__body';
  const sections = `:is(${prose}, ${prose} > .agent-seg, ${prose} > .agent-card-group > .agent-seg, ${prose} > .md-stream-tail, ${prose} > .agent-seg > .md-stream-tail, ${prose} > .agent-card-group > .agent-seg > .md-stream-tail)`;
  // 嵌套列表（ul > li > ul > li）也要参与导视词标注，所以列表项用后代匹配。
  const candidates = `${sections} > p, ${sections} > :is(details, .md-details) > p, ${sections} :is(ul, ol) li`;
  const ignored = '[contenteditable="true"], .agent-tool-step, .think-card, pre, .monaco-editor, .xterm';
  // 第四色高亮只认“导视词 strong 后紧邻的括号元信息”这一处位置结构，
  // 不扫描正文内容，避免数字、单位或英文词被误染色。
  const metaHighlight = globalThis.Highlight && globalThis.StaticRange && typeof CSS !== 'undefined' && CSS.highlights ? new Highlight() : null;
  const metaRanges = new WeakMap();
  const metaTracked = new Set();
  const metaPattern = /^\s*[:：]?\s*([（(][^（）()\n]{1,60}[）)])/;
  const pending = new Set();
  let scheduled = false;

  /** 跳过注释与纯空白文本，返回参与语义判断的有效子节点。 */
  function effectiveChildren(node) {
    return Array.from(node.childNodes).filter(child =>
      child.nodeType === Node.ELEMENT_NODE ||
      (child.nodeType === Node.TEXT_NODE && /\S/.test(child.data))
    );
  }

  function metaEnabled() {
    return !!metaHighlight && state.palette !== '单色' && root.dataset.game !== 'on';
  }

  function clearMetaFor(li) {
    const range = metaRanges.get(li);
    if (range) {
      metaHighlight?.delete(range);
      metaRanges.delete(li);
    }
    metaTracked.delete(li);
  }

  function clearAllMeta() {
    for (const li of metaTracked) metaRanges.delete(li);
    metaTracked.clear();
    metaHighlight?.clear();
  }

  /** 为单个列表项重建第四色范围：首有效子节点必须是 STRONG，紧随其后必须是文本节点且以成对括号开头。 */
  function refreshMeta(li) {
    clearMetaFor(li);
    if (!metaEnabled() || !li.isConnected || !li.hasAttribute('data-ol-lead') || li.closest(ignored)) return;
    const children = effectiveChildren(li);
    const loose = children[0]?.nodeType === Node.ELEMENT_NODE && children[0].tagName === 'P';
    const content = loose ? effectiveChildren(children[0]) : children;
    if (content.length < 2 || content[0].nodeType !== Node.ELEMENT_NODE || content[0].tagName !== 'STRONG') return;
    const next = content[1];
    if (next.nodeType !== Node.TEXT_NODE) return;
    const match = metaPattern.exec(next.data);
    if (!match) return;
    const start = match[0].length - match[1].length;
    const range = new StaticRange({
      startContainer: next,
      startOffset: start,
      endContainer: next,
      endOffset: start + match[1].length,
    });
    metaHighlight.add(range);
    metaRanges.set(li, range);
    metaTracked.add(li);
  }

  /** 配色或游戏模式变化时整体同步注册表；单色与游戏模式清空并注销高亮名。 */
  function syncMetaHighlight() {
    if (!metaHighlight) return;
    const registry = typeof CSS !== 'undefined' && CSS.highlights;
    if (!registry) {
      clearAllMeta();
      return;
    }
    if (!metaEnabled()) {
      clearAllMeta();
      CSS.highlights.delete('ol-reading-meta');
      return;
    }
    clearAllMeta();
    CSS.highlights.set('ol-reading-meta', metaHighlight);
    document.querySelectorAll(`${sections} > p[data-ol-lead], ${sections} > :is(details, .md-details) > p[data-ol-lead], ${sections} :is(ul, ol) li[data-ol-lead]`).forEach(refreshMeta);
  }

  function clearMetaSubtree(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches('li, p')) clearMetaFor(node);
    node.querySelectorAll?.('li, p').forEach(clearMetaFor);
  }

  /** 独立整段加粗只算小标题；段首加粗且其后仍有有效内容才算导视词。 */
  function markProse(block) {
    const readable = block.isConnected && block.matches(candidates) && !block.closest(ignored);
    let heading = false;
    let lead = false;
    if (readable) {
      if (block.tagName === 'P') {
        const nodes = effectiveChildren(block);
        const strongFirst = nodes[0]?.nodeType === Node.ELEMENT_NODE && nodes[0].tagName === 'STRONG';
        heading = strongFirst && nodes.length === 1;
        lead = strongFirst && nodes.length > 1;
      } else if (block.tagName === 'LI') {
        const nodes = effectiveChildren(block);
        const loose = nodes[0]?.nodeType === Node.ELEMENT_NODE && nodes[0].tagName === 'P';
        const content = loose ? effectiveChildren(nodes[0]) : nodes;
        lead = content.length > 1 &&
          content[0].nodeType === Node.ELEMENT_NODE && content[0].tagName === 'STRONG';
      }
    }
    block.toggleAttribute('data-ol-heading', heading);
    block.toggleAttribute('data-ol-lead', lead);
  }

  // 只合并本批变化的段落。删除的列表也要撤销标注，避免保留已关闭会话的旧属性。
  function collect(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches('li, p')) pending.add(node.closest('li') || node);
    if (node.childElementCount) {
      node.querySelectorAll('li, p').forEach(el => pending.add(el.closest('li') || el));
    }
  }
  // 编辑器、终端、工具步骤和思考卡片不是正文，DOM 变动不进入标注队列；
  // 删除的节点同样过滤，避免终端高速刷屏时反复扫描被删子树。
  const keepNode = node => node.nodeType === Node.ELEMENT_NODE &&
    !node.matches?.(ignored) && !node.closest?.(ignored);
  const decoration = new MutationObserver(records => {
    for (const record of records) {
      const parent = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
      if (parent?.closest?.(ignored)) continue;
      const block = parent?.closest('li, p');
      if (block) pending.add(block.closest('li') || block);
      record.removedNodes.forEach(node => {
        clearMetaSubtree(node);
        if (keepNode(node)) collect(node);
      });
      record.addedNodes.forEach(node => { if (keepNode(node)) collect(node); });
    }
    if (scheduled || !pending.size) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      pending.forEach(markProse);
      for (const block of pending) {
        const target = block.tagName === 'LI' ? block : (block.closest?.('li') || (block.tagName === 'P' ? block : null));
        if (target) refreshMeta(target);
      }
      pending.clear();
    });
  });
  document.querySelectorAll(candidates).forEach(markProse);
  decoration.observe(document.body, { childList: true, characterData: true, subtree: true });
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
  // 与基线界面共用主题键。跟随系统时仍写入已解析的主题，供下次启动首帧读取。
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
    syncSizeRows();
  }

  // 系统设置 → 外观 的「正文字号」行与快捷菜单、阅读设置弹窗共用同一份 state。
  function setSize(next) {
    if (!fields.size[1].includes(next)) return;
    state.size = next;
    saveReading();
  }

  /** 同步一条设置行的显示；只在用户正往输入框里键入时保留草稿。 */
  function syncSizeRow(row) {
    const input = row.querySelector('input');
    if (input && !(document.activeElement === input && input.dataset.editing === '1')) input.value = state.size;
    for (const button of row.querySelectorAll('[data-ol-step]')) {
      button.disabled = !fields.size[1].includes(state.size + Number(button.dataset.olStep));
    }
  }

  /** 同步所有已挂载设置行的显示。 */
  function syncSizeRows() {
    for (const row of document.querySelectorAll('.ol-reading-size-row')) syncSizeRow(row);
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
    if (records.some(record => record.attributeName === 'data-game')) syncMetaHighlight();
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
    else if (button.dataset.step) setSize(state.size + Number(button.dataset.step));
    else openPreferences(event);
  });

  // 流式输出会连续插入片段；只检查新增子树，不扫描已有会话。
  // 外观页的「阅读设置」按钮改由 __olReadingSettingsRow 随页面渲染精确挂载，
  // 不再在这里对每个新增节点扫 .appearance-theme-grid。
  function mount(node) {
    const find = selector => node.matches?.(selector) ? node : node.querySelector?.(selector);
    if (!entry.isConnected) find('.panel.assistant > .panel__head--assistant .assistant__actions')?.prepend(entry);
    if (!quick.isConnected) {
      const menu = find('#settingsDropdown');
      if (menu) menu.insertBefore(quick, menu.querySelector(':scope > .settings-dropdown__item'));
    }
  }

  // 旧 uiFont 行是基线外观页里仍需重启的 mselect；精确识别原生 select 模拟行和真实 mselect，
  // 避免误删主题、皮肤、缩放等普通设置行。
  function isLegacyUiFontRow(row) {
    const selectValues = Array.from(row.querySelectorAll('select option'), option => option.value);
    if (selectValues.includes('new') && selectValues.includes('classic')) return true;
    const hint = row.querySelector('.settings-row__hint')?.textContent || '';
    return hint.includes('Newsreader') && hint.includes('Noto Sans SC') &&
      !!row.querySelector('.mselect .mselect__btn[aria-haspopup="listbox"] .mselect__label');
  }

  /** 外观页每次渲染（含设置搜索在脱离文档的容器里建索引）都会调用：先删旧字体行，再补正文阅读组。 */
  function readingSettingsRow(container) {
    if (!container || typeof container.querySelector !== 'function') return;
    // 只认外观页：异步渲染返回时用户可能已切到别的页签，不能在编辑器页末尾硬塞。
    const grid = container.querySelector('.appearance-theme-grid');
    if (!grid) return;
    for (const row of Array.from(container.querySelectorAll('.settings-row'))) {
      if (!isLegacyUiFontRow(row)) continue;
      const group = row.closest('.settings-group');
      row.remove();
      if (group && !group.querySelector('.settings-row')) group.remove();
    }
    if (container.querySelector('.ol-reading-group')) return;
    const group = document.createElement('div');
    group.className = 'settings-group ol-reading-group';
    group.innerHTML = `
      <div class="settings-group__title">正文阅读</div>
      <div class="settings-row ol-reading-size-row" data-search-label="正文字号" data-search-hint="正文字号 对话字号 聊天字号 正文字体大小 正文大小 阅读 14 20 px">
        <div class="settings-row__meta">
          <span class="settings-row__label">正文字号</span>
          <span class="settings-row__hint">聊天正文和 AI 回复的字号（14–20 px）。</span>
        </div>
        <div class="settings-row__control"><div class="mnum">
          <button type="button" class="mnum__step" data-ol-step="-1" aria-label="减小正文字号">−</button>
          <input type="number" class="mnum__input" min="14" max="20" step="1" inputmode="numeric" aria-label="正文字号（px）">
          <button type="button" class="mnum__step" data-ol-step="1" aria-label="增大正文字号">+</button>
        </div></div>
      </div>
      <div class="settings-row ol-reading-open-row" data-search-label="阅读设置" data-search-hint="阅读设置 正文阅读 正文字体 阅读密度 阅读宽度 行距 段间距 正文配色 代码主题">
        <div class="settings-row__meta">
          <span class="settings-row__label">阅读设置</span>
          <span class="settings-row__hint">正文字体、阅读密度、宽度、行距、段间距、配色和代码主题。</span>
        </div>
        <div class="settings-row__control"></div>
      </div>`;
    const input = group.querySelector('input');
    group.addEventListener('click', event => {
      const button = event.target.closest('[data-ol-step]');
      if (button && !button.disabled) setSize(state.size + Number(button.dataset.olStep));
    });
    input.addEventListener('input', () => { input.dataset.editing = '1'; });
    input.addEventListener('change', () => {
      delete input.dataset.editing;
      const next = Number(input.value);
      if (fields.size[1].includes(next)) setSize(next);
      else input.value = state.size;
    });
    input.addEventListener('blur', () => {
      delete input.dataset.editing;
      syncSizeRows();
    });
    const slot = group.querySelector('.ol-reading-open-row .settings-row__control');
    if (container.isConnected) {
      slot.append(appearance);
    } else {
      // 设置搜索的离线索引容器里不能搬走真正在页面上的按钮，只放一个同名占位。
      const stub = document.createElement('button');
      stub.type = 'button';
      stub.className = 'ol-appearance-reading';
      stub.textContent = `阅读设置 · ${state.font} · ${state.size} px`;
      slot.append(stub);
    }
    grid.after(group);
    syncSizeRow(group.querySelector('.ol-reading-size-row'));
  }
  // 主界面渲染「外观」页时通过这个钩子调用；搜索索引在离线容器里也走同一条路径。
  globalThis.__olReadingSettingsRow = readingSettingsRow;
  new MutationObserver(records => {
    // 两个入口都已挂载时不再看任何 DOM 变动；只有布局重建把节点搬走后才重新找挂载点。
    if (entry.isConnected && quick.isConnected) return;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && !node.closest?.('.chat')) mount(node);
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
          <div class="ol-reading-preview-label">实时预览 · 示例</div>
          <div class="msg assistant"><div class="msg__body"><div class="agent-seg">
            <h1>泵站流量复测</h1>
            <p>复测结果：出口压力相同时，第二次流量降低了 <strong>6.7%</strong>，两次油温相差 8 °C。</p>
            <h2>如何排除温度影响</h2>
            <p><strong>复测顺序</strong></p>
            <p>先统一测试条件，再比较不同油温下的流量，<mark>关键结论</mark>需结合 <a href="#">测试记录</a> 判断，<em>温升影响</em>不可忽略，<u>复测顺序</u>须保持一致，<strong><em>核心假设</em></strong>要写明。</p>
            <ul><li><strong>转速校验</strong>（精度 ±0.2%）：两次均稳定在相同转速。</li><li><strong>油温：</strong>待温度稳定后记录流量。</li></ul>
            <blockquote>仅凭两次流量差，不能判定泵已磨损。</blockquote>
            <div class="md-table"><table><thead><tr><th>工况</th><th align="right">温度</th><th align="right">流量</th></tr></thead>
            <tbody><tr><td>初测</td><td align="right">32 °C</td><td align="right">60 L/min</td></tr>
            <tr><td>复测</td><td align="right">40 °C</td><td align="right">56 L/min</td></tr></tbody></table></div>
            <p>可用 <code>ΔQ = Q₂ − Q₁</code> 复算差值。</p>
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
