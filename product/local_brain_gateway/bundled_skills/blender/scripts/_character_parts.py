# Anatomical muscle-group primitives, creature builders, and modular equipment helpers
# used by character_base.py. Kept separate so each script stays focused and concise.
import math

import bmesh
import bpy
import mathutils


def make_pbr_material(name, base_color=(0.76, 0.58, 0.46, 1.0), roughness=0.52, metallic=0.0):
    """Create or update a Principled BSDF material without triggering Blender 5/6 deprecation warnings."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    if getattr(mat, "node_tree", None) is None:
        mat.use_nodes = True
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    rgba = tuple(base_color[:3]) + (base_color[3] if len(base_color) > 3 else 1.0,)
    if "Base Color" in bsdf.inputs:
        bsdf.inputs["Base Color"].default_value = rgba
    if "Roughness" in bsdf.inputs:
        bsdf.inputs["Roughness"].default_value = float(roughness)
    if "Metallic" in bsdf.inputs:
        bsdf.inputs["Metallic"].default_value = float(metallic)
    return mat


def loft_tube(name, sections, n=14, cap_start=True, cap_end=True):
    """Create a closed watertight quad manifold along `sections` [(pos, rx, ry), ...]
    with parallel-transport frames so curved limbs never twist."""
    bm = bmesh.new()
    rings = []
    p_first = mathutils.Vector(sections[0][0])
    p_second = mathutils.Vector(sections[min(1, len(sections) - 1)][0])
    init_dir = (p_second - p_first)
    prev_axis = init_dir.normalized() if init_dir.length > 1e-6 else mathutils.Vector((0, 0, 1))
    ref = mathutils.Vector((0, -1, 0)) if abs(prev_axis.y) < 0.9 else mathutils.Vector((1, 0, 0))
    prev_u = ref.cross(prev_axis).normalized()

    for idx, sec in enumerate(sections):
        pos = mathutils.Vector(sec[0])
        rx, ry = float(sec[1]), float(sec[2])
        asym_f = float(sec[3]) if len(sec) > 3 else 1.0
        asym_b = float(sec[4]) if len(sec) > 4 else 1.0
        p_prev = mathutils.Vector(sections[max(0, idx - 1)][0])
        p_next = mathutils.Vector(sections[min(len(sections) - 1, idx + 1)][0])
        tangent = p_next - p_prev
        cur_axis = tangent.normalized() if tangent.length > 1e-6 else prev_axis
        rot_q = prev_axis.rotation_difference(cur_axis)
        cur_u = (rot_q @ prev_u).normalized()
        cur_v = cur_axis.cross(cur_u).normalized()
        prev_axis, prev_u = cur_axis, cur_u

        ring = []
        for i in range(n):
            ang = 2.0 * math.pi * i / n
            ca, sa = math.cos(ang), math.sin(ang)
            sy = asym_f if sa < 0 else asym_b
            ring.append(bm.verts.new(pos + cur_u * (ca * rx) + cur_v * (sa * ry * sy)))
        rings.append((pos, cur_axis, rx, ry, ring))

    for i in range(len(rings) - 1):
        r1, r2 = rings[i][4], rings[i + 1][4]
        for j in range(n):
            k = (j + 1) % n
            bm.faces.new((r1[j], r1[k], r2[k], r2[j]))

    if cap_start:
        p0, ax0, rx0, ry0, r0 = rings[0]
        pole0 = bm.verts.new(p0 - ax0 * (min(rx0, ry0) * 0.48))
        for j in range(n):
            bm.faces.new((r0[(j + 1) % n], r0[j], pole0))
    if cap_end:
        p1, ax1, rx1, ry1, r1 = rings[-1]
        pole1 = bm.verts.new(p1 + ax1 * (min(rx1, ry1) * 0.48))
        for j in range(n):
            bm.faces.new((r1[j], r1[(j + 1) % n], pole1))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def fuse_sculpt_to_quads(name, parts, voxel_size, smooth_iters=5, flatten_sole_z=0.0):
    """Join overlapping anatomical muscle volumes and run Blender's native Voxel Pure-Quad Remesh
    + surface relaxation so shoulders, armpits, groin and joints fuse into a single seamless,
    watertight, twist-free quad manifold ready for clean skinning."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name

    remesh = obj.modifiers.new("QuadFusion", "REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = float(voxel_size)
    remesh.adaptivity = 0.0
    remesh.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=remesh.name)

    if smooth_iters > 0:
        sm = obj.modifiers.new("SkinRelax", "SMOOTH")
        sm.factor = 0.48
        sm.iterations = int(smooth_iters)
        bpy.ops.object.modifier_apply(modifier=sm.name)

    verts = obj.data.vertices
    if verts:
        z0 = min(v.co.z for v in verts)
        for v in verts:
            v.co.z -= z0
            if flatten_sole_z > 0 and v.co.z < flatten_sole_z:
                v.co.z *= 0.2
        z1 = min(v.co.z for v in verts)
        for v in verts:
            v.co.z -= z1
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def build_sculpted_biped(cfg, height):
    """Sculpt anatomical muscle volumes (torso, pectorals, trapezius, deltoids, arms, palms/thumbs,
    glutes, thighs, calves, planted feet, head with nose/brow/ears) facing -Y, then fuse into one
    clean pure-quad manifold."""
    scale = height / cfg["height"]
    h = height
    head_h = h * cfg["head_ratio"]
    neck_base_z = h - head_h - h * 0.036
    shoulder_z = neck_base_z - h * 0.034
    chest_z = shoulder_z - h * 0.080
    waist_z = h * 0.575 if cfg["head_ratio"] < 0.22 else h * 0.44
    hips_z = h * 0.500 if cfg["head_ratio"] < 0.22 else h * 0.37
    crotch_z = hips_z - h * 0.042

    sw = cfg["shoulder_w"] * scale
    chest_rx, chest_ry = cfg["chest_rx"] * scale, cfg["chest_ry"] * scale
    waist_rx, waist_ry = cfg["waist_rx"] * scale, cfg["waist_ry"] * scale
    hip_rx, hip_ry = cfg["hip_rx"] * scale, cfg["hip_ry"] * scale
    leg_x = cfg["leg_split_x"] * scale
    thigh_r = cfg["thigh_r"] * scale
    calf_r = cfg["calf_r"] * scale
    foot_len = cfg["foot_len"] * scale
    arm_len = cfg["arm_len"] * scale
    arm_r = cfg["arm_r"] * scale

    parts = []
    head_r = head_h * 0.45
    jaw_z = neck_base_z + h * 0.036

    # 1. Core torso + neck + cranium column
    parts.append(loft_tube("TorsoCore", [
        ((0.0, 0.006 * scale, crotch_z), hip_rx * 0.80, hip_ry * 0.86),
        ((0.0, 0.010 * scale, hips_z), hip_rx, hip_ry),
        ((0.0, -0.004 * scale, waist_z), waist_rx, waist_ry),
        ((0.0, -0.012 * scale, chest_z), chest_rx, chest_ry),
        ((0.0, -0.006 * scale, shoulder_z), sw * 0.86, chest_ry * 0.90),
        ((0.0, 0.002 * scale, neck_base_z), head_r * 0.46, head_r * 0.46),
        ((0.0, 0.000, (neck_base_z + jaw_z) * 0.5), head_r * 0.43, head_r * 0.44),
        ((0.0, -0.008 * scale, jaw_z), head_r * 0.52, head_r * 0.56),
        ((0.0, -0.018 * scale, jaw_z + head_h * 0.22), head_r * 0.78, head_r * 0.88),
        ((0.0, -0.012 * scale, jaw_z + head_h * 0.54), head_r * 0.90, head_r * 1.02),
        ((0.0, 0.004 * scale, jaw_z + head_h * 0.80), head_r * 0.84, head_r * 0.96),
        ((0.0, 0.010 * scale, h - head_h * 0.04), head_r * 0.52, head_r * 0.62),
    ], n=16))

    # Nose bridge & Ears so front (-Y) vs back (+Y) is unmistakable at a glance
    parts.append(loft_tube("NoseBridge", [
        ((0.0, -head_r * 0.92, jaw_z + head_h * 0.58), head_r * 0.13, head_r * 0.14),
        ((0.0, -head_r * 1.14, jaw_z + head_h * 0.40), head_r * 0.15, head_r * 0.16),
    ], n=8))
    for sign in (1, -1):
        parts.append(loft_tube(f"Ear_{sign}", [
            ((sign * head_r * 0.88, 0.005 * scale, jaw_z + head_h * 0.40), head_r * 0.10, head_r * 0.18),
            ((sign * head_r * 0.98, 0.012 * scale, jaw_z + head_h * 0.52), head_r * 0.09, head_r * 0.20),
        ], n=8))
        # Pectoral & Trapezius/Clavicle bridge into shoulder
        parts.append(loft_tube(f"Pec_{sign}", [
            ((sign * chest_rx * 0.18, -chest_ry * 0.62, chest_z - h * 0.01), chest_rx * 0.36, chest_ry * 0.48),
            ((sign * sw * 0.86, -0.008 * scale, shoulder_z - h * 0.012), arm_r * 1.24, arm_r * 1.16),
        ], n=12))
        parts.append(loft_tube(f"Trap_{sign}", [
            ((sign * head_r * 0.35, 0.012 * scale, neck_base_z + h * 0.01), arm_r * 0.72, arm_r * 0.75),
            ((sign * sw * 0.82, 0.004 * scale, shoulder_z), arm_r * 1.12, arm_r * 1.05),
        ], n=10))
        # Glute bridge into hip
        parts.append(loft_tube(f"Glute_{sign}", [
            ((sign * leg_x * 0.68, hip_ry * 0.38, hips_z + h * 0.01), thigh_r * 0.95, thigh_r * 1.02),
            ((sign * leg_x * 0.96, 0.016 * scale, crotch_z), thigh_r * 1.06, thigh_r * 1.08),
        ], n=12))

    landmarks = {
        "hips": [0.0, float(0.008 * scale), float(hips_z)],
        "spine": [0.0, float(-0.004 * scale), float(waist_z)],
        "chest": [0.0, float(-0.010 * scale), float(chest_z)],
        "neck": [0.0, float(0.002 * scale), float(neck_base_z)],
        "head": [0.0, float(-0.006 * scale), float(jaw_z)],
        "head_top": [0.0, 0.0, float(h)],
    }

    # 2. Arms in relaxed 32-deg A-pose with slight +Y elbow pre-bend & distinct thumb + palm
    angle = math.radians(32.0)
    for sign, side in ((1, "L"), (-1, "R")):
        dx, dz = sign * math.cos(angle), -math.sin(angle)
        sh_pt = mathutils.Vector((sign * sw * 0.92, -0.006 * scale, shoulder_z - h * 0.012))
        elbow_pt = sh_pt + mathutils.Vector((dx * arm_len * 0.46, 0.026 * scale, dz * arm_len * 0.46))
        wrist_pt = elbow_pt + mathutils.Vector((dx * arm_len * 0.42, -0.020 * scale, dz * arm_len * 0.42))
        hand_tip = wrist_pt + mathutils.Vector((dx * arm_len * 0.18, -0.010 * scale, dz * arm_len * 0.18))

        parts.append(loft_tube(f"Arm_{side}", [
            (sh_pt - mathutils.Vector((sign * arm_r * 0.4, 0, -arm_r * 0.2)), arm_r * 1.28, arm_r * 1.20),
            (sh_pt.lerp(elbow_pt, 0.25), arm_r * 1.15, arm_r * 1.10),
            (sh_pt.lerp(elbow_pt, 0.58), arm_r * 1.02, arm_r * 0.98),
            (elbow_pt, arm_r * 0.85, arm_r * 0.86),
            (elbow_pt.lerp(wrist_pt, 0.32), arm_r * 0.92, arm_r * 0.88),
            (elbow_pt.lerp(wrist_pt, 0.75), arm_r * 0.72, arm_r * 0.68),
            (wrist_pt, arm_r * 0.62, arm_r * 0.52),
            (wrist_pt.lerp(hand_tip, 0.55), arm_r * 0.80, arm_r * 0.40),
            (hand_tip, arm_r * 0.56, arm_r * 0.28),
        ], n=14))
        # Thumb splaying slightly forward (-Y)
        thumb_base = wrist_pt.lerp(hand_tip, 0.25) + mathutils.Vector((0, -arm_r * 0.45, 0))
        thumb_tip = thumb_base + mathutils.Vector((dx * arm_len * 0.08, -arm_r * 0.85, dz * arm_len * 0.06))
        parts.append(loft_tube(f"Thumb_{side}", [
            (thumb_base, arm_r * 0.34, arm_r * 0.34),
            (thumb_tip, arm_r * 0.24, arm_r * 0.24),
        ], n=8))

        landmarks[f"shoulder_{side}"] = [float(sign * sw * 0.46), float(-0.006 * scale), float(shoulder_z)]
        landmarks[f"upper_arm_{side}"] = [float(v) for v in sh_pt]
        landmarks[f"forearm_{side}"] = [float(v) for v in elbow_pt]
        landmarks[f"hand_{side}"] = [float(v) for v in wrist_pt]
        landmarks[f"hand_tip_{side}"] = [float(v) for v in hand_tip]

    # 3. Legs with slight -Y knee pre-bend, sculpted gastrocnemius calf belly, and planted feet
    ankle_z = max(0.072 * scale, h * 0.050)
    knee_z = (crotch_z + ankle_z) * 0.51
    for sign, side in ((1, "L"), (-1, "R")):
        hip_pt = mathutils.Vector((sign * leg_x, 0.006 * scale, crotch_z + h * 0.025))
        knee_pt = mathutils.Vector((sign * leg_x * 0.96, -0.026 * scale, knee_z))
        calf_hi = mathutils.Vector((sign * leg_x * 0.95, 0.018 * scale, ankle_z + (knee_z - ankle_z) * 0.64))
        ankle_pt = mathutils.Vector((sign * leg_x * 0.94, 0.008 * scale, ankle_z))
        heel_pt = mathutils.Vector((sign * leg_x * 0.94, 0.045 * scale, ankle_z * 0.38))
        ball_pt = mathutils.Vector((sign * leg_x * 0.95, -foot_len * 0.56, ankle_z * 0.36))
        toe_pt = mathutils.Vector((sign * leg_x * 0.95, -foot_len * 0.86, ankle_z * 0.24))

        parts.append(loft_tube(f"Leg_{side}", [
            (hip_pt, thigh_r * 1.12, thigh_r * 1.14),
            (hip_pt.lerp(knee_pt, 0.45), thigh_r * 1.00, thigh_r * 1.04),
            (hip_pt.lerp(knee_pt, 0.82), thigh_r * 0.82, thigh_r * 0.84),
            (knee_pt, thigh_r * 0.78, thigh_r * 0.82),
            (calf_hi, calf_r * 1.06, calf_r * 1.16),
            (ankle_pt + mathutils.Vector((0, 0, 0.05 * scale)), calf_r * 0.70, calf_r * 0.74),
            (ankle_pt, calf_r * 0.62, calf_r * 0.68),
            ((ankle_pt + heel_pt) * 0.5, calf_r * 0.68, calf_r * 0.72),
        ], n=14))
        parts.append(loft_tube(f"Foot_{side}", [
            (heel_pt, calf_r * 0.68, ankle_z * 0.38),
            (ball_pt, calf_r * 0.78, ankle_z * 0.36),
            (toe_pt, calf_r * 0.66, ankle_z * 0.24),
        ], n=12))

        landmarks[f"thigh_{side}"] = [float(sign * leg_x), float(0.006 * scale), float(crotch_z)]
        landmarks[f"shin_{side}"] = [float(v) for v in knee_pt]
        landmarks[f"foot_{side}"] = [float(v) for v in ankle_pt]
        landmarks[f"toe_{side}"] = [float(v) for v in ball_pt]
        landmarks[f"toe_tip_{side}"] = [float(sign * leg_x * 0.95), float(-foot_len * 0.92), 0.0]

    # Voxel quad fusion: ~4.5k-6.5k clean uniform quads, 0 armpit/groin artifacts!
    voxel = max(0.012, h * 0.0115)
    body = fuse_sculpt_to_quads("CharacterBody", parts, voxel_size=voxel, smooth_iters=5, flatten_sole_z=ankle_z * 0.20)
    return body, landmarks


