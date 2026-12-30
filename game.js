/* Turtle badminton: a small canvas game for the tournament site.
   ponytail: no libraries. Physics + AI core is DOM-free (Node can run it, see game.check.cjs); the UI layer below draws it. */
(function () {
'use strict';

/* ---------- world: metres and seconds ---------- */
const G = 9.81, VT = 7.5, K = G / (VT * VT);   // shuttle drag, terminal speed 7.5 m/s: steep fall at the end of a clear
const NET_H = 1.55, HALF = 6.7, SHORT = 1.98;   // net height, half-court length, short service line
const STEP = 1 / 240, TIME_SCALE = 0.85;        // ponytail: 15% slow-mo so humans can return smashes
const U = 0.0045;                                // turtle drawing unit -> metres (cartoon turtle about 2.3 m)
const PIV = { x: (450 - 300) * U, y: (606 - 296) * U }; // racket hand, relative to the feet
const RLEN = 201 * U, REACH = RLEN + 0.45, REACH_MIN = 0.2;
const REST = Math.atan2(168, 110);               // racket angle as drawn
const BODY_G = 22, JUMP_V = 5.8, SWING_WIN = 0.16, SWING_CD = 0.34, BASE = 3.3;
const LEVELS = {
  rookie: { name: 'Rookie', react: .34, speed: 4.4, err: .55, smash: .2, miss: .14, power: 30, assist: .35, pressure: .5 },
  pro:    { name: 'Pro', react: .2, speed: 5.6, err: .3, smash: .45, miss: .06, power: 36, assist: .15, pressure: .38 },
  champ:  { name: 'Champion', react: .1, speed: 6.6, err: .12, smash: .7, miss: .02, power: 42, assist: 0, pressure: .25 }
};
const LABEL = { smash: 'Smash', clear: 'Clear', lift: 'Lift', drop: 'Drop', net: 'Net shot', drive: 'Drive' };
const rad = d => d * Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a), gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

function stepShuttle(s, dt) {
  const sp = Math.hypot(s.vx, s.vy);
  s.vx += -K * sp * s.vx * dt;
  s.vy += (-G - K * sp * s.vy) * dt;
  s.x += s.vx * dt; s.y += s.vy * dt;
}
function simLand(x, y, vx, vy) {
  const s = { x, y, vx, vy }; let t = 0, netY = null;
  while (s.y > 0 && t < 5) {
    const px = s.x; stepShuttle(s, 1 / 120); t += 1 / 120;
    if (netY === null && (px < 0) !== (s.x < 0)) netY = s.y;
  }
  return { x: s.x, t, netY };
}
// Fixed angle, find the speed that lands on target and clears the net; steepen if it would net.
function solveLoft(x, y, dir, ang, tx) {
  for (let i = 0, a = ang; i < 8; i++, a += rad(5)) {
    const c = Math.cos(a) * dir, sn = Math.sin(a); let lo = 1, hi = 70;
    for (let j = 0; j < 22; j++) { const m = (lo + hi) / 2; if ((simLand(x, y, c * m, sn * m).x - tx) * dir < 0) lo = m; else hi = m; }
    const r = simLand(x, y, c * hi, sn * hi);
    if (r.netY === null || r.netY > NET_H + 0.12) return { vx: c * hi, vy: sn * hi };
  }
  return { vx: dir * 12, vy: 14 };
}
// Fixed speed, find the downward angle that lands on target; flatten until it clears the net.
function solveSmash(x, y, dir, v, tx) {
  let lo = -0.85, hi = 0.25;
  for (let j = 0; j < 22; j++) { const m = (lo + hi) / 2; if ((simLand(x, y, Math.cos(m) * dir * v, Math.sin(m) * v).x - tx) * dir < 0) lo = m; else hi = m; }
  let a = hi;
  for (let k = 0; k < 40; k++) { const r = simLand(x, y, Math.cos(a) * dir * v, Math.sin(a) * v); if (r.netY === null || r.netY > NET_H + 0.08) break; a += 0.03; }
  return { vx: Math.cos(a) * dir * v, vy: Math.sin(a) * v };
}

function makePlayer(side) {
  const dir = side === 'L' ? 1 : -1;
  return { side, dir, x: -dir * BASE, y: 0, vx: 0, vy: 0, input: 0, maxV: 5.6, human: false, keys: 0, target: null,
    swingT: 9, swingTo: 0, hit: false, intent: 'auto', plan: null, planId: -1, react: 0, serveT: 0, run: 0, land: 0 };
}
const pivot = p => ({ x: p.x + p.dir * PIV.x, y: p.y + PIV.y });
const opp = (m, p) => p.side === 'L' ? m.R : m.L;

function createMatch(o = {}) {
  const m = { L: makePlayer('L'), R: makePlayer('R'), sh: { x: 0, y: 1, vx: 0, vy: 0, ang: -Math.PI / 2 }, held: true,
    state: 'serve', server: Math.random() < .5 ? 'L' : 'R', score: { L: 0, R: 0 }, lastHit: null, hitId: 0, rally: 0,
    serveFlight: false, netted: false, timer: 0, time: 0, level: LEVELS[o.level] || LEVELS.pro, demo: !o.human,
    toWin: 11, cap: 15, winner: null, events: [], stats: { rally: 0, smash: 0 } };
  m.L.human = !!o.human;
  if (o.human) m.server = 'L';
  resetRally(m);
  return m;
}
function resetRally(m) {
  for (const p of [m.L, m.R]) {
    p.x = -p.dir * (m.server === p.side ? 2.4 : 2.9); p.y = p.vy = p.vx = 0;
    p.swingT = 9; p.plan = null; p.planId = -1; p.serveT = 0; p.target = null;
  }
  Object.assign(m, { held: true, state: 'serve', lastHit: null, rally: 0, serveFlight: false, netted: false });
  holdShuttle(m);
}
function holdShuttle(m) {
  const s = m[m.server];
  Object.assign(m.sh, { x: s.x + s.dir * 0.5, y: s.y + 1.0, vx: 0, vy: 0, ang: -Math.PI / 2 });
}

function swing(m, p, intent) {
  if (p.swingT < SWING_CD || m.state === 'point' || m.state === 'over') return false;
  if (m.state === 'serve' && m.server !== p.side) return false;
  p.swingT = 0; p.hit = false; p.intent = intent || 'auto';
  const pv = pivot(p), sh = m.sh;
  p.swingTo = clamp(REST - Math.atan2(sh.y - pv.y, (sh.x - pv.x) * p.dir), rad(-40), rad(200));
  if (m.state === 'serve' && m.held) serve(m, p);
  return true;
}
function serve(m, p) {
  const short = p.intent === 'drop';
  const tx = p.dir * (short ? rnd(2.15, 2.6) : rnd(5.3, 6.2));
  launch(m, p, solveLoft(m.sh.x, m.sh.y, p.dir, rad(short ? 28 : 60), tx), short ? 'Short serve' : 'High serve');
  m.held = false; m.state = 'rally'; m.serveFlight = true;
}
function launch(m, p, v, label) {
  m.sh.vx = v.vx; m.sh.vy = v.vy; m.lastHit = p.side; m.lastType = label; m.hitId++; m.rally++; p.hit = true;
  const kmh = Math.round(Math.hypot(v.vx, v.vy) * 3.6);
  if (label === 'Smash' && p.human) m.stats.smash = Math.max(m.stats.smash, kmh);
  m.events.push({ type: 'hit', side: p.side, label, kmh, x: m.sh.x, y: m.sh.y, smash: label === 'Smash', human: p.human });
}
function tryHit(m, p) {
  if (p.hit || p.swingT > SWING_WIN || m.state !== 'rally' || m.lastHit === p.side) return;
  const sh = m.sh; if (sh.x * p.dir > 0.1) return;            // never reach over the net
  const pv = pivot(p), dx = sh.x - pv.x, dy = sh.y - pv.y, d = Math.hypot(dx, dy);
  const lvl = m.level;
  if (d < REACH_MIN || d > REACH + (p.human ? lvl.assist : 0) || dx * p.dir < -0.7) return;
  m.serveFlight = false;
  const h = sh.y, dn = Math.abs(sh.x), over = h > 2.05, oppD = Math.abs(opp(m, p).x);
  let type = p.intent;
  if (type === 'smash') type = over ? 'smash' : 'drive';
  else if (type === 'drop') type = !over && dn < 1.8 ? 'net' : 'drop';
  else type = over ? 'clear' : (dn < 1.4 && h < 1.6 ? 'net' : 'lift');
  const err = p.human ? 0.1 : lvl.err;
  let d0 = { smash: oppD < 3.4 ? rnd(4.6, 5.6) : rnd(1.8, 2.8), clear: rnd(5.5, 6.3), lift: rnd(5.4, 6.2),
    drop: rnd(1.0, 2.3), net: rnd(.35, 1.1), drive: rnd(3.6, 5.2) }[type];
  d0 = Math.max(0.3, d0 + gauss() * err * (type === 'net' ? .4 : 1));
  const tx = p.dir * d0, power = (p.human ? 38 : lvl.power) * rnd(.93, 1.06);
  const ang = { clear: h < 2 ? 54 : 44, lift: 58, drop: over ? 9 : 38, net: 66, drive: 7 }[type];
  const slip = !p.human && Math.random() < lvl.err * .12;          // unforced error: long, or into the net
  const tx2 = slip && (type === 'clear' || type === 'lift') ? tx + p.dir * rnd(.6, 1.3) : tx;
  const v = type === 'smash' ? solveSmash(sh.x, sh.y, p.dir, power, tx2) : solveLoft(sh.x, sh.y, p.dir, rad(ang), tx2);
  if (slip && tx2 === tx) { v.vx *= .8; v.vy = v.vy > 0 ? v.vy * .8 : v.vy * 1.15; }
  p.swingTo = clamp(REST - Math.atan2(dy, dx * p.dir), rad(-40), rad(200));
  launch(m, p, v, LABEL[type]);
}

/* ---------- AI ---------- */
function plan(m, p, lvl) {
  const s = { ...m.sh }, maxH = PIV.y + REACH * 0.9, jumpH = maxH + 0.7, canJump = lvl.smash >= .45;
  let t = 0, best = null;
  while (s.y > 0 && t < 4) {
    stepShuttle(s, 1 / 60); t += 1 / 60;
    if (s.x * p.dir > -0.2) continue;                          // not on my side yet
    const bx = s.x - p.dir * (PIV.x + 0.3), need = Math.abs(bx - p.x) / lvl.speed + lvl.react;
    if (need > t) continue;
    if (s.y <= maxH) { best = { x: bx, t, h: s.y }; break; }
    if (canJump && s.vy < 0 && s.y <= jumpH && Math.abs(s.x) < 4.5) { best = { x: bx, t, h: s.y, jump: true }; break; }
  }
  if (!best) best = { x: s.x - p.dir * (PIV.x + 0.1), t, h: 0 }; // scramble for the landing spot
  best.x = p.dir > 0 ? clamp(best.x, -7.6, -0.35) : clamp(best.x, 0.35, 7.6);
  const hard = { Smash: 1, Drive: .45, 'Net shot': .35, Drop: .2 }[m.lastType] || 0;
  best.at = m.time + t; best.miss = Math.random() < lvl.miss + hard * lvl.pressure;
  return best;
}
function aiIntent(m, p, lvl) {
  const h = m.sh.y, myD = Math.abs(p.x), oppD = Math.abs(opp(m, p).x), r = Math.random();
  if (h > 2.05) {                                   // overhead: smash more the closer we are, mix in drops
    const ps = lvl.smash * clamp((6.4 - myD) / 3, .3, 1);
    if (r < ps) return 'smash';
    if (r < ps + .28 + (oppD > 3.8 ? .15 : 0)) return 'drop';
    return 'auto';
  }
  if (Math.abs(m.sh.x) < 2 && r < .6) return 'drop';   // near the net: tumble it back over
  if (oppD > 4 && r < .35) return 'drop';
  return 'auto';
}
function steer(p, tx, v) { p.input = clamp((tx - p.x) * 2.5, -1, 1); p.maxV = v; }
function aiTick(m, p, dt) {
  const lvl = m.level, sh = m.sh;
  if (m.state === 'serve') {
    steer(p, -p.dir * (m.server === p.side ? 2.4 : 2.9), lvl.speed);
    if (m.server === p.side && (p.serveT += dt) > 0.9) swing(m, p, Math.random() < .3 ? 'drop' : 'auto');
    return;
  }
  if (m.state !== 'rally' || m.lastHit === p.side) { steer(p, -p.dir * BASE, lvl.speed * .7); return; }
  if (p.planId !== m.hitId) { p.planId = m.hitId; p.react = lvl.react * rnd(.8, 1.25); p.plan = plan(m, p, lvl); }
  if (p.react > 0) { p.react -= dt; p.input = 0; } else steer(p, p.plan.x, lvl.speed);
  if (p.plan.jump && p.y === 0 && p.plan.at - m.time < 0.27) p.vy = JUMP_V;
  if (p.plan.miss) return;
  const pv = pivot(p), ax = sh.x + sh.vx * 0.05, ay = sh.y + sh.vy * 0.05;
  if (Math.hypot(ax - pv.x, ay - pv.y) < REACH && sh.x * p.dir <= 0.1) swing(m, p, aiIntent(m, p, lvl));
}

/* ---------- the match loop ---------- */
function movePlayer(p, dt) {
  const tv = p.input * p.maxV, a = 40 * dt;
  p.vx += clamp(tv - p.vx, -a, a);
  p.x += p.vx * dt;
  const lo = p.dir > 0 ? -7.6 : 0.35, hi = p.dir > 0 ? -0.35 : 7.6;
  if (p.x < lo || p.x > hi) { p.x = clamp(p.x, lo, hi); p.vx = 0; }
  if (p.y > 0 || p.vy > 0) {
    p.vy -= BODY_G * dt; p.y += p.vy * dt;
    if (p.y <= 0) { if (p.vy < -2) p.land = 0.14; p.y = 0; p.vy = 0; }
  }
  p.land = Math.max(0, p.land - dt);
  p.run += Math.abs(p.vx) * dt * 4.2;
  p.swingT += dt;
}
function humanTick(m, p) {
  p.maxV = 6;
  if (p.keys) { p.input = p.keys; p.target = null; }
  else if (p.target !== null) p.input = clamp((p.target - p.x) * 2.5, -1, 1);
  else p.input = 0;
}
function land(m) {
  const x = m.sh.x, sideLanded = x < 0 ? 'L' : 'R', other = s => s === 'L' ? 'R' : 'L';
  let winner, call;
  if (m.serveFlight && sideLanded !== m.lastHit && Math.abs(x) < SHORT) { winner = sideLanded; call = 'Short serve'; }
  else if (Math.abs(x) <= HALF) { winner = other(sideLanded); call = m.netted && sideLanded === m.lastHit ? 'Net' : 'In'; }
  else { winner = other(m.lastHit); call = 'Out'; }
  m.sh.y = 0; m.sh.vx = m.sh.vy = 0;
  m.score[winner]++; m.server = winner; m.state = 'point'; m.timer = 1.5;
  m.stats.rally = Math.max(m.stats.rally, m.rally);
  const w = m.score[winner], l = m.score[other(winner)];
  const done = (w >= m.toWin && w - l >= 2) || w >= m.cap;
  m.events.push({ type: 'land', call, winner, x, rally: m.rally, done });
  if (done) {
    if (m.demo) { m.score.L = m.score.R = 0; }
    else { m.winner = winner; m.state = 'over'; m.events.push({ type: 'over', winner }); }
  }
}
function update(m, dt) {
  m.time += dt;
  for (const p of [m.L, m.R]) { if (p.human) humanTick(m, p); else aiTick(m, p, dt); movePlayer(p, dt); }
  const sh = m.sh;
  if (m.state === 'serve') { if (m.held) holdShuttle(m); return; }
  if (m.state === 'point') { m.timer -= dt; if (m.timer <= 0) resetRally(m); return; }
  if (m.state !== 'rally') return;
  const px = sh.x;
  stepShuttle(sh, dt);
  if (!m.netted && (px < 0) !== (sh.x < 0) && sh.y < NET_H) {
    m.netted = true; sh.x = px < 0 ? -0.05 : 0.05; sh.vx *= -0.1; sh.vy = Math.min(sh.vy, 0) * 0.3;
    m.events.push({ type: 'net' });
  }
  // the shuttle turns cork-first, with a little lag: after a hit you see it flip
  const want = Math.atan2(sh.vy, sh.vx); let dA = want - sh.ang;
  dA = Math.atan2(Math.sin(dA), Math.cos(dA)); sh.ang += dA * Math.min(1, dt * 16);
  tryHit(m, m.L); tryHit(m, m.R);
  if (sh.y <= 0) land(m);
}

const core = { createMatch, update, swing, LEVELS, STEP, TIME_SCALE, simLand, solveLoft, solveSmash, NET_H, HALF };
if (typeof module === 'object' && module.exports) { module.exports = core; return; }
if (typeof document === 'undefined') return;

/* ====================================================================== */
/* ---------- UI: canvas renderer, input, sound ---------- */
const $ = s => document.querySelector(s);
const section = $('#play'), canvas = $('#court'), ctx = canvas.getContext('2d');
if (!section || !canvas) return;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = matchMedia('(pointer: coarse)').matches;
const ui = { over: $('#gOver'), card: $('#gCard'), play: $('#gPlay'), title: $('#gTitle'), text: $('#gText'), tag: $('#gTag'),
  sL: $('#gsL'), sR: $('#gsR'), status: $('#gStatus'), pause: $('#gPause'), sound: $('#gSound'), seg: section.querySelectorAll('[data-level]') };

let level = 'pro', match = createMatch({}), playing = false, paused = false, visible = true, autoPaused = false;
let W = 0, H = 0, S = 1, FLOOR = 0, DPR = 1, last = 0, acc = 0, hitstop = 0, shake = 0;
const OBL = 0.22, DZ = 0.42;
const trail = [], parts = [], labels = [];
const best = JSON.parse(localStorage.getItem('tb-best') || '{"rally":0,"smash":0}');

/* turtle sprites, built from the hero turtle drawing so they always match */
const sprite = { back: null, front: null, racket: null, w: 0 };
function css(name) { return getComputedStyle(section).getPropertyValue(name).trim(); }
async function buildSprites() {
  const svg = $('.turtle svg'); if (!svg) return;
  const body = svg.querySelector('.body'), kids = [...body.children], ri = kids.findIndex(k => k.classList.contains('racket'));
  const defs = svg.querySelector('defs').innerHTML;
  const obj = css('--obj') || '#d4ff3a';
  const style = `<style>.hdl{stroke:${css('--handle') || '#fff'}}.str{stroke:${css('--strings') || 'rgba(255,255,255,.6)'}}[fill="#d4ff3a"]{fill:${obj}}[stroke="#d4ff3a"]{stroke:${obj}}</style>`;
  const pxW = Math.round(630 * U * S * DPR), pxH = Math.round(594 * U * S * DPR);
  const mk = inner => new Promise(res => {
    const img = new Image();
    img.onload = () => res(img); img.onerror = () => res(null);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${pxW}" height="${pxH}" viewBox="10 36 630 594">${style}<defs>${defs}</defs>${inner}</svg>`);
  });
  const [back, racket, front] = await Promise.all([
    mk(kids.slice(0, ri).map(k => k.outerHTML).join('')), mk(kids[ri].innerHTML), mk(kids.slice(ri + 1).map(k => k.outerHTML).join(''))]);
  Object.assign(sprite, { back, racket, front });
}

function resize() {
  const w = canvas.parentElement.clientWidth;
  const h = Math.round(w * (w < 640 ? 0.9 : 0.42));
  if (w === W && h === H) return;
  W = w; H = h; DPR = Math.min(2, devicePixelRatio || 1);
  canvas.width = W * DPR; canvas.height = H * DPR; canvas.style.height = H + 'px';
  S = W / (w < 640 ? 15.6 : 16.4); FLOOR = H - (DZ + 0.3) * S;
  buildSprites();
}
const P = (x, y, z = 0) => [W / 2 + x * S + z * OBL * S, FLOOR - y * S + z * DZ * S];

/* ---------- drawing ---------- */
function line(pts, w, color) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke(); }
function poly(pts, fill) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
function drawCourt(c) {
  ctx.fillStyle = c.deep; ctx.fillRect(0, 0, W, H);
  const wall = ctx.createLinearGradient(0, 0, 0, FLOOR);   // same hue, a touch darker at the top: hall wall
  wall.addColorStop(0, 'rgba(0,0,0,.16)'); wall.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = wall; ctx.fillRect(0, 0, W, FLOOR);
  poly([P(-8.4, 0, -1.3), P(8.4, 0, -1.3), P(8.4, 0, 1.6), P(-8.4, 0, 1.6)], 'rgba(0,0,0,.12)');
  poly([P(-HALF, 0, -1), P(HALF, 0, -1), P(HALF, 0, 1), P(-HALF, 0, 1)], c.bg);
  const lw = Math.max(1.5, 0.045 * S), white = c.line;
  for (const z of [-1, -0.87, 0.87, 1]) line([P(-HALF, 0, z), P(HALF, 0, z)], z === -1 || z === 1 ? lw : lw * .8, white);
  for (const x of [-HALF, -5.94, -SHORT, SHORT, 5.94, HALF]) line([P(x, 0, -1), P(x, 0, 1)], lw, white);
  line([P(-HALF, 0, 0), P(-SHORT, 0, 0)], lw * .8, white); line([P(SHORT, 0, 0), P(HALF, 0, 0)], lw * .8, white);
}
function drawNet(c) {
  const bot = 0.79;
  poly([P(0, NET_H, -1), P(0, NET_H, 1), P(0, bot, 1), P(0, bot, -1)], 'rgba(255,255,255,.1)');
  ctx.save(); ctx.globalAlpha = .45;
  for (let i = 1; i < 14; i++) { const z = -1 + i / 7; line([P(0, NET_H, z), P(0, bot, z)], 1, c.line); }
  for (let j = 1; j < 5; j++) { const y = bot + (NET_H - bot) * j / 5; line([P(0, y, -1), P(0, y, 1)], 1, c.line); }
  ctx.restore();
  line([P(0, NET_H, -1), P(0, NET_H, 1)], Math.max(3, .07 * S), c.line);
  for (const z of [-1, 1]) line([P(0, 0, z), P(0, NET_H + .02, z)], Math.max(3, .06 * S), c.post);
}
function shadow(x, y, r) {
  const [sx, sy] = P(x, 0);
  const k = clamp(1 - y / 5, .25, 1);
  ctx.fillStyle = `rgba(0,0,0,${.28 * k})`;
  ctx.beginPath(); ctx.ellipse(sx, sy, r * S * (0.6 + .4 * k), r * S * .22 * (0.6 + .4 * k), 0, 0, 7); ctx.fill();
}
const easeOut = t => 1 - Math.pow(1 - t, 3), easeIO = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, lerp = (a, b, t) => a + (b - a) * t;
function racketRot(p) {
  const t = p.swingT, to = p.swingTo, wind = to - rad(95), follow = to + rad(28);
  if (t < .05) return lerp(0, wind, easeOut(t / .05));
  if (t < .13) return lerp(wind, follow, easeOut((t - .05) / .08));
  if (t < .45) return lerp(follow, 0, easeIO((t - .13) / .32));
  return 0;
}
function drawTurtle(p) {
  shadow(p.x, p.y, .95);
  if (!sprite.back) return;
  const bob = Math.abs(p.vx) > .4 && p.y === 0 ? Math.abs(Math.sin(p.run)) * .05 : 0;
  const [sx, sy] = P(p.x, p.y + bob), k = U * S, sq = p.land > 0 ? Math.sin(p.land / .14 * Math.PI) * .07 : 0;
  ctx.save(); ctx.translate(sx, sy);
  if (p.dir < 0) ctx.scale(-1, 1);
  ctx.rotate(clamp(p.vx * p.dir * .012, -.08, .08));
  ctx.scale(1 + sq, 1 - sq);
  const x0 = (10 - 300) * k, y0 = (36 - 606) * k, w = 630 * k, h = 594 * k, px = (450 - 300) * k, py = (296 - 606) * k;
  ctx.drawImage(sprite.back, x0, y0, w, h);
  ctx.save(); ctx.translate(px, py); ctx.rotate(racketRot(p)); ctx.translate(-px, -py);
  if (sprite.racket) ctx.drawImage(sprite.racket, x0, y0, w, h);
  ctx.restore();
  if (sprite.front) ctx.drawImage(sprite.front, x0, y0, w, h);
  ctx.restore();
}
function drawShuttle(c) {
  const sh = match.sh;
  if (match.state === 'rally') { trail.push(P(sh.x, sh.y)); if (trail.length > 14) trail.shift(); } else trail.length = 0;
  for (let i = 1; i < trail.length; i++) line([trail[i - 1], trail[i]], (i / trail.length) * .07 * S, `rgba(255,255,255,${i / trail.length * .45})`);
  if (match.state !== 'over') shadow(sh.x, sh.y, .18);
  const [sx, sy] = P(sh.x, sh.y), r = Math.max(4, .075 * S), L = r * 3.2;
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(-sh.ang);
  ctx.beginPath(); ctx.moveTo(0, -r * .8); ctx.lineTo(-L, -r * 1.9); ctx.quadraticCurveTo(-L - r * .4, 0, -L, r * 1.9); ctx.lineTo(0, r * .8); ctx.closePath();
  ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(30,80,60,.45)'; ctx.stroke();
  ctx.beginPath(); for (const f of [-.55, 0, .55]) { ctx.moveTo(-r * .3, f * r * .6); ctx.lineTo(-L * .95, f * r * 1.7); } ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.fillStyle = c.obj; ctx.fillRect(-r * .35, -r, r * .7, r * 2);
  ctx.restore();
  const top = FLOOR / S - .4;   // shuttle above the frame: show where it is and how high
  if (sh.y > top) {
    const x = P(sh.x, 0)[0];
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(x, 6); ctx.lineTo(x - 7, 18); ctx.lineTo(x + 7, 18); ctx.closePath(); ctx.fill();
    ctx.font = `500 12px ${c.mono}`; ctx.textAlign = 'center'; ctx.fillText(sh.y.toFixed(1) + ' m', x, 34);
  }
}
function burst(x, y, n, power) {
  if (reduce) return;
  for (let i = 0; i < n; i++) parts.push({ x, y, vx: rnd(-2, 2) * power, vy: rnd(-.5, 3) * power, a: rnd(0, 6), va: rnd(-12, 12), life: rnd(.4, .8), t: 0 });
}
function drawParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const q = parts[i]; q.t += dt; if (q.t > q.life) { parts.splice(i, 1); continue; }
    q.vx *= .96; q.vy = q.vy * .96 - 4 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.a += q.va * dt;
    const [sx, sy] = P(q.x, q.y);
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(q.a); ctx.globalAlpha = 1 - q.t / q.life;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(0, 0, .07 * S, .022 * S, 0, 0, 7); ctx.fill(); ctx.restore();
  }
}
function say(text, x, y, big, color) { labels.push({ text, x, y, big, color, t: 0, life: big ? 1.4 : .9 }); }
function drawLabels(dt, c) {
  ctx.textAlign = 'center';
  for (let i = labels.length - 1; i >= 0; i--) {
    const l = labels[i]; l.t += dt; if (l.t > l.life) { labels.splice(i, 1); continue; }
    const k = l.t / l.life, [sx, sy] = P(l.x, l.y);
    ctx.globalAlpha = k < .15 ? k / .15 : 1 - Math.max(0, (k - .6) / .4);
    ctx.font = l.big ? `600 ${Math.round(clamp(S * .5, 18, 34))}px ${c.sans}` : `500 ${Math.round(clamp(S * .2, 11, 15))}px ${c.mono}`;
    ctx.fillStyle = l.color || '#fff';
    ctx.fillText(l.text, sx, sy - (l.big ? 0 : easeOut(Math.min(1, l.t / .5)) * 18));
  }
  ctx.globalAlpha = 1;
}
let colors = null;
function readColors() {
  const cs = getComputedStyle(section);
  colors = { bg: cs.getPropertyValue('--bg').trim(), deep: cs.getPropertyValue('--deep').trim(), line: 'rgba(255,255,255,.88)',
    post: cs.getPropertyValue('--tx').trim() || '#fff', obj: cs.getPropertyValue('--obj').trim() || '#d4ff3a',
    acc: cs.getPropertyValue('--acc').trim() || '#d4ff3a', mono: cs.getPropertyValue('--mono').trim() || 'monospace', sans: cs.getPropertyValue('--sans').trim() || 'sans-serif' };
}
function render(dt) {
  if (!colors) readColors();
  const c = colors;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (shake > 0 && !reduce) { ctx.translate(rnd(-1, 1) * shake * 8, rnd(-1, 1) * shake * 8); shake = Math.max(0, shake - dt * 4); }
  drawCourt(c); drawNet(c);
  drawTurtle(match.L); drawTurtle(match.R);
  drawShuttle(c); drawParts(dt); drawLabels(dt, c);
}

