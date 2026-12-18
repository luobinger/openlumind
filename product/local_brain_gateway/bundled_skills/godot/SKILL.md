---
name: godot
description: Godot 4.7 games (2D and 3D, desktop, phone and web exports) — GDScript and C#, nodes and scenes, 2D and 3D movement, physics, animation, UI, audio, tilemaps, shaders, resources, multiplayer, export and headless testing. Read before creating or changing a Godot project.
---

## OpenLumind runtime contract

The desktop host may prepare the runtime and connect tools on demand. Check the runtime note and the tools actually available in this session. Respect MCP switches, approval and workspace boundaries. Reading a skill grants no extra permissions. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Godot 4.7

If `check_project` is available, call it and verify `godotVersion`. If tools are absent, distinguish installation in progress, disabled service, custom service and connection failure from the host's actual report. For CLI work check `--version` on the reported executable, then the local runtime's `bin/godot` or PATH. An engine version alone confirms only CLI access. If neither route works, report the exact failed check.

## The Godot tools
When connected they appear as tools of the `godot` MCP server. Use them instead of guessing:
- run the project with `background: true` (the window stays off the user's screen), then `take_screenshot` to see it, `simulate_input` to press keys, click and wait in a sequence, `get_ui_elements` to find buttons, `get_debug_output` for errors and prints, `stop_project` when done;
- `check_project` / `validate` before running, to catch script and scene errors;
- `run_script` for a quick GDScript snippet inside the running game (read a value, trigger an event);
- `get_scene_tree` and `batch_scene_operations` to build or edit scenes without hand-writing `.tscn` text.
Without the tools, use the binary directly: `godot --headless --path <project> --import` once after adding assets, then `godot --headless --path <project> --quit-after 300` must exit without `SCRIPT ERROR` / `ERROR` lines.

## Starting a project
`scaffold` action=game supports engine=godot (3D), engine=godot-arena (top-down 3D action horde), or engine=godot2d (platformer). Check the generated `project.godot`, main scene and controls before extending it. Use GDScript unless the user asks for C# (requires the .NET build).

## References (relative to this skill's directory)
- `references/godot-gdscript/SKILL.md` — idiomatic, statically typed GDScript: lifecycle, @export/@onready, signals, await.
- `references/godot-nodes-scenes/SKILL.md` — scene composition, instancing PackedScenes, navigating the tree, autoloads.
- `references/godot-2d-movement/SKILL.md` — CharacterBody2D platformer and top-down movement with move_and_slide.
- `references/godot-3d-essentials/SKILL.md` — 3D scenes: transforms, Camera3D, lights, WorldEnvironment, importing glTF models.
- `references/godot-physics/SKILL.md` — RigidBody, StaticBody, Area, CharacterBody; collision layers and masks; raycasts.
- `references/godot-animation/SKILL.md` — AnimationPlayer, AnimationTree state machines and blend spaces, Tweens.
- `references/godot-ui-control/SKILL.md` — Control nodes, anchors, containers, themes, menus and HUDs.
- `references/godot-audio/SKILL.md` — AudioStreamPlayer 2D/3D, buses, music vs SFX, volume in dB.
- `references/godot-tilemap/SKILL.md` — TileMapLayer and TileSet: painting, collision, navigation, autotiling.
- `references/godot-signals-groups/SKILL.md` — custom signals, Callables, node groups for decoupled gameplay.
- `references/godot-resources/SKILL.md` — data-driven design with custom Resource classes (.tres), tuning data out of code.
- `references/godot-shaders/SKILL.md` — canvas_item and spatial shaders, uniforms, common effects.
- `references/godot-multiplayer/SKILL.md` — ENet server/client, @rpc, MultiplayerSpawner and Synchronizer, authority.
- `references/godot-export/SKILL.md` — export templates, presets for Windows / macOS / Linux / Web / Android, headless export.
- `references/godot-gdscript-headless-testing/SKILL.md` — GDScript tests from the command line with `godot --headless`.
- `references/godot-csharp/SKILL.md` — C#/.NET in Godot: partial classes, lifecycle, [Export], signals.

These are third-party skills (awesome-gamedev-agent-skills, Apache-2.0 — see LICENSE and NOTICE), written against Godot 4.7.

## Delivering it
Play the main loop end to end with the Godot tools before saying it works. Exporting a standalone game needs Godot's export templates: `Godot_v4.7.2-stable_export_templates.tpz` from the official release (about 1.3 GB, a zip) unpacked so its `templates/` contents sit in `~/Library/Application Support/Godot/export_templates/4.7.2.stable/` on macOS (`%APPDATA%\Godot\export_templates\4.7.2.stable\` on Windows); then `godot --headless --path <project> --export-release "<preset>" <output>`. Ask before downloading 1.3 GB; until then tell the user how to open and run the project in the Godot editor.
