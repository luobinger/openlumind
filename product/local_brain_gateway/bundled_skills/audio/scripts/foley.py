#!/usr/bin/env python3
"""Synthesize cinematic sound design & trailer foley (sub-drops, impacts, stereo whooshes, risers, ambient drones, UI clicks)
into a 48 kHz stereo WAV — zero external samples, zero voiceover needed, frame-exact to millisecond cues.

    python foley.py cues.json build/foley.wav [--duration 15.0] [--rate 48000]

`cues.json` is either `{"duration": 15, "cues": [...]}` or a bare list `[{"at": 0.0, "kind": "drone", "dur": 15}, ...]`.
Supported kinds:
  - `drone` / `pad`: deep cinematic ambient bed (warm detuned harmonic stack + breathing low-pass sweep)
  - `sub_drop` / `subDrop`: trailer sub-bass dive (92 Hz -> 28 Hz exponential drop)
  - `impact` / `hit`: transient hammer + chest sub thump + wide stereo reverb tail for hard cuts & title slams
  - `whoosh`: stereo-panned bandpass air sweep for 3D camera pushes, zooms and transitions
  - `riser`: tension sweep leading right up to a cut or drop (`at` = start of rise, `dur` = lead-up length)
  - `shimmer` / `chime`: crystalline harmonic bell cluster for logo / metric reveals
  - `click` / `key`: realistic micro-varied pointer click and mechanical keystroke foley
"""
import argparse
import json
import math
import os
import sys
import wave

import numpy as np


def midi_freq(m):
    return 440.0 * (2.0 ** ((float(m) - 69.0) / 12.0))


