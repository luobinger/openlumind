---
name: blender
description: Blender 5.2 for game assets without opening its window — inspect a model, render a preview image of it, model low-poly props in Python (bpy), convert FBX/OBJ/blend to glb, decimate heavy generated meshes, and render an animated 3D character into a 2D sprite sheet. Read before making or fixing 3D models, or when a 2D game needs consistent animated characters.
---

# Blender for game assets

Reading this skill also sets up Blender on this computer: on Apple-silicon Macs and Linux the IDE installs the official Blender 5.2 build in the background the first time (about 350 MB, checked against the official SHA256 and signature). The note at the top of this result says where the `blender` binary is; you are notified when a background install finishes. Intel Macs have no Blender 5 build — say so and use the asset catalog instead.

Everything here runs headless: `blender -b -P <script.py> -- <args>`. Nothing opens on the user's screen. Paths below are relative to this skill's directory (`scripts/…`); pass absolute paths for models and outputs.

## Ready-made scripts
- **Look inside a model** — `blender -b -P scripts/inspect_model.py -- model.glb` prints `MODEL_INFO {…}`: triangle count, size in metres, meshes and materials, armatures, and every animation with its frame range. Do this before using a downloaded or generated model: it tells you whether it is rigged, which animation names exist, and whether its scale needs fixing.
- **See it** — `blender -b -P scripts/render_preview.py -- model.glb preview.png [--size 1024] [--yaw 35] [--pitch 20] [--action walk --frame 10]` renders a framed, lit, transparent-background preview; open it with view_image. Use it to check a model you generated or edited — never judge a model by its file name.
- **Make it game-ready** — `blender -b -P scripts/export_glb.py -- in.fbx out.glb [--scale 0.01] [--decimate 0.5] [--no-animations]` converts FBX / OBJ / STL / blend to glb (the format Godot, three.js and Phaser-3D tooling all load), applies transforms, keeps animations, and decimates meshes that are too heavy (AI-generated models are often 100k+ triangles; a game prop wants 500–5,000).
- **3D → 2D sprites** — `blender -b -P scripts/sprite_sheet.py -- character.glb walk.png --action walk --frames 8 --directions 4 --size 128` renders one row per direction and one column per frame on a transparent background. This is the dependable way to get many animation frames of the same character for a 2D game: every frame is the same model, so nothing drifts. Use the same `--size` and `--pitch` for every animation of a character, then load the sheet as a spritesheet (Phaser `load.spritesheet`, Godot `SpriteFrames` from an atlas) with the cell size you rendered.

## Modelling in code
For props a game needs that no pack has (a specific sign, a themed crate, a stylised rock), write a bpy script and run it headless:
```python
import bpy, bmesh
bpy.ops.wm.read_factory_settings(use_empty=True)
mesh = bpy.data.meshes.new("crate"); obj = bpy.data.objects.new("crate", mesh)
bpy.context.scene.collection.objects.link(obj)
bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.06, segments=2, affect="EDGES")
bm.to_mesh(mesh); bm.free()
mat = bpy.data.materials.new("wood"); mat.use_nodes = True
mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.55, 0.36, 0.2, 1)
mesh.materials.append(mat)
bpy.ops.export_scene.gltf(filepath="/abs/path/crate.glb", export_format="GLB")
```
Keep to one art direction (flat colours and bevels for low-poly, matching the packs you already use), model at real size in metres with the origin at the base, then render a preview and look at it before using it.

## Conventions for engines
- Units are metres; a character is about 1–2 m tall. The glTF exporter converts Blender's Z-up to the Y-up that Godot and three.js expect — don't rotate by hand.
- Name animation actions the way the game code plays them (`idle`, `walk`, `run`, `jump`, `fall`, `attack`), and check them with inspect_model.py after export.
- Textures are embedded in .glb; a .gltf keeps them as separate files next to it.
- Record every asset you make or convert in the project's CREDITS.md (source, author, license — "made in Blender for this project" for your own).

