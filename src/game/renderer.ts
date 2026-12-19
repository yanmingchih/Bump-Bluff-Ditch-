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

interface ScenePhotoSpec {
  url: string;
  vpY: number; // vanishing point Y ratio inside the 4:3 photograph
  roadHalfRatio: number; // road half-width relative to drawn image width at bottom edge
  ambientTint: string; // subtle color grading to marry 3D sprites to photo lighting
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
}

const PARTICLE_CAP = 32;
const POPUP_CAP = 8;
const MRT_CEILING_H = 2.95;

const SCENE_PHOTOS: Record<SceneId, ScenePhotoSpec> = {
  street: {
    url: '/src/assets/images/taiwan_street_pov_1797667733761.jpg',
    vpY: 0.58,
    roadHalfRatio: 0.41,
    ambientTint: 'rgba(245, 158, 11, 0.08)',
    shadowAlpha: 0.44,
  },
  bush: {
    url: '/src/assets/images/taiwan_park_bush_pov_1797667737235.jpg',
    vpY: 0.51,
    roadHalfRatio: 0.4,
    ambientTint: 'rgba(134, 239, 172, 0.06)',
    shadowAlpha: 0.42,
  },
  paddy: {
    url: '/src/assets/images/taiwan_paddy_pov_1797667737647.jpg',
    vpY: 0.38,
    roadHalfRatio: 0.35,
    ambientTint: 'rgba(254, 240, 138, 0.06)',
    shadowAlpha: 0.38,
  },
  ditch: {
    url: '/src/assets/images/taiwan_ditch_pov_1797667738102.jpg',
    vpY: 0.34,
    roadHalfRatio: 0.34,
    ambientTint: 'rgba(203, 213, 225, 0.06)',
    shadowAlpha: 0.42,
  },
  mrt: {
    url: '/src/assets/images/taipei_mrt_pov_1797667735751.jpg',
    vpY: 0.51,
    roadHalfRatio: 0.42,
    ambientTint: 'rgba(191, 219, 254, 0.07)',
    shadowAlpha: 0.32,
  },
};

/**
 * Photorealistic, ultra-low-power pseudo-3D Canvas 2D renderer.
 * - Real DSLR Taiwan POV photographs blitted in 1 GPU drawImage call (zero vector-building overdraw!)
 * - Camera vanishing point & road curb width mathematically anchored to each photograph
 * - DPR capped at 1.5, zero shadowBlur, fixed object pools, soft realistic lighting on obstacles
 * - Expressive slapstick animations: pointing/belly-laughing buddy + sprawled/clumsy get-up scramble
 */
