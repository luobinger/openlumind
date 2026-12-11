# Look at a model the way a modeller checks one -- several views in one image -- or at an animation as a strip of moments.
# Studio-lit on a mid-grey backdrop, framed to everything visible (or to `focus`); the scene is left exactly as it was.
# (Grey, not transparent: image viewers show transparency as black, and dark parts vanish into it -- 10-21, the iron
# bands of a test crate were near invisible on black.)
#
# Inside Blender (the Blender tools' execute_blender_code -- the IDE's background Blender or the user's own window):
#     exec(open(r"/abs/path/to/scripts/look.py", encoding="utf-8").read())
#     result = look(r"/abs/out/views.png")                          # 4 views: three-quarter, front, side, top
#     result = look(r"/abs/out/walk.png", frames=(1, 48), count=8)  # 8 moments of frames 1-48, one fixed camera
#     result = look(r"/abs/out/hop.png", frames=(1, 48), focus=["ball"])  # frame on these objects; the rest still drawn
# From a shell, for a file on disk (.blend / .glb / .gltf / .fbx / .obj / .stl):
#     blender -b -P look.py -- <model> <out.png> [--frames 1-48] [--count 8] [--size 384] [--yaw 35 --pitch 20] [--focus a,b]
# Then open the PNG with view_image. Cells read left to right, top to bottom; result["cells"] names them in that order.
import math
import os
import sys
import tempfile

import bpy
import mathutils
import numpy as np

VIEWS = (("three-quarter", 35.0, 20.0), ("front", 0.0, 5.0), ("side", 90.0, 5.0), ("top", 35.0, 70.0))
DRAWN = {"MESH", "CURVE", "SURFACE", "META", "FONT", "CURVES"}
# Mid grey behind the renders, in the PNG's own (display) values -- the rendered pixels read back from PNG are display
# values too: white and black parts both stay readable. 10-21: on 0.8 a default white ball was barely visible; 0.2 came
# out as a dark charcoal.
BACKDROP = 0.46


def _visible(scene):
    return [o for o in scene.objects if o.type in DRAWN and o.visible_get() and not o.hide_render]


def _bounds(objects):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo = mathutils.Vector((math.inf,) * 3)
    hi = mathutils.Vector((-math.inf,) * 3)
    for obj in objects:
        ev = obj.evaluated_get(depsgraph)
        for corner in ev.bound_box:
            p = ev.matrix_world @ mathutils.Vector(corner)
            lo = mathutils.Vector(map(min, lo, p))
            hi = mathutils.Vector(map(max, hi, p))
    return lo, hi


def _engine_ids():
    return [item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]


