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
| `solution[]` | all | Shown after a correct answer or a reveal |

## Figures

### Plots: `{"gen": "plot", ...}`

```json
{ "gen": "plot", "x": [0, 10], "y": [0, 25], "xlabel": "time t (s)", "ylabel": "Q",
  "series": [{ "fn": "20*exp(-x/3)" }, { "pts": [[0, 2], [5, 9], [10, 14]], "dash": "5 4" }],
  "points": [{ "x": 3, "y": 7.36, "label": "A" }],
  "hlines": [{ "y": 5, "label": "Q = 5" }], "vlines": [{ "x": 3 }],
  "regions": [{ "x": [6, 10], "label": "steady" }], "xlog": false, "ylog": false }
```

`fn` may use only `x`, numbers, `+ - * / % ( )` and Math names (`sin`, `exp`, `log10`, `sqrt`, `pow`, `PI`, …). Anything else is rejected, so a shared set file can't run code. The plot area spans x 64 → W−24 and y 30 → H−48 (default W = 560, H = 320). Use those numbers to place diagram targets on a plot.

### Drawings: `{"w": W, "h": H, "alt": "...", "items": [...]}`

| Item | Fields |
|---|---|
| `line` | `x1 y1 x2 y2`, `c?`, `w?`, `dash?` |
| `arrow` | `x1 y1 x2 y2`, `c?`, `both?` |
| `poly` | `pts: [[x,y],…]`, `closed?`, `fill?`, `c?`, `dash?` |
| `rect` | `x y w h`, `fill?`, `c?` |
| `circle` | `x y r`, `fill?`, `c?` |
| `text` | `x y v`, `s?` (size), `a?` (`start`/`middle`/`end`), `b?` (bold), `c?` |
| `dim` | `x1 y1 x2 y2 v`, `side?` (`below`/`left`): a dimension line with ticks |
| `curvedArrow` | `x y ry`, `rx?`, `dir?` (`1`/`-1`): moments and rotation |

Colors: `fg`, `muted`, `accent`, `red`, `green`, `warm`, `fill`, `paper`, `grid`.

### Adding a generator

For a figure a course uses over and over (a circuit, a phase diagram, a free-body diagram), register a generator that turns a short spec into items:

```js
Figures.register("beam", s => ({ w: 560, h: 200, items: [ /* ... */ ] }));
// then in a set: "figure": { "gen": "beam", "L": 12, "loads": [...] }
```
