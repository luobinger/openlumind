---
name: threejs-game
description: 3D games in the browser with three.js — scene, camera, renderer and render loop, loading glTF/GLB models with skinned animations, PBR materials and lighting. Read before writing three.js game code.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# three.js games

Paths are relative to this skill's directory. These are third-party skills (awesome-gamedev-agent-skills, Apache-2.0 — see LICENSE and NOTICE), written against three.js r186.

- New game: `scaffold` action=game engine=threejs (third-person 3D with PMREM reflections, three-point lighting, UnrealBloomPass, JuiceSystem hit-stop/shake/spark pool/Web Audio synth, and glassmorphic HTML/SVG HUD) or engine=threejs-arena (top-down 3D action horde / survivors with InstancedMesh enemy/bullet/gem pools, i-frame dash and 3-card upgrades) → Vite + TypeScript + three from npm. Grow it rather than starting from a bare cube. (For 2D/tabletop roguelike card battlers in the browser, use engine=deckbuilder.)
- Models and animations come as glTF/GLB: from the CC0 catalog (`lookup` source=game_assets — Quaternius and KayKit characters are rigged and animated), or modelled, rigged and animated in Blender (the `blender` skill) and exported as GLB. Not boxes standing in for characters.
- `references/threejs-scene-setup/SKILL.md` — Scene / PerspectiveCamera / WebGLRenderer, `setAnimationLoop`, resizing, controls, import paths for `three/addons`.
- `references/threejs-gltf-loading/SKILL.md` — GLTFLoader, DRACO/Meshopt, AnimationMixer, playing and crossfading clips.
- `references/threejs-materials-lighting/SKILL.md` — PBR MeshStandardMaterial, environment maps, hemisphere / directional lights and shadows, tone mapping.
- Physics: add a physics engine (Rapier via `@dimforge/rapier3d-compat`) rather than writing collision by hand for anything beyond simple boxes.
- Check it in `browser`: expose state in development (`window.__game`), hold keys with keydown → wait → keyup, confirm the state changed, watch the console and the frame rate, and use `screenshot` with frames to see motion.
