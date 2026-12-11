# Auto-rigging & anatomical joint setup for OpenLumind characters and creatures.
# Supports both character_base.py meshes (exact landmarks) and arbitrary imported static meshes
# (.glb / .fbx / .obj / .blend) via automatic point-cloud landmark inference, optional Quadriflow /
# Voxel quad cleanup, anatomical Limit Rotation locks, forearm/thigh Twist bones, optional IK,
# and fail-safe dual skinning (Bone Heat + analytical capsule-distance kernel fallback so zero
# vertices are ever left unweighted and GPU 4-bone limits are strictly respected).
#
# CLI:
#   blender -b -P rig_character.py -- <in_model> <out.blend|.glb>
#       [--template auto|biped|quadruped|arachnid|winged_drake]
#       [--retopo] [--normalize-height 1.76] [--ik]
#
# Inside execute_blender_code:
#   import sys; sys.path.insert(0, r"/abs/path/to/scripts")
#   from rig_character import rig_scene_character
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ".")
import bpy  # noqa: E402
import mathutils  # noqa: E402
from _character_parts import attach_to_bone, bind_garment  # noqa: E402
from _rig_templates import (  # noqa: E402
    build_armature_from_landmarks,
    clean_and_retopo_mesh,
    infer_landmarks_from_mesh,
)


def _point_segment_dist_sq(p, a, b):
    """Squared distance from 3D point `p` to bone segment `a -> b`, plus projection t in [0, 1]."""
    ab = b - a
    len_sq = ab.length_squared
    if len_sq < 1e-10:
        return (p - a).length_squared, 0.0
    t = max(0.0, min(1.0, (p - a).dot(ab) / len_sq))
    proj = a + ab * t
    return (p - proj).length_squared, t


def _capsule_fallback_skinning(mesh_obj, arm_obj, only_unweighted=False, max_influences=4):
    """Analytical smooth capsule-distance skinning with adjacency relaxation.
    Guarantees 0 unweighted flying vertices even on disconnected armor rivets, eyeballs or teeth,
    and caps every vertex at `max_influences` (default 4 for glTF/Godot/Three.js GPU skinning)."""
    deform_bones = [b for b in arm_obj.data.bones if b.use_deform and not b.name.startswith("Cape.")]
    if not deform_bones:
        return 0

    mw = mesh_obj.matrix_world
    aw = arm_obj.matrix_world
    segments = []
    for b in deform_bones:
        h = aw @ b.head_local
        t = aw @ b.tail_local
        blen = max((t - h).length, 0.03)
        vg = mesh_obj.vertex_groups.get(b.name) or mesh_obj.vertex_groups.new(name=b.name)
        segments.append((vg.index, b.name, h, t, blen))

    deform_indices = {s[0] for s in segments}
    verts = mesh_obj.data.vertices

    target_vids = []
    for v in verts:
        w_sum = sum(g.weight for g in v.groups if g.group in deform_indices)
        if not only_unweighted or w_sum < 1e-4:
            target_vids.append(v.index)

    if not target_vids:
        return 0

    # Compute smooth inverse-capsule weights
    raw_weights = {}
    for vid in target_vids:
        vp = mw @ verts[vid].co
        scores = []
        for vg_idx, _bname, h, t, blen in segments:
            d2, _proj_t = _point_segment_dist_sq(vp, h, t)
            d = math.sqrt(d2)
            sigma = max(0.055, blen * 0.45)
            w = math.exp(-((d / sigma) ** 2)) / ((d + 0.018) ** 2.6)
            scores.append((w, vg_idx))
        scores.sort(reverse=True, key=lambda x: x[0])
        top = [s for s in scores[:max_influences] if s[0] > 1e-7] or [scores[0]]
        tot = sum(s[0] for s in top)
        raw_weights[vid] = {vg_idx: w / tot for w, vg_idx in top}

    # 1-pass neighbor Laplacian smoothing on fallback vertices so transitions across joints stay silky
    adj = {vid: [] for vid in target_vids}
    target_set = set(target_vids)
    for e in mesh_obj.data.edges:
        v0, v1 = e.vertices[0], e.vertices[1]
        if v0 in target_set and v1 in target_set:
            adj[v0].append(v1)
            adj[v1].append(v0)

    for vid in target_vids:
        nbrs = adj[vid]
        merged = dict(raw_weights[vid])
        if nbrs:
            for nvid in nbrs:
                for k, val in raw_weights[nvid].items():
                    merged[k] = merged.get(k, 0.0) + val * (0.5 / len(nbrs))
        ranked = sorted(merged.items(), key=lambda x: x[1], reverse=True)[:max_influences]
        tot = sum(val for _, val in ranked) or 1.0
        # Clear previous weights on this vertex before assigning clean top-4
        for g in list(verts[vid].groups):
            if g.group in deform_indices:
                mesh_obj.vertex_groups[g.group].remove([vid])
        for vg_idx, val in ranked:
            mesh_obj.vertex_groups[vg_idx].add([vid], val / tot, "REPLACE")

    return len(target_vids)


