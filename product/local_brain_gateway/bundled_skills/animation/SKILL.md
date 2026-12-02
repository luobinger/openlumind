---
name: animation
description: Make anything that moves, in code, so it looks designed rather than generated — web motion (CSS, Web Animations, GSAP, Motion for React, View Transitions, scroll-driven), canvas and generative motion, three.js, animated GIFs, videos made with code (Remotion), 3D animation (Blender) — and look at the motion as frames over time before calling it done. Read before making or fixing an animation, a transition, a motion effect or an animated video.
---

# Animation in code

Reading this skill makes sure the tools below can run (the IDE installs Playwright and its Chromium, ffmpeg, numpy and Pillow in its own environment); the note at the top says which Python to run them with and where ffmpeg is.

## Pick the medium by what you deliver
- **Motion in a web page** — entrances, feedback on hover / press / drag, opening and closing, page and state changes, scroll storytelling: CSS transitions and keyframes or the Web Animations API (`element.animate`) first. GSAP when it is a timeline of many coordinated steps, scrubbed by scroll (ScrollTrigger), or SVG morphing / motion paths. Motion (motion.dev) in React for layout, presence and exit animations. The View Transitions API (`document.startViewTransition`, cross-document `@view-transition`) for changing between states or pages. CSS `animation-timeline: scroll() / view()` for scroll-linked effects without JS.
- **Generative or canvas motion, art pieces** — p5.js / canvas: read the **algorithmic-art** skill.
- **A short looping animated GIF** (a reaction, a sticker, an emoji-sized loop): read the **slack-gif-creator** skill.
- **A video made from pictures** (a promo, an intro, a story told in generated images or the user's photos): `scripts/still_motion.py`, below — each still moves like filmed footage instead of a slideshow.
- **A video made with code** (an explainer, a product promo, an animated chart, captions): Remotion — read the **remotion-best-practices** skill; render to MP4. Drawing the frames yourself (canvas, node-canvas, Pillow) and piping them to ffmpeg works too: encode with `-c:v libx264 -pix_fmt yuv420p -movflags +faststart` (RGBA frames without `-pix_fmt` become yuv444p, which browsers, QuickTime, phones and the IDE's player refuse) and mux the soundtrack with `-c:a aac -shortest`.
- **Sound for any of these** — the music under a video, effects in a game, UI sounds: read the **audio** skill (real instruments rendered from a score, loudness targets, syncing to picture).
- **3D** — in a page with three.js (the **threejs-game** skill has the scene, animation mixer and glTF basics); a modelled, animated 3D asset or a 3D render: the **blender** skill.
- **In a game** — the engine's own animation system (the **godot** / **phaser** / **unity** skills).

## What makes motion look designed
- **Spend motion in one place.** One orchestrated moment — a page-load sequence, one reveal — lands better than scattered effects. Fade-and-slide-up on every section and a hover transition on every card is the generic default and reads as generated. Motion that answers a person's action (opening, expanding, confirming, dragging) is welcome when it shows what changed.
- **Timing.** Feedback to a press or hover 100–200 ms; small elements entering 200–300 ms; large or full-screen changes 300–500 ms; exits faster than entrances (about two thirds). Past ~600 ms an interface feels slow unless it is a storytelling moment.
- **Easing.** Ease-out (fast start, gentle stop) for things entering or responding; ease-in for things leaving; ease-in-out for moving between two places on screen; linear only for continuous motion (spinners, marquees, progress). Prefer a deliberate curve (`cubic-bezier(.2, .8, .2, 1)`) or a spring over the defaults.
- **Choreography.** Stagger related items 30–60 ms apart in reading order; one element leads and the rest follow; things move from where their cause is (a menu grows out of its button).
- **Physics cues.** Anticipation before a big move, a small overshoot and settle after it, squash and stretch on impact, arcs instead of straight lines for thrown or swinging things, secondary motion that lags behind.
- **Continuity.** When an element changes state it should transform into the new state (shared element, FLIP, View Transitions), not cut.
- **Performance.** Animate `transform` and `opacity` (and `filter` sparingly) — never `width`, `height`, `top`, `left` or `margin`. `will-change` only while animating. One `requestAnimationFrame` loop for canvas / three.js, driven by elapsed time, not frame count. Aim for 60 fps.
- **Reduced motion.** Under `prefers-reduced-motion: reduce`, replace movement with a fade or nothing; never autoplay large motion for those users.
- **Loops.** Decide whether it should loop at all; a loop's last frame must lead seamlessly into its first.
- **Film scenes keep moving.** In a video every shot needs at least two of three kinds of motion, as filmed or video-model footage has: the camera moves (push in, pull out, pan or follow the subject — 1–3 % of the frame per second); something travels across the frame (a figure walks, runs or flies, leaves blow past — 20–40 % of the frame width within the shot); and much of the picture keeps moving on its own (foreground, middle and background layers drifting at different speeds, plus clouds, water, grass, rain, particles, light). A still painting with a caption fading in and a figure swaying in place reads as a slideshow however good the drawing is.
- Keep durations and curves in one place (CSS custom properties or one config object) so the whole piece moves with one voice.

## A film from still pictures
A promo, an intro or a short story is often made from pictures — generated with `generate`, or photos the user gives. A slow push on each picture with a dissolve between them is a slideshow, however good the pictures are: nothing in them moves and the push shows a flat photo. Make every still behave like footage with `scripts/still_motion.py` (numpy + Pillow; it writes the MP4 through the ffmpeg the note names):
```python
import sys; sys.path.insert(0, r"${CLAUDE_SKILL_DIR}/scripts")
from still_motion import Shot, Layer, Camera, Flow, Steam, Dust, Light, encode
bar = Layer("assets/02-bar.jpg", effects=[
    Flow((0.36, 0.16, 0.26, 0.26), direction=(0, -1), speed=0.05),   # the steam drawn over the dripper rises
    Dust((0.0, 0.0, 1.0, 0.55)),                                      # specks glint where the window light falls
])
cup = Layer("assets/05-cup.jpg", effects=[Steam((0.38, 0.42, 0.30, 0.28))])   # no steam drawn: wisps off the rim
leaf = Layer("assets/leaf.png", depth=1.3, width=0.07, path=[(0.12, 0.18), (0.27, 0.24), (0.42, 0.33)])
shots = [Shot((1080, 1920), 4.5, [bar], Camera(zoom=(1.0, 1.07), pan=((0, 0.01), (0, -0.01)))),
         Shot((1080, 1920), 4.5, [cup, leaf], Camera(zoom=(1.0, 1.08)))]
FF = "<ffmpeg from the note>"
encode(shots, "out/film-draft.mp4", ffmpeg=FF, crossfade=0.5, overlay=draw_text, draft=True)   # while adjusting
encode(shots, "out/film.mp4", ffmpeg=FF, crossfade=0.5, audio="out/music.wav", overlay=draw_text)  # once, at the end
```
- **Camera** — push, pull or pan, 1–3 % of the frame a second. It treats the picture as a scene with depth: `depth="ground"` (default) makes the bottom near and the top far, so a table, a floor, a street or a landscape slides past the way it does under a real dolly; `"centre"` for a subject in front of a backdrop; or a greyscale depth image, white near (the image generator makes one from the picture: "a depth map of Image 1, white near, black far").
- **Flow** — the picture's own texture moving inside a box: steam or smoke rising, water running, clouds drifting, leaves stirring, a pour falling. It moves only what is drawn: put the box over that thing only; over a plain wall it smears the wall into a box that visibly crawls.
- **Steam** — steam, smoke or mist the picture does not have: soft wisps rise from the bottom edge of the box (put it on the rim, the spout, the chimney top), widen and fade out; the picture underneath is not moved.
- **Something crossing** — a cut-out (`generate` with "transparent background" in the prompt gives a PNG with alpha) moved along `path`: a bird, a falling leaf, a passer-by, a car, a hand putting the cup down. 20–40 % of the frame width within the shot; past about 12 % a second the check below cannot follow it.
- **Dust**, **Light** — specks glinting only where light falls, one soft band of light crossing. They make a shot feel alive but are too small or too brief to count as motion on their own.
- Write the layout into each image prompt ("cup in the lower third, centred; window upper left; steam rising into the middle") so you know where the boxes go, then look at the picture before placing them.
- What passes, measured on generated stills: a push or pan with depth over a scene with texture near and far (a bar counter, a shop front) — the camera plus much of the picture moving. A close-up against a plain bright wall shows no depth and its steam covers under a tenth of the frame — one kind only: add something crossing, or Flow over a bigger area (water, the leaves outside, clouds).
- `overlay(frame, t)` gets every finished frame (always full size) and its time in the film: draw subtitles and titles there with Pillow.
- **Adjust on drafts.** `draft=True` renders half size at 12 frames a second in about a quarter of the time; video_check.py measures its motion the same way. Render the full film once, when the drafts are right — a full 30-second render takes one to three minutes, and re-rendering it for every tweak is where the time goes.
- **Size.** `encode` caps the bitrate at 8 Mbit/s (a 30-second film comes out around 20–30 MB, what platforms and chat apps take without recompressing it) and prints `ENCODED {…}` with the length and size. Grain or noise added to every frame fills the cap: the size holds, the noise costs sharpness — keep grain faint. `maxrate=None` only for a master file that will be edited further.

## Look at the motion before calling it done
A screenshot shows one frame; it cannot show motion. Capture moments over time and look at them together:
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py page.html /abs/.preview/hero.png --count 8 --duration 1600
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py http://localhost:5173 /abs/.preview/menu.png --before click:#menu --at 0,80,160,240,400 --selector nav
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py page.html /abs/.preview/hero-reduced.png --count 4 --duration 1600 --reduced-motion
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py page.html /abs/.preview/cards.png --count 10 --duration 900 --track ".card:nth-child(1),.card:nth-child(2)"
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/frames.py scene.html /abs/.preview/scene.png --count 6 --duration 8000 --motion 8000 --scene
```
then open the PNG with view_image. The moments are exact: the page's clock is taken over before it loads, so requestAnimationFrame / GSAP / three.js motion is stepped to each moment, and CSS and Web Animations are paused at it. Moments count from the page load, or from the last `--before` step (`click:`, `hover:`, `focus:`, `press:`, `scroll:`, `eval:`, `wait:`). `--selector` crops to one element. `--track` adds each listed element's position, size and opacity at every moment to the printed report — read spacing and easing from those numbers (equal steps = linear; big steps then small = ease-out; a stagger shows as one element's movement starting later than the other's).

`--motion MS` samples the page 8 times a second for that long and prints, per shot, what moves — the same measure as video_check.py below; add `--scene` when the page is a film scene that will be recorded as video, and shots with too little motion are reported.

Read the strip like an animator: spacing between frames (even = linear; bunched toward the end = ease-out), anything that jumps between two neighbouring frames, the final state, stagger order, whether elements overlap or leave the frame. The printed `FRAMES {...}` line says which kinds of motion ran (CSS animations, transitions, Web Animations, animation frames requested) and lists console errors — if nothing ran, the animation never started. Fix and look again.

For a Remotion video, render a few stills (`npx remotion still <composition> out.png --frame=N`) and look at them; for Blender, the blender skill's `look(..., frames=(start, end))`.

A rendered video file (MP4 / WebM / MOV from any of the above) — check the file itself, not the code that made it:
```
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/video_check.py out/film.mp4 /abs/.preview/film-sheet.png
<python from the note> ${CLAUDE_SKILL_DIR}/scripts/video_check.py out/film.mp4 /abs/.preview/hook.png --at 0,0.5,1,2,3
```
It writes a contact sheet of moments with their timestamps (open it with view_image) and prints, for each moment, brightness, contrast, main colours and how much detail it has; for each shot, what moves — the camera's pan and zoom, how much of the picture keeps moving and in which part of the frame, how much never moves, how fast things cross it; then the faults a machine can find: black stretches, the picture standing still for many seconds, shots with fewer than two of the three kinds of motion above (with the number each one has to reach), flashing, an encoding players refuse (yuv444p, HEVC), an MP4 that cannot start before it has downloaded, a soundtrack that is silent, too loud or quiet, peaking, or a different length from the picture. If your model only receives the text of images, the printed numbers are what you have: the motion lines are how you know whether a shot moves, and a busy background behind text shows up as a high detail figure at that moment. Fix what it lists, render again, check again. Then hand the file over with `send_user_file`: the IDE plays video and audio in the editor area.
