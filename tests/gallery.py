"""
Renders tests/fixtures/figure-gallery.json one figure at a time and screenshots each,
so figure changes can be checked by eye. Also asserts the raw-SVG sanitizer strips
scripts, event handlers, external links and images.

    python3 -m http.server 8765 &
    python3 tests/gallery.py OUT_DIR
"""
import json, pathlib, sys, base64
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent
OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/gallery")
OUT.mkdir(parents=True, exist_ok=True)
SET = json.loads((ROOT / "fixtures/figure-gallery.json").read_text())

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 760, "height": 600}, device_scale_factor=2)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: (errors.append("dialog fired: " + d.message), d.dismiss()))
    page.goto("http://localhost:8765/")
    page.wait_for_function("window.Figures && window.JSZip")
    # load the sample course PDF so course-figure crops can resolve
    zb64 = base64.b64encode((ROOT / "fixtures/sample-course.zip").read_bytes()).decode()
    page.evaluate("""async (zb64) => {
        const bin = Uint8Array.from(atob(zb64), c => c.charCodeAt(0));
        const files = await Ingest.ingest([new File([bin], 'sample-course.zip')]);
        Figures.setFileResolver(p => resolveFile(files, p));
    }""", zb64)
    for prob in SET["problems"]:
        page.evaluate("""async (spec) => {
            document.body.innerHTML = '<div id=fig class=fig style="width:700px;margin:10px;background:#fff"></div>';
            const svg = Figures.render(spec); document.getElementById('fig').append(svg); await svg.ready;
        }""", prob["figure"])
        page.locator("#fig").screenshot(path=str(OUT / f"{prob['id']}.png"))
        if prob["id"] == "crop":
            png = page.evaluate("async (spec) => (await Figures.toPng(Figures.render(spec))).length", prob["figure"])
            assert png > 2000, "course-figure PNG export failed"
    html = page.evaluate("document.querySelector('#fig').innerHTML") if False else None
    page.evaluate("""(spec) => { document.body.innerHTML = '<div id=fig></div>'; document.getElementById('fig').append(Figures.render(spec)); }""", SET["problems"][5]["figure"])
    svg_html = page.inner_html("#fig")
    for bad in ["<script", "onload", "evil.example", "<image", "<a "]:
        assert bad not in svg_html, f"sanitizer let through: {bad}"
    b.close()
if errors:
    print("ERRORS:", errors); sys.exit(1)
print("gallery ok →", OUT)
