---
name: unreal
description: Unreal Engine 5.8 games — AAA-looking 3D (Lumen, Nanite, MetaHuman, motion-matched animation), C++ and Blueprints, Enhanced Input, Behavior Trees, Niagara VFX, packaging, and the Unreal tools that drive the editor. Read when the user wants Unreal, wants an AAA / photoreal game, or the project is an Unreal project (*.uproject).
---

# Unreal Engine 5

Paths are relative to this skill's directory. These are third-party skills (awesome-gamedev-agent-skills, Apache-2.0 — see LICENSE and NOTICE), written against Unreal Engine 5.8.

## Setting Unreal up
Reading this skill also sets Unreal up on a Mac: the IDE looks for Unreal 5.8 or newer (the first version with Epic's own MCP plugin). If it is missing it checks the disk (about 80 GB free is needed), installs the Epic Games Launcher if there is none, and opens it on the Unreal Engine page. Signing in to the user's Epic account, accepting Epic's license and clicking Install is the one part only the user can do — tell them exactly that, in one sentence, and keep working on the design, the asset list and the code that does not need the editor while it downloads. You are notified when Unreal is installed. The note at the top of this result says what was found.

## Starting a project
1. Copy the Blueprint third-person template into the workspace: list `<engine>/Templates` (the engine folder is the one above `Engine/` in the editor path from the note) and copy the third-person Blueprint template folder to `<project folder>`, renaming its `.uproject` to the project's name.
2. In that `.uproject`, add `{ "Name": "ModelContextProtocol", "Enabled": true }` to `Plugins` (Unreal MCP, experimental in 5.8).
3. Open the editor in the background with the MCP server started: `"<UnrealEditor path>" "<project>.uproject" -ExecCmds="ModelContextProtocol.StartServer"` (run it detached; the first launch compiles shaders for several minutes).
4. When `http://127.0.0.1:8000/mcp` answers, read this skill again: the IDE connects the Unreal tools. With Tool Search on, they are three entry points — call `list_toolsets`, then `describe_toolset`, then `call_tool` for actors, levels, Blueprints, materials, lighting and automation tests.
Never hand-edit `.uasset` / `.umap` files; change content through the Unreal tools or the editor. C++ needs Xcode (macOS) or Visual Studio (Windows) — prefer Blueprints unless the user asks for C++. Build C++ from the command line with the engine's `Build.sh` / `Build.bat`, package with `RunUAT BuildCookRun`.

## Making it look AAA
- Lumen and Nanite are on by default in 5.8 projects: use Nanite meshes for dense scanned geometry, Lumen for lighting, Virtual Shadow Maps, a Sky Atmosphere with Volumetric Clouds and Exponential Height Fog, and a Post Process Volume for exposure, bloom and color grading.
- Epic's free content for Unreal (it needs the user's Epic account, one click each in Fab inside the editor or the launcher): the Game Animation Sample (500+ motion-matched animations and a full locomotion setup), the Paragon characters (AAA heroes with complete combat animation sets), and any Megascans the user owns. Ask the user to add the ones the game needs in one message, then use them — they are licensed for Unreal projects only.
- Photoscanned CC0 assets from `lookup` source=game_assets (Poly Haven models and textures, ambientCG materials) import into Unreal too (glTF / FBX); hero characters no library has come from `generate` kind=3d when it is available.

## References
- `references/unreal-cpp-gameplay/SKILL.md` — UCLASS / UPROPERTY / UFUNCTION, GameMode, Pawn, Character, PlayerController, components.
- `references/unreal-blueprints/SKILL.md` — Blueprint classes, the Event Graph, exposing C++ to Blueprints.
- `references/unreal-enhanced-input/SKILL.md` — Input Actions, Mapping Contexts, modifiers and triggers.
- `references/unreal-behavior-trees/SKILL.md` — Behavior Trees and Blackboards for NPC AI.
- `references/unreal-niagara/SKILL.md` — Niagara systems, emitters, user parameters.
- `references/unreal-packaging/SKILL.md` — Development vs Shipping, cooking, packaging per platform.


<!-- agent-skill-increment 2026-12-02: appended below; project text above unchanged -->
Agent-side version 2026-12-02: lines below exist in ~/.openlumind/skills/unreal/SKILL.md but not in the project text above.
Agent-side lines below are authoritative: where they conflict with or supersede the project text above, follow the lines below. The project text is kept verbatim only for traceability, not as the current version.

- Photoscanned CC0 assets from `lookup` source=game_assets (Poly Haven models and textures, ambientCG materials) import into Unreal too (glTF / FBX); hero characters no library has are modelled in Blender (the `blender` skill) and imported as FBX / glTF.
