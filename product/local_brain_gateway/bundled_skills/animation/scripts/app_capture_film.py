#!/usr/bin/env python3
"""Drive a real web app / page, record crisp footage + a millisecond interaction ledger, and auto-compile a
Screen-Studio-grade 3D `.film.html` promo (with optional 60 fps MP4 master) — zero voiceover needed.

    python app_capture_film.py http://127.0.0.1:5173 promo.film.html [--steps steps.json] [--title "Acme Studio"] [--mp4 out/promo.mp4]
    python app_capture_film.py ./dist/index.html launch.film.html --tagline "Zero-latency local-first workspace" --mp4 out/launch.mp4

Why this exists:
  - Hand-faking a product's UI in raw CSS looks synthetic; plain screen recordings sit flat and lifeless.
  - Driving the REAL app while logging exact pointer coordinates, click instants and keystrokes lets `.film.html` wrap
    the real capture in a 3D glass window, anticipate clicks by 0.38 s with smooth spring zoom + 3D perspective tilt,
    draw a crisp vector cursor + click ripple, and fire frame-exact `whoosh` / `click` / `key` / `subDrop` foley.

`steps.json` format (optional — if omitted, auto-discovers interactive buttons/tabs/inputs and performs a clean tour):
  [
    {"action": "wait", "ms": 500},
    {"action": "click", "selector": "button.primary", "label": "Create workspace", "zoom": 1.55},
    {"action": "type", "selector": "input[type=text]", "text": "Q4 Launch Plan", "delayMs": 55},
    {"action": "scroll", "dy": 360, "ms": 700},
    {"action": "hover", "selector": ".chart-card", "ms": 800}
  ]
"""
import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

for _s in (sys.stdout, sys.stderr):
    getattr(_s, "reconfigure", lambda **_: None)(encoding="utf-8", errors="replace")


def ffmpeg_exe():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe() or "ffmpeg"
    except Exception:
        return "ffmpeg"


def launch_browser(p):
    tried = []
    for channel in (None, "chrome", "msedge"):
        try:
            return p.chromium.launch(channel=channel) if channel else p.chromium.launch()
        except Exception as ex:
            tried.append(f"{channel or 'playwright chromium'}: {str(ex).splitlines()[0][:140]}")
    raise SystemExit("app_capture_film.py: no browser could start:\n  " + "\n  ".join(tried))


VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".m4v"}


def analyze_video_motion_ledger(video_path, sample_fps=6):
    """Extract duration, dimensions & localized UI interaction hotspots from an existing desktop/app screen recording."""
    ff = ffmpeg_exe()
    probe = subprocess.run(
        [ff, "-hide_banner", "-i", str(video_path)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    info = probe.stderr or ""
    m_dim = re.search(r"(\d{3,5})x(\d{3,5})", info)
    vw, vh = (int(m_dim.group(1)), int(m_dim.group(2))) if m_dim else (1440, 900)
    m_dur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", info)
    dur = (int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3))) if m_dur else 0.0

    # Downsample to 160x100 grayscale @ 6fps to detect localized UI changes / button clicks / modal reveals
    sw, sh = 160, 100
    raw = subprocess.run(
        [ff, "-v", "error", "-i", str(video_path), "-vf", f"fps={sample_fps},scale={sw}:{sh}", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    ).stdout
    frame_bytes = sw * sh
    n_frames = len(raw) // frame_bytes
    if dur <= 0.0:
        dur = round(max(1.0, n_frames / float(sample_fps)), 3)

    events = []
    if n_frames >= 3:
        frames = np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8).reshape((n_frames, sh, sw)).astype(np.float32)
        diffs = np.abs(frames[1:] - frames[:-1])
        ys = np.linspace(0.08, 0.92, sh, dtype=np.float32)[:, None]
        xs = np.linspace(0.08, 0.92, sw, dtype=np.float32)[None, :]
        last_ev_t = -9.0
        for idx in range(len(diffs)):
            d = diffs[idx]
            changed_ratio = float(np.mean(d > 18.0))
            peak_val = float(np.max(d))
            # Localized UI interaction (0.2% .. 36% of screen changed; >40% is full-page scroll/cut, don't zoom blindly)
            if 0.002 <= changed_ratio <= 0.36 and peak_val >= 28.0:
                t_sec = round((idx + 1) / float(sample_fps), 3)
                if t_sec - last_ev_t < 1.35:
                    continue
                mask = np.maximum(0.0, d - 18.0) ** 2
                tot = float(np.sum(mask))
                if tot <= 1e-3:
                    continue
                nx = float(np.clip(np.sum(mask * xs) / tot, 0.16, 0.84))
                ny = float(np.clip(np.sum(mask * ys) / tot, 0.16, 0.84))
                events.append({"at": t_sec, "kind": "hover", "nx": round(nx, 4), "ny": round(ny, 4), "zoom": 1.44, "label": "UI focus"})
                last_ev_t = t_sec

    if not events and dur >= 1.6:
        events.append({"at": round(dur * 0.35, 3), "kind": "hover", "nx": 0.5, "ny": 0.46, "zoom": 1.32, "label": "Overview"})

    return {
        "title": Path(video_path).stem.replace("-", " ").replace("_", " ").title(),
        "viewport": [vw, vh],
        "fps": 30,
        "duration": round(dur, 3),
        "events": events,
        "cursor": [],
        "showCursor": False,
    }


