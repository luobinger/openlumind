"""Listen by numbers: loudness, peaks, clipping, silence, stereo and tone balance of an audio file (or a video's soundtrack).

    python check.py song.wav                       a music bed or a full mix (target -14 LUFS, the level web / video platforms play at)
    python check.py out/film.mp4                   a video: its soundtrack, plus whether audio and picture are the same length
    python check.py sfx/jump.wav --kind sfx        a sound effect: peak and length matter, loudness targets do not
    python check.py bgm.ogg --target -16           a game's music bed sits lower, so effects and voice cut through

Nobody here can hear the result, so this reads what can be measured and says it in plain words. It catches mechanical faults —
too quiet or too loud for where it plays, clipping, a silent gap or a silent start, mono or out-of-phase stereo, a mix with nothing
above 2 kHz (pure-sine "beeps" sound like that), a boomy low end, audio and video of different lengths. Whether the music is
good is still a judgement this cannot make.

Prints a readable report, then one `AUDIO {json}` line. Exit code 0 unless the file could not be read.
"""
import argparse
import json
import os
import re
import subprocess
import sys

import numpy as np

RATE = 48000
MAX_SECONDS = 20 * 60   # analyse at most the first 20 minutes (a 48 kHz stereo float buffer of that is ~460 MB)


def ffmpeg_exe():
    """The ffmpeg inside imageio-ffmpeg — the IDE installs it with the audio skill and runs this script with that Python.

    Only that copy, never one found on PATH: a system ffmpeg can be built without libass, freetype or libvorbis
    (Homebrew's 8.1 is), and the IDE tells the model to use its own copy for every ffmpeg command for the same reason."""
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe() or ""
    except Exception:  # noqa: BLE001 - reported to the caller
        return ""