## Blender's own tools (optional)
Built into the IDE: when the user has Blender open with the "MCP for Blender" add-on connected (it listens on 127.0.0.1:9876), the IDE connects the Blender tools by itself at the start of a message — `get_scene_info`, `execute_blender_code`, `look` (a screenshot of the viewport), `search_assets` and `import_asset` (Poly Haven, Sketchfab). Use them when the user wants to watch or edit in their own Blender window; everything above works without them.
Setting it up changes the user's Blender, so ask first. The note at the top of this result gives the exact `mcp-for-blender` path: run `<that path> install-addon`, then ask the user to restart Blender, press N in the 3D viewport, open the BlenderMCP tab and click Connect. The tools connect at the start of the next message.


<!-- agent-skill-increment 2026-12-02: appended below; project text above unchanged -->
Agent-side version 2026-12-02: lines below exist in ~/.mrdayone/skills/blender/SKILL.md but not in the project text above.
Agent-side lines below are authoritative: where they conflict with or supersede the project text above, follow the lines below. The project text is kept verbatim only for traceability, not as the current version.

# Blender
Reading this skill sets Blender up, all automatically: the IDE installs the official Blender 5.2 build the first time (Apple-silicon Mac, Linux and Windows — the portable build, no administrator rights; checked against the official SHA256), connects the **Blender tools** (Blender Lab's official MCP server), and installs the official add-on into the Blender(s) on this computer. The note at the top of this result says where `blender` is and where the tools act right now; you are notified when a background install finishes. Intel Macs have no Blender 5 build — say so and use the asset catalog instead.
**Where the tools act.** When the user has Blender open, the tools act on the scene in their window — the same as Claude's Blender connector. When they don't, the tools act on a Blender the IDE runs in the background: no window, but the scene stays between calls and every tool works except the screenshot ones. Every reply carries a `blender` field saying which one answered; if it changes mid-task, the scene you were working on is not the one in front of you — look before changing anything.
Paths below are relative to this skill's directory (`scripts/…`); pass absolute paths everywhere.
## Building a model
Build it in steps the way a modeller does — not as one big script — and look at it between steps.
1. **Start a file and save early**: in `execute_blender_code`, `bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)` for an empty scene (the add-on blocks `read_factory_settings`), then `bpy.ops.wm.save_as_mainfile(filepath="/abs/project/assets/models/lantern.blend")`. To continue an existing file: `bpy.ops.wm.open_mainfile(filepath=...)`. Save again after every step that matters — the background Blender's scene lives only as long as the session.
2. **Each step** is one `execute_blender_code` call; assign a dict to `result` to read values back.
   import bpy
   bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.12, depth=0.3, location=(0, 0, 0.15))
   body = bpy.context.active_object
   body.name = "lantern_body"
   bevel = body.modifiers.new("bevel", "BEVEL"); bevel.width = 0.01; bevel.segments = 2
   bpy.ops.wm.save_mainfile()
   result = {"objects": [o.name for o in bpy.data.objects], "size": list(body.dimensions)}
   A good order: block out the main forms with primitives at real size → look → refine with modifiers (Bevel, Mirror, Subdivision Surface, Solidify, Array, Boolean) → separate parts as named objects → a material per part (Principled BSDF: base colour, roughness, metallic) → origin at the base. `get_objects_summary` / `get_object_detail_summary` show what is in the scene.
3. **Look every few steps**:
   exec(open(r"${CLAUDE_SKILL_DIR}/scripts/look.py").read())
   result = look(r"/abs/project/.preview/lantern.png")
   then open the PNG with view_image. It renders four views into one image — three-quarter, front, side, top — studio-lit on mid grey, framed to everything visible, and leaves the scene exactly as it was. Compare it with what the user asked for: silhouette, proportions between parts, how parts meet, materials. Fix what is off before going on. A model is not finished until you have looked at it. In the user's window, `get_screenshot_of_area_as_image` (area `VIEW_3D`) shows their viewport too.
