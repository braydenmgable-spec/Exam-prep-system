/*
 * Course-material ingest. Runs entirely in the browser.
 * Takes a .zip (or loose files), sorts each file into a kind and a role,
 * pulls text out of .pptx/.docx, and estimates the tokens each file costs to send.
 */
(function () {
  const EXT = {
    pdf: ["pdf"],
    pptx: ["pptx"],
    docx: ["docx"],
    image: ["png", "jpg", "jpeg", "gif", "webp"],
    text: ["txt", "md", "csv", "tex", "m", "py", "cpp", "c", "h", "java", "json", "html"],
  };
  const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf" };

  // Role guess from the file name. The user can change it before Claude reads anything.
  const ROLES = [
    ["formula", /formula|equation[\s_-]*sheet|eqn[\s_-]*sheet|crib|cheat/i],
    ["solution", /sol(n|ution)?s?\b|solution|answer[\s_-]*key|\bkey\b|answers/i],
    ["exam", /exam|midterm|final|quiz|\btest\b|practice[\s_-]*test/i],
    ["guide", /study[\s_-]*guide|review/i],
    ["homework", /\bhw|homework|assignment|problem[\s_-]*set|pset/i],
    ["syllabus", /syllabus|schedule|outline/i],
    ["slides", /lec|lecture|slide|chapter|\bch\d|notes|week|module|unit/i],
  ];
  const ROLE_LABELS = {
    formula: "Formula / equation sheet", exam: "Past exam or quiz", solution: "Solutions / answer key",
    guide: "Study guide / review", homework: "Homework", syllabus: "Syllabus", slides: "Slides / lecture notes", other: "Other",
  };
  // When the token budget can't fit everything, keep these first.
  const PRIORITY = ["formula", "guide", "exam", "syllabus", "solution", "homework", "slides", "other"];

  const ext = p => (p.split(".").pop() || "").toLowerCase();
  const kindOf = p => Object.keys(EXT).find(k => EXT[k].includes(ext(p))) || "other";
  const roleOf = p => (ROLES.find(([, re]) => re.test(p.split("/").pop())) || ["other"])[0];
  const skip = p => /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)|(^|\/)\._/.test(p);

  const xmlText = (xml, tag) => {
    const out = [];
    const re = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, "g");
    let m;
    while ((m = re.exec(xml))) out.push(m[1]);
    return out.join(" ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  };

  async function officeText(blob, kind) {
    const z = await JSZip.loadAsync(blob);
    if (kind === "docx") {
      const doc = await z.file("word/document.xml")?.async("string");
      if (!doc) return "";
      return doc.split(/<\/w:p>/).map(p => xmlText(p, "w:t")).filter(Boolean).join("\n");
    }
    // pptx: slide text plus speaker notes, in slide order
    const slides = Object.keys(z.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
    const parts = [];
    for (const n of slides) {
      const num = n.match(/\d+/)[0];
      const body = xmlText(await z.file(n).async("string"), "a:t");
      const notesFile = z.file(`ppt/notesSlides/notesSlide${num}.xml`);
      const notes = notesFile ? xmlText(await notesFile.async("string"), "a:t") : "";
      parts.push(`--- Slide ${num} ---\n${body}${notes ? `\n[notes] ${notes}` : ""}`);
    }
    return parts.join("\n");
  }

  // PDF text, page by page (pdf.js). Pages with little text are likely figure or diagram
  // pages: they're the ones worth sending to Claude as images.
  async function pdfInfo(f) {
    const doc = await Figures.pdfDoc(f);
    const parts = [], figPages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let t = "", lastY = null;
      for (const it of tc.items) { const y = it.transform?.[5]; t += (lastY !== null && Math.abs(y - lastY) > 2 ? "\n" : t && !t.endsWith(" ") ? " " : "") + it.str; lastY = y; }
      t = t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
      if (t.length < 350) figPages.push(i);
      parts.push(`--- page ${i} ---\n${t}`);
    }
    return { pages: doc.numPages, text: parts.join("\n"), figPages };
  }

  // Rough token cost of sending a file (Claude reads each PDF page as text + an image).
  function estimate(f) {
    if (f.kind === "pdf") return (f.pages || 1) * 2000;
    if (f.kind === "image") return 1600;
    if (f.text) return Math.ceil(f.text.length / 3.6);
    return 0;
  }
  // Cost in the unit of the current connection: tokens (API) or characters of text
  // (Claude page access, which takes text plus a few images and has a 256 KB cap).
  const cost = (f, unit) => (unit === "chars" ? (f.kind === "image" ? 0 : (f.text || "").length) : f.tokens || 0);

  async function record(path, blob) {
    const kind = kindOf(path);
    const f = { path, kind, role: roleOf(path), size: blob.size, mime: MIME[ext(path)] || blob.type || "", blob };
    try {
      if (kind === "pptx" || kind === "docx") f.text = await officeText(blob, kind);
      else if (kind === "text") f.text = await blob.text();
      else if (kind === "pdf") Object.assign(f, await pdfInfo(f));
    } catch (e) {
      f.error = "Couldn't read this file: " + e.message;
    }
    f.tokens = estimate(f);
    f.usable = !f.error && kind !== "other" && f.tokens > 0;
    return f;
  }

  // Accepts a FileList / array of File. Zips are unpacked; nested zips too, one level.
  async function ingest(fileList, onProgress) {
    const out = [];
    const files = Array.from(fileList);
    for (const file of files) {
      if (ext(file.name) === "zip") {
        const z = await JSZip.loadAsync(file);
        const entries = Object.values(z.files).filter(e => !e.dir && !skip(e.name));
        let i = 0;
        for (const e of entries) {
          onProgress?.(`Reading ${e.name} (${++i}/${entries.length})`);
          const blob = await e.async("blob");
          if (ext(e.name) === "zip") out.push(...(await ingest([new File([blob], e.name)], onProgress)).map(f => ({ ...f, path: e.name.replace(/\.zip$/i, "") + "/" + f.path })));
          else out.push(await record(e.name, blob));
        }
      } else if (!skip(file.name)) {
        onProgress?.(`Reading ${file.name}`);
        out.push(await record(file.webkitRelativePath || file.name, file));
      }
    }
    return out;
  }

  // Default selection: highest-priority roles first until the budget is spent.
  function autoSelect(files, budget, unit) {
    let used = 0;
    const order = [...files].filter(f => f.usable)
      .sort((a, b) => PRIORITY.indexOf(a.role) - PRIORITY.indexOf(b.role) || a.path.localeCompare(b.path, undefined, { numeric: true }));
    for (const f of files) f.selected = false;
    for (const f of order) { const c = cost(f, unit); if (used + c <= budget) { f.selected = true; used += c; } }
    return used;
  }

  window.Ingest = { ingest, autoSelect, estimate, cost, ROLE_LABELS, PRIORITY };
})();
