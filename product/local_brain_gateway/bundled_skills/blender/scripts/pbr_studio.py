# Game-ready Procedural PBR Material & Cinematic Lighting Studio for Blender 5.x.
#
# Why this packs real textures instead of pure Blender procedural nodes:
#   Blender's ShaderNodeTexNoise / ShaderNodeBump trees look fine inside Blender, but glTF 2.0
#   (.glb) completely drops them on export — leaving flat plastic untextured meshes in Three.js,
#   Godot, and Unity. This studio synthesizes tileable 128x128 Albedo, Roughness, and Tangent-Space
#   Normal maps directly in memory, packs them as embedded PNGs (`image.pack()`), ensures every
#   target mesh has UVs, and wires standard glTF-compliant Principled BSDF sockets.
#
# CLI:
#   blender -b --factory-startup -P scripts/pbr_studio.py -- <in.(blend|glb|fbx|obj)> <out.(blend|glb)>
#       [--material auto|worn_metal|brushed_gold|painted_armor|weathered_stone|wood_grain|woven_fabric|stylized_skin|emissive_crystal]
#       [--assign Gear_Helmet=worn_metal,Body=stylized_skin]
#       [--lighting cinematic|cyberpunk|warm_sunset|clean_studio|none]
#       [--tex-size 128]
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ".")
import bpy  # noqa: E402
import mathutils  # noqa: E402
from _common import import_any, pick_engine, reset_scene, script_args, world_bounds  # noqa: E402

PBR_PRESETS = {
    "worn_metal": {
        "base": (0.54, 0.57, 0.61), "accent": (0.28, 0.30, 0.33),
        "metallic": 0.92, "rough_lo": 0.22, "rough_hi": 0.64,
        "bump": 0.55, "freq": 6, "pattern": "scratches",
    },
    "brushed_gold": {
        "base": (0.94, 0.74, 0.31), "accent": (0.68, 0.48, 0.16),
        "metallic": 0.96, "rough_lo": 0.16, "rough_hi": 0.42,
        "bump": 0.35, "freq": 8, "pattern": "anisotropic",
    },
    "painted_armor": {
        "base": (0.16, 0.24, 0.38), "accent": (0.58, 0.61, 0.66),
        "metallic": 0.45, "rough_lo": 0.26, "rough_hi": 0.58,
        "bump": 0.45, "freq": 5, "pattern": "edge_wear", "coat": 0.35,
    },
    "weathered_stone": {
        "base": (0.42, 0.41, 0.39), "accent": (0.24, 0.25, 0.22),
        "metallic": 0.0, "rough_lo": 0.68, "rough_hi": 0.96,
        "bump": 0.85, "freq": 7, "pattern": "grain",
    },
    "wood_grain": {
        "base": (0.43, 0.26, 0.14), "accent": (0.24, 0.13, 0.06),
        "metallic": 0.0, "rough_lo": 0.48, "rough_hi": 0.78,
        "bump": 0.50, "freq": 6, "pattern": "rings",
    },
    "woven_fabric": {
        "base": (0.52, 0.16, 0.18), "accent": (0.36, 0.10, 0.12),
        "metallic": 0.0, "rough_lo": 0.72, "rough_hi": 0.94,
        "bump": 0.48, "freq": 14, "pattern": "weave",
    },
    "stylized_skin": {
        "base": (0.82, 0.62, 0.50), "accent": (0.72, 0.47, 0.39),
        "metallic": 0.0, "rough_lo": 0.42, "rough_hi": 0.62,
        "bump": 0.14, "freq": 5, "pattern": "grain", "subsurface": 0.25,
    },
    "emissive_crystal": {
        "base": (0.15, 0.78, 0.96), "accent": (0.55, 0.95, 1.0),
        "metallic": 0.1, "rough_lo": 0.08, "rough_hi": 0.24,
        "bump": 0.30, "freq": 4, "pattern": "facets",
        "emission": (0.12, 0.72, 0.98), "emission_strength": 3.2,
    },
}