def one_pole_lowpass(x, cutoff_hz, sr):
    """Fast time-varying or scalar 1-pole low-pass in pure numpy/loop over blocks."""
    out = np.empty_like(x, dtype=np.float32)
    if np.ndim(cutoff_hz) == 0:
        c = float(np.clip(cutoff_hz, 20.0, sr * 0.45))
        alpha = float(1.0 - math.exp(-2.0 * math.pi * c / sr))
        y = 0.0
        for i in range(x.size):
            y += alpha * (float(x[i]) - y)
            out[i] = y
        return out
    block = 256
    y = 0.0
    for start in range(0, x.size, block):
        end = min(x.size, start + block)
        c = float(np.clip(cutoff_hz[(start + end) // 2], 20.0, sr * 0.45))
        alpha = float(1.0 - math.exp(-2.0 * math.pi * c / sr))
        seg = x[start:end]
        for k in range(seg.size):
            y += alpha * (float(seg[k]) - y)
            out[start + k] = y
    return out


def stereo_reverb(L, R, sr, decay=2.2, wet=0.28):
    rng = np.random.default_rng(918273)
    ir_len = int(sr * decay)
    t = np.linspace(0.0, 1.0, ir_len, dtype=np.float32)
    env = np.power(1.0 - t, 3.3)
    ir_l = rng.standard_normal(ir_len).astype(np.float32) * env
    ir_r = rng.standard_normal(ir_len).astype(np.float32) * env
    # Early reflections taps
    for ms, g in ((19, 0.5), (37, 0.35), (61, 0.25)):
        idx = int(sr * ms / 1000.0)
        if idx < ir_len:
            ir_l[idx] += g
            ir_r[min(ir_len - 1, idx + int(sr * 0.004))] += g
    n_fft = 1 << (L.size + ir_len - 1).bit_length()
    rev_l = np.fft.irfft(np.fft.rfft(L, n_fft) * np.fft.rfft(ir_l, n_fft), n_fft)[:L.size]
    rev_r = np.fft.irfft(np.fft.rfft(R, n_fft) * np.fft.rfft(ir_r, n_fft), n_fft)[:R.size]
    scale = 0.035 * wet
    return L + rev_l.astype(np.float32) * scale, R + rev_r.astype(np.float32) * scale


def add_stereo(mix_l, mix_r, rev_l, rev_r, start, sig_l, sig_r, rev_send=0.35):
    if start >= mix_l.size or sig_l.size == 0:
        return
    if start < 0:
        sig_l = sig_l[-start:]
        sig_r = sig_r[-start:]
        start = 0
    end = min(mix_l.size, start + sig_l.size)
    n = end - start
    if n <= 0:
        return
    sl, sr_ = sig_l[:n], sig_r[:n]
    mix_l[start:end] += sl
    mix_r[start:end] += sr_
    if rev_send > 0:
        rev_l[start:end] += sl * rev_send
        rev_r[start:end] += sr_ * rev_send


def render_cues(cues, duration=None, sr=48000):
    max_end = 1.0
    for c in cues:
        at = float(c.get("at", c.get("time", 0.0)) or 0.0)
        dur = float(c.get("dur", 1.5) or 1.5)
        max_end = max(max_end, at + dur + 1.8)
    total_sec = float(duration) if duration and duration > 0 else max_end
    n_samples = max(int(sr * 0.5), int(round(total_sec * sr)))

    mix_l = np.zeros(n_samples, dtype=np.float32)
    mix_r = np.zeros(n_samples, dtype=np.float32)
    rev_l = np.zeros(n_samples, dtype=np.float32)
    rev_r = np.zeros(n_samples, dtype=np.float32)

    for idx, c in enumerate(cues):
        kind = str(c.get("kind", "whoosh")).strip()
        at = max(0.0, float(c.get("at", c.get("time", 0.0)) or 0.0))
        vol = float(np.clip(float(c.get("gain", 1.0) or 1.0), 0.0, 3.0))
        start = int(round(at * sr))
        rng = np.random.default_rng(202612 + idx * 7919)

        if kind in ("sub_drop", "subDrop", "sub-drop"):
            dur = float(c.get("dur", 1.35))
            n = max(16, int(sr * dur))
            t = np.linspace(0.0, dur, n, dtype=np.float32)
            f0, f1 = float(c.get("fromFreq", 92.0)), float(c.get("toFreq", 28.0))
            k = math.log(f1 / f0) / max(dur, 1e-4)
            phase = 2.0 * math.pi * f0 * (np.exp(k * t) - 1.0) / k
            body = np.sin(phase) + 0.25 * np.tanh(2.2 * np.sin(phase * 0.5))
            env = np.minimum(t / 0.012, 1.0) * np.exp(-2.8 * t / dur)
            sig = (body * env * (0.48 * vol)).astype(np.float32)
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, sig, sig, rev_send=0.18)

        elif kind in ("impact", "hit"):
            dur = float(c.get("dur", 1.1))
            n = max(16, int(sr * dur))
            t = np.linspace(0.0, dur, n, dtype=np.float32)
            phase = 2.0 * math.pi * (34.0 * t + (95.0 / 11.0) * (1.0 - np.exp(-11.0 * t)))
            thump = np.sin(phase) * np.exp(-4.2 * t)
            crack_n = min(n, int(sr * 0.24))
            noise_l = rng.standard_normal(crack_n).astype(np.float32)
            noise_r = rng.standard_normal(crack_n).astype(np.float32)
            cut = np.geomspace(4200.0, 220.0, crack_n).astype(np.float32)
            crack_env = np.exp(-14.0 * np.linspace(0.0, 0.24, crack_n, dtype=np.float32))
            sl = thump.copy() * 0.52
            sr_ = thump.copy() * 0.52
            sl[:crack_n] += one_pole_lowpass(noise_l, cut, sr) * crack_env * 0.34
            sr_[:crack_n] += one_pole_lowpass(noise_r, cut, sr) * crack_env * 0.34
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, (sl * vol).astype(np.float32), (sr_ * vol).astype(np.float32), rev_send=0.62)

        elif kind == "whoosh":
            dur = float(c.get("dur", 0.46))
            n = max(16, int(sr * dur))
            u = np.linspace(0.0, 1.0, n, dtype=np.float32)
            nl = rng.standard_normal(n).astype(np.float32)
            nr = rng.standard_normal(n).astype(np.float32)
            arch = np.maximum(0.0, np.sin(math.pi * u)) ** 1.6
            cut = 220.0 + 2800.0 * arch
            fl = one_pole_lowpass(nl, cut, sr) - one_pole_lowpass(nl, cut * 0.35, sr)
            fr = one_pole_lowpass(nr, cut, sr) - one_pole_lowpass(nr, cut * 0.35, sr)
            pan = np.linspace(-0.45, 0.45, n, dtype=np.float32) * (1.0 if idx % 2 == 0 else -1.0)
            gl = np.sqrt(0.5 * (1.0 - pan)) * arch * 0.42 * vol
            gr = np.sqrt(0.5 * (1.0 + pan)) * arch * 0.42 * vol
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, (fl * gl).astype(np.float32), (fr * gr).astype(np.float32), rev_send=0.45)

        elif kind == "riser":
            dur = float(c.get("dur", 1.6))
            n = max(16, int(sr * dur))
            u = np.linspace(0.0, 1.0, n, dtype=np.float32)
            t = u * dur
            nl = rng.standard_normal(n).astype(np.float32)
            nr = rng.standard_normal(n).astype(np.float32)
            cut = np.geomspace(240.0, 5600.0, n).astype(np.float32)
            env = (u ** 2.6) * np.where(u > 0.97, (1.0 - u) / 0.03, 1.0)
            f0 = midi_freq(c.get("note", 45))
            phase = 2.0 * math.pi * f0 * dur * ((2.0 ** (u * 1.0) - 1.0) / math.log(2.0))
            tone = 0.22 * np.sin(phase) + 0.12 * np.sin(phase * 1.503)
            sl = (one_pole_lowpass(nl, cut, sr) * 0.28 + tone) * env * vol
            sr_ = (one_pole_lowpass(nr, cut, sr) * 0.28 + tone) * env * vol
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, sl.astype(np.float32), sr_.astype(np.float32), rev_send=0.55)

        elif kind in ("drone", "pad"):
            dur = float(c.get("dur", 6.0))
            n = max(32, int(sr * dur))
            t = np.linspace(0.0, dur, n, dtype=np.float32)
            notes = c.get("notes") or [38, 45, 50, 57, 64]
            sl = np.zeros(n, dtype=np.float32)
            sr_ = np.zeros(n, dtype=np.float32)
            for ni, m in enumerate(notes):
                f = midi_freq(m)
                lfo = 1.0 + 0.0018 * np.sin(2.0 * math.pi * (0.17 + 0.05 * ni) * t)
                w1 = np.sin(2.0 * math.pi * (f * 0.998) * t * lfo)
                w2 = np.sin(2.0 * math.pi * (f * 1.0025) * t)
                rich = 0.75 * w1 + 0.25 * np.tanh(1.8 * w2)
                pan = -0.35 + 0.7 * (ni / max(1, len(notes) - 1))
                sl += rich * math.sqrt(0.5 * (1.0 - pan))
                sr_ += rich * math.sqrt(0.5 * (1.0 + pan))
            norm = 1.0 / math.sqrt(max(1, len(notes)))
            cut = 320.0 + 1350.0 * (np.maximum(0.0, np.sin(math.pi * np.clip(t / dur, 0.0, 1.0))) ** 1.3)
            atk = min(1.4, dur * 0.25)
            rel = min(1.8, dur * 0.28)
            env = np.minimum(t / max(0.02, atk), 1.0) * np.minimum((dur - t) / max(0.02, rel), 1.0)
            sl = one_pole_lowpass(sl * norm, cut, sr) * env * (0.16 * vol)
            sr_ = one_pole_lowpass(sr_ * norm, cut, sr) * env * (0.16 * vol)
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, sl.astype(np.float32), sr_.astype(np.float32), rev_send=0.7)

        elif kind in ("shimmer", "chime"):
            base = int(c.get("note", 74))
            dur = 1.65
            n = int(sr * dur)
            sl = np.zeros(n, dtype=np.float32)
            sr_ = np.zeros(n, dtype=np.float32)
            for si, step in enumerate((0, 4, 7, 14)):
                off = int(si * 0.048 * sr)
                rem = n - off
                if rem <= 0:
                    continue
                tt = np.linspace(0.0, rem / sr, rem, dtype=np.float32)
                f = midi_freq(base + step)
                tone = (np.sin(2.0 * math.pi * f * tt) + 0.2 * np.sin(2.0 * math.pi * f * 2.003 * tt)) * np.exp(-3.4 * tt)
                tone *= np.minimum(tt / 0.005, 1.0) * 0.09 * vol
                pan = -0.3 + 0.2 * si
                sl[off:] += tone * math.sqrt(0.5 * (1.0 - pan))
                sr_[off:] += tone * math.sqrt(0.5 * (1.0 + pan))
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, sl, sr_, rev_send=0.68)

        elif kind in ("click", "key", "type"):
            is_click = kind == "click"
            dur = 0.09 if is_click else 0.036
            n = int(sr * dur)
            sig = np.zeros(n, dtype=np.float32)
            pulses = ((0.0, 3100.0, 0.16), (0.054, 2400.0, 0.09)) if is_click else ((0.0, float(2000 + rng.random() * 950), float(0.08 + rng.random() * 0.04)),)
            for dt_s, freq, gv in pulses:
                p0 = int(dt_s * sr)
                plen = min(n - p0, int(0.025 * sr))
                if plen <= 0:
                    continue
                tt = np.linspace(0.0, plen / sr, plen, dtype=np.float32)
                burst = one_pole_lowpass(rng.standard_normal(plen).astype(np.float32), freq, sr)
                burst = (burst + 0.35 * np.sin(2.0 * math.pi * (freq * 0.55) * tt)) * np.exp(-160.0 * tt) * gv * vol
                sig[p0:p0 + plen] += burst
            add_stereo(mix_l, mix_r, rev_l, rev_r, start, sig, sig, rev_send=0.08)

    out_l, out_r = stereo_reverb(mix_l, mix_r, sr)
    # Add dry + wet properly (stereo_reverb above adds reverb of its input; feed rev buses only for clean dry/wet)
    wet_l, wet_r = stereo_reverb(rev_l, rev_r, sr, decay=2.4, wet=1.0)
    final_l = np.tanh((mix_l + (wet_l - rev_l)) * 1.05) * 0.89
    final_r = np.tanh((mix_r + (wet_r - rev_r)) * 1.05) * 0.89
    return final_l.astype(np.float32), final_r.astype(np.float32), round(n_samples / sr, 3)


