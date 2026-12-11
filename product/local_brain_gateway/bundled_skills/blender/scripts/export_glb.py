# Convert a model to a game-ready .glb: optional scale, armature-safe decimation (preserves
# vertex-group skin weights and Armature modifiers without freezing posed meshes), and animations.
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
if src.lower().endswith(".blend"):
    bpy.ops.wm.open_mainfile(filepath=src)
    objects = list(bpy.context.scene.objects)
else:
    objects = import_any(src)

scale, ratio = opt("--scale", 1.0), opt("--decimate", 1.0)
before = after = 0
has_shape_keys = False

for obj in objects:
    if scale != 1.0 and obj.parent is None:
        obj.scale = [s * scale for s in obj.scale]
    if obj.type == "MESH" and obj.visible_get():
        before += len(obj.data.polygons)
        if ratio < 1.0:
            if bpy.context.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
            if obj.data.users > 1:
                obj.data = obj.data.copy()
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            # Blender blocks modifier_apply on meshes with shape keys: bake current mixed shape first when decimating
            if obj.data.shape_keys is not None:
                bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
            # Detach Armature modifiers before Decimate so collapse happens in clean Rest Pose
            # while interpolating all bone vertex_groups, then re-attach Armature cleanly!
            saved_arms = []
            for m in list(obj.modifiers):
                if m.type == "ARMATURE":
                    saved_arms.append((m.name, m.object, m.use_deform_preserve_volume, m.use_vertex_groups))
                    obj.modifiers.remove(m)
            mod = obj.modifiers.new("decimate", "DECIMATE")
            mod.ratio = ratio
            bpy.ops.object.modifier_apply(modifier=mod.name)
            for mname, arm_target, pres_vol, use_vg in saved_arms:
                am = obj.modifiers.new(mname, "ARMATURE")
                am.object = arm_target
                am.use_deform_preserve_volume = pres_vol
                am.use_vertex_groups = use_vg
        elif obj.data.shape_keys is not None:
            has_shape_keys = True
        after += len(obj.data.polygons)

# export_apply=True prevents morph target (shape key) export in Blender's glTF exporter, so keep
# export_apply=False when shape keys remain intact (modifiers on character_base meshes are already applied).
os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
# use_visible：只导出看得见的物体——glTF 导入时带进来的隐藏骨骼形状（Icosphere）不导出去，不然游戏里会多一个 2 米的球。
bpy.ops.export_scene.gltf(
    filepath=out,
    export_format="GLB",
    export_animations="--no-animations" not in flags,
    export_apply=not has_shape_keys,
    use_visible=True,
)
print(f"GLB_WRITTEN {out} faces {before} -> {after}")
