export type ChromaKeyMode = 'green' | 'magenta';

export interface CroppedChromaResult {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  /** Normalized [0..1] horizontal anchor of the subject's grounded base (e.g. pole shaft, tree trunk, tires). */
  baseAnchorX: number;
}

/**
 * Pure pixel-level chroma-keying, color-spill suppression, alpha-bleed edge padding,
 * and tight bottom-grounded auto-cropping for real DSLR cutout photos.
 */
export function processChromaKeyRGBA(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  mode: ChromaKeyMode,
  bleedPasses = 3
): CroppedChromaResult {
  const total = srcW * srcH;
  const rgba = new Uint8ClampedArray(src.length);
  rgba.set(src);

  let minX = srcW;
  let maxX = -1;
  let minY = srcH;
  let maxY = -1;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    let r = rgba[o];
    let g = rgba[o + 1];
    let b = rgba[o + 2];
    let a = 255;

    if (mode === 'green') {
      const maxRB = Math.max(r, b);
      const score = g - maxRB;
      if (score >= 58 && g > 92) {
        a = 0;
      } else if (score > 18 && g > 70) {
        a = Math.round(((58 - score) / 40) * 255);
        g = Math.min(g, Math.round(maxRB * 1.02 + 4));
      } else if (score > 10 && g > 64) {
        // Despill subtle green bounce along bright edges
        g = Math.min(g, Math.round(maxRB + 10));
      }
    } else {
      // Magenta (#FF00FF): high R & B, low G — zero overlap with green leaves, wood, sky, steel, or brick
      const minRB = Math.min(r, b);
      const score = minRB - g;
      if (score >= 48 && r > 86 && b > 86) {
        a = 0;
      } else if (score > 12 && r > 64 && b > 64) {
        a = Math.round(((48 - score) / 36) * 255);
        const cap = Math.round(g + 10);
        r = Math.min(r, cap);
        b = Math.min(b, cap);
      } else if (score > 6 && Math.abs(r - b) < 46) {
        // Despill faint pink fringe on dark foliage gaps & roof edges
        const excess = score - 6;
        r = Math.max(0, r - excess);
        b = Math.max(0, b - excess);
      }
    }

    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = a;

    if (a >= 96) {
      const x = i % srcW;
      const y = (i - x) / srcW;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  // Fallback if image was completely empty
  if (maxX < minX || maxY < minY) {
    return { width: srcW, height: srcH, data: rgba, baseAnchorX: 0.5 };
  }

  // Tight crop with 2px safety padding on top/sides and 1px on bottom so grounded subjects touch y = 0 flush
  const cropX0 = Math.max(0, minX - 2);
  const cropX1 = Math.min(srcW - 1, maxX + 2);
  const cropY0 = Math.max(0, minY - 2);
  const cropY1 = Math.min(srcH - 1, maxY + 1);
  const outW = cropX1 - cropX0 + 1;
  const outH = cropY1 - cropY0 + 1;

  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    const sy = cropY0 + y;
    for (let x = 0; x < outW; x++) {
      const sx = cropX0 + x;
      const si = (sy * srcW + sx) * 4;
      const di = (y * outW + x) * 4;
      out[di] = rgba[si];
      out[di + 1] = rgba[si + 1];
      out[di + 2] = rgba[si + 2];
      out[di + 3] = rgba[si + 3];
    }
  }

  // Compute exact grounded base horizontal center from bottom 10% of opaque pixels
  const baseStartY = Math.max(0, Math.floor(outH * 0.88));
  let baseSumX = 0;
  let baseCount = 0;
  for (let y = baseStartY; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      if (out[(y * outW + x) * 4 + 3] >= 128) {
        baseSumX += x;
        baseCount++;
      }
    }
  }
  const baseAnchorX = baseCount > 0 ? baseSumX / baseCount / Math.max(1, outW - 1) : 0.5;

  // Multi-pass color-bleed padding into transparent pixels so WebGL bilinear filtering & mipmaps
  // never sample leftover green/magenta background colors along foliage or silhouette borders.
  const validMask = new Uint8Array(outW * outH);
  for (let i = 0; i < outW * outH; i++) {
    validMask[i] = out[i * 4 + 3] >= 24 ? 1 : 0;
  }

  const nextRgb = new Uint8ClampedArray(outW * outH * 3);
  const nextValid = new Uint8Array(outW * outH);

  for (let pass = 0; pass < bleedPasses; pass++) {
    nextValid.set(validMask);
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const idx = y * outW + x;
        const o = idx * 4;
        if (validMask[idx]) {
          nextRgb[idx * 3] = out[o];
          nextRgb[idx * 3 + 1] = out[o + 1];
          nextRgb[idx * 3 + 2] = out[o + 2];
          continue;
        }
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= outH) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= outW) continue;
            const nIdx = ny * outW + nx;
            if (!validMask[nIdx]) continue;
            const no = nIdx * 4;
            sr += out[no];
            sg += out[no + 1];
            sb += out[no + 2];
            cnt++;
          }
        }
        if (cnt > 0) {
          nextRgb[idx * 3] = Math.round(sr / cnt);
          nextRgb[idx * 3 + 1] = Math.round(sg / cnt);
          nextRgb[idx * 3 + 2] = Math.round(sb / cnt);
          nextValid[idx] = 1;
        } else {
          nextRgb[idx * 3] = 0;
          nextRgb[idx * 3 + 1] = 0;
          nextRgb[idx * 3 + 2] = 0;
        }
      }
    }
    for (let i = 0; i < outW * outH; i++) {
      if (!validMask[i] && nextValid[i]) {
        const o = i * 4;
        out[o] = nextRgb[i * 3];
        out[o + 1] = nextRgb[i * 3 + 1];
        out[o + 2] = nextRgb[i * 3 + 2];
      }
    }
    validMask.set(nextValid);
  }

  return { width: outW, height: outH, data: out, baseAnchorX };
}