def ease_in_out(u):
    u = max(0.0, min(1.0, u))
    return 4 * u * u * u if u < 0.5 else 1 - ((-2 * u + 2) ** 3) / 2


def auto_discover_steps(page):
    """Find up to 3 visible interactive targets on the real page when no manual script was supplied."""
    targets = page.evaluate(
        """() => {
            const out = [];
            const seen = new Set();
            const els = document.querySelectorAll('button, [role="tab"], [role="button"], a[href], input:not([type="hidden"])');
            for (const el of els) {
              const r = el.getBoundingClientRect();
              if (r.width < 24 || r.height < 18 || r.top < 0 || r.left < 0) continue;
              if (r.bottom > window.innerHeight || r.right > window.innerWidth) continue;
              const style = getComputedStyle(el);
              if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.2) continue;
              const key = `${Math.round(r.left / 40)}:${Math.round(r.top / 40)}`;
              if (seen.has(key)) continue;
              seen.add(key);
              out.push({
                tag: el.tagName.toLowerCase(),
                type: el.getAttribute('type') || '',
                x: Math.round(r.left + r.width / 2),
                y: Math.round(r.top + r.height / 2),
                label: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 32),
              });
              if (out.length >= 3) break;
            }
            const canScroll = document.documentElement.scrollHeight > window.innerHeight + 120;
            return { targets: out, canScroll };
        }"""
    )
    steps = [{"action": "wait", "ms": 480}]
    for t in targets.get("targets", []):
        if t["tag"] == "input" and t["type"] in ("", "text", "search", "email"):
            steps.append({"action": "click_xy", "x": t["x"], "y": t["y"], "label": t["label"] or "Focus input", "zoom": 1.52})
            steps.append({"action": "type_active", "text": "OpenLumind Studio", "delayMs": 55})
        else:
            steps.append({"action": "click_xy", "x": t["x"], "y": t["y"], "label": t["label"] or "Interact", "zoom": 1.48})
        steps.append({"action": "wait", "ms": 560})
    if targets.get("canScroll"):
        steps.append({"action": "scroll", "dy": 320, "ms": 650})
    steps.append({"action": "wait", "ms": 650})
    return steps


def resolve_locator_center(page, step, vw, vh):
    if "x" in step and "y" in step:
        return float(step["x"]), float(step["y"])
    sel = step.get("selector")
    if not sel:
        return vw * 0.5, vh * 0.5
    loc = page.locator(sel).first
    box = loc.bounding_box(timeout=2500)
    if not box:
        return vw * 0.5, vh * 0.5
    return float(box["x"] + box["width"] / 2.0), float(box["y"] + box["height"] / 2.0)


