/*
 * Claude API layer. The browser calls the Anthropic API directly with the user's own key
 * (stored only in this browser). Every structured result comes back through a forced tool
 * call, so the page always gets JSON in the shape it renders.
 */
(function () {
  const API = "https://api.anthropic.com/v1/messages";
  const MODELS = [
    { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6 (balanced, default)" },
    { id: "claude-opus-5-6", label: "Claude Opus 5.6 (strongest, costs more)" },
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
- Measure first: teach from where the student's answers break down, not from where the syllabus starts. A confident wrong answer is the most important gap there is.
- A same-day pass is provisional. A topic is done, and a miss is cleared, only by clean solves of fresh problems on later days.
- Solo problems change WHICH quantity is unknown, not just the numbers.
- Calculation solutions show three habits: line 1 converts units to one consistent system; before using a formula, check it applies; last line is a sanity check of magnitude. Non-math subjects: define the terms, answer the question actually asked, one-line check that the answer has a "because".
- Diagram rule: every problem gets a figure unless it truly can't use one. When the exam would make the student read a value off a figure, show the figure and do NOT state that value in the text.`;

  const FIGURES = `FIGURES. Match the detail of the course's own figures: if the slides show a phase diagram with every field labeled, a full circuit schematic, or a free-body diagram with supports and dimensions, the problem's figure must be just as complete. A problem's "figure" is ONE of:

A) COURSE FIGURE (preferred whenever the exam uses the course's figure types): reuse a figure from the provided files and overlay on it.
   {"src":{"file":"<exact path of a provided file>","page":<1-based PDF page>,"crop":[x0,y0,x1,y1]},"items":[overlays],"alt":"..."}
   crop is fractions of the page (0–1, from the top-left); pad it a little so no axis label or legend is cut off.
   Overlay items use PERCENT of the crop (x,y from 0 to 100, w/h too). Useful overlays:
     {"t":"cover","x","y","w","h","v":"?"}: white box that hides a printed value the student must read or compute (border:true to outline it)
     {"t":"circle","x","y","r":1.2,"c":"red","dot":true}, {"t":"text","x","y","v","c":"red","b":true,"bg":true}, {"t":"line"...}, {"t":"arrow"...}, {"t":"highlight","x","y","w","h"}
   Never reuse a figure that shows the answer unless the answer is covered.

B) PLOT: {"gen":"plot", x:[min,max], y:[min,max], xlog?, ylog?, xlabel, ylabel, xticks?, yticks?, xticklabels?:{value:"text"}, w?, h?, frame?,
   series:[{pts:[[x,y]...]} | {fn:"expr in x", from?, to?}, + c?, dash?, label?, at?:[x,y], smooth?, markers?],
   shapes:[{pts:[[x,y]...], fill?, label?, at?:[x,y], closed?, smooth?, dash?, c?}]  ← labeled filled areas: phase fields, regions of a TTT/CCT diagram, stability zones
   points:[{x,y,label?,c?}], hlines/vlines:[{y|x,label?,dash?}], regions:[{x:[a,b],label?}], arrows:[{from:[x,y],to:[x,y],label?}], labels:[{x,y,v}]}
   All in DATA coordinates. fn may use only x, numbers, + - * / % ( ) and Math names (sin, exp, log10, sqrt, pow, PI…). Use pts read from course figures for real data.

C) DRAWING: {"w":W,"h":H,"alt":"...","items":[...]} on a W×H canvas (y down; W ≤ 640). Items:
   line, arrow{both?}, poly{pts,closed?,fill?,smooth?}, rect{fill?: color | "hatch"}, circle{dot?}, ellipse, arc{x,y,r,a1,a2,arrow?}, text{v,s?,a?,b?,i?,rot?,bg?},
   dim{x1,y1,x2,y2,v,side?}, wires{pts,nodes?:[vertex indexes]}, and PARTS:
   {"t":"part","kind":K,"x1","y1","x2","y2","label?","value?","lside?":1|-1} two-terminal, K = wire, resistor, capacitor, polcap, inductor, diode, led, vsource (+ at x2 end), acsource, isource (arrow toward x2), depv, depi, battery, switch, fuse, lamp, spring, damper, rod
   {"t":"part","kind":K,"x","y",...} single-point, K = ground, node, terminal, opamp (centered; − input at (x−30,y−12), + at (x−30,y+12), output (x+30,y); flip?), pin, roller, fixed{side:"left|right|top|bottom",len?}, force{angle:deg the force points (0 right, 90 down),len?,label?,from?:"tail"}, moment{dir:"cw|ccw",r?,label?}, axes, angle{a1,a2,r?,label?}
   {"t":"part","kind":"dload","x1","y1","x2","y2","h1","h2","label"}: distributed load drawn above the member, arrows pointing at it (triangular if h1≠h2)
   Build circuits from parts between grid points (snap to multiples of 20) and wires; put a node dot at every junction of 3+ wires.

D) RAW SVG: {"svg":"<svg viewBox='0 0 W H' ...>...</svg>","alt":"..."}. Only for what A–C can't express (3D sketches, microstructures, crystal cells). No scripts, images or external links: they are stripped.

Always: unknowns labeled "= ?" in red; labels inside the canvas and ≥14 px apart; plain Unicode math (σ, τ, ², √, −, °), no combining characters.
For a "diagram" problem, give targets [{key,label,x,y,r}] in the figure's own coordinates: percent for A, pixels for C, and for B convert data to pixels (plot area x from 64 to W−24, y from 30 at the top to H−48 at the bottom; default W=560, H=320).`;

  const WRITING = `WRITING. The student reads this tired. Make it scannable, never a block of text.
- Steps and solutions: one idea per step. At most 12 words saying what you're doing, then a line break (\\n), then the equation alone on its own line. Example step: "Find the stress from load and area.\\nσ = P/A = 50×10³ N / 314 mm² = 159 MPa".
- Never bury an equation in a sentence, and never put two ideas in one step. No filler ("now we can see that").
- The page typesets plain math: / becomes a stacked fraction, so put parentheses around any numerator or denominator with more than one term: (P·L)/(A·E). Use ^ and _ for scripts (x^2, σ_max, e^(−t/3)), √(…) for roots, · for multiplication, ____ for blanks. No LaTeX, no backslashes, no markdown.
- Last step starts with "Check:" and is one short sentence.
- Prompts: one or two short sentences of setup, then "Given: a = …; b = …" as its own entry, then "Find: …" as its own entry.
- Concept answers: two or three short sentences.`;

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
      probe: { type: "boolean", description: "true for the short prerequisite questions that open a new-topic set" },
      retests: { type: "array", items: { type: "string" }, description: "warm-up only: refs (M1, M2...) of the misses this problem retests" },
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
          fromDebrief: { type: "array", items: { type: "string" }, description: "what this plan does differently because of an earlier exam's debrief; empty if there is none" },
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
    figfix: {
      name: "save_figure_fixes",
      description: "Replace the figures that need fixing. Leave out figures that are fine.",
      input_schema: {
        type: "object", required: ["fixes"],
        properties: { fixes: { type: "array", items: { type: "object", required: ["id", "figure"], properties: {
          id: { type: "string" }, problem: { type: "string", description: "what was wrong" },
          figure: { type: "object", additionalProperties: true }, targets: { type: "array", items: { type: "object" } },
        } } } },
      },
    },
    debrief: {
      name: "save_debrief",
      description: "Save what to change for the next exam run.",
      input_schema: {
        type: "object", required: ["changes"],
        properties: {
          changes: { type: "array", maxItems: 3, items: { type: "object", required: ["change", "because"], properties: { change: { type: "string" }, because: { type: "string", description: "the specific thing that happened" } } } },
          calibration: { type: "string", description: "one or two sentences: where confidence and results disagreed; empty if there is no grade yet" },
        },
      },
    },
    grade: {
      name: "save_grade",
      description: "Save the grade for one attempt.",
      input_schema: {
        type: "object", required: ["score", "feedback"],
        properties: {
          score: { type: "number", description: "0 to 1, partial credit for correct setup with a named slip" },
          feedback: { type: "string", description: "blunt, specific, under 120 words; name the exact line that went wrong" },
          errType: { type: "string", enum: ["concept", "setup", "algebra", "units", "misread", "recall", "application", "incomplete", "none"] },
        },
      },
    },
  };

  // ---------- transport ----------
  // Two ways to reach Claude:
  //   "claude": inside Claude (artifact), via the page's built-in access. No key; usage
  //             comes from the viewer's own Claude plan. Text + a few images per call.
  //   "api":    anywhere else, with the viewer's own Anthropic API key.
  const THINKING_ROOM = 16000;
  const IN_CLAUDE = !!window.claude;
  let samplerP = null;
  const sampler = () => (samplerP ||= IN_CLAUDE ? window.claude.use("sample").catch(() => null) : Promise.resolve(null));
  let limitsP = null;
  const limits = async () => (limitsP ||= (async () => { const s = await sampler(); return s ? s.limits().catch(() => ({ maxPromptBytes: 262144 })) : null; })());

  async function mode() {
    if (IN_CLAUDE) return (await sampler()) ? "claude" : "none";
    return (await DB.setting("apiKey")) ? "api" : "none";
  }

  async function settings() {
    const saved = (await DB.setting("model")) || "";
    // a model saved from an older version of this list moves to the current one in its line
    const line = saved.split("-")[1];
    const model = MODELS.find(m => m.id === saved) || MODELS.find(m => line && m.id.split("-")[1] === line) || MODELS[0];
    return { key: await DB.setting("apiKey"), model: model.id };
  }

  async function call(req) {
    const m = await mode();
    if (m === "claude") return callSample(req);
    if (m === "api") return callApi(req);
    throw new Error(IN_CLAUDE ? "Claude isn't available on this page right now. Reload, and allow the page to use Claude when asked."
      : "Add your Anthropic API key in Settings, or open the version that runs inside Claude (no key needed).");
  }

  async function callApi({ system, content, tool, max_tokens = 8000, signal }) {
    const { key, model } = await settings();
    content = content.map(b => (b.type === "document" || b.type === "image") && b.source?.blob ? null : b).filter(Boolean);
    // Current models always think first and reject forced tool calls, so: ask for the tool in
    // the prompt, leave room for thinking (it counts toward max_tokens), and stream, because
    // a long set can outlast the browser's wait for a first byte.
    if (tool) content = [...content, { type: "text", text: `Return the result by calling the ${tool.name} tool exactly once. Don't answer in plain text.` }];
    const body = { model, max_tokens: max_tokens + THINKING_ROOM, system, stream: true, messages: [{ role: "user", content }] };
    if (tool) { body.tools = [tool]; body.tool_choice = { type: "auto" }; }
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
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      const msg = data?.error?.message || r.statusText;
      if (r.status === 401) throw new Error("The API key was rejected. Check it in Settings.");
      if (r.status === 413 || /too long|too large|prompt is too long/i.test(msg)) throw new Error("Too much material for one request. Untick some files (start with slides) and try again.");
      if (r.status === 429) throw new Error("Rate limited by the API. Wait a minute and retry.");
      if (r.status === 529 || r.status === 503) throw new Error("The API is overloaded right now. Retry in a minute.");
      throw new Error(`API error ${r.status}: ${msg}`);
    }
    const { blocks, stop } = await readStream(r);
    if (stop === "max_tokens") throw new Error("The response was cut off. Ask for fewer problems at a time.");
    if (stop === "refusal") throw new Error(SAMPLE_ERRORS.refused);
    const text = blocks.filter(b => b.type === "text").map(b => b.text).join("\n").trim();
    if (!tool) { if (!text) throw new Error(SAMPLE_ERRORS.empty_completion); return text; }
    const use = blocks.find(b => b.type === "tool_use" && b.name === tool.name);
    const raw = use ? use.json : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1); // JSON written as text still counts
    try { return JSON.parse(raw); } catch (e) { throw new Error(SAMPLE_ERRORS.invalid_json); }
  }

  // Server-sent events → content blocks. Thinking blocks are skipped.
  async function readStream(r) {
    const blocks = [], reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "", stop = null;
    const onEvent = ev => {
      if (ev.type === "content_block_start") blocks[ev.index] = { type: ev.content_block.type, name: ev.content_block.name, text: ev.content_block.text || "", json: "" };
      else if (ev.type === "content_block_delta") {
        if (ev.delta.type === "text_delta") blocks[ev.index].text += ev.delta.text;
        else if (ev.delta.type === "input_json_delta") blocks[ev.index].json += ev.delta.partial_json;
      } else if (ev.type === "message_delta") stop = ev.delta.stop_reason || stop;
      else if (ev.type === "error") throw new Error(`The API stopped partway: ${ev.error?.message || "unknown error"}. Try again.`);
    };
    for (;;) {
      const { done, value } = await reader.read();
      buf += done ? dec.decode() + "\n" : dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop();
      for (const ln of lines) if (ln.startsWith("data:")) onEvent(JSON.parse(ln.slice(5)));
      if (done) break;
    }
    if (!stop) throw new Error("The connection dropped before Claude finished. Try again.");
    return { blocks: blocks.filter(Boolean), stop };
  }

  const SAMPLE_ERRORS = {
    not_granted: "This page wasn't allowed to use Claude. Reload the page and choose Allow when Claude asks.",
    sampling_disabled: "Claude isn't available for your account here.",
    rate_limited: "You've hit your Claude usage limit for now (or sent too many requests at once). Try again later.",
    session_expired: "Sign in to Claude again, then retry.",
    prompt_too_large: "Too much material for one request. In Materials, untick some files (start with slides) and retry.",
    image_rejected: "One of the images couldn't be sent. Retry with fewer figure files.",
    refused: "Claude declined this request. Try different files or wording.",
    empty_completion: "Claude returned nothing. Ask for less at a time.",
    invalid_json: "Claude's answer came back malformed. Try again; if it keeps happening, ask for fewer problems.",
  };

  // Claude's page access takes one text prompt and up to N images. Images are tagged
  // [Image k] in the text so Claude knows which file and page each one is.
  async function callSample({ system, content, tool, signal, tier }) {
    const sample = await sampler();
    const lim = (await limits()) || { maxPromptBytes: 262144 };
    const maxImg = lim.images?.maxCount || 0;
    let text = system ? system + "\n\n" : "", images = [], dropped = 0;
    for (const b of content) {
      if (b.type === "text") text += b.text + "\n\n";
      else if (b.type === "image") {
        if (images.length >= maxImg) { dropped++; continue; }
        const blob = b.source.blob || DB.blobFrom(`data:${b.source.media_type};base64,${b.source.data}`);
        images.push(blob);
        text += `[Image ${images.length}${b.caption ? `: ${b.caption}` : ""}]\n\n`;
      }
    }
    if (dropped) text += `(${dropped} more image${dropped > 1 ? "s were" : " was"} left out to fit the limit.)\n\n`;
    if (tool) text += `OUTPUT: Reply with ONLY one JSON object, no prose and no code fence, matching this JSON Schema (it is the "${tool.name}" result: ${tool.description}):\n${JSON.stringify(tool.input_schema)}`;
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > (lim.maxPromptBytes || 262144)) throw new Error(SAMPLE_ERRORS.prompt_too_large);
    const opts = { signal, modelTier: tier || "default", cache: false };
    if (images.length) opts.images = images;
    try {
      if (tool) {
        const v = await sample.json(text, opts);
        if (!v || typeof v !== "object") throw { code: "invalid_json" };
        return v;
      }
      return (await sample(text, opts)).text.trim();
    } catch (e) {
      if (e?.code === "cancelled") { const err = new Error("cancelled"); err.name = "AbortError"; throw err; }
      if (e instanceof Error) throw e;
      throw new Error(SAMPLE_ERRORS[e?.code] || "Claude had a problem answering. Try again in a moment.");
    }
  }

  const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  const pageBlob = async (f, page) => {
    const img = await Figures.cropImage({ file: f.path, page, crop: [0, 0, 1, 1] });
    return DB.blobFrom(img.url);
  };

  // Course files → content blocks.
  // API: PDFs and images go whole, so Claude sees every figure.
  // Claude page access: extracted text for everything, plus page images for the formula sheet,
  // image files, and figure-heavy pages, up to the image limit (figPages are pages with little text).
  async function fileBlocks(files, { figureFocus } = {}) {
    const m = await mode();
    const blocks = [];
    if (m === "api") {
      for (const f of files) {
        const label = `${f.path} — ${Ingest.ROLE_LABELS[f.role] || f.role}`;
        if (f.kind === "pdf") blocks.push({ type: "document", title: f.path, context: label, source: { type: "base64", media_type: "application/pdf", data: await b64(f.blob) } });
        else if (f.kind === "image") { blocks.push({ type: "text", text: `Image file: ${label}` }); blocks.push({ type: "image", source: { type: "base64", media_type: f.mime, data: await b64(f.blob) } }); }
        else if (f.text) blocks.push({ type: "text", text: `<file path="${f.path}" role="${f.role}">\n${f.text}\n</file>` });
      }
      if (blocks.length) blocks[blocks.length - 1].cache_control = { type: "ephemeral" };
      return blocks;
    }
    const lim = (await limits()) || {};
    let room = Math.max(0, (lim.images?.maxCount || 0) - (figureFocus ? 1 : 0));
    for (const f of files) if (f.text && f.kind !== "image") blocks.push({ type: "text", text: `<file path="${f.path}" role="${f.role}"${f.pages ? ` pages="${f.pages}"` : ""}>\n${f.text}\n</file>` });
    // which pages to show as pictures, most useful first
    const want = [];
    for (const f of files.filter(f => f.role === "formula")) {
      if (f.kind === "image") want.push({ f });
      else if (f.kind === "pdf") for (let p = 1; p <= Math.min(f.pages || 1, 3); p++) want.push({ f, page: p });
    }
    for (const f of files.filter(f => f.kind === "image" && f.role !== "formula")) want.push({ f });
    const figs = files.filter(f => f.kind === "pdf").flatMap(f => (f.figPages || []).map(page => ({ f, page })));
    const per = Math.max(1, Math.ceil(figs.length / Math.max(1, room)));
    figs.forEach((x, i) => { if (i % per === 0) want.push(x); }); // spread across the material
    if (want.length) blocks.push({ type: "text", text: "Page images from the course files follow. Each is labeled with its file and page; use those for course-figure crops." });
    for (const w of want) {
      if (room <= 0) break;
      try {
        const blob = w.page ? await pageBlob(w.f, w.page) : w.f.blob;
        blocks.push({ type: "image", caption: `${w.f.path}${w.page ? `, page ${w.page}` : ""}`, source: { blob } });
        room--;
      } catch (e) { /* skip pages that won't render */ }
    }
    return blocks;
  }

  const factsText = c => {
    const s = c.setup || {};
    return [
      `Course: ${c.name}`, s.exam && `Exam: ${s.exam}`, s.date && `Exam date: ${s.date}`, `Today: ${new Date().toLocaleDateString('en-CA')}`,
      s.hours && `Hours available per day: ${s.hours}`, s.level && `Starting level: ${s.level}`, s.format && `Format: ${s.format}`,
      s.aids && `Allowed aids: ${s.aids}`, s.notes && `Notes from the student: ${s.notes}`,
    ].filter(Boolean).join("\n");
  };

  // ---------- tasks ----------
  async function readCourse(course, files, signal, debriefs = []) {
    const content = [
      ...(await fileBlocks(files)),
      { type: "text", text: `${factsText(course)}

Phase 0. Read every file completely, including figures and handwritten work.
1. Fill the exam facts from the files; leave a field empty rather than guess.
2. Build the topic map with an estimated exam weight for each topic from slide time, worked examples, homework, study-guide emphasis and past exams. Weights are inferences; say what each rests on.
3. Recompute posted solutions where you can and list any that are wrong.
4. Transcribe the exam's formula sheet if one is provided (reference), and list what is NOT on it that the student must memorize.
5. Day-by-day plan up to the exam date: highest-weight topics first so they get the most spacing; every topic revisited on at least two later days; mixed sets from the midpoint on; a short timed set (20–30 min) around the midpoint; the full timed practice exam two days before the exam; the last study day repairs what it exposed plus error-log review, nothing new. In a run of three days or less, skip the midpoint set and put the full timed exam early on the last study day. Every day after the first opens with a cold warm-up (10–15 min). About 6–7 focused hours/day at most. If coverage doesn't fit, say what to cut.
6. List the traps you saw in the files, and what materials are missing.${debriefs.length ? `
7. Debriefs from this student's earlier exams are below. Change this plan because of them and say how in fromDebrief.
${debriefs.map(d => `- ${d.name}: ${d.changes.map(x => `${x.change} (because ${x.because})`).join("; ")}${d.calibration ? ` Calibration: ${d.calibration}` : ""}`).join("\n")}` : ""}` },
    ];
    return call({ system: METHOD, content, tool: TOOLS.plan, max_tokens: 12000, signal });
  }

  const MODES = {
    learn: "NEW TOPIC: first 2–3 short probe questions on this topic's prerequisites (probe: true, kind pick, solo or concept, answerable in under a minute each), then one fully worked example, then a faded version of the same type (key results blanked as ____), then 2 solo problems that change which quantity is unknown, then 1 concept question (self-explanation). Add a pick or diagram problem if the exam uses that format.",
    mixed: "MIXED SET: 6–8 problems at exam difficulty, interleaved across the chosen topics so the student has to pick the method. Mostly solo, plus 1–2 concept or pick.",
    timed: "SHORT TIMED SET: 3–4 problems at exam difficulty across the chosen topics. Set 'timed' to 20–30 and give every problem points.",
    warmup: "COLD WARM-UP: 5–8 short problems, 10–15 minutes in total, no worked or faded problems. Provisional topics first (one fresh solo each, with its topic id), then the misses listed below. For each miss, write a FRESH problem that needs the same idea or skill that failed, with different numbers and a different unknown, never the same problem again, and put that miss's ref in retests.",
    exam: "TIMED PRACTICE EXAM: match the real exam's format, point split and length as closely as the files allow. Set 'timed' to the real exam length in minutes and give every problem points.",
  };

  async function makeSet(course, files, { topics, mode, extra, misses = [] }, signal) {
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
${misses.length ? `Misses to retest:\n${misses.map((e, i) => `M${i + 1} [topic ${e.p.topic || "?"}${e.w.errType ? `, ${e.w.errType} error` : ""}${e.confident ? ", was confident" : ""}] ${e.p.title}: ${e.p.prompt.join(" ").slice(0, 500)}${e.w.feedback ? ` | grader said: ${e.w.feedback.slice(0, 250)}` : ""}`).join("\n")}` : ""}
${extra ? `Student's request: ${extra}` : ""}

${WRITING}

${FIGURES}

Before writing, look at how the provided files draw this topic's figures, and match that level of detail. Every problem: ids unique in the set ("p1", "p2"...), a figure unless truly impossible, topic set to the plan's topic id, a one-nudge hint that gives no result, a full solution with units at every step. Numeric answers go in answers[] with a relative tol (0.01–0.02 typical). Worked problems have steps and no answers. Concept problems have a model answer.` },
    ];
    const set = await call({ system: METHOD, content, tool: TOOLS.set, max_tokens: 24000, signal });
    // refs → real keys; a ref we didn't hand out is dropped
    for (const p of set.problems || []) {
      const keys = (Array.isArray(p.retests) ? p.retests : []).map(x => misses[+String(x).replace(/\D/g, "") - 1]?.key).filter(Boolean);
      if (keys.length) p.retests = [...new Set(keys)]; else delete p.retests;
    }
    return normalizeSet(set);
  }

  async function debrief(course, d, signal) {
    const name = id => (course.plan?.topics || []).find(t => t.id === id)?.name || id;
    const rows = o => Object.entries(o || {}).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `${name(k)}: ${v}`).join("; ") || "none given";
    return call({ system: METHOD, tool: TOOLS.debrief, max_tokens: 2000, signal, content: [{ type: "text", text: `Exam debrief for ${course.name}${course.setup?.exam ? `, ${course.setup.exam}` : ""}.
Night-before confidence (1–5): ${rows(d.ratings)}
Predicted score: ${d.predicted || "none"}. Actual score: ${d.score || "not back yet"}.
Points lost by topic: ${rows(d.lost)}
What showed up that wasn't practiced: ${d.answers?.[0] || "-"}
Where they got stuck, ran out of time or guessed: ${d.answers?.[1] || "-"}
What they spent time on that never appeared: ${d.answers?.[2] || "-"}

Give at most three changes for the next run, each tied to something that actually happened above. Confident topics that lost points matter most. Fewer is fine; don't invent.` }] });
  }

  // Every figure rendered to PNG goes back to Claude, which fixes what doesn't read right.
  async function reviewFigures(set, shots, signal) {
    const content = [{ type: "text", text: `These are the rendered figures of a practice problem set, each with its problem and its JSON spec. Check each one like an exam author proofing the page:
- Is anything clipped, overlapping, unreadable, or missing (a label, an axis, a component, a unit)?
- Does the figure actually match the prompt (same values, same geometry)? Does it give away a value the student should find?
- For course-figure crops: does the crop contain the whole figure, and do overlays and covers land on the right spots?
- Is it as detailed as an exam figure in this subject would be?
Return replacement figure specs only for the ones that need fixing, in the same formats.

${FIGURES}` }];
    for (const s of shots) {
      content.push({ type: "text", text: `Problem ${s.id} (${s.kind}): ${s.title}\n${s.prompt.join(" ")}\nSpec: ${JSON.stringify(s.figure)}${s.targets ? `\nTargets: ${JSON.stringify(s.targets)}` : ""}` });
      if (s.png) content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: s.png.split(",")[1] } });
      else content.push({ type: "text", text: `(render failed: ${s.error})` });
    }
    return call({ system: METHOD, content, tool: TOOLS.figfix, max_tokens: 16000, signal });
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
    content.push({ type: "text", text: `Grade the WORK, not just the number. A right number from wrong work isn't right; a wrong number from right work gets partial credit with the slip named. An equation written wrong counts even if the numbers were plugged in right. Missing units lose points. If the same digits appear with a moving decimal across attempts, call it answer-hunting. Tag the error type.` });
    return call({ system: METHOD, content, tool: TOOLS.grade, max_tokens: 1500, signal });
  }

  async function nudge(problem, padPng, note, history, signal) {
    const content = [{ type: "text", text: `Problem: ${problem.title}\n${problem.prompt.join("\n")}\nReference solution (NEVER reveal any of it):\n${(problem.solution || []).join("\n")}\n\nEarlier nudges: ${history.map(h => h.ta).join(" | ") || "none"}\nStudent says: ${note || "(nothing typed)"}` }];
    if (padPng) { content.push({ type: "text", text: "Their pad. Orange marks are circled spots they're stuck on:" }); content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: padPng.split(",")[1] } }); }
    content.push({ type: "text", text: "Give ONE nudge, two sentences at most: point at the line or idea to look at next, as a question if you can. Never give a numeric result, the formula's filled-in form, or the next line of the solution." });
    return call({ system: METHOD, content, max_tokens: 300, signal, tier: "default" });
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

  window.Claude = { MODELS, IN_CLAUDE, mode, limits, readCourse, makeSet, reviewFigures, checkSet, debrief, grade, nudge, normalizeSet, call };
})();
