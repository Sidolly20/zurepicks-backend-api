// ai-engine.js: the picking rules behind the AI Picker. No page code here, so it can be tested on its own.
// 2 odds, 3 odds and the single shot work the same way as before; bigger targets, filters,
// your own locked picks and result checking are built on top of the same steps.

export const L = { o: ['Home win', 'Draw', 'Away win'], dc: ['Home or draw', 'Home or away', 'Draw or away'], ou: ['Over 2.5 goals', 'Under 2.5 goals'], o15: ['Over 1.5 goals', 'Under 1.5 goals'], bt: ['Both teams to score', 'Not both to score'] };
export const XD = { h05: ['Home team over 0.5 goals', 'Home team under 0.5 goals'], h15: ['Home team over 1.5 goals', 'Home team under 1.5 goals'], a05: ['Away team over 0.5 goals', 'Away team under 0.5 goals'], a15: ['Away team over 1.5 goals', 'Away team under 1.5 goals'], o05: ['Over 0.5 goals', 'Under 0.5 goals'], u35: ['Over 3.5 goals', 'Under 3.5 goals'], u45: ['Over 4.5 goals', 'Under 4.5 goals'], ht05: ['Over 0.5 first-half goals', 'Under 0.5 first-half goals'], dnb: ['Home to win (draw no bet)', 'Away to win (draw no bet)'], ahh15: ['Home +1.5 handicap', 'Away -1.5 handicap'], aha15: ['Away +1.5 handicap', 'Home -1.5 handicap'] };
export const label = (k, i) => (k.startsWith('x:') ? XD[k.slice(2)] : L[k])?.[i] || '';

export const MARKETS = [['win', 'Win'], ['dc', 'Double chance'], ['goals', 'Goals'], ['btts', 'Both score']];
export const groupOf = (k) => (k === 'o' || k === 'x:dnb' || k === 'x:ahh15' || k === 'x:aha15' ? 'win' : k === 'dc' ? 'dc' : k === 'bt' ? 'btts' : 'goals');

const ok = (a) => Array.isArray(a) && a.length > 1 && a.every((x) => x > 1);
/* power-method margin removal: finds k so that sum((1/odds)^k)=1 */
export const nm = (a) => { const p = a.map((x) => 1 / x); let lo = 1, hi = 10; for (let n = 0; n < 40; n++) { const k = (lo + hi) / 2; p.reduce((t, x) => t + x ** k, 0) > 1 ? (lo = k) : (hi = k); } const k = (lo + hi) / 2, q = p.map((x) => x ** k), s = q.reduce((t, x) => t + x, 0); return q.map((x) => x / s); };

export const gid = (g) => String(g.m.id || g.m.bid || g.m.h + g.m.a);

// The most likely outcome of each market for each game, if its chance reaches "floor".
export function legs(ms, floor, markets) {
  const out = [];
  for (const m of ms) {
    const add = (k, od) => {
      if (!ok(od) || (markets && markets.length && !markets.includes(groupOf(k)))) return;
      const q = nm(od), i = q.indexOf(Math.max(...q)), c = q[i] * 100;
      if (c >= floor && od[i] >= 1.05) out.push({ m, k, i, c, od: od[i], lb: label(k, i) });
    };
    for (const k of ['o', 'ou', 'o15', 'bt', 'dc']) add(k, m[k]);
    for (const x of m.mk || []) if (XD[x[0]]) add('x:' + x[0], [x[1], x[2]]);
  }
  return out;
}

/* league spread: keep only each league's 2 strongest matches so one big league can't dominate */
export function cap(a) {
  const by = {};
  a.forEach((g) => { const l = (by[g.m.lg] = by[g.m.lg] || {}), k = gid(g); l[k] = Math.max(l[k] || 0, g.c); });
  const keep = new Set();
  for (const l in by) Object.entries(by[l]).sort((x, y) => y[1] - x[1]).slice(0, 2).forEach((e) => keep.add(e[0]));
  return a.filter((g) => keep.has(gid(g)));
}

