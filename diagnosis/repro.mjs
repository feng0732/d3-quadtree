// nearest-neighbor tie-break / max-distance / non-finite-accessor diagnosis.
//
// Runs directly against the library source with zero dependencies:
//   node diagnosis/repro.mjs
//
// Every observed value printed below is produced by the REAL src/find.js
// implementation (only the coordinate accessors are wrapped to log the exact
// leaf-evaluation order along the query path).
import assert from "node:assert/strict";
import {quadtree} from "../src/index.js";

const P = (id, x, y) => ({id, x, y});
const line = (s) => console.log(s);

// Install logging accessors; `visits` records leaf ids in the exact order in
// which find() evaluates node.data (the _x accessor is read first per leaf).
function logVisits(q, xfn = (d) => d.x, yfn = (d) => d.y) {
  const visits = [];
  q.x((d) => { visits.push(d.id); return xfn(d); });
  q.y(yfn);
  return visits;
}

// Compact structural dump of the quadtree root (leaves carry a .next chain
// for exactly-coincident points).
function chainIds(leaf) {
  const ids = [];
  for (let n = leaf; n; n = n.next) ids.push(n.data.id);
  return ids.join(" → ");
}
function dump(n) {
  if (n == null) return "∅";
  if (!n.length) return `{${chainIds(n)}}`;
  return `[0:${dump(n[0])} | 1:${dump(n[1])} | 2:${dump(n[2])} | 3:${dump(n[3])}]`;
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`    assert OK: ${name}`); }
  catch (e) { failures++; console.error(`    assert FAIL: ${name}\n      ${e.message}`); }
}

console.log("==============================================================");
console.log(" d3-quadtree find() tie-break / max-radius / NaN-accessor");
console.log("==============================================================");

// ---------------------------------------------------------------------------
// S1. Two equidistant candidates, max distance set to the EXACT tie distance.
//     P=(4,3) and Q=(3,4), query O=(0,0): both d2 = 25 = 5^2 exactly.
// ---------------------------------------------------------------------------
console.log("\n[S1] exact boundary: two equidistant points at distance 5, radius=5");
const qb = quadtree([P("P(4,3)", 4, 3), P("Q(3,4)", 3, 4)], (d) => d.x, (d) => d.y);
console.log("  extent =", JSON.stringify(qb.extent()), " (midpoint 4,4)");
console.log("  root   =", dump(qb.root()));
const vb = logVisits(qb);

vb.length = 0;
const rExact = qb.find(0, 0, 5);
const orderExact = [...vb];
console.log(`  find(0,0,5)        -> ${rExact === undefined ? "undefined" : rExact.id}   leaf-order: ${orderExact.join(" > ")}`);

vb.length = 0;
const rEps = qb.find(0, 0, 5 + 1e-9);
const orderEps = [...vb];
console.log(`  find(0,0,5+1e-9)  -> ${rEps && rEps.id}   leaf-order: ${orderEps.join(" > ")}`);

vb.length = 0;
const rInf = qb.find(0, 0);
const orderInf = [...vb];
console.log(`  find(0,0) [no r]  -> ${rInf && rInf.id}   leaf-order: ${orderInf.join(" > ")}`);

check("radius === tie distance excludes BOTH boundary candidates (undefined)", () => {
  assert.equal(rExact, undefined);
  assert.deepEqual(orderExact, ["P(4,3)", "Q(3,4)"]); // boundary quads ARE visited
});
check("radius strictly greater than tie distance keeps first-visited tie winner P", () => {
  assert.equal(rEps.id, "P(4,3)");
  assert.deepEqual(orderEps, ["P(4,3)", "Q(3,4)"]); // Q evaluated then tie-rejected
});
check("no radius: first-visited tie candidate P wins, Q is tie-rejected", () => {
  assert.equal(rInf.id, "P(4,3)");
  assert.deepEqual(orderInf, ["P(4,3)", "Q(3,4)"]);
});
check("S1 deterministic across repeated calls", () => {
  assert.equal(qb.find(0, 0, 5), undefined);
  assert.equal(qb.find(0, 0, 5 + 1e-9).id, "P(4,3)");
});

