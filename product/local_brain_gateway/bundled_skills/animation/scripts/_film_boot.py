# Standalone browser runtime injected into raw *.film.html pages by film_render.py:
# keeps Playwright's frame-stepped export clock and OfflineAudioContext foley identical to the IDE's live viewer.
"""Standalone browser runtime injected into raw `*.film.html` pages by `film_render.py`.

Mirrors `src/agent/film-runtime.js` + `src/agent/film-synth.js` so a `.film.html` rendered directly via Playwright
has the exact same CSS stage tokens, 3D parallax/camera math, deterministic PRNG and OfflineAudioContext synthesizer.
"""

STANDALONE_FILM_BOOT = r"""
(() => {
  if (window.film && window.film.__ready) return;
  function mulberry32(seed) {
    let a = (seed >>> 0) || 0x6d2b79f5;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const bound = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const progress = (t, from, to) => (to <= from ? (t >= to ? 1 : 0) : bound((t - from) / (to - from), 0, 1));
  const easeOutExpo = (x) => { const t = bound(x); return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); };
  const easeOutCubic = (x) => { const t = bound(x); return 1 - Math.pow(1 - t, 3); };
  const easeInOutCubic = (x) => { const t = bound(x); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  const smoothstep = (x) => { const t = bound(x); return t * t * (3 - 2 * t); };
  function spring(t, { stiffness = 170, damping = 24, mass = 1, velocity = 0 } = {}) {
    if (t <= 0) return 0;
    const m = Math.max(0.01, mass);
    const w0 = Math.sqrt(stiffness / m);
    const zeta = damping / (2 * Math.sqrt(stiffness * m));
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0 - velocity) / wd) * Math.sin(wd * t));
    }
    return 1 - Math.exp(-w0 * t) * (1 + (w0 - velocity) * t);
  }
  function interpolate(t, input, output, ease = easeInOutCubic) {
    if (!Array.isArray(input) || !Array.isArray(output) || input.length < 2) return output?.[0] ?? 0;
    if (t <= input[0]) return output[0];
    const last = input.length - 1;
    if (t >= input[last]) return output[last];
    for (let i = 0; i < last; i++) {
      if (t >= input[i] && t <= input[i + 1]) {
        const u = progress(t, input[i], input[i + 1]);
        return lerp(output[i], output[i + 1], typeof ease === "function" ? ease(u) : u);
      }
    }
    return output[last];
  }
  function cameraFocus3D(t, keyframes = [], { width = 1920, height = 1080 } = {}) {
    let cx = 0.5, cy = 0.5, z = 1, rx = 0, ry = 0;
    for (const kf of keyframes) {
      const enterStart = (kf.from ?? 0) - (kf.lead ?? 0.38);
      const enterEnd = kf.from ?? 0;
      const exitStart = kf.to ?? (enterEnd + (kf.hold ?? 1.4));
      const exitEnd = exitStart + (kf.release ?? 0.52);
      if (t <= enterStart || t >= exitEnd) continue;
      const wIn = spring(Math.max(0, t - enterStart), { stiffness: 150, damping: 22 });
      const wOut = t > exitStart ? 1 - easeInOutCubic(progress(t, exitStart, exitEnd)) : 1;
      const w = bound(wIn * wOut, 0, 1.06);
      const tx = kf.x ?? 0.5, ty = kf.y ?? 0.5;
      cx = lerp(cx, tx, w); cy = lerp(cy, ty, w); z = lerp(z, kf.zoom ?? 1.52, w);
      rx = lerp(rx, kf.tiltX ?? (ty - 0.5) * (kf.tilt ?? 7), w);
      ry = lerp(ry, kf.tiltY ?? (0.5 - tx) * (kf.tilt ?? 9), w);
    }
    const dx = (0.5 - cx) * width * (z - 1), dy = (0.5 - cy) * height * (z - 1);
    return `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0px) scale(${z.toFixed(4)}) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
  }
  function parallax3D(t, {
    from = 0, to = 12, depth = 0, push = 0.08, panX = 0, panY = 0,
    tiltX = 0, tiltY = 0, floatAmp = 6, floatHz = 0.22, overscan = 1.12, ease = "smooth",
  } = {}) {
    const rawU = progress(t, from, to);
    const u = ease === "linear" ? rawU : ease === "out" ? easeOutCubic(rawU) : smoothstep(rawU);
    const depthFactor = 1 + depth * 0.85;
    const scale = Math.max(1, overscan + push * u * Math.max(0.25, depthFactor));
    const swayX = floatAmp ? Math.sin(t * Math.PI * 2 * floatHz + depth * 2.1) * floatAmp * (0.4 + Math.abs(depth)) : 0;
    const swayY = floatAmp ? Math.cos(t * Math.PI * 2 * floatHz * 0.8 + depth * 1.7) * floatAmp * 0.65 * (0.4 + Math.abs(depth)) : 0;
    const dx = lerp(-panX * 0.5, panX * 0.5, u) * depthFactor + swayX;
    const dy = lerp(-panY * 0.5, panY * 0.5, u) * depthFactor + swayY;
    const rx = lerp(-tiltX * 0.5, tiltX * 0.5, u) * (1 + depth * 0.35);
    const ry = lerp(-tiltY * 0.5, tiltY * 0.5, u) * (1 + depth * 0.35);
    return `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0px) scale(${scale.toFixed(4)}) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
  }
  function speedRamp(t, segments = []) {
    if (!segments.length) return t;
    let acc = 0, cursor = 0;
    for (const seg of segments) {
      const s0 = seg.from ?? cursor, s1 = seg.to ?? s0;
      if (t <= s0) return acc + (t - cursor);
      acc += (s0 - cursor);
      const dur = Math.max(0, s1 - s0), rate = Math.max(0.05, Number(seg.speed ?? 1));
      if (t <= s1) { const u = dur > 0 ? (t - s0) / dur : 0; return acc + (seg.curve === "linear" ? u : smoothstep(u)) * dur * rate; }
      acc += dur * rate; cursor = s1;
    }
    return acc + (t - cursor);
  }
  const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function synthOffline(ctx, cues) {
    const master = ctx.createGain(); master.gain.value = 0.95;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.22;
    master.connect(comp).connect(ctx.destination);
    const rev = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 2.5), ir = ctx.createBuffer(2, irLen, ctx.sampleRate), rIr = mulberry32(918273);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < irLen; i++) d[i] = (rIr() * 2 - 1) * Math.pow(1 - i / irLen, 3.3); }
    rev.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.28; rev.connect(wet).connect(master);
    const dry = ctx.createGain(); dry.gain.value = 1.0; dry.connect(master);
    const nLen = Math.floor(ctx.sampleRate * 2.5), noise = ctx.createBuffer(2, nLen, ctx.sampleRate), rNs = mulberry32(20261206);
    for (let c = 0; c < 2; c++) { const d = noise.getChannelData(c); for (let i = 0; i < nLen; i++) d[i] = rNs() * 2 - 1; }
    const sendRev = (node, amt) => { const s = ctx.createGain(); s.gain.value = amt; node.connect(s).connect(rev); };
    cues.forEach((cue, idx) => {
      try {
        const at = Math.max(0, Number(cue.at || 0)), vol = bound(Number(cue.gain ?? 1), 0, 2.5), kind = String(cue.kind || "whoosh"), rand = mulberry32(1009 + idx * 7919);
        if (kind === "subDrop" || kind === "sub-drop" || kind === "sub_drop") {
          const dur = Number(cue.dur || 1.35), osc = ctx.createOscillator(), g = ctx.createGain();
          osc.type = "sine"; osc.frequency.setValueAtTime(Number(cue.fromFreq || 92), at); osc.frequency.exponentialRampToValueAtTime(Number(cue.toFreq || 38), at + dur);
          g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.42 * vol, at + 0.012); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
          osc.connect(g).connect(dry); sendRev(g, 0.18); osc.start(at); osc.stop(at + dur + 0.05);
        } else if (kind === "impact" || kind === "hit") {
          const dur = Number(cue.dur || 0.95), osc = ctx.createOscillator(), og = ctx.createGain();
          osc.type = "sine"; osc.frequency.setValueAtTime(118, at); osc.frequency.exponentialRampToValueAtTime(42, at + 0.32);
          og.gain.setValueAtTime(0.0001, at); og.gain.linearRampToValueAtTime(0.50 * vol, at + 0.005); og.gain.exponentialRampToValueAtTime(0.0008, at + dur);
          osc.connect(og).connect(dry); sendRev(og, 0.48); osc.start(at); osc.stop(at + dur + 0.05);
          const ns = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), ng = ctx.createGain();
          ns.buffer = noise; bp.type = "lowpass"; bp.frequency.setValueAtTime(3800, at); bp.frequency.exponentialRampToValueAtTime(260, at + 0.18);
          ng.gain.setValueAtTime(0.28 * vol, at); ng.gain.exponentialRampToValueAtTime(0.0008, at + 0.22);
          ns.connect(bp).connect(ng).connect(dry); sendRev(ng, 0.65); ns.start(at, rand() * 0.8); ns.stop(at + 0.26);
        } else if (kind === "whoosh") {
          const dur = Number(cue.dur || 0.46), ns = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
          ns.buffer = noise; bp.type = "bandpass"; bp.Q.value = 0.85;
          bp.frequency.setValueAtTime(260, at); bp.frequency.exponentialRampToValueAtTime(2900, at + dur * 0.58); bp.frequency.exponentialRampToValueAtTime(420, at + dur);
          g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.18 * vol, at + dur * 0.42); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
          ns.connect(bp).connect(g).connect(dry); sendRev(g, 0.42); ns.start(at, rand() * 0.6); ns.stop(at + dur + 0.05);
        } else if (kind === "riser") {
          const dur = Number(cue.dur || 1.6), ns = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
          ns.buffer = noise; bp.type = "bandpass"; bp.Q.value = 1.6; bp.frequency.setValueAtTime(220, at); bp.frequency.exponentialRampToValueAtTime(5200, at + dur);
          g.gain.setValueAtTime(0.0005, at); g.gain.exponentialRampToValueAtTime(0.24 * vol, at + dur * 0.96); g.gain.linearRampToValueAtTime(0.0001, at + dur + 0.02);
          ns.connect(bp).connect(g).connect(dry); sendRev(g, 0.55); ns.start(at, 0); ns.stop(at + dur + 0.05);
        } else if (kind === "drone" || kind === "pad") {
          const dur = Number(cue.dur || 6.0), notes = Array.isArray(cue.notes) && cue.notes.length ? cue.notes : [38, 45, 50, 57, 64];
          const lp = ctx.createBiquadFilter(), g = ctx.createGain();
          lp.type = "lowpass"; lp.Q.value = 0.6; lp.frequency.setValueAtTime(320, at); lp.frequency.exponentialRampToValueAtTime(1850, at + dur * 0.55); lp.frequency.exponentialRampToValueAtTime(480, at + dur);
          const atk = Math.min(1.4, dur * 0.25), rel = Math.min(1.8, dur * 0.3);
          g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.11 * vol, at + atk); g.gain.setValueAtTime(0.11 * vol, Math.max(at + atk, at + dur - rel)); g.gain.linearRampToValueAtTime(0.0001, at + dur);
          lp.connect(g).connect(dry); sendRev(g, 0.72);
          notes.forEach((m, ni) => {
            for (const [tp, det, lv] of [["sine", -5, 0.85], ["triangle", 6, 0.38], ["sawtooth", -2, 0.14]]) {
              const o = ctx.createOscillator(), vg = ctx.createGain();
              o.type = tp; o.frequency.value = midiFreq(m); o.detune.value = det + (ni % 2 ? 3 : -3); vg.gain.value = lv / Math.sqrt(notes.length);
              o.connect(vg).connect(lp); o.start(at); o.stop(at + dur + 0.08);
            }
          });
        } else if (kind === "shimmer" || kind === "chime") {
          const base = cue.note || 74;
          [0, 4, 7, 14].forEach((step, si) => {
            const t0 = at + si * 0.048, o = ctx.createOscillator(), g = ctx.createGain();
            o.type = "sine"; o.frequency.value = midiFreq(base + step);
            g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.085 * vol, t0 + 0.006); g.gain.exponentialRampToValueAtTime(0.0005, t0 + 1.45);
            o.connect(g).connect(dry); sendRev(g, 0.68); o.start(t0); o.stop(t0 + 1.5);
          });
        } else if (kind === "click" || kind === "key" || kind === "type") {
          const pulses = kind === "click" ? [[0, 3100, 0.12], [0.058, 2450, 0.07]] : [[0, 2100 + rand() * 950, 0.06 + rand() * 0.03]];
          for (const [dt, f, gv] of pulses) {
            const ns = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
            ns.buffer = noise; bp.type = "bandpass"; bp.Q.value = 1.8; bp.frequency.value = f;
            g.gain.setValueAtTime(gv * vol, at + dt); g.gain.exponentialRampToValueAtTime(0.0005, at + dt + 0.024);
            ns.connect(bp).connect(g).connect(dry); ns.start(at + dt, rand() * 0.6); ns.stop(at + dt + 0.032);
          }
        }
      } catch {}
    });
  }
  function bufToWavB64(buffer) {
    const numCh = buffer.numberOfChannels, rate = buffer.sampleRate, frames = buffer.length, blockAlign = numCh * 2, dataBytes = frames * blockAlign;
    const out = new ArrayBuffer(44 + dataBytes), v = new DataView(out);
    const ws = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    ws(0, "RIFF"); v.setUint32(4, 36 + dataBytes, true); ws(8, "WAVE"); ws(12, "fmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, numCh, true); v.setUint32(24, rate, true);
    v.setUint32(28, rate * blockAlign, true); v.setUint16(32, blockAlign, true); v.setUint16(34, 16, true);
    ws(36, "data"); v.setUint32(40, dataBytes, true);
    const chans = Array.from({ length: numCh }, (_, c) => buffer.getChannelData(c));
    let off = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) { const s = bound(chans[c][i], -1, 1); v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true); off += 2; }
    }
    const u8 = new Uint8Array(out); let bin = "";
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  const state = { width: 1920, height: 1080, fps: 60, duration: 12, shots: [], cues: [], renderFn: null, time: 0 };
  let styleMounted = false;
  function ensureTokensStyle() {
    if (styleMounted) return;
    const root = document.head || document.documentElement;
    if (!root) return;
    styleMounted = true;
    const style = document.createElement("style");
    style.id = "openlumind-standalone-film-tokens";
    style.textContent = `
      :root { --film-w: 1920px; --film-h: 1080px; --film-bg: #07090e; --film-fg: #f8fafc; --film-accent: #38bdf8; --film-glass: rgba(17,22,34,0.76); --film-border: rgba(255,255,255,0.11); }
      html, body { margin:0; padding:0; width:100%; height:100%; overflow:hidden; background:#050608; color:var(--film-fg); font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; -webkit-font-smoothing:antialiased; }
      #film-canvas, .film-stage { position:relative; width:var(--film-w); height:var(--film-h); background:var(--film-bg); overflow:hidden; transform-origin:0 0; box-sizing:border-box; }
      .film-rig-3d { position:absolute; inset:0; perspective:1600px; transform-style:preserve-3d; display:flex; align-items:center; justify-content:center; }
      .film-camera { position:relative; width:100%; height:100%; transform-style:preserve-3d; }
      .film-window { border-radius:18px; background:var(--film-glass); backdrop-filter:blur(24px); border:1px solid var(--film-border); box-shadow:0 40px 110px rgba(0,0,0,0.68); overflow:hidden; }
      .film-window__bar { height:38px; display:flex; align-items:center; gap:8px; padding:0 16px; background:rgba(255,255,255,0.03); border-bottom:1px solid var(--film-border); }
      .film-window__dot { width:11px; height:11px; border-radius:50%; }
      .film-window__dot--r { background:#ff5f56; } .film-window__dot--y { background:#ffbd2e; } .film-window__dot--g { background:#27c93f; }
      .film-mask-line { overflow:hidden; display:block; } .film-mask-line > span { display:inline-block; }
      .film-grad-text { background:linear-gradient(135deg,#ffffff 35%,#93c5fd 78%,#818cf8 100%); -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent; }
      .film-vignette { pointer-events:none; position:absolute; inset:0; z-index:90; background:radial-gradient(circle at 50% 50%, transparent 56%, rgba(0,0,0,0.52) 100%); }
      .film-parallax-scene { position:absolute; inset:0; overflow:hidden; perspective:1500px; transform-style:preserve-3d; }
      .film-parallax-layer { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; transform-origin:center center; will-change:transform,opacity,filter; pointer-events:none; }
      .film-light-sweep { pointer-events:none; position:absolute; inset:-25%; z-index:82; mix-blend-mode:screen; background:linear-gradient(112deg, transparent 36%, rgba(255,255,255,0.14) 50%, transparent 64%); will-change:transform,opacity; }
      .film-cursor { pointer-events:none; position:absolute; left:0; top:0; width:28px; height:28px; z-index:85; filter:drop-shadow(0 6px 14px rgba(0,0,0,0.55)); }
      .film-ripple { pointer-events:none; position:absolute; width:56px; height:56px; margin:-28px 0 0 -28px; border-radius:50%; border:2px solid var(--film-accent); opacity:0; z-index:84; }
    `;
    root.insertBefore(style, root.firstChild);
  }
  ensureTokensStyle();
  document.addEventListener("DOMContentLoaded", ensureTokensStyle, { once: true });

  function fitViewport() {
    ensureTokensStyle();
    const stage = document.getElementById("film-canvas") || document.querySelector(".film-stage");
    if (!stage) return;
    stage.style.setProperty("--film-w", state.width + "px");
    stage.style.setProperty("--film-h", state.height + "px");
    stage.style.width = state.width + "px";
    stage.style.height = state.height + "px";
    const scale = Math.min((window.innerWidth || state.width) / state.width, (window.innerHeight || state.height) / state.height);
    stage.style.transform = `scale(${scale.toFixed(6)})`;
  }

  function shotAt(t) {
    for (let i = 0; i < state.shots.length; i++) {
      const s = state.shots[i];
      if (t >= s.from && t < s.to) return { index: i, ...s, shotTime: t - s.from, shotProgress: progress(t, s.from, s.to) };
    }
    if (state.shots.length && t >= state.shots[state.shots.length - 1].from) {
      const i = state.shots.length - 1, s = state.shots[i];
      return { index: i, ...s, shotTime: t - s.from, shotProgress: 1 };
    }
    return null;
  }

  function seekSync(sec) {
    state.time = bound(sec, 0, state.duration);
    fitViewport();
    try { for (const a of document.getAnimations()) { a.pause(); a.currentTime = state.time * 1000; } } catch {}
    let seekingVideo = false;
    for (const v of document.querySelectorAll("video")) {
      try {
        v.pause();
        const clipFrom = Number(v.dataset.from || 0), trimBefore = Number(v.dataset.trimBefore || 0), spd = Math.max(0.1, Number(v.dataset.speed || 1));
        const target = Math.max(0, trimBefore + (state.time - clipFrom) * spd);
        if (Math.abs((v.currentTime || 0) - target) > 0.008 && v.readyState >= 1) {
          v.currentTime = target;
          seekingVideo = true;
        }
      } catch {}
    }
    if (typeof state.renderFn === "function") {
      state.renderFn(state.time, {
        frame: Math.round(state.time * state.fps), fps: state.fps, width: state.width, height: state.height,
        duration: state.duration, progress: state.duration > 0 ? state.time / state.duration : 0,
        shot: shotAt(state.time), film: window.film,
      });
    }
    return seekingVideo;
  }

  window.__openlumindFilmSeek = seekSync;
  window.__openlumindFilmState = () => ({ width: state.width, height: state.height, fps: state.fps, duration: state.duration, shots: state.shots, cues: state.cues, bgm: state.bgm || null });
  window.__openlumindFilmRenderAudio = async (sr = 48000) => {
    const Ctor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctor || !state.cues.length) return "";
    const offline = new Ctor(2, Math.ceil((state.duration + 0.5) * sr), sr);
    synthOffline(offline, state.cues);
    return bufToWavB64(await offline.startRendering());
  };
  const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);
  function ensureCaptionTokens() {
    if (document.getElementById("openlumind-caption-tokens") || !document.head) return;
    const st = document.createElement("style");
    st.id = "openlumind-caption-tokens";
    st.textContent = `.film-caption-bar{pointer-events:none;position:absolute;left:0;right:0;bottom:54px;z-index:88;display:flex;justify-content:center;padding:0 96px}.film-caption-pill{display:inline-flex;flex-wrap:wrap;align-items:baseline;justify-content:center;gap:6px 10px;padding:14px 28px;border-radius:999px;background:rgba(10,14,24,0.78);backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,0.14);box-shadow:0 18px 48px rgba(0,0,0,0.52);font-size:30px;font-weight:600;line-height:1.35}.film-word{display:inline-block;color:rgba(248,250,252,0.56)}.film-word--past{color:rgba(248,250,252,0.92)}.film-word--active{color:#38bdf8;text-shadow:0 0 22px rgba(56,189,248,0.45)}`;
    document.head.appendChild(st);
  }
  function speechSegmentsFromCaptions(words = [], mergeGap = 0.42) {
    const out = [];
    for (const w of Array.isArray(words) ? words : []) {
      const s = Number(w?.start ?? w?.from), e = Number(w?.end ?? w?.to);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
      if (out.length && s - out[out.length - 1].to <= mergeGap) out[out.length - 1].to = Math.max(out[out.length - 1].to, e);
      else out.push({ from: s, to: e, amount: 0.58 });
    }
    return out;
  }
  function wordCaptionState(t, words = [], opts = {}) {
    ensureCaptionTokens();
    const clean = (Array.isArray(words) ? words : []).map((w) => ({ word: String(w?.word ?? w?.text ?? "").trim(), start: Number(w?.start ?? w?.from ?? 0), end: Number(w?.end ?? w?.to ?? 0) })).filter((w) => w.word && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start);
    const maxUnits = Number(opts.maxUnitsPerLine ?? 10), gapBreak = Number(opts.gapBreakSec ?? 0.55), holdTail = Number(opts.holdTail ?? 0.28);
    const phrases = []; let cur = [], units = 0;
    const flush = () => { if (!cur.length) return; phrases.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur }); cur = []; units = 0; };
    for (const w of clean) {
      const prev = cur[cur.length - 1];
      const cost = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(w.word) ? Math.max(1, w.word.length * 0.85) : 1.4;
      if (prev && (w.start - prev.end > gapBreak || units + cost > maxUnits || /[。！？.!?;；]$/.test(prev.word))) flush();
      cur.push(w); units += cost;
    }
    flush();
    const active = phrases.find((p) => t >= p.start - 0.06 && t <= p.end + holdTail);
    if (!active) return { visible: false, phrase: null, activeIndex: -1, html: "" };
    let activeIndex = -1;
    const spans = active.words.map((w, idx) => {
      const isNow = t >= w.start - 0.02 && t <= w.end + 0.06, isPast = t > w.end + 0.06;
      if (isNow) activeIndex = idx;
      const lift = isNow ? spring(Math.max(0, t - w.start + 0.02), { stiffness: 260, damping: 20 }) : 0;
      const cls = isNow ? "film-word film-word--active" : isPast ? "film-word film-word--past" : "film-word";
      const noGap = /[\u4e00-\u9fff\u3040-\u30ff]/.test(w.word);
      return `<span class="${cls}" style="${noGap ? "margin:0 -3px;" : ""}transform:translateY(${(-4 * lift).toFixed(2)}px) scale(${(1 + 0.08 * lift).toFixed(3)})">${escHtml(w.word)}</span>`;
    });
    return { visible: true, phrase: active, activeIndex, html: `<div class="film-caption-pill">${spans.join(" ")}</div>` };
  }
  function renderWordCaptions(el, t, words = null, opts = {}) {
    if (!el) return null;
    const st = wordCaptionState(t, Array.isArray(words) ? words : (state.captions || []), opts);
    el.style.opacity = st.visible ? "1" : "0";
    if (el.__lastCapHtml !== st.html) { el.__lastCapHtml = st.html; el.innerHTML = st.html; }
    return st;
  }
  function bgmDuckGainAt(t) {
    const baseGain = typeof state.bgm === "object" && state.bgm?.gain != null ? Number(state.bgm.gain) : 0.76;
    let g = bound(baseGain, 0, 1);
    for (const c of state.cues) {
      const k = String(c.kind || "");
      if (k !== "impact" && k !== "hit" && k !== "subDrop" && k !== "sub-drop") continue;
      const dt = t - Number(c.at || 0);
      if (dt >= -0.04 && dt <= 0.62) {
        const att = dt < 0.03 ? smoothstep((dt + 0.04) / 0.07) : 1 - smoothstep((dt - 0.03) / 0.59);
        g = Math.min(g, baseGain * (1 - 0.48 * att));
      }
    }
    const speechSegs = (Array.isArray(state.bgm?.speech) && state.bgm.speech.length) ? state.bgm.speech : (state.speechSegments || []);
    for (const seg of speechSegs) {
      const s0 = Number(seg.from ?? 0), s1 = Number(seg.to ?? 0);
      if (s1 <= s0 || t < s0 - 0.08 || t > s1 + 0.34) continue;
      const env = t < s0 ? smoothstep((t - (s0 - 0.08)) / 0.08) : t <= s1 ? 1 : 1 - smoothstep((t - s1) / 0.34);
      g = Math.min(g, baseGain * (1 - bound(Number(seg.amount ?? 0.58), 0.15, 0.85) * env));
    }
    return bound(g, 0, 1);
  }
  window.film = {
    __ready: true, clamp: bound, lerp, progress, easeOutExpo, easeOutCubic, easeInOutCubic, smoothstep, spring, interpolate, cameraFocus3D, parallax3D, wordCaptionState, renderWordCaptions, bgmDuckGainAt, speedRamp, mulberry32,
    cue(at, kind, opts = {}) { state.cues.push({ at, kind, ...opts }); return window.film; },
    define(spec = {}) {
      if (Array.isArray(spec.captions)) { state.captions = spec.captions.slice(); state.speechSegments = speechSegmentsFromCaptions(state.captions); }
      if (spec.width) state.width = Number(spec.width) || state.width;
      if (spec.height) state.height = Number(spec.height) || state.height;
      if (spec.fps) state.fps = Number(spec.fps) || state.fps;
      if (spec.duration) state.duration = Number(spec.duration) || state.duration;
      if (spec.bgm !== undefined) state.bgm = spec.bgm;
      if (Array.isArray(spec.shots)) state.shots = spec.shots.map((s, i) => ({ id: s.id || `shot-${i+1}`, name: s.name || `Shot ${i+1}`, from: Number(s.from ?? 0), to: Number(s.to ?? state.duration) }));
      if (Array.isArray(spec.cues)) state.cues = spec.cues.slice();
      if (typeof spec.render === "function") state.renderFn = spec.render;
      fitViewport();
      return window.film;
    },
  };
})();
"""
