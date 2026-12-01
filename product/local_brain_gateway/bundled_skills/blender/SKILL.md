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
