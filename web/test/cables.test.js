import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { COLOURS, colourStep, rounded, toSegment, toVectors } from '../public/js/cables.js';
import { CABLES } from '../public/js/groups.js';

test('cable lines cross the date line the short way', () => {
  const v = toVectors([179, 0, -179, 0]);
  for (let i = 0; i < v.length; i += 3) assert.ok(v[i] < -0.99, 'stays near 180 degrees');
});

test('distance to a line piece stops at its ends', () => {
  assert.equal(toSegment(5, 3, 0, 0, 10, 0), 3);
  assert.equal(toSegment(13, 4, 0, 0, 10, 0), 5);
  assert.equal(toSegment(3, 4, 0, 0, 0, 0), 5);
});

test('every cable has a valid route and falls in one length group', () => {
  const { cables, licence } = JSON.parse(readFileSync(new URL('../public/cables.json', import.meta.url)));
  assert.match(licence, /OpenStreetMap/);
  assert.equal(new Set(cables.map((c) => c.id)).size, cables.length);
  for (const c of cables) {
    assert.ok(c.km > 0 && c.lines.every((l) => l.length >= 4 && l.length % 2 === 0), c.id);
    assert.equal(CABLES.slice(1).filter((g) => g.test(c)).length, 1, c.id);
  }
});

test('rounding keeps the ends and stays close to the corner', () => {
  const r = rounded([170, 0, -170, 0, -170, 20], 3);
  assert.deepEqual(r.slice(0, 2), [170, 0]);
  assert.deepEqual(r.slice(-2), [190, 20]);
  const gap = Math.min(...Array.from({ length: r.length / 2 }, (_, i) => Math.hypot(r[2 * i] - 190, r[2 * i + 1])));
  assert.ok(gap > 0 && gap < 3);
});

test('longer cables never get an earlier colour', () => {
  assert.equal(colourStep(40), 0);
  assert.equal(colourStep(27837), COLOURS.length - 1);
  assert.ok(colourStep(6000) >= colourStep(600));
});