def build_creature(kind, height):
    """Build quadruped, arachnid, or winged_drake fused pure-quad creature mesh + landmarks."""
    parts = []
    if kind == "quadruped":
        s = height / 1.10
        parts.append(loft_tube("QuadBody", [
            ((0.0, 0.48 * s, 0.68 * s), 0.11 * s, 0.12 * s),
            ((0.0, 0.28 * s, 0.70 * s), 0.14 * s, 0.15 * s),
            ((0.0, 0.02 * s, 0.67 * s), 0.13 * s, 0.15 * s),
            ((0.0, -0.26 * s, 0.70 * s), 0.16 * s, 0.20 * s),
            ((0.0, -0.44 * s, 0.76 * s), 0.13 * s, 0.15 * s),
            ((0.0, -0.56 * s, 0.90 * s), 0.10 * s, 0.11 * s),
            ((0.0, -0.66 * s, 0.98 * s), 0.115 * s, 0.12 * s),
            ((0.0, -0.82 * s, 0.94 * s), 0.068 * s, 0.072 * s),
            ((0.0, -0.92 * s, 0.92 * s), 0.042 * s, 0.045 * s),
        ], n=14))
        for sign in (1, -1):
            parts.append(loft_tube(f"Ear_{sign}", [
                ((sign * 0.065 * s, -0.63 * s, 1.05 * s), 0.034 * s, 0.026 * s),
                ((sign * 0.085 * s, -0.61 * s, 1.16 * s), 0.016 * s, 0.014 * s),
            ], n=8))
        parts.append(loft_tube("Tail", [
            ((0.0, 0.46 * s, 0.68 * s), 0.055 * s, 0.055 * s),
            ((0.0, 0.64 * s, 0.64 * s), 0.046 * s, 0.046 * s),
            ((0.0, 0.80 * s, 0.56 * s), 0.038 * s, 0.038 * s),
            ((0.0, 0.94 * s, 0.50 * s), 0.024 * s, 0.024 * s),
        ], n=10))
        landmarks = {
            "kind": "quadruped",
            "hips": [0.0, 0.36 * s, 0.69 * s], "spine": [0.0, 0.04 * s, 0.68 * s],
            "chest": [0.0, -0.28 * s, 0.70 * s], "neck": [0.0, -0.44 * s, 0.76 * s],
            "head": [0.0, -0.64 * s, 0.96 * s], "head_top": [0.0, -0.92 * s, 0.92 * s],
            "tail_base": [0.0, 0.48 * s, 0.68 * s], "tail_tip": [0.0, 0.94 * s, 0.50 * s],
        }
        for sign, side in ((1, "L"), (-1, "R")):
            fx = sign * 0.135 * s
            parts.append(loft_tube(f"FrontLeg_{side}", [
                ((fx * 0.85, -0.28 * s, 0.68 * s), 0.082 * s, 0.092 * s),
                ((fx, -0.24 * s, 0.36 * s), 0.052 * s, 0.056 * s),
                ((fx, -0.27 * s, 0.06 * s), 0.042 * s, 0.046 * s),
                ((fx, -0.34 * s, 0.025 * s), 0.050 * s, 0.028 * s),
            ], n=10))
            landmarks[f"front_upper_{side}"] = [fx, -0.28 * s, 0.64 * s]
            landmarks[f"front_lower_{side}"] = [fx, -0.24 * s, 0.36 * s]
            landmarks[f"front_paw_{side}"] = [fx, -0.27 * s, 0.06 * s]
            landmarks[f"front_tip_{side}"] = [fx, -0.34 * s, 0.0]

            bx = sign * 0.135 * s
            parts.append(loft_tube(f"BackLeg_{side}", [
                ((bx * 0.85, 0.34 * s, 0.68 * s), 0.092 * s, 0.105 * s),
                ((bx, 0.30 * s, 0.40 * s), 0.062 * s, 0.068 * s),
                ((bx, 0.40 * s, 0.24 * s), 0.048 * s, 0.052 * s),
                ((bx, 0.35 * s, 0.07 * s), 0.040 * s, 0.044 * s),
                ((bx, 0.28 * s, 0.025 * s), 0.050 * s, 0.028 * s),
            ], n=10))
            landmarks[f"back_upper_{side}"] = [bx, 0.34 * s, 0.64 * s]
            landmarks[f"back_lower_{side}"] = [bx, 0.30 * s, 0.40 * s]
            landmarks[f"back_hock_{side}"] = [bx, 0.40 * s, 0.24 * s]
            landmarks[f"back_paw_{side}"] = [bx, 0.28 * s, 0.02 * s]
        body = fuse_sculpt_to_quads("CharacterBody", parts, voxel_size=0.014 * s, smooth_iters=4, flatten_sole_z=0.02 * s)
        return body, landmarks

    if kind == "arachnid":
        s = height / 0.95
        parts.append(loft_tube("Cephalothorax", [
            ((0.0, 0.08 * s, 0.44 * s), 0.16 * s, 0.13 * s),
            ((0.0, -0.14 * s, 0.45 * s), 0.22 * s, 0.17 * s),
            ((0.0, -0.34 * s, 0.43 * s), 0.15 * s, 0.13 * s),
        ], n=14))
        parts.append(loft_tube("Abdomen", [
            ((0.0, 0.06 * s, 0.45 * s), 0.15 * s, 0.14 * s),
            ((0.0, 0.36 * s, 0.56 * s), 0.30 * s, 0.27 * s),
            ((0.0, 0.66 * s, 0.54 * s), 0.24 * s, 0.22 * s),
            ((0.0, 0.82 * s, 0.46 * s), 0.09 * s, 0.09 * s),
        ], n=14))
        for sign in (1, -1):
            parts.append(loft_tube(f"Fang_{sign}", [
                ((sign * 0.065 * s, -0.32 * s, 0.42 * s), 0.042 * s, 0.042 * s),
                ((sign * 0.045 * s, -0.46 * s, 0.30 * s), 0.018 * s, 0.018 * s),
            ], n=8))
        landmarks = {
            "kind": "arachnid",
            "hips": [0.0, -0.10 * s, 0.44 * s],
            "abdomen": [0.0, 0.46 * s, 0.55 * s],
            "head": [0.0, -0.34 * s, 0.43 * s],
        }
        leg_y_offsets = [-0.26, -0.15, -0.04, 0.07]
        leg_yaw_deg = [-42.0, -14.0, 16.0, 46.0]
        for idx in range(4):
            y0 = leg_y_offsets[idx] * s
            yaw = math.radians(leg_yaw_deg[idx])
            for sign, side in ((1, "L"), (-1, "R")):
                dir_x, dir_y = sign * math.cos(yaw), math.sin(yaw)
                coxa = (sign * 0.16 * s, y0, 0.43 * s)
                knee = (coxa[0] + dir_x * 0.36 * s, coxa[1] + dir_y * 0.36 * s, 0.82 * s)
                mid = (coxa[0] + dir_x * 0.58 * s, coxa[1] + dir_y * 0.58 * s, 0.42 * s)
                tip = (coxa[0] + dir_x * 0.70 * s, coxa[1] + dir_y * 0.70 * s, 0.015 * s)
                parts.append(loft_tube(f"Leg_{idx+1}_{side}", [
                    (coxa, 0.046 * s, 0.046 * s),
                    (knee, 0.038 * s, 0.038 * s),
                    (mid, 0.028 * s, 0.028 * s),
                    (tip, 0.018 * s, 0.018 * s),
                ], n=10))
                landmarks[f"leg_{idx+1}_coxa_{side}"] = list(coxa)
                landmarks[f"leg_{idx+1}_knee_{side}"] = list(knee)
                landmarks[f"leg_{idx+1}_tip_{side}"] = [tip[0], tip[1], 0.0]
        body = fuse_sculpt_to_quads("CharacterBody", parts, voxel_size=0.020 * s, smooth_iters=3, flatten_sole_z=0.012 * s)
        return body, landmarks

    if kind == "winged_drake":
        s = height / 1.65
        parts.append(loft_tube("DrakeBody", [
            ((0.0, 1.35 * s, 0.28 * s), 0.030 * s, 0.030 * s),
            ((0.0, 0.92 * s, 0.42 * s), 0.070 * s, 0.075 * s),
            ((0.0, 0.46 * s, 0.64 * s), 0.15 * s, 0.16 * s),
            ((0.0, 0.08 * s, 0.78 * s), 0.22 * s, 0.23 * s),
            ((0.0, -0.22 * s, 1.02 * s), 0.14 * s, 0.15 * s),
            ((0.0, -0.42 * s, 1.34 * s), 0.105 * s, 0.115 * s),
            ((0.0, -0.58 * s, 1.50 * s), 0.135 * s, 0.125 * s),
            ((0.0, -0.84 * s, 1.44 * s), 0.078 * s, 0.070 * s),
        ], n=14))
        for sign, side in ((1, "L"), (-1, "R")):
            parts.append(loft_tube(f"Horn_{side}", [
                ((sign * 0.08 * s, -0.54 * s, 1.54 * s), 0.036 * s, 0.036 * s),
                ((sign * 0.15 * s, -0.32 * s, 1.68 * s), 0.016 * s, 0.016 * s),
            ], n=8))
            hx = sign * 0.18 * s
            parts.append(loft_tube(f"HindLeg_{side}", [
                ((hx * 0.85, 0.40 * s, 0.64 * s), 0.115 * s, 0.125 * s),
                ((hx, 0.30 * s, 0.36 * s), 0.078 * s, 0.082 * s),
                ((hx, 0.44 * s, 0.20 * s), 0.058 * s, 0.062 * s),
                ((hx, 0.26 * s, 0.03 * s), 0.088 * s, 0.038 * s),
            ], n=10))
            parts.append(loft_tube(f"Wing_{side}", [
                ((sign * 0.16 * s, 0.04 * s, 0.86 * s), 0.060 * s, 0.19 * s),
                ((sign * 0.64 * s, -0.10 * s, 1.18 * s), 0.045 * s, 0.30 * s),
                ((sign * 1.28 * s, 0.06 * s, 1.08 * s), 0.025 * s, 0.17 * s),
            ], n=12))
        landmarks = {
            "kind": "winged_drake",
            "hips": [0.0, 0.44 * s, 0.64 * s], "spine": [0.0, 0.08 * s, 0.78 * s],
            "neck": [0.0, -0.22 * s, 1.02 * s], "head": [0.0, -0.58 * s, 1.50 * s],
            "tail_base": [0.0, 0.56 * s, 0.58 * s], "tail_tip": [0.0, 1.35 * s, 0.28 * s],
            "wing_sh_L": [0.18 * s, 0.04 * s, 0.88 * s], "wing_mid_L": [0.64 * s, -0.10 * s, 1.18 * s],
            "wing_tip_L": [1.28 * s, 0.06 * s, 1.08 * s],
            "wing_sh_R": [-0.18 * s, 0.04 * s, 0.88 * s], "wing_mid_R": [-0.64 * s, -0.10 * s, 1.18 * s],
            "wing_tip_R": [-1.28 * s, 0.06 * s, 1.08 * s],
            "leg_upper_L": [0.18 * s, 0.40 * s, 0.62 * s], "leg_lower_L": [0.18 * s, 0.30 * s, 0.36 * s],
            "leg_foot_L": [0.18 * s, 0.26 * s, 0.02 * s],
            "leg_upper_R": [-0.18 * s, 0.40 * s, 0.62 * s], "leg_lower_R": [-0.18 * s, 0.30 * s, 0.36 * s],
            "leg_foot_R": [-0.18 * s, 0.26 * s, 0.02 * s],
        }
        body = fuse_sculpt_to_quads("CharacterBody", parts, voxel_size=0.018 * s, smooth_iters=4, flatten_sole_z=0.02 * s)
        return body, landmarks

    raise ValueError(f"Unsupported creature kind {kind!r}")


