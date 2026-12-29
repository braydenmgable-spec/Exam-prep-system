"""
End-to-end test with the Anthropic API mocked, so it runs without a key.

    python3 -m http.server 8765 &          # from the repo root
    python3 tests/e2e.py [--shots DIR]

Walks the real flow: new course -> zip upload -> read with Claude -> generate a set ->
solve each problem type -> error log -> backup export/import. Fails on any page error.
"""
import json, sys, pathlib, re
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent
FIX = ROOT / "fixtures"
URL = "http://localhost:8765/"
SHOTS = pathlib.Path(sys.argv[sys.argv.index("--shots") + 1]) if "--shots" in sys.argv else None
CLAUDE = "--claude" in sys.argv   # run as the in-Claude artifact, with a fake window.claude

PLAN = json.loads((FIX / "mock-plan.json").read_text())
SET = json.loads((FIX / "mock-set.json").read_text())
WARM = json.loads((FIX / "mock-warmup.json").read_text())
DEBRIEF = {"changes": [{"change": "Practice under time", "because": "ran out on Q4"}], "calibration": "Rated decay 5/5, lost 12 there."}
calls = []


def fake_api(route):
    body = json.loads(route.request.post_data)
    # enforce what the real API enforces on current models
    choice = (body.get("tool_choice") or {"type": "auto"})["type"]
    if choice not in ("auto", "none") or any(k in body for k in ("temperature", "top_p", "top_k")):
        route.fulfill(status=400, content_type="application/json", headers={"access-control-allow-origin": "*"},
                      body=json.dumps({"type": "error", "error": {"message": "forced tool use / sampling parameters are not supported"}}))
        return
    assert body["stream"] and body["max_tokens"] >= 16000, "stream, and leave room for thinking"
    tool = body["tools"][0]["name"] if body.get("tools") else None
    calls.append(tool or "text")
    assert route.request.headers.get("x-api-key") == "sk-ant-test"
    out = {"save_course_plan": PLAN, "save_problem_set": WARM if "COLD WARM-UP" in route.request.post_data else SET, "save_debrief": DEBRIEF,
           "save_grade": {"score": 0.5, "feedback": "Setup right, slip on line 2: you multiplied by 3 instead of dividing.", "errType": "algebra", "cleared": False},
           "save_corrections": {"corrections": []},
           "save_figure_fixes": {"fixes": [{"id": "p3", "problem": "test fix", "figure": dict(SET["problems"][2]["figure"], alt="fixed in review")}]}}.get(tool)
    if tool == "save_figure_fixes":
        imgs = sum(1 for b in body["messages"][0]["content"] if b.get("type") == "image")
        assert imgs == 4, f"review should get one PNG per figure, got {imgs}"
    evs = [{"type": "message_start", "message": {}},
           {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}},
           {"type": "content_block_stop", "index": 0}]
    if tool:
        j = json.dumps(out)
        evs.append({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "t", "name": tool, "input": {}}})
        evs += [{"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": j[i:i + 500]}} for i in range(0, len(j), 500)]
    else:
        evs.append({"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}})
        evs.append({"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "What does Q equal at t = 0? Start there."}})
    evs.append({"type": "message_delta", "delta": {"stop_reason": "tool_use" if tool else "end_turn"}})
    route.fulfill(status=200, content_type="text/event-stream", headers={"access-control-allow-origin": "*"},
                  body="".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in evs))


# A stand-in for Claude's page access (window.claude.use("sample") / "downloads"), so the
# artifact path runs without Claude. It answers by which JSON result the prompt asks for.
FAKE_CLAUDE = """
(() => {
  const PLAN = %s, SET = %s, WARM = %s, DEBRIEF = %s;
  window.__calls = []; window.__saved = null;
  const answer = (text) => {
    const m = /the "(\\w+)" result/.exec(text);
    const tool = m && m[1];
    if (tool === "save_course_plan") return PLAN;
    if (tool === "save_problem_set") return text.includes("COLD WARM-UP") ? WARM : SET;
    if (tool === "save_debrief") return DEBRIEF;
    if (tool === "save_figure_fixes") return { fixes: [{ id: "p3", figure: Object.assign({}, SET.problems[2].figure, { alt: "fixed in review" }) }] };
    if (tool === "save_grade") return { score: 0.5, feedback: "Setup right, slip on line 2: you multiplied by 3 instead of dividing.", errType: "algebra", cleared: false };
    return null;
  };
  const sample = async (text, opts) => { window.__calls.push({ tool: "text", images: (opts.images || []).length, bytes: text.length }); return { text: "What does Q equal at t = 0? Start there.", truncated: false }; };
  sample.json = async (text, opts) => {
    const v = answer(text); window.__calls.push({ tool: (/the "(\\w+)" result/.exec(text) || [])[1], images: (opts.images || []).length, bytes: text.length });
    if (!v) throw { code: "invalid_json", message: "x" }; return JSON.parse(JSON.stringify(v));
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: 3, maxInputBytes: 2e7, mediaTypes: ["image/png", "image/jpeg"] } });
  const downloads = { save: async ({ filename, data }) => { window.__saved = { filename, data }; } };
  window.claude = { use: async (n) => (n === "sample" ? sample : n === "downloads" ? downloads : null) };
})();
""" % (json.dumps(PLAN), json.dumps(SET), json.dumps(WARM), json.dumps(DEBRIEF))


def shot(page, name):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def main():
    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1100, "height": 900})
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and "ERR_TUNNEL" not in m.text and "fonts.g" not in m.text and errors.append(m.text))
        page.on("dialog", lambda d: d.accept())
        page.route("https://api.anthropic.com/**", fake_api)
        if CLAUDE: page.add_init_script(FAKE_CLAUDE)

        page.goto(URL)
        page.wait_for_selector("text=From course files to exam-ready.")
        shot(page, "01-library-empty")

        # plain-text math renders, and nothing in it can become markup
        html = page.evaluate("""() => { const d = document.createElement('div'); d.append(...rich('v_o = 5·10^−6·e^(−(t+1)/3) + ____ <img src=x>')); return d.innerHTML; }""")
        assert html.startswith("v<sub>o</sub> = 5·10<sup>−6</sup>·e<sup>−(t+1)/3</sup> + <span") and "&lt;img" in html, html
        if CLAUDE:
            assert page.locator("text=API key").count() == 0, "no API key UI inside Claude"
        else:
            page.click("text=API key")
            page.fill("input[type=password]", "sk-ant-test")
            page.click("dialog >> text=Save")

        # new course + zip
        page.click("text=+ New course")
        page.fill("input[aria-label='Course name']", "Sample Course")
        page.fill("input[name=exam]", "Exam 2")
        page.fill("input[name=date]", "2026-12-20")
        page.set_input_files(".drop input[type=file]", str(FIX / "sample-course.zip"))
        page.wait_for_selector("table.files")
        rows = page.locator("table.files tbody tr").count()
        assert rows == 6, f"expected 6 files after skipping junk, got {rows}"
        roles = page.locator("table.files tbody select").evaluate_all("els => els.map(e => e.value)")
        assert "formula" in roles and "solution" in roles and "exam" in roles and "guide" in roles, roles
        shot(page, "02-new-course")

        page.click("text=Create and read with Claude")
        page.wait_for_selector("h2:text-is('Topic map')")
        if CLAUDE:
            calls[:] = [c["tool"] for c in page.evaluate("window.__calls")]
            first = page.evaluate("window.__calls[0]")
            assert first["images"] >= 1 and first["bytes"] > 500, f"course read should send page text + images: {first}"
        assert "save_course_plan" in calls, calls
        page.wait_for_selector("text=Posted solutions that look wrong")
        shot(page, "03-plan")

        # generate a set
        page.click("label.topic >> nth=0")
        page.click("text=Generate set")
        page.wait_for_selector("#p-p6")
        assert page.locator("article.card").count() == 6
        assert page.locator(".fig svg").count() == 4, "every problem with a figure should render one"
        if CLAUDE: calls[:] = [c["tool"] for c in page.evaluate("window.__calls")]
        assert "save_figure_fixes" in calls, "figure review pass didn't run"
        assert page.locator("#p-p3 svg[aria-label='fixed in review']").count() == 1, "review fix not applied"
        shot(page, "04-practice")

        # worked example is hidden until a prediction is written
        assert page.locator("#p-p1 .steps").count() == 0
        page.fill("#p-p1 textarea", "read it off the curve"); page.click("#p-p1 >> text=Show the example")
        page.wait_for_selector("#p-p1 .steps")
        page.click("#p-p1 >> text=Off, but I was confident")
        page.wait_for_selector("#p-p1 >> text=as a confident miss")

        # pad: draw a stroke on problem 2
        pad = page.locator("#p-p2 canvas")
        pad.scroll_into_view_if_needed(); page.mouse.wheel(0, -200); page.wait_for_timeout(200)
        box = pad.bounding_box()
        top = page.locator(".topbar").bounding_box()
        assert box["y"] + 40 > top["y"] + top["height"], "pad hidden under the sticky tab bar"
        page.mouse.move(box["x"] + 40, box["y"] + 40); page.mouse.down()
        for i in range(10): page.mouse.move(box["x"] + 40 + i * 15, box["y"] + 40 + (i % 3) * 8)
        page.mouse.up()
        # re-render right away (inside the save debounce): strokes must survive
        page.click("text=Error log"); page.click("text=Problems")
        page.wait_for_selector("#p-p2 canvas")

        # faded: wrong, then right
        inp = page.locator("#p-p2 input[aria-label=t]")
        inp.fill("41.6"); page.click("#p-p2 >> text=Check")
        page.wait_for_selector("#p-p2 >> text=Not yet.")
        page.click("#p-p2 >> text=Try again")
        inp.fill("4.16"); page.click("#p-p2 >> text=Check")
        page.wait_for_selector("#p-p2 .result.ok")

        # solo: ask for a nudge first, then solve → counts as assisted
        page.click("#p-p3 summary")
        page.fill("#p-p3 textarea", "not sure which sides")
        page.click("#p-p3 >> text=Get one nudge")
        page.wait_for_selector("#p-p3 .msg.ta")
        page.fill("#p-p3 input[aria-label=A]", "360")
        page.click("#p-p3 >> text=Check")
        page.wait_for_selector("#p-p3 >> text=Correct, with help")

        # concept
        page.fill("#p-p4 textarea", "Because the rate depends on how much is left, so it slows down.")
        page.click("#p-p4 >> text=Submit and compare")
        page.click("#p-p4 >> text=Half: right facts, no because")

        # pick
        page.click("#p-p5 >> text=25"); page.click("#p-p5 >> text=Check")
        page.wait_for_selector("#p-p5 >> text=Rate your confidence first")
        page.click("#p-p5 >> [aria-label='Confidence 5']"); page.click("#p-p5 >> text=Check")
        page.wait_for_selector("#p-p5 .choice.bad")

        # diagram: place both labels near targets
        svg = page.locator("#p-p6 svg")
        def tap(label, x, y):
            page.click(f"#p-p6 >> text={label}")
            sb = svg.bounding_box(); k = sb["width"] / 560
            page.mouse.click(sb["x"] + x * k, sb["y"] + y * k)
        # plot area: x 64→536 over t 0→10, y 30→272 over Q 25→0
        tap("Starting value", 64, 272 - 20 / 25 * 242)
        tap("Q at t = 3 s", 64 + 0.3 * 472, 272 - 7.36 / 25 * 242)
        page.click("#p-p6 >> text=Check placements")
        page.wait_for_selector("#p-p6 .result.ok")

        # grade with Claude
        page.click("#p-p2 >> text=Grade my work with Claude")
        page.wait_for_selector("#p-p2 .fb")
        if CLAUDE: calls[:] = [c["tool"] for c in page.evaluate("window.__calls")]
        assert "save_grade" in calls
        shot(page, "05-worked-problems")

        # persistence: reload and confirm state survived
        page.reload()
        page.wait_for_selector("#p-p2 .result.ok")
        assert page.locator("#p-p2 .fb").count() == 1
        strokes = page.evaluate("async () => (await DB.all('work')).find(w => w.pid === 'p2').pad.strokes.length")
        assert strokes == 1, f"pad strokes lost across re-render/reload: {strokes}"

        # error log
        page.click("text=Error log")
        page.wait_for_selector("h2:text('Error log')")
        n = page.locator(".entry").count()
        assert n == 5, f"expected 5 log entries (prediction, faded miss, assisted solo, half concept, confident probe), got {n}"
        assert page.locator(".etype.conf").count() == 2
        assert page.locator("text=Too soon to count").count() == 5, "no same-day clearing"
        shot(page, "06-error-log")

        page.click("text=Reference")
        page.wait_for_selector("text=Formula sheet (transcribed)")
        assert page.locator("img.refimg").count() == 1

        # backup round trip
        if CLAUDE:
            page.click("text=Export backup")
            page.wait_for_function("window.__saved")
            saved = page.evaluate("window.__saved")
            backup_path = pathlib.Path("/tmp/e2e-backup.json"); backup_path.write_text(saved["data"])
        else:
            with page.expect_download() as dl:
                page.click("text=Export backup")
            backup_path = pathlib.Path(dl.value.path())
        backup = json.loads(backup_path.read_text())
        assert backup["app"] == "exam-prep-system" and len(backup["files"]) == 6 and len(backup["work"]) >= 5
        page.click("text=Delete course")
        page.click("dialog >> button:text('Delete course')")
        page.wait_for_selector("text=Start with a zip")
        with page.expect_file_chooser() as fc:
            page.click("text=Import backup")
        fc.value.set_files(str(backup_path))
        page.wait_for_selector("h2:text-is('Topic map')")
        page.click("a.tab:text('Practice')")
        page.wait_for_selector("#p-p2 .result.ok")
        shot(page, "07-restored")

        # next day: backdate everything two days, write the warm-up, solve it, see the pass counted
        page.click("a.tab:text('Plan')")
        page.wait_for_selector("text=Nothing is due")
        page.wait_for_selector(".state.provisional")
        page.evaluate("""async () => { const D = 2 * 864e5; for (const w of await DB.all('work')) {
            for (const a of [...w.attempts, ...w.help]) a.t -= D;
            for (const k of ['predictedAt', 'gradedAt']) if (w[k]) w[k] -= D;
            await DB.put('work', w); } }""")
        page.reload()
        page.click("text=Write my warm-up")
        page.wait_for_selector("text=Cold retest.")
        page.fill("#p-p1 input[aria-label=x]", "42"); page.click("#p-p1 >> text=Check")
        page.wait_for_selector("#p-p1 .result.ok")
        page.click("text=Error log"); page.wait_for_selector("text=1 of 2 cold passes")
        assert page.locator("text=1 of 2 cold passes").count() == 1, "the made-up ref M9 must be dropped"
        shot(page, "09-log-next-day")
        page.click("a.tab:text('Plan')"); page.wait_for_selector(".state.done")
        shot(page, "10-plan-next-day")

        # exam day: rate, debrief one question at a time, three changes at most
        page.click("a.tab:text('Exam day')")
        page.click("[aria-label='Exponential decay: 5']")
        for a in ["nothing", "ran out on Q4", "units"]:
            page.fill("section textarea", a); page.click("text=Next"); page.wait_for_timeout(150)
        page.fill("[aria-label='Actual score']", "78")
        page.click("text=What should I change next time?")
        page.wait_for_selector("text=Practice under time")
        shot(page, "11-exam-day")
        page.reload(); page.wait_for_selector("text=Practice under time")

        page.goto(URL)
        page.wait_for_selector("a.course")
        shot(page, "08-library")
        b.close()

    if errors:
        print("PAGE ERRORS:\n" + "\n".join(errors)); sys.exit(1)
    print(f"PASS · API calls: {calls}")


if __name__ == "__main__":
    main()
