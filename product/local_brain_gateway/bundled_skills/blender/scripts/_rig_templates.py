# Skeleton hierarchy templates, anatomical joint limit constraints, twist bones, IK rigs,
# and automatic point-cloud landmark inference + mesh cleanup for external static meshes.
import math

import bpy
import mathutils


def clean_and_retopo_mesh(mesh_obj, normalize_height=None, retopo=False, target_faces=5000):
    """Normalize scale/orientation, snap sole to Z=0, merge close vertices, and optionally run
    Quadriflow (with Voxel pure-quad fallback) to turn messy triangle soup into clean quads."""
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    if mesh_obj.data.users > 1:
        mesh_obj.data = mesh_obj.data.copy()
    bpy.ops.object.select_all(action="DESELECT")
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj

    poly_count = len(mesh_obj.data.polygons)
    will_retopo = bool(retopo or poly_count > 35000)
    if will_retopo and mesh_obj.data.shape_keys is not None:
        bpy.ops.object.shape_key_remove(all=True, apply_mix=True)

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    verts = mesh_obj.data.vertices
    if not verts:
        return {"retopo": "empty", "scale_applied": 1.0, "total_offset": (0.0, 0.0, 0.0)}

    xs = [v.co.x for v in verts]
    ys = [v.co.y for v in verts]
    zs = [v.co.z for v in verts]
    h = max(zs) - min(zs)
    s = 1.0
    if h > 1e-5 and (normalize_height or h < 0.15 or h > 12.0):
        want_h = float(normalize_height or 1.76)
        s = want_h / h
        if mesh_obj.data.shape_keys is not None:
            for kb in mesh_obj.data.shape_keys.key_blocks:
                for pt in kb.data:
                    pt.co *= s
        else:
            for v in verts:
                v.co *= s
        mesh_obj.data.update()
        xs = [v.co.x for v in verts]
        ys = [v.co.y for v in verts]
        zs = [v.co.z for v in verts]

    # Center horizontally and plant lowest point strictly at Z=0
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    z0 = min(zs)
    shift0 = mathutils.Vector((-cx, -cy, -z0))
    if mesh_obj.data.shape_keys is not None:
        for kb in mesh_obj.data.shape_keys.key_blocks:
            for pt in kb.data:
                pt.co += shift0
    else:
        for v in verts:
            v.co += shift0
    mesh_obj.data.update()

    retopo_used = "none"
    z_min = 0.0
    if will_retopo:
        import bmesh
        bm_chk = bmesh.new()
        bm_chk.from_mesh(mesh_obj.data)
        has_open_or_nonmanifold = any(not e.is_manifold for e in bm_chk.edges)
        # Count connected components via BFS so multi-part primitive blockouts fuse via Voxel instead of staying split
        visited = set()
        shells = 0
        for v in bm_chk.verts:
            if v.index in visited:
                continue
            shells += 1
            if shells > 1:
                break
            stack = [v]
            visited.add(v.index)
            while stack:
                cur = stack.pop()
                for e in cur.link_edges:
                    nv = e.other_vert(cur)
                    if nv.index not in visited:
                        visited.add(nv.index)
                        stack.append(nv)
        bm_chk.free()

        if shells == 1 and not has_open_or_nonmanifold:
            try:
                res = bpy.ops.object.quadriflow_remesh(
                    use_mesh_symmetry=False,
                    use_preserve_sharp=False,
                    use_preserve_boundary=True,
                    smooth_normals=True,
                    mode="FACES",
                    target_faces=int(target_faces),
                )
                if "FINISHED" in res:
                    retopo_used = "quadriflow"
            except (RuntimeError, AttributeError, TypeError):
                retopo_used = "none"

        if retopo_used == "none":
            # Multi-part or non-manifold mesh: native Voxel pure-quad fusion welds overlapping parts watertight!
            span = max(v.co.z for v in mesh_obj.data.vertices) - min(v.co.z for v in mesh_obj.data.vertices)
            rem = mesh_obj.modifiers.new("AutoQuadRemesh", "REMESH")
            rem.mode = "VOXEL"
            rem.voxel_size = max(0.012, span * 0.013)
            rem.use_smooth_shade = True
            bpy.ops.object.modifier_apply(modifier=rem.name)
            sm = mesh_obj.modifiers.new("AutoRelax", "SMOOTH")
            sm.factor = 0.45
            sm.iterations = 4
            bpy.ops.object.modifier_apply(modifier=sm.name)
            retopo_used = "voxel_quad"

        # Re-zero ground contact after remeshing
        z_min = min(v.co.z for v in mesh_obj.data.vertices)
        for v in mesh_obj.data.vertices:
            v.co.z -= z_min
        for p in mesh_obj.data.polygons:
            p.use_smooth = True

    return {
        "retopo": retopo_used,
        "faces_before": poly_count,
        "faces_after": len(mesh_obj.data.polygons),
        "scale_applied": s,
        "total_offset": (-cx, -cy, -z0 - z_min),
    }