/* ---------- sound: synthesized, no files ---------- */
const sfx = {
  ac: null, on: localStorage.getItem('tb-sound') !== 'off',
  init() { if (!this.ac) { try { this.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { } } if (this.ac && this.ac.state === 'suspended') this.ac.resume(); },
  noise(dur, f0, f1, q, vol, t0 = 0) {
    const ac = this.ac, t = ac.currentTime + t0, len = Math.ceil(ac.sampleRate * dur), b = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = b; f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .005); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    s.connect(f).connect(g).connect(ac.destination); s.start(t); s.stop(t + dur);
  },
  tone(freq, dur, vol, t0 = 0, type = 'sine') {
    const ac = this.ac, t = ac.currentTime + t0, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur);
  },
  ok() { return this.on && this.ac && playing; },
  hit(kmh, smash) { if (!this.ok()) return; this.noise(.06, 2600 + kmh * 6, 1200, 1.4, smash ? .9 : .5); this.tone(smash ? 140 : 190, .07, smash ? .5 : .25); if (smash) this.noise(.25, 700, 3200, .8, .25, .01); },
  net() { if (this.ok()) this.noise(.18, 500, 200, .7, .4); },
  point(win) { if (!this.ok()) return; this.tone(win ? 660 : 330, .14, .18); this.tone(win ? 990 : 247, .22, .18, .1); },
  over(win) { if (!this.ok()) return; (win ? [523, 659, 784, 1047] : [392, 330, 262]).forEach((f, i) => this.tone(f, .3, .18, i * .12, 'triangle')); }
};

