// Manual overrides for the 2, 3 and 5 odds slips and the jackpot.
// A slip is AUTO until it is touched. The first change copies its current auto legs as the starting list and marks it handpick.
// Handpick stays until that slip is reset. Pure functions only: no network, no files.
export const SLIP_TARGETS = [2, 3, 5];
export const JACKPOT_MAX = 15;   // never more than 15 games in the jackpot
export const SLIP_MAX = 10;      // a handpicked slip may hold up to 10 legs

export const emptyOverrides = () => ({ v: 1, slips: {}, jackpot: null, banner: { on: false, text: '', link: '' }, updated: null });

export function normalize(raw) {
  const o = emptyOverrides();
  if (!raw || typeof raw !== 'object') return o;
  for (const t of SLIP_TARGETS) {
    const s = raw.slips?.[t];
    if (s && s.handpick) o.slips[t] = { handpick: true, legs: (s.legs || []).filter(validLeg) };
  }
  if (raw.jackpot && raw.jackpot.handpick) o.jackpot = { handpick: true, ids: (raw.jackpot.ids || []).map(String).slice(0, JACKPOT_MAX) };
  if (raw.banner) o.banner = { on: !!raw.banner.on, text: String(raw.banner.text || '').slice(0, 200), link: String(raw.banner.link || '').slice(0, 300) };
  o.updated = raw.updated || null;
  return o;
}
const validLeg = (x) => x && (typeof x.id === 'string' || typeof x.id === 'number') && typeof x.k === 'string' && Number.isInteger(x.i) && x.i >= 0;
const same = (a, b) => String(a.id) === String(b.id) && a.k === b.k && a.i === b.i;

export const isHandpick = (o, target) => !!o.slips[target]?.handpick;

// Called on the first change to a slip: copies the auto legs (from the generator) as the starting handpick list.
function touch(o, target, autoLegs) {
  if (!SLIP_TARGETS.includes(+target)) throw new Error('Only 2, 3 and 5 odds slips can be edited');
  if (!o.slips[target]?.handpick) o.slips[target] = { handpick: true, legs: (autoLegs || []).map(({ id, k, i }) => ({ id, k, i })) };
  return o.slips[target];
}

export function addLegs(o, target, autoLegs, legs) {
  const s = touch(o, target, autoLegs);
  for (const L of legs.filter(validLeg)) {
    if (s.legs.some((x) => same(x, L))) continue;
    if (s.legs.length >= SLIP_MAX) throw new Error(`A ${target} odds slip can hold at most ${SLIP_MAX} games`);
    s.legs.push({ id: String(L.id), k: L.k, i: L.i });
  }
  return o;
}

export function removeLegs(o, target, autoLegs, legs) {
  const s = touch(o, target, autoLegs);
  s.legs = s.legs.filter((x) => !legs.some((L) => same(x, L)));
  return o;
}

export function resetSlip(o, target) { delete o.slips[target]; return o; }

export function addJackpot(o, autoIds, ids) {
  const base = o.jackpot?.handpick ? [...o.jackpot.ids] : [...autoIds];
  for (const id of ids.map(String)) if (!base.includes(id)) base.push(id);
  if (base.length > JACKPOT_MAX) throw new Error(`The jackpot can hold at most ${JACKPOT_MAX} games`);
  o.jackpot = { handpick: true, ids: base };
  return o;
}
export function removeJackpot(o, autoIds, ids) {
  const base = o.jackpot?.handpick ? [...o.jackpot.ids] : [...autoIds];
  o.jackpot = { handpick: true, ids: base.filter((x) => !ids.map(String).includes(x)) };
  return o;
}
export function resetJackpot(o) { o.jackpot = null; return o; }

// Builds a handpicked slip from its legs. leg(m, k, i) must return { od, c } for that pick, or null if the game or price is gone.
// Returns a combo in the same shape the generator uses, so the site and Telegram can show it unchanged.
export function handpickCombo(o, target, ms, leg) {
  const s = o.slips[target]; if (!s?.handpick) return null;
  const byId = new Map(ms.map((m) => [String(m.id), m]));
  const legs = [];
  for (const L of s.legs) {
    const m = byId.get(String(L.id)); if (!m) continue;
    const p = leg(m, L.k, L.i); if (!p) continue;
    legs.push({ m, k: L.k, i: L.i, od: p.od, c: p.c });
  }
  const od = legs.reduce((a, x) => a * x.od, 1);
  const chance = legs.length ? Math.round(legs.reduce((a, x) => a * x.c / 100, 1) * 100) : 0;
  return { target: +target, legs, od, chance, handpick: true };
}
