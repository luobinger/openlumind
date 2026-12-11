#!/usr/bin/env python3
"""Extract BPM, kick/downbeat timestamps, best chorus/climax window, acoustic profile and encrypted-format diagnostics.

    python beat_detect.py music.mp3 [--out beats.json] [--window 12.0] [--min-gap 0.22]

Why this exists:
1. Cutting footage or choreographing a `*.film.html` promo without voiceover relies on landing cuts and speed-ramps
   dead-on musical impacts, and slicing a 3-minute song at its highest-energy chorus drop instead of a quiet 0:00 intro.
2. Users often drag encrypted domestic client cache files (`.ncm` NetEase, `.kgm`/`.kgg`/`.vpr` Kugou, `.qmc*`/`.mflac` QQ Music)
   or HTML login redirects disguised as `.mp3`; catching magic bytes in 0.1 ms prevents silent broken renders.
Uses IDE's bundled imageio-ffmpeg + numpy only (< 0.25 s for a 3-minute track), zero heavy librosa/numba dependency.
Prints a human summary and one `BEATS {json}` line.
"""
import argparse
import json
import os
import subprocess
import sys

import numpy as np

ENCRYPTED_EXTS = {
    ".ncm": "网易云音乐加密缓存 (.ncm)",
    ".kgm": "酷狗音乐加密缓存 (.kgm)",
    ".kgg": "酷狗音乐加密缓存 (.kgg)",
    ".vpr": "酷狗音乐蝰蛇加密缓存 (.vpr)",
    ".qmc0": "QQ音乐加密缓存 (.qmc0)",
    ".qmc3": "QQ音乐加密缓存 (.qmc3)",
    ".qmcflac": "QQ音乐加密缓存 (.qmcflac)",
    ".mflac": "QQ音乐加密缓存 (.mflac)",
    ".mgg": "QQ音乐加密缓存 (.mgg)",
    ".kwm": "酷我音乐加密缓存 (.kwm)",
}

KGM_MAGIC = bytes.fromhex("7cd532eb86027f4ba8afa68e0fff9914")
VPR_MAGIC = bytes.fromhex("0528bc96")


class EncryptedAudioError(RuntimeError):
    """Raised when an audio file is DRM-encrypted or an HTML error page rather than standard audio."""


def check_encrypted_audio(path):
    """Inspect magic bytes and extension before invoking ffmpeg so encrypted caches get a clear actionable message."""
    if not os.path.isfile(path):
        raise FileNotFoundError(f"音频文件不存在: {path}")
    ext = os.path.splitext(path)[1].lower()
    with open(path, "rb") as f:
        head = f.read(64)
    if not head:
        raise EncryptedAudioError(f"文件为空（0 字节）: {path}")
    if head.startswith(b"CTENFDAM"):
        raise EncryptedAudioError(
            f"检测到网易云音乐加密格式（CTENFDAM 魔数）: {os.path.basename(path)}。"
            "企业合规不破解会员加密文件，请导出标准 .mp3/.wav/.flac，或用 lookup(source=\"music\") 检索可商用成品曲。"
        )
    if head.startswith(KGM_MAGIC) or head.startswith(VPR_MAGIC):
        raise EncryptedAudioError(
            f"检测到酷狗音乐专用加密格式: {os.path.basename(path)}。"
            "企业合规不破解加密缓存，请使用标准 .mp3/.wav/.flac 音频或商用授权曲库下载的标准文件。"
        )
    if ext in ENCRYPTED_EXTS:
        raise EncryptedAudioError(
            f"检测到 {ENCRYPTED_EXTS[ext]}: {os.path.basename(path)}。"
            "请换用未加密的标准 .mp3/.wav/.flac/.m4a 音频，或用 lookup(source=\"music\") 搜索免授权成品音乐。"
        )
    stripped = head.lstrip().lower()
    if stripped.startswith(b"<!doctype html") or stripped.startswith(b"<html") or stripped.startswith(b"{\"code\":"):
        raise EncryptedAudioError(
            f"文件不是有效音频（内容是网页 HTML 或接口报错 JSON，通常是 VIP/防盗链拦截页）: {os.path.basename(path)}。"
        )


def ffmpeg_exe():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe() or "ffmpeg"
    except Exception:
        return "ffmpeg"