def record_real_app(target_url, raw_mp4, steps_input=None, vw=1440, vh=900, capture_fps=30):
    """Step-capture the real browser session into `raw_mp4` while recording exact pointer & action timestamps."""
    ff = ffmpeg_exe()
    os.makedirs(os.path.dirname(os.path.abspath(raw_mp4)), exist_ok=True)
    cmd = [
        ff, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "image2pipe", "-vcodec", "mjpeg", "-r", str(capture_fps), "-i", "-",
        "-c:v", "libx264", "-crf", "15", "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        raw_mp4,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    cursor_samples = []
    events = []
    frame_idx = 0
    dt = 1.0 / capture_fps
    cur_x, cur_y = vw * 0.52, vh * 0.58

    def snap_frames(duration_sec, target_xy=None):
        nonlocal frame_idx, cur_x, cur_y
        n = max(1, int(round(duration_sec * capture_fps)))
        sx, sy = cur_x, cur_y
        tx, ty = target_xy if target_xy else (cur_x, cur_y)
        for k in range(n):
            u = ease_in_out((k + 1) / n)
            cur_x = sx + (tx - sx) * u
            cur_y = sy + (ty - sy) * u
            t_sec = round(frame_idx * dt, 4)
            page_ref.mouse.move(cur_x, cur_y)
            page_ref.wait_for_timeout(int(round(1000.0 / capture_fps)))
            jpg = page_ref.screenshot(type="jpeg", quality=94)
            proc.stdin.write(jpg)
            cursor_samples.append([t_sec, round(cur_x / vw, 4), round(cur_y / vh, 4)])
            frame_idx += 1

    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser = launch_browser(p)
            context = browser.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=1)
            page_ref = context.new_page()
            # Hide native OS/DOM hover artifacts if needed; keep real hover states intact via page.mouse.move
            page_ref.goto(target_url, wait_until="load", timeout=20000)
            page_ref.wait_for_timeout(250)
            page_title = page_ref.title() or ""

            steps = steps_input if steps_input else auto_discover_steps(page_ref)
            for st in steps:
                act = str(st.get("action", "wait")).lower()
                try:
                    if act == "wait":
                        snap_frames(max(0.1, float(st.get("ms", 500)) / 1000.0))
                    elif act in ("click", "click_xy"):
                        tx, ty = resolve_locator_center(page_ref, st, vw, vh)
                        move_dur = max(0.28, min(0.62, math.hypot(tx - cur_x, ty - cur_y) / 1400.0 + 0.24))
                        snap_frames(move_dur, (tx, ty))
                        t_hit = round(frame_idx * dt, 4)
                        page_ref.mouse.click(tx, ty)
                        events.append({
                            "at": t_hit, "kind": "click",
                            "nx": round(tx / vw, 4), "ny": round(ty / vh, 4),
                            "zoom": float(st.get("zoom", 1.5)),
                            "label": str(st.get("label", "")),
                        })
                        snap_frames(0.32)
                    elif act == "hover":
                        tx, ty = resolve_locator_center(page_ref, st, vw, vh)
                        snap_frames(0.38, (tx, ty))
                        t_hit = round(frame_idx * dt, 4)
                        events.append({
                            "at": t_hit, "kind": "hover",
                            "nx": round(tx / vw, 4), "ny": round(ty / vh, 4),
                            "zoom": float(st.get("zoom", 1.38)),
                            "label": str(st.get("label", "")),
                        })
                        snap_frames(max(0.25, float(st.get("ms", 650)) / 1000.0))
                    elif act in ("type", "type_active"):
                        if act == "type" and st.get("selector"):
                            tx, ty = resolve_locator_center(page_ref, st, vw, vh)
                            snap_frames(0.34, (tx, ty))
                            t_click = round(frame_idx * dt, 4)
                            page_ref.mouse.click(tx, ty)
                            events.append({"at": t_click, "kind": "click", "nx": round(tx / vw, 4), "ny": round(ty / vh, 4), "zoom": float(st.get("zoom", 1.55))})
                        text = str(st.get("text", ""))
                        delay_s = max(0.035, float(st.get("delayMs", 55)) / 1000.0)
                        for ch in text:
                            t_key = round(frame_idx * dt, 4)
                            page_ref.keyboard.type(ch)
                            events.append({"at": t_key, "kind": "key", "nx": round(cur_x / vw, 4), "ny": round(cur_y / vh, 4)})
                            snap_frames(delay_s)
                        snap_frames(0.35)
                    elif act == "scroll":
                        dy = float(st.get("dy", 320))
                        dur = max(0.25, float(st.get("ms", 650)) / 1000.0)
                        n_scroll = max(2, int(round(dur * capture_fps)))
                        events.append({"at": round(frame_idx * dt, 4), "kind": "scroll", "nx": round(cur_x / vw, 4), "ny": round(cur_y / vh, 4), "zoom": 1.18})
                        for _ in range(n_scroll):
                            page_ref.mouse.wheel(0, dy / n_scroll)
                            snap_frames(dt)
                except Exception as step_err:
                    events.append({"at": round(frame_idx * dt, 4), "kind": "note", "warning": str(step_err)[:120]})

            if frame_idx < capture_fps:
                snap_frames(1.2)
            browser.close()
    finally:
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
    stderr_out = proc.stderr.read() if proc.stderr else b""
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg capture failed ({rc}): {stderr_out.decode('utf-8', 'replace')[:240]}")

    capture_dur = round(frame_idx / capture_fps, 3)
    return {
        "title": page_title,
        "viewport": [vw, vh],
        "fps": capture_fps,
        "duration": capture_dur,
        "events": events,
        "cursor": cursor_samples[::2] if len(cursor_samples) > 120 else cursor_samples,
    }


