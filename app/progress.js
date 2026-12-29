/*
 * Progress rules, worked out from the saved work every time (nothing here is stored).
 *   - A miss clears after two unassisted solves of fresh problems, cold, on two later days.
 *   - A topic is provisional after a same-day pass, done after a clean solve on a later day,
 *     and reopened if a later problem on it is missed.
 *   - A confident wrong answer (rated 4-5) is flagged: those gaps cost the most.
 * Warm-up problems name the misses they retest in `retests: ["setId__problemId"]`.
 */
(function () {
  const day = t => new Date(t).toLocaleDateString("en-CA");
  const keyOf = (setId, pid) => `${setId}__${pid}`;
  const low = v => typeof v === "number" && v < 1;

  // What happened on one problem: { clean, solvedAt, badAt, missed, revealed, assisted, confident }
  function outcome(p, w) {
    if (!w) return null;
    const at = w.attempts || [], help = w.help || [];
    const wrong = p.kind === "concept" ? [] : at.filter(a => a.correct === false && !a.revealed);
    const solved = at.filter(a => a.correct).pop();
    const lastT = at.length ? at[at.length - 1].t || 0 : 0;
    const missed = wrong.length > 0, revealed = at.some(a => a.revealed), assisted = help.length > 0 && !!solved;
    const graded = low(w.score), selfLow = low(w.selfScore), badGuess = w.predicted === "confident-wrong";
    const bad = missed || revealed || assisted || graded || selfLow || badGuess;
    const badAt = Math.max(0, ...at.filter(a => (a.correct === false) || a.revealed).map(a => a.t || 0),
      ...(assisted ? help.map(x => x.t || 0) : []), graded ? w.gradedAt || lastT : 0, selfLow ? lastT : 0, badGuess ? w.predictedAt || 0 : 0, w.reopenedAt || 0);
    return {
      missed, revealed, assisted, graded, selfLow, bad, badAt,
      // fixing your own work still counts as a clean solve; help, a reveal or lost credit doesn't
      clean: !!solved && !revealed && !help.length && !graded && !selfLow,
      solvedAt: solved ? solved.t || 0 : 0, lastT,
      confident: badGuess || ((w.confidence || 0) >= 4 && (missed || revealed || selfLow || graded)),
    };
  }

  function each(sets, work, fn) {
    for (const set of sets) for (const p of set.problems) { const w = work[keyOf(set.id, p.id)], o = outcome(p, w); if (o) fn(set, p, w, o); }
  }

  // Error-log entries with their cold passes
  function entries(sets, work) {
    const passes = {}; // miss key → days with a clean retest
    each(sets, work, (set, p, w, o) => { if (o.clean) for (const k of p.retests || []) (passes[k] ||= []).push(day(o.solvedAt)); });
    const out = [];
    each(sets, work, (set, p, w, o) => {
      if (!o.bad || (p.probe && !o.confident)) return; // an unsure wrong answer on a probe is the probe doing its job
      const key = keyOf(set.id, p.id), after = day(o.badAt);
      const cold = [...new Set([...(passes[key] || []), ...(w.manualPasses || [])])].filter(d => d > after).sort();
      out.push({ key, set, p, w, ...o, cold, cleared: (w.cleared === true && !w.reopenedAt) || cold.length >= 2 });
    });
    return out;
  }

  // topic id → "started" | "provisional" | "done" | "reopened", with the day it was passed
  function topics(sets, work) {
    const ev = {};
    each(sets, work, (set, p, w, o) => {
      if (p.probe || p.kind === "worked" || p.kind === "faded") return;
      const id = p.topic || (set.topics?.length === 1 ? set.topics[0] : null);
      if (!id) return;
      const miss = o.missed || o.revealed || o.graded || o.selfLow;
      const at = o.clean ? o.solvedAt : o.lastT;
      if (at) (ev[id] ||= []).push({ at, r: o.clean ? "pass" : miss ? "miss" : "help" });
    });
    const out = {};
    for (const id in ev) {
      let s = "started", passed = null;
      for (const e of ev[id].sort((a, b) => a.at - b.at)) {
        const d = day(e.at);
        if (e.r === "pass") { if (!passed) { passed = d; s = "provisional"; } else if (d > passed) s = "done"; }
        else if (e.r === "miss" && passed && d > passed) { s = "reopened"; passed = null; }
      }
      out[id] = { status: s, passed };
    }
    return out;
  }

  // What today's warm-up should cover: provisional topics first, then open misses not already passed today
  function due(sets, work, now = Date.now()) {
    const today = day(now), t = topics(sets, work);
    return {
      topics: Object.keys(t).filter(id => t[id].status === "provisional" && t[id].passed < today),
      misses: entries(sets, work).filter(e => !e.cleared && day(e.badAt) < today && !e.cold.includes(today)),
    };
  }

  window.Progress = { day, keyOf, outcome, entries, topics, due };
})();
