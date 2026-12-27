'use strict';
// Simulates players with different recall to check the Memory Match paytable.
const { MEMORY } = require('../games');
function play(recall) {
  const d = MEMORY.deal(), seen = new Map(), done = new Set();
  let moves = 0;
  const pickOne = a => a[Math.random() * a.length | 0];
  while (done.size < 16 && moves < 60) {
    moves++;
    const open = [...Array(16).keys()].filter(i => !done.has(i));
    const known = [...seen].filter(([i]) => !done.has(i));
    let a, b;
    for (const [i, s] of known) {
      const j = known.find(([k, t]) => k !== i && t === s);
      if (j) { a = i; b = j[0]; break; }
    }
    if (a === undefined) {
      const unseen = open.filter(i => !seen.has(i));
      a = pickOne(unseen.length ? unseen : open);
      const m = known.find(([k, s]) => k !== a && s === d[a]);
      const rest = unseen.filter(i => i !== a);
      b = m ? m[0] : pickOne(rest.length ? rest : open.filter(i => i !== a));
    }
    if (d[a] === d[b]) { done.add(a); done.add(b); }
    for (const i of [a, b]) if (Math.random() < recall) seen.set(i, d[i]);
  }
  return moves;
}
for (const recall of [1, 0.8, 0.5, 0.3]) {
  let ret = 0, total = 0; const N = 40000;
  for (let i = 0; i < N; i++) { const m = play(recall); total += m; ret += MEMORY.multiplier(m); }
  console.log(`recall ${recall}: avg moves ${(total / N).toFixed(1)}, return ${(100 * ret / N).toFixed(0)}%`);
}
