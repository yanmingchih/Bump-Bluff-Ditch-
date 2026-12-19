import {
  OBSTACLE_SPECS,
  SCENES,
  type FlyingItemKind,
  type SceneConfig,
  type SceneId,
} from './scenes';
import {
  PLAYER_BASE_Z,
  SPAWN_Z,
  Z_LIMIT,
  type ObstacleEntity,
  type PlayerSlot,
  type SimEvent,
  type SimState,
  type WalkerState,
} from './sim';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  item: FlyingItemKind | 'spark' | 'drop' | 'dust';
}

interface VfxBurst {
  active: boolean;
  kind: 'splash' | 'twig';
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  baseSize: number;
  flipX: 1 | -1;
}

interface Popup {
  active: boolean;
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface GestureCue {
  active: boolean;
  startX: number;
  startY: number;
  currX: number;
  currY: number;
  charging: boolean;
}

export interface WalkerHitTarget {
  sx: number;
  sy: number;
  scale: number;
  radiusX: number;
  topY: number;
  bottomY: number;
}

interface ScenePhotoSpec {
  url: string;
  vpY: number;
  roadHalfRatio: number;
  shadowAlpha: number;
}

interface PhotoMetrics {
  drawW: number;
  drawH: number;
  dx: number;
  dy: number;
  horizonY: number;
  groundSpan: number;
  roadHalfPx: number;
  groundRatio: number;
  charScale: number;
}

type SpriteKey = 'p1Walk' | 'p2Walk' | 'laughPose' | 'fallPose' | 'mudSplash' | 'twigBurst';

interface SpriteSpec {
  url: string;
  keyMode: 'green' | 'magenta';
  maxDim: number;
}

const PARTICLE_CAP = 32;
const VFX_BURST_CAP = 8;
const POPUP_CAP = 8;
const MRT_CEILING_H = 2.95;

const SCENE_PHOTOS: Record<SceneId, ScenePhotoSpec> = {
  street: {
    url: '/src/assets/images/taiwan_street_pov_1797667733761.jpg',
    vpY: 0.58,
    roadHalfRatio: 0.41,
    shadowAlpha: 0.44,
  },
  bush: {
    url: '/src/assets/images/taiwan_park_bush_pov_1797667737235.jpg',
    vpY: 0.51,
    roadHalfRatio: 0.4,
    shadowAlpha: 0.42,
  },
  paddy: {
    url: '/src/assets/images/taiwan_paddy_pov_1797667737647.jpg',
    vpY: 0.38,
    roadHalfRatio: 0.35,
    shadowAlpha: 0.38,
  },
  ditch: {
    url: '/src/assets/images/taiwan_ditch_pov_1797667738102.jpg',
    vpY: 0.34,
    roadHalfRatio: 0.34,
    shadowAlpha: 0.42,
  },
  mrt: {
    url: '/src/assets/images/taipei_mrt_pov_1797667735751.jpg',
    vpY: 0.51,
    roadHalfRatio: 0.42,
    shadowAlpha: 0.32,
  },
};

const SPRITE_SPECS: Record<SpriteKey, SpriteSpec> = {
  p1Walk: {
    url: '/src/assets/images/p1_student_back_1797696877775.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  p2Walk: {
    url: '/src/assets/images/p2_student_back_1797696879084.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  laughPose: {
    url: '/src/assets/images/student_laugh_back_1797696880712.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  fallPose: {
    url: '/src/assets/images/student_fall_scramble_1797696879821.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  mudSplash: {
    url: '/src/assets/images/fx_mud_water_splash_1797696882317.jpg',
    keyMode: 'magenta',
    maxDim: 320,
  },
  twigBurst: {
    url: '/src/assets/images/fx_twig_leaf_burst_1797696882323.jpg',
    keyMode: 'magenta',
    maxDim: 320,
  },
};

/**
 * One-time offscreen chroma-key pre-baker with spill suppression & tight auto-cropping.
 * Runs ONCE per image on load (~5ms) so gameplay runs at 60fps with 1 GPU drawImage call per sprite!
 */
function preBakeChromaSprite(img: HTMLImageElement, mode: 'green' | 'magenta', maxDim: number): HTMLCanvasElement {
  const nw = img.naturalWidth || 1;
  const nh = img.naturalHeight || 1;
  const ratio = Math.min(1, maxDim / Math.max(nw, nh));
  const w = Math.max(16, Math.round(nw * ratio));
  const h = Math.max(16, Math.round(nh * ratio));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  if (!wctx) return work;

  wctx.drawImage(img, 0, 0, w, h);
  const imgData = wctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];
      let a = 255;

      if (mode === 'green') {
        const rbMax = r > b ? r : b;
        const gExcess = g - rbMax;
        if (g > 68 && gExcess > 44) {
          a = 0;
        } else if (g > 54 && gExcess > 16) {
          a = Math.round(((44 - gExcess) / 28) * 255);
          g = rbMax; // suppress green edge spill
        } else if (g > rbMax + 6) {
          // gentle green bounce-light despill on white shirts / arms
          g = Math.round(rbMax + (g - rbMax) * 0.25);
        }
      } else {
        const rbMin = r < b ? r : b;
        const mExcess = rbMin - g;
        if (mExcess > 42) {
          a = 0;
        } else if (mExcess > 12) {
          a = Math.round(((42 - mExcess) / 30) * 255);
          const cap = Math.min(255, g + 12);
          if (r > cap) r = cap;
          if (b > cap) b = cap;
        } else if (mExcess > 3) {
          const cap = Math.min(255, g + 8);
          if (r > cap && b > cap) {
            r = Math.round(cap + (r - cap) * 0.35);
            b = Math.round(cap + (b - cap) * 0.35);
          }
        }
      }

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;

      if (a > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  wctx.putImageData(imgData, 0, 0);

  // Tightly crop transparent padding so bottom edge aligns 100% with the soles of shoes
  if (maxX <= minX || maxY <= minY) return work;
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const trimmed = document.createElement('canvas');
  trimmed.width = cw;
  trimmed.height = ch;
  const tctx = trimmed.getContext('2d');
  if (tctx) {
    tctx.drawImage(work, minX, minY, cw, ch, 0, 0, cw, ch);
  }
  return trimmed;
}

/**
 * Photorealistic, ultra-low-power pseudo-3D Canvas 2D renderer.
 * - Real DSLR Taiwan POV scenes + one-time chroma-keyed photorealistic Taiwanese student sprites
 * - High-speed photographed water/mud splash & broken-twig/leaf bursts + realistic bruise/bandage overlays
 * - Exact inverse screenToWorld() mapping for 1:1 press-on-character drag control across ~3 body lengths
 */
export class StreetRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private photoImages: Partial<Record<SceneId, HTMLImageElement>> = {};
  private photoReady: Partial<Record<SceneId, boolean>> = {};
  private sprites: Partial<Record<SpriteKey, HTMLCanvasElement>> = {};
  private bgCache: HTMLCanvasElement | null = null;
  private bgCacheScene: SceneId | null = null;
  private vignetteGrad: CanvasGradient | null = null;
  private metrics: PhotoMetrics = {
    drawW: 320,
    drawH: 480,
    dx: 0,
    dy: 0,
    horizonY: 180,
    groundSpan: 300,
    roadHalfPx: 120,
    groundRatio: 0.62,
    charScale: 0.8,
  };
  private activeScene: SceneId = 'street';
  private width = 1;
  private height = 1;
  private dpr = 1;

