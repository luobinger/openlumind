# Apply studio-ready procedural animation sets (20 biped clips + quadruped / arachnid / drake gaits)
# scaled to the character's exact leg length, with secondary spring lag on capes/tails, optional
# posture layering, and full Blender 5.x ActionSlot + NLA multi-clip glTF/GLB export support.
#
# CLI:
#   blender -b -P apply_animations.py -- <in.blend|.glb> <out.blend|.glb>
#       [--set core|all|idle,walk,run,attack,attack_heavy]
#       [--fps 30] [--posture lean=10,crouch=0.15]
#
# Inside execute_blender_code:
#   import sys; sys.path.insert(0, r"/abs/path/to/scripts")
#   from apply_animations import apply_animation_set
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ".")
import bpy  # noqa: E402
import mathutils  # noqa: E402
from _common import action_fcurves, bind_action_to_object  # noqa: E402
from _motion_clips import (  # noqa: E402
    BIPED_ALL_CLIPS,
    BIPED_CORE_SET,
    CREATURE_DEFAULT_CLIPS,
    sample_biped_clip,
    sample_creature_clip,
)

CLIP_META = {
    "idle":         {"frames": 48, "cyclic": True,  "cape_lift": 4.0,  "cape_wave": 6.0},
    "walk":         {"frames": 32, "cyclic": True,  "cape_lift": 18.0, "cape_wave": 10.0},
    "run":          {"frames": 22, "cyclic": True,  "cape_lift": 38.0, "cape_wave": 16.0},
    "sprint":       {"frames": 18, "cyclic": True,  "cape_lift": 54.0, "cape_wave": 22.0},
    "fly":          {"frames": 28, "cyclic": True,  "cape_lift": 30.0, "cape_wave": 18.0},
    "jump":         {"frames": 30, "cyclic": False, "cape_lift": 28.0, "cape_wave": 20.0},
    "fall":         {"frames": 24, "cyclic": True,  "cape_lift": 62.0, "cape_wave": 24.0},
    "dodge_roll":   {"frames": 26, "cyclic": False, "cape_lift": 35.0, "cape_wave": 25.0},
    "block":        {"frames": 30, "cyclic": True,  "cape_lift": 6.0,  "cape_wave": 5.0},
    "parry":        {"frames": 20, "cyclic": False, "cape_lift": 22.0, "cape_wave": 18.0},
    "attack":       {"frames": 22, "cyclic": False, "cape_lift": 28.0, "cape_wave": 22.0},
    "attack_light": {"frames": 20, "cyclic": False, "cape_lift": 26.0, "cape_wave": 20.0},
    "attack_heavy": {"frames": 34, "cyclic": False, "cape_lift": 42.0, "cape_wave": 30.0},
    "attack_combo": {"frames": 46, "cyclic": False, "cape_lift": 38.0, "cape_wave": 28.0},
    "spin_slash":   {"frames": 28, "cyclic": False, "cape_lift": 58.0, "cape_wave": 32.0},
    "cast":         {"frames": 30, "cyclic": False, "cape_lift": 24.0, "cape_wave": 18.0},
    "shoot":        {"frames": 22, "cyclic": False, "cape_lift": 16.0, "cape_wave": 12.0},
    "hit":          {"frames": 18, "cyclic": False, "cape_lift": 20.0, "cape_wave": 18.0},
    "knockdown":    {"frames": 30, "cyclic": False, "cape_lift": 15.0, "cape_wave": 12.0},
    "get_up":       {"frames": 32, "cyclic": False, "cape_lift": 16.0, "cape_wave": 12.0},
    "victory":      {"frames": 40, "cyclic": False, "cape_lift": 18.0, "cape_wave": 16.0},
    "death":        {"frames": 34, "cyclic": False, "cape_lift": 8.0,  "cape_wave": 6.0},
}

