# Print what a model file contains, as JSON: objects, triangle counts, size in metres, materials, armatures, animations.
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
objects = import_any(os.path.abspath(args[0]))
lo, hi = world_bounds(objects)
depsgraph = bpy.context.evaluated_depsgraph_get()
tris = 0
meshes = []
for obj in objects:
    if obj.type == "MESH" and obj.visible_get():
        mesh = obj.evaluated_get(depsgraph).to_mesh()
        mesh.calc_loop_triangles()
        tris += len(mesh.loop_triangles)
        meshes.append({"name": obj.name, "triangles": len(mesh.loop_triangles), "materials": [m.name for m in obj.data.materials if m]})
        obj.evaluated_get(depsgraph).to_mesh_clear()
print("MODEL_INFO " + json.dumps({
    "file": args[0],
    "objects": len(objects),
    "triangles": tris,
    "size_m": [round(v, 3) for v in (hi - lo)],
    "meshes": meshes[:30],
    "armatures": [o.name for o in objects if o.type == "ARMATURE"],
    "animations": [{"name": a.name, "frames": [int(a.frame_range[0]), int(a.frame_range[1])]} for a in bpy.data.actions][:60],
    "images": [i.name for i in bpy.data.images][:30],
}, ensure_ascii=False))