  private shakeTrauma = 0;
  private damageVignette = 0;
  private grabHintTimer = 0;
  private particles: Particle[] = [];
  private vfxBursts: VfxBurst[] = [];
  private popups: Popup[] = [];
  private particleCursor = 0;
  private vfxCursor = 0;
  private popupCursor = 0;
  private drawables: Array<{ z: number; kind: 'ob' | 'p1' | 'p2'; ob?: ObstacleEntity }> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    // Preload 5 photorealistic Taiwan scenes
    (Object.keys(SCENE_PHOTOS) as SceneId[]).forEach((id) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.photoReady[id] = true;
        if (this.activeScene === id) this.recomputeMetrics(id);
      };
      img.src = SCENE_PHOTOS[id].url;
      this.photoImages[id] = img;
    });

    // Preload & one-time chroma-key bake 6 photorealistic character & VFX sprites
    (Object.keys(SPRITE_SPECS) as SpriteKey[]).forEach((key) => {
      const spec = SPRITE_SPECS[key];
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.sprites[key] = preBakeChromaSprite(img, spec.keyMode, spec.maxDim);
      };
      img.src = spec.url;
    });

    for (let i = 0; i < PARTICLE_CAP; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        rot: 0,
        vrot: 0,
        life: 0,
        maxLife: 1,
        size: 10,
        color: '#fff',
        item: 'spark',
      });
    }
    for (let i = 0; i < VFX_BURST_CAP; i++) {
      this.vfxBursts.push({
        active: false,
        kind: 'splash',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        rot: 0,
        vrot: 0,
        life: 0,
        maxLife: 0.65,
        baseSize: 120,
        flipX: 1,
      });
    }
    for (let i = 0; i < POPUP_CAP; i++) {
      this.popups.push({
        active: false,
        x: 0,
        y: 0,
        vy: -55,
        text: '',
        color: '#fff',
        life: 0,
        maxLife: 1,
        scale: 1,
      });
    }
  }

  resize(cssWidth: number, cssHeight: number): void {
    const w = Math.max(240, Math.floor(cssWidth));
    const h = Math.max(320, Math.floor(cssHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (w === this.width && h === this.height && dpr === this.dpr) return;

    this.width = w;
    this.height = h;
    this.dpr = dpr;

    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Cache subtle crimson impact vignette gradient once per resize
    const rOuter = Math.hypot(w, h) * 0.58;
    const vg = this.ctx.createRadialGradient(w * 0.5, h * 0.5, rOuter * 0.45, w * 0.5, h * 0.5, rOuter);
    vg.addColorStop(0, 'rgba(185, 28, 28, 0)');
    vg.addColorStop(1, 'rgba(185, 28, 28, 0.55)');
    this.vignetteGrad = vg;

    this.recomputeMetrics(this.activeScene);
  }

  private recomputeMetrics(sceneId: SceneId): void {
    const spec = SCENE_PHOTOS[sceneId];
    const img = this.photoImages[sceneId];
    const iw = img && img.naturalWidth > 0 ? img.naturalWidth : 1200;
    const ih = img && img.naturalHeight > 0 ? img.naturalHeight : 900;

    const isPortrait = this.height > this.width * 1.05;
    const scale = Math.max(this.width / iw, this.height / ih) * 1.04;
    const drawW = iw * scale;
    const drawH = ih * scale;
    const dx = (this.width - drawW) * 0.5;

    // Mobile portrait gets an elevated, wider-angle behind-the-back POV:
    // - Higher horizon gives generous road look-ahead for oncoming obstacles
    // - Tighter roadHalfPx keeps BOTH roadside bushes / ditches / paddies inside the phone screen
    // - Ground baseline stays comfortably above the bottom thumb buttons (嘴砲 / 騙招)
    const targetHorizon = this.height * (isPortrait ? 0.31 : 0.39);
    const desiredDy = targetHorizon - spec.vpY * drawH;
    const minDy = this.height - drawH + 8;
    const maxDy = -8;
    const dy = minDy <= maxDy ? Math.max(minDy, Math.min(maxDy, desiredDy)) : (this.height - drawH) * 0.5;

    const horizonY = dy + spec.vpY * drawH;
    const groundSpan = Math.max(120, this.height - horizonY);
    const roadHalfPx = isPortrait
      ? Math.min(this.width * 0.325, drawW * spec.roadHalfRatio * 0.66)
      : Math.min(this.width * 0.39, drawW * spec.roadHalfRatio * 0.68);
    const groundRatio = isPortrait ? 0.62 : 0.68;
    const charScale = isPortrait ? 0.78 : 1.0;

    this.metrics = { drawW, drawH, dx, dy, horizonY, groundSpan, roadHalfPx, groundRatio, charScale };

    // Bake scaled backdrop once per resize/scene so 60fps frames do a fast 1:1 blit instead of rescaling huge JPEGs
    if (this.photoReady[sceneId] && img && img.naturalWidth > 0 && this.width > 1 && this.height > 1) {
      const pad = 16;
      const bw = Math.round((this.width + pad * 2) * this.dpr);
      const bh = Math.round((this.height + pad * 2) * this.dpr);
      if (!this.bgCache) this.bgCache = document.createElement('canvas');
      if (this.bgCache.width !== bw || this.bgCache.height !== bh) {
        this.bgCache.width = bw;
        this.bgCache.height = bh;
      }
      const bctx = this.bgCache.getContext('2d', { alpha: false });
      if (bctx) {
        bctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        bctx.drawImage(img, dx + pad, dy + pad, drawW, drawH);
        this.bgCacheScene = sceneId;
      }
    } else {
      this.bgCacheScene = null;
    }
  }

  private project(wx: number, wz: number, wy = 0): { sx: number; sy: number; scale: number } {
    const { horizonY, groundSpan, roadHalfPx, groundRatio } = this.metrics;
    const zClamped = Math.max(2.0, wz);
    const inv = PLAYER_BASE_Z / zClamped;
    const sx = this.width * 0.5 + wx * roadHalfPx * inv;
    const sy = horizonY + groundSpan * (groundRatio - wy * 0.5) * inv;
    return { sx, sy, scale: inv };
  }

  /** Screen-space grab target for direct touch-on-character dragging. */
  getWalkerHitTarget(w: WalkerState): WalkerHitTarget {
    const pt = this.project(w.x, PLAYER_BASE_Z + w.zOffset);
    const s = pt.scale * this.metrics.charScale;
    const spriteH = 190 * s;
    return {
      sx: pt.sx,
      sy: pt.sy,
      scale: s,
      radiusX: Math.max(58, 72 * s),
      topY: pt.sy - spriteH - 18,
      bottomY: pt.sy + 44,
    };
  }

  /** Exact inverse projection mapping finger ground coordinates -> bounded world (wx, wzOffset). */
  screenToWorld(sx: number, sy: number, roadHalfWidth: number): { wx: number; wzOffset: number } {
    const { horizonY, groundSpan, roadHalfPx, groundRatio } = this.metrics;
    const minInv = PLAYER_BASE_Z / (PLAYER_BASE_Z + Z_LIMIT);
    const maxInv = PLAYER_BASE_Z / (PLAYER_BASE_Z - Z_LIMIT);
    const rawInv = (sy - horizonY) / (groundSpan * groundRatio);
    const inv = Math.max(minInv, Math.min(maxInv, rawInv));
    const wz = PLAYER_BASE_Z / inv;
    const wzOffset = Math.max(-Z_LIMIT, Math.min(Z_LIMIT, wz - PLAYER_BASE_Z));
    const rawWx = (sx - this.width * 0.5) / Math.max(1, roadHalfPx * inv);
    const maxWx = roadHalfWidth + 0.14;
    const wx = Math.max(-maxWx, Math.min(maxWx, rawWx));
    return { wx, wzOffset };
  }

  pulseGrabHint(): void {
    this.grabHintTimer = 0.75;
  }

  private spawnParticle(
    sx: number,
    sy: number,
    vx: number,
    vy: number,
    color: string,
    item: Particle['item'],
    size = 12,
    maxLife = 0.75
  ): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_CAP;
    p.active = true;
    p.x = sx;
    p.y = sy;
    p.vx = vx;
    p.vy = vy;
    p.rot = Math.random() * Math.PI * 2;
    p.vrot = (Math.random() - 0.5) * 10;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.size = size;
    p.color = color;
    p.item = item;
  }

  private spawnVfxBurst(
    kind: VfxBurst['kind'],
    sx: number,
    sy: number,
    vx: number,
    vy: number,
    baseSize: number,
    maxLife = 0.68,
    flipX: 1 | -1 = 1
  ): void {
    const b = this.vfxBursts[this.vfxCursor];
    this.vfxCursor = (this.vfxCursor + 1) % VFX_BURST_CAP;
    b.active = true;
    b.kind = kind;
    b.x = sx;
    b.y = sy;
    b.vx = vx;
    b.vy = vy;
    b.rot = (Math.random() - 0.5) * 0.35;
    b.vrot = (Math.random() - 0.5) * (kind === 'twig' ? 2.4 : 0.7);
    b.life = maxLife;
    b.maxLife = maxLife;
    b.baseSize = baseSize;
    b.flipX = flipX;
  }

  private spawnPopup(sx: number, sy: number, text: string, color: string, scale = 1): void {
    const p = this.popups[this.popupCursor];
    this.popupCursor = (this.popupCursor + 1) % POPUP_CAP;
    p.active = true;
    p.x = sx;
    p.y = sy;
    p.vy = -52;
    p.text = text;
    p.color = color;
    p.life = 0.96;
    p.maxLife = 0.96;
    p.scale = scale;
  }

  ingestEvents(events: readonly SimEvent[], sceneId: SceneId, localSlot: PlayerSlot = 'p1'): void {
    const scene = SCENES[sceneId];
    for (const ev of events) {
      if (ev.type === 'bump') {
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + (ev.sneakCrit ? 0.65 : 0.35));
        for (let i = 0; i < (ev.sneakCrit ? 7 : 4); i++) {
          this.spawnParticle(
            pt.sx + (Math.random() - 0.5) * 16,
            pt.sy - 56 * pt.scale,
            (Math.random() - 0.5) * 210,
            -70 - Math.random() * 110,
            ev.sneakCrit ? 'rgba(254, 240, 138, 0.92)' : 'rgba(241, 245, 249, 0.85)',
            'dust',
            ev.sneakCrit ? 11 : 8,
            0.42
          );
        }
        if (ev.sneakCrit) {
          this.spawnPopup(pt.sx, pt.sy - 115 * pt.scale, '偷襲暴擊！！', '#FACC15', 1.25);
        }
      } else if (ev.type === 'clash') {
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.5);
        for (let i = 0; i < 6; i++) {
          this.spawnParticle(
            pt.sx,
            pt.sy - 56 * pt.scale,
            (Math.random() - 0.5) * 240,
            -70 - Math.random() * 100,
            'rgba(254, 240, 138, 0.9)',
            'dust',
            10,
            0.42
          );
        }
        this.spawnPopup(pt.sx, pt.sy - 112 * pt.scale, '硬碰硬！！', '#FDE047', 1.15);
      } else if (ev.type === 'hit_obstacle') {
        const pt = this.project(ev.x, ev.z);
        const spec = OBSTACLE_SPECS[ev.kind];
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.72);
        if (ev.victim === localSlot) {
          this.damageVignette = 0.34;
        }
        // Realistic impact dust cloud & flying twig/leaf burst for trees/pots
        if (ev.kind === 'tree' || ev.kind === 'pot') {
          this.spawnVfxBurst('twig', pt.sx, pt.sy - 72 * pt.scale, 0, -48, 128 * pt.scale, 0.78, 1);
        }
        for (let i = 0; i < 8; i++) {
          this.spawnParticle(
            pt.sx + (Math.random() - 0.5) * 28,
            pt.sy - 18 * pt.scale,
            (Math.random() - 0.5) * 170,
            -45 - Math.random() * 95,
            i < 3 ? 'rgba(203, 213, 225, 0.88)' : 'rgba(180, 165, 148, 0.75)',
            'dust',
            13 + Math.random() * 10,
            0.68
          );
        }
        const itemA = scene.items[Math.floor(Math.random() * scene.items.length)];
        this.spawnParticle(pt.sx, pt.sy - 68 * pt.scale, -110 - Math.random() * 70, -210 - Math.random() * 60, '#FFF', itemA, 16, 0.88);
        const label = ev.points > 0 ? `${spec.callout} +${ev.points}` : spec.callout;
        this.spawnPopup(pt.sx, pt.sy - 122 * pt.scale, label, ev.points > 0 ? '#FACC15' : '#FB7185', 1.2);
      } else if (ev.type === 'fell_trap') {
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.8);
        if (ev.victim === localSlot) {
          this.damageVignette = 0.36;
        }
        if (ev.trap === 'ditch' || ev.trap === 'paddy') {
          // High-speed photorealistic muddy water splash exploding out of the ditch / flooded rice field!
          this.spawnVfxBurst('splash', pt.sx, pt.sy - 26 * pt.scale, ev.side * -18, -68, 178 * pt.scale, 0.84, ev.side);
          this.spawnVfxBurst('splash', pt.sx + ev.side * 14, pt.sy - 14 * pt.scale, ev.side * 22, -46, 132 * pt.scale, 0.68, ev.side === 1 ? -1 : 1);
          for (let i = 0; i < 6; i++) {
            this.spawnParticle(
              pt.sx,
              pt.sy - 24 * pt.scale,
              (Math.random() - 0.5) * 230,
              -140 - Math.random() * 140,
              ev.trap === 'ditch' ? 'rgba(30, 88, 86, 0.85)' : 'rgba(120, 96, 58, 0.85)',
              'drop',
              6 + Math.random() * 5,
              0.72
            );
          }
        } else if (ev.trap === 'bush') {
          // High-speed photorealistic broken twigs & tropical green leaves bursting out of the hedge!
          this.spawnVfxBurst('twig', pt.sx, pt.sy - 54 * pt.scale, ev.side * -16, -54, 168 * pt.scale, 0.88, ev.side);
          this.spawnVfxBurst('twig', pt.sx + ev.side * 16, pt.sy - 32 * pt.scale, ev.side * 12, -32, 125 * pt.scale, 0.72, ev.side === 1 ? -1 : 1);
        } else {
          for (let i = 0; i < 6; i++) {
            this.spawnParticle(
              pt.sx,
              pt.sy - 48 * pt.scale,
              (Math.random() - 0.5) * 180,
              -60 - Math.random() * 90,
              'rgba(226, 232, 240, 0.85)',
              'dust',
              12,
              0.55
            );
          }
        }
        const label = ev.points > 0 ? `${scene.trapCallout} +${ev.points}` : scene.trapCallout;
        this.spawnPopup(pt.sx, pt.sy - 118 * pt.scale, label, ev.points > 0 ? '#4ADE80' : '#FB7185', 1.25);
      } else if (ev.type === 'laugh') {
        const pt = this.project(ev.x, ev.z);
        this.spawnPopup(pt.sx, pt.sy - 142 * pt.scale, '哈哈哈！', '#FDE047', 1.15);
      } else if (ev.type === 'trick_counter') {
        const pt = this.project(ev.x, ev.z);
        this.spawnPopup(pt.sx, pt.sy - 128 * pt.scale, '反殺！騙不到我！', '#38BDF8', 1.15);
      }
    }
  }

  clearEffects(): void {
    this.shakeTrauma = 0;
    this.damageVignette = 0;
    this.grabHintTimer = 0;
    for (const p of this.particles) p.active = false;
    for (const b of this.vfxBursts) b.active = false;
    for (const p of this.popups) p.active = false;
  }

  render(
    state: SimState,
    dt: number,
    localSlot: PlayerSlot = 'p1',
    gesture?: GestureCue
  ): void {
    const ctx = this.ctx;
    const scene = SCENES[state.sceneId];

    if (this.activeScene !== scene.id) {
      this.activeScene = scene.id;
      this.recomputeMetrics(scene.id);
    }

    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.6);
    if (this.damageVignette > 0) this.damageVignette = Math.max(0, this.damageVignette - dt);
    if (this.grabHintTimer > 0) this.grabHintTimer = Math.max(0, this.grabHintTimer - dt);

    const shakeAmp = this.shakeTrauma * this.shakeTrauma * 11;
    const shakeX = shakeAmp > 0.4 ? Math.round((Math.random() - 0.5) * 2 * shakeAmp) : 0;
    const shakeY = shakeAmp > 0.4 ? Math.round((Math.random() - 0.5) * 2 * shakeAmp) : 0;

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) ctx.translate(shakeX, shakeY);

    // 1. Photorealistic Taiwan POV photograph backdrop (freezes bob smoothly during slapstick pause)
    this.drawPhotoBackdrop(state, scene);

    // 2. Subtle translucent ground motion reflections & ~3-body-length walking zone cue
    this.drawGroundMotionOverlay(state, scene);

    // 3. Back-to-front Painter's Algorithm sorting for obstacles + photorealistic students
    const p1z = PLAYER_BASE_Z + state.p1.zOffset;
    const p2z = PLAYER_BASE_Z + state.p2.zOffset;

    this.drawables.length = 0;
    for (let i = 0; i < state.obstacles.length; i++) {
      const ob = state.obstacles[i];
      if (ob.z >= 3 && ob.z <= SPAWN_Z + 6) {
        this.drawables.push({ z: ob.z, kind: 'ob', ob });
      }
    }
    this.drawables.push({ z: p1z, kind: 'p1' });
    this.drawables.push({ z: p2z, kind: 'p2' });
    this.drawables.sort((a, b) => b.z - a.z);

    for (let i = 0; i < this.drawables.length; i++) {
      const d = this.drawables[i];
      if (d.kind === 'ob' && d.ob) {
        this.drawObstacle(d.ob, state.elapsed, scene);
      } else if (d.kind === 'p1') {
        this.drawWalker(state.p1, state.p2, state, localSlot === 'p1', Boolean(gesture?.active && localSlot === 'p1'));
      } else {
        this.drawWalker(state.p2, state.p1, state, localSlot === 'p2', Boolean(gesture?.active && localSlot === 'p2'));
      }
    }

    // 4. Photorealistic water/mud splash & broken-twig/leaf VFX bursts
    this.updateAndDrawVfxBursts(dt);

    // 5. Staggered non-overlapping comic speech bubbles
    this.drawSpeechBubbles(state.p1, state.p2);

    // 6. Elementary-school decoy visual
    if (state.decoy && state.decoy.timer > 0) {
      this.drawDecoy(state.decoy, state.elapsed);
    }

    // 7. Pooled dust, water droplets, flying items & popups
    this.updateAndDrawParticles(dt);
    this.updateAndDrawPopups(dt);

    // 8. Touch grab/charge vector indicator
    if (gesture && gesture.active) {
      this.drawGestureHint(gesture);
    }

    // 9. Realistic subtle crimson peripheral hurt flash when local player takes damage
    if (this.damageVignette > 0 && this.vignetteGrad) {
      ctx.globalAlpha = Math.min(1, this.damageVignette / 0.34);
      ctx.fillStyle = this.vignetteGrad;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private drawPhotoBackdrop(state: SimState, scene: SceneConfig): void {
    const ctx = this.ctx;
    const bobAmp = state.slapstickTimer > 0 ? 0 : 2.6;
    const walkBobY = Math.round(Math.sin(state.distance * 0.52) * bobAmp);
    const walkSwayX = Math.round(Math.cos(state.distance * 0.26) * (bobAmp * 0.55));

    if (this.bgCache && this.bgCacheScene === scene.id) {
      const pad = 16;
      ctx.drawImage(this.bgCache, -pad + walkSwayX, -pad + walkBobY, this.width + pad * 2, this.height + pad * 2);
      return;
    }

    const img = this.photoImages[scene.id];
    const ready = this.photoReady[scene.id] && img && img.naturalWidth > 0;
    if (ready && img) {
      this.recomputeMetrics(scene.id);
      if (this.bgCache && this.bgCacheScene === scene.id) {
        const pad = 16;
        ctx.drawImage(this.bgCache, -pad + walkSwayX, -pad + walkBobY, this.width + pad * 2, this.height + pad * 2);
        return;
      }
      const { dx, dy, drawW, drawH } = this.metrics;
      ctx.drawImage(img, dx + walkSwayX, dy + walkBobY, drawW, drawH);
      return;
    }

    const { horizonY } = this.metrics;
    const gSky = ctx.createLinearGradient(0, 0, 0, horizonY);
    gSky.addColorStop(0, scene.skyTop);
    gSky.addColorStop(1, scene.skyBottom);
    ctx.fillStyle = gSky;
    ctx.fillRect(0, 0, this.width, horizonY + 2);
    ctx.fillStyle = scene.roadDark;
    ctx.fillRect(0, horizonY, this.width, this.height - horizonY);
  }

  private drawGroundMotionOverlay(state: SimState, scene: SceneConfig): void {
    const ctx = this.ctx;
    const rw = scene.roadHalfWidth;
    const step = scene.id === 'mrt' ? 7.0 : 9.5;
    const phase = state.distance % step;

    ctx.save();
    for (let i = 1; i <= 10; i++) {
      const z = i * step - phase + 3.2;
      if (z < 3.4 || z > 96) continue;
      const pL = this.project(-rw * 0.92, z);
      const pR = this.project(rw * 0.92, z);
      const alpha = Math.max(0.03, Math.min(0.22, pL.scale * 0.16));

      ctx.strokeStyle =
        scene.id === 'mrt'
          ? `rgba(255, 255, 255, ${alpha * 1.15})`
          : `rgba(15, 23, 42, ${alpha * 0.72})`;
      ctx.lineWidth = Math.max(0.8, pL.scale * 1.5);
      ctx.beginPath();
      ctx.moveTo(pL.sx, pL.sy);
      ctx.lineTo(pR.sx, pR.sy);
      ctx.stroke();

      if ((scene.id === 'paddy' || scene.id === 'ditch') && i <= 7) {
        const glL = this.project(-(rw + 0.42), z);
        const glR = this.project(rw + 0.42, z);
        const glW = Math.max(8, 32 * glL.scale);
        ctx.fillStyle = `rgba(224, 242, 254, ${alpha * 1.35})`;
        ctx.fillRect(glL.sx - glW, glL.sy, glW, Math.max(1.2, 2.2 * glL.scale));
        ctx.fillRect(glR.sx, glR.sy, glW, Math.max(1.2, 2.2 * glR.scale));
      }
    }

    // Subtle ~3-body-length bounded walking zone guide lines on road
    const frontL = this.project(-rw * 0.84, PLAYER_BASE_Z + Z_LIMIT);
    const frontR = this.project(rw * 0.84, PLAYER_BASE_Z + Z_LIMIT);
    const backL = this.project(-rw * 0.84, PLAYER_BASE_Z - Z_LIMIT);
    const backR = this.project(rw * 0.84, PLAYER_BASE_Z - Z_LIMIT);

    ctx.strokeStyle = scene.isIndoor ? 'rgba(37, 99, 235, 0.2)' : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(frontL.sx, frontL.sy);
    ctx.lineTo(frontR.sx, frontR.sy);
    ctx.moveTo(backL.sx, backL.sy);
    ctx.lineTo(backR.sx, backR.sy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawObstacle(ob: ObstacleEntity, elapsed: number, scene: SceneConfig): void {
    const ctx = this.ctx;
    const pt = this.project(ob.x, ob.z, 0);
    const s = pt.scale;
    const x = Math.round(pt.sx);
    const y = Math.round(pt.sy);

    const fadeAlpha = ob.z > 106 ? Math.max(0, Math.min(1, (SPAWN_Z + 2 - ob.z) / 38)) : 1;
    if (fadeAlpha <= 0.02) return;

    const photo = SCENE_PHOTOS[scene.id];

    ctx.save();
    if (fadeAlpha < 0.99) ctx.globalAlpha = fadeAlpha;

    const sw = Math.max(8, ob.halfWidth * 245 * s);
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha * 0.55})`;
    ctx.beginPath();
    ctx.ellipse(x + 4 * s, y + 1, sw * 0.66, Math.max(3, 10 * s), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y, sw * 0.44, Math.max(2, 6 * s), 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = Math.max(0.75, 1.15 * s);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';

    switch (ob.kind) {
      case 'pole': {
        const pw = Math.max(5, 24 * s);
        const ph = Math.max(28, 250 * s);
        ctx.fillStyle = '#7B848E';
        ctx.fillRect(x - pw * 0.5, y - ph, pw, ph);
        ctx.fillStyle = '#B8C0C8';
        ctx.fillRect(x - pw * 0.42, y - ph, pw * 0.34, ph);
        ctx.fillStyle = '#525B66';
        ctx.fillRect(x + pw * 0.2, y - ph, pw * 0.3, ph);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
        ctx.fillRect(x - pw * 0.5, y - ph * 0.18, pw, ph * 0.18);
        const bandH = ph * 0.23;
        ctx.fillStyle = '#EAB308';
        ctx.fillRect(x - pw * 0.52, y - bandH * 1.35, pw * 1.04, bandH);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - pw * 0.52, y - bandH * 1.16, pw * 1.04, bandH * 0.18);
        ctx.fillRect(x - pw * 0.52, y - bandH * 0.72, pw * 1.04, bandH * 0.18);
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - pw * 1.35, y - ph + 12 * s, pw * 2.7, Math.max(2.5, 6.5 * s));
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(x - pw * 1.1, y - ph + 6 * s, pw * 0.32, Math.max(2.5, 6 * s));
        ctx.fillRect(x + pw * 0.78, y - ph + 6 * s, pw * 0.32, Math.max(2.5, 6 * s));
        break;
      }
      case 'transformer': {
        const bw = Math.max(12, 74 * s);
        const bh = Math.max(14, 84 * s);
        const sideW = bw * 0.18;
        ctx.fillStyle = '#94A3B8';
        ctx.fillRect(x - bw * 0.54, y - bh * 0.16, bw * 1.08, bh * 0.16);
        ctx.fillStyle = '#64748B';
        ctx.fillRect(x + bw * 0.36, y - bh * 0.16, sideW, bh * 0.16);
        ctx.fillStyle = '#166534';
        ctx.fillRect(x - bw * 0.5, y - bh, bw, bh * 0.84);
        ctx.fillStyle = '#14532D';
        ctx.fillRect(x + bw * 0.32, y - bh, sideW, bh * 0.84);
        ctx.fillStyle = '#22C55E';
        ctx.fillRect(x - bw * 0.5, y - bh, bw, Math.max(2, 4 * s));
        ctx.fillStyle = '#BAE6FD';
        ctx.fillRect(x - bw * 0.42, y - bh * 0.86, bw * 0.68, bh * 0.48);
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.42, y - bh * 0.38);
        ctx.lineTo(x - bw * 0.16, y - bh * 0.64);
        ctx.lineTo(x + bw * 0.08, y - bh * 0.49);
        ctx.lineTo(x + bw * 0.26, y - bh * 0.66);
        ctx.lineTo(x + bw * 0.26, y - bh * 0.38);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.08, y - bh * 0.79);
        ctx.lineTo(x - bw * 0.2, y - bh * 0.57);
        ctx.lineTo(x + bw * 0.04, y - bh * 0.57);
        ctx.closePath();
        ctx.fill();
        ctx.strokeRect(x - bw * 0.5, y - bh, bw, bh * 0.84);
        break;
      }
      case 'scooter': {
        const bw = Math.max(12, 62 * s);
        const bh = Math.max(15, 76 * s);
        ctx.fillStyle = '#111827';
        ctx.fillRect(x - bw * 0.15, y - bh * 0.34, bw * 0.3, bh * 0.34);
        ctx.fillStyle = '#475569';
        ctx.fillRect(x + bw * 0.16, y - bh * 0.26, bw * 0.16, bh * 0.14);
        const bodyCol = ob.id % 3 === 0 ? '#B91C1C' : ob.id % 3 === 1 ? '#1E3A8A' : '#E2E8F0';
        const hiCol = ob.id % 3 === 0 ? '#EF4444' : ob.id % 3 === 1 ? '#3B82F6' : '#FFFFFF';
        ctx.fillStyle = bodyCol;
        ctx.beginPath();
        ctx.roundRect(x - bw * 0.42, y - bh * 0.82, bw * 0.84, bh * 0.56, 9 * s);
        ctx.fill();
        ctx.fillStyle = hiCol;
        ctx.globalAlpha *= 0.45;
        ctx.fillRect(x - bw * 0.32, y - bh * 0.78, bw * 0.24, bh * 0.44);
        ctx.globalAlpha = fadeAlpha;
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.roundRect(x - bw * 0.32, y - bh * 0.92, bw * 0.64, bh * 0.22, 6 * s);
        ctx.fill();
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(x - bw * 0.18, y - bh * 0.66, bw * 0.36, bh * 0.11);
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(x - bw * 0.32, y - bh * 0.65, bw * 0.11, bh * 0.09);
        ctx.fillRect(x + bw * 0.21, y - bh * 0.65, bw * 0.11, bh * 0.09);
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(x - bw * 0.22, y - bh * 0.48, bw * 0.44, bh * 0.17);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - bw * 0.16, y - bh * 0.42, bw * 0.32, Math.max(1.5, 3 * s));
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = Math.max(1.2, 2.4 * s);
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.3, y - bh * 0.84);
        ctx.lineTo(x - bw * 0.5, y - bh * 1.04);
        ctx.moveTo(x + bw * 0.3, y - bh * 0.84);
        ctx.lineTo(x + bw * 0.5, y - bh * 1.04);
        ctx.stroke();
        break;
      }
      case 'pot': {
        const bw = Math.max(10, 50 * s);
        const bh = Math.max(12, 56 * s);
        const twigSpr = this.sprites.twigBurst;
        if (twigSpr && twigSpr.width > 0) {
          const fw = bw * 1.45;
          const fh = fw * (twigSpr.height / twigSpr.width);
          ctx.drawImage(twigSpr, x - fw * 0.5, y - bh * 0.44 - fh * 0.85, fw, fh);
        } else {
          ctx.fillStyle = '#14532D';
          ctx.beginPath();
          ctx.arc(x, y - bh * 0.86, bw * 0.38, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#8C3B1A';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.4, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.4, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.28, y);
        ctx.lineTo(x - bw * 0.28, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#B4532A';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.38, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.06, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.02, y);
        ctx.lineTo(x - bw * 0.26, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#7C2D12';
        ctx.fillRect(x - bw * 0.45, y - bh * 0.56, bw * 0.9, bh * 0.1);
        break;
      }
      case 'tree': {
        const tw = Math.max(7, 26 * s);
        const th = Math.max(24, 162 * s);
        // Weathered bark trunk with root flare and bark striations
        ctx.fillStyle = '#3F2D20';
        ctx.beginPath();
        ctx.moveTo(x - tw * 0.62, y);
        ctx.lineTo(x - tw * 0.42, y - th * 0.68);
        ctx.lineTo(x + tw * 0.42, y - th * 0.68);
        ctx.lineTo(x + tw * 0.62, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#5C4330';
        ctx.fillRect(x - tw * 0.34, y - th * 0.68, tw * 0.3, th * 0.66);
        ctx.fillStyle = '#2B1E14';
        ctx.fillRect(x + tw * 0.18, y - th * 0.68, tw * 0.22, th * 0.68);
        // Photorealistic tropical foliage canopy using pre-baked leafy sprite
        const twigSpr = this.sprites.twigBurst;
        if (twigSpr && twigSpr.width > 0) {
          const cw = tw * 5.2;
          const ch = cw * (twigSpr.height / twigSpr.width);
          ctx.drawImage(twigSpr, x - cw * 0.52, y - th * 0.62 - ch * 0.72, cw, ch);
          ctx.save();
          ctx.translate(x + tw * 0.3, y - th * 0.76 - ch * 0.22);
          ctx.scale(-0.82, 0.82);
          ctx.drawImage(twigSpr, -cw * 0.5, -ch * 0.5, cw, ch);
          ctx.restore();
        } else {
          ctx.fillStyle = '#1E4620';
          ctx.beginPath();
          ctx.ellipse(x, y - th * 0.85, tw * 1.6, tw * 1.1, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'bench': {
        const bw = Math.max(14, 76 * s);
        const bh = Math.max(12, 50 * s);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - bw * 0.44, y - bh * 0.34, bw * 0.1, bh * 0.34);
        ctx.fillRect(x + bw * 0.34, y - bh * 0.34, bw * 0.1, bh * 0.34);
        ctx.fillStyle = '#78350F';
        ctx.fillRect(x - bw * 0.5, y - bh, bw, bh * 0.15);
        ctx.fillRect(x - bw * 0.5, y - bh * 0.78, bw, bh * 0.15);
        ctx.fillStyle = '#B45309';
        ctx.fillRect(x - bw * 0.5, y - bh * 0.52, bw, bh * 0.19);
        ctx.fillStyle = 'rgba(254, 243, 199, 0.25)';
        ctx.fillRect(x - bw * 0.5, y - bh * 0.52, bw, Math.max(1.5, 3 * s));
        break;
      }
      case 'cart': {
        const bw = Math.max(16, 86 * s);
        const bh = Math.max(16, 76 * s);
        ctx.fillStyle = '#111827';
        ctx.fillRect(x - bw * 0.42, y - bh * 0.24, bw * 0.18, bh * 0.24);
        ctx.fillRect(x + bw * 0.24, y - bh * 0.24, bw * 0.18, bh * 0.24);
        ctx.fillStyle = '#0369A1';
        ctx.fillRect(x - bw * 0.5, y - bh * 0.74, bw, bh * 0.52);
        ctx.fillStyle = '#0284C7';
        ctx.fillRect(x - bw * 0.5, y - bh * 0.74, bw * 0.65, bh * 0.52);
        ctx.fillStyle = '#E0F2FE';
        ctx.fillRect(x - bw * 0.4, y - bh, bw * 0.8, bh * 0.28);
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - bw * 0.34, y - bh * 0.94, bw * 0.68, bh * 0.16);
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(x - bw * 0.45, y - bh * 0.36, bw * 0.17, bh * 0.09);
        ctx.fillRect(x + bw * 0.28, y - bh * 0.36, bw * 0.17, bh * 0.09);
        break;
      }
      case 'cone': {
        const bw = Math.max(8, 38 * s);
        const bh = Math.max(12, 52 * s);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - bw * 0.52, y - bh * 0.12, bw * 1.04, bh * 0.12);
        ctx.fillStyle = '#EA580C';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.44, y - bh * 0.1);
        ctx.lineTo(x + bw * 0.44, y - bh * 0.1);
        ctx.lineTo(x + bw * 0.11, y - bh);
        ctx.lineTo(x - bw * 0.11, y - bh);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FB923C';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.4, y - bh * 0.1);
        ctx.lineTo(x, y - bh * 0.1);
        ctx.lineTo(x, y - bh);
        ctx.lineTo(x - bw * 0.1, y - bh);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(x - bw * 0.24, y - bh * 0.56, bw * 0.48, bh * 0.17);
        break;
      }
      case 'pillar': {
        const topPt = this.project(ob.x, ob.z, MRT_CEILING_H);
        const pw = Math.max(14, 70 * s);
        const topY = Math.round(topPt.sy);
        const ph = Math.max(24, y - topY);

        ctx.fillStyle = '#B8C2CC';
        ctx.fillRect(x - pw * 0.5, topY, pw, ph);
        ctx.fillStyle = '#E5ECF2';
        ctx.fillRect(x - pw * 0.36, topY, pw * 0.32, ph);
        ctx.fillStyle = '#8B97A5';
        ctx.fillRect(x + pw * 0.22, topY, pw * 0.28, ph);

        const collarH = Math.max(4, 13 * s);
        ctx.fillStyle = '#475569';
        ctx.fillRect(x - pw * 0.54, topY, pw * 1.08, collarH);
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - pw * 0.53, y - collarH * 1.05, pw * 1.06, collarH * 1.05);

        const bandY = Math.round(topY + ph * 0.38);
        const bandH = Math.max(5, ph * 0.11);
        ctx.fillStyle = '#1D4ED8';
        ctx.fillRect(x - pw * 0.5, bandY, pw, bandH);
        ctx.fillStyle = '#15803D';
        ctx.fillRect(x - pw * 0.5, bandY + bandH, pw, Math.max(2, bandH * 0.22));
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.fillRect(x - pw * 0.24, bandY + bandH * 0.36, pw * 0.48, Math.max(2, bandH * 0.24));
        break;
      }
      case 'stanchion': {
        const bw = Math.max(12, 60 * s);
        const bh = Math.max(14, 60 * s);
        ctx.fillStyle = '#94A3B8';
        ctx.fillRect(x - bw * 0.46, y - bh, Math.max(3, 7 * s), bh);
        ctx.fillRect(x + bw * 0.38, y - bh, Math.max(3, 7 * s), bh);
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(x - bw * 0.45, y - bh, Math.max(1.5, 2.5 * s), bh);
        ctx.fillRect(x + bw * 0.39, y - bh, Math.max(1.5, 2.5 * s), bh);
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - bw * 0.53, y - 5 * s, bw * 0.22, 5 * s);
        ctx.fillRect(x + bw * 0.31, y - 5 * s, bw * 0.22, 5 * s);
        ctx.fillStyle = '#1D4ED8';
        ctx.fillRect(x - bw * 0.42, y - bh * 0.88, bw * 0.84, Math.max(3, 8 * s));
        ctx.fillStyle = '#EAB308';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.19, y);
        ctx.lineTo(x + bw * 0.19, y);
        ctx.lineTo(x + bw * 0.11, y - bh * 0.62);
        ctx.lineTo(x - bw * 0.11, y - bh * 0.62);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'pedestrian': {
        const r = Math.max(6, 21 * s);
        const walkSwing = Math.sin(elapsed * 7.2 + ob.id * 1.7) * 5 * s;
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - r * 0.52, y - r * 1.2 + walkSwing, r * 0.42, r * 1.2);
        ctx.fillRect(x + r * 0.1, y - r * 1.2 - walkSwing, r * 0.42, r * 1.2);
        ctx.fillStyle = ob.id % 2 === 0 ? '#334155' : '#475569';
        ctx.beginPath();
        ctx.roundRect(x - r * 0.88, y - r * 3.1, r * 1.76, r * 2.02, 6 * s);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fillRect(x - r * 0.72, y - r * 3.0, r * 0.52, r * 1.8);
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(x + r * 0.42, y - r * 2.45, r * 0.44, r * 0.58);
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.arc(x, y - r * 3.76, r * 0.7, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  }

  // =========================================================================
  // PHOTOREALISTIC TAIWANESE STUDENT RENDERER (1 GPU drawImage + Realistic FX)
  // =========================================================================
  private drawWalker(
    w: WalkerState,
    other: WalkerState,
    state: SimState,
    isLocal: boolean,
    isGrabbed: boolean
  ): void {
    const ctx = this.ctx;
    const z = PLAYER_BASE_Z + w.zOffset;
    const pt = this.project(w.x, z);
    const s = pt.scale * this.metrics.charScale;
    const x = Math.round(pt.sx);
    let y = Math.round(pt.sy);

    const isP1 = w.id === 'p1';
    const isLaughing = w.laughTimer > 0;
    const isScrambling = w.scrambleTimer > 0 && w.fallTimer <= 0;
    const scrambleProgress = isScrambling ? 1 - w.scrambleTimer / 1.28 : 0;
    const photo = SCENE_PHOTOS[state.sceneId];

    // Pick photorealistic pre-baked transparent student sprite
    let sprite: HTMLCanvasElement | undefined = isP1 ? this.sprites.p1Walk : this.sprites.p2Walk;
    let flipX: 1 | -1 = 1;
    let targetH = 190 * s;
    let shadowScaleX = 1.0;
    let tilt = Math.max(-0.22, Math.min(0.22, w.vx * 0.065));

    if (w.fallTimer > 0) {
      sprite = this.sprites.fallPose ?? sprite;
      flipX = w.fallSide;
      targetH = 132 * s;
      if (w.fallType === 'ditch') {
        y += Math.round(46 * s);
        tilt = w.fallSide * 0.2;
      } else if (w.fallType === 'paddy') {
        y += Math.round(26 * s);
        tilt = w.fallSide * 0.35;
      } else if (w.fallType === 'bush') {
        y += Math.round(14 * s);
        tilt = w.fallSide * 0.4;
      }
      shadowScaleX = 1.3;
    } else if (isScrambling) {
      if (scrambleProgress < 0.56) {
        // Phase 1: Real sprawled sitting pose rubbing bumped head!
        sprite = this.sprites.fallPose ?? sprite;
        flipX = w.scrambleSide;
        targetH = 134 * s;
        y += Math.round(6 * s);
        tilt = w.scrambleSide * 0.08 * Math.sin(state.elapsed * 18);
        shadowScaleX = 1.65;
      } else {
        // Phase 2: Clumsily wobbling back up onto their feet
        const riseT = (scrambleProgress - 0.56) / 0.44;
        targetH = (144 + riseT * 46) * s;
        tilt = Math.sin(riseT * Math.PI * 3) * 0.18 * (1 - riseT * 0.6);
        shadowScaleX = 1.35 - riseT * 0.35;
      }
    } else if (isLaughing) {
      // Pointing & clutching belly laughing hysterically toward the crashed friend!
      sprite = this.sprites.laughPose ?? sprite;
      flipX = other.x >= w.x ? 1 : -1;
      targetH = 188 * s;
      const laughBounce = Math.abs(Math.sin(state.elapsed * 20));
      y -= Math.round(laughBounce * 5.5 * s);
      tilt = flipX * (0.04 + laughBounce * 0.04);
      shadowScaleX = 1.15;
    }

    // 1. Soft realistic double-layer ground contact shadow
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha * 0.52})`;
    ctx.beginPath();
    ctx.ellipse(x, pt.sy + 2, 34 * s * shadowScaleX, 11.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(x, pt.sy, 24 * s * shadowScaleX, 7.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Subtle local-player underfoot grab halo (pulses brighter when grabbed or when player taps empty road)
    if (isLocal && w.fallTimer <= 0 && !isScrambling) {
      const hintPulse = this.grabHintTimer > 0 ? 1 + Math.sin(state.elapsed * 24) * 0.18 : 1;
      const ringAlpha = isGrabbed ? 0.72 : this.grabHintTimer > 0 ? 0.82 : 0.28;
      ctx.strokeStyle = isGrabbed || this.grabHintTimer > 0
        ? `rgba(250, 204, 21, ${ringAlpha})`
        : `rgba(255, 255, 255, ${ringAlpha})`;
      ctx.lineWidth = Math.max(1.8, (isGrabbed ? 3.2 : 2) * s);
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, 32 * s * hintPulse, 11 * s * hintPulse, 0, 0, Math.PI * 2);
      ctx.stroke();

      if (this.grabHintTimer > 0) {
        ctx.font = '700 12px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.lineWidth = 3;
        ctx.strokeText('按住人物滑動', x, pt.sy + 24 * s);
        ctx.fillStyle = '#FDE047';
        ctx.fillText('按住人物滑動', x, pt.sy + 24 * s);
      }
    }

    // 3. Underfoot circular stationary charge gauge
    if (w.charge > 0.04) {
      const ringR = (35 + w.charge * 12) * s;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.6)';
      ctx.lineWidth = Math.max(3.5, 6 * s);
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, ringR, ringR * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = w.charge >= 0.98 ? '#FACC15' : '#FB923C';
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, ringR, ringR * 0.36, 0, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * w.charge);
      ctx.stroke();
    }

    // 4. AI grudge counter-push telegraph warning ring
    if (w.aiTelegraphTimer > 0) {
      const pulse = 1 + Math.sin(state.elapsed * 14) * 0.14;
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = Math.max(3, 4.5 * s);
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, 40 * s * pulse, 15 * s * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const walking = !isLaughing && !isScrambling && w.fallTimer <= 0 && state.slapstickTimer <= 0;
    const stride = walking ? Math.sin(state.distance * 0.45 + (isP1 ? 0 : Math.PI)) : 0;
    const bob = walking ? Math.abs(stride) * 4.2 * s : 0;
    const strideTilt = walking ? stride * 0.032 : 0;
    const chargeShake = w.charge > 0.5 ? Math.sin(state.elapsed * 55) * w.charge * 1.8 * s : 0;

    if (w.invulnTimer > 0 && Math.floor(w.invulnTimer * 16) % 2 === 0 && w.fallTimer <= 0 && !isScrambling) {
      ctx.globalAlpha = 0.62;
    }

    ctx.save();
    ctx.translate(x + chargeShake, y - bob);
    ctx.rotate(tilt + strideTilt);
    ctx.scale(w.squashX * flipX, w.squashY);

    let drawnW = 76 * s;
    let drawnH = targetH;

    if (sprite && sprite.width > 0 && sprite.height > 0) {
      const aspect = sprite.width / sprite.height;
      drawnH = targetH;
      drawnW = drawnH * aspect;
      ctx.drawImage(sprite, -drawnW * 0.5, -drawnH, drawnW, drawnH);

      // Brief impact flash overlay without heavy filter calls
      if (w.hitFlash > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.beginPath();
        ctx.ellipse(0, -drawnH * 0.52, drawnW * 0.34, drawnH * 0.44, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Minimal instant fallback silhouette for first ~40ms while JPEG pre-bakes
      ctx.fillStyle = isP1 ? '#EA580C' : '#0284C7';
      ctx.beginPath();
      ctx.roundRect(-20 * s, -120 * s, 40 * s, 118 * s, 12 * s);
      ctx.fill();
    }

    // 5. PHOTOREALISTIC ENVIRONMENTAL & INJURY OVERLAYS ON THE CHARACTER
    // 5a. Muddy canal/paddy wet splatter stains + glistening dripping droplets!
    if (w.muddyTimer > 0 && w.fallTimer <= 0) {
      const mudAlpha = Math.min(0.68, w.muddyTimer / 3.0);
      ctx.fillStyle = `rgba(68, 56, 36, ${mudAlpha})`;
      ctx.beginPath();
      ctx.ellipse(-drawnW * 0.1, -drawnH * 0.22, drawnW * 0.16, drawnH * 0.12, 0.2, 0, Math.PI * 2);
      ctx.ellipse(drawnW * 0.11, -drawnH * 0.14, drawnW * 0.14, drawnH * 0.09, -0.3, 0, Math.PI * 2);
      ctx.ellipse(drawnW * 0.03, -drawnH * 0.44, drawnW * 0.12, drawnH * 0.06, 0.15, 0, Math.PI * 2);
      ctx.fill();

      // Animated water droplets dripping down off wet shorts & shoes
      const dropPhase = (state.elapsed * 2.8) % 1;
      ctx.fillStyle = `rgba(186, 230, 253, ${0.75 * (1 - dropPhase)})`;
      for (let di = -1; di <= 1; di += 2) {
        ctx.beginPath();
        ctx.ellipse(di * drawnW * 0.16, -drawnH * (0.28 - dropPhase * 0.26), 2.2 * s, 4.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5b. Real photographed twigs & tropical green leaves tangled in hair & shoulder after bush crash!
    if (w.leafOnHead && w.fallTimer <= 0) {
      const twigSpr = this.sprites.twigBurst;
      if (twigSpr && twigSpr.width > 0) {
        const twSize = 48 * s;
        ctx.drawImage(twigSpr, -twSize * 0.42, -drawnH * 1.06, twSize, twSize * 0.86);
      }
    }

    // 5c. Realistic crash injury marks: bruised scrape blush + authentic woven beige OK繃 adhesive bandage!
    if (w.injuryMarks > 0 && w.fallTimer <= 0) {
      // Subtle crimson scuff bruise on calf/arm
      ctx.fillStyle = 'rgba(185, 28, 28, 0.34)';
      ctx.beginPath();
      ctx.ellipse(drawnW * 0.11, -drawnH * 0.24, 6.5 * s, 4 * s, 0.3, 0, Math.PI * 2);
      ctx.fill();

      // Authentic beige OK繃 adhesive bandage (Band-Aid) stuck cleanly on leg / head
      const drawBandAid = (bx: number, by: number, rot: number, bScale: number) => {
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(rot);
        const bw = 15 * s * bScale;
        const bh = 5.2 * s * bScale;
        ctx.fillStyle = '#E6C29F';
        ctx.beginPath();
        ctx.roundRect(-bw * 0.5, -bh * 0.5, bw, bh, 2 * s);
        ctx.fill();
        ctx.strokeStyle = 'rgba(120, 82, 52, 0.45)';
        ctx.lineWidth = Math.max(0.6, 0.9 * s);
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(-bw * 0.16, -bh * 0.36, bw * 0.32, bh * 0.72);
        ctx.restore();
      };

      drawBandAid(drawnW * 0.11, -drawnH * 0.24, -0.25, 1.0);
      if (w.injuryMarks >= 2) {
        drawBandAid(-drawnW * 0.08, -drawnH * 0.89, 0.35, 0.9);
      }
      if (w.injuryMarks >= 3) {
        drawBandAid(-drawnW * 0.22, -drawnH * 0.52, -0.5, 0.88);
      }
    }

    ctx.restore();
    ctx.globalAlpha = 1;

    // 6. Crisp identity badge & status cue above head
    if (w.fallTimer <= 0) {
      const topAnchor = y - bob - drawnH * w.squashY;
      if (isLaughing) {
        const haY = topAnchor - 10 - Math.abs(Math.sin(state.elapsed * 18)) * 6;
        ctx.font = '900 15px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 3.5;
        ctx.strokeText('哈哈！', x + flipX * 26 * s, haY);
        ctx.fillStyle = '#FDE047';
        ctx.fillText('哈哈！', x + flipX * 26 * s, haY);
      } else if (w.distractedTimer > 0) {
        ctx.font = '900 18px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 3.5;
        ctx.strokeText('？！', x + 26 * s, topAnchor - 6);
        ctx.fillStyle = '#FACC15';
        ctx.fillText('？！', x + 26 * s, topAnchor - 6);
      }

      const tag = state.mode === 'SOLO' ? (isP1 ? '你' : '損友') : (isLocal ? `${w.name} (你)` : w.name);
      ctx.font = '700 12px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.lineWidth = 3;
      ctx.strokeText(tag, x, topAnchor - 7);
      ctx.fillStyle = isP1 ? '#FDE047' : '#7DD3FC';
      ctx.fillText(tag, x, topAnchor - 7);
    }
  }

  private updateAndDrawVfxBursts(dt: number): void {
    const ctx = this.ctx;
    for (let i = 0; i < VFX_BURST_CAP; i++) {
      const b = this.vfxBursts[i];
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        continue;
      }
      const progress = 1 - b.life / b.maxLife;
      b.vy += (b.kind === 'splash' ? 240 : 190) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += b.vrot * dt;

      const spr = b.kind === 'splash' ? this.sprites.mudSplash : this.sprites.twigBurst;
      if (!spr || spr.width <= 0) continue;

      const grow = 0.55 + Math.sin(Math.min(1, progress * 1.45) * Math.PI * 0.5) * 0.65;
      const alpha = progress < 0.65 ? 1 : Math.max(0, (1 - progress) / 0.35);
      const drawW = b.baseSize * grow;
      const drawH = drawW * (spr.height / spr.width);

      ctx.save();
      ctx.translate(Math.round(b.x), Math.round(b.y));
      ctx.rotate(b.rot);
      ctx.scale(b.flipX, 1);
      ctx.globalAlpha = alpha;
      ctx.drawImage(spr, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  private measureBubble(w: WalkerState): { bx: number; by: number; bw: number; bh: number; tailX: number } {
    const ctx = this.ctx;
    const pt = this.project(w.x, PLAYER_BASE_Z + w.zOffset);
    ctx.font = '700 12.5px "Noto Sans TC", sans-serif';
    const tw = Math.min(182, ctx.measureText(w.speechText).width);
    const bw = Math.round(tw + 18);
    const bh = 27;
    const bx = Math.max(8, Math.min(this.width - bw - 8, Math.round(pt.sx - bw * 0.5)));
    const by = Math.max(58, Math.round(pt.sy - 210 * pt.scale * this.metrics.charScale - bh));
    const tailX = Math.max(bx + 12, Math.min(bx + bw - 12, Math.round(pt.sx)));
    return { bx, by, bw, bh, tailX };
  }

  private drawSpeechBubbles(p1: WalkerState, p2: WalkerState): void {
    const has1 = p1.speechTimer > 0 && Boolean(p1.speechText);
    const has2 = p2.speechTimer > 0 && Boolean(p2.speechText);
    if (!has1 && !has2) return;

    const b1 = has1 ? this.measureBubble(p1) : null;
    const b2 = has2 ? this.measureBubble(p2) : null;

    if (b1 && b2) {
      const horizOverlap = b1.bx < b2.bx + b2.bw + 6 && b2.bx < b1.bx + b1.bw + 6;
      const vertOverlap = Math.abs(b1.by - b2.by) < b1.bh + 10;
      if (horizOverlap && vertOverlap) {
        if (b1.by <= b2.by) {
          b1.by = Math.max(54, b2.by - b1.bh - 10);
        } else {
          b2.by = Math.max(54, b1.by - b2.bh - 10);
        }
      }
    }

    if (b1) this.paintBubble(p1.speechText, b1, '#FEF9C3');
    if (b2) this.paintBubble(p2.speechText, b2, '#FFFFFF');
  }

  private paintBubble(
    text: string,
    box: { bx: number; by: number; bw: number; bh: number; tailX: number },
    fill: string
  ): void {
    const ctx = this.ctx;
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(box.bx, box.by, box.bw, box.bh, 8);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(box.tailX - 5, box.by + box.bh);
    ctx.lineTo(box.tailX + 5, box.by + box.bh);
    ctx.lineTo(box.tailX, box.by + box.bh + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 12.5px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, box.bx + box.bw * 0.5, box.by + box.bh * 0.5);
  }

  private drawDecoy(decoy: NonNullable<SimState['decoy']>, elapsed: number): void {
    const ctx = this.ctx;
    const progress = 1 - decoy.timer / decoy.duration;
    const x =
      decoy.side > 0
        ? this.width * (0.64 + Math.sin(progress * Math.PI) * 0.16)
        : this.width * (0.36 - Math.sin(progress * Math.PI) * 0.16);
    const y = this.height * 0.24 + Math.sin(elapsed * 14) * 6;

    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));

    ctx.fillStyle = '#FACC15';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-72, -32, 144, 58, 12);
    ctx.fill();
    ctx.stroke();

    if (decoy.kind === 'ufo') {
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(0, -14, 12, Math.PI, 0);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#94A3B8';
      ctx.beginPath();
      ctx.ellipse(0, -10, 26, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (decoy.kind === 'money') {
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-20, -24, 40, 20);
      ctx.strokeRect(-20, -24, 40, 20);
      ctx.fillStyle = '#FEF08A';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('$100', 0, -10);
    } else {
      ctx.fillStyle = '#EF4444';
      ctx.font = '900 18px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('!!', 0, -10);
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = '900 13px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(decoy.text, 0, 14);
    ctx.restore();
  }

  private drawGestureHint(g: GestureCue): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = g.charging ? 'rgba(250, 204, 21, 0.88)' : 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(g.currX, g.currY, g.charging ? 26 : 16, 0, Math.PI * 2);
    ctx.stroke();

    if (g.charging) {
      const dx = g.currX - g.startX;
      const dy = g.currY - g.startY;
      if (Math.hypot(dx, dy) > 10) {
        ctx.beginPath();
        ctx.moveTo(g.startX, g.startY);
        ctx.lineTo(g.currX, g.currY);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private updateAndDrawParticles(dt: number): void {
    const ctx = this.ctx;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy += (p.item === 'dust' ? 65 : 500) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;

      ctx.save();
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.min(1, p.life / (p.maxLife * 0.45));

      if (p.item === 'dust') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (1.25 - (p.life / p.maxLife) * 0.45), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.item === 'drop') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 0.55, p.size * 0.9, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.item === 'boba') {
        ctx.fillStyle = '#C27834';
        ctx.fillRect(-6, -8, 12, 16);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(-5, 2, 10, 5);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-1, -14, 3, 7);
      } else if (p.item === 'slipper') {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(-5, -9, 10, 18);
        ctx.fillStyle = '#1D4ED8';
        ctx.fillRect(-5, -3, 10, 6);
      } else if (p.item === 'paper') {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(-7, -9, 14, 18);
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(-4, -5, 8, 3);
      } else if (p.item === 'easycard') {
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(-9, -6, 18, 12);
        ctx.fillStyle = '#FACC15';
        ctx.fillRect(-6, -2, 5, 4);
      } else if (p.item === 'chicken') {
        ctx.fillStyle = '#B45309';
        ctx.beginPath();
        ctx.ellipse(0, 0, 10, 7, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.item === 'frog') {
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.arc(0, 0, 8, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.item === 'leaf') {
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.ellipse(0, 0, 9, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  private updateAndDrawPopups(dt: number): void {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < POPUP_CAP; i++) {
      const p = this.popups[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.y += p.vy * dt;
      p.vy *= 0.94;
      const alpha = Math.min(1, p.life / (p.maxLife * 0.35));
      ctx.save();
      ctx.globalAlpha = alpha;
      const fontSize = Math.round(20 * p.scale * Math.max(0.85, this.metrics.charScale));
      ctx.font = `900 ${fontSize}px "Noto Sans TC", sans-serif`;
      const halfW = ctx.measureText(p.text).width * 0.5 + 10;
      const drawX = Math.max(halfW, Math.min(this.width - halfW, Math.round(p.x)));
      const drawY = Math.round(p.y);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0F172A';
      ctx.strokeText(p.text, drawX, drawY);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, drawX, drawY);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}
