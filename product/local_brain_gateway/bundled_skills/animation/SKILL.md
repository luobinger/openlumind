---
name: animation
description: Make anything that moves, in code, so it looks designed rather than generated — native *.film.html 60fps code films (3D camera focus, spring choreography, WebGL/Three.js, auto-foley sound design), real-app capture to 3D product promos, web motion (CSS, Web Animations, GSAP, Motion for React, View Transitions), generative motion, animated GIFs, Remotion, Blender — and verify motion as frames over time before calling it done. Read before making or fixing an animation, a promo film or an animated video.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Animation & Code Films

Reading this skill makes sure the tools below can run (the IDE installs Playwright and its Chromium, ffmpeg, numpy and Pillow in its own environment); the note at the top says which Python to run them with and where ffmpeg is.

## Pick the medium by what you deliver
- **A flagship product promo, launch trailer, kinetic-typography film or 3D showcase video (no voiceover required)** — write a native **`*.film.html`** code film first! The IDE opens `*.film.html` in its built-in 60 fps Film Studio viewer the instant `write_file` finishes (zero `npm install`, live timeline scrubbing, shot pills, pin-frame-to-edit, and built-in Web Audio trailer foley), and `scripts/film_render.py` steps the browser clock frame-by-frame into a rock-solid 60 fps H.264 MP4 with mastered -14 LUFS sound design.
- **Promoting a real web or desktop app that already runs** — run `scripts/app_capture_film.py`: pass either a live URL / `.html` (drives the real UI and logs pointer/click/keystroke instants) **or an existing desktop/app screen recording** (`.mp4`/`.mov`/`.webm`, with optional `--ledger clicks.json` or automatic frame-diff UI hotspot tracking), plus optional `--captions build/captions.json --voiceover build/voice.wav --bgm assets/bgm.mp3`, to compile a Screen-Studio-grade 3D `.film.html` with spring zoom, 3D tilt, foley, sidechain-ducked BGM and word-highlighted glass captions.
- **Cutting & reframing raw non-speech footage** (16:9 → 9:16 subject-tracked vertical reels, highlight picking, BGM beat-snapped cuts) — run `scripts/smart_edit.py` (and **audio**'s `scripts/beat_detect.py`).
- **A multi-composition React video project** (when the user's repo is already Remotion or needs React component reuse across dozens of templates) — read the **remotion-best-practices** skill.
- **A video made from generated illustrations or user photos** (storytelling scenes, nature, characters): `scripts/still_motion.py`, below — each still moves with depth parallax, actors and atmosphere instead of a flat Ken Burns slideshow.
- **Motion in a web page** — CSS transitions/keyframes or Web Animations API (`element.animate`) first; GSAP for multi-step timelines or ScrollTrigger; Motion (`motion.dev`) in React; View Transitions API (`document.startViewTransition`) for state changes.
- **Generative art** — read **algorithmic-art**; **short looping GIF** — read **slack-gif-creator**; **3D models & character animation** — read **blender** / **threejs-game**; **music & sound design** — read the **audio** skill.

## Native `*.film.html` Code Film Studio (Zero-Install, No Voiceover Needed)
Great Apple / Linear / Stripe launch films often have **zero spoken narration** — they carry tension and clarity through 3D spatial camera moves, masked typography, real UI motion and millisecond-locked sound design (`subDrop`, `whoosh`, `riser`, `impact`, `drone`, `shimmer`, `click`, `key`).

Write a single `<name>.film.html`. Both the IDE viewer and `film_render.py` automatically inject `.film-rig-3d`, `.film-camera`, `.film-window`, `.film-mask-line`, `.film-vignette` CSS tokens plus the `window.film` engine:
```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Apex Engine</title>
  <script type="application/film+json">
  {
    "size": "1920x1080",
    "fps": 60,
    "duration": 9.0,
    "shots": [
      { "id": "hook", "name": "Kinetic Reveal", "from": 0, "to": 2.6 },
      { "id": "tour", "name": "3D Focus", "from": 2.6, "to": 6.8 },
      { "id": "lockup", "name": "Hero Finish", "from": 6.8, "to": 9.0 }
    ],
    "cues": [
      { "at": 0.02, "kind": "subDrop" },
      { "at": 0.0,  "kind": "drone", "dur": 9.0 },
      { "at": 2.4,  "kind": "whoosh", "dur": 0.45 },
      { "at": 3.8,  "kind": "click" },
      { "at": 5.9,  "kind": "riser", "dur": 0.9 },
      { "at": 6.8,  "kind": "impact" },
      { "at": 6.9,  "kind": "shimmer" }
    ]
  }
  </script>
</head>
<body>
  <div id="film-viewport">
    <div id="film-canvas">
      <div class="film-rig-3d">
        <div class="film-camera" id="cam"><!-- 3D glass UI, canvas, SVG or Three.js scene --></div>
      </div>
      <div class="film-vignette"></div>
    </div>
  </div>
  <script>
    const SPEC = JSON.parse(document.querySelector('script[type="application/film+json"]').textContent);
    const cam = document.getElementById('cam');
    const FOCUS = [{ from: 3.8, to: 5.4, x: 0.72, y: 0.34, zoom: 1.55, tilt: 9 }];
    window.film.define({
      ...SPEC,
      render(t, { frame, fps, progress, shot, film }) {
        // Pure function of `t` (seconds) — never accumulate state across frames so scrubbing & 60fps export are exact!
        cam.style.transform = film.cameraFocus3D(t, FOCUS, { width: 1920, height: 1080 });
      }
    });
  </script>
</body>
</html>
```
- **Built-in `window.film` primitives**: `film.spring(t, {stiffness, damping, mass, velocity})` (closed-form analytical spring — exact at any `t`), `film.easeOutExpo(u)`, `film.easeOutCubic(u)`, `film.easeInOutCubic(u)`, `film.interpolate(t, [t0, t1, ...], [v0, v1, ...])`, `film.cameraFocus3D(t, keyframes, {width, height})`, `film.parallax3D(t, {from, to, depth, push, panX, panY, tiltX, tiltY})`, `film.speedRamp(t, segments)`, `film.mulberry32(seed)`.
- **Combine `generate` AI Imagery + Real Finished Music (`lookup`) inside `*.film.html`**:
  - Pure CSS/DOM cards excel at UI tours, while brand trailers, hardware reveals and story openers shine when paired with photorealistic art from **`generate`**: generate 16:9 hero scenes (`width=1600, height=900`, `"no text, no letters, no logos"` so typography stays crisp HTML) plus optional alpha foreground elements (`"transparent background"`, saved as `.png`), stack them inside `.film-parallax-scene` as `.film-parallax-layer` nodes, and drive each layer with `film.parallax3D(t, { from, to, depth: -0.35 /* backdrop */ | 0 /* hero */ | 0.48 /* foreground */, push: 0.10, panX: 36 })` + `.film-light-sweep` for true optical 3D camera parallax instead of flat slides.
  - Pair with a **real mixed song** from the user's media assets or extracted/generated via the **audio** skill's scripts (`music_fetch.py` / `foley.py` / `render.mjs`) saved to `assets/bgm.mp3`, run **audio**'s `beat_detect.py` to align shot cuts to `kicks`/`drops`, and declare `"bgm": { "src": "assets/bgm.mp3", "start": "auto", "gain": 0.78, "duck": true }` inside `<script type="application/film+json">`. The IDE viewer plays and scrubs the external song in real-time sync with Web Audio foley, and both the viewer's "导出 MP4" button and `film_render.py` automatically slice the song's highest-energy chorus drop (`start: "auto"`) and sidechain-duck it under `subDrop`/`impact` hits!
- **Render to 60 fps MP4** (fast `--draft` in ~4 s first, then full 60 fps master with OfflineAudioContext foley + auto-chorus BGM mixed to -14 LUFS):
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/film_render.py promo.film.html .preview/draft.mp4 --draft
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/film_render.py promo.film.html out/promo.mp4 --fps 60 [--bgm assets/bgm.mp3 --bgm-start auto]
```
- **Capture a real app into a 3D `.film.html` + MP4**:
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/app_capture_film.py http://127.0.0.1:5173 promo.film.html --title "Apex" --mp4 out/promo.mp4 [--steps steps.json]
```
- **Smart non-speech edit & 9:16 subject-tracking reframe** (auto-slices chorus climax of `--bgm` and sidechain-ducks BGM under `--keep-audio` speech and cut foley):
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/smart_edit.py raw.mp4 out/reel.mp4 --aspect 9:16 --target-duration 15 [--bgm assets/bgm.mp3 --bgm-start auto] [--film out/reel.film.html]
```

## What makes motion look designed
- **Spend motion in one place.** One orchestrated hero reveal or 3D camera push lands better than scattered jitter.
- **Timing & Easing.** Press/hover 100–200 ms; entrances 200–350 ms (`easeOutExpo` or analytical `spring`); exits ~2/3 as long; stagger related items 30–60 ms apart.
- **Performance & Determinism.** Animate `transform` and `opacity` only. In `*.film.html`, compute every element's transform as a deterministic function of `t` (use `film.mulberry32(seed)` for particles) so seeking and rendering never drift.
- **Reduced motion.** Under `prefers-reduced-motion: reduce` on interactive web pages, replace large travel with gentle opacity fades.
- **Film scenes keep moving.** In narrative / illustrated video scenes, every shot needs at least two of three kinds of motion: the camera moves (1–3 % of the frame per second); something travels across the frame (20–40 % width); and much of the picture keeps moving on its own (layered depth parallax, water, grass, particles, light). For clean 3D UI / typography product promos, deliberate 3D camera choreography + crisp focal UI interaction + ambient light drift keeps negative space sleek without cluttering the interface (pass `--style product` to `video_check.py`).

## A film from still pictures (`still_motion.py`)
When building a story video from generated illustrations or photos, never do a flat Ken Burns dissolve on one image. Import `scripts/still_motion.py` so each shot pairs a depth-aware `Camera` move with cut-out layers crossing the frame and `Flow` / `Steam` / `Dust` / `Light` atmosphere, preview fast with `draft=True`, then render the `yuv420p +faststart` MP4:
```python
import sys; sys.path.insert(0, "${CLAUDE_SKILL_DIR}/scripts")
from still_motion import Shot, Layer, Camera, Flow, Steam, Dust, Light, encode

cup = Layer("cup.jpg", depth="ground", effects=[Steam((0.36, 0.30, 0.17, 0.30)), Dust((0.0, 0.0, 0.70, 0.55))])
leaf = Layer("leaf.png", depth=1.3, width=0.07, path=[(0.12, 0.18), (0.28, 0.25), (0.44, 0.34)])
shots = [Shot((1080, 1920), 4.5, [cup, leaf], Camera(zoom=(1.0, 1.08)))]
encode(shots, ".preview/draft.mp4", ffmpeg=FF, crossfade=0.5, draft=True)
encode(shots, "out/story.mp4", ffmpeg=FF, crossfade=0.5, audio="build/music.wav")
```

## Verify motion & rendered video before calling it done
Inspect web animations over time with `frames.py`:
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py <url-or-html> /abs/.preview/strip.png --at 0,150,300,600,1200 --track "#hero h1,.card"
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py <url-or-html> /abs/.preview/scene.png --motion 8000 --scene
```
`--motion MS` samples the page 8 times a second and prints, for each shot, what moves; add `--scene` when the page is a narrative film scene.

Check every rendered video file (MP4 / WebM / MOV) with `video_check.py`:
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/video_check.py out/film.mp4 /abs/.preview/film-sheet.png
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/video_check.py out/promo.mp4 /abs/.preview/promo-sheet.png --style product
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/video_check.py out/film.mp4 /abs/.preview/hook.png --at 0,0.5,1,2,3
```
It writes a contact sheet of moments (open with `view_image`) and prints brightness, contrast, colours and detail; for each shot, what moves (camera pan/zoom, moving/still regions, crossing speed); and checks codec/pixel format (`yuv420p`), `+faststart` (`moov` before `mdat`), black/frozen spans, flashing, audio/video length match and -14 LUFS loudness. Fix every reported problem, then hand over both the `*.film.html` (if applicable) and the final `.mp4` with `send_user_file`.
