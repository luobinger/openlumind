#!/usr/bin/env python3
"""Intelligent non-speech video editor: visual-saliency highlight selection, gimbal-smoothed 9:16 subject-tracking
reframe, musical beat-snapped cutting, automatic trailer foley, and optional `.film.html` kinetic wrapper.

    python smart_edit.py raw.mp4 out/reel.mp4 --aspect 9:16 --target-duration 15 [--bgm track.mp3] [--title "LAUNCH 2026"]
    python smart_edit.py a.mp4 b.mp4 out/montage.mp4 --aspect 16:9 --bgm track.wav --film out/montage.film.html

Why this exists:
  1. Promo reels, B-roll, travel clips, gameplay and product captures often have NO speech — transcript-only editors go blind.
     Here every clip is scanned at 8 fps for hard cuts, local motion energy, edge sharpness and healthy exposure so dead air,
     black frames and static holds are dropped automatically.
  2. Center-cropping 16:9 -> 9:16 slices off people and UI action near the sides. `smart_edit.py` computes the per-frame
     motion + detail saliency centroid along the crop axis, applies a bidirectional Gaussian gimbal filter + velocity clamp,
     and compiles a smooth dynamic FFmpeg `crop` expression directly on the full-resolution source frames.
  3. With `--bgm`, cuts snap to real kick/transient timestamps (same spectral-flux detector as `audio/scripts/beat_detect.py`);
     without `--bgm` (or with `--foley`), frame-exact `whoosh` / `impact` / `subDrop` sound design is synthesized at every cut.
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np


def ffmpeg_exe():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe() or "ffmpeg"
    except Exception:
        return "ffmpeg"


def even(n):
    return max(2, int(round(float(n) / 2.0)) * 2)


def probe_video(ff, path):
    err = subprocess.run([ff, "-hide_banner", "-i", path], capture_output=True, text=True, errors="replace").stderr
    dur = 0.0
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if m:
        dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    w, h, fps, has_audio = 1920, 1080, 30.0, False
    for line in err.splitlines():
        if "Stream #" not in line:
            continue
        if "Video:" in line and "attached pic" not in line:
            sz = re.search(r"(\d{2,5})x(\d{2,5})", line)
            if sz:
                w, h = int(sz.group(1)), int(sz.group(2))
            fr = re.search(r"([\d.]+)\s*fps", line)
            if fr:
                fps = float(fr.group(1))
        elif "Audio:" in line:
            has_audio = True
    return {"path": os.path.abspath(path), "duration": dur, "width": w, "height": h, "fps": fps, "has_audio": has_audio}


def decode_analysis_frames(ff, path, width, height, scan_fps=8, max_dim=192):
    scale = min(1.0, max_dim / max(width, height, 1))
    sw, sh = even(width * scale), even(height * scale)
    r = subprocess.run(
        [ff, "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:v:0",
         "-vf", f"fps={scan_fps},scale={sw}:{sh},format=gray", "-f", "rawvideo", "-"],
        capture_output=True,
    )
    if r.returncode != 0 or not r.stdout:
        return np.zeros((0, sh, sw), dtype=np.float32), scan_fps
    frame_bytes = sw * sh
    n = len(r.stdout) // frame_bytes
    frames = np.frombuffer(r.stdout[: n * frame_bytes], dtype=np.uint8).reshape(n, sh, sw).astype(np.float32) / 255.0
    return frames, scan_fps


def analyze_visual_saliency(frames, scan_fps=8):
    """Per-frame saliency score + normalized (cx, cy) subject centroid + scene-cut indices."""
    n = frames.shape[0]
    if n == 0:
        return np.zeros(0), np.full(0, 0.5), np.full(0, 0.5), [], np.zeros(0, dtype=bool)
    _, h, w = frames.shape

    # Spatial edge detail (Sobel-like finite difference) + temporal motion energy
    gx = np.abs(np.diff(frames, axis=2, prepend=frames[:, :, :1]))
    gy = np.abs(np.diff(frames, axis=1, prepend=frames[:, :1, :]))
    edges = 0.5 * (gx + gy)
    motion = np.abs(np.diff(frames, axis=0, prepend=frames[:1]))

    # Scene cuts: sudden jump in global frame difference well above neighbours
    frame_diff = motion.mean(axis=(1, 2))
    med = float(np.median(frame_diff)) if n > 2 else 0.0
    cuts = [i for i in range(2, n - 1) if frame_diff[i] > max(0.18, med * 3.8) and frame_diff[i] > frame_diff[i - 1] * 1.6]

    # Exposure health: mark near-black (< 0.045) or completely blown-out (> 0.97) frames so highlight windows never include black leader/tail
    lum = frames.mean(axis=(1, 2))
    valid_mask = (lum >= 0.045) & (lum <= 0.975)
    exposure_ok = np.clip(lum / 0.08, 0.0, 1.0) * np.clip((0.98 - lum) / 0.08, 0.0, 1.0) * valid_mask.astype(np.float32)

    motion_score = np.clip(frame_diff / 0.045, 0.0, 1.6)
    detail_score = np.clip(edges.mean(axis=(1, 2)) / 0.05, 0.0, 1.2)
    scores = (0.62 * motion_score + 0.38 * detail_score) * exposure_ok

    # Subject saliency map = motion * 2.4 + edges * 0.6 + subtle center prior (prevents locking onto border noise)
    xs = np.linspace(0.0, 1.0, w, dtype=np.float32)
    ys = np.linspace(0.0, 1.0, h, dtype=np.float32)
    prior_x = 1.0 - 0.28 * ((xs - 0.5) * 2.0) ** 2
    prior_y = 1.0 - 0.28 * ((ys - 0.5) * 2.0) ** 2
    sal = (motion * 2.4 + edges * 0.55 + 1e-4) * prior_y[None, :, None] * prior_x[None, None, :]

    total = sal.sum(axis=(1, 2)) + 1e-8
    cx = (sal.sum(axis=1) * xs[None, :]).sum(axis=1) / total
    cy = (sal.sum(axis=2) * ys[None, :]).sum(axis=1) / total
    # Also treat black<->bright transitions as hard boundaries so no clip spans across a black gap
    black_edges = [i for i in range(1, n) if bool(valid_mask[i]) != bool(valid_mask[i - 1])]
    all_cuts = sorted(set(cuts + black_edges))
    return scores.astype(np.float32), cx.astype(np.float32), cy.astype(np.float32), all_cuts, valid_mask


def smooth_gimbal_track(centers, scan_fps=8, sigma_sec=0.75, max_vel_per_sec=0.28):
    """Gaussian zero-phase smoothing + velocity limiter so 9:16 reframe glides like a motorized gimbal, never jittering."""
    if centers.size <= 2:
        return np.full_like(centers, float(centers.mean()) if centers.size else 0.5)
    radius = max(1, int(round(sigma_sec * scan_fps * 2.5)))
    kx = np.arange(-radius, radius + 1, dtype=np.float32)
    kernel = np.exp(-0.5 * (kx / max(0.5, sigma_sec * scan_fps)) ** 2)
    kernel /= kernel.sum()
    padded = np.pad(centers, (radius, radius), mode="edge")
    sm = np.convolve(padded, kernel, mode="valid")
    max_step = max_vel_per_sec / scan_fps
    out = np.empty_like(sm)
    out[0] = sm[0]
    for i in range(1, sm.size):
        delta = float(np.clip(sm[i] - out[i - 1], -max_step, max_step))
        out[i] = out[i - 1] + delta
    return out


def select_highlight_clips(sources_analysis, target_duration=15.0, beat_durations=None):
    """Pick the highest-saliency non-overlapping segments across one or more input videos."""
    candidates = []
    for src_idx, item in enumerate(sources_analysis):
        info = item["info"]
        scores = item["scores"]
        valid_mask = item["valid_mask"]
        fps = item["scan_fps"]
        cuts = [0] + item["cuts"] + [scores.size]
        for s_i in range(len(cuts) - 1):
            a_f, b_f = cuts[s_i], cuts[s_i + 1]
            # Trim any invalid/black frames at shot edges; skip purely black spans
            while a_f < b_f and not valid_mask[a_f]:
                a_f += 1
            while b_f > a_f and not valid_mask[b_f - 1]:
                b_f -= 1
            seg_sec = (b_f - a_f) / fps
            if seg_sec < 1.2 or float(valid_mask[a_f:b_f].mean()) < 0.9:
                continue
            # Slide a window (2.2s .. 4.2s) inside each continuous camera shot
            win_sec = min(seg_sec, 3.2)
            win_f = max(4, int(round(win_sec * fps)))
            step_f = max(2, win_f // 2)
            for start_f in range(a_f, max(a_f + 1, b_f - win_f + 1), step_f):
                end_f = min(b_f, start_f + win_f)
                sc = float(scores[start_f:end_f].mean())
                candidates.append({
                    "src_idx": src_idx,
                    "path": info["path"],
                    "info": info,
                    "start": round(start_f / fps, 3),
                    "end": round(end_f / fps, 3),
                    "dur": round((end_f - start_f) / fps, 3),
                    "score": sc,
                    "start_f": start_f,
                    "end_f": end_f,
                    "shot_end_f": b_f,
                })

    if not candidates:
        # Fallback if clip is very short (< 1.2 s)
        info = sources_analysis[0]["info"]
        d = max(0.5, min(target_duration, info["duration"]))
        return [{"src_idx": 0, "path": info["path"], "info": info, "start": 0.0, "end": d, "dur": d, "score": 1.0, "start_f": 0, "end_f": max(1, int(d * 8))}]

    candidates.sort(key=lambda c: -c["score"])
    picked = []
    acc = 0.0
    for c in candidates:
        if acc >= target_duration - 0.35:
            break
        # Reject overlap with already picked clips from the same file
        if any(p["src_idx"] == c["src_idx"] and not (c["end"] <= p["start"] + 0.2 or c["start"] >= p["end"] - 0.2) for p in picked):
            continue
        want_dur = c["dur"]
        shot_avail = (c["shot_end_f"] / 8.0) - c["start"] if "shot_end_f" in c else (c["info"]["duration"] - c["start"])
        if beat_durations and len(picked) < len(beat_durations):
            bd = beat_durations[len(picked)]
            if bd <= shot_avail:
                want_dur = bd
        want_dur = min(want_dur, shot_avail)
        rem = target_duration - acc
        if rem < want_dur and rem >= 1.1:
            want_dur = rem
        c_copy = dict(c)
        c_copy["dur"] = round(want_dur, 3)
        c_copy["end"] = round(c["start"] + want_dur, 3)
        c_copy["end_f"] = min(sources_analysis[c["src_idx"]]["scores"].size, int(round(c_copy["end"] * 8)))
        picked.append(c_copy)
        acc += want_dur

    # Sort chronologically within each source order so narrative flow stays natural
    picked.sort(key=lambda x: (x["src_idx"], x["start"]))
    return picked


def measure_outer_strong_edges(frames_slice, crop_ratio):
    """Fraction of high-contrast strokes (text / sharp UI borders) that would be sliced off by a tight center crop."""
    if frames_slice.size == 0 or crop_ratio >= 0.92:
        return 0.0
    gx = np.abs(np.diff(frames_slice, axis=2, prepend=frames_slice[:, :, :1]))
    gy = np.abs(np.diff(frames_slice, axis=1, prepend=frames_slice[:, :1, :]))
    # Ignore faint background grids/gradients (< 0.12); count only crisp strokes like titles & UI controls
    strong = np.maximum(0.0, 0.5 * (gx + gy) - 0.12)
    total = float(strong.sum())
    if total <= 1e-4:
        return 0.0
    w = frames_slice.shape[2]
    margin = max(1, int(round(w * (1.0 - crop_ratio) * 0.5)))
    outer = float(strong[:, :, :margin].sum() + strong[:, :, w - margin:].sum())
    return outer / total


def build_reframe_filter(info, cx_slice, cy_slice, out_w, out_h, clip_dur, frames_slice=None):
    """Build an exact, gimbal-smoothed FFmpeg crop+scale filter for any source->target aspect ratio."""
    in_w, in_h = info["width"], info["height"]
    target_ar = out_w / float(out_h)
    in_ar = in_w / float(max(1, in_h))

    if abs(in_ar - target_ar) < 0.02:
        return f"scale={out_w}:{out_h}:flags=lanczos,setsar=1", "native"

    if in_ar > target_ar:
        # Landscape -> Vertical / Square: check if tight crop would slice wide titles or dual-pane UI
        cw = min(in_w, even(in_h * target_ar))
        ch = in_h
        crop_ratio = cw / float(max(1, in_w))
        outer_stroke_share = measure_outer_strong_edges(frames_slice, crop_ratio) if frames_slice is not None else 0.0
        track = smooth_gimbal_track(cx_slice) if cx_slice.size else np.array([0.5], dtype=np.float32)

        if crop_ratio < 0.55 and outer_stroke_share >= 0.06:
            # Wide typography / dual-pane UI: if crisp text strokes reach the outer 8% margins too (e.g. left-aligned headlines),
            # preserve 100% full width so zero characters get clipped; otherwise keep 86% with gentle gimbal centering.
            far_edge_share = measure_outer_strong_edges(frames_slice, 0.86) if frames_slice is not None else 0.0
            keep_ratio = 1.0 if far_edge_share >= 0.008 else 0.86
            fg_cw = min(in_w, even(in_w * keep_ratio))
            fg_slack = max(0, in_w - fg_cw)
            fg_x0 = int(round(float(np.clip(track.mean() * in_w - fg_cw * 0.5, 0.0, float(fg_slack)))))
            fg_h = even(out_w * in_h / float(max(1, fg_cw)))
            fg_y = max(0, (out_h - fg_h) // 2)
            vf = (
                f"split=2[bg][fg];"
                f"[bg]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,crop={out_w}:{out_h},"
                f"gblur=sigma=36,eq=brightness=-0.12:saturation=1.22[b];"
                f"[fg]crop={fg_cw}:{in_h}:{fg_x0}:0,scale={out_w}:{fg_h}:flags=lanczos[f];"
                f"[b][f]overlay=0:{fg_y},setsar=1"
            )
            return vf, ("cinema-full" if keep_ratio >= 0.99 else f"cinema-stage(x={fg_x0})")

        slack = max(0, in_w - cw)
        xs = np.clip(track * in_w - cw * 0.5, 0.0, float(slack))
        if slack < 4 or float(xs.max() - xs.min()) < in_w * 0.03:
            x0 = int(round(float(xs.mean())))
            return f"crop={cw}:{ch}:{x0}:0,scale={out_w}:{out_h}:flags=lanczos,setsar=1", f"static-x={x0}"
        # Piecewise linear 4-knot expression over clip_dur for ultra-smooth FFmpeg native evaluation
        knots = np.linspace(0, xs.size - 1, min(5, xs.size)).round().astype(int)
        ts = [round(float(k / max(1, xs.size - 1)) * max(0.1, clip_dur), 3) for k in knots]
        vals = [round(float(xs[k]), 1) for k in knots]
        expr = str(vals[-1])
        for i in range(len(ts) - 2, -1, -1):
            t0, t1 = ts[i], ts[i + 1]
            v0, v1 = vals[i], vals[i + 1]
            dt = max(0.05, round(t1 - t0, 3))
            seg = f"{v0}+({round(v1 - v0, 1)})*(t-{t0})/{dt}"
            expr = f"if(lt(t\\,{t1})\\,{seg}\\,{expr})"
        return f"crop={cw}:{ch}:'{expr}':0,scale={out_w}:{out_h}:flags=lanczos,setsar=1", f"tracked-x({int(vals[0])}->{int(vals[-1])})"
    else:
        # Vertical -> Landscape: full width, track vertically along Y
        cw = in_w
        ch = min(in_h, even(in_w / target_ar))
        slack = max(0, in_h - ch)
        track = smooth_gimbal_track(cy_slice) if cy_slice.size else np.array([0.42], dtype=np.float32)
        ys = np.clip(track * in_h - ch * 0.5, 0.0, float(slack))
        y0 = int(round(float(ys.mean())))
        return f"crop={cw}:{ch}:0:{y0},scale={out_w}:{out_h}:flags=lanczos,setsar=1", f"static-y={y0}"


def compute_beat_durations(bgm_path, target_duration):
    audio_scripts = Path(__file__).resolve().parent.parent.parent / "audio" / "scripts"
    if not bgm_path:
        return None, None
    if not os.path.isfile(bgm_path):
        raise SystemExit(f"smart_edit.py: BGM file not found: {bgm_path}")
    if not (audio_scripts / "beat_detect.py").is_file():
        return None, None
    if str(audio_scripts) not in sys.path:
        sys.path.insert(0, str(audio_scripts))
    import beat_detect
    try:
        beats_info = beat_detect.analyze_beats(bgm_path, window_sec=target_duration)
    except beat_detect.EncryptedAudioError as ex:
        raise SystemExit(f"smart_edit.py: {ex}")
    period = float(beats_info.get("period") or 0.5)
    # Group into 4-beat or 8-beat musical bars (~1.8s .. 3.6s per cut)
    beats_per_cut = 4 if period * 4 >= 1.7 else 8
    bar_sec = round(period * beats_per_cut, 3)
    count = max(1, int(round(target_duration / max(1.2, bar_sec))))
    return [bar_sec] * count, beats_info


def synthesize_cut_foley(cut_times, total_dur, out_wav):
    audio_scripts = Path(__file__).resolve().parent.parent.parent / "audio" / "scripts"
    if not (audio_scripts / "foley.py").is_file():
        return ""
    sys.path.insert(0, str(audio_scripts))
    import foley
    cues = [
        {"at": 0.0, "kind": "subDrop", "gain": 0.9},
        {"at": 0.0, "kind": "drone", "dur": total_dur, "gain": 0.72},
    ]
    for t in cut_times:
        if 0.2 < t < total_dur - 0.2:
            cues.append({"at": max(0.0, round(t - 0.16, 3)), "kind": "whoosh", "dur": 0.36, "gain": 0.85})
            cues.append({"at": round(t, 3), "kind": "impact", "gain": 0.78})
    if total_dur > 2.5:
        cues.append({"at": round(max(0.1, total_dur - 1.1), 3), "kind": "shimmer", "gain": 0.8})
    left, right, _ = foley.render_cues(cues, duration=total_dur, sr=48000)
    foley.write_wav(out_wav, left, right, sr=48000)
    return out_wav


def write_editable_film_project(film_path, rendered_segments, title, out_w, out_h, cut_times, total_dur):
    film_file = Path(film_path).resolve()
    film_dir = film_file.parent
    film_dir.mkdir(parents=True, exist_ok=True)
    shots = []
    cursor = 0.0
    rel_assets = []
    video_tags = []
    for i, seg in enumerate(rendered_segments):
        rel = os.path.relpath(seg["file"], film_dir).replace("\\", "/")
        rel_assets.append(rel)
        t0, t1 = round(cursor, 3), round(cursor + seg["dur"], 3)
        shots.append({"id": f"cut-{i+1}", "name": f"Highlight {i+1}", "from": t0, "to": t1})
        video_tags.append(
            f'<video class="edit-clip" data-idx="{i}" src="{rel}" muted playsinline preload="auto" '
            f'data-from="{t0}" data-to="{t1}" data-trim-before="0" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0"></video>'
        )
        cursor = t1
    cues = [{"at": 0.0, "kind": "subDrop", "gain": 0.9}, {"at": 0.0, "kind": "drone", "dur": total_dur, "gain": 0.7}]
    for ct in cut_times:
        cues.append({"at": max(0.0, round(ct - 0.16, 3)), "kind": "whoosh", "dur": 0.36, "gain": 0.85})
        cues.append({"at": round(ct, 3), "kind": "impact", "gain": 0.78})
    meta = {"title": title or "Smart Reel", "width": out_w, "height": out_h, "fps": 60, "duration": round(total_dur, 3), "shots": shots, "cues": cues, "assets": rel_assets}
    safe_title = (title or "").replace("<", "&lt;").replace(">", "&gt;")
    title_block = (
        f'<div id="hook-title" style="position:absolute;left:8%;right:8%;bottom:14%;z-index:40;pointer-events:none;">'
        f'<div style="font-size:{max(36, out_w // 18)}px;font-weight:800;letter-spacing:-0.03em;line-height:1.08;color:#fff;text-shadow:0 8px 28px rgba(0,0,0,0.65)">'
        f'<span class="film-mask-line"><span id="hook-span">{safe_title}</span></span></div></div>'
        if safe_title else ""
    )
    html = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>{safe_title or "Smart Edit"}</title>
<script type="application/film+json">{json.dumps(meta, ensure_ascii=False, indent=2)}</script>
</head><body><div id="film-viewport"><div id="film-canvas">
{''.join(video_tags)}
{title_block}
<div class="film-vignette"></div>
</div></div>
<script>
const SPEC = JSON.parse(document.querySelector('script[type="application/film+json"]').textContent);
const clips = Array.from(document.querySelectorAll('.edit-clip'));
const hook = document.getElementById('hook-span');
const hookWrap = document.getElementById('hook-title');
window.film.define({{
  ...SPEC,
  render(t, {{ shot, film }}) {{
    clips.forEach((v, i) => {{
      const s = SPEC.shots[i];
      const on = t >= s.from && (t < s.to || (i === clips.length - 1 && t <= s.to));
      v.style.opacity = on ? '1' : '0';
      if (on) {{
        const punch = 1 + 0.045 * (1 - film.easeOutCubic(film.progress(t, s.from, Math.min(s.to, s.from + 0.55))));
        v.style.transform = `scale(${{punch.toFixed(4)}})`;
      }}
    }});
    if (hook && hookWrap) {{
      const pIn = film.spring(t, {{ stiffness: 180, damping: 22 }});
      const pOut = film.easeInOutCubic(film.progress(t, 2.2, 2.7));
      hook.style.transform = `translateY(${{(1 - pIn) * 105}}%)`;
      hookWrap.style.opacity = String(Math.max(0, 1 - pOut));
    }}
  }}
}});
</script></body></html>"""
    film_file.write_text(html, encoding="utf-8")
    return str(film_file)


