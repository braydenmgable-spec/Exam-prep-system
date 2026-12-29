"""
Checks that typeset math means the same thing as the text it came from, and that ordinary
sentences are left alone. Reads the MathML back as text: a stacked fraction becomes {top|bottom}.

    python3 -m http.server 8765 &
    python3 tests/math.py
"""
import sys
from playwright.sync_api import sync_playwright

READ = """s => { const go = n => { if (n.nodeType === 3) return n.data; const k = [...n.childNodes].map(go);
  switch (n.localName) { case 'mfrac': return `{${k[0]}|${k[1]}}`; case 'msup': return `${k[0]}^[${k[1]}]`; case 'msub': return `${k[0]}_[${k[1]}]`;
    case 'msubsup': return `${k[0]}_[${k[1]}]^[${k[2]}]`; case 'msqrt': return `√[${k.join('')}]`; case 'mspace': return n.classList.contains('mblank') ? '□' : ''; }
  return k.join(''); };
  try { return go(MathText.mathEl(s)); } catch (e) { return 'AS TYPED'; } }"""
MATH = {
    "P/A": "{P|A}", "−P/A": "−{P|A}", "a + b/c": "a+{b|c}", "(a + b)/c": "{a+b|c}", "T·r/J": "{T·r|J}",
    "(P·L)/(A·E)": "{P·L|A·E}", "a/b/c": "{{a|b}|c}", "a/b·c": "{a|b}·c",
    "1/2mv": "1/2mv", "1/2πr": "1/2πr", "1/2·m·v^2": "{1|2}·m·v^[2]",          # two readings → not stacked
    "50 N/mm²": "50N/mm^[2]", "9.81 m/s²": "9.81m/s^[2]", "4.18 kJ/(kg·K)": "4.18kJ/(kg·K)", "25 °C": "25°C",
    "50×10³ N / 314 mm²": "{50×10^[3]N|314mm^[2]}", "5/20 s": "{5|20}s", "1.6×10^−19 C": "1.6×10^[−19]C",
    "20·e^(−t/3)": "20·e^[−{t|3}]", "x^2/y^2": "{x^[2]|y^[2]}", "σ_max": "σ_[max]", "V_o^2": "V_[o]^[2]", "H₂O": "H_[2]O",
    "√(a^2 + b^2)": "√[a^[2]+b^[2]]", "√2/2": "{√[2]|2}", "ln(0.25)/3": "{ln(0.25)|3}", "sin^2(θ)": "sin^[2](θ)",
    "−3·ln(____)": "−3·ln(□)", "____ mm²": "□mm^[2]", "1,500·3": "1,500·3", "(a + b": "AS TYPED", "a/": "AS TYPED", "10^−6/−2": "10^[−6]/−2",
}
# line → parts, equations in «»
SPLIT = {
    "Start from Q = 20·e^(−t/3)": "Start from|«Q = 20·e^(−t/3)»",
    "σ = P/A = 159 MPa": "«σ = P/A = 159 MPa»",
    "Find t = 3 s on the x-axis.": "Find t = 3 s on the x-axis.",
    "At t = 3 s, Q ≈ 7.4.": "At t = 3 s, Q ≈ 7.4.",
    "dQ/dt = −Q/3, so the slope shrinks with Q.": "«dQ/dt = −Q/3»|so the slope shrinks with Q.",
    "The load drops by 1/2 when a beam is longer.": "The load drops by 1/2 when a beam is longer.",
    "Q(0) = 20·e⁰ = 20": "«Q(0) = 20·e⁰ = 20»", "area = 5·3": "area = 5·3", "Go up to the curve.": "Go up to the curve.",
}
bad = []
with sync_playwright() as p:
    b = p.chromium.launch(); page = b.new_page(); page.goto("http://localhost:8765/"); page.wait_for_function("window.MathText")
    for src, want in MATH.items():
        got = page.evaluate(READ, src)
        if got != want: bad.append(f"{src!r}: got {got}, want {want}")
    for src, want in SPLIT.items():
        got = page.evaluate("s => MathText.split(s).map(x => x.eq ? `«${x.s}»` : x.s).join('|')", src)
        if got != want: bad.append(f"{src!r}: got {got}, want {want}")
    # nothing typed is ever lost, and nothing becomes markup
    html = page.evaluate("() => { const d = document.createElement('div'); d.append(...MathText.lines('x = <img src=q>·2', s => [s])); return d.innerHTML; }")
    if "<img" in html: bad.append("markup got through: " + html)
    b.close()
print("\n".join(bad) or f"math ok ({len(MATH)} equations, {len(SPLIT)} sentences)"); sys.exit(bool(bad))
