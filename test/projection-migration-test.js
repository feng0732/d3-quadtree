import assert from "node:assert";
import {it} from "vitest";
import {quadtree} from "d3-quadtree";

// A map editor that switches projection keeps one quadtree per layer. The
// switch does two independent things:
//
//   1. it replaces the coordinate accessors (quadtree.x / quadtree.y), and
//   2. it may rewrite the coordinates stored on the datum objects in place.
//
// Neither of those rebuilds the quadtree topology. Following the existing
// convention, quadtree.x / quadtree.y only swap the accessor: the saved
// quadrant boundaries, and therefore the pruning regions used by find and
// remove, still belong to the pre-migration coordinate space. Only building a
// new quadtree (or re-adding the data from scratch) migrates the topology.
//
// These regression tests pin down that convention, and they pair every
// successful pick of an unmoved point with the failures of the points that
// moved, so that a tree whose leaves were refreshed but whose pruning regions
// were not cannot pass on the strength of a single successful pick.

const EXTENT = [[1, 1], [17, 17]];

// Topology of quadtree(data, screenX, screenY): the coordinates in effect
// before the projection switch.
const STALE_LEAVES = [
  ["a", 1, 1, 3, 3],
  ["c", 3, 3, 5, 5],
  ["b", 9, 9, 17, 17]
];

// Topology of quadtree(data, projectedX, projectedY): a fully migrated tree.
const REBUILT_LEAVES = [
  ["b", 1, 1, 3, 3],
  ["c", 3, 3, 5, 5],
  ["a", 9, 9, 17, 17]
];

// Topology after quadtree(data, screenX, screenY).x(projectedX).y(projectedY)
// has been "repaired" by addAll(data): each datum is inserted a second time
// next to its stale leaf instead of replacing it.
const ADDED_LEAVES = [
  ["b", 1, 1, 2, 2],
  ["a", 2, 2, 3, 3],
  ["c", 3, 3, 5, 5],
  ["c", 3, 3, 5, 5],
  ["b", 9, 9, 13, 13],
  ["a", 13, 13, 17, 17]
];

const screenX = d => d.screen[0];
const screenY = d => d.screen[1];
const projectedX = d => d.projected[0];
const projectedY = d => d.projected[1];
const posX = d => d.pos[0];
const posY = d => d.pos[1];

// a and b swap corners when the projection changes; c stays put, so c is the
// single point whose pick succeeds even on the stale topology.
function projectedPoints() {
  return [
    {id: "a", screen: [1, 1], projected: [13, 13]},
    {id: "b", screen: [13, 13], projected: [1, 1]},
    {id: "c", screen: [3, 3], projected: [3, 3]}
  ];
}

function mutablePoints() {
  return [
    {id: "a", pos: [1, 1]},
    {id: "b", pos: [13, 13]},
    {id: "c", pos: [3, 3]}
  ];
}

// The projection switch edits the datum positions in place; the accessors are
// untouched.
function reproject(data) {
  data[0].pos[0] = 13;
  data[0].pos[1] = 13;
  data[1].pos[0] = 1;
  data[1].pos[1] = 1;
}

const ids = tree => tree.data().map(d => d.id);

// The quadrant assigned to each leaf, which is the pruning region find and
// remove descend through.
function leafBounds(tree) {
  const leaves = [];
  tree.visit((node, x0, y0, x1, y1) => {
    if (!node.length) do leaves.push([node.data.id, x0, y0, x1, y1]); while (node = node.next);
  });
  return leaves;
}

