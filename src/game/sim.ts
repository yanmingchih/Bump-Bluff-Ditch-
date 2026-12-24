import { MUD_DURATION, MUD_IMPACT, mudPose } from './mudFall.ts';
import { POLE_SLOTS, POLE_X, POLE_RADIUS, poleDepth, nearWiredPole } from './paddyLayout.ts';
import {
  LAUGH_TAUNT_LINES,
  OBSTACLE_SPECS,
  SCENES,
  SCRAMBLE_UP_LINES,
  TRASH_TALK_LINES,
  TRICKS,
  type ObstacleKind,
  type SceneId,
  type TrapKind,
  type TrickKind,
} from './scenes.ts';

export type GameMode = 'SOLO' | 'ONLINE_2P';
export type AiDifficulty = 'dumb' | 'balanced' | 'pro';
export type PlayerSlot = 'p1' | 'p2';
export type FallType = 'none' | 'bump' | 'bush' | 'paddy' | 'ditch' | 'curb' | 'mrt_wall';

export interface AiDifficultyMeta {
  id: AiDifficulty;
  label: string;
  shortTag: string;
  walkerName: string;
}

export const AI_DIFFICULTIES: readonly AiDifficultyMeta[] = [
  { id: 'dumb', label: '呆呆同學', shortTag: '隨便撞・純開心', walkerName: '呆呆阿豪' },
  { id: 'balanced', label: '實力差不多', shortTag: '經典損友', walkerName: '損友阿豪' },
  { id: 'pro', label: '街頭擠王', shortTag: '超會撞又會躲', walkerName: '擠王阿豪' },
] as const;

export const AI_DIFFICULTY_MAP: Record<AiDifficulty, AiDifficultyMeta> = {
  dumb: AI_DIFFICULTIES[0],
  balanced: AI_DIFFICULTIES[1],
  pro: AI_DIFFICULTIES[2],
};

const DUMB_AI_LINES = [
  '欸今天營養午餐吃啥？',
  '那朵雲好像雞排喔～',
  '剛剛是不是有風吹過來？',
  '欸你鞋帶好像很帥耶',
  '哈哈我又撞到了喔？',
];

const PRO_AI_LINES = [
  '太慢了啦！閃過！',
  '換你去親電線桿吧！',
  '破綻百出喔兄弟！',
  '抓到你卡位了！',
];

export interface DashTrigger {
  dirX: number;
  dirZ: number;
  power: number; // 0.25 (quick flick) .. 1.0 (full hold charge)
}

export interface PlayerInput {
  mx: number; // -1..1 horizontal move intent
  mz: number; // -1..1 forward(+)/backward(-) move intent within bounded zone
  targetX?: number | null; // direct touch-on-character drag target X (world coords)
  targetZ?: number | null; // direct touch-on-character drag target zOffset (world coords)
  charging: boolean; // holding stationary to accumulate shoulder-bump power
  dash: DashTrigger | null; // one-shot dash/shoulder-bump impulse
  taunt: boolean; // one-shot trash talk bubble
  trick: boolean; // one-shot elementary school distraction trick
}

export interface WalkerState {
  id: PlayerSlot;
  name: string;
  x: number;
  zOffset: number; // bounded relative depth [-Z_LIMIT, +Z_LIMIT] so you can't wander far
  vx: number;
  vz: number;
  hp: number;
  maxHp: number;
  score: number;
  combo: number;
  maxCombo: number;
  comboTimer: number;
  charge: number; // 0..1
  dashCooldown: number;
  dashActiveTimer: number;
  dashDirX: number;
  dashPower: number;
  invulnTimer: number;
  stunTimer: number;
  fallType: FallType;
  fallSide: -1 | 1;
  fallTimer: number;
  hitFlash: number;
  squashX: number;
  squashY: number;
  grudge: number; // 0..100 (Solo AI counter-push meter)
  aiTelegraphTimer: number;
  distractedTimer: number; // distracted by opponent's elementary-school trick
  distractByTrick: TrickKind | null;
  tauntCooldown: number;
  trickCooldown: number;
  speechText: string;
  speechTimer: number;
  lastPushedBy: PlayerSlot | null;
  lastPushedTimer: number;
  pranksLanded: number;
  trapsCaused: number;
  sneakCrits: number;
  leafOnHead: boolean;
  wetTimer: number; // soaked wet after ditch / paddy splash
  muddyTimer: number; // plastered in thick rice-paddy mud
  injuryMarks: number; // 0..3 cumulative realistic bruises / adhesive bandages after crashes
  laughTimer: number; // pointing & laughing when opponent crashes
  scrambleTimer: number; // sprawled on ground & clumsily getting back up
  scrambleSide: -1 | 1;
  scrambleSwitchedLine: boolean;
  aiDodgeCooldown: number; // reactive sidestep cooldown for pro AI
  aiAggroTimer: number; // flank attack cooldown for pro AI
}

export interface ObstacleEntity {
  id: number;
  kind: ObstacleKind;
  poleSlot?: number;
  x: number;
  z: number; // spawns far at SPAWN_Z (142) and emerges smoothly from the horizon
  halfWidth: number;
  side: -1 | 1; // which sidewalk/aisle side it anchors to (for natural facing/orientation)
  zSpeedOffset: number; // relative walking speed for moving commuters (0 for static architecture)
  hitP1: boolean;
  hitP2: boolean;
}

export interface DecoyVisual {
  kind: TrickKind;
  target: PlayerSlot;
  text: string;
  timer: number;
  duration: number;
  side: -1 | 1;
}

export type SimEvent =
  | { type: 'bump'; actor: PlayerSlot; target: PlayerSlot; power: number; sneakCrit: boolean; x: number; z: number }
  | { type: 'clash'; x: number; z: number }
  | { type: 'hit_obstacle'; victim: PlayerSlot; attacker: PlayerSlot | null; kind: ObstacleKind; x: number; z: number; points: number; sneakCrit: boolean }
  | { type: 'mud_impact'; victim: PlayerSlot; side: -1 | 1; x: number; z: number }
  | { type: 'fell_trap'; victim: PlayerSlot; attacker: PlayerSlot | null; trap: TrapKind; side: -1 | 1; x: number; z: number; points: number }
  | { type: 'taunt'; actor: PlayerSlot; text: string }
  | { type: 'trick'; actor: PlayerSlot; target: PlayerSlot; kind: TrickKind; side: -1 | 1 }
  | { type: 'trick_counter'; actor: PlayerSlot; x: number; z: number }
  | { type: 'laugh'; actor: PlayerSlot; victim: PlayerSlot; x: number; z: number }
  | { type: 'charge_full'; actor: PlayerSlot }
  | { type: 'dash'; actor: PlayerSlot; power: number }
  | { type: 'gameover'; winner: PlayerSlot | null };