def resolve_dimensions(aspect_str, size_str):
    if size_str and "x" in size_str.lower():
        w, h = size_str.lower().split("x", 1)
        return even(int(w)), even(int(h))
    a = aspect_str.strip()
    if a == "9:16":
        return 1080, 1920
    if a == "1:1":
        return 1080, 1080
    if a == "4:5":
        return 1080, 1350
    return 1920, 1080


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("paths", nargs="+", help="one or more input videos followed by the output .mp4 path")
    ap.add_argument("--aspect", default="9:16", help="target aspect ratio: 9:16, 16:9, 1:1, 4:5 (default 9:16)")
    ap.add_argument("--size", default="", help="explicit output WxH, overrides --aspect")
    ap.add_argument("--target-duration", type=float, default=15.0, help="target reel duration in seconds (default 15)")
    ap.add_argument("--fps", type=int, default=30, help="output frame rate (default 30)")
    ap.add_argument("--bgm", default="", help="optional music track for beat-snapped cutting & -14 LUFS mastering")
    ap.add_argument("--bgm-start", default="auto", help="BGM start offset in seconds or 'auto' for highest-energy chorus drop")
    ap.add_argument("--no-foley", action="store_true", help="disable automatic whoosh/impact sound design on cuts")
    ap.add_argument("--keep-audio", action="store_true", help="mix original clip audio alongside BGM/foley")
    ap.add_argument("--title", default="", help="optional kinetic hook headline")
    ap.add_argument("--film", default="", help="optional path to also export an editable *.film.html project")
    args = ap.parse_args()

    if len(args.paths) < 2:
        ap.error("provide at least one input video and an output .mp4 path")
    inputs, out_mp4 = args.paths[:-1], os.path.abspath(args.paths[-1])
    for inp in inputs:
        if not os.path.isfile(inp):
            raise SystemExit(f"smart_edit.py: input not found: {inp}")
    os.makedirs(os.path.dirname(out_mp4), exist_ok=True)

    ff = ffmpeg_exe()
    out_w, out_h = resolve_dimensions(args.aspect, args.size)
    beat_durs, beats_info = compute_beat_durations(args.bgm, args.target_duration)

    sources_analysis = []
    for inp in inputs:
        info = probe_video(ff, inp)
        frames, scan_fps = decode_analysis_frames(ff, inp, info["width"], info["height"])
        scores, cx, cy, cuts, valid_mask = analyze_visual_saliency(frames, scan_fps=scan_fps)
        sources_analysis.append({"info": info, "frames": frames, "scores": scores, "cx": cx, "cy": cy, "cuts": cuts, "valid_mask": valid_mask, "scan_fps": scan_fps})

    picked = select_highlight_clips(sources_analysis, target_duration=args.target_duration, beat_durations=beat_durs)

    work_dir = Path(tempfile.mkdtemp(prefix="openlumind-smart-edit-"))
    keep_seg_dir = Path(args.film).resolve().parent / (re.sub(r"\.film\.html$", "", Path(args.film).name, flags=re.I) + "_clips") if args.film else work_dir
    keep_seg_dir.mkdir(parents=True, exist_ok=True)

    rendered_segments = []
    cut_times = []
    acc_dur = 0.0

    try:
        for idx, clip in enumerate(picked):
            src_data = sources_analysis[clip["src_idx"]]
            cx_slice = src_data["cx"][clip["start_f"]:clip["end_f"]]
            cy_slice = src_data["cy"][clip["start_f"]:clip["end_f"]]
            frames_slice = src_data["frames"][clip["start_f"]:clip["end_f"]]
            vf, reframe_mode = build_reframe_filter(clip["info"], cx_slice, cy_slice, out_w, out_h, clip["dur"], frames_slice=frames_slice)
            # Resample FPS BEFORE spatial filters; never use `zoompan=d=1:fps=30` on 60fps sources (it halves playback speed and doubles duration!)
            vf_chain = f"fps={args.fps},{vf},format=yuv420p"
            seg_file = keep_seg_dir / f"seg_{idx:02d}.mp4"
            pre_ss = max(0.0, clip["start"] - 2.0) if clip["start"] > 3.0 else 0.0
            post_ss = max(0.0, clip["start"] - pre_ss)
            pre_args = ["-ss", f"{pre_ss:.3f}"] if pre_ss > 0 else []
            cmd = [
                ff, "-y", "-hide_banner", "-loglevel", "error",
                *pre_args, "-i", clip["path"],
                "-ss", f"{post_ss:.3f}", "-t", f"{clip['dur']:.3f}",
                "-vf", vf_chain, "-r", str(args.fps),
                "-c:v", "libx264", "-crf", "18", "-preset", "fast", "-pix_fmt", "yuv420p",
            ]
            if args.keep_audio and clip["info"]["has_audio"]:
                cmd += ["-c:a", "aac", "-ar", "48000", "-ac", "2"]
            else:
                cmd += ["-an"]
            cmd.append(str(seg_file))
            r = subprocess.run(cmd, capture_output=True)
            if r.returncode != 0:
                vf_fb = f"fps={args.fps},scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"
                cmd_fb = [
                    ff, "-y", "-hide_banner", "-loglevel", "error",
                    *pre_args, "-i", clip["path"],
                    "-ss", f"{post_ss:.3f}", "-t", f"{clip['dur']:.3f}",
                    "-vf", vf_fb, "-r", str(args.fps),
                    "-c:v", "libx264", "-crf", "18", "-preset", "fast", "-pix_fmt", "yuv420p", "-an", str(seg_file),
                ]
                subprocess.run(cmd_fb, check=True)
            if idx > 0:
                cut_times.append(round(acc_dur, 3))
            acc_dur += clip["dur"]
            rendered_segments.append({
                "file": str(seg_file),
                "source": os.path.basename(clip["path"]),
                "start": clip["start"],
                "end": clip["end"],
                "dur": clip["dur"],
                "score": round(clip["score"], 3),
                "reframe": reframe_mode,
            })

        concat_txt = work_dir / "concat.txt"
        concat_txt.write_text("\n".join("file '" + s["file"].replace("'", "'\\''") + "'" for s in rendered_segments) + "\n", encoding="utf-8")
        video_joined = work_dir / "joined_video.mp4"
        subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(concat_txt), "-c", "copy", str(video_joined)], check=True)

        total_dur = round(acc_dur, 3)
        foley_wav = ""
        if not args.no_foley:
            foley_wav = synthesize_cut_foley(cut_times, total_dur, str(work_dir / "foley.wav"))

        # Mix audio tracks (original speech if --keep-audio + trailer foley + chorus-sliced BGM with sidechain ducking) to -14 LUFS
        master_wav = ""
        bgm_start_sec = 0.0
        bgm_slice_wav = ""
        if args.bgm and os.path.isfile(args.bgm):
            if str(args.bgm_start).strip().lower() in ("auto", "chorus", "best", ""):
                bgm_start_sec = float((beats_info or {}).get("bestWindow", {}).get("start", 0.0))
            else:
                try:
                    bgm_start_sec = max(0.0, float(args.bgm_start))
                except ValueError:
                    bgm_start_sec = 0.0
            bgm_slice_wav = str(work_dir / "bgm_slice.wav")
            ss_args = ["-ss", f"{bgm_start_sec:.3f}"] if bgm_start_sec > 0.005 else []
            rc_b = subprocess.run(
                [ff, "-y", "-hide_banner", "-loglevel", "error", "-stream_loop", "-1", *ss_args, "-i", args.bgm,
                 "-t", f"{total_dur:.3f}", "-af", "afade=t=in:st=0:d=0.18", "-ar", "48000", "-ac", "2", bgm_slice_wav],
                capture_output=True,
            ).returncode
            if rc_b != 0:
                bgm_slice_wav = args.bgm

        orig_wav = ""
        if args.keep_audio and probe_video(ff, str(video_joined)).get("has_audio"):
            orig_wav = str(work_dir / "orig_audio.wav")
            if subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", str(video_joined), "-vn", "-ar", "48000", "-ac", "2", orig_wav]).returncode != 0:
                orig_wav = ""

        fg_wav = ""
        if orig_wav and foley_wav and os.path.isfile(foley_wav):
            fg_wav = str(work_dir / "fg_combined.wav")
            subprocess.run(
                [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", orig_wav, "-i", foley_wav,
                 "-filter_complex", f"[0:a]volume=1.0,apad,atrim=0:{total_dur:.3f}[o];[1:a]volume=0.72,apad,atrim=0:{total_dur:.3f}[f];[o][f]amix=inputs=2:duration=first:normalize=0[out]",
                 "-map", "[out]", "-ar", "48000", "-ac", "2", fg_wav],
                check=False,
            )
        elif orig_wav:
            fg_wav = orig_wav
        elif foley_wav and os.path.isfile(foley_wav):
            fg_wav = foley_wav

        fade_d = min(0.45, max(0.15, total_dur * 0.12))
        fade_st = max(0.0, total_dur - fade_d)
        hp = "highpass=f=52:poles=2"
        post_ln = "loudnorm=I=-14:TP=-1:LRA=11,highpass=f=24"
        if fg_wav and bgm_slice_wav:
            master_wav = str(work_dir / "master.wav")
            bgm_gain = 0.72 if orig_wav else 0.84
            fc = (
                f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=1.0,{hp},apad,atrim=0:{total_dur:.3f},asplit=2[fg_mix][fg_sc];"
                f"[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume={bgm_gain},{hp},apad,atrim=0:{total_dur:.3f}[bgm_raw];"
                f"[bgm_raw][fg_sc]sidechaincompress=threshold=0.045:ratio=5.5:attack=12:release=360[bgm_duck];"
                f"[fg_mix][bgm_duck]amix=inputs=2:duration=first:normalize=0,afade=t=out:st={fade_st:.3f}:d={fade_d:.3f},{post_ln}[out]"
            )
            rc = subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", fg_wav, "-i", bgm_slice_wav, "-filter_complex", fc, "-map", "[out]", "-ar", "48000", "-ac", "2", master_wav]).returncode
            if rc != 0:
                fc2 = f"[0:a]volume=0.85,{hp},apad,atrim=0:{total_dur:.3f}[a];[1:a]volume={bgm_gain},{hp},apad,atrim=0:{total_dur:.3f}[b];[a][b]amix=inputs=2:normalize=0[out]"
                subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", fg_wav, "-i", bgm_slice_wav, "-filter_complex", fc2, "-map", "[out]", "-ar", "48000", "-ac", "2", master_wav], check=True)
        elif bgm_slice_wav or fg_wav:
            only_in = bgm_slice_wav or fg_wav
            master_wav = str(work_dir / "master.wav")
            af = f"volume=0.95,{hp},apad,atrim=0:{total_dur:.3f},afade=t=out:st={fade_st:.3f}:d={fade_d:.3f},{post_ln}"
            rc = subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", only_in, "-af", af, "-ar", "48000", "-ac", "2", master_wav]).returncode
            if rc != 0:
                subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", only_in, "-af", f"apad,atrim=0:{total_dur:.3f}", "-ar", "48000", "-ac", "2", master_wav], check=True)

        mux_cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", str(video_joined)]
        if master_wav and os.path.isfile(master_wav):
            mux_cmd += ["-i", master_wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest"]
        else:
            mux_cmd += ["-c", "copy"]
        mux_cmd += ["-movflags", "+faststart", out_mp4]
        subprocess.run(mux_cmd, check=True)

        film_out = ""
        if args.film:
            film_out = write_editable_film_project(args.film, rendered_segments, args.title, out_w, out_h, cut_times, total_dur)

        summary = {
            "file": out_mp4,
            "size": f"{out_w}x{out_h}",
            "fps": args.fps,
            "seconds": total_dur,
            "clips": [{k: v for k, v in s.items() if k != "file"} for s in rendered_segments],
            "bpm": beats_info["bpm"] if beats_info else None,
            "bgmStart": round(bgm_start_sec, 3) if args.bgm else None,
            "hasAudio": bool(master_wav),
            "filmProject": film_out or None,
        }
        print("SMART_EDIT " + json.dumps(summary, ensure_ascii=False), flush=True)
    finally:
        import shutil
        shutil.rmtree(work_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
