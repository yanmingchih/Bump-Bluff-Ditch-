import * as THREE from 'three';

export type PbrSurfaceMode =
  | 'asphalt'
  | 'paddy'
  | 'concrete'
  | 'corrugated'
  | 'foliage'
  | 'grass'
  | 'fabric'
  | 'bark';

export interface PbrMaterialMaps {
  map: THREE.Texture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  disposables: THREE.Texture[];
}

/**
 * Pure, wrap-around (seamless tileable) 3x3 Sobel tangent-space Normal Map generator.
 * Uses OpenGL +Y-up convention expected by Three.js MeshStandardMaterial.
 */
export function buildSobelNormalPixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  strength = 2.6
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  if (width <= 0 || height <= 0) return out;

  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = (rgba[p] * 0.299 + rgba[p + 1] * 0.587 + rgba[p + 2] * 0.114) / 255;
  }

  const sample = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return luma[wy * width + wx];
  };

  let outIdx = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const ml = sample(x - 1, y);
      const mr = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = dY * strength; // OpenGL +Y up
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      out[outIdx++] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      out[outIdx++] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      out[outIdx++] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      out[outIdx++] = 255;
    }
  }

  return out;
}

/**
 * Pure domain-aware PBR Roughness Map generator from photographic RGBA pixels.
 * - `asphalt`: smooth dark tar patches -> glossy (~0.20), coarse stone gravel -> rough (~0.86)
 * - `paddy`: water gaps between rice stalks -> mirror glossy (~0.08), green rice blades -> matte (~0.78)
 * - `corrugated`: bright galvanized wear ridges -> shiny (~0.30), matte green paint/rust -> rough (~0.78)
 * - `foliage`: bright waxy leaf surfaces -> semi-gloss (~0.38), deep shadow crevices -> matte (~0.94)
 */
export function buildPbrRoughnessPixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  mode: PbrSurfaceMode
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  if (width <= 0 || height <= 0) return out;

  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const greenExcess = g - Math.max(r, b);

    let rough = 0.72;
    if (mode === 'asphalt') {
      // Only true near-black tar sealant cracks get a satin sheen; normal dark asphalt aggregate stays matte!
      const tarFactor = Math.max(0, Math.min(1, (0.14 - lum) / 0.06));
      rough = 0.93 - tarFactor * 0.60;
    } else if (mode === 'paddy') {
      // Flooded water pixels have low green excess -> mirror-like low roughness; rice plants stay matte!
      const plantMask = Math.max(0, Math.min(1, (greenExcess - 0.025) / 0.085));
      rough = 0.09 + plantMask * 0.71;
    } else if (mode === 'corrugated') {
      const rustMask = Math.max(0, Math.min(1, (r - g - 0.06) * 4));
      rough = 0.72 - lum * 0.36 + rustMask * 0.22;
    } else if (mode === 'foliage') {
      rough = 0.92 - lum * 0.52;
    } else if (mode === 'concrete') {
      rough = 0.94 - lum * 0.22;
    } else if (mode === 'grass') {
      rough = 0.88 - Math.max(0, greenExcess) * 0.32;
    } else if (mode === 'fabric') {
      rough = 0.86 - lum * 0.12;
    } else {
      // bark
      rough = 0.95 - lum * 0.16;
    }

    const byte = Math.max(12, Math.min(248, Math.round(Math.max(0.05, Math.min(0.97, rough)) * 255)));
    out[p] = byte;
    out[p + 1] = byte;
    out[p + 2] = byte;
    out[p + 3] = 255;
  }

  return out;
}

function configureTiling(
  tex: THREE.Texture,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
  markNeedsUpdate = true
): void {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  if (markNeedsUpdate) {
    tex.needsUpdate = true;
  }
}

/**
 * Loads a photorealistic seamless JPEG albedo map and automatically synthesizes
 * matching wrap-around Sobel Normal & PBR Roughness maps on an offscreen 256x256 canvas.
 */
