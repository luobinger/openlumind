# Procedural biomechanical motion clip library for bipeds (20 studio game clips) and
# non-humanoid creatures (quadruped trot/gallop, arachnid alternating-tetrapod gait,
# winged_drake aerodynamic dual-phase wingbeats).
#
# Rotations are returned in bone-local Euler degrees (x, y, z) calibrated to _rig_templates.py;
# root translations are returned in intuitive character world-space metres (dx_left, dy_back, dz_up)
# scaled by leg length so tall warriors and chibi characters both plant their feet without skating.
import math

BIPED_CORE_SET = [
    "idle", "walk", "run", "sprint", "jump", "fall",
    "dodge_roll", "attack", "attack_heavy", "attack_combo", "hit", "death",
]

BIPED_ALL_CLIPS = [
    "idle", "walk", "run", "sprint", "jump", "fall",
    "dodge_roll", "block", "parry",
    "attack", "attack_light", "attack_heavy", "attack_combo", "spin_slash", "cast", "shoot",
    "hit", "knockdown", "get_up", "victory", "death",
]

CREATURE_DEFAULT_CLIPS = {
    "quadruped": ["idle", "walk", "run", "jump", "attack", "hit", "death"],
    "arachnid": ["idle", "walk", "run", "attack", "hit", "death"],
    "winged_drake": ["idle", "walk", "run", "fly", "attack", "hit", "death"],
}


def _arm_z(fwd_deg, side):
    """Swing arm forward (-Y) for positive `fwd_deg` across mirrored L (+X) / R (-X) bones."""
    return -fwd_deg if side == "L" else fwd_deg


def _smoothstep(a, b, t):
    if t <= a:
        return 0.0
    if t >= b:
        return 1.0
    u = (t - a) / max(b - a, 1e-6)
    return u * u * (3.0 - 2.0 * u)


def _pulse(t, peak_t, width):
    """Smooth bell impulse centered at `peak_t`."""
    return math.exp(-(((t - peak_t) / max(width, 1e-4)) ** 2))