LIGHTING_RIGS = {
    "cinematic": {
        "bg_top": (0.09, 0.12, 0.18), "bg_bot": (0.03, 0.03, 0.04), "world_energy": 0.65,
        "lights": [
            ("Key_Warm", (1.35, -1.55, 1.45), 1150.0, (1.0, 0.93, 0.84)),
            ("Fill_Cool", (-1.65, -0.90, 0.75), 340.0, (0.72, 0.84, 1.0)),
            ("Rim_Crisp", (-0.25, 1.85, 1.55), 780.0, (0.88, 0.95, 1.0)),
        ],
    },
    "cyberpunk": {
        "bg_top": (0.06, 0.02, 0.12), "bg_bot": (0.01, 0.02, 0.05), "world_energy": 0.45,
        "lights": [
            ("Key_Cyan", (1.4, -1.4, 1.2), 1100.0, (0.18, 0.92, 1.0)),
            ("Fill_Magenta", (-1.5, -1.0, 0.8), 620.0, (1.0, 0.18, 0.68)),
            ("Rim_Violet", (0.0, 1.8, 1.5), 820.0, (0.68, 0.35, 1.0)),
        ],
    },
    "warm_sunset": {
        "bg_top": (0.32, 0.18, 0.14), "bg_bot": (0.06, 0.04, 0.05), "world_energy": 0.75,
        "lights": [
            ("Key_Sun", (1.6, -1.3, 0.95), 1300.0, (1.0, 0.74, 0.46)),
            ("Fill_Sky", (-1.4, -1.0, 1.1), 380.0, (0.66, 0.76, 0.98)),
            ("Rim_Gold", (-0.3, 1.7, 1.3), 700.0, (1.0, 0.82, 0.55)),
        ],
    },
    "clean_studio": {
        "bg_top": (0.24, 0.25, 0.27), "bg_bot": (0.12, 0.12, 0.14), "world_energy": 0.95,
        "lights": [
            ("Key_Neutral", (1.2, -1.6, 1.4), 980.0, (1.0, 0.99, 0.97)),
            ("Fill_Soft", (-1.6, -0.9, 0.9), 460.0, (0.94, 0.97, 1.0)),
            ("Rim_Back", (0.0, 1.8, 1.6), 580.0, (1.0, 1.0, 1.0)),
        ],
    },
}


def _hash2(ix, iy, period):
    x = ix % period
    y = iy % period
    n = (x * 374761393 + y * 668265263) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def _value_noise_tileable(u, v, freq):
    p = max(2, int(freq))
    fx = u * p
    fy = v * p
    ix = int(math.floor(fx))
    iy = int(math.floor(fy))
    tx = fx - ix
    ty = fy - iy
    sx = tx * tx * (3.0 - 2.0 * tx)
    sy = ty * ty * (3.0 - 2.0 * ty)
    c00 = _hash2(ix, iy, p)
    c10 = _hash2(ix + 1, iy, p)
    c01 = _hash2(ix, iy + 1, p)
    c11 = _hash2(ix + 1, iy + 1, p)
    nx0 = c00 + (c10 - c00) * sx
    nx1 = c01 + (c11 - c01) * sx
    return nx0 + (nx1 - nx0) * sy


def _fbm_tileable(u, v, base_freq):
    val = 0.0
    amp = 0.55
    freq = base_freq
    norm = 0.0
    for _ in range(3):
        val += amp * _value_noise_tileable(u, v, freq)
        norm += amp
        amp *= 0.5
        freq *= 2
    return val / max(norm, 1e-6)


def _pattern_height(u, v, pattern, freq):
    base = _fbm_tileable(u, v, freq)
    if pattern == "weave":
        wx = abs(math.sin(u * math.pi * freq * 2.0))
        wy = abs(math.sin(v * math.pi * freq * 2.0))
        return 0.65 * max(wx, wy) + 0.35 * base
    if pattern == "anisotropic":
        streak = _fbm_tileable(u * 0.25, v * 3.0, freq * 2)
        return 0.7 * streak + 0.3 * base
    if pattern == "scratches":
        s1 = abs(math.sin((u * 3.0 + v * 5.0 + base * 0.4) * math.pi * freq))
        scratch = 1.0 if s1 > 0.96 else s1 * 0.4
        return 0.65 * base + 0.35 * (1.0 - scratch)
    if pattern == "rings":
        r = (u * freq + 0.35 * base) * math.pi * 2.0
        return 0.6 * (0.5 + 0.5 * math.sin(r)) + 0.4 * base
    if pattern == "facets":
        qx = math.floor(u * freq + base * 0.5) / max(freq, 1)
        qy = math.floor(v * freq + base * 0.5) / max(freq, 1)
        return 0.5 * ((qx + qy) % 1.0) + 0.5 * base
    return base