def infer_landmarks_from_mesh(mesh_obj, template="auto"):
    """Infer anatomical joint landmarks directly from an arbitrary static mesh's point cloud,
    supporting both T-pose and A-pose arms as well as biped/quadruped/arachnid/winged_drake."""
    verts = [mesh_obj.matrix_world @ v.co for v in mesh_obj.data.vertices]
    xs = [p.x for p in verts]
    ys = [p.y for p in verts]
    zs = [p.z for p in verts]
    w = max(xs) - min(xs)
    d = max(ys) - min(ys)
    h = max(zs) - min(zs)
    z0 = min(zs)

    if template == "auto":
        if h >= max(w * 0.65, d * 1.15):
            template = "biped"
        elif w > h * 1.55 and d > h * 1.25:
            template = "arachnid"
        elif w > h * 1.35 and h > 1.1:
            template = "winged_drake"
        else:
            template = "quadruped"

    if template == "biped":
        # Trace actual arm centerlines on +X (L) and -X (R) so both T-pose and A-pose fit dead-center!
        torso_half_x = max(0.08 * h, min(w * 0.17, 0.16 * h))
        hips_z = z0 + h * 0.50
        waist_z = z0 + h * 0.58
        chest_z = z0 + h * 0.73
        shoulder_z = z0 + h * 0.81
        neck_z = z0 + h * 0.85
        jaw_z = z0 + h * 0.885

        # Estimate leg X center from shin slice (0.18H .. 0.35H)
        shin_l = [p.x for p in verts if z0 + h * 0.18 <= p.z <= z0 + h * 0.35 and p.x > 0.01 * h]
        leg_x = (sum(shin_l) / len(shin_l)) if shin_l else max(0.085 * h, w * 0.11)
        foot_pts = [p.y for p in verts if p.z <= z0 + h * 0.06]
        foot_front_y = min(foot_pts) if foot_pts else -0.14 * h

        lm = {
            "kind": "biped",
            "hips": [0.0, 0.0, hips_z],
            "spine": [0.0, 0.0, waist_z],
            "chest": [0.0, 0.0, chest_z],
            "neck": [0.0, 0.0, neck_z],
            "head": [0.0, 0.0, jaw_z],
            "head_top": [0.0, 0.0, z0 + h],
        }
        max_arm_x = max(abs(min(xs)), abs(max(xs)))
        for sign, side in ((1, "L"), (-1, "R")):
            arm_pts = [p for p in verts if p.x * sign > torso_half_x * 1.08 and p.z > z0 + h * 0.38]
            if len(arm_pts) >= 12 and max_arm_x > torso_half_x * 1.6:
                x_start = torso_half_x * 1.10
                x_end = max(abs(p.x) for p in arm_pts) * 0.96
                def _slice_center(frac):
                    xt = x_start + (x_end - x_start) * frac
                    band = max(0.025 * h, (x_end - x_start) * 0.14)
                    near = [p for p in arm_pts if abs(abs(p.x) - xt) <= band]
                    if not near:
                        return [sign * xt, 0.0, shoulder_z - frac * 0.15 * h]
                    return [
                        sign * xt,
                        sum(p.y for p in near) / len(near),
                        sum(p.z for p in near) / len(near),
                    ]
                sh_pt = _slice_center(0.05)
                el_pt = _slice_center(0.46)
                wr_pt = _slice_center(0.84)
                tp_pt = _slice_center(0.98)
            else:
                sh_pt = [sign * torso_half_x * 1.15, 0.0, shoulder_z]
                el_pt = [sign * (torso_half_x + 0.18 * h), 0.02 * h, shoulder_z - 0.13 * h]
                wr_pt = [sign * (torso_half_x + 0.34 * h), -0.01 * h, shoulder_z - 0.25 * h]
                tp_pt = [sign * (torso_half_x + 0.42 * h), -0.02 * h, shoulder_z - 0.31 * h]

            lm[f"shoulder_{side}"] = [sign * torso_half_x * 0.55, 0.0, shoulder_z]
            lm[f"upper_arm_{side}"] = sh_pt
            lm[f"forearm_{side}"] = el_pt
            lm[f"hand_{side}"] = wr_pt
            lm[f"hand_tip_{side}"] = tp_pt
            lm[f"thigh_{side}"] = [sign * leg_x, 0.0, hips_z - 0.04 * h]
            lm[f"shin_{side}"] = [sign * leg_x, -0.018 * h, z0 + h * 0.27]
            lm[f"foot_{side}"] = [sign * leg_x, 0.01 * h, z0 + h * 0.052]
            lm[f"toe_{side}"] = [sign * leg_x, foot_front_y * 0.65, z0 + h * 0.022]
            lm[f"toe_tip_{side}"] = [sign * leg_x, foot_front_y * 0.92, z0]
        return lm

    if template == "quadruped":
        y_front, y_back = min(ys), max(ys)
        body_z = z0 + h * 0.62
        leg_x = max(0.08 * h, w * 0.28)
        lm = {
            "kind": "quadruped",
            "hips": [0.0, y_back * 0.52, body_z],
            "spine": [0.0, (y_front + y_back) * 0.05, body_z],
            "chest": [0.0, y_front * 0.42, body_z + 0.02 * h],
            "neck": [0.0, y_front * 0.58, body_z + 0.10 * h],
            "head": [0.0, y_front * 0.76, z0 + h * 0.88],
            "head_top": [0.0, y_front * 0.96, z0 + h * 0.84],
            "tail_base": [0.0, y_back * 0.64, body_z],
            "tail_tip": [0.0, y_back * 0.98, body_z - 0.14 * h],
        }
        for sign, side in ((1, "L"), (-1, "R")):
            lm[f"front_upper_{side}"] = [sign * leg_x, y_front * 0.42, body_z - 0.04 * h]
            lm[f"front_lower_{side}"] = [sign * leg_x, y_front * 0.38, z0 + h * 0.32]
            lm[f"front_paw_{side}"] = [sign * leg_x, y_front * 0.42, z0 + h * 0.05]
            lm[f"front_tip_{side}"] = [sign * leg_x, y_front * 0.48, z0]
            lm[f"back_upper_{side}"] = [sign * leg_x, y_back * 0.48, body_z - 0.04 * h]
            lm[f"back_lower_{side}"] = [sign * leg_x, y_back * 0.44, z0 + h * 0.36]
            lm[f"back_hock_{side}"] = [sign * leg_x, y_back * 0.56, z0 + h * 0.20]
            lm[f"back_paw_{side}"] = [sign * leg_x, y_back * 0.42, z0 + h * 0.02]
        return lm

    if template == "arachnid":
        lm = {
            "kind": "arachnid",
            "hips": [0.0, min(ys) * 0.15, z0 + h * 0.46],
            "abdomen": [0.0, max(ys) * 0.55, z0 + h * 0.58],
            "head": [0.0, min(ys) * 0.72, z0 + h * 0.45],
        }
        y_Fracs = [-0.30, -0.10, 0.10, 0.28]
        for idx, yf in enumerate(y_Fracs):
            for sign, side in ((1, "L"), (-1, "R")):
                lm[f"leg_{idx+1}_coxa_{side}"] = [sign * w * 0.12, d * yf * 0.5, z0 + h * 0.45]
                lm[f"leg_{idx+1}_knee_{side}"] = [sign * w * 0.32, d * yf * 0.75, z0 + h * 0.85]
                lm[f"leg_{idx+1}_tip_{side}"] = [sign * w * 0.48, d * yf * 0.95, z0]
        return lm

    # winged_drake
    lm = {
        "kind": "winged_drake",
        "hips": [0.0, max(ys) * 0.30, z0 + h * 0.40],
        "spine": [0.0, 0.0, z0 + h * 0.48],
        "neck": [0.0, min(ys) * 0.25, z0 + h * 0.64],
        "head": [0.0, min(ys) * 0.65, z0 + h * 0.90],
        "tail_base": [0.0, max(ys) * 0.42, z0 + h * 0.36],
        "tail_tip": [0.0, max(ys) * 0.96, z0 + h * 0.18],
    }
    for sign, side in ((1, "L"), (-1, "R")):
        lm[f"wing_sh_{side}"] = [sign * w * 0.08, 0.0, z0 + h * 0.54]
        lm[f"wing_mid_{side}"] = [sign * w * 0.26, min(ys) * 0.12, z0 + h * 0.72]
        lm[f"wing_tip_{side}"] = [sign * w * 0.49, 0.0, z0 + h * 0.66]
        lm[f"leg_upper_{side}"] = [sign * w * 0.08, max(ys) * 0.28, z0 + h * 0.38]
        lm[f"leg_lower_{side}"] = [sign * w * 0.08, max(ys) * 0.22, z0 + h * 0.20]
        lm[f"leg_foot_{side}"] = [sign * w * 0.08, max(ys) * 0.18, z0 + h * 0.02]
    return lm


