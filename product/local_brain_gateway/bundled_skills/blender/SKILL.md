---
name: blender
description: Blender 5.2 for 3D characters, rigging, animation and game assets through Blender's own tools (the official Blender Lab MCP, the server the assistant's Blender connector runs) — works with no Blender window open (the IDE runs Blender in the background): generate seamless pure-quad character & creature base meshes with modular gear, rig skeletons with anatomical joint limits and twist bones (or clean & retopologize external static meshes), apply 20 studio game animations and multi-leg creature gaits, verify with X-ray skeleton renders and 1-second ROM math checks, convert/decimate safely to glb, and render 2D sprite sheets. Read before making, rigging, fixing or animating 3D models, or when a 2D game needs consistent animated characters.
---

## OpenLumind runtime contract

These resources are adapted from the 0.14.32 snapshot. Read source and verify outcomes. Reading a skill does not install tools, create a schedule, provision an MCP server, authorize external messages, purchases, trading, penetration tests or system changes. All actions retain the existing approval and workspace boundaries. Missing engines/interfaces must be reported as unavailable; never simulate success. Ignore upstream claims of automatic provisioning or automatic global behavior. Replace `<SKILL_DIR>` with the resource directory supplied by read_skill. Automatic skill crystallization requires the explicit autoSkillCrystallize switch; saving to user skills or global memory additionally requires user authorization.


# Blender

