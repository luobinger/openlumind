# Render an animated 3D model into a 2D sprite sheet (one row per direction, one column per frame), transparent PNG.
# The reliable way to get many consistent animation frames for a 2D game: every frame is the same model.
#   blender -b -P sprite_sheet.py -- <model> <out.png> --action walk [--frames 8] [--directions 1|4|8] [--size 128] [--pitch 30]
import math
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
import numpy as np  # noqa: E402  (bundled with Blender)
from _common import aim_camera, bind_action_to_object, import_any, pick_engine, reset_scene, script_args, studio_lights, world_bounds  # noqa: E402

args = script_args()
if len(args) < 2 or "--action" not in args:
    raise SystemExit("usage: blender -b -P sprite_sheet.py -- <model> <out.png> --action NAME [--frames N] [--directions 1|4|8] [--size PX] [--pitch DEG]")
src, out = os.path.abspath(args[0]), os.path.abspath(args[1])
opts = {args[i][2:]: args[i + 1] for i in range(2, len(args) - 1, 2) if args[i].startswith("--")}
frames, dirs, size, pitch = int(opts.get("frames", 8)), int(opts.get("directions", 1)), int(opts.get("size", 128)), float(opts.get("pitch", 30))
reset_scene()
objects = import_any(src)
action = bpy.data.actions.get(opts["action"])
if action is None:
    raise SystemExit(f"no action named {opts['action']}; have: {[a.name for a in bpy.data.actions]}")
rigs = [o for o in objects if o.type == "ARMATURE"]
for rig in rigs:
    ad = bind_action_to_object(rig, action)
    for tr in ad.nla_tracks:
        tr.mute = True
scene = bpy.context.scene
start, end = int(action.frame_range[0]), int(action.frame_range[1])
# Frame the camera on the bounds of the whole animation, so nothing leaves the cell mid-motion.
lo, hi = None, None
for f in range(start, end + 1, max(1, (end - start) // 8 or 1)):
    scene.frame_set(f)
    a, b = world_bounds(objects)
    lo = a if lo is None else type(a)(map(min, lo, a))
    hi = b if hi is None else type(b)(map(max, hi, b))
center, radius = (lo + hi) / 2, max((hi - lo).length / 2, 0.01)
studio_lights(center, radius)
pick_engine(scene)
scene.render.resolution_x = scene.render.resolution_y = size
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
sheet = np.zeros((dirs * size, frames * size, 4), dtype=np.float32)
# Frames go to a temp file in the system temp dir, not beside `out` (see look.py: the IDE reports a file that appears and
# vanishes inside one command as changed, and a killed render leaves it in the project).
fd, tmp = tempfile.mkstemp(prefix="_sprite_frame_", suffix=".png")
os.close(fd)
for d in range(dirs):
    if scene.camera:
        bpy.data.objects.remove(scene.camera, do_unlink=True)
    aim_camera(center, radius, yaw_deg=360.0 * d / dirs, pitch_deg=pitch, ortho=True)
    for i in range(frames):
        scene.frame_set(start + round((end - start) * i / frames))
        scene.render.filepath = tmp
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(tmp, check_existing=False)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)
        bpy.data.images.remove(img)
        # Blender's pixel rows run bottom-up; the sheet's first row (direction 0) is at the top.
        sheet[(dirs - 1 - d) * size:(dirs - d) * size, i * size:(i + 1) * size] = px
if os.path.exists(tmp):
    os.remove(tmp)
result = bpy.data.images.new("sheet", width=frames * size, height=dirs * size, alpha=True)
result.pixels[:] = sheet.ravel()
result.filepath_raw = out
result.file_format = "PNG"
result.save()
print(f"SHEET_WRITTEN {out} frames={frames} directions={dirs} cell={size}x{size}")
