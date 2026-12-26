'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// The module is TypeScript; Node loads it directly from 22.18 on.
const skip = !process.features.typescript && 'needs a Node that strips types';
const load = () => import('../desktop/src/renderer/src/lib/sky.ts');

test('the sun stands where the almanac says', { skip }, async () => {
  const { sunPoint, sunAltitude } = await load();

  const solstice = sunPoint(Date.parse('2026-06-21T12:00:00Z'));
  assert.ok(Math.abs(solstice.lat - 23.44) < 0.1, `latitude ${solstice.lat}`);
  assert.ok(Math.abs(solstice.lon) < 1, `longitude ${solstice.lon}`);

  // Sunset in Istanbul on 26 December 2026 is at 14:42 UTC.
  const istanbul = { lat: 41.01, lon: 28.98 };
  const sunset = sunAltitude(istanbul, sunPoint(Date.parse('2026-12-26T14:42:00Z')));
  assert.ok(Math.abs(sunset) < 1.5, `altitude ${sunset}`);
  assert.ok(sunAltitude(istanbul, sunPoint(Date.parse('2026-12-26T22:00:00Z'))) < -40);
});

test('longitudes wrap the short way round', { skip }, async () => {
  const { wrap } = await load();
  assert.equal(wrap(139 - -122), -99);
  assert.equal(wrap(-181), 179);
  assert.equal(wrap(540), -180);
});

test('every sun height gives four valid colours', { skip }, async () => {
  const { skyTone } = await load();
  for (let altitude = -90; altitude <= 90; altitude++) {
    for (const colour of Object.values(skyTone(altitude))) {
      assert.match(colour, /^rgb\(\d{1,3} \d{1,3} \d{1,3}\)$/);
    }
  }
});
