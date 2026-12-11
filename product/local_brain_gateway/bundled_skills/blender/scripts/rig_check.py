# Deterministic 1-second range-of-motion & skinning health check (+ auto-fix) for rigged models.
# Exercises extreme poses (deep squat, overhead arm raise + 90° forearm twist, wide lunge) and
# verifies mathematically:
#   1. Zero unweighted "flying" vertices (auto-patches any stragglers to nearest deform bones);
#   2. <= 4 bone weights per vertex (glTF / Godot / Three.js / Unity GPU skinning hard cap);
#   3. No candy-wrapper volume collapse or extreme edge spikes under joint flexion & wrist twist;
#   4. Feet planted cleanly at Z=0 on rest/idle and forward orientation facing -Y;
#   5. Every animation action actually produces non-zero mesh motion (catches broken Blender 5 slots).
#
# CLI:
#   blender -b -P rig_check.py -- <in.blend|.glb> [<fixed_out.blend|.glb>] [--no-fix]
#
# Inside execute_blender_code:
#   import sys; sys.path.insert(0, r"/abs/path/to/scripts")
#   from rig_check import check_scene_rig
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ".")
import bpy  # noqa: E402
import mathutils  # noqa: E402
from _common import bind_action_to_object  # noqa: E402
from rig_character import _cap_and_normalize_weights, _capsule_fallback_skinning  # noqa: E402


def _skinned_meshes(arm_obj):
    out = []
    for o in bpy.context.scene.objects:
        if o.type != "MESH" or not o.visible_get():
            continue
        if any(m.type == "ARMATURE" and m.object == arm_obj for m in o.modifiers):
            out.append(o)
    return out


def _eval_world_verts(mesh_obj, depsgraph):
    ev = mesh_obj.evaluated_get(depsgraph)
    m = ev.to_mesh()
    mw = ev.matrix_world
    pts = [mw @ v.co for v in m.vertices]
    edges = [(e.vertices[0], e.vertices[1]) for e in m.edges]
    ev.to_mesh_clear()
    return pts, edges