export function loadPhotorealPbrMaterialMaps(
  url: string,
  mode: PbrSurfaceMode,
  options: {
    repeatX: number;
    repeatY: number;
    normalStrength: number;
    anisotropy: number;
    onReady?: (maps: PbrMaterialMaps) => void;
  }
): PbrMaterialMaps {
  const { repeatX, repeatY, normalStrength, anisotropy, onReady } = options;

  // Placeholder 1x1 neutral textures so materials render immediately on frame 0 without console warnings
  const flatNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  const flatRough = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1, THREE.RGBAFormat);
  flatNormal.needsUpdate = true;
  flatRough.needsUpdate = true;

  const loader = new THREE.TextureLoader();
  const albedoTex = loader.load(url, (loadedTex) => {
    const img = loadedTex.image as HTMLImageElement | undefined;
    if (!img || !img.width || !img.height) return;

    const mapSize = 256;
    const canvas = document.createElement('canvas');
    canvas.width = mapSize;
    canvas.height = mapSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.drawImage(img, 0, 0, mapSize, mapSize);
    const pixels = ctx.getImageData(0, 0, mapSize, mapSize).data;

    const normPixels = buildSobelNormalPixels(pixels, mapSize, mapSize, normalStrength);
    const roughPixels = buildPbrRoughnessPixels(pixels, mapSize, mapSize, mode);

    const normTex = new THREE.DataTexture(normPixels, mapSize, mapSize, THREE.RGBAFormat);
    normTex.colorSpace = THREE.NoColorSpace;
    normTex.generateMipmaps = true;
    normTex.minFilter = THREE.LinearMipmapLinearFilter;
    normTex.magFilter = THREE.LinearFilter;
    configureTiling(normTex, repeatX, repeatY, anisotropy, true);

    const roughTex = new THREE.DataTexture(roughPixels, mapSize, mapSize, THREE.RGBAFormat);
    roughTex.colorSpace = THREE.NoColorSpace;
    roughTex.generateMipmaps = true;
    roughTex.minFilter = THREE.LinearMipmapLinearFilter;
    roughTex.magFilter = THREE.LinearFilter;
    configureTiling(roughTex, repeatX, repeatY, anisotropy, true);

    bundle.normalMap = normTex;
    bundle.roughnessMap = roughTex;
    bundle.disposables.push(normTex, roughTex);
    onReady?.(bundle);
  });

  albedoTex.colorSpace = THREE.SRGBColorSpace;
  albedoTex.minFilter = THREE.LinearMipmapLinearFilter;
  albedoTex.magFilter = THREE.LinearFilter;
  configureTiling(albedoTex, repeatX, repeatY, anisotropy, false);

  const bundle: PbrMaterialMaps = {
    map: albedoTex,
    normalMap: flatNormal,
    roughnessMap: flatRough,
    disposables: [albedoTex, flatNormal, flatRough],
  };
  return bundle;
}

/**
 * Generates crisp procedural woven cotton/canvas fabric or furrowed tree-bark PBR maps
 * (diffuse modulation + Sobel normal + roughness) so zero surfaces look like smooth plastic!
 */
export function createProceduralMicroPbrMaps(
  kind: 'fabric' | 'bark',
  repeatX: number,
  repeatY: number,
  anisotropy: number
): PbrMaterialMaps {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      let v = 220;
      if (kind === 'fabric') {
        // Fine cross-hatch woven cotton / nylon backpack texture + subtle cloth fold creases
        const warp = Math.sin(x * Math.PI * 0.5) * 14;
        const weft = Math.sin(y * Math.PI * 0.5) * 14;
        const fold = Math.sin((x + y * 0.6) * 0.14) * 10;
        const grain = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 12;
        v = Math.max(150, Math.min(255, Math.round(224 + warp + weft + fold + grain)));
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
      } else {
        // Furrowed subtropical Taiwanese banyan bark
        const ridge = Math.sin(x * 0.35 + Math.sin(y * 0.08) * 2.8) * 32;
        const crack = Math.sin(x * 0.92 + y * 0.04) * 18;
        const fleck = Math.abs(Math.sin(x * 19.3 + y * 31.7)) * 22;
        const base = Math.max(38, Math.min(180, Math.round(92 + ridge + crack + fleck)));
        data[idx] = Math.round(base * 1.05);
        data[idx + 1] = Math.round(base * 0.86);
        data[idx + 2] = Math.round(base * 0.68);
      }
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  configureTiling(map, repeatX, repeatY, anisotropy);

  const normPixels = buildSobelNormalPixels(data, size, size, kind === 'fabric' ? 1.8 : 4.2);
  const roughPixels = buildPbrRoughnessPixels(data, size, size, kind);

  const normalMap = new THREE.DataTexture(normPixels, size, size, THREE.RGBAFormat);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  configureTiling(normalMap, repeatX, repeatY, anisotropy);

  const roughnessMap = new THREE.DataTexture(roughPixels, size, size, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.generateMipmaps = true;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  configureTiling(roughnessMap, repeatX, repeatY, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    disposables: [map, normalMap, roughnessMap],
  };
}
