/*
 * Diagram engine.
 *
 * A figure is either
 *   - a raw spec:        { w, h, alt, items: [...] }
 *   - a generator spec:  { gen: "element", sx: 80, sy: -20, txy: 30, ... }
 *
 * Generators expand to raw specs, so adding a figure to a problem costs one
 * line of JSON. Add a generator here when a new course needs a new picture.
 *
 * Item types: line, arrow, poly, circle, rect, text, dim, curvedArrow.
 * Built-in generator: plot. Courses add their own with Figures.register(name, fn).
 * Colors are role names (fg, muted, accent, red, green, warm, fill, paper)
 * that map to CSS variables, so figures follow the page theme.
 */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const COLORS = {
    fg: "var(--fig-fg)", muted: "var(--fig-muted)", accent: "var(--fig-accent)",
    red: "var(--fig-red)", green: "var(--fig-green)", warm: "var(--fig-warm)",
    fill: "var(--fig-fill)", paper: "var(--fig-paper)", grid: "var(--fig-grid)", none: "none",
  };
  const col = (c, d) => COLORS[c] || c || d;

  // ---------- primitives ----------
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function head(x1, y1, x2, y2, size) {
    // triangle at (x2,y2) pointing away from (x1,y1)
    const a = Math.atan2(y2 - y1, x2 - x1), s = size || 8;
    const l = [x2 - s * Math.cos(a - 0.4), y2 - s * Math.sin(a - 0.4)];
    const r = [x2 - s * Math.cos(a + 0.4), y2 - s * Math.sin(a + 0.4)];
    return [l, [x2, y2], r];
  }

  function drawItem(svg, it) {
    const c = col(it.c, COLORS.fg);
    switch (it.t) {
      case "line":
        el("line", { x1: it.x1, y1: it.y1, x2: it.x2, y2: it.y2, stroke: c, "stroke-width": it.w || 1.4,
          "stroke-dasharray": it.dash, "stroke-linecap": "round" }, svg);
        break;
      case "arrow": {
        el("line", { x1: it.x1, y1: it.y1, x2: it.x2, y2: it.y2, stroke: c, "stroke-width": it.w || 1.8,
          "stroke-linecap": "round" }, svg);
        el("polygon", { points: head(it.x1, it.y1, it.x2, it.y2, it.hs).map(p => p.join(",")).join(" "), fill: c }, svg);
        if (it.both) el("polygon", { points: head(it.x2, it.y2, it.x1, it.y1, it.hs).map(p => p.join(",")).join(" "), fill: c }, svg);
        break;
      }
      case "poly":
        el(it.closed ? "polygon" : "polyline", {
          points: it.pts.map(p => p.join(",")).join(" "), stroke: c, "stroke-width": it.w || 1.4,
          fill: it.fill ? col(it.fill) : "none", "stroke-dasharray": it.dash, "stroke-linejoin": "round",
        }, svg);
        break;
      case "rect":
        el("rect", { x: it.x, y: it.y, width: it.w, height: it.h, rx: it.rx, stroke: c, "stroke-width": it.sw || 1.4,
          fill: it.fill ? col(it.fill) : "none" }, svg);
        break;
      case "circle":
        el("circle", { cx: it.x, cy: it.y, r: it.r, stroke: c, "stroke-width": it.sw || 1.4,
          fill: it.fill ? col(it.fill) : c === COLORS.fg ? "none" : c }, svg);
        break;
      case "text": {
        const t = el("text", { x: it.x, y: it.y, fill: c, "font-size": it.s || 12,
          "text-anchor": it.a || "start", "font-weight": it.b ? 600 : 400 }, svg);
        t.textContent = it.v;
        break;
      }
      case "dim": {
        // dimension line with end ticks and a centered label
        const { x1, y1, x2, y2 } = it, m = col("muted");
        el("line", { x1, y1, x2, y2, stroke: m, "stroke-width": 1 }, svg);
        const horiz = Math.abs(y2 - y1) < Math.abs(x2 - x1);
        for (const [x, y] of [[x1, y1], [x2, y2]]) {
          if (horiz) el("line", { x1: x, y1: y - 5, x2: x, y2: y + 5, stroke: m, "stroke-width": 1 }, svg);
          else el("line", { x1: x - 5, y1: y, x2: x + 5, y2: y, stroke: m, "stroke-width": 1 }, svg);
        }
        const t = el("text", {
          x: horiz ? (x1 + x2) / 2 : x1 + (it.side === "left" ? -8 : 8),
          y: horiz ? y1 + (it.side === "below" ? 15 : -6) : (y1 + y2) / 2 + 4,
          fill: m, "font-size": 11, "text-anchor": horiz ? "middle" : it.side === "left" ? "end" : "start",
        }, svg);
        t.textContent = it.v;
        break;
      }
      case "curvedArrow": {
        // half-ellipse (moments, rotation); dir 1 = arrowhead at the bottom, -1 = at the top
        const pts = [];
        for (let k = 0; k <= 24; k++) {
          const th = -Math.PI / 2 + (Math.PI * k) / 24;
          pts.push([it.x + (it.rx || 14) * Math.cos(th), it.y + it.ry * Math.sin(th)]);
        }
        if (it.dir === -1) pts.reverse();
        el("polyline", { points: pts.map(p => p.join(",")).join(" "), stroke: c, "stroke-width": 2, fill: "none" }, svg);
        const a = pts[pts.length - 3], b = pts[pts.length - 1];
        el("polygon", { points: head(a[0], a[1], b[0], b[1], 9).map(p => p.join(",")).join(" "), fill: c }, svg);
        break;
      }
    }
  }

  // ---------- generators ----------
  const G = {};

  // Set files can come from anyone (or from a model), so fn strings are limited to
  // arithmetic on x plus Math functions and constants. Anything else is rejected.
  const MATH_NAMES = "sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|exp|log|log10|log2|sqrt|cbrt|abs|pow|min|max|floor|ceil|round|PI|E";
  function mathFn(src) {
    const rest = String(src).replace(new RegExp(`\\b(${MATH_NAMES}|x)\\b`, "g"), "").replace(/[0-9.+\-*/%(),\s]/g, "");
    if (rest.length) throw new Error(`Figure fn not allowed: "${src}"`);
    const body = String(src).replace(new RegExp(`\\b(${MATH_NAMES})\\b`, "g"), "Math.$1");
    return new Function("x", `"use strict"; return (${body});`);
  }

  // Generic x-y plot: axes, ticks, gridlines, series, points, regions, labels.
  // {gen:"plot", x:[0,10], y:[0,100], xlog?, ylog?, xlabel, ylabel, xticks?, yticks?,
  //  series:[{pts:[[x,y],...] | fn:"x*x", n?, c?, w?, dash?, label?}],
  //  points:[{x,y,label?,c?}], hlines:[{y,label?}], vlines:[{x,label?}],
  //  regions:[{x:[a,b], label?, c?}], labels:[{x,y,v,c?}]}
  G.plot = s => {
    const W = s.w || 560, H = s.h || 320, L = 64, R = W - 24, T = 30, B = H - 48;
    const lg = v => Math.log10(v);
    const [x0, x1] = s.x, [y0, y1] = s.y;
    const sx = v => L + ((s.xlog ? lg(v) - lg(x0) : v - x0) / (s.xlog ? lg(x1) - lg(x0) : x1 - x0)) * (R - L);
    const sy = v => B - ((s.ylog ? lg(v) - lg(y0) : v - y0) / (s.ylog ? lg(y1) - lg(y0) : y1 - y0)) * (B - T);
    const ticks = (lo, hi, log, given) => {
      if (given) return given;
      if (log) { const out = []; for (let e = Math.ceil(lg(lo)); e <= Math.floor(lg(hi)); e++) out.push(10 ** e); return out; }
      const raw = (hi - lo) / 6, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(m => m * mag).find(v => v >= raw);
      const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(10)); return out;
    };
    const lab = v => (Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(0) : String(v));
    const items = [];
    for (const r of s.regions || []) {
      items.push({ t: "poly", closed: true, pts: [[sx(r.x[0]), T], [sx(r.x[1]), T], [sx(r.x[1]), B], [sx(r.x[0]), B]], c: "none", fill: r.c || "fill", w: 0 });
      if (r.label) items.push({ t: "text", x: (sx(r.x[0]) + sx(r.x[1])) / 2, y: T + 16, v: r.label, c: "muted", a: "middle", s: 11 });
    }
    for (const v of ticks(x0, x1, s.xlog, s.xticks)) {
      items.push({ t: "line", x1: sx(v), y1: T, x2: sx(v), y2: B, c: "grid", w: 0.7 });
      items.push({ t: "text", x: sx(v), y: B + 16, v: lab(v), c: "muted", a: "middle", s: 10 });
    }
    for (const v of ticks(y0, y1, s.ylog, s.yticks)) {
      items.push({ t: "line", x1: L, y1: sy(v), x2: R, y2: sy(v), c: "grid", w: 0.7 });
      items.push({ t: "text", x: L - 6, y: sy(v) + 4, v: lab(v), c: "muted", a: "end", s: 10 });
    }
    items.push({ t: "poly", pts: [[L, T], [L, B], [R, B]], c: "fg", w: 1.4 });
    if (s.xlabel) items.push({ t: "text", x: (L + R) / 2, y: H - 10, v: s.xlabel, c: "fg", a: "middle", s: 12 });
    if (s.ylabel) items.push({ t: "text", x: L - 6, y: T - 14, v: s.ylabel, c: "fg", s: 12 });
    for (const h of s.hlines || []) {
      items.push({ t: "line", x1: L, y1: sy(h.y), x2: R, y2: sy(h.y), c: h.c || "muted", w: 1, dash: "5 4" });
      if (h.label) items.push({ t: "text", x: R - 4, y: sy(h.y) - 5, v: h.label, c: h.c || "muted", a: "end", s: 11 });
    }
    for (const vl of s.vlines || []) {
      items.push({ t: "line", x1: sx(vl.x), y1: T, x2: sx(vl.x), y2: B, c: vl.c || "muted", w: 1, dash: "5 4" });
      if (vl.label) items.push({ t: "text", x: sx(vl.x) + 4, y: T + 12, v: vl.label, c: vl.c || "muted", s: 11 });
    }
    for (const se of s.series || []) {
      let pts = se.pts;
      if (!pts && se.fn) {
        const f = mathFn(se.fn), n = se.n || 120, a = se.from ?? x0, b = se.to ?? x1;
        pts = [];
        for (let k = 0; k <= n; k++) {
          const x = s.xlog ? 10 ** (lg(a) + ((lg(b) - lg(a)) * k) / n) : a + ((b - a) * k) / n, y = f(x);
          if (isFinite(y) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1)) pts.push([x, y]);
        }
      }
      if (!pts || !pts.length) continue;
      items.push({ t: "poly", pts: pts.map(([x, y]) => [+sx(x).toFixed(1), +sy(y).toFixed(1)]), c: se.c || "accent", w: se.w || 2.2, dash: se.dash });
      if (se.label) { const [x, y] = pts[pts.length - 1]; items.push({ t: "text", x: sx(x) - 4, y: sy(y) - 8, v: se.label, c: se.c || "accent", a: "end", s: 11, b: true }); }
    }
    for (const p of s.points || []) {
      items.push({ t: "circle", x: sx(p.x), y: sy(p.y), r: 4, c: p.c || "red" });
      if (p.label) items.push({ t: "text", x: sx(p.x) + 8, y: sy(p.y) - 6, v: p.label, c: p.c || "red", s: 11, b: true });
    }
    for (const t of s.labels || []) items.push({ t: "text", x: sx(t.x), y: sy(t.y), v: t.v, c: t.c || "fg", s: 11, a: t.a, b: t.b });
    return { w: W, h: H, alt: s.alt || `Plot of ${s.ylabel || "y"} vs ${s.xlabel || "x"}.`, items, map: { sx, sy } };
  };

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

  function render(spec, figs) {
    const f = expand(spec, figs);
    if (!f) return null;
    const svg = el("svg", { viewBox: `0 0 ${f.w} ${f.h}`, role: "img", "aria-label": f.alt || "figure" });
    svg.style.maxWidth = f.w + "px";
    f.items.forEach(it => drawItem(svg, it));
    return svg;
  }

  window.Figures = { render, expand, generators: G, el, register: (name, fn) => (G[name] = fn) };
})();