def write_wav(path, left, right, sr=48000):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    interleaved = np.empty(left.size * 2, dtype=np.int16)
    interleaved[0::2] = np.clip(left * 32767.0, -32768, 32767).astype(np.int16)
    interleaved[1::2] = np.clip(right * 32767.0, -32768, 32767).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(interleaved.tobytes())


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("cues_json", help="JSON file with cues list or {duration, cues}")
    ap.add_argument("out_wav", help="destination .wav file")
    ap.add_argument("--duration", type=float, default=0.0, help="explicit duration in seconds")
    ap.add_argument("--rate", type=int, default=48000, help="sample rate (default 48000)")
    args = ap.parse_args()
    with open(args.cues_json, "r", encoding="utf-8") as f:
        data = json.load(f)
    cues = data["cues"] if isinstance(data, dict) and "cues" in data else data
    dur = args.duration or (float(data.get("duration", 0.0)) if isinstance(data, dict) else 0.0)
    left, right, total = render_cues(cues, duration=dur, sr=args.rate)
    write_wav(args.out_wav, left, right, sr=args.rate)
    peak = float(max(np.max(np.abs(left)), np.max(np.abs(right)), 1e-9))
    peak_db = round(20.0 * math.log10(peak), 1)
    print("FOLEY " + json.dumps({"file": os.path.abspath(args.out_wav), "seconds": total, "cues": len(cues), "peakDbfs": peak_db}, ensure_ascii=False))


if __name__ == "__main__":
    main()
