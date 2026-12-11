# Parametric seamless pure-quad character & creature base meshes + modular gear/garment binding.
# Replaces cylinder/sphere stick-figure blocking with sculpted muscle groups fused via Blender's
# native Voxel Pure-Quad Remesh + surface relaxation: zero armpit/groin twists, clean quad loops
# at every joint, pre-bent IK hints, shape-key morph sliders, rigid bone sockets (weapons never
# bend like rubber), and DataTransfer weight projection for fitted armor/clothing.
#
# CLI:
#   blender -b --factory-startup -P character_base.py -- <out.blend>
#       [--preset humanoid|stylized_hero|heavy_warrior|chibi|quadruped|arachnid|winged_drake]
#       [--height 1.78] [--morph muscular=0.5,slim=0.0,female_form=0.0,broad_shoulders=0.3]
#       [--color 0.76,0.58,0.46] [--gear helmet,pauldrons,cape,weapon:sword|staff|greatsword|shield]
#
# Inside execute_blender_code:
#   import sys; sys.path.insert(0, r"/abs/path/to/scripts")
#   from character_base import build_character_base, attach_to_bone, bind_garment, add_preset_gear
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ".")
import bpy  # noqa: E402
import mathutils  # noqa: E402
from _character_parts import (  # noqa: E402
    add_preset_gear,
    attach_to_bone,
    bind_garment,
    build_creature,
    build_sculpted_biped,
    make_pbr_material,
)

__all__ = [
    "PRESETS",
    "build_character_base",
    "attach_to_bone",
    "bind_garment",
    "add_preset_gear",
    "make_pbr_material",
]

PRESETS = {
    "humanoid": {
        "kind": "biped", "height": 1.76, "head_ratio": 0.132, "shoulder_w": 0.215,
        "chest_rx": 0.155, "chest_ry": 0.112, "waist_rx": 0.122, "waist_ry": 0.092,
        "hip_rx": 0.152, "hip_ry": 0.108, "arm_len": 0.56, "arm_r": 0.048,
        "leg_split_x": 0.092, "thigh_r": 0.078, "calf_r": 0.056, "foot_len": 0.23,
    },
    "stylized_hero": {
        "kind": "biped", "height": 1.84, "head_ratio": 0.128, "shoulder_w": 0.245,
        "chest_rx": 0.175, "chest_ry": 0.124, "waist_rx": 0.118, "waist_ry": 0.090,
        "hip_rx": 0.148, "hip_ry": 0.106, "arm_len": 0.59, "arm_r": 0.055,
        "leg_split_x": 0.098, "thigh_r": 0.084, "calf_r": 0.060, "foot_len": 0.245,
    },
    "heavy_warrior": {
        "kind": "biped", "height": 1.96, "head_ratio": 0.118, "shoulder_w": 0.295,
        "chest_rx": 0.220, "chest_ry": 0.158, "waist_rx": 0.168, "waist_ry": 0.132,
        "hip_rx": 0.188, "hip_ry": 0.138, "arm_len": 0.63, "arm_r": 0.072,
        "leg_split_x": 0.118, "thigh_r": 0.104, "calf_r": 0.076, "foot_len": 0.27,
    },
    "chibi": {
        "kind": "biped", "height": 1.15, "head_ratio": 0.31, "shoulder_w": 0.145,
        "chest_rx": 0.118, "chest_ry": 0.098, "waist_rx": 0.112, "waist_ry": 0.094,
        "hip_rx": 0.122, "hip_ry": 0.102, "arm_len": 0.30, "arm_r": 0.044,
        "leg_split_x": 0.068, "thigh_r": 0.058, "calf_r": 0.048, "foot_len": 0.16,
    },
    "quadruped": {"kind": "quadruped", "height": 1.10},
    "arachnid": {"kind": "arachnid", "height": 0.95},
    "winged_drake": {"kind": "winged_drake", "height": 1.65},
}