def _pack_rgba_image(name, size, pixels_flat, non_color=False):
    old = bpy.data.images.get(name)
    if old is not None:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name=name, width=size, height=size, alpha=False, float_buffer=False)
    if non_color and hasattr(img, "colorspace_settings"):
        for cs in ("Non-Color", "Raw"):
            try:
                img.colorspace_settings.name = cs
                break
            except Exception:
                pass
    img.pixels.foreach_set(pixels_flat)
    img.update()
    # Pack requires saving to a temporary PNG buffer or file_format='PNG' + pack()
    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_png = tf.name
    try:
        img.filepath_raw = tmp_png
        img.file_format = "PNG"
        img.save()
        img.pack()
        img.filepath_raw = ""
    finally:
        try:
            os.remove(tmp_png)
        except OSError:
            pass
    return img


def _set_socket(node, names, val):
    for n in names:
        if n in node.inputs:
            sock = node.inputs[n]
            if isinstance(val, tuple) and hasattr(sock, "default_value"):
                ln = len(sock.default_value)
                sock.default_value = (*val[:ln], 1.0)[:ln] if ln == 4 and len(val) == 3 else val[:ln]
            else:
                sock.default_value = val
            return sock
    return None


def ensure_mesh_uvs(obj):
    """Guarantee at least one UV map so glTF texture bindings render properly in Three.js/Godot."""
    if obj.type != "MESH" or obj.data is None:
        return
    if len(obj.data.uv_layers) > 0:
        return
    uv_layer = obj.data.uv_layers.new(name="UVMap")
    lo = [min((v.co[i] for v in obj.data.vertices), default=-0.5) for i in range(3)]
    hi = [max((v.co[i] for v in obj.data.vertices), default=0.5) for i in range(3)]
    span = [max(hi[i] - lo[i], 1e-4) for i in range(3)]
    for poly in obj.data.polygons:
        nx, ny, nz = abs(poly.normal.x), abs(poly.normal.y), abs(poly.normal.z)
        for li in poly.loop_indices:
            vi = obj.data.loops[li].vertex_index
            co = obj.data.vertices[vi].co
            if nx >= ny and nx >= nz:
                u = (co.y - lo[1]) / span[1]
                v = (co.z - lo[2]) / span[2]
            elif ny >= nx and ny >= nz:
                u = (co.x - lo[0]) / span[0]
                v = (co.z - lo[2]) / span[2]
            else:
                u = (co.x - lo[0]) / span[0]
                v = (co.y - lo[1]) / span[1]
            uv_layer.data[li].uv = (u, v)


def build_pbr_preset_material(preset_name, tex_size=128):
    spec = PBR_PRESETS.get(preset_name)
    if spec is None:
        raise ValueError(f"Unknown PBR preset '{preset_name}'. Available: {', '.join(sorted(PBR_PRESETS))}")

    mat_name = f"PBR_{preset_name}"
    existing = bpy.data.materials.get(mat_name)
    if existing is not None:
        return existing

    size = max(32, min(512, int(tex_size)))
    freq = spec.get("freq", 6)
    pat = spec.get("pattern", "grain")
    base_c = spec["base"]
    acc_c = spec["accent"]
    r_lo = spec["rough_lo"]
    r_hi = spec["rough_hi"]
    metallic = spec["metallic"]
    bump_amp = spec.get("bump", 0.4)

    heights = [[0.0] * size for _ in range(size)]
    for y in range(size):
        v = y / float(size)
        for x in range(size):
            u = x / float(size)
            heights[y][x] = _pattern_height(u, v, pat, freq)

    albedo_px = [1.0] * (size * size * 4)
    orm_px = [1.0] * (size * size * 4)
    norm_px = [1.0] * (size * size * 4)

    for y in range(size):
        ym = (y - 1) % size
        yp = (y + 1) % size
        for x in range(size):
            xm = (x - 1) % size
            xp = (x + 1) % size
            h = heights[y][x]
            idx = (y * size + x) * 4

            # Albedo
            albedo_px[idx] = max(0.0, min(1.0, acc_c[0] + (base_c[0] - acc_c[0]) * h))
            albedo_px[idx + 1] = max(0.0, min(1.0, acc_c[1] + (base_c[1] - acc_c[1]) * h))
            albedo_px[idx + 2] = max(0.0, min(1.0, acc_c[2] + (base_c[2] - acc_c[2]) * h))

            # glTF standard Occlusion(R) / Roughness(G) / Metallic(B) packed texture!
            rough = r_lo + (r_hi - r_lo) * (1.0 - h)
            ao = 0.72 + 0.28 * h
            orm_px[idx] = max(0.0, min(1.0, ao))
            orm_px[idx + 1] = max(0.0, min(1.0, rough))
            orm_px[idx + 2] = max(0.0, min(1.0, metallic))

            # Tangent-space normal map from height gradient
            dx = (heights[y][xp] - heights[y][xm]) * bump_amp * 2.4
            dy = (heights[yp][x] - heights[ym][x]) * bump_amp * 2.4
            nx, ny, nz = -dx, -dy, 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            norm_px[idx] = nx * inv * 0.5 + 0.5
            norm_px[idx + 1] = ny * inv * 0.5 + 0.5
            norm_px[idx + 2] = nz * inv * 0.5 + 0.5

    img_alb = _pack_rgba_image(f"{mat_name}_albedo", size, albedo_px, non_color=False)
    img_orm = _pack_rgba_image(f"{mat_name}_orm", size, orm_px, non_color=True)
    img_nrm = _pack_rgba_image(f"{mat_name}_normal", size, norm_px, non_color=True)

    mat = bpy.data.materials.new(name=mat_name)
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    out_node.location = (420, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (100, 0)
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    tex_alb = nt.nodes.new("ShaderNodeTexImage")
    tex_alb.image = img_alb
    tex_alb.location = (-420, 220)
    nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.image = img_orm
    tex_orm.location = (-420, -20)
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-180, -20)
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    tex_nrm = nt.nodes.new("ShaderNodeTexImage")
    tex_nrm.image = img_nrm
    tex_nrm.location = (-420, -280)
    nrm_map = nt.nodes.new("ShaderNodeNormalMap")
    nrm_map.location = (-160, -280)
    nt.links.new(tex_nrm.outputs["Color"], nrm_map.inputs["Color"])
    nt.links.new(nrm_map.outputs["Normal"], bsdf.inputs["Normal"])

    if "coat" in spec:
        _set_socket(bsdf, ("Coat Weight", "Coat"), spec["coat"])
    if "subsurface" in spec:
        _set_socket(bsdf, ("Subsurface Weight", "Subsurface"), spec["subsurface"])
    if "emission" in spec:
        _set_socket(bsdf, ("Emission Color", "Emission"), spec["emission"])
        _set_socket(bsdf, ("Emission Strength",), spec.get("emission_strength", 2.0))

    return mat