/* ---------- events -> feedback ---------- */
function handleEvents() {
  for (const e of match.events) {
    if (e.type === 'hit') {
      const p = match[e.side];
      say(e.smash ? `Smash ${e.kmh} km/h` : e.label, p.x, p.y + 2.7);
      burst(e.x, e.y, e.smash ? 9 : 4, e.smash ? 1.4 : .8);
      if (e.smash) { hitstop = .07; shake = .7; }
      sfx.hit(e.kmh, e.smash);
    } else if (e.type === 'net') sfx.net();
    else if (e.type === 'land') {
      say(e.call, e.x, .9, true, e.call === 'In' ? '#fff' : colors.acc);
      burst(e.x, .02, 5, .5);
      if (playing) {
        sfx.point(e.winner === 'L');
        if (e.rally > best.rally) { best.rally = e.rally; save(); }
        setStatus(e.winner === 'L' ? `Your point · ${e.call.toLowerCase()} · rally ${e.rally}` : `Turtle's point · ${e.call.toLowerCase()} · rally ${e.rally}`);
      }
      setScore();
    } else if (e.type === 'over') {
      sfx.over(e.winner === 'L');
      if (match.stats.smash > best.smash) { best.smash = match.stats.smash; save(); }
      setTimeout(() => showCard('over'), 900);
    }
  }
  match.events.length = 0;
}
function save() { try { localStorage.setItem('tb-best', JSON.stringify(best)); } catch (e) { } }
function tick(el, v) { if (el.textContent !== v) { el.textContent = v; el.classList.remove('tk'); void el.offsetWidth; el.classList.add('tk'); } }
function setScore() { tick(ui.sL, String(match.score.L).padStart(2, '0')); tick(ui.sR, String(match.score.R).padStart(2, '0')); }
function setStatus(t) { ui.status.textContent = t; }

