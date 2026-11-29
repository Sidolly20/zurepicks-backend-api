import test from 'node:test';
import assert from 'node:assert/strict';
import * as O from './overrides.mjs';

const auto = [{ id: 1, k: 'o', i: 0 }, { id: 2, k: 'bt', i: 0 }, { id: 3, k: 'ou', i: 1 }];
test('untouched slip stays auto', () => {
  const o = O.emptyOverrides();
  assert.equal(O.isHandpick(o, 2), false);
});
test('first change copies auto legs and turns handpick', () => {
  const o = O.addLegs(O.emptyOverrides(), 2, auto, [{ id: 9, k: 'dc', i: 0 }]);
  assert.equal(O.isHandpick(o, 2), true);
  assert.equal(o.slips[2].legs.length, 4);
});
test('remove five and add five at once', () => {
  const many = Array.from({ length: 6 }, (_, n) => ({ id: 10 + n, k: 'o', i: 0 }));
  let o = O.removeLegs(O.emptyOverrides(), 3, many, [many[0], many[1]]);
  assert.equal(o.slips[3].legs.length, 4);
  o = O.addLegs(o, 3, many, [{ id: 20, k: 'o', i: 1 }, { id: 21, k: 'o', i: 1 }, { id: 22, k: 'o', i: 1 }, { id: 23, k: 'o', i: 1 }, { id: 24, k: 'o', i: 1 }]);
  assert.equal(o.slips[3].legs.length, 9);
});
test('handpick survives normalize (restart) and reset returns to auto', () => {
  let o = O.addLegs(O.emptyOverrides(), 5, auto, [{ id: 7, k: 'o', i: 0 }]);
  o = O.normalize(JSON.parse(JSON.stringify(o)));
  assert.equal(O.isHandpick(o, 5), true);
  o = O.resetSlip(o, 5);
  assert.equal(O.isHandpick(o, 5), false);
});
test('10 odds is refused and so is a 6th odds target', () => {
  assert.throws(() => O.addLegs(O.emptyOverrides(), 10, auto, [{ id: 1, k: 'o', i: 0 }]));
});
test('slip size cap', () => {
  const full = Array.from({ length: 10 }, (_, n) => ({ id: n, k: 'o', i: 0 }));
  assert.throws(() => O.addLegs(O.emptyOverrides(), 2, full, [{ id: 99, k: 'o', i: 0 }]));
});
test('jackpot refuses more than 15 games', () => {
  const ids = Array.from({ length: 15 }, (_, n) => String(n));
  assert.throws(() => O.addJackpot(O.emptyOverrides(), ids, ['99']));
});
test('jackpot add and remove start from the auto list', () => {
  let o = O.addJackpot(O.emptyOverrides(), ['1', '2', '3'], ['4']);
  assert.deepEqual(o.jackpot.ids, ['1', '2', '3', '4']);
  o = O.removeJackpot(o, ['1', '2', '3'], ['2']);
  assert.deepEqual(o.jackpot.ids, ['1', '3', '4']);
});
test('handpick combo uses the chosen legs and prices', () => {
  const ms = [{ id: 1, h: 'A', a: 'B', d: 'x' }, { id: 2, h: 'C', a: 'D', d: 'y' }];
  const o = O.addLegs(O.emptyOverrides(), 2, [{ id: 1, k: 'o', i: 0 }, { id: 2, k: 'o', i: 0 }], []);
  const c = O.handpickCombo(o, 2, ms, () => ({ od: 1.5, c: 80 }));
  assert.equal(c.legs.length, 2);
  assert.equal(c.od.toFixed(2), '2.25');
  assert.equal(c.chance, 64);
});