def load_mono(path, sr=22050):
    check_encrypted_audio(path)
    ff = ffmpeg_exe()
    r = subprocess.run(
        [ff, "-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        capture_output=True,
    )
    if r.returncode != 0 or not r.stdout:
        raise RuntimeError(f"ffmpeg could not decode audio from {path}: {r.stderr.decode('utf-8', 'replace')[:220]}")
    pcm = np.frombuffer(r.stdout, dtype=np.float32)
    return pcm, sr


def spectral_features(pcm, sr=22050, win=1024, hop=256):
    if pcm.size < win * 2:
        z = np.zeros(1, dtype=np.float32)
        return z, z, z, {"brightnessHz": 0.0, "vocalBandRatio": 0.0, "dynamicRangeDb": 0.0}, hop / sr
    n = 1 + (pcm.size - win) // hop
    strides = (pcm.strides[0] * hop, pcm.strides[0])
    frames = np.lib.stride_tricks.as_strided(pcm, shape=(n, win), strides=strides)
    window = np.hanning(win).astype(np.float32)
    spec = np.abs(np.fft.rfft(frames * window[None, :], axis=1))
    freqs = np.fft.rfftfreq(win, 1.0 / sr).astype(np.float32)

    low_mask = (freqs >= 30) & (freqs <= 160)
    high_mask = (freqs > 160) & (freqs <= 6000)
    vocal_mask = (freqs >= 300) & (freqs <= 3400)

    def half_wave_flux(sub):
        log_mag = np.log1p(10.0 * sub)
        diff = np.diff(log_mag, axis=0, prepend=log_mag[:1])
        flux = np.maximum(0.0, diff).mean(axis=1)
        if flux.max() > 1e-8:
            flux = flux / flux.max()
        return flux.astype(np.float32)

    low_flux = half_wave_flux(spec[:, low_mask])
    broad_flux = half_wave_flux(spec[:, high_mask])
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12).astype(np.float32)

    spec_sum = np.sum(spec, axis=1) + 1e-9
    centroid = np.sum(spec * freqs[None, :], axis=1) / spec_sum
    active = rms > (float(np.percentile(rms, 25)) * 0.8 + 1e-5)
    bright_hz = float(np.mean(centroid[active])) if np.any(active) else float(np.mean(centroid))

    power = spec * spec
    total_pow = float(np.sum(power[:, (freqs >= 40) & (freqs <= 8000)])) + 1e-9
    vocal_pow = float(np.sum(power[:, vocal_mask]))
    vocal_ratio = round(min(1.0, max(0.0, vocal_pow / total_pow)), 3)

    db = 20.0 * np.log10(np.maximum(rms, 1e-5))
    dyn_db = round(float(np.percentile(db, 95) - np.percentile(db, 15)), 1)

    profile = {
        "brightnessHz": round(bright_hz, 0),
        "vocalBandRatio": vocal_ratio,
        "dynamicRangeDb": dyn_db,
    }
    return low_flux, (0.65 * low_flux + 0.35 * broad_flux).astype(np.float32), rms, profile, hop / sr


def pick_peaks(curve, dt, min_gap=0.24, prominence=1.35, floor=0.14):
    if curve.size < 4:
        return []
    win = max(3, int(round(0.45 / dt)))
    pad = np.pad(curve, (win, win), mode="edge")
    csum = np.cumsum(np.insert(pad, 0, 0.0))
    local_mean = (csum[2 * win + 1:] - csum[:-2 * win - 1]) / (2 * win + 1)
    thresh = np.maximum(floor, local_mean * prominence)
    min_frames = max(1, int(round(min_gap / dt)))
    peaks = []
    last = -min_frames * 2
    for i in range(1, curve.size - 1):
        if curve[i] >= curve[i - 1] and curve[i] >= curve[i + 1] and curve[i] >= thresh[i]:
            if i - last >= min_frames:
                peaks.append(round(i * dt, 3))
                last = i
            elif peaks and curve[i] > curve[last]:
                peaks[-1] = round(i * dt, 3)
                last = i
    return peaks


