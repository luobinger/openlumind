---
name: phaser
description: Phaser 4 for 2D browser games — the official Phaser skills for every subsystem (scenes, loading, sprites, animations, arcade and Matter physics, input, cameras, tweens, particles, tilemaps, audio, text, scaling, filters). Read before writing or changing Phaser game code.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Phaser 4

`references/` holds Phaser's own official agent skills (shipped in the phaserjs/phaser repository with Phaser 4, MIT — see LICENSE.md), one folder per subsystem. Read the one for the part you are about to write before you write it; each lists the real Phaser 4 API with working examples. Paths below are relative to this skill's directory.

## Starting a game
- New game: `scaffold` action=game engine=phaser → Vite + TypeScript + Phaser 4 from npm (`npm install`, `npm run dev`), pre-wired with parallax layers, Juice2D (procedural Web Audio SFX + hit-stop + Phaser 4 FILL white hit-flash) and a crisp HTML/SVG overlay HUD above the pixel canvas. Never a CDN `<script>` tag and never the whole game in one HTML file.
- Phaser 4 is not Phaser 3. Examples you remember or find online are often v3; check `references/v3-to-v4-migration/SKILL.md` when code fails or looks like v3 (pipelines, FX/masks, tint), and `references/v4-new-features/SKILL.md` for what v4 adds.
- Structure: one scene per screen (Boot/Preload → Title → Game → UI overlay → GameOver), assets loaded in Preload with a progress bar, game tuning numbers in one config module.
- Art, sound and fonts come from real assets (see the `game-dev` and `game-craft` skills), loaded as images, spritesheets or atlases — not drawn with Graphics rectangles.

## Subsystem references
- `references/game-setup-and-config/SKILL.md` — creating the Game and GameConfig: renderer, canvas, scaling, pixel art, FPS, boot.
- `references/scenes/SKILL.md` — scene lifecycle, transitions, parallel scenes, pausing, restarting, the SceneManager.
- `references/loading-assets/SKILL.md` — the Loader: images, spritesheets, atlases, audio, JSON, tilemaps, bitmap fonts, load progress.
- `references/sprites-and-images/SKILL.md` — Sprites and Images: textures and frames, position, scale, rotation, tint, flip, depth.
- `references/animations/SKILL.md` — sprite animations from spritesheets and atlases, chains, frame callbacks and events.
- `references/physics-arcade/SKILL.md` — Arcade Physics: velocity, gravity, collisions and overlap, groups, static bodies.
- `references/physics-matter/SKILL.md` — Matter.js physics: rigid and composite bodies, constraints, sensors, collision filtering.
- `references/input-keyboard-mouse-touch/SKILL.md` — keyboard, mouse, touch, pointers, drag and drop, hit areas, gamepad.
- `references/cameras/SKILL.md` — camera follow, bounds, shake, fade, flash, zoom, multiple cameras, minimap.
- `references/tweens/SKILL.md` — tweens, chains, easing, stagger, yoyo, number tweens.
- `references/particles/SKILL.md` — particle emitters, zones, gravity wells.
- `references/tilemaps/SKILL.md` — Tiled JSON maps, layers, tile collision, dynamic tiles, culling.
- `references/audio-and-sound/SKILL.md` — sounds and music, volume, spatial audio, the SoundManager.
- `references/text-and-bitmaptext/SKILL.md` — Text and BitmapText, web fonts, wrapping and alignment.
- `references/scale-and-responsive/SKILL.md` — the ScaleManager: FIT / RESIZE / EXPAND / ENVELOP, centering, fullscreen, phone screens.
- `references/time-and-timers/SKILL.md` — timers, delayed calls, looping events, time scale.
- `references/groups-and-containers/SKILL.md` — groups, object pooling, containers with nested transforms.
- `references/events-system/SKILL.md` — EventEmitter, scene and game events, custom events.
- `references/data-manager/SKILL.md` — key-value data on game objects and change events.
- `references/game-object-components/SKILL.md` — the shared components: Transform, Alpha, Tint, Origin, Depth, Flip, Mask, Lighting.
- `references/graphics-and-shapes/SKILL.md` — the Graphics object and generated textures (UI panels, debug drawing, effects).
- `references/render-textures/SKILL.md` — RenderTexture / DynamicTexture, snapshots, off-screen drawing.
- `references/filters-and-postfx/SKILL.md` — bloom, blur, glow, color matrix, distortion, custom shaders.
- `references/geometry-and-math/SKILL.md` — vectors, shapes, random numbers, angles, distance, interpolation.
- `references/curves-and-paths/SKILL.md` — splines, Bézier curves, paths and path followers.
- `references/actions-and-utilities/SKILL.md` — alignment, grid layout and batch actions on game objects.
- `references/v3-to-v4-migration/SKILL.md` — what changed from Phaser 3 and how to update v3 code.
- `references/v4-new-features/SKILL.md` — Filters, RenderNodes, CaptureFrame, GPU layers, Lighting and the other v4 additions.

## Checking it
Run the dev server and play it in `browser`: expose the state you need in development (`window.__game`), hold keys by dispatching keydown, waiting, then keyup, and confirm the state changed; read the console; use `screenshot` with frames to see motion.
