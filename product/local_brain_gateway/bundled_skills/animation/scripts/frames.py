"""Look at a web animation over time: capture a page at exact moments and lay them out in one labelled image.

    python frames.py <url-or-html-file> <out.png> [--at 0,150,300,600,1200] [--count 8 --duration 1600]
                     [--size 1280x800] [--selector .hero] [--before click:#play] [--before hover:.card]
                     [--before scroll:900] [--cols 4] [--reduced-motion] [--track "#hero h1,.card"]
                     [--motion 8000 [--scene]]

Then open <out.png> with view_image. One image shows the motion; a single screenshot never does.

Time is exact, not "whatever moment the screenshot happened to land on": the page's clock is taken over before it loads
(Playwright's clock: Date, setTimeout, setInterval, requestAnimationFrame, performance.now), so JS-driven motion --
requestAnimationFrame loops, GSAP, three.js, canvas -- is stepped to each moment; CSS animations and transitions and
the Web Animations API are paused and set to the same moment, including ones that had already run out before the first
capture got there (a busy computer), so how fast the machine is does not change the pictures. Moments count from when
the page has loaded, or from the last --before action (a click that starts the animation, a hover, a scroll).
--reduced-motion loads the page the way it looks for people who turned motion off in their system settings.

Also printed (FRAMES {...} JSON): which kinds of motion the page used, console errors, the moments captured, and with
--track, where each tracked element was at each moment (x, y, width, height, opacity) -- numbers to read the spacing and
easing from, which a picture only hints at.

--motion MS samples the page 8 times a second for MS milliseconds (same stepped clock, a second page load) and measures
what moves, per shot, the way video_check.py does for a rendered video (_motion.py): the camera's pan / zoom, how much of
the picture keeps moving and where, how much never moves, how fast things cross it. With --scene the page is a film scene
(it will be recorded as video) and a shot with too little motion is reported as a problem; without it only the numbers.
"""
import base64
import html
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    getattr(_s, "reconfigure", lambda **_: None)(encoding="utf-8", errors="replace")

# Counts animation frames the page asks for, so the report can say whether JS drives the motion at all.
COUNT_RAF = """
(() => {
  window.__openlumindRaf = 0;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { window.__openlumindRaf++; return raf(cb); };
})();
"""

# Keeps every CSS animation / transition / Web Animation the page starts, so SEEK can still set one to the moment after it
# has run out. CSS and Web Animations run on the page's real clock until the first SEEK pauses them; one that ends first
# drops out of document.getAnimations() and was simply left at its end (11-23: with 0.7 s between the click and the next
# Playwright call -- a busy machine -- the 600 ms click transition was at 600px in all three frames, "0 ms" included).
# A class / style change is caught in the same task, before anything can run out; hover, focus and page-load ones come
# with their events. window.__openlumindAll() = the live ones plus the kept ones that finished (not cancelled ones) -- only
# those the last --before step started (or, with no step, the load): one an earlier step started and that ended before
# the last step (a menu the first click opened) stays at its end, as before.
KEEP = """
(() => {
  const kept = window.__openlumindKept = new Set();
  const keepAll = () => { for (const a of document.getAnimations()) kept.add(a); };
  new MutationObserver(keepAll).observe(document, { subtree: true, attributes: true });
  for (const type of ["transitionrun", "animationstart"]) document.addEventListener(type, keepAll, true);
  for (const type of ["DOMContentLoaded", "load"]) window.addEventListener(type, keepAll, true);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) { const a = animate.apply(this, args); kept.add(a); return a; };
  window.__openlumindAll = () => {
    const live = document.getAnimations(), on = new Set(live), older = window.__openlumindOlder || new Set();
    return live.concat([...kept].filter((a) => !on.has(a) && !older.has(a) && a.playState === "finished"));
  };
})();
"""
PRE = "window.__openlumindPre = new Set(window.__openlumindAll ? window.__openlumindAll() : document.getAnimations())"
# Right before the last --before step: everything started so far is "older" than it (see __openlumindAll).
OLDER = "window.__openlumindKept && (window.__openlumindOlder = new Set([...document.getAnimations(), ...window.__openlumindKept]))"

# Where the tracked elements are right now (first match of each selector).
TRACK = """
(sels) => sels.map((sel) => {
  const el = document.querySelector(sel);
  if (!el) return { sel, missing: true };
  const r = el.getBoundingClientRect();
  const r1 = (v) => Math.round(v * 10) / 10;
  return { sel, x: r1(r.x), y: r1(r.y), w: r1(r.width), h: r1(r.height), opacity: r1(Number(getComputedStyle(el).opacity)) };
})
"""