/**
 * Softly feathers the left/right vertical borders of a continuous weed/grass strip using organic
 * wavy alpha falloff so cropped foliage clumps NEVER show straight vertical rectangular edges.
 */
export function featherOrganicEdgesRGBA(data: Uint8ClampedArray, w: number, h: number): void {
  const sideMargin = Math.max(4, Math.floor(w * 0.22));
  const bottomMargin = Math.max(3, Math.floor(h * 0.14));
  for (let y = 0; y < h; y++) {
    const ny = y / Math.max(1, h - 1);
    // Organic irregular jagged margin offset per scanline (mimics individual grass blades)
    const jagL = Math.sin(ny * 29.0) * 0.28 + Math.sin(ny * 67.0 + 1.4) * 0.16;
    const jagR = Math.sin(ny * 33.0 + 2.1) * 0.28 + Math.sin(ny * 71.0 + 0.7) * 0.16;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const a = data[o + 3];
      if (a === 0) continue;

      let mask = 1;
      if (x < sideMargin) {
        const t = x / sideMargin + jagL * 0.35;
        mask = Math.min(mask, Math.max(0, Math.min(1, t * 1.15)));
      } else if (x > w - 1 - sideMargin) {
        const t = (w - 1 - x) / sideMargin + jagR * 0.35;
        mask = Math.min(mask, Math.max(0, Math.min(1, t * 1.15)));
      }
      // Gentle bottom taper so mossy weed roots sit flush into soil without a hard black bottom edge
      if (y > h - 1 - bottomMargin) {
        const tb = (h - 1 - y) / bottomMargin;
        mask = Math.min(mask, Math.max(0.2, Math.min(1, 0.2 + tb * 0.8)));
      }
      data[o + 3] = Math.round(a * mask);
    }
  }
}

/**
 * Balances harsh white sky-glare highlights in the flooded rice paddy photo into realistic
 * emerald-tinted shallow paddy water so grazing-angle tiling looks lush & seamless (zero white zebra stripes!).
 */
export function toneBalancePaddyTileRGBA(data: Uint8ClampedArray, pixelCount: number): void {
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    let r = data[o];
    let g = data[o + 1];
    let b = data[o + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const greenDom = g - Math.max(r, b);

    // Soften overly bright sky-white water patches into realistic shallow muddy-emerald paddy water
    if (lum > 118 && greenDom < 16) {
      const t = Math.min(1, (lum - 118) / 110);
      // Blend bright white water reflection softly toward sunlit olive-sage water (#5b784c)
      r = Math.round(r * (1 - t * 0.62) + 88 * (t * 0.62));
      g = Math.round(g * (1 - t * 0.48) + 124 * (t * 0.48));
      b = Math.round(b * (1 - t * 0.62) + 82 * (t * 0.62));
    }

    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
  }
}

/**
 * Generates a pixel-accurate grayscale roughness map for a flooded rice paddy photo:
 * shallow water pixels get subtle satin sheen while green rice stalks & mud stay matte.
 */
export function buildPaddyRoughnessPixels(src: Uint8ClampedArray, pixelCount: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const r = src[o];
    const g = src[o + 1];
    const b = src[o + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const greenDominance = g - Math.max(r, b);
    const waterScore =
      greenDominance < 14 && b >= r * 0.86 && lum > 105
        ? Math.min(1, (lum - 105) / 85) * Math.min(1, (16 - greenDominance) / 18)
        : 0;
    // Subtle natural sheen on shallow water (0.48) vs matte leaves (0.90) — prevents grazing white blowout!
    const roughByte = Math.round(230 - waterScore * 108);
    out[o] = roughByte;
    out[o + 1] = roughByte;
    out[o + 2] = roughByte;
    out[o + 3] = 255;
  }
  return out;
}