def estimate_bpm(onset, dt):
    if onset.size < 16:
        return 120.0
    centered = onset - onset.mean()
    ac = np.correlate(centered, centered, mode="full")[onset.size - 1:]
    min_lag = max(1, int(round((60.0 / 178.0) / dt)))
    max_lag = min(ac.size - 1, int(round((60.0 / 68.0) / dt)))
    if max_lag <= min_lag:
        return 120.0
    best_lag = min_lag + int(np.argmax(ac[min_lag:max_lag + 1]))
    bpm = 60.0 / (best_lag * dt)
    while bpm < 72:
        bpm *= 2.0
    while bpm > 176:
        bpm *= 0.5
    return round(float(bpm), 1)


def detect_drops(rms, dt):
    """Moments where 2-second post-energy jumps sharply over the preceding 2 seconds (musical drop / chorus entry)."""
    w = max(2, int(round(2.0 / dt)))
    if rms.size < w * 3:
        return []
    db = 20.0 * np.log10(np.maximum(rms, 1e-5))
    jumps = np.zeros(rms.size, dtype=np.float32)
    csum = np.cumsum(np.insert(db.astype(np.float64), 0, 0.0))
    for i in range(w, rms.size - w):
        post = (csum[i + w] - csum[i]) / w
        pre = (csum[i] - csum[i - w]) / w
        jumps[i] = float(post - pre)
    drops = []
    min_sep = max(1, int(round(4.0 / dt)))
    last = -min_sep * 2
    for i in range(w + 1, rms.size - w - 1):
        jump = float(jumps[i])
        if jump >= 4.5 and jump >= jumps[i - 1] and jump >= jumps[i + 1]:
            if i - last >= min_sep:
                drops.append({"at": round(i * dt, 3), "gainJumpDb": round(jump, 1)})
                last = i
            elif drops and jump > drops[-1]["gainJumpDb"]:
                drops[-1] = {"at": round(i * dt, 3), "gainJumpDb": round(jump, 1)}
                last = i
    drops.sort(key=lambda x: -x["gainJumpDb"])
    return sorted(drops[:6], key=lambda x: x["at"])


