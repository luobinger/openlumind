/* Solar icons by 480 Design · CC BY 4.0 · ./SOLAR-LICENSE.txt */
(() => {
  'use strict';

  const FENCE_TYPES = ['summary', 'kpi', 'cards', 'spec', 'compare', 'steps', 'check'];
  const ACCENTS = new Set(['title', 'accent', 'good', 'warn', 'meta']);
  const ICONS3D = new Set([
    'bulb', 'warning', 'danger', 'info', 'gear', 'wrench', 'microchip', 'rocket',
    'sparkle', 'cloud', 'sun', 'rain', 'thermometer', 'calendar', 'clock', 'compass',
    'shield', 'lock', 'book', 'doc', 'chart', 'trophy', 'target', 'battery',
    'search', 'globe', 'database', 'code', 'check', 'bell',
  ]);
  const IGNORED_SELECTOR = '[contenteditable="true"], .agent-tool-step, .think-card, .monaco-editor, .xterm';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const failedFences = new WeakMap();

  function isStreamingFence(element) {
    return Boolean(element.closest('.md-stream-tail, .code-card--streaming')) ||
      element.classList.contains('code-card--streaming');
  }

  function splitPipe(line) {
    return String(line).split(/[|｜]/).map((part) => part.trim());
  }

  function splitKeyValue(line) {
    const match = /^\s*([^:：]+?)\s*[:：]\s*(.*)$/.exec(String(line));
    return match ? { key: match[1].trim(), value: match[2].trim() } : null;
  }

  function splitTags(value) {
    return String(value || '')
      .split(/[,，、]/)
      .map((tag) => tag.trim())
      .filter(Boolean);
  }

  function parseFenceType(value) {
    const text = String(value || '').trim();
    if (!text) return null;
    const exact = /^(?:language[-_])?ol[-_](summary|kpi|cards|spec|compare|steps|check)$/i.exec(text);
    if (exact) return exact[1].toLowerCase();
    const embedded = /(?:^|[^a-z0-9_-])(?:language[-_])?ol[-_](summary|kpi|cards|spec|compare|steps|check)(?:$|[^a-z0-9_-])/i.exec(text);
    return embedded ? embedded[1].toLowerCase() : null;
  }

  function parseSummary(text) {
    const out = { title: '', meta: '', desc: '', tags: [], icon: '' };
    let recognized = 0;
    for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const pair = splitKeyValue(line);
      if (!pair) continue;
      const key = pair.key.toLowerCase();
      if (!['title', 'meta', 'desc', 'tags', 'icon'].includes(key)) continue;
      recognized += 1;
      if (key === 'tags') out.tags = splitTags(pair.value);
      else out[key] = pair.value;
    }
    return recognized && (out.title || out.desc) ? out : null;
  }

  function parseKpi(text) {
    const items = [];
    for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const fields = splitPipe(line);
      if (fields.length < 2 || !fields[0] || !fields[1]) continue;
      const accent = String(fields[3] || '').toLowerCase();
      items.push({
        label: fields[0],
        value: fields[1],
        note: fields[2] || '',
        accent: ACCENTS.has(accent) ? accent : 'title',
        icon: String(fields[4] || '').toLowerCase(),
      });
    }
    return items.length ? items : null;
  }

  function parseCardBlock(lines) {
    const items = [];
    let current = null;
    const flush = () => {
      if (!current) return;
      if (current.title) {
        items.push({
          title: current.title,
          badges: splitTags(current.badges),
          desc: current.desc || '',
          meta: current.meta || '',
          url: current.url || '',
          icon: String(current.icon || '').toLowerCase(),
        });
      }
      current = null;
    };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const bullet = /^[-*]\s+(.*)$/.exec(line);
      if (bullet) {
        const pair = splitKeyValue(bullet[1]);
        if (!pair || pair.key.toLowerCase() !== 'title') continue;
        flush();
        current = { title: pair.value, badges: '', desc: '', meta: '', url: '', icon: '' };
        continue;
      }
      if (!current) continue;
      const pair = splitKeyValue(line);
      if (!pair) continue;
      const key = pair.key.toLowerCase();
      if (['badges', 'desc', 'meta', 'url', 'icon'].includes(key)) {
        current[key] = pair.value;
      }
    }
    flush();
    return items.length ? items : null;
  }

  function parseCardRows(lines) {
    const items = [];
    for (const raw of lines) {
      let line = raw.trim();
      if (!line) continue;
      line = line.replace(/^[-*]\s+/, '');
      if (splitKeyValue(line) && /^title\s*[:：]/i.test(line)) continue;
      const fields = splitPipe(line);
      if (fields.length < 2 || !fields[0]) continue;
      items.push({
        title: fields[0],
        badges: splitTags(fields[1]),
        desc: fields[2] || '',
        meta: fields[3] || '',
        url: fields[4] || '',
        icon: String(fields[5] || '').toLowerCase(),
      });
    }
    return items.length ? items : null;
  }

  function parseCards(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const blockLike = lines.some((line) => /^\s*[-*]\s+title\s*[:：]/i.test(line));
    return blockLike ? parseCardBlock(lines) : parseCardRows(lines);
  }

  function parseSpec(text) {
    const out = { title: '', badge: '', icon: '', rows: [] };
    for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const pipes = splitPipe(line);
      if (pipes.length >= 2 && pipes[0]) {
        out.rows.push({ key: pipes[0], value: pipes.slice(1).join(' | ') });
        continue;
      }
      const pair = splitKeyValue(line);
      if (!pair || !pair.key) continue;
      const key = pair.key.toLowerCase();
      if (!pipes.length || (pipes.length === 1 && ['title', 'badge', 'icon'].includes(key) && !/[|｜]/.test(line))) {
        if (['title', 'badge', 'icon'].includes(key)) {
          out[key] = pair.value;
          continue;
        }
      }
      if (pair.value) out.rows.push({ key: pair.key, value: pair.value });
    }
    return out.rows.length ? out : null;
  }

  function parseCompare(text) {
    const columns = [];
    let current = null;
    for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const head = /^\[(.+)\]$/.exec(line);
      if (head) {
        const fields = splitPipe(head[1]);
        if (!fields[0]) continue;
        current = {
          title: fields[0],
          recommended: fields.slice(1).some((field) => /^(推荐|recommended?)$/i.test(field)),
          points: [],
        };
        columns.push(current);
        continue;
      }
      const bullet = /^[-*•]\s+(.+)$/.exec(line);
      if (bullet && current) current.points.push(bullet[1].trim());
    }
    if (columns.length < 2 || columns.length > 3 || columns.some((column) => !column.points.length)) return null;
    return { columns };
  }

  function parseSteps(text) {
    const states = new Set(['done', 'active', 'warn', 'pending']);
    const items = [];
    for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const fields = splitPipe(line);
      const status = String(fields[0] || '').toLowerCase();
      if (fields.length < 2 || !states.has(status) || !fields[1]) continue;
      items.push({
        status,
        title: fields[1],
        meta: fields[2] || '',
        desc: fields.slice(3).join(' | '),
      });
    }
    return items.length ? items : null;
  }

  function parseCheck(text) {
    const states = new Set(['pass', 'warn', 'fail', 'skip']);
    const items = [];
    for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const fields = splitPipe(line);
      const status = String(fields[0] || '').toLowerCase();
      if (fields.length < 2 || !states.has(status) || !fields[1]) continue;
      items.push({ status, title: fields[1], note: fields.slice(2).join(' | ') });
    }
    return items.length ? items : null;
  }

  function parseFence(type, text) {
    switch (type) {
      case 'summary': return parseSummary(text);
      case 'kpi': return parseKpi(text);
      case 'cards': return parseCards(text);
      case 'spec': return parseSpec(text);
      case 'compare': return parseCompare(text);
      case 'steps': return parseSteps(text);
      case 'check': return parseCheck(text);
      default: return null;
    }
  }

  function safeHref(value) {
    const text = String(value || '').trim();
    if (!/^https?:\/\//i.test(text) || /[\u0000-\u0020\u007f]/.test(text)) return null;
    try {
      const url = new URL(text);
      if (!url.hostname || !['http:', 'https:'].includes(url.protocol)) return null;
      return text;
    } catch {
      return null;
    }
  }

  function tokenizeInline(text) {
    const source = String(text || '');
    const tokens = [];
    const pattern = /`([^`\n]+)`|\*\*((?:(?!\*\*).)+)\*\*/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(source))) {
      if (match.index > last) tokens.push({ type: 'text', text: source.slice(last, match.index) });
      if (match[1] !== undefined) tokens.push({ type: 'code', text: match[1] });
      else tokens.push({ type: 'strong', text: match[2] });
      last = pattern.lastIndex;
    }
    if (last < source.length) tokens.push({ type: 'text', text: source.slice(last) });
    return tokens;
  }

  function appendInline(parent, text) {
    for (const token of tokenizeInline(text)) {
      if (token.type === 'strong') {
        const strong = document.createElement('strong');
        strong.textContent = token.text;
        parent.appendChild(strong);
      } else if (token.type === 'code') {
        const code = document.createElement('code');
        code.className = 'ol-card__code';
        code.textContent = token.text;
        parent.appendChild(code);
      } else {
        parent.appendChild(document.createTextNode(token.text));
      }
    }
    return parent;
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  const SOLAR_SHAPES = {
    bulb: [['path', 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4.5 12.4c.8.6 1.5 1.3 1.5 2.6h6c0-1.3.7-2 1.5-2.6A7 7 0 0 0 12 2Z'], ['path', 'M9.5 14.5h5']],
    warning: [['path', 'M12 3 2.8 19a1.2 1.2 0 0 0 1 1.8h16.4a1.2 1.2 0 0 0 1-1.8L12 3Z'], ['line', 12, 9, 12, 14], ['circle', 12, 17.2, .8]],
    danger: [['path', 'M8 2h8l6 6v8l-6 6H8l-6-6V8l6-6Z'], ['line', 12, 7.5, 12, 13], ['circle', 12, 16.5, .8]],
    info: [['circle', 12, 12, 10], ['line', 12, 11, 12, 17], ['circle', 12, 7.5, .8]],
    gear: [['path', 'm12 2 1.2 2.3 2.6-.4 1 2.4 2.4 1-.4 2.6L21 12l-2.2 1.3.4 2.6-2.4 1-1 2.4-2.6-.4L12 21l-1.2-2.1-2.6.4-1-2.4-2.4-1 .4-2.6L3 12l2.2-1.3-.4-2.6 2.4-1 1-2.4 2.6.4L12 2Z'], ['circle', 12, 12, 3]],
    wrench: [['path', 'M14.7 6.3a4.2 4.2 0 0 0-5.4 5.3l-6 6a1.7 1.7 0 1 0 2.4 2.4l6-6a4.2 4.2 0 0 0 5.3-5.4l-2.5 2.5-2.2-.6-.6-2.2 3-2Z'], ['path', 'm12.5 13.5 2.2-2.2']],
    microchip: [['rect', 5, 5, 14, 14, 2], ['rect', 9, 9, 6, 6, 1], ['line', 8, 2, 8, 5], ['line', 12, 2, 12, 5], ['line', 16, 2, 16, 5], ['line', 8, 19, 8, 22], ['line', 12, 19, 12, 22], ['line', 16, 19, 16, 22], ['line', 2, 8, 5, 8], ['line', 2, 12, 5, 12], ['line', 2, 16, 5, 16], ['line', 19, 8, 22, 8], ['line', 19, 12, 22, 12], ['line', 19, 16, 22, 16]],
    rocket: [['path', 'M14 4c2.8-1.5 5.4-1.6 6-1 .6.6.5 3.2-1 6l-5.6 5.6-4-4L14 4Z'], ['path', 'm9.4 10.6-4.1.5-2.7 2.7 4.2.9M13.4 14.6l-.5 4.1-2.7 2.7-.9-4.2'], ['circle', 15.5, 8.5, 1.5], ['path', 'm5 19-2 2']],
    sparkle: [['path', 'M12 2.5 13.8 9 20 11l-6.2 2L12 19.5 10.2 13 4 11l6.2-2L12 2.5Z'], ['path', 'm19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z']],
    cloud: [['path', 'M6.5 18h11a4 4 0 0 0 .6-7.9A6 6 0 0 0 6.2 9.2 4.5 4.5 0 0 0 6.5 18Z']],
    sun: [['circle', 12, 12, 4], ['line', 12, 2, 12, 5], ['line', 12, 19, 12, 22], ['line', 2, 12, 5, 12], ['line', 19, 12, 22, 12], ['line', 4.9, 4.9, 7, 7], ['line', 17, 17, 19.1, 19.1], ['line', 19.1, 4.9, 17, 7], ['line', 7, 17, 4.9, 19.1]],
    rain: [['path', 'M3 12a9 9 0 0 1 18 0c-1.6-1.2-3.4-1.2-5 0-1.5-1.2-3.3-1.2-4.8 0-1.5-1.2-3.3-1.2-4.8 0L3 12Z'], ['path', 'M12 12v8a2 2 0 0 0 4 0'], ['path', 'm5 17-1 2M9 17l-1 2M18 17l-1 2']],
    thermometer: [['path', 'M14 14.8V5a3 3 0 0 0-6 0v9.8a5 5 0 1 0 6 0Z'], ['line', 11, 8, 11, 17]],
    calendar: [['rect', 3, 5, 18, 16, 2], ['line', 3, 10, 21, 10], ['line', 8, 2, 8, 6], ['line', 16, 2, 16, 6], ['path', 'M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01']],
    clock: [['circle', 12, 12, 10], ['path', 'M12 7v5l3 2']],
    compass: [['circle', 12, 12, 10], ['path', 'm15.5 8.5-2 5-5 2 2-5 5-2Z'], ['circle', 12, 12, .8]],
    shield: [['path', 'M12 2 4 5v6c0 5.2 3.4 8.7 8 11 4.6-2.3 8-5.8 8-11V5l-8-3Z'], ['path', 'm8.5 12 2.3 2.3 4.7-4.8']],
    lock: [['rect', 5, 10, 14, 11, 2], ['path', 'M8 10V7a4 4 0 0 1 8 0v3'], ['circle', 12, 15.5, 1.2], ['line', 12, 16.5, 12, 18.5]],
    book: [['path', 'M4 5.5A3.5 3.5 0 0 1 7.5 2H20v18H7.5A3.5 3.5 0 0 0 4 23.5v-18Z'], ['path', 'M4 20a3.5 3.5 0 0 1 3.5-3.5H20'], ['line', 8, 7, 16, 7], ['line', 8, 11, 14, 11]],
    doc: [['path', 'M6 2h8l5 5v15H6V2Z'], ['path', 'M14 2v6h5'], ['line', 9, 13, 16, 13], ['line', 9, 17, 16, 17]],
    chart: [['path', 'M4 3v18h17'], ['line', 8, 17, 8, 12], ['line', 13, 17, 13, 8], ['line', 18, 17, 18, 5]],
    trophy: [['path', 'M7 3h10v5a5 5 0 0 1-10 0V3Z'], ['path', 'M7 5H4v2a3 3 0 0 0 3 3M17 5h3v2a3 3 0 0 1-3 3'], ['path', 'M12 13v4M8 21h8M9 17h6']],
    target: [['circle', 12, 12, 9], ['circle', 12, 12, 5], ['circle', 12, 12, 1], ['line', 12, 2, 12, 5], ['line', 12, 19, 12, 22], ['line', 2, 12, 5, 12], ['line', 19, 12, 22, 12]],
    battery: [['rect', 2, 7, 18, 10, 2], ['line', 22, 10, 22, 14], ['line', 6, 12, 14, 12], ['line', 6, 10, 6, 14]],
    search: [['circle', 11, 11, 7], ['line', 16.5, 16.5, 22, 22]],
    globe: [['circle', 12, 12, 10], ['path', 'M2 12h20'], ['path', 'M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20']],
    database: [['ellipse', 12, 5, 8, 3], ['path', 'M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5'], ['path', 'M4 11v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7']],
    code: [['path', 'm8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16']],
    check: [['circle', 12, 12, 10], ['path', 'm8 12.5 2.7 2.7L16.5 9']],
    bell: [['path', 'M18 9a6 6 0 0 0-12 0c0 5-2 6-2 6h16s-2-1-2-6Z'], ['path', 'M10 19a2.2 2.2 0 0 0 4 0']],
    minus: [['circle', 12, 12, 10], ['line', 8, 12, 16, 12]],
  };

  const ICON_ALIASES = {
    alert: 'warning',
    key: 'lock',
    document: 'doc',
    magnifier: 'search',
    server: 'database',
    laptop: 'code',
  };

  function fallbackIconName(requested, preferred) {
    const key = String(requested || '').trim().toLowerCase();
    const mapped = ICON_ALIASES[key] || key;
    if (SOLAR_SHAPES[mapped]) return mapped;
    const back = String(preferred || '').trim().toLowerCase();
    return SOLAR_SHAPES[back] ? back : 'info';
  }

  function solarIcon(name, size) {
    const key = fallbackIconName(name, name);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('ol-solar-icon');
    for (const [tag, ...args] of SOLAR_SHAPES[key]) {
      let child;
      if (tag === 'circle') {
        child = document.createElementNS(SVG_NS, 'circle');
        child.setAttribute('cx', String(args[0]));
        child.setAttribute('cy', String(args[1]));
        child.setAttribute('r', String(args[2]));
      } else if (tag === 'ellipse') {
        child = document.createElementNS(SVG_NS, 'ellipse');
        child.setAttribute('cx', String(args[0]));
        child.setAttribute('cy', String(args[1]));
        child.setAttribute('rx', String(args[2]));
        child.setAttribute('ry', String(args[3]));
      } else if (tag === 'line') {
        child = document.createElementNS(SVG_NS, 'line');
        child.setAttribute('x1', String(args[0]));
        child.setAttribute('y1', String(args[1]));
        child.setAttribute('x2', String(args[2]));
        child.setAttribute('y2', String(args[3]));
      } else if (tag === 'rect') {
        child = document.createElementNS(SVG_NS, 'rect');
        child.setAttribute('x', String(args[0]));
        child.setAttribute('y', String(args[1]));
        child.setAttribute('width', String(args[2]));
        child.setAttribute('height', String(args[3]));
        child.setAttribute('rx', String(args[4] || 0));
      } else {
        child = document.createElementNS(SVG_NS, 'path');
        child.setAttribute('d', String(args[0]));
      }
      svg.appendChild(child);
    }
    return svg;
  }

  function iconBase() {
    const configured = document.documentElement?.dataset?.olIcons3dBase;
    if (configured && configured.trim()) return configured.trim().replace(/\/+$/, '');
    const script = document.currentScript
      || Array.from(document.querySelectorAll('script[src]')).find((candidate) =>
        /(?:^|\/)(?:cards|ol-cards)\.js(?:[?#]|$)/.test(candidate.src));
    if (script?.src) {
      let filename = '';
      try {
        filename = new URL(script.src).pathname.split('/').pop() || '';
      } catch {
        filename = script.src.split(/[?#]/)[0].split('/').pop() || '';
      }
      const directory = filename === 'cards.js' ? 'icons3d/' : 'ol-icons3d/';
      return new URL(directory, script.src).href.replace(/\/+$/, '');
    }
    return '/assets/ol-icons3d';
  }

  function iconElement(name, size, preferred) {
    const requested = String(name || '').trim().toLowerCase();
    if (ICONS3D.has(requested)) {
      const img = document.createElement('img');
      img.className = 'ol-icon3d';
      img.src = `${iconBase()}/${requested}.webp`;
      img.width = size;
      img.height = size;
      img.alt = '';
      img.decoding = 'async';
      img.dataset.olIcon = requested;
      img.addEventListener('error', () => {
        const fallback = solarIcon(fallbackIconName(requested, preferred), size);
        fallback.classList.add('ol-icon-fallback');
        fallback.dataset.requestedIcon = requested;
        img.replaceWith(fallback);
      }, { once: true });
      return img;
    }
    const fallback = solarIcon(fallbackIconName(requested, preferred), size);
    fallback.classList.add('ol-icon-fallback');
    if (requested) fallback.dataset.requestedIcon = requested;
    return fallback;
  }

  function cardShell(type, label) {
    const section = node('section', `ol-card ol-card--${type}`);
    section.dataset.olCard = type;
    section.setAttribute('aria-label', label);
    return section;
  }

  function renderSummary(data) {
    const card = cardShell('summary', '信息摘要');
    const hero = node('div', 'ol-card__hero');
    hero.appendChild(iconElement(data.icon || 'bulb', 44, 'bulb'));
    const main = node('div', 'ol-summary__main');
    const title = node('h3', 'ol-card__title');
    appendInline(title, data.title || '摘要');
    main.appendChild(title);
    if (data.meta) appendInline(main.appendChild(node('div', 'ol-card__meta')), data.meta);
    if (data.desc) appendInline(main.appendChild(node('p', 'ol-card__desc')), data.desc);
    if (data.tags.length) {
      const tags = node('div', 'ol-card__tags');
      for (const tag of data.tags) appendInline(tags.appendChild(node('span', 'ol-card__tag')), tag);
      main.appendChild(tags);
    }
    card.append(hero, main);
    return card;
  }

  function renderKpi(items) {
    const card = cardShell('kpi', '关键指标');
    const grid = node('div', 'ol-kpi__grid');
    for (const item of items) {
      const cell = node('article', 'ol-kpi__item');
      cell.dataset.accent = item.accent;
      const head = node('div', 'ol-kpi__head');
      if (item.icon) head.appendChild(iconElement(item.icon, 24, 'chart'));
      appendInline(head.appendChild(node('div', 'ol-kpi__label')), item.label);
      grid.appendChild(cell);
      cell.appendChild(head);
      appendInline(cell.appendChild(node('div', 'ol-kpi__value')), item.value);
      if (item.note) appendInline(cell.appendChild(node('div', 'ol-kpi__note')), item.note);
    }
    card.appendChild(grid);
    return card;
  }

  function renderCards(items) {
    const card = cardShell('cards', '条目卡片');
    const grid = node('div', 'ol-cards__grid');
    for (const item of items) {
      const entry = node('article', 'ol-cards__item');
      const top = node('div', 'ol-cards__top');
      const icon = node('span', 'ol-cards__icon');
      icon.appendChild(iconElement(item.icon || 'book', 28, 'book'));
      top.appendChild(icon);
      const heading = node('div', 'ol-cards__heading');
      const title = node('h3', 'ol-cards__title');
      const href = safeHref(item.url);
      if (href) {
        const link = node('a', 'ol-cards__title-link');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        appendInline(link, item.title);
        const external = node('span', 'ol-cards__external', '↗');
        external.setAttribute('aria-hidden', 'true');
        link.appendChild(external);
        title.appendChild(link);
      } else {
        appendInline(title, item.title);
      }
      heading.appendChild(title);
      if (item.badges.length) {
        const badges = node('div', 'ol-cards__badges');
        for (const badge of item.badges) appendInline(badges.appendChild(node('span', 'ol-cards__badge')), badge);
        heading.appendChild(badges);
      }
      top.appendChild(heading);
      entry.appendChild(top);
      if (item.desc) appendInline(entry.appendChild(node('p', 'ol-cards__desc')), item.desc);
      if (item.meta) appendInline(entry.appendChild(node('div', 'ol-cards__meta')), item.meta);
      grid.appendChild(entry);
    }
    card.appendChild(grid);
    return card;
  }

  function renderSpec(data) {
    const card = cardShell('spec', '规格参数');
    if (data.title || data.badge || data.icon) {
      const header = node('header', 'ol-spec__header');
      if (data.icon) header.appendChild(iconElement(data.icon, 26, 'doc'));
      const copy = node('div', 'ol-spec__heading');
      if (data.title) appendInline(copy.appendChild(node('h3', 'ol-spec__title')), data.title);
      if (data.badge) appendInline(copy.appendChild(node('span', 'ol-spec__badge')), data.badge);
      header.appendChild(copy);
      card.appendChild(header);
    }
    const grid = node('dl', 'ol-spec__grid');
    for (const row of data.rows) {
      const group = node('div', 'ol-spec__row');
      const key = node('dt', 'ol-spec__key');
      appendInline(key, row.key);
      const value = node('dd', 'ol-spec__value');
      appendInline(value, row.value);
      group.append(key, value);
      grid.appendChild(group);
    }
    card.appendChild(grid);
    return card;
  }

  function renderCompare(data) {
    const card = cardShell('compare', '方案对比');
    const grid = node('div', 'ol-compare__grid');
    grid.style.setProperty('--ol-compare-columns', String(data.columns.length));
    for (const column of data.columns) {
      const item = node('article', 'ol-compare__col');
      item.dataset.recommended = column.recommended ? 'true' : 'false';
      const head = node('header', 'ol-compare__head');
      appendInline(head.appendChild(node('h3', 'ol-compare__title')), column.title);
      if (column.recommended) head.appendChild(node('span', 'ol-compare__badge', '推荐'));
      item.appendChild(head);
      const list = node('ul', 'ol-compare__list');
      for (const point of column.points) appendInline(list.appendChild(node('li', '')), point);
      item.appendChild(list);
      grid.appendChild(item);
    }
    card.appendChild(grid);
    return card;
  }

  const STEP_ICONS = {
    done: ['check', '已完成'],
    active: ['sparkle', '进行中'],
    warn: ['warning', '需关注'],
    pending: ['clock', '待处理'],
  };

  function renderSteps(items) {
    const card = cardShell('steps', '步骤时间线');
    const list = node('ol', 'ol-steps__list');
    for (const item of items) {
      const [iconName, stateLabel] = STEP_ICONS[item.status];
      const step = node('li', 'ol-step');
      step.dataset.state = item.status;
      step.setAttribute('aria-label', `${stateLabel}：${item.title}`);
      const marker = node('span', 'ol-step__marker');
      marker.appendChild(solarIcon(iconName, 16));
      const body = node('div', 'ol-step__body');
      if (item.meta) appendInline(body.appendChild(node('div', 'ol-step__meta')), item.meta);
      appendInline(body.appendChild(node('h3', 'ol-step__title')), item.title);
      if (item.desc) appendInline(body.appendChild(node('p', 'ol-step__desc')), item.desc);
      step.append(marker, body);
      list.appendChild(step);
    }
    card.appendChild(list);
    return card;
  }

  const CHECK_ICONS = {
    pass: ['check', '通过'],
    warn: ['warning', '需复核'],
    fail: ['danger', '未通过'],
    skip: ['minus', '已跳过'],
  };

  function renderCheck(items) {
    const card = cardShell('check', '核查清单');
    const list = node('ul', 'ol-check__list');
    for (const item of items) {
      const [iconName, stateLabel] = CHECK_ICONS[item.status];
      const row = node('li', 'ol-check__item');
      row.dataset.status = item.status;
      row.setAttribute('aria-label', `${stateLabel}：${item.title}`);
      const marker = node('span', 'ol-check__marker');
      marker.appendChild(solarIcon(iconName, 16));
      const body = node('div', 'ol-check__body');
      appendInline(body.appendChild(node('div', 'ol-check__title')), item.title);
      if (item.note) appendInline(body.appendChild(node('div', 'ol-check__note')), item.note);
      row.append(marker, body);
      list.appendChild(row);
    }
    card.appendChild(list);
    return card;
  }

  function renderFence(type, data) {
    switch (type) {
      case 'summary': return renderSummary(data);
      case 'kpi': return renderKpi(data);
      case 'cards': return renderCards(data);
      case 'spec': return renderSpec(data);
      case 'compare': return renderCompare(data);
      case 'steps': return renderSteps(data);
      case 'check': return renderCheck(data);
      default: return null;
    }
  }

  function ignored(element) {
    return Boolean(element.closest(IGNORED_SELECTOR));
  }

  function fenceTypeFor(element) {
    const values = [];
    if (element.matches('.code-card')) {
      if (element.classList.contains('code-card--streaming')) return null;
      values.push(element.getAttribute('data-lang') || '', element.getAttribute('data-language') || '');
      const label = element.querySelector('.code-card__lang');
      if (label) {
        values.push(label.textContent || '');
        for (const child of label.querySelectorAll('span')) values.push(child.textContent || '');
      }
      const code = element.querySelector('code');
      if (code) values.push(code.className || '', code.getAttribute('data-lang') || '');
    } else {
      if (element.closest('.code-card') || element.closest('.code-card--streaming')) return null;
      values.push(element.className || '', element.getAttribute('data-lang') || '', element.getAttribute('data-language') || '');
      const code = element.querySelector('code');
      if (code) values.push(code.className || '', code.getAttribute('data-lang') || '', code.getAttribute('data-language') || '');
    }
    for (const value of values) {
      const type = parseFenceType(value);
      if (type) return type;
    }
    return null;
  }

  function fenceText(element) {
    if (element.matches('.code-card')) {
      if (element.dataset.code != null) return element.dataset.code;
      const code = element.querySelector('.code-card__body code, .code-card__body, pre code, code');
      return code ? code.textContent || '' : '';
    }
    return element.textContent || '';
  }

  function processFence(element) {
    if (!element.isConnected || ignored(element) || isStreamingFence(element)) return;
    if (element.matches('pre') && element.closest('.code-card')) return;
    const type = fenceTypeFor(element);
    if (!type) return;
    const raw = fenceText(element);
    if (failedFences.get(element) === raw) return;
    let data = null;
    try {
      data = parseFence(type, raw);
    } catch {
      data = null;
    }
    if (!data) {
      failedFences.set(element, raw);
      return;
    }
    let rendered = null;
    try {
      rendered = renderFence(type, data);
    } catch {
      rendered = null;
    }
    if (!rendered) {
      failedFences.set(element, raw);
      return;
    }
    failedFences.delete(element);
    element.replaceWith(rendered);
  }

  const CALLOUT_META = {
    note: ['info', '说明'],
    tip: ['bulb', '提示'],
    warning: ['warning', '注意'],
    caution: ['danger', '警示'],
    important: ['shield', '重要'],
    summary: ['doc', '摘要'],
  };

  // 上游 0.14.32 Markdown 已把 > [!NOTE] 渲染为 blockquote.md-callout--note，
  // 并在首个子元素给出默认或自定义标题（不同版本使用 __title / __head 两种类名）。
  const CALLOUT_DEFAULT_TITLES = {
    note: ['note', '说明'],
    tip: ['tip', '提示'],
    warning: ['warning', '注意'],
    caution: ['caution', '警示'],
    important: ['important', '重要'],
    summary: ['summary', '摘要'],
  };
  const CALLOUT_KIND_ALIASES = {
    info: 'note',
    hint: 'tip',
    attention: 'warning',
    danger: 'caution',
    error: 'caution',
  };

  function nativeCalloutKind(blockquote) {
    const match = /\bmd-callout--([a-z]+)\b/i.exec(blockquote.className || '');
    if (!match) return null;
    const raw = match[1].toLowerCase();
    const kind = CALLOUT_KIND_ALIASES[raw] || raw;
    return Object.prototype.hasOwnProperty.call(CALLOUT_META, kind) ? kind : null;
  }

  function firstTextNode(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let current;
    while ((current = walker.nextNode())) {
      if (current.data.trim()) return current;
    }
    return null;
  }

  function hasMeaningfulContent(nodes) {
    return nodes.some((node) => {
      if (node.nodeType === Node.TEXT_NODE) return Boolean(node.data.trim());
      return node.nodeType === Node.ELEMENT_NODE && node.localName !== 'br';
    });
  }

  function nativeCalloutTitleSource(blockquote) {
    const head = Array.from(blockquote.children).find((child) => (
      child.classList.contains('md-callout__head') || child.classList.contains('md-callout__title')
    ));
    if (!head) return { head: null, host: null };
    const nested = head.classList.contains('md-callout__head') ? head.querySelector('.md-callout__title') : null;
    return { head, host: nested || head };
  }

  function processNativeCallout(blockquote, kind) {
    const [iconName, defaultTitle] = CALLOUT_META[kind];
    const { head, host } = nativeCalloutTitleSource(blockquote);
    const rawNodes = host ? Array.from(host.childNodes) : [];
    const titleNodes = rawNodes.filter((child) => {
      if (child.nodeType !== Node.ELEMENT_NODE) return true;
      if (child.localName === 'svg' || child.localName === 'img') return false;
      const className = typeof child.className === 'string' ? child.className : '';
      return !/(?:^|[-_])icon(?:$|[-_])/i.test(className);
    });
    const titleText = (host ? host.textContent || '' : '').trim().replace(/\s+/g, ' ');
    const defaults = new Set((CALLOUT_DEFAULT_TITLES[kind] || [defaultTitle]).map((label) => label.toLowerCase()));
    const hasMarkup = titleNodes.some((child) => child.nodeType === Node.ELEMENT_NODE);
    const hasCustomTitle = Boolean(titleText) && (hasMarkup || !defaults.has(titleText.toLowerCase()));

    if (head) head.remove();

    const header = node('header', 'ol-callout__head');
    const icon = solarIcon(iconName, 15);
    icon.classList.add('ol-callout__icon');
    header.appendChild(icon);
    const title = node('span', 'ol-callout__title');
    if (hasCustomTitle) {
      for (const child of titleNodes) title.appendChild(child);
    } else {
      title.textContent = defaultTitle;
    }
    header.appendChild(title);

    blockquote.classList.add('ol-callout');
    for (const className of Array.from(blockquote.classList)) {
      if (className === 'md-callout' || className.startsWith('md-callout--')) blockquote.classList.remove(className);
    }
    blockquote.dataset.olCallout = kind;
    blockquote.dataset.kind = kind;
    blockquote.setAttribute('role', 'note');
    blockquote.setAttribute('aria-label', `${kind.toUpperCase()}: ${title.textContent.trim()}`);
    blockquote.insertBefore(header, blockquote.firstChild);
  }

  function processCallout(blockquote) {
    if (!blockquote.isConnected || ignored(blockquote) || blockquote.hasAttribute('data-ol-callout') || blockquote.querySelector(':scope > .ol-callout__head')) return;
    const nativeKind = nativeCalloutKind(blockquote);
    if (nativeKind) {
      processNativeCallout(blockquote, nativeKind);
      return;
    }
    let first = null;
    for (const child of blockquote.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && child.data.trim()) {
        first = child;
        break;
      }
      if (child.nodeType === Node.ELEMENT_NODE) {
        first = child;
        break;
      }
    }
    if (!first) return;

    let textNode = null;
    let container = null;
    if (first.nodeType === Node.ELEMENT_NODE && first.localName === 'p') {
      container = first;
      textNode = firstTextNode(first);
    } else if (first.nodeType === Node.TEXT_NODE) {
      const paragraph = node('p', '');
      first.replaceWith(paragraph);
      paragraph.appendChild(first);
      container = paragraph;
      textNode = first;
    }
    if (!container || !textNode) return;
    const marker = /^\s*\[!(NOTE|TIP|WARNING|CAUTION|IMPORTANT|SUMMARY)\](?:[ \t]+|$)/i.exec(textNode.data);
    if (!marker) return;
    const kind = marker[1].toLowerCase();
    textNode.data = textNode.data.slice(marker[0].length);
    if (textNode.data.includes('\n')) {
      const parts = textNode.data.split('\n');
      textNode.data = parts.shift();
      let cursor = textNode;
      for (const part of parts) {
        const br = node('br', '');
        cursor.after(br);
        const line = document.createTextNode(part);
        br.after(line);
        cursor = line;
      }
    }

    const [iconName, defaultTitle] = CALLOUT_META[kind];
    const header = node('header', 'ol-callout__head');
    const icon = solarIcon(iconName, 15);
    icon.classList.add('ol-callout__icon');
    header.appendChild(icon);
    const title = node('span', 'ol-callout__title');
    const children = Array.from(container.childNodes);
    const breakIndex = children.findIndex((child) => child.nodeType === Node.ELEMENT_NODE && child.localName === 'br');
    const titleNodes = breakIndex >= 0 ? children.slice(0, breakIndex) : children;
    const bodyNodes = breakIndex >= 0 ? children.slice(breakIndex + 1) : [];
    const hasCustomTitle = hasMeaningfulContent(titleNodes);
    if (hasCustomTitle) {
      for (const child of titleNodes) title.appendChild(child);
    } else {
      title.textContent = defaultTitle;
      for (const child of titleNodes) child.remove();
    }
    if (breakIndex >= 0) children[breakIndex].remove();
    const bodyRemains = hasMeaningfulContent(bodyNodes);
    header.appendChild(title);
    if (!bodyRemains) container.remove();

    blockquote.classList.add('ol-callout');
    blockquote.dataset.olCallout = kind;
    blockquote.dataset.kind = kind;
    blockquote.setAttribute('role', 'note');
    blockquote.setAttribute('aria-label', `${kind.toUpperCase()}: ${title.textContent.trim()}`);
    if (bodyRemains) blockquote.insertBefore(header, container);
    else blockquote.insertBefore(header, blockquote.firstChild);
  }

  function scan() {
    if (!document?.documentElement || document.documentElement.dataset.game === 'on') return;
    const scopes = document.querySelectorAll('.chat, .ol-reading-preview');
    for (const scope of scopes) {
      for (const body of scope.querySelectorAll('.msg.assistant .msg__body')) {
        if (ignored(body)) continue;
        for (const element of body.querySelectorAll('blockquote, .code-card, pre')) {
          if (element.matches('blockquote')) processCallout(element);
          else processFence(element);
        }
      }
    }
  }

  function boot() {
    if (globalThis.__olCardsBooted || !document?.documentElement) return;
    globalThis.__olCardsBooted = true;
    scan();
    if (typeof MutationObserver !== 'function') return;
    let queued = false;
    const schedule = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        scan();
      });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'data-code', 'data-lang', 'data-language', 'data-ol-icons3d-base', 'data-game'],
    });
    globalThis.__olCardsObserver = observer;
  }

  const api = {
    FENCE_TYPES: FENCE_TYPES.slice(),
    ICONS3D: Array.from(ICONS3D),
    splitPipe,
    splitKeyValue,
    parseFenceType,
    parseSummary,
    parseKpi,
    parseCards,
    parseSpec,
    parseCompare,
    parseSteps,
    parseCheck,
    parseFence,
    safeHref,
    tokenizeInline,
    iconBase,
    scan,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  globalThis.OlCards = Object.assign(globalThis.OlCards || {}, api);
  if (typeof document !== 'undefined') boot();
})();
