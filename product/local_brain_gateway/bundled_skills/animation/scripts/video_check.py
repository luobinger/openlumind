"""Look at a rendered video before calling it done: a contact sheet of moments, plus what can be measured without eyes.

    python video_check.py out/film.mp4 .preview/film-sheet.png               9 moments spread over the video
    python video_check.py out/film.mp4 .preview/hook.png --at 0,0.5,1,2,3    exact moments (seconds)
    python video_check.py out/film.mp4 .preview/s.png --count 12 --width 360

The sheet is for looking at (view_image). The printed report is for everyone, including a model that only gets the text of an
image: per-moment brightness, colours and detail; per shot what moves (_motion.py: the camera's pan / zoom, how much of the
picture keeps moving and where, how much never moves, how fast things cross the frame); then the faults a machine can find —
black stretches, a picture that does not move for many seconds, shots with too little motion, flashing, an encoding that
browsers / QuickTime / the IDE's player refuse (yuv444p, HEVC, odd sizes), an MP4 that cannot start playing before it has
fully downloaded, a soundtrack that is silent, clipped or a different length from the picture. Whether it is beautiful is not
measurable; legibility of text over a busy background is only partly visible here (the detail figure of the moment it sits on).

Prints the report, then one `VIDEO {json}` line. Exit code 0 unless the file could not be read.
"""
import argparse
import json
import os
import re
import struct
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import _motion     # next to this script; frames.py --motion uses the same measure

SCAN_FPS = 8       # whole-video scan rate: enough to see a 0.25 s black flash or a cut, cheap on a 10-minute film
SCAN_W = 64        # scan frames are this wide, grey
MOTION_W = 256     # motion frames: 8 cells of 32 px across, the width _motion.py's thresholds were calibrated at


def ffmpeg_exe():
    """The ffmpeg inside imageio-ffmpeg — the IDE installs it with the animation skill and runs this script with that Python.

    Only that copy, never one found on PATH: a system ffmpeg can be built without libass, freetype or libvorbis
    (Homebrew's 8.1 is), and the IDE tells the model to use its own copy for every ffmpeg command for the same reason."""
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe() or ""
    except Exception:  # noqa: BLE001 - reported to the caller
        return ""