def infer_preset_for_object(obj_name, default_preset="worn_metal"):
    low = obj_name.lower()
    if any(k in low for k in ("body", "skin", "head", "face", "hand")):
        return "stylized_skin"
    if any(k in low for k in ("cape", "cloak", "cloth", "tunic", "robe", "fabric")):
        return "woven_fabric"
    if any(k in low for k in ("gold", "crown", "trim", "amulet")):
        return "brushed_gold"
    if any(k in low for k in ("crystal", "gem", "orb", "core", "glow", "laser", "eye")):
        return "emissive_crystal"
    if any(k in low for k in ("staff", "wood", "bow", "handle", "crate", "plank")):
        return "wood_grain"
    if any(k in low for k in ("stone", "rock", "ruin", "pillar", "ground", "wall")):
        return "weathered_stone"
    if any(k in low for k in ("armor", "chestplate", "pauldron", "shield", "mech")):
        return "painted_armor"
    return default_preset if default_preset != "auto" else "worn_metal"


def apply_pbr_preset(objects, default_preset="auto", overrides=None, tex_size=128):
    overrides = overrides or {}
    assigned = {}
    for obj in objects:
        if obj.type != "MESH" or obj.data is None:
            continue
        chosen = None
        for pat, p_name in overrides.items():
            if pat.lower() in obj.name.lower():
                chosen = p_name
                break
        if not chosen:
            chosen = infer_preset_for_object(obj.name, default_preset) if default_preset == "auto" else default_preset
        ensure_mesh_uvs(obj)
        mat = build_pbr_preset_material(chosen, tex_size=tex_size)
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        assigned[obj.name] = chosen
    return assigned