# Support flexible bone-name aliases so external imported Mixamo / KayKit / Quaternius rigs
# can receive the same procedural motion clips seamlessly!
BONE_ALIASES = {
    "Hips": ["Hips", "hips", "pelvis", "root", "mixamorig:Hips"],
    "Spine": ["Spine", "spine", "spine.001", "torso", "mixamorig:Spine"],
    "Chest": ["Chest", "chest", "spine.002", "upper_chest", "mixamorig:Spine2"],
    "Neck": ["Neck", "neck", "mixamorig:Neck"],
    "Head": ["Head", "head", "mixamorig:Head"],
    "UpperArm.L": ["UpperArm.L", "upper_arm.L", "arm.L", "LeftArm", "mixamorig:LeftArm"],
    "LowerArm.L": ["LowerArm.L", "forearm.L", "lower_arm.L", "LeftForeArm", "mixamorig:LeftForeArm"],
    "Hand.L": ["Hand.L", "hand.L", "LeftHand", "mixamorig:LeftHand"],
    "UpperArm.R": ["UpperArm.R", "upper_arm.R", "arm.R", "RightArm", "mixamorig:RightArm"],
    "LowerArm.R": ["LowerArm.R", "forearm.R", "lower_arm.R", "RightForeArm", "mixamorig:RightForeArm"],
    "Hand.R": ["Hand.R", "hand.R", "RightHand", "mixamorig:RightHand"],
    "UpperLeg.L": ["UpperLeg.L", "thigh.L", "upper_leg.L", "LeftUpLeg", "mixamorig:LeftUpLeg"],
    "LowerLeg.L": ["LowerLeg.L", "shin.L", "lower_leg.L", "LeftLeg", "mixamorig:LeftLeg"],
    "Foot.L": ["Foot.L", "foot.L", "LeftFoot", "mixamorig:LeftFoot"],
    "UpperLeg.R": ["UpperLeg.R", "thigh.R", "upper_leg.R", "RightUpLeg", "mixamorig:RightUpLeg"],
    "LowerLeg.R": ["LowerLeg.R", "shin.R", "lower_leg.R", "RightLeg", "mixamorig:RightLeg"],
    "Foot.R": ["Foot.R", "foot.R", "RightFoot", "mixamorig:RightFoot"],
}


def _resolve_bone_map(arm_obj):
    have = {b.name for b in arm_obj.pose.bones}
    mapping = {b: b for b in have}
    for canonical, candidates in BONE_ALIASES.items():
        for cand in candidates:
            if cand in have:
                mapping[canonical] = cand
                break
    return mapping


def _detect_rig_kind_and_scale(arm_obj, bone_map):
    body = bpy.data.objects.get("CharacterBody")
    if body and "openlumind_kind" in body:
        kind = str(body["openlumind_kind"])
    elif "Leg4_Upper.L" in arm_obj.data.bones:
        kind = "arachnid"
    elif "WingInner.L" in arm_obj.data.bones:
        kind = "winged_drake"
    elif "FrontUpper.L" in arm_obj.data.bones:
        kind = "quadruped"
    else:
        kind = "biped"

    hips_name = bone_map.get("Hips", "Hips")
    mw = arm_obj.matrix_world
    bone_zs = [
        z
        for b in arm_obj.data.bones
        for z in ((mw @ b.head_local).z, (mw @ b.tail_local).z)
    ]
    floor_z = min(bone_zs) if bone_zs else 0.0
    base_z = min(floor_z, 0.0)
    if kind == "biped" and bone_map.get("UpperLeg.L") in arm_obj.data.bones:
        ul = arm_obj.data.bones[bone_map["UpperLeg.L"]]
        leg_scale = max((mw @ ul.head_local).z - base_z, 0.45)
    elif hips_name in arm_obj.data.bones:
        leg_scale = max((mw @ arm_obj.data.bones[hips_name].head_local).z - base_z, 0.35)
    else:
        leg_scale = 0.85
    return kind, leg_scale


def _world_delta_to_bone_local(arm_obj, bone_name, world_delta):
    """Transform a world-space displacement (dx, dy, dz) into `bone_name`'s rest local space
    so vertical Hips bounce always moves strictly along world +Z regardless of bone orientation."""
    dbone = arm_obj.data.bones.get(bone_name)
    if dbone is None:
        return mathutils.Vector(world_delta)
    arm_rot = arm_obj.matrix_world.to_3x3()
    bone_rot = dbone.matrix_local.to_3x3()
    return (arm_rot @ bone_rot).inverted() @ mathutils.Vector(world_delta)


