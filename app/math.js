/*
 * Plain-text math → real typeset math (MathML), plus the layout that puts equations on
 * their own line. Input stays readable text like "σ = P/A = 50×10³ N / 314 mm²", so sets
 * need no LaTeX. Builds nodes, never HTML. Anything it can't read safely is shown as typed:
 * a fraction is stacked only when there is one way to read it.
 */
(function () {
  const NS = "http://www.w3.org/1998/Math/MathML";
  const el = (t, kids = [], at = {}) => { const n = document.createElementNS(NS, t); for (const k in at) n.setAttribute(k, at[k]); n.append(...[].concat(kids)); return n; };
  const REL = "=≈≤≥<>≠→⇒∝≡", MUL = "·×*⋅";
  const FUNC = /^(ln|log|sin|cos|tan|sec|csc|cot|asin|acos|atan|arcsin|arccos|arctan|sinh|cosh|tanh|exp|min|max|lim|det)$/;
  const UNIT = /^([kMGTmµμnpcd]?(Pa|N|m|g|s|J|W|V|A|Hz|F|H|Ω|K|mol|L|C|T|eV|rad|cal)|min|hr?|bar|atm|psi|ksi|kips?|lbf?|in|ft|deg|rpm|units?)$/;
  const SUP = { "⁰": 0, "¹": 1, "²": 2, "³": 3, "⁴": 4, "⁵": 5, "⁶": 6, "⁷": 7, "⁸": 8, "⁹": 9, "⁻": "−", "⁺": "+" };
  const SUB = { "₀": 0, "₁": 1, "₂": 2, "₃": 3, "₄": 4, "₅": 5, "₆": 6, "₇": 7, "₈": 8, "₉": 9 };

  function tokenize(s) {
    const out = [];
    let i = 0, sp = false;
    const push = (k, v, len, x) => { out.push({ k, v, sp, ...x }); i += len; sp = false; };
    while (i < s.length) {
      const r = s.slice(i), c = r[0];
      let m;
      if (/\s/.test(c)) { sp = true; i++; }
      else if ((m = /^_{2,}/.exec(r))) push("blank", "", m[0].length);
      else if ((m = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?|^\.\d+/.exec(r))) {
        const sci = /^\s?[×x·*]\s?10(?:\^\(?([−-]?\d+)\)?|([⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]+))/.exec(r.slice(m[0].length));
        push("num", m[0], m[0].length + (sci ? sci[0].length : 0), { exp: sci ? sci[1]?.replace("-", "−") ?? [...sci[2]].map(x => SUP[x]).join("") : null });
      }
      else if (SUP[c] !== undefined) { m = /^[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]+/.exec(r); push("sup", [...m[0]].map(x => SUP[x]).join(""), m[0].length); }
      else if (SUB[c] !== undefined) { m = /^[₀-₉]+/.exec(r); push("sub", [...m[0]].map(x => SUB[x]).join(""), m[0].length); }
      else if ((m = /^°[CF]?/.exec(r))) push("word", m[0], m[0].length, { unit: true });
      else if ((m = /^\p{L}+/u.exec(r))) push("word", m[0], m[0].length);
      else push("op", c === "-" ? "−" : c === "*" ? "·" : c, 1);
    }
    return out;
  }

  function parse(src) {
    const T = tokenize(src);
    let p = 0;
    const row = nodes => (nodes.length === 1 ? nodes[0] : el("mrow", nodes));
    const text = (v, cls) => el("mtext", v, cls ? { class: cls } : {});
    const numNode = t => (t.exp == null ? el("mn", t.v) : el("mrow", [el("mn", t.v), el("mo", "×"), el("msup", [el("mn", "10"), text(t.exp)])]));
    const letters = w => (w.length === 1 ? el("mi", w) : w.length <= 2 || /[\u0370-\u03ff]/.test(w) ? el("mrow", [...w].map(x => el("mi", x))) : text(w));
    const isOp = (t, set) => t && t.k === "op" && set.includes(t.v);

    // inside ( ), [ ] or { }
    function group() {
      const open = T[p++].v, close = { "(": ")", "[": "]", "{": "}" }[open], items = list(close);
      if (!isOp(T[p], close)) throw new Error("unbalanced");
      p++;
      return { items, open, close, inner: () => row(items.map(x => x.n)) };
    }
    const fenced = g => el("mrow", [el("mo", g.open, { stretchy: "true", lspace: "0", rspace: "0" }), ...g.items.map(x => x.n), el("mo", g.close, { stretchy: "true", lspace: "0", rspace: "0" })]);
    function script() { // what follows ^ or _
      if (isOp(T[p], "([{")) return group().inner();
      const out = [];
      if (isOp(T[p], "−+")) out.push(text(T[p++].v));
      const t = T[p];
      if (!t || !["num", "word"].includes(t.k)) throw new Error("script");
      p++;
      out.push(t.k === "num" ? numNode(t) : t.v.length === 1 ? el("mi", t.v) : text(t.v));
      return row(out);
    }
    // one factor, with its scripts. prev = the item before it (decides units)
    function atom(prev, afterUnit) {
      const t = T[p];
      if (!t) return null;
      let it;
      if (t.k === "num") { p++; it = { n: numNode(t), k: "num" }; }
      else if (t.k === "blank") { p++; it = { n: el("mspace", [], { class: "mblank", width: "2.6em", height: ".85em", depth: ".25em" }), k: "blank" }; }
      else if (t.k === "word") {
        p++;
        const unit = t.unit || (UNIT.test(t.v) && (afterUnit || (prev?.k === "num" || prev?.k === "blank" || prev?.k === "unit") && (t.sp || t.v.length > 1)));
        if (unit) it = { n: text(t.v), k: "unit" };
        else if (t.v === "sqrt" && isOp(T[p], "(")) it = { n: el("msqrt", group().inner()), k: "var" };
        else if (FUNC.test(t.v)) {
          let f = text(t.v);
          while (isOp(T[p], "^_") || T[p]?.k === "sup" || T[p]?.k === "sub") f = scripts(f);
          if (isOp(T[p], "(")) f = el("mrow", [f, fenced(group())]);
          it = { n: f, k: "var" };
        } else it = { n: letters(t.v), k: "var" };
      }
      else if (isOp(t, "√")) { p++; const a = isOp(T[p], "(") ? group().inner() : atom()?.n; if (!a) throw new Error("root"); it = { n: el("msqrt", a), k: "var" }; }
      else if (isOp(t, "([{")) { const g = group(); it = { n: fenced(g), k: g.items.length && g.items.every(x => x.k === "unit" || x.k === "mul") ? "unit" : "var", g }; }
      else return null;
      it.sp = t.sp;
      while (isOp(T[p], "^_") || (T[p]?.k === "sup" || T[p]?.k === "sub")) { it.n = scripts(it.n); it.g = null; }
      return it;
    }
    function scripts(base) {
      const got = {};
      for (let k = 0; k < 2; k++) {
        const t = T[p];
        const which = t && (t.k === "sup" || isOp(t, "^") ? "sup" : t.k === "sub" || isOp(t, "_") ? "sub" : null);
        if (!which || got[which]) break;
        p++;
        got[which] = t.k === "op" ? script() : text(t.v);
      }
      return got.sup && got.sub ? el("msubsup", [base, got.sub, got.sup]) : got.sup ? el("msup", [base, got.sup]) : el("msub", [base, got.sub]);
    }
    function list(close) {
      const out = [];
      while (p < T.length && !isOp(T[p], close || "")) {
        const t = T[p], prev = out[out.length - 1];
        if (isOp(t, "/")) { slash(out); continue; }
        const a = atom(prev, prev?.k === "mul" && out[out.length - 2]?.k === "unit");
        if (a) { if (prev && a.k === "unit" && prev.k !== "mul") a.n = el("mrow", [el("mspace", [], { width: ".22em" }), a.n]); else if (prev && a.sp && !["mul", "op", "unit"].includes(prev.k)) a.n = el("mrow", [el("mspace", [], { width: ".25em" }), a.n]); out.push(a); continue; }
        if (t.k !== "op" || ")]}".includes(t.v)) throw new Error("token");
        p++;
        const sign = "−+±".includes(t.v) && (!prev || prev.k === "op");
        out.push({ n: el("mo", t.v, sign ? { form: "prefix" } : {}), k: MUL.includes(t.v) ? "mul" : "op" });
      }
      return out;
    }
    function slash(out) {
      const at = p++, prev = out[out.length - 1];
      const inline = () => { p = at + 1; out.push({ n: el("mo", "/", { lspace: ".1em", rspace: ".1em" }), k: "mul" }); };
      if (!prev || prev.k === "op" || prev.k === "mul") throw new Error("slash");
      const nxt = T[p];
      // units keep their slash: N/mm², m/s
      if (prev.k === "unit" && nxt && (nxt.k === "word" ? UNIT.test(nxt.v) : isOp(nxt, "("))) return inline();
      let s = out.length; // the product to the left is the numerator
      while (s > 0 && out[s - 1].k !== "op") s--;
      const left = out.slice(s), hasUnit = left.some(x => x.k === "unit");
      let a = atom();
      if (!a) { if (isOp(T[p], "−")) return inline(); throw new Error("denominator"); }
      const right = [a];
      if (a.k === "num" && hasUnit) for (let u; T[p]?.k === "word" && UNIT.test(T[p].v) && (u = atom(right[right.length - 1]));) { u.n = el("mrow", [el("mspace", [], { width: ".22em" }), u.n]); right.push(u); }
      const t = T[p]; // "1/2mv" could be read two ways, so leave it as typed
      if (t && !t.sp && (["num", "word"].includes(t.k) || isOp(t, "(√"))) return inline();
      const strip = xs => (xs.length === 1 && xs[0].g ? xs[0].g.inner() : row(xs.map(x => x.n)));
      out.splice(s, left.length, { n: el("mfrac", [strip(left), strip(right)]), k: "var" });
    }
    const all = list();
    if (p < T.length) throw new Error("left over");
    return row(all.map(x => x.n));
  }

  function mathEl(src) {
    const m = el("math", parse(src), { display: "inline", displaystyle: "true" });
    m.setAttribute("aria-label", src);
    return m;
  }

  // "σ = P/A = 159 MPa" → rows aligned on the relation; "a = 1, b = 2" → one row each
  function rows(src) {
    const out = []; let cur = { l: "", rel: "", r: "" }, depth = 0, seen = false;
    const done = () => { if ((cur.l + cur.r).trim()) out.push(cur); };
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if ("([{".includes(c)) depth++; else if (")]}".includes(c)) depth--;
      if (!depth && REL.includes(c)) { if (seen) { done(); cur = { l: "", rel: c, r: "" }; } else cur.rel = c; seen = true; }
      else if (!depth && (c === ";" || (c === "," && /\s/.test(src[i + 1] || "")))) { done(); cur = { l: "", rel: "", r: "" }; seen = false; }
      else cur[seen ? "r" : "l"] += c;
    }
    done();
    return out;
  }

  function display(src) {
    const box = document.createElement("div"); box.className = "eq";
    const cell = (cls, n) => { const d = document.createElement("span"); d.className = cls; if (n) d.append(n); box.append(d); };
    for (const { l, rel, r } of rows(src)) {
      if (!rel) { cell("whole", mathEl(l.trim())); continue; }
      cell("l", l.trim() ? mathEl(l.trim()) : null); cell("rel", document.createTextNode(rel)); cell("r", r.trim() ? mathEl(r.trim()) : null);
    }
    return box;
  }

  // ---------- which parts of a line are equations ----------
  const SHORT = /^(of|is|to|at|in|so|it|by|on|we|up|or|if|an|as|be|do|no|go)$/i;
  function split(line) {
    const src = String(line).replace(/\s*✓\s*$/, "").trim();
    const tk = src.split(/\s+/).map(v => ({ v, core: v.replace(/^[(“"']+|[).,:;”"'?!]+$/g, "") }));
    tk.forEach((t, i) => {
      const c = t.core, prevNum = /[\d⁰-⁹²³]$/.test(tk[i - 1]?.core || "");
      t.prose = c ? /[a-z]{3,}[-’'/][a-z]|[a-z][-’'][a-z]{3,}/i.test(c) || (/^[A-Za-z]?[a-z]{2,}$/.test(c) && !FUNC.test(c) && !(UNIT.test(c) && prevNum)) || (SHORT.test(c) && !prevNum) : false;
    });
    tk.forEach((t, i) => { if (/^(a|A|I)$/.test(t.core) && tk[i + 1]?.prose) t.prose = true; });
    const out = [];
    for (let i = 0; i < tk.length;) {
      let j = i; while (j < tk.length && tk[j].prose === tk[i].prose) j++;
      out.push({ eq: !tk[i].prose, s: tk.slice(i, j).map(t => t.v).join(" "), first: i === 0, last: j === tk.length });
      i = j;
    }
    const hasRel = s => [...s].filter(c => REL.includes(c)).length;
    const parts = [];
    const add = (eq, s) => { const k = parts[parts.length - 1]; if (k && !k.eq && !eq) k.s += " " + s; else parts.push({ eq, s }); };
    for (const o of out) {
      const s = o.s.replace(/[.,;:]$/, ""), n = hasRel(s), whole = o.first && o.last;
      // short facts like "t = 3 s" stay in the sentence; real equations get their own line
      const big = (n >= 2 && !/[,;]\s/.test(s)) || /[·×*/^√+]|\bln\b|__/.test(s);
      let ok = o.eq && n > 0 && !REL.includes(s[0]) && (whole || (big && (o.first || o.last)));
      if (ok) { try { display(s); } catch (e) { ok = false; } }
      add(ok, ok ? s : o.s);
    }
    return parts;
  }

  // A line (or several, separated by \n) → nodes: sentences as text, equations on their own line
  function lines(str, inline) {
    const out = [];
    for (const ln of String(str ?? "").split(/\n+|\\n(?![a-z])/)) {
      if (!ln.trim()) continue;
      for (const b of split(ln)) {
        if (b.eq) { out.push(display(b.s)); continue; }
        const d = document.createElement("div"); d.className = "say"; d.append(...inline(b.s.replace(/\s*:$/, ":"))); out.push(d);
      }
    }
    return out;
  }

  window.MathText = { lines, split, rows, display, mathEl };
})();
