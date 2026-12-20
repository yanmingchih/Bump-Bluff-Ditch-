import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPaddyRoughnessPixels,
  featherOrganicEdgesRGBA,
  processChromaKeyRGBA,
  toneBalancePaddyTileRGBA,
} from './photoChromaKey';

test('processChromaKeyRGBA cleanly keys magenta backdrop while preserving green leaves and bleeding edge colors', () => {
  // 6x4 test image: magenta background (#FF00FF), 2x2 dark green leaf centered at x=2..3, y=1..2
  const w = 6;
  const h = 4;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const isLeaf = x >= 2 && x <= 3 && y >= 1 && y <= 2;
      src[o] = isLeaf ? 42 : 255;
      src[o + 1] = isLeaf ? 118 : 0;
      src[o + 2] = isLeaf ? 34 : 255;
      src[o + 3] = 255;
    }
  }

  const res = processChromaKeyRGBA(src, w, h, 'magenta', 2);
  assert.ok(res.width <= w && res.height <= h);
  // Center leaf pixel stays fully opaque green
  const centerIdx = (Math.floor(res.height / 2) * res.width + Math.floor(res.width / 2)) * 4;
  assert.equal(res.data[centerIdx + 3], 255);
  assert.equal(res.data[centerIdx + 1], 118);

  // Transparent pixel immediately adjacent to leaf gets leaf color bled into RGB (no magenta fringe!)
  const borderIdx = 0;
  assert.equal(res.data[borderIdx + 3], 0);
  assert.equal(res.data[borderIdx], 42);
  assert.equal(res.data[borderIdx + 1], 118);
  assert.equal(res.data[borderIdx + 2], 34);
});

test('processChromaKeyRGBA keys green screen and computes asymmetric baseAnchorX for pole shafts', () => {
  // 10x10 green screen: vertical concrete pole at x=3 (y=1..8), horizontal wire at top (x=3..8, y=1)
  const w = 10;
  const h = 10;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const isPole = (x === 3 && y >= 1 && y <= 8) || (y === 1 && x >= 3 && x <= 8);
      src[o] = isPole ? 132 : 0;
      src[o + 1] = isPole ? 134 : 255;
      src[o + 2] = isPole ? 128 : 0;
      src[o + 3] = 255;
    }
  }

  const res = processChromaKeyRGBA(src, w, h, 'green', 2);
  // Pole shaft is toward the left side of the cropped image (because wire extends right), so baseAnchorX < 0.35
  assert.ok(res.baseAnchorX > 0.15 && res.baseAnchorX < 0.38, `unexpected baseAnchorX=${res.baseAnchorX}`);
});

test('buildPaddyRoughnessPixels gives shallow water satin sheen and keeps green rice stalks matte', () => {
  // Pixel 0: bright blue-white sky water reflection; Pixel 1: lush green rice blade
  const src = new Uint8ClampedArray([
    178, 198, 224, 255, // water
    54, 132, 36, 255, // rice leaf
  ]);
  const rough = buildPaddyRoughnessPixels(src, 2);
  assert.ok(rough[0] < 160, `expected satin water roughness < 160, got ${rough[0]}`);
  assert.ok(rough[4] > 215, `expected matte leaf roughness > 215, got ${rough[4]}`);
});

test('featherOrganicEdgesRGBA fades vertical left/right borders to zero alpha while preserving interior', () => {
  const w = 20;
  const h = 10;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = 60;
    data[i * 4 + 1] = 120;
    data[i * 4 + 2] = 40;
    data[i * 4 + 3] = 255;
  }
  featherOrganicEdgesRGBA(data, w, h);
  // Center remains opaque
  assert.equal(data[(5 * w + 10) * 4 + 3], 255);
  // Extreme left & right edges taper far down to remove straight cardboard edges
  assert.ok(data[(5 * w + 0) * 4 + 3] < 120);
  assert.ok(data[(5 * w + (w - 1)) * 4 + 3] < 120);
});

test('toneBalancePaddyTileRGBA softens harsh white sky glare while leaving green leaves intact', () => {
  const data = new Uint8ClampedArray([
    240, 245, 250, 255, // harsh white water glare
    48, 128, 34, 255, // lush green rice leaf
  ]);
  toneBalancePaddyTileRGBA(data, 2);
  assert.ok(data[0] < 190 && data[2] < 190, 'white glare should soften into natural emerald-tinted water');
  assert.equal(data[4], 48);
  assert.equal(data[5], 128);
  assert.equal(data[6], 34);
});