def attach_to_bone(item_obj, arm_obj, bone_name, offset=None, rotation_deg=None):
    """Rigidly mount a hard-surface prop (sword, staff, helmet, shield, pauldron) to `bone_name`
    so it follows the joint with zero rubbery skin deformation. If `offset` is None, preserves
    the prop's current world transform relative to the bone."""
    if bone_name not in arm_obj.data.bones:
        raise ValueError(f"Bone {bone_name!r} not in {arm_obj.name}; available: {[b.name for b in arm_obj.data.bones]}")
    for m in list(item_obj.modifiers):
        if m.type == "ARMATURE":
            item_obj.modifiers.remove(m)
    mw = item_obj.matrix_world.copy()
    item_obj.parent = arm_obj
    item_obj.parent_type = "BONE"
    item_obj.parent_bone = bone_name
    if offset is None and rotation_deg is None:
        item_obj.matrix_world = mw
    else:
        blen = arm_obj.data.bones[bone_name].length
        ofs = offset or (0.0, 0.0, 0.0)
        rot = rotation_deg or (0.0, 0.0, 0.0)
        item_obj.location = (ofs[0], ofs[1] - blen * 0.5, ofs[2])
        item_obj.rotation_mode = "XYZ"
        item_obj.rotation_euler = tuple(math.radians(a) for a in rot)
    return item_obj