def _distribute_twist_weights(mesh_obj, arm_obj):
    """Blend distal half of LowerArm / UpperLeg weights smoothly onto LowerArmTwist / UpperLegTwist
    so 90-deg wrist or hip twists distribute evenly instead of collapsing at a single loop."""
    pairs = [
        ("LowerArm.L", "LowerArmTwist.L", False),
        ("LowerArm.R", "LowerArmTwist.R", False),
        ("UpperLeg.L", "UpperLegTwist.L", True),
        ("UpperLeg.R", "UpperLegTwist.R", True),
    ]
    mw = mesh_obj.matrix_world
    aw = arm_obj.matrix_world
    for base_name, twist_name, near_head in pairs:
        if base_name not in arm_obj.data.bones or twist_name not in arm_obj.data.bones:
            continue
        vg_base = mesh_obj.vertex_groups.get(base_name)
        if vg_base is None:
            continue
        vg_twist = mesh_obj.vertex_groups.get(twist_name) or mesh_obj.vertex_groups.new(name=twist_name)
        # Clear any automatic bone-heat weight on twist bone first so we split cleanly 1:1
        all_ids = [v.index for v in mesh_obj.data.vertices]
        vg_twist.remove(all_ids)

        b = arm_obj.data.bones[base_name]
        h = aw @ b.head_local
        t = aw @ b.tail_local
        ab = t - h
        len_sq = max(ab.length_squared, 1e-8)

        for v in mesh_obj.data.vertices:
            w = 0.0
            for g in v.groups:
                if g.group == vg_base.index:
                    w = g.weight
                    break
            if w < 1e-4:
                continue
            vp = mw @ v.co
            proj = max(0.0, min(1.0, (vp - h).dot(ab) / len_sq))
            ratio = (1.0 - proj) if near_head else proj
            # Smoothstep ramp from 0.25 to 0.95 along bone
            u = max(0.0, min(1.0, (ratio - 0.25) / 0.70))
            share = u * u * (3.0 - 2.0 * u) * 0.65
            if share > 0.01:
                vg_base.add([v.index], w * (1.0 - share), "REPLACE")
                vg_twist.add([v.index], w * share, "REPLACE")


def _cap_and_normalize_weights(mesh_obj, arm_obj, max_influences=4):
    """Ensure every vertex has <= 4 deform bone weights summing to 1.0, and strip cross-midline
    limb weight bleed (.L bones pulling -X right-side legs/arms during wide lunges)."""
    deform_names = {b.name for b in arm_obj.data.bones if b.use_deform}
    deform_vgs = {vg.index: vg for vg in mesh_obj.vertex_groups if vg.name in deform_names}
    mw = mesh_obj.matrix_world
    zs = [(mw @ v.co).z for v in mesh_obj.data.vertices]
    tol_x = max(0.025, (max(zs) - min(zs)) * 0.022) if zs else 0.03
    hips_vg = mesh_obj.vertex_groups.get("Hips")

    for v in mesh_obj.data.vertices:
        wx = (mw @ v.co).x
        items = []
        for g in v.groups:
            if g.group not in deform_vgs or g.weight <= 1e-5:
                continue
            bname = deform_vgs[g.group].name
            # Symmetry hemisphere guard: left limb bones (.L) never pull right-hemisphere vertices (wx < -tol_x)
            if (bname.endswith(".L") and wx < -tol_x) or (bname.endswith(".R") and wx > tol_x):
                deform_vgs[g.group].remove([v.index])
                continue
            items.append((g.group, g.weight))
        if not items:
            # If a vertex near the crotch lost all weights after stripping opposite-leg bleed, anchor to Hips
            if hips_vg is not None:
                hips_vg.add([v.index], 1.0, "REPLACE")
            continue
        items.sort(key=lambda x: x[1], reverse=True)
        keep = items[:max_influences]
        drop = items[max_influences:]
        for gid, _ in drop:
            deform_vgs[gid].remove([v.index])
        tot = sum(w for _, w in keep) or 1.0
        for gid, w in keep:
            deform_vgs[gid].add([v.index], w / tot, "REPLACE")


