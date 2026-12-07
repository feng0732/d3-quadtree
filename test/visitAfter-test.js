import assert from "node:assert";
import {it} from "vitest";
import {quadtree} from "d3-quadtree";

// Shared fixture: an explicit power-of-two extent so every node boundary is
// deterministic, with an empty quadrant (root[1] and root[2]), a duplicate-
// coordinate chain (B -> A at (1, 1), exposed through leaf.next rather than as
// separate nodes), and three levels of internal nodes down to (7, 7).
//
// Tree structure (N = internal node, . = empty quadrant):
//
//   root [0,0,8,8]
//     [0] N    [0,0,4,4]            [1] .   [2] .
//       [0] leaf B->A  [0,0,2,2]
//       [1] leaf C     [2,0,4,2]
//     [3] N    [4,4,8,8]
//       [3] leaf D     [4,4,8,8]
function fixture() {
  return quadtree()
      .extent([[0, 0], [4, 4]]) // covered/rounded out to [[0, 0], [8, 8]]
      .addAll([
        [1, 1, "A"],
        [1, 1, "B"], // coincident with A: linked as B.next = A
        [2, 1, "C"],
        [7, 7, "D"]
      ]);
}

// Human-readable identity for a visited node, including the full leaf chain.
// Internal nodes use a four-character slot map (one character per quadrant,
// "." for an empty/hole slot) so empty quadrants stay visible.
function label(node) {
  if (node.length) {
    const slots = [];
    for (let i = 0; i < 4; ++i) {
      const child = node[i];
      slots.push(child ? (child.length ? "N" : child.data[2]) : ".");
    }
    return "N[" + slots.join("") + "]";
  }
  const ids = [];
  for (let leaf = node; leaf; leaf = leaf.next) ids.push(leaf.data[2]);
  return "leaf:" + ids.join("->");
}

it("quadtree.visitAfter(callback) visits every node in post-order with fixed sibling quadrant order and bounds", () => {
  const q = fixture();
  const results = [];
  assert.strictEqual(q.visitAfter((node, x0, y0, x1, y1) => results.push([label(node), x0, y0, x1, y1])), q);

  // Each parent is emitted after every node in its subtree, and present sibling
  // quadrants are emitted in the fixed 0 (top-left) -> 1 (top-right) ->
  // 2 (bottom-left) -> 3 (bottom-right) order, with their exact boundaries.
  assert.deepStrictEqual(results, [
    ["leaf:B->A", 0, 0, 2, 2],   // deepest subtree, quadrant 0 of [0,0,4,4]
    ["leaf:C",    2, 0, 4, 2],   // quadrant 1 of [0,0,4,4]; quadrants 2,3 are empty
    ["N[BC..]",   0, 0, 4, 4],   // parent only after both children
    ["leaf:D",    4, 4, 8, 8],   // quadrant 3 of [4,4,8,8]; quadrants 0,1,2 are empty
    ["N[N..D]",   0, 0, 8, 8]    // root last, only after both internal children
  ]);
});

it("quadtree.visitAfter(callback) applies post-order traversal: every child is visited before its parent", () => {
  const q = fixture();
  const order = [];
  const edges = []; // [parent, child] pairs, recorded when the parent is reached

  q.visitAfter(node => {
    order.push(node);
    if (node.length) {
      // At the moment a parent is visited, every child must already be in the
      // order array; indexOf returns -1 for anything not yet visited.
      for (const child of node) {
        if (child) {
          assert.notStrictEqual(order.indexOf(child), -1, "child must be visited before its parent");
          edges.push([node, child]);
        }
      }
    }
  });

  // The root is the final node, and every child's visit index precedes its
  // parent's, regardless of traversal happenstance.
  assert.strictEqual(order[order.length - 1], q.root());
  for (const [parent, child] of edges) {
    assert.ok(order.indexOf(child) < order.indexOf(parent), "child visit index must precede its parent's");
  }
});

it("quadtree.visitAfter(callback) computes each parent's statistics from its complete subtree", () => {
  const q = fixture();

  // Aggregate during post-order: leaves count the whole duplicate chain, and
  // internal nodes sum their already-aggregated children. Because every child
  // is finalized before its parent, the totals describe the complete subtree
  // rather than depending on traversal order.
  q.visitAfter(node => {
    if (node.length) {
      node.count = 0;
      node.sumX = 0;
      for (const child of node) {
        if (child) {
          node.count += child.count;
          node.sumX += child.sumX;
        }
      }
    } else {
      node.count = 0;
      node.sumX = 0;
      for (let leaf = node; leaf; leaf = leaf.next) {
        node.count += 1;
        node.sumX += leaf.data[0];
      }
    }
  });

  const root = q.root();
  const left = root[0]; // [0,0,4,4], holding the chain leaf and leaf C
  const right = root[3]; // [4,4,8,8], holding leaf D

  // The duplicate chain counts both coincident points, not just the head leaf.
  assert.strictEqual(left[0].count, 2);
  assert.strictEqual(left[0].sumX, 2); // 1 + 1
  assert.strictEqual(left[1].count, 1);
  assert.strictEqual(left[1].sumX, 2);

  // Internal totals equal the totals of their complete subtrees.
  assert.strictEqual(left.count, 3);
  assert.strictEqual(left.sumX, 4); // (1 + 1) + 2
  assert.strictEqual(right.count, 1);
  assert.strictEqual(right.sumX, 7);
  assert.strictEqual(root.count, 4);
  assert.strictEqual(root.sumX, 11); // (1 + 1) + 2 + 7
  assert.strictEqual(root.count, q.size());
});

it("quadtree.visitAfter(callback) on an empty quadtree with no bounds does nothing", () => {
  const results = [];
  const q = quadtree();
  assert.strictEqual(q.visitAfter((node, x0, y0, x1, y1) => results.push([x0, y0, x1, y1])), q);
  assert.strictEqual(results.length, 0);
});

it("quadtree.visitAfter(callback) on an empty quadtree with bounds does nothing", () => {
  const results = [];
  const q = quadtree().extent([[0, 0], [960, 960]]);
  assert.strictEqual(q.visitAfter((node, x0, y0, x1, y1) => results.push([x0, y0, x1, y1])), q);
  assert.strictEqual(results.length, 0);
});
