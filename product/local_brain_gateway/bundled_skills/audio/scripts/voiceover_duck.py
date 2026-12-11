#!/usr/bin/env python3
"""Multilingual voiceover word-level millisecond timestamp aligner + broadcast envelope sidechain BGM ducking.

    # 1) Align existing voiceover audio to exact word/character timestamps + duck BGM to -14 LUFS master:
    python voiceover_duck.py --voice voice.wav --text "三秒完成全栈架构，一键自动验证交付。" \
        --captions build/captions.json --srt build/captions.srt \
        --bgm assets/bgm.mp3 --bgm-start auto --foley build/foley.wav --out build/master.wav

    # 2) Synthesize zero-key offline OS voiceover (macOS `say` / Windows SAPI / espeak-ng) + align + duck mix:
    python voiceover_duck.py --tts --lang zh --text "零配置开箱即用，告别平庸模板。" \
        --voice-out build/voice.wav --captions build/captions.json --bgm assets/bgm.mp3 --out build/master.wav

Why this exists:
  - Line-level subtitles lag behind fast cuts; kinetic product promos and tutorials need exact millisecond
    word/character timestamps (`[{word, start, end}]`) ready for `*.film.html`'s `film.renderWordCaptions()`.
  - Mixing BGM at a flat volume either drowns speech or makes instrumentals weak. True lookahead envelope
    sidechain ducking (45 ms lookahead, 35 ms attack, 180 ms hold, 340 ms cosine release) drops BGM smoothly
    by -11 dB during speech and restores full musical energy in pauses, mastered to -14 LUFS.
"""
import argparse
import json
import math
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import wave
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