def bind_garment(garment_obj, body_obj, arm_obj, push_out=0.003):
    """Transfer clean skinning weights from `body_obj` to fitted armor/clothing (`garment_obj`)
    via DataTransfer, avoiding Bone Heat failures and joint poke-through."""
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    if garment_obj.data.users > 1:
        garment_obj.data = garment_obj.data.copy()
    bpy.ops.object.select_all(action="DESELECT")
    garment_obj.select_set(True)
    bpy.context.view_layer.objects.active = garment_obj

    if push_out > 0:
        for v in garment_obj.data.vertices:
            v.co += v.normal * float(push_out)
        garment_obj.data.update()

    existing = {vg.name for vg in garment_obj.vertex_groups}
    for vg in body_obj.vertex_groups:
        if vg.name not in existing:
            garment_obj.vertex_groups.new(name=vg.name)

    dt = garment_obj.modifiers.new("TransferWeights", "DATA_TRANSFER")
    dt.object = body_obj
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"
    bpy.context.view_layer.objects.active = garment_obj
    bpy.ops.object.datalayout_transfer(modifier=dt.name)
    if garment_obj.data.shape_keys is None:
        bpy.ops.object.modifier_apply(modifier=dt.name)

    arm_mod = next((m for m in garment_obj.modifiers if m.type == "ARMATURE"), None)
    if arm_mod is None:
        arm_mod = garment_obj.modifiers.new("Armature", "ARMATURE")
    arm_mod.object = arm_obj
    arm_mod.use_deform_preserve_volume = True
    mw = garment_obj.matrix_world.copy()
    garment_obj.parent = arm_obj
    garment_obj.matrix_world = mw
    return garment_obj


