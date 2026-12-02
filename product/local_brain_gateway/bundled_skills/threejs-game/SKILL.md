---
name: threejs-game
description: 3D games in the browser with three.js — scene, camera, renderer and render loop, loading glTF/GLB models with skinned animations, PBR materials and lighting. Read before writing three.js game code.
---

# three.js games

Paths are relative to this skill's directory. These are third-party skills (awesome-gamedev-agent-skills, Apache-2.0 — see LICENSE and NOTICE), written against three.js r186.

- New game: `scaffold` action=game engine=threejs → Vite + TypeScript + three from npm, with a renderer, camera, lights, a ground, a loaded glTF character with an animation mixer, and keyboard movement. Grow it.
- Models and animations come as glTF/GLB: from the CC0 catalog (`lookup` source=game_assets — Quaternius and KayKit characters are rigged and animated), or `generate` kind=3d. Not boxes standing in for characters.
- `references/threejs-scene-setup/SKILL.md` — Scene / PerspectiveCamera / WebGLRenderer, `setAnimationLoop`, resizing, controls, import paths for `three/addons`.
- `references/threejs-gltf-loading/SKILL.md` — GLTFLoader, DRACO/Meshopt, AnimationMixer, playing and crossfading clips.
- `references/threejs-materials-lighting/SKILL.md` — PBR MeshStandardMaterial, environment maps, hemisphere / directional lights and shadows, tone mapping.
- Physics: add a physics engine (Rapier via `@dimforge/rapier3d-compat`) rather than writing collision by hand for anything beyond simple boxes.
- Check it in `browser`: expose state in development (`window.__game`), hold keys with keydown → wait → keyup, confirm the state changed, watch the console and the frame rate, and use `screenshot` with frames to see motion.


<!-- agent-skill-increment 2026-12-02: appended below; project text above unchanged -->
Agent-side version 2026-12-02: lines below exist in ~/.mrdayone/skills/threejs-game/SKILL.md but not in the project text above.
Agent-side lines below are authoritative: where they conflict with or supersede the project text above, follow the lines below. The project text is kept verbatim only for traceability, not as the current version.

- Models and animations come as glTF/GLB: from the CC0 catalog (`lookup` source=game_assets — Quaternius and KayKit characters are rigged and animated), or modelled, rigged and animated in Blender (the `blender` skill) and exported as GLB. Not boxes standing in for characters.