export class StreetRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private photoImages: Partial<Record<SceneId, HTMLImageElement>> = {};
  private photoReady: Partial<Record<SceneId, boolean>> = {};
  private metrics: PhotoMetrics = {
    drawW: 320,
    drawH: 480,
    dx: 0,
    dy: 0,
    horizonY: 180,
    groundSpan: 300,
    roadHalfPx: 140,
  };
  private activeScene: SceneId = 'street';
  private width = 1;
  private height = 1;
  private dpr = 1;

  private shakeTrauma = 0;
  private particles: Particle[] = [];
  private popups: Popup[] = [];
  private particleCursor = 0;
  private popupCursor = 0;
  private drawables: Array<{ z: number; kind: 'ob' | 'p1' | 'p2'; ob?: ObstacleEntity }> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    // Preload all 5 photorealistic Taiwan scenes asynchronously (lightweight JPEGs)
    (Object.keys(SCENE_PHOTOS) as SceneId[]).forEach((id) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.photoReady[id] = true;
        if (this.activeScene === id) {
          this.recomputeMetrics(id);
        }
      };
      img.src = SCENE_PHOTOS[id].url;
      this.photoImages[id] = img;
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
    this.recomputeMetrics(this.activeScene);
  }

  private recomputeMetrics(sceneId: SceneId): void {
    const spec = SCENE_PHOTOS[sceneId];
    const img = this.photoImages[sceneId];
    const iw = img && img.naturalWidth > 0 ? img.naturalWidth : 1200;
    const ih = img && img.naturalHeight > 0 ? img.naturalHeight : 900;

    // Cover-crop with 5% overscan margin so subtle walking bob & shake never expose borders
    const scale = Math.max(this.width / iw, this.height / ih) * 1.05;
    const drawW = iw * scale;
    const drawH = ih * scale;
    const dx = (this.width - drawW) * 0.5;

    // Anchor the photograph's natural vanishing point comfortably around 40% screen height
    const targetHorizon = this.height * 0.41;
    const desiredDy = targetHorizon - spec.vpY * drawH;
    const minDy = this.height - drawH + 8;
    const maxDy = -8;
    const dy = minDy <= maxDy ? Math.max(minDy, Math.min(maxDy, desiredDy)) : (this.height - drawH) * 0.5;

    const horizonY = dy + spec.vpY * drawH;
    const groundSpan = Math.max(120, this.height - horizonY);
    const roadHalfPx = Math.min(this.width * 0.48, drawW * spec.roadHalfRatio * 0.7);

    this.metrics = { drawW, drawH, dx, dy, horizonY, groundSpan, roadHalfPx };
  }

  /** Project ground point (wy = 0) or elevated point (wy > 0) aligned with the active photograph's vanishing point. */
  private project(wx: number, wz: number, wy = 0): { sx: number; sy: number; scale: number } {
    const { horizonY, groundSpan, roadHalfPx } = this.metrics;
    const zClamped = Math.max(2.0, wz);
    const inv = PLAYER_BASE_Z / zClamped;
    const sx = this.width * 0.5 + wx * roadHalfPx * inv;
    const sy = horizonY + groundSpan * (0.72 - wy * 0.54) * inv;
    return { sx, sy, scale: inv };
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
    p.vrot = (Math.random() - 0.5) * 11;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.size = size;
    p.color = color;
    p.item = item;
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

  ingestEvents(events: readonly SimEvent[], sceneId: SceneId): void {
    const scene = SCENES[sceneId];
    for (const ev of events) {
      if (ev.type === 'bump') {
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + (ev.sneakCrit ? 0.65 : 0.35));
        const count = ev.sneakCrit ? 8 : 5;
        for (let i = 0; i < count; i++) {
          this.spawnParticle(
            pt.sx,
            pt.sy - 36,
            (Math.random() - 0.5) * 250,
            -90 - Math.random() * 130,
            ev.sneakCrit ? '#FACC15' : '#FFFFFF',
            'spark',
            ev.sneakCrit ? 9 : 6,
            0.42
          );
        }
        if (ev.sneakCrit) {
          this.spawnPopup(pt.sx, pt.sy - 96, '偷襲暴擊！！', '#FACC15', 1.25);
        }
      } else if (ev.type === 'clash') {
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.5);
        for (let i = 0; i < 7; i++) {
          this.spawnParticle(
            pt.sx,
            pt.sy - 40,
            (Math.random() - 0.5) * 260,
            -80 - Math.random() * 120,
            '#FDE047',
            'spark',
            8,
            0.4
          );
        }
        this.spawnPopup(pt.sx, pt.sy - 92, '硬碰硬！！', '#FDE047', 1.15);
      } else if (ev.type === 'hit_obstacle') {
        const pt = this.project(ev.x, ev.z);
        const spec = OBSTACLE_SPECS[ev.kind];
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.72);
        const itemA = scene.items[Math.floor(Math.random() * scene.items.length)];
        const itemB = scene.items[(Math.floor(Math.random() * scene.items.length) + 1) % scene.items.length];
        this.spawnParticle(pt.sx, pt.sy - 48, -110 - Math.random() * 80, -220 - Math.random() * 60, '#FFF', itemA, 17, 0.9);
        this.spawnParticle(pt.sx, pt.sy - 48, 110 + Math.random() * 80, -200 - Math.random() * 70, '#FFF', itemB, 16, 0.9);
        for (let i = 0; i < 6; i++) {
          this.spawnParticle(
            pt.sx + (Math.random() - 0.5) * 26,
            pt.sy - 6,
            (Math.random() - 0.5) * 140,
            -40 - Math.random() * 80,
            'rgba(226, 232, 240, 0.8)',
            'dust',
            12 + Math.random() * 8,
            0.65
          );
        }
        const label = ev.points > 0 ? `${spec.callout} +${ev.points}` : spec.callout;
        this.spawnPopup(pt.sx, pt.sy - 98, label, ev.points > 0 ? '#FACC15' : '#FB7185', 1.2);
      } else if (ev.type === 'fell_trap') {
        const pt = this.project(ev.x, ev.z);
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.78);
        const dropColor =
          ev.trap === 'bush' ? '#22C55E' : ev.trap === 'paddy' ? '#A3E635' : ev.trap === 'ditch' ? '#2DD4BF' : '#F87171';
        const burstItem: Particle['item'] =
          ev.trap === 'bush' ? 'leaf' : ev.trap === 'paddy' ? 'frog' : 'drop';
        for (let i = 0; i < 9; i++) {
          this.spawnParticle(
            pt.sx,
            pt.sy - 26,
            (Math.random() - 0.5) * 240,
            -130 - Math.random() * 140,
            dropColor,
            i < 3 ? burstItem : 'drop',
            i < 3 ? 16 : 8,
            0.8
          );
        }
        const label = ev.points > 0 ? `${scene.trapCallout} +${ev.points}` : scene.trapCallout;
        this.spawnPopup(pt.sx, pt.sy - 95, label, ev.points > 0 ? '#4ADE80' : '#FB7185', 1.25);
      } else if (ev.type === 'laugh') {
        const pt = this.project(ev.x, ev.z);
        this.spawnPopup(pt.sx, pt.sy - 116, '哈哈哈！', '#FDE047', 1.15);
      } else if (ev.type === 'trick_counter') {
        const pt = this.project(ev.x, ev.z);
        this.spawnPopup(pt.sx, pt.sy - 105, '反殺！騙不到我！', '#38BDF8', 1.15);
      }
    }
  }

  clearEffects(): void {
    this.shakeTrauma = 0;
    for (const p of this.particles) p.active = false;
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
    const shakeAmp = this.shakeTrauma * this.shakeTrauma * 11;
    const shakeX = shakeAmp > 0.4 ? Math.round((Math.random() - 0.5) * 2 * shakeAmp) : 0;
    const shakeY = shakeAmp > 0.4 ? Math.round((Math.random() - 0.5) * 2 * shakeAmp) : 0;

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) ctx.translate(shakeX, shakeY);

    // 1. Photorealistic Taiwan POV photograph backdrop with subtle walking stride camera bob (paused during slapstick!)
    this.drawPhotoBackdrop(state, scene);

    // 2. Subtle translucent ground motion cues & bounded walking zone overlay aligned to the real photo
    this.drawGroundMotionOverlay(state, scene);

    // 3. Back-to-front Painter's Algorithm sorting for approaching obstacles + both friends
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
        this.drawWalker(state.p1, state.p2, state, localSlot === 'p1');
      } else {
        this.drawWalker(state.p2, state.p1, state, localSlot === 'p2');
      }
    }

    // 4. Staggered non-overlapping comic speech bubbles
    this.drawSpeechBubbles(state.p1, state.p2);

    // 5. Elementary-school decoy visual ("你看那邊有飛碟！")
    if (state.decoy && state.decoy.timer > 0) {
      this.drawDecoy(state.decoy, state.elapsed);
    }

    // 6. Pooled flying items, dust puffs & comic popups
    this.updateAndDrawParticles(dt);
    this.updateAndDrawPopups(dt);

    // 7. Touch gesture indicator
    if (gesture && gesture.active) {
      this.drawGestureHint(gesture);
    }

    ctx.restore();
  }

  // =========================================================================
  // PHOTOREALISTIC TAIWAN BACKDROP + SUBTLE LIVING FORWARD-MOTION CUES
  // =========================================================================
  private drawPhotoBackdrop(state: SimState, scene: SceneConfig): void {
    const ctx = this.ctx;
    const img = this.photoImages[scene.id];
    const ready = this.photoReady[scene.id] && img && img.naturalWidth > 0;

    if (ready && img) {
      // Natural gentle walking camera bob (smoothly freezes during comedic pause!)
      const bobAmp = state.slapstickTimer > 0 ? 0 : 2.6;
      const walkBobY = Math.sin(state.distance * 0.52) * bobAmp;
      const walkSwayX = Math.cos(state.distance * 0.26) * (bobAmp * 0.55);
      const { dx, dy, drawW, drawH } = this.metrics;
      ctx.drawImage(img, dx + walkSwayX, dy + walkBobY, drawW, drawH);
      return;
    }

    // Lightweight instant fallback gradient while JPEG loads (~30ms)
    const { horizonY } = this.metrics;
    const gSky = ctx.createLinearGradient(0, 0, 0, horizonY);
    gSky.addColorStop(0, scene.skyTop);
    gSky.addColorStop(1, scene.skyBottom);
    ctx.fillStyle = gSky;
    ctx.fillRect(0, 0, this.width, horizonY + 2);
    ctx.fillStyle = scene.roadDark;
    ctx.fillRect(0, horizonY, this.width, this.height - horizonY);
  }

  /** Ultra-subtle translucent scrolling surface reflections & water glints so the real photo feels alive and moving! */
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

      // Subtle passing floor reflection / pavement expansion sheen
      ctx.strokeStyle =
        scene.id === 'mrt'
          ? `rgba(255, 255, 255, ${alpha * 1.15})`
          : `rgba(15, 23, 42, ${alpha * 0.72})`;
      ctx.lineWidth = Math.max(0.8, pL.scale * 1.5);
      ctx.beginPath();
      ctx.moveTo(pL.sx, pL.sy);
      ctx.lineTo(pR.sx, pR.sy);
      ctx.stroke();

      // Subtle moving sunlight glints on flooded rice paddies or flowing ditch water
      if ((scene.id === 'paddy' || scene.id === 'ditch') && i <= 7) {
        const glL = this.project(-(rw + 0.42), z);
        const glR = this.project(rw + 0.42, z);
        const glW = Math.max(8, 32 * glL.scale);
        ctx.fillStyle = `rgba(224, 242, 254, ${alpha * 1.35})`;
        ctx.fillRect(glL.sx - glW, glL.sy, glW, Math.max(1.2, 2.2 * glL.scale));
        ctx.fillRect(glR.sx, glR.sy, glW, Math.max(1.2, 2.2 * glR.scale));
      }
    }

    // Subtle bounded walking-zone cue on pavement so players immediately feel the forward/back play zone
    const frontL = this.project(-rw * 0.82, PLAYER_BASE_Z + Z_LIMIT);
    const frontR = this.project(rw * 0.82, PLAYER_BASE_Z + Z_LIMIT);
    const backL = this.project(-rw * 0.82, PLAYER_BASE_Z - Z_LIMIT);
    const backR = this.project(rw * 0.82, PLAYER_BASE_Z - Z_LIMIT);

    ctx.strokeStyle = scene.isIndoor ? 'rgba(37, 99, 235, 0.18)' : 'rgba(255, 255, 255, 0.16)';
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

  // =========================================================================
  // REALISTICALLY LIT & SHADED OBSTACLES (Blended harmoniously onto real photos)
  // =========================================================================
  private drawObstacle(ob: ObstacleEntity, elapsed: number, scene: SceneConfig): void {
    const ctx = this.ctx;
    const pt = this.project(ob.x, ob.z, 0);
    const s = pt.scale;
    const x = Math.round(pt.sx);
    const y = Math.round(pt.sy);

    // Smooth atmospheric fade-in from the photograph's real vanishing point
    const fadeAlpha = ob.z > 106 ? Math.max(0, Math.min(1, (SPAWN_Z + 2 - ob.z) / 38)) : 1;
    if (fadeAlpha <= 0.02) return;

    const photo = SCENE_PHOTOS[scene.id];

    ctx.save();
    if (fadeAlpha < 0.99) ctx.globalAlpha = fadeAlpha;

    // Soft double-layer contact shadow grounding the object to the real road surface
    const sw = Math.max(8, ob.halfWidth * 245 * s);
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha * 0.55})`;
    ctx.beginPath();
    ctx.ellipse(x + 4 * s, y + 1, sw * 0.66, Math.max(3, 10 * s), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(x, y, sw * 0.44, Math.max(2, 6 * s), 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle realistic rim border (never thick cartoon black ink!)
    ctx.lineWidth = Math.max(0.75, 1.15 * s);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';

    switch (ob.kind) {
      case 'pole': {
        // Real weathered Taiwanese concrete utility pole with cylindrical light/shade + yellow-black hazard wrap
        const pw = Math.max(5, 24 * s);
        const ph = Math.max(28, 250 * s);
        ctx.fillStyle = '#7B848E';
        ctx.fillRect(x - pw * 0.5, y - ph, pw, ph);
        ctx.fillStyle = '#B8C0C8';
        ctx.fillRect(x - pw * 0.42, y - ph, pw * 0.34, ph);
        ctx.fillStyle = '#525B66';
        ctx.fillRect(x + pw * 0.2, y - ph, pw * 0.3, ph);
        // Subtle concrete weathering speckles
        ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
        ctx.fillRect(x - pw * 0.5, y - ph * 0.18, pw, ph * 0.18);
        // Reflective yellow-black warning sleeve
        const bandH = ph * 0.23;
        ctx.fillStyle = '#EAB308';
        ctx.fillRect(x - pw * 0.52, y - bandH * 1.35, pw * 1.04, bandH);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - pw * 0.52, y - bandH * 1.16, pw * 1.04, bandH * 0.18);
        ctx.fillRect(x - pw * 0.52, y - bandH * 0.72, pw * 1.04, bandH * 0.18);
        // Steel crossarm & porcelain insulators
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - pw * 1.35, y - ph + 12 * s, pw * 2.7, Math.max(2.5, 6.5 * s));
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(x - pw * 1.1, y - ph + 6 * s, pw * 0.32, Math.max(2.5, 6 * s));
        ctx.fillRect(x + pw * 0.78, y - ph + 6 * s, pw * 0.32, Math.max(2.5, 6 * s));
        break;
      }
      case 'transformer': {
        // Real Taipower green transformer cabinet with concrete base plinth, 3D side shading & landscape decal
        const bw = Math.max(12, 74 * s);
        const bh = Math.max(14, 84 * s);
        const sideW = bw * 0.18;
        // Concrete curb plinth
        ctx.fillStyle = '#94A3B8';
        ctx.fillRect(x - bw * 0.54, y - bh * 0.16, bw * 1.08, bh * 0.16);
        ctx.fillStyle = '#64748B';
        ctx.fillRect(x + bw * 0.36, y - bh * 0.16, sideW, bh * 0.16);
        // Main steel cabinet + shaded right side + sunlit top bevel
        ctx.fillStyle = '#166534';
        ctx.fillRect(x - bw * 0.5, y - bh, bw, bh * 0.84);
        ctx.fillStyle = '#14532D';
        ctx.fillRect(x + bw * 0.32, y - bh, sideW, bh * 0.84);
        ctx.fillStyle = '#22C55E';
        ctx.fillRect(x - bw * 0.5, y - bh, bw, Math.max(2, 4 * s));
        // Scenic Taipower landscape vinyl wrap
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
        // High-voltage warning triangle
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
        // Real parked Taiwanese 125cc scooter (rear 3/4 view with gloss body shading, seat, license plate & mirrors)
        const bw = Math.max(12, 62 * s);
        const bh = Math.max(15, 76 * s);
        // Rear rubber tire & exhaust pipe
        ctx.fillStyle = '#111827';
        ctx.fillRect(x - bw * 0.15, y - bh * 0.34, bw * 0.3, bh * 0.34);
        ctx.fillStyle = '#475569';
        ctx.fillRect(x + bw * 0.16, y - bh * 0.26, bw * 0.16, bh * 0.14);
        // Glossy fairing body
        const bodyCol = ob.id % 3 === 0 ? '#B91C1C' : ob.id % 3 === 1 ? '#1E3A8A' : '#E2E8F0';
        const hiCol = ob.id % 3 === 0 ? '#EF4444' : ob.id % 3 === 1 ? '#3B82F6' : '#FFFFFF';
        ctx.fillStyle = bodyCol;
        ctx.beginPath();
        ctx.roundRect(x - bw * 0.42, y - bh * 0.82, bw * 0.84, bh * 0.56, 9 * s);
        ctx.fill();
        // Metallic highlight strip
        ctx.fillStyle = hiCol;
        ctx.globalAlpha *= 0.45;
        ctx.fillRect(x - bw * 0.32, y - bh * 0.78, bw * 0.24, bh * 0.44);
        ctx.globalAlpha = fadeAlpha;
        // Matte black leather seat
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.roundRect(x - bw * 0.32, y - bh * 0.92, bw * 0.64, bh * 0.22, 6 * s);
        ctx.fill();
        // Translucent ruby taillight & amber blinkers
        ctx.fillStyle = '#DC2626';
        ctx.fillRect(x - bw * 0.18, y - bh * 0.66, bw * 0.36, bh * 0.11);
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(x - bw * 0.32, y - bh * 0.65, bw * 0.11, bh * 0.09);
        ctx.fillRect(x + bw * 0.21, y - bh * 0.65, bw * 0.11, bh * 0.09);
        // White Taiwan license plate
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(x - bw * 0.22, y - bh * 0.48, bw * 0.44, bh * 0.17);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(x - bw * 0.16, y - bh * 0.42, bw * 0.32, Math.max(1.5, 3 * s));
        // Handlebars & side mirrors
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
        // Real terracotta sidewalk planter with layered sunlit tropical foliage
        const bw = Math.max(10, 50 * s);
        const bh = Math.max(12, 56 * s);
        ctx.fillStyle = '#14532D';
        ctx.beginPath();
        ctx.arc(x + bw * 0.12, y - bh * 0.8, bw * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#15803D';
        ctx.beginPath();
        ctx.arc(x - bw * 0.14, y - bh * 0.84, bw * 0.34, 0, Math.PI * 2);
        ctx.arc(x, y - bh * 0.96, bw * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4ADE80';
        ctx.beginPath();
        ctx.arc(x - bw * 0.18, y - bh * 0.96, bw * 0.15, 0, Math.PI * 2);
        ctx.fill();
        // Terracotta pot with cylindrical shading
        ctx.fillStyle = '#9A3412';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.4, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.4, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.28, y);
        ctx.lineTo(x - bw * 0.28, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#C2410C';
        ctx.beginPath();
        ctx.moveTo(x - bw * 0.38, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.08, y - bh * 0.5);
        ctx.lineTo(x + bw * 0.04, y);
        ctx.lineTo(x - bw * 0.26, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#B45309';
        ctx.fillRect(x - bw * 0.45, y - bh * 0.56, bw * 0.9, bh * 0.11);
        break;
      }
      case 'tree': {
        // Real Taiwan park banyan trunk & organic multi-clustered foliage canopy
        const tw = Math.max(7, 26 * s);
        const th = Math.max(24, 158 * s);
        ctx.fillStyle = '#4A3423';
        ctx.fillRect(x - tw * 0.48, y - th * 0.68, tw * 0.96, th * 0.68);
        ctx.fillStyle = '#6B4F37';
        ctx.fillRect(x - tw * 0.4, y - th * 0.68, tw * 0.34, th * 0.68);
        // Organic uneven foliage clusters (no cartoon lollipop circle)
        ctx.fillStyle = '#14532D';
        ctx.beginPath();
        ctx.ellipse(x + tw * 0.6, y - th * 0.72, tw * 1.35, tw * 0.95, 0.2, 0, Math.PI * 2);
        ctx.ellipse(x - tw * 0.7, y - th * 0.74, tw * 1.25, tw * 0.9, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1E5B2E';
        ctx.beginPath();
        ctx.ellipse(x, y - th * 0.88, tw * 1.55, tw * 1.15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3B7A3B';
        ctx.beginPath();
        ctx.ellipse(x - tw * 0.45, y - th * 0.96, tw * 0.92, tw * 0.65, -0.15, 0, Math.PI * 2);
        ctx.ellipse(x + tw * 0.45, y - th * 0.88, tw * 0.75, tw * 0.55, 0.15, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'bench': {
        // Real park slatted wooden bench with cast-iron legs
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
        // Real Taiwanese blue flatbed light truck (發財車) parked neatly on rural road shoulder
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
        // Real orange traffic cone with reflective white collar & black rubber base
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
        // Real floor-to-ceiling Taipei MRT polished granite & brushed-steel structural column
        const topPt = this.project(ob.x, ob.z, MRT_CEILING_H);
        const pw = Math.max(14, 70 * s);
        const topY = Math.round(topPt.sy);
        const ph = Math.max(24, y - topY);

        ctx.fillStyle = '#B8C2CC';
        ctx.fillRect(x - pw * 0.5, topY, pw, ph);
        // Realistic ceiling LED vertical specular reflection along the polished column
        ctx.fillStyle = '#E5ECF2';
        ctx.fillRect(x - pw * 0.36, topY, pw * 0.32, ph);
        ctx.fillStyle = '#8B97A5';
        ctx.fillRect(x + pw * 0.22, topY, pw * 0.28, ph);

        // Top ceiling recessed collar & bottom dark granite plinth
        const collarH = Math.max(4, 13 * s);
        ctx.fillStyle = '#475569';
        ctx.fillRect(x - pw * 0.54, topY, pw * 1.08, collarH);
        ctx.fillStyle = '#334155';
        ctx.fillRect(x - pw * 0.53, y - collarH * 1.05, pw * 1.06, collarH * 1.05);

        // Authentic Taipei MRT royal blue & green identity stripe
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
        // Real Taipei MRT stainless-steel queue stanchion + yellow wet-floor A-frame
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
        // Real walking Taipei MRT commuter checking smartphone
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
  // EXPRESSIVE CHARACTER RENDERER (Walking, Pointing & Laughing, Sprawled Clumsy Get-Up!)
  // =========================================================================
  private drawWalker(w: WalkerState, other: WalkerState, state: SimState, isLocal: boolean): void {
    const ctx = this.ctx;
    const z = PLAYER_BASE_Z + w.zOffset;
    const pt = this.project(w.x, z);
    const s = pt.scale;
    const x = Math.round(pt.sx);
    let y = Math.round(pt.sy);

    const isLaughing = w.laughTimer > 0;
    const isScrambling = w.scrambleTimer > 0 && w.fallTimer <= 0;
    const scrambleProgress = isScrambling ? 1 - w.scrambleTimer / 1.28 : 0; // 0 = just hit ground, 1 = stood back up
    const photo = SCENE_PHOTOS[state.sceneId];

    // Calculate pose tilt, vertical offset & shadow size for every state
    let tilt = Math.max(-0.26, Math.min(0.26, w.vx * 0.08));
    let shadowScaleX = 1;

    if (w.fallTimer > 0) {
      if (w.fallType === 'ditch') {
        y += Math.round(52 * s);
        tilt = w.fallSide * 0.28;
      } else if (w.fallType === 'paddy') {
        y += Math.round(28 * s);
        tilt = w.fallSide * 0.74;
      } else if (w.fallType === 'bush') {
        y += Math.round(14 * s);
        tilt = w.fallSide * 0.86;
      }
    } else if (isScrambling) {
      if (scrambleProgress < 0.46) {
        // Phase 1: Sprawled flat on butt on the pavement!
        y += Math.round(26 * s);
        tilt = w.scrambleSide * 0.36;
        shadowScaleX = 1.48;
      } else {
        // Phase 2: Clumsily wobbling & pushing themselves back onto their feet!
        const riseT = (scrambleProgress - 0.46) / 0.54;
        y += Math.round((1 - riseT) * 24 * s);
        tilt = Math.sin(riseT * Math.PI * 3.5) * 0.24 * (1 - riseT * 0.55);
        shadowScaleX = 1.4 - riseT * 0.4;
      }
    } else if (isLaughing) {
      // Leaning slightly toward crashed friend while doubling over laughing!
      const dirToVictim = other.x >= w.x ? 1 : -1;
      const laughBounce = Math.abs(Math.sin(state.elapsed * 21));
      y -= Math.round(laughBounce * 5 * s);
      tilt = dirToVictim * (0.12 + laughBounce * 0.07);
    }

    // Soft realistic double-layer contact shadow grounded on the real photo
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha * 0.55})`;
    ctx.beginPath();
    ctx.ellipse(x, pt.sy + 1, 31 * s * shadowScaleX, 11 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(15, 23, 42, ${photo.shadowAlpha})`;
    ctx.beginPath();
    ctx.ellipse(x, pt.sy, 22 * s * shadowScaleX, 7 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Underfoot circular charge ring
    if (w.charge > 0.04) {
      const ringR = (30 + w.charge * 10) * s;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = Math.max(3, 5.5 * s);
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, ringR, ringR * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = w.charge >= 0.98 ? '#FACC15' : '#FB923C';
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, ringR, ringR * 0.36, 0, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * w.charge);
      ctx.stroke();
    }

    // AI grudge counter-push telegraph ring
    if (w.aiTelegraphTimer > 0) {
      const pulse = 1 + Math.sin(state.elapsed * 14) * 0.14;
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = Math.max(3, 4.5 * s);
      ctx.beginPath();
      ctx.ellipse(x, pt.sy, 38 * s * pulse, 15 * s * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (w.invulnTimer > 0 && Math.floor(w.invulnTimer * 16) % 2 === 0 && w.fallTimer <= 0 && !isScrambling) {
      ctx.globalAlpha = 0.58;
    }

    const stride =
      isLaughing || isScrambling || state.slapstickTimer > 0
        ? 0
        : Math.sin(state.distance * 0.45 + (w.id === 'p1' ? 0 : Math.PI));
    const bob = Math.abs(stride) * 4.2 * s;

    ctx.save();
    ctx.translate(x, y - bob);
    ctx.rotate(tilt);
    ctx.scale(w.squashX * s, w.squashY * s);

    const isP1 = w.id === 'p1';
    const flash = w.hitFlash > 0;
    const muddy = w.muddyTimer > 0;
    const shirtColor = flash ? '#FFFFFF' : muddy ? '#854D0E' : isP1 ? '#FEF3C7' : '#D1FAE5';
    const shirtShade = flash ? '#FFFFFF' : muddy ? '#713F12' : isP1 ? '#FDE68A' : '#A7F3D0';
    const shortsColor = flash ? '#FFFFFF' : isP1 ? '#1E3A8A' : '#334155';
    const bagColor = flash ? '#FFFFFF' : isP1 ? '#EA580C' : '#0284C7';
    const bagShade = flash ? '#FFFFFF' : isP1 ? '#C2410C' : '#0369A1';

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.lineWidth = 1.8;

    // 1. LEGS (Splayed out when sprawled, bent unevenly while clumsily rising, or striding normally)
    if (isScrambling && scrambleProgress < 0.46) {
      // Sprawled flat on pavement: legs kicked clumsily out sideways!
      ctx.save();
      ctx.translate(-14, -18);
      ctx.rotate(-0.85);
      ctx.fillStyle = '#FDBA74';
      ctx.fillRect(-5, 0, 10, 22);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-5, 13, 10, 6);
      ctx.fillStyle = isP1 ? '#DC2626' : '#2563EB';
      ctx.fillRect(-6, 18, 13, 8);
      ctx.restore();

      ctx.save();
      ctx.translate(14, -18);
      ctx.rotate(0.95);
      ctx.fillStyle = '#FDBA74';
      ctx.fillRect(-5, 0, 10, 22);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-5, 13, 10, 6);
      ctx.fillStyle = isP1 ? '#DC2626' : '#2563EB';
      ctx.fillRect(-6, 18, 13, 8);
      ctx.restore();
    } else {
      const leftLegY = isScrambling ? -5 : stride * 7;
      const rightLegY = isScrambling ? 3 : -stride * 7;
      ctx.fillStyle = '#FDBA74';
      ctx.fillRect(-13, -24 + leftLegY, 10, 22);
      ctx.strokeRect(-13, -24 + leftLegY, 10, 22);
      ctx.fillRect(3, -24 + rightLegY, 10, 22);
      ctx.strokeRect(3, -24 + rightLegY, 10, 22);

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-13, -11 + leftLegY, 10, 6);
      ctx.fillRect(3, -11 + rightLegY, 10, 6);

      ctx.fillStyle = isP1 ? '#DC2626' : '#2563EB';
      ctx.fillRect(-15, -6 + leftLegY, 13, 8);
      ctx.strokeRect(-15, -6 + leftLegY, 13, 8);
      ctx.fillRect(2, -6 + rightLegY, 13, 8);
      ctx.strokeRect(2, -6 + rightLegY, 13, 8);
    }

    // 2. SHORTS
    ctx.fillStyle = shortsColor;
    ctx.fillRect(-17, -42, 34, 21);
    ctx.strokeRect(-17, -42, 34, 21);

    // 3. SCHOOL UNIFORM SHIRT (with directional shading to sit naturally in photo light)
    ctx.fillStyle = shirtColor;
    ctx.beginPath();
    ctx.roundRect(-21, -78, 42, 40, 8);
    ctx.fill();
    ctx.fillStyle = shirtShade;
    ctx.fillRect(6, -77, 14, 38);
    ctx.stroke();

    // 4. ARMS (Pointing & belly-clutching when laughing; bracing ground / dusting off when scrambling up!)
    if (isLaughing) {
      const pointDir = other.x >= w.x ? 1 : -1;
      const laughShake = Math.sin(state.elapsed * 26) * 4;
      // Pointing arm stretched out toward the crashed buddy!
      ctx.save();
      ctx.translate(pointDir * 20, -68);
      ctx.rotate(pointDir * (-0.95 + laughShake * 0.04));
      ctx.fillStyle = shirtColor;
      ctx.fillRect(-4.5, 0, 9, 27);
      ctx.strokeRect(-4.5, 0, 9, 27);
      ctx.fillStyle = '#FDBA74';
      ctx.beginPath();
      ctx.arc(0, 29, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Other arm bent clutching belly/side while cracking up
      ctx.save();
      ctx.translate(-pointDir * 20, -64);
      ctx.rotate(-pointDir * 0.55);
      ctx.fillStyle = shirtColor;
      ctx.fillRect(-4.5, 0, 9, 21);
      ctx.strokeRect(-4.5, 0, 9, 21);
      ctx.restore();
    } else if (isScrambling) {
      if (scrambleProgress < 0.46) {
        // Arms splayed bracing on the pavement
        ctx.save();
        ctx.translate(-22, -64);
        ctx.rotate(0.75);
        ctx.fillStyle = shirtColor;
        ctx.fillRect(-4, 0, 9, 26);
        ctx.strokeRect(-4, 0, 9, 26);
        ctx.restore();

        ctx.save();
        ctx.translate(22, -64);
        ctx.rotate(-0.75);
        ctx.fillStyle = shirtColor;
        ctx.fillRect(-4, 0, 9, 26);
        ctx.strokeRect(-4, 0, 9, 26);
        ctx.restore();
      } else {
        // One hand rubbing bumped head, other dusting off pants!
        const dustWave = Math.sin(state.elapsed * 24) * 5;
        ctx.save();
        ctx.translate(-22, -74);
        ctx.rotate(2.4);
        ctx.fillStyle = shirtColor;
        ctx.fillRect(-4, 0, 9, 24);
        ctx.strokeRect(-4, 0, 9, 24);
        ctx.restore();

        ctx.fillStyle = shirtColor;
        ctx.fillRect(19, -64 + dustWave, 9, 24);
        ctx.strokeRect(19, -64 + dustWave, 9, 24);
      }
    } else {
      const flail = w.fallTimer > 0 ? -24 : 0;
      ctx.fillStyle = shirtColor;
      ctx.fillRect(-28, -74 + flail - stride * 4, 9, 26);
      ctx.strokeRect(-28, -74 + flail - stride * 4, 9, 26);
      ctx.fillRect(19, -74 + flail + stride * 4, 9, 26);
      ctx.strokeRect(19, -74 + flail + stride * 4, 9, 26);
    }

    // 5. BACKPACK (Slightly crooked when sprawled/scrambling!)
    ctx.save();
    if (isScrambling) ctx.rotate(w.scrambleSide * 0.2);
    ctx.fillStyle = bagColor;
    ctx.beginPath();
    ctx.roundRect(-16, -74, 32, 33, 7);
    ctx.fill();
    ctx.fillStyle = bagShade;
    ctx.fillRect(5, -72, 10, 29);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(-11, -69, 22, 5);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
    ctx.fillRect(-11, -56, 22, 11);
    ctx.restore();

    // 6. HEAD (Bobbing back when laughing, turning sideways when distracted)
    const headShift = w.distractedTimer > 0 ? 7 : 0;
    const headBob = isLaughing ? -Math.abs(Math.sin(state.elapsed * 22)) * 4 : 0;
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(headShift, -94 + headBob, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Soft hair specular highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(headShift - 5, -100 + headBob, 6, 0, Math.PI * 2);
    ctx.fill();

    // Ears
    ctx.fillStyle = '#FDBA74';
    ctx.beginPath();
    ctx.arc(-17 + headShift, -93 + headBob, 4, 0, Math.PI * 2);
    ctx.arc(17 + headShift, -93 + headBob, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (isP1) {
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(-16 + headShift, -101 + headBob, 32, 5);
    }

    if (w.leafOnHead) {
      ctx.fillStyle = '#22C55E';
      ctx.beginPath();
      ctx.ellipse(8 + headShift, -112 + headBob, 9, 4.5, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Status accent above head: Laughing "哈哈!", Distracted "?!", or Dizzy Stars
    if (isLaughing) {
      const haY = -116 - Math.abs(Math.sin(state.elapsed * 18)) * 6;
      ctx.font = '900 15px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 3;
      ctx.strokeText('哈哈!', 22 * (other.x >= w.x ? 1 : -1), haY);
      ctx.fillStyle = '#FDE047';
      ctx.fillText('哈哈!', 22 * (other.x >= w.x ? 1 : -1), haY);
    } else if (w.distractedTimer > 0) {
      ctx.fillStyle = '#FACC15';
      ctx.font = '900 18px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 3;
      ctx.strokeText('？！', headShift + 28, -104);
      ctx.fillText('？！', headShift + 28, -104);
    } else if (w.stunTimer > 0 || w.fallTimer > 0 || (isScrambling && scrambleProgress < 0.7)) {
      const a = state.elapsed * 8.5;
      ctx.fillStyle = '#FACC15';
      for (let i = 0; i < 3; i++) {
        const sx = Math.cos(a + i * 2.1) * 20;
        const sy = -114 + Math.sin(a + i * 2.1) * 6;
        ctx.fillRect(sx - 3, sy - 3, 6, 6);
      }
    }

    ctx.restore();
    ctx.globalAlpha = 1;

    if (w.fallTimer <= 0) {
      const tag = state.mode === 'SOLO' ? (isP1 ? '你' : '損友') : (isLocal ? `${w.name} (你)` : w.name);
      ctx.font = '700 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0F172A';
      ctx.fillText(tag, x + 1, y - Math.round(118 * s) + 1);
      ctx.fillStyle = isP1 ? '#FDE047' : '#7DD3FC';
      ctx.fillText(tag, x, y - Math.round(118 * s));
    }
  }

  private measureBubble(w: WalkerState): { bx: number; by: number; bw: number; bh: number; tailX: number } {
    const ctx = this.ctx;
    const pt = this.project(w.x, PLAYER_BASE_Z + w.zOffset);
    ctx.font = '700 12.5px "Noto Sans TC", sans-serif';
    const tw = Math.min(182, ctx.measureText(w.speechText).width);
    const bw = Math.round(tw + 18);
    const bh = 27;
    const bx = Math.max(8, Math.min(this.width - bw - 8, Math.round(pt.sx - bw * 0.5)));
    const by = Math.max(58, Math.round(pt.sy - 146 * pt.scale - bh));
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
    ctx.strokeStyle = g.charging ? 'rgba(250, 204, 21, 0.85)' : 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(g.startX, g.startY, g.charging ? 26 : 18, 0, Math.PI * 2);
    ctx.stroke();

    const dx = g.currX - g.startX;
    const dy = g.currY - g.startY;
    if (Math.hypot(dx, dy) > 10) {
      ctx.beginPath();
      ctx.moveTo(g.startX, g.startY);
      ctx.lineTo(g.currX, g.currY);
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(g.currX, g.currY, 7, 0, Math.PI * 2);
      ctx.fill();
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
      p.vy += (p.item === 'dust' ? 80 : 500) * dt;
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
        ctx.arc(0, 0, p.size * (1.2 - p.life / p.maxLife * 0.4), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.item === 'boba') {
        ctx.fillStyle = '#D97706';
        ctx.fillRect(-6, -8, 12, 16);
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(-5, 2, 10, 5);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-1, -14, 3, 7);
      } else if (p.item === 'slipper') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-5, -9, 10, 18);
        ctx.fillStyle = '#2563EB';
        ctx.fillRect(-5, -3, 10, 6);
      } else if (p.item === 'paper') {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(-7, -9, 14, 18);
        ctx.fillStyle = '#EF4444';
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
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.arc(0, 0, 8, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.item === 'leaf') {
        ctx.fillStyle = '#22C55E';
        ctx.beginPath();
        ctx.ellipse(0, 0, 9, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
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
      const fontSize = Math.round(21 * p.scale);
      ctx.font = `900 ${fontSize}px "Noto Sans TC", sans-serif`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0F172A';
      ctx.strokeText(p.text, Math.round(p.x), Math.round(p.y));
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, Math.round(p.x), Math.round(p.y));
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}