def add_preset_gear(landmarks, gear_list):
    """Build clean modular game equipment (open-faced crest helmet, layered pauldrons, cape,
    staff, sword, greatsword, shield) and auto-mount to Armature if already present."""
    created = []
    if landmarks.get("kind", "biped") != "biped":
        return created
    h = landmarks["head_top"][2]
    arm_obj = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    metal_mat = make_pbr_material("ArmorSteel", (0.50, 0.54, 0.60, 1.0), roughness=0.26, metallic=0.88)
    gold_mat = make_pbr_material("ArmorGold", (0.86, 0.66, 0.22, 1.0), roughness=0.28, metallic=0.90)
    cloth_mat = make_pbr_material("HeroCloth", (0.68, 0.13, 0.13, 1.0), roughness=0.78, metallic=0.0)
    wood_mat = make_pbr_material("WeaponGrip", (0.28, 0.17, 0.09, 1.0), roughness=0.68, metallic=0.05)

    for raw in gear_list:
        item = raw.strip().lower()
        if not item:
            continue
        if item == "helmet":
            # Open-face battle helm with crest (sits above brow & back of skull so face stays visible!)
            hd = landmarks["head"]
            ht = landmarks["head_top"][2]
            hr = (ht - hd[2]) * 0.55
            helm = loft_tube("Gear_Helmet", [
                ((0.0, hd[1] + hr * 0.20, hd[2] + hr * 0.85), hr * 1.06, hr * 0.98),
                ((0.0, hd[1] + hr * 0.05, hd[2] + hr * 1.30), hr * 1.04, hr * 1.12),
                ((0.0, hd[1] + hr * 0.12, ht + hr * 0.22), hr * 0.32, hr * 0.96),
            ], n=14)
            helm.data.materials.append(metal_mat)
            helm["openlumind_socket"] = "Head"
            if arm_obj and "Head" in arm_obj.data.bones:
                attach_to_bone(helm, arm_obj, "Head")
            created.append(helm)

        elif item == "pauldrons":
            for side in ("L", "R"):
                sh = landmarks[f"upper_arm_{side}"]
                sign = 1 if side == "L" else -1
                pld = loft_tube(f"Gear_Pauldron_{side}", [
                    ((sh[0] - sign * 0.028 * h, sh[1], sh[2] + 0.032 * h), 0.050 * h, 0.068 * h),
                    ((sh[0] + sign * 0.032 * h, sh[1], sh[2] + 0.010 * h), 0.064 * h, 0.078 * h),
                    ((sh[0] + sign * 0.052 * h, sh[1], sh[2] - 0.028 * h), 0.044 * h, 0.058 * h),
                ], n=12)
                pld.data.materials.append(gold_mat)
                pld["openlumind_socket"] = f"UpperArm.{side}"
                if arm_obj and f"UpperArm.{side}" in arm_obj.data.bones:
                    attach_to_bone(pld, arm_obj, f"UpperArm.{side}")
                created.append(pld)

        elif item == "cape":
            ch = landmarks["chest"]
            sh_z = landmarks["shoulder_L"][2]
            w_top = abs(landmarks["upper_arm_L"][0]) * 0.86
            w_bot = w_top * 1.40
            z_bot = h * 0.16
            bm = bmesh.new()
            rows, cols = 8, 7
            grid = []
            for r in range(rows):
                t = r / (rows - 1)
                z = sh_z * (1 - t) + z_bot * t
                w = w_top * (1 - t) + w_bot * t
                y = ch[1] + 0.078 * h + (0.048 * h * t) + 0.008 * h * math.sin(t * math.pi)
                row_v = []
                for c in range(cols):
                    u = (c / (cols - 1)) * 2.0 - 1.0
                    fold = 0.009 * h * math.cos(u * math.pi * 2.0) * t
                    row_v.append(bm.verts.new((u * w, y + fold, z)))
                grid.append(row_v)
            for r in range(rows - 1):
                for c in range(cols - 1):
                    bm.faces.new((grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            cmesh = bpy.data.meshes.new("Gear_Cape")
            bm.to_mesh(cmesh)
            bm.free()
            for p in cmesh.polygons:
                p.use_smooth = True
            cape = bpy.data.objects.new("Gear_Cape", cmesh)
            bpy.context.scene.collection.objects.link(cape)
            solid = cape.modifiers.new("Solidify", "SOLIDIFY")
            solid.thickness = 0.005 * h
            bpy.context.view_layer.objects.active = cape
            bpy.ops.object.modifier_apply(modifier=solid.name)
            cape.data.materials.append(cloth_mat)
            cape["openlumind_cape_top_z"] = float(sh_z)
            cape["openlumind_cape_bot_z"] = float(z_bot)
            created.append(cape)

        elif item.startswith("weapon:"):
            wkind = item.split(":", 1)[1]
            hand = mathutils.Vector(landmarks["hand_R"])
            tip = mathutils.Vector(landmarks["hand_tip_R"])
            grip = hand.lerp(tip, 0.45)
            socket_bone = "Hand.R"
            if wkind == "staff":
                wep = loft_tube("Gear_Staff", [
                    (grip + mathutils.Vector((0, 0.42 * h, -0.26 * h)), 0.016 * h, 0.016 * h),
                    (grip + mathutils.Vector((0, 0.30 * h, -0.18 * h)), 0.012 * h, 0.012 * h),
                    (grip, 0.012 * h, 0.012 * h),
                    (grip + mathutils.Vector((0, -0.48 * h, 0.30 * h)), 0.013 * h, 0.013 * h),
                    (grip + mathutils.Vector((0, -0.66 * h, 0.42 * h)), 0.020 * h, 0.020 * h),
                ], n=10)
                wep.data.materials.append(gold_mat)
            elif wkind in ("sword", "greatsword"):
                bl = 0.62 * h if wkind == "greatsword" else 0.44 * h
                bw = 0.030 * h if wkind == "greatsword" else 0.020 * h
                wep = loft_tube(f"Gear_{wkind.capitalize()}", [
                    (grip + mathutils.Vector((0, 0.09 * h, -0.04 * h)), 0.014 * h, 0.014 * h),
                    (grip, 0.012 * h, 0.012 * h),
                    (grip + mathutils.Vector((0, -0.02 * h, 0.01 * h)), bw * 1.9, 0.012 * h),
                    (grip + mathutils.Vector((0, -0.05 * h, 0.03 * h)), bw, 0.006 * h),
                    (grip + mathutils.Vector((0, -bl * 0.82, bl * 0.42)), bw * 0.82, 0.005 * h),
                    (grip + mathutils.Vector((0, -bl, bl * 0.52)), 0.003 * h, 0.002 * h),
                ], n=8)
                wep.data.materials.append(metal_mat)
            elif wkind == "shield":
                sh_pos = mathutils.Vector(landmarks["forearm_L"]).lerp(mathutils.Vector(landmarks["hand_L"]), 0.65)
                wep = loft_tube("Gear_Shield", [
                    (sh_pos + mathutils.Vector((0.03 * h, -0.02 * h, 0)), 0.012 * h, 0.14 * h),
                    (sh_pos + mathutils.Vector((0.05 * h, -0.03 * h, 0)), 0.018 * h, 0.16 * h),
                ], n=14)
                wep.data.materials.append(metal_mat)
                socket_bone = "LowerArm.L"
            else:
                wep = loft_tube("Gear_Weapon", [
                    (grip, 0.013 * h, 0.013 * h),
                    (grip + mathutils.Vector((0, -0.42 * h, 0.22 * h)), 0.016 * h, 0.008 * h),
                ], n=8)
                wep.data.materials.append(wood_mat)
            wep["openlumind_socket"] = socket_bone
            if arm_obj and socket_bone in arm_obj.data.bones:
                attach_to_bone(wep, arm_obj, socket_bone)
            created.append(wep)
    return created