/* One leg per match, up to maxL legs, total odds inside [lo,hi], lowest combined risk. */
export function dpPick(pool, lo, hi, maxL, minL, shuffle, rng = Math.random) {
  const S = 200, W = Math.ceil(Math.log(hi) * S), B = {};
  if (W < 1 || maxL < 1) return null;
  const noise = new Map();
  pool.forEach((g) => { noise.set(g, shuffle ? rng() * 0.5 : 0); (B[gid(g)] = B[gid(g)] || []).push(g); });
  let dp = Array.from({ length: maxL + 1 }, () => new Array(W + 1).fill(null));
  dp[0][0] = { c: 0, p: null, g: null };
  for (const id in B) {
    const nx = dp.map((r) => r.slice());
    for (let k = 0; k < maxL; k++) for (let w = 0; w <= W; w++) {
      const s = dp[k][w];
      if (!s) continue;
      for (const g of B[id]) {
        const w2 = w + Math.round(Math.log(g.od) * S);
        if (w2 > W) continue;
        const c = s.c - Math.log(g.c / 100) * (1 + noise.get(g)), t = nx[k + 1][w2];
        if (!t || c < t.c) nx[k + 1][w2] = { c, p: s, g };
      }
    }
    dp = nx;
  }
  let best = null;
  for (let k = minL; k <= maxL; k++) for (let w = 0; w <= W; w++) {
    let s = dp[k][w];
    if (!s) continue;
    const lg = [];
    for (; s && s.g; s = s.p) lg.push(s.g);
    const prod = lg.reduce((t, g) => t * g.od, 1);
    if (prod < lo || prod > hi) continue;
    let pr = 1, pen = 1;
    const lc = {};
    lg.forEach((g) => { pr *= g.c / 100; lc[g.m.lg] = (lc[g.m.lg] || 0) + 1; if (lc[g.m.lg] > 1) pen *= 0.98; });
    pr *= pen;
    const sc = pr * (0.9 + 0.2 * Math.min(...lg.map((g) => g.c / 100)));
    if (!best || sc > best.sc) best = { legs: lg, prod, pr, sc };
  }
  return best;
}

export function plan(target, filtered) {
  const extra = filtered ? [70, 65, 60] : [];
  if (target === 2) return { ranges: [[1.95, 2.15], [1.85, 2.3]], max: 4, min: 2, floors: [80, 75, ...extra] };
  if (target === 3) return { ranges: [[2.9, 3.2], [2.7, 3.4]], max: 6, min: 3, floors: [80, 75, ...extra] };
  return {
    ranges: [[target * 0.97, target * 1.08], [target * 0.9, target * 1.18]],
    max: Math.min(15, Math.ceil(Math.log(target) / Math.log(1.4)) + 1),
    min: target < 1.8 ? 1 : 2,
    floors: [75, 70, 65, 60],
  };
}

export const product = (ls) => ls.reduce((t, g) => t * g.od, 1);
export const chance = (ls) => ls.reduce((t, g) => t * (g.c / 100), 1);
export const slipKey = (ls) => ls.map((g) => gid(g) + g.k + g.i).sort().join();

/*
 * Builds a slip near "target" odds.
 * locked: picks the visitor chose to keep. banned: match ids that must not be used.
 * avoid: the key of the slip on screen, so "Shuffle" can give a different one.
 * Returns { legs, floor } or { error: 'over' | 'none' }.
 */
export function buildSlip(ms, { target, markets = [], locked = [], banned = [], shuffle = false, avoid = '', rng = Math.random }) {
  const p = plan(target, markets.length > 0), have = product(locked);
  if (locked.length && have > p.ranges[1][1]) return { error: 'over' };
  if (locked.length && have >= p.ranges[1][0]) return { legs: locked.slice(), floor: null };
  const used = new Set([...locked.map(gid), ...banned.map(String)]);
  const maxL = Math.max(p.max, locked.length + 3) - locked.length;
  const minL = Math.max(1, p.min - locked.length);
  let same = null;
  for (const floor of p.floors) {
    const pool = cap(legs(ms, floor, markets).filter((g) => !used.has(gid(g))));
    if (!pool.length) continue;
    for (const [lo, hi] of p.ranges) {
      for (let t = 0; t < (shuffle ? 5 : 1); t++) {
        const r = dpPick(pool, lo / have, hi / have, maxL, minL, shuffle, rng);
        if (!r) break;
        const all = [...locked, ...r.legs];
        const out = { legs: all, floor: Math.floor(Math.min(...r.legs.map((g) => g.c))), tier: floor, games: new Set(pool.map(gid)).size };
        if (!shuffle || slipKey(all) !== avoid) return out;
        same = same || out;
      }
      if (same) break;
    }
  }
  return same || { error: 'none' };
}