export interface SimState {
  mode: GameMode;
  sceneId: SceneId;
  aiDifficulty: AiDifficulty;
  elapsed: number;
  distance: number;
  speed: number;
  hitstop: number;
  slapstickTimer: number; // comedic pause when someone crashes so the other stops to laugh while victim scrambles up
  nextObstacleId: number;
  spawnTimer: number;
  finished: boolean;
  winner: PlayerSlot | null;
  p1: WalkerState;
  p2: WalkerState;
  obstacles: ObstacleEntity[];
  decoy: DecoyVisual | null;
  events: SimEvent[];
}

export const PLAYER_BASE_Z = 10.8;
export const SPAWN_Z = 142;
export const Z_LIMIT = 2.85; // ~3 body lengths bounded forward/backward walking zone
export const MAX_Z_GAP = 3.8; // soft tether keeping both friends within the same stretch
export const BODY_RADIUS_X = 0.16;
export const BODY_RADIUS_Z = 0.95;

const SAFE_OPENING_SECONDS = 2.8;
const CHARGE_RATE = 1.05; // reaches 100% in ~0.95s of holding still
const DASH_COOLDOWN = 0.44;
const TAUNT_COOLDOWN = 2.0;
const TRICK_COOLDOWN = 6.2;
const COMBO_WINDOW = 7.2;

export function emptyInput(): PlayerInput {
  return { mx: 0, mz: 0, charging: false, dash: null, taunt: false, trick: false };
}

function createWalker(id: PlayerSlot, mode: GameMode, aiDifficulty: AiDifficulty = 'balanced'): WalkerState {
  const isSolo = mode === 'SOLO';
  const maxHp = isSolo ? (id === 'p1' ? 3 : 999) : 5;
  return {
    id,
    name: id === 'p1' ? (isSolo ? '你' : 'P1') : (isSolo ? AI_DIFFICULTY_MAP[aiDifficulty].walkerName : 'P2'),
    x: id === 'p1' ? -0.28 : 0.28,
    zOffset: 0,
    vx: 0,
    vz: 0,
    hp: maxHp,
    maxHp,
    score: 0,
    combo: 0,
    maxCombo: 0,
    comboTimer: 0,
    charge: 0,
    dashCooldown: 0,
    dashActiveTimer: 0,
    dashDirX: 0,
    dashPower: 0,
    invulnTimer: 0,
    stunTimer: 0,
    fallType: 'none',
    fallSide: 1,
    fallTimer: 0,
    hitFlash: 0,
    squashX: 1,
    squashY: 1,
    grudge: 0,
    aiTelegraphTimer: 0,
    distractedTimer: 0,
    distractByTrick: null,
    tauntCooldown: 0,
    trickCooldown: 0,
    speechText: '',
    speechTimer: 0,
    lastPushedBy: null,
    lastPushedTimer: 0,
    pranksLanded: 0,
    trapsCaused: 0,
    sneakCrits: 0,
    leafOnHead: false,
    wetTimer: 0,
    muddyTimer: 0,
    injuryMarks: 0,
    laughTimer: 0,
    scrambleTimer: 0,
    scrambleSide: 1,
    scrambleSwitchedLine: false,
    aiDodgeCooldown: 0,
    aiAggroTimer: 1.6,
  };
}

function placeRealisticObstacle(
  id: number,
  kind: ObstacleKind,
  sceneId: SceneId,
  z: number,
  side: -1 | 1,
  rng: () => number
): ObstacleEntity {
  const scene = SCENES[sceneId];
  const spec = OBSTACLE_SPECS[kind];
  let x = 0;
  let zSpeedOffset = 0;

  if (spec.placement === 'curb_edge') {
    // Anchored flush along the real sidewalk curb, shopfront, or park hedge edge
    const edgeAnchor = scene.roadHalfWidth - spec.halfWidth * 0.92;
    const jitter = (rng() - 0.5) * 0.04;
    x = side * Math.max(0.45, edgeAnchor + jitter);
  } else if (spec.placement === 'shoulder_parked') {
    // Pulled neatly over onto the narrow rural road shoulder
    x = side * (scene.roadHalfWidth - spec.halfWidth * 0.78);
  } else if (spec.placement === 'colonnade') {
    // True architectural Taipei MRT column alignment: center concourse colonnade (x=0) or side structural bay
    const useCenterColonnade = rng() < 0.58;
    x = useCenterColonnade ? 0 : side * (scene.roadHalfWidth - spec.halfWidth * 0.92);
  } else {
    // Commuter walking smoothly in a natural aisle lane
    x = side * (0.24 + rng() * 0.34);
    zSpeedOffset = rng() < 0.55 ? 2.4 : -3.8; // oncoming or slower same-direction walker
  }

  return {
    id,
    kind,
    x,
    z,
    halfWidth: spec.halfWidth,
    side,
    zSpeedOffset,
    hitP1: false,
    hitP2: false,
  };
}

function syncWiredPoles(state: SimState): void {
  if (state.sceneId !== 'paddy') return;
  for (const ob of state.obstacles) {
    if (ob.poleSlot === undefined) continue;
    const depth = poleDepth(ob.poleSlot, state.distance);
    if (depth > ob.z) ob.hitP1 = ob.hitP2 = false;
    ob.z = depth;
  }
}

function seedDistantLandmarks(sceneId: SceneId): ObstacleEntity[] {
  // Pre-populate 2 far-away realistic landmarks so the street/MRT corridor never starts barren
  // (at z >= 92, takes > 6 seconds to reach players — completely safe during opening)
  const scene = SCENES[sceneId];
  const firstKind = scene.obstacles[0];
  const secondKind = scene.obstacles[Math.min(1, scene.obstacles.length - 1)];
  const fixedRng = () => 0.5;
  const initial = [
    placeRealisticObstacle(1, firstKind, sceneId, 94, 1, fixedRng),
    placeRealisticObstacle(2, secondKind, sceneId, 134, -1, fixedRng),
  ];
  if (sceneId === 'paddy') {
    for (const poleSlot of POLE_SLOTS) {
      initial.push({
        id: initial.length + 1, kind: 'pole', poleSlot,
        x: POLE_X, z: poleDepth(poleSlot, 0), halfWidth: POLE_RADIUS,
        side: 1, zSpeedOffset: 0, hitP1: false, hitP2: false,
      });
    }
  }
  return initial;
}

