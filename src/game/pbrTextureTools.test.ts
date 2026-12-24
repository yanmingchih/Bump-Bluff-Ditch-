import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPbrRoughnessPixels, buildSobelNormalPixels } from './pbrTextureTools.ts';

describe('PBR Sobel Normal & Roughness Map Generators', () => {
  it('generates flat +Z normal (128, 128, 255) for a uniform image', () => {
    const w = 4;
    const h = 4;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h * 4; i += 4) {
      rgba[i] = 120;
      rgba[i + 1] = 120;
      rgba[i + 2] = 120;
      rgba[i + 3] = 255;
    }
    const norm = buildSobelNormalPixels(rgba, w, h, 3.0);
    assert.equal(norm.length, w * h * 4);
    assert.equal(norm[0], 128);
    assert.equal(norm[1], 128);
    assert.equal(norm[2], 255);
    assert.equal(norm[3], 255);
  });

  it('produces tilted X normals across a horizontal brightness edge', () => {
    const w = 4;
    const h = 4;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const v = x < 2 ? 30 : 230;
        rgba[idx] = v;
        rgba[idx + 1] = v;
        rgba[idx + 2] = v;
        rgba[idx + 3] = 255;
      }
    }
    const norm = buildSobelNormalPixels(rgba, w, h, 3.0);
    // At x = 1 (bright to right -> positive dX -> negative nx -> R < 128)
    const idxEdge = (1 * w + 1) * 4;
    assert.ok(norm[idxEdge] < 100, `Expected negative nx (R < 100), got ${norm[idxEdge]}`);
    assert.ok(norm[idxEdge + 2] > 128, 'Z component must remain positive facing outward');
  });

  it('classifies dark tar patches as glossier than rough gravel in asphalt roughness mode', () => {
    const rgba = new Uint8ClampedArray([
      20, 20, 22, 255, // smooth dark tar patch
      140, 140, 145, 255, // coarse light stone aggregate
    ]);
    const rough = buildPbrRoughnessPixels(rgba, 2, 1, 'asphalt');
    assert.ok(rough[0] < rough[4], `Expected dark tar (${rough[0]}) glossier than gravel (${rough[4]})`);
    assert.ok(rough[0] < 90, 'Tar roughness should be glossy (< 90/255)');
    assert.ok(rough[4] > 190, 'Coarse aggregate roughness should be matte (> 190/255)');
  });

  it('classifies water gaps as mirror-glossy and green rice stalks as matte in paddy mode', () => {
    const rgba = new Uint8ClampedArray([
      70, 74, 72, 255, // murky reflective water pixel
      60, 165, 42, 255, // vibrant green rice stalk pixel
    ]);
    const rough = buildPbrRoughnessPixels(rgba, 2, 1, 'paddy');
    assert.ok(rough[0] < 45, `Expected water pixel mirror glossy (< 45/255), got ${rough[0]}`);
    assert.ok(rough[4] > 170, `Expected rice stalk pixel matte (> 170/255), got ${rough[4]}`);
  });
});
