---
name: audio
description: Sound for anything you make — search real mixed songs & recorded SFX (`lookup` source `music` / `sfx`), auto-slice the highest-energy chorus drop (`beat_detect.py` / `music_fetch.py`), synthesize trailer foley & sound design (whooshes, sub-drops, impacts, risers, ambient drones — zero voiceover needed), or compose an original score with GeneralUser GS (259 sampled instruments and 11 drum kits), mastered to -14 LUFS and checked by numbers. Read before adding music, beat-synced edits or sound effects to a video, animation or game.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Sound, Foley & Music in Code

Reading this skill makes the SoundFont renderer, foley synthesizer, beat detector and ffmpeg available (installed in the IDE's own runtime folder); the note at the top says which Node, Python and ffmpeg to use.

## Pick the right audio layer
- **Real finished songs & recorded physical SFX (zero API key)** — reach for real mixed tracks first when a promo, travel reel or showcase wants authentic band/electronic/orchestral texture or real foley recordings:
  - `lookup(source="music", query="cinematic electronic", commercial=true)` searches 640k+ full mixed tracks (Jamendo / Openverse) with direct MP3 URLs, duration, tags and CC licence badges; save the chosen URL with `download_file` (and if your current model is Gemini, `read_file` listens to the audio directly to verify mood and vocals).
  - `lookup(source="sfx", query="deep whoosh")` searches 590k+ real recorded sound effects (Freesound CDN MP3s: rain, footsteps, camera shutter, metal hits, room tone).
  - **Domestic platforms & reference videos (`scripts/music_fetch.py` & `mybrowser`)**: extract clean 48 kHz BGM + beat profile from a user's reference video (`.mp4`/`.mov`) or public non-VIP NetEase song URL via `music_fetch.py`. For login-gated commercial libraries (NetEase Beat Studio / 网易云商用授权, Kugou Qiyinda / 齐音达, Jianying曲库), drive the user's already-signed-in browser via `browser(action="mybrowser")` — **never** crack `.ncm`/`.kgm`/`.qmc*` encrypted caches (`beat_detect.py` and `music_fetch.py` detect their magic bytes upfront and report clearly).
- **A product promo, launch trailer or visual reel WITHOUT voiceover** — do NOT force robotic TTS narration onto a sleek promo! Carry momentum with **real chorus-sliced BGM + cinematic sound design (`scripts/foley.py`)**, or inside a `*.film.html` code film's `"bgm"` + `"cues"` spec:
  - `drone` / `pad` — deep, breathing harmonic room bed so there is zero dead silence;
  - `subDrop` — 92 Hz → 28 Hz sub-bass dive on the opening reveal or hero transition;
  - `whoosh` — stereo-panned air sweep leading 0.2–0.35 s into every 3D camera push or cut;
  - `riser` — tension filter sweep leading right up to the climax cut;
  - `impact` / `hit` — transient hammer + chest sub thump on hard cuts and kinetic headline slams;
  - `shimmer` / `chime` — crystalline harmonic cluster when the final logo or metric locks in;
  - `click` / `key` — realistic micro-varied pointer clicks and mechanical keystrokes synced to UI interaction.
- **Beat-synced video editing & choreography (`scripts/beat_detect.py`)** — before cutting footage or timing `*.film.html` shots to music, extract exact BPM, kick timestamps, transient hits and chorus drops in 0.2 s instead of guessing timestamps.
- **Original music (`scripts/render.mjs`)** — compose a multi-track score and render it through the GeneralUser GS SoundFont (259 sampled instruments + 11 drum kits), never raw Python sine-wave beeps. (Use the user's own audio file when they name a copyrighted song.)
- **Game sound effects** — search CC0 packs first (`lookup` with source `game_assets` for Kenney's UI, Impact, Sci-fi, RPG packs) or synthesize layered WAVs with `scripts/foley.py`.

## Cinematic Sound Design & Trailer Foley (`foley.py`)
Synthesize a 48 kHz stereo foley stem frame-locked to millisecond visual cues:
```json
{
  "duration": 10.0,
  "cues": [
    { "at": 0.0,  "kind": "drone",   "dur": 10.0, "notes": [38, 45, 50, 57, 64] },
    { "at": 0.05, "kind": "subDrop", "dur": 1.35 },
    { "at": 2.20, "kind": "whoosh",  "dur": 0.45 },
    { "at": 3.40, "kind": "click" },
    { "at": 5.60, "kind": "riser",   "dur": 1.20 },
    { "at": 6.80, "kind": "impact",  "gain": 1.1 },
    { "at": 6.88, "kind": "shimmer", "note": 74 }
  ]
}
```
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/foley.py cues.json build/foley.wav
```

## Beat, Kick, Chorus Climax & Soundtrack Extraction (`beat_detect.py` & `music_fetch.py`)
Never slice a 3-minute song blindly from `00:00` (usually a quiet intro) for a 10–15 s promo! Extract exact BPM, kick timestamps, acoustic profile (`brightnessHz`, `vocalBandRatio`, `introBeatAt`) and the highest-energy chorus window (`bestWindow` snapped to a downbeat with 35 ms pre-attack):
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/beat_detect.py assets/bgm.mp3 --window 12.0 --out build/beats.json
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/music_fetch.py <direct-url-or-local-video> assets/bgm.mp3 --window 12.0 [--clip-best]
```
Prints `BEATS {...}` (or `MUSIC {...}`) with `bpm`, `period`, `bestWindow` (`{start, end, duration, reason}`), `profile`, `kicks`, `beats`, `grid` and `drops`. Both `film_render.py` (`--bgm-start auto` or `"bgm": {"src": "...", "start": "auto", "duck": true}`) and `smart_edit.py` (`--bgm-start auto`) automatically jump straight to `bestWindow.start` and sidechain-duck the music under speech and foley impacts.

## Composing Music (`render.mjs`)
- **Parts with jobs.** Bass on roots (octave 1–2); harmony bed in C3–C5 (piano, warm pad or strings with CC 11 swells); rhythm (drums or arpeggio); one melody with rests. Four distinct parts beat eight muddied ones.
- **Instruments by mood** (`node render.mjs --list [filter]` lists all):
  - tech / product promo: 89 warm pad, 4 electric piano, 38 synth bass, 48 strings, drums program 25 (electronic/808) or 40 (brush)
  - epic / trailer: 48 strings, 60 French horns, 61 brass, 47 timpani, 52 choir, drums program 48 (orchestral)
  - calm / acoustic: 0 grand piano, 24 nylon guitar, 49 slow strings, 73 flute, 46 harp
  - cute / casual game: 12 marimba, 10 music box, 11 vibraphone, 45 pizzicato strings, 108 kalimba
  - Chinese / East Asian: 107 koto, 106 shamisen, 77 shakuhachi, 110 fiddle, 116 taiko.
```json
{
  "bpm": 120,
  "humanize": { "time": 8, "velocity": 6 },
  "tracks": [
    { "name": "pad", "program": 89, "volume": 78, "reverb": 68, "notes": [{ "t": 0, "p": ["D3", "A3", "E4", "F#4"], "d": 4, "v": 68 }] },
    { "name": "bass", "program": 38, "volume": 95, "notes": [[0, "D2", 1.5, 96], [2, "D2", 1.5, 86]] },
    { "name": "drums", "drums": true, "program": 25, "volume": 88, "notes": [[0, 36, 0.4, 100], [1, 38, 0.4, 82], [0.5, 42, 0.2, 58]] }
  ]
}
```
(`"unit": "seconds"` switches `t` and `d` from beats to seconds for direct picture lock.)
```
node ${CLAUDE_SKILL_DIR}/scripts/render.mjs score.json build/music.wav
node ${CLAUDE_SKILL_DIR}/scripts/render.mjs score.json build/music.wav --stems build/stems
```

## Multilingual Word-Timestamp Voiceover & Sidechain Ducking (`voiceover_duck.py`)
When the user explicitly wants spoken narration, an explainer tutorial or kinetic word-by-word captions, align voiceover to millisecond word/character timestamps (`[{word, start, end}]`) and sidechain-duck BGM smoothly (-11 dB during speech with 45 ms lookahead, 180 ms hold and 340 ms release, mastered to -14 LUFS):
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/voiceover_duck.py --voice voice.wav --text "三秒完成架构，一键验证交付。" \
  --captions build/captions.json --srt build/captions.srt --bgm assets/bgm.mp3 --bgm-start auto --out build/master.wav
# Or synthesize zero-key offline OS voiceover (`--tts --lang zh|en|ja|es|fr`) + align + duck mix in one step:
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/voiceover_duck.py --tts --lang zh --text "零配置开箱即用，告别平庸模板。" \
  --voice-out build/voice.wav --captions build/captions.json --bgm assets/bgm.mp3 --out build/master.wav
```
Feed `build/captions.json` straight into `*.film.html` (`"captions"` in `application/film+json` + `film.renderWordCaptions(el, t)` or `app_capture_film.py --captions build/captions.json --voiceover build/voice.wav`).

## Mix, Master & Verify by Numbers
- **Loudness targets**: video / web `-14 LUFS`, true peak `<= -1 dBTP`; game BGM `-16` to `-18 LUFS`; voiceover `-16 LUFS`.
- **Master & mux with ffmpeg** (use the IDE's bundled ffmpeg from the note):
  - `ffmpeg -i mix.wav -af loudnorm=I=-14:TP=-1:LRA=11 -ar 48000 master.wav`
  - mix music + foley: `ffmpeg -i music.wav -i foley.wav -filter_complex "[0]volume=0.75[m];[1]volume=1.0[f];[m][f]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1:LRA=11" -ar 48000 master.wav`
  - mux onto video: `ffmpeg -i video.mp4 -i master.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -movflags +faststart -shortest out.mp4`
- **Always check by numbers before delivering**:
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/check.py build/master.wav
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/check.py out/promo.mp4
```
  Verifies LUFS loudness, true peak, clipping, silent gaps, stereo width, tone balance above 2 kHz, and audio-vs-video duration match. Deliver finished files with `send_user_file`.