export function createSimState(
  mode: GameMode,
  sceneId: SceneId,
  aiDifficulty: AiDifficulty = 'balanced'
): SimState {
  const initialObstacles = seedDistantLandmarks(sceneId);
  return {
    mode,
    sceneId,
    aiDifficulty,
    elapsed: 0,
    distance: 0,
    speed: 13.5,
    hitstop: 0,
    slapstickTimer: 0,
    nextObstacleId: initialObstacles.length + 1,
    spawnTimer: SAFE_OPENING_SECONDS,
    finished: false,
    winner: null,
    p1: createWalker('p1', mode, aiDifficulty),
    p2: createWalker('p2', mode, aiDifficulty),
    obstacles: initialObstacles,
    decoy: null,
    events: [],
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function setSpeech(w: WalkerState, text: string, duration = 2.1): void {
  w.speechText = text;
  w.speechTimer = duration;
}

const SLAPSTICK_PAUSE_DURATION = 1.28;

function triggerSlapstickPause(
  state: SimState,
  victim: WalkerState,
  laugher: WalkerState,
  fallSide: -1 | 1,
  rng: () => number
): void {
  const mud = victim.fallType === 'paddy';
  if (victim.hp <= 0 && !mud) return;
  const duration = mud ? MUD_DURATION : SLAPSTICK_PAUSE_DURATION;

  state.slapstickTimer = Math.max(state.slapstickTimer, duration);
  victim.scrambleTimer = duration;
  victim.scrambleSide = fallSide;
  victim.scrambleSwitchedLine = false;
  victim.invulnTimer = Math.max(victim.invulnTimer, duration + 0.72);
  victim.dashActiveTimer = 0;
  victim.charge = 0;

  // The other friend halts mid-stride and bursts out laughing!
  laugher.laughTimer = duration;
  laugher.dashActiveTimer = 0;
  laugher.charge = 0;
  laugher.aiTelegraphTimer = 0;
  laugher.vx *= 0.18;
  laugher.vz *= 0.18;
  setSpeech(laugher, pick(LAUGH_TAUNT_LINES, rng), 1.9);

  state.events.push({
    type: 'laugh',
    actor: laugher.id,
    victim: victim.id,
    x: laugher.x,
    z: PLAYER_BASE_Z + laugher.zOffset,
  });
}

function registerAttackerScore(
  attacker: WalkerState,
  basePoints: number,
  isTrap: boolean,
  sneakCrit: boolean
): number {
  attacker.combo += 1;
  if (attacker.combo > attacker.maxCombo) attacker.maxCombo = attacker.combo;
  attacker.comboTimer = COMBO_WINDOW;
  attacker.pranksLanded += 1;
  if (isTrap) attacker.trapsCaused += 1;
  if (sneakCrit) attacker.sneakCrits += 1;
  const mult = Math.min(5, 1 + (attacker.combo - 1) * 0.5) * (sneakCrit ? 2 : 1);
  const pts = Math.round(basePoints * mult);
  attacker.score += pts;
  return pts;
}

function computeAiInput(state: SimState, dt: number, rng: () => number): PlayerInput {
  const ai = state.p2;
  const player = state.p1;
  const scene = SCENES[state.sceneId];
  const diff = state.aiDifficulty;
  const inp = emptyInput();

  if (ai.aiDodgeCooldown > 0) ai.aiDodgeCooldown = Math.max(0, ai.aiDodgeCooldown - dt);
  if (ai.aiAggroTimer > 0) ai.aiAggroTimer = Math.max(0, ai.aiAggroTimer - dt);

  if (ai.fallTimer > 0 || ai.stunTimer > 0) return inp;

  // Distracted by elementary-school trick: freezes dodging and stares at decoy!
  if (ai.distractedTimer > 0) {
    return inp;
  }

  // --- 1. Active telegraph windup -> launch shoulder bump ---
  if (ai.aiTelegraphTimer > 0) {
    ai.aiTelegraphTimer -= dt;
    inp.charging = true;
    const dz = player.zOffset - ai.zOffset;
    if (Math.abs(dz) > 0.2) {
      inp.mz = clamp(dz * (diff === 'pro' ? 1.15 : 0.82), -0.82, 0.82);
    }
    if (ai.aiTelegraphTimer <= 0) {
      const dirX = player.x >= ai.x ? 1 : -1;
      const dirZ = clamp((player.zOffset - ai.zOffset) * 0.45, -0.5, 0.5);
      inp.charging = false;
      inp.dash = {
        dirX,
        dirZ,
        power: diff === 'pro' ? 0.94 : diff === 'dumb' ? 0.34 : 0.86,
      };
      ai.grudge = 0;
      ai.aiAggroTimer = diff === 'pro' ? 1.55 : 2.3;
      setSpeech(ai, diff === 'pro' ? pick(PRO_AI_LINES, rng) : '換我擠你了喔！！', 1.7);
    }
    return inp;
  }

  const aiZ = PLAYER_BASE_Z + ai.zOffset;
  const distX = Math.abs(ai.x - player.x);
  const distZ = Math.abs(ai.zOffset - player.zOffset);

  // --- 2. DUMB AI ("呆呆同學": 隨便你撞，純開心!) ---
  if (diff === 'dumb') {
    if (ai.speechTimer <= 0 && rng() < dt * 0.24) {
      setSpeech(ai, pick(DUMB_AI_LINES, rng), 2.1);
    }
    // Happily strolls right alongside you and leans lazily toward outer edge traps so bumping feels effortless!
    const preferredSide = ai.x >= player.x ? 1 : -1;
    const targetX = clamp(
      player.x + preferredSide * 0.4,
      -scene.roadHalfWidth * 0.86,
      scene.roadHalfWidth * 0.86
    );
    const dx = targetX - ai.x;
    if (Math.abs(dx) > 0.08) {
      inp.mx = clamp(dx * 0.85, -0.32, 0.32);
    }
    const dzTarget = clamp(player.zOffset * 0.65 - ai.zOffset, -0.32, 0.32);
    if (Math.abs(dzTarget) > 0.14) inp.mz = dzTarget;
    return inp;
  }

  // --- 3. PRO AI ("街頭擠王": 超會撞又會躲!) ---
  if (diff === 'pro') {
    // 3a. Reactive dodge when player is charging or dashing straight at AI!
    const playerThreat =
      (player.dashActiveTimer > 0 && distX < 0.72 && distZ < 1.25) ||
      (player.charge > 0.42 && distX < 0.62 && distZ < 1.15);

    if (playerThreat && ai.aiDodgeCooldown <= 0 && ai.dashCooldown <= 0 && rng() < 0.72) {
      // Sidestep backward/forward out of the shoulder-bump lane + pivot toward center!
      const evadeZ = ai.zOffset > 0 ? -1 : 1;
      const evadeX = Math.abs(ai.x) > scene.roadHalfWidth * 0.55 ? -Math.sign(ai.x) : (ai.x >= player.x ? 0.45 : -0.45);
      inp.dash = { dirX: evadeX, dirZ: evadeZ, power: 0.56 };
      ai.aiDodgeCooldown = 1.65;
      setSpeech(ai, '太慢了啦！閃過！', 1.4);
      return inp;
    }

    // 3b. Occasionally pulls an elementary-school distraction trick back on the player!
    if (ai.trickCooldown <= 0 && distX < 0.85 && player.distractedTimer <= 0 && rng() < dt * 0.12) {
      inp.trick = true;
    }

    // 3c. Aggressive flank & grudge shoulder-bump when player is close or near an edge/obstacle!
    const playerNearDanger = Math.abs(player.x) > scene.roadHalfWidth * 0.46;
    const readyToShove =
      ai.dashCooldown <= 0 &&
      distX < 0.68 &&
      distZ < 1.15 &&
      (ai.grudge >= 68 || (ai.aiAggroTimer <= 0 && (playerNearDanger || rng() < dt * 1.1)));

    if (readyToShove) {
      ai.aiTelegraphTimer = 0.26; // snappy but readable telegraph!
      setSpeech(ai, '抓到破綻！看招！', 1.2);
      return inp;
    }
  } else {
    // BALANCED AI ("實力差不多"): lively rival — occasional charge dodge, quicker counter-shove, and edge pressure!
    if (
      player.charge > 0.68 &&
      distX < 0.6 &&
      distZ < 1.12 &&
      ai.aiDodgeCooldown <= 0 &&
      ai.dashCooldown <= 0 &&
      rng() < 0.32
    ) {
      const evadeZ = ai.zOffset > 0 ? -1 : 1;
      const evadeX = Math.abs(ai.x) > scene.roadHalfWidth * 0.55 ? -Math.sign(ai.x) : (ai.x >= player.x ? 0.35 : -0.35);
      inp.dash = { dirX: evadeX, dirZ: evadeZ, power: 0.48 };
      ai.aiDodgeCooldown = 3.2;
      setSpeech(ai, '欸你想偷撞我喔！', 1.4);
      return inp;
    }

    const playerNearEdge = Math.abs(player.x) > scene.roadHalfWidth * 0.54;
    if (ai.dashCooldown <= 0 && distX < 0.72 && distZ < 1.15) {
      if (ai.grudge >= 80) {
        ai.aiTelegraphTimer = 0.45;
        setSpeech(ai, '受不了了！看我反擠！', 1.5);
        return inp;
      }
      if (ai.aiAggroTimer <= 0 && playerNearEdge && distX < 0.64 && rng() < dt * 1.4) {
        ai.aiTelegraphTimer = 0.45;
        setSpeech(ai, '嘿嘿抓到你靠邊邊！', 1.4);
        return inp;
      }
    }
  }

  // Occasionally throw trash talk back
  if (ai.tauntCooldown <= 0 && rng() < dt * (diff === 'pro' ? 0.2 : 0.15)) {
    inp.taunt = true;
  }

  // --- 4. Obstacle detection & steering ---
  const lookAheadZ = diff === 'pro' ? 38 : 34;
  let dangerX = 0;
  let nearestZ = 999;
  for (const ob of state.obstacles) {
    const dz = ob.z - aiZ;
    const margin = diff === 'pro' ? 0.26 : 0.22;
    if (dz > 3 && dz < lookAheadZ && Math.abs(ob.x - ai.x) < ob.halfWidth + margin && dz < nearestZ) {
      nearestZ = dz;
      dangerX = ob.x;
    }
  }

  if (nearestZ < 999) {
    const dodgeStrength = diff === 'pro' ? 0.96 : (nearestZ > 10 ? 0.74 : 0.42);
    const away = Math.abs(dangerX) > scene.roadHalfWidth * 0.35
      ? -Math.sign(dangerX)
      : (ai.x >= dangerX ? 1 : -1);
    const edgeGuard = diff === 'pro' ? 0.62 : 0.68;
    const preferCenter = Math.abs(ai.x) > scene.roadHalfWidth * edgeGuard ? -Math.sign(ai.x) : away;
    inp.mx = preferCenter * dodgeStrength;
  } else if (diff === 'pro') {
    // Pro AI actively takes the INSIDE lane so it can herd & shoulder-bump the player into the curb/obstacles!
    const insideSide = player.x >= 0 ? -1 : 1;
    const targetX = clamp(
      player.x + insideSide * 0.42,
      -scene.roadHalfWidth * 0.62,
      scene.roadHalfWidth * 0.62
    );
    const dx = targetX - ai.x;
    if (Math.abs(dx) > 0.04) {
      inp.mx = clamp(dx * 2.3, -0.92, 0.92);
    }
  } else {
    // Balanced AI actively jockeys alongside the player while staying safely away from traps
    const preferredSide = ai.x >= player.x ? 1 : -1;
    const targetX = clamp(
      player.x + preferredSide * 0.42,
      -scene.roadHalfWidth * 0.66,
      scene.roadHalfWidth * 0.66
    );
    const dx = targetX - ai.x;
    if (Math.abs(dx) > 0.05) {
      inp.mx = clamp(dx * 1.75, -0.72, 0.72);
    }
  }

  const dzTarget = clamp(
    (diff === 'pro' ? player.zOffset : player.zOffset * 0.72) - ai.zOffset,
    diff === 'pro' ? -0.85 : -0.62,
    diff === 'pro' ? 0.85 : 0.62
  );
  if (Math.abs(dzTarget) > 0.09) inp.mz = dzTarget;

  return inp;
}

function applyWalkerAction(
  w: WalkerState,
  other: WalkerState,
  input: PlayerInput,
  state: SimState,
  dt: number,
  rng: () => number
): void {
  // Cooldowns & timers
  if (w.dashCooldown > 0) w.dashCooldown = Math.max(0, w.dashCooldown - dt);
  if (w.dashActiveTimer > 0) w.dashActiveTimer = Math.max(0, w.dashActiveTimer - dt);
  if (w.invulnTimer > 0) w.invulnTimer = Math.max(0, w.invulnTimer - dt);
  if (w.stunTimer > 0) w.stunTimer = Math.max(0, w.stunTimer - dt);
  if (w.hitFlash > 0) w.hitFlash = Math.max(0, w.hitFlash - dt);
  if (w.tauntCooldown > 0) w.tauntCooldown = Math.max(0, w.tauntCooldown - dt);
  if (w.trickCooldown > 0) w.trickCooldown = Math.max(0, w.trickCooldown - dt);
  if (w.lastPushedTimer > 0) {
    w.lastPushedTimer = Math.max(0, w.lastPushedTimer - dt);
    if (w.lastPushedTimer === 0) w.lastPushedBy = null;
  }
  if (w.distractedTimer > 0) {
    w.distractedTimer = Math.max(0, w.distractedTimer - dt);
    if (w.distractedTimer === 0) w.distractByTrick = null;
  }
  if (w.speechTimer > 0) {
    w.speechTimer = Math.max(0, w.speechTimer - dt);
    if (w.speechTimer === 0) w.speechText = '';
  }
  if (w.wetTimer > 0) w.wetTimer = Math.max(0, w.wetTimer - dt);
  if (w.muddyTimer > 0) w.muddyTimer = Math.max(0, w.muddyTimer - dt);
  if (w.comboTimer > 0) {
    w.comboTimer = Math.max(0, w.comboTimer - dt);
    if (w.comboTimer === 0) w.combo = 0;
  }

  // Smooth squash-and-stretch recovery
  w.squashX += (1 - w.squashX) * Math.min(1, dt * 12);
  w.squashY += (1 - w.squashY) * Math.min(1, dt * 12);

  // One-tap trash talk
  if (input.taunt && w.tauntCooldown <= 0 && w.fallTimer <= 0) {
    w.tauntCooldown = TAUNT_COOLDOWN;
    const line = pick(TRASH_TALK_LINES, rng);
    setSpeech(w, line, 2.0);
    if (state.mode === 'SOLO' && w.id === 'p1') {
      other.grudge = Math.min(100, other.grudge + 12);
    }
    state.events.push({ type: 'taunt', actor: w.id, text: line });
  }

  // One-tap elementary-school distraction trick ("你看那邊有飛碟！")
  if (input.trick && w.trickCooldown <= 0 && w.fallTimer <= 0) {
    w.trickCooldown = TRICK_COOLDOWN;
    const trick = pick(TRICKS, rng);
    const side: -1 | 1 = other.x >= 0 ? 1 : -1;
    setSpeech(w, trick.callerLine, 2.2);
    other.distractedTimer =
      state.mode === 'SOLO'
        ? (state.aiDifficulty === 'pro' ? 1.25 : state.aiDifficulty === 'dumb' ? 2.1 : 1.65)
        : 1.45;
    other.distractByTrick = trick.kind;
    other.aiTelegraphTimer = 0; // cancels AI windup!
    setSpeech(other, trick.victimLine, 1.7);
    state.decoy = {
      kind: trick.kind,
      target: other.id,
      text: trick.decoyTag,
      timer: 1.65,
      duration: 1.65,
      side,
    };
    state.events.push({ type: 'trick', actor: w.id, target: other.id, kind: trick.kind, side });
  }

  // Recovering from roadside trap fall (bush / paddy / ditch)
  if (w.fallTimer > 0) {
    w.fallTimer = Math.max(0, w.fallTimer - dt);
    w.vx *= Math.pow(0.05, dt);
    w.vz *= Math.pow(0.05, dt);
    if (w.fallTimer === 0) {
      const scene = SCENES[state.sceneId];
      // Climb back onto the sidewalk safely
      w.x = w.fallSide * (scene.roadHalfWidth * 0.52);
      w.fallType = 'none';
      w.invulnTimer = 0.85;
      w.squashX = 0.86;
      w.squashY = 1.16;
    }
    return;
  }

  // Charging stationary power
  if (input.charging && w.stunTimer <= 0 && w.dashCooldown <= 0) {
    const prev = w.charge;
    w.charge = Math.min(1, w.charge + CHARGE_RATE * dt);
    if (prev < 1 && w.charge >= 1) {
      state.events.push({ type: 'charge_full', actor: w.id });
    }
    // Crouch visually while charging
    w.squashX = 1.12 + w.charge * 0.1;
    w.squashY = 0.88 - w.charge * 0.08;
  } else if (!input.dash) {
    w.charge = Math.max(0, w.charge - dt * 3.5);
  }

  // Trigger dash / shoulder bump
  if (input.dash && w.stunTimer <= 0 && w.dashCooldown <= 0) {
    const power = clamp(Math.max(input.dash.power, w.charge), 0.3, 1.0);
    let dx = input.dash.dirX;
    let dz = input.dash.dirZ;
    const mag = Math.hypot(dx, dz);
    if (mag < 0.05) {
      // Auto-aim toward opponent if released straight up
      dx = other.x >= w.x ? 1 : -1;
      dz = clamp((other.zOffset - w.zOffset) * 0.35, -0.4, 0.4);
    } else {
      dx /= mag;
      dz /= mag;
    }
    const impulseX = (2.15 + power * 2.15) * dx;
    const impulseZ = (2.4 + power * 1.9) * dz;
    w.vx += impulseX;
    w.vz += impulseZ;
    w.dashCooldown = DASH_COOLDOWN;
    w.dashActiveTimer = 0.24;
    w.dashDirX = dx;
    w.dashPower = power;
    w.charge = 0;
    w.squashX = 1.26;
    w.squashY = 0.8;
    state.events.push({ type: 'dash', actor: w.id, power });
  }

  // Movement: direct finger-on-character 1:1 follow OR 4-way keyboard/AI velocity
  const hasDirectTarget =
    input.targetX !== undefined &&
    input.targetX !== null &&
    input.targetZ !== undefined &&
    input.targetZ !== null &&
    !input.charging &&
    w.dashActiveTimer <= 0;

  if (w.stunTimer <= 0) {
    if (hasDirectTarget) {
      const tx = input.targetX as number;
      const tz = clamp(input.targetZ as number, -Z_LIMIT, Z_LIMIT);
      const desiredVx = clamp((tx - w.x) * 14.5, -5.8, 5.8);
      const desiredVz = clamp((tz - w.zOffset) * 14.5, -6.4, 6.4);
      const blend = Math.min(1, dt * 22);
      w.vx += (desiredVx - w.vx) * blend;
      w.vz += (desiredVz - w.vz) * blend;
    } else {
      const moveScale = input.charging ? 0.18 : 1.0;
      const accelX = 9.2 * moveScale;
      const accelZ = 11.2 * moveScale;
      w.vx += clamp(input.mx, -1, 1) * accelX * dt;
      w.vz += clamp(input.mz, -1, 1) * accelZ * dt;
    }
  }

  // Gentle rubber-band spring only when NOT actively dragging or steering front/back
  if (!hasDirectTarget && Math.abs(input.mz) < 0.05) {
    const springForce = -w.zOffset * 0.42;
    w.vz += springForce * dt;
  }

  // Friction damping
  const dampX = Math.pow(hasDirectTarget ? 0.08 : 0.0022, dt);
  const dampZ = Math.pow(hasDirectTarget ? 0.08 : 0.0018, dt);
  w.vx *= dampX;
  w.vz *= dampZ;

  // Integrate position
  w.x += w.vx * dt;
  w.zOffset += w.vz * dt;

  // Strict bounded walking zone (~3 body lengths front/back)
  if (w.zOffset > Z_LIMIT) {
    w.zOffset = Z_LIMIT;
    if (w.vz > 0) w.vz = -w.vz * 0.25;
  } else if (w.zOffset < -Z_LIMIT) {
    w.zOffset = -Z_LIMIT;
    if (w.vz < 0) w.vz = -w.vz * 0.25;
  }
}

function resolveWalkerToWalker(state: SimState, dt: number): void {
  const p1 = state.p1;
  const p2 = state.p2;
  if (p1.fallTimer > 0 || p2.fallTimer > 0) return;

  // Soft tether on relative depth gap so nobody walks far ahead/behind
  const zDiff = p2.zOffset - p1.zOffset;
  if (Math.abs(zDiff) > MAX_Z_GAP) {
    const pull = (Math.abs(zDiff) - MAX_Z_GAP) * 0.5 * Math.sign(zDiff);
    p1.zOffset += pull;
    p2.zOffset -= pull;
  }

  const dx = p2.x - p1.x;
  const dz = p2.zOffset - p1.zOffset;
  const minX = BODY_RADIUS_X * 2.05;
  const minZ = BODY_RADIUS_Z;

  if (Math.abs(dx) < minX && Math.abs(dz) < minZ) {
    const dir = dx === 0 ? 1 : Math.sign(dx);
    const overlap = minX - Math.abs(dx);
    p1.x -= dir * overlap * 0.52;
    p2.x += dir * overlap * 0.52;

    const p1Bumping = p1.dashActiveTimer > 0;
    const p2Bumping = p2.dashActiveTimer > 0;

    if (p1Bumping && p2Bumping) {
      // Mutual clash! Both bounce apart with sparks
      p1.vx = -dir * 3.1;
      p2.vx = dir * 3.1;
      p1.dashActiveTimer = 0;
      p2.dashActiveTimer = 0;
      p1.squashX = 0.78;
      p2.squashX = 0.78;
      state.hitstop = Math.max(state.hitstop, 0.055);
      state.events.push({ type: 'clash', x: (p1.x + p2.x) * 0.5, z: PLAYER_BASE_Z + (p1.zOffset + p2.zOffset) * 0.5 });
      return;
    }

    if (p1Bumping && !p2Bumping) {
      applyShoulderHit(p1, p2, dir, state);
      return;
    }

    if (p2Bumping && !p1Bumping) {
      applyShoulderHit(p2, p1, -dir, state);
      return;
    }

    // Passive shoulder crowding ("並肩卡位擠人"): moving into the other person nudges them!
    const relVx = p1.vx - p2.vx;
    if (relVx * dir > 0.15) {
      const nudge = Math.min(2.4, relVx * dir) * 1.1;
      p2.vx += dir * nudge * dt * 16;
      p2.lastPushedBy = 'p1';
      p2.lastPushedTimer = 1.4;
    } else if (-relVx * dir > 0.15) {
      const nudge = Math.min(2.4, -relVx * dir) * 1.1;
      p1.vx -= dir * nudge * dt * 16;
      p1.lastPushedBy = 'p2';
      p1.lastPushedTimer = 1.4;
    }
  }
}

function applyShoulderHit(
  attacker: WalkerState,
  victim: WalkerState,
  dir: number,
  state: SimState
): void {
  // Counter-trick humor: if attacker had tricked victim, and victim actually bumped attacker back!
  if (attacker.distractedTimer > 0) {
    // Attacker wasn't distracted; wait: check if VICTIM tricked attacker? No:
    // If attacker was distracted by victim's trick and STILL landed a bump on victim:
    attacker.distractedTimer = 0;
    attacker.distractByTrick = null;
    setSpeech(attacker, '騙不到我咧！反吃一拳！', 1.9);
    state.events.push({ type: 'trick_counter', actor: attacker.id, x: victim.x, z: PLAYER_BASE_Z + victim.zOffset });
  }

  const sneakCrit = victim.distractedTimer > 0;
  const power = attacker.dashPower;
  const critMult = sneakCrit ? 1.48 : 1.0;
  const dumbBonus = state.mode === 'SOLO' && victim.id === 'p2' && state.aiDifficulty === 'dumb' ? 1.24 : 1.0;

  victim.vx = dir * (3.1 + power * 3.1) * critMult * dumbBonus;
  victim.vz += (victim.zOffset - attacker.zOffset) * 0.6;
  victim.stunTimer = sneakCrit ? 0.42 : 0.24;
  victim.hitFlash = 0.16;
  victim.squashX = 0.72;
  victim.squashY = 1.25;
  victim.lastPushedBy = attacker.id;
  victim.lastPushedTimer = 2.1;

  if (sneakCrit) {
    victim.distractedTimer = 0;
    victim.distractByTrick = null;
    setSpeech(victim, '靠腰上當了！！', 1.8);
    setSpeech(attacker, '哈哈哈騙到你了！', 1.7);
    if (state.mode === 'SOLO' && attacker.id === 'p1') {
      registerAttackerScore(attacker, 80, false, true);
    }
  } else if (victim.speechTimer <= 0) {
    setSpeech(
      victim,
      state.mode === 'SOLO' && victim.id === 'p2' && state.aiDifficulty === 'dumb'
        ? '哇哈哈飛出去啦！'
        : '幹嘛擠我啦！',
      1.4
    );
  }

  if (state.mode === 'SOLO' && victim.id === 'p2') {
    const grudgeScale = state.aiDifficulty === 'dumb' ? 0 : state.aiDifficulty === 'pro' ? 1.6 : 1.15;
    victim.grudge = Math.min(100, victim.grudge + Math.round((sneakCrit ? 32 : 16 + power * 14) * grudgeScale));
  }

  // Recoil attacker slightly and end active dash frames
  attacker.vx = -dir * 0.55;
  attacker.dashActiveTimer = 0;
  state.hitstop = Math.max(state.hitstop, sneakCrit ? 0.07 : 0.042);

  state.events.push({
    type: 'bump',
    actor: attacker.id,
    target: victim.id,
    power,
    sneakCrit,
    x: victim.x,
    z: PLAYER_BASE_Z + victim.zOffset,
  });
}

function checkRoadsideTraps(w: WalkerState, other: WalkerState, state: SimState, rng: () => number): void {
  if (w.fallTimer > 0) return;
  const scene = SCENES[state.sceneId];
  const limit = scene.roadHalfWidth;

  if (Math.abs(w.x) <= limit) return;
  // A fast sideways shove can cross the shoulder in one tick. Stop at the
  // post for the obstacle pass instead of awarding a simultaneous mud fall.
  if (scene.id === 'paddy' && w.x > limit && state.obstacles.some(ob =>
    ob.poleSlot !== undefined && Math.abs(ob.z - PLAYER_BASE_Z - w.zOffset) < 1.35
  )) {
    w.x = limit;
    return;
  }
  const side: -1 | 1 = w.x > 0 ? 1 : -1;

  const isFallTrap = scene.trap === 'bush' || scene.trap === 'paddy' || scene.trap === 'ditch';
  if (!isFallTrap) {
    // Curb / MRT wall: hard bounce back; if slammed hard while pushed, deal scrape hit!
    const hardSlam = Math.abs(w.vx) > 2.2 && w.lastPushedBy === other.id && w.invulnTimer <= 0;
    w.x = side * limit;
    w.vx = -side * Math.max(1.2, Math.abs(w.vx) * 0.55);
    if (hardSlam) {
      applyTrapPenalty(w, other, scene.trap, side, state, rng, false);
    }
    return;
  }

  // Roadside Bush / Rice Paddy / Open Drainage Ditch!
  if (w.invulnTimer > 0) {
    w.x = side * (limit - 0.04);
    w.vx = -side * 1.4;
    return;
  }

  w.x = side * (limit + 0.24);
  w.vx = side * 0.4;
  w.fallType = scene.trap;
  w.fallSide = side;
  w.fallTimer = 1.05;
  if (scene.trap === 'bush') w.leafOnHead = true;
  if (scene.trap === 'ditch') {
    w.wetTimer = 8.0; // drenched head-to-toe in ditch water!
    w.muddyTimer = Math.max(w.muddyTimer, 2.2);
  }
  if (scene.trap === 'paddy') {
    w.x = side * 0.86;
    w.muddyTimer = 8.5; // plastered in thick brown rice-paddy mud!
    w.wetTimer = Math.max(w.wetTimer, 5.0);
  }

  applyTrapPenalty(w, other, scene.trap, side, state, rng, true);
}

function applyTrapPenalty(
  victim: WalkerState,
  other: WalkerState,
  trap: TrapKind,
  side: -1 | 1,
  state: SimState,
  rng: () => number,
  isDeepFall: boolean
): void {
  const scene = SCENES[state.sceneId];
  const attacker = victim.lastPushedBy === other.id ? other : (state.mode === 'SOLO' && victim.id === 'p2' ? other : null);
  const sneakCrit = victim.distractedTimer > 0;
  if (sneakCrit) {
    victim.distractedTimer = 0;
    victim.distractByTrick = null;
  }

  victim.invulnTimer = isDeepFall ? 1.3 : 0.7;
  victim.hitFlash = 0.25;
  victim.combo = 0;
  victim.comboTimer = 0;
  victim.aiTelegraphTimer = 0;
  setSpeech(victim, pick(scene.trapLines, rng), 2.3);

  let pts = 0;
  if (attacker) {
    pts = registerAttackerScore(attacker, isDeepFall ? 180 : 95, true, sneakCrit);
  }
  if (state.mode === 'SOLO' && victim.id === 'p2') {
    const grudgeScale = state.aiDifficulty === 'dumb' ? 0 : state.aiDifficulty === 'pro' ? 1.6 : 1.15;
    victim.grudge = Math.min(100, victim.grudge + Math.round(34 * grudgeScale));
  } else {
    victim.hp = Math.max(0, victim.hp - 1);
  }

  state.hitstop = Math.max(state.hitstop, isDeepFall ? 0.068 : 0.04);
  state.events.push({
    type: 'fell_trap',
    victim: victim.id,
    attacker: attacker ? attacker.id : null,
    trap,
    side,
    x: victim.x,
    z: PLAYER_BASE_Z + victim.zOffset,
    points: pts,
  });

  if (isDeepFall) {
    victim.fallTimer = trap === 'paddy' ? MUD_DURATION : 0.66;
    if (trap === 'paddy') setSpeech(victim, '欸欸欸等一下！', MUD_IMPACT);
    triggerSlapstickPause(state, victim, other, side, rng);
  }
}

function spawnObstacles(state: SimState, dt: number, rng: () => number): void {
  state.spawnTimer -= dt;
  if (state.spawnTimer > 0) return;

  const scene = SCENES[state.sceneId];
  const difficulty = Math.min(1, state.elapsed / 110);
  // Relaxed strolling rhythm so players have plenty of time to plot bumps & tricks
  const baseInterval = 2.15 - difficulty * 0.78;
  state.spawnTimer = baseInterval * (0.85 + rng() * 0.35);

  const kind = pick(scene.obstacles, rng);
  let side: -1 | 1 = rng() < 0.5 ? -1 : 1;
  if (state.sceneId === 'paddy' && nearWiredPole(SPAWN_Z, state.distance)) side = -1;
  const first = placeRealisticObstacle(state.nextObstacleId++, kind, state.sceneId, SPAWN_Z, side, rng);
  state.obstacles.push(first);

  // Occasional realistic opposite-side curb pinch after 28s (never overlapping in the middle)
  if (state.elapsed > 28 && rng() < 0.24 + difficulty * 0.16) {
    const secondKind = pick(scene.obstacles, rng);
    const oppSide: -1 | 1 = side === 1 ? -1 : 1;
    const second = placeRealisticObstacle(
      state.nextObstacleId++,
      secondKind,
      state.sceneId,
      SPAWN_Z + 10 + rng() * 8,
      oppSide,
      rng
    );
    if (state.sceneId === 'paddy' && second.side === 1 && nearWiredPole(second.z, state.distance)) return;
    if (Math.abs(second.x - first.x) > first.halfWidth + second.halfWidth + 0.45) {
      state.obstacles.push(second);
    }
  }
}

function checkObstacleCollisions(state: SimState, rng: () => number): void {
  const walkers: [WalkerState, WalkerState] = [state.p1, state.p2];

  for (const ob of state.obstacles) {
    for (let i = 0; i < 2; i++) {
      const w = walkers[i];
      const other = walkers[1 - i];
      if (w.fallTimer > 0 || w.invulnTimer > 0) continue;
      if (w.id === 'p1' && ob.hitP1) continue;
      if (w.id === 'p2' && ob.hitP2) continue;

      const wZ = PLAYER_BASE_Z + w.zOffset;
      if (Math.abs(ob.z - wZ) < 1.35 && Math.abs(ob.x - w.x) < ob.halfWidth + BODY_RADIUS_X * 0.85) {
        if (w.id === 'p1') ob.hitP1 = true;
        else ob.hitP2 = true;

        const spec = OBSTACLE_SPECS[ob.kind];
        const attacker = w.lastPushedBy === other.id || (state.mode === 'SOLO' && w.id === 'p2') ? other : null;
        const sneakCrit = w.distractedTimer > 0;
        if (sneakCrit) {
          w.distractedTimer = 0;
          w.distractByTrick = null;
        }

        const bounceDir = w.x >= ob.x ? 1 : -1;
        w.vx = bounceDir * 2.4;
        w.vz = -1.6;
        w.stunTimer = 0.34;
        w.invulnTimer = 0.85;
        w.hitFlash = 0.22;
        w.squashX = 1.32;
        w.squashY = 0.72;
        w.combo = 0;
        w.comboTimer = 0;
        w.aiTelegraphTimer = 0;
        w.injuryMarks = Math.min(3, w.injuryMarks + 1);
        setSpeech(w, pick(spec.hitLines, rng), 2.1);

        let pts = 0;
        if (attacker) {
          pts = registerAttackerScore(attacker, spec.points, false, sneakCrit);
        }

        if (state.mode === 'SOLO' && w.id === 'p2') {
          const grudgeScale = state.aiDifficulty === 'dumb' ? 0 : state.aiDifficulty === 'pro' ? 1.6 : 1.15;
          w.grudge = Math.min(100, w.grudge + Math.round((sneakCrit ? 36 : 26) * grudgeScale));
        } else {
          w.hp = Math.max(0, w.hp - 1);
        }

        state.hitstop = Math.max(state.hitstop, 0.062);
        state.events.push({
          type: 'hit_obstacle',
          victim: w.id,
          attacker: attacker ? attacker.id : null,
          kind: ob.kind,
          x: ob.x,
          z: ob.z,
          points: pts,
          sneakCrit,
        });

        triggerSlapstickPause(state, w, other, bounceDir, rng);
      }
    }
  }
}

function checkGameOver(state: SimState): void {
  if (state.finished) return;
  // Let the last mud dive finish before the results panel covers it.
  if (state.slapstickTimer > 0 && (state.p1.fallType === 'paddy' || state.p2.fallType === 'paddy')) return;

  if (state.mode === 'SOLO') {
    if (state.p1.hp <= 0) {
      state.finished = true;
      state.winner = null;
      state.events.push({ type: 'gameover', winner: null });
    }
    return;
  }

  // 2P competitive match
  if (state.p1.hp <= 0 || state.p2.hp <= 0) {
    state.finished = true;
    if (state.p1.hp <= 0 && state.p2.hp <= 0) {
      state.winner = state.p1.score >= state.p2.score ? 'p1' : 'p2';
    } else if (state.p2.hp <= 0) {
      state.winner = 'p1';
    } else {
      state.winner = 'p2';
    }
    state.events.push({ type: 'gameover', winner: state.winner });
  }
}

export function stepSim(
  state: SimState,
  rawDt: number,
  p1Input: PlayerInput,
  p2InputRaw?: PlayerInput,
  rng: () => number = Math.random
): void {
  state.events.length = 0;
  if (state.finished) return;

  const dt = Math.min(rawDt, 0.05);
  if (dt <= 0) return;

  if (state.hitstop > 0) {
    state.hitstop = Math.max(0, state.hitstop - dt);
    return;
  }

  // Comedic slapstick beat: walking & obstacle scroll pause while friend laughs and victim clumsily scrambles up!
  if (state.slapstickTimer > 0) {
    state.elapsed += dt;
    state.slapstickTimer = Math.max(0, state.slapstickTimer - dt);
    if (state.decoy) {
      state.decoy.timer -= dt;
      if (state.decoy.timer <= 0) state.decoy = null;
    }

    const scene = SCENES[state.sceneId];
    const walkers: [WalkerState, WalkerState] = [state.p1, state.p2];
    for (let i = 0; i < 2; i++) {
      const w = walkers[i];
      if (w.laughTimer > 0) w.laughTimer = Math.max(0, w.laughTimer - dt);
      if (w.scrambleTimer > 0) {
        w.scrambleTimer = Math.max(0, w.scrambleTimer - dt);
        if (w.scrambleTimer <= (w.fallType === 'paddy' ? 0.23 : 0.62) && !w.scrambleSwitchedLine) {
          w.scrambleSwitchedLine = true;
          setSpeech(w, w.fallType === 'paddy' ? '誰把青蛙黏我頭上？！' : pick(SCRAMBLE_UP_LINES, rng), 1.55);
          w.squashX = 0.86;
          w.squashY = 1.15;
        }
      }
      if (w.fallTimer > 0) {
        const previous = w.fallTimer;
        w.fallTimer = Math.max(0, previous - dt);
        if (w.fallType === 'paddy') {
          const pose = mudPose(w.fallTimer, w.fallSide);
          w.x = pose.x;
          // Keep a close-up fall inside the portrait frame.
          w.zOffset = Math.max(w.zOffset, -Z_LIMIT + (Z_LIMIT + 0.8) * pose.stuck);
          if (previous > MUD_DURATION - MUD_IMPACT && pose.t >= MUD_IMPACT) {
            state.events.push({type: 'mud_impact', victim: w.id, x: w.x, side: w.fallSide, z: PLAYER_BASE_Z + w.zOffset});
            setSpeech(w, '咕嚕咕嚕⋯', 0.55);
          }
        }
        if (w.fallTimer === 0) {
          // Clamber out of bush / rice paddy / ditch onto the edge of the path to dust off
          w.x = w.fallSide * (scene.roadHalfWidth * 0.56);
          w.fallType = 'none';
          w.squashX = 0.86;
          w.squashY = 1.14;
        }
      }
      if (w.hitFlash > 0) w.hitFlash = Math.max(0, w.hitFlash - dt);
      if (w.stunTimer > 0) w.stunTimer = Math.max(0, w.stunTimer - dt);
      if (w.invulnTimer > 0) w.invulnTimer = Math.max(0, w.invulnTimer - dt);
      if (w.speechTimer > 0) {
        w.speechTimer = Math.max(0, w.speechTimer - dt);
        if (w.speechTimer === 0) w.speechText = '';
      }
      w.squashX += (1 - w.squashX) * Math.min(1, dt * 10);
      w.squashY += (1 - w.squashY) * Math.min(1, dt * 10);

      // Brief sprawl slide that settles quickly onto the ground
      const damp = Math.pow(0.008, dt);
      w.vx *= damp;
      w.vz *= damp;
      if (w.fallTimer <= 0) {
        w.x = clamp(w.x + w.vx * dt, -scene.roadHalfWidth * 0.88, scene.roadHalfWidth * 0.88);
        w.zOffset = clamp(w.zOffset + w.vz * dt, -Z_LIMIT, Z_LIMIT);
      }
    }
    if (state.slapstickTimer === 0) checkGameOver(state);
    return;
  }

  state.elapsed += dt;
  // Relaxed walking pace that gradually warms up into a brisk stroll
  state.speed = Math.min(20.5, 13.5 + state.elapsed * 0.065);
  state.distance += state.speed * dt;
  syncWiredPoles(state);

  if (state.decoy) {
    state.decoy.timer -= dt;
    if (state.decoy.timer <= 0) state.decoy = null;
  }

  const p2Input =
    state.mode === 'SOLO'
      ? computeAiInput(state, dt, rng)
      : (p2InputRaw ?? emptyInput());

  applyWalkerAction(state.p1, state.p2, p1Input, state, dt, rng);
  applyWalkerAction(state.p2, state.p1, p2Input, state, dt, rng);

  resolveWalkerToWalker(state, dt);

  checkRoadsideTraps(state.p1, state.p2, state, rng);
  checkRoadsideTraps(state.p2, state.p1, state, rng);

  // Move obstacles toward camera (with realistic walking speed for commuters) and prune in-place
  let writeIdx = 0;
  for (let i = 0; i < state.obstacles.length; i++) {
    const ob = state.obstacles[i];
    if (ob.poleSlot !== undefined) {
      state.obstacles[writeIdx++] = ob;
      continue;
    }
    ob.z -= Math.max(4, state.speed + ob.zSpeedOffset) * dt;
    if (ob.z > 2) {
      state.obstacles[writeIdx++] = ob;
    }
  }
  state.obstacles.length = writeIdx;

  spawnObstacles(state, dt, rng);
  checkObstacleCollisions(state, rng);
  checkGameOver(state);
}

/** Ambient preview step for Title screen (zero damage, cozy side-by-side walking in clear mid-frame). */
export function stepPreview(state: SimState, rawDt: number): void {
  const dt = Math.min(rawDt, 0.05);
  state.elapsed += dt;
  const previewSpeed = 8.5;
  state.distance += previewSpeed * dt;
  syncWiredPoles(state);
  state.p1.x = -0.26 + Math.sin(state.elapsed * 1.1) * 0.05;
  state.p2.x = 0.26 + Math.cos(state.elapsed * 1.05) * 0.05;
  state.p1.zOffset = 6.2 + Math.sin(state.elapsed * 0.8) * 0.14;
  state.p2.zOffset = 6.2 - Math.sin(state.elapsed * 0.8) * 0.14;

  for (let i = 0; i < state.obstacles.length; i++) {
    const ob = state.obstacles[i];
    if (ob.poleSlot !== undefined) continue;
    ob.z -= previewSpeed * dt;
    if (ob.z < 5) {
      ob.z += 120;
    }
  }
}
