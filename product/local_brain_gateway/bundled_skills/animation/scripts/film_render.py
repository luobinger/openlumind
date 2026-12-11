#!/usr/bin/env python3
"""Deterministic 60 fps MP4 renderer for *.film.html (and any animated HTML page) + offline Web Audio / BGM mastering.

    python film_render.py promo.film.html out/promo.mp4 [--fps 60] [--size 1920x1080] [--bgm music.wav] [--draft]

Why this beats screen-recording or Remotion cold starts:
  - Zero `npm install`: opens the `.film.html` directly, injects the `window.film` studio runtime if not already bundled,
    takes over the browser clock (`page.clock` + `window.__openlumindFilmSeek`), and steps every frame deterministically —
    even a 100 % busy CPU drops zero frames.
  - Frame-exact sound design: calls `window.__openlumindFilmRenderAudio(48000)` inside Chromium's `OfflineAudioContext`
    (renders 15 s of stereo whooshes / sub-drops / impacts / ambient drones in ~50 ms), mixes optional `--bgm` with
    automatic loudness normalization (`loudnorm=I=-14:TP=-1:LRA=11`), and encodes everywhere-playable H.264 (`yuv420p`, `+faststart`).
  - `--draft`: renders half-resolution at 24 fps (`ultrafast`) in ~3 seconds for rapid iteration before the 60 fps master.
"""
import argparse
import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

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
    raise SystemExit("film_render.py: no browser could start:\n  " + "\n  ".join(tried))


sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _film_boot import STANDALONE_FILM_BOOT


def normalize_bgm_spec(raw):
    if not raw:
        return None
    if isinstance(raw, str):
        s = raw.strip()
        return {"src": s, "start": "auto", "gain": 0.76, "duck": True} if s else None
    if isinstance(raw, dict):
        s = str(raw.get("src") or raw.get("url") or raw.get("file") or "").strip()
        if not s:
            return None
        st = raw.get("start", "auto")
        if st is None or str(st).strip() == "" or str(st).strip().lower() in ("auto", "chorus", "best"):
            start_val = "auto"
        else:
            try:
                start_val = max(0.0, float(st))
            except ValueError:
                start_val = "auto"
        try:
            gain_val = max(0.0, min(2.0, float(raw.get("gain", 0.76))))
        except (TypeError, ValueError):
            gain_val = 0.76
        return {"src": s, "start": start_val, "gain": gain_val, "duck": raw.get("duck") is not False}
    return None


def parse_static_spec(src):
    info: dict = {"width": 1920, "height": 1080, "fps": 60, "duration": 10.0, "bgm": None}
    if not os.path.isfile(src):
        return info
    try:
        html = Path(src).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return info
    m = re.search(r'<script\b[^>]*type=["\']application/film\+json["\'][^>]*>([\s\S]*?)</script>', html, re.I)
    if m:
        try:
            j = json.loads(m.group(1))
            if isinstance(j.get("size"), str) and "x" in j["size"].lower():
                w, h = j["size"].lower().split("x", 1)
                info["width"], info["height"] = int(w), int(h)
            for k in ("width", "height", "fps"):
                if k in j:
                    info[k] = int(j[k])
            if "duration" in j:
                info["duration"] = float(j["duration"])
            if "bgm" in j:
                info["bgm"] = normalize_bgm_spec(j["bgm"])
        except Exception:
            pass
    return info


def even(n):
    return max(2, int(round(n / 2.0)) * 2)


