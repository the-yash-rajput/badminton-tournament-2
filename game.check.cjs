// Headless check of the game core: `node game.check.cjs`. Fails loudly if physics, AI or scoring break.
const assert = require('assert');
const g = require('./game.js');

// 1. Shot solver lands where asked and clears the net
const clear = g.solveLoft(-5.5, 2.3, 1, 44 * Math.PI / 180, 6.0);
const c = g.simLand(-5.5, 2.3, clear.vx, clear.vy);
assert(Math.abs(c.x - 6.0) < 0.15, `clear landed at ${c.x.toFixed(2)}, wanted 6.0`);
assert(c.netY > g.NET_H, 'clear must cross above the net');
const sm = g.solveSmash(-3, 2.8, 1, 38, 3.0);
const s = g.simLand(-3, 2.8, sm.vx, sm.vy);
assert(s.netY > g.NET_H && s.x > 0 && s.x < g.HALF, `smash should clear the net and land in (landed ${s.x.toFixed(2)}, net ${s.netY && s.netY.toFixed(2)})`);
assert(Math.hypot(sm.vx, sm.vy) * 3.6 > 120, 'smash should leave the racket fast');

// 2. Turtle vs turtle: real rallies, both sides score, nothing goes NaN
for (const level of ['rookie', 'pro', 'champ']) {
  const m = g.createMatch({}); m.level = g.LEVELS[level];
  let points = 0, hits = 0, longest = 0;
  for (let t = 0; t < 900; t += g.STEP) {        // 15 simulated minutes
    g.update(m, g.STEP);
    for (const e of m.events) { if (e.type === 'hit') hits++; if (e.type === 'land') { points++; longest = Math.max(longest, e.rally); } }
    m.events.length = 0;
    assert(Number.isFinite(m.sh.x + m.sh.y + m.L.x + m.R.x), 'state went NaN');
  }
  const perPoint = hits / points;
  console.log(`${level.padEnd(6)} points ${points}  avg rally ${perPoint.toFixed(1)}  longest ${longest}`);
  assert(points > 20, `too few points in 15 min (${points}): rallies stuck?`);
  assert(perPoint > 2.5 && perPoint < 40, `average rally ${perPoint.toFixed(1)} looks wrong`);
}

// 3. Scoring: rally point, win by 2, a human match ends
const m = g.createMatch({ human: true, level: 'rookie' });
m.L.human = false; m.demo = false;               // let the AI play our side to finish a match
let over = null;
for (let t = 0; t < 1800 && !over; t += g.STEP) { g.update(m, g.STEP); for (const e of m.events) if (e.type === 'over') over = e; m.events.length = 0; }
assert(over, 'match never finished');
const w = m.score[over.winner], l = m.score[over.winner === 'L' ? 'R' : 'L'];
assert((w >= 11 && w - l >= 2) || w === 15, `bad final score ${w}-${l}`);
console.log(`match over ${w}-${l}, winner ${over.winner}`);
console.log('ok');
