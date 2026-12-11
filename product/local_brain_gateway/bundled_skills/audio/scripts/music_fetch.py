#!/usr/bin/env python3
"""Fetch or extract clean soundtrack audio from a direct URL, public NetEase song link, or reference video, and profile its beats.

    python music_fetch.py <url-or-local-video-or-audio> <out.mp3|out.wav> [--window 10.0] [--clip-best]

Supported sources (100% compliant — never cracks VIP DRM or encrypted caches):
  1. Direct audio URLs (e.g. Jamendo / Freesound MP3 links from `lookup(source="music"|"sfx")`).
  2. Public non-VIP NetEase Cloud Music song URLs (`https://music.163.com/#/song?id=12345` -> official `song/media/outer/url`);
     if the track is VIP-protected / 404 HTML, exits cleanly with an explicit message instead of saving garbage bytes.
  3. Local reference video or audio files (`.mp4`, `.mov`, `.mkv`, `.mp3`, `.wav`, `.flac`): rejects `.ncm`/`.kgm`/`.qmc*`
     encrypted files upfront, extracts 48 kHz stereo audio, and runs `beat_detect.analyze_beats` to report BPM and `bestWindow`.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from beat_detect import EncryptedAudioError, analyze_beats, check_encrypted_audio, ffmpeg_exe

NETEASE_RE = re.compile(r"music\.163\.com/(?:#/)?song\?(?:[^#]*&)?id=(\d+)", re.I)


def resolve_public_url(src):
    m = NETEASE_RE.search(src)
    if m:
        song_id = m.group(1)
        return f"https://music.163.com/song/media/outer/url?id={song_id}.mp3", f"netease_public:{song_id}"
    return src, "direct_url"


def download_to_temp(url, suffix=".bin"):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Accept": "audio/*,*/*;q=0.8",
        },
    )
    fd, tmp_path = tempfile.mkstemp(prefix="openlumind-music-", suffix=suffix)
    os.close(fd)
    try:
        with urllib.request.urlopen(req, timeout=35) as resp:
            final_url = resp.geturl() or url
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if "/404" in final_url or "text/html" in ctype:
                raise EncryptedAudioError(
                    "目标链接返回了网页或 404（若是网易云/酷狗链接，说明该曲目受 VIP 或版权保护未开放公开外链）。"
                    "请改用 lookup(source=\"music\") 检索免授权成品曲，或从已登录的官方商用曲库下载标准音频。"
                )
            with open(tmp_path, "wb") as out:
                shutil.copyfileobj(resp, out)
        check_encrypted_audio(tmp_path)
        return tmp_path
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def transcode_clean(src_path, out_path, start=0.0, duration=0.0, fade_out=0.8):
    ff = ffmpeg_exe()
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    ext = os.path.splitext(out_path)[1].lower()
    cmd = [ff, "-y", "-hide_banner", "-loglevel", "error"]
    if start > 0.005:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", src_path, "-vn", "-ac", "2", "-ar", "48000"]
    af = []
    if duration > 0.05:
        cmd += ["-t", f"{duration:.3f}"]
        af.append("afade=t=in:st=0:d=0.12")
        if duration > fade_out + 0.4 and fade_out > 0.05:
            af.append(f"afade=t=out:st={max(0.0, duration - fade_out):.3f}:d={fade_out:.3f}")
    if af:
        cmd += ["-af", ",".join(af)]
    if ext == ".wav":
        cmd += ["-c:a", "pcm_s16le", out_path]
    else:
        cmd += ["-c:a", "libmp3lame", "-b:a", "192k", out_path]
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg transcode failed: {r.stderr.decode('utf-8', 'replace')[:240]}")


def fetch_and_profile(source, out_path, window_sec=12.0, clip_best=False):
    is_url = bool(re.match(r"^https?://", source.strip(), re.I))
    tmp_path = ""
    origin = "local_file"
    try:
        if is_url:
            resolved, origin = resolve_public_url(source.strip())
            tmp_path = download_to_temp(resolved)
            work_src = tmp_path
        else:
            if not os.path.isfile(source):
                raise FileNotFoundError(f"找不到输入文件: {source}")
            check_encrypted_audio(source)
            work_src = source

        beats = analyze_beats(work_src, window_sec=window_sec)
        bw = beats["bestWindow"]
        if clip_best and beats["duration"] > window_sec + 0.5:
            transcode_clean(work_src, out_path, start=bw["start"], duration=bw["duration"])
            sliced = True
        else:
            if not is_url and os.path.abspath(work_src) == os.path.abspath(out_path):
                sliced = False
            else:
                transcode_clean(work_src, out_path)
                sliced = False

        summary = {
            "ok": True,
            "origin": origin,
            "output": os.path.abspath(out_path),
            "slicedToBestWindow": sliced,
            "sourceDuration": beats["duration"],
            "bpm": beats["bpm"],
            "period": beats["period"],
            "bestWindow": bw,
            "profile": beats["profile"],
            "drops": beats["drops"],
            "kicksCount": len(beats["kicks"]),
        }
        return summary
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("source", help="http(s) audio URL, public NetEase song URL, or local video/audio path")
    ap.add_argument("output", help="destination .mp3 or .wav file")
    ap.add_argument("--window", type=float, default=12.0, help="target video duration (s) to locate best chorus drop")
    ap.add_argument("--clip-best", action="store_true", help=" directly slice output to bestWindow with smooth fade-in/out")
    args = ap.parse_args()
    try:
        res = fetch_and_profile(args.source, args.output, window_sec=args.window, clip_best=args.clip_best)
    except (EncryptedAudioError, FileNotFoundError) as e:
        print(f"music_fetch.py: {e}", file=sys.stderr)
        sys.exit(2)
    except Exception as e:
        print(f"music_fetch.py failed: {e}", file=sys.stderr)
        sys.exit(1)
    print("MUSIC " + json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
