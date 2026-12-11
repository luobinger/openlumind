# Print what a model file contains, as JSON: objects, triangle counts, size in metres, materials,
# armatures, bone/constraint counts, unweighted vertex health, ground contact Z, and animations.
#   blender -b -P inspect_model.py -- <model.glb|.gltf|.fbx|.obj|.blend>
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _common import import_any, reset_scene, script_args, world_bounds  # noqa: E402

args = script_args()
if not args:
    raise SystemExit("usage: blender -b -P inspect_model.py -- <model file>")
reset_scene()
src_path = os.path.abspath(args[0])
if src_path.lower().endswith(".blend"):
    bpy.ops.wm.open_mainfile(filepath=src_path)
    objects = list(bpy.context.scene.objects)
else:
    objects = import_any(src_path)
lo, hi = world_bounds(objects)
depsgraph = bpy.context.evaluated_depsgraph_get()
tris = 0
meshes = []
arms = [o for o in objects if o.type == "ARMATURE"]
deform_names = {b.name for a in arms for b in a.data.bones if b.use_deform}
unweighted_total = 0

for obj in objects:
    if obj.type == "MESH" and obj.visible_get():
        mesh = obj.evaluated_get(depsgraph).to_mesh()
        mesh.calc_loop_triangles()
        tris += len(mesh.loop_triangles)
        meshes.append({
            "name": obj.name,
            "triangles": len(mesh.loop_triangles),
            "materials": [m.name for m in obj.data.materials if m],
        })
        obj.evaluated_get(depsgraph).to_mesh_clear()
        if deform_names and any(m.type == "ARMATURE" for m in obj.modifiers):
            dvgs = {vg.index for vg in obj.vertex_groups if vg.name in deform_names}
            for v in obj.data.vertices:
                if sum(g.weight for g in v.groups if g.group in dvgs) < 1e-4:
                    unweighted_total += 1

print("MODEL_INFO " + json.dumps({
    "file": args[0],
    "objects": len(objects),
    "triangles": tris,
    "size_m": [round(v, 3) for v in (hi - lo)],
    "ground_min_z": round(float(lo.z), 4),
    "meshes": meshes[:30],
    "armatures": [o.name for o in arms],
    "bones": sum(len(a.data.bones) for a in arms),
    "deform_bones": len(deform_names),
    "joint_constraints": sum(len(pb.constraints) for a in arms for pb in a.pose.bones),
    "unweighted_vertices": unweighted_total,
    "animations": [{"name": a.name, "frames": [int(a.frame_range[0]), int(a.frame_range[1])]} for a in bpy.data.actions][:60],
    "images": [i.name for i in bpy.data.images][:30],
}, ensure_ascii=False))
