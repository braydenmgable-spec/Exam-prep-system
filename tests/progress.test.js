// node tests/progress.test.js: the two-day and provisional rules, no browser needed
const assert = require("assert");
global.window = {};
require("../app/progress.js");
const P = window.Progress;
const T = d => new Date(2026, 11, d, 12).getTime();
const w = (attempts, x = {}) => ({ attempts, help: [], ...x });
const ok = d => ({ correct: true, t: T(d) }), no = d => ({ correct: false, t: T(d) });
const sets = [
  { id: "a", topics: ["t"], problems: [{ id: "p1", kind: "solo" }, { id: "pr", kind: "pick", probe: true }] },
  { id: "b", topics: ["t"], problems: [{ id: "r1", kind: "solo", retests: ["a__p1"] }] },
  { id: "c", topics: ["t"], problems: [{ id: "r2", kind: "solo", retests: ["a__p1"] }] },
];
const miss = work => P.entries(sets, work).find(e => e.key === "a__p1");
const st = work => P.topics(sets, work).t?.status;
// misses
assert.equal(miss({ a__p1: w([no(1), ok(1)]) }).cold.length, 0);
assert.equal(miss({ a__p1: w([no(1)]), b__r1: w([ok(1)]) }).cold.length, 0, "same day doesn't count");
let W = { a__p1: w([no(1)]), b__r1: w([ok(2)]) };
assert.deepEqual([miss(W).cold.length, miss(W).cleared], [1, false]);
assert.equal(miss({ ...W, c__r2: w([ok(2)]) }).cleared, false, "two on one day is one day");
assert.equal(miss({ ...W, c__r2: w([ok(3)]) }).cleared, true);
assert.equal(miss({ ...W, c__r2: w([ok(3)], { help: [{ t: T(3) }] }) }).cleared, false, "help doesn't count");
assert.equal(miss({ ...W, c__r2: w([ok(3)], { score: 0.5, gradedAt: T(3) }) }).cleared, false, "lost credit doesn't count");
assert.equal(miss({ ...W, a__p1: w([no(1)], { cleared: true }) }).cleared, true, "items cleared before this rule stay cleared");
assert.equal(miss({ ...W, a__p1: w([no(1)], { reopenedAt: T(5) }), c__r2: w([ok(3)]) }).cleared, false);
// topics
assert.equal(st({ a__p1: w([ok(1)]) }), "provisional");
assert.equal(st({ a__p1: w([ok(1)]), b__r1: w([ok(1)]) }), "provisional");
assert.equal(st({ a__p1: w([ok(1)]), b__r1: w([ok(2)]) }), "done");
assert.equal(st({ a__p1: w([ok(1)]), b__r1: w([no(2)]) }), "reopened");
assert.equal(st({ a__p1: w([ok(1)]), b__r1: w([no(2)]), c__r2: w([ok(2)]) }), "provisional");
// probes and confidence
const pr = x => P.entries(sets, { a__pr: w([no(1)], x) });
assert.equal(pr({ confidence: 2 }).length, 0);
assert.equal(pr({ confidence: 5 })[0].confident, true);
assert.equal(st({ a__pr: w([ok(1)]) }), undefined, "a probe doesn't pass a topic");
// due
assert.deepEqual(P.due(sets, { a__p1: w([ok(1)]) }, T(1)).topics, []);
assert.deepEqual(P.due(sets, { a__p1: w([ok(1)]) }, T(2)).topics, ["t"]);
assert.equal(P.due(sets, { a__p1: w([no(1)]) }, T(1)).misses.length, 0);
assert.equal(P.due(sets, W, T(2)).misses.length, 0, "already passed today");
assert.equal(P.due(sets, W, T(3)).misses.length, 1);
console.log("progress rules ok");