// ---------------------------------------------------------------------------
// S2. Same tree, same two equidistant candidates; moving the query along the
//     perpendicular bisector changes the closest-quadrant-first swap mask,
//     so the tie winner flips.
//     extent([[0,0],[3,3]]) settles to extent [[0,0],[4,4]], midpoint (2,2).
//     A=(0,3) -> root cell 2; B=(3,2) -> root cell 3.
//     Q1=(1,1): d2(A)=d2(B)=5, mask 0 -> pop order reaches A first.
//     Q2=(2,4): d2(A)=d2(B)=5, mask 3 -> swap brings B's quad to top.
// ---------------------------------------------------------------------------
console.log("\n[S2] same tree, same tie pair, query moves on the bisector -> winner flips");
const qf = quadtree(undefined, (d) => d.x, (d) => d.y).extent([[0, 0], [3, 3]]);
qf.add(P("A(0,3)", 0, 3));
qf.add(P("B(3,2)", 3, 2));
console.log("  extent =", JSON.stringify(qf.extent()), " (midpoint 2,2)");
console.log("  root   =", dump(qf.root()));
const vf = logVisits(qf);

vf.length = 0;
const f1 = qf.find(1, 1);
const orderF1 = [...vf];
console.log(`  Q=(1,1) d2(A)=5 d2(B)=5 mask=0 -> winner ${f1.id}   leaf-order: ${orderF1.join(" > ")}`);

vf.length = 0;
const f2 = qf.find(2, 4);
const orderF2 = [...vf];
console.log(`  Q=(2,4) d2(A)=5 d2(B)=5 mask=3 -> winner ${f2.id}   leaf-order: ${orderF2.join(" > ")}`);

check("Q1=(1,1): traversal reaches A (cell 2) before B (cell 3)", () => {
  assert.equal(f1.id, "A(0,3)");
  assert.deepEqual(orderF1, ["A(0,3)", "B(3,2)"]);
});
check("Q2=(2,4): closest-first swap puts B (cell 3) first", () => {
  assert.equal(f2.id, "B(3,2)");
  assert.deepEqual(orderF2, ["B(3,2)", "A(0,3)"]);
});
check("S2 replay is deterministic for each fixed query", () => {
  assert.equal(qf.find(1, 1).id, "A(0,3)");
  assert.equal(qf.find(2, 4).id, "B(3,2)");
});
check("S2 flip is unchanged when an explicit generous max radius is set", () => {
  assert.equal(qf.find(1, 1, 100).id, "A(0,3)");
  assert.equal(qf.find(2, 4, 100).id, "B(3,2)");
});

// ---------------------------------------------------------------------------
// S3. Exactly coincident candidates share one leaf linked list; find() only
//     evaluates the head (= most recently inserted). Reversing insertion
//     order flips the winner although distances are identical.
// ---------------------------------------------------------------------------
console.log("\n[S3] coincident candidates: only the chain head is evaluated");
const qc1 = quadtree(["first", "second"].map((id) => P(id, 0, 0)), (d) => d.x, (d) => d.y);
console.log("  insert [first, second] root chain:", dump(qc1.root()), " data() order:", qc1.data().map((d) => d.id).join(" → "));
const c1 = qc1.find(0, 0);
console.log(`  find(0,0) -> ${c1.id} (head = last inserted)`);

const qc2 = quadtree(["second", "first"].map((id) => P(id, 0, 0)), (d) => d.x, (d) => d.y);
console.log("  insert [second, first] root chain:", dump(qc2.root()));
const c2 = qc2.find(0, 0);
console.log(`  find(0,0) -> ${c2.id} (insertion order reversed -> winner flips)`);

const qz = quadtree([P("origin", 0, 0)], (d) => d.x, (d) => d.y);
const z0 = qz.find(0, 0, 0);
const zEps = qz.find(0, 0, 1e-12);
console.log(`  coincident point, find(0,0,0)      -> ${z0 === undefined ? "undefined" : z0.id} (radius 0 strict)`);
console.log(`  coincident point, find(0,0,1e-12) -> ${zEps && zEps.id}`);

check("coincident tie winner = last inserted (chain head)", () => assert.equal(c1.id, "second"));
check("reversing insertion order reverses the coincident winner", () => assert.equal(c2.id, "first"));
check("radius=0 excludes even a point exactly at the query origin", () => assert.equal(z0, undefined));
check("tiny positive radius accepts the origin-coincident point", () => assert.equal(zEps.id, "origin"));

