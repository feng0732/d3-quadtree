import assert from "node:assert";
import {it} from "vitest";
import {quadtree} from "d3-quadtree";

// Diagnostic characterization tests for the nearest-neighbor tie-break /
// max-distance boundary / non-finite-accessor behavior described in
// nearest-neighbor-diagnosis.md. These pin the ACTUAL behavior of src/find.js;
// they are characterization, not a request to change semantics.

const P = (id, x, y) => ({id, x, y});

function withOrderLog(q) {
  const order = [];
  q.x((d) => { order.push(d.id); return d.x; });
  q.y((d) => d.y);
  return order;
}

it("tie + exact max-distance boundary: distance === radius is excluded (strict <)", () => {
  // P=(4,3), Q=(3,4) from query (0,0): both d2 = 25 = 5^2 exactly.
  const q = quadtree(
    [P("P", 4, 3), P("Q", 3, 4)],
    (d) => d.x,
    (d) => d.y
  );
  const order = withOrderLog(q);

  // Pruning keeps boundary quads (strict-gap tests use > / <), so both leaves
  // are evaluated; the candidate comparison then rejects d2 === radius^2.
  assert.strictEqual(q.find(0, 0, 5), undefined);
  assert.deepStrictEqual(order, ["P", "Q"]);

  // One ULP/epsilon of headroom makes the first-visited tie candidate win;
  // the equal-distance second candidate is rejected by the strict update.
  order.length = 0;
  assert.strictEqual(q.find(0, 0, 5 + 1e-9).id, "P");
  assert.deepStrictEqual(order, ["P", "Q"]);

  // Without a radius the same first-visited candidate wins the tie.
  order.length = 0;
  assert.strictEqual(q.find(0, 0).id, "P");
  assert.deepStrictEqual(order, ["P", "Q"]);
});

it("tie-break follows traversal order: the winner flips when the query moves on the bisector", () => {
  // extent([[0,0],[3,3]]) settles to [[0,0],[4,4]]; midpoint (2,2).
  // A=(0,3) is root cell 2; B=(3,2) is root cell 3.
  const q = quadtree(undefined, (d) => d.x, (d) => d.y).extent([[0, 0], [3, 3]]);
  q.add(P("A", 0, 3));
  q.add(P("B", 3, 2));
  const order = withOrderLog(q);

  // Q1=(1,1): both d2 = 5; swap mask 0 -> stack order reaches A first.
  assert.strictEqual(q.find(1, 1).id, "A");
  assert.deepStrictEqual(order, ["A", "B"]);

  // Q2=(2,4): both d2 = 5; mask 3 swaps B's quad to the stack top.
  order.length = 0;
  assert.strictEqual(q.find(2, 4).id, "B");
  assert.deepStrictEqual(order, ["B", "A"]);

  // Fixed tree + fixed query is deterministic on replay.
  assert.strictEqual(q.find(1, 1).id, "A");
  assert.strictEqual(q.find(2, 4).id, "B");

  // The same order-driven flip holds with an explicit generous max radius.
  assert.strictEqual(q.find(1, 1, 100).id, "A");
  assert.strictEqual(q.find(2, 4, 100).id, "B");
});

it("coincident candidates form a chain and only the head (last inserted) is considered", () => {
  const insertedFirst = quadtree([P("first", 0, 0), P("second", 0, 0)], (d) => d.x, (d) => d.y);
  assert.strictEqual(insertedFirst.find(0, 0).id, "second"); // chain head

  const insertedReversed = quadtree([P("second", 0, 0), P("first", 0, 0)], (d) => d.x, (d) => d.y);
  assert.strictEqual(insertedReversed.find(0, 0).id, "first"); // insertion order flips the tie

  // radius = 0 with a point exactly at the query origin is still excluded.
  const origin = quadtree([P("origin", 0, 0)], (d) => d.x, (d) => d.y);
  assert.strictEqual(origin.find(0, 0, 0), undefined);
  assert.strictEqual(origin.find(0, 0, 1e-12).id, "origin");
});

it("non-finite accessor results are skipped, not thrown; callers get undefined or the valid winner", () => {
  // NaN accessor on the only candidate -> undefined, no exception.
  const nanOnly = quadtree([P("nan-only", 1, 0)], (d) => d.x, (d) => d.y);
  nanOnly.x(() => NaN);
  assert.strictEqual(nanOnly.find(0, 0, 10), undefined);

  // Infinity distance fails the strict test even with radius = Infinity.
  const infOnly = quadtree([P("inf-only", 1, 0)], (d) => d.x, (d) => d.y);
  infOnly.x(() => Infinity);
  assert.strictEqual(infOnly.find(0, 0, 10), undefined);
  assert.strictEqual(infOnly.find(0, 0), undefined);

  // A NaN candidate alongside a valid nearest returns the valid one.
  const mixed = quadtree([P("bad", 1, 0), P("good", 0, 0)], (d) => d.x, (d) => d.y);
  mixed.x((d) => (d.id === "bad" ? NaN : d.x));
  assert.strictEqual(mixed.find(0, 0, 10).id, "good");

  // A throwing accessor is not guarded inside find() -> propagates.
  const throwing = quadtree([P("thrower", 1, 0)], (d) => d.x, (d) => d.y);
  throwing.x(() => { throw new Error("accessor-boom"); });
  assert.throws(() => throwing.find(0, 0), /accessor-boom/);

  // NaN query coordinates disable every prune comparison -> full scan, undefined.
  const corners = quadtree(
    [P("c00", 0, 0), P("c10", 1, 0), P("c01", 0, 1), P("c11", 1, 1)],
    (d) => d.x,
    (d) => d.y
  );
  let calls = 0;
  corners.x((d) => { calls++; return d.x; });
  corners.y((d) => d.y);
  assert.strictEqual(corners.find(NaN, NaN), undefined);
  assert.strictEqual(calls, 4);
});
