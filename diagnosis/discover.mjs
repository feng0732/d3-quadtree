// Scratch discovery: find minimal tree + queries where two equidistant
// candidates swap winner under find()'s closest-quadrant-first ordering.
import {quadtree} from "../src/index.js";

function run() {
  const flipPairs = [];
  let observations = 0;
  for (const span of [4, 8]) {
    const m = span / 2;
    const cell = (x, y) => ((y >= m) << 1) | (x >= m);
    for (let ax = 0; ax < span; ax++) {
      for (let ay = 0; ay < span; ay++) {
        for (let bx = 0; bx < span; bx++) {
          for (let by = 0; by < span; by++) {
            if (ax === bx && ay === by) continue;
            const ca = cell(ax, ay), cb = cell(bx, by);
            if (ca === cb) continue;
            const A = {id: "A", x: ax, y: ay};
            const B = {id: "B", x: bx, y: by};
            const q = quadtree().x(d => d.x).y(d => d.y);
            q._x0 = 0; q._y0 = 0; q._x1 = span; q._y1 = span;
            q.add(A); q.add(B);
            const visits = [];
            q.x(d => { visits.push(d.id); return d.x; });
            q.y(d => d.y);
            const rows = [];
            for (let qx = 0; qx <= span; qx++) {
              for (let qy = 0; qy <= span; qy++) {
                const da = (qx - ax) ** 2 + (qy - ay) ** 2;
                const db = (qx - bx) ** 2 + (qy - by) ** 2;
                if (da !== db || da === 0) continue;
                const qmask = ((qy >= m) << 1) | (qx >= m);
                visits.length = 0;
                const w = q.find(qx, qy, Infinity);
                rows.push({Q: [qx, qy], mask: qmask, d2: da, winner: w && w.id, visits: visits.join(">")});
                observations++;
              }
            }
            const winners = new Set(rows.map(r => r.winner));
            if (winners.size > 1) flipPairs.push({span, A: [ax, ay, ca], B: [bx, by, cb], rows});
          }
        }
      }
    }
  }
  console.log("observations:", observations, "flip pairs:", flipPairs.length);
  flipPairs.sort((p, q) => p.span - q.span || p.rows.length - q.rows.length);
  for (const p of flipPairs.slice(0, 8)) {
    console.log(`\nFLIP span=${p.span} A=(${p.A[0]},${p.A[1]}) cell${p.A[2]}  B=(${p.B[0]},${p.B[1]}) cell${p.B[2]}`);
    for (const r of p.rows.slice(0, 10)) {
      console.log(`  Q=(${r.Q[0]},${r.Q[1]}) mask=${r.mask} d2=${r.d2} winner=${r.winner} visits=[${r.visits}]`);
    }
  }
}

run();