# 骨骼透视直接用相机投影矩阵画在渲染后的像素数组上，而不是把模型改成半透明或往场景里塞临时圆锥骨棒：
# 改材质透明度会把多层盔甲/披风叠成一团雾，塞临时网格又会改变包围盒半径和阴影；直接投影叠加 2 毫秒画完，
# 隔着不透明盔甲也能一眼看清关节圆点是不是落在手肘和膝盖正中心，而且完全不碰原场景数据。
def _overlay_skeleton_xray(px, scene, cam, size):
    """Project evaluated pose bones onto the rendered RGBA buffer (`px`, bottom-up) so joint
    centers, bone rolls and animation poses are directly visible through the mesh."""
    from bpy_extras.object_utils import world_to_camera_view

    arms = [o for o in scene.objects if o.type == "ARMATURE" and o.visible_get()]
    if not arms:
        return
    deps = bpy.context.evaluated_depsgraph_get()
    yy, xx = np.ogrid[:size, :size]

    def _blend_mask(mask, rgb, alpha_val=0.92):
        if not np.any(mask):
            return
        px[mask, :3] = px[mask, :3] * (1.0 - alpha_val) + np.array(rgb, dtype=np.float32) * alpha_val
        px[mask, 3] = np.maximum(px[mask, 3], alpha_val)

    def _clip_segment(x0, y0, x1, y1, lo, hi):
        """Liang-Barsky clip to [lo, hi]^2 so off-screen bones under --focus never smear onto image borders."""
        dx, dy = x1 - x0, y1 - y0
        t0, t1 = 0.0, 1.0
        for p, q in ((-dx, x0 - lo), (dx, hi - x0), (-dy, y0 - lo), (dy, hi - y0)):
            if abs(p) < 1e-9:
                if q < 0.0:
                    return None
            else:
                r = q / p
                if p < 0.0:
                    if r > t1:
                        return None
                    if r > t0:
                        t0 = r
                else:
                    if r < t0:
                        return None
                    if r < t1:
                        t1 = r
        return x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy

    for arm in arms:
        ev = arm.evaluated_get(deps)
        mw = ev.matrix_world
        joints_2d = []
        for pb in ev.pose.bones:
            if not pb.bone.use_deform:
                continue
            p0 = world_to_camera_view(scene, cam, mw @ pb.head)
            p1 = world_to_camera_view(scene, cam, mw @ pb.tail)
            if p0.z <= 0 or p1.z <= 0:
                continue
            x0, y0 = p0.x * (size - 1), p0.y * (size - 1)
            x1, y1 = p1.x * (size - 1), p1.y * (size - 1)
            joints_2d.append((x0, y0))
            if not pb.children:
                joints_2d.append((x1, y1))
            clipped = _clip_segment(x0, y0, x1, y1, 1.0, float(size - 2))
            if clipped is None:
                continue
            cx0, cy0, cx1, cy1 = clipped
            steps = min(size * 3, max(2, int(math.hypot(cx1 - cx0, cy1 - cy0) * 1.2)))
            ts = np.linspace(0.0, 1.0, steps)
            xs = np.clip(np.round(cx0 + (cx1 - cx0) * ts).astype(np.int32), 1, size - 2)
            ys = np.clip(np.round(cy0 + (cy1 - cy0) * ts).astype(np.int32), 1, size - 2)
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                px[ys + dy, xs + dx, :3] = px[ys + dy, xs + dx, :3] * 0.35 + np.array([0.02, 0.08, 0.14], dtype=np.float32) * 0.65
                px[ys + dy, xs + dx, 3] = 1.0
            px[ys, xs, :3] = np.array([0.12, 0.94, 0.98], dtype=np.float32)
            px[ys, xs, 3] = 1.0

        r_dot = max(2.2, size / 145.0)
        for jx, jy in joints_2d:
            if 0 <= jx < size and 0 <= jy < size:
                d2 = (xx - jx) ** 2 + (yy - jy) ** 2
                _blend_mask((d2 <= (r_dot + 1.2) ** 2) & (d2 > r_dot ** 2), (0.06, 0.08, 0.12), 0.85)
                _blend_mask(d2 <= r_dot ** 2, (1.0, 0.84, 0.16), 0.98)