def resolve_bgm_window(bgm_path, duration, bgm_start="auto"):
    """Validate BGM (catching encrypted .ncm/.kgm) and auto-locate highest-energy chorus drop when start == 'auto'."""
    if not bgm_path:
        return 0.0, None
    beat_py = Path(__file__).resolve().parent.parent.parent / "audio" / "scripts" / "beat_detect.py"
    if beat_py.is_file():
        import importlib.util
        mod_spec = importlib.util.spec_from_file_location("beat_detect", str(beat_py))
        if mod_spec and mod_spec.loader:
            beat_detect = importlib.util.module_from_spec(mod_spec)
            mod_spec.loader.exec_module(beat_detect)
            beat_detect.check_encrypted_audio(bgm_path)
            if str(bgm_start).strip().lower() in ("auto", "chorus", "best", ""):
                beats = beat_detect.analyze_beats(bgm_path, window_sec=duration)
                return float(beats["bestWindow"]["start"]), beats["bpm"]
    if str(bgm_start).strip().lower() in ("auto", "chorus", "best", ""):
        return 0.0, None
    try:
        return max(0.0, float(bgm_start)), None
    except ValueError:
        return 0.0, None


def build_master_audio(ff, duration, foley_wav="", bgm_path="", bgm_start=0.0, bgm_vol=0.76, bgm_duck=True, audio_override="", tmp_files=None):
    """Combine offline foley WAV and/or chorus-sliced BGM with sidechain ducking into a -14 LUFS mastered WAV."""
    fg_path = ""
    if audio_override and os.path.isfile(audio_override):
        fg_path = audio_override
    elif foley_wav and os.path.isfile(foley_wav):
        fg_path = foley_wav
    has_bgm = bool(bgm_path and os.path.isfile(bgm_path))
    if not fg_path and not has_bgm:
        return ""

    fd, master_wav = tempfile.mkstemp(prefix="openlumind-film-audio-", suffix=".wav")
    os.close(fd)
    if tmp_files is not None:
        tmp_files.append(master_wav)

    # Pre-slice & loop-safe prepare BGM from bgm_start so chorus entry aligns to t=0 of the film.
    bgm_ready = ""
    if has_bgm:
        fd_b, bgm_ready = tempfile.mkstemp(prefix="openlumind-bgm-slice-", suffix=".wav")
        os.close(fd_b)
        if tmp_files is not None:
            tmp_files.append(bgm_ready)
        ss_args = ["-ss", f"{max(0.0, float(bgm_start)):.3f}"] if float(bgm_start) > 0.005 else []
        r_b = subprocess.run(
            [ff, "-y", "-hide_banner", "-loglevel", "error", "-stream_loop", "-1", *ss_args, "-i", bgm_path,
             "-t", f"{duration:.3f}", "-af", "afade=t=in:st=0:d=0.18", "-ar", "48000", "-ac", "2", bgm_ready],
            capture_output=True,
        )
        if r_b.returncode != 0:
            bgm_ready = bgm_path

    fade_d = min(0.45, max(0.15, duration * 0.12))
    fade_st = max(0.0, duration - fade_d)
    # Two-pole highpass at 52 Hz strips DC offset & sub-50Hz rumble that laptop/phone speakers cannot reproduce,
    # keeping sub-bass punch tight while leaving headroom for -14 LUFS loudness mastering.
    hp = "highpass=f=52:poles=2"
    post_ln = "loudnorm=I=-14:TP=-1:LRA=11,highpass=f=24"
    if fg_path and not bgm_ready:
        af = f"volume=1.0,{hp},apad,atrim=0:{duration:.3f},afade=t=out:st={fade_st:.3f}:d={fade_d:.3f},{post_ln}"
        cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", fg_path, "-af", af, "-ar", "48000", "-ac", "2", master_wav]
    elif bgm_ready and not fg_path:
        af = f"volume={bgm_vol:.3f},{hp},apad,atrim=0:{duration:.3f},afade=t=out:st={fade_st:.3f}:d={fade_d:.3f},{post_ln}"
        cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", bgm_ready, "-af", af, "-ar", "48000", "-ac", "2", master_wav]
    else:
        if bgm_duck:
            fc = (
                f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=1.0,{hp},apad,atrim=0:{duration:.3f},asplit=2[fg_mix][fg_sc];"
                f"[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume={bgm_vol:.3f},{hp},apad,atrim=0:{duration:.3f}[bgm_raw];"
                f"[bgm_raw][fg_sc]sidechaincompress=threshold=0.055:ratio=5:attack=12:release=340[bgm_duck];"
                f"[fg_mix][bgm_duck]amix=inputs=2:duration=first:normalize=0,"
                f"afade=t=out:st={fade_st:.3f}:d={fade_d:.3f},{post_ln}[out]"
            )
        else:
            fc = (
                f"[0:a]volume=1.0,{hp},apad,atrim=0:{duration:.3f}[foley];"
                f"[1:a]volume={bgm_vol:.3f},{hp},apad,atrim=0:{duration:.3f}[bgm];"
                f"[foley][bgm]amix=inputs=2:duration=first:normalize=0,"
                f"afade=t=out:st={fade_st:.3f}:d={fade_d:.3f},{post_ln}[out]"
            )
        cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", fg_path, "-i", bgm_ready, "-filter_complex", fc, "-map", "[out]", "-ar", "48000", "-ac", "2", master_wav]

    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        if fg_path and not bgm_ready:
            subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", fg_path, "-af", f"apad,atrim=0:{duration:.3f}", "-ar", "48000", "-ac", "2", master_wav], check=False)
        elif bgm_ready and not fg_path:
            subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", bgm_ready, "-af", f"apad,atrim=0:{duration:.3f}", "-ar", "48000", "-ac", "2", master_wav], check=False)
        else:
            fc_short = f"[0:a]volume=1.0,apad,atrim=0:{duration:.3f}[a];[1:a]volume={bgm_vol:.3f},apad,atrim=0:{duration:.3f}[b];[a][b]amix=inputs=2:normalize=0[out]"
            subprocess.run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", fg_path, "-i", bgm_ready, "-filter_complex", fc_short, "-map", "[out]", "-ar", "48000", "-ac", "2", master_wav], check=False)
    return master_wav if os.path.isfile(master_wav) and os.path.getsize(master_wav) > 100 else ""