def build_keyframes_and_cues(ledger, intro_sec=1.35, outro_sec=1.65):
    """Cluster nearby interaction events into smooth 3D camera focus keyframes + frame-exact foley cues."""
    cap_dur = float(ledger["duration"])
    total_dur = round(intro_sec + cap_dur + outro_sec, 2)
    cues = [
        {"at": 0.02, "kind": "subDrop", "gain": 0.95},
        {"at": 0.0, "kind": "drone", "dur": total_dur, "gain": 0.85},
        {"at": round(intro_sec - 0.18, 3), "kind": "whoosh", "dur": 0.48, "gain": 0.9},
    ]
    focus_kfs = []
    clicks = []

    for ev in ledger.get("events", []):
        kind = ev.get("kind")
        film_t = round(intro_sec + float(ev.get("at", 0.0)), 3)
        if kind == "click":
            clicks.append({"at": film_t, "nx": ev["nx"], "ny": ev["ny"], "label": ev.get("label", "")})
            cues.append({"at": film_t, "kind": "click", "gain": 1.0})
        elif kind == "key":
            cues.append({"at": film_t, "kind": "key", "gain": 0.85})

        if kind in ("click", "hover") and ev.get("zoom", 1.0) > 1.05:
            # Merge into previous focus window if within 1.25 s so camera glides smoothly instead of pumping
            if focus_kfs and film_t - focus_kfs[-1]["to"] < 1.25:
                focus_kfs[-1]["to"] = round(film_t + 1.15, 3)
                focus_kfs[-1]["x"] = round((focus_kfs[-1]["x"] + ev["nx"]) / 2.0, 4)
                focus_kfs[-1]["y"] = round((focus_kfs[-1]["y"] + ev["ny"]) / 2.0, 4)
                focus_kfs[-1]["zoom"] = max(focus_kfs[-1]["zoom"], float(ev.get("zoom", 1.48)))
            else:
                focus_kfs.append({
                    "from": film_t,
                    "to": round(film_t + 1.25, 3),
                    "lead": 0.42,
                    "release": 0.55,
                    "x": ev["nx"],
                    "y": ev["ny"],
                    "zoom": float(ev.get("zoom", 1.48)),
                    "tilt": 8.5,
                })
                cues.append({"at": max(0.05, round(film_t - 0.36, 3)), "kind": "whoosh", "dur": 0.42, "gain": 0.72})

    outro_at = round(intro_sec + cap_dur, 3)
    cues.append({"at": max(0.1, round(outro_at - 0.9, 3)), "kind": "riser", "dur": 0.9, "gain": 0.75})
    cues.append({"at": outro_at, "kind": "impact", "gain": 0.9})
    cues.append({"at": round(outro_at + 0.08, 3), "kind": "shimmer", "gain": 0.85})

    shots = [
        {"id": "intro", "name": "Reveal", "from": 0.0, "to": round(intro_sec, 2)},
        {"id": "showcase", "name": "3D Live Tour", "from": round(intro_sec, 2), "to": round(outro_at, 2)},
        {"id": "outro", "name": "Hero Finish", "from": round(outro_at, 2), "to": total_dur},
    ]
    return total_dur, shots, focus_kfs, clicks, cues


