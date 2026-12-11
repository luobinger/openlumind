# Create an empty .blend (metric units, no default cube / camera / light) to build a model in, step by step.
#   blender -b --factory-startup -P new_blend.py -- <out.blend>
# The Blender tools' execute_blender_code_for_cli opens an existing .blend; it cannot start from nothing (10-21: on a missing
# path Blender prints "Cannot read file" and quits before running any code). Refuses to overwrite a file that already exists.
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _common import reset_scene, script_args  # noqa: E402

args = script_args()
if len(args) != 1:
    raise SystemExit("usage: blender -b --factory-startup -P new_blend.py -- <out.blend>")
out = os.path.abspath(args[0])
if not out.lower().endswith(".blend"):
    raise SystemExit(f"not a .blend path: {out}")
if os.path.exists(out):
    raise SystemExit(f"already exists, not overwriting: {out}")
os.makedirs(os.path.dirname(out), exist_ok=True)
reset_scene()
units = bpy.context.scene.unit_settings
units.system = "METRIC"
units.scale_length = 1.0
bpy.ops.wm.save_as_mainfile(filepath=out)
print(f"NEW_BLEND {out}")