# Pause every CSS / Web Animation and set it to moment `t`. At the first sample: with no --before step, everything counts
# from the page load (they began when the page did); after --before steps, the ones those steps started count from the
# step (a click's transition starts at 0 -- 10-21: counted from the first sample it was already a few degrees turned)
# and the ones running before it are as far as they got. Ones that appear later count from where they were first seen.
SEEK = """
([t, fromLoad]) => {
  const first = !window.__openlumindSeen;
  const seen = window.__openlumindSeen || (window.__openlumindSeen = new Map());
  const out = { css: 0, transitions: 0, waapi: 0 };
  for (const a of window.__openlumindAll ? window.__openlumindAll() : document.getAnimations()) {
    const pre = window.__openlumindPre || new Set();
    if (!seen.has(a)) seen.set(a, first ? { base: fromLoad || !pre.has(a) ? 0 : (a.currentTime || 0), at: 0 } : { base: 0, at: t });
    const s = seen.get(a);
    a.pause();
    a.currentTime = s.base + (t - s.at);
    if (a instanceof CSSTransition) out.transitions++; else if (a instanceof CSSAnimation) out.css++; else out.waapi++;
  }
  return out;
}
"""


def parse(argv):
    if len(argv) < 2:
        raise SystemExit(__doc__)
    opts = {"before": [], "reduced": "--reduced-motion" in argv, "scene": "--scene" in argv}
    argv = [a for a in argv if a not in ("--reduced-motion", "--scene")]
    rest = argv[2:]
    i = 0
    while i < len(rest):
        key = rest[i].lstrip("-")
        val = rest[i + 1] if i + 1 < len(rest) else ""
        if key == "before":
            opts["before"].append(val)
        else:
            opts[key] = val
        i += 2
    return argv[0], argv[1], opts


def moments(opts):
    if "at" in opts:
        return [int(float(x)) for x in opts["at"].split(",") if x.strip()]
    count = max(2, int(opts.get("count", 8)))
    duration = float(opts.get("duration", 1600))
    return [round(duration * i / (count - 1)) for i in range(count)]


def target_url(src):
    if src.startswith(("http://", "https://", "file://", "data:")):
        return src
    return Path(src).resolve().as_uri()


def run_before(page, step):
    kind, _, arg = step.partition(":")
    if kind == "click":
        page.click(arg)
    elif kind == "hover":
        page.hover(arg)
    elif kind == "focus":
        page.focus(arg)
    elif kind == "press":
        page.keyboard.press(arg)
    elif kind == "scroll":
        page.mouse.wheel(0, float(arg or 600))
    elif kind == "eval":
        page.evaluate(arg)
    elif kind == "wait":
        page.clock.run_for(int(float(arg or 0)))
    else:
        raise SystemExit("unknown --before step %r (click: hover: focus: press: scroll: eval: wait:)" % step)


def run_steps(page, steps):
    for i, step in enumerate(steps):
        if i == len(steps) - 1:
            page.evaluate(OLDER)
        run_before(page, step)


def compose(page, shots, cols, out):
    cells = "".join(
        '<figure><img src="data:image/png;base64,%s"><figcaption>%s</figcaption></figure>'
        % (base64.b64encode(png).decode(), html.escape(label))
        for label, png in shots
    )
    page.set_content(
        "<style>body{margin:0;padding:12px;background:#2b2b2b;font:600 15px system-ui,sans-serif;color:#eee}"
        ".g{display:grid;grid-template-columns:repeat(%d,minmax(0,1fr));gap:12px}"
        "figure{margin:0;background:#fff;border-radius:6px;overflow:hidden}"
        "img{display:block;width:100%%;height:auto}figcaption{padding:6px 10px;background:#111}</style>"
        '<div class="g">%s</div>' % (cols, cells)
    )
    page.wait_for_load_state("load")
    page.locator(".g").screenshot(path=out)


MOTION_FPS = 8      # _motion.py's thresholds are per pair of samples a quarter second apart at this rate
MOTION_W = 256