/* ---------- loop ---------- */
function frame(now) {
  requestAnimationFrame(frame);
  if (!visible || document.hidden) { last = now; return; }
  const dt = Math.min(.05, (now - last) / 1000 || 0); last = now;
  if (!paused && !(reduce && !playing)) {
    if (hitstop > 0) hitstop -= dt;
    else { acc += dt * TIME_SCALE; while (acc >= STEP) { update(match, STEP); acc -= STEP; } }
    handleEvents();
  }
  render(paused ? 0 : dt);
}

/* ---------- controls ---------- */
const human = () => match.L;
function act(intent) { if (playing && !paused) swing(match, human(), intent); }
function jump() { const p = human(); if (playing && !paused && p.y === 0 && match.state !== 'over') p.vy = JUMP_V; }
const held = { l: 0, r: 0 };
function keys(e, down) {
  if (!playing || !visible) return;
  if (e.target.closest && e.target.closest('input,textarea,select')) return;
  const k = e.key.toLowerCase(); let used = true;
  if (k === 'arrowleft' || k === 'a') held.l = down;
  else if (k === 'arrowright' || k === 'd') held.r = down;
  else if (k === 'arrowup' || k === 'w') { if (down) jump(); }
  else if (k === ' ' || k === 'j') { if (down && !e.repeat) act('auto'); }
  else if (k === 'x' || k === 'k') { if (down && !e.repeat) act('smash'); }
  else if (k === 'z' || k === 'l') { if (down && !e.repeat) act('drop'); }
  else if (k === 'p' || k === 'escape') { if (down) setPaused(!paused); }
  else used = false;
  if (used) e.preventDefault();
  human().keys = held.r - held.l;
}
addEventListener('keydown', e => keys(e, 1));
addEventListener('keyup', e => keys(e, 0));
addEventListener('blur', () => { held.l = held.r = 0; human().keys = 0; });