4. **When unsure about the API** — an operator's arguments, a property or enum name; Blender 5 renamed many — ask the docs before writing the code: `get_python_api_docs` with a full name (`bpy.types.BevelModifier`; `bpy.ops.mesh.*` lists a module), `search_api_docs` for words, `search_manual_docs` for how a feature works. They are the 5.x reference, not memory. Node socket names are not in the API docs: list them from the node in code (`[i.name for i in node.inputs]`).
5. **Hand it over**: save the `.blend` (the editable source) and convert with `export_glb.py` for engines (below). Blender keeps the previous save as `<name>.blend1` — leave those out of what you hand over.
## Animating
- Keyframe what moves: `obj.keyframe_insert("location", frame=12)` (also `rotation_euler`, `scale`, any property path); set `scene.frame_start` / `frame_end` and `scene.render.fps`. Characters: an armature with one action per motion, named the way the game plays them (`idle`, `walk`, `run`, `jump`, `attack`).
- Motion reads well when it follows the basics animators use: timing (how many frames an action takes), easing (things speed up and slow down — Blender's default Bézier keys already ease; `LINEAR` only for constant motion, `CONSTANT` for snaps), arcs (limbs and thrown things travel on curves, not straight lines), anticipation before a big move and a little overshoot or settle after it, and secondary motion (a tail, cloth or ponytail lags behind the body). Interpolation is set per key: `fcurve.keyframe_points[i].interpolation`, with its handle types. Blender 5 actions are layered and have no `action.fcurves`: reach an object's curves with `from bpy_extras import anim_utils; anim_utils.action_get_channelbag_for_slot(action, obj.animation_data.action_slot).fcurves`.
- **Look at the motion, not one frame**: `look(r"/abs/.preview/hop.png", frames=(1, 48), count=8, focus=["ball"])` renders eight moments of frames 1–48 from one fixed camera into one image (`focus` frames the camera on those objects; everything else is still drawn). Check spacing (big gaps = fast, bunched = slow), arcs, and that nothing pops or passes through something; fix and look again.
- A video: render with the scene camera to an image sequence or a movie file (check `bpy.types.ImageFormatSettings` in the docs for the output formats this build has), or hand the `.blend` to an engine as glb with its actions.
## In the user's Blender
When the user opens Blender (5.1 or newer), the add-on is already there and starts with Blender; the tools switch to their window on the next call. Their scene is theirs: look before you change, don't delete without asking, and remind them to save. If their Blender runs a different MCP add-on on the same port, the tools stay on the background Blender.
- **Look** — `scripts/look.py`, inside Blender as above, or from a shell for a file on disk: `blender -b -P scripts/look.py -- model.(blend|glb|fbx|obj) out.png [--frames 1-48 --count 8] [--focus name,name] [--size 384]`.
- **Make it game-ready** — `blender -b -P scripts/export_glb.py -- in.blend out.glb [--scale 0.01] [--decimate 0.5] [--no-animations]` converts blend / FBX / OBJ / STL to glb (the format Godot, three.js and Phaser-3D tooling all load), applies transforms, keeps animations, and decimates meshes that are too heavy (AI-generated models are often 100k+ triangles; a game prop wants 500–5,000).
- **Another file without touching the session** — `execute_blender_code_for_cli(blend_file, code)` opens a `.blend` in a separate background Blender, runs the code and keeps only what the code saves; `get_blendfile_summary_*_for_cli` report on a file. `blender -b --factory-startup -P scripts/new_blend.py -- out.blend` makes an empty one for it.
- **Build anything with a front — a character, an animal, a vehicle — facing -Y**, toward the camera of `look()`'s front view. The exporter turns -Y into +Z, the forward glTF, three.js, Godot and Unity importers assume. Built facing +Y, look()'s front view shows its back and the game plays it running backwards.
- Name animation actions the way the game code plays them, and check them with inspect_model.py after export.