def sample_biped_clip(name, u, leg_len):
    """Evaluate normalized clip time `u` in [0, 1] -> (world_hips_offset, {bone: (rx, ry, rz) deg}).
    For cyclic clips, u=0 and u=1 are mathematically identical for seamless engine looping."""
    tau = 2.0 * math.pi * u
    rots = {}
    hips_ofs = [0.0, 0.0, 0.0]

    # Relaxed natural arm drape from 32-deg A-pose down toward body sides
    base_arm_x = -16.0
    base_elbow_x = 18.0

    if name == "idle":
        breath = math.sin(tau)
        sway = math.sin(tau + 0.6)
        hips_ofs = [0.008 * leg_len * sway, 0.0, 0.012 * leg_len * breath]
        rots["Hips"] = (0.0, 2.0 * sway, 1.5 * sway)
        rots["Spine"] = (2.0 - 1.8 * breath, -2.5 * sway, 0.0)
        rots["Chest"] = (-1.5 * breath, -2.0 * sway, 0.0)
        rots["Neck"] = (1.0 * breath, 3.5 * sway, 0.0)
        rots["Head"] = (1.5 * breath, 4.0 * sway, 0.0)
        for side, sgn in (("L", 1), ("R", -1)):
            rots[f"UpperArm.{side}"] = (base_arm_x + 2.2 * breath, 0.0, _arm_z(4.0 + 2.5 * sgn * sway, side))
            rots[f"LowerArm.{side}"] = (base_elbow_x + 3.0 * (0.5 + 0.5 * breath), 0.0, 0.0)
            rots[f"UpperLeg.{side}"] = (3.5, 0.0, sgn * 1.2 * sway)
            rots[f"LowerLeg.{side}"] = (-7.0 + 2.0 * breath, 0.0, 0.0)
            rots[f"Foot.{side}"] = (3.5 - 1.0 * breath, 0.0, 0.0)
        return hips_ofs, rots

    if name in ("walk", "run", "sprint"):
        if name == "walk":
            stride, knee_lift, bounce, lean, arm_amp, elbow_base = 30.0, 42.0, 0.038, 5.0, 26.0, 24.0
        elif name == "run":
            stride, knee_lift, bounce, lean, arm_amp, elbow_base = 52.0, 78.0, 0.085, 16.0, 52.0, 68.0
        else:  # sprint
            stride, knee_lift, bounce, lean, arm_amp, elbow_base = 68.0, 96.0, 0.110, 28.0, 68.0, 86.0

        # Double-frequency pelvis vertical bounce (peaks mid-stance/flight, dips at contact)
        hips_ofs = [
            0.032 * leg_len * math.sin(tau),
            0.0,
            bounce * leg_len * (-math.cos(2.0 * tau) * 0.5 - 0.15),
        ]
        rots["Hips"] = (lean * 0.25, -7.0 * math.sin(tau), 4.5 * math.cos(tau))
        rots["Spine"] = (lean * 0.45 + 2.5 * math.cos(2.0 * tau), 9.0 * math.sin(tau), -2.5 * math.cos(tau))
        rots["Chest"] = (lean * 0.40, 8.0 * math.sin(tau), 0.0)
        rots["Neck"] = (-lean * 0.35, -5.0 * math.sin(tau), 0.0)
        rots["Head"] = (-lean * 0.35, -5.0 * math.sin(tau), 0.0)

        for side, phase in (("L", 0.0), ("R", math.pi)):
            ph = tau + phase
            # Thigh swings forward (+X) on sin(ph) > 0, pushes back (-X) on sin(ph) < 0
            thigh_x = stride * math.sin(ph) + 6.0
            # Knee bends (-X) sharply during forward swing (cos(ph) > 0) and softens on impact
            swing = max(0.0, math.cos(ph - 0.35))
            impact = max(0.0, -math.sin(ph)) * 0.28
            knee_x = -(8.0 + knee_lift * (swing ** 1.35) + knee_lift * impact)
            ankle_x = -14.0 * math.sin(ph + 0.5) + 12.0 * swing
            rots[f"UpperLeg.{side}"] = (thigh_x, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (knee_x, 0.0, 0.0)
            rots[f"Foot.{side}"] = (ankle_x, 0.0, 0.0)

            # Contra-lateral arm swing: when Left leg goes forward, Right arm swings forward!
            arm_ph = ph + math.pi
            fwd = arm_amp * math.sin(arm_ph)
            rots[f"UpperArm.{side}"] = (base_arm_x + 8.0, 0.0, _arm_z(fwd, side))
            rots[f"LowerArm.{side}"] = (elbow_base + 18.0 * max(0.0, math.sin(arm_ph)), 0.0, 0.0)
        return hips_ofs, rots

    if name == "jump":
        # Crouch anticipation (0..0.22) -> Explosive launch (0.22..0.55) -> Tuck apex (0.55..0.8) -> Land prep (0.8..1.0)
        crouch = _pulse(u, 0.15, 0.10)
        air = _smoothstep(0.20, 0.45, u) * (1.0 - _smoothstep(0.75, 1.0, u))
        hips_ofs = [0.0, 0.0, (-0.22 * crouch + 0.52 * air) * leg_len]
        rots["Spine"] = (22.0 * crouch - 10.0 * air, 0.0, 0.0)
        rots["Chest"] = (12.0 * crouch - 8.0 * air, 0.0, 0.0)
        rots["Head"] = (-14.0 * crouch + 8.0 * air, 0.0, 0.0)
        for side, asym in (("L", 1.0), ("R", 0.78)):
            rots[f"UpperLeg.{side}"] = (52.0 * crouch + 48.0 * air * asym, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-88.0 * crouch - 72.0 * air * asym, 0.0, 0.0)
            rots[f"Foot.{side}"] = (28.0 * crouch - 24.0 * air, 0.0, 0.0)
            rots[f"UpperArm.{side}"] = (-12.0 - 18.0 * crouch + 58.0 * air, 0.0, _arm_z(-25.0 * crouch + 32.0 * air, side))
            rots[f"LowerArm.{side}"] = (35.0 + 30.0 * air, 0.0, 0.0)
        return hips_ofs, rots

    if name == "fall":
        flutter = math.sin(tau * 2.0)
        hips_ofs = [0.0, 0.0, 0.18 * leg_len + 0.02 * leg_len * math.sin(tau)]
        rots["Spine"] = (10.0, 4.0 * math.sin(tau), 0.0)
        for side, sgn in (("L", 1), ("R", -1)):
            rots[f"UpperArm.{side}"] = (38.0 + 6.0 * sgn * flutter, 0.0, _arm_z(15.0 * flutter, side))
            rots[f"LowerArm.{side}"] = (42.0, 0.0, 0.0)
            rots[f"UpperLeg.{side}"] = (28.0 + 10.0 * sgn * math.sin(tau), 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-56.0 - 10.0 * sgn * math.sin(tau), 0.0, 0.0)
        return hips_ofs, rots

    if name == "dodge_roll":
        # Full 360° tucked forward combat roll with anticipation & recovery!
        roll_u = _smoothstep(0.10, 0.85, u)
        tuck = math.sin(math.pi * _smoothstep(0.05, 0.92, u))
        hips_ofs = [0.0, -0.35 * leg_len * math.sin(math.pi * u), -0.38 * leg_len * tuck]
        rots["Hips"] = (360.0 * roll_u, 0.0, 0.0)
        rots["Spine"] = (36.0 * tuck, 0.0, 0.0)
        rots["Chest"] = (28.0 * tuck, 0.0, 0.0)
        rots["Neck"] = (25.0 * tuck, 0.0, 0.0)
        for side in ("L", "R"):
            rots[f"UpperLeg.{side}"] = (78.0 * tuck, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-118.0 * tuck, 0.0, 0.0)
            rots[f"UpperArm.{side}"] = (25.0 * tuck - 12.0, 0.0, _arm_z(45.0 * tuck, side))
            rots[f"LowerArm.{side}"] = (88.0 * tuck + 18.0 * (1.0 - tuck), 0.0, 0.0)
        return hips_ofs, rots

    if name in ("block", "parry"):
        # High guard stance; parry adds a crisp outward deflection snap
        snap = _pulse(u, 0.34, 0.11) if name == "parry" else 0.2 * math.sin(tau)
        hips_ofs = [0.0, 0.0, -0.08 * leg_len]
        rots["Hips"] = (6.0, -18.0 + 28.0 * snap, 0.0)
        rots["Spine"] = (12.0, 16.0 + 22.0 * snap, 0.0)
        rots["Chest"] = (8.0, 12.0 + 18.0 * snap, 0.0)
        rots["UpperArm.L"] = (32.0 + 18.0 * snap, 0.0, _arm_z(55.0 - 45.0 * snap, "L"))
        rots["LowerArm.L"] = (95.0 - 35.0 * snap, 0.0, 0.0)
        rots["UpperArm.R"] = (26.0 + 22.0 * snap, 0.0, _arm_z(48.0 + 25.0 * snap, "R"))
        rots["LowerArm.R"] = (86.0 - 40.0 * snap, 0.0, 0.0)
        rots["UpperLeg.L"] = (24.0, 0.0, 0.0)
        rots["LowerLeg.L"] = (-36.0, 0.0, 0.0)
        rots["UpperLeg.R"] = (-12.0, 0.0, 0.0)
        rots["LowerLeg.R"] = (-22.0, 0.0, 0.0)
        return hips_ofs, rots

    if name in ("attack", "attack_light"):
        # Anticipation wind-up (0..0.26) -> Crisp diagonal slash snap (0.26..0.44) -> Hit-hold & settle (0.44..1.0)
        wind = _pulse(u, 0.20, 0.11)
        slash = _smoothstep(0.24, 0.40, u) * (1.0 - _smoothstep(0.62, 0.96, u))
        hips_ofs = [0.0, -0.14 * leg_len * slash, -0.09 * leg_len * (wind * 0.5 + slash)]
        rots["Hips"] = (6.0 * slash, 26.0 * wind - 34.0 * slash, 0.0)
        rots["Spine"] = (-10.0 * wind + 22.0 * slash, 22.0 * wind - 32.0 * slash, 0.0)
        rots["Chest"] = (-8.0 * wind + 16.0 * slash, 18.0 * wind - 28.0 * slash, 0.0)
        rots["Head"] = (4.0 * wind - 12.0 * slash, -25.0 * wind + 36.0 * slash, 0.0)
        # Right weapon arm winds high-right, snaps diagonally across chest!
        rots["UpperArm.R"] = (58.0 * wind + 14.0 * slash - 12.0, -25.0 * wind + 35.0 * slash, _arm_z(-42.0 * wind + 78.0 * slash, "R"))
        rots["LowerArm.R"] = (78.0 * wind + 22.0 * slash + 16.0, 0.0, 0.0)
        rots["Hand.R"] = (-20.0 * wind + 35.0 * slash, 35.0 * slash, 0.0)
        rots["UpperArm.L"] = (-10.0 + 18.0 * slash, 0.0, _arm_z(24.0 * wind - 32.0 * slash, "L"))
        rots["LowerArm.L"] = (46.0, 0.0, 0.0)
        rots["UpperLeg.L"] = (28.0 * slash + 8.0 * wind, 0.0, 0.0)
        rots["LowerLeg.L"] = (-42.0 * slash - 16.0 * wind, 0.0, 0.0)
        rots["UpperLeg.R"] = (-22.0 * slash, 0.0, 0.0)
        rots["LowerLeg.R"] = (-24.0 * (wind + slash * 0.5), 0.0, 0.0)
        return hips_ofs, rots

    if name == "attack_heavy":
        # Deep overhead two-handed / heavy slam (Wukong heavy smash feel!)
        wind = _smoothstep(0.0, 0.34, u) * (1.0 - _smoothstep(0.34, 0.46, u))
        slam = _smoothstep(0.34, 0.46, u) * (1.0 - _smoothstep(0.68, 0.98, u))
        hips_ofs = [0.0, (0.08 * wind - 0.24 * slam) * leg_len, (0.08 * wind - 0.22 * slam) * leg_len]
        rots["Hips"] = (-8.0 * wind + 18.0 * slam, 18.0 * wind - 16.0 * slam, 0.0)
        rots["Spine"] = (-24.0 * wind + 36.0 * slam, 14.0 * wind - 12.0 * slam, 0.0)
        rots["Chest"] = (-18.0 * wind + 26.0 * slam, 12.0 * wind - 10.0 * slam, 0.0)
        rots["Head"] = (16.0 * wind - 22.0 * slam, 0.0, 0.0)
        for side, bias in (("R", 1.0), ("L", 0.85)):
            rots[f"UpperArm.{side}"] = (92.0 * wind - 18.0 * slam - 10.0, 0.0, _arm_z(25.0 * wind + 72.0 * slam * bias, side))
            rots[f"LowerArm.{side}"] = (68.0 * wind + 16.0 * slam + 14.0, 0.0, 0.0)
        rots["Hand.R"] = (-25.0 * wind + 48.0 * slam, 0.0, 0.0)
        rots["UpperLeg.L"] = (16.0 * wind + 46.0 * slam, 0.0, 0.0)
        rots["LowerLeg.L"] = (-26.0 * wind - 64.0 * slam, 0.0, 0.0)
        rots["UpperLeg.R"] = (-18.0 * wind - 28.0 * slam, 0.0, 0.0)
        rots["LowerLeg.R"] = (-24.0 * wind - 36.0 * slam, 0.0, 0.0)
        return hips_ofs, rots

    if name == "attack_combo":
        # 3-hit martial combo: Right slash (0.18) -> Left reverse slash (0.48) -> Heavy overhead finisher (0.78)
        s1 = _pulse(u, 0.18, 0.08)
        s2 = _pulse(u, 0.48, 0.08)
        s3 = _pulse(u, 0.78, 0.10)
        hips_ofs = [0.0, (-0.10 * s1 - 0.14 * s2 - 0.25 * s3) * leg_len, (-0.08 * s1 - 0.08 * s2 - 0.20 * s3) * leg_len]
        rots["Hips"] = (14.0 * s3, -36.0 * s1 + 38.0 * s2 - 22.0 * s3, 0.0)
        rots["Spine"] = (18.0 * (s1 + s2) + 32.0 * s3, -30.0 * s1 + 32.0 * s2 - 18.0 * s3, 0.0)
        rots["Chest"] = (14.0 * s3, -24.0 * s1 + 26.0 * s2 - 15.0 * s3, 0.0)
        rots["UpperArm.R"] = (-12.0 + 25.0 * s1 + 45.0 * s2 + 52.0 * s3, 0.0, _arm_z(78.0 * s1 - 45.0 * s2 + 82.0 * s3, "R"))
        rots["LowerArm.R"] = (24.0 + 35.0 * s2 + 20.0 * s3, 0.0, 0.0)
        rots["UpperArm.L"] = (-12.0 + 20.0 * s1 + 28.0 * s2 + 42.0 * s3, 0.0, _arm_z(-30.0 * s1 + 72.0 * s2 + 65.0 * s3, "L"))
        rots["LowerArm.L"] = (38.0 + 25.0 * s2, 0.0, 0.0)
        rots["UpperLeg.L"] = (32.0 * (s1 + s3), 0.0, 0.0)
        rots["LowerLeg.L"] = (-48.0 * (s1 + s3) - 15.0 * s2, 0.0, 0.0)
        rots["UpperLeg.R"] = (32.0 * s2 - 20.0 * s3, 0.0, 0.0)
        rots["LowerLeg.R"] = (-48.0 * s2 - 25.0 * (s1 + s3), 0.0, 0.0)
        return hips_ofs, rots

    if name == "spin_slash":
        spin_u = _smoothstep(0.12, 0.84, u)
        active = math.sin(math.pi * _smoothstep(0.06, 0.94, u))
        hips_ofs = [0.0, 0.0, -0.14 * leg_len * active]
        rots["Hips"] = (12.0 * active, -360.0 * spin_u, 0.0)
        rots["Spine"] = (18.0 * active, 0.0, 0.0)
        rots["UpperArm.R"] = (28.0 * active - 8.0, 0.0, _arm_z(25.0 * active, "R"))
        rots["LowerArm.R"] = (14.0, 0.0, 0.0)
        rots["UpperArm.L"] = (22.0 * active - 8.0, 0.0, _arm_z(-25.0 * active, "L"))
        rots["LowerArm.L"] = (36.0, 0.0, 0.0)
        for side in ("L", "R"):
            rots[f"UpperLeg.{side}"] = (24.0 * active, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-38.0 * active, 0.0, 0.0)
        return hips_ofs, rots

    if name in ("cast", "shoot"):
        charge = _smoothstep(0.0, 0.35, u) * (1.0 - _smoothstep(0.45, 0.55, u))
        fire = _smoothstep(0.38, 0.48, u) * (1.0 - _smoothstep(0.75, 0.98, u))
        recoil = _pulse(u, 0.48, 0.07) if name == "shoot" else 0.0
        hips_ofs = [0.0, 0.08 * leg_len * recoil, -0.06 * leg_len * (charge + fire)]
        rots["Spine"] = (-12.0 * charge + 18.0 * fire - 14.0 * recoil, 0.0, 0.0)
        rots["Chest"] = (-10.0 * charge + 14.0 * fire, 0.0, 0.0)
        rots["UpperArm.R"] = (32.0 * (charge + fire) + 12.0 * recoil - 8.0, 0.0, _arm_z(-20.0 * charge + 74.0 * fire, "R"))
        rots["LowerArm.R"] = (85.0 * charge + 12.0 * fire + 28.0 * recoil, 0.0, 0.0)
        rots["UpperArm.L"] = (28.0 * (charge + fire) - 10.0, 0.0, _arm_z(68.0 * fire if name == "cast" else 42.0 * (charge + fire), "L"))
        rots["LowerArm.L"] = (78.0 * charge + 20.0 * fire, 0.0, 0.0)
        rots["UpperLeg.L"] = (18.0, 0.0, 0.0)
        rots["LowerLeg.L"] = (-26.0, 0.0, 0.0)
        return hips_ofs, rots

    if name == "hit":
        jolt = _pulse(u, 0.22, 0.14)
        hips_ofs = [0.0, 0.16 * leg_len * jolt, -0.08 * leg_len * jolt]
        rots["Hips"] = (-12.0 * jolt, 16.0 * jolt, 0.0)
        rots["Spine"] = (-26.0 * jolt, 18.0 * jolt, 8.0 * jolt)
        rots["Chest"] = (-20.0 * jolt, 12.0 * jolt, 0.0)
        rots["Head"] = (-28.0 * jolt, -20.0 * jolt, 10.0 * jolt)
        for side in ("L", "R"):
            rots[f"UpperArm.{side}"] = (24.0 * jolt - 10.0, 0.0, _arm_z(-32.0 * jolt, side))
            rots[f"LowerArm.{side}"] = (48.0 * jolt + 18.0, 0.0, 0.0)
            rots[f"UpperLeg.{side}"] = (18.0 * jolt, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-32.0 * jolt - 8.0, 0.0, 0.0)
        return hips_ofs, rots

    if name in ("death", "knockdown"):
        # Stagger back (0..0.35) -> Collapse to knees/back -> Settle flat on ground
        stagger = _pulse(u, 0.22, 0.12)
        fall_p = _smoothstep(0.28, 0.78, u)
        hips_ofs = [0.0, (0.18 * stagger + 0.35 * fall_p) * leg_len, -0.86 * leg_len * fall_p]
        rots["Hips"] = (-84.0 * fall_p - 14.0 * stagger, 12.0 * fall_p, 0.0)
        rots["Spine"] = (-18.0 * stagger + 12.0 * fall_p, 10.0 * stagger, 0.0)
        rots["Head"] = (-24.0 * stagger + 18.0 * fall_p, 22.0 * fall_p, 0.0)
        for side, sgn in (("L", 1), ("R", -1)):
            rots[f"UpperArm.{side}"] = (35.0 * fall_p - 10.0, 0.0, _arm_z(-25.0 * stagger - 15.0 * fall_p, side))
            rots[f"LowerArm.{side}"] = (42.0 * (1.0 - 0.5 * fall_p), 0.0, 0.0)
            rots[f"UpperLeg.{side}"] = (28.0 * stagger + 14.0 * fall_p, 0.0, sgn * 8.0 * fall_p)
            rots[f"LowerLeg.{side}"] = (-52.0 * stagger - 22.0 * fall_p, 0.0, 0.0)
        return hips_ofs, rots

    if name == "get_up":
        inv = 1.0 - _smoothstep(0.12, 0.88, u)
        push = _pulse(u, 0.48, 0.18)
        hips_ofs = [0.0, 0.28 * leg_len * inv, (-0.82 * inv - 0.12 * push) * leg_len]
        rots["Hips"] = (-80.0 * inv + 24.0 * push, 0.0, 0.0)
        rots["Spine"] = (32.0 * push, 0.0, 0.0)
        for side in ("L", "R"):
            rots[f"UpperLeg.{side}"] = (62.0 * push + 14.0 * inv, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-96.0 * push - 22.0 * inv, 0.0, 0.0)
            rots[f"UpperArm.{side}"] = (18.0 * push - 12.0, 0.0, _arm_z(45.0 * push, side))
            rots[f"LowerArm.{side}"] = (55.0 * push + 18.0, 0.0, 0.0)
        return hips_ofs, rots

    # victory
    cheer = math.sin(math.pi * _smoothstep(0.10, 0.90, u))
    pump = math.sin(tau * 2.0) * cheer
    hips_ofs = [0.0, 0.0, 0.05 * leg_len * abs(pump)]
    rots["Spine"] = (-12.0 * cheer, -10.0 * cheer, 0.0)
    rots["Chest"] = (-10.0 * cheer, 0.0, 0.0)
    rots["Head"] = (-12.0 * cheer, 8.0 * pump, 0.0)
    rots["UpperArm.R"] = (108.0 * cheer + 12.0 * pump - 14.0, 0.0, _arm_z(28.0 * cheer, "R"))
    rots["LowerArm.R"] = (32.0 * cheer + 16.0, 0.0, 0.0)
    rots["UpperArm.L"] = (22.0 * cheer - 14.0, 0.0, _arm_z(18.0 * cheer, "L"))
    rots["LowerArm.L"] = (52.0 * cheer + 18.0, 0.0, 0.0)
    return hips_ofs, rots


def sample_creature_clip(kind, name, u, scale_m):
    """Procedural gait & combat curves for quadruped, arachnid (8-leg tetrapod gait), and winged_drake."""
    tau = 2.0 * math.pi * u
    rots = {}
    hips_ofs = [0.0, 0.0, 0.0]

    if kind == "quadruped":
        if name == "idle":
            b = math.sin(tau)
            hips_ofs = [0.0, 0.0, 0.015 * scale_m * b]
            rots["Neck"] = (4.0 * b, 0.0, 0.0)
            rots["Head"] = (-3.0 * b, 5.0 * math.sin(tau + 0.7), 0.0)
            rots["Tail.01"] = (0.0, 0.0, 14.0 * math.sin(tau))
            rots["Tail.02"] = (0.0, 0.0, 22.0 * math.sin(tau - 0.8))
        elif name in ("walk", "run"):
            # Walk = diagonal trot (FL+BR in phase); Run = rotary gallop with spine flexion!
            amp = 32.0 if name == "walk" else 54.0
            hips_ofs = [0.0, 0.0, (0.03 if name == "walk" else 0.09) * scale_m * (-math.cos(2.0 * tau))]
            if name == "run":
                rots["Spine"] = (14.0 * math.sin(tau), 0.0, 0.0)
                rots["Neck"] = (-12.0 * math.sin(tau), 0.0, 0.0)
                phases = {"L_F": 0.0, "R_F": 0.65, "L_B": math.pi, "R_B": math.pi + 0.65}
            else:
                phases = {"L_F": 0.0, "R_B": 0.0, "R_F": math.pi, "L_B": math.pi}
            for side in ("L", "R"):
                pf = tau + phases[f"{side}_F"]
                pb = tau + phases[f"{side}_B"]
                rots[f"FrontUpper.{side}"] = (amp * math.sin(pf), 0.0, 0.0)
                rots[f"FrontLower.{side}"] = (-55.0 * max(0.0, math.cos(pf)), 0.0, 0.0)
                rots[f"BackUpper.{side}"] = (amp * math.sin(pb), 0.0, 0.0)
                rots[f"BackLower.{side}"] = (58.0 * max(0.0, math.cos(pb)), 0.0, 0.0)
            rots["Tail.01"] = (-12.0 * math.cos(tau), 0.0, 10.0 * math.sin(tau))
            rots["Tail.02"] = (-16.0 * math.cos(tau - 0.6), 0.0, 16.0 * math.sin(tau - 0.6))
        elif name in ("attack", "jump"):
            pounce = _pulse(u, 0.38, 0.16)
            hips_ofs = [0.0, -0.22 * scale_m * pounce, 0.24 * scale_m * pounce]
            rots["Spine"] = (-22.0 * pounce, 0.0, 0.0)
            rots["Neck"] = (24.0 * pounce, 0.0, 0.0)
            rots["Jaw"] = (-28.0 * pounce, 0.0, 0.0)
            for side in ("L", "R"):
                rots[f"FrontUpper.{side}"] = (62.0 * pounce, 0.0, 0.0)
                rots[f"FrontLower.{side}"] = (-45.0 * pounce, 0.0, 0.0)
                rots[f"BackUpper.{side}"] = (-42.0 * pounce, 0.0, 0.0)
        elif name == "hit":
            j = _pulse(u, 0.25, 0.14)
            hips_ofs = [0.0, 0.14 * scale_m * j, -0.06 * scale_m * j]
            rots["Neck"] = (-24.0 * j, 18.0 * j, 0.0)
        elif name == "death":
            f = _smoothstep(0.15, 0.78, u)
            hips_ofs = [0.0, 0.0, -0.45 * scale_m * f]
            rots["Hips"] = (0.0, 86.0 * f, 0.0)
        return hips_ofs, rots

    if kind == "arachnid":
        # Authentic alternating tetrapod gait: Group A (L1, R2, L3, R4) vs Group B (R1, L2, R3, L4)
        if name == "idle":
            b = math.sin(tau)
            hips_ofs = [0.0, 0.0, 0.022 * scale_m * b]
            rots["Abdomen"] = (5.0 * b, 0.0, 3.0 * math.cos(tau))
        elif name in ("walk", "run"):
            amp = 22.0 if name == "walk" else 36.0
            lift = 28.0 if name == "walk" else 44.0
            hips_ofs = [0.02 * scale_m * math.sin(tau), 0.0, 0.025 * scale_m * math.sin(2.0 * tau)]
            rots["Abdomen"] = (6.0 * math.sin(2.0 * tau), 0.0, -5.0 * math.sin(tau))
            for idx in range(1, 5):
                for side in ("L", "R"):
                    in_group_a = ((idx % 2 == 1) and side == "L") or ((idx % 2 == 0) and side == "R")
                    ph = tau + (0.0 if in_group_a else math.pi)
                    sgn = 1.0 if side == "L" else -1.0
                    rots[f"Leg{idx}_Upper.{side}"] = (lift * max(0.0, math.cos(ph)), 0.0, sgn * amp * math.sin(ph))
                    rots[f"Leg{idx}_Lower.{side}"] = (-lift * 0.85 * max(0.0, math.cos(ph)), 0.0, 0.0)
        elif name == "attack":
            rear = _pulse(u, 0.24, 0.12)
            strike = _pulse(u, 0.48, 0.11)
            hips_ofs = [0.0, (0.10 * rear - 0.24 * strike) * scale_m, (0.14 * rear - 0.06 * strike) * scale_m]
            rots["Hips"] = (-24.0 * rear + 18.0 * strike, 0.0, 0.0)
            rots["Abdomen"] = (22.0 * rear - 16.0 * strike, 0.0, 0.0)
            for side in ("L", "R"):
                rots[f"Leg1_Upper.{side}"] = (62.0 * rear - 38.0 * strike, 0.0, 0.0)
                rots[f"Leg2_Upper.{side}"] = (38.0 * rear - 22.0 * strike, 0.0, 0.0)
        elif name == "hit":
            j = _pulse(u, 0.24, 0.14)
            hips_ofs = [0.0, 0.15 * scale_m * j, -0.08 * scale_m * j]
            rots["Abdomen"] = (22.0 * j, 0.0, 0.0)
        elif name == "death":
            f = _smoothstep(0.12, 0.82, u)
            hips_ofs = [0.0, 0.0, -0.28 * scale_m * f]
            for idx in range(1, 5):
                for side in ("L", "R"):
                    rots[f"Leg{idx}_Upper.{side}"] = (-38.0 * f, 0.0, 0.0)
                    rots[f"Leg{idx}_Lower.{side}"] = (-78.0 * f, 0.0, 0.0)
        return hips_ofs, rots

    # winged_drake: aerodynamic two-segment phase-lagged wingbeat
    if name in ("idle", "fly", "run"):
        flap_amp = 46.0 if name in ("fly", "run") else 18.0
        lift_z = 0.16 if name in ("fly", "run") else 0.04
        # Body rises slightly as wings push down
        hips_ofs = [0.0, 0.0, lift_z * scale_m * (-math.sin(tau))]
        rots["Spine"] = (8.0 * math.cos(tau), 0.0, 0.0)
        rots["Head"] = (-6.0 * math.cos(tau), 0.0, 0.0)
        rots["Tail.01"] = (-14.0 * math.sin(tau - 0.5), 0.0, 8.0 * math.cos(tau))
        rots["Tail.02"] = (-20.0 * math.sin(tau - 1.1), 0.0, 14.0 * math.cos(tau - 0.5))
        for side, sgn in (("L", 1.0), ("R", -1.0)):
            # Inner wing leads; outer wing lags by 42 deg for natural whip-tip propulsion!
            rots[f"WingInner.{side}"] = (0.0, -sgn * flap_amp * math.sin(tau), 0.0)
            rots[f"WingOuter.{side}"] = (0.0, -sgn * flap_amp * 0.85 * math.sin(tau - 0.75), 0.0)
            rots[f"UpperLeg.{side}"] = (-22.0, 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-35.0, 0.0, 0.0)
    elif name == "walk":
        hips_ofs = [0.0, 0.0, 0.03 * scale_m * (-math.cos(2.0 * tau))]
        for side, ph in (("L", 0.0), ("R", math.pi)):
            rots[f"UpperLeg.{side}"] = (34.0 * math.sin(tau + ph), 0.0, 0.0)
            rots[f"LowerLeg.{side}"] = (-48.0 * max(0.0, math.cos(tau + ph)), 0.0, 0.0)
            rots[f"WingInner.{side}"] = (0.0, 0.0, (1 if side == "L" else -1) * 8.0 * math.sin(tau + ph))
        rots["Tail.01"] = (0.0, 0.0, 12.0 * math.sin(tau))
    elif name == "attack":
        wind = _pulse(u, 0.24, 0.12)
        lunge = _pulse(u, 0.52, 0.14)
        hips_ofs = [0.0, (0.12 * wind - 0.28 * lunge) * scale_m, 0.14 * wind * scale_m]
        rots["Spine"] = (-22.0 * wind + 28.0 * lunge, 0.0, 0.0)
        rots["Head"] = (-18.0 * wind + 34.0 * lunge, 0.0, 0.0)
        for side, sgn in (("L", 1.0), ("R", -1.0)):
            rots[f"WingInner.{side}"] = (0.0, -sgn * (42.0 * wind - 35.0 * lunge), 0.0)
            rots[f"WingOuter.{side}"] = (0.0, -sgn * (35.0 * wind - 45.0 * lunge), 0.0)
    elif name == "hit":
        j = _pulse(u, 0.24, 0.14)
        hips_ofs = [0.0, 0.16 * scale_m * j, -0.06 * scale_m * j]
        rots["Head"] = (-28.0 * j, 20.0 * j, 0.0)
    elif name == "death":
        f = _smoothstep(0.12, 0.80, u)
        hips_ofs = [0.0, 0.0, -0.38 * scale_m * f]
        rots["Spine"] = (28.0 * f, 0.0, 0.0)
        for side, sgn in (("L", 1.0), ("R", -1.0)):
            rots[f"WingInner.{side}"] = (0.0, sgn * 32.0 * f, 0.0)
            rots[f"WingOuter.{side}"] = (0.0, sgn * 45.0 * f, 0.0)
    return hips_ofs, rots
