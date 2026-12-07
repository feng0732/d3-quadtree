import assert from "node:assert";
import {it, describe} from "vitest";
import {quadtree} from "d3-quadtree";

// Helpers --------------------------------------------------------------------

// Walks the leaf chain at the first leaf whose data sits on the given
// coordinate and returns every datum in chain order (head first).
function chainAt(tree, x, y) {
  let leaf;
  tree.visit(node => {
    if (!node.length && +tree.x()(node.data) === x && +tree.y()(node.data) === y) leaf = node;
  });
  const data = [];
  do data.push(leaf.data); while (leaf = leaf.next);
  return data;
}

// A coordinate-keyed multiset of every visible datum, independent of tree
// shape: coincident equal coordinates are distinguished by object identity,
// so two distinct objects at the same coordinate are counted with multiplicity.
function visibleMultiset(tree) {
  const counts = new Map();
  for (const d of tree.data()) {
    const key = `${tree.x()(d)},${tree.y()(d)}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function assertSameMultiset(actual, expected) {
  assert.deepStrictEqual([...actual.entries()].sort(), [...expected.entries()].sort());
}

// Point-by-point insertion: add ----------------------------------------------

describe("quadtree.add keeps coincident markers distinct by object identity", () => {
  it("stores distinct coincident objects as a linked chain with their full multiplicity", () => {
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
    const q = quadtree().extent([[0, 0], [1, 1]]);
    q.add(p0).add(p1).add(p2);

    assert.strictEqual(q.size(), 3);

    // The newest point becomes the chain head; older points are reached via next.
    const root = q.root();
    assert.strictEqual(root.data, p2);
    assert.strictEqual(root.next.data, p1);
    assert.strictEqual(root.next.next.data, p0);
    assert.strictEqual(root.next.next.next, undefined);

    // Every member of the chain is independently visible.
    assert.deepStrictEqual(chainAt(q, 0, 0), [p2, p1, p0]);
    assert.deepStrictEqual(q.data(), [p2, p1, p0]);
  });

  it("does not merge coincident objects even when their coordinates are deep-equal", () => {
    const p0 = [0, 0], p1 = [0, 0];
    assert.deepStrictEqual(p0, p1); // coordinates are equal…
    assert.notStrictEqual(p0, p1);  // …but the objects are distinct.
    const q = quadtree().add(p0).add(p1);
    assert.strictEqual(q.size(), 2);
    assert.deepStrictEqual(q.data(), [p1, p0]);
    assert.strictEqual(q.root().data, p1);
    assert.strictEqual(q.root().next.data, p0);
  });

  it("keeps two insertions of the same reference as two selectable leaves (no identity dedup)", () => {
    const p = [0, 0];
    const q = quadtree().add(p).add(p);
    assert.strictEqual(q.size(), 2);
    assert.deepStrictEqual(q.data(), [p, p]);
    assert.strictEqual(q.root().data, p);
    assert.strictEqual(q.root().next.data, p);
    assert.notStrictEqual(q.root(), q.root().next); // two leaf objects, same datum
  });

  it("returns the chain head from find, while the other members stay reachable", () => {
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
    const q = quadtree().addAll([p0, p1, p2]);
    assert.strictEqual(q.find(0, 0), p2); // head is the most recently inserted member
    assert.deepStrictEqual(chainAt(q, 0, 0), [p2, p1, p0]);
  });

  it("removes one coincident member by identity without disturbing the others", () => {
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
    const q = quadtree().addAll([p0, p1, p2]);

    q.remove(p1); // equal coordinates, but only this object is removed
    assert.strictEqual(q.size(), 2);
    assert.deepStrictEqual(q.data(), [p2, p0]);
    assert.strictEqual(q.find(0, 0), p2);
    assert.deepStrictEqual(chainAt(q, 0, 0), [p2, p0]);

    // A different object with the same coordinates is not a member and is ignored.
    q.remove([0, 0]);
    assert.strictEqual(q.size(), 2);
    assert.deepStrictEqual(q.data(), [p2, p0]);
  });

  it("preserves the whole chain when a nearby point forces the leaf to split", () => {
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
    const near = [0.9, 0.9];
    const q = quadtree().extent([[0, 0], [1, 1]]).addAll([p0, p1, p2]);

    q.add(near);

    assert.strictEqual(q.size(), 4);
    assert.ok(Array.isArray(q.root())); // the former leaf had to be subdivided
    assert.deepStrictEqual(chainAt(q, 0, 0), [p2, p1, p0]); // no original member lost
    assert.strictEqual(q.find(0, 0), p2);
    assert.strictEqual(q.find(0.9, 0.9), near);
    assertSameMultiset(visibleMultiset(q), new Map([["0,0", 3], ["0.9,0.9", 1]]));
  });

  it("preserves the whole chain when a far point forces the bounds to expand", () => {
    const p0 = [0, 0], p1 = [0, 0];
    const far = [10, 10];
    const q = quadtree().addAll([p0, p1]);

    q.add(far);

    assert.strictEqual(q.size(), 3);
    assert.deepStrictEqual(chainAt(q, 0, 0), [p1, p0]);
    assert.strictEqual(q.find(0, 0), p1);
    assert.strictEqual(q.find(10, 10), far);
    assertSameMultiset(visibleMultiset(q), new Map([["0,0", 2], ["10,10", 1]]));
  });
});

// Batch insertion: addAll -----------------------------------------------------

describe("quadtree.addAll keeps coincident markers distinct by object identity", () => {
  it("builds one chain per coordinate with the right multiplicity", () => {
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0], far = [1, 1];
    const q = quadtree().addAll([p0, p1, p2, far]);
    assert.strictEqual(q.size(), 4);
    assert.deepStrictEqual(chainAt(q, 0, 0), [p2, p1, p0]);
    assert.strictEqual(q.find(0, 0), p2);
    assert.strictEqual(q.find(1, 1), far);
    assertSameMultiset(visibleMultiset(q), new Map([["0,0", 3], ["1,1", 1]]));
  });

  it("does not dedup equal-coordinate or identical objects in a batch", () => {
    const p = [0, 0];
    const q = quadtree().addAll([p, p, [0, 0]]);
    assert.strictEqual(q.size(), 3);
    assert.strictEqual(chainAt(q, 0, 0).length, 3);
    assert.strictEqual(visibleMultiset(q).get("0,0"), 3);
  });

  it("retains an existing chain when the batch extends the tree with new points", () => {
    const p0 = [0, 0], p1 = [0, 0], near = [0.9, 0.9], far = [2, 2];
    const q = quadtree().add(p0);
    q.addAll([p1, near, far]);
    assert.strictEqual(q.size(), 4);
    assert.deepStrictEqual(chainAt(q, 0, 0), [p1, p0]);
    assert.strictEqual(q.find(0, 0), p1);
    assertSameMultiset(visibleMultiset(q), new Map([["0,0", 2], ["0.9,0.9", 1], ["2,2", 1]]));
  });

  it("keeps all original members when a later nearby add subdivides a batch-built leaf", () => {
    const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
    const q = quadtree().addAll([p0, p1, p2]);
    q.add([0.6, 0.6]);
    assert.strictEqual(q.size(), 4);
    assert.deepStrictEqual(chainAt(q, 0, 0), [p2, p1, p0]);
    assertSameMultiset(visibleMultiset(q), new Map([["0,0", 3], ["0.6,0.6", 1]]));
  });
});

// Different construction paths share the same visible set --------------------

describe("different build paths expose the same markers by identity", () => {
  const a = [0, 0], b = [0, 0], c = [0, 0], d = [1, 1], e = [1, 0];
  const points = [a, b, c, d, e];
  const expected = new Map([["0,0", 3], ["1,1", 1], ["1,0", 1]]);

  function build() {
    const sequential = quadtree();
    for (const p of points) sequential.add(p);
    const batched = quadtree().addAll(points);
    const reversed = quadtree().addAll([...points].reverse());
    const viaFactory = quadtree(points);
    return {sequential, batched, reversed, viaFactory};
  }

  it("all report the same size and coordinate multiplicities", () => {
    for (const q of Object.values(build())) {
      assert.strictEqual(q.size(), 5);
      assertSameMultiset(visibleMultiset(q), expected);
    }
  });

  it("all make every inserted object visible without merging or cloning it", () => {
    for (const q of Object.values(build())) {
      const data = q.data();
      for (const p of points) assert.ok(data.includes(p), "inserted object must remain visible by identity");
      assert.strictEqual(data.length, points.length);
      assert.deepStrictEqual(chainAt(q, 0, 0).length, 3);
    }
  });

  it("all return an actual chain member as the find representative", () => {
    for (const q of Object.values(build())) {
      const head = q.find(0, 0);
      assert.ok(q.data().includes(head));
      assert.deepStrictEqual([head[0], head[1]], [0, 0]);
      // The representative has equal coordinates to every chain member, yet is
      // only one specific object: the other members stay in the chain.
      const chain = chainAt(q, 0, 0);
      assert.strictEqual(chain[0], head);
      assert.strictEqual(chain.length, 3);
    }
  });

  it("constrain only the visible set, not the internal tree shape", () => {
    const {sequential, reversed} = build();
    // Insertion order may legitimately produce different internal nodes; the
    // contract is the visible marker multiset, never a particular tree layout.
    assertSameMultiset(visibleMultiset(sequential), visibleMultiset(reversed));
  });
});

// A larger, shuffled case: shape may differ, members may not be lost ----------

describe("nearby insertion after batch construction never drops members", () => {
  function lcg(seed) {
    let s = seed;
    return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  }

  it("keeps the coincident cluster intact under two different build orders and a new neighbor", () => {
    const first = lcg(1), second = lcg(2);
    const points = Array.from({length: 40}, () => [Math.floor(first() * 16), Math.floor(first() * 16)]);
    const c1 = [7, 7], c2 = [7, 7], c3 = [7, 7];
    points.push(c1, c2, c3);
    const shuffled = [...points];
    for (let i = shuffled.length - 1; i > 0; --i) {
      const j = Math.floor(second() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const sequential = quadtree();
    for (const p of points) sequential.add(p);
    const batched = quadtree().addAll(shuffled);

    // The two paths are allowed to disagree on internal shape…
    // …but they must agree on every visible marker, including multiplicity.
    assert.strictEqual(sequential.size(), 43);
    assert.strictEqual(batched.size(), 43);
    assertSameMultiset(visibleMultiset(sequential), visibleMultiset(batched));
    for (const q of [sequential, batched]) {
      assert.deepStrictEqual(chainAt(q, 7, 7), [c3, c2, c1]);
      assert.strictEqual(visibleMultiset(q).get("7,7"), 3);
    }

    // Adding a neighboring marker subdivides the leaf region; the original
    // three members must all survive in both trees.
    const neighbor = [7, 8];
    sequential.add(neighbor);
    batched.add(neighbor);
    assert.strictEqual(sequential.size(), 44);
    assert.strictEqual(batched.size(), 44);
    assertSameMultiset(visibleMultiset(sequential), visibleMultiset(batched));
    for (const q of [sequential, batched]) {
      assert.deepStrictEqual(chainAt(q, 7, 7), [c3, c2, c1]);
      assert.strictEqual(visibleMultiset(q).get("7,7"), 3);
      assert.strictEqual(q.find(7, 8), neighbor);
      assert.ok(q.data().includes(neighbor));
    }
  });
});
