import test from 'node:test';
import assert from 'node:assert/strict';
import * as O from './overrides.mjs';
const D1 = '2026-11-29', D2 = '2026-11-30';
const auto = [{ id: 1, k: 'o', i: 0 }, { id: 2, k: 'bt', i: 0 }];
test('a day stays auto until touched', () => {
  assert.equal(O.isHandpick(O.emptyOverrides(), 2, D1), false);
});
test('days are separate: touching one leaves the other auto', () => {
  const o = O.addLegs(O.emptyOverrides(), 2, D1, auto, [{ id: 9, k: 'dc', i: 0 }]);
  assert.equal(O.isHandpick(o, 2, D1), true);
  assert.equal(O.isHandpick(o, 2, D2), false);
  assert.equal(o.slips[2][D1].legs.length, 3);
});
test('remove several and add several in one go, each day on its own', () => {
  const many = Array.from({ length: 6 }, (_, n) => ({ id: 10 + n, k: 'o', i: 0 }));
  let o = O.removeLegs(O.emptyOverrides(), 3, D2, many, [many[0], many[1], many[2], many[3], many[4]]);
  assert.equal(o.slips[3][D2].legs.length, 1);
  o = O.addLegs(o, 3, D2, many, [{ id: 20, k: 'o', i: 1 }, { id: 21, k: 'o', i: 1 }]);
  assert.equal(o.slips[3][D2].legs.length, 3);
});
test('handpick survives normalize; reset returns that day to auto', () => {
  let o = O.addLegs(O.emptyOverrides(), 5, D1, auto, [{ id: 7, k: 'o', i: 0 }]);
  o = O.normalize(JSON.parse(JSON.stringify(o)));
  assert.equal(O.isHandpick(o, 5, D1), true);
  o = O.resetSlip(o, 5, D1);
  assert.equal(O.isHandpick(o, 5, D1), false);
});
test('a bad day key is dropped on load', () => {
  const o = O.normalize({ slips: { 2: { 'not-a-day': { handpick: true, legs: [] } } } });
  assert.deepEqual(o.slips[2], {});
});
test('10 odds cannot be edited; slip size capped at 10', () => {
  assert.throws(() => O.addLegs(O.emptyOverrides(), 10, D1, auto, [{ id: 1, k: 'o', i: 0 }]));
  const full = Array.from({ length: 10 }, (_, n) => ({ id: n, k: 'o', i: 0 }));
  assert.throws(() => O.addLegs(O.emptyOverrides(), 2, D1, full, [{ id: 99, k: 'o', i: 0 }]));
});
test('jackpot: add and remove start from the auto list; cap of 15', () => {
  let o = O.addJackpot(O.emptyOverrides(), ['1', '2', '3'], ['4']);
  assert.deepEqual(o.jackpot.ids, ['1', '2', '3', '4']);
  o = O.removeJackpot(o, ['1', '2', '3'], ['2']);
  assert.deepEqual(o.jackpot.ids, ['1', '3', '4']);
  const ids = Array.from({ length: 15 }, (_, n) => String(n));
  assert.throws(() => O.addJackpot(O.emptyOverrides(), ids, ['99']));
});
test('banner keeps only valid fields', () => {
  const b = O.normalizeBanner({ on: true, text: 'Hi', link: 'javascript:alert(1)', style: 'nope', hideAfter: 'soon' });
  assert.equal(b.link, '');
  assert.equal(b.style, 'info');
  assert.equal(b.hideAfter, '');
  assert.equal(b.closable, true);
  assert.equal(O.normalizeBanner({ on: true, text: 'x', link: 'https://zurepick.com/a', linkText: 'Go', style: 'warn', hideAfter: '2026-12-01', closable: false }).link, 'https://zurepick.com/a');
});
test('handpick combo uses the day legs and prices', () => {
  const ms = [{ id: 1, h: 'A', a: 'B' }, { id: 2, h: 'C', a: 'D' }];
  const o = O.addLegs(O.emptyOverrides(), 2, D1, [{ id: 1, k: 'o', i: 0 }, { id: 2, k: 'o', i: 0 }], []);
  const c = O.handpickCombo(o, 2, D1, ms, () => ({ od: 1.5, c: 80 }));
  assert.equal(c.legs.length, 2);
  assert.equal(c.od.toFixed(2), '2.25');
  assert.equal(c.chance, 64);
});