/* Single shot: every market, odds near 2.00, best chance per match, two games at most. */
export function singlePick(ms, seed = 0, markets = []) {
  const all = legs(ms, 40, markets);
  for (const [a, b] of [[1.9, 2.2], [1.85, 2.3]]) {
    const best = {};
    all.filter((g) => g.od >= a && g.od <= b).forEach((g) => { const k = gid(g); if (!best[k] || g.c - Math.abs(g.od - 2) * 3 > best[k].c - Math.abs(best[k].od - 2) * 3) best[k] = g; });
    const list = Object.values(best).sort((x, y) => y.c - x.c);
    if (list.length >= 2 || (list.length && b === 2.3)) { const off = seed % Math.max(1, list.length - 1); return { legs: list.slice(off, off + 2), games: list.length }; }
  }
  return null;
}

/* ---------- checking results ---------- */
const WIN = {
  o: [(h, a) => h > a, (h, a) => h === a, (h, a) => a > h],
  dc: [(h, a) => h >= a, (h, a) => h !== a, (h, a) => a >= h],
  ou: [(h, a) => h + a > 2.5, (h, a) => h + a < 2.5],
  o15: [(h, a) => h + a > 1.5, (h, a) => h + a < 1.5],
  bt: [(h, a) => h > 0 && a > 0, (h, a) => !(h > 0 && a > 0)],
  'x:h05': [(h) => h > 0.5, (h) => h < 0.5], 'x:h15': [(h) => h > 1.5, (h) => h < 1.5],
  'x:a05': [(h, a) => a > 0.5, (h, a) => a < 0.5], 'x:a15': [(h, a) => a > 1.5, (h, a) => a < 1.5],
  'x:o05': [(h, a) => h + a > 0.5, (h, a) => h + a < 0.5], 'x:u35': [(h, a) => h + a > 3.5, (h, a) => h + a < 3.5],
  'x:u45': [(h, a) => h + a > 4.5, (h, a) => h + a < 4.5],
  'x:dnb': [(h, a) => (h === a ? null : h > a), (h, a) => (h === a ? null : a > h)],
  'x:ahh15': [(h, a) => h + 1.5 > a, (h, a) => a - 1.5 > h], 'x:aha15': [(h, a) => a + 1.5 > h, (h, a) => h - 1.5 > a],
};
const LIVE = ['1H', 'HT', '2H', 'ET', 'P', 'BT', 'LIVE'], OFF = ['PST', 'CANC', 'ABD', 'AWD', 'WO', 'SUSP'];

// 'won' | 'lost' | 'void' | 'live' | 'wait' | 'check' (cannot be judged from the data we hold)
export function grade(leg, m, now = Date.now()) {
  if (!m) return 'check';
  if (OFF.includes(m.st)) return 'void';
  const score = Array.isArray(m.sc) && m.sc[0] != null && m.sc[1] != null;
  if (m.st === 'AET' || m.st === 'PEN') return 'check'; // most markets settle on 90 minutes
  if (m.st === 'FT' && score) {
    const rule = WIN[leg.k]?.[leg.i]; // first-half markets have no rule: we do not hold that score
    if (!rule) return 'check';
    const r = rule(m.sc[0], m.sc[1]);
    return r === null ? 'void' : r ? 'won' : 'lost';
  }
  const age = now - Date.parse(m.d);
  if (LIVE.includes(m.st) && age < 175 * 6e4) return 'live';
  return age > 6 * 36e5 ? 'check' : 'wait';
}

export function slipStatus(grades) {
  if (grades.includes('lost')) return 'lost';
  if (grades.includes('live')) return 'live';
  if (grades.includes('wait')) return 'wait';
  if (grades.includes('check')) return 'check';
  return grades.includes('won') ? 'won' : 'void';
}

/* ---------- typed requests ---------- */
export function parseAsk(text) {
  const s = String(text || '').toLowerCase();
  const single = /single|one game|\b1 ?odds?\b|1 shot/.test(s);
  const n = s.match(/(\d+(?:\.\d+)?)\s*odds?\b/) || s.match(/\bodds?\s*(?:of\s*)?(\d+(?:\.\d+)?)/);
  const markets = [];
  if (/double chance|\b1x\b|\bx2\b/.test(s)) markets.push('dc');
  if (/btts|\bgg\b|both( teams)?( to)? scor/.test(s)) markets.push('btts');
  if (/\bgoals?\b|\bover\b|\bunder\b/.test(s)) markets.push('goals');
  if (/\bwins?\b|1x2|straight/.test(s)) markets.push('win');
  const day = /tomorrow|tmr|tomoro/.test(s) ? 'tomorrow' : /today|tonight/.test(s) ? 'today' : null;
  return { target: single ? 1 : n ? +n[1] : null, day, markets };
}
