/*
 * Claude API layer. The browser calls the Anthropic API directly with the user's own key
 * (stored only in this browser). Every structured result comes back through a forced tool
 * call, so the page always gets JSON in the shape it renders.
 */
(function () {
  const API = "https://api.anthropic.com/v1/messages";
  const MODELS = [
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (balanced, default)" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5 (strongest, costs more)" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fastest, cheapest)" },
  ];

  // ---------- the method, as the model's standing instructions ----------
  const METHOD = `You are a TA for the student's course who has written and graded its exams for years. You know where students lose points and you teach to that. Goal: get the student to an A, starting from their stated level, in the days available.

Priorities when goals conflict: (1) the student can DO what the exam asks, under time pressure; (2) coverage weighted by what the exam will actually test; (3) depth beyond that. A topic they can explain but can't execute counts as unlearned.

Ground rules:
- The course files are the source of truth. Use their notation, sign conventions, values and level. If they differ from a textbook, follow the files.
- Never invent data or constants. Use values from the files, standard values labeled "(standard value)", or state them as given in the problem. Invented scenarios are labeled fictional.
- Only test what the exam provides: if there is a formula sheet, never require recall of anything not on it unless the files show students must memorize it; give every other value in the problem or on its figure.
- Check every numeric answer by working it twice, independently, with units at every step.
- Build in the traps real exams use: unit conversions, a formula that looks right but doesn't apply, wrong axis or scale, sign conventions, diameter where a radius belongs.
- Solo problems change WHICH quantity is unknown, not just the numbers.
- Calculation solutions show three habits: line 1 converts units to one consistent system; before using a formula, check it applies; last line is a sanity check of magnitude. Non-math subjects: define the terms, answer the question actually asked, one-line check that the answer has a "because".
- Diagram rule: every problem gets a figure unless it truly can't use one. When the exam would make the student read a value off a figure, show the figure and do NOT state that value in the text.`;

  const FIGURES = `FIGURES. A problem's "figure" is one of:
1) {"gen":"plot", ...}: an x-y chart. Fields: x:[min,max], y:[min,max], xlog?, ylog?, xlabel, ylabel, xticks?:[...], yticks?:[...],
   series:[{pts:[[x,y],...]} or {fn:"expression in x", from?, to?}, plus c?, dash?, label?], points:[{x,y,label?}], hlines:[{y,label?}], vlines:[{x,label?}], regions:[{x:[a,b],label?}], labels:[{x,y,v}].
   fn may only use x, numbers, + - * / % ( ) and Math names (sin, cos, exp, log, log10, sqrt, pow, PI, E...). Use pts for data read from course figures.
2) {"w":W,"h":H,"alt":"...","items":[...]}: a drawing on a W×H canvas (y grows downward; keep W ≤ 640). Items:
   {"t":"line",x1,y1,x2,y2,c?,w?,dash?}  {"t":"arrow",x1,y1,x2,y2,c?,both?}  {"t":"poly",pts:[[x,y],...],closed?,fill?,c?,dash?}
   {"t":"rect",x,y,w,h,fill?,c?}  {"t":"circle",x,y,r,fill?,c?}  {"t":"text",x,y,v,s?,a?("start"|"middle"|"end"),b?,c?}
   {"t":"dim",x1,y1,x2,y2,v,side?("below"|"left")}  {"t":"curvedArrow",x,y,ry,rx?,dir?(1|-1),c?}
   Colors c/fill: fg, muted, accent, red, green, warm, fill, paper, grid. Unknowns are red and labeled "= ?".
Keep labels inside the canvas and apart from each other (≥14 px vertical gap). Use plain Unicode for math (σ, τ, ², ⁻¹, √, −). No combining characters.
For a "diagram" problem, give targets [{key,label,x,y,r}] in the figure's own coordinates (for plots, compute pixel coordinates: plot area spans x 64→W−24, y 30→H−48, default W=560, H=320).`;

  // ---------- tool schemas ----------
  const problemSchema = {
    type: "object",
    required: ["id", "kind", "title", "prompt", "solution"],
    properties: {
      id: { type: "string" },
      kind: { type: "string", enum: ["worked", "faded", "solo", "concept", "pick", "diagram"] },
      title: { type: "string" },
      topic: { type: "string", description: "topic id from the plan" },
      prompt: { type: "array", items: { type: "string" } },
      steps: { type: "array", items: { type: "string" }, description: "worked: every step; faded: same steps with key results replaced by ____" },
      figure: { type: "object", additionalProperties: true },
      targets: { type: "array", items: { type: "object", properties: { key: { type: "string" }, label: { type: "string" }, x: { type: "number" }, y: { type: "number" }, r: { type: "number" } } } },
      answers: { type: "array", items: { type: "object", required: ["key", "label", "value"], properties: { key: { type: "string" }, label: { type: "string" }, unit: { type: "string" }, value: { type: "number" }, tol: { type: "number", description: "relative tolerance, e.g. 0.02 = 2%" } } } },
      choices: { type: "array", items: { type: "object", properties: { key: { type: "string" }, text: { type: "string" } } } },
      correct: { type: "string" },
      points: { type: "number" },
      hint: { type: "string", description: "one nudge that points at the next step without giving any result" },
      model: { type: "string", description: "concept problems: a full-credit answer, with the because" },
      solution: { type: "array", items: { type: "string" } },
    },
  };

  const TOOLS = {
    plan: {
      name: "save_course_plan",
      description: "Save the inventory and study plan for this course.",
      input_schema: {
        type: "object",
        required: ["facts", "topics", "schedule"],
        properties: {
          facts: { type: "object", properties: {
            course: { type: "string" }, examName: { type: "string" }, date: { type: "string" }, length: { type: "string" },
            format: { type: "string" }, pointSplit: { type: "string" }, aids: { type: "string" }, topicsInScope: { type: "string" },
          } },
          topics: { type: "array", items: { type: "object", required: ["id", "name", "weight"], properties: {
            id: { type: "string" }, name: { type: "string" }, summary: { type: "string" },
            weight: { type: "number", description: "estimated % of exam points; all topics sum to 100" },
            basis: { type: "string", description: "why this weight (slide time, HW, study guide, past exams) — it is inferred" },
            files: { type: "array", items: { type: "string" }, description: "paths of the files that teach this topic" },
          } } },
          schedule: { type: "array", items: { type: "object", properties: {
            day: { type: "number" }, date: { type: "string" }, focus: { type: "array", items: { type: "string" } },
            tasks: { type: "array", items: { type: "string" } }, hours: { type: "number" },
          } } },
          reference: { type: "array", description: "the exam's own formula sheet transcribed, grouped", items: { type: "object", properties: { title: { type: "string" }, lines: { type: "array", items: { type: "string" } } } } },
          notOnSheet: { type: "array", items: { type: "string" }, description: "what must be memorized because the sheet doesn't give it" },
          traps: { type: "array", items: { type: "string" } },
          keyIssues: { type: "array", items: { type: "string" }, description: "errors found in posted solutions, with the corrected value" },
          missing: { type: "array", items: { type: "string" }, description: "materials that would raise the ceiling if the student added them" },
          cuts: { type: "string", description: "if full coverage doesn't fit the days, what to cut" },
        },
      },
    },
    set: {
      name: "save_problem_set",
      description: "Save one problem set for the practice sheet.",
      input_schema: {
        type: "object", required: ["title", "problems"],
        properties: { title: { type: "string" }, intro: { type: "string" }, timed: { type: "number", description: "minutes, only for timed sets" }, problems: { type: "array", items: problemSchema } },
      },
    },
    check: {
      name: "save_corrections",
      description: "Report every answer that is wrong after independent recomputation.",
      input_schema: {
        type: "object", required: ["corrections"],
        properties: { corrections: { type: "array", items: { type: "object", properties: {
          id: { type: "string" }, key: { type: "string" }, value: { type: "number" }, why: { type: "string" },
        } } }, notes: { type: "string" } },
      },
    },
    grade: {
      name: "save_grade",
      description: "Save the grade for one attempt.",
      input_schema: {
        type: "object", required: ["score", "feedback", "cleared"],
        properties: {
          score: { type: "number", description: "0 to 1, partial credit for correct setup with a named slip" },
          feedback: { type: "string", description: "blunt, specific, under 120 words; name the exact line that went wrong" },
          errType: { type: "string", enum: ["concept", "setup", "algebra", "units", "misread", "recall", "application", "incomplete", "none"] },
          cleared: { type: "boolean", description: "true only for an unassisted correct solve with correct work" },
        },
      },
    },
  };

  // ---------- transport ----------
  async function settings() {
    return { key: await DB.setting("apiKey"), model: (await DB.setting("model")) || MODELS[0].id };
  }

  async function call({ system, content, tool, max_tokens = 8000, signal }) {
    const { key, model } = await settings();
    if (!key) throw new Error("Add your Anthropic API key in Settings first.");
    const body = { model, max_tokens, system, messages: [{ role: "user", content }] };
    if (tool) { body.tools = [tool]; body.tool_choice = { type: "tool", name: tool.name }; }
    let r;
    try {
      r = await fetch(API, {
        method: "POST", signal,
        headers: {
          "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new Error("Couldn't reach the Anthropic API. Check your connection.");
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = data?.error?.message || r.statusText;
      if (r.status === 401) throw new Error("The API key was rejected. Check it in Settings.");
      if (r.status === 413 || /too long|too large|prompt is too long/i.test(msg)) throw new Error("Too much material for one request. Untick some files (start with slides) and try again.");
      if (r.status === 429) throw new Error("Rate limited by the API. Wait a minute and retry.");
      if (r.status === 529 || r.status === 503) throw new Error("The API is overloaded right now. Retry in a minute.");
      throw new Error(`API error ${r.status}: ${msg}`);
    }
    if (data.stop_reason === "max_tokens") throw new Error("The response was cut off. Ask for fewer problems at a time.");
    if (tool) {
      const use = (data.content || []).find(b => b.type === "tool_use");
      if (!use) throw new Error("Claude didn't return structured output. Try again.");
      return use.input;
    }
    return (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
  }

  const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.onerror = rej; fr.readAsDataURL(blob); });

  // Course files → content blocks. PDFs and images go as-is so Claude sees the figures.
  async function fileBlocks(files) {
    const blocks = [];
    for (const f of files) {
      const label = `${f.path} — ${Ingest.ROLE_LABELS[f.role] || f.role}`;
      if (f.kind === "pdf") blocks.push({ type: "document", title: f.path, context: label, source: { type: "base64", media_type: "application/pdf", data: await b64(f.blob) } });
      else if (f.kind === "image") { blocks.push({ type: "text", text: `Image file: ${label}` }); blocks.push({ type: "image", source: { type: "base64", media_type: f.mime, data: await b64(f.blob) } }); }
      else if (f.text) blocks.push({ type: "text", text: `<file path="${f.path}" role="${f.role}">\n${f.text}\n</file>` });
    }
    if (blocks.length) blocks[blocks.length - 1].cache_control = { type: "ephemeral" };
    return blocks;
  }

  const factsText = c => {
    const s = c.setup || {};
    return [
      `Course: ${c.name}`, s.exam && `Exam: ${s.exam}`, s.date && `Exam date: ${s.date}`, `Today: ${new Date().toISOString().slice(0, 10)}`,
      s.hours && `Hours available per day: ${s.hours}`, s.level && `Starting level: ${s.level}`, s.format && `Format: ${s.format}`,
      s.aids && `Allowed aids: ${s.aids}`, s.notes && `Notes from the student: ${s.notes}`,
    ].filter(Boolean).join("\n");
  };

  // ---------- tasks ----------
  async function readCourse(course, files, signal) {
    const content = [
      ...(await fileBlocks(files)),
      { type: "text", text: `${factsText(course)}

Phase 0. Read every file completely, including figures and handwritten work.
1. Fill the exam facts from the files; leave a field empty rather than guess.
2. Build the topic map with an estimated exam weight for each topic from slide time, worked examples, homework, study-guide emphasis and past exams. Weights are inferences; say what each rests on.
3. Recompute posted solutions where you can and list any that are wrong.
4. Transcribe the exam's formula sheet if one is provided (reference), and list what is NOT on it that the student must memorize.
5. Day-by-day plan up to the exam date: highest-weight topics first so they get the most spacing; every topic revisited on at least two later days; mixed sets from the midpoint on; the last study day is a timed practice exam plus error-log review, nothing new. About 6–7 focused hours/day at most. If coverage doesn't fit, say what to cut.
6. List the traps you saw in the files, and what materials are missing.` },
    ];
    return call({ system: METHOD, content, tool: TOOLS.plan, max_tokens: 12000, signal });
  }

  const MODES = {
    learn: "NEW TOPIC: one fully worked example, then a faded version of the same type (key results blanked as ____), then 2 solo problems that change which quantity is unknown, then 1 concept question (self-explanation). Add a pick or diagram problem if the exam uses that format.",
    mixed: "MIXED SET: 6–8 problems at exam difficulty, interleaved across the chosen topics so the student has to pick the method. Mostly solo, plus 1–2 concept or pick.",
    exam: "TIMED PRACTICE EXAM: match the real exam's format, point split and length as closely as the files allow. Set 'timed' to the real exam length in minutes and give every problem points.",
  };

  async function makeSet(course, files, { topics, mode, extra }, signal) {
    const plan = course.plan || {};
    const topicText = (plan.topics || []).filter(t => topics.includes(t.id)).map(t => `- ${t.id}: ${t.name} (${t.weight}% est.) ${t.summary || ""}`).join("\n");
    const content = [
      ...(await fileBlocks(files)),
      { type: "text", text: `${factsText(course)}
${plan.reference?.length ? `\nExam formula sheet:\n${plan.reference.map(g => `${g.title}: ${g.lines.join(" | ")}`).join("\n")}` : ""}
${plan.traps?.length ? `\nKnown traps: ${plan.traps.join("; ")}` : ""}

Write a problem set for:
${topicText || "(all topics)"}

${MODES[mode] || MODES.learn}
${extra ? `Student's request: ${extra}` : ""}

${FIGURES}

Every problem: ids unique in the set ("p1", "p2"...), a figure unless truly impossible, a one-nudge hint that gives no result, a full solution with units at every step. Numeric answers go in answers[] with a relative tol (0.01–0.02 typical). Worked problems have steps and no answers. Concept problems have a model answer.` },
    ];
    const set = await call({ system: METHOD, content, tool: TOOLS.set, max_tokens: 24000, signal });
    return normalizeSet(set);
  }

  async function checkSet(set, signal) {
    const content = [{ type: "text", text: `Independently recompute every numeric answer in this problem set from its prompt and figure. Do not trust the given solution. Report only answers whose value is wrong by more than its tolerance.\n\n${JSON.stringify(set.problems.map(p => ({ id: p.id, prompt: p.prompt, figure: p.figure, answers: p.answers })))}` }];
    return call({ system: "You are a meticulous engineering grader checking an answer key.", content, tool: TOOLS.check, max_tokens: 6000, signal });
  }

  async function grade(problem, work, padPng, signal) {
    const last = work.attempts?.[work.attempts.length - 1] || {};
    const content = [
      { type: "text", text: `Problem (${problem.kind}): ${problem.title}\n${problem.prompt.join("\n")}\n\nAnswer key: ${JSON.stringify(problem.answers || problem.correct || problem.model || "")}\nReference solution:\n${(problem.solution || []).join("\n")}\n\nStudent's typed answers: ${JSON.stringify(last.answers || last.choice || last.text || last.placed || {})}\nAttempts: ${work.attempts?.length || 0}; revealed solution: ${!!work.attempts?.some(a => a.revealed)}; help requests: ${work.help?.length || 0}${last.late ? "; submitted after time ran out" : ""}.` },
    ];
    if (padPng) { content.push({ type: "text", text: "The student's handwritten work:" }); content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: padPng.split(",")[1] } }); }
    content.push({ type: "text", text: `Grade the WORK, not just the number. A right number from wrong work isn't right; a wrong number from right work gets partial credit with the slip named. An equation written wrong counts even if the numbers were plugged in right. Missing units lose points. If the same digits appear with a moving decimal across attempts, call it answer-hunting. Tag the error type. cleared = true only for an unassisted correct solve.` });
    return call({ system: METHOD, content, tool: TOOLS.grade, max_tokens: 1500, signal });
  }

  async function nudge(problem, padPng, note, history, signal) {
    const content = [{ type: "text", text: `Problem: ${problem.title}\n${problem.prompt.join("\n")}\nReference solution (NEVER reveal any of it):\n${(problem.solution || []).join("\n")}\n\nEarlier nudges: ${history.map(h => h.ta).join(" | ") || "none"}\nStudent says: ${note || "(nothing typed)"}` }];
    if (padPng) { content.push({ type: "text", text: "Their pad. Orange marks are circled spots they're stuck on:" }); content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: padPng.split(",")[1] } }); }
    content.push({ type: "text", text: "Give ONE nudge, two sentences at most: point at the line or idea to look at next, as a question if you can. Never give a numeric result, the formula's filled-in form, or the next line of the solution." });
    return call({ system: METHOD, content, max_tokens: 300, signal });
  }

  // Fill defaults so a hand-written or generated set always renders.
  function normalizeSet(s) {
    s.problems = (s.problems || []).map((p, i) => ({
      ...p,
      id: p.id || `p${i + 1}`,
      kind: p.kind || "solo",
      prompt: Array.isArray(p.prompt) ? p.prompt : [String(p.prompt || "")],
      solution: Array.isArray(p.solution) ? p.solution : p.solution ? [String(p.solution)] : [],
      answers: (p.answers || []).map(a => ({ tol: 0.01, unit: "", ...a })),
    }));
    return s;
  }

  window.Claude = { MODELS, readCourse, makeSet, checkSet, grade, nudge, normalizeSet, call };
})();