def look(out, frames=None, count=8, size=None, yaw=None, pitch=None, focus=None, xray=False, action=None):
    """Render views (or animation moments) of the current scene into one PNG at `out`. Returns what was drawn."""
    out = os.path.abspath(out)
    scene = bpy.context.scene
    render = scene.render
    saved = dict(engine=render.engine, rx=render.resolution_x, ry=render.resolution_y, pct=render.resolution_percentage,
                 transparent=render.film_transparent, filepath=render.filepath, fmt=render.image_settings.file_format,
                 mode=render.image_settings.color_mode, camera=scene.camera, frame=scene.frame_current)
    temp_objects, temp_data, temp_images = [], [], []
    saved_actions = []
    if action:
        act = bpy.data.actions.get(action)
        if act is None:
            raise RuntimeError("no action named %r; have: %r" % (action, [a.name for a in bpy.data.actions]))
        # Self-contained slot binding so exec(open(..., encoding="utf-8").read()) inside execute_blender_code works without __file__
        for arm in [o for o in scene.objects if o.type == "ARMATURE"]:
            ad = arm.animation_data
            had_ad = ad is not None
            prev_act = ad.action if ad else None
            prev_slot = getattr(ad, "action_slot", None) if ad else None
            prev_nla = [(t, t.mute) for t in ad.nla_tracks] if ad else []
            saved_actions.append((arm, had_ad, prev_act, prev_slot, prev_nla))
            ad_new = ad or arm.animation_data_create()
            ad_new.action = act
            if hasattr(ad_new, "action_slot") and hasattr(act, "slots") and len(act.slots) > 0:
                preferred = "OB" + arm.name
                slot = next((s for s in act.slots if getattr(s, "identifier", "") == preferred), act.slots[0])
                try:
                    ad_new.action_slot = slot
                except TypeError:
                    pass
            for t in ad_new.nla_tracks:
                t.mute = True
        if frames is None:
            frames = (int(act.frame_range[0]), int(act.frame_range[1]))
    # Each cell renders to a temp file in the system temp dir, never beside `out`: that is usually the user's project
    # (renders/), where the IDE's file watcher saw _look_cell.png appear and vanish inside one command and listed it as a
    # changed file -- 10-28, the model then went to delete renders/_look_cell.png at the end and got "path does not exist".
    # A render killed mid-way also left the temp file behind in the project.
    fd, tmp = tempfile.mkstemp(prefix="_look_cell_", suffix=".png")
    os.close(fd)  # Blender writes it by path; an open handle would block that on Windows
    try:
        objects = _visible(scene)
        if not objects:
            raise RuntimeError("nothing visible to look at: no mesh / curve / text object is visible and renderable in this scene")
        framed = objects
        if focus:
            framed = [o for o in objects if o.name in set(focus)]
            if not framed:
                raise RuntimeError("none of %r is a visible object; visible: %r" % (list(focus), [o.name for o in objects]))
        if frames:
            start, end = int(frames[0]), int(frames[1])
            count = max(1, int(count))
            moments = [start + round((end - start) * i / max(1, count - 1)) for i in range(count)]
            cells = [("frame %d" % f, f, 35.0 if yaw is None else float(yaw), 20.0 if pitch is None else float(pitch)) for f in moments]
            size = int(size or 320)
        else:
            views = VIEWS if yaw is None and pitch is None else (("custom", float(yaw or 35.0), float(pitch or 20.0)),)
            cells = [(name, saved["frame"], y, p) for name, y, p in views]
            size = int(size or 512)
        # One camera distance for every cell: frame the union of the bounds over all moments, so motion shows as motion.
        lo, hi = None, None
        for f in sorted({c[1] for c in cells}):
            scene.frame_set(f)
            a, b = _bounds(framed)
            lo = a if lo is None else mathutils.Vector(map(min, lo, a))
            hi = b if hi is None else mathutils.Vector(map(max, hi, b))
        center, radius = (lo + hi) / 2, max((hi - lo).length / 2, 0.01)
        for i, (direction, power) in enumerate((((1.2, -1.6, 1.4), 900.0), ((-1.6, -0.8, 0.8), 300.0), ((0.0, 1.8, 1.6), 500.0))):
            data = bpy.data.lights.new("_look_light_%d" % i, type="AREA")
            data.energy = power * max(radius, 0.5) ** 2
            data.size = max(radius, 0.5) * 2
            light = bpy.data.objects.new("_look_light_%d" % i, data)
            light.location = center + mathutils.Vector(direction) * radius * 3
            light.rotation_euler = (center - light.location).to_track_quat("-Z", "Y").to_euler()
            scene.collection.objects.link(light)
            temp_objects.append(light)
            temp_data.append(data)
        cam_data = bpy.data.cameras.new("_look_camera")
        cam_data.lens = 50
        cam_data.clip_end = radius * 50
        cam = bpy.data.objects.new("_look_camera", cam_data)
        scene.collection.objects.link(cam)
        temp_objects.append(cam)
        temp_data.append(cam_data)
        scene.camera = cam
        ids = _engine_ids()
        engine = next((e for e in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "BLENDER_WORKBENCH") if e in ids), render.engine)
        render.engine = engine
        render.resolution_x = render.resolution_y = size
        render.resolution_percentage = 100
        render.film_transparent = True
        render.image_settings.file_format = "PNG"
        render.image_settings.color_mode = "RGBA"
        render.filepath = tmp
        pixels = []
        for _name, f, y, p in cells:
            scene.frame_set(f)
            yr, pr = math.radians(y), math.radians(p)
            direction = mathutils.Vector((math.sin(yr) * math.cos(pr), -math.cos(yr) * math.cos(pr), math.sin(pr)))
            cam.location = center + direction * radius * 3.2
            cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
            try:
                bpy.ops.render.render(write_still=True)
            except RuntimeError:
                # EEVEE needs a GPU context; a headless Linux box without one still has Workbench.
                if render.engine == "BLENDER_WORKBENCH":
                    raise
                render.engine = engine = "BLENDER_WORKBENCH"
                bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(tmp, check_existing=False)
            temp_images.append(img)
            cell_px = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)
            if xray:
                _overlay_skeleton_xray(cell_px, scene, cam, size)
            pixels.append(cell_px)
        cols = 2 if len(cells) == 4 else min(4, len(cells))
        rows = math.ceil(len(cells) / cols)
        sheet = np.ones((rows * size, cols * size, 4), dtype=np.float32)
        sheet[:, :, :3] = BACKDROP
        for i, px in enumerate(pixels):
            r, c = divmod(i, cols)
            alpha = px[:, :, 3:4]
            px = np.concatenate([px[:, :, :3] * alpha + BACKDROP * (1.0 - alpha), np.ones_like(alpha)], axis=2)
            # Blender's pixel rows run bottom-up: the first cell goes into the top band of the image.
            sheet[(rows - 1 - r) * size:(rows - r) * size, c * size:(c + 1) * size] = px
        grid = bpy.data.images.new("_look_sheet", width=cols * size, height=rows * size, alpha=True)
        temp_images.append(grid)
        grid.pixels[:] = sheet.ravel()
        grid.filepath_raw = out
        grid.file_format = "PNG"
        grid.save()
        dims = hi - lo
        return {"path": out, "cells": [c[0] for c in cells], "grid": "%d x %d cells of %d px" % (cols, rows, size),
                "size_m": [round(dims.x, 4), round(dims.y, 4), round(dims.z, 4)], "engine": engine,
                "objects": len(objects), "xray": bool(xray)}
    finally:
        for arm, had_ad, prev_act, prev_slot, prev_nla in saved_actions:
            if not had_ad:
                arm.animation_data_clear()
            elif arm.animation_data:
                arm.animation_data.action = prev_act
                if prev_slot is not None and hasattr(arm.animation_data, "action_slot"):
                    try:
                        arm.animation_data.action_slot = prev_slot
                    except TypeError:
                        pass
                for tr, m_state in prev_nla:
                    tr.mute = m_state
        for img in temp_images:
            bpy.data.images.remove(img)
        for obj in temp_objects:
            bpy.data.objects.remove(obj, do_unlink=True)
        for data in temp_data:
            if isinstance(data, bpy.types.Light):
                bpy.data.lights.remove(data)
            elif isinstance(data, bpy.types.Camera):
                bpy.data.cameras.remove(data)
        render.engine = saved["engine"]
        render.resolution_x, render.resolution_y, render.resolution_percentage = saved["rx"], saved["ry"], saved["pct"]
        render.film_transparent = saved["transparent"]
        render.filepath = saved["filepath"]
        render.image_settings.file_format = saved["fmt"]
        render.image_settings.color_mode = saved["mode"]
        scene.camera = saved["camera"]
        scene.frame_set(saved["frame"])
        if os.path.exists(tmp):
            os.remove(tmp)