it("quadtree.x(x) and quadtree.y(y) replace the accessors without rebuilding the topology", () => {
  const data = projectedPoints();
  const tree = quadtree(data, screenX, screenY);
  const root = tree.root();
  const extent = tree.extent();

  assert.deepStrictEqual(extent, EXTENT);
  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);

  assert.strictEqual(tree.x(projectedX), tree);
  assert.strictEqual(tree.y(projectedY), tree);

  // The accessor configuration was updated...
  assert.strictEqual(tree.x(), projectedX);
  assert.strictEqual(tree.y(), projectedY);

  // ...but the topology, the extent, the leaf membership and the datum
  // objects are untouched.
  assert.strictEqual(tree.root(), root);
  assert.deepStrictEqual(tree.extent(), extent);
  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);
  assert.strictEqual(tree.size(), 3);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);
  assert.strictEqual(tree.data()[0], data[0]);
  assert.deepStrictEqual(data[0].projected, [13, 13]);

  // Updating an accessor is not equivalent to building a tree with that
  // accessor: the latter rebuilds the topology around the projected
  // coordinates, the former does not.
  const rebuilt = quadtree(data, projectedX, projectedY);
  assert.deepStrictEqual(leafBounds(rebuilt), REBUILT_LEAVES);
  assert.deepStrictEqual(ids(rebuilt), ["b", "c", "a"]);
  assert.notDeepStrictEqual(tree.root(), rebuilt.root());
});

it("quadtree.find(x, y) after an accessor change still prunes by the pre-migration topology", () => {
  const data = projectedPoints();
  const tree = quadtree(data, screenX, screenY).x(projectedX).y(projectedY);

  // The unmoved point is picked at its real coordinate. This success must not
  // be mistaken for a working migration: both points whose coordinates moved
  // are unreachable at their new positions.
  assert.strictEqual(tree.find(3, 3, 1e-9), data[2]);
  assert.strictEqual(tree.find(13, 13, 1e-9), undefined);
  assert.strictEqual(tree.find(1, 1, 1e-9), undefined);

  // The nearest-point query reads the fresh accessor values but descends the
  // old quadrants, so it too is unreliable: (1, 1) resolves to c, whose old
  // quadrant contains the probe, rather than to b, whose datum now sits there.
  assert.strictEqual(tree.find(1, 1), data[2]);
  assert.strictEqual(tree.find(13, 13), data[0]);

  // A radius query is cut off by the stale quadrant boundary, not by the
  // distance to the datum: a is stored in the quadrant ending at 3, so it is
  // reachable exactly when the probe's radius reaches 13 - 3 = 10.
  assert.strictEqual(tree.find(13, 13, 9), undefined);
  assert.strictEqual(tree.find(13, 13, 10), data[0]);
  assert.strictEqual(tree.find(1, 1, 4), data[2]);
});

it("quadtree.remove(datum) after an accessor change cannot locate points whose coordinates moved", () => {
  // Control: while the topology matches the coordinates, every removal works.
  // This establishes that a failed removal below is a consequence of the
  // migration, not of an unsupported datum identity.
  for (const [index, remaining] of [[0, ["c", "b"]], [1, ["a", "b"]], [2, ["a", "c"]]]) {
    const control = quadtree(projectedPoints(), screenX, screenY);
    const datum = control.data()[index];
    assert.strictEqual(control.remove(datum), control);
    assert.strictEqual(control.size(), 2);
    assert.deepStrictEqual(ids(control), remaining);
  }

  const consistentAll = quadtree(projectedPoints(), screenX, screenY);
  consistentAll.removeAll(consistentAll.data());
  assert.strictEqual(consistentAll.size(), 0);
  assert.strictEqual(consistentAll.root(), undefined);

  // After the accessor change, removal descends using the new coordinates. a
  // resolves to (13, 13) and lands in b's stale leaf, b resolves to (1, 1)
  // and lands in a's stale leaf; neither datum is found there, so both
  // removals are silent no-ops.
  const data = projectedPoints();
  const tree = quadtree(data, screenX, screenY).x(projectedX).y(projectedY);

  assert.strictEqual(tree.remove(data[0]), tree);
  assert.strictEqual(tree.size(), 3);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);
  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);

  assert.strictEqual(tree.remove(data[1]), tree);
  assert.strictEqual(tree.size(), 3);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);
  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);

  // Only c, whose coordinates did not move, is actually removed.
  assert.strictEqual(tree.remove(data[2]), tree);
  assert.strictEqual(tree.size(), 2);
  assert.deepStrictEqual(ids(tree), ["a", "b"]);
  assert.deepStrictEqual(leafBounds(tree), [["a", 1, 1, 9, 9], ["b", 9, 9, 17, 17]]);
  assert.deepStrictEqual(tree.extent(), EXTENT);

  const all = quadtree(projectedPoints(), screenX, screenY).x(projectedX).y(projectedY);
  all.removeAll(all.data());
  assert.strictEqual(all.size(), 2);
  assert.deepStrictEqual(ids(all), ["a", "b"]);
  assert.deepStrictEqual(leafBounds(all), [["a", 1, 1, 9, 9], ["b", 9, 9, 17, 17]]);
});

