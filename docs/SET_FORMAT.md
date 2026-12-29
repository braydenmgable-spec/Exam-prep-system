# Problem set format

Sets are plain JSON. Claude writes them, but you can also write one by hand and load it with **Materials → Import a set file**, or share one with a classmate via **Export set**.

```json
{
  "title": "Torsion: worked → faded → solo",
  "intro": "Optional line shown above the problems.",
  "timed": 30,
  "problems": [ ... ]
}
```

`timed` (minutes) is optional. Timed sets stay hidden until you start the clock, and submissions after time runs out are flagged as late.

## Problems

| Field | Used by | Meaning |
|---|---|---|
| `id` | all | Unique within the set (`"p1"`, `"p2"`, …) |
| `kind` | all | `worked`, `faded`, `solo`, `concept`, `pick` or `diagram` |
| `title`, `prompt[]` | all | Heading, then one paragraph per string |
| `figure` | any | A plot spec or a drawing (see below) |
| `steps[]` | worked, faded | Worked: every step. Faded: the same steps with key results as `____` |
| `answers[]` | faded, solo | `{key, label, unit, value, tol}`. `tol` is relative: `0.02` means ±2% |
| `choices[]`, `correct` | pick | `{key, text}` options and the correct key |
| `targets[]` | diagram | `{key, label, x, y, r}` in the figure's coordinates. Tap a label, then tap the figure |
| `model` | concept | A full-credit answer, including the *because* |
| `hint` | any | One nudge that gives no result (used offline when there's no API key) |
| `points` | any | For timed sets |
| `topic` | all | Topic id from the plan. Decides which topic a solve counts toward |
| `probe` | any | `true` for a prerequisite question: asks for confidence first |
| `retests[]` | warm-ups | Keys (`setId__problemId`) of the misses a clean solve counts toward clearing |
| `solution[]` | all | Shown after a correct answer or a reveal |

## Writing text and math

Write one idea per step: a short sentence, then `\n`, then the equation on its own line.

```json
"solution": ["Divide load by area.\nσ = P/A = 50×10³ N / 314 mm² = 159 MPa", "Check: well under the yield of steel."]
```

Plain text is typeset for you: `/` stacks into a fraction, `^` and `_` make scripts (`σ_max`, `e^(−t/3)`), `√(…)` makes a root, `____` makes a blank. Put parentheses around longer tops and bottoms: `(P·L)/(A·E)`. Anything with two readings, like `1/2mv`, is left as typed. In a prompt, start entries with `Given:` and `Find:`.

## Figures

Four kinds. Claude picks whichever matches how the course draws that topic, and a review pass renders each one to an image and fixes anything clipped, wrong or too thin before you see the set.

### 1. Course figure: reuse the class's own picture

```json
{ "src": { "file": "Lectures/Week 6 - Phase Diagrams.pdf", "page": 14, "crop": [0.08, 0.18, 0.92, 0.86] },
  "items": [ { "t": "cover", "x": 61, "y": 40, "w": 9, "h": 6, "v": "?" },
             { "t": "circle", "x": 45, "y": 52, "r": 1.2, "c": "red", "dot": true } ] }
```

`crop` is fractions of the page from the top-left. Overlay items use **percent of the crop** (0–100). `cover` hides a printed value the student has to read or compute. PDFs are rendered in the browser with pdf.js. Images work too (leave out `page`).

### 2. Plot: `{"gen": "plot", ...}`

```json
{ "gen": "plot", "x": [0.1, 100000], "xlog": true, "y": [0, 800], "xlabel": "time (s)", "ylabel": "T (°C)",
  "series": [{ "pts": [[60, 720], [6, 640], [1.2, 540], [15, 380]], "smooth": true, "label": "start", "at": [2, 560] },
             { "fn": "20*exp(-x/3)" }],
  "shapes": [{ "pts": [[0, 330], [20, 260], [40, 183], [18, 183]], "fill": "#e3ecf7", "label": "α + L", "at": [22, 220] }],
  "points": [{ "x": 40, "y": 230, "label": "alloy X" }],
  "hlines": [{ "y": 727, "label": "727 °C" }], "vlines": [{ "x": 3 }],
  "regions": [{ "x": [6, 10], "label": "steady" }], "arrows": [{ "from": [1, 700], "to": [1, 200] }],
  "labels": [{ "x": 3000, "y": 650, "v": "Pearlite" }] }
```

Everything is in data coordinates. `shapes` are filled, labeled areas (phase fields, TTT regions, stability zones). `fn` may use only `x`, numbers, `+ - * / % ( )` and Math names, so a shared set can't run code. Auto-placed labels are nudged apart when they collide. For diagram targets on a plot, the plot area spans x 64 → W−24 and y 30 → H−48 (default W = 560, H = 320).

### 3. Drawing: `{"w": W, "h": H, "items": [...]}` with a parts library

Basic items: `line`, `arrow`, `poly` (`smooth?`, `fill?` color or `"hatch"`), `rect`, `circle`, `ellipse`, `arc`, `text` (`bg?` for a white halo), `dim` (dimension line), `wires` (polyline with junction dots), `cover`, `highlight`.

**Parts** (`{"t": "part", "kind": ...}`):

| Two-terminal, from (x1,y1) to (x2,y2) | Single point at (x,y) |
|---|---|
| `wire` `resistor` `capacitor` `polcap` `inductor` `diode` `led` `vsource` `acsource` `isource` `depv` `depi` `battery` `switch` `fuse` `lamp` `spring` `damper` `rod` | `ground` `node` `terminal` `opamp` `pin` `roller` `fixed` `force` `moment` `axes` `angle` |

Two-terminal parts take `label`, `value` and `lside` (±1). `dload` is a distributed load from (x1,y1) to (x2,y2), with heights `h1`/`h2` (uniform or triangular). An op amp centered at (x,y) has its − input at (x−30, y−12), its + input at (x−30, y+12) and its output at (x+30, y).

```json
{ "w": 520, "h": 240, "items": [
  { "t": "part", "kind": "vsource", "x1": 60, "y1": 200, "x2": 60, "y2": 60, "label": "12 V" },
  { "t": "part", "kind": "resistor", "x1": 60, "y1": 60, "x2": 220, "y2": 60, "label": "R1", "value": "4 kΩ" },
  { "t": "wires", "pts": [[220, 60], [220, 200], [60, 200]], "nodes": [1] },
  { "t": "part", "kind": "ground", "x": 220, "y": 200 } ] }
```

### 4. Raw SVG: `{"svg": "<svg viewBox='0 0 W H'>…</svg>"}`

For anything else (3D sketches, crystal cells, microstructures). Scripts, event handlers, images and external links are stripped before display.

![Figures drawn by the engine](screenshots/figures.png)

### Adding a generator

For a figure a course uses over and over, register a generator that turns a short spec into items:

```js
Figures.register("mohr", s => ({ w: 400, h: 400, items: [ /* ... */ ] }));
// then in a set: "figure": { "gen": "mohr", "sx": 80, "sy": -20, "txy": 30 }
```