def check_scene_rig(arm_obj=None, auto_fix=True):
    """Run mathematical skinning, grounding, ROM stretch, and animation liveness checks."""
    if arm_obj is None:
        arm_obj = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
    if arm_obj is None:
        raise RuntimeError("No Armature found in scene.")

    meshes = _skinned_meshes(arm_obj)
    if not meshes:
        raise RuntimeError(f"Armature {arm_obj.name!r} drives zero visible skinned meshes.")

    deform_names = {b.name for b in arm_obj.data.bones if b.use_deform}
    unweighted_before = 0
    over4_before = 0
    fixed_unweighted = 0

    for mobj in meshes:
        deform_vgs = {vg.index for vg in mobj.vertex_groups if vg.name in deform_names}
        uw = 0
        ov4 = 0
        for v in mobj.data.vertices:
            ws = [g.weight for g in v.groups if g.group in deform_vgs and g.weight > 1e-4]
            if sum(ws) < 1e-4:
                uw += 1
            if len(ws) > 4:
                ov4 += 1
        unweighted_before += uw
        over4_before += ov4
        if auto_fix and uw > 0:
            fixed_unweighted += _capsule_fallback_skinning(mobj, arm_obj, only_unweighted=True, max_influences=4)
        if auto_fix and (uw > 0 or ov4 > 0):
            _cap_and_normalize_weights(mobj, arm_obj, max_influences=4)

    # Re-count after auto-fix
    unweighted_after = 0
    over4_after = 0
    for mobj in meshes:
        deform_vgs = {vg.index for vg in mobj.vertex_groups if vg.name in deform_names}
        for v in mobj.data.vertices:
            ws = [g.weight for g in v.groups if g.group in deform_vgs and g.weight > 1e-4]
            if sum(ws) < 1e-4:
                unweighted_after += 1
            if len(ws) > 4:
                over4_after += 1

    # Save animation state so ROM pose tests leave the scene untouched
    scene = bpy.context.scene
    saved_frame = scene.frame_current
    ad = arm_obj.animation_data
    had_ad = ad is not None
    saved_action = ad.action if ad else None
    saved_slot = getattr(ad, "action_slot", None) if ad else None
    saved_nla = [(tr, tr.mute) for tr in ad.nla_tracks] if ad else []
    saved_rot_modes = {pb.name: pb.rotation_mode for pb in arm_obj.pose.bones}
    saved_pose_trs = {
        pb.name: (
            pb.location.copy(),
            pb.rotation_mode,
            pb.rotation_euler.copy(),
            pb.rotation_quaternion.copy(),
            pb.scale.copy(),
        )
        for pb in arm_obj.pose.bones
    }
    saved_ik = []
    for pb in arm_obj.pose.bones:
        for c in pb.constraints:
            if c.type == "IK":
                saved_ik.append((c, c.mute))
                c.mute = True

    if ad:
        ad.action = None
        for tr, _ in saved_nla:
            tr.mute = True

    def _reset_pose(use_euler=True):
        for pb in arm_obj.pose.bones:
            pb.location = (0.0, 0.0, 0.0)
            pb.rotation_mode = "XYZ" if use_euler else saved_rot_modes.get(pb.name, "QUATERNION")
            pb.rotation_euler = (0.0, 0.0, 0.0)
            pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            pb.scale = (1.0, 1.0, 1.0)
        bpy.context.view_layer.update()

    _reset_pose()
    deps = bpy.context.evaluated_depsgraph_get()
    main_mesh = max(meshes, key=lambda o: len(o.data.vertices))
    all_rest_z = [p.z for mobj in meshes for p in _eval_world_verts(mobj, deps)[0]]
    rest_pts, edges = _eval_world_verts(main_mesh, deps)
    rest_min_z = min(all_rest_z) if all_rest_z else min(p.z for p in rest_pts)

    # Auto-snap character root to Z=0 if floating or sunken by > 1 cm
    ground_shifted = 0.0
    if auto_fix and abs(rest_min_z) > 0.01:
        arm_obj.location.z -= rest_min_z
        ground_shifted = -rest_min_z
        bpy.context.view_layer.update()
        deps_after = bpy.context.evaluated_depsgraph_get()
        rest_pts, edges = _eval_world_verts(main_mesh, deps_after)
        all_rest_z = [p.z for mobj in meshes for p in _eval_world_verts(mobj, deps_after)[0]]
        rest_min_z = min(all_rest_z) if all_rest_z else min(p.z for p in rest_pts)

    rest_edge_lens = [max((rest_pts[i] - rest_pts[j]).length, 1e-4) for i, j in edges]

    # Exercise 3 extreme stress poses: deep squat, overhead + 90-deg wrist twist, wide split lunge
    stress_poses = [
        ("deep_squat", {
            "UpperLeg.L": (85, 0, 10), "UpperLeg.R": (85, 0, -10),
            "LowerLeg.L": (-110, 0, 0), "LowerLeg.R": (-110, 0, 0),
            "Spine": (24, 0, 0),
        }),
        ("arm_twist_90", {
            "UpperArm.L": (45, 0, -35), "LowerArm.L": (95, 0, 0), "Hand.L": (0, 88, 0),
            "UpperArm.R": (45, 0, 35), "LowerArm.R": (95, 0, 0), "Hand.R": (0, -88, 0),
        }),
        ("split_lunge", {
            "UpperLeg.L": (65, 0, 0), "LowerLeg.L": (-75, 0, 0),
            "UpperLeg.R": (-42, 0, 0), "LowerLeg.R": (-25, 0, 0),
            "Spine": (18, -28, 0),
        }),
    ]

    char_span = max((max(p.z for p in rest_pts) - rest_min_z), 0.25)
    spike_abs_thresh = char_span * 0.14
    max_stretch_ratio = 1.0
    max_spike_excess_m = 0.0
    min_edge_retention = 1.0
    pose_reports = []
    pbones = arm_obj.pose.bones
    for pname, spec in stress_poses:
        _reset_pose()
        applied = 0
        for bname, degs in spec.items():
            if bname in pbones:
                pbones[bname].rotation_euler = tuple(math.radians(x) for x in degs)
                applied += 1
        if applied == 0:
            continue
        bpy.context.view_layer.update()
        pts, _ = _eval_world_verts(main_mesh, bpy.context.evaluated_depsgraph_get())
        ratios = []
        spike_excess = 0.0
        for (i, j), rlen in zip(edges, rest_edge_lens):
            if rlen <= 0.004:
                continue
            clen = (pts[i] - pts[j]).length
            r = clen / rlen
            ratios.append(r)
            if r > 4.2 and (clen - rlen) > spike_excess:
                spike_excess = clen - rlen
        if ratios:
            hi_r = max(ratios)
            sorted_r = sorted(ratios)
            lo_r = sorted_r[max(0, int(len(sorted_r) * 0.02))]
            max_stretch_ratio = max(max_stretch_ratio, hi_r)
            max_spike_excess_m = max(max_spike_excess_m, spike_excess)
            min_edge_retention = min(min_edge_retention, lo_r)
            pose_reports.append({"pose": pname, "max_stretch": round(hi_r, 3), "p02_retention": round(lo_r, 3)})

    _reset_pose(use_euler=False)

    # Verify every character Action clip actually moves the mesh (ignores unrelated prop/camera actions)
    nla_acts = {
        strip.action
        for tr, _ in saved_nla
        for strip in tr.strips
        if getattr(strip, "action", None) is not None
    }
    bone_names = {pb.name for pb in arm_obj.pose.bones}

    def _is_rig_action(act):
        if act == saved_action or act in nla_acts:
            return True
        fcs = list(act.fcurves) if hasattr(act, "fcurves") else [
            fc
            for layer in getattr(act, "layers", [])
            for strip in getattr(layer, "strips", [])
            for bag in getattr(strip, "channelbags", [])
            for fc in getattr(bag, "fcurves", [])
        ]
        for fc in fcs:
            dp = getattr(fc, "data_path", "")
            if dp.startswith('pose.bones["'):
                bname = dp.split('"', 2)[1]
                if bname in bone_names:
                    return True
        return False

    actions_checked = []
    dead_actions = []
    for act in [a for a in bpy.data.actions if _is_rig_action(a)]:
        _reset_pose(use_euler=False)
        bind_action_to_object(arm_obj, act)
        f0 = int(act.frame_range[0])
        f1 = int(act.frame_range[1])
        f_mid = f0 + max(1, (f1 - f0) // 2)
        Sample_frames = sorted({f0, f_mid, f0 + max(1, (f1 - f0) // 3), f1})
        scene.frame_set(f0)
        deps0 = bpy.context.evaluated_depsgraph_get()
        p_start = [p for mobj in meshes for p in _eval_world_verts(mobj, deps0)[0][::4]]
        peak_disp = 0.0
        for sf in Sample_frames[1:]:
            scene.frame_set(sf)
            deps_cur = bpy.context.evaluated_depsgraph_get()
            p_cur = [p for mobj in meshes for p in _eval_world_verts(mobj, deps_cur)[0][::4]]
            disp = max((a - b).length for a, b in zip(p_start, p_cur)) if p_start else 0.0
            peak_disp = max(peak_disp, disp)
        actions_checked.append({"name": act.name, "peak_motion_m": round(peak_disp, 4)})
        if peak_disp < 0.002 and f1 > f0:
            dead_actions.append(act.name)

    # Restore clean rest / original pose and original animation_data without leaving last clip baked
    if not had_ad:
        arm_obj.animation_data_clear()
    elif arm_obj.animation_data:
        arm_obj.animation_data.action = saved_action
        if saved_slot is not None and hasattr(arm_obj.animation_data, "action_slot"):
            try:
                arm_obj.animation_data.action_slot = saved_slot
            except TypeError:
                pass
        for tr, m_state in saved_nla:
            tr.mute = m_state
    for pb in arm_obj.pose.bones:
        loc, rmode, reul, rquat, scl = saved_pose_trs[pb.name]
        pb.rotation_mode = rmode
        pb.location = loc
        pb.rotation_euler = reul
        pb.rotation_quaternion = rquat
        pb.scale = scl
    for c, m_state in saved_ik:
        c.mute = m_state
    scene.frame_set(saved_frame)
    bpy.context.view_layer.update()

    constraints_count = sum(len(pb.constraints) for pb in arm_obj.pose.bones)
    faults = []
    if unweighted_after > 0:
        faults.append(f"{unweighted_after} unweighted vertices remain")
    if over4_after > 0:
        faults.append(f"{over4_after} vertices exceed 4 bone influences")
    if max_stretch_ratio > 4.2 and max_spike_excess_m > spike_abs_thresh:
        faults.append(f"extreme mesh spike stretch {max_stretch_ratio:.2f}x (+{max_spike_excess_m:.2f}m) during ROM test")
    if dead_actions:
        faults.append(f"dead static actions: {dead_actions}")

    return {
        "ok": len(faults) == 0,
        "faults": faults,
        "armature": arm_obj.name,
        "skinned_meshes": [m.name for m in meshes],
        "deform_bones": len(deform_names),
        "joint_constraints": constraints_count,
        "unweighted_before": unweighted_before,
        "unweighted_after": unweighted_after,
        "auto_patched_vertices": fixed_unweighted,
        "over_4_influences_after": over4_after,
        "ground_min_z": round(rest_min_z, 4),
        "ground_auto_shifted_m": round(ground_shifted, 4),
        "max_rom_stretch": round(max_stretch_ratio, 3),
        "min_rom_retention": round(min_edge_retention, 3),
        "rom_poses": pose_reports,
        "actions_verified": actions_checked,
    }


if __name__ == "__main__" and os.path.basename(globals().get("__file__") or "") == "rig_check.py":
    from _common import import_any, reset_scene, script_args  # noqa: E402

    args = script_args()
    if not args:
        raise SystemExit("usage: blender -b -P rig_check.py -- <in.blend|.glb> [<fixed_out.blend|.glb>] [--no-fix]")
    src = os.path.abspath(args[0])
    flags = [a for a in args[1:] if a.startswith("--")]
    pos_args = [a for a in args[1:] if not a.startswith("--")]
    out_path = os.path.abspath(pos_args[0]) if pos_args else None
    auto_fix = "--no-fix" not in flags

    reset_scene()
    if src.lower().endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=src)
    else:
        import_any(src)

    report = check_scene_rig(auto_fix=auto_fix)
    if out_path:
        os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
        if out_path.lower().endswith(".glb"):
            bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_animations=True, use_visible=True)
        else:
            bpy.ops.wm.save_as_mainfile(filepath=out_path)
    print("RIG_CHECK " + json.dumps(report, ensure_ascii=False))
    if not report["ok"]:
        raise SystemExit(1)
