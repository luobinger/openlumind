# Render a preview PNG of any model: framed to its bounds, studio-lit, transparent background.
#   blender -b -P render_preview.py -- <model> <out.png> [--size 1024] [--yaw 35] [--pitch 20] [--action walk --frame 10]
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _common import aim_camera, import_any, pick_engine, reset_scene, script_args, studio_lights, world_bounds  # noqa: E402

args = script_args()
if len(args) < 2:
    raise SystemExit("usage: blender -b -P render_preview.py -- <model> <out.png> [--size N] [--yaw DEG] [--pitch DEG] [--action NAME --frame N]")
src, out = os.path.abspath(args[0]), os.path.abspath(args[1])
opts = {args[i][2:]: args[i + 1] for i in range(2, len(args) - 1, 2) if args[i].startswith("--")}
reset_scene()
objects = import_any(src)
scene = bpy.context.scene
if "action" in opts:
    action = bpy.data.actions.get(opts["action"])
    if action is None:
        raise SystemExit(f"no action named {opts['action']}; have: {[a.name for a in bpy.data.actions]}")
    for obj in objects:
        if obj.type == "ARMATURE":
            obj.animation_data_create().action = action
    scene.frame_set(int(opts.get("frame", action.frame_range[0])))
lo, hi = world_bounds(objects)
center, radius = (lo + hi) / 2, max((hi - lo).length / 2, 0.01)
studio_lights(center, radius)
aim_camera(center, radius, float(opts.get("yaw", 35)), float(opts.get("pitch", 20)))
engine = pick_engine(scene)
size = int(opts.get("size", 1024))
scene.render.resolution_x = scene.render.resolution_y = size
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
if engine == "CYCLES":
    scene.cycles.samples = 32
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print(f"PREVIEW_WRITTEN {out} engine={engine} size={size}")