def render_film(src, out_mp4, fps_arg=0, size_arg="", duration_arg=0.0, audio_path="", bgm_path="", bgm_start="auto", bgm_vol=None, bgm_duck=True, draft=False, crf=18):
    t_start = time.time()
    ff = ffmpeg_exe()
    spec = parse_static_spec(src)
    target_url = src if re.match(r"^https?://", src, re.I) else Path(src).resolve().as_uri()
    out_mp4 = os.path.abspath(out_mp4)
    os.makedirs(os.path.dirname(out_mp4), exist_ok=True)

    if size_arg and "x" in size_arg.lower():
        sw, sh = size_arg.lower().split("x", 1)
        spec["width"], spec["height"] = int(sw), int(sh)
    if fps_arg > 0:
        spec["fps"] = fps_arg
    if duration_arg > 0:
        spec["duration"] = duration_arg

    tmp_files = []
    errors = []
    try:
        with sync_playwright() as p:
            browser = launch_browser(p)
            init_w, init_h = even(spec["width"] * (0.5 if draft else 1.0)), even(spec["height"] * (0.5 if draft else 1.0))
            page = browser.new_page(viewport={"width": init_w, "height": init_h}, device_scale_factor=1)
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.clock.pause_at(1_000_000)
            page.add_init_script(STANDALONE_FILM_BOOT)
            page.goto(target_url, wait_until="load")

            live = page.evaluate("window.__openlumindFilmState ? window.__openlumindFilmState() : null")
            if live:
                if not size_arg:
                    spec["width"] = int(live.get("width") or spec["width"])
                    spec["height"] = int(live.get("height") or spec["height"])
                if not fps_arg and live.get("fps"):
                    spec["fps"] = int(live["fps"])
                if not duration_arg and live.get("duration"):
                    spec["duration"] = float(live["duration"])
                if live.get("bgm") and not spec.get("bgm"):
                    spec["bgm"] = normalize_bgm_spec(live["bgm"])

            W = even(spec["width"] * (0.5 if draft else 1.0))
            H = even(spec["height"] * (0.5 if draft else 1.0))
            fps = 24 if draft and not fps_arg else max(12, min(120, int(spec["fps"])))
            duration = max(0.5, float(spec["duration"]))
            if (W, H) != (init_w, init_h):
                page.set_viewport_size({"width": W, "height": H})

            # Resolve BGM either from CLI `--bgm` or from the film's own `"bgm"` declaration.
            eff_bgm = bgm_path
            eff_start = bgm_start
            eff_vol = bgm_vol if bgm_vol is not None else 0.76
            eff_duck = bgm_duck
            b_spec = spec.get("bgm")
            if not eff_bgm and isinstance(b_spec, dict):
                cand = str(b_spec.get("src") or "")
                if cand and not re.match(r"^https?://", cand, re.I) and os.path.isfile(src):
                    cand = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(src)), cand))
                if cand and os.path.isfile(cand):
                    eff_bgm = cand
                    if bgm_start == "auto" and b_spec.get("start") not in (None, "auto"):
                        eff_start = b_spec["start"]
                    if bgm_vol is None:
                        eff_vol = float(b_spec.get("gain", 0.76))
                    if bgm_duck and b_spec.get("duck") is False:
                        eff_duck = False

            actual_bgm_start, bgm_bpm = (0.0, None)
            if eff_bgm:
                if not os.path.isfile(eff_bgm):
                    raise SystemExit(f"film_render.py: BGM file not found: {eff_bgm}")
                actual_bgm_start, bgm_bpm = resolve_bgm_window(eff_bgm, duration, eff_start)

            # Render embedded foley via Chromium's OfflineAudioContext when no pre-rendered audio override was given.
            foley_wav = ""
            if not audio_path:
                try:
                    b64 = page.evaluate("window.__openlumindFilmRenderAudio ? window.__openlumindFilmRenderAudio(48000) : ''")
                    if b64:
                        fd, foley_wav = tempfile.mkstemp(prefix="openlumind-foley-", suffix=".wav")
                        os.close(fd)
                        tmp_files.append(foley_wav)
                        Path(foley_wav).write_bytes(base64.b64decode(b64))
                except Exception as ex:
                    errors.append(f"offline audio: {ex}")

            master_wav = build_master_audio(
                ff, duration, foley_wav=foley_wav, bgm_path=eff_bgm, bgm_start=actual_bgm_start,
                bgm_vol=eff_vol, bgm_duck=eff_duck, audio_override=audio_path, tmp_files=tmp_files,
            )

            cmd = [
                ff, "-y", "-hide_banner", "-loglevel", "error",
                "-f", "image2pipe", "-vcodec", "mjpeg", "-r", str(fps), "-i", "-",
            ]
            if master_wav:
                cmd += ["-i", master_wav, "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "192k", "-shortest"]
            if draft:
                cmd += ["-c:v", "libx264", "-crf", "26", "-preset", "ultrafast"]
            else:
                cmd += ["-c:v", "libx264", "-crf", str(crf), "-preset", "medium", "-maxrate", "12M", "-bufsize", "24M"]
            cmd += ["-pix_fmt", "yuv420p", "-movflags", "+faststart", out_mp4]

            # Wait briefly on real wall-clock if the page embeds <video> so metadata & first frame decode before clock freeze steps
            has_video = bool(page.evaluate("document.querySelectorAll('video').length > 0"))
            if has_video:
                for _ in range(40):
                    if page.evaluate("Array.from(document.querySelectorAll('video')).every(v => v.readyState >= 2)"):
                        break
                    time.sleep(0.025)

            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
            total_frames = max(1, int(round(duration * fps)))
            prev_ms = 0
            jpeg_q = 82 if draft else 94
            written = 0
            try:
                for i in range(total_frames):
                    sec = i / fps
                    cur_ms = int(round(sec * 1000.0))
                    if cur_ms > prev_ms:
                        page.clock.run_for(int(cur_ms - prev_ms))
                        prev_ms = cur_ms
                    need_video_wait = page.evaluate(
                        """(sec) => {
                            if (window.__openlumindFilmSeek) return !!window.__openlumindFilmSeek(sec);
                            for (const a of document.getAnimations()) { a.pause(); a.currentTime = sec * 1000; }
                            return false;
                        }""",
                        sec,
                    )
                    if need_video_wait:
                        for _ in range(25):
                            if not page.evaluate("Array.from(document.querySelectorAll('video')).some(v => v.seeking)"):
                                break
                            time.sleep(0.006)
                    jpg = page.screenshot(type="jpeg", quality=jpeg_q)
                    proc.stdin.write(jpg)
                    written += 1
            finally:
                try:
                    proc.stdin.close()
                except BrokenPipeError:
                    pass

            stderr_bytes = proc.stderr.read() if proc.stderr else b""
            rc = proc.wait()
            browser.close()
            if rc != 0:
                raise RuntimeError(f"ffmpeg exited with {rc}: {stderr_bytes.decode('utf-8', 'replace')[:300]}")

        mb = round(os.path.getsize(out_mp4) / 1e6, 2)
        elapsed = round(time.time() - t_start, 2)
        result = {
            "file": out_mp4,
            "seconds": round(written / fps, 2),
            "frames": written,
            "size": f"{W}x{H}",
            "fps": fps,
            "hasAudio": bool(master_wav),
            "bgm": os.path.basename(eff_bgm) if eff_bgm else None,
            "bgmStart": round(actual_bgm_start, 3) if eff_bgm else None,
            "bgmBpm": bgm_bpm,
            "mb": mb,
            "draft": bool(draft),
            "renderSec": elapsed,
            "consoleErrors": errors[:5],
        }
        print("FILM_RENDER " + json.dumps(result, ensure_ascii=False), flush=True)
        return result
    finally:
        for tf in tmp_files:
            try:
                if os.path.exists(tf):
                    os.remove(tf)
            except OSError:
                pass


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("source", help="*.film.html file, .html file, or http(s) URL")
    ap.add_argument("output", help="destination .mp4 file")
    ap.add_argument("--fps", type=int, default=0, help="frame rate (default: read from film spec or 60)")
    ap.add_argument("--size", default="", help="WxH override, e.g. 1920x1080 or 1080x1920")
    ap.add_argument("--duration", type=float, default=0.0, help="duration override in seconds")
    ap.add_argument("--audio", default="", help="pre-rendered audio track to mux")
    ap.add_argument("--bgm", default="", help="optional music bed mixed underneath foley at -14 LUFS")
    ap.add_argument("--bgm-start", default="auto", help="BGM start offset in seconds or 'auto' for highest-energy chorus drop")
    ap.add_argument("--bgm-volume", type=float, default=None, help="BGM gain 0..2 before mastering (default 0.76)")
    ap.add_argument("--no-bgm-duck", action="store_true", help="disable automatic sidechain ducking on foley impacts")
    ap.add_argument("--crf", type=int, default=18, help="H.264 CRF quality (default 18)")
    ap.add_argument("--draft", action="store_true", help="fast half-size 24fps preview render")
    a = ap.parse_args()
    render_film(
        a.source, a.output, fps_arg=a.fps, size_arg=a.size, duration_arg=a.duration,
        audio_path=a.audio, bgm_path=a.bgm, bgm_start=a.bgm_start, bgm_vol=a.bgm_volume,
        bgm_duck=not a.no_bgm_duck, draft=a.draft, crf=a.crf,
    )


if __name__ == "__main__":
    main()