# Run as a script (blender -P look.py -- ...) only when this file itself is the script: exec()'d into Blender's own
# __main__ (--python-expr, the Python console) __name__ is "__main__" too, but there is no __file__ (10-21: exec'd from
# --python-expr it took the shell branch and quit with the usage line).
if __name__ == "__main__" and os.path.basename(globals().get("__file__") or "") == "look.py":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(argv) < 2:
        raise SystemExit("usage: blender -b -P look.py -- <model> <out.png> [--action NAME] [--frames A-B] [--count N] [--size PX] [--yaw DEG --pitch DEG] [--focus NAME,NAME] [--xray]")
    src, dst = os.path.abspath(argv[0]), os.path.abspath(argv[1])
    xray_flag = "--xray" in argv
    kv_args = [a for a in argv[2:] if a != "--xray"]
    opts = {kv_args[i][2:]: kv_args[i + 1] for i in range(0, len(kv_args) - 1, 2) if kv_args[i].startswith("--")}
    if src.lower().endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=src)
    else:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from _common import import_any, reset_scene  # noqa: E402
        reset_scene()
        import_any(src)
    span = tuple(int(x) for x in opts["frames"].split("-", 1)) if "frames" in opts else None
    info = look(dst, frames=span, count=int(opts.get("count", 8)), size=int(opts["size"]) if "size" in opts else None,
                yaw=float(opts["yaw"]) if "yaw" in opts else None, pitch=float(opts["pitch"]) if "pitch" in opts else None,
                focus=opts["focus"].split(",") if "focus" in opts else None, xray=xray_flag, action=opts.get("action"))
    print("LOOK_WRITTEN " + repr(info))
