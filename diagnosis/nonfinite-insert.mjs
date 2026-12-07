// Adjacent hazard (NOT the find-time accessor path): a coordinate accessor
// that yields +/-Infinity AT CONSTRUCTION TIME. addAll() only filters NaN
// (isNaN(Infinity) === false), and src/cover.js's doubling loop terminates
// only when the doubled finite extent strictly contains the point. For an
// Infinity coordinate the extent doubles forever, allocating a wrapped
// Array(4) chain each iteration -> hang / OOM.
//
// Run bounded (from repo root):
//   timeout 8 node --max-old-space-size=256 diagnosis/nonfinite-insert.mjs
// Expected: the first log line prints, then the process is killed by
// `timeout` (exit 124) or aborts on the capped heap (exit 134). It never
// reaches the "constructed" line. This is a non-finite-input termination
// bug in cover/add, not a query-performance issue.
import {quadtree} from "../src/index.js";

console.log("[nonfinite-insert] building tree with one Infinity coordinate ...");
const q = quadtree(
  [
    {id: "nan", x: Number.NaN, y: 0},
    {id: "inf", x: Number.POSITIVE_INFINITY, y: 0},
    {id: "ok", x: 0, y: 0}
  ],
  (d) => d.x,
  (d) => d.y
);
console.log("[nonfinite-insert] constructed; extent =", JSON.stringify(q.extent()));
console.log("[nonfinite-insert] data =", q.data().map((d) => d.id));