def setup_cinematic_lighting(rig_name="cinematic", objects=None):
    if rig_name == "none":
        return None
    rig = LIGHTING_RIGS.get(rig_name)
    if rig is None:
        raise ValueError(f"Unknown lighting rig '{rig_name}'. Available: {', '.join(sorted(LIGHTING_RIGS))}")

    meshes = [o for o in (objects or bpy.data.objects) if o.type == "MESH"]
    lo, hi = world_bounds(meshes) if meshes else (mathutils.Vector((-1, -1, 0)), mathutils.Vector((1, 1, 2)))
    center = (lo + hi) * 0.5
    radius = max((hi - lo).length * 0.5, 0.6)

    for old in [o for o in list(bpy.data.objects) if o.type == "LIGHT" and o.name.startswith("Studio_")]:
        bpy.data.objects.remove(old, do_unlink=True)

    for lname, dir_vec, base_power, color in rig["lights"]:
        ldata = bpy.data.lights.new(f"Studio_{lname}", type="AREA")
        ldata.energy = base_power * (max(radius, 0.5) ** 2)
        ldata.size = max(radius, 0.5) * 1.8
        ldata.color = color
        lobj = bpy.data.objects.new(f"Studio_{lname}", ldata)
        lobj.location = center + mathutils.Vector(dir_vec) * radius * 2.8
        lobj.rotation_euler = (center - lobj.location).to_track_quat("-Z", "Y").to_euler()
        bpy.context.scene.collection.objects.link(lobj)

    scene = bpy.context.scene
    pick_engine(scene)
    world = scene.world or bpy.data.worlds.new("StudioWorld")
    scene.world = world
    if hasattr(world, "use_nodes") and not world.use_nodes:
        world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    w_out = wnt.nodes.new("ShaderNodeOutputWorld")
    w_bg = wnt.nodes.new("ShaderNodeBackground")
    tex_coord = wnt.nodes.new("ShaderNodeTexCoord")
    sep_xyz = wnt.nodes.new("ShaderNodeSeparateXYZ")
    mix_rgb = wnt.nodes.new("ShaderNodeMix")
    mix_rgb.data_type = "RGBA"
    wnt.links.new(tex_coord.outputs["Generated"], sep_xyz.inputs["Vector"])
    wnt.links.new(sep_xyz.outputs["Z"], mix_rgb.inputs["Factor"])
    mix_rgb.inputs[6].default_value = (*rig["bg_bot"], 1.0)
    mix_rgb.inputs[7].default_value = (*rig["bg_top"], 1.0)
    wnt.links.new(mix_rgb.outputs[2], w_bg.inputs["Color"])
    w_bg.inputs["Strength"].default_value = rig["world_energy"]
    wnt.links.new(w_bg.outputs["Background"], w_out.inputs["Surface"])
    return {"rig": rig_name, "lights": len(rig["lights"]), "worldEnergy": rig["world_energy"]}


def _save_output(out_path):
    ext = os.path.splitext(out_path)[1].lower()
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    if ext == ".blend":
        bpy.ops.wm.save_as_mainfile(filepath=out_path)
    elif ext in (".glb", ".gltf"):
        bpy.ops.export_scene.gltf(
            filepath=out_path,
            export_format="GLB" if ext == ".glb" else "GLTF_SEPARATE",
            export_apply=False,
        )
    else:
        raise SystemExit(f"Unsupported output extension: {ext} (expected .blend or .glb)")


def main():
    args = script_args()
    if len(args) < 2:
        raise SystemExit(
            "Usage: blender -b -P pbr_studio.py -- <in.(blend|glb|fbx|obj)> <out.(blend|glb)> "
            "[--material auto|worn_metal|...] [--assign Name=preset,...] [--lighting cinematic|cyberpunk|warm_sunset|clean_studio|none] [--tex-size 128]"
        )
    in_path, out_path = os.path.abspath(args[0]), os.path.abspath(args[1])
    preset = "auto"
    lighting = "cinematic"
    tex_size = 128
    overrides = {}

    i = 2
    while i < len(args):
        flag = args[i]
        if flag == "--material" and i + 1 < len(args):
            preset = args[i + 1]
            i += 2
        elif flag == "--lighting" and i + 1 < len(args):
            lighting = args[i + 1]
            i += 2
        elif flag == "--tex-size" and i + 1 < len(args):
            tex_size = int(args[i + 1])
            i += 2
        elif flag == "--assign" and i + 1 < len(args):
            for pair in args[i + 1].split(","):
                if "=" in pair:
                    k, v = pair.split("=", 1)
                    if k.strip() and v.strip():
                        overrides[k.strip()] = v.strip()
            i += 2
        else:
            i += 1

    if os.path.splitext(in_path)[1].lower() == ".blend":
        bpy.ops.wm.open_mainfile(filepath=in_path)
        targets = list(bpy.data.objects)
    else:
        reset_scene()
        targets = import_any(in_path)

    assigned = apply_pbr_preset(targets, default_preset=preset, overrides=overrides, tex_size=tex_size)
    light_info = setup_cinematic_lighting(lighting, objects=targets)
    _save_output(out_path)
    print("PBR_STUDIO " + json.dumps({"assigned": assigned, "lighting": light_info, "output": out_path}))


if __name__ == "__main__":
    main()
