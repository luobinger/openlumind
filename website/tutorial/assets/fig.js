/* OpenLumind 交互课堂 · 图册生成器
   所有图都由数据生成 SVG：结构图（flow）、时序图（sequence）、章首插画（cover）、线性图标（icon）。
   运行在浏览器内，不依赖任何外部库。 */
(function () {
  "use strict";
  var F = (window.OLFig = {});
  var NS = "http://www.w3.org/2000/svg";
  var reduced = false;
  try {
    reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    reduced = false;
  }

  function esc(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function el(tag, attrs, parent) {
    var node = document.createElementNS(NS, tag);
    if (attrs) {
      for (var key in attrs) {
        if (attrs[key] !== null && attrs[key] !== undefined && attrs[key] !== false) {
          node.setAttribute(key, attrs[key]);
        }
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function txt(parent, x, y, value, cls, anchor) {
    var node = el(
      "text",
      { x: x, y: y, class: cls || "", "text-anchor": anchor || "start" },
      parent
    );
    node.textContent = value;
    return node;
  }

  function frame(mount, w, h, cls, label) {
    mount.innerHTML = "";
    return el(
      "svg",
      {
        viewBox: "0 0 " + w + " " + h,
        class: "dg " + (cls || ""),
        role: "img",
        "aria-label": label || "",
      },
      mount
    );
  }

  /* ---------- 结构图 ---------- */
  function port(n, side) {
    if (side === "r") return { x: n.x + n.w, y: n.y + n.h / 2 };
    if (side === "l") return { x: n.x, y: n.y + n.h / 2 };
    if (side === "t") return { x: n.x + n.w / 2, y: n.y };
    return { x: n.x + n.w / 2, y: n.y + n.h };
  }

  function route(a, b, edge) {
    var ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    var bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    var dx = bc.x - ac.x;
    var dy = bc.y - ac.y;
    var exit = edge.exit;
    var enter = edge.enter;
    if (!exit || !enter) {
      /* 两个盒子在同一行/列且有重叠时走直线；否则从主导方向的侧面出、另一轴的侧面进。 */
      var alignedH = Math.abs(dy) <= Math.min(a.h, b.h) / 2;
      var alignedV = Math.abs(dx) <= Math.min(a.w, b.w) / 2;
      if (alignedH && !edge.via) {
        exit = exit || (dx >= 0 ? "r" : "l");
        enter = enter || (dx >= 0 ? "l" : "r");
      } else if (alignedV && !edge.via) {
        exit = exit || (dy >= 0 ? "b" : "t");
        enter = enter || (dy >= 0 ? "t" : "b");
      } else {
        var horizontalFirst = Math.abs(dx) >= Math.abs(dy);
        exit = exit || (horizontalFirst ? (dx >= 0 ? "r" : "l") : dy >= 0 ? "b" : "t");
        enter =
          enter ||
          (exit === "r" || exit === "l" ? (dy >= 0 ? "t" : "b") : dx >= 0 ? "l" : "r");
      }
    }
    var p1 = port(a, exit);
    var p2 = port(b, enter);
    /* p1 / p2：显式指定出入点，用于同一节点上多条边需要错开的情形。 */
    if (edge.p1) p1 = { x: edge.p1[0], y: edge.p1[1] };
    if (edge.p2) p2 = { x: edge.p2[0], y: edge.p2[1] };
    var pts = [p1];
    if (edge.via) {
      pts = pts.concat(
        edge.via.map(function (point) {
          return { x: point[0], y: point[1] };
        })
      );
    } else {
      var hExit = exit === "r" || exit === "l";
      var hEnter = enter === "r" || enter === "l";
      if (hExit && hEnter) {
        if (Math.abs(p1.y - p2.y) >= 1) {
          var mx = (p1.x + p2.x) / 2;
          pts.push({ x: mx, y: p1.y }, { x: mx, y: p2.y });
        }
      } else if (hExit) {
        pts.push({ x: p2.x, y: p1.y });
      } else if (hEnter) {
        pts.push({ x: p1.x, y: p2.y });
      } else {
        var my = (p1.y + p2.y) / 2;
        pts.push({ x: p1.x, y: my }, { x: p2.x, y: my });
      }
    }
    pts.push(p2);
    /* shift：让“返回方向”的边与正向边错开，只用于左右出入的水平边。 */
    if (edge.shift && hExit && hEnter) {
      pts = pts.map(function (p) {
        return { x: p.x, y: p.y + edge.shift };
      });
    }
    return pts;
  }

  function pathData(pts) {
    return (
      "M" +
      pts
        .map(function (p) {
          return Math.round(p.x * 10) / 10 + " " + Math.round(p.y * 10) / 10;
        })
        .join(" L")
    );
  }

  F.flow = function (mount, spec) {
    var svg = frame(mount, spec.w || 960, spec.h || 340, "flow", spec.label || "结构示意图");
    (spec.groups || []).forEach(function (g) {
      el(
        "rect",
        { x: g.x, y: g.y, width: g.w, height: g.h, rx: 18, class: "dg-group " + (g.tone || "") },
        svg
      );
      if (g.label) txt(svg, g.x + 16, g.y + 24, g.label, "dg-group-label");
    });
    (spec.captions || []).forEach(function (c) {
      txt(svg, c.x, c.y, c.text, c.cls || "dg-sub", c.anchor);
    });

    var byId = {};
    (spec.nodes || []).forEach(function (n) {
      byId[n.id] = n;
    });

    var edgePaths = [];
    var edgeLabels = [];
    var edgeArrows = [];
    (spec.edges || []).forEach(function (edge, index) {
      var pts = route(byId[edge.from], byId[edge.to], edge);
      var n = pts.length;
      var last = pts[n - 1];
      var prev = pts[n - 2];
      var ux = last.x - prev.x;
      var uy = last.y - prev.y;
      var len = Math.hypot(ux, uy) || 1;
      ux /= len;
      uy /= len;
      var head = edge.head === false ? 0 : 10;
      var tip = last;
      var base = { x: tip.x - ux * head, y: tip.y - uy * head };
      var drawPts = pts.slice(0, n - 1).concat([base]);
      var path = el(
        "path",
        { d: pathData(drawPts), class: "dg-edge", "data-kind": edge.kind || "" },
        svg
      );
      edgePaths.push(path);
      var arrow = null;
      if (head) {
        arrow = el(
          "polygon",
          {
            class: "dg-arrow",
            points:
              tip.x +
              "," +
              tip.y +
              " " +
              (base.x - uy * 5) +
              "," +
              (base.y + ux * 5) +
              " " +
              (base.x + uy * 5) +
              "," +
              (base.y - ux * 5),
          },
          svg
        );
      }
      edgeArrows.push(arrow);
      var label = null;
      if (edge.label) {
        var at = edge.labelAt == null ? 0.5 : edge.labelAt;
        var point = pts[Math.min(pts.length - 2, Math.floor(at * (pts.length - 1)))];
        try {
          var total = path.getTotalLength();
          point = path.getPointAtLength(total * at);
        } catch (e) {
          /* 尚未布局时退回折点 */
        }
        label = txt(
          svg,
          point.x + (edge.labelDx || 0),
          point.y + (edge.labelDy == null ? -7 : edge.labelDy),
          edge.label,
          "dg-edge-label",
          edge.labelAnchor || "middle"
        );
      }
      edgeLabels.push(label);
      var hit = el(
        "path",
        { d: pathData(pts), class: "dg-edge-hit", "data-edge": index, tabindex: "-1" },
        svg
      );
      function pick() {
        if (spec.onPickEdge) spec.onPickEdge(index, edge);
      }
      hit.addEventListener("click", pick);
    });

    var nodeEls = {};
    (spec.nodes || []).forEach(function (n) {
      var g = el(
        "g",
        {
          class: "dg-node",
          "data-id": n.id,
          tabindex: "0",
          role: "button",
          "aria-label": n.title + (n.sub ? "，" + n.sub : ""),
          "data-tone": n.tone || null,
        },
        svg
      );
      el("rect", { x: n.x, y: n.y, width: n.w, height: n.h, rx: n.rx == null ? 12 : n.rx }, g);
      var tx = n.x + (n.pad == null ? 14 : n.pad);
      if (n.center) {
        txt(g, n.x + n.w / 2, n.y + n.h / 2 + 5, n.title, "dg-title", "middle");
      } else {
        txt(g, tx, n.y + 24, n.title, "dg-title");
        if (n.sub) txt(g, tx, n.y + 43, n.sub, "dg-sub");
        if (n.tiny) txt(g, tx, n.y + (n.sub ? 60 : 43), n.tiny, "dg-tiny");
      }
      function pick() {
        if (spec.onPick) spec.onPick(n.id);
      }
      g.addEventListener("click", pick);
      g.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          pick();
        }
      });
      nodeEls[n.id] = g;
    });

    var packet = null;
    var raf = 0;

    function set(active, edges) {
      var on = active && active.length ? active : null;
      (spec.nodes || []).forEach(function (n) {
        var g = nodeEls[n.id];
        g.classList.toggle("active", !!on && on.indexOf(n.id) >= 0);
        g.classList.toggle("dim", !!on && spec.dim !== false && on.indexOf(n.id) < 0);
      });
      edgePaths.forEach(function (path, index) {
        var hot = !!edges && edges.indexOf(index) >= 0;
        path.classList.toggle("active", hot);
        if (edgeArrows[index]) edgeArrows[index].classList.toggle("active", hot);
        if (edgeLabels[index]) edgeLabels[index].classList.toggle("on", hot);
      });
    }

    function pulse(index) {
      var path = edgePaths[index];
      if (!path) return;
      if (raf) cancelAnimationFrame(raf);
      if (packet) packet.remove();
      if (reduced) return;
      packet = el("circle", { r: 6, class: "dg-packet run" }, svg);
      var total = path.getTotalLength();
      var start = performance.now();
      var duration = 620;
      function tick(now) {
        var t = Math.min(1, (now - start) / duration);
        var eased = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
        var point = path.getPointAtLength(total * eased);
        packet.setAttribute("cx", point.x);
        packet.setAttribute("cy", point.y);
        if (t < 1) {
          raf = requestAnimationFrame(tick);
        } else {
          raf = 0;
          packet.classList.remove("run");
        }
      }
      raf = requestAnimationFrame(tick);
    }

    return {
      svg: svg,
      set: set,
      pulse: pulse,
      node: function (id) {
        return nodeEls[id];
      },
      focus: function (id) {
        if (nodeEls[id]) nodeEls[id].focus();
      },
    };
  };

  /* ---------- 时序图 ---------- */
  F.sequence = function (mount, spec) {
    var actors = spec.actors;
    var steps = spec.steps;
    var W = spec.w || 940;
    var padX = spec.padX || 64;
    var headH = 58;
    var rowH = spec.rowH || 46;
    var H = headH + steps.length * rowH + 18;
    var svg = frame(mount, W, H, "seq", spec.label || "时序图");
    var colW = (W - padX * 2) / actors.length;
    var xs = actors.map(function (a, i) {
      return Math.round(padX + colW * (i + 0.5));
    });
    var bottom = H - 10;
    var rowAt = function (i) {
      return headH + i * rowH;
    };

    (spec.bands || []).forEach(function (b) {
      var y = rowAt(b.from) + 3;
      var h = (b.to - b.from + 1) * rowH - 6;
      el("rect", { x: 6, y: y, width: W - 12, height: h, rx: 10, class: "band" }, svg);
      if (b.label) txt(svg, 18, y + 14, b.label, "band-label");
    });

    xs.forEach(function (x) {
      el("line", { x1: x, y1: headH - 6, x2: x, y2: bottom, class: "lifeline" }, svg);
    });

    var lanes = [];
    var msgs = [];
    var labels = [];
    steps.forEach(function (s, i) {
      var y = rowAt(i);
      var my = y + Math.round(rowH * 0.64);
      var lane = el("rect", { x: 6, y: y, width: W - 12, height: rowH, class: "lane" }, svg);
      var title = el("title", {}, lane);
      title.textContent = (i + 1) + ". " + s.label + (s.note ? " — " + s.note : "");
      lane.addEventListener("click", function () {
        if (spec.onPick) spec.onPick(i);
      });
      lanes.push(lane);

      var from = -1;
      var to = -1;
      actors.forEach(function (a, k) {
        if (a.id === s.from) from = k;
        if (a.id === s.to) to = k;
      });
      var msg;
      var label;
      if (from === to) {
        var x = xs[from];
        msg = el(
          "path",
          {
            class: "self",
            d:
              "M" + x + " " + (my - 9) + " h34 a6 6 0 0 1 6 6 v8 a6 6 0 0 1 -6 6 h-24",
          },
          svg
        );
        el(
          "polygon",
          { class: "dg-arrow", points: x + 10 + "," + (my + 11) + " " + (x + 19) + "," + (my + 6.5) + " " + (x + 19) + "," + (my + 15.5) },
          svg
        );
        label = txt(svg, x + 52, my + 5, s.label, "msg-label");
      } else {
        var x1 = xs[from];
        var x2 = xs[to];
        var sign = x2 >= x1 ? 1 : -1;
        var end = x2 - sign * 2;
        msg = el(
          "path",
          { class: "msg" + (s.kind === "ret" ? " ret" : ""), d: "M" + x1 + " " + my + " L" + (end - sign * 9) + " " + my },
          svg
        );
        el(
          "polygon",
          {
            class: "dg-arrow",
            points:
              end + "," + my + " " + (end - sign * 9) + "," + (my - 4.5) + " " + (end - sign * 9) + "," + (my + 4.5),
          },
          svg
        );
        label = txt(svg, (x1 + x2) / 2, my - 8, s.label, "msg-label", "middle");
      }
      msgs.push(msg);
      labels.push(label);
      if (!spec.hideNumbers) txt(svg, 16, my + 4, String(i + 1).padStart(2, "0"), "msg-no");
    });

    var actorEls = actors.map(function (a, i) {
      var g = el("g", { class: "actor", "data-id": a.id }, svg);
      var w = Math.min(colW - 18, 168);
      el("rect", { x: xs[i] - w / 2, y: 8, width: w, height: 40, rx: 13 }, g);
      txt(g, xs[i], 25, a.name, "", "middle");
      if (a.sub) txt(g, xs[i], 40, a.sub, "sub", "middle");
      return g;
    });

    function set(active) {
      lanes.forEach(function (lane, i) {
        lane.setAttribute("class", "lane" + (i === active ? " active" : ""));
      });
      msgs.forEach(function (msg, i) {
        msg.setAttribute(
          "class",
          (steps[i].from === steps[i].to ? "self" : "msg" + (steps[i].kind === "ret" ? " ret" : "")) +
            (i === active ? " active" : "")
        );
        labels[i].setAttribute("class", "msg-label" + (i === active ? " active" : ""));
      });
      var step = steps[active];
      actorEls.forEach(function (g, i) {
        var on = !!step && (actors[i].id === step.from || actors[i].id === step.to);
        g.setAttribute("class", "actor" + (on ? " active" : ""));
      });
    }

    return { svg: svg, set: set };
  };

  /* ---------- 横向阶段条（管线） ---------- */
  F.pipeline = function (mount, spec) {
    var stages = spec.stages;
    var W = spec.w || 960;
    var gap = 8;
    var sw = (W - gap * (stages.length - 1)) / stages.length;
    var H = spec.sub ? 104 : 74;
    var svg = frame(mount, W, H, "flow", spec.label || "阶段示意图");
    var rects = [];
    stages.forEach(function (s, i) {
      var x = i * (sw + gap);
      var g = el(
        "g",
        { class: "dg-node", "data-id": s.id, tabindex: "0", role: "button", "aria-label": s.title, "data-tone": s.tone || null },
        svg
      );
      var body = el("rect", { x: x, y: 10, width: sw, height: H - 20, rx: 12 }, g);
      rects.push(g);
      txt(g, x + sw / 2, spec.sub ? 36 : H / 2 + 2, s.title, "dg-title", "middle");
      if (s.sub) txt(g, x + sw / 2, 58, s.sub, "dg-sub", "middle");
      if (s.tiny) txt(g, x + sw / 2, 76, s.tiny, "dg-tiny", "middle");
      function pick() {
        if (spec.onPick) spec.onPick(s.id, i);
      }
      g.addEventListener("click", pick);
      g.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          pick();
        }
      });
    });
    function set(active) {
      rects.forEach(function (g, i) {
        g.classList.toggle("active", active === i);
        g.classList.toggle("dim", active >= 0 && active !== i && spec.dim !== false);
      });
    }
    return { svg: svg, set: set };
  };

  /* ---------- 章首插画 ---------- */
  function shape(svg, tag, attrs) {
    return el(tag, attrs, svg);
  }

  var MOTIFS = {
    orbit: function (svg) {
      shape(svg, "circle", { cx: 330, cy: 214, r: 128, fill: "none", stroke: "#0f9678", "stroke-width": 1.5, "stroke-dasharray": "4 9", opacity: 0.5 });
      [
        [330, 92, "#0f9678"],
        [446, 214, "#3c6c9c"],
        [330, 336, "#a8691c"],
        [214, 214, "#6457b3"],
      ].forEach(function (p) {
        shape(svg, "line", { x1: 330, y1: 214, x2: p[0], y2: p[1], stroke: "#0f9678", "stroke-width": 1.6, opacity: 0.45 });
        shape(svg, "circle", { cx: p[0], cy: p[1], r: 25, fill: "#ffffff", stroke: p[2], "stroke-width": 2.4 });
        shape(svg, "circle", { cx: p[0], cy: p[1], r: 9, fill: p[2], opacity: 0.85 });
      });
      shape(svg, "rect", { x: 288, y: 172, width: 84, height: 84, rx: 24, fill: "#074639" });
      shape(svg, "circle", { cx: 322, cy: 214, r: 15, fill: "none", stroke: "#4de0a9", "stroke-width": 6 });
      shape(svg, "rect", { x: 346, y: 192, width: 9, height: 44, rx: 4.5, fill: "#ffffff", opacity: 0.92 });
    },
    strata: function (svg) {
      var tones = ["#0f9678", "#3fbf9c", "#8fe0c3", "#c9f0e0"];
      tones.forEach(function (tone, i) {
        var y = 270 - i * 54;
        shape(svg, "path", {
          d: "M190 " + (y + 26) + " L330 " + (y - 26 + 26) + " L470 " + (y + 26) + " L330 " + (y + 78) + " Z",
          fill: tone,
          opacity: 0.92 - i * 0.05,
          stroke: "#ffffff",
          "stroke-width": 2,
        });
      });
      shape(svg, "circle", { cx: 330, cy: 92, r: 12, fill: "#074639" });
      shape(svg, "circle", { cx: 330, cy: 92, r: 22, fill: "none", stroke: "#4de0a9", "stroke-width": 3 });
    },
    stream: function (svg) {
      shape(svg, "rect", { x: 92, y: 150, width: 104, height: 128, rx: 20, fill: "#ffffff", stroke: "#c9d9d1", "stroke-width": 2 });
      shape(svg, "rect", { x: 464, y: 150, width: 104, height: 128, rx: 20, fill: "#ffffff", stroke: "#c9d9d1", "stroke-width": 2 });
      shape(svg, "rect", { x: 296, y: 118, width: 68, height: 192, rx: 20, fill: "#074639" });
      shape(svg, "circle", { cx: 330, cy: 214, r: 14, fill: "none", stroke: "#4de0a9", "stroke-width": 6 });
      [172, 214, 256].forEach(function (y, i) {
        shape(svg, "path", { d: "M196 " + y + " H296 M364 " + y + " H464", stroke: "#0f9678", "stroke-width": 2, "stroke-dasharray": "5 7", fill: "none", opacity: 0.7 });
        shape(svg, "circle", { cx: [232, 410, 258][i], cy: y, r: 7, fill: "#0f9678" });
      });
    },
    cards: function (svg) {
      [
        [236, 150, -9, "#e3f4ee", "#c9d9d1"],
        [296, 164, 3, "#eef4fb", "#c9d8e8"],
        [256, 128, -2, "#ffffff", "#0f9678"],
      ].forEach(function (c) {
        shape(svg, "g", { transform: "rotate(" + c[2] + " " + (c[0] + 80) + " " + (c[1] + 56) + ")" }).appendChild(
          el("rect", { x: c[0], y: c[1], width: 160, height: 112, rx: 16, fill: c[3], stroke: c[4], "stroke-width": 2 })
        );
      });
      shape(svg, "rect", { x: 276, y: 150, width: 92, height: 10, rx: 5, fill: "#0f9678" });
      shape(svg, "rect", { x: 276, y: 172, width: 120, height: 7, rx: 3.5, fill: "#c9d9d1" });
      shape(svg, "rect", { x: 276, y: 187, width: 76, height: 7, rx: 3.5, fill: "#c9d9d1" });
      shape(svg, "rect", { x: 262, y: 206, width: 104, height: 24, rx: 12, fill: "#fbf1de", stroke: "#a8691c", "stroke-width": 1.5 });
      for (var i = 0; i < 6; i++) shape(svg, "circle", { cx: 278 + i * 15, cy: 218, r: 2.6, fill: "#a8691c" });
    },
    loop: function (svg) {
      shape(svg, "path", { d: "M330 96 A118 118 0 1 1 226 156", fill: "none", stroke: "#0f9678", "stroke-width": 5, "stroke-linecap": "round" });
      shape(svg, "polygon", { points: "214,170 238,150 244,178", fill: "#0f9678" });
      [
        [330, 96, "#074639"],
        [448, 214, "#3c6c9c"],
        [330, 332, "#a8691c"],
        [212, 214, "#6457b3"],
      ].forEach(function (p) {
        shape(svg, "circle", { cx: p[0], cy: p[1], r: 30, fill: "#ffffff", stroke: p[2], "stroke-width": 3 });
        shape(svg, "circle", { cx: p[0], cy: p[1], r: 11, fill: p[2] });
      });
      shape(svg, "circle", { cx: 330, cy: 214, r: 40, fill: "#e3f4ee", stroke: "#4de0a9", "stroke-width": 2 });
    },
    graph: function (svg) {
      var nodes = [
        [330, 214, 26, "#074639"],
        [206, 132, 17, "#0f9678"],
        [452, 128, 17, "#0f9678"],
        [186, 282, 17, "#0f9678"],
        [466, 292, 17, "#0f9678"],
        [330, 86, 12, "#4de0a9"],
        [330, 344, 12, "#4de0a9"],
        [140, 214, 10, "#c9d9d1"],
        [520, 210, 10, "#c9d9d1"],
      ];
      nodes.slice(1).forEach(function (n, i) {
        var from = i < 4 ? nodes[0] : nodes[1 + (i % 4)];
        shape(svg, "line", { x1: from[0], y1: from[1], x2: n[0], y2: n[1], stroke: "#0f9678", "stroke-width": 1.6, opacity: 0.5 });
      });
      nodes.forEach(function (n) {
        shape(svg, "circle", { cx: n[0], cy: n[1], r: n[2], fill: n[3] });
      });
    },
    window: function (svg) {
      shape(svg, "rect", { x: 92, y: 104, width: 300, height: 212, rx: 18, fill: "#ffffff", stroke: "#c9d9d1", "stroke-width": 2 });
      shape(svg, "path", { d: "M92 122 a18 18 0 0 1 18 -18 h264 a18 18 0 0 1 18 18 v16 H92 Z", fill: "#e9f0ee" });
      [112, 130, 148].forEach(function (x, i) {
        shape(svg, "circle", { cx: x, cy: 121, r: 5, fill: ["#b0433c", "#a8691c", "#0f9678"][i], opacity: 0.7 });
      });
      shape(svg, "rect", { x: 108, y: 154, width: 78, height: 146, rx: 10, fill: "#f1f6f3" });
      shape(svg, "rect", { x: 198, y: 154, width: 176, height: 84, rx: 10, fill: "#0c1e19" });
      shape(svg, "path", { d: "M392 214 C436 214 436 190 470 190", fill: "none", stroke: "#0f9678", "stroke-width": 2, "stroke-dasharray": "5 7" });
      shape(svg, "rect", { x: 470, y: 150, width: 104, height: 80, rx: 14, fill: "#ffffff", stroke: "#3c6c9c", "stroke-width": 2 });
      shape(svg, "rect", { x: 470, y: 150, width: 104, height: 20, rx: 10, fill: "#e9f0f8" });
    },
    vault: function (svg) {
      shape(svg, "rect", { x: 214, y: 150, width: 56, height: 128, rx: 14, fill: "#e3f4ee", stroke: "#0f9678", "stroke-width": 2 });
      shape(svg, "ellipse", { cx: 242, cy: 150, rx: 28, ry: 10, fill: "#4de0a9", opacity: 0.7 });
      shape(svg, "path", { d: "M388 132 L452 158 V222 C452 268 422 296 388 312 C354 296 324 268 324 222 V158 Z", fill: "#074639" });
      shape(svg, "path", { d: "M366 226 v-18 a22 22 0 0 1 44 0 v18", fill: "none", stroke: "#4de0a9", "stroke-width": 7, "stroke-linecap": "round" });
      shape(svg, "rect", { x: 354, y: 224, width: 68, height: 50, rx: 12, fill: "#ffffff" });
      shape(svg, "circle", { cx: 388, cy: 244, r: 7, fill: "#0f9678" });
      shape(svg, "rect", { x: 385, y: 248, width: 6, height: 14, rx: 3, fill: "#0f9678" });
    },
    snapshot: function (svg) {
      [
        [296, 236, "#eef4fb", "#c9d8e8"],
        [266, 196, "#e3f4ee", "#bfe0d0"],
      ].forEach(function (c) {
        shape(svg, "rect", { x: c[0], y: c[1], width: 230, height: 120, rx: 16, fill: c[0] === 296 ? "#eef4fb" : "#e3f4ee", stroke: "#c9d9d1", "stroke-width": 2 });
      });
      shape(svg, "rect", { x: 236, y: 132, width: 230, height: 132, rx: 16, fill: "#ffffff", stroke: "#0f9678", "stroke-width": 2.4 });
      shape(svg, "rect", { x: 236, y: 132, width: 230, height: 30, rx: 16, fill: "#074639" });
      shape(svg, "rect", { x: 236, y: 146, width: 230, height: 16, fill: "#074639" });
      [164, 190, 216].forEach(function (y) {
        shape(svg, "rect", { x: 256, y: y, width: 150, height: 8, rx: 4, fill: "#e9f0ee" });
      });
      shape(svg, "rect", { x: 392, y: 196, width: 92, height: 40, rx: 10, fill: "#fbf1de", stroke: "#a8691c", "stroke-width": 2, "stroke-dasharray": "5 4" });
      shape(svg, "path", { d: "M418 216 l8 8 l16 -18", fill: "none", stroke: "#0f9678", "stroke-width": 3.4, "stroke-linecap": "round", "stroke-linejoin": "round" });
    },
    pipeline: function (svg) {
      var tones = ["#074639", "#0a6d57", "#0f9678", "#2fb593", "#4de0a9"];
      tones.forEach(function (tone, i) {
        var x = 132 + i * 82;
        shape(svg, "path", {
          d: "M" + x + " 182 h58 l22 32 l-22 32 h-58 l22 -32 Z",
          fill: tone,
          opacity: i === 4 ? 0.9 : 1,
        });
      });
      shape(svg, "rect", { x: 232, y: 280, width: 196, height: 52, rx: 14, fill: "#ffffff", stroke: "#c9d9d1", "stroke-width": 2 });
      shape(svg, "rect", { x: 232, y: 280, width: 52, height: 52, rx: 14, fill: "#e3f4ee" });
      [306, 342, 378].forEach(function (x) {
        shape(svg, "circle", { cx: x, cy: 306, r: 9, fill: "none", stroke: "#0f9678", "stroke-width": 2.4 });
        shape(svg, "path", { d: "M302 306 l3 3 l6 -7", fill: "none", stroke: "#0f9678", "stroke-width": 2, transform: "translate(" + (x - 306) + " 0)" });
      });
      shape(svg, "circle", { cx: 486, cy: 132, r: 26, fill: "#ffffff", stroke: "#4de0a9", "stroke-width": 3 });
      shape(svg, "path", { d: "M474 132 l8 9 l15 -18", fill: "none", stroke: "#0f9678", "stroke-width": 4, "stroke-linecap": "round", "stroke-linejoin": "round" });
    },
  };

  F.cover = function (mount, variant) {
    mount.innerHTML = "";
    var svg = el(
      "svg",
      { viewBox: "0 0 660 420", role: "img", "aria-label": "章节插画" },
      mount
    );
    var defs = el("defs", {}, svg);
    var gradient = el(
      "linearGradient",
      { id: "cover-bg", x1: "0", y1: "0", x2: "1", y2: "1" },
      defs
    );
    el("stop", { offset: "0", "stop-color": "#eaf6f0" }, gradient);
    el("stop", { offset: "1", "stop-color": "#ffffff" }, gradient);
    var filter = el("filter", { id: "cover-blur", x: "-40%", y: "-40%", width: "180%", height: "180%" }, defs);
    el("feGaussianBlur", { stdDeviation: "34" }, filter);
    shape(svg, "rect", { x: 0, y: 0, width: 660, height: 420, fill: "url(#cover-bg)" });
    shape(svg, "ellipse", { cx: 120, cy: 70, rx: 150, ry: 110, fill: "#4de0a9", opacity: 0.3, filter: "url(#cover-blur)" });
    shape(svg, "ellipse", { cx: 560, cy: 360, rx: 170, ry: 120, fill: "#8fb6dd", opacity: 0.28, filter: "url(#cover-blur)" });
    (MOTIFS[variant] || MOTIFS.orbit)(svg);
    return svg;
  };

  /* ---------- 线性图标 ---------- */
  var ICONS = {
    box: '<path d="M21 8v8a2 2 0 0 1-1 1.73l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.73l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8z"/><path d="M3.3 7l8.7 5 8.7-5"/><path d="M12 22V12"/>',
    cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
    swap: '<path d="M8 3L4 7l4 4"/><path d="M4 7h16"/><path d="M16 21l4-4-4-4"/><path d="M20 17H4"/>',
    branch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v5h5"/>',
    terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/>',
    git: '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><circle cx="6" cy="18" r="3"/><path d="M6 9v6"/><path d="M18 15a9 9 0 0 1-9-9"/>',
    blocks: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    spark: '<path d="M12 3l1.9 5.6 5.6 1.9-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9z"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    plug: '<path d="M9 2v6M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0z"/><path d="M12 18v4"/>',
    flow: '<circle cx="5" cy="5" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="12" cy="19" r="2.5"/><path d="M7 6.5l3.5 9M17 6.5l-3.5 9M7.5 5h9"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    window: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>',
    server: '<rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6h.01M6 18h.01"/>',
    route: '<circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    bot: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1"/><path d="M8 14h.01M16 14h.01"/><path d="M9 18h6"/>',
    send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    play: '<path d="m6 4 14 8-14 8z"/>',
    puzzle: '<path d="M4 7h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4h-4a2 2 0 1 0-4 0H4v-4a2 2 0 1 0 0-4z"/>',
    package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    split: '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M21 3l-7.5 7.5"/><path d="M3 3l7.5 7.5"/><path d="M12 14v8"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    scale: '<path d="M12 3v18"/><path d="M5 7h14"/><path d="m5 7-3 7a3.5 3.5 0 0 0 6 0z"/><path d="m19 7-3 7a3.5 3.5 0 0 0 6 0z"/>',
    wifi: '<path d="M5 13a10 10 0 0 1 14 0"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M12 20h.01"/>',
    hash: '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="M16 3l-2 18"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
  };

  F.icon = function (name) {
    return (
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICONS[name] || ICONS.box) +
      "</svg>"
    );
  };

  F.brand = function () {
    return (
      '<svg viewBox="0 0 40 40" fill="none" aria-hidden="true">' +
      '<defs><linearGradient id="ol-brand-bg" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0%" stop-color="#1bc49c"/><stop offset="55%" stop-color="#0e8f72"/><stop offset="100%" stop-color="#075948"/>' +
      "</linearGradient></defs>" +
      '<rect x="1" y="1" width="38" height="38" rx="11" fill="url(#ol-brand-bg)"/>' +
      '<circle cx="15" cy="20.5" r="7.1" stroke="#ffffff" stroke-width="3.5"/>' +
      '<rect x="26.4" y="9.4" width="4.2" height="21.2" rx="2.1" fill="#ffffff"/></svg>'
    );
  };
})();
