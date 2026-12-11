---
name: game-craft
description: Engine-neutral game craft — game feel (screen shake, hit-stop, easing, squash and stretch), cameras, audio design, producing and sourcing art, level design, game UI, input mapping, physics tuning, save systems, performance, procedural generation, enemy AI, dialogue, shaders — plus how to build nine genres and how to publish on itch.io and Steam. Read when making a game, alongside the engine skill.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Game craft

What separates a mechanic that works from a game that feels good. Each file in `references/` is a self-contained guide with numbers, patterns and right/wrong examples for Godot, Unity and the web engines. Read the ones for what you are about to build; paths are relative to this skill's directory. These are third-party skills (awesome-gamedev-agent-skills, Apache-2.0 — see LICENSE and NOTICE).

## Disciplines
- `references/disciplines/game-feel/SKILL.md` — juice: layered feedback, decaying screen shake, hit-stop, eased tweens, squash and stretch, knockback, importance tiers.
- `references/disciplines/camera-systems/SKILL.md` — 2D follow with deadzone and look-ahead, 3D third-person orbit with collision, shake hooks.
- `references/disciplines/audio-design/SKILL.md` — buses and mixing in dB, ducking, adaptive music, variation so repeats don't grate.
- `references/disciplines/create-game-assets/SKILL.md` — art direction and a style bible, sourcing and generating sprites, tilesets, backgrounds and 3D assets that match, normalizing and validating them.
- `references/disciplines/level-design/SKILL.md` — blockout to playable, player metrics, pacing and flow, teaching through the level.
- `references/disciplines/game-ui-ux/SKILL.md` — HUDs, menus and overlays that survive every screen size and aspect ratio.
- `references/disciplines/input-systems/SKILL.md` — action mapping, rebinding, keyboard + gamepad + touch.
- `references/disciplines/physics-tuning/SKILL.md` — fixed timestep, interpolation, gravity and drag that feel right, tunneling.
- `references/disciplines/save-systems/SKILL.md` — what to save, slots, crash-safe writes, versioning.
- `references/disciplines/performance-optimization/SKILL.md` — profile first, frame budget, draw calls, pooling.
- `references/disciplines/procedural-gen/SKILL.md` — seeded RNG, noise terrain, dungeon generation, wave function collapse.
- `references/disciplines/game-ai/SKILL.md` — enemy and NPC state machines, steering, A* pathfinding.
- `references/disciplines/ai-behavior-trees-utility-ai/SKILL.md` — behavior trees and utility AI for bosses and smarter enemies.
- `references/disciplines/dialogue-systems/SKILL.md` — branching dialogue graphs, conditions, localization.
- `references/disciplines/shader-programming/SKILL.md` — vertex/fragment basics and the common 2D/3D effects.

## Genres
- `references/genres/platformer/SKILL.md` — run/jump with coyote time, jump buffer and variable height; tiled levels and hazards.
- `references/genres/tower-defense/SKILL.md` — lanes and paths, waves, auto-targeting towers, economy, lives (Plants vs. Zombies is this family).
- `references/genres/roguelike/SKILL.md` — procedural dungeons, permadeath, field of view, loot tables.
- `references/genres/rpg/SKILL.md` — stats and leveling, inventory and equipment, quests, combat.
- `references/genres/fps-shooter/SKILL.md` — mouse-look controller, hitscan and projectiles, weapons, enemy AI.
- `references/genres/puzzle/SKILL.md` — board state, match-3 cascades, sokoban pushes, undo.
- `references/genres/card-game/SKILL.md` — decks, hands, turns, costs, effect resolution.
- `references/genres/survival-crafting/SKILL.md` — gathering, crafting trees, needs, base building.
- `references/genres/visual-novel/SKILL.md` — branching script, characters and backgrounds, choices, backlog.

## Shipping
- `references/workflows/game-jam/SKILL.md` — lock scope to a deadline, cut features, ship on time.
- `references/workflows/itch-publish/SKILL.md` — publish and update builds on itch.io with butler.
- `references/workflows/steam-publish/SKILL.md` — Steamworks depots, SteamPipe uploads, setting a build live.

A placeholder shape is acceptable while blocking out a level or testing a mechanic, never in what you hand to the user as the game: replace it with real art before you say it is done (see the `game-dev` skill for where assets come from).

<!-- 改动 -->
