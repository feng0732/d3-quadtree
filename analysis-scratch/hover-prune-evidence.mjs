// Evidence generator for visit-pruning.md
// Runs against the actual src/ ESM implementation (no build needed).
import {quadtree} from "../src/index.js";

const line = (s = "") => console.log(s);
const bstr = b => `[${b[0]}, ${b[1]}, ${b[2]}, ${b[3]}]`;
const pad = (s, n) => String(s).padEnd(n);

// ---------------------------------------------------------------------------
// Tree T: non-square *requested* extent + six points, several empty quadrants
// ---------------------------------------------------------------------------
const T_POINTS = [
  {id: "P1", x: 1, y: 1},
  {id: "P2", x: 3, y: 3},
  {id: "P3", x: 6, y: 1},
  {id: "P4", x: 6, y: 6},
  {id: "P5", x: 4, y: 4}, // exactly on root mid-cross (4,4)
  {id: "P7", x: 7, y: 7},
];
const T = quadtree(undefined, d => d.x, d => d.y)
  .extent([[0, 0], [7, 6]]) // deliberately non-square input (7 x 6)
  .addAll(T_POINTS);

line("=".repeat(78));
line("SECTION 1 — TREE T CONSTRUCTION");
line("=".repeat(78));
line(`requested extent : [[0,0],[7,6]]  (non-square)`);
line(`actual extent()  : ${JSON.stringify(T.extent())}`);
line(`root is array?   : ${Array.isArray(T.root())}  (internal node)`);

// Structural walk that assigns the exact callback bounds of every node.
function walkRows(q) {
  const rows = [];
  const walk = (node, x0, y0, x1, y1, depth, path) => {
    if (!node) return;
    if (!node.length) {
      rows.push({depth, path, kind: "leaf", node, cell: [x0, y0, x1, y1], id: node.data.id});
      return;
    }
    const slots = [0, 1, 2, 3].map(i => node[i] ? (node[i].length ? "I" : "L") : "·");
    rows.push({depth, path, kind: "internal", node, cell: [x0, y0, x1, y1], slots});
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    if (node[0]) walk(node[0], x0, y0, xm, ym, depth + 1, path + ".0");
    if (node[1]) walk(node[1], xm, y0, x1, ym, depth + 1, path + ".1");
    if (node[2]) walk(node[2], x0, ym, xm, y1, depth + 1, path + ".2");
    if (node[3]) walk(node[3], xm, ym, x1, y1, depth + 1, path + ".3");
  };
  walk(q.root(), q._x0, q._y0, q._x1, q._y1, 0, "R");
  return rows;
}

const rows = walkRows(T);
line("\nStructure / callback-bound table in visit POP order (slot order 0→1→2→3):");
line(pad("#", 3) + pad("path", 8) + pad("depth", 6) + pad("kind", 9) + pad("slots[0..3]", 13) + "callback bounds (x0,y0,x1,y1)  data");
rows.forEach((r, i) => {
  const slotStr = r.kind === "internal" ? r.slots.join(" ") : "-";
  line(pad(i + 1, 3) + pad(r.path, 8) + pad(r.depth, 6) + pad(r.kind, 9) + pad(slotStr, 13) + bstr(r.cell) + (r.id ? `   ${r.id} @(${r.node.data.x},${r.node.data.y})` : ""));
});

line("\nASCII structure (· = empty quadrant slot, never receives a callback):");
line(`R internal ${bstr([T._x0,T._y0,T._x1,T._y1])}`);
line(`├─[0] C internal [0,0,4,4]  slots: [0]=P1 leaf [0,0,2,2]; [1]=·; [2]=·; [3]=P2 leaf [2,2,4,4]`);
line(`├─[1] P3 leaf   [4,0,8,4]  point (6,1)`);
line(`├─[2] · EMPTY              (no node, no callback)`);
line(`└─[3] A internal [4,4,8,8] slots: [0]=P5 leaf [4,4,6,6] (4,4); [1]=·; [2]=·; [3]=B internal [6,6,8,8]`);
line(`                                B slots: [0]=P4 leaf [6,6,7,7] (6,6); [1]=·; [2]=·; [3]=P7 leaf [7,7,8,8] (7,7)`);

