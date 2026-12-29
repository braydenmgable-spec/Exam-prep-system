# Exam Prep System

**Drop in a zip of your course. Get a study plan and hand-worked practice problems in your course's own notation.**

A browser app that turns course materials (slides, lecture notes, homework, solutions, past exams, formula sheets) into an evidence-based study system. Claude reads everything, weights each topic by what the exam will likely test, and writes problems you solve by hand on a handwriting pad. Then it grades the *work*, not just the final number.

**[Use it free in Claude →](https://claude.ai/artifact/Tm9g4A5XquqyRsheiMbgnJ)** · runs on your own Claude account (free or paid), no API key
&nbsp;·&nbsp; [Standalone site](https://braydenmgable-spec.github.io/Exam-prep-system/) · bring your own Anthropic API key

![Topic map and day-by-day plan](docs/screenshots/plan.png)

## Why

Most studying is rereading slides and feeling prepared. The research on learning says something different: worked examples before practice, retrieval over review, spacing, interleaving, and an honest record of what you got wrong. This app enforces that method ([details](docs/METHOD.md)) instead of leaving it to willpower the night before an exam.

## What it does

- **Reads your whole course.** Drop a zip; junk files are skipped, and each file is sorted as slides, homework, solutions, past exam, study guide or formula sheet. PDFs go to Claude whole, so it sees the figures and handwritten solutions, not just the text.
- **Builds a plan.** Topic map with estimated exam weights (and what each weight rests on), a day-by-day schedule to the exam date, the traps in your material, what's *not* on the formula sheet, and posted solutions that look wrong.
- **Writes practice in the right order.** New topics open with a quick probe, then go worked → faded → solo, and you predict the first step before a worked example opens. Mixed sets interleave topics. Timed practice exams match the real format.
- **Diagrams as detailed as your class's.** Problems can reuse your professor's own figures, cropped from the slides with the value you need to find covered up. Or Claude draws new ones with a figure engine that has a parts library (resistors, sources, op amps, supports, loads, springs…), data plots with labeled regions (phase diagrams, TTT curves, log axes), and sanitized SVG for anything else. Every figure is rendered and proofread by Claude before you see the set.
- **Handwriting pad.** Stylus pressure, palm rejection once a pen is detected, eraser, undo, more space.
- **Help that doesn't give it away.** Circle where you're stuck with the orange pen; "Stuck?" gets one nudge, never the answer, and the solve is logged as assisted.
- **Grades the work.** "Grade my work" sends your pad to Claude, which marks the setup, names the slip, gives partial credit and tags the error type.
- **Error log.** Every miss, reveal and assisted solve, tagged. Clearing one takes two clean solves of fresh problems on two later days; a daily warm-up writes them.
- **Debrief.** After the exam, three questions and your grade turn into at most three changes that the next plan uses.

| | |
|---|---|
| ![Practice sheet](docs/screenshots/practice.png) | ![Error log](docs/screenshots/error-log.png) |

![Figures drawn by the engine: circuit, beam, phase diagram, TTT](docs/screenshots/figures.png)

## Two ways to run it

| | **Inside Claude** (recommended) | **Standalone site** |
|---|---|---|
| Who pays for the AI | Your own Claude plan's usage, free or paid | Your Anthropic API credits |
| Setup | Sign in to Claude, allow the page once | Paste an API key |
| How course files reach Claude | Extracted text plus page images (formula sheets, figure pages) | Whole PDFs |

It's the same code either way. `app/claude.js` checks where it's running and talks to Claude through the page's built-in access (`window.claude.use("sample")`) or the Messages API.

## Privacy and cost

- **Your files stay in your browser** (IndexedDB). The only place they're sent is the Anthropic API, using your own key, when you ask Claude to read or write something. There is no server.
- **Multiple courses.** Each keeps its own files, plan, sets and progress, and it's all there when you come back.
- **Moving devices:** *Export backup* saves a course as one file, and *Import backup* restores it anywhere.
- **Cost:** inside Claude, it uses your plan's normal limits. Reading a whole course is the heavy step. With an API key, you pay Anthropic directly: roughly a few dollars per course on Sonnet, much less on Haiku. Either way, the materials list shows what each file costs before anything is sent.

## How it's built

No framework, no build step, no backend. Plain HTML, CSS and JavaScript, deployable on GitHub Pages.

| File | Role |
|---|---|
| `app/main.js` | Course library, new-course flow, plan view, routing, settings, backups |
| `app/ingest.js` | Unzips in the browser, classifies files, extracts text from .pptx/.docx, estimates token cost |
| `app/claude.js` | Talks to Claude through the page's built-in access or the Messages API; the method as instructions; every structured result is schema-checked JSON |
| `app/sheet.js` | The practice sheet: pads, answer checking, six problem types, timer, error log |
| `app/math.js` | Typesets plain-text math (stacked fractions, roots, scripts) and puts equations on their own line |
| `app/progress.js` | The progress rules: cold passes, provisional topics, what's due today |
| `app/figures.js` | The diagram engine: course-figure crops (pdf.js), plots, drawings with a parts library, sanitized SVG, PNG export for the review pass |
| `app/db.js` | IndexedDB storage and one-file backups |
| `tests/e2e.py` | Playwright test of the full flow with the API mocked |
| `tests/gallery.py` | Renders every figure kind to PNG for visual checks; asserts the SVG sanitizer |

Problem sets are plain JSON ([format](docs/SET_FORMAT.md)), so you can write one by hand or share one.

## Run it locally

```bash
git clone https://github.com/braydenmgable-spec/Exam-prep-system.git
cd exam-prep-system
python3 -m http.server 8000     # then open http://localhost:8000
```

It needs a local server, not a double-clicked file, because browsers restrict IndexedDB and file reads on `file://`.

### Tests

```bash
pip install playwright && python3 -m playwright install chromium
python3 -m http.server 8765 &
python3 tests/math.py           # typeset math keeps its meaning
node tests/progress.test.js     # progress rules, no browser
python3 tests/e2e.py            # standalone mode, API mocked
python3 tests/e2e.py --claude   # in-Claude mode, page access mocked
```

The test walks the real flow (zip upload, plan, set generation, every problem type, grading, error log, backup round trip) with the Anthropic API mocked, so no key is needed.

## Limitations

- **Answer keys are model-generated.** Claude is told to work every answer twice, and "Double-check answers" runs an independent recompute, but treat a disputed answer as disputed until you've worked it by hand.
- **Storage is per browser.** Clearing site data deletes your courses; export backups you care about.
- **Very large courses** won't fit in one request. The materials list lets you choose what's sent, prioritizing the formula sheet, study guide and past exams.
- **Don't publish course materials.** Your professor's slides and exams are theirs. This repo contains none, and you shouldn't commit any.

## License

MIT. See [LICENSE](LICENSE). Bundles [JSZip](https://stuk.github.io/jszip/) (MIT) and [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0).