def _bind_cape_chain(cape_obj, arm_obj):
    """Skin Gear_Cape smoothly across Chest + Cape.01/02/03 from shoulder anchor down to hem."""
    top_z = float(cape_obj.get("openlumind_cape_top_z", 1.42))
    bot_z = float(cape_obj.get("openlumind_cape_bot_z", 0.30))
    span = max(top_z - bot_z, 0.05)
    chain = ["Chest", "Cape.01", "Cape.02", "Cape.03"]
    vgs = [cape_obj.vertex_groups.get(n) or cape_obj.vertex_groups.new(name=n) for n in chain]
    stops = [0.0, 0.22, 0.58, 0.92]
    mw = cape_obj.matrix_world
    for v in cape_obj.data.vertices:
        wz = (mw @ v.co).z
        t = max(0.0, min(1.0, (top_z - wz) / span))
        scores = [math.exp(-(((t - s) / 0.26) ** 2)) for s in stops]
        tot = sum(scores) or 1.0
        for vg, sc in zip(vgs, scores):
            if sc / tot > 0.01:
                vg.add([v.index], sc / tot, "REPLACE")
    arm_mod = next((m for m in cape_obj.modifiers if m.type == "ARMATURE"), None) or cape_obj.modifiers.new("Armature", "ARMATURE")
    arm_mod.object = arm_obj
    arm_mod.use_deform_preserve_volume = True
    mw_cur = cape_obj.matrix_world.copy()
    cape_obj.parent = arm_obj
    cape_obj.matrix_world = mw_cur