def build_armature_from_landmarks(landmarks, add_ik=False, has_cape=False, cape_bounds=None):
    """Create a clean, game-ready Armature with standardized bone names, deterministic bone rolls,
    anatomical Limit Rotation constraints (no backward knee/elbow snapping), forearm/thigh twist
    bones (no candy-wrapper collapse), optional cape chain, and optional limb IK controllers."""
    kind = landmarks.get("kind", "biped")
    arm_data = bpy.data.armatures.new("Armature")
    arm_data.display_type = "OCTAHEDRAL"
    arm_obj = bpy.data.objects.new("Armature", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm_data.edit_bones

    def _bone(name, head, tail, parent=None, connect=False, roll_z=(0, -1, 0), deform=True):
        b = ebones.new(name)
        h_vec = mathutils.Vector(head)
        t_vec = mathutils.Vector(tail)
        if (t_vec - h_vec).length < 0.008:
            t_vec = h_vec + mathutils.Vector((0, 0, 0.04))
        b.head = h_vec
        b.tail = t_vec
        if parent is not None:
            b.parent = parent
            b.use_connect = bool(connect and (b.head - parent.tail).length < 1e-4)
        b.use_deform = deform
        if roll_z is not None:
            b.align_roll(mathutils.Vector(roll_z))
        return b

    limits = []  # (bone_name, min_x, max_x, min_y, max_y, min_z, max_z) in degrees
    twists = []  # (twist_bone_name, driver_bone_name, factor)
    ik_specs = []  # (end_deform_bone, ik_ctrl_name, pole_ctrl_name, chain_len, pole_angle_deg)

    if kind == "biped":
        hips = _bone("Hips", landmarks["hips"], landmarks["spine"])
        spine = _bone("Spine", landmarks["spine"], landmarks["chest"], hips, connect=True)
        chest = _bone("Chest", landmarks["chest"], landmarks["neck"], spine, connect=True)
        neck = _bone("Neck", landmarks["neck"], landmarks["head"], chest, connect=True)
        _bone("Head", landmarks["head"], landmarks["head_top"], neck, connect=True)

        limits.extend([
            ("Spine", -32, 48, -28, 28, -25, 25),
            ("Chest", -25, 38, -32, 32, -22, 22),
            ("Neck", -35, 42, -55, 55, -30, 30),
            ("Head", -38, 45, -65, 65, -32, 32),
        ])

        if has_cape:
            top_z = cape_bounds[0] if cape_bounds else landmarks["shoulder_L"][2]
            bot_z = cape_bounds[1] if cape_bounds else landmarks["hips"][2] * 0.35
            cy = landmarks["chest"][1] + 0.085
            c1_t = (0.0, cy + 0.015, top_z + (bot_z - top_z) * 0.33)
            c2_t = (0.0, cy + 0.032, top_z + (bot_z - top_z) * 0.67)
            c3_t = (0.0, cy + 0.048, bot_z)
            cb1 = _bone("Cape.01", (0.0, cy, top_z), c1_t, chest, connect=False, roll_z=(0, 1, 0))
            cb2 = _bone("Cape.02", c1_t, c2_t, cb1, connect=True, roll_z=(0, 1, 0))
            _bone("Cape.03", c2_t, c3_t, cb2, connect=True, roll_z=(0, 1, 0))

        for sign, side in ((1, "L"), (-1, "R")):
            sh = _bone(f"Shoulder.{side}", landmarks[f"shoulder_{side}"], landmarks[f"upper_arm_{side}"], chest)
            ua = _bone(f"UpperArm.{side}", landmarks[f"upper_arm_{side}"], landmarks[f"forearm_{side}"], sh, connect=True, roll_z=(0, 0, 1))
            fa_h = mathutils.Vector(landmarks[f"forearm_{side}"])
            fa_t = mathutils.Vector(landmarks[f"hand_{side}"])
            fa_mid = fa_h.lerp(fa_t, 0.52)
            # Align LowerArm local Z to UP (0,0,1): with Y pointing down-outward along arm,
            # local X points forward-upward so bending around Z/X stays consistent; specifically
            # align_roll((0, -1, 0)) makes local Z point forward (-Y), so bending forearm toward -Y
            # is pure local X rotation!
            fa = _bone(f"LowerArm.{side}", fa_h, fa_t, ua, connect=True, roll_z=(0, -1, 0))
            # Twist helper shares second half of forearm to prevent wrist candy-wrapper collapse
            _bone(f"LowerArmTwist.{side}", fa_mid, fa_t, fa, connect=False, roll_z=(0, -1, 0))
            hd = _bone(f"Hand.{side}", fa_t, landmarks[f"hand_tip_{side}"], fa, connect=True, roll_z=(0, -1, 0))
            twists.append((f"LowerArmTwist.{side}", f"Hand.{side}", 0.5))
            # Forearm y_axis points downward-outward; with z_axis=(0,-1,0), positive local X bends
            # hand forward (-Y) across chest; negative X hyperextends backward (+Y) and is locked!
            limits.append((f"LowerArm.{side}", -2, 146, -55, 55, -12, 12))
            limits.append((f"Hand.{side}", -65, 65, -45, 45, -35, 35))

            th_h = mathutils.Vector(landmarks[f"thigh_{side}"])
            th_t = mathutils.Vector(landmarks[f"shin_{side}"])
            th_mid = th_h.lerp(th_t, 0.52)
            ul = _bone(f"UpperLeg.{side}", th_h, th_t, hips, connect=False, roll_z=(0, -1, 0))
            _bone(f"UpperLegTwist.{side}", th_mid, th_t, ul, connect=False, roll_z=(0, -1, 0))
            ll = _bone(f"LowerLeg.{side}", th_t, landmarks[f"foot_{side}"], ul, connect=True, roll_z=(0, -1, 0))
            ft = _bone(f"Foot.{side}", landmarks[f"foot_{side}"], landmarks[f"toe_{side}"], ll, connect=True, roll_z=(0, 0, 1))
            _bone(f"Toes.{side}", landmarks[f"toe_{side}"], landmarks[f"toe_tip_{side}"], ft, connect=True, roll_z=(0, 0, 1))
            twists.append((f"UpperLegTwist.{side}", f"UpperLeg.{side}", -0.45))

            # Verified in Blender 5.2: positive local X on UpperLeg lifts knee forward (-Y);
            # negative local X on LowerLeg [-145..0 deg] bends heel backward (+Y), locking flamingo hyperextension!
            limits.extend([
                (f"UpperLeg.{side}", -55, 120, -45, 45, -55, 55),
                (f"LowerLeg.{side}", -145, 0, -8, 8, -6, 6),
                (f"Foot.{side}", -48, 52, -25, 25, -22, 22),
            ])

            if add_ik:
                f_pos = mathutils.Vector(landmarks[f"foot_{side}"])
                _bone(f"IK_Foot.{side}", f_pos, f_pos + mathutils.Vector((0, -0.10, 0)), None, deform=False)
                k_pos = mathutils.Vector(landmarks[f"shin_{side}"]) + mathutils.Vector((0, -0.45, 0))
                _bone(f"Pole_Knee.{side}", k_pos, k_pos + mathutils.Vector((0, -0.08, 0)), None, deform=False)
                ik_specs.append((f"LowerLeg.{side}", f"IK_Foot.{side}", f"Pole_Knee.{side}", 2, -90.0))

                h_pos = mathutils.Vector(landmarks[f"hand_{side}"])
                _bone(f"IK_Hand.{side}", h_pos, h_pos + mathutils.Vector((0, -0.08, 0)), None, deform=False)
                e_pos = mathutils.Vector(landmarks[f"forearm_{side}"]) + mathutils.Vector((0, 0.42, 0))
                _bone(f"Pole_Elbow.{side}", e_pos, e_pos + mathutils.Vector((0, 0.08, 0)), None, deform=False)
                ik_specs.append((f"LowerArm.{side}", f"IK_Hand.{side}", f"Pole_Elbow.{side}", 2, -90.0))

    elif kind == "quadruped":
        hips = _bone("Hips", landmarks["hips"], landmarks["spine"], roll_z=(0, 0, 1))
        spine = _bone("Spine", landmarks["spine"], landmarks["chest"], hips, connect=True, roll_z=(0, 0, 1))
        neck = _bone("Neck", landmarks["chest"], landmarks["neck"], spine, connect=True, roll_z=(0, 0, 1))
        head = _bone("Head", landmarks["neck"], landmarks["head"], neck, connect=True, roll_z=(0, 0, 1))
        _bone("Jaw", landmarks["head"], landmarks["head_top"], head, connect=True, roll_z=(0, 0, 1))
        tb = mathutils.Vector(landmarks["tail_base"])
        tt = mathutils.Vector(landmarks["tail_tip"])
        t1 = _bone("Tail.01", tb, tb.lerp(tt, 0.5), hips, roll_z=(0, 0, 1))
        _bone("Tail.02", tb.lerp(tt, 0.5), tt, t1, connect=True, roll_z=(0, 0, 1))
        for side in ("L", "R"):
            fu = _bone(f"FrontUpper.{side}", landmarks[f"front_upper_{side}"], landmarks[f"front_lower_{side}"], spine, roll_z=(0, -1, 0))
            fl = _bone(f"FrontLower.{side}", landmarks[f"front_lower_{side}"], landmarks[f"front_paw_{side}"], fu, connect=True, roll_z=(0, -1, 0))
            _bone(f"FrontPaw.{side}", landmarks[f"front_paw_{side}"], landmarks[f"front_tip_{side}"], fl, connect=True, roll_z=(0, 0, 1))
            bu = _bone(f"BackUpper.{side}", landmarks[f"back_upper_{side}"], landmarks[f"back_lower_{side}"], hips, roll_z=(0, -1, 0))
            bl = _bone(f"BackLower.{side}", landmarks[f"back_lower_{side}"], landmarks[f"back_hock_{side}"], bu, connect=True, roll_z=(0, -1, 0))
            _bone(f"BackPaw.{side}", landmarks[f"back_hock_{side}"], landmarks[f"back_paw_{side}"], bl, connect=True, roll_z=(0, -1, 0))
            limits.extend([
                (f"FrontLower.{side}", -130, 10, -12, 12, -12, 12),
                (f"BackLower.{side}", -15, 130, -12, 12, -12, 12),
            ])

    elif kind == "arachnid":
        hips = _bone("Hips", landmarks["hips"], landmarks["head"], roll_z=(0, 0, 1))
        _bone("Abdomen", landmarks["hips"], landmarks["abdomen"], hips, roll_z=(0, 0, 1))
        for idx in range(1, 5):
            for side in ("L", "R"):
                c = landmarks[f"leg_{idx}_coxa_{side}"]
                k = landmarks[f"leg_{idx}_knee_{side}"]
                t = landmarks[f"leg_{idx}_tip_{side}"]
                b1 = _bone(f"Leg{idx}_Upper.{side}", c, k, hips, roll_z=(0, 0, 1))
                _bone(f"Leg{idx}_Lower.{side}", k, t, b1, connect=True, roll_z=(0, 0, 1))
                limits.append((f"Leg{idx}_Lower.{side}", -95, 65, -25, 25, -35, 35))

    elif kind == "winged_drake":
        hips = _bone("Hips", landmarks["hips"], landmarks["spine"], roll_z=(0, 0, 1))
        spine = _bone("Spine", landmarks["spine"], landmarks["neck"], hips, connect=True, roll_z=(0, 0, 1))
        _bone("Head", landmarks["neck"], landmarks["head"], spine, connect=True, roll_z=(0, 0, 1))
        tb = mathutils.Vector(landmarks["tail_base"])
        tt = mathutils.Vector(landmarks["tail_tip"])
        t1 = _bone("Tail.01", tb, tb.lerp(tt, 0.5), hips, roll_z=(0, 0, 1))
        _bone("Tail.02", tb.lerp(tt, 0.5), tt, t1, connect=True, roll_z=(0, 0, 1))
        for side in ("L", "R"):
            w1 = _bone(f"WingInner.{side}", landmarks[f"wing_sh_{side}"], landmarks[f"wing_mid_{side}"], spine, roll_z=(0, 0, 1))
            _bone(f"WingOuter.{side}", landmarks[f"wing_mid_{side}"], landmarks[f"wing_tip_{side}"], w1, connect=True, roll_z=(0, 0, 1))
            lu = _bone(f"UpperLeg.{side}", landmarks[f"leg_upper_{side}"], landmarks[f"leg_lower_{side}"], hips, roll_z=(0, -1, 0))
            _bone(f"LowerLeg.{side}", landmarks[f"leg_lower_{side}"], landmarks[f"leg_foot_{side}"], lu, connect=True, roll_z=(0, -1, 0))
            limits.extend([
                (f"WingOuter.{side}", -85, 85, -35, 35, -75, 75),
                (f"LowerLeg.{side}", -135, 10, -12, 12, -12, 12),
            ])

    bpy.ops.object.mode_set(mode="OBJECT")

    # Configure Pose Bone rotation modes, anatomical Limit Rotation locks, Twist drivers, and IK
    pbones = arm_obj.pose.bones
    for pb in pbones:
        pb.rotation_mode = "XYZ"

    for bname, x0, x1, y0, y1, z0, z1 in limits:
        if bname not in pbones:
            continue
        pb = pbones[bname]
        con = pb.constraints.new("LIMIT_ROTATION")
        con.name = "AnatomicalLimit"
        con.owner_space = "LOCAL"
        con.use_limit_x = con.use_limit_y = con.use_limit_z = True
        con.min_x, con.max_x = math.radians(x0), math.radians(x1)
        con.min_y, con.max_y = math.radians(y0), math.radians(y1)
        con.min_z, con.max_z = math.radians(z0), math.radians(z1)
        con.use_transform_limit = True
        # Lock IK solver DoFs identically so IK poses respect the same joint limits
        pb.use_ik_limit_x = pb.use_ik_limit_y = pb.use_ik_limit_z = True
        pb.ik_min_x, pb.ik_max_x = math.radians(x0), math.radians(x1)
        pb.ik_min_y, pb.ik_max_y = math.radians(y0), math.radians(y1)
        pb.ik_min_z, pb.ik_max_z = math.radians(z0), math.radians(z1)

    for twist_b, drv_b, factor in twists:
        if twist_b in pbones and drv_b in pbones:
            con = pbones[twist_b].constraints.new("COPY_ROTATION")
            con.name = "TwistShare"
            con.target = arm_obj
            con.subtarget = drv_b
            con.target_space = "LOCAL"
            con.owner_space = "LOCAL"
            con.use_x = False
            con.use_y = True
            con.use_z = False
            con.influence = abs(factor)
            con.invert_y = factor < 0

    for end_b, ik_b, pole_b, clen, pang in ik_specs:
        if end_b in pbones and ik_b in pbones:
            con = pbones[end_b].constraints.new("IK")
            con.name = "LimbIK"
            con.target = arm_obj
            con.subtarget = ik_b
            con.pole_target = arm_obj
            con.pole_subtarget = pole_b
            con.pole_angle = math.radians(pang)
            con.chain_count = clen

    return arm_obj, {
        "kind": kind,
        "bones": len(arm_data.bones),
        "deform_bones": sum(1 for b in arm_data.bones if b.use_deform),
        "limits": len(limits),
        "twist_bones": len(twists),
        "ik_chains": len(ik_specs),
    }