def _add_biped_shape_keys(obj, landmarks):
    """Add orthogonal anatomical morph sliders (Shape Keys) that preserve joint centers & Z=0 feet."""
    obj.shape_key_add(name="Basis", from_mix=False)
    verts = obj.data.vertices
    h = landmarks["head_top"][2]
    waist_z = landmarks["spine"][2]
    chest_z = landmarks["chest"][2]
    hips_z = landmarks["hips"][2]
    neck_z = landmarks["neck"][2]

    def _add_key(kname, fn):
        sk = obj.shape_key_add(name=kname, from_mix=False)
        for i, v in enumerate(verts):
            co = v.co.copy()
            no = v.normal.copy()
            sk.data[i].co = co + fn(co, no)
            if v.co.z < 0.004:
                sk.data[i].co.z = 0.0
        return sk

    def _muscular(co, no):
        if co.z > neck_z or co.z < h * 0.05:
            return mathutils.Vector((0, 0, 0))
        chest_w = math.exp(-((co.z - chest_z) / (h * 0.12)) ** 2)
        limb_w = 1.0 if (abs(co.x) > h * 0.09 or co.z < hips_z) else 0.45
        amt = h * 0.015 * max(chest_w, limb_w * 0.75)
        return mathutils.Vector((no.x * amt, no.y * amt, no.z * amt * 0.25))

    def _slim(co, no):
        if co.z > neck_z or co.z < h * 0.04:
            return mathutils.Vector((0, 0, 0))
        amt = -h * 0.011
        return mathutils.Vector((no.x * amt, no.y * amt, 0.0))

    def _female(co, no):
        if co.z > neck_z or co.z < h * 0.06:
            return mathutils.Vector((0, 0, 0))
        waist_f = math.exp(-((co.z - waist_z) / (h * 0.07)) ** 2)
        hip_f = math.exp(-((co.z - hips_z) / (h * 0.08)) ** 2) * (1.0 if abs(co.x) < h * 0.14 else 0.0)
        bust_f = math.exp(-((co.z - chest_z * 0.98) / (h * 0.055)) ** 2) * (
            1.0 if co.y < -0.02 and abs(co.x) < h * 0.11 else 0.0
        )
        dx = -co.x * 0.14 * waist_f + co.x * 0.10 * hip_f
        dy = -co.y * 0.10 * waist_f - h * 0.022 * bust_f + co.y * 0.08 * hip_f
        return mathutils.Vector((dx, dy, 0.0))

    def _shoulders(co, no):
        w = math.exp(-((co.z - chest_z * 1.04) / (h * 0.11)) ** 2)
        return mathutils.Vector((math.copysign(h * 0.022 * w, co.x) if abs(co.x) > 0.02 else 0.0, 0.0, 0.0))

    _add_key("muscular", _muscular)
    _add_key("slim", _slim)
    _add_key("female_form", _female)
    _add_key("broad_shoulders", _shoulders)


def build_character_base(preset="humanoid", height=None, morphs=None, skin_color=(0.76, 0.58, 0.46), gear=None):
    """Build a seamless pure-quad character/creature base mesh in the active scene and attach landmarks."""
    if preset not in PRESETS:
        raise ValueError(f"Unknown preset {preset!r}; choose from {sorted(PRESETS)}")
    cfg = PRESETS[preset]
    target_h = float(height or cfg["height"])
    kind = cfg["kind"]

    if kind == "biped":
        body, landmarks = build_sculpted_biped(cfg, target_h)
        landmarks["kind"] = "biped"
        landmarks["preset"] = preset
        _add_biped_shape_keys(body, landmarks)
        if morphs:
            for k, val in morphs.items():
                if body.data.shape_keys and k in body.data.shape_keys.key_blocks:
                    body.data.shape_keys.key_blocks[k].value = float(val)
    else:
        body, landmarks = build_creature(kind, target_h)

    mat = make_pbr_material("CharacterSkin", tuple(skin_color) + (1.0,), roughness=0.50, metallic=0.0)
    body.data.materials.append(mat)
    body["openlumind_landmarks"] = json.dumps(landmarks)
    body["openlumind_kind"] = kind

    gear_objs = add_preset_gear(landmarks, gear or [])
    return {
        "body": body.name,
        "kind": kind,
        "preset": preset,
        "height_m": round(target_h, 3),
        "faces": len(body.data.polygons),
        "shape_keys": [kb.name for kb in body.data.shape_keys.key_blocks] if body.data.shape_keys else [],
        "gear": [g.name for g in gear_objs],
    }


if __name__ == "__main__" and os.path.basename(globals().get("__file__") or "") == "character_base.py":
    from _common import reset_scene, script_args  # noqa: E402

    args = script_args()
    if not args:
        raise SystemExit(
            "usage: blender -b --factory-startup -P character_base.py -- <out.blend> "
            "[--preset humanoid|stylized_hero|heavy_warrior|chibi|quadruped|arachnid|winged_drake] "
            "[--height M] [--morph k=v,k=v] [--color R,G,B] [--gear helmet,pauldrons,cape,weapon:staff]"
        )
    out_path = os.path.abspath(args[0])
    opts = {args[i][2:]: args[i + 1] for i in range(1, len(args) - 1, 2) if args[i].startswith("--")}
    preset = opts.get("preset", "humanoid")
    height = float(opts["height"]) if "height" in opts else None
    morphs = {}
    if "morph" in opts:
        for pair in opts["morph"].split(","):
            if "=" in pair:
                k, v = pair.split("=", 1)
                morphs[k.strip()] = float(v)
    color = tuple(float(x) for x in opts["color"].split(",")[:3]) if "color" in opts else (0.76, 0.58, 0.46)
    gear = [x.strip() for x in opts["gear"].split(",") if x.strip()] if "gear" in opts else []

    reset_scene()
    info = build_character_base(preset=preset, height=height, morphs=morphs, skin_color=color, gear=gear)
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_path)
    print("CHARACTER_BASE " + json.dumps(info, ensure_ascii=False))