def generate_film_html(rel_video, title, tagline, ledger, intro_sec=1.35, outro_sec=1.65, captions_data=None, rel_voice="", rel_bgm=""):
    total_dur, shots, focus_kfs, clicks, cues = build_keyframes_and_cues(ledger, intro_sec=intro_sec, outro_sec=outro_sec)
    words = captions_data.get("words", []) if isinstance(captions_data, dict) else (captions_data if isinstance(captions_data, list) else [])
    assets = [rel_video]
    if rel_voice:
        assets.append(rel_voice)
    meta = {
        "title": title,
        "width": 1920,
        "height": 1080,
        "fps": 60,
        "duration": total_dur,
        "shots": shots,
        "cues": cues,
        "assets": assets,
    }
    if words:
        meta["captions"] = words
    if rel_bgm:
        meta["bgm"] = {"src": rel_bgm, "start": "auto", "gain": 0.72, "duck": True}
    show_cursor = ledger.get("showCursor", bool(ledger.get("cursor")))
    ledger_payload = {
        "introSec": intro_sec,
        "outroAt": round(intro_sec + float(ledger["duration"]), 3),
        "focus": focus_kfs,
        "clicks": clicks,
        "cursor": ledger.get("cursor", []),
        "showCursor": bool(show_cursor),
    }
    esc_title = (title or "Product Showcase").replace("<", "&lt;").replace(">", "&gt;")
    esc_tag = (tagline or "Built for speed, crafted for precision.").replace("<", "&lt;").replace(">", "&gt;")

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>{esc_title}</title>
  <script type="application/film+json">{json.dumps(meta, ensure_ascii=False, indent=2)}</script>
  <style>
    #film-canvas {{
      background: radial-gradient(1200px 720px at 18% 16%, rgba(56, 189, 248, 0.20), transparent 62%),
                  radial-gradient(1000px 680px at 84% 82%, rgba(99, 102, 241, 0.22), transparent 60%),
                  #06080f;
    }}
    .aurora-orb {{
      position: absolute; width: 920px; height: 920px; border-radius: 50%;
      filter: blur(95px); opacity: 0.42; pointer-events: none; will-change: transform;
      background: conic-gradient(from 90deg, #0ea5e9, #6366f1, #14b8a6, #0ea5e9);
    }}
    .deck-shell {{
      position: relative; width: 1500px; height: 940px;
      display: flex; flex-direction: column; transform-style: preserve-3d; will-change: transform, opacity;
    }}
    .deck-shell__url {{
      margin-left: 12px; font-size: 13px; color: rgba(248, 250, 252, 0.48); letter-spacing: 0.02em;
    }}
    .deck-shell__screen {{
      position: relative; flex: 1 1 auto; width: 100%; overflow: hidden; background: #0b0f19;
    }}
    .deck-shell__screen video {{
      width: 100%; height: 100%; object-fit: cover; display: block;
    }}
    .hero-banner {{
      position: absolute; inset: 0; display: flex; flex-direction: column;
      align-items: center; justify-content: center; text-align: center;
      pointer-events: none; z-index: 60; padding: 0 120px;
    }}
    .hero-eyebrow {{
      font-size: 15px; font-weight: 600; letter-spacing: 0.24em; text-transform: uppercase;
      color: #38bdf8; margin-bottom: 18px;
    }}
    .hero-title {{
      font-size: 82px; font-weight: 800; letter-spacing: -0.035em; line-height: 1.06;
      background: linear-gradient(135deg, #ffffff 30%, #94a3b8 100%);
      -webkit-background-clip: text; -webkit-text-fill-color: transparent;
      margin: 0 0 20px;
    }}
    .hero-sub {{
      font-size: 28px; font-weight: 400; color: rgba(248, 250, 252, 0.72); max-width: 980px; margin: 0;
    }}
  </style>
</head>
<body>
  <div id="film-viewport">
    <div id="film-canvas">
      <div class="aurora-orb" id="orb-a" style="left:-220px;top:-260px;"></div>
      <div class="aurora-orb" id="orb-b" style="right:-240px;bottom:-300px;"></div>

      <div class="hero-banner" id="intro-card">
        <div class="hero-eyebrow">PRODUCT FILM</div>
        <h1 class="hero-title"><span class="film-mask-line"><span id="intro-title">{esc_title}</span></span></h1>
        <p class="hero-sub" id="intro-sub">{esc_tag}</p>
      </div>

      <div class="film-rig-3d">
        <div class="film-camera" id="cam-rig" style="display:flex;align-items:center;justify-content:center;">
          <div class="film-window deck-shell" id="app-window">
            <div class="film-window__bar">
              <span class="film-window__dot film-window__dot--r"></span>
              <span class="film-window__dot film-window__dot--y"></span>
              <span class="film-window__dot film-window__dot--g"></span>
              <span class="deck-shell__url">{esc_title}</span>
            </div>
            <div class="deck-shell__screen" id="screen-box">
              <video id="cap-video" src="{rel_video}" muted playsinline preload="auto" data-from="{intro_sec}" data-trim-before="0"></video>
              <div class="film-ripple" id="click-ripple"></div>
              <svg class="film-cursor" id="sim-cursor" viewBox="0 0 28 28" fill="none">
                <path d="M5.5 3.2L22.4 13.6L14.2 15.5L10.3 23.4L5.5 3.2Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round"/>
              </svg>
            </div>
          </div>
        </div>
      </div>

      <div class="hero-banner" id="outro-card" style="opacity:0;">
        <div class="hero-eyebrow">READY NOW</div>
        <h1 class="hero-title">{esc_title}</h1>
        <p class="hero-sub">{esc_tag}</p>
      </div>

      {f'<audio id="vo-audio" src="{rel_voice}" preload="auto" data-from="0"></audio>' if rel_voice else ''}
      <div class="film-caption-bar" id="caption-bar" style="opacity:0;"></div>
      <div class="film-vignette"></div>
    </div>
  </div>

  <script>
    const LEDGER = {json.dumps(ledger_payload, ensure_ascii=False)};
    const SPEC = JSON.parse(document.querySelector('script[type="application/film+json"]').textContent);
    const orbA = document.getElementById('orb-a');
    const orbB = document.getElementById('orb-b');
    const introCard = document.getElementById('intro-card');
    const introTitle = document.getElementById('intro-title');
    const introSub = document.getElementById('intro-sub');
    const outroCard = document.getElementById('outro-card');
    const camRig = document.getElementById('cam-rig');
    const appWin = document.getElementById('app-window');
    const cursorEl = document.getElementById('sim-cursor');
    const rippleEl = document.getElementById('click-ripple');

    function sampleCursor(capSec) {{
      const pts = LEDGER.cursor;
      if (!pts.length) return [0.5, 0.5];
      if (capSec <= pts[0][0]) return [pts[0][1], pts[0][2]];
      const last = pts[pts.length - 1];
      if (capSec >= last[0]) return [last[1], last[2]];
      for (let i = 0; i < pts.length - 1; i++) {{
        if (capSec >= pts[i][0] && capSec <= pts[i + 1][0]) {{
          const u = (capSec - pts[i][0]) / Math.max(1e-4, pts[i + 1][0] - pts[i][0]);
          return [pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u, pts[i][2] + (pts[i + 1][2] - pts[i][2]) * u];
        }}
      }}
      return [last[1], last[2]];
    }}

    window.film.define({{
      ...SPEC,
      render(t, {{ film }}) {{
        // Continuous ambient background drift so no region ever sits frozen
        orbA.style.transform = `translate3d(${{Math.sin(t * 0.55) * 90}}px, ${{Math.cos(t * 0.42) * 65}}px, 0) rotate(${{t * 14}}deg)`;
        orbB.style.transform = `translate3d(${{Math.cos(t * 0.48) * -85}}px, ${{Math.sin(t * 0.38) * -70}}px, 0) rotate(${{-t * 11}}deg)`;

        // Shot 1: Masked Kinetic Intro
        const introIn = film.spring(t, {{ stiffness: 180, damping: 22 }});
        const introOut = film.easeInOutCubic(film.progress(t, LEDGER.introSec - 0.42, LEDGER.introSec + 0.08));
        introCard.style.opacity = String(Math.max(0, 1 - introOut));
        introTitle.style.transform = `translateY(${{(1 - introIn) * 105 - introOut * 48}}%)`;
        introSub.style.opacity = String(film.clamp(film.progress(t, 0.18, 0.65) * (1 - introOut)));
        introSub.style.transform = `translateY(${{(1 - film.easeOutCubic(film.progress(t, 0.18, 0.65))) * 24}}px)`;

        // Shot 2: 3D Window Entrance + Camera Focus Keyframes + Vector Cursor & Ripple
        const winEnter = film.spring(Math.max(0, t - (LEDGER.introSec - 0.32)), {{ stiffness: 145, damping: 20 }});
        const winExit = film.easeInOutCubic(film.progress(t, LEDGER.outroAt - 0.35, LEDGER.outroAt + 0.25));
        const winVis = film.clamp(winEnter * (1 - winExit), 0, 1.05);
        appWin.style.opacity = String(film.clamp(winEnter * 1.15) * (1 - winExit));

        const baseTiltX = (1 - winEnter) * 22 + Math.sin(t * 0.7) * 1.4;
        const baseTiltY = Math.cos(t * 0.55) * 2.2;
        const baseScale = 0.78 + 0.22 * winVis;
        camRig.style.transform = `${{film.cameraFocus3D(t, LEDGER.focus, {{ width: 1500, height: 902 }})}} scale(${{baseScale.toFixed(4)}}) rotateX(${{baseTiltX.toFixed(2)}}deg) rotateY(${{baseTiltY.toFixed(2)}}deg)`;

        const capT = Math.max(0, t - LEDGER.introSec);
        const [nx, ny] = sampleCursor(capT);
        const sx = nx * 1500, sy = ny * 902;
        let clickScale = 1;
        let rippleOp = 0, rippleSc = 0.3, rx = sx, ry = sy;
        for (const c of LEDGER.clicks) {{
          const dt = t - c.at;
          if (dt >= 0 && dt < 0.55) {{
            const u = dt / 0.55;
            rippleOp = Math.max(rippleOp, (1 - u) * 0.92);
            rippleSc = 0.35 + film.easeOutExpo(u) * 1.85;
            rx = c.nx * 1500; ry = c.ny * 902;
          }}
          if (dt >= -0.04 && dt < 0.18) clickScale = 0.84;
        }}
        cursorEl.style.display = LEDGER.showCursor ? "block" : "none";
        cursorEl.style.transform = `translate3d(${{sx.toFixed(1)}}px, ${{sy.toFixed(1)}}px, 0) scale(${{clickScale}})`;
        rippleEl.style.left = `${{rx.toFixed(1)}}px`;
        rippleEl.style.top = `${{ry.toFixed(1)}}px`;
        rippleEl.style.opacity = String(rippleOp);
        rippleEl.style.transform = `scale(${{rippleSc.toFixed(3)}})`;
        const capBar = document.getElementById('caption-bar');
        if (capBar && typeof film.renderWordCaptions === 'function') film.renderWordCaptions(capBar, t);

        // Shot 3: Hero Closing Lockup
        const outroP = film.spring(Math.max(0, t - LEDGER.outroAt), {{ stiffness: 165, damping: 22 }});
        outroCard.style.opacity = String(film.clamp((t - LEDGER.outroAt + 0.1) * 3.2));
        outroCard.style.transform = `scale(${{(0.9 + 0.1 * outroP).toFixed(4)}})`;
      }}
    }});
  </script>
</body>
</html>
"""


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("target", help="URL (http://...), local .html, OR existing desktop/app recording (.mp4/.mov/.webm)")
    ap.add_argument("out_film", help="destination *.film.html path")
    ap.add_argument("--steps", default="", help="JSON file of browser interaction steps")
    ap.add_argument("--ledger", default="", help="optional pre-recorded click/pointer ledger JSON when target is a video")
    ap.add_argument("--captions", default="", help="optional word-timestamp JSON from audio/scripts/voiceover_duck.py")
    ap.add_argument("--voiceover", default="", help="optional voiceover WAV/MP3 path synced with --captions")
    ap.add_argument("--title", default="", help="product / feature headline")
    ap.add_argument("--tagline", default="", help="subtitle / value proposition")
    ap.add_argument("--viewport", default="1440x900", help="capture viewport WxH (default 1440x900)")
    ap.add_argument("--mp4", default="", help="optional path to immediately render the 60fps MP4 master")
    ap.add_argument("--bgm", default="", help="optional BGM audio file (auto-ducked under voiceover & foley)")
    a = ap.parse_args()

    out_film = Path(a.out_film).resolve()
    out_film.parent.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r"\.film\.html$", "", out_film.name, flags=re.I)
    ledger_path = out_film.parent / f"{stem}.ledger.json"

    is_url = bool(re.match(r"^https?://", a.target, re.I))
    target_ext = "" if is_url else Path(a.target).suffix.lower()
    if not is_url and target_ext in VIDEO_EXTS:
        src_vid = Path(a.target).resolve()
        raw_mp4_name = f"{stem}.capture{target_ext}"
        raw_mp4_path = out_film.parent / raw_mp4_name
        if src_vid != raw_mp4_path:
            shutil.copy2(src_vid, raw_mp4_path)
        if a.ledger:
            ledger = json.loads(Path(a.ledger).read_text(encoding="utf-8"))
            if "duration" not in ledger:
                auto_l = analyze_video_motion_ledger(str(raw_mp4_path))
                ledger["duration"] = auto_l["duration"]
        else:
            ledger = analyze_video_motion_ledger(str(raw_mp4_path))
    else:
        target_url = a.target if is_url else Path(a.target).resolve().as_uri()
        raw_mp4_name = f"{stem}.capture.mp4"
        raw_mp4_path = out_film.parent / raw_mp4_name
        vw, vh = (int(x) for x in a.viewport.lower().split("x", 1))
        steps_data = json.loads(Path(a.steps).read_text(encoding="utf-8")) if a.steps else None
        ledger = record_real_app(target_url, str(raw_mp4_path), steps_input=steps_data, vw=vw, vh=vh)

    ledger_path.write_text(json.dumps(ledger, ensure_ascii=False, indent=2), encoding="utf-8")

    captions_data = json.loads(Path(a.captions).read_text(encoding="utf-8")) if a.captions else None
    rel_voice = ""
    if a.voiceover and Path(a.voiceover).is_file():
        vo_src = Path(a.voiceover).resolve()
        rel_voice = f"{stem}.voice{vo_src.suffix.lower()}"
        vo_dst = out_film.parent / rel_voice
        if vo_src != vo_dst:
            shutil.copy2(vo_src, vo_dst)

    rel_bgm = ""
    if a.bgm and Path(a.bgm).is_file():
        bgm_src = Path(a.bgm).resolve()
        rel_bgm = bgm_src.name if bgm_src.parent == out_film.parent else f"{stem}.bgm{bgm_src.suffix.lower()}"
        bgm_dst = out_film.parent / rel_bgm
        if bgm_src != bgm_dst:
            shutil.copy2(bgm_src, bgm_dst)

    title = a.title or ledger.get("title") or stem.replace("-", " ").replace("_", " ").title()
    tagline = a.tagline or "Interactive product experience — captured live in 60fps."
    film_html = generate_film_html(raw_mp4_name, title, tagline, ledger, captions_data=captions_data, rel_voice=rel_voice, rel_bgm=rel_bgm)
    out_film.write_text(film_html, encoding="utf-8")

    summary = {
        "film": str(out_film),
        "capture": str(raw_mp4_path),
        "ledger": str(ledger_path),
        "events": len(ledger.get("events", [])),
        "captureSeconds": ledger["duration"],
        "captionWords": len(captions_data.get("words", [])) if isinstance(captions_data, dict) else 0,
    }
    if a.mp4:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import film_render
        mp4_res = film_render.render_film(str(out_film), a.mp4, bgm_path=a.bgm)
        summary["mp4"] = mp4_res["file"]
    print("APP_CAPTURE_FILM " + json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
