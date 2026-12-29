/*
 * App shell: course library → course (Plan · Practice · Materials), settings, backups.
 * Routes live in the URL hash as plain names (Claude's viewer only passes those):
 *   (none) library · #new · #c-<courseId>-<tab>
 */
(function () {
  const $ = s => document.querySelector(s);
  const app = $("#app");
  // Material budget per request: tokens with an API key; characters of text inside Claude
  // (its page access caps a request at 256 KB, and the instructions need some of that).
  // The same app published as a Claude artifact: runs on the viewer's own Claude plan, no key.
  const CLAUDE_URL = "https://claude.ai/artifact/Tm9g4A5XquqyRsheiMbgnJ";
  const UNIT = Claude.IN_CLAUDE ? "chars" : "tokens";
  const DEFAULT_BUDGET = Claude.IN_CLAUDE ? 170000 : 150000;
  const budgetNow = async () => (Claude.IN_CLAUDE ? DEFAULT_BUDGET : (await DB.setting("budget")) || DEFAULT_BUDGET);
  const go = hash => { if (location.hash === hash || (!hash && !location.hash)) route(); else location.hash = hash; };
  const pending = { read: null }; // a course to read right after it's created
  let sheet = null;

  // ---------- feedback ----------
  function toast(msg, ms = 5000) {
    const t = h("div", { class: "toast", role: "status" }, msg);
    $("#toasts").append(t);
    setTimeout(() => t.remove(), ms);
  }
  // confirm() and <a download> don't work inside Claude's viewer, so both are done in-page.
  function ask(msg, yes = "Yes", danger) {
    return new Promise(res => {
      const dlg = h("dialog", { class: "dlg" }, h("form", { method: "dialog", class: "stack" }, h("p", {}, msg),
        h("div", { class: "row" }, h("button", { class: danger ? "go dangerbg" : "go", value: "yes" }, yes), h("button", { class: "ghost", value: "no" }, "Cancel"))));
      document.body.append(dlg); dlg.showModal();
      dlg.addEventListener("close", () => { res(dlg.returnValue === "yes"); dlg.remove(); });
    });
  }
  async function saveFile(filename, text) {
    if (Claude.IN_CLAUDE) {
      const dl = await window.claude.use("downloads").catch(() => null);
      if (!dl) { toast("Saving files isn't available in this view. Open the page itself (not a shared preview) to export."); return false; }
      try { await dl.save({ filename, data: text }); return true; } catch (e) { toast("The file wasn't saved."); return false; }
    }
    const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: filename });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    return true;
  }

  async function busy(msg, fn) {
    const ctrl = new AbortController();
    const started = Date.now();
    const el = h("div", { class: "overlay", role: "alertdialog", "aria-live": "polite" },
      h("div", { class: "card busy" }, h("div", { class: "spinner", "aria-hidden": "true" }), h("p", { class: "busymsg" }, msg), h("p", { class: "hint elapsed" }, "0 s"),
        h("button", { class: "ghost", onclick: () => ctrl.abort() }, "Cancel")));
    document.body.append(el);
    const tick = setInterval(() => (el.querySelector(".elapsed").textContent = `${Math.round((Date.now() - started) / 1000)} s · big courses can take a couple of minutes`), 1000);
    const say = m => (el.querySelector(".busymsg").textContent = m);
    try { return await fn(ctrl.signal, say); }
    catch (e) { if (e.name !== "AbortError") toast(e.message, 9000); return undefined; }
    finally { clearInterval(tick); el.remove(); }
  }
  const ctx = { toast, busy, ask, saveFile, files: [] };

  // ---------- settings ----------
  async function openSettings(reason) {
    const key = (await DB.setting("apiKey")) || "";
    const model = (await DB.setting("model")) || Claude.MODELS[0].id;
    const budget = (await DB.setting("budget")) || DEFAULT_BUDGET;
    const keyIn = h("input", { type: "password", value: key, placeholder: "sk-ant-…", autocomplete: "off", "aria-label": "Anthropic API key" });
    const modelSel = h("select", { "aria-label": "Model" }, ...Claude.MODELS.map(m => h("option", { value: m.id, selected: m.id === model }, m.label)));
    const budgetIn = h("input", { type: "number", min: 20000, step: 10000, value: budget, "aria-label": "Token budget per request" });
    const dlg = h("dialog", { class: "dlg" },
      h("form", { method: "dialog", class: "stack" },
        h("h2", {}, "Settings"),
        reason ? h("p", { class: "note" }, reason) : null,
        h("label", { class: "field" }, h("span", {}, "Anthropic API key"), keyIn),
        h("p", { class: "hint" }, "Get one at console.anthropic.com. It's stored only in this browser and sent only to api.anthropic.com. You pay Anthropic directly for what you use; reading a whole course costs roughly a few dollars on Sonnet, less on Haiku."),
        h("label", { class: "field" }, h("span", {}, "Model"), modelSel),
        h("label", { class: "field" }, h("span", {}, "Most material per request (tokens)"), budgetIn),
        h("p", { class: "hint" }, "A PDF page is roughly 2,000 tokens. Raise this only if your model and account allow bigger requests."),
        h("div", { class: "row" },
          h("button", { class: "go", value: "save" }, "Save"),
          h("button", { class: "ghost", value: "cancel" }, "Cancel"),
          key ? h("button", { class: "ghost danger", value: "forget" }, "Forget key") : null)));
    document.body.append(dlg);
    dlg.showModal();
    return new Promise(res => dlg.addEventListener("close", async () => {
      if (dlg.returnValue === "save") {
        await DB.setting("apiKey", keyIn.value.trim()); await DB.setting("model", modelSel.value); await DB.setting("budget", Math.max(20000, +budgetIn.value || DEFAULT_BUDGET));
        toast("Saved.");
      } else if (dlg.returnValue === "forget") { await DB.setting("apiKey", ""); toast("Key removed from this browser."); }
      dlg.remove(); res(dlg.returnValue);
    }));
  }
  async function needKey() {
    if ((await Claude.mode()) !== "none") return true;
    if (Claude.IN_CLAUDE) { toast("Claude isn't available on this page. Reload, and choose Allow when Claude asks to be used.", 9000); return false; }
    await openSettings("Claude needs your API key to read the course and write problems, or use the version that runs inside Claude with no key.");
    return !!(await DB.setting("apiKey"));
  }

  // ---------- backups ----------
  async function exportCourse(id) {
    const data = await busy("Packing the backup…", () => DB.exportCourse(id));
    if (!data) return;
    await saveFile(`${data.course.name.replace(/[^\w\s.-]+/g, "").trim() || "course"} backup.json`, JSON.stringify(data));
  }
  function pickFile(accept, multiple) {
    return new Promise(res => {
      const i = h("input", { type: "file", accept, multiple: multiple || null, style: "display:none" });
      i.addEventListener("change", () => { res(i.files); i.remove(); });
      document.body.append(i); i.click();
    });
  }
  async function importBackup() {
    const files = await pickFile(".json");
    if (!files?.length) return;
    const course = await busy("Restoring…", async () => DB.importCourse(JSON.parse(await files[0].text())));
    if (course) { toast(`Restored "${course.name}".`); go(`#c-${course.id}-plan`); }
  }

  // ---------- library ----------
  const byKey = work => Object.fromEntries(work.map(w => [w.key, w]));
  async function library() {
    const courses = (await DB.all("courses")).sort((a, b) => (b.touched || b.created) - (a.touched || a.created));
    const cards = await Promise.all(courses.map(async c => {
      const [sets, work] = await Promise.all([DB.byCourse("sets", c.id), DB.byCourse("work", c.id)]);
      const open = Progress.entries(sets, byKey(work)).filter(e => !e.cleared).length;
      const days = c.setup?.date ? Math.ceil((new Date(c.setup.date + "T09:00") - Date.now()) / 864e5) : null;
      return h("a", { class: "card course", href: `#c-${c.id}-plan` },
        h("span", { class: "eyebrow" }, c.setup?.exam || "Course"),
        h("h2", {}, c.name),
        h("div", { class: "meta" }, [days !== null && (days >= 0 ? `${days} day${days === 1 ? "" : "s"} to exam` : "exam passed"), `${sets.length} set${sets.length === 1 ? "" : "s"}`, open && `${open} open in error log`, !c.plan && "not read yet"].filter(Boolean).join(" · ")));
    }));
    const volatile = await DB.isVolatile();
    app.replaceChildren(...[
      h("header", { class: "hero" },
        h("span", { class: "eyebrow" }, "Exam Prep System"),
        h("h1", {}, "From course files to exam-ready."),
        h("p", { class: "lede" }, "Drop in a zip of your course: slides, lectures, homework, solutions, past exams. Claude reads all of it, builds a plan weighted by what the exam will test, and writes practice problems in your course's own notation. You work them by hand on the page.")),
      h("div", { class: "row" },
        h("a", { class: "go", href: "#new" }, "+ New course"),
        h("button", { class: "ghost", onclick: importBackup }, "Import backup"),
        h("span", { class: "spacer" }),
        Claude.IN_CLAUDE ? null : h("a", { class: "ghost", href: CLAUDE_URL, target: "_blank", rel: "noopener" }, "Use it free in Claude"),
        Claude.IN_CLAUDE ? null : h("button", { class: "ghost", onclick: () => openSettings() }, "API key")),
      volatile ? h("p", { class: "note" }, "This browser is blocking storage, so nothing will be kept after you close the page. Export a backup before you leave.") : null,
      Claude.IN_CLAUDE ? h("p", { class: "note" }, "Runs on your own Claude plan: the first time Claude is needed, it asks you to allow this page. Heavy steps (reading a whole course) use a good share of a free plan's limit.") : null,
      courses.length ? h("div", { class: "grid" }, ...cards)
        : h("a", { class: "drop big", href: "#new" }, h("b", {}, "Start with a zip of your course materials"), h("span", {}, "Slides, lecture notes, homework, solutions, study guides, formula sheets, past exams. Everything stays in this browser.")),
      h("section", { class: "how" },
        h("h2", {}, "How it works"),
        h("ol", { class: "steps-how" },
          h("li", {}, h("b", {}, "Inventory. "), "Claude reads every file, estimates each topic's exam weight, checks the posted solutions, and lists what's not on the formula sheet."),
          h("li", {}, h("b", {}, "Plan. "), "A day-by-day schedule to the exam: high-weight topics first, every topic revisited on two later days, mixed practice from the midpoint on, a full practice exam two days out, and the last day for fixing what it exposed."),
          h("li", {}, h("b", {}, "Practice. "), "Each new topic opens with a quick probe to find where you actually are, then goes worked → faded → solo. You predict the first step before a worked example opens. You write on a handwriting pad, type only the final numbers, and diagrams are on by default."),
          h("li", {}, h("b", {}, "Feedback. "), "\"Stuck?\" gets one nudge, never the answer. \"Grade my work\" reads your pad and grades the setup, not just the number. Every miss stays in an error log until you solve fresh versions cold on two different days.")),
        h("p", { class: "hint" }, "Your files and progress live only in this browser. Use Export backup to move a course to another device."))].filter(Boolean));
  }

  // ---------- new course ----------
  function setupFields(s = {}) {
    const f = (key, label, attrs = {}) => h("label", { class: "field" }, h("span", {}, label), h(attrs.tag || "input", { name: key, value: s[key] || "", ...attrs, tag: null }));
    const lv = h("select", { name: "level" }, ...["", "Starting from near zero", "Seen it once, shaky", "Comfortable, need exam speed"].map(v => h("option", { value: v, selected: s.level === v }, v || "Choose…")));
    const notes = h("textarea", { name: "notes", placeholder: "Anything else: what the professor emphasized, topics you know you're weak on…" });
    notes.value = s.notes || "";
    return h("div", { class: "formgrid" },
      f("exam", "Exam", { placeholder: "e.g. Exam 2, Final" }),
      f("date", "Exam date", { type: "date" }),
      f("hours", "Hours you can study per day", { type: "number", min: 1, max: 14, step: 0.5 }),
      h("label", { class: "field" }, h("span", {}, "Where you're starting"), lv),
      f("format", "Format, if known", { placeholder: "e.g. 4 calculation problems, 75 min" }),
      f("aids", "Allowed aids, if known", { placeholder: "e.g. provided formula sheet, calculator" }),
      h("label", { class: "field wide" }, h("span", {}, "Notes"), notes));
  }
  const readForm = el => Object.fromEntries([...el.querySelectorAll("[name]")].map(i => [i.name, i.value.trim()]));

  async function newCourse() {
    let files = [];
    const name = h("input", { placeholder: "e.g. EML 3234 Materials Science", "aria-label": "Course name", required: true });
    const fields = setupFields();
    const list = h("div");
    const status = h("p", { class: "hint" });
    const drop = h("label", { class: "drop", tabindex: 0 },
      h("b", {}, "Drop a .zip of your course materials here"),
      h("span", {}, "or click to choose. Loose PDFs, slides and images work too."),
      h("input", { type: "file", multiple: true, accept: ".zip,.pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.tex", style: "display:none", onchange: e => add(e.target.files) }));
    const add = async fl => {
      if (!fl?.length) return;
      status.textContent = "Unpacking…";
      try {
        files = files.concat(await Ingest.ingest(fl, m => (status.textContent = m)));
        Ingest.autoSelect(files, await budgetNow(), UNIT);
        status.textContent = `${files.length} file${files.length === 1 ? "" : "s"} found.`;
        list.replaceChildren(await materialsTable(files));
      } catch (e) { status.textContent = "Couldn't read that: " + e.message; }
    };
    ["dragover", "dragenter"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove("over")));
    drop.addEventListener("drop", e => { e.preventDefault(); add(e.dataTransfer.files); });

    const create = async read => {
      if (!name.value.trim()) { name.focus(); toast("Give the course a name."); return; }
      if (!files.length) { toast("Add your course materials first."); return; }
      const course = { id: DB.uid("c"), name: name.value.trim(), created: Date.now(), setup: readForm(fields) };
      await DB.put("courses", course);
      await DB.putMany("files", files.map(f => ({ ...f, id: DB.uid("f"), courseId: course.id })));
      if (read) pending.read = course.id;
      go(`#c-${course.id}-plan`);
    };
    app.replaceChildren(
      h("a", { class: "back", href: "#" }, "← All courses"),
      h("h1", {}, "New course"),
      h("div", { class: "card stack" }, h("label", { class: "field" }, h("span", {}, "Course name"), name), fields),
      h("div", { class: "card stack" }, h("h2", {}, "Course materials"), drop, status, list),
      h("div", { class: "row" },
        h("button", { class: "go", onclick: () => create(true) }, "Create and read with Claude"),
        h("button", { class: "ghost", onclick: () => create(false) }, "Create, read later")));
  }

  // Material list with role + include controls. Mutates the file records in place.
  async function materialsTable(files, onChange) {
    const budget = await budgetNow();
    const meter = h("div", { class: "meter" }, h("span"));
    const sum = h("span", { class: "hint" });
    const upd = () => {
      const used = files.filter(f => f.selected).reduce((a, f) => a + Ingest.cost(f, UNIT), 0);
      meter.firstChild.style.width = Math.min(100, (100 * used) / budget) + "%";
      meter.classList.toggle("over", used > budget);
      sum.textContent = `${files.filter(f => f.selected).length} of ${files.length} files included · ≈${Math.round(used / 1000)}k of ${Math.round(budget / 1000)}k ${UNIT === "chars" ? "characters of text" : "tokens"}${used > budget ? `. Over the limit: untick slides you've already covered${UNIT === "tokens" ? ", or raise the budget in Settings" : ""}.` : ""}`;
      onChange?.();
    };
    const rows = [...files].sort((a, b) => Ingest.PRIORITY.indexOf(a.role) - Ingest.PRIORITY.indexOf(b.role) || a.path.localeCompare(b.path, undefined, { numeric: true })).map(f => {
      const cb = h("input", { type: "checkbox", checked: f.selected || null, disabled: !f.usable || null, "aria-label": `Include ${f.path}`, onchange: e => { f.selected = e.target.checked; upd(); } });
      const role = h("select", { "aria-label": `Role of ${f.path}`, onchange: e => { f.role = e.target.value; upd(); } }, ...Object.entries(Ingest.ROLE_LABELS).map(([k, l]) => h("option", { value: k, selected: f.role === k }, l)));
      const size = f.kind === "pdf" ? `${f.pages} pg` : f.kind === "image" ? "image" : f.text ? `${Math.round(f.text.length / 1000)}k chars` : "—";
      return h("tr", { class: f.usable ? "" : "muted" }, h("td", {}, cb), h("td", { class: "path" }, f.path, f.error ? h("span", { class: "err" }, " " + f.error) : !f.usable ? h("span", { class: "hint" }, " (can't be read)") : null), h("td", {}, role), h("td", { class: "num" }, size), h("td", { class: "num" }, Ingest.cost(f, UNIT) ? `≈${Math.round(Ingest.cost(f, UNIT) / 100) / 10}k` : f.kind === "image" ? "image" : ""));
    });
    upd();
    return h("div", { class: "stack" }, meter, sum,
      h("div", { class: "tablewrap" }, h("table", { class: "files" }, h("thead", {}, h("tr", {}, h("th", {}, "Use"), h("th", {}, "File"), h("th", {}, "What it is"), h("th", {}, "Size"), h("th", {}, UNIT === "chars" ? "Text" : "Tokens"))), h("tbody", {}, ...rows))));
  }

  // ---------- course ----------
  async function course(id, tab) {
    const c = await DB.get("courses", id);
    if (!c) { go(""); return; }
    c.touched = Date.now(); DB.put("courses", c);
    const files = await DB.byCourse("files", id);
    if (files.length && !files.some(f => f.selected)) Ingest.autoSelect(files, await budgetNow(), UNIT);
    ctx.files = files;
    const t = (k, label) => h("a", { class: "tab", role: "tab", "aria-selected": String(tab === k), href: `#c-${id}-${k}` }, label);
    const body = h("div");
    app.replaceChildren(
      h("a", { class: "back", href: "#" }, "← All courses"),
      h("div", { class: "row" }, h("h1", {}, c.name), h("span", { class: "spacer" }),
        h("button", { class: "ghost sm", onclick: () => exportCourse(id) }, "Export backup"),
        h("button", { class: "ghost sm danger", onclick: async () => { if (await ask(`Delete "${c.name}", its files and all your work? Export a backup first if you might want it.`, "Delete course", true)) { await DB.deleteCourse(id); go(""); } } }, "Delete course")),
      h("nav", { class: "tabs" }, t("plan", "Plan"), t("practice", "Practice"), t("materials", "Materials"), t("exam", "Exam day")),
      body);
    if (tab === "practice") { sheet = new Sheet(body, c, ctx); await sheet.render(); }
    else if (tab === "materials") body.append(await materialsView(c, files));
    else if (tab === "exam") body.append(examView(c));
    else {
      const [sets, work] = await Promise.all([DB.byCourse("sets", id), DB.byCourse("work", id)]);
      body.append(planView(c, files, sets, byKey(work))); if (pending.read === id) { pending.read = null; readCourse(c, files); } }
  }

  async function readCourse(c, files) {
    if (!(await needKey())) return;
    const chosen = files.filter(f => f.selected && f.usable);
    if (!chosen.length) { toast("No files are included. Tick some in Materials."); return; }
    const debriefs = (await DB.all("courses")).flatMap(x => [...(x.debriefs || []), x.debrief].filter(d => d?.changes?.length).map(d => ({ ...d, name: `${x.name}${d.exam ? `, ${d.exam}` : ""}` }))).slice(-5);
    const plan = await busy(`Claude is reading ${chosen.length} file${chosen.length > 1 ? "s" : ""}: building the topic map, checking the posted solutions, planning your days…`, s => Claude.readCourse(c, chosen, s, debriefs));
    if (!plan) return;
    c.plan = plan;
    for (const k of ["date", "format", "aids"]) if (!c.setup[k] && plan.facts?.[k] && (k !== "date" || /^\d{4}-\d{2}-\d{2}$/.test(plan.facts.date))) c.setup[k] = plan.facts[k];
    await DB.put("courses", c);
    route();
  }

  function planView(c, files, sets, work) {
    const p = c.plan;
    const wrap = h("section", { class: "stack" });
    const facts = setupFields(c.setup);
    wrap.append(h("details", { class: "card", open: !p || null }, h("summary", {}, h("b", {}, "Exam facts")),
      facts, h("div", { class: "row" }, h("button", { class: "ghost", onclick: async () => { c.setup = readForm(facts); await DB.put("courses", c); toast("Saved."); } }, "Save facts"))));
    if (!p) {
      wrap.append(h("div", { class: "card stack" }, h("h2", {}, "Claude hasn't read this course yet"),
        h("p", {}, "It reads every included file (check the list in Materials), fills in what it can of the exam facts, weights the topics, and lays out your days."),
        h("div", { class: "row" }, h("button", { class: "go", onclick: () => readCourse(c, files) }, "Read the course with Claude"))));
      return wrap;
    }
    const f = p.facts || {};
    const factLine = [f.examName, f.date, f.length, f.format, f.pointSplit && `split: ${f.pointSplit}`, f.aids && `aids: ${f.aids}`].filter(Boolean).join(" · ");
    if (factLine) wrap.append(h("p", { class: "intro" }, factLine));

    // topic map
    const topics = [...(p.topics || [])].sort((a, b) => b.weight - a.weight);
    const max = Math.max(...topics.map(t => t.weight), 1);
    const state = Progress.topics(sets, work), due = Progress.due(sets, work);
    const LABEL = { started: "started", provisional: "provisional", done: "done", reopened: "reopened" };
    const picks = new Set();
    const genBtn = h("button", { class: "go", disabled: true }, "Generate set");
    const topicRows = topics.map(t => {
      const cb = h("input", { type: "checkbox", "aria-label": `Select ${t.name}`, onchange: e => { e.target.checked ? picks.add(t.id) : picks.delete(t.id); genBtn.disabled = !picks.size; } });
      return h("label", { class: "topic" }, cb,
        h("div", { class: "tname" }, h("span", { class: "row tight" }, h("b", {}, t.name), state[t.id] ? h("span", { class: `state ${state[t.id].status}` }, LABEL[state[t.id].status]) : null), t.summary ? h("span", { class: "hint" }, t.summary) : null, t.basis ? h("span", { class: "basis" }, `Weight inferred from: ${t.basis}`) : null),
        h("div", { class: "wbar" }, h("span", { style: `width:${(100 * t.weight) / max}%` })), h("span", { class: "num" }, `${Math.round(t.weight)}%`));
    });
    const mode = h("select", { "aria-label": "Kind of set" }, h("option", { value: "learn" }, "New topic: probe → worked → faded → solo"), h("option", { value: "mixed" }, "Mixed set at exam difficulty"), h("option", { value: "timed" }, "Short timed set (20–30 min)"), h("option", { value: "exam" }, "Timed practice exam"));
    const extra = h("input", { placeholder: "Optional: e.g. more on reading the phase diagram", "aria-label": "Extra request" });
    genBtn.onclick = () => generate(c, files, [...picks], mode.value, extra.value.trim());
    if (p.fromDebrief?.length) wrap.append(h("div", { class: "card" }, h("h2", {}, "Different this time, because of your last debrief"), h("ul", {}, ...p.fromDebrief.map(x => h("li", {}, x)))));
    const n = due.topics.length + due.misses.length, nameOf = id => topics.find(t => t.id === id)?.name || id;
    if (sets.length) wrap.append(h("div", { class: "card stack warm" }, h("h2", {}, "Today's warm-up"),
      n ? h("p", {}, [due.topics.length && `Provisional topics to confirm: ${due.topics.map(nameOf).join(", ")}.`, due.misses.length && `${due.misses.length} open miss${due.misses.length > 1 ? "es" : ""} to retest.`].filter(Boolean).join(" "))
        : h("p", { class: "hint" }, "Nothing is due. Passes and misses from today come back tomorrow, because a same-day repeat doesn't show you'll remember it."),
      n ? h("div", { class: "row" }, h("button", { class: "go", onclick: () => {
        const misses = [...due.misses].sort((a, b) => b.confident - a.confident || a.badAt - b.badAt).slice(0, 8 - Math.min(4, due.topics.length));
        const ids = [...new Set([...due.topics, ...misses.map(e => e.p.topic).filter(Boolean)])];
        generate(c, files, ids, "warmup", "", misses);
      } }, "Write my warm-up")) : null));
    wrap.append(h("div", { class: "card stack" }, h("h2", {}, "Topic map"),
      h("p", { class: "hint" }, "Weights are Claude's estimate of exam points, inferred from the files. Tick topics to make a set. Passing a topic makes it provisional; it's done once you solve a fresh one on a later day."),
      h("div", { class: "topics" }, ...topicRows),
      h("div", { class: "row" }, mode, extra, genBtn)));

    // schedule
    if (p.schedule?.length) wrap.append(h("div", { class: "card stack" }, h("h2", {}, "Day-by-day plan"),
      h("div", { class: "tablewrap" }, h("table", { class: "sched" }, h("thead", {}, h("tr", {}, h("th", {}, "Day"), h("th", {}, "Focus"), h("th", {}, "Do"), h("th", {}, "Hrs"))),
        h("tbody", {}, ...p.schedule.map(d => h("tr", {}, h("td", { class: "num" }, d.date || `Day ${d.day}`), h("td", {}, (d.focus || []).map(id => topics.find(t => t.id === id)?.name || id).join(", ")), h("td", {}, h("ul", {}, ...(d.tasks || []).map(x => h("li", {}, x)))), h("td", { class: "num" }, d.hours ?? "")))))),
      p.cuts ? h("p", { class: "note" }, `If it doesn't all fit: ${p.cuts}`) : null));

    const list = (title, arr, cls) => arr?.length ? h("div", { class: `card ${cls || ""}` }, h("h2", {}, title), h("ul", {}, ...arr.map(x => h("li", {}, x)))) : null;
    wrap.append(...[list("Traps in this material", p.traps), list("Not on the formula sheet", p.notOnSheet), list("Posted solutions that look wrong", p.keyIssues, "warn"), list("Missing material that would help", p.missing)].filter(Boolean));
    wrap.append(h("div", { class: "row" }, h("button", { class: "ghost", onclick: async () => { if (await ask("Re-read the course? This replaces the plan (your sets and work stay).", "Re-read")) readCourse(c, files); } }, "Re-read the course")));
    return wrap;
  }

  async function generate(c, files, topicIds, mode, extra, misses = []) {
    if (!(await needKey())) return;
    const budget = await budgetNow();
    const paths = new Set((c.plan.topics || []).filter(t => topicIds.includes(t.id)).flatMap(t => t.files || []));
    const pool = files.filter(f => f.usable && (paths.has(f.path) || ["formula", "guide", "exam"].includes(f.role)));
    const use = (pool.length ? pool : files.filter(f => f.selected && f.usable)).map(f => ({ ...f }));
    Ingest.autoSelect(use, budget, UNIT);
    const chosen = use.filter(f => f.selected);
    const set = await busy(`Claude is writing problems from ${chosen.length} file${chosen.length === 1 ? "" : "s"}…`, async (s, say) => {
      const out = await Claude.makeSet(c, chosen, { topics: topicIds, mode, extra, misses }, s);
      say("Rendering every figure and having Claude proof them…");
      try { await reviewSet(out, files, s); } catch (e) { if (e.name === "AbortError") throw e; toast(`Figure check skipped: ${e.message}`); }
      return out;
    });
    if (!set) return;
    const existing = await DB.byCourse("sets", c.id);
    const rec = { ...set, id: DB.uid("s"), courseId: c.id, created: Date.now(), order: existing.length, mode, topics: topicIds };
    await DB.put("sets", rec);
    c.lastSet = rec.id; await DB.put("courses", c);
    toast(`"${set.title}" is ready: ${set.problems.length} problem${set.problems.length === 1 ? "" : "s"}${set.figureFixes ? `, ${set.figureFixes} figure${set.figureFixes > 1 ? "s" : ""} fixed in review` : ""}.`);
    go(`#c-${c.id}-practice`);
  }

  // Night-before ratings, then the debrief: three questions one at a time, then the grade.
  function examView(c) {
    const d = (c.debrief ||= { ratings: {}, lost: {}, answers: [] });
    const topics = c.plan?.topics || [], save = () => DB.put("courses", c);
    const wrap = h("section", { class: "stack" });
    if (!topics.length) { wrap.append(h("p", { class: "empty" }, "Read the course on the Plan tab first.")); return wrap; }
    const redraw = () => wrap.replaceWith(examView(c));
    const num = (val, label, attrs, set) => h("input", { type: "number", value: val ?? "", "aria-label": label, class: "short", ...attrs, onchange: e => { set(e.target.value); save(); } });
    wrap.append(h("div", { class: "card stack" }, h("h2", {}, "The night before"),
      h("p", { class: "hint" }, "Rate each topic 1–5 and predict your score. You'll compare them with what happened."),
      ...topics.map(t => h("div", { class: "row rate" }, h("span", { class: "grow" }, t.name),
        ...[1, 2, 3, 4, 5].map(n => h("button", { class: "lchip", type: "button", "aria-label": `${t.name}: ${n}`, "aria-pressed": String(d.ratings[t.id] === n), onclick: e => {
          d.ratings[t.id] = n; save(); [...e.target.parentNode.querySelectorAll("button")].forEach(b => b.setAttribute("aria-pressed", String(b === e.target)));
        } }, n)))),
      h("label", { class: "row" }, "Predicted score (%)", num(d.predicted, "Predicted score", { min: 0, max: 100 }, v => (d.predicted = v)))));

    const QS = ["What showed up that you didn't practice?", "Where did you get stuck, run out of time, or guess?", "What did you spend time on that never appeared?"];
    const i = d.answers.length, box = h("div", { class: "card stack" }, h("h2", {}, "After the exam: 10-minute debrief"));
    d.answers.forEach((a, k) => box.append(h("div", {}, h("p", { class: "hint" }, QS[k]), h("p", {}, a))));
    if (i < QS.length) {
      const ta = h("textarea", { "aria-label": QS[i], placeholder: "\"Nothing\" is a fine answer." });
      box.append(h("p", { class: "hint" }, `Do this within a day, while you still remember it. Question ${i + 1} of 3.`), h("b", {}, QS[i]), ta,
        h("div", { class: "row" }, h("button", { class: "go", onclick: () => { if (!ta.value.trim()) { ta.focus(); return; } d.answers.push(ta.value.trim()); save(); redraw(); } }, "Next")));
    } else {
      box.append(h("b", {}, "When the grade comes back"), h("label", { class: "row" }, "Score (%)", num(d.score, "Actual score", { min: 0, max: 100 }, v => (d.score = v))),
        h("p", { class: "hint" }, "Points lost on each topic, if you can tell:"),
        ...topics.map(t => h("label", { class: "row rate" }, h("span", { class: "grow" }, t.name, d.ratings[t.id] ? h("span", { class: "hint" }, ` · you rated it ${d.ratings[t.id]}/5`) : null), num(d.lost[t.id], `Points lost on ${t.name}`, { min: 0 }, v => (d.lost[t.id] = v)))),
        h("div", { class: "row" },
          h("button", { class: "go", onclick: async () => {
            if (!(await needKey())) return;
            const r = await busy("Working out what to change next time…", s => Claude.debrief(c, d, s));
            if (!r) return;
            Object.assign(d, { changes: (r.changes || []).slice(0, 3), calibration: r.calibration || "", exam: c.setup?.exam || "" }); await save(); redraw();
          } }, d.changes ? "Redo with the new numbers" : "What should I change next time?"),
          h("button", { class: "ghost", onclick: () => { d.answers.pop(); save(); redraw(); } }, "Edit last answer")));
      if (d.changes) box.append(h("div", { class: "fb" }, h("b", {}, "For the next exam"), d.calibration ? h("p", {}, d.calibration) : null, h("ul", {}, ...d.changes.map(x => h("li", {}, x.change, h("span", { class: "hint" }, ` Because: ${x.because}`))))),
        h("p", { class: "hint" }, "The next plan you make in this browser, for any course, will use these."),
        h("div", { class: "row" }, h("button", { class: "ghost", onclick: async () => {
          if (!(await ask("File this debrief and clear the exam name and date, so this course is ready for its next exam? Your sets and error log stay.", "Start the next exam"))) return;
          (c.debriefs ||= []).push(d); delete c.debrief; Object.assign(c.setup, { exam: "", date: "" }); await save(); toast("Set the new exam's facts, then re-read the course."); go(`#c-${c.id}-plan`);
        } }, "Start the next exam")));
    }
    wrap.append(box);
    return wrap;
  }

  // Render each figure to PNG and let Claude fix what's clipped, wrong or too thin.
  async function reviewSet(set, files, signal) {
    Figures.setFileResolver(p => resolveFile(files, p));
    const shots = [];
    for (const p of set.problems) {
      if (!p.figure) continue;
      try { shots.push({ ...p, png: await Figures.toPng(Figures.render(p.figure, set.figs)) }); }
      catch (e) { shots.push({ ...p, error: e.message }); }
    }
    if (!shots.length) return set;
    // inside Claude the image count per request is limited: review in batches
    let per = 20;
    if ((await Claude.mode()) === "claude") { const lim = await Claude.limits(); per = lim?.images?.maxCount || 0; if (!per) return set; }
    const fixes = [];
    for (let i = 0; i < shots.length; i += per) fixes.push(...((await Claude.reviewFigures(set, shots.slice(i, i + per), signal)).fixes || []));
    let n = 0;
    for (const f of fixes) {
      const p = set.problems.find(q => q.id === f.id);
      if (p && f.figure) { p.figure = f.figure; if (f.targets) p.targets = f.targets; n++; }
    }
    set.figureFixes = n;
    return set;
  }

  async function materialsView(c, files) {
    const wrap = h("section", { class: "stack" });
    const save = h("button", { class: "go", disabled: true, onclick: async () => { await DB.putMany("files", files); save.disabled = true; toast("Saved."); } }, "Save changes");
    const table = await materialsTable(files, () => (save.disabled = false));
    wrap.append(h("div", { class: "card stack" }, h("h2", {}, "Course materials"),
      h("p", { class: "hint" }, "Ticked files are what Claude reads for the plan. Fix any wrong \"What it is\" guess; it decides what gets priority when everything won't fit."),
      table, h("div", { class: "row" }, save,
        h("button", { class: "ghost", onclick: async () => {
          const fl = await pickFile(".zip,.pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.tex", true);
          if (!fl?.length) return;
          const added = await busy("Unpacking…", () => Ingest.ingest(fl));
          if (!added) return;
          await DB.putMany("files", added.map(f => ({ ...f, id: DB.uid("f"), courseId: c.id, selected: f.usable })));
          toast(`Added ${added.length} file${added.length === 1 ? "" : "s"}. Re-read the course to use them in the plan.`);
          route();
        } }, "Add more files"),
        h("button", { class: "ghost", onclick: async () => {
          const fl = await pickFile(".json");
          if (!fl?.length) return;
          try {
            const set = Claude.normalizeSet(JSON.parse(await fl[0].text()));
            if (!set.problems.length) throw new Error("no problems in it");
            const n = (await DB.byCourse("sets", c.id)).length;
            await DB.put("sets", { ...set, title: set.title || fl[0].name.replace(/\.json$/i, ""), id: DB.uid("s"), courseId: c.id, created: Date.now(), order: n });
            toast("Set imported."); go(`#c-${c.id}-practice`);
          } catch (e) { toast("That isn't a problem set file: " + e.message); }
        } }, "Import a set file"))));
    const est = await DB.usage();
    if (est) wrap.append(h("p", { class: "hint" }, `This site is using ${(est.usage / 1e6).toFixed(1)} MB of browser storage.`));
    return wrap;
  }

  // ---------- router ----------
  async function route() {
    sheet?.destroy(); sheet = null;
    const hash = location.hash.slice(1);
    const m = /^c-([a-z0-9]+)-(plan|practice|materials|exam)$/.exec(hash);
    window.scrollTo(0, 0);
    try {
      if (hash === "new") await newCourse();
      else if (m) await course(m[1], m[2]);
      else await library();
    } catch (e) { console.error(e); app.replaceChildren(h("div", { class: "card" }, h("h2", {}, "Something broke"), h("p", {}, e.message), h("a", { href: "#" }, "Back to courses"))); }
  }
  window.addEventListener("unhandledrejection", e => toast(`Something went wrong: ${e.reason?.message || e.reason}`, 9000));
  window.addEventListener("hashchange", route);
  route();
})();