it("quadtree.addAll(data) after an accessor change inserts duplicates instead of rebuilding the topology", () => {
  const data = projectedPoints();
  const tree = quadtree(data, screenX, screenY).x(projectedX).y(projectedY);

  assert.strictEqual(tree.addAll(data), tree);

  // addAll does not reconcile the existing leaves with the new coordinates: it
  // appends a second leaf chain for every datum next to the stale first one.
  assert.strictEqual(tree.size(), 6);
  assert.deepStrictEqual(ids(tree), ["b", "a", "c", "c", "b", "a"]);
  assert.deepStrictEqual(leafBounds(tree), ADDED_LEAVES);
  assert.deepStrictEqual(tree.extent(), EXTENT);

  // Picking now succeeds for every point, because a duplicate exists at each
  // projected coordinate. That is exactly why a pick-based assertion alone is
  // not sufficient evidence that the migration succeeded.
  assert.strictEqual(tree.find(13, 13, 1e-9), data[0]);
  assert.strictEqual(tree.find(1, 1, 1e-9), data[1]);
  assert.strictEqual(tree.find(3, 3, 1e-9), data[2]);

  // removeAll(data) consumes the duplicates, and the stale originals remain.
  tree.removeAll(data);
  assert.strictEqual(tree.size(), 3);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);
  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);

  // And the two points that moved are again unreachable at their new
  // coordinates, while the unmoved point still is.
  assert.strictEqual(tree.find(13, 13, 1e-9), undefined);
  assert.strictEqual(tree.find(1, 1, 1e-9), undefined);
  assert.strictEqual(tree.find(3, 3, 1e-9), data[2]);
});

it("mutating datum coordinates in place leaves quadtree.find and quadtree.remove bound to the stale topology", () => {
  const data = mutablePoints();
  const tree = quadtree(data, posX, posY);
  const x = tree.x();
  const y = tree.y();
  const root = tree.root();
  const extent = tree.extent();

  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);

  // Rewrite the datum coordinates in place, as a projection switch may do.
  reproject(data);

  // The accessors were not replaced, and no topology was rebuilt.
  assert.strictEqual(tree.x(), x);
  assert.strictEqual(tree.y(), y);
  assert.strictEqual(tree.root(), root);
  assert.deepStrictEqual(tree.extent(), extent);
  assert.deepStrictEqual(leafBounds(tree), STALE_LEAVES);
  assert.strictEqual(tree.size(), 3);
  assert.deepStrictEqual(ids(tree), ["a", "c", "b"]);
  assert.deepStrictEqual(data.map(d => d.pos), [[13, 13], [1, 1], [3, 3]]);

  // The same stale behaviour as an accessor swap: c is reachable, the moved
  // points are not, and the nearest and radius results follow the old
  // quadrants.
  assert.strictEqual(tree.find(3, 3, 1e-9), data[2]);
  assert.strictEqual(tree.find(13, 13, 1e-9), undefined);
  assert.strictEqual(tree.find(1, 1, 1e-9), undefined);
  assert.strictEqual(tree.find(1, 1), data[2]);
  assert.strictEqual(tree.find(13, 13), data[0]);
  assert.strictEqual(tree.find(13, 13, 9), undefined);
  assert.strictEqual(tree.find(13, 13, 10), data[0]);
  assert.strictEqual(tree.find(1, 1, 4), data[2]);

  assert.strictEqual(tree.remove(data[0]), tree);
  assert.strictEqual(tree.size(), 3);
  assert.strictEqual(tree.remove(data[1]), tree);
  assert.strictEqual(tree.size(), 3);
  assert.strictEqual(tree.remove(data[2]), tree);
  assert.strictEqual(tree.size(), 2);
  assert.deepStrictEqual(ids(tree), ["a", "b"]);
  assert.deepStrictEqual(leafBounds(tree), [["a", 1, 1, 9, 9], ["b", 9, 9, 17, 17]]);

  const allData = mutablePoints();
  const all = quadtree(allData, posX, posY);
  reproject(allData);
  all.removeAll(allData);
  assert.strictEqual(all.size(), 2);
  assert.deepStrictEqual(ids(all), ["a", "b"]);

  // Rebuilding from the migrated data is the operation that repairs both find
  // and remove.
  const rebuiltData = mutablePoints();
  reproject(rebuiltData);
  const rebuilt = quadtree(rebuiltData, posX, posY);
  assert.deepStrictEqual(leafBounds(rebuilt), REBUILT_LEAVES);
  assert.strictEqual(rebuilt.find(13, 13, 1e-9), rebuiltData[0]);
  assert.strictEqual(rebuilt.find(1, 1, 1e-9), rebuiltData[1]);
  assert.strictEqual(rebuilt.find(3, 3, 1e-9), rebuiltData[2]);
});

