/*
 * Diagram engine. A problem's figure is one of four kinds:
 *
 *   1. Course figure   { src: { file, page?, crop: [x0,y0,x1,y1] }, items?: [...] }
 *      A crop of the class's own slide/PDF/image, with overlays in percent of the crop
 *      (x, y from 0 to 100). Use it when the exam reuses the course's own figure types.
 *   2. Plot            { gen: "plot", ... }       data-coordinate charts, regions, curves
 *   3. Drawing         { w, h, items: [...] }     lines, shapes, text and a parts library
 *                                                  (circuit elements, supports, loads, springs…)
 *   4. Raw SVG         { svg: "<svg …>…</svg>" }   anything else; sanitized before display
 *
 * Figures render on light "paper" in both themes, so colors are concrete values. That also
 * lets the same SVG be exported as a PNG for Claude's figure review.
 */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const COLORS = {
    fg: "#17202a", muted: "#5b6876", accent: "#2f6db5", red: "#c0392b", green: "#2e7d4f",
    warm: "#c2571a", fill: "#e9eef4", fill2: "#d7e0ea", paper: "#ffffff", grid: "#e4ebf2", none: "none",
    blue: "#2f6db5", orange: "#c2571a", purple: "#7b4bb3", gray: "#5b6876", black: "#17202a", white: "#ffffff",
  };
  const col = (c, d) => (c === undefined || c === null ? d : COLORS[c] || (/^#[0-9a-f]{3,8}$/i.test(c) || /^rgba?\([\d\s.,%]+\)$/.test(c) ? c : d));
  const FONT = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif';

  // ---------- primitives ----------
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  const P = pts => pts.map(p => `${+(+p[0]).toFixed(2)},${+(+p[1]).toFixed(2)}`).join(" ");

  function head(x1, y1, x2, y2, size) {
    const a = Math.atan2(y2 - y1, x2 - x1), s = size || 8;
    return [[x2 - s * Math.cos(a - 0.4), y2 - s * Math.sin(a - 0.4)], [x2, y2], [x2 - s * Math.cos(a + 0.4), y2 - s * Math.sin(a + 0.4)]];
  }
  function arrow(g, x1, y1, x2, y2, c, w, hs, both) {
    el("line", { x1, y1, x2, y2, stroke: c, "stroke-width": w || 1.8, "stroke-linecap": "round" }, g);
    el("polygon", { points: P(head(x1, y1, x2, y2, hs)), fill: c }, g);
    if (both) el("polygon", { points: P(head(x2, y2, x1, y1, hs)), fill: c }, g);
  }
  function text(g, x, y, v, o = {}) {
    const lines = String(v ?? "").split("\n");
    const t = el("text", { x, y, fill: o.c || COLORS.fg, "font-size": o.s || 12, "text-anchor": o.a || "start", "font-weight": o.b ? 600 : 400,
      "font-style": o.i ? "italic" : null, "font-family": FONT, transform: o.rot ? `rotate(${o.rot} ${x} ${y})` : null }, g);
    if (lines.length === 1) t.textContent = lines[0];
    else lines.forEach((ln, i) => { const ts = el("tspan", { x, dy: i ? (o.s || 12) * 1.25 : 0 }, t); ts.textContent = ln; });
    if (o.bg) { // white halo so labels stay readable over curves and images
      t.setAttribute("paint-order", "stroke"); t.setAttribute("stroke", "#fff"); t.setAttribute("stroke-width", 3.5); t.setAttribute("stroke-linejoin", "round");
    }
    return t;
  }
  // Catmull-Rom → points, for smooth curves through given points
  function smooth(pts, seg = 10) {
    if (pts.length < 3) return pts;
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      for (let k = 0; k < seg; k++) {
        const t = k / seg, t2 = t * t, t3 = t2 * t;
        out.push([0, 1].map(j => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function ensureDefs(svg) {
    let d = svg.querySelector("defs#figdefs");
    if (d) return d;
    d = el("defs", { id: "figdefs" });
    svg.insertBefore(d, svg.firstChild);
    const pat = el("pattern", { id: "hatch", width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, d);
    el("line", { x1: 0, y1: 0, x2: 0, y2: 7, stroke: COLORS.fg, "stroke-width": 1.1 }, pat);
    return d;
  }
  const fillOf = (svg, f) => (f === "hatch" ? (ensureDefs(svg), "url(#hatch)") : f ? col(f, "none") : "none");

  // ---------- parts library ----------
  // Two-terminal parts run from (x1,y1) to (x2,y2): leads, then a symbol centered between.
  const TWO = {
    wire: () => [],
    resistor: (L) => [{ poly: [[-18, 0], [-15, -7], [-9, 7], [-3, -7], [3, 7], [9, -7], [15, 7], [18, 0]] }],
    capacitor: () => [{ line: [[-4, -13], [-4, 13]], w: 2.2 }, { line: [[4, -13], [4, 13]], w: 2.2 }, { gap: [-4, 4] }],
    polcap: () => [{ line: [[-4, -13], [-4, 13]], w: 2.2 }, { arc: [[6, -13], [6, 13], 18] }, { gap: [-4, 4] }, { txt: ["+", -11, -9] }],
    inductor: () => { const pts = []; for (let k = 0; k < 4; k++) for (let i = 0; i <= 10; i++) { const a = Math.PI * (1 - i / 10); pts.push([-20 + k * 10 + 5 + 5 * Math.cos(a), -7 * Math.sin(a)]); } return [{ poly: pts }]; },
    diode: () => [{ fillpoly: [[-9, -9], [-9, 9], [8, 0]] }, { line: [[9, -9], [9, 9]], w: 2 }],
    led: () => [{ fillpoly: [[-9, -9], [-9, 9], [8, 0]] }, { line: [[9, -9], [9, 9]], w: 2 }, { arr: [[0, -12], [9, -21]] }, { arr: [[6, -10], [15, -19]] }],
    vsource: () => [{ circle: 15 }, { txt: ["+", 7, 4, "middle", 13] }, { txt: ["−", -7, 4, "middle", 13] }, { gap: [-15, 15] }],
    acsource: () => [{ circle: 15 }, { poly: Array.from({ length: 21 }, (_, i) => [-9 + (18 * i) / 20, -5 * Math.sin((2 * Math.PI * i) / 20)]) }, { gap: [-15, 15] }],
    isource: () => [{ circle: 15 }, { arr: [[-9, 0], [9, 0]] }, { gap: [-15, 15] }],
    depv: () => [{ poly: [[-15, 0], [0, -15], [15, 0], [0, 15], [-15, 0]] }, { txt: ["+", 7, 4, "middle", 12] }, { txt: ["−", -7, 4, "middle", 12] }, { gap: [-15, 15] }],
    depi: () => [{ poly: [[-15, 0], [0, -15], [15, 0], [0, 15], [-15, 0]] }, { arr: [[-8, 0], [8, 0]] }, { gap: [-15, 15] }],
    battery: () => [{ line: [[-6, -14], [-6, 14]], w: 1.6 }, { line: [[-1, -7], [-1, 7]], w: 3 }, { line: [[4, -14], [4, 14]], w: 1.6 }, { line: [[9, -7], [9, 7]], w: 3 }, { gap: [-6, 9] }, { txt: ["+", -10, -14, "middle", 11] }],
    switch: () => [{ dot: [-12, 0] }, { dot: [12, 0] }, { line: [[-12, 0], [10, -11]] }, { gap: [-12, 12] }],
    fuse: () => [{ rect: [-14, -5, 28, 10] }, { line: [[-14, 0], [14, 0]] }],
    lamp: () => [{ circle: 12 }, { line: [[-8, -8], [8, 8]] }, { line: [[-8, 8], [8, -8]] }, { gap: [-12, 12] }],
    spring: () => [{ poly: [[-22, 0], [-17, 0], [-14, -8], [-8, 8], [-2, -8], [4, 8], [10, -8], [14, 0], [22, 0]] }],
    damper: () => [{ line: [[-22, 0], [-4, 0]] }, { line: [[-4, -9], [-4, 9]], w: 2 }, { poly: [[-12, -13], [10, -13], [10, 13], [-12, 13]] }, { line: [[10, 0], [22, 0]] }],
    rod: () => [{ rect: [-20, -4, 40, 8], fill: "fill" }],
  };
  const TWO_LEN = { resistor: 36, capacitor: 8, polcap: 10, inductor: 40, diode: 18, led: 18, vsource: 30, acsource: 30, isource: 30, depv: 30, depi: 30, battery: 15, switch: 24, fuse: 28, lamp: 24, spring: 44, damper: 44, rod: 40, wire: 0 };

  function twoTerminal(svg, g, it) {
    const { x1, y1, x2, y2 } = it, c = col(it.c, COLORS.fg), w = it.w || 1.6;
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, u = [dx / L, dy / L], n = [-u[1], u[0]];
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, half = (TWO_LEN[it.kind] ?? 30) / 2;
    const W = (s, t) => [mx + u[0] * s + n[0] * t, my + u[1] * s + n[1] * t];
    if (it.kind === "wire") el("line", { x1, y1, x2, y2, stroke: c, "stroke-width": w }, g);
    else {
      el("line", { x1, y1, x2: W(-half, 0)[0], y2: W(-half, 0)[1], stroke: c, "stroke-width": w }, g);
      el("line", { x1: W(half, 0)[0], y1: W(half, 0)[1], x2, y2, stroke: c, "stroke-width": w }, g);
    }
    for (const p of (TWO[it.kind] || TWO.resistor)(L)) {
      if (p.poly) el("polyline", { points: P(p.poly.map(([s, t]) => W(s, t))), stroke: c, "stroke-width": w, fill: "none", "stroke-linejoin": "round" }, g);
      if (p.fillpoly) el("polygon", { points: P(p.fillpoly.map(([s, t]) => W(s, t))), stroke: c, "stroke-width": w, fill: c }, g);
      if (p.line) el("line", { x1: W(...p.line[0])[0], y1: W(...p.line[0])[1], x2: W(...p.line[1])[0], y2: W(...p.line[1])[1], stroke: c, "stroke-width": p.w || w }, g);
      if (p.circle) el("circle", { cx: mx, cy: my, r: p.circle, stroke: c, "stroke-width": w, fill: "#fff" }, g);
      if (p.rect) { const [s, t, ls, lt] = p.rect; el("polygon", { points: P([W(s, t), W(s + ls, t), W(s + ls, t + lt), W(s, t + lt)]), stroke: c, "stroke-width": w, fill: p.fill ? col(p.fill) : "#fff" }, g); }
      if (p.dot) el("circle", { cx: W(...p.dot)[0], cy: W(...p.dot)[1], r: 2.6, fill: c }, g);
      if (p.arr) { const a = W(...p.arr[0]), b = W(...p.arr[1]); arrow(g, a[0], a[1], b[0], b[1], c, 1.5, 6); }
      if (p.arc) { const a = W(...p.arc[0]), b = W(...p.arc[1]); el("path", { d: `M${a} A${p.arc[2]} ${p.arc[2]} 0 0 1 ${b}`, stroke: c, "stroke-width": 2.2, fill: "none" }, g); }
      if (p.txt) { const [v, s, t, a, sz] = p.txt; const q = W(s, t); text(g, q[0], q[1], v, { c, a: a || "middle", s: sz || 11, b: true }); }
    }
    if (it.label !== undefined || it.value !== undefined) {
      const side = it.lside === -1 ? -1 : 1, off = it.kind === "wire" ? 10 : Math.max(16, half > 14 ? 22 : 18);
      // put labels on the outside of horizontal/vertical parts in a readable way
      const q = W(0, -side * off);
      const horiz = Math.abs(u[0]) > Math.abs(u[1]);
      const anchor = horiz ? "middle" : q[0] > mx ? "start" : "end";
      const lines = [it.label, it.value].filter(v => v !== undefined && v !== "");
      text(g, q[0], q[1] + (horiz ? (q[1] < my ? -2 - 13 * (lines.length - 1) : 10) : 4), lines.join("\n"), { c: col(it.lc, c), a: anchor, s: it.s || 12, b: true, bg: true });
    }
  }

  // Single-point parts at (x, y)
  function onePoint(svg, g, it) {
    const { x, y } = it, c = col(it.c, COLORS.fg), w = it.w || 1.6, s = it.size || 1;
    const rot = it.rot ? `rotate(${it.rot} ${x} ${y})` : null;
    const G = rot ? el("g", { transform: rot }, g) : g;
    switch (it.kind) {
      case "ground":
        el("line", { x1: x, y1: y, x2: x, y2: y + 8, stroke: c, "stroke-width": w }, G);
        [[14, 8], [9, 12], [4, 16]].forEach(([hw, dy]) => el("line", { x1: x - hw, y1: y + dy, x2: x + hw, y2: y + dy, stroke: c, "stroke-width": w }, G));
        break;
      case "node": el("circle", { cx: x, cy: y, r: 3.2, fill: c }, G); break;
      case "terminal": el("circle", { cx: x, cy: y, r: 3.5, fill: "#fff", stroke: c, "stroke-width": 1.4 }, G); break;
      case "opamp": {
        // centered at (x,y), pointing right; inputs at (x−30s, y∓12s), output at (x+30s, y)
        const L = 30 * s, H = 32 * s;
        el("polygon", { points: P([[x - L, y - H], [x - L, y + H], [x + L, y]]), stroke: c, "stroke-width": w, fill: "#fff" }, G);
        const top = it.flip ? "+" : "−", bot = it.flip ? "−" : "+";
        text(G, x - L + 5, y - 12 * s + 4, top, { c, s: 13, b: true });
        text(G, x - L + 5, y + 12 * s + 5, bot, { c, s: 13, b: true });
        break;
      }
      case "pin": {
        el("polygon", { points: P([[x, y], [x - 11, y + 17], [x + 11, y + 17]]), stroke: c, "stroke-width": w, fill: "#fff" }, G);
        el("circle", { cx: x, cy: y, r: 2.6, fill: "#fff", stroke: c, "stroke-width": 1.4 }, G);
        el("rect", { x: x - 17, y: y + 17, width: 34, height: 6, fill: fillOf(svg, "hatch"), stroke: "none" }, G);
        el("line", { x1: x - 17, y1: y + 17, x2: x + 17, y2: y + 17, stroke: c, "stroke-width": w }, G);
        break;
      }
      case "roller": {
        el("polygon", { points: P([[x, y], [x - 11, y + 14], [x + 11, y + 14]]), stroke: c, "stroke-width": w, fill: "#fff" }, G);
        el("circle", { cx: x - 6, cy: y + 18, r: 3.6, fill: "#fff", stroke: c, "stroke-width": 1.3 }, G);
        el("circle", { cx: x + 6, cy: y + 18, r: 3.6, fill: "#fff", stroke: c, "stroke-width": 1.3 }, G);
        el("rect", { x: x - 17, y: y + 22, width: 34, height: 6, fill: fillOf(svg, "hatch"), stroke: "none" }, G);
        el("line", { x1: x - 17, y1: y + 22, x2: x + 17, y2: y + 22, stroke: c, "stroke-width": w }, G);
        break;
      }
      case "fixed": {
        // wall at (x,y); side = which side of the point the wall sits on
        const side = it.side || "left", len = it.len || 60;
        const vert = side === "left" || side === "right", sg = side === "left" || side === "top" ? -1 : 1;
        if (vert) {
          el("rect", { x: sg < 0 ? x - 9 : x, y: y - len / 2, width: 9, height: len, fill: fillOf(svg, "hatch") }, G);
          el("line", { x1: x, y1: y - len / 2, x2: x, y2: y + len / 2, stroke: c, "stroke-width": 2.2 }, G);
        } else {
          el("rect", { x: x - len / 2, y: sg < 0 ? y - 9 : y, width: len, height: 9, fill: fillOf(svg, "hatch") }, G);
          el("line", { x1: x - len / 2, y1: y, x2: x + len / 2, y2: y, stroke: c, "stroke-width": 2.2 }, G);
        }
        break;
      }
      case "force": {
        // arrow whose head touches (x,y); angle = direction the force points (deg, 0 = right, 90 = down)
        const a = ((it.angle ?? 90) * Math.PI) / 180, L = it.len || 50, fc = col(it.c, COLORS.red);
        const sx = x - L * Math.cos(a), sy = y - L * Math.sin(a);
        const tail = it.from === "tail"; // force applied at (x,y) pointing away
        if (tail) arrow(G, x, y, x + L * Math.cos(a), y + L * Math.sin(a), fc, 2.2, 9);
        else arrow(G, sx, sy, x, y, fc, 2.2, 9);
        if (it.label) { const lx = tail ? x + (L + 10) * Math.cos(a) : sx - 10 * Math.cos(a), ly = tail ? y + (L + 10) * Math.sin(a) : sy - 10 * Math.sin(a); text(G, lx, ly + 4, it.label, { c: fc, a: Math.abs(Math.cos(a)) < 0.3 ? "middle" : (tail ? Math.cos(a) > 0 : Math.cos(a) < 0) ? "start" : "end", b: true, bg: true }); }
        break;
      }
      case "moment": {
        const r = it.r || 22, cw = it.dir === "cw", mc = col(it.c, COLORS.warm), pts = [];
        for (let k = 0; k <= 28; k++) { const t = ((cw ? -1 : 1) * (-40 + (260 * k) / 28) * Math.PI) / 180; pts.push([x + r * Math.cos(t), y - r * Math.sin(t)]); }
        el("polyline", { points: P(pts), stroke: mc, "stroke-width": 2, fill: "none" }, G);
        const a = pts[pts.length - 3], b = pts[pts.length - 1];
        el("polygon", { points: P(head(a[0], a[1], b[0], b[1], 9)), fill: mc }, G);
        if (it.label) text(G, x, y - r - 8, it.label, { c: mc, a: "middle", b: true, bg: true });
        break;
      }
      case "axes": {
        const L = it.len || 34;
        arrow(G, x, y, x + L, y, COLORS.muted, 1.2, 6); arrow(G, x, y, x, y - L, COLORS.muted, 1.2, 6);
        text(G, x + L + 4, y + 4, it.xl || "x", { c: COLORS.muted, s: 11 }); text(G, x - 3, y - L - 5, it.yl || "y", { c: COLORS.muted, s: 11 });
        break;
      }
      case "angle": {
        // arc from angle a1 to a2 (deg, 0 = right, counterclockwise positive) around (x,y)
        const r = it.r || 26, a1 = ((it.a1 || 0) * Math.PI) / 180, a2 = ((it.a2 ?? 30) * Math.PI) / 180, pts = [];
        for (let k = 0; k <= 20; k++) { const t = a1 + ((a2 - a1) * k) / 20; pts.push([x + r * Math.cos(t), y - r * Math.sin(t)]); }
        el("polyline", { points: P(pts), stroke: c, "stroke-width": 1.2, fill: "none" }, G);
        if (it.label) { const m = (a1 + a2) / 2; text(G, x + (r + 10) * Math.cos(m), y - (r + 10) * Math.sin(m) + 4, it.label, { c, a: "middle", s: 11, bg: true }); }
        break;
      }
    }
    if (it.label && !["force", "moment", "angle"].includes(it.kind)) {
      const off = { ground: [0, 32], opamp: [0, 32 * s + 16], pin: [0, 38], roller: [0, 44] }[it.kind] || [0, -10];
      text(G, x + (it.lx ?? off[0]), y + (it.ly ?? off[1]), it.label, { c: col(it.lc, c), a: it.la || "middle", b: true, bg: true, s: it.s || 12 });
    }
  }

  // distributed load drawn above a member from (x1,y1) to (x2,y2); arrows point at the member
  function dload(g, it) {
    const { x1, y1, x2, y2 } = it, c = col(it.c, COLORS.accent), h1 = it.h1 ?? it.h ?? 30, h2 = it.h2 ?? it.h ?? 30, n = it.n || Math.max(3, Math.round(Math.hypot(x2 - x1, y2 - y1) / 22));
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = dy / L, ny = -dx / L; // normal pointing "up" for left→right
    const top = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, bx = x1 + dx * t, by = y1 + dy * t, h = h1 + (h2 - h1) * t;
      const tx = bx + nx * h, ty = by + ny * h;
      top.push([tx, ty]);
      if (h > 4) arrow(g, tx, ty, bx, by, c, 1.2, 6);
    }
    el("polyline", { points: P(top), stroke: c, "stroke-width": 1.5, fill: "none" }, g);
    if (it.label) { const m = top[Math.floor(top.length / 2)]; text(g, m[0], m[1] - 7, it.label, { c, a: "middle", b: true, bg: true }); }
  }

  // ---------- drawing items ----------
  function drawItem(svg, g, it) {
    const c = col(it.c, COLORS.fg);
    switch (it.t) {
      case "line":
        el("line", { x1: it.x1, y1: it.y1, x2: it.x2, y2: it.y2, stroke: c, "stroke-width": it.w || 1.4, "stroke-dasharray": it.dash, "stroke-linecap": "round" }, g); break;
      case "arrow": arrow(g, it.x1, it.y1, it.x2, it.y2, c, it.w, it.hs, it.both); break;
      case "poly": {
        const pts = it.smooth ? smooth(it.pts) : it.pts;
        el(it.closed ? "polygon" : "polyline", { points: P(pts), stroke: it.c === "none" ? "none" : c, "stroke-width": it.w || 1.4, fill: fillOf(svg, it.fill), "stroke-dasharray": it.dash, "stroke-linejoin": "round", opacity: it.op }, g);
        break;
      }
      case "rect":
        el("rect", { x: it.x, y: it.y, width: it.w, height: it.h, rx: it.rx, stroke: it.c === "none" ? "none" : c, "stroke-width": it.sw || 1.4, fill: fillOf(svg, it.fill), "stroke-dasharray": it.dash, opacity: it.op }, g); break;
      case "circle":
        el("circle", { cx: it.x, cy: it.y, r: it.r, stroke: c, "stroke-width": it.sw || 1.4, fill: it.fill ? fillOf(svg, it.fill) : it.dot ? c : "none" }, g); break;
      case "ellipse":
        el("ellipse", { cx: it.x, cy: it.y, rx: it.rx, ry: it.ry, stroke: c, "stroke-width": it.sw || 1.4, fill: fillOf(svg, it.fill), "stroke-dasharray": it.dash }, g); break;
      case "arc": {
        // circular arc around (x,y), angles in degrees (0 = right, counterclockwise positive)
        const pts = []; const a1 = (it.a1 * Math.PI) / 180, a2 = (it.a2 * Math.PI) / 180;
        for (let k = 0; k <= 32; k++) { const t = a1 + ((a2 - a1) * k) / 32; pts.push([it.x + it.r * Math.cos(t), it.y - it.r * Math.sin(t)]); }
        el("polyline", { points: P(pts), stroke: c, "stroke-width": it.w || 1.4, fill: "none", "stroke-dasharray": it.dash }, g);
        if (it.arrow) { const a = pts[pts.length - 3], b = pts[pts.length - 1]; el("polygon", { points: P(head(a[0], a[1], b[0], b[1], 8)), fill: c }, g); }
        break;
      }
      case "text": text(g, it.x, it.y, it.v, { c, s: it.s, a: it.a, b: it.b, i: it.i, rot: it.rot, bg: it.bg }); break;
      case "dim": {
        const { x1, y1, x2, y2 } = it, m = COLORS.muted, horiz = Math.abs(y2 - y1) < Math.abs(x2 - x1);
        arrow(g, (x1 + x2) / 2, (y1 + y2) / 2, x1, y1, m, 1, 6); arrow(g, (x1 + x2) / 2, (y1 + y2) / 2, x2, y2, m, 1, 6);
        for (const [x, y] of [[x1, y1], [x2, y2]]) horiz ? el("line", { x1: x, y1: y - 6, x2: x, y2: y + 6, stroke: m, "stroke-width": 1 }, g) : el("line", { x1: x - 6, y1: y, x2: x + 6, y2: y, stroke: m, "stroke-width": 1 }, g);
        text(g, horiz ? (x1 + x2) / 2 : x1 + (it.side === "left" ? -8 : 8), horiz ? y1 + (it.side === "below" ? 16 : -6) : (y1 + y2) / 2 + 4, it.v, { c: m, s: 11, a: horiz ? "middle" : it.side === "left" ? "end" : "start", bg: true });
        break;
      }
      case "curvedArrow": {
        const pts = [];
        for (let k = 0; k <= 24; k++) { const th = -Math.PI / 2 + (Math.PI * k) / 24; pts.push([it.x + (it.rx || 14) * Math.cos(th), it.y + it.ry * Math.sin(th)]); }
        if (it.dir === -1) pts.reverse();
        el("polyline", { points: P(pts), stroke: c, "stroke-width": 2, fill: "none" }, g);
        const a = pts[pts.length - 3], b = pts[pts.length - 1];
        el("polygon", { points: P(head(a[0], a[1], b[0], b[1], 9)), fill: c }, g);
        break;
      }
      case "part":
        if (TWO[it.kind]) twoTerminal(svg, g, it);
        else if (it.kind === "dload") dload(g, it);
        else onePoint(svg, g, it);
        break;
      case "wires": // polyline of wire with optional nodes at listed vertices
        el("polyline", { points: P(it.pts), stroke: c, "stroke-width": it.w || 1.6, fill: "none", "stroke-linejoin": "round" }, g);
        (it.nodes || []).forEach(i => { const p = it.pts[i]; if (p) el("circle", { cx: p[0], cy: p[1], r: 3.2, fill: c }, g); });
        break;
      case "cover": {
        // hide something in a course figure (a value the student must read or find)
        el("rect", { x: it.x, y: it.y, width: it.w, height: it.h, fill: "#fff", stroke: it.border ? COLORS.red : "none", "stroke-dasharray": "3 2" }, g);
        if (it.v) text(g, it.x + it.w / 2, it.y + it.h / 2 + 4, it.v, { c: COLORS.red, a: "middle", b: true, s: it.s || 12 });
        break;
      }
      case "highlight":
        el("rect", { x: it.x, y: it.y, width: it.w, height: it.h, fill: "none", stroke: col(it.c, COLORS.red), "stroke-width": 2, rx: 4 }, g); break;
    }
  }

  // Nudge auto-placed labels apart vertically when their estimated boxes overlap.
  function declutter(texts, W, H) {
    const box = t => { const w = String(t.v).length * (t.s || 11) * 0.56, h = (t.s || 11) * 1.15;
      const x0 = t.a === "middle" ? t.x - w / 2 : t.a === "end" ? t.x - w : t.x; return [x0, t.y - h * 0.85, x0 + w, t.y + h * 0.15]; };
    const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    const placed = [];
    for (const t of texts) {
      const y0 = t.y;
      for (const dy of [0, -14, 14, -28, 28, -42]) {
        t.y = Math.min(H - 4, Math.max(12, y0 + dy));
        if (!placed.some(b => hit(b, box(t)))) break;
      }
      placed.push(box(t));
    }
  }

  // ---------- generators ----------
  const G = {};

  // fn strings are limited to arithmetic on x plus Math names; anything else is rejected
  const MATH_NAMES = "sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|exp|log|log10|log2|sqrt|cbrt|abs|pow|min|max|floor|ceil|round|sign|hypot|PI|E";
  function mathFn(src) {
    const rest = String(src).replace(new RegExp(`\\b(${MATH_NAMES}|x)\\b`, "g"), "").replace(/[0-9.+\-*/%(),\s]|\d[eE][-+]?\d/g, "");
    if (rest.replace(/[eE]/g, "").length) throw new Error(`Figure fn not allowed: "${src}"`);
    const body = String(src).replace(new RegExp(`\\b(${MATH_NAMES})\\b`, "g"), "Math.$1");
    return new Function("x", `"use strict"; return (${body});`);
  }

  // Plot in data coordinates. See docs/SET_FORMAT.md for every field.
  G.plot = s => {
    const W = s.w || 560, H = s.h || 320, L = s.left || 64, R = W - (s.right || 24), T = 30, B = H - 48;
    const lg = v => Math.log10(v);
    const [x0, x1] = s.x, [y0, y1] = s.y;
    const sx = v => L + ((s.xlog ? lg(v) - lg(x0) : v - x0) / (s.xlog ? lg(x1) - lg(x0) : x1 - x0)) * (R - L);
    const sy = v => B - ((s.ylog ? lg(v) - lg(y0) : v - y0) / (s.ylog ? lg(y1) - lg(y0) : y1 - y0)) * (B - T);
    const D = ([x, y]) => [sx(x), sy(y)];
    const ticks = (lo, hi, log, given) => {
      if (given) return given;
      if (log) { const out = []; for (let e = Math.ceil(lg(lo) - 1e-9); e <= Math.floor(lg(hi) + 1e-9); e++) out.push(10 ** e); return out; }
      const raw = (hi - lo) / 6, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(v => v >= raw);
      const out = []; for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(10)); return out;
    };
    const SUP = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
    const pow10 = e => "10" + String(e).split("").map(ch => SUP[ch]).join("");
    const labFor = log => v => {
      if (log) { const e = Math.round(lg(v)); if (Math.abs(v - 10 ** e) < 1e-9 * 10 ** e && (e >= 3 || e <= -2)) return pow10(e); }
      if (Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3)) { const [m, e] = v.toExponential(2).split("e"); return `${+m}×${pow10(+e)}`; }
      return String(+v.toPrecision(6));
    };
    const items = [], over = [];
    for (const r of s.regions || []) {
      items.push({ t: "rect", x: Math.min(sx(r.x[0]), sx(r.x[1])), y: T, w: Math.abs(sx(r.x[1]) - sx(r.x[0])), h: B - T, c: "none", fill: r.c || "fill", op: 0.7 });
      if (r.label) over.push({ t: "text", x: (sx(r.x[0]) + sx(r.x[1])) / 2, y: T + 16, v: r.label, c: "muted", a: "middle", s: 11, bg: true });
    }
    // shapes: filled/labeled polygons in data coordinates (phase fields, stability regions…)
    for (const sh of s.shapes || []) {
      items.push({ t: "poly", pts: (sh.smooth ? smooth(sh.pts) : sh.pts).map(D), closed: sh.closed !== false, fill: sh.fill || (sh.closed === false ? null : "fill"), c: sh.c || "none", w: sh.w || 1.2, dash: sh.dash, op: sh.op });
      if (sh.label) { const at = sh.at || sh.pts.reduce((a, p) => [a[0] + p[0] / sh.pts.length, a[1] + p[1] / sh.pts.length], [0, 0]); over.push({ t: "text", x: sx(at[0]), y: sy(at[1]) + 4, v: sh.label, c: sh.lc || "fg", a: "middle", s: sh.s || 12, b: true, bg: true }); }
    }
    if (s.grid !== false) {
      for (const v of ticks(x0, x1, s.xlog, s.xticks)) items.push({ t: "line", x1: sx(v), y1: T, x2: sx(v), y2: B, c: "grid", w: 0.7 });
      for (const v of ticks(y0, y1, s.ylog, s.yticks)) items.push({ t: "line", x1: L, y1: sy(v), x2: R, y2: sy(v), c: "grid", w: 0.7 });
      if (s.xlog) for (let e = Math.floor(lg(x0)); e < Math.ceil(lg(x1)); e++) for (let m = 2; m < 10; m++) { const v = m * 10 ** e; if (v > x0 && v < x1) items.push({ t: "line", x1: sx(v), y1: T, x2: sx(v), y2: B, c: "grid", w: 0.4 }); }
      if (s.ylog) for (let e = Math.floor(lg(y0)); e < Math.ceil(lg(y1)); e++) for (let m = 2; m < 10; m++) { const v = m * 10 ** e; if (v > y0 && v < y1) items.push({ t: "line", x1: L, y1: sy(v), x2: R, y2: sy(v), c: "grid", w: 0.4 }); }
    }
    for (const v of ticks(x0, x1, s.xlog, s.xticks)) over.push({ t: "text", x: sx(v), y: B + 16, v: (s.xticklabels || {})[v] ?? labFor(s.xlog)(v), c: "muted", a: "middle", s: 10 });
    for (const v of ticks(y0, y1, s.ylog, s.yticks)) over.push({ t: "text", x: L - 6, y: sy(v) + 4, v: (s.yticklabels || {})[v] ?? labFor(s.ylog)(v), c: "muted", a: "end", s: 10 });
    items.push({ t: "poly", pts: [[L, T], [L, B], [R, B]], c: "fg", w: 1.4 });
    if (s.frame) items.push({ t: "poly", pts: [[L, T], [R, T], [R, B]], c: "fg", w: 1 });
    if (s.xlabel) over.push({ t: "text", x: (L + R) / 2, y: H - 10, v: s.xlabel, c: "fg", a: "middle", s: 12 });
    if (s.ylabel) over.push({ t: "text", x: L - 6, y: T - 14, v: s.ylabel, c: "fg", s: 12 });
    for (const h of s.hlines || []) {
      items.push({ t: "line", x1: L, y1: sy(h.y), x2: R, y2: sy(h.y), c: h.c || "muted", w: h.w || 1, dash: h.dash ?? "5 4" });
      if (h.label) over.push({ t: "text", x: h.lx !== undefined ? sx(h.lx) : R - 4, y: sy(h.y) - 5, v: h.label, c: h.c || "muted", a: h.lx !== undefined ? "start" : "end", s: 11, bg: true });
    }
    for (const vl of s.vlines || []) {
      items.push({ t: "line", x1: sx(vl.x), y1: T, x2: sx(vl.x), y2: B, c: vl.c || "muted", w: vl.w || 1, dash: vl.dash ?? "5 4" });
      if (vl.label) over.push({ t: "text", x: sx(vl.x) + 4, y: vl.ly !== undefined ? sy(vl.ly) : T + 12, v: vl.label, c: vl.c || "muted", s: 11, bg: true });
    }
    for (const se of s.series || []) {
      let pts = se.pts;
      if (!pts && se.fn) {
        const f = mathFn(se.fn), n = se.n || 160, a = se.from ?? x0, b = se.to ?? x1;
        pts = [];
        for (let k = 0; k <= n; k++) {
          const x = s.xlog ? 10 ** (lg(a) + ((lg(b) - lg(a)) * k) / n) : a + ((b - a) * k) / n, y = f(x);
          if (isFinite(y) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1) && (!s.ylog || y > 0)) pts.push([x, y]);
        }
      }
      if (!pts || !pts.length) continue;
      const scr = pts.map(D);
      items.push({ t: "poly", pts: se.smooth ? smooth(scr) : scr, c: se.c || "accent", w: se.w || 2.2, dash: se.dash });
      if (se.markers) pts.forEach(p => items.push({ t: "circle", x: sx(p[0]), y: sy(p[1]), r: 3, c: se.c || "accent", dot: true }));
      if (se.label) { const at = se.at ? D(se.at) : scr[scr.length - 1]; over.push({ t: "text", x: at[0] + (se.at ? 0 : -4), y: at[1] - 8, v: se.label, c: se.c || "accent", a: se.at ? "middle" : "end", s: 11, b: true, bg: true }); }
    }
    for (const ar of s.arrows || []) {
      const a = D(ar.from), b = D(ar.to);
      over.push({ t: "arrow", x1: a[0], y1: a[1], x2: b[0], y2: b[1], c: ar.c || "red", w: 1.6 });
      if (ar.label) over.push({ t: "text", x: a[0], y: a[1] - 6, v: ar.label, c: ar.c || "red", a: "middle", s: 11, b: true, bg: true });
    }
    for (const p of s.points || []) {
      over.push({ t: "circle", x: sx(p.x), y: sy(p.y), r: p.r || 4, c: p.c || "red", dot: true });
      if (p.label) over.push({ t: "text", x: sx(p.x) + (p.dx ?? 8), y: sy(p.y) + (p.dy ?? -6), v: p.label, c: p.c || "red", s: 11, b: true, bg: true, a: p.a });
    }
    for (const t of s.labels || []) over.push({ t: "text", x: sx(t.x), y: sy(t.y), v: t.v, c: t.c || "fg", s: t.s || 11, a: t.a || "middle", b: t.b, bg: true });
    declutter(over.filter(t => t.t === "text" && t.bg), W, H);
    return { w: W, h: H, alt: s.alt || `Plot of ${s.ylabel || "y"} vs ${s.xlabel || "x"}.`, items: items.concat(over), map: { sx, sy, L, R, T, B } };
  };

  // ---------- raw SVG (sanitized) ----------
  const SVG_OK = new Set(["svg", "g", "path", "line", "polyline", "polygon", "rect", "circle", "ellipse", "text", "tspan", "defs", "marker", "pattern", "lineargradient", "radialgradient", "stop", "title", "desc", "use", "clippath", "mask", "symbol"]);
  function sanitizeSvg(src) {
    const doc = new DOMParser().parseFromString(String(src), "image/svg+xml");
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== "svg" || doc.querySelector("parsererror")) throw new Error("Figure SVG didn't parse.");
    const walk = n => {
      for (const ch of [...n.children]) {
        if (!SVG_OK.has(ch.nodeName.toLowerCase())) { ch.remove(); continue; }
        for (const a of [...ch.attributes]) {
          const name = a.name.toLowerCase(), v = a.value;
          if (name.startsWith("on") || ((name === "href" || name === "xlink:href") && !v.startsWith("#")) || /url\(\s*['"]?(?!#)/i.test(v) || /javascript:|expression\(/i.test(v)) ch.removeAttribute(a.name);
        }
        walk(ch);
      }
    };
    for (const a of [...root.attributes]) if (a.name.toLowerCase().startsWith("on")) root.removeAttribute(a.name);
    walk(root);
    const svg = document.importNode(root, true);
    if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${parseFloat(svg.getAttribute("width")) || 560} ${parseFloat(svg.getAttribute("height")) || 320}`);
    svg.removeAttribute("width"); svg.removeAttribute("height");
    return svg;
  }

  // ---------- course figures ----------
  let fileResolver = () => null;
  const cropCache = new Map();
  let pdfjsP = null;
  function loadPdfjs() {
    if (pdfjsP) return pdfjsP;
    pdfjsP = new Promise((res, rej) => {
      if (window.pdfjsLib) return res(window.pdfjsLib);
      const s = document.createElement("script");
      s.src = "app/vendor/pdf.min.js";
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "app/vendor/pdf.worker.min.js"; res(window.pdfjsLib); };
      s.onerror = () => rej(new Error("Couldn't load the PDF renderer."));
      document.head.append(s);
    });
    return pdfjsP;
  }
  const pdfDocs = new Map();
  async function pdfDoc(file) {
    if (!pdfDocs.has(file.id || file.path)) {
      const lib = await loadPdfjs();
      // isEvalSupported:false closes the font-eval hole in this pdf.js version (CVE-2024-4367)
      pdfDocs.set(file.id || file.path, lib.getDocument({ data: new Uint8Array(await file.blob.arrayBuffer()), isEvalSupported: false }).promise);
    }
    return pdfDocs.get(file.id || file.path);
  }
  // → { url, w, h } of the cropped region, at enough resolution to stay sharp
  async function cropImage(src) {
    const key = JSON.stringify(src);
    if (cropCache.has(key)) return cropCache.get(key);
    const job = (async () => {
      const file = fileResolver(src.file);
      if (!file || !file.blob) throw new Error(`Course file not found: ${src.file}`);
      const [cx0, cy0, cx1, cy1] = (src.crop || [0, 0, 1, 1]).map(v => Math.min(1, Math.max(0, +v)));
      let canvas;
      if (file.kind === "pdf") {
        const doc = await pdfDoc(file);
        const page = await doc.getPage(Math.min(doc.numPages, Math.max(1, src.page || 1)));
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(4000 / base.width, Math.max(1.5, 1400 / ((cx1 - cx0 || 1) * base.width)));
        const vp = page.getViewport({ scale });
        canvas = document.createElement("canvas"); canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      } else if (file.kind === "image") {
        const url = URL.createObjectURL(file.blob);
        const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
        canvas = document.createElement("canvas"); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
        canvas.getContext("2d").drawImage(img, 0, 0); URL.revokeObjectURL(url);
      } else throw new Error(`Can't take a figure from ${src.file}`);
      const sx = Math.round(cx0 * canvas.width), sy = Math.round(cy0 * canvas.height);
      const sw = Math.max(8, Math.round((cx1 - cx0) * canvas.width)), sh = Math.max(8, Math.round((cy1 - cy0) * canvas.height));
      const out = document.createElement("canvas"); out.width = sw; out.height = sh;
      const ctx = out.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, sw, sh);
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      return { url: out.toDataURL("image/jpeg", 0.9), w: sw, h: sh };
    })();
    cropCache.set(key, job);
    job.catch(() => cropCache.delete(key));
    return job;
  }

  // ---------- render ----------
  function expand(spec, figs) {
    if (typeof spec === "string") spec = (figs || {})[spec];
    if (!spec) return null;
    if (spec.gen) {
      const g = G[spec.gen];
      if (!g) return { w: 400, h: 60, alt: "", items: [{ t: "text", x: 10, y: 35, v: `Unknown figure generator: ${spec.gen}`, c: "red" }] };
      return g(spec);
    }
    return spec;
  }

  // percent coordinates (0–100) of a course figure → pixels of its W×H box
  function scaleItems(items, W, H) {
    const X = v => (v * W) / 100, Y = v => (v * H) / 100;
    return (items || []).map(it => {
      const o = { ...it };
      for (const k of ["x", "x1", "x2"]) if (o[k] !== undefined) o[k] = X(o[k]);
      for (const k of ["y", "y1", "y2"]) if (o[k] !== undefined) o[k] = Y(o[k]);
      if (o.t === "rect" || o.t === "cover" || o.t === "highlight") { o.w = X(it.w); o.h = Y(it.h); }
      if (o.pts) o.pts = o.pts.map(([x, y]) => [X(x), Y(y)]);
      if (o.r !== undefined && o.t === "circle") o.r = X(it.r);
      return o;
    });
  }

  // Returns an <svg> right away. Course figures fill in when the crop has rendered;
  // svg.ready resolves then (used by the PNG export and the diagram tap targets).
  function render(spec, figs) {
    if (typeof spec === "string") spec = (figs || {})[spec];
    if (!spec) return null;
    if (spec.svg) {
      const svg = sanitizeSvg(spec.svg);
      svg.setAttribute("role", "img"); svg.setAttribute("aria-label", spec.alt || "figure");
      svg.ready = Promise.resolve();
      svg.box = () => { const v = svg.viewBox.baseVal; return { W: v.width, H: v.height }; };
      return svg;
    }
    if (spec.src) {
      const W = spec.w || 600;
      const svg = el("svg", { viewBox: `0 0 ${W} ${Math.round(W * 0.6)}`, role: "img", "aria-label": spec.alt || "Figure from the course materials" });
      svg.style.maxWidth = W + "px";
      text(svg, W / 2, W * 0.3, "Loading figure from your course files…", { c: COLORS.muted, a: "middle" });
      let H = Math.round(W * 0.6);
      svg.box = () => ({ W, H, percent: true });
      svg.ready = cropImage(spec.src).then(img => {
        H = Math.round((W * img.h) / img.w);
        svg.replaceChildren();
        svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
        el("image", { href: img.url, x: 0, y: 0, width: W, height: H, preserveAspectRatio: "none" }, svg);
        const g = el("g", {}, svg);
        scaleItems(spec.items, W, H).forEach(it => drawItem(svg, g, it));
      }, err => {
        svg.replaceChildren(); text(svg, 12, 30, err.message, { c: COLORS.red });
      });
      return svg;
    }
    const f = expand(spec, figs);
    if (!f) return null;
    const svg = el("svg", { viewBox: `0 0 ${f.w} ${f.h}`, role: "img", "aria-label": f.alt || "figure" });
    svg.style.maxWidth = f.w + "px";
    el("rect", { x: 0, y: 0, width: f.w, height: f.h, fill: "#fff" }, svg);
    const g = el("g", {}, svg);
    (f.items || []).forEach(it => drawItem(svg, g, it));
    svg.ready = Promise.resolve();
    svg.box = () => ({ W: f.w, H: f.h });
    return svg;
  }

  // Where a diagram target sits in the svg's own coordinates
  function targetPoint(svg, t) {
    const b = svg.box ? svg.box() : null;
    if (b?.percent) return { x: (t.x * b.W) / 100, y: (t.y * b.H) / 100, r: t.r ? (t.r * b.W) / 100 : 24 };
    return { x: t.x, y: t.y, r: t.r || 24 };
  }

  // PNG of a rendered figure (white background), for Claude's figure review
  async function toPng(svg, maxW = 900) {
    await svg.ready;
    const vb = svg.viewBox.baseVal, scale = Math.min(2, maxW / vb.width);
    const clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", NS); clone.setAttribute("width", vb.width); clone.setAttribute("height", vb.height);
    const xml = new XMLSerializer().serializeToString(clone);
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("figure render failed")); i.src = url; });
    const c = document.createElement("canvas"); c.width = Math.round(vb.width * scale); c.height = Math.round(vb.height * scale);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  }

  window.Figures = {
    render, expand, toPng, targetPoint, sanitizeSvg, el, generators: G, parts: Object.keys(TWO).concat(["ground", "node", "terminal", "opamp", "pin", "roller", "fixed", "force", "moment", "dload", "axes", "angle"]),
    register: (name, fn) => (G[name] = fn),
    pdfDoc, cropImage,
    setFileResolver: fn => (fileResolver = fn),
  };
})();