def probe(ff, path):
    err = subprocess.run([ff, "-hide_banner", "-i", path], capture_output=True, text=True, errors="replace").stderr
    info = {"duration": None, "video": None, "audio": None}
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if m:
        info["duration"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    for line in err.splitlines():
        if "Stream #" not in line:
            continue
        if "Video:" in line and "attached pic" not in line and info["video"] is None:
            v = line.split("Video:", 1)[1]
            size = re.search(r"(\d{2,5})x(\d{2,5})", v)
            fps = re.search(r"([\d.]+) fps", v)
            pix = re.search(r"\b(yuv\w+|rgb\w*|bgr\w*|gray\w*|nv12|nv21|argb|rgba|yuvj\w+)\b", v)
            info["video"] = {"codec": v.strip().split(",")[0].split(" ")[0], "profile": (re.search(r"\(([^)]*)\)", v.split(",")[0]) or [None, ""])[1],
                             "pix_fmt": pix.group(1) if pix else "", "width": int(size.group(1)) if size else None,
                             "height": int(size.group(2)) if size else None, "fps": float(fps.group(1)) if fps else None}
        if "Audio:" in line and info["audio"] is None:
            a = line.split("Audio:", 1)[1].strip()
            info["audio"] = {"codec": a.split(",")[0].split(" ")[0]}
    return info


def mp4_atoms(path, limit=64):
    """Top-level box types in order (an MP4 whose 'moov' comes after 'mdat' cannot start playing until it is fully loaded)."""
    order = []
    try:
        with open(path, "rb") as f:
            size_total = os.fstat(f.fileno()).st_size
            pos = 0
            while pos + 8 <= size_total and len(order) < limit:
                f.seek(pos)
                hdr = f.read(8)
                size, kind = struct.unpack(">I4s", hdr)
                if size == 1:
                    size = struct.unpack(">Q", f.read(8))[0]
                elif size == 0:
                    size = size_total - pos
                order.append(kind.decode("latin-1"))
                if size < 8:
                    break
                pos += size
    except OSError:
        return []
    return order


def scan(ff, path):
    """Grey 64-px-wide frames at SCAN_FPS for the whole video."""
    r = subprocess.run([ff, "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:v:0",
                        "-vf", f"fps={SCAN_FPS},scale={SCAN_W}:-2,format=gray", "-f", "rawvideo", "-"], capture_output=True)
    if r.returncode != 0 or not r.stdout:
        return None
    # Height from the first frame: scale keeps aspect, -2 rounds to even.
    probe_r = subprocess.run([ff, "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:v:0", "-frames:v", "1",
                              "-vf", f"scale={SCAN_W}:-2,format=gray", "-f", "rawvideo", "-"], capture_output=True)
    h = len(probe_r.stdout) // SCAN_W if probe_r.stdout else 0
    if h <= 0:
        return None
    n = len(r.stdout) // (SCAN_W * h)
    return np.frombuffer(r.stdout[: n * SCAN_W * h], dtype=np.uint8).reshape(n, h, SCAN_W).astype(np.float32) / 255.0


def motion_frames(ff, path, width, height):
    """Grey MOTION_W-wide frames at SCAN_FPS, streamed one at a time (a ten-minute film at this size would be 700 MB)."""
    h = max(2 * _motion.CELL, int(round(MOTION_W * height / width / 2)) * 2) if width and height else 144
    p = subprocess.Popen([ff, "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:v:0",
                          "-vf", f"fps={SCAN_FPS},scale={MOTION_W}:{h},format=gray", "-f", "rawvideo", "-"],
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    size = MOTION_W * h
    try:
        while True:
            buf = p.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(h, MOTION_W).astype(np.float32) / 255.0
    finally:
        p.stdout.close()
        p.kill()
        p.wait()


def motion(ff, path, v, seconds):
    """Per shot: what moves (see _motion.py). None when the picture is too small to measure."""
    ps = _motion.analyze(motion_frames(ff, path, v["width"], v["height"]), SCAN_FPS)
    if not ps:
        return None
    spans, transitions = _motion.shots(ps, seconds)
    return {"shots": [r for r in (_motion.span_report(ps, a, b) for a, b in spans) if r], "transitions": transitions}


def runs(mask, min_len_s):
    out, start = [], None
    for i, v in enumerate(np.append(mask, False)):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if (i - start) / SCAN_FPS >= min_len_s:
                out.append((round(start / SCAN_FPS, 2), round(i / SCAN_FPS, 2)))
            start = None
    return out


def grab(ff, path, t):
    r = subprocess.run([ff, "-hide_banner", "-loglevel", "error", "-ss", f"{t:.3f}", "-i", path, "-map", "0:v:0", "-frames:v", "1",
                        "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True)
    if r.returncode != 0 or not r.stdout:
        return None
    import io
    return Image.open(io.BytesIO(r.stdout)).convert("RGB")


def describe(img):
    """What a moment looks like, in numbers: brightness, contrast, near-black / near-white share, main colours, detail."""
    small = img.copy()
    small.thumbnail((160, 160))
    a = np.asarray(small, dtype=np.float32) / 255.0
    lum = a @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    gy, gx = np.abs(np.diff(lum, axis=0)).mean(), np.abs(np.diff(lum, axis=1)).mean()
    q = small.quantize(colors=5, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette()[:15]
    counts = sorted(q.getcolors() or [], reverse=True)
    total = sum(c for c, _ in counts) or 1
    colours = [{"hex": "#%02x%02x%02x" % tuple(pal[i * 3:i * 3 + 3]), "share": round(c / total * 100)} for c, i in counts[:4]]
    return {"brightness": round(float(lum.mean()) * 100), "contrast": round(float(lum.std()) * 100),
            "black": round(float((lum < 0.04).mean()) * 100), "white": round(float((lum > 0.96).mean()) * 100),
            "detail": round(float(gx + gy) * 100, 1), "colours": colours, "mean_rgb": [round(float(c) * 255) for c in a.reshape(-1, 3).mean(axis=0)]}


def sameness(moments):
    """How much the sampled moments differ: largest gap in brightness and in average colour between any two of them.
    10-22 晴天.mp4: nine moments over 45 s were 55–59 % bright with the same four colours — one scene from start to end with
    only the lyrics changing. A viewer sees that at once; a model that only gets the text of the sheet cannot, so say it."""
    if len(moments) < 3:
        return None
    b = [m["brightness"] for m in moments]
    rgb = np.array([m["mean_rgb"] for m in moments], dtype=np.float32)
    colour_gap = float(max(np.abs(rgb[i] - rgb[j]).max() for i in range(len(rgb)) for j in range(i + 1, len(rgb))))
    return {"brightness_range": max(b) - min(b), "colour_gap": round(colour_gap)}


def sheet(frames, times, out, width):
    cols = 3 if len(frames) > 4 else len(frames)
    rows = (len(frames) + cols - 1) // cols
    w = width
    h = int(round(frames[0].height * w / frames[0].width))
    pad = 6
    canvas = Image.new("RGB", (cols * w + (cols + 1) * pad, rows * h + (rows + 1) * pad), (128, 128, 128))
    try:
        font = ImageFont.load_default(size=max(12, w // 22))
    except TypeError:   # Pillow < 10.1 has only the small bitmap font
        font = ImageFont.load_default()
    for i, (fr, t) in enumerate(zip(frames, times)):
        x, y = pad + (i % cols) * (w + pad), pad + (i // cols) * (h + pad)
        canvas.paste(fr.resize((w, h)), (x, y))
        d = ImageDraw.Draw(canvas)
        label = f"{t:.2f}s"
        box = d.textbbox((0, 0), label, font=font)
        d.rectangle((x, y, x + box[2] - box[0] + 10, y + box[3] - box[1] + 8), fill=(0, 0, 0))
        d.text((x + 5, y + 3 - box[1]), label, fill=(255, 255, 255), font=font)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    canvas.save(out)


def stream_lengths(ff, path):
    out = {}
    for kind, sel in (("audio", "a:0"), ("video", "v:0")):
        r = subprocess.run([ff, "-hide_banner", "-nostats", "-i", path, "-map", f"0:{sel}", "-c", "copy", "-f", "null", "-"],
                           capture_output=True, text=True, errors="replace")
        times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", r.stderr)
        if r.returncode == 0 and times:
            hh, mm, ss = times[-1]
            out[kind] = round(int(hh) * 3600 + int(mm) * 60 + float(ss), 2)
    return out


def loudness(ff, path):
    r = subprocess.run([ff, "-hide_banner", "-nostats", "-i", path, "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True, errors="replace")
    tail = r.stderr[r.stderr.rfind("Summary:"):] if "Summary:" in r.stderr else ""
    num = lambda pat: float(m.group(1)) if (m := re.search(pat, tail)) else None  # noqa: E731
    return {"lufs": num(r"I:\s+(-?[\d.]+|-inf) LUFS"), "true_peak": num(r"Peak:\s+(-?[\d.]+|-inf) dBFS")}


def check(path, out, count, at, width, style="cinematic"):
    ff = ffmpeg_exe()
    if not ff:
        return None, ["没有 ffmpeg：这个 Python 里没有 imageio-ffmpeg——用 IDE 说明里点名的那个 Python 跑这个脚本。"]
    info = probe(ff, path)
    v = info["video"]
    if not v:
        return None, ["这个文件里没有画面（不是视频，或者 ffmpeg 读不出来）。"]
    dur = info["duration"] or 0
    problems, facts = [], {}

    # —— encoding: will it play where it is going? ——
    pix = v["pix_fmt"]
    if pix and pix not in ("yuv420p", "yuvj420p", "nv12"):
        problems.append(f"像素格式是 {pix}：浏览器、QuickTime、手机和 IDE 的播放器大多放不了（逐帧图 / RGBA 喂给 libx264 不写 -pix_fmt 就会变成 yuv444p）。重新编码时加 -pix_fmt yuv420p。")
    if v["codec"] in ("hevc", "h265"):
        problems.append("编码是 HEVC（H.265）：Chrome / Firefox 和不少 Windows 电脑放不了。要到处能放就用 H.264（-c:v libx264 -pix_fmt yuv420p）。")
    elif v["codec"] not in ("h264", "vp9", "av1", "vp8"):
        problems.append(f"编码是 {v['codec']}：不是浏览器和手机通用的那几种。交付用 H.264 + AAC 的 MP4（-c:v libx264 -pix_fmt yuv420p -c:a aac）。")
    if v["width"] and v["height"] and (v["width"] % 2 or v["height"] % 2):
        problems.append(f"画面 {v['width']}×{v['height']} 有奇数边：H.264 的 4:2:0 要偶数宽高，有的编码器直接报错、有的播放器会裁掉一像素。用 -vf scale=trunc(iw/2)*2:trunc(ih/2)*2。")
    if path.lower().endswith((".mp4", ".m4v", ".mov")):
        atoms = mp4_atoms(path)
        if "moov" in atoms and "mdat" in atoms and atoms.index("moov") > atoms.index("mdat"):
            problems.append("MP4 的索引（moov）在文件末尾：网页里要等整个文件下完才开始放。编码时加 -movflags +faststart（或 ffmpeg -i in.mp4 -c copy -movflags +faststart out.mp4）。")
        facts["faststart"] = "moov" in atoms and "mdat" in atoms and atoms.index("moov") < atoms.index("mdat")

    # —— the whole video at 8 fps, grey ——
    frames = scan(ff, path)
    if frames is not None and len(frames):
        mean = frames.reshape(len(frames), -1).mean(axis=1)
        std = frames.reshape(len(frames), -1).std(axis=1)
        diff = np.concatenate([[1.0], np.abs(np.diff(frames, axis=0)).reshape(len(frames) - 1, -1).mean(axis=1)]) if len(frames) > 1 else np.array([1.0])
        black = runs((mean < 0.03) & (std < 0.02), 0.5)
        frozen = runs(diff < 0.002, 3.0)
        cuts = int((diff[1:] > 0.25).sum())
        jumps = np.abs(np.diff(mean)) > 0.5
        flash_secs = [round(i / SCAN_FPS, 1) for i in range(len(jumps)) if jumps[i: i + SCAN_FPS].sum() > 3]
        facts.update({"black_spans": black, "still_spans": frozen, "hard_cuts": cuts})
        lead = [s for s in black if s[0] == 0]
        if lead and lead[0][1] >= 1.0:
            problems.append(f"开头 {lead[0][1]} 秒是黑的：要是不是故意的淡入，观众会以为视频坏了。")
        mid = [s for s in black if s[0] > 0 and s[1] < (len(frames) / SCAN_FPS) - 0.2]
        if mid:
            problems.append("中间有黑屏：" + "、".join(f"{a}–{b}s" for a, b in mid[:5]) + "（场景之间漏了画面、或者某一段没画出来）。")
        if len(frames) / SCAN_FPS - (black[-1][0] if black and black[-1][1] >= len(frames) / SCAN_FPS - 0.2 else 1e9) >= 3:
            problems.append(f"结尾 {round(len(frames) / SCAN_FPS - black[-1][0], 1)} 秒是黑的：结尾黑太久，像是没剪干净。")
        long_still = [s for s in frozen if s[1] - s[0] >= 6]
        if long_still:
            problems.append("画面完全不动超过 6 秒：" + "、".join(f"{a}–{b}s" for a, b in long_still[:5]) + "——除非是故意停住的字幕卡，观众会以为卡住了；给它一点持续的运动（缓慢推近、飘动的粒子、光影）。")
        # —— what moves, shot by shot ——
        moves = motion(ff, path, v, dur or len(frames) / SCAN_FPS)
        facts["motion"] = moves
        for i, r in enumerate((moves or {}).get("shots", []), 1):
            said = _motion.problem(r, style=style)
            # A shot that is frozen for most of its length already has the line above; one problem, not two.
            frozen_part = sum(max(0.0, min(r["to"], b) - max(r["from"], a)) for a, b in long_still)
            if said and frozen_part < 0.8 * (r["to"] - r["from"]):
                problems.append(f"镜头 {i}（{r['from']}–{r['to']}s）{said}")
        if flash_secs:
            problems.append(f"{flash_secs[0]}s 附近一秒内亮暗大幅跳变超过 3 次（频闪）：对光敏感的人有风险，WCAG 要求一秒不超过 3 次闪。")
    # —— moments for the sheet ——
    if at:
        times = [t for t in at if 0 <= t <= max(dur, 0.01)]
    else:
        n = max(1, count)
        times = [round(dur * (i + 0.5) / n, 2) for i in range(n)] if dur else [0.0]
    shots, moments = [], []
    for t in times:
        img = grab(ff, path, t)
        if img is None:
            continue
        shots.append((img, t))
        moments.append({"t": t, **describe(img)})
    if shots:
        sheet([s for s, _ in shots], [t for _, t in shots], out, width)
    facts["variety"] = sameness(moments)
    # —— soundtrack ——
    if info["audio"]:
        lens = stream_lengths(ff, path)
        facts["stream_seconds"] = lens
        if "audio" in lens and "video" in lens and abs(lens["audio"] - lens["video"]) > 0.25:
            longer = "声音" if lens["audio"] > lens["video"] else "画面"
            problems.append(f"声音 {lens['audio']}s、画面 {lens['video']}s，不一样长（{longer}长出 {round(abs(lens['audio'] - lens['video']), 2)}s）：合成时加 -shortest，或者把短的那条补齐。")
        loud = loudness(ff, path)
        facts["loudness"] = loud
        if loud["lufs"] is not None and loud["lufs"] < -60:
            problems.append("音轨是静音的：有音轨、没有声音。")
        elif loud["lufs"] is not None and dur >= 3 and (loud["lufs"] < -20 or loud["lufs"] > -11):
            problems.append(f"音量 {loud['lufs']} LUFS：网页 / 视频平台按 -14 放，{'太小' if loud['lufs'] < -20 else '太大'}。混音最后加 loudnorm=I=-14:TP=-1:LRA=11（细查用 audio 技能的 check.py）。")
        if loud["true_peak"] is not None and loud["true_peak"] > -0.5:
            problems.append(f"声音真峰值 {loud['true_peak']} dBTP，贴着 0：AAC 编码后会破音。限幅到 -1 dBTP（loudnorm 的 TP=-1）。")
    else:
        facts["audio"] = None
    report = {"file": os.path.abspath(path), "sheet": os.path.abspath(out) if shots else None, "seconds": round(dur, 2),
              "video": v, "audio": info["audio"], "moments": moments, **facts}
    return report, problems


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("video")
    ap.add_argument("sheet", help="where to write the contact sheet (PNG)")
    ap.add_argument("--count", type=int, default=9, help="moments spread evenly over the video (default 9)")
    ap.add_argument("--at", default="", help="exact moments in seconds, comma-separated (overrides --count)")
    ap.add_argument("--width", type=int, default=480, help="width of each frame in the sheet (default 480)")
    ap.add_argument("--style", choices=("cinematic", "product"), default="cinematic", help="shot motion standard: cinematic (default) or product (3D UI / clean promo)")
    a = ap.parse_args()
    if not os.path.isfile(a.video):
        print(f"video_check.py: no such file: {a.video}", file=sys.stderr)
        sys.exit(1)
    at = [float(x) for x in a.at.split(",") if x.strip()] if a.at else []
    report, problems = check(a.video, a.sheet, a.count, at, a.width, style=a.style)
    if report:
        v = report["video"]
        print(f"{os.path.basename(a.video)} · {report['seconds']}s · {v['width']}×{v['height']} · {v['fps']} fps · {v['codec']}{(' ' + v['profile']) if v['profile'] else ''} · {v['pix_fmt']}"
              + (f" · 声音 {report['audio']['codec']}" if report["audio"] else " · 没有音轨"))
        for m in report["moments"]:
            cols = " · ".join(f"{c['hex']} {c['share']}%" for c in m["colours"])
            print(f"  {m['t']:>7.2f}s  亮度 {m['brightness']}% · 对比 {m['contrast']} · 近黑 {m['black']}% · 近白 {m['white']}% · 细节 {m['detail']} · 主色 {cols}")
        if report.get("still_spans"):
            print("  画面不动：" + "、".join(f"{a_}–{b}s" for a_, b in report["still_spans"][:8]))
        moves = report.get("motion")
        if moves:
            print(f"  运动（每个镜头；镜头自己的推拉平移扣掉以后，再看画面里的东西在不在动——{MOTION_W} 像素宽、每秒 {SCAN_FPS} 帧量的）：")
            for i, r in enumerate(moves["shots"], 1):
                print(f"    镜头 {i} · {r['from']}–{r['to']}s：{_motion.describe(r)}")
            if moves["transitions"]:
                print("    切换 / 转场：" + "、".join(f"{a_}–{b}s" for a_, b in moves["transitions"][:12]))
        var = report.get("variety")
        if var:
            same = var["brightness_range"] <= 6 and var["colour_gap"] <= 25   # 晴天.mp4：4% / 18；宣传片 life.mp4：35% / 117
            print(f"  画面变化：{len(report['moments'])} 个时刻之间亮度最多差 {var['brightness_range']}%、平均色最多差 {var['colour_gap']}/255"
                  + ("——几乎是同一个画面从头到尾（只有小东西在变）；是不是你要的，看拼图定。" if same else "。"))
        if report.get("sheet"):
            print(f"拼图：{report['sheet']}（用 view_image 看）")
    print("问题：" if problems else "没量出问题（好不好看量不出来——看拼图）。")
    for p in problems:
        print(f"- {p}")
    if any(p.startswith("镜头 ") for p in problems):
        print(_motion.ADVICE)
    out = dict(report or {})
    out["problems"] = problems
    print("VIDEO " + json.dumps(out, ensure_ascii=False, default=float))


if __name__ == "__main__":
    main()
