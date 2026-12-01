# Convert a model to a game-ready .glb: optional scale, decimation (for heavy generated meshes) and applied transforms.
#   blender -b -P export_glb.py -- <model> <out.glb> [--scale 1.0] [--decimate 0.5] [--no-animations]
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _common import import_any, reset_scene, script_args  # noqa: E402

args = script_args()
if len(args) < 2:
    raise SystemExit("usage: blender -b -P export_glb.py -- <model> <out.glb> [--scale S] [--decimate RATIO] [--no-animations]")
src, out = os.path.abspath(args[0]), os.path.abspath(args[1])
flags = args[2:]
opt = lambda name, default: float(flags[flags.index(name) + 1]) if name in flags else default  # noqa: E731
reset_scene()
objects = import_any(src)
scale, ratio = opt("--scale", 1.0), opt("--decimate", 1.0)
before = after = 0
for obj in objects:
    if scale != 1.0 and obj.parent is None:
        obj.scale = [s * scale for s in obj.scale]
    if obj.type == "MESH" and obj.visible_get():
        before += len(obj.data.polygons)
        if ratio < 1.0:
            mod = obj.modifiers.new("decimate", "DECIMATE")
            mod.ratio = ratio
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.modifier_apply(modifier=mod.name)
        after += len(obj.data.polygons)
# use_visible：只导出看得见的物体——glTF 导入时带进来的隐藏骨骼形状（Icosphere）不导出去，不然游戏里会多一个 2 米的球。
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_animations="--no-animations" not in flags, export_apply=True, use_visible=True)
print(f"GLB_WRITTEN {out} faces {before} -> {after}")