def find_best_window(duration, rms, low_flux, onset, dt, kicks, grid, drops, window_sec=12.0):
    """Locate the highest-momentum chorus/drop segment of `window_sec` and phase-snap its start to a downbeat/kick."""
    win_dur = max(1.0, float(window_sec or 12.0))
    if duration <= win_dur + 0.4 or rms.size < 8:
        return {
            "start": 0.0,
            "end": round(duration, 3),
            "duration": round(duration, 3),
            "score": 1.0,
            "reason": "full_track",
        }

    w_frames = max(4, min(rms.size - 1, int(round(win_dur / dt))))
    norm_rms = rms / max(float(np.percentile(rms, 98)), 1e-6)
    frame_score = 0.48 * np.minimum(1.25, norm_rms) + 0.32 * low_flux + 0.20 * onset
    csum = np.cumsum(np.insert(frame_score.astype(np.float64), 0, 0.0))
    win_means = (csum[w_frames:] - csum[:-w_frames]) / float(w_frames)

    # Penalize windows that open with dead air or collapse into an outro fade-out; reward windows opening right on a drop.
    open_frames = max(2, min(w_frames // 4, int(round(0.75 / dt))))
    tail_frames = max(2, w_frames // 5)
    rms_csum = np.cumsum(np.insert(norm_rms.astype(np.float64), 0, 0.0))
    best_idx = 0
    best_val = -1e9
    drop_times = [d["at"] for d in drops]

    step = max(1, int(round(0.05 / dt)))
    for idx in range(0, win_means.size, step):
        val = float(win_means[idx])
        win_rms = (rms_csum[idx + w_frames] - rms_csum[idx]) / w_frames
        open_e = (rms_csum[idx + open_frames] - rms_csum[idx]) / open_frames
        head_e = (rms_csum[idx + tail_frames] - rms_csum[idx]) / tail_frames
        tail_e = (rms_csum[idx + w_frames] - rms_csum[idx + w_frames - tail_frames]) / tail_frames
        if open_e < win_rms * 0.55:
            val -= 0.24
        if tail_e < head_e * 0.45:
            val -= 0.18
        t0 = idx * dt
        for dt_drop in drop_times:
            dist = abs(t0 - dt_drop)
            if dist <= 0.6:
                val += 0.22 * (1.0 - dist / 0.8)
                break
        if val > best_val:
            best_val = val
            best_idx = idx

    raw_start = best_idx * dt
    max_start = max(0.0, duration - win_dur)

    # Snap start to the nearest drop/kick/grid beat within ±0.85 s, keeping 35 ms pre-attack so the drum transient is intact.
    anchors = [d["at"] for d in drops if abs(d["at"] - raw_start) <= 1.1]
    if not anchors:
        anchors = [k for k in kicks if abs(k - raw_start) <= 0.85]
    if not anchors:
        anchors = [g for g in grid if abs(g - raw_start) <= 0.65]

    reason = "energy_peak"
    if anchors:
        chosen = min(anchors, key=lambda a: abs(a - raw_start))
        snapped = max(0.0, min(max_start, chosen - 0.035))
        reason = "drop_downbeat" if any(abs(chosen - d["at"]) < 1e-3 for d in drops) else "kick_downbeat"
    else:
        snapped = max(0.0, min(max_start, raw_start))

    return {
        "start": round(float(snapped), 3),
        "end": round(float(min(duration, snapped + win_dur)), 3),
        "duration": round(float(min(duration - snapped, win_dur)), 3),
        "score": round(float(best_val), 3),
        "reason": reason,
    }


def analyze_beats(path, min_gap=0.24, window_sec=12.0):
    pcm, sr = load_mono(path)
    duration = round(pcm.size / sr, 3)
    low_flux, onset, rms, acoustic, dt = spectral_features(pcm, sr=sr)
    bpm = estimate_bpm(onset, dt)
    kicks = pick_peaks(low_flux, dt, min_gap=max(min_gap, 0.28), prominence=1.42, floor=0.18)
    beats = pick_peaks(onset, dt, min_gap=min_gap, prominence=1.28, floor=0.13)
    drops = detect_drops(rms, dt)

    period = 60.0 / max(40.0, bpm)
    best_phase = 0.0
    if onset.size > 4:
        phases = np.linspace(0, period, 48, endpoint=False)
        scores = []
        for ph in phases:
            idxs = np.round(np.arange(ph, duration, period) / dt).astype(int)
            idxs = idxs[(idxs >= 0) & (idxs < onset.size)]
            scores.append(float(onset[idxs].sum()) if idxs.size else 0.0)
        best_phase = float(phases[int(np.argmax(scores))])
    grid = [round(float(t), 3) for t in np.arange(best_phase, duration, period)]

    intro_beat = kicks[0] if kicks else (beats[0] if beats else 0.0)
    best_win = find_best_window(duration, rms, low_flux, onset, dt, kicks, grid, drops, window_sec=window_sec)
    profile = {
        **acoustic,
        "introBeatAt": round(float(intro_beat), 3),
    }

    return {
        "file": os.path.abspath(path),
        "duration": duration,
        "bpm": bpm,
        "period": round(period, 4),
        "bestWindow": best_win,
        "profile": profile,
        "kicks": kicks,
        "beats": beats,
        "grid": grid,
        "drops": drops,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("input", help="audio or video file")
    ap.add_argument("--out", default="", help="optional path to write JSON output")
    ap.add_argument("--window", type=float, default=12.0, help="target video duration (s) for best chorus/drop window")
    ap.add_argument("--min-gap", type=float, default=0.24, help="minimum seconds between consecutive beats")
    args = ap.parse_args()
    try:
        res = analyze_beats(args.input, min_gap=args.min_gap, window_sec=args.window)
    except (EncryptedAudioError, FileNotFoundError) as e:
        print(f"beat_detect.py: {e}", file=sys.stderr)
        sys.exit(2)
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(res, f, indent=2, ensure_ascii=False)
    drop_str = ", ".join(f"{d['at']}s (+{d['gainJumpDb']}dB)" for d in res["drops"]) or "none"
    bw = res["bestWindow"]
    print(
        f"{os.path.basename(args.input)} · {res['duration']}s · {res['bpm']} BPM · "
        f"best {bw['duration']}s window: {bw['start']}s..{bw['end']}s ({bw['reason']}) · "
        f"{len(res['kicks'])} kicks · drops: {drop_str}"
    )
    print("BEATS " + json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