// ---------------------------------------------------------------------------
// S4. Coordinate accessor returns non-finite values at query time.
// ---------------------------------------------------------------------------
console.log("\n[S4] accessor returns non-finite values");

// S4.1 accessor -> NaN for the only candidate
const qn = quadtree([P("nan-only", 1, 0)], (d) => d.x, (d) => d.y);
qn.x(() => NaN);
const rn = qn.find(0, 0, 10);
console.log("  NaN accessor, sole candidate, find(0,0,10) ->", rn === undefined ? "undefined (no throw)" : rn.id);
check("NaN accessor candidate is silently skipped -> undefined", () => assert.equal(rn, undefined));

// S4.2 accessor -> +Infinity, with finite radius and with no radius
const qi = quadtree([P("inf-only", 1, 0)], (d) => d.x, (d) => d.y);
qi.x(() => Infinity);
const riFinite = qi.find(0, 0, 10);
const riNone = qi.find(0, 0);
console.log("  +Inf accessor, find(0,0,10) ->", riFinite === undefined ? "undefined" : riFinite.id,
            " | find(0,0) ->", riNone === undefined ? "undefined" : riNone.id);
check("Infinity d2 fails strict comparison even when radius is Infinity", () => {
  assert.equal(riFinite, undefined);
  assert.equal(riNone, undefined);
});

// S4.3 all accessors NaN on a 4-leaf tree: no bound ever tightens -> full scan
const corners = [P("c00", 0, 0), P("c10", 1, 0), P("c01", 0, 1), P("c11", 1, 1)];
const qa = quadtree(corners, (d) => d.x, (d) => d.y);
let leafCalls = 0;
qa.x(() => { leafCalls++; return NaN; });
qa.y(() => NaN);
const ra = qa.find(0.5, 0.5);
console.log(`  all-NaN accessor, 4-leaf tree, find(0.5,0.5) -> ${ra === undefined ? "undefined" : ra.id}; leaf accessor calls = ${leafCalls} (full traversal)`);
check("all-NaN accessor => undefined and every leaf visited (no pruning tightening)", () => {
  assert.equal(ra, undefined);
  assert.equal(leafCalls, 4);
});

// S4.4 one NaN candidate + one valid candidate: valid winner returned, no error
const qm = quadtree([P("bad", 1, 0), P("good", 0, 0)], (d) => d.x, (d) => d.y);
qm.x((d) => (d.id === "bad" ? NaN : d.x));
const rm = qm.find(0, 0, 10);
console.log("  mixed [NaN 'bad' @(1,0), valid 'good' @(0,0)] find(0,0,10) ->", rm && rm.id);
check("non-finite candidate is skipped; valid nearest is returned", () => assert.equal(rm.id, "good"));
check("tree state is not corrupted by the NaN query", () => assert.equal(qm.find(0, 0, 10).id, "good"));

// S4.5 accessor that throws: no guard in find() -> exception reaches caller
const qt = quadtree([P("thrower", 1, 0)], (d) => d.x, (d) => d.y);
qt.x(() => { throw new Error("accessor-boom"); });
let thrown = null;
try { qt.find(0, 0); } catch (e) { thrown = e.message; }
console.log("  throwing accessor -> caller observes exception:", thrown);
check("a throwing accessor propagates (find has no try/catch)", () => assert.equal(thrown, "accessor-boom"));

// S4.6 Non-finite QUERY coordinates: every prune comparison is false
// (NaN comparisons), so no quad is ever pruned -> full traversal, undefined.
const qnq = quadtree(corners, (d) => d.x, (d) => d.y);
let qCalls = 0;
qnq.x((d) => { qCalls++; return d.x; });
qnq.y((d) => d.y);
const rNaNQ = qnq.find(Number.NaN, Number.NaN);
console.log(`  find(NaN,NaN) on 4-leaf tree -> ${rNaNQ === undefined ? "undefined" : rNaNQ.id}; leaf calls = ${qCalls} (pruning disabled by NaN)`);
check("NaN query args disable pruning and return undefined after full scan", () => {
  assert.equal(rNaNQ, undefined);
  assert.equal(qCalls, 4);
});

console.log("\n==============================================================");
if (failures === 0) {
  console.log(" ALL CHECKS PASSED");
} else {
  console.log(` ${failures} CHECK(S) FAILED`);
  process.exitCode = 1;
}
console.log("==============================================================");