def apply_animation_set(arm_obj=None, clip_names="core", fps=30, posture=None):
    """Generate and attach clean multi-clip actions onto `arm_obj` with NLA tracks ready for GLB export."""
    if arm_obj is None:
        arm_obj = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    if arm_obj is None:
        raise RuntimeError("No Armature found in scene; run rig_character.py first.")

    posture = posture or {}
    lean_add = float(posture.get("lean", 0.0))
    crouch_add = float(posture.get("crouch", 0.0))

    # Mute limb IK constraints during pure procedural FK clip authoring so FK bone rotations drive
    # limbs directly without static IK targets pinning hands/feet in place!
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
        for c in pb.constraints:
            if c.type == "IK":
                c.mute = True

    bone_map = _resolve_bone_map(arm_obj)
    kind, scale_m = _detect_rig_kind_and_scale(arm_obj, bone_map)

    if isinstance(clip_names, str):
        spec = clip_names.strip()
        if spec == "all":
            wanted = BIPED_ALL_CLIPS if kind == "biped" else CREATURE_DEFAULT_CLIPS[kind]
        elif spec in ("core", ""):
            wanted = BIPED_CORE_SET if kind == "biped" else CREATURE_DEFAULT_CLIPS[kind]
        else:
            wanted = [c.strip() for c in spec.split(",") if c.strip()]
    else:
        wanted = list(clip_names)

    scene = bpy.context.scene
    scene.render.fps = int(fps)
    ad = arm_obj.animation_data_create()

    # Clear existing NLA tracks matching wanted names so re-running is idempotent
    for tr in list(ad.nla_tracks):
        if tr.name in wanted:
            ad.nla_tracks.remove(tr)

    has_cape = all(b in arm_obj.pose.bones for b in ("Cape.01", "Cape.02", "Cape.03"))
    hips_actual = bone_map.get("Hips")
    built = []

    for cname in wanted:
        old_act = bpy.data.actions.get(cname)
        if old_act is not None:
            bpy.data.actions.remove(old_act)

        meta = CLIP_META.get(cname, {"frames": 28, "cyclic": False, "cape_lift": 18.0, "cape_wave": 12.0})
        total_frames = int(meta["frames"])
        act = bpy.data.actions.new(name=cname)
        act.use_fake_user = True
        bind_action_to_object(arm_obj, act)

        # Sample densely every 2 frames (+ exact start=1 and end=total_frames) for crisp snaps & smooth arcs
        sample_frames = sorted({1, total_frames, *range(1, total_frames + 1, 2)})
        for f in sample_frames:
            u = (f - 1) / max(total_frames - 1, 1)
            # Reset pose before applying frame sample
            for pb in arm_obj.pose.bones:
                pb.location = (0.0, 0.0, 0.0)
                pb.rotation_euler = (0.0, 0.0, 0.0)

            if kind == "biped":
                w_ofs, rots = sample_biped_clip(cname, u, scale_m)
                if lean_add or crouch_add:
                    w_ofs[2] -= crouch_add * 0.25 * scale_m
                    sx, sy, sz = rots.get("Spine", (0.0, 0.0, 0.0))
                    rots["Spine"] = (sx + lean_add, sy, sz)
                    for side in ("L", "R"):
                        ux, uy, uz = rots.get(f"UpperLeg.{side}", (0.0, 0.0, 0.0))
                        lx, ly, lz = rots.get(f"LowerLeg.{side}", (0.0, 0.0, 0.0))
                        rots[f"UpperLeg.{side}"] = (ux + crouch_add * 35.0, uy, uz)
                        rots[f"LowerLeg.{side}"] = (lx - crouch_add * 55.0, ly, lz)
            else:
                w_ofs, rots = sample_creature_clip(kind, cname, u, scale_m)

            # Secondary cape spring lag (phase-delayed traveling wave down Cape.01 -> Cape.02 -> Cape.03)
            if has_cape:
                tau = 2.0 * math.pi * u
                lift = meta["cape_lift"]
                wave = meta["cape_wave"]
                rots["Cape.01"] = (lift * 0.55 + wave * 0.35 * math.sin(tau - 0.4), 0.0, wave * 0.25 * math.sin(tau))
                rots["Cape.02"] = (lift * 0.35 + wave * 0.65 * math.sin(tau - 1.1), 0.0, wave * 0.40 * math.sin(tau - 0.6))
                rots["Cape.03"] = (lift * 0.20 + wave * 0.95 * math.sin(tau - 1.8), 0.0, wave * 0.55 * math.sin(tau - 1.2))

            if hips_actual and hips_actual in arm_obj.pose.bones:
                pb_hips = arm_obj.pose.bones[hips_actual]
                pb_hips.location = _world_delta_to_bone_local(arm_obj, hips_actual, w_ofs)
                pb_hips.keyframe_insert(data_path="location", frame=f)

            for logical_bone, deg_xyz in rots.items():
                real_name = bone_map.get(logical_bone, logical_bone)
                if real_name not in arm_obj.pose.bones:
                    continue
                pb = arm_obj.pose.bones[real_name]
                pb.rotation_euler = tuple(math.radians(a) for a in deg_xyz)
                pb.keyframe_insert(data_path="rotation_euler", frame=f)

        # Smooth Bézier auto-clamped tangents across all curves in Blender 5.x channelbag
        for fc in action_fcurves(arm_obj, act):
            for kp in fc.keyframe_points:
                kp.interpolation = "BEZIER"
                kp.handle_left_type = "AUTO_CLAMPED"
                kp.handle_right_type = "AUTO_CLAMPED"

        # Stash into a dedicated muted NLA track so glTF 2.0 exports every single clip by exact name!
        track = ad.nla_tracks.new()
        track.name = cname
        strip = track.strips.new(cname, 1, act)
        strip.name = cname
        if hasattr(strip, "action_slot") and getattr(ad, "action_slot", None) is not None:
            strip.action_slot = ad.action_slot
        track.mute = True
        built.append({"name": cname, "frames": [1, total_frames], "cyclic": meta["cyclic"]})

    # Leave "idle" (or first built clip) active on frame 1 so viewport & static previews look natural
    default_act = bpy.data.actions.get("idle") or (bpy.data.actions.get(built[0]["name"]) if built else None)
    if default_act is not None:
        bind_action_to_object(arm_obj, default_act)
        scene.frame_start = 1
        scene.frame_end = int(default_act.frame_range[1])
        scene.frame_set(1)

    return {
        "armature": arm_obj.name,
        "kind": kind,
        "scale_m": round(scale_m, 3),
        "fps": int(fps),
        "clips_count": len(built),
        "clips": built,
    }