// pointer: the turtle runs toward your finger or cursor, tap or click to hit
const toWorldX = cx => (cx - canvas.getBoundingClientRect().left - W / 2) / S;
let touchId = null;
canvas.addEventListener('pointermove', e => { if (!playing || e.pointerType === 'touch' && e.pointerId !== touchId) return; if (e.pointerType === 'mouse' || touchId !== null) human().target = toWorldX(e.clientX) - PIV.x; });
canvas.addEventListener('pointerdown', e => {
  if (!playing) return;
  if (e.pointerType === 'touch') { if (touchId !== null) return; touchId = e.pointerId; canvas.setPointerCapture(e.pointerId); human().target = toWorldX(e.clientX) - PIV.x; }
  else act('auto');
});
const endTouch = e => { if (e.pointerId === touchId) { touchId = null; } };
canvas.addEventListener('pointerup', e => { if (e.pointerId === touchId) act('auto'); endTouch(e); });
canvas.addEventListener('pointercancel', endTouch);
section.querySelectorAll('[data-act]').forEach(b => b.addEventListener('pointerdown', e => {
  e.preventDefault(); const a = b.dataset.act; if (a === 'jump') jump(); else act(a);
}));

function setPaused(v) {
  paused = v; autoPaused = false;
  ui.pause.setAttribute('aria-pressed', v); ui.pause.setAttribute('aria-label', v ? 'Resume' : 'Pause');
  section.classList.toggle('paused', v);
  if (v) setStatus('Paused · press P to resume');
}
ui.pause.addEventListener('click', () => playing && setPaused(!paused));
function setSound(v) { sfx.on = v; ui.sound.setAttribute('aria-pressed', v); ui.sound.setAttribute('aria-label', v ? 'Sound on' : 'Sound off'); try { localStorage.setItem('tb-sound', v ? 'on' : 'off'); } catch (e) { } }
ui.sound.addEventListener('click', () => { sfx.init(); setSound(!sfx.on); });
setSound(sfx.on);