// Exact stack-event replica of src/visit.js (same push order 3,2,1,0) to make
// the LIFO ordering observable.
line("\nStack events (line-for-line algorithm of src/visit.js; PUSH order is source order):");
{
  const quads = [];
  let node = T._root;
  if (node) quads.push({node, x0: T._x0, y0: T._y0, x1: T._x1, y1: T._y1});
  let popNo = 0;
  let q;
  while ((q = quads.pop())) {
    popNo++;
    line(`  POP #${popNo} callback bounds ${bstr([q.x0,q.y0,q.x1,q.y1])} node=${q.node.length ? "INTERNAL" : q.node.data.id}`);
    if (q.node.length) { // unpruned trace: the logging callback returns falsy, so visit pushes children
      const xm = (q.x0 + q.x1) / 2, ym = (q.y0 + q.y1) / 2;
      const pushes = [
        [3, q.node[3], [xm, ym, q.x1, q.y1]],
        [2, q.node[2], [q.x0, ym, xm, q.y1]],
        [1, q.node[1], [xm, q.y0, q.x1, ym]],
        [0, q.node[0], [q.x0, q.y0, xm, ym]],
      ];
      for (const [i, child, b] of pushes) {
        if (child) { quads.push({node: child, x0: b[0], y0: b[1], x1: b[2], y1: b[3]}); line(`      PUSH slot[${i}] bounds ${bstr(b)} -> ${child.length ? "INTERNAL" : child.data.id}`); }
        else line(`      skip  slot[${i}] = undefined (empty quadrant)`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Hover engine: real q.visit + pluggable pruning callback + leaf selection
// ---------------------------------------------------------------------------
const soundPrune = (cell, box) =>
  cell[0] > box[2] || cell[1] > box[3] || cell[2] < box[0] || cell[3] < box[1]; // strict, mirrors src/find.js:29-33
const nonStrictPrune = (cell, box) =>
  cell[0] >= box[2] || cell[1] >= box[3] || cell[2] <= box[0] || cell[3] <= box[1];
const containmentPrune = (cell, hx, hy) =>
  !(cell[0] <= hx && hx < cell[2] && cell[1] <= hy && hy < cell[3]);

function collectLeafIds(node, out = []) {
  if (!node) return out;
  if (!node.length) { out.push(node.data.id); return out; }
  for (let i = 0; i < 4; i++) collectLeafIds(node[i], out);
  return out;
}

// Run hover; pruneFn(cell, ctx) returning true is the visit callback's return.
function hover(q, hx, hy, r, pruneFn, select = (p, hx, hy, r) => (p.x - hx) ** 2 + (p.y - hy) ** 2 <= r * r) {
  const box = [hx - r, hy - r, hx + r, hy + r];
  const calls = [];
  const candidates = [];
  q.visit((node, x0, y0, x1, y1) => {
    const cell = [x0, y0, x1, y1];
    const internal = !!node.length;
    const id = internal ? null : node.data.id;
    let prune = false;
    let why = "";
    if (pruneFn) {
      const res = pruneFn(cell, {box, hx, hy, r, internal, node});
      prune = !!(res && res.prune);
      why = res && res.why;
    }
    calls.push({cell, internal, id, prune, why});
    if (prune) return true; // <-- the contract: truthy return stops descent
    if (!internal && select(node.data, hx, hy, r)) candidates.push(id);
    return false;
  });
  return {calls, candidates: candidates.sort(), box};
}

line("\n" + "=".repeat(78));
line("SECTION 2 — HOVER H1: cursor (2.5,2.5), radius r=1, SOUND strict AABB prune");
line("=".repeat(78));
const H1 = hover(T, 2.5, 2.5, 1, (cell, ctx) => {
  const p = soundPrune(cell, ctx.box);
  return {prune: p, why: p ? "cell strictly disjoint from radius AABB" : "overlaps AABB"};
});
line(`radius AABB box = ${bstr(H1.box)}`);
line(pad("#", 3) + pad("callback node", 10) + pad("internal?", 10) + "bounds".padEnd(22) + "prune?  decision / reason");
H1.calls.forEach((c, i) => {
  const name = c.internal ? "INTERNAL" : c.id;
  const dec = c.prune
    ? `RETURN true  -> ${c.internal ? "SKIP all children" : "leaf (no children)"}; ${c.why}`
    : `return false -> ${c.internal ? "push slots 3,2,1,0 (present only)" : "leaf tested by distance"}; ${c.why}`;
  line(pad(i + 1, 3) + pad(name, 10) + pad(c.internal ? "yes" : "no", 10) + bstr(c.cell).padEnd(22) + dec);
});
line(`\nCallbacks fired with pruning : ${H1.calls.length} (full unpruned tree has ${rows.length} nodes)`);
const prunedInternal = H1.calls.filter(c => c.prune && c.internal);
for (const c of prunedInternal) {
  const subtreeIds = collectLeafIds(T.root() && findNode(T, c.cell));
  line(`Pruned internal cell ${bstr(c.cell)}: subtree points = ${JSON.stringify(subtreeIds)}`);
}
function findNode(q, target) {
  let found = null;
  const walk = (n, x0,y0,x1,y1) => {
    if (!n || found) return;
    if (bstr([x0,y0,x1,y1]) === bstr(target)) { found = n; return; }
    if (n.length) {
      const xm=(x0+x1)/2, ym=(y0+y1)/2;
      walk(n[0],x0,y0,xm,ym); walk(n[1],xm,y0,x1,ym);
      walk(n[2],x0,ym,xm,y1); walk(n[3],xm,ym,x1,y1);
    }
  };
  walk(q.root(), q._x0,q._y0,q._x1,q._y1);
  return found;
}
const truthH1 = hover(T, 2.5, 2.5, 1, null);
line(`\nGround-truth candidates (no pruning, radial d<=r) : ${JSON.stringify(truthH1.candidates)}`);
line(`Pruned   candidates (strict sound prune)           : ${JSON.stringify(H1.candidates)}`);
line(`Candidate sets equal? ${JSON.stringify(truthH1.candidates) === JSON.stringify(H1.candidates)}`);
const skippedCallbackCount = rows.length - H1.calls.length;
line(`Callback invocations avoided by pruning            : ${skippedCallbackCount} (the whole A subtree below the pruned A callback: B + P5 + P4 + P7)`);

// ---------------------------------------------------------------------------
// Section 2B: exact scenario from test/visit-test.js "does not recurse if the
// callback returns truthy" — the library-locked pruning contract
// ---------------------------------------------------------------------------
line("\n" + "=".repeat(78));
line("SECTION 2B — OFFICIAL test/visit-test.js PRUNING SCENARIO (return x0 > 0)");
line("=".repeat(78));
const O = quadtree().extent([[0, 0], [960, 960]]).addAll([[100, 100], [700, 700], [800, 800]]);
line(`extent() = ${JSON.stringify(O.extent())}`);
walkRows(O).forEach((r, i) => {
  const slotStr = r.kind === "internal" ? r.slots.join(" ") : "-";
  const label = r.kind === "leaf" ? `point=${JSON.stringify(r.node.data)}` : "";
  line(pad(i + 1, 3) + pad(r.path, 8) + pad(r.kind, 9) + pad(slotStr, 13) + bstr(r.cell) + "   " + label);
});
const oTrace = [];
O.visit(function(node, x0, y0, x1, y1) { oTrace.push([x0, y0, x1, y1]); return x0 > 0; });
line("pruned trace (callback returns x0 > 0):");
oTrace.forEach(t => line("  " + JSON.stringify(t)));
const oExpect = [[0, 0, 1024, 1024], [0, 0, 512, 512], [512, 512, 1024, 1024]];
line(`matches test/visit-test.js expected trace: ${JSON.stringify(oTrace) === JSON.stringify(oExpect)}`);

// ---------------------------------------------------------------------------
// Tree U: minimal tangent tree for boundary-at-tangency experiment
// ---------------------------------------------------------------------------
const U_POINTS = [
  {id: "A", x: 0, y: 0},
  {id: "B", x: 1, y: 1},
  {id: "T", x: 2, y: 1}, // on internal midline x=2 -> routed to slot 1 (min edge x0=2)
  {id: "F", x: 3, y: 3},
];
const U = quadtree(undefined, d => d.x, d => d.y).extent([[0, 0], [3, 3]]).addAll(U_POINTS);

line("\n" + "=".repeat(78));
line("SECTION 3 — TANGENCY TREE U: inclusive hover RECTANGLE W=[0,0,2,2]");
line("=".repeat(78));
line(`actual extent() = ${JSON.stringify(U.extent())} (requested [[0,0],[3,3]])`);
const uRows = walkRows(U);
uRows.forEach((r, i) => {
  const slotStr = r.kind === "internal" ? r.slots.join(" ") : "-";
  line(pad(i + 1, 3) + pad(r.path, 8) + pad(r.kind, 9) + pad(slotStr, 13) + bstr(r.cell) + (r.id ? `   ${r.id} @(${r.node.data.x},${r.node.data.y})` : ""));
});
const W = [0, 0, 2, 2]; // inclusive selection rectangle (preview box)
const rectSelect = (p) => p.x >= W[0] && p.x <= W[2] && p.y >= W[1] && p.y <= W[3];
function rectHover(q, W, pruneKind) {
  const calls = [];
  const candidates = [];
  q.visit((node, x0, y0, x1, y1) => {
    const cell = [x0, y0, x1, y1];
    const internal = !!node.length;
    let prune = false;
    if (pruneKind === "strict") prune = soundPrune(cell, W);
    if (pruneKind === "nonstrict") prune = nonStrictPrune(cell, W);
    calls.push({cell, internal, id: internal ? null : node.data.id, prune});
    if (prune) return true;
    if (!internal && rectSelect(node.data)) candidates.push(node.data.id);
    return false;
  });
  return {calls, candidates: candidates.sort()};
}
const uFull = rectHover(U, W, null);
const uStrict = rectHover(U, W, "strict");
const uNonStrict = rectHover(U, W, "nonstrict");
line(`\nSelection rule: inclusive point-in-rect ${bstr(W)}`);
line(`Full visit candidates                 : ${JSON.stringify(uFull.candidates)}`);
line(`Strict (find.js-style) prune candidates: ${JSON.stringify(uStrict.candidates)}  equal=${JSON.stringify(uStrict.candidates)===JSON.stringify(uFull.candidates)}`);
line(`Non-strict (<=,>= tangent=disjoint)    : ${JSON.stringify(uNonStrict.candidates)}  equal=${JSON.stringify(uNonStrict.candidates)===JSON.stringify(uFull.candidates)}`);
line(`\nTrace for NON-STRICT prune (note R[1] cell [2,0,4,2] touches W at x=2):`);
uNonStrict.calls.forEach((c, i) => {
  line(pad(i + 1, 3) + pad(c.internal ? "INTERNAL" : c.id, 10) + bstr(c.cell).padEnd(22) + (c.prune ? "RETURN true -> subtree skipped" : "visited"));
});
line(`\nPredicate truth table for tangent cell C=[2,0,4,2] vs W=[0,0,2,2]:`);
line(`  strict reject clauses (src/find.js):  C.x0(2) > W.x1(2) -> ${2 > 2};  C.x1(4) < W.x0(0) -> ${4 < 0};  C.y0(0) > W.y1(2) -> ${0 > 2};  C.y1(2) < W.y0(0) -> ${2 < 0}  => rejected=${soundPrune([2,0,4,2], W)} (tangent VISITED)`);
line(`  non-strict variant:                   C.x0(2) >= W.x1(2) -> ${2 >= 2}  => pruned=${nonStrictPrune([2,0,4,2], W)} (tangent SKIPPED; T=(2,1) lost)`);

// ---------------------------------------------------------------------------
// Experiment D: unsound cursor-containment prune with radius preview on T
// ---------------------------------------------------------------------------
line("\n" + "=".repeat(78));
line("SECTION 4 — UNSOUND prune on T: cursor H=(2,2), radius r=2, prune = 'cell contains cursor'");
line("=".repeat(78));
const D = hover(T, 2, 2, 2, (cell, ctx) => ({prune: containmentPrune(cell, ctx.hx, ctx.hy), why: "cursor not in cell half-open box"}));
const Dtruth = hover(T, 2, 2, 2, null);
line(`Ground-truth radial candidates d<=2 : ${JSON.stringify(Dtruth.candidates)}`);
line(`Containment-pruned candidates       : ${JSON.stringify(D.candidates)}`);
line(`Lost candidates                     : ${JSON.stringify(Dtruth.candidates.filter(id => !D.candidates.includes(id)))}`);
D.calls.forEach((c, i) => {
  const name = c.internal ? "INTERNAL" : c.id;
  line(pad(i + 1, 3) + pad(name, 10) + bstr(c.cell).padEnd(22) + (c.prune ? "RETURN true -> skipped" : "visited"));
});
line(`Key: P1=(1,1) lives in leaf cell [0,0,2,2]; cursor (2,2) is that cell's top-right`);
line(`corner; half-open test 'x0<=hx<x1' gives 2<2 = false, so the cell is pruned even`);
line(`though P1 is at distance sqrt(2) <= 2 from the cursor.`);

// ---------------------------------------------------------------------------
// Experiment E: deterministic randomized sweep over many hover probes
// ---------------------------------------------------------------------------
line("\n" + "=".repeat(78));
line("SECTION 5 — RANDOMIZED SWEEP (300 probes per tree, deterministic seed)");
line("=".repeat(78));
function mulberry32(seed) { return function() { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function sweep(q, xmin, xmax, ymin, ymax, seed) {
  const rnd = mulberry32(seed);
  let soundMismatch = 0, containMismatch = 0, nonStrictMismatch = 0;
  let containLostIds = new Set(), nonStrictLostIds = new Set();
  let containProbesAffected = 0, nonStrictProbesAffected = 0;
  for (let k = 0; k < 300; k++) {
    const hx = xmin + rnd() * (xmax - xmin);
    const hy = ymin + rnd() * (ymax - ymin);
    const r = 0.2 + rnd() * 2.5;
    const gt = hover(q, hx, hy, r, null).candidates;
    const s = hover(q, hx, hy, r, (cell, ctx) => ({prune: soundPrune(cell, ctx.box)})).candidates;
    if (JSON.stringify(s) !== JSON.stringify(gt)) soundMismatch++;
    const cp = hover(q, hx, hy, r, (cell, ctx) => ({prune: containmentPrune(cell, ctx.hx, ctx.hy)})).candidates;
    if (JSON.stringify(cp) !== JSON.stringify(gt)) {
      containMismatch++;
      if (cp.length < gt.length) {
        containProbesAffected++;
        gt.forEach(id => { if (!cp.includes(id)) containLostIds.add(id); });
      }
    }
    const ns = hover(q, hx, hy, r, (cell, ctx) => ({prune: nonStrictPrune(cell, ctx.box)})).candidates;
    if (JSON.stringify(ns) !== JSON.stringify(gt)) {
      nonStrictMismatch++;
      if (ns.length < gt.length) {
        nonStrictProbesAffected++;
        gt.forEach(id => { if (!ns.includes(id)) nonStrictLostIds.add(id); });
      }
    }
  }
  return {soundMismatch, containMismatch, containProbesAffected, containLost: [...containLostIds].sort(),
          nonStrictMismatch, nonStrictProbesAffected, nonStrictLost: [...nonStrictLostIds].sort()};
}
const sweepT = sweep(T, 0, 8, 0, 8, 497);
line("Tree T (world 8x8, 6 points):");
line(`  sound strict prune  : candidate-set mismatches vs full visit = ${sweepT.soundMismatch}/300`);
line(`  containment prune    : mismatches=${sweepT.containMismatch}/300, probes with lost candidates=${sweepT.containProbesAffected}, ids ever lost=${JSON.stringify(sweepT.containLost)}`);
line(`  non-strict AABB prune: mismatches=${sweepT.nonStrictMismatch}/300, probes with lost candidates=${sweepT.nonStrictProbesAffected}, ids ever lost=${JSON.stringify(sweepT.nonStrictLost)}`);
const sweepU = sweep(U, 0, 4, 0, 4, 498);
line("Tree U (world 4x4, 4 points):");
line(`  sound strict prune  : candidate-set mismatches vs full visit = ${sweepU.soundMismatch}/300`);
line(`  containment prune    : mismatches=${sweepU.containMismatch}/300, probes with lost candidates=${sweepU.containProbesAffected}, ids ever lost=${JSON.stringify(sweepU.containLost)}`);
line(`  non-strict AABB prune: mismatches=${sweepU.nonStrictMismatch}/300, probes with lost candidates=${sweepU.nonStrictProbesAffected}, ids ever lost=${JSON.stringify(sweepU.nonStrictLost)}`);

// ---------------------------------------------------------------------------
// Section 6: non-square / tangent extent normalization probes
// ---------------------------------------------------------------------------
line("\n" + "=".repeat(78));
line("SECTION 6 — EXTENT NORMALIZATION: non-square inputs and tangent corners");
line("=".repeat(78));
const extentCases = [
  ["extent([[0,0],[7,6]])", q => q.extent([[0, 0], [7, 6]])],
  ["extent([[0,0],[1920,1080]])", q => q.extent([[0, 0], [1920, 1080]])],
  ["extent([[10,20],[100,80]])", q => q.extent([[10, 20], [100, 80]])],
  ["extent([[-100,-50],[1920,1080]])", q => q.extent([[-100, -50], [1920, 1080]])],
  ["extent([[0,0],[1,1]])  (corner exactly on high edge)", q => q.extent([[0, 0], [1, 1]])],
  ["extent([[0,0],[0.999,0.999]]) (corner inside high edge)", q => q.extent([[0, 0], [0.999, 0.999]])],
];
for (const [label, build] of extentCases) {
  const q = build(quadtree());
  const e = q.extent();
  const w = e[1][0] - e[0][0], h = e[1][1] - e[0][1];
  line(`${pad(label, 52)} -> ${JSON.stringify(e)}  side=${w} x ${h} square=${w === h}`);
}
const auto = quadtree([[0, 0], [1920, 1080]]);
line(`${pad("quadtree([[0,0],[1920,1080]]) (addAll auto-cover)", 52)} -> ${JSON.stringify(auto.extent())}  (same squaring path)`);

// Boundary-contract facts about insertion and reported cells
line("\nInsertion/cover boundary facts (why reported cells always contain data):");
const lone = quadtree().add([500.7, 500.3]);
line(`  quadtree().add([500.7,500.3]) extent = ${JSON.stringify(lone.extent())};`);
lone.visit((n, x0, y0, x1, y1) => line(`    sole callback (root is a leaf) bounds=${bstr([x0,y0,x1,y1])} data=${JSON.stringify(n.data)} -> point inside its unit floor-cell`));
const preset = quadtree().extent([[0, 0], [100, 100]]);
line(`  after extent([[0,0],[100,100]]) extent = ${JSON.stringify(preset.extent())} (corner 100 sits on high edge -> squared to 128)`);
preset.add([500, 500]);
line(`  after .add([500,500]) the exported add() first calls cover(x,y) (src/add.js:4); extent now = ${JSON.stringify(preset.extent())}`);
preset.visit((n, x0, y0, x1, y1) => { if (!n.length) line(`    root leaf callback bounds=${bstr([x0,y0,x1,y1])} data=${JSON.stringify(n.data)} -> cover grew the square to contain the point`); });
line(`  => Public add/addAll paths cover all inserted points first; visit boundaries are subdivision cells (often much`);
line(`     larger than the point), never tight point bounds. A consumer that builds its OWN tree via raw internals or`);
line(`     assumes the requested rectangular extent equals the callback root bounds can violate this invariant.`);

line("\nDONE.");