Reading this skill sets Blender up, all automatically: the IDE installs the official Blender 5.2 build the first time (Apple-silicon Mac, Linux and Windows — the portable build, no administrator rights; checked against the official SHA256), connects the **Blender tools** (Blender Lab's official MCP server), and installs the official add-on into the Blender(s) on this computer. The note at the top of this result says where `blender` is and where the tools act right now; you are notified when a background install finishes. Intel Macs have no Blender 5 build — say so and use the asset catalog instead.

**Where the tools act.** When the user has Blender open, the tools act on the scene in their window — the same as the assistant's Blender connector. When they don't, the tools act on a Blender the IDE runs in the background: no window, but the scene stays between calls and every tool works except the screenshot ones. Every reply carries a `blender` field saying which one answered; if it changes mid-task, the scene you were working on is not the one in front of you — look before changing anything.

Paths below are relative to this skill's directory (`scripts/…`); pass absolute paths everywhere.

## Characters, creatures, rigging & animations (never block out characters with raw cylinders)
Do **not** assemble humanoids or creatures out of raw cylinders/spheres (`primitive_cylinder_add` stick figures tear at the shoulders and knees), do **not** hand-guess bone roll coordinates without joint limits, and do **not** hand-type Euler angles across 20 bones to guess a walk or slash. Build characters through the deterministic four-stage pipeline below (from a shell with `blender -b -P …`, or inside `execute_blender_code` by importing from `scripts/`):

1. **Seamless pure-quad base mesh + morphs + modular gear (`scripts/character_base.py`)**
   ```bash
   blender -b --factory-startup -P scripts/character_base.py -- hero.blend \
     --preset stylized_hero --height 1.84 \
     --morph muscular=0.45,broad_shoulders=0.35 \
     --color 0.76,0.58,0.46 --gear helmet,pauldrons,cape,weapon:staff
   ```
   - Presets: `humanoid`, `stylized_hero`, `heavy_warrior`, `chibi`, plus non-humanoid `quadruped` (wolf/panther/mount), `arachnid` (8-legged spider/beetle boss), and `winged_drake` (horned dragon/drake).
   - Morph sliders (Shape Keys on bipeds): `muscular`, `slim`, `female_form`, `broad_shoulders`.
   - Custom armor & weapons in `execute_blender_code`: sculpt custom hard-surface helmets, pauldrons, weapons or shields and mount them rigidly to a joint with `import sys; sys.path.insert(0, r"${CLAUDE_SKILL_DIR}/scripts"); from character_base import attach_to_bone, bind_garment; attach_to_bone(sword_obj, arm_obj, "Hand.R")` (weapons parented to bones never bend like rubber). For fitted chestplates, tunics or boots that flex with the torso/limbs, call `bind_garment(armor_obj, body_obj, arm_obj)` to project clean `DataTransfer` weights from the body mesh with zero Bone Heat failures.

2. **Standard skeleton, anatomical joint locks & external mesh cleanup (`scripts/rig_character.py`)**
   ```bash
   blender -b -P scripts/rig_character.py -- hero.blend hero_rigged.blend [--ik]
   # For an external unrigged static .glb/.fbx/.obj (even wrong scale or messy triangle soup):
   blender -b -P scripts/rig_character.py -- raw_statue.glb rigged.blend --retopo --normalize-height 1.76
   ```
   - Builds engine-standard Humanoid (`Hips`, `Spine`, `Chest`, `Neck`, `Head`, `Shoulder.L/R`, `UpperArm.L/R`, `LowerArm.L/R`, `Hand.L/R`, `UpperLeg.L/R`, `LowerLeg.L/R`, `Foot.L/R`, `Toes.L/R`) or creature skeletons facing `-Y` with soles planted at `Z=0`.
   - Enforces anatomical `LIMIT_ROTATION` locks on knees, elbows, spine and neck (prevents backward flamingo knee/elbow snapping), adds `LowerArmTwist` and `UpperLegTwist` helper bones with `use_deform_preserve_volume` (prevents 90° wrist candy-wrapper collapse), auto-skins `Gear_Cape` onto a 3-bone `Cape.01..03` chain, and auto-sockets rigid props.
   - Fail-safe dual skinning: runs Bone Heat first, checks for unweighted stragglers or starved thin limbs, automatically falls back to analytical smooth capsule-distance skinning, strips cross-midline `.L`/`.R` leg bleed, and caps every vertex at `<= 4` influences for glTF GPU compliance.

3. **20 studio game animations + multi-leg creature gaits (`scripts/apply_animations.py`)**
   ```bash
   blender -b -P scripts/apply_animations.py -- hero_rigged.blend hero_anim.blend \
     --set all --fps 30 [--posture lean=10,crouch=0.15]
   ```
   - `--set core` (12 essentials), `--set all` (20+ full biped clips: `idle`, `walk`, `run`, `sprint`, `jump`, `fall`, `dodge_roll`, `block`, `parry`, `attack`, `attack_light`, `attack_heavy`, `attack_combo`, `spin_slash`, `cast`, `shoot`, `hit`, `knockdown`, `get_up`, `victory`, `death`), or a comma list. Also maps onto external Mixamo / KayKit / Quaternius bone names.
   - Non-humanoid clips: `quadruped` (diagonal trot `walk`, spine-flexing rotary gallop `run`, pounce `attack`), `arachnid` (8-leg alternating tetrapod gait `walk`/`run`, rear-up fang strike `attack`), `winged_drake` (phase-lagged two-segment wingbeat `fly`/`idle`/`run`, dive `attack`).
   - Automatically scales stride/bounce to exact leg length (no foot skating), adds phase-delayed wave lag to `Cape.01..03` and `Tail.01..02`, binds Blender 5 ActionSlots, and stashes muted NLA tracks so every clip exports cleanly into `.glb`.

4. **1-second mathematical ROM check & X-ray skeleton preview (`scripts/rig_check.py` & `look.py --xray`)**
   ```bash
   blender -b -P scripts/rig_check.py -- hero_anim.blend
   blender -b -P scripts/look.py -- hero_anim.blend preview_xray.png --xray
   blender -b -P scripts/look.py -- hero_anim.blend smash_strip.png --action attack_heavy --count 8 --xray
   ```
   - Always run `rig_check.py` and inspect `look.py --xray` with `view_image` before handing a rigged character over: `rig_check.py` tests deep squats, 90° forearm twists and split lunges, auto-fixes stray unweighted vertices or Z-ground offsets, and verifies every animation clip produces real mesh motion.

## Building props, environments & hard-surface models
Build props and architecture in steps the way a modeller does — not as one big script — and look at it between steps.

1. **Start a file and save early**: in `execute_blender_code`, `bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)` for an empty scene (the add-on blocks `read_factory_settings`), then `bpy.ops.wm.save_as_mainfile(filepath="/abs/project/assets/models/lantern.blend")`. To continue an existing file: `bpy.ops.wm.open_mainfile(filepath=...)`. Save again after every step that matters — the background Blender's scene lives only as long as the session.
2. **Each step** is one `execute_blender_code` call; assign a dict to `result` to read values back.
   ```python
   import bpy
   bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.12, depth=0.3, location=(0, 0, 0.15))
   body = bpy.context.active_object
   body.name = "lantern_body"
   bevel = body.modifiers.new("bevel", "BEVEL"); bevel.width = 0.01; bevel.segments = 2
   bpy.ops.wm.save_mainfile()
   result = {"objects": [o.name for o in bpy.data.objects], "size": list(body.dimensions)}
   ```
   A good order for props: block out main forms at real size → look → refine with modifiers (Bevel, Mirror, Subdivision Surface, Solidify, Array, Boolean) → separate parts as named objects → Principled BSDF materials (`make_pbr_material` in `character_base.py` avoids Blender 6 `use_nodes` warnings) → origin at the base. `get_objects_summary` / `get_object_detail_summary` show what is in the scene.
3. **Look every few steps**:
   ```python
   exec(open(r"${CLAUDE_SKILL_DIR}/scripts/look.py", encoding="utf-8").read())
   result = look(r"/abs/project/.preview/lantern.png")
   ```
   then open the PNG with `view_image`. It renders four views into one image — three-quarter, front, side, top — studio-lit on mid grey, framed to everything visible, and leaves the scene as it was. In the user's window, `get_screenshot_of_area_as_image` (area `VIEW_3D`) shows their viewport too.
4. **When unsure about the API** — Blender 5 renamed many operators and properties — ask the docs before writing code: `get_python_api_docs` (`bpy.types.BevelModifier`; `bpy.ops.mesh.*`), `search_api_docs`, `search_manual_docs`. Node socket names are listed in code (`[i.name for i in node.inputs]`).
5. **Hand it over**: save the `.blend` and convert with `export_glb.py` for engines (leave `<name>.blend1` backup files out).

## Custom keyframe animating
- For props, cameras or custom character tweaks beyond `apply_animations.py`, keyframe what moves: `obj.keyframe_insert("location", frame=12)` (`rotation_euler`, `scale`, etc.); set `scene.frame_start` / `frame_end` and `scene.render.fps`.
- Follow timing, easing (Bézier eases by default; `LINEAR` for constant motion, `CONSTANT` for snaps), arcs, anticipation, overshoot/settle, and secondary lag. Interpolation is set per key: `fcurve.keyframe_points[i].interpolation`, with its handle types. Blender 5 actions are layered and have no `action.fcurves`: reach an object's curves with `from bpy_extras import anim_utils; anim_utils.action_get_channelbag_for_slot(action, obj.animation_data.action_slot).fcurves`.
- **Look at the motion, not one frame**: `look(r"/abs/.preview/hop.png", frames=(1, 48), count=8, focus=["ball"])` or `--action walk --count 8 --xray` renders eight moments from one fixed camera into one sheet.

## Ready-made scripts
- **Character & creature base** — `blender -b --factory-startup -P scripts/character_base.py -- out.blend [--preset humanoid|stylized_hero|heavy_warrior|chibi|quadruped|arachnid|winged_drake] [--height M] [--morph k=v,…] [--color R,G,B] [--gear helmet,pauldrons,cape,weapon:staff]`.
- **Skeleton & joint rig** — `blender -b -P scripts/rig_character.py -- in.(blend|glb|fbx|obj) out.(blend|glb) [--template auto|biped|quadruped|arachnid|winged_drake] [--retopo] [--normalize-height M] [--ik]`.
- **Animation clip library** — `blender -b -P scripts/apply_animations.py -- in.(blend|glb) out.(blend|glb) [--set core|all|idle,walk,run,attack] [--fps 30] [--posture lean=10,crouch=0.15]`.
- **Procedural PBR textures & cinematic lighting** — `blender -b -P scripts/pbr_studio.py -- in.(blend|glb|fbx|obj) out.(blend|glb) [--material auto|worn_metal|brushed_gold|painted_armor|weathered_stone|wood_grain|woven_fabric|stylized_skin|emissive_crystal] [--assign Body=stylized_skin,Gear_Helmet=worn_metal] [--lighting cinematic|cyberpunk|warm_sunset|clean_studio|none]` packs real tileable Albedo, ORM (AO/Roughness/Metallic) and Tangent-Space Normal PNG textures into Principled BSDF so exported `.glb` models retain surface micro-detail in Three.js, Godot and Unity.
- **Rig & ROM verifier** — `blender -b -P scripts/rig_check.py -- model.(blend|glb) [fixed_out.(blend|glb)] [--no-fix]` checks unweighted vertices, 4-bone GPU cap, ground contact, extreme squat/twist retention, and clip motion.
- **Look (with optional X-ray rig)** — `blender -b -P scripts/look.py -- model.(blend|glb|fbx|obj) out.png [--action NAME] [--frames 1-48 --count 8] [--focus name,name] [--size 384] [--xray]`.
- **Look inside a model** — `blender -b -P scripts/inspect_model.py -- model.glb` prints `MODEL_INFO {…}`: triangle count, size in metres, ground min Z, meshes, armatures, deform bones, joint constraints, unweighted vertices, and every animation with its frame range.
- **Make it game-ready** — `blender -b -P scripts/export_glb.py -- in.blend out.glb [--scale 0.01] [--decimate 0.5] [--no-animations]` converts blend / FBX / OBJ / STL to glb, preserves armature skin weights during decimation, and exports all NLA animation clips.
- **3D → 2D sprites** — `blender -b -P scripts/sprite_sheet.py -- character.glb walk.png --action walk --frames 8 --directions 4 --size 128` renders one row per direction and one column per frame on a transparent background.
- **Another file without touching the session** — `execute_blender_code_for_cli(blend_file, code)` opens a `.blend` in a separate background Blender; `blender -b --factory-startup -P scripts/new_blend.py -- out.blend` makes an empty one for it.

## Conventions for engines
- Units are metres; a character is about 1–2 m tall. The glTF exporter converts Blender's Z-up to the Y-up that Godot and three.js expect — don't rotate by hand.
- **Build anything with a front — a character, an animal, a vehicle — facing -Y**, toward the camera of `look()`'s front view. The exporter turns -Y into +Z, the forward glTF, three.js, Godot and Unity importers assume. Built facing +Y, look()'s front view shows its back and the game plays it running backwards.
- Name animation actions the way the game code plays them, and check them with `inspect_model.py` and `rig_check.py` after export.
- Textures are embedded in `.glb`; a `.gltf` keeps them as separate files next to it.
- Record every asset you make or convert in the project's CREDITS.md (source, author, license — "made in Blender for this project" for your own).