def rig_scene_character(template="auto", retopo=False, normalize_height=None, add_ik=False):
    """Rig the primary character mesh in the active scene, bind garments/cape, and socket props."""
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.visible_get()]
    if not meshes:
        raise RuntimeError("No visible mesh found in scene to rig")

    # Preserve world transforms before detaching external FBX/GLB parent Armatures/Empties, and
    # ensure unique Mesh datablocks so transform_apply / join never fail on instanced parts.
    for m in meshes:
        if m.data.users > 1:
            m.data = m.data.copy()
        if m.parent is not None:
            mw = m.matrix_world.copy()
            m.parent = None
            m.matrix_world = mw
    bpy.context.view_layer.update()

    # Remove any broken pre-existing armatures if re-rigging a static mesh
    for old_arm in [o for o in list(bpy.context.scene.objects) if o.type == "ARMATURE"]:
        bpy.data.objects.remove(old_arm, do_unlink=True)

    # Identify primary body mesh (CharacterBody if present, else largest non-gear mesh, or join static parts)
    body = bpy.data.objects.get("CharacterBody")
    props = []
    garments = []
    cape_obj = None

    if body is not None:
        for m in meshes:
            if m == body:
                continue
            if m.name == "Gear_Cape" or "openlumind_cape_top_z" in m:
                cape_obj = m
            elif "openlumind_socket" in m or m.name.startswith("Gear_"):
                props.append(m)
            else:
                garments.append(m)
    else:
        # External imported multi-part mesh: separate rigid weapon-like props if named, join body parts
        body_parts = []
        cape_parts = []
        for m in meshes:
            lname = m.name.lower()
            if any(k in lname for k in ("sword", "staff", "weapon", "gun", "shield", "bow", "axe")):
                m["openlumind_socket"] = "LowerArm.L" if "shield" in lname else "Hand.R"
                props.append(m)
            elif "cape" in lname or "cloak" in lname:
                cape_parts.append(m)
            else:
                body_parts.append(m)
        if not body_parts:
            for m in meshes:
                if "openlumind_socket" in m:
                    del m["openlumind_socket"]
            body_parts = meshes
            props = []
            cape_parts = []
        if cape_parts:
            bpy.ops.object.select_all(action="DESELECT")
            for cp in cape_parts:
                cp.select_set(True)
            bpy.context.view_layer.objects.active = cape_parts[0]
            if len(cape_parts) > 1:
                bpy.ops.object.join()
            cape_obj = bpy.context.active_object
            cape_obj.name = "Gear_Cape"
        bpy.ops.object.select_all(action="DESELECT")
        for p in body_parts:
            p.select_set(True)
        bpy.context.view_layer.objects.active = body_parts[0]
        if len(body_parts) > 1:
            bpy.ops.object.join()
        body = bpy.context.active_object
        body.name = "CharacterBody"

    clean_info = {"retopo": "none", "faces_before": len(body.data.polygons), "faces_after": len(body.data.polygons)}
    if "openlumind_landmarks" in body and not retopo and normalize_height is None:
        landmarks = json.loads(body["openlumind_landmarks"])
        if template != "auto" and template != landmarks.get("kind"):
            landmarks = infer_landmarks_from_mesh(body, template=template)
    else:
        clean_info = clean_and_retopo_mesh(body, normalize_height=normalize_height, retopo=retopo)
        s_norm = float(clean_info.get("scale_applied", 1.0))
        ofs_norm = mathutils.Vector(clean_info.get("total_offset", (0.0, 0.0, 0.0)))
        if abs(s_norm - 1.0) > 1e-6 or ofs_norm.length > 1e-6:
            aux_list = [o for o in ([cape_obj] if cape_obj else []) + garments + props if o is not None and o != body]
            for aux in aux_list:
                bpy.ops.object.select_all(action="DESELECT")
                aux.select_set(True)
                bpy.context.view_layer.objects.active = aux
                bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
                if aux.data.shape_keys is not None:
                    for kb in aux.data.shape_keys.key_blocks:
                        for pt in kb.data:
                            pt.co = pt.co * s_norm + ofs_norm
                else:
                    for v in aux.data.vertices:
                        v.co = v.co * s_norm + ofs_norm
                aux.data.update()
                for k_meta in ("openlumind_cape_top_z", "openlumind_cape_bot_z"):
                    if k_meta in aux:
                        del aux[k_meta]
        landmarks = infer_landmarks_from_mesh(body, template=template)
        body["openlumind_landmarks"] = json.dumps(landmarks)
        body["openlumind_kind"] = landmarks["kind"]

    cape_bounds = None
    if cape_obj is not None:
        czs = [(cape_obj.matrix_world @ v.co).z for v in cape_obj.data.vertices]
        cape_bounds = (
            float(cape_obj.get("openlumind_cape_top_z", max(czs))),
            float(cape_obj.get("openlumind_cape_bot_z", min(czs))),
        )
        cape_obj["openlumind_cape_top_z"], cape_obj["openlumind_cape_bot_z"] = cape_bounds

    arm_obj, rig_meta = build_armature_from_landmarks(
        landmarks, add_ik=add_ik, has_cape=(cape_obj is not None), cape_bounds=cape_bounds
    )

    # Clear old vertex groups & armature modifiers on body before clean bind
    body.vertex_groups.clear()
    for m in list(body.modifiers):
        if m.type == "ARMATURE":
            body.modifiers.remove(m)

    # Temporarily disable twist/cape deform flags during Bone Heat so primary limb bones get clean heat,
    # then split twist weights analytically!
    for b in arm_obj.data.bones:
        if "Twist" in b.name or b.name.startswith("Cape."):
            b.use_deform = False

    skin_method = "bone_heat"
    if landmarks.get("kind") == "arachnid":
        # Thin multi-leg arthropods suffer cross-leg Bone Heat bleed; analytical capsule kernel binds each leg cleanly
        skin_method = "capsule_envelope"
        mw_b = body.matrix_world.copy()
        body.parent = arm_obj
        body.matrix_world = mw_b
        mod = body.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
    else:
        bpy.ops.object.select_all(action="DESELECT")
        body.select_set(True)
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        try:
            bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        except RuntimeError:
            skin_method = "capsule_envelope"
            mw_b = body.matrix_world.copy()
            body.parent = arm_obj
            body.matrix_world = mw_b
            mod = body.modifiers.new("Armature", "ARMATURE")
            mod.object = arm_obj

    # Detect silent Bone Heat starvation (e.g. a limb bone got < 0.15 peak weight on multi-shell / thin limbs)
    if skin_method == "bone_heat":
        active_deform = [b.name for b in arm_obj.data.bones if b.use_deform]
        peak_by_vg = {vg.index: 0.0 for vg in body.vertex_groups if vg.name in active_deform}
        for v in body.data.vertices:
            for g in v.groups:
                if g.group in peak_by_vg and g.weight > peak_by_vg[g.group]:
                    peak_by_vg[g.group] = g.weight
        starved = sum(1 for pk in peak_by_vg.values() if pk < 0.15)
        if starved > max(1, len(active_deform) // 5):
            skin_method = "capsule_envelope"

    # Patch any vertices Bone Heat missed (disconnected eyes, teeth, armor studs) or run full capsule skinning
    patched = _capsule_fallback_skinning(
        body, arm_obj, only_unweighted=(skin_method == "bone_heat"), max_influences=4
    )
    if skin_method == "bone_heat" and patched == len(body.data.vertices):
        skin_method = "capsule_envelope"

    # Re-enable deform on Twist & Cape bones and distribute smooth twist weights
    for b in arm_obj.data.bones:
        if "Twist" in b.name or b.name.startswith("Cape."):
            b.use_deform = True
    _distribute_twist_weights(body, arm_obj)
    _cap_and_normalize_weights(body, arm_obj, max_influences=4)

    for m in body.modifiers:
        if m.type == "ARMATURE":
            m.use_deform_preserve_volume = True

    if cape_obj is not None and "Cape.01" in arm_obj.data.bones:
        _bind_cape_chain(cape_obj, arm_obj)

    for g in garments:
        bind_garment(g, body, arm_obj)

    socketed = []
    for p in props:
        bone_target = str(p.get("openlumind_socket", "Hand.R"))
        if bone_target in arm_obj.data.bones:
            attach_to_bone(p, arm_obj, bone_target)
            socketed.append({"object": p.name, "bone": bone_target})

    return {
        "armature": arm_obj.name,
        "body": body.name,
        "skin_method": skin_method,
        "patched_vertices": patched,
        "retopo": clean_info["retopo"],
        "faces": len(body.data.polygons),
        "socketed_props": socketed,
        "has_cape_chain": cape_obj is not None,
        **rig_meta,
    }


if __name__ == "__main__" and os.path.basename(globals().get("__file__") or "") == "rig_character.py":
    from _common import import_any, reset_scene, script_args  # noqa: E402

    args = script_args()
    if len(args) < 2:
        raise SystemExit(
            "usage: blender -b -P rig_character.py -- <in_model> <out.blend|.glb> "
            "[--template auto|biped|quadruped|arachnid|winged_drake] [--retopo] [--normalize-height M] [--ik]"
        )
    src, out = os.path.abspath(args[0]), os.path.abspath(args[1])
    flags = args[2:]
    opts = {}
    i = 0
    while i < len(flags):
        if flags[i] in ("--retopo", "--ik"):
            opts[flags[i][2:]] = True
            i += 1
        elif flags[i].startswith("--") and i + 1 < len(flags):
            opts[flags[i][2:]] = flags[i + 1]
            i += 2
        else:
            i += 1

    reset_scene()
    if src.lower().endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=src)
    else:
        import_any(src)

    info = rig_scene_character(
        template=opts.get("template", "auto"),
        retopo=bool(opts.get("retopo", False)),
        normalize_height=float(opts["normalize-height"]) if "normalize-height" in opts else None,
        add_ik=bool(opts.get("ik", False)),
    )
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    if out.lower().endswith(".glb"):
        bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_animations=True, use_visible=True)
    else:
        bpy.ops.wm.save_as_mainfile(filepath=out)
    print("RIG_CHARACTER " + json.dumps(info, ensure_ascii=False))