if __name__ == "__main__" and os.path.basename(globals().get("__file__") or "") == "apply_animations.py":
    from _common import import_any, reset_scene, script_args  # noqa: E402

    args = script_args()
    if len(args) < 2:
        raise SystemExit(
            "usage: blender -b -P apply_animations.py -- <in.blend|.glb> <out.blend|.glb> "
            "[--set core|all|idle,walk,run,attack] [--fps 30] [--posture lean=10,crouch=0.15]"
        )
    src, out = os.path.abspath(args[0]), os.path.abspath(args[1])
    opts = {args[i][2:]: args[i + 1] for i in range(2, len(args) - 1, 2) if args[i].startswith("--")}
    fps = int(opts.get("fps", 30))
    posture = {}
    if "posture" in opts:
        for pair in opts["posture"].split(","):
            if "=" in pair:
                k, v = pair.split("=", 1)
                posture[k.strip()] = float(v)

    reset_scene()
    if src.lower().endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=src)
    else:
        import_any(src)

    info = apply_animation_set(clip_names=opts.get("set", "core"), fps=fps, posture=posture)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    if out.lower().endswith(".glb"):
        bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_animations=True, use_visible=True)
    else:
        bpy.ops.wm.save_as_mainfile(filepath=out)
    print("ANIMATIONS_APPLIED " + json.dumps(info, ensure_ascii=False))
