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
  // 只读段落和列表的直接文本，保留链接、代码、搜索命中等内联元素原有的样式。
  const prose = ':is(.chat, .ol-reading-preview) .msg.assistant .msg__body';
  const sections = `:is(${prose}, ${prose} > .agent-seg, ${prose} > .agent-card-group > .agent-seg)`;
  // 嵌套列表（ul > li > ul > li）也要参与小标题与分层着色，所以列表项用后代匹配。
  const candidates = `${sections} > p, ${sections} :is(ul, ol) li`;
  const highlights = globalThis.Highlight && CSS.highlights && globalThis.StaticRange
    ? { label: new Highlight(), value: new Highlight(), time: new Highlight() } : null;
  const ranges = new WeakMap();
  const guide = /^第[一二三四五六七八九十0-9]{1,3}(层|步|点|项|部分)是[\p{Script=Han}A-Za-z0-9 ]{2,16}[。：]$/u;
  // 引导语只认冒号结尾的短标签（2–10 个汉字）；逗号、句号与「中文 空格 英文」都不算，
  // 否则普通叙述分句几乎句句变绿。
  const lead = /^\s*([\p{Script=Han}]{2,10}[：:])/u;
  // 前导只挡 ASCII/数字/路径符号，允许紧贴汉字（上午8:30、日出7:09）；比例和编号由语境排除。
  const clock = /(?<![A-Za-z0-9_.:/])(?:[01]?\d|2[0-3])[:：][0-5]\d(?:[:：][0-5]\d)?(?![\p{N}:]|[A-Za-z_]|\.\d|秒|分钟|小时)/gu;
  // 限定单位，避免把版本号、文件名和裸数字涂成指标。符号和范围必须与数值一起阅读。
  const number = String.raw`(?:零下\s*|[+−-])?\d+(?:\.\d+)?`;
  // 正则片段按实际可匹配长度排序，否则 [kmcμ]?m 会先吞掉 km/h、m/s、ms 的前半段。
  const unitWidth = unit => unit.replace(/\[[^\]]+\]\?/g, '_').length;
  const unitList = ['%', '％', '°C', '°F', '℃', '摄氏度', '度', '小时', '分钟', '秒', '毫秒', '公里/小时', '千米/小时', '公里', '千米', '毫米', '微米', '厘米', '米', '千克', '公斤', '克', '吨', '元', '万元', '亿元', '天', '个月', '年', '次', '倍', '人', '项', '个', '条', '件', '台', '页', '亩', '升', '毫升', 'MiB', 'GiB', 'KiB', '[KMGT]?B', 'ms', 'μs', 'ns', 'km/h', 'm/s', '[kmcμ]?m', 'kWh', 'mAh', 'MHz', 'kHz', 'GHz', 'Hz', 'MPa', 'kPa', 'Pa', 'bar', 'N·m', 'L/min', 'rpm', 'kW', 'kg', 'mg', 'Ah', 'min', 'V', 'W', 'A', 'N', 'g', 's', 'h'].sort((a, b) => unitWidth(b) - unitWidth(a) || Number(a.includes('?')) - Number(b.includes('?')) || b.length - a.length);
  // 中文单字单位后可能是任意复合词（50元素/2026年报/3个人工智能），不能靠枚举黑名单；
  // 只有行尾、非汉字（标点/空白/数字/英文）或明确的独立连接/量词边界才算完整单位。
  const singleHanUnits = new Set('度秒米克吨元天年次倍人项个条件台页亩升');
  const hanBoundary = /^(?:之间|之后|之前|以上|以下|以内|以外|左右|上下|的|了|到|至|和|与|或|及|等|前|后|内|外|多|余|起)/u;
  const hanChar = /\p{Script=Han}/u;
  const metric = new RegExp(String.raw`(?<![\w./+−-])${number}(?:\s*(?:到|至|[-–—~～])\s*${number})?\s*(${unitList.join('|')})`, 'gu');
  // 比例/画幅语境里的冒号数字不是时刻；同一列举句里的 16:10 或 1:20 也按比例排除。
  const ratioWords = /(?:宽高比|纵横比|长宽比|对比度|分辨率|比例|画幅|缩放|配比)/u;
  const timeCues = /(?:上午|下午|早上|早晨|中午|傍晚|晚上|凌晨|深夜|日出|日落|会议|开会|评审|开始|结束|更新|出发|到达|截止|时间|时刻|日程|行程)/u;
  const sentenceBreak = /[。！？!?；;\n]/u;
  const stepPrefix = /(?:步骤|章节?|第|图|表|例|题|编号|No\.?|#)\s*$/u;

  /** 单字单位必须落在完整边界上；s 年代与 A/W 流行词单独排除。 */
  function acceptMetric(text, match) {
    const unit = match[1];
    const end = match.index + match[0].length;
    const next = text.charAt(end);
    if (singleHanUnits.has(unit)) {
      if (hanChar.test(next) && !hanBoundary.test(text.slice(end))) return false;
    } else if (/[A-Za-z0-9_]/u.test(next)) {
      return false;
    }
    const beforeUnit = text.slice(match.index, end - unit.length);
    if (unit === 's' && /^\d{4}$/u.test(beforeUnit)) return false;
    if ((unit === 'A' || unit === 'W') && hanChar.test(next)) return false;
    return true;
  }

  /** 编号冒号、比例关键词和无时间锚点的冒号枚举都不算时刻。 */
  function acceptClock(text, match) {
    const start = match.index;
    const end = start + match[0].length;
    const left = text.slice(Math.max(0, start - 32), start);
    if (stepPrefix.test(left)) return false;
    const leftClause = left.split(sentenceBreak).pop();
    const rightClause = text.slice(end, end + 32).split(sentenceBreak)[0];
    const activeLeft = leftClause.split(timeCues).pop();
    const activeRight = rightClause.split(timeCues)[0];
    if (ratioWords.test(activeLeft + match[0] + activeRight)) return false;
    const leftNear = text.slice(Math.max(0, start - 24), start);
    const rightNear = text.slice(end, end + 24);
    const previous = leftNear.match(/(\d{1,2})\s*[:：]\s*([0-5]\d)\s*(?:或|和|与|及|、|,|，|\/|\||~|～|到|至|[-–—])\s*$/u);
    const next = rightNear.match(/^\s*(?:或|和|与|及|、|,|，|\/|\||~|～|到|至|[-–—])\s*(\d{1,2})\s*[:：]\s*([0-5]\d)/u);
    const [hour, minute] = match[0].split(/[:：]/u);
    for (const parsed of [previous, next]) {
      if (!parsed) continue;
      const other = { hour: parsed[1], minute: parsed[2] };
      const hasSingleHour = /^[1-9]$/u.test(hour) || /^[1-9]$/u.test(other.hour);
      const hasTwoDigitHour = hour.length === 2 || other.hour.length === 2;
      const noWholeHour = minute !== '00' && other.minute !== '00';
      if (hasSingleHour && hasTwoDigitHour && noWholeHour && !timeCues.test(leftNear + match[0] + rightNear)) return false;
    }
    return true;
  }

  const pending = new Set();
  let scheduled = false;

  /** :first-child 不看文本节点；只跳过注释和空白，遇到正文便停止。 */
  function firstContent(block) {
    for (const node of block.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && /\S/.test(node.data))) return node;
    }
  }

  /** 一个段落可有多个片段；流式覆盖和移除会话时须先释放上轮的全部范围。 */
  function updateGuide(block) {
    const previous = ranges.get(block);
    if (previous) {
      for (const [group, range] of previous) group.delete(range);
      ranges.delete(block);
    }
    const readable = block.isConnected && block.matches(candidates) && !block.closest('[contenteditable="true"], .agent-tool-step, .think-card');
    const first = readable && firstContent(block);
    const loose = block.tagName === 'LI' && first?.tagName === 'P';
    const content = loose ? first : block;
    const start = loose ? firstContent(content) : first;
    block.toggleAttribute('data-ol-lead', start?.tagName === 'STRONG');
    if (block.tagName === 'P') {
      const text = layered && readable && !block.childElementCount && block.textContent.length < 36 ? block.textContent.trim() : '';
      block.toggleAttribute('data-ol-guide', guide.test(text));
      if (block.hasAttribute('data-ol-guide')) return;
    }
    if (!layered || !readable || !highlights) return;
    const marks = [];
    const order = { label: 0, time: 1, value: 2 };
    const spans = new Map();
    function addSpan(kind, node, start, length) {
      const list = spans.get(node) || [];
      list.push({ kind, start, length });
      spans.set(node, list);
    }
    for (const node of content.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      if (node === start) {
        const match = lead.exec(node.data.slice(0, 48));
        if (match) addSpan('label', node, match[0].length - match[1].length, match[1].length);
      }
      for (const match of node.data.matchAll(metric)) {
        if (!acceptMetric(node.data, match)) continue;
        addSpan('value', node, match.index, match[0].length);
      }
      for (const match of node.data.matchAll(clock)) {
        if (acceptClock(node.data, match)) addSpan('time', node, match.index, match[0].length);
      }
    }
    // 同一段文本里 label/time/value 可能重叠，按起点和优先级取舍，避免把词撕裂。
    for (const [node, list] of spans) {
      list.sort((a, b) => a.start - b.start || order[a.kind] - order[b.kind] || b.length - a.length);
      let end = -1;
      for (const span of list) {
        if (span.start < end) continue;
        const range = new StaticRange({ startContainer: node, startOffset: span.start,
          endContainer: node, endOffset: span.start + span.length });
        highlights[span.kind].add(range);
        marks.push([highlights[span.kind], range]);
        end = span.start + span.length;
      }
    }
    if (marks.length) ranges.set(block, marks);
  }

  // 只合并本批变化的段落。删除的列表也要撤销高亮，避免范围持有整段已关闭的历史会话。
  function collect(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches('li, p')) pending.add(node);
    if (node.childElementCount) node.querySelectorAll('li, p').forEach(el => pending.add(el));
  }
  // 编辑器、终端、工具步骤和思考卡片不是正文，DOM 变动不进入高亮队列；
  // 删除的节点同样过滤，避免终端高速刷屏时反复扫描被删子树。
  const decorationIgnore = 'pre, .agent-tool-step, .think-card, .monaco-editor, .xterm';
  const keepNode = node => node.nodeType === Node.ELEMENT_NODE && !node.matches?.(decorationIgnore) && !node.closest?.(decorationIgnore);
  const decoration = new MutationObserver(records => {
    for (const record of records) {
      const parent = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
      if (parent?.closest?.(decorationIgnore)) continue;
      const block = parent?.closest('li, p');
      if (block) pending.add(block.closest('li') || block);
      record.removedNodes.forEach(node => { if (keepNode(node)) collect(node); });
      record.addedNodes.forEach(node => { if (keepNode(node)) collect(node); });
    }
    if (scheduled || !pending.size) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      pending.forEach(updateGuide);
      pending.clear();
    });
  });
  let layered;
  function watchReading() {
    const enabled = state.palette === '分层阅读' && root.dataset.game !== 'on';
    if (enabled === layered) return;
    layered = enabled;
    if (!enabled) {
      for (const [name, group] of Object.entries(highlights || {})) {
        group.clear();
        CSS.highlights.delete(`ol-reading-${name}`);
      }
    } else {
      for (const [name, group] of Object.entries(highlights || {})) CSS.highlights.set(`ol-reading-${name}`, group);
    }
    // 单色也有粗体小标题；复用同一观察器，仅切换分层配色时重算已有段落。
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
    watchReading();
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

  /** 外观页每次渲染（含设置搜索在脱离文档的容器里建索引）都会调用，补上正文阅读设置组。 */
  function readingSettingsRow(container) {
    if (!container || typeof container.querySelector !== 'function') return;
    if (container.querySelector('.ol-reading-group')) return;
    // 只认外观页：异步渲染返回时用户可能已切到别的页签，不能在编辑器页末尾硬塞。
    const grid = container.querySelector('.appearance-theme-grid');
    if (!grid) return;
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
          <div class="ol-reading-label">实时预览 · 示例</div>
          <div class="msg assistant"><div class="msg__body"><div class="agent-seg">
            <h1>泵站流量复测</h1>
            <p>复测结果：出口压力相同时，第二次流量降低了 6.7%，两次油温相差 8 °C。</p>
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
