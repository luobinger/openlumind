# Shared helpers for the OpenLumind blender skill scripts (run inside `blender -b -P <script> -- <args>`).
import os
import sys

import bpy
import mathutils


def script_args():
    """Arguments after the `--` separator."""
    argv = sys.argv
    return argv[argv.index("--") + 1:] if "--" in argv else []


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_any(path):
    """Import a glb/gltf/fbx/obj/stl/blend file into the current scene; returns the new objects."""
    before = set(bpy.data.objects)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (src, dst):
            dst.objects = list(src.objects)
        for obj in dst.objects:
            if obj is not None:
                bpy.context.scene.collection.objects.link(obj)
    else:
        raise SystemExit(f"unsupported file type: {ext}")
    return [o for o in bpy.data.objects if o not in before]


def world_bounds(objects):
    """Axis-aligned bounds of all mesh geometry (evaluated, so armature poses count)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo = mathutils.Vector((float("inf"),) * 3)
    hi = mathutils.Vector((float("-inf"),) * 3)
    found = False
    for obj in objects:
        # 只算看得见的网格：glTF 导入时会带一个隐藏的 Icosphere 当骨骼显示形状（Kenney 角色里实测 2 米大），算进去的话
        # 镜头按 2 米构图，0.6 米的角色在预览图里只剩中间一小块。
        if obj.type != "MESH" or not obj.visible_get():
            continue
        ev = obj.evaluated_get(depsgraph)
        for corner in ev.bound_box:
            p = ev.matrix_world @ mathutils.Vector(corner)
            lo = mathutils.Vector(map(min, lo, p))
            hi = mathutils.Vector(map(max, hi, p))
            found = True
    if not found:
        lo, hi = mathutils.Vector((-1, -1, -1)), mathutils.Vector((1, 1, 1))
    return lo, hi


def pick_engine(scene, preferred=("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "BLENDER_WORKBENCH", "CYCLES")):
    """The engine ids changed across Blender versions; take the first one this build has."""
    available = {item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    for engine in preferred:
        if engine in available:
            scene.render.engine = engine
            return engine
    return scene.render.engine


def studio_lights(center, radius):
    """Key, fill and rim lights around `center`, sized to the subject."""
    specs = [((1.2, -1.6, 1.4), 900.0), ((-1.6, -0.8, 0.8), 300.0), ((0.0, 1.8, 1.6), 500.0)]
    for i, (direction, power) in enumerate(specs):
        data = bpy.data.lights.new(f"light_{i}", type="AREA")
        data.energy = power * max(radius, 0.5) ** 2
        data.size = max(radius, 0.5) * 2
        obj = bpy.data.objects.new(f"light_{i}", data)
        obj.location = center + mathutils.Vector(direction) * radius * 3
        obj.rotation_euler = (center - obj.location).to_track_quat("-Z", "Y").to_euler()
        bpy.context.scene.collection.objects.link(obj)


def aim_camera(center, radius, yaw_deg=35.0, pitch_deg=20.0, ortho=False):
    cam_data = bpy.data.cameras.new("camera")
    cam = bpy.data.objects.new("camera", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    import math
    yaw, pitch = math.radians(yaw_deg), math.radians(pitch_deg)
    direction = mathutils.Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    if ortho:
        cam_data.type = "ORTHO"
        cam_data.ortho_scale = radius * 2.2
        cam.location = center + direction * radius * 6
    else:
        cam_data.lens = 50
        cam.location = center + direction * radius * 3.2
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_data.clip_end = radius * 50
    bpy.context.scene.camera = cam
    return cam


def bind_action_to_object(obj, action):
    """Assign `action` to `obj` and bind its Blender 5.x ActionSlot so keyframes actually evaluate."""
    ad = obj.animation_data_create()
    ad.action = action
    if hasattr(ad, "action_slot") and getattr(action, "slots", None) is not None:
        suitable = list(getattr(ad, "action_suitable_slots", []))
        if suitable:
            ad.action_slot = suitable[0]
        elif len(action.slots) > 0:
            ad.action_slot = action.slots[0]
        else:
            ad.action_slot = action.slots.new(id_type="OBJECT", name=obj.name)
    return ad


def action_fcurves(obj, action):
    """Return the fcurves collection for `action` on `obj` across Blender 4.x and Blender 5.x."""
    if hasattr(action, "fcurves"):
        return action.fcurves
    from bpy_extras import anim_utils
    ad = bind_action_to_object(obj, action)
    bag = anim_utils.action_ensure_channelbag_for_slot(action, ad.action_slot)
    return bag.fcurves
