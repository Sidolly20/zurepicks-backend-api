// Manual picks for the 2, 3 and 5 odds slips (per slip, per day) and the jackpot (one weekly list), plus the notice bar.
// A slip is AUTO for a day until that day is changed. The first change copies that day's automatic games as the starting list.
// Pure functions only: no network, no files.
export const SLIP_TARGETS = [2, 3, 5];
export const JACKPOT_MAX = 15;
export const SLIP_MAX = 10;
const DAY = /^\d{4}-\d\d-\d\d$/;
const STYLES = ['info', 'warn', 'promo'];

export const emptyBanner = () => ({ on: false, text: '', link: '', linkText: 'Read more', style: 'info', hideAfter: '', closable: true });
export const emptyOverrides = () => ({ v: 2, slips: { 2: {}, 3: {}, 5: {} }, jackpot: null, banner: emptyBanner(), updated: null });

const validLeg = (x) => x && (typeof x.id === 'string' || typeof x.id === 'number') && typeof x.k === 'string' && Number.isInteger(x.i) && x.i >= 0;
export const legKey = (L) => `${L.id}|${L.k}|${L.i}`;
const same = (a, b) => String(a.id) === String(b.id) && a.k === b.k && a.i === b.i;

export function normalizeBanner(b = {}) {
  const x = emptyBanner();
  x.on = !!b.on;
  x.text = String(b.text || '').slice(0, 200);
  x.link = /^https?:\/\//.test(b.link || '') ? String(b.link).slice(0, 300) : '';
  x.linkText = String(b.linkText || 'Read more').slice(0, 40);
  x.style = STYLES.includes(b.style) ? b.style : 'info';
  x.hideAfter = DAY.test(b.hideAfter || '') ? b.hideAfter : '';
  x.closable = b.closable === undefined ? true : !!b.closable;
  return x;
}

export function normalize(raw) {
  const o = emptyOverrides();
  if (!raw || typeof raw !== 'object') return o;
  for (const t of SLIP_TARGETS) for (const [day, s] of Object.entries(raw.slips?.[t] || {})) {
    if (DAY.test(day) && s && s.handpick) o.slips[t][day] = { handpick: true, legs: (s.legs || []).filter(validLeg).map((L) => ({ id: String(L.id), k: L.k, i: L.i })) };
  }
  if (raw.jackpot && raw.jackpot.handpick) o.jackpot = { handpick: true, ids: (raw.jackpot.ids || []).map(String).slice(0, JACKPOT_MAX) };
  o.banner = normalizeBanner(raw.banner);
  o.updated = raw.updated || null;
  return o;
}

export const isHandpick = (o, t, day) => !!o.slips[t]?.[day]?.handpick;

function touch(o, t, day, autoLegs) {
  if (!SLIP_TARGETS.includes(+t)) throw new Error('Only 2, 3 and 5 odds slips can be edited');
  if (!DAY.test(day || '')) throw new Error('Choose a day first');
  o.slips[t] ??= {};
  if (!o.slips[t][day]?.handpick) o.slips[t][day] = { handpick: true, legs: (autoLegs || []).map(({ id, k, i }) => ({ id: String(id), k, i })) };
  return o.slips[t][day];
}
export function addLegs(o, t, day, autoLegs, legs) {
  const s = touch(o, t, day, autoLegs);
  for (const L of legs.filter(validLeg)) {
    if (s.legs.some((x) => same(x, L))) continue;
    if (s.legs.length >= SLIP_MAX) throw new Error(`A slip can hold at most ${SLIP_MAX} games`);
    s.legs.push({ id: String(L.id), k: L.k, i: L.i });
  }
  return o;
}
export function removeLegs(o, t, day, autoLegs, legs) {
  const s = touch(o, t, day, autoLegs);
  s.legs = s.legs.filter((x) => !legs.some((L) => same(x, L)));
  return o;
}
export function resetSlip(o, t, day) { if (o.slips[t]) delete o.slips[t][day]; return o; }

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

// Builds a handpicked slip for one day. leg(m, k, i) returns { od, c } or null. ms = that day's open games.
export function handpickCombo(o, t, day, ms, leg) {
  const s = o.slips[t]?.[day]; if (!s?.handpick) return null;
  const byId = new Map(ms.map((m) => [String(m.id), m])), legs = [];
  for (const L of s.legs) {
    const m = byId.get(String(L.id)); if (!m) continue;
    const p = leg(m, L.k, L.i); if (!p) continue;
    legs.push({ m, k: L.k, i: L.i, od: p.od, c: p.c });
  }
  const od = legs.reduce((a, x) => a * x.od, 1);
  const chance = legs.length ? Math.round(legs.reduce((a, x) => a * x.c / 100, 1) * 100) : 0;
  return { target: +t, legs, od, chance, handpick: true, day };
}