def probe(ff, path):
    """Duration and streams from `ffmpeg -i` (imageio-ffmpeg ships no ffprobe)."""
    r = subprocess.run([ff, "-hide_banner", "-i", path], capture_output=True, text=True, errors="replace")
    err = r.stderr
    info = {"duration": None, "audio": None, "video": None}
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if m:
        info["duration"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    for line in err.splitlines():
        if "Stream #" in line and "Audio:" in line and info["audio"] is None:
            a = line.split("Audio:", 1)[1].strip()
            rate = re.search(r"(\d+) Hz", a)
            info["audio"] = {"codec": a.split(",")[0].split(" ")[0], "rate": int(rate.group(1)) if rate else None,
                             "layout": ("mono" if " mono" in a else "stereo" if "stereo" in a else a.split(",")[2].strip() if a.count(",") >= 2 else "")}
        if "Stream #" in line and "Video:" in line and "attached pic" not in line and info["video"] is None:
            info["video"] = {"codec": line.split("Video:", 1)[1].strip().split(",")[0].split(" ")[0]}
    return info


def stream_durations(ff, path):
    """Exact audio and video stream lengths, decoded (container durations lie when one stream is cut short)."""
    out = {}
    for kind, sel in (("audio", "a:0"), ("video", "v:0")):
        r = subprocess.run([ff, "-hide_banner", "-nostats", "-i", path, "-map", f"0:{sel}", "-c", "copy", "-f", "null", "-"],
                           capture_output=True, text=True, errors="replace")
        times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", r.stderr)
        if r.returncode == 0 and times:
            h, mi, s = times[-1]
            out[kind] = int(h) * 3600 + int(mi) * 60 + float(s)
    return out


def ebur128(ff, path):
    """Integrated loudness (LUFS), loudness range (LU) and true peak (dBTP) — ITU-R BS.1770 as ffmpeg measures it."""
    r = subprocess.run([ff, "-hide_banner", "-nostats", "-i", path, "-map", "0:a:0", "-t", str(MAX_SECONDS),
                        "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True, errors="replace")
    tail = r.stderr[r.stderr.rfind("Summary:"):] if "Summary:" in r.stderr else ""
    num = lambda pat: float(m.group(1)) if (m := re.search(pat, tail)) else None  # noqa: E731
    return {"lufs": num(r"I:\s+(-?[\d.]+|-inf) LUFS"), "lra": num(r"LRA:\s+(-?[\d.]+) LU"), "true_peak": num(r"Peak:\s+(-?[\d.]+|-inf) dBFS")}


def decode(ff, path, mono):
    """Float samples as two columns. A mono source is decoded as mono and the column copied: asking ffmpeg for two channels
    upmixes with a -3 dB pan law, so a mono file clipped at full scale read as -3 dBFS with no clipping (10-22, the test
    caught it — game effects and the sine-wave scores from those sessions are all mono)."""
    r = subprocess.run([ff, "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:a:0", "-t", str(MAX_SECONDS),
                        "-f", "f32le", "-ac", "1" if mono else "2", "-ar", str(RATE), "-"], capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip()[-300:] or f"ffmpeg exited {r.returncode}")
    x = np.frombuffer(r.stdout, dtype="<f4")
    return np.repeat(x[:, None], 2, axis=1) if mono else x.reshape(-1, 2)


def db(x):
    return round(20 * np.log10(x), 1) if x > 0 else float("-inf")


def spans(mask, hop, min_len):
    """Runs of True in a per-window mask, as (start, end) seconds, at least min_len long."""
    out, start = [], None
    for i, v in enumerate(np.append(mask, False)):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if (i - start) * hop >= min_len:
                out.append((round(start * hop, 2), round(i * hop, 2)))
            start = None
    return out


def bands(x):
    """Share of the average power spectrum in five bands, the spectral centroid, and `above_2k_db`: for each moment, how far the
    energy above 2 kHz sits below the whole (median over the file).

    Why a dB median and not the plain share: music keeps most of its energy below 2 kHz, so a real mix has well under 1 % above
    it and a share threshold flags real instruments as "no harmonics" (10-22 calibration: a GeneralUser GS render had 0.5 %).
    In dB the two kinds sit far apart — real-instrument mixes -10 to -25 dB (three GeneralUser GS demo songs and a 5-track
    test arrangement), the sine-wave scores from the 10-22 sessions -55 to -84 dB. A lone bass track also lands near -74 dB,
    which is why the finding says so instead of calling it a sine."""
    mono = x.mean(axis=1)
    n = 4096
    frames = len(mono) // n
    if frames < 2:
        return None
    win = np.hanning(n)
    freqs = np.fft.rfftfreq(n, 1 / RATE)
    audible = (freqs >= 20) & (freqs < 20000)
    step = max(1, frames // 400)   # at most ~400 frames: enough for an average, fast on a 20-minute file
    spec = np.zeros(n // 2 + 1)
    high = []
    for f in range(0, frames, step):
        p = np.abs(np.fft.rfft(mono[f * n:(f + 1) * n] * win)) ** 2
        total = p[audible].sum()
        if total <= 1e-9:
            continue
        spec += p
        high.append(p[freqs >= 2000].sum() / total)
    if not high:
        return None
    edges = [("sub", 20, 60), ("low", 60, 250), ("low_mid", 250, 2000), ("high_mid", 2000, 6000), ("air", 6000, 20000)]
    total = spec[audible].sum() or 1
    share = {name: round(float(spec[(freqs >= lo) & (freqs < hi)].sum() / total * 100), 1) for name, lo, hi in edges}
    share["above_2k_db"] = round(float(10 * np.log10(np.median(high) + 1e-12)), 1)
    share["centroid_hz"] = int((freqs * spec).sum() / (spec.sum() or 1))
    return share


def analyse(path, kind, target):
    ff = ffmpeg_exe()
    if not ff:
        return {"error": "no ffmpeg: imageio-ffmpeg is not installed in this Python"}, ["没有 ffmpeg：这个 Python 里没有 imageio-ffmpeg——用 IDE 说明里点名的那个 Python 跑这个脚本。"]
    info = probe(ff, path)
    if not info["audio"]:
        # 图片在 ffmpeg 眼里也是一条「视频流」（png / svg / jpeg），有时长的才算没声音的视频。
        silent_video = bool(info["video"]) and (info["duration"] or 0) > 0.5
        return {"error": "no audio stream", "video": silent_video}, ["这个文件里没有音轨" + ("（是一段没声音的视频）。" if silent_video else "。")]
    x = decode(ff, path, info["audio"]["layout"] == "mono")
    seconds = len(x) / RATE
    loud = ebur128(ff, path)
    peak = float(np.abs(x).max()) if len(x) else 0.0
    clipped = int((np.abs(x) >= 0.999).sum())
    dc = [round(float(x[:, c].mean()), 4) for c in (0, 1)]
    hop = 0.05
    w = int(RATE * hop)
    rms = np.sqrt((x[: len(x) // w * w].reshape(-1, w, 2) ** 2).mean(axis=(1, 2))) if len(x) >= w else np.array([])
    rms_db = 20 * np.log10(np.maximum(rms, 1e-9))
    silent = spans(rms_db < -60, hop, 0.4)
    side = x[:, 0] - x[:, 1]
    mid = x[:, 0] + x[:, 1]
    mono_like = float(np.sqrt((side ** 2).mean())) < 1e-4 * max(1e-9, float(np.sqrt((mid ** 2).mean())))
    corr = None
    if not mono_like and x[:, 0].std() > 0 and x[:, 1].std() > 0:
        corr = round(float(np.corrcoef(x[:, 0], x[:, 1])[0, 1]), 2)
    tone = bands(x)
    result = {"file": os.path.abspath(path), "seconds": round(seconds, 2), "kind": kind, "target_lufs": target,
              "lufs": loud["lufs"], "lra": loud["lra"], "true_peak_dbtp": loud["true_peak"], "peak_dbfs": db(peak),
              "clipped_samples": clipped, "dc_offset": dc, "silent_spans": silent, "stereo": "mono" if mono_like else "stereo",
              "lr_correlation": corr, "bands_percent": tone, "source": info["audio"]}
    if info["video"]:
        lens = stream_durations(ff, path)
        result["stream_seconds"] = {k: round(v, 2) for k, v in lens.items()}
    return result, problems(result)


def problems(r):
    """Plain-language findings. Conservative on purpose: a check that cries wolf gets ignored, then it protects nothing."""
    out = []
    lufs, tp, kind, target = r["lufs"], r["true_peak_dbtp"], r["kind"], r["target_lufs"]
    if r["peak_dbfs"] == float("-inf"):
        return ["整个文件是静音的：一个声音都没有。"]
    if kind != "sfx" and lufs is not None and r["seconds"] >= 3:
        gap = round(lufs - target, 1)
        if gap <= -4:
            out.append(f"整体偏小：{lufs} LUFS，比目标 {target} 低 {-gap} dB。混音最后整体推上去：ffmpeg -af loudnorm=I={target}:TP=-1:LRA=11（或总线增益 +{-gap} dB 再加限幅），别一轨一轨地推。")
        elif gap >= 3:
            out.append(f"整体偏大：{lufs} LUFS，比目标 {target} 高 {gap} dB——平台会把它压下来，压缩过头的动态也回不来了。降到 {target}：ffmpeg -af loudnorm=I={target}:TP=-1:LRA=11。")
    if tp is not None and tp > -0.5:
        out.append(f"真峰值 {tp} dBTP，贴着 0：转成 MP3 / AAC 之后会削波。最后一步加限幅到 -1 dBTP（loudnorm 的 TP=-1，或 alimiter=limit=0.89）。")
    if r["clipped_samples"] > 0:
        out.append(f"有 {r['clipped_samples']} 个采样点打到满幅（削波，听起来是噼啪 / 破音）：合成或混音时总量超了。先把各轨降下来，再在总线上限幅。")
    if kind == "sfx" and r["peak_dbfs"] < -12:
        out.append(f"音效太轻：峰值只有 {r['peak_dbfs']} dBFS。游戏里一般把单个音效做到峰值 -6～-1 dBFS，音量交给总线和游戏里的音量设置。")
    lead = [s for s in r["silent_spans"] if s[0] == 0]
    if lead and lead[0][1] >= (0.15 if kind == "sfx" else 1.0):
        out.append(f"开头 {lead[0][1]} 秒是静音" + ("：音效会比动作慢半拍——把开头的空白裁掉（ffmpeg -af silenceremove=start_periods=1:start_threshold=-60dB）。" if kind == "sfx" else "：要是不是故意留的，片头会显得像坏了。"))
    # 结尾那段不算「中间」：渲染时留的混响尾巴衰减完就是静音（render.mjs 默认留 2.5 秒），最后一个窗口可能不满 50 ms。
    inner = [s for s in r["silent_spans"] if s[0] > 0 and s[1] < r["seconds"] - 0.15 and s[1] - s[0] >= 1.0]
    if inner and kind != "sfx":
        listed = "、".join(f"{a}–{b}s" for a, b in inner[:5])
        out.append(f"中间有 {len(inner)} 段静音（{listed}）：音乐断了还是排程漏了这几段，对一下。")
    if r["dc_offset"] and max(abs(v) for v in r["dc_offset"]) > 0.02:
        out.append(f"直流偏移 {r['dc_offset']}：波形整体偏离 0，会吃掉响度空间、剪接处有咔哒。加 highpass=f=20。")
    if r["lr_correlation"] is not None and r["lr_correlation"] < -0.2:
        out.append(f"左右声道相关性 {r['lr_correlation']}：两边反相，手机 / 蓝牙音箱合成单声道时会互相抵消、声音变空。检查有没有把一个声道乘了 -1。")
    t = r.get("bands_percent")
    if t and kind != "sfx" and r["seconds"] >= 3:
        if t["above_2k_db"] < -45:
            out.append(f"2 kHz 以上比整体低 {-t['above_2k_db']} dB（真乐器的混音一般低 10～25 dB）：几乎没有泛音，听起来是闷的，或者是纯正弦波那种电子表哔哔声。"
                       "单独一条低音轨道这样是正常的；整首曲子这样就换有泛音的音色——用 render.mjs 渲真乐器，或者自己合成时用锯齿 / 方波加低通、多叠几层泛音。")
        if t["sub"] > 35:
            out.append(f"20–60 Hz 的超低频占 {t['sub']}%：手机和笔记本外放根本放不出来，还把整体响度顶住了。给不是低音的轨道加 highpass=f=100，低音本身也收一点 60 Hz 以下。")
    v = r.get("stream_seconds") or {}
    if "audio" in v and "video" in v and abs(v["audio"] - v["video"]) > 0.25:
        longer = "音频" if v["audio"] > v["video"] else "画面"
        out.append(f"音频 {v['audio']}s、画面 {v['video']}s，不一样长：{longer}多出 {round(abs(v['audio'] - v['video']), 2)}s"
                   + ("（播到最后画面停在最后一帧干响）。" if longer == "音频" else "（最后一段没有声音）。") + "合成时用 -shortest，或者把短的那条补齐。")
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("file")
    ap.add_argument("--kind", choices=["mix", "music", "sfx", "voice"], default="mix")
    ap.add_argument("--target", type=float, default=None, help="integrated loudness target in LUFS (default: -14 for mix / music, -16 for voice)")
    a = ap.parse_args()
    target = a.target if a.target is not None else (-16.0 if a.kind == "voice" else -14.0)
    if not os.path.isfile(a.file):
        print(f"check.py: no such file: {a.file}", file=sys.stderr)
        sys.exit(1)
    try:
        r, found = analyse(a.file, a.kind, target)
    except Exception as e:  # noqa: BLE001 - a file ffmpeg cannot decode
        print(f"check.py: could not read {a.file}: {e}", file=sys.stderr)
        sys.exit(1)
    if "error" not in r:
        t = r.get("bands_percent") or {}
        print(f"{os.path.basename(a.file)} · {r['seconds']}s · {r['stereo']}" + (f" · 声源 {r['source']['codec']} {r['source']['rate']} Hz" if r.get("source") else ""))
        # 响度按 400 ms 一块算（BS.1770 的门限）：比这短的音效 ffmpeg 回 -70，那不是「很小」，是量不了——只说峰值。
        loud = (f"响度 {r['lufs']} LUFS（目标 {target}）· 响度范围 {r['lra']} LU · " if r["seconds"] >= 0.4 and a.kind != "sfx"
                else ("响度：太短（不到 0.4 秒），只看峰值 · " if r["seconds"] < 0.4 else ""))
        print(f"{loud}真峰值 {r['true_peak_dbtp']} dBTP · 采样峰值 {r['peak_dbfs']} dBFS · 削波 {r['clipped_samples']} 个点")
        if t:
            print(f"频段（能量占比）：超低 {t['sub']}% · 低 {t['low']}% · 中低 {t['low_mid']}% · 中高 {t['high_mid']}% · 高 {t['air']}% · 2 kHz 以上比整体低 {-t['above_2k_db']} dB · 频谱重心 {t['centroid_hz']} Hz")
        if r["silent_spans"]:
            print("静音：" + "、".join(f"{s}–{e}s" for s, e in r["silent_spans"][:8]))
        if r.get("stream_seconds"):
            print("流长度：" + "、".join(f"{k} {v}s" for k, v in r["stream_seconds"].items()))
    print("问题：" if found else "没量出问题（量不出好不好听，只说明没有响度 / 削波 / 静音 / 音画长度这类硬伤）。")
    for line in found:
        print(f"- {line}")
    r["problems"] = found
    print("AUDIO " + json.dumps(r, ensure_ascii=False, default=float))


if __name__ == "__main__":
    main()
