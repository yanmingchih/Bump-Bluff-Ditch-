import { POLE_SPACING } from './paddyLayout';
import { mudPose, MUD_IMPACT, MUD_RELEASE } from './mudFall';
import { SCHOOLBOY_HEIGHT_3D } from './lowSunMath';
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
  item: FlyingItemKind | 'spark' | 'drop' | 'mud' | 'dust';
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

type SpriteKey =
  | 'p1Walk'
  | 'p2Walk'
  | 'p1Laugh'
  | 'p2Laugh'
  | 'p1Fall'
  | 'p2Fall'
  | 'mudSplash'
  | 'twigBurst'
  | 'obScooter'
  | 'obPole'
  | 'obTransformer'
  | 'obBench'
  | 'obTruck'
  | 'obCommuter';

interface SpriteSpec {
  url: string;
  keyMode: 'green' | 'magenta';
  maxDim: number;
}

const PARTICLE_CAP = 32;
const VFX_BURST_CAP = 8;
const POPUP_CAP = 8;
const MRT_CEILING_H = 4.55;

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
  p1Laugh: {
    url: '/src/assets/images/p1_laugh_orange_1797701608583.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  p2Laugh: {
    url: '/src/assets/images/p2_laugh_blue_1797701608475.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  p1Fall: {
    url: '/src/assets/images/p1_fall_orange_1797701609618.jpg',
    keyMode: 'green',
    maxDim: 380,
  },
  p2Fall: {
    url: '/src/assets/images/p2_fall_blue_1797701608501.jpg',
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
  obScooter: {
    url: '/src/assets/images/ob_taiwan_scooter_1797700738091.jpg',
    keyMode: 'green',
    maxDim: 280,
  },
  obPole: {
    url: '/src/assets/images/ob_taiwan_pole_1797700738088.jpg',
    keyMode: 'green',
    maxDim: 300,
  },
  obTransformer: {
    url: '/src/assets/images/ob_taiwan_transformer_1797700738953.jpg',
    keyMode: 'magenta',
    maxDim: 280,
  },
  obBench: {
    url: '/src/assets/images/ob_park_bench_1797700739082.jpg',
    keyMode: 'green',
    maxDim: 280,
  },
  obTruck: {
    url: '/src/assets/images/ob_blue_truck_1797700741080.jpg',
    keyMode: 'green',
    maxDim: 300,
  },
  obCommuter: {
    url: '/src/assets/images/ob_mrt_commuter_1797700741269.jpg',
    keyMode: 'green',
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

const REEL_W = 240;
const REEL_H = 256;
const REEL_LOOP_DIST = 140; // ~10 seconds per full calm rolling-reel cycle at walking pace

function createDripStamp(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 10;
  c.height = 16;
  const g = c.getContext('2d');
  if (!g) return c;
  const grad = g.createRadialGradient(4, 10, 1, 5, 10, 5);
  grad.addColorStop(0, 'rgba(240, 249, 255, 0.96)');
  grad.addColorStop(0.55, 'rgba(125, 211, 252, 0.85)');
  grad.addColorStop(1, 'rgba(14, 116, 144, 0.55)');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(5, 1);
  g.quadraticCurveTo(9.5, 8.5, 9, 11.5);
  g.arc(5, 11.5, 4, 0, Math.PI);
  g.quadraticCurveTo(0.5, 8.5, 5, 1);
  g.closePath();
  g.fill();
  g.fillStyle = 'rgba(255, 255, 255, 0.9)';
  g.beginPath();
  g.ellipse(3.6, 10.2, 1.1, 2.0, -0.25, 0, Math.PI * 2);
  g.fill();
  return c;
}

function createMudStamp(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const g = c.getContext('2d');
  if (!g) return c;
  g.fillStyle = '#4A3219';
  g.beginPath();
  g.arc(8, 8, 5.5, 0, Math.PI * 2);
  g.arc(4.5, 6.5, 3.2, 0, Math.PI * 2);
  g.arc(11.5, 10, 3.0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#6B4C2A';
  g.beginPath();
  g.arc(7, 6.5, 2.8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(214, 188, 154, 0.35)';
  g.beginPath();
  g.arc(6.2, 5.8, 1.3, 0, Math.PI * 2);
  g.fill();
  return c;
}

/**
 * Photorealistic, ultra-low-power pseudo-3D Canvas 2D renderer.
 * - Real DSLR Taiwan POV scenes + calm 10s rolling-reel road conveyor (zero zoom nausea!)
 * - Matching orange/blue backpack student sprites + silhouette-masked wet/mud animations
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
  private roadReel: HTMLCanvasElement | null = null;
  private fxCanvas: HTMLCanvasElement | null = null;
  private dripStamp: HTMLCanvasElement;
  private mudStamp: HTMLCanvasElement;
  private dripEmitAcc = 0;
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
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.dripStamp = createDripStamp();
    this.mudStamp = createMudStamp();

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

        // Pre-bake seamless mirrored road texture reel (240x256) directly from the real photographed road!
        if (!this.roadReel) {
          this.roadReel = document.createElement('canvas');
          this.roadReel.width = REEL_W;
          this.roadReel.height = REEL_H;
        }
        const rctx = this.roadReel.getContext('2d');
        if (rctx) {
          rctx.clearRect(0, 0, REEL_W, REEL_H);
          const rw = SCENES[sceneId].roadHalfWidth;
          const halfH = REEL_H / 2;
          const sampleRows = 32;
          const rowH = halfH / sampleRows;
          for (let i = 0; i < sampleRows; i++) {
            const t = i / sampleRows;
            const syCss = horizonY + groundSpan * (0.28 + t * 0.68);
            const inv = Math.max(0.22, (syCss - horizonY) / Math.max(1, groundSpan * groundRatio));
            const halfRoadCss = Math.min(this.width * 0.44, roadHalfPx * rw * inv * 0.88);
            const sxPx = Math.max(0, (this.width * 0.5 - halfRoadCss + pad) * this.dpr);
            const swPx = Math.max(12, halfRoadCss * 2 * this.dpr);
            const syPx = Math.max(0, Math.min(bh - 4, (syCss + pad) * this.dpr));
            const shPx = Math.max(2, ((groundSpan * 0.68) / sampleRows) * this.dpr + 1);
            rctx.drawImage(this.bgCache, sxPx, syPx, swPx, shPx, 0, i * rowH, REEL_W, rowH + 0.6);
          }
          // Mirror top half into bottom half so scrolling wraps seamlessly every 10s with ZERO seam!
          rctx.save();
          rctx.translate(0, REEL_H);
          rctx.scale(1, -1);
          rctx.drawImage(this.roadReel, 0, 0, REEL_W, halfH, 0, 0, REEL_W, halfH);
          rctx.restore();

          // Softly feather left & right edges so the rolling reel melts invisibly into the real curbs!
          rctx.globalCompositeOperation = 'destination-in';
          const edgeMask = rctx.createLinearGradient(0, 0, REEL_W, 0);
          edgeMask.addColorStop(0, 'rgba(0,0,0,0)');
          edgeMask.addColorStop(0.14, 'rgba(0,0,0,1)');
          edgeMask.addColorStop(0.86, 'rgba(0,0,0,1)');
          edgeMask.addColorStop(1, 'rgba(0,0,0,0)');
          rctx.fillStyle = edgeMask;
          rctx.fillRect(0, 0, REEL_W, REEL_H);
          rctx.globalCompositeOperation = 'source-over';
        }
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

  /** Exposes exact perspective metrics for 1:1 alignment with the 3D Three.js paddy backdrop. */
  getCameraMetrics(sceneId?: SceneId): {
    width: number;
    height: number;
    horizonY: number;
    groundSpan: number;
    roadHalfPx: number;
    groundRatio: number;
  } {
    if (sceneId && this.activeScene !== sceneId) {
      this.activeScene = sceneId;
      this.recomputeMetrics(sceneId);
    }
    return {
      width: this.width,
      height: this.height,
      horizonY: this.metrics.horizonY,
      groundSpan: this.metrics.groundSpan,
      roadHalfPx: this.metrics.roadHalfPx,
      groundRatio: this.metrics.groundRatio,
    };
  }

  private lastShakeX = 0;
  private lastShakeY = 0;

  getLastShake(): { x: number; y: number } {
    return { x: this.lastShakeX, y: this.lastShakeY };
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
      } else if (ev.type === 'mud_impact') {
        this.shakeTrauma = 0.98;
      } else if (ev.type === 'fell_trap') {
        if (ev.trap === 'paddy') {
          if (ev.points) {
            const pt = this.project(ev.x, ev.z);
            this.spawnPopup(pt.sx, pt.sy - 100, '+' + ev.points, '#4ADE80', 1.2);
          }
          if (ev.victim === localSlot) this.damageVignette = 0.25;
          continue;
        }
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.8);
        if (ev.victim === localSlot) {
          this.damageVignette = 0.36;
        }
        if (ev.trap === 'ditch') {
          // High-speed photorealistic muddy water splash exploding out of the ditch / flooded rice field!
          this.spawnVfxBurst('splash', pt.sx, pt.sy - 26 * pt.scale, ev.side * -18, -68, 178 * pt.scale, 0.84, ev.side);
          this.spawnVfxBurst('splash', pt.sx + ev.side * 14, pt.sy - 14 * pt.scale, ev.side * 22, -46, 132 * pt.scale, 0.68, ev.side === 1 ? -1 : 1);
          for (let i = 0; i < 6; i++) {
            this.spawnParticle(
              pt.sx,
              pt.sy - 24 * pt.scale,
              (Math.random() - 0.5) * 230,
              -140 - Math.random() * 140,
              'rgba(30, 88, 86, 0.85)',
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
    gesture?: GestureCue,
    transparentBackdrop = false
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
    this.lastShakeX = shakeX;
    this.lastShakeY = shakeY;

    if (transparentBackdrop) {
      ctx.clearRect(0, 0, this.width, this.height);
    }

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) ctx.translate(shakeX, shakeY);

    if (!transparentBackdrop) {
      // 1. Photorealistic Taiwan POV photograph backdrop (freezes bob smoothly during slapstick pause)
      this.drawPhotoBackdrop(state, scene);

      // 2. Subtle translucent ground motion reflections & ~3-body-length walking zone cue
      this.drawGroundMotionOverlay(state, scene);
    }

    // 3. Back-to-front Painter's Algorithm sorting for 2D obstacles (skipped in unified 3D mode) + students
    const p1z = PLAYER_BASE_Z + state.p1.zOffset;
    const p2z = PLAYER_BASE_Z + state.p2.zOffset;

    this.drawables.length = 0;
    if (!transparentBackdrop) {
      for (let i = 0; i < state.obstacles.length; i++) {
        const ob = state.obstacles[i];
        if (ob.z >= 3 && ob.z <= SPAWN_Z + 6) {
          this.drawables.push({ z: ob.z, kind: 'ob', ob });
        }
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
        this.drawWalker(
          state.p1,
          state.p2,
          state,
          localSlot === 'p1',
          Boolean(gesture?.active && localSlot === 'p1'),
          transparentBackdrop
        );
      } else {
        this.drawWalker(
          state.p2,
          state.p1,
          state,
          localSlot === 'p2',
          Boolean(gesture?.active && localSlot === 'p2'),
          transparentBackdrop
        );
      }
    }

    // 4. Photorealistic water/mud splash & broken-twig/leaf VFX bursts
    this.updateAndDrawVfxBursts(dt);

    // 5. Staggered non-overlapping comic speech bubbles
    this.drawSpeechBubbles(state.p1, state.p2, transparentBackdrop);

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

  /**
   * Calm, zero-nausea 10-second rolling-reel road conveyor ("滾輪捲軸"):
   * - Upper sky, buildings, Taipei 101, mountains & MRT walls stay rock-steady and razor-sharp (zero zoom vertigo!)
   * - The photographed road surface beneath the characters rolls continuously toward you on a smooth ~10s loop!
   */
  private drawPhotoBackdrop(state: SimState, scene: SceneConfig): void {
    const ctx = this.ctx;

    if (!this.bgCache || this.bgCacheScene !== scene.id) {
      const img = this.photoImages[scene.id];
      if (this.photoReady[scene.id] && img && img.naturalWidth > 0) {
        this.recomputeMetrics(scene.id);
      }
    }

    if (this.bgCache && this.bgCacheScene === scene.id) {
      const pad = 16;
      // 1. Crisp, steady photorealistic backdrop (zero dizzying camera zoom or wobble)
      ctx.drawImage(this.bgCache, -pad, -pad, this.width + pad * 2, this.height + pad * 2);

      // 2. Smooth 10-second rolling-reel conveyor ("滾輪捲軸") clipped cleanly inside the smooth diagonal road trapezoid!
      if (this.roadReel) {
        const { horizonY, groundSpan, roadHalfPx, groundRatio } = this.metrics;
        const rw = scene.roadHalfWidth;
        const topY = horizonY + Math.max(14, groundSpan * 0.09);
        const topInv = (topY - horizonY) / Math.max(1, groundSpan * groundRatio);
        const botInv = (this.height - horizonY) / Math.max(1, groundSpan * groundRatio);
        const topHalf = Math.min(this.width * 0.45, roadHalfPx * rw * topInv * 0.96);
        const botHalf = Math.min(this.width * 0.52, roadHalfPx * rw * botInv * 0.96);
        const cx = this.width * 0.5;

        const scrollPhase = (((state.distance / REEL_LOOP_DIST) % 1) + 1) % 1;
        const tileH = Math.max(160, groundSpan * 0.82);
        const offsetY = scrollPhase * tileH;
        const drawX = cx - botHalf;
        const drawW = botHalf * 2;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx - topHalf, topY);
        ctx.lineTo(cx + topHalf, topY);
        ctx.lineTo(cx + botHalf, this.height);
        ctx.lineTo(cx - botHalf, this.height);
        ctx.closePath();
        ctx.clip();

        ctx.globalAlpha = 0.42;
        for (let y = topY - tileH + offsetY; y < this.height; y += tileH) {
          ctx.drawImage(this.roadReel, drawX, y, drawW, tileH + 1);
        }
        ctx.globalAlpha = 1;
        ctx.restore();
      }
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

  /**
   * True 3D perspective-projected ground markings & passing roadside landmarks synced 1:1 to state.distance,
   * creating an unmistakable real-time "walking down a real street" depth sensation.
   */
  private drawGroundMotionOverlay(state: SimState, scene: SceneConfig): void {
    const ctx = this.ctx;
    const rw = scene.roadHalfWidth;
    const step = scene.id === 'mrt' ? 7.5 : 10.5;
    const phase = state.distance % step;
    const cs = this.metrics.charScale;

    ctx.save();

    // 1. Perspective-scrolling road seams, lane dashes, and passing roadside scenery (back-to-front!)
    for (let i = 10; i >= 1; i--) {
      const z = i * step - phase + 3.2;
      if (z < 3.4 || z > 105) continue;

      const pL = this.project(-rw * 0.94, z);
      const pR = this.project(rw * 0.94, z);
      const s = pL.scale;
      const distFade = z > 72 ? Math.max(0, (105 - z) / 33) : 1;
      const alpha = Math.max(0.03, Math.min(0.26, s * 0.2)) * distFade;

      // Cross-road pavement joint / MRT terrazzo tile line
      ctx.strokeStyle =
        scene.id === 'mrt'
          ? `rgba(255, 255, 255, ${alpha * 1.2})`
          : `rgba(15, 23, 42, ${alpha * 0.85})`;
      ctx.lineWidth = Math.max(0.8, s * 1.6);
      ctx.beginPath();
      ctx.moveTo(pL.sx, pL.sy);
      ctx.lineTo(pR.sx, pR.sy);
      ctx.stroke();

      // Scene-specific realistic forward-rushing depth markers!
      if (scene.id === 'street') {
        // Taiwanese roadside red no-parking curb dashes hugging the outer sidewalk edges
        const zNext = Math.max(3.1, z - step * 0.44);
        const cL1 = this.project(-(rw + 0.12), z);
        const cL2 = this.project(-(rw + 0.12), zNext);
        const cR1 = this.project(rw + 0.12, z);
        const cR2 = this.project(rw + 0.12, zNext);
        ctx.strokeStyle = `rgba(220, 38, 38, ${alpha * 1.15})`;
        ctx.lineWidth = Math.max(1.4, s * 3.2);
        ctx.beginPath();
        ctx.moveTo(cL1.sx, cL1.sy);
        ctx.lineTo(cL2.sx, cL2.sy);
        ctx.moveTo(cR1.sx, cR1.sy);
        ctx.lineTo(cR2.sx, cR2.sy);
        ctx.stroke();

        // Warm golden shopfront light pools + subtle overhead awning shadow bands gliding down the lane
        if (i % 2 === 0 && z < 56) {
          ctx.fillStyle = `rgba(251, 191, 36, ${alpha * 0.48})`;
          ctx.beginPath();
          ctx.ellipse(pL.sx - 18 * s, pL.sy, 28 * s, 6.5 * s, 0, 0, Math.PI * 2);
          ctx.ellipse(pR.sx + 18 * s, pR.sy, 28 * s, 6.5 * s, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (scene.id === 'ditch') {
        // Authentic red-and-white Taiwanese canal edge reflective bollards along outer concrete ledges
        if (i % 2 === 0 && z < 78) {
          const bL = this.project(-(rw + 0.34), z);
          const bR = this.project(rw + 0.34, z);
          const bw = Math.max(2.2, 6.2 * s * cs);
          const bh = Math.max(8, 42 * s * cs);
          for (const pt of [bL, bR]) {
            ctx.fillStyle = `rgba(241, 245, 249, ${0.86 * distFade})`;
            ctx.fillRect(pt.sx - bw * 0.5, pt.sy - bh, bw, bh);
            ctx.fillStyle = `rgba(220, 38, 38, ${0.9 * distFade})`;
            ctx.fillRect(pt.sx - bw * 0.5, pt.sy - bh * 0.88, bw, bh * 0.22);
            ctx.fillRect(pt.sx - bw * 0.5, pt.sy - bh * 0.48, bw, bh * 0.18);
          }
        }
        // Shimmering ditch water flow streaks rushing past outside the curbs
        if (z < 64) {
          const glL = this.project(-(rw + 0.42), z);
          const glR = this.project(rw + 0.42, z);
          const glW = Math.max(10, 38 * s);
          ctx.fillStyle = `rgba(186, 230, 253, ${alpha * 1.45})`;
          ctx.fillRect(glL.sx - glW, glL.sy, glW, Math.max(1.2, 2.4 * s));
          ctx.fillRect(glR.sx, glR.sy, glW, Math.max(1.2, 2.4 * s));
        }
      } else if (scene.id === 'bush') {
        // Subtle dappled tree-canopy shadow bands & sunlit flecks gliding across the park stone walkway
        if (i % 2 === 0 && z < 64) {
          ctx.fillStyle = `rgba(20, 40, 22, ${alpha * 0.42})`;
          ctx.beginPath();
          ctx.ellipse(pL.sx + (pR.sx - pL.sx) * 0.28, pL.sy, 38 * s, 6 * s, 0, 0, Math.PI * 2);
          ctx.ellipse(pL.sx + (pR.sx - pL.sx) * 0.74, pL.sy + 3 * s, 32 * s, 5.5 * s, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (scene.id === 'paddy') {
        // Full-scene paddy fields, water glints, bunds & roadside landmarks are already drawn in drawPaddyWalkingScene!
      } else if (scene.id === 'mrt') {
        // Overhead Taipei MRT recessed white LED ceiling light bars rushing past above your head!
        if (i % 2 === 0 && z < 84) {
          const cL = this.project(-0.52, z, MRT_CEILING_H);
          const cR = this.project(0.52, z, MRT_CEILING_H);
          if (cL.sy > -20) {
            ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.7, s * 0.72) * distFade})`;
            ctx.lineWidth = Math.max(1.5, 4.5 * s);
            ctx.beginPath();
            ctx.moveTo(cL.sx, cL.sy);
            ctx.lineTo(cR.sx, cR.sy);
            ctx.stroke();
          }
        }
        // Glossy floor ceiling-light reflection pools & yellow tactile tile movement
        const zNext = Math.max(3.1, z - step * 0.55);
        const rL1 = this.project(-rw * 0.62, z);
        const rL2 = this.project(-rw * 0.62, zNext);
        const rR1 = this.project(rw * 0.62, z);
        const rR2 = this.project(rw * 0.62, zNext);
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 1.15})`;
        ctx.lineWidth = Math.max(2, 9 * s * cs);
        ctx.beginPath();
        ctx.moveTo(rL1.sx, rL1.sy);
        ctx.lineTo(rL2.sx, rL2.sy);
        ctx.moveTo(rR1.sx, rR1.sy);
        ctx.lineTo(rR2.sx, rR2.sy);
        ctx.stroke();
      }
    }

    // 2. Subtle ~3-body-length bounded walking zone guide lines on road
    const frontL = this.project(-rw * 0.84, PLAYER_BASE_Z + Z_LIMIT);
    const frontR = this.project(rw * 0.84, PLAYER_BASE_Z + Z_LIMIT);
    const backL = this.project(-rw * 0.84, PLAYER_BASE_Z - Z_LIMIT);
    const backR = this.project(rw * 0.84, PLAYER_BASE_Z - Z_LIMIT);

    ctx.strokeStyle = scene.isIndoor ? 'rgba(37, 99, 235, 0.22)' : 'rgba(255, 255, 255, 0.18)';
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

  /** Helper to render a pre-baked photorealistic chroma-key obstacle sprite anchored cleanly at ground (x, y). */
  private drawObstacleSprite(
    spr: HTMLCanvasElement,
    x: number,
    y: number,
    targetH: number,
    flipX: 1 | -1 = 1,
    anchorX = 0.5
  ): void {
    const ctx = this.ctx;
    const aspect = spr.width / Math.max(1, spr.height);
    const drawH = targetH;
    const drawW = drawH * aspect;
    ctx.save();
    ctx.translate(x, y);
    if (flipX < 0) ctx.scale(-1, 1);
    ctx.drawImage(spr, -drawW * anchorX, -drawH, drawW, drawH);
    ctx.restore();
  }

  private drawObstacle(ob: ObstacleEntity, elapsed: number, scene: SceneConfig): void {
    const ctx = this.ctx;
    const pt = this.project(ob.x, ob.z, 0);
    const s = pt.scale * this.metrics.charScale;
    const x = Math.round(pt.sx);
    const y = Math.round(pt.sy);

    const fadeAlpha = ob.z > 106 ? Math.max(0, Math.min(1, (SPAWN_Z + 2 - ob.z) / 38)) : 1;
    if (fadeAlpha <= 0.02) return;

    const photo = SCENE_PHOTOS[scene.id];

    ctx.save();
    if (fadeAlpha < 0.99) ctx.globalAlpha = fadeAlpha;

    // Realistic double-layer ground contact shadow
    const sw = Math.max(8, ob.halfWidth * 245 * s);
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha * 0.55})`;
    ctx.beginPath();
    ctx.ellipse(x + 4 * s, y + 1, sw * 0.68, Math.max(3, 10 * s), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y, sw * 0.44, Math.max(2, 6 * s), 0, 0, Math.PI * 2);
    ctx.fill();

    switch (ob.kind) {
      case 'pole': {
        if (ob.poleSlot !== undefined) {
          // Canvas fallback for devices without WebGL.
          const next = this.project(ob.x, ob.z + POLE_SPACING);
          ctx.strokeStyle = '#343538';
          ctx.lineWidth = Math.max(0.6, s);
          for (const offset of [-9, 9]) {
            const a = y - 264*s;
            const b = next.sy - 264*next.scale*this.metrics.charScale;
            ctx.beginPath();
            ctx.moveTo(x + offset*s, a);
            ctx.quadraticCurveTo((x + next.sx)/2, (a+b)/2 + 24*s, next.sx + offset*next.scale*this.metrics.charScale, b);
            ctx.stroke();
          }
        }
        const spr = this.sprites.obPole;
        if (spr && spr.width > 0) {
          // Flip so overhead cables extend outward toward sidewalk edge; anchor base shaft cleanly at x
          this.drawObstacleSprite(spr, x, y + 2 * s, Math.max(38, 310 * s), ob.side > 0 ? 1 : -1, 0.45);
        } else {
          const pw = Math.max(5, 24 * s);
          const ph = Math.max(28, 250 * s);
          ctx.fillStyle = '#7B848E';
          ctx.fillRect(x - pw * 0.5, y - ph, pw, ph);
        }
        break;
      }
      case 'transformer': {
        const spr = this.sprites.obTransformer;
        if (spr && spr.width > 0) {
          this.drawObstacleSprite(spr, x, y + 3 * s, Math.max(22, 134 * s), ob.side > 0 ? 1 : -1, 0.5);
        } else {
          const bw = Math.max(12, 74 * s);
          const bh = Math.max(14, 84 * s);
          ctx.fillStyle = '#166534';
          ctx.fillRect(x - bw * 0.5, y - bh, bw, bh);
        }
        break;
      }
      case 'scooter': {
        const spr = this.sprites.obScooter;
        if (spr && spr.width > 0) {
          this.drawObstacleSprite(spr, x, y + 3 * s, Math.max(22, 126 * s), ob.side > 0 ? 1 : -1, 0.5);
        } else {
          const bw = Math.max(12, 62 * s);
          const bh = Math.max(15, 76 * s);
          ctx.fillStyle = '#991B1B';
          ctx.fillRect(x - bw * 0.4, y - bh, bw * 0.8, bh);
        }
        break;
      }
      case 'bench': {
        const spr = this.sprites.obBench;
        if (spr && spr.width > 0) {
          this.drawObstacleSprite(spr, x, y + 2 * s, Math.max(18, 92 * s), 1, 0.5);
        } else {
          const bw = Math.max(14, 76 * s);
          const bh = Math.max(12, 50 * s);
          ctx.fillStyle = '#78350F';
          ctx.fillRect(x - bw * 0.5, y - bh, bw, bh);
        }
        break;
      }
      case 'cart': {
        const spr = this.sprites.obTruck;
        if (spr && spr.width > 0) {
          this.drawObstacleSprite(spr, x, y + 3 * s, Math.max(26, 152 * s), 1, 0.5);
        } else {
          const bw = Math.max(16, 86 * s);
          const bh = Math.max(16, 76 * s);
          ctx.fillStyle = '#0369A1';
          ctx.fillRect(x - bw * 0.5, y - bh, bw, bh);
        }
        break;
      }
      case 'pedestrian': {
        const spr = this.sprites.obCommuter;
        const walkBob = Math.abs(Math.sin(elapsed * 6.8 + ob.id * 1.7)) * 3.5 * s;
        if (spr && spr.width > 0) {
          this.drawObstacleSprite(
            spr,
            x,
            y - walkBob + 2 * s,
            Math.max(28, 196 * s),
            ob.id % 2 === 0 ? 1 : -1,
            0.5
          );
        } else {
          const r = Math.max(6, 21 * s);
          ctx.fillStyle = '#334155';
          ctx.fillRect(x - r, y - r * 3.5, r * 2, r * 3.5);
        }
        break;
      }
      case 'pot': {
        const bw = Math.max(10, 52 * s);
        const bh = Math.max(12, 58 * s);
        const twigSpr = this.sprites.twigBurst;
        if (twigSpr && twigSpr.width > 0) {
          const fw = bw * 1.5;
          const fh = fw * (twigSpr.height / twigSpr.width);
          ctx.drawImage(twigSpr, x - fw * 0.5, y - bh * 0.44 - fh * 0.85, fw, fh);
        }
        // Cylindrical terracotta gradient shading
        const potGrad = ctx.createLinearGradient(x - bw * 0.42, y, x + bw * 0.42, y);
        potGrad.addColorStop(0, '#7C2D12');
        potGrad.addColorStop(0.32, '#C2592B');
        potGrad.addColorStop(0.7, '#9A3412');
        potGrad.addColorStop(1, '#5C1E0B');
        ctx.fillStyle = potGrad;
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.4, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.4, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.28, y);
        ctx.lineTo(x - bw * 0.28, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#8C3515';
        ctx.fillRect(x - bw * 0.45, y - bh * 0.57, bw * 0.9, bh * 0.11);
        ctx.fillStyle = 'rgba(255, 237, 213, 0.25)';
        ctx.fillRect(x - bw * 0.45, y - bh * 0.57, bw * 0.9, Math.max(1, 2 * s));
        break;
      }
      case 'tree': {
        const tw = Math.max(7, 28 * s);
        const th = Math.max(24, 174 * s);
        // Cylindrical weathered bark trunk with realistic light-to-shadow gradient
        const barkGrad = ctx.createLinearGradient(x - tw * 0.55, y, x + tw * 0.55, y);
        barkGrad.addColorStop(0, '#2B1E14');
        barkGrad.addColorStop(0.32, '#694E38');
        barkGrad.addColorStop(0.68, '#4A3423');
        barkGrad.addColorStop(1, '#23170F');
        ctx.fillStyle = barkGrad;
        ctx.beginPath();
        ctx.moveTo(x - tw * 0.62, y);
        ctx.lineTo(x - tw * 0.4, y - th * 0.68);
        ctx.lineTo(x + tw * 0.4, y - th * 0.68);
        ctx.lineTo(x + tw * 0.62, y);
        ctx.closePath();
        ctx.fill();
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
        }
        break;
      }
      case 'cone': {
        const bw = Math.max(9, 42 * s);
        const bh = Math.max(13, 60 * s);
        // Heavy black rubber octagon base
        ctx.fillStyle = '#18181B';
        ctx.beginPath();
        ctx.roundRect(x - bw * 0.54, y - bh * 0.13, bw * 1.08, bh * 0.13, 2 * s);
        ctx.fill();
        // Realistic cylindrical conical orange gradient
        const coneGrad = ctx.createLinearGradient(x - bw * 0.44, y, x + bw * 0.44, y);
        coneGrad.addColorStop(0, '#9A3412');
        coneGrad.addColorStop(0.35, '#F97316');
        coneGrad.addColorStop(0.65, '#EA580C');
        coneGrad.addColorStop(1, '#7C2D12');
        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.42, y - bh * 0.11);
        ctx.lineTo(x + bw * 0.42, y - bh * 0.11);
        ctx.lineTo(x + bw * 0.1, y - bh);
        ctx.lineTo(x - bw * 0.1, y - bh);
        ctx.closePath();
        ctx.fill();
        // Reflective silver-white safety collar with curved sheen
        const refGrad = ctx.createLinearGradient(x - bw * 0.28, y, x + bw * 0.28, y);
        refGrad.addColorStop(0, '#94A3B8');
        refGrad.addColorStop(0.38, '#FFFFFF');
        refGrad.addColorStop(0.75, '#CBD5E1');
        refGrad.addColorStop(1, '#64748B');
        ctx.fillStyle = refGrad;
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.27, y - bh * 0.42);
        ctx.lineTo(x + bw * 0.27, y - bh * 0.42);
        ctx.lineTo(x + bw * 0.2, y - bh * 0.64);
        ctx.lineTo(x - bw * 0.2, y - bh * 0.64);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'pillar': {
        const topPt = this.project(ob.x, ob.z, MRT_CEILING_H);
        const pw = Math.max(14, 72 * s);
        const topY = Math.round(topPt.sy);
        const ph = Math.max(28, y - topY);

        // Subtle glossy terrazzo floor reflection beneath the MRT steel column
        const refH = Math.min(48 * s, ph * 0.22);
        const floorRef = ctx.createLinearGradient(x, y, x, y + refH);
        floorRef.addColorStop(0, 'rgba(71, 85, 105, 0.24)');
        floorRef.addColorStop(1, 'rgba(71, 85, 105, 0)');
        ctx.fillStyle = floorRef;
        ctx.fillRect(x - pw * 0.48, y, pw * 0.96, refH);

        // Brushed stainless-steel Taipei MRT cylindrical column gradient reaching the station ceiling
        const metalGrad = ctx.createLinearGradient(x - pw * 0.5, topY, x + pw * 0.5, topY);
        metalGrad.addColorStop(0, '#64748B');
        metalGrad.addColorStop(0.24, '#E2E8F0');
        metalGrad.addColorStop(0.45, '#F8FAFC');
        metalGrad.addColorStop(0.72, '#94A3B8');
        metalGrad.addColorStop(1, '#475569');
        ctx.fillStyle = metalGrad;
        ctx.fillRect(x - pw * 0.5, topY, pw, ph);

        // Recessed ceiling & dark granite baseboard steel collars
        const collarH = Math.max(4, 14 * s);
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - pw * 0.54, topY, pw * 1.08, collarH);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - pw * 0.53, y - collarH * 1.1, pw * 1.06, collarH * 1.1);

        // Iconic Taipei MRT Bannan Blue + Songshan Green line band with specular gleam
        const bandY = Math.round(topY + ph * 0.5);
        const bandH = Math.max(5, ph * 0.085);
        const blueGrad = ctx.createLinearGradient(x - pw * 0.5, bandY, x + pw * 0.5, bandY);
        blueGrad.addColorStop(0, '#1E3A8A');
        blueGrad.addColorStop(0.35, '#2563EB');
        blueGrad.addColorStop(0.7, '#1D4ED8');
        blueGrad.addColorStop(1, '#172554');
        ctx.fillStyle = blueGrad;
        ctx.fillRect(x - pw * 0.5, bandY, pw, bandH);
        ctx.fillStyle = '#15803D';
        ctx.fillRect(x - pw * 0.5, bandY + bandH, pw, Math.max(2, bandH * 0.22));
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillRect(x - pw * 0.22, bandY + bandH * 0.36, pw * 0.44, Math.max(2, bandH * 0.22));
        break;
      }
      case 'stanchion': {
        const bw = Math.max(12, 66 * s);
        const bh = Math.max(14, 68 * s);
        const postW = Math.max(3, 6.5 * s);
        // Brushed chrome stanchion posts + heavy weighted bases
        for (const px of [x - bw * 0.44, x + bw * 0.44 - postW]) {
          const pGrad = ctx.createLinearGradient(px, y, px + postW, y);
          pGrad.addColorStop(0, '#475569');
          pGrad.addColorStop(0.4, '#F1F5F9');
          pGrad.addColorStop(1, '#334155');
          ctx.fillStyle = pGrad;
          ctx.fillRect(px, y - bh, postW, bh);
          ctx.fillStyle = '#1E293B';
          ctx.beginPath();
          ctx.ellipse(px + postW * 0.5, y - 2 * s, bw * 0.14, Math.max(2.5, 4.5 * s), 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // Woven navy blue retractable queue belt with subtle drape
        ctx.strokeStyle = '#1D4ED8';
        ctx.lineWidth = Math.max(3, 7.5 * s);
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.42, y - bh * 0.86);
        ctx.quadraticCurveTo(x, y - bh * 0.8, x + bw * 0.42, y - bh * 0.86);
        ctx.stroke();
        // Realistic yellow A-frame wet-floor caution sign
        const signGrad = ctx.createLinearGradient(x - bw * 0.2, y, x + bw * 0.2, y);
        signGrad.addColorStop(0, '#CA8A04');
        signGrad.addColorStop(0.45, '#FACC15');
        signGrad.addColorStop(1, '#A16207');
        ctx.fillStyle = signGrad;
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.2, y);
        ctx.lineTo(x + bw * 0.2, y);
        ctx.lineTo(x + bw * 0.11, y - bh * 0.64);
        ctx.lineTo(x - bw * 0.11, y - bh * 0.64);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - bw * 0.05, y - bh * 0.44, bw * 0.1, bh * 0.14);
        break;
      }
    }

    ctx.restore();
  }

  /**
   * Silhouette-masked wet & muddy composite on a single reusable tiny offscreen canvas (zero GC allocations!).
   * Uses `source-atop` so soaked cloth darkening, animated dripping water streaks, and layered rice-paddy mud
   * conform 100% cleanly inside the student's real photographed outline.
   */
  private composeWetMudSprite(
    baseSprite: HTMLCanvasElement,
    w: WalkerState,
    elapsed: number
  ): HTMLCanvasElement {
    const fw = Math.min(220, Math.max(32, baseSprite.width));
    const fh = Math.min(280, Math.max(32, Math.round((fw / Math.max(1, baseSprite.width)) * baseSprite.height)));
    if (!this.fxCanvas) this.fxCanvas = document.createElement('canvas');
    if (this.fxCanvas.width !== fw || this.fxCanvas.height !== fh) {
      this.fxCanvas.width = fw;
      this.fxCanvas.height = fh;
    }
    const fctx = this.fxCanvas.getContext('2d');
    if (!fctx) return baseSprite;

    fctx.globalCompositeOperation = 'source-over';
    fctx.clearRect(0, 0, fw, fh);
    fctx.drawImage(baseSprite, 0, 0, fw, fh);

    // Everything painted now clips strictly inside the student's real photographed body!
    fctx.globalCompositeOperation = 'source-atop';

    // 1. SOAKED WET EFFECT (全身濕答答): soggy darkened uniform + animated sliding water rivulets
    if (w.wetTimer > 0) {
      const wetStrength = Math.min(1, w.wetTimer / 2.6);
      const soakGrad = fctx.createLinearGradient(0, 0, 0, fh);
      soakGrad.addColorStop(0, `rgba(12, 34, 62, ${0.38 * wetStrength})`);
      soakGrad.addColorStop(0.45, `rgba(18, 52, 86, ${0.34 * wetStrength})`);
      soakGrad.addColorStop(1, `rgba(15, 38, 66, ${0.46 * wetStrength})`);
      fctx.fillStyle = soakGrad;
      fctx.fillRect(0, 0, fw, fh);

      // Animated glistening vertical water rivulets sliding down hair, backpack, shirt & calves
      fctx.strokeStyle = `rgba(224, 242, 254, ${0.52 * wetStrength})`;
      fctx.lineWidth = Math.max(1.5, fw * 0.018);
      fctx.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const rx = fw * (0.22 + i * 0.115);
        const phase = (elapsed * (1.25 + (i % 3) * 0.35) + i * 0.31) % 1;
        const ry = fh * (0.08 + phase * 0.82);
        const len = fh * (0.09 + (i % 2) * 0.05);
        fctx.beginPath();
        fctx.moveTo(rx, ry);
        fctx.lineTo(rx, ry + len);
        fctx.stroke();
      }

      // Wet glossy specular sheen highlights across shoulders & backpack
      fctx.fillStyle = `rgba(186, 230, 253, ${0.22 * wetStrength})`;
      fctx.beginPath();
      fctx.ellipse(fw * 0.48, fh * 0.36, fw * 0.24, fh * 0.09, -0.15, 0, Math.PI * 2);
      fctx.fill();
    }

    // 2. THICK RICE-PADDY MUD EFFECT (全身糊滿泥巴): layered dark silt, clay splatters & muddy shoes/legs
    if (w.muddyTimer > 0) {
      const mudStrength = Math.min(1, w.muddyTimer / 2.8);

      // Heavy bottom-up mud wading coat over sneakers, socks, calves & shorts
      const mudCoat = fctx.createLinearGradient(0, fh * 0.42, 0, fh);
      mudCoat.addColorStop(0, `rgba(92, 64, 36, 0)`);
      mudCoat.addColorStop(0.32, `rgba(92, 64, 36, ${0.58 * mudStrength})`);
      mudCoat.addColorStop(0.7, `rgba(68, 45, 24, ${0.84 * mudStrength})`);
      mudCoat.addColorStop(1, `rgba(52, 34, 18, ${0.92 * mudStrength})`);
      fctx.fillStyle = mudCoat;
      fctx.fillRect(0, fh * 0.42, fw, fh * 0.58);

      // Asymmetric organic mud smears & splatters across backpack, uniform back, sleeves & hair!
      const smears: ReadonlyArray<[number, number, number, number, number, string]> = [
        [0.36, 0.52, 0.22, 0.11, 0.25, `rgba(74, 50, 26, ${0.82 * mudStrength})`],
        [0.64, 0.44, 0.18, 0.09, -0.3, `rgba(92, 64, 34, ${0.78 * mudStrength})`],
        [0.44, 0.34, 0.16, 0.08, 0.18, `rgba(64, 42, 22, ${0.74 * mudStrength})`],
        [0.58, 0.26, 0.13, 0.07, -0.22, `rgba(82, 56, 30, ${0.7 * mudStrength})`],
        [0.34, 0.15, 0.14, 0.06, 0.12, `rgba(72, 48, 25, ${0.64 * mudStrength})`],
        [0.52, 0.66, 0.24, 0.12, -0.1, `rgba(58, 38, 19, ${0.86 * mudStrength})`],
      ];
      for (const [cx, cy, rx, ry, rot, col] of smears) {
        fctx.fillStyle = col;
        fctx.beginPath();
        fctx.ellipse(fw * cx, fh * cy, fw * rx, fh * ry, rot, 0, Math.PI * 2);
        fctx.fill();
      }

      // Chunky textured mud flecks + fresh glossy mud drips sliding slowly down the back
      fctx.fillStyle = `rgba(45, 28, 14, ${0.82 * mudStrength})`;
      for (let k = 0; k < 10; k++) {
        const fx = fw * (0.24 + ((k * 37) % 56) / 100);
        const fy = fh * (0.14 + ((k * 53) % 78) / 100);
        const fr = Math.max(1.8, fw * (0.016 + (k % 3) * 0.01));
        fctx.beginPath();
        fctx.arc(fx, fy, fr, 0, Math.PI * 2);
        fctx.fill();
      }
      // Animated slow mud ooze drips
      fctx.strokeStyle = `rgba(68, 45, 24, ${0.72 * mudStrength})`;
      fctx.lineWidth = Math.max(2, fw * 0.024);
      fctx.lineCap = 'round';
      for (let d = 0; d < 3; d++) {
        const dx = fw * (0.32 + d * 0.18);
        const dPhase = (elapsed * 0.62 + d * 0.33) % 1;
        const dy = fh * (0.28 + dPhase * 0.56);
        fctx.beginPath();
        fctx.moveTo(dx, dy);
        fctx.lineTo(dx, dy + fh * 0.075);
        fctx.stroke();
      }
    }

    fctx.globalCompositeOperation = 'source-over';
    return this.fxCanvas;
  }

  // =========================================================================
  // PHOTOREALISTIC TAIWANESE STUDENT RENDERER (1 GPU drawImage + Realistic FX)
  // =========================================================================
  private drawWalker(
    w: WalkerState,
    other: WalkerState,
    state: SimState,
    isLocal: boolean,
    isGrabbed: boolean,
    use3DWalker = false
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

    // Pick photorealistic pre-baked transparent student sprite WITH MATCHING ORANGE (P1) / BLUE (P2) BACKPACK!
    let sprite: HTMLCanvasElement | undefined = isP1 ? this.sprites.p1Walk : this.sprites.p2Walk;
    let flipX: 1 | -1 = 1;
    let targetH = 190 * s;
    let shadowScaleX = 1.0;
    let tilt = Math.max(-0.22, Math.min(0.22, w.vx * 0.065));

    if (w.fallTimer > 0) {
      sprite = (isP1 ? this.sprites.p1Fall : this.sprites.p2Fall) ?? sprite;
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
        // Phase 1: Real sprawled sitting pose rubbing bumped head (matching backpack!)
        sprite = (isP1 ? this.sprites.p1Fall : this.sprites.p2Fall) ?? sprite;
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
      // Pointing & clutching belly laughing hysterically toward the crashed friend (matching backpack!)
      sprite = (isP1 ? this.sprites.p1Laugh : this.sprites.p2Laugh) ?? sprite;
      flipX = other.x >= w.x ? 1 : -1;
      targetH = 188 * s;
      const laughBounce = Math.abs(Math.sin(state.elapsed * 20));
      y -= Math.round(laughBounce * 5.5 * s);
      tilt = flipX * (0.04 + laughBounce * 0.04);
      shadowScaleX = 1.15;
    }

    if (w.fallType === 'paddy' && w.fallTimer > 0) {
      const m = mudPose(w.fallTimer, w.fallSide);
      if (m.t >= MUD_IMPACT && m.t < MUD_RELEASE + 0.21) {
        this.drawMudImpact(x, pt.sy, this.metrics.roadHalfPx * pt.scale, w.fallSide, m.t - MUD_IMPACT);
      }
    }
    // 1. Soft realistic double-layer ground contact shadow (+ wet puddle / mud splat ring underfoot!)
    if (w.wetTimer > 0 && w.fallTimer <= 0) {
      const puddleA = Math.min(0.45, (w.wetTimer / 3.5) * 0.45);
      const rippleP = (state.elapsed * 1.9 + (isP1 ? 0 : 0.5)) % 1;
      ctx.fillStyle = `rgba(14, 116, 144, ${puddleA * 0.65})`;
      ctx.beginPath();
      ctx.ellipse(x, pt.sy + 3, (38 + rippleP * 8) * s, (12.5 + rippleP * 2.5) * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(186, 230, 253, ${puddleA * (1 - rippleP) * 1.4})`;
      ctx.lineWidth = Math.max(1.2, 2.2 * s);
      ctx.beginPath();
      ctx.ellipse(x, pt.sy + 3, (22 + rippleP * 28) * s, (7 + rippleP * 9) * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (w.muddyTimer > 0 && w.fallTimer <= 0) {
      const mudA = Math.min(0.55, (w.muddyTimer / 3.5) * 0.55);
      ctx.fillStyle = `rgba(68, 45, 24, ${mudA})`;
      ctx.beginPath();
      ctx.ellipse(x - 10 * s, pt.sy + 4, 24 * s, 8 * s, 0.15, 0, Math.PI * 2);
      ctx.ellipse(x + 14 * s, pt.sy + 5, 19 * s, 6.5 * s, -0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!use3DWalker) {
      ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha * 0.52})`;
      ctx.beginPath();
      ctx.ellipse(x, pt.sy + 2, 34 * s * shadowScaleX, 11.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha})`;
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, 24 * s * shadowScaleX, 7.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }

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
    const wetShiver = w.wetTimer > 0 && w.fallTimer <= 0 ? Math.sin(state.elapsed * 44 + (isP1 ? 0 : 2)) * 1.35 * s : 0;

    if (w.invulnTimer > 0 && Math.floor(w.invulnTimer * 16) % 2 === 0 && w.fallTimer <= 0 && !isScrambling) {
      ctx.globalAlpha = 0.62;
    }

    ctx.save();
    ctx.translate(x + chargeShake + wetShiver, y - bob);
    ctx.rotate(tilt + strideTilt);
    ctx.scale(w.squashX * flipX, w.squashY);

    let drawnW = 76 * s;
    let drawnH = use3DWalker ? SCHOOLBOY_HEIGHT_3D * this.metrics.roadHalfPx * pt.scale : targetH;

    if (!use3DWalker) {
      if (sprite && sprite.width > 0 && sprite.height > 0) {
        const renderSpr =
          w.wetTimer > 0 || w.muddyTimer > 0
            ? this.composeWetMudSprite(sprite, w, state.elapsed)
            : sprite;
        const aspect = sprite.width / sprite.height;
        drawnH = targetH;
        drawnW = drawnH * aspect;
        ctx.drawImage(renderSpr, -drawnW * 0.5, -drawnH, drawnW, drawnH);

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
    }

    // 5. PHOTOREALISTIC ENVIRONMENTAL & INJURY OVERLAYS ON THE CHARACTER
    // 5a. Continuous live falling water droplets & sloughing mud clumps (pooled, zero-GC!)
    if ((w.wetTimer > 0 || w.muddyTimer > 0) && w.fallTimer <= 0) {
      this.dripEmitAcc += 0.016;
      if (this.dripEmitAcc >= 0.085) {
        this.dripEmitAcc = 0;
        if (w.wetTimer > 0) {
          const dropOffX = (Math.random() - 0.5) * drawnW * 0.52;
          const dropOffY = -drawnH * (0.2 + Math.random() * 0.65);
          this.spawnParticle(
            x + dropOffX,
            y - bob + dropOffY,
            (Math.random() - 0.5) * 18,
            30 + Math.random() * 45,
            '#7DD3FC',
            'drop',
            Math.max(6, 9 * s),
            0.48
          );
        }
        if (w.muddyTimer > 0 && Math.random() < 0.72) {
          const mudOffX = (Math.random() - 0.5) * drawnW * 0.54;
          const mudOffY = -drawnH * (0.08 + Math.random() * 0.48);
          this.spawnParticle(
            x + mudOffX,
            y - bob + mudOffY,
            (Math.random() - 0.5) * 32 - w.vx * 14,
            -18 + Math.random() * 36,
            '#5C4024',
            'mud',
            Math.max(7, 11 * s),
            0.52
          );
        }
      }
    }

    // 5b. Real photographed twigs & tropical green leaves tangled in hair & shoulder after bush crash!
    if (!use3DWalker && w.leafOnHead && w.fallTimer <= 0) {
      const twigSpr = this.sprites.twigBurst;
      if (twigSpr && twigSpr.width > 0) {
        const twSize = 48 * s;
        ctx.drawImage(twigSpr, -twSize * 0.42, -drawnH * 1.06, twSize, twSize * 0.86);
      }
    }

    // 5c. Realistic crash injury marks: bruised scrape blush + authentic woven beige OK繃 adhesive bandage!
    if (!use3DWalker && w.injuryMarks > 0 && w.fallTimer <= 0) {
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
      const frogSpace = use3DWalker && w.muddyTimer > 5.4 ? drawnH * 0.18 : 0;
      const topAnchor = y - bob - drawnH * w.squashY - frogSpace;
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

  /** Reproject every frame so the splash stays under the kicking legs,
   * including when the viewport changes during a fall. */
  private drawMudImpact(x: number, y: number, unit: number, side: number, t: number) {
    const ctx = this.ctx;
    const fade = Math.min(1, (MUD_RELEASE - MUD_IMPACT + 0.21 - t)*5);
    ctx.save();
    ctx.translate(x, y - 0.035*unit);
    ctx.scale(-side*unit, unit);
    ctx.globalAlpha = fade;
    ctx.fillStyle = '#53331f';
    ctx.beginPath();
    ctx.ellipse(0,0,0.30,0.064,0,0,2*Math.PI);
    ctx.fill();
    for (let k = 0; k < 12; k++) {
      const angle = k * Math.PI / 6;
      const pulse = 0.5 + Math.sin(t*21 + k*3.7)*0.5;
      ctx.fillStyle = k%2 ? '#785333' : '#986742';
      ctx.beginPath();
      ctx.ellipse(Math.cos(angle)*0.20,Math.sin(angle)*0.04 - 0.034*pulse,0.067,0.028 + 0.033*pulse,angle,0,2*Math.PI);
      ctx.fill();
    }
    const splash = this.sprites.mudSplash;
    if (splash && t < 0.32) {
      const r = 0.37 + t*1.3;
      ctx.globalAlpha = Math.min(1,(0.32-t)*5);
      ctx.drawImage(splash,-r,-r*1.5,r*2,r*1.8);
    }
    for (let i=0; i<23; i++) {
      const vx = Math.sin(i*3.7)*1.48 + 0.51;
      const vy = 1.4 + (i*13 % 23)/12;
      const dy = t*(4.4*t - vy);
      if (dy > 0) continue;
      const size = 0.06 + (i*5 % 13)*0.01;
      ctx.globalAlpha = Math.min(fade, -dy*12);
      ctx.drawImage(this.mudStamp,vx*t - size/2,dy - size/2,size,size);
    }
    ctx.restore();
    if (t < 0.53) {
      ctx.save();
      ctx.translate(x - side*35, y - unit*0.62 - 50*t);
      ctx.rotate(0.15*side);
      ctx.globalAlpha = Math.min(1,(0.53-t)*6);
      ctx.font = '900 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#281b16';
      ctx.lineWidth = 5;
      ctx.strokeText('噗通！！',0,0);
      ctx.fillStyle = '#ffdc49';
      ctx.fillText('噗通！！',0,0);
      ctx.restore();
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

  private measureBubble(
    w: WalkerState,
    use3DWalker = false
  ): { bx: number; by: number; bw: number; bh: number; tailX: number } {
    const ctx = this.ctx;
    const pt = this.project(w.x, PLAYER_BASE_Z + w.zOffset);
    ctx.font = '700 12.5px "Noto Sans TC", sans-serif';
    const tw = Math.min(182, ctx.measureText(w.speechText).width);
    const bw = Math.round(tw + 18);
    const bh = 27;
    const bx = Math.max(8, Math.min(this.width - bw - 8, Math.round(pt.sx - bw * 0.5)));
    const headPx = use3DWalker
      ? (SCHOOLBOY_HEIGHT_3D * this.metrics.roadHalfPx + 22) * pt.scale
      : 210 * pt.scale * this.metrics.charScale;
    const clearance = use3DWalker && w.muddyTimer > 5.4 ? headPx * 0.2 : 0;
    const by = Math.max(58, Math.round(pt.sy - headPx - bh - clearance));
    const tailX = Math.max(bx + 12, Math.min(bx + bw - 12, Math.round(pt.sx)));
    return { bx, by, bw, bh, tailX };
  }

  private drawSpeechBubbles(p1: WalkerState, p2: WalkerState, use3DWalker = false): void {
    const has1 = p1.speechTimer > 0 && Boolean(p1.speechText);
    const has2 = p2.speechTimer > 0 && Boolean(p2.speechText);
    if (!has1 && !has2) return;

    const b1 = has1 ? this.measureBubble(p1, use3DWalker) : null;
    const b2 = has2 ? this.measureBubble(p2, use3DWalker) : null;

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
        const dw = Math.max(5, p.size * 0.85);
        const dh = dw * 1.55;
        ctx.drawImage(this.dripStamp, -dw * 0.5, -dh * 0.5, dw, dh);
      } else if (p.item === 'mud') {
        const ms = Math.max(6, p.size);
        ctx.drawImage(this.mudStamp, -ms * 0.5, -ms * 0.5, ms, ms);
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