ui.seg.forEach(b => b.addEventListener('click', () => {
  level = b.dataset.level; ui.seg.forEach(x => x.setAttribute('aria-checked', x === b));
}));
function start() {
  sfx.init();
  match = createMatch({ human: true, level }); playing = true; paused = false;
  trail.length = parts.length = labels.length = 0;
  section.classList.add('playing'); ui.over.hidden = true;
  setScore(); setStatus(`You serve · ${LEVELS[level].name} turtle · first to 11`);
  canvas.focus({ preventScroll: true });
}
ui.play.addEventListener('click', start);
function showCard(kind) {
  playing = false; section.classList.remove('playing'); held.l = held.r = 0;
  if (kind === 'over') {
    const won = match.winner === 'L', s = `${match.score.L}–${match.score.R}`;
    ui.tag.textContent = won ? 'Match won' : 'Match lost';
    ui.title.textContent = won ? `You beat the ${LEVELS[level].name.toLowerCase()} turtle ${s}` : `The turtle takes it ${match.score.R}–${match.score.L}`;
    ui.text.textContent = `Longest rally ${match.stats.rally} · fastest smash ${match.stats.smash ? match.stats.smash + ' km/h' : 'none yet'} · best rally ever ${best.rally}`;
    ui.play.firstChild.textContent = 'Rematch';
    setStatus(won ? 'You won. Now do it on 6 February' : 'Warm up done. Try again?');
  }
  ui.over.hidden = false;
  match = createMatch({}); match.demo = true;      // back to the demo rally behind the card
}

// pause when off screen or tab hidden; resume where it was
new IntersectionObserver(([en]) => {
  visible = en.isIntersecting;
  if (!visible && playing && !paused) { setPaused(true); autoPaused = true; }
}, { threshold: .25 }).observe(section);
document.addEventListener('visibilitychange', () => { if (document.hidden && playing && !paused) { setPaused(true); autoPaused = true; } });

addEventListener('resize', () => { resize(); readColors(); });
resize(); readColors(); setScore();
if (coarse) section.classList.add('touch');
requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
})();
