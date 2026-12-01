---
name: unity
description: Unity 6 games in C# — MonoBehaviour scripting, the Input System, Animator, physics, ScriptableObjects, 2D tilemaps, NavMesh AI and the build pipeline. Read when the user wants Unity or the project is a Unity project (Assets/ and ProjectSettings/).
---

# Unity 6

Paths are relative to this skill's directory. These are third-party skills (awesome-gamedev-agent-skills, Apache-2.0 — see LICENSE and NOTICE), written against Unity 6.3 LTS.

## Before starting
- Unity needs the Unity Hub and an Editor install (several GB) and the user's own Unity account to activate a free Personal license. You cannot sign in for them; if Unity is not installed, say what it takes and offer Godot, which the IDE installs itself.
- Unity's official agent plugin (Unity-Technologies/unity-agent-plugin: Unity's own engineering skills, the Unity CLI that installs Editors, creates projects, runs builds and tests) is useful when the user has it. For live Editor control use the Unity tools below instead of editing scene YAML by hand.
- Scripts live in `Assets/`; never hand-edit `.unity` / `.prefab` YAML beyond trivial field changes — do scene work in the Editor or through the MCP tools.

## Unity tools (built into the IDE)
When the open folder is a Unity project and the Unity Editor is running with the MCP for Unity package, the IDE connects the Unity tools by itself at the start of a message (reading this skill tries too): `manage_scene`, `find_gameobjects`, `manage_gameobject`, `manage_components`, `manage_camera` (its screenshot action shows you the Game or Scene view), `manage_editor` (play, pause, stop), `read_console`, `refresh_unity` (recompile after you edit scripts), `manage_asset`, `validate_script` and `execute_menu_item`. Play the game in the Editor with them before saying it works.
If the project does not have the package yet — ask first, it changes the user's project — add `"com.coplaydev.unity-mcp": "https://github.com/CoplayDev/unity-mcp.git?path=/MCPForUnity#v10.3.0"` to the dependencies in `Packages/manifest.json`. Unity imports it when the Editor regains focus; its local server needs uv on the computer (the package's own setup window says so if it is missing). The tools connect at the start of the next message once the Editor shows MCP for Unity as running.

## References
- `references/unity-csharp-scripting/SKILL.md` — MonoBehaviour lifecycle, components, coroutines, serialization.
- `references/unity-input-system/SKILL.md` — Input Actions, action maps, PlayerInput.
- `references/unity-animation/SKILL.md` — Animator Controllers, blend trees, layers, humanoid avatars.
- `references/unity-physics/SKILL.md` — Rigidbody, colliders and triggers, layers, raycasts, joints.
- `references/unity-scriptableobjects/SKILL.md` — data assets, shared variables, event channels.
- `references/unity-tilemap-2d/SKILL.md` — Grid and Tilemap, palettes, tilemap colliders, rule tiles.
- `references/unity-navmesh/SKILL.md` — NavMeshSurface baking and NavMeshAgent movement.
- `references/unity-build-pipeline/SKILL.md` — build settings, IL2CPP vs Mono, player settings, command-line builds.