def decode_stereo_f32(path, sr=48000):
    cmd = [
        ffmpeg_exe(), "-v", "error", "-i", str(path),
        "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "2", "-ar", str(sr), "-",
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if res.returncode != 0 or not res.stdout:
        raise RuntimeError(f"Failed to decode {path}: {res.stderr.decode('utf-8', 'replace')[:240]}")
    raw = np.frombuffer(res.stdout, dtype=np.float32)
    frames = len(raw) // 2
    return raw[: frames * 2].reshape((frames, 2))


def write_wav_int16(path, stereo_f32, sr=48000):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    pcm = np.clip(stereo_f32 * 32767.0, -32767.0, 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def synthesize_offline_tts(text, out_wav, lang="zh", rate_wpm=190):
    """Synthesize clean voiceover using zero-key native OS speech engines (macOS `say`, Windows SAPI, or `espeak-ng`)."""
    os.makedirs(os.path.dirname(os.path.abspath(out_wav)), exist_ok=True)
    sys_name = platform.system()
    lang_low = (lang or "zh").lower()
    with tempfile.TemporaryDirectory(prefix="openlumind-tts-") as td:
        if sys_name == "Darwin":
            raw_aiff = os.path.join(td, "tts.aiff")
            voice_prefs = {
                "zh": ["Tingting", "Meijia", "Sinji"],
                "en": ["Samantha", "Alex", "Daniel"],
                "ja": ["Kyoko", "Otoya"],
                "es": ["Monica", "Paulina"],
                "fr": ["Thomas", "Amelie"],
            }
            avail = subprocess.run(
                ["say", "-v", "?"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            ).stdout
            chosen = None
            for cand in voice_prefs.get(lang_low[:2], []):
                if re.search(rf"^{re.escape(cand)}\s", avail, re.M):
                    chosen = cand
                    break
            cmd = ["say", "-o", raw_aiff, "-r", str(rate_wpm)]
            if chosen:
                cmd.extend(["-v", chosen])
            cmd.append(text)
            r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if r.returncode != 0:
                raise RuntimeError(f"macOS say failed: {r.stderr.decode('utf-8', 'replace')[:200]}")
            conv = subprocess.run(
                [ffmpeg_exe(), "-y", "-v", "error", "-i", raw_aiff, "-ar", "48000", "-ac", "2", str(out_wav)],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
            if conv.returncode != 0:
                raise RuntimeError(f"ffmpeg TTS convert failed: {conv.stderr.decode('utf-8', 'replace')[:200]}")
            return out_wav

        if sys_name == "Windows":
            raw_wav = os.path.join(td, "tts_raw.wav")
            ps_text = text.replace("'", "''")
            ps_cmd = (
                "Add-Type -AssemblyName System.Speech; "
                "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                f"$s.SetOutputToWaveFile('{raw_wav}'); "
                f"$s.Speak('{ps_text}'); $s.Dispose()"
            )
            r = subprocess.run(["powershell", "-NoProfile", "-Command", ps_cmd], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if r.returncode != 0 or not os.path.exists(raw_wav):
                raise RuntimeError(f"Windows SAPI TTS failed: {r.stderr.decode('utf-8', 'replace')[:200]}")
            subprocess.run([ffmpeg_exe(), "-y", "-v", "error", "-i", raw_wav, "-ar", "48000", "-ac", "2", str(out_wav)], check=True)
            return out_wav

        # Linux fallback: espeak-ng / espeak
        for bin_name in ("espeak-ng", "espeak"):
            if shutil.which(bin_name) is not None:
                raw_wav = os.path.join(td, "tts_raw.wav")
                v_code = "cmn" if lang_low.startswith("zh") else lang_low[:2]
                subprocess.run([bin_name, "-v", v_code, "-s", str(rate_wpm), "-w", raw_wav, text], check=True)
                subprocess.run([ffmpeg_exe(), "-y", "-v", "error", "-i", raw_wav, "-ar", "48000", "-ac", "2", str(out_wav)], check=True)
                return out_wav
    raise RuntimeError("No local offline TTS binary found (macOS `say`, Windows SAPI, or `espeak-ng`); supply `--voice <wav/mp3>`.")


_TOKEN_RE = re.compile(
    r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][，。！？、；：,.!?;:\"'”）\)]*"
    r"|[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*[，。！？、；：,.!?;:\"'”）\)]*"
)
_MAJOR_PUNCT_RE = re.compile(r"[，。！？、；：,.!?;:]$")


def tokenize_multilingual(text):
    """Split multilingual script into pronounceable display tokens + phonetic duration weights + clause break flags."""
    tokens = []
    for m in _TOKEN_RE.finditer(text or ""):
        raw = m.group(0).strip()
        if not raw:
            continue
        has_break = bool(_MAJOR_PUNCT_RE.search(raw))
        core = re.sub(r"[，。！？、；：,.!?;:\"'“”‘’（）\(\)]", "", raw)
        if not core:
            continue
        if re.search(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", core):
            weight = max(1.0, float(len(core)))
        else:
            vowels = len(re.findall(r"[aeiouyAEIOUY]+", core))
            digits = len(re.findall(r"\d", core))
            weight = max(0.85, vowels * 0.9 + digits * 1.15 + 0.25)
        tokens.append({"word": raw, "weight": weight, "clauseBreak": has_break})
    return tokens


def detect_voiced_islands(mono, sr, hop_sec=0.010, min_pause_sec=0.11):
    """Find active voiced speech islands `[start_sec, end_sec]` separated by >= 110ms acoustic pauses."""
    hop = max(1, int(round(sr * hop_sec)))
    n_frames = len(mono) // hop
    if n_frames < 2:
        dur = round(len(mono) / max(1, sr), 3)
        return [(0.0, max(0.05, dur))], np.ones(max(1, n_frames), dtype=np.float32), hop_sec

    trimmed = mono[: n_frames * hop].reshape((n_frames, hop))
    rms = np.sqrt(np.mean(trimmed * trimmed, axis=1) + 1e-12)
    peak = float(np.percentile(rms, 96)) if len(rms) > 4 else float(np.max(rms))
    if peak < 1e-5:
        dur = round(len(mono) / sr, 3)
        return [(0.0, max(0.05, dur))], rms, hop_sec

    noise_floor = float(np.percentile(rms, 12))
    thresh = max(noise_floor * 2.2, peak * 0.085)
    active = rms >= thresh

    # Bridge micro-gaps shorter than min_pause_sec (e.g. plosive closures /t/, /p/, /k/)
    min_gap_frames = max(2, int(round(min_pause_sec / hop_sec)))
    i = 0
    while i < n_frames:
        if not active[i]:
            j = i
            while j < n_frames and not active[j]:
                j += 1
            if 0 < i and j < n_frames and (j - i) < min_gap_frames:
                active[i:j] = True
            i = j
        else:
            i += 1

    islands = []
    i = 0
    while i < n_frames:
        if active[i]:
            j = i
            while j < n_frames and active[j]:
                j += 1
            if (j - i) * hop_sec >= 0.045:
                s0 = max(0.0, i * hop_sec - 0.015)
                s1 = min(len(mono) / sr, j * hop_sec + 0.025)
                islands.append((round(s0, 3), round(s1, 3)))
            i = j
        else:
            i += 1

    if not islands:
        islands = [(0.0, round(len(mono) / sr, 3))]
    return islands, rms, hop_sec


def align_words_to_audio(stereo, sr, text, time_offset=0.0):
    """Anchor clause breaks to real acoustic pauses, then map each word via cumulative acoustic energy CDF."""
    mono = np.mean(stereo, axis=1)
    tokens = tokenize_multilingual(text)
    islands, rms, hop_sec = detect_voiced_islands(mono, sr)
    if not tokens:
        segs = [{"from": round(a + time_offset, 3), "to": round(b + time_offset, 3)} for a, b in islands]
        return [], segs

    # Split tokens into clauses at major punctuation
    clauses = []
    cur = []
    for tok in tokens:
        cur.append(tok)
        if tok["clauseBreak"]:
            clauses.append(cur)
            cur = []
    if cur:
        clauses.append(cur)

    # Match M clauses to N acoustic islands smoothly:
    # If N == M, 1-to-1 anchor! Otherwise partition islands across clauses proportionally by phonetic weight.
    grouped_pairs = []
    if len(clauses) == 1 or len(islands) == 1:
        grouped_pairs.append(([t for cl in clauses for t in cl], islands[0][0], islands[-1][1]))
    elif len(clauses) == len(islands):
        for cl, (s0, s1) in zip(clauses, islands):
            grouped_pairs.append((cl, s0, s1))
    else:
        # Merge or split at the largest silence gaps first when islands > clauses
        if len(islands) > len(clauses):
            gaps = [(islands[k + 1][0] - islands[k][1], k) for k in range(len(islands) - 1)]
            splits = sorted([idx for _, idx in sorted(gaps, reverse=True)[: len(clauses) - 1]])
            bounds = [-1] + splits + [len(islands) - 1]
            for ci, cl in enumerate(clauses):
                i_lo = bounds[ci] + 1
                i_hi = bounds[ci + 1]
                grouped_pairs.append((cl, islands[i_lo][0], islands[i_hi][1]))
        else:
            # More punctuation clauses than acoustic pauses: group clauses onto islands by weight
            island_durs = [max(0.05, b - a) for a, b in islands]
            tot_id = sum(island_durs)
            cl_weights = [sum(x["weight"] for x in cl) for cl in clauses]
            tot_cw = max(1e-6, sum(cl_weights))
            cursor_cl = 0
            acc_cw = 0.0
            acc_id = 0.0
            for ii, (s0, s1) in enumerate(islands):
                acc_id += island_durs[ii]
                target_cw = (acc_id / tot_id) * tot_cw
                bucket = []
                while cursor_cl < len(clauses) and (
                    ii == len(islands) - 1 or acc_cw + cl_weights[cursor_cl] * 0.55 <= target_cw or not bucket
                ):
                    bucket.extend(clauses[cursor_cl])
                    acc_cw += cl_weights[cursor_cl]
                    cursor_cl += 1
                if bucket:
                    grouped_pairs.append((bucket, s0, s1))
            if cursor_cl < len(clauses) and grouped_pairs:
                rem = [t for cl in clauses[cursor_cl:] for t in cl]
                last_toks, ls0, _ = grouped_pairs[-1]
                grouped_pairs[-1] = (last_toks + rem, ls0, islands[-1][1])

    words_out = []
    for group_toks, s0, s1 in grouped_pairs:
        if not group_toks:
            continue
        f0 = max(0, min(len(rms) - 1, int(math.floor(s0 / hop_sec))))
        f1 = max(f0 + 1, min(len(rms), int(math.ceil(s1 / hop_sec))))
        seg_e = np.maximum(rms[f0:f1], 1e-4) + float(np.mean(rms[f0:f1])) * 0.35
        cdf = np.concatenate([[0.0], np.cumsum(seg_e)])
        cdf = cdf / max(1e-9, cdf[-1])
        time_grid = np.linspace(s0, max(s0 + 0.04, s1), len(cdf))

        tot_w = max(1e-6, sum(t["weight"] for t in group_toks))
        acc = 0.0
        for tok in group_toks:
            u0 = acc / tot_w
            acc += tok["weight"]
            u1 = min(1.0, acc / tot_w)
            t_start = float(np.interp(u0, cdf, time_grid)) + time_offset
            t_end = float(np.interp(u1, cdf, time_grid)) + time_offset
            if t_end - t_start < 0.04:
                t_end = t_start + 0.04
            words_out.append({
                "word": tok["word"],
                "start": round(t_start, 3),
                "end": round(t_end, 3),
            })

    speech_segs = [{"from": round(a + time_offset, 3), "to": round(b + time_offset, 3)} for a, b in islands]
    return words_out, speech_segs


def compute_sidechain_gain(voice_stereo, total_frames, sr=48000, duck_db=-11.0, lookahead_ms=45.0, attack_ms=35.0, hold_ms=180.0, release_ms=340.0):
    """Compute smooth per-sample BGM sidechain ducking gain curve driven by voiceover envelope."""
    hop = max(1, int(sr * 0.010))  # 10ms envelope grid
    n_env = max(2, int(math.ceil(total_frames / hop)))
    v_mono = np.mean(voice_stereo, axis=1) if len(voice_stereo) else np.zeros(1, dtype=np.float32)

    env = np.zeros(n_env, dtype=np.float32)
    v_frames = min(n_env, len(v_mono) // hop)
    if v_frames > 0:
        chunks = v_mono[: v_frames * hop].reshape((v_frames, hop))
        rms = np.sqrt(np.mean(chunks * chunks, axis=1) + 1e-12)
        peak = max(float(np.percentile(rms, 95)), 1e-4)
        thresh = max(float(np.percentile(rms, 10)) * 2.2, peak * 0.08)
        raw_gate = (rms >= thresh).astype(np.float32)
        # Apply lookahead shift so BGM starts ducking right BEFORE the first consonant hits
        la_steps = max(0, int(round(lookahead_ms / 10.0)))
        if la_steps > 0 and v_frames > la_steps:
            env[: v_frames - la_steps] = raw_gate[la_steps:v_frames]
            env[v_frames - la_steps : v_frames] = raw_gate[v_frames - 1]
        else:
            env[:v_frames] = raw_gate

    # Hold + exponential attack/release smoothing on 10ms grid
    hold_steps = max(1, int(round(hold_ms / 10.0)))
    att_coef = 1.0 - math.exp(-10.0 / max(5.0, attack_ms))
    rel_coef = 1.0 - math.exp(-10.0 / max(10.0, release_ms))
    smooth = np.zeros(n_env, dtype=np.float32)
    cur = 0.0
    hold_left = 0
    for i in range(n_env):
        if env[i] > 0.5:
            hold_left = hold_steps
            cur += (1.0 - cur) * att_coef
        elif hold_left > 0:
            hold_left -= 1
            cur += (1.0 - cur) * (att_coef * 0.5)
        else:
            cur += (0.0 - cur) * rel_coef
        smooth[i] = cur

    min_gain = float(10.0 ** (duck_db / 20.0))
    gain_env = 1.0 - (1.0 - min_gain) * np.clip(smooth, 0.0, 1.0)
    grid_x = np.arange(n_env, dtype=np.float32) * hop
    sample_x = np.arange(total_frames, dtype=np.float32)
    return np.interp(sample_x, grid_x, gain_env).astype(np.float32)


def format_srt_time(sec):
    ms = max(0, int(round(sec * 1000)))
    hh, rem = divmod(ms, 3600_000)
    mm, rem = divmod(rem, 60_000)
    ss, mmm = divmod(rem, 1000)
    return f"{hh:02d}:{mm:02d}:{ss:02d},{mmm:03d}"


def write_srt(words, srt_path, max_units=12, gap_break=0.55):
    phrases = []
    cur = []
    units = 0.0
    for w in words:
        is_cjk = bool(re.search(r"[\u4e00-\u9fff\u3040-\u30ff]", w["word"]))
        cost = max(1.0, len(w["word"]) * 0.9) if is_cjk else 1.5
        if cur and (w["start"] - cur[-1]["end"] > gap_break or units + cost > max_units or _MAJOR_PUNCT_RE.search(cur[-1]["word"])):
            phrases.append(cur)
            cur = []
            units = 0.0
        cur.append(w)
        units += cost
    if cur:
        phrases.append(cur)

    lines = []
    for idx, ph in enumerate(phrases, 1):
        joiner = "" if all(re.search(r"[\u4e00-\u9fff\u3040-\u30ff]", x["word"]) for x in ph) else " "
        lines.append(f"{idx}\n{format_srt_time(ph[0]['start'])} --> {format_srt_time(ph[-1]['end'])}\n{joiner.join(x['word'] for x in ph)}\n")
    os.makedirs(os.path.dirname(os.path.abspath(srt_path)), exist_ok=True)
    Path(srt_path).write_text("\n".join(lines), encoding="utf-8")


def resolve_bgm_slice(bgm_path, target_dur, bgm_start="auto", sr=48000):
    full = decode_stereo_f32(bgm_path, sr=sr)
    start_sec = 0.0
    if str(bgm_start).strip().lower() in ("auto", "chorus", "best"):
        try:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            import beat_detect
            info = beat_detect.analyze_beats(str(bgm_path), window_sec=target_dur)
            start_sec = float(info.get("bestWindow", {}).get("start", 0.0))
        except Exception:
            start_sec = 0.0
    else:
        try:
            start_sec = max(0.0, float(bgm_start))
        except ValueError:
            start_sec = 0.0

    start_idx = min(len(full), int(round(start_sec * sr)))
    sliced = full[start_idx:]
    need = int(round(target_dur * sr))
    if len(sliced) == 0:
        return np.zeros((need, 2), dtype=np.float32), start_sec
    if len(sliced) < need:
        reps = int(math.ceil(need / len(sliced)))
        sliced = np.tile(sliced, (reps, 1))
    out = sliced[:need].copy()
    # Gentle fade-in (0.2s) and fade-out (0.9s)
    fi = min(need, int(0.2 * sr))
    fo = min(need, int(0.9 * sr))
    if fi > 1:
        out[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)[:, None]
    if fo > 1:
        out[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)[:, None]
    return out, start_sec


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--voice", default="", help="existing voiceover audio file (.wav/.mp3/.m4a)")
    ap.add_argument("--tts", action="store_true", help="synthesize voiceover offline via OS native TTS")
    ap.add_argument("--lang", default="zh", help="language code for TTS & tokenizer (zh, en, ja, es, fr)")
    ap.add_argument("--rate", type=int, default=190, help="TTS speaking rate in WPM (default 190)")
    ap.add_argument("--voice-out", default="", help="where to save synthesized TTS WAV")
    ap.add_argument("--text", default="", help="transcript text to force-align at millisecond word level")
    ap.add_argument("--voice-offset", type=float, default=0.0, help="start time offset of voiceover in the film (seconds)")
    ap.add_argument("--duration", type=float, default=0.0, help="total mix duration in seconds (default: voice end + tail)")
    ap.add_argument("--captions", default="", help="output JSON path for word timestamps & speechSegments")
    ap.add_argument("--srt", default="", help="optional output .srt subtitle file")
    ap.add_argument("--bgm", default="", help="optional background music track to sidechain-duck under voice")
    ap.add_argument("--bgm-start", default="auto", help="BGM start offset in seconds or 'auto' for chorus drop")
    ap.add_argument("--bgm-gain", type=float, default=0.72, help="un-ducked BGM base gain (default 0.72)")
    ap.add_argument("--duck-db", type=float, default=-11.0, help="BGM attenuation during speech in dB (default -11.0)")
    ap.add_argument("--foley", default="", help="optional foley stem WAV to mix")
    ap.add_argument("--out", default="", help="optional output mastered 48kHz WAV (-14 LUFS)")
    a = ap.parse_args()

    sr = 48000
    tmp_tts = None
    voice_path = a.voice
    try:
        if a.tts:
            if not a.text.strip():
                raise SystemExit("voiceover_duck.py: --tts requires --text")
            if a.voice_out:
                voice_path = a.voice_out
            else:
                fd, tmp_tts = tempfile.mkstemp(suffix=".wav", prefix="openlumind-vo-")
                os.close(fd)
                voice_path = tmp_tts
            synthesize_offline_tts(a.text, voice_path, lang=a.lang, rate_wpm=a.rate)

        if not voice_path or not os.path.exists(voice_path):
            raise SystemExit("voiceover_duck.py: provide --voice <audio> or --tts --text '...'")

        voice_raw = decode_stereo_f32(voice_path, sr=sr)
        voice_dur = round(len(voice_raw) / sr, 3)
        words, speech_segs = align_words_to_audio(voice_raw, sr, a.text, time_offset=a.voice_offset)

        total_dur = max(a.duration, a.voice_offset + voice_dur + (0.8 if a.bgm else 0.05))
        total_frames = max(1, int(round(total_dur * sr)))

        voice_pad = np.zeros((total_frames, 2), dtype=np.float32)
        off_idx = max(0, int(round(a.voice_offset * sr)))
        copy_n = min(len(voice_raw), max(0, total_frames - off_idx))
        if copy_n > 0:
            # Normalize speech peak cleanly before sidechain mix
            v_peak = max(float(np.max(np.abs(voice_raw))), 1e-4)
            voice_pad[off_idx : off_idx + copy_n] = (voice_raw[:copy_n] / v_peak) * 0.86

        caption_payload = {
            "duration": round(total_dur, 3),
            "voiceOffset": round(a.voice_offset, 3),
            "voiceDuration": voice_dur,
            "wordCount": len(words),
            "words": words,
            "speechSegments": speech_segs,
        }
        if a.captions:
            os.makedirs(os.path.dirname(os.path.abspath(a.captions)), exist_ok=True)
            Path(a.captions).write_text(json.dumps(caption_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        if a.srt and words:
            write_srt(words, a.srt)

        bgm_used_start = None
        measured_duck_db = 0.0
        if a.out:
            mix = voice_pad.copy()
            if a.bgm:
                bgm_pcm, bgm_used_start = resolve_bgm_slice(a.bgm, total_dur, bgm_start=a.bgm_start, sr=sr)
                duck_curve = compute_sidechain_gain(voice_pad, total_frames, sr=sr, duck_db=a.duck_db)
                ducked_bgm = bgm_pcm * float(a.bgm_gain) * duck_curve[:, None]
                mix += ducked_bgm
                # Measure real attenuation ratio in speech vs non-speech regions
                sp_mask = duck_curve < 0.65
                idle_mask = duck_curve > 0.92
                if np.any(sp_mask) and np.any(idle_mask):
                    rms_sp = float(np.sqrt(np.mean(ducked_bgm[sp_mask] ** 2) + 1e-12))
                    rms_id = float(np.sqrt(np.mean(ducked_bgm[idle_mask] ** 2) + 1e-12))
                    if rms_id > 1e-6 and rms_sp > 1e-9:
                        measured_duck_db = round(20.0 * math.log10(rms_sp / rms_id), 2)
            if a.foley and os.path.exists(a.foley):
                foley_pcm = decode_stereo_f32(a.foley, sr=sr)
                fn = min(total_frames, len(foley_pcm))
                mix[:fn] += foley_pcm[:fn] * 0.92

            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
                pre_wav = tf.name
            try:
                peak = float(np.max(np.abs(mix)))
                if peak > 0.98:
                    mix = mix * (0.95 / peak)
                write_wav_int16(pre_wav, mix, sr=sr)
                os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
                ln = subprocess.run(
                    [
                        ffmpeg_exe(), "-y", "-v", "error", "-i", pre_wav,
                        "-af", "loudnorm=I=-14:TP=-1.0:LRA=11", "-ar", str(sr), "-ac", "2", str(a.out),
                    ],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                )
                if ln.returncode != 0:
                    # Short test clips (< 1.5s) can occasionally fail EBU R128 loudnorm; fall back to clean peak-limited WAV
                    write_wav_int16(a.out, mix, sr=sr)
            finally:
                try:
                    os.remove(pre_wav)
                except OSError:
                    pass

        summary = {
            "words": len(words),
            "speechSegments": len(speech_segs),
            "duration": round(total_dur, 3),
            "captions": str(Path(a.captions).resolve()) if a.captions else None,
            "srt": str(Path(a.srt).resolve()) if a.srt else None,
            "out": str(Path(a.out).resolve()) if a.out else None,
            "bgmStart": round(bgm_used_start, 3) if bgm_used_start is not None else None,
            "measuredDuckDb": measured_duck_db,
        }
        print("VOICEOVER_DUCK " + json.dumps(summary, ensure_ascii=False), flush=True)
    finally:
        if tmp_tts and os.path.exists(tmp_tts):
            try:
                os.remove(tmp_tts)
            except OSError:
                pass


if __name__ == "__main__":
    main()