it("rebuilding the quadtree after a coordinate migration restores quadtree.find and quadtree.remove", () => {
  const staleData = projectedPoints();
  const stale = quadtree(staleData, screenX, screenY).x(projectedX).y(projectedY);

  const data = projectedPoints();
  const rebuilt = quadtree(data, projectedX, projectedY);

  // The rebuilt topology differs from the stale one and matches the projected
  // coordinates.
  assert.deepStrictEqual(leafBounds(rebuilt), REBUILT_LEAVES);
  assert.deepStrictEqual(rebuilt.extent(), EXTENT);
  assert.deepStrictEqual(ids(rebuilt), ["b", "c", "a"]);
  assert.notDeepStrictEqual(stale.root(), rebuilt.root());

  // Every point is now picked exactly at its projected coordinate.
  assert.strictEqual(rebuilt.find(13, 13, 1e-9), data[0]);
  assert.strictEqual(rebuilt.find(1, 1, 1e-9), data[1]);
  assert.strictEqual(rebuilt.find(3, 3, 1e-9), data[2]);

  // Nearest and radius queries agree with the projected coordinates. In
  // particular the radius boundary follows the new quadrant, not the old one:
  // (13, 13) is reachable at radius 9, where the stale tree returned nothing.
  assert.strictEqual(rebuilt.find(1, 1), data[1]);
  assert.strictEqual(rebuilt.find(13, 13), data[0]);
  assert.strictEqual(rebuilt.find(3, 3), data[2]);
  assert.strictEqual(rebuilt.find(13, 13, 9), data[0]);
  assert.strictEqual(rebuilt.find(1, 1, 4), data[1]);

  // And every removal, including removeAll, reaches the datum it names.
  assert.strictEqual(rebuilt.remove(data[0]), rebuilt);
  assert.strictEqual(rebuilt.size(), 2);
  assert.deepStrictEqual(ids(rebuilt), ["b", "c"]);
  assert.deepStrictEqual(leafBounds(rebuilt), [["b", 1, 1, 3, 3], ["c", 3, 3, 5, 5]]);

  const rebuilt2 = quadtree(projectedPoints(), projectedX, projectedY);
  const data2 = rebuilt2.data();
  assert.strictEqual(rebuilt2.remove(data2[1]), rebuilt2);
  assert.deepStrictEqual(ids(rebuilt2), ["b", "a"]);

  const rebuilt3 = quadtree(projectedPoints(), projectedX, projectedY);
  const data3 = rebuilt3.data();
  assert.strictEqual(rebuilt3.remove(data3[2]), rebuilt3);
  assert.deepStrictEqual(ids(rebuilt3), ["b", "c"]);

  const rebuiltAll = quadtree(projectedPoints(), projectedX, projectedY);
  rebuiltAll.removeAll(rebuiltAll.data());
  assert.strictEqual(rebuiltAll.size(), 0);
  assert.strictEqual(rebuiltAll.root(), undefined);
  assert.deepStrictEqual(rebuiltAll.extent(), EXTENT);
});
