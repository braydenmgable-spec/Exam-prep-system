/*
 * The practice sheet for one course: problem sets, handwriting pads, answer checks,
 * timed sets, the error log and the reference tab. All text from sets is rendered as
 * text (never as HTML), since sets come from a model or from other people's files.
 */
(function () {
  // ---------- tiny DOM helper ----------
  function h(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "style") n.style.cssText = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c.nodeType ? c : String(c));
    return n;
  }
  // Plain-text math → real superscripts, subscripts and fill-in blanks. Builds nodes, never HTML.
  function rich(str) {
    const src = String(str ?? ""), out = [];
    let buf = "", i = 0;
    const flush = () => { if (buf) out.push(buf); buf = ""; };
    // the group after ^ or _: (…) or {…} with its brackets dropped, or a short run like 2, −1, max
    const group = at => {
      const open = src[at], close = open === "(" ? ")" : open === "{" ? "}" : null;
      if (close) { let d = 0; for (let k = at; k < src.length; k++) { if (src[k] === open) d++; else if (src[k] === close && !--d) return [src.slice(at + 1, k), k + 1]; } return null; }
      const m = /^[−+-]?[\p{L}\p{N}]+/u.exec(src.slice(at));
      return m && m[0].length <= 8 ? [m[0], at + m[0].length] : null;
    };
    while (i < src.length) {
      const blank = /^_{2,}/.exec(src.slice(i));
      if (blank) { flush(); out.push(h("span", { class: "blank", "aria-label": "blank" })); i += blank[0].length; continue; }
      const ch = src[i], g = (ch === "^" || ch === "_") && /[\p{L}\p{N})\]′]$/u.test(src.slice(0, i)) ? group(i + 1) : null;
      if (g && g[0]) { flush(); out.push(h(ch === "^" ? "sup" : "sub", {}, rich(g[0]))); i = g[1]; continue; }
      buf += ch; i++;
    }
    flush();
    return out;
  }
  // Numbered steps, with a closing "Check:" or "Sanity:" line set apart
  function stepList(lines, cls = "") {
    const ls = lines.map(x => String(x).trim()).filter(Boolean), end = /^(sanity( check)?|check)\s*:\s*/i;
    const last = ls.length > 1 && end.test(ls[ls.length - 1]) ? ls.pop() : null;
    return h("div", { class: `steps ${cls}` },
      h("ol", {}, ...ls.map(x => h("li", {}, h("div", { class: "body" }, MathText.lines(x.replace(/^(step\s*)?\d+[.):]\s+/i, ""), rich))))),
      last ? h("p", { class: "sanity" }, h("b", {}, "Sanity check"), h("span", {}, rich(last.replace(end, "").replace(/\s*✓\s*$/, "").replace(/^[a-z](?=[a-z]+\s)/, c => c.toUpperCase())))) : null);
  }
  // 4.1589 → 4.16; whole numbers stay as they are
  const tidy = v => (typeof v !== "number" || Number.isInteger(v) ? String(v) : String(+v.toPrecision(Math.abs(v) >= 1000 ? 5 : Math.abs(v) >= 100 ? 4 : 3))).replace("-", "−");
  const finals = p => (p.answers?.length ? h("div", { class: "finals" }, ...p.answers.map(a => h("div", {}, h("span", { class: "lab" }, rich(a.label)), h("span", { class: "val" }, tidy(a.value), a.unit ? h("small", {}, a.unit) : null)))) : null);
  // A paragraph of explanation → one sentence per line
  const sentences = t => String(t || "").split(/(?<=[.!?;])\s+(?=[A-Z])/).map(x => h("p", {}, rich(x)));
  // Problem text: "Given:" becomes a short list, "Find:" stands out, equations get their own line
  function promptBlock(paras) {
    return paras.flatMap(t => String(t).split(/\n+/)).filter(t => t.trim()).map(t => {
      const m = /^\s*(given|find)\s*:\s*(.+)$/i.exec(t);
      if (!m) return h("div", { class: "para" }, MathText.lines(t, rich));
      const items = /^given$/i.test(m[1]) ? m[2].split(/;\s*|,\s+(?=[^,]*[=≈])/).map(x => x.replace(/\.$/, "").trim()).filter(Boolean) : null;
      return h("div", { class: items ? "given" : "find" }, h("b", {}, items ? "Given" : "Find"), items ? h("ul", {}, ...items.map(x => h("li", {}, rich(x)))) : h("span", {}, rich(m[2])));
    });
  }
  const KIND_LABEL = { worked: "Worked", faded: "Faded", solo: "Solo", concept: "Concept", pick: "Pick", diagram: "Diagram" };
  const ERR_TYPES = ["concept", "setup", "algebra", "units", "misread", "recall", "application", "incomplete"];
  const parseNum = s => {
    const t = String(s).trim().replace(/[−–]/g, "-").replace(/,/g, "").replace(/×\s*10\^?\s*/i, "e").replace(/\s+/g, "");
    if (!t || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
    return parseFloat(t);
  };
  const close = (x, v, tol) => (v === 0 ? Math.abs(x) <= (tol || 0.01) : Math.abs(x - v) <= Math.abs(v) * (tol ?? 0.01) + 1e-12);
  const keyOf = (setId, pid) => `${setId}__${pid}`;

  // ---------- handwriting pad ----------
  let penSeen = false;
  const INK = "#17202a", HELP_INK = "#e06a1b";

  class Pad {
    constructor(rec, onChange) {
      this.rec = rec;                       // { h, w, strokes: [{tool, pts:[[x,y,p]]}] }
      this.onChange = onChange;
      this.tool = "pen";
      this.undoStack = [];
      this.wrap = h("div", { class: "padwrap" });
      this.canvas = h("canvas", { "aria-label": "Handwriting pad" });
      this.wrap.append(this.canvas);
      this.ctx = this.canvas.getContext("2d");
      this.bind();
      new ResizeObserver(() => this.resize()).observe(this.wrap);
    }
    toolbar() {
      const btn = (label, tool, extra) => {
        const b = h("button", { class: "tbtn", type: "button", "aria-pressed": String(this.tool === tool), onclick: () => {
          this.tool = tool; bar.querySelectorAll("[data-tool]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.tool === tool)));
        } }, extra || "", label);
        b.dataset.tool = tool;
        return b;
      };
      const bar = h("div", { class: "tools" },
        btn("Pen", "pen", h("span", { class: "sw", style: `background:${INK}` })), " ",
        btn("Circle for help", "help", h("span", { class: "sw", style: `background:${HELP_INK}` })), " ",
        btn("Eraser", "erase"),
        h("button", { class: "tbtn", type: "button", onclick: () => this.undo() }, "Undo"),
        h("button", { class: "tbtn", type: "button", onclick: () => this.clear() }, "Clear"),
        h("button", { class: "tbtn", type: "button", onclick: () => { this.rec.h += 240; this.resize(); this.onChange(); } }, "More space"));
      return bar;
    }
    resize() {
      const w = this.wrap.clientWidth;
      if (!w) return;
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(this.rec.h * dpr);
      this.canvas.style.height = this.rec.h + "px";
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.rec.w = w;
      this.redraw();
    }
    static drawStroke(ctx, s) {
      ctx.save();
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.globalCompositeOperation = s.tool === "erase" ? "destination-out" : "source-over";
      ctx.strokeStyle = s.tool === "help" ? HELP_INK : INK;
      const pts = s.pts;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0, p0] = pts[i - 1], [x1, y1, p1] = pts[i];
        ctx.lineWidth = s.tool === "erase" ? 22 : s.tool === "help" ? 3 : 0.9 + 2.6 * ((p0 + p1) / 2);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
      if (pts.length === 1 && s.tool !== "erase") { ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], 1.6, 0, 7); ctx.fill(); }
      ctx.restore();
    }
    redraw() {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      for (const s of this.rec.strokes) Pad.drawStroke(this.ctx, s);
    }
    bind() {
      const c = this.canvas;
      let cur = null;
      const pt = e => { const r = c.getBoundingClientRect(); const p = e.pointerType === "mouse" ? 0.5 : e.pressure || 0.5; return [+(e.clientX - r.left).toFixed(1), +(e.clientY - r.top).toFixed(1), +p.toFixed(2)]; };
      c.addEventListener("pointerdown", e => {
        if (e.pointerType === "pen") penSeen = true;
        if (e.pointerType === "touch" && penSeen) return; // palm rejection once a stylus has been used
        e.preventDefault();
        c.setPointerCapture(e.pointerId);
        cur = { tool: this.tool, pts: [pt(e)] };
        this.rec.strokes.push(cur);
        this.undoStack = [];
        Pad.drawStroke(this.ctx, cur);
      });
      c.addEventListener("pointermove", e => {
        if (!cur) return;
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ev of evs) cur.pts.push(pt(ev));
        Pad.drawStroke(this.ctx, { tool: cur.tool, pts: cur.pts.slice(-evs.length - 1) });
      });
      const end = () => { if (cur) { cur = null; this.onChange(); } };
      c.addEventListener("pointerup", end);
      c.addEventListener("pointercancel", end);
      // finger scroll still works outside pads; inside, only block touch once a pen exists
      // iPad: block the browser's own handling of Pencil touches (scroll, Scribble handwriting
      // recognition, double-tap zoom), which can swallow strokes. Fingers stay free once a pen exists.
      const block = e => { if (!penSeen || [...e.changedTouches].some(t => t.touchType === "stylus")) e.preventDefault(); };
      c.addEventListener("touchstart", block, { passive: false });
      c.addEventListener("touchmove", block, { passive: false });
    }
    undo() {
      if (this.rec.strokes.length) { this.undoStack.push(this.rec.strokes.pop()); this.redraw(); this.onChange(); }
      else if (this.cleared) { this.rec.strokes = this.cleared; this.cleared = null; this.redraw(); this.onChange(); }
    }
    clear() {
      if (!this.rec.strokes.length) return;
      this.cleared = this.rec.strokes; this.rec.strokes = []; this.redraw(); this.onChange();
    }
    // PNG on white, for Claude to read
    static png(rec) {
      if (!rec || !rec.strokes?.length) return null;
      const w = rec.w || 700, c = document.createElement("canvas");
      c.width = w; c.height = rec.h;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, rec.h);
      const ink = document.createElement("canvas"); ink.width = w; ink.height = rec.h;
      const ictx = ink.getContext("2d");
      rec.strokes.forEach(s => Pad.drawStroke(ictx, s));
      ctx.drawImage(ink, 0, 0);
      return c.toDataURL("image/png");
    }
    static hasHelpMarks(rec) { return !!rec?.strokes?.some(s => s.tool === "help"); }
  }

  // Course figures name a file by path; tolerate a missing folder prefix or different case.
  function resolveFile(files, path) {
    if (!path) return null;
    const p = String(path).toLowerCase(), base = p.split("/").pop();
    return files.find(f => f.path === path) || files.find(f => f.path.toLowerCase() === p)
      || files.find(f => f.path.toLowerCase().endsWith("/" + p)) || files.find(f => f.path.toLowerCase().split("/").pop() === base) || null;
  }

  // ---------- the sheet ----------
  class Sheet {
    constructor(root, course, ctx) {
      this.root = root; this.course = course; this.ctx = ctx; // ctx: { toast, busy, files }
      Figures.setFileResolver(path => resolveFile(ctx.files || [], path));
      this.view = "probs";
      this.tick = null;
      // write pending pad strokes before the tab is hidden or closed (iPad kills background tabs)
      this.onHide = () => { if (document.visibilityState === "hidden") this.flush(); };
      document.addEventListener("visibilitychange", this.onHide);
    }

    async load() {
      const [sets, work] = await Promise.all([DB.byCourse("sets", this.course.id), DB.byCourse("work", this.course.id)]);
      this.sets = sets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.created || 0) - (b.created || 0));
      // Keep in-memory records: they can hold strokes newer than the debounced save in IndexedDB.
      const mem = this.work || {};
      this.work = Object.fromEntries(work.map(w => [w.key, mem[w.key] || w]));
      for (const k in mem) if (!this.work[k] && mem[k].pad?.strokes?.length) this.work[k] = mem[k];
      this.timers = {};
      for (const s of this.sets) { const t = await DB.get("timers", s.id); if (t) this.timers[s.id] = t.start; }
      if (!this.setId || !this.sets.some(s => s.id === this.setId)) this.setId = this.course.lastSet && this.sets.some(s => s.id === this.course.lastSet) ? this.course.lastSet : this.sets[this.sets.length - 1]?.id;
    }

    w(setId, pid) {
      const k = keyOf(setId, pid);
      return (this.work[k] ||= { key: k, courseId: this.course.id, setId, pid, attempts: [], help: [], pad: { h: 280, strokes: [] } });
    }
    flush() {
      for (const rec of Object.values(this.work || {})) if (rec._t) this.saveNow(rec);
    }
    save(rec) {
      clearTimeout(rec._t);
      rec._t = setTimeout(() => this.saveNow(rec), 400);
    }
    saveNow(rec) { clearTimeout(rec._t); rec._t = null; const { _t, ...clean } = rec; return DB.put("work", clean); }

    get set() { return this.sets.find(s => s.id === this.setId); }

    async render() {
      this.flush();
      await this.load();
      clearInterval(this.tick);
      const tab = (id, label) => h("button", { class: "tab", role: "tab", "aria-selected": String(this.view === id), onclick: () => { this.view = id; this.render(); } }, label);
      this.timerEl = h("span", { class: "timer", hidden: true });
      const body = this.view === "log" ? this.logView() : this.view === "ref" ? this.refView() : this.probView();
      this.root.replaceChildren(
        h("nav", { class: "topbar", role: "tablist", "aria-label": "Views" }, tab("probs", "Problems"), tab("log", `Error log${this.openCount() ? ` (${this.openCount()})` : ""}`), tab("ref", "Reference"), this.timerEl),
        body);
      this.startTicker();
    }

    // ----- problems view -----
    probView() {
      const wrap = h("section", { class: "stack" });
      if (!this.sets.length) {
        wrap.append(h("div", { class: "card empty" }, h("p", {}, "No problem sets yet."), h("p", { class: "hint" }, "Generate one from the Plan tab, or import a set file.")));
        return wrap;
      }
      const sel = h("select", { "aria-label": "Problem set", onchange: e => { this.setId = e.target.value; this.course.lastSet = this.setId; DB.put("courses", this.course); this.render(); } },
        ...this.sets.map(s => h("option", { value: s.id, selected: s.id === this.setId }, s.title)));
      const set = this.set;
      wrap.append(h("div", { class: "bar" }, h("label", { class: "status" }, "Problem set"), sel,
        h("span", { class: "spacer" }),
        h("button", { class: "ghost sm", onclick: () => this.checkSet() }, "Double-check answers"),
        h("button", { class: "ghost sm", onclick: () => this.exportSet() }, "Export set"),
        h("button", { class: "ghost sm danger", onclick: () => this.deleteSet() }, "Delete set")));
      if (set.intro) wrap.append(h("p", { class: "intro" }, set.intro));
      if (set.timed) {
        const start = this.timers[set.id];
        const total = set.problems.reduce((a, p) => a + (p.points || 0), 0);
        if (!start) {
          wrap.append(h("div", { class: "card startbox" },
            h("h2", {}, `Timed set · ${set.timed} min${total ? ` · ${total} pts` : ""}`),
            h("p", { class: "hint" }, "Problems stay hidden until you start. The clock keeps running if you leave the page. Late submissions are flagged."),
            h("button", { class: "go", onclick: async () => { this.timers[set.id] = Date.now(); await DB.put("timers", { setId: set.id, start: this.timers[set.id] }); this.render(); } }, "Start the clock")));
          return wrap;
        }
        wrap.append(this.scoreCard(set));
      }
      set.problems.forEach((p, i) => wrap.append(this.card(set, p, i)));
      return wrap;
    }

    scoreCard(set) {
      let got = 0, total = 0, graded = 0;
      for (const p of set.problems) {
        const pts = p.points || 0, w = this.work[keyOf(set.id, p.id)];
        total += pts;
        if (!w) continue;
        if (typeof w.score === "number") { got += w.score * pts; graded++; }
        else if (w.attempts.some(a => a.correct && !a.revealed && !a.late)) got += pts;
      }
      return h("div", { class: "card score" }, h("span", { class: "big" }, `${Math.round(got * 10) / 10} / ${total}`),
        h("span", { class: "hint" }, graded ? `${graded} problem${graded > 1 ? "s" : ""} graded by Claude, the rest auto-scored from final answers` : "Auto-scored from final answers until you ask Claude to grade the work."));
    }

    late(set) {
      const s = this.timers[set.id];
      return !!(set.timed && s && Date.now() > s + set.timed * 60000);
    }

    card(set, p, i) {
      const w = this.w(set.id, p.id);
      const kids = [];
      kids.push(h("div", { class: "head" }, h("span", { class: `chip ${p.kind}` }, KIND_LABEL[p.kind] || p.kind), h("h2", {}, `${i + 1}. ${p.title}`), p.points ? h("span", { class: "pts" }, `${p.points} pts`) : null));
      kids.push(h("div", { class: "prompt" }, ...promptBlock(p.prompt)));

      if (p.retests?.length) kids.push(h("p", { class: "hint" }, "Cold retest. A clean solve here, with no help, counts toward clearing an old miss."));
      if (p.probe) kids.push(this.confUI(w));

      // figure (diagram problems get tap-to-place)
      let place = null;
      if (p.figure) {
        let svg = null;
        try { svg = Figures.render(p.figure, set.figs); } catch (e) { kids.push(h("p", { class: "err" }, `Figure error: ${e.message}`)); }
        if (svg) {
          const fig = h("div", { class: `fig${p.kind === "diagram" ? " tap" : ""}` }, svg);
          kids.push(fig);
          if (p.kind === "diagram") { place = this.diagramUI(set, p, w, svg); kids.push(place.ui); }
        }
      }

      // worked examples stay hidden until he commits to a first step
      if (p.kind === "worked") kids.push(this.exampleUI(p, w));
      else if (p.steps?.length) kids.push(h("div", { class: "panel" }, h("div", { class: "phead" }, h("h3", {}, "Fill in the blanks")), stepList(p.steps)));

      if (p.pad !== false && p.kind !== "pick") {
        const pad = new Pad(w.pad, () => this.save(w));
        kids.push(pad.toolbar(), pad.wrap);
      }

      const result = h("div", { class: "resultArea" });
      if (p.kind === "pick") kids.push(this.pickUI(set, p, w, result));
      else if (p.kind === "concept") kids.push(this.conceptUI(set, p, w, result));
      else if (p.kind === "diagram") kids.push(h("div", { class: "row" }, h("button", { class: "go", onclick: () => place.check(result) }, "Check placements")));
      else if (p.answers?.length && p.kind !== "worked") kids.push(this.answerUI(set, p, w, result));
      kids.push(result);

      // restore: solution already earned or revealed
      if (w.attempts.some(a => a.correct || a.revealed) && p.kind !== "concept") this.showSolution(result, p, w.attempts.some(a => a.correct) ? "ok" : "bad");

      if (w.feedback) kids.push(this.feedbackBox(w));
      if (p.kind !== "worked") {
        kids.push(this.helpUI(set, p, w));
        kids.push(h("div", { class: "row" }, h("button", { class: "ghost sm", onclick: e => this.gradeOne(set, p, w, e.target) }, w.feedback ? "Regrade my work with Claude" : "Grade my work with Claude")));
      }
      const card = h("article", { class: "card", id: `p-${p.id}` }, ...kids);
      return card;
    }

    // 1-5 confidence, asked before a probe question can be answered
    confUI(w) {
      const box = h("div", { class: "labels conf" }, h("span", { class: "hint" }, "Before you answer: how sure are you? (1 = guessing, 5 = certain)"),
        ...[1, 2, 3, 4, 5].map(n => h("button", { class: "lchip", type: "button", "aria-pressed": String(w.confidence === n), "aria-label": `Confidence ${n}`, onclick: e => {
          if (w.attempts.length) return; // no re-rating after the answer is in
          w.confidence = n; this.saveNow(w);
          box.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b === e.target)));
        } }, n)));
      return box;
    }
    unrated(p, w, result) {
      if (!p.probe || w.confidence) return false;
      result.replaceChildren(h("p", { class: "err" }, "Rate your confidence first. Being sure and wrong is the gap worth finding."));
      return true;
    }

    exampleUI(p, w) {
      const lines = p.steps?.length ? p.steps : p.solution || [];
      if (!w.prediction) {
        const ta = h("textarea", { placeholder: "A guess counts.", "aria-label": "Your prediction", rows: 2 });
        const err = h("p", { class: "err" });
        return h("div", { class: "panel locked" }, h("div", { class: "phead" }, h("h3", {}, "Worked example"), h("span", { class: "hint" }, `${lines.length} step${lines.length === 1 ? "" : "s"}, hidden`)),
          h("label", { class: "ask" }, "What would you do first?", ta), err,
          h("div", { class: "row" }, h("button", { class: "go", onclick: () => {
            if (ta.value.trim().length < 5) { err.textContent = "Write a guess first, even a rough one."; return; }
            w.prediction = ta.value.trim(); this.saveNow(w).then(() => this.redrawAt(p));
          } }, "Show the example")));
      }
      const steps = stepList(lines);
      const said = { right: "You had the right idea.", "unsure-wrong": "You were off, and you knew you weren't sure.", "confident-wrong": "You were off but confident. It's in your error log as a confident miss." };
      return h("div", { class: "panel" },
        h("div", { class: "phead" }, h("h3", {}, "Worked example"), h("button", { class: "link", type: "button", onclick: e => { steps.hidden = !steps.hidden; e.target.textContent = steps.hidden ? "Show the steps" : "Hide and redo it yourself"; } }, "Hide and redo it yourself")),
        h("p", { class: "guess" }, h("span", { class: "lab" }, "Your guess"), w.prediction),
        steps,
        h("div", { class: "pfoot" }, w.predicted ? h("p", { class: "hint" }, said[w.predicted])
          : [h("b", {}, "How close was your guess?"), h("div", { class: "seg" }, ...[["Right idea", "right"], ["Off, wasn't sure", "unsure-wrong"], ["Off, but I was confident", "confident-wrong"]].map(([l, v]) =>
            h("button", { type: "button", onclick: () => { w.predicted = v; w.predictedAt = Date.now(); this.saveNow(w).then(() => this.redrawAt(p)); } }, l)))]));
    }
    redrawAt(p) { return this.render().then(() => document.getElementById(`p-${p.id}`)?.scrollIntoView({ block: "start" })); }

    record(set, p, w, attempt) {
      attempt.t = Date.now();
      if (this.late(set)) attempt.late = true;
      if (w.help.length) attempt.afterHelp = true;
      w.attempts.push(attempt);
      if (!attempt.correct) w.cleared = false;
      this.saveNow(w);
    }

    answerUI(set, p, w, result) {
      const inputs = {};
      const last = w.attempts[w.attempts.length - 1];
      const fields = p.answers.map(a => {
        const inp = h("input", { inputmode: "decimal", autocomplete: "off", "aria-label": a.label, value: last?.answers?.[a.key] ?? "" });
        inputs[a.key] = inp;
        inp.addEventListener("keydown", e => { if (e.key === "Enter") submit(); });
        return h("div", { class: "field" }, h("label", {}, a.label), h("div", { class: "in" }, inp, a.unit ? h("span", { class: "unit" }, a.unit) : null));
      });
      const submit = () => {
        if (this.unrated(p, w, result)) return;
        const answers = {}; let ok = true, blank = false;
        for (const a of p.answers) {
          const raw = inputs[a.key].value; answers[a.key] = raw;
          const x = parseNum(raw);
          if (raw.trim() === "") blank = true;
          const good = !isNaN(x) && close(x, a.value, a.tol);
          inputs[a.key].className = good ? "ok" : "bad";
          ok = ok && good;
        }
        if (blank) { result.replaceChildren(h("p", { class: "err" }, "Fill every box first. Leave nothing blank on an exam either.")); return; }
        this.record(set, p, w, { answers, correct: ok });
        if (ok) this.showSolution(result, p, "ok", w);
        else result.replaceChildren(h("div", { class: "panel miss" }, h("h3", {}, "Not yet."), h("p", {}, "Find the line on your pad where it went wrong before you touch the numbers."),
          h("div", { class: "row" },
            h("button", { class: "go", onclick: () => { Object.values(inputs).forEach(i => (i.className = "")); result.replaceChildren(); } }, "Try again"),
            h("button", { class: "link", onclick: () => { this.record(set, p, w, { revealed: true, correct: false }); this.showSolution(result, p, "bad", w); this.refreshLogTab(); } }, p.probe ? "Show solution" : "Show solution (logs a miss)"))));
        this.refreshLogTab();
      };
      return h("div", { class: "answers" }, ...fields, h("button", { class: "go", onclick: submit }, "Check"));
    }

    pickUI(set, p, w, result) {
      const name = `pick-${set.id}-${p.id}`;
      const last = w.attempts[w.attempts.length - 1];
      const opts = (p.choices || []).map(c => h("label", { class: "choice" }, h("input", { type: "radio", name, value: c.key, checked: last?.choice === c.key }), h("span", {}, rich(c.text))));
      const submit = () => {
        if (this.unrated(p, w, result)) return;
        const picked = opts.find(o => o.querySelector("input").checked);
        if (!picked) { result.replaceChildren(h("p", { class: "err" }, "Pick one first.")); return; }
        const choice = picked.querySelector("input").value, ok = choice === p.correct;
        opts.forEach(o => o.classList.remove("ok", "bad"));
        picked.classList.add(ok ? "ok" : "bad");
        this.record(set, p, w, { choice, correct: ok });
        if (ok) this.showSolution(result, p, "ok", w);
        else result.replaceChildren(h("div", { class: "panel miss" }, h("h3", {}, "Not that one."), h("p", {}, "Say why that option is wrong before you pick again."),
          h("div", { class: "row" }, h("button", { class: "link", onclick: () => { this.record(set, p, w, { revealed: true, correct: false }); this.showSolution(result, p, "bad", w); } }, p.probe ? "Show solution" : "Show solution (logs a miss)"))));
        this.refreshLogTab();
      };
      return h("div", { class: "choices" }, ...opts, h("div", { class: "row" }, h("button", { class: "go", onclick: submit }, "Check")));
    }

    conceptUI(set, p, w, result) {
      const last = w.attempts[w.attempts.length - 1];
      const ta = h("textarea", { placeholder: "Answer in your own words, with the because, before you see anything.", "aria-label": "Your explanation" });
      ta.value = last?.text || "";
      const reveal = () => {
        result.replaceChildren(h("div", { class: "panel" },
          h("div", { class: "phead" }, h("h3", {}, "Full-credit answer")),
          p.model ? h("div", { class: "model" }, ...sentences(p.model)) : null,
          p.solution?.length ? h("div", { class: "why" }, ...p.solution.map(x => h("div", {}, MathText.lines(x, rich)))) : null,
          h("div", { class: "pfoot" }, typeof w.selfScore === "number" ? h("p", { class: "hint" }, `You gave yourself ${w.selfScore === 1 ? "full" : w.selfScore === 0.5 ? "half" : "no"} credit.`) :
            [h("b", {}, "How did yours compare?"), h("div", { class: "seg" },
              ...[["Full: right, with the because", 1], ["Half: right facts, no because", 0.5], ["Missed it", 0]].map(([l, v]) =>
                h("button", { type: "button", onclick: () => { w.selfScore = v; const a = w.attempts[w.attempts.length - 1]; if (a) a.correct = v === 1; if (v < 1) w.cleared = false; this.saveNow(w); reveal(); this.refreshLogTab(); } }, l)))])));
      };
      if (last) reveal();
      return h("div", { class: "stack" }, ta, h("div", { class: "row" }, h("button", { class: "go", onclick: () => {
        if (this.unrated(p, w, result)) return;
        if (ta.value.trim().length < 15) { result.replaceChildren(h("p", { class: "err" }, "Write a real answer first: a sentence with a because.")); return; }
        this.record(set, p, w, { text: ta.value.trim(), correct: null }); reveal();
      } }, "Submit and compare")));
    }

    diagramUI(set, p, w, svg) {
      const targets = p.targets || [];
      const last = w.attempts[w.attempts.length - 1];
      const placed = { ...(last?.placed || {}) };
      let active = null;
      let markers = null;
      const tp = t => Figures.targetPoint(svg, t);
      const chips = targets.map(t => {
        const b = h("button", { class: "lchip", type: "button", "aria-pressed": "false", onclick: () => { active = t.key; chips.forEach(c => c.setAttribute("aria-pressed", String(c === b))); } }, t.label);
        return b;
      });
      const draw = (verdict) => {
        if (!markers || !markers.isConnected) { markers = Figures.el("g", {}, svg); }
        markers.replaceChildren();
        targets.forEach((t, i) => {
          const at = placed[t.key];
          chips[i].classList.toggle("placed", !!at);
          if (!at) return;
          const T = tp(t);
          const ok = verdict ? Math.hypot(at.x - T.x, at.y - T.y) <= T.r : null;
          Figures.el("circle", { cx: at.x, cy: at.y, r: 7, fill: ok === null ? "var(--fig-warm)" : ok ? "var(--fig-green)" : "var(--fig-red)", stroke: "#fff", "stroke-width": 2 }, markers);
          const tx = Figures.el("text", { x: at.x + 10, y: at.y - 8, "font-size": 11, "font-weight": 600, fill: ok === null ? "var(--fig-warm)" : ok ? "var(--fig-green)" : "var(--fig-red)" }, markers);
          tx.textContent = t.label;
          if (verdict && !ok) Figures.el("circle", { cx: T.x, cy: T.y, r: T.r, fill: "none", stroke: "var(--fig-green)", "stroke-dasharray": "4 3" }, markers);
        });
      };
      svg.addEventListener("click", e => {
        if (!active) return;
        const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
        const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
        placed[active] = { x: Math.round(loc.x), y: Math.round(loc.y) };
        draw(null);
      });
      svg.ready.then(() => draw(null));
      const check = (result) => {
        if (this.unrated(p, w, result)) return;
        if (targets.some(t => !placed[t.key])) { result.replaceChildren(h("p", { class: "err" }, "Place every label first: tap a label, then tap the figure.")); return; }
        const ok = targets.every(t => { const T = tp(t); return Math.hypot(placed[t.key].x - T.x, placed[t.key].y - T.y) <= T.r; });
        draw(true);
        this.record(set, p, w, { placed: { ...placed }, correct: ok });
        if (ok) this.showSolution(result, p, "ok", w);
        else result.replaceChildren(h("div", { class: "panel miss" }, h("h3", {}, "Some labels are off."), h("p", {}, "Red dots are wrong; dashed green circles show where they belong. Move them and check again."),
          h("button", { class: "link", onclick: () => { this.record(set, p, w, { revealed: true, correct: false }); this.showSolution(result, p, "bad", w); } }, p.probe ? "Show solution" : "Show solution (logs a miss)")));
        this.refreshLogTab();
      };
      return { ui: h("div", { class: "labels" }, h("span", { class: "hint" }, "Tap a label, then tap where it goes:"), ...chips), check };
    }

    showSolution(result, p, tone, w) {
      const assisted = w && w.help?.length && tone === "ok";
      result.replaceChildren(h("div", { class: `panel result ${tone}` },
        h("div", { class: "phead" }, h("h3", {}, tone === "ok" ? (assisted ? "Correct, with help" : "Correct") : "Solution"), assisted ? h("span", { class: "hint" }, "Counts as assisted until a fresh retest") : null),
        finals(p),
        p.solution?.length ? stepList(p.solution) : null));
    }

    feedbackBox(w) {
      return h("div", { class: "fb" }, h("span", { class: "eyebrow" }, `Claude's grade${typeof w.score === "number" ? ` · ${Math.round(w.score * 100)}%` : ""}${w.errType && w.errType !== "none" ? ` · ${w.errType}` : ""}`), ...sentences(w.feedback));
    }

    helpUI(set, p, w) {
      const thread = h("div", { class: "thread" }, ...w.help.map(m => [m.me ? h("div", { class: "msg me" }, m.me) : null, h("div", { class: "msg ta" }, m.ta)]).flat());
      const note = h("textarea", { placeholder: "What are you stuck on? (optional)", "aria-label": "What you're stuck on" });
      const btn = h("button", { class: "ghost", onclick: async () => {
        const png = Pad.png(w.pad);
        if (!Pad.hasHelpMarks(w.pad) && !note.value.trim()) { status.textContent = "Circle the spot with the orange pen, or say what's stuck."; return; }
        btn.disabled = true; status.textContent = "Asking Claude for one nudge…";
        try {
          const ta = p.hint && !w.help.length && !(await DB.setting("apiKey")) ? p.hint : await Claude.nudge(p, png, note.value.trim(), w.help);
          w.help.push({ me: note.value.trim(), ta, t: Date.now() });
          await this.saveNow(w);
          thread.append(...[note.value.trim() ? h("div", { class: "msg me" }, note.value.trim()) : null, h("div", { class: "msg ta" }, ta)].filter(Boolean));
          note.value = ""; status.textContent = "Logged as a help request. A solve after help counts as assisted.";
          this.refreshLogTab();
        } catch (e) { status.textContent = e.message; }
        btn.disabled = false;
      } }, "Get one nudge");
      const status = h("span", { class: "hint" });
      return h("details", { class: "help", open: w.help.length ? true : null }, h("summary", {}, `Stuck?${w.help.length ? ` (${w.help.length} nudge${w.help.length > 1 ? "s" : ""} used)` : ""}`),
        h("p", { class: "hint" }, "Circle where you're stuck with the orange pen. You get a nudge, never the answer."), thread, note, h("div", { class: "row" }, btn, status));
    }

    async gradeOne(set, p, w, btn) {
      if (!w.attempts.length && !w.pad.strokes.length) { this.ctx.toast("Attempt it first: work on the pad and submit an answer."); return; }
      btn.disabled = true; const label = btn.textContent; btn.textContent = "Grading…";
      try {
        const g = await Claude.grade(p, w, Pad.png(w.pad));
        Object.assign(w, { feedback: g.feedback, score: g.score, errType: g.errType === "none" ? (w.errType || null) : g.errType, gradedAt: Date.now() });
        await this.saveNow(w);
        this.render().then(() => document.getElementById(`p-${p.id}`)?.scrollIntoView({ block: "start" }));
      } catch (e) { this.ctx.toast(e.message); btn.disabled = false; btn.textContent = label; }
    }

    async checkSet() {
      const set = this.set;
      if (!set.problems.some(p => p.answers?.length)) { this.ctx.toast("No numeric answers to check in this set."); return; }
      await this.ctx.busy("Claude is recomputing every answer independently…", async signal => {
        const r = await Claude.checkSet(set, signal);
        const fixes = r.corrections || [];
        if (!fixes.length) { this.ctx.toast("Every answer held up on an independent recompute."); return; }
        for (const c of fixes) {
          const a = set.problems.find(p => p.id === c.id)?.answers?.find(a => a.key === c.key);
          if (a) { a.flag = `Recheck said ${c.value}: ${c.why || ""}`.trim(); }
        }
        await DB.put("sets", set);
        this.ctx.toast(`${fixes.length} answer${fixes.length > 1 ? "s" : ""} disputed: ${fixes.map(c => `${c.id} ${c.key} → ${c.value}`).join("; ")}. Work those by hand before trusting either value.`, 12000);
      });
    }

    exportSet() {
      const { id, courseId, ...set } = this.set;
      this.ctx.saveFile(`${set.title.replace(/[^\w\s.-]+/g, "").trim() || "problem-set"}.json`, JSON.stringify(set, null, 2));
    }

    async deleteSet() {
      if (!(await this.ctx.ask(`Delete "${this.set.title}" and the work on it?`, "Delete set", true))) return;
      const set = this.set;
      await DB.del("sets", set.id); await DB.del("timers", set.id);
      for (const p of set.problems) await DB.del("work", keyOf(set.id, p.id));
      this.setId = null; this.render();
    }

    // ----- error log -----
    entries() { return Progress.entries(this.sets, this.work); }
    openCount() { return this.entries().filter(e => !e.cleared).length; }
    refreshLogTab() {
      const t = this.root.querySelectorAll(".tab")[1];
      if (t) { this.work = { ...this.work }; const n = this.openCount(); t.textContent = `Error log${n ? ` (${n})` : ""}`; }
    }

    logView() {
      const es = this.entries();
      const open = es.filter(e => !e.cleared), today = Progress.day(Date.now());
      const byType = {};
      open.forEach(e => { const k = e.w.errType || "untagged"; byType[k] = (byType[k] || 0) + 1; });
      const tl = (n, l) => h("div", { class: "tl" }, h("b", {}, n), h("span", {}, l));
      const sec = h("section", { class: "stack" },
        h("div", { class: "card" }, h("h2", {}, "Error log"),
          h("p", { class: "hint" }, "Every miss, revealed solution and help-assisted solve lands here. Tag each one. A miss clears after two clean solves of fresh problems on two later days. Today's warm-up on the Plan tab writes those for you."),
          h("div", { class: "tally" }, tl(open.length, "open"), tl(es.length - open.length, "cleared"), tl(open.filter(e => e.confident).length, "confident misses"), ...Object.entries(byType).map(([k, n]) => tl(n, k)))));
      if (!es.length) sec.append(h("p", { class: "empty" }, "Nothing logged yet."));
      for (const e of [...open, ...es.filter(x => x.cleared)]) {
        const { set, p, w } = e;
        const tagSel = h("select", { "aria-label": "Error type", onchange: ev => { w.errType = ev.target.value || null; this.saveNow(w); this.render(); } },
          h("option", { value: "" }, "Tag error type…"), ...ERR_TYPES.map(t => h("option", { value: t, selected: w.errType === t }, t)));
        sec.append(h("div", { class: `entry${e.cleared ? " cleared" : e.assisted && !e.missed && !e.revealed ? " assist" : ""}` },
          h("div", { class: "row" }, h("b", {}, p.title), w.errType ? h("span", { class: "etype" }, w.errType) : null, e.confident ? h("span", { class: "etype conf" }, "confident miss") : null, h("span", { class: "spacer" }), h("span", { class: "meta passes" }, e.cleared ? "Cleared" : `${e.cold.length} of 2 cold passes`)),
          h("span", { class: "meta" }, [set.title, e.missed && "missed", e.revealed && "revealed solution", e.assisted && "assisted", typeof w.selfScore === "number" && w.selfScore < 1 && `self-graded ${w.selfScore ? "half" : "no"} credit`, typeof w.score === "number" && `graded ${Math.round(w.score * 100)}%`].filter(Boolean).join(" · ")),
          w.feedback ? h("p", {}, w.feedback) : null,
          h("div", { class: "row" }, tagSel,
            h("button", { class: "ghost sm", onclick: () => { this.view = "probs"; this.setId = set.id; this.render().then(() => document.getElementById(`p-${p.id}`)?.scrollIntoView()); } }, "Go to problem"),
            e.cleared
              ? h("button", { class: "ghost sm", onclick: () => { w.cleared = false; w.reopenedAt = Date.now(); this.saveNow(w).then(() => this.render()); } }, "Reopen")
              : Progress.day(e.badAt) >= today ? h("span", { class: "hint" }, "Too soon to count: retest from tomorrow.")
              : e.cold.includes(today) ? h("span", { class: "hint" }, "Passed today. The next one counts from tomorrow.")
              : h("button", { class: "ghost sm", onclick: () => { (w.manualPasses ||= []).push(today); this.saveNow(w).then(() => this.render()); } }, "I solved a fresh one cold today"))));
      }
      return sec;
    }

    // ----- reference -----
    refView() {
      const plan = this.course.plan || {};
      const sec = h("section", { class: "stack" });
      const sheets = (this.ctx.files || []).filter(f => f.role === "formula" && f.blob);
      for (const f of sheets) {
        const url = URL.createObjectURL(f.blob);
        sec.append(h("div", { class: "card" }, h("h2", {}, f.path.split("/").pop()),
          f.kind === "image" ? h("img", { src: url, alt: "Formula sheet", class: "refimg" })
            : f.kind === "pdf" ? this.pdfPages(f) : h("p", { class: "hint" }, "This file type can't be shown here.")));
      }
      if (plan.reference?.length) sec.append(h("div", { class: "card" }, h("h2", {}, "Formula sheet (transcribed)"),
        ...plan.reference.map(g => h("div", { class: "refgrp" }, h("h3", {}, g.title), ...g.lines.map(l => h("p", { class: "mono" }, l))))));
      if (plan.notOnSheet?.length) sec.append(h("div", { class: "card" }, h("h2", {}, "Not on the sheet: memorize these"), h("ul", {}, ...plan.notOnSheet.map(x => h("li", {}, x)))));
      if (!sec.children.length) sec.append(h("p", { class: "empty" }, "No formula sheet yet. Tag a file as \"Formula / equation sheet\" in Materials, or read the course with Claude."));
      return sec;
    }

    // PDF pages drawn as images (embedded PDF viewers don't work inside Claude's viewer)
    pdfPages(f) {
      const box = h("div", { class: "stack" }, h("p", { class: "hint" }, "Loading…"));
      (async () => {
        const n = Math.min(f.pages || 1, 6), imgs = [];
        for (let p = 1; p <= n; p++) { try { const im = await Figures.cropImage({ file: f.path, page: p, crop: [0, 0, 1, 1] }); imgs.push(h("img", { src: im.url, alt: `Formula sheet page ${p}`, class: "refimg" })); } catch (e) {} }
        box.replaceChildren(...(imgs.length ? imgs : [h("p", { class: "err" }, "Couldn't draw this PDF.")]));
      })();
      return box;
    }

    // ----- timer -----
    startTicker() {
      const set = this.set;
      if (this.view !== "probs" || !set?.timed || !this.timers[set.id]) return;
      const upd = () => {
        const left = Math.round((this.timers[set.id] + set.timed * 60000 - Date.now()) / 1000);
        const a = Math.abs(left), txt = `${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")}`;
        this.timerEl.hidden = false;
        this.timerEl.textContent = left >= 0 ? txt : `Over by ${txt}`;
        this.timerEl.classList.toggle("low", left < 120);
      };
      upd(); this.tick = setInterval(upd, 1000);
    }
    destroy() { clearInterval(this.tick); this.flush(); document.removeEventListener("visibilitychange", this.onHide); }
  }

  window.Sheet = Sheet;
  window.resolveFile = resolveFile;
  window.rich = rich;
  window.Pad = Pad;
  window.h = h;
})();