def capture_motion(browser, src, opts, viewport, ms):
    """The page every 1/8 s for ms milliseconds, grey and MOTION_W wide, measured per shot (see _motion.py)."""
    import io

    import numpy as np
    from PIL import Image

    import _motion
    page = browser.new_page(viewport=viewport, device_scale_factor=1, reduced_motion="reduce" if opts["reduced"] else "no-preference")
    page.clock.pause_at(1_000_000)  # pause_at alone, as in main()
    page.add_init_script(KEEP)
    page.goto(target_url(src), wait_until="load")
    page.evaluate(PRE)
    run_steps(page, opts["before"])
    target = page.locator(opts["selector"]).first if opts.get("selector") else page
    tick = 1000 // MOTION_FPS
    frames = []
    for i in range(int(ms // tick) + 1):
        if i:
            page.clock.run_for(tick)
        page.evaluate(SEEK, [i * tick, not opts["before"]])
        im = Image.open(io.BytesIO(target.screenshot())).convert("L")
        h = max(2 * _motion.CELL, int(round(MOTION_W * im.height / im.width / 2)) * 2)
        frames.append(np.asarray(im.resize((MOTION_W, h), Image.BICUBIC), dtype=np.float32) / 255.0)
    page.close()
    ps = _motion.analyze(frames, MOTION_FPS)
    spans, transitions = _motion.shots(ps, ms / 1000)
    shots = [r for r in (_motion.span_report(ps, a, b) for a, b in spans) if r]
    problems = [f"镜头 {i}（{r['from']}–{r['to']}s）{said}" for i, r in enumerate(shots, 1) if (said := _motion.problem(r))] if opts["scene"] else []
    lines = [f"运动（{ms:g} 毫秒、每秒 {MOTION_FPS} 帧、{MOTION_W} 像素宽量的；镜头自己的推拉平移扣掉以后再看画面里的东西）："]
    lines += [f"  镜头 {i} · {r['from']}–{r['to']}s：{_motion.describe(r)}" for i, r in enumerate(shots, 1)] or ["  没量出来（画面太小，或者不到 3 帧）"]
    if transitions:
        lines.append("  切换 / 转场：" + "、".join(f"{a}–{b}s" for a, b in transitions[:12]))
    if problems:
        lines += ["问题："] + [f"- {p}" for p in problems] + [_motion.ADVICE]
    return {"shots": shots, "transitions": transitions, "problems": problems}, lines


def launch(p):
    """Playwright's own Chromium; until the IDE has finished downloading it, the Chrome or Edge already on this computer."""
    tried = []
    for channel in (None, "chrome", "msedge"):
        try:
            return p.chromium.launch(channel=channel) if channel else p.chromium.launch()
        except Exception as ex:  # noqa: BLE001 - try the next browser, report all if none starts
            tried.append("%s: %s" % (channel or "playwright chromium", str(ex).splitlines()[0][:160]))
    raise SystemExit("no browser could start:\n  " + "\n  ".join(tried))


def main():
    src, out, opts = parse(sys.argv[1:])
    out = os.path.abspath(out)
    width, height = (int(x) for x in opts.get("size", "1280x800").lower().split("x"))
    times = moments(opts)
    errors = []
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1,
                                reduced_motion="reduce" if opts["reduced"] else "no-preference")
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        # Stop the page's clock before it loads: started after, a requestAnimationFrame loop has already run in real
        # time while the page loaded (10-21 test page: a 1.2 s loop was at its end in the "0 ms" frame).
        # pause_at alone -- it installs the clock itself. 11-23: install(time=T) then pause_at(T) failed on a busy machine:
        # install sets the fake clock running in real time, and once ~0.1 s passed before pause_at got there, T was "in the
        # past" and Playwright threw "Cannot fast-forward to the past" (nothing captured). Measured: 0.2 s between the two
        # calls failed 2/2; pause_at alone after a 1 s wait was fine 2/2.
        page.clock.pause_at(1_000_000)
        # After the clock: its own requestAnimationFrame replaces whatever an earlier init script wrapped.
        page.add_init_script(COUNT_RAF)
        page.add_init_script(KEEP)
        page.goto(target_url(src), wait_until="load")
        page.evaluate(PRE)
        run_steps(page, opts["before"])
        target = page.locator(opts["selector"]).first if opts.get("selector") else page
        tracked = [x.strip() for x in opts.get("track", "").split(",") if x.strip()]
        shots, kinds, now, track = [], {"css": 0, "transitions": 0, "waapi": 0}, 0, []
        raf_start = page.evaluate("window.__openlumindRaf || 0")
        for t in sorted(times):
            if t > now:
                page.clock.run_for(t - now)
                now = t
            seen = page.evaluate(SEEK, [t, not opts["before"]])
            kinds = {k: max(kinds[k], seen[k]) for k in kinds}
            if tracked:
                track.append({"ms": t, "elements": page.evaluate(TRACK, tracked)})
            shots.append(("%d ms" % t, target.screenshot()))
        raf = page.evaluate("window.__openlumindRaf || 0") - raf_start
        cols = int(opts.get("cols") or (4 if len(shots) > 4 else len(shots)))
        sheet = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
        compose(sheet, shots, cols, out)
        moves, lines = (capture_motion(browser, src, opts, {"width": width, "height": height}, float(opts["motion"]))
                        if opts.get("motion") else (None, []))
        browser.close()
    for line in lines:
        print(line)
    print("FRAMES " + json.dumps({
        "out": out, "moments_ms": sorted(times),
        "motion": {**kinds, "animation_frames_requested": raf}, "reduced_motion": opts["reduced"],
        "console_errors": errors[:5],
        **({"track": track} if track else {}),
        **({"motion": moves} if moves else {}),
    }, ensure_ascii=False, default=float))


if __name__ == "__main__":
    main()
