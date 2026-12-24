import { mudPose } from './mudFall.ts';
/**
 * Pure math, sun-vector, and character-pose helpers for the Low Sun 3D golden-hour scene.
 * Kept Three.js-free so Node `node:test` can verify kinematics and lighting invariants directly.
 */

export const SCHOOLBOY_HEIGHT_3D = 0.76;

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface LowSunPalette {
  sunDir: Vec3Tuple;
  fogHex: number;
  fogDensity: number;
  sunLightHex: number;
  rimLightHex: number;
  hemiSkyHex: number;
  hemiGroundHex: number;
}

/**
 * Computes a unit-length low-angle golden-hour sun direction vector in Three.js world space
 * (camera looks down -Z, +X is right, +Y is up).
 * Positive azimuthDeg shifts the sun slightly right of road center; elevationDeg sets solar height.
 */
export function computeLowSunDirection(azimuthDeg = 14, elevationDeg = 8.5): Vec3Tuple {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const cosEl = Math.cos(el);
  const x = Math.sin(az) * cosEl;
  const y = Math.sin(el);
  const z = -Math.cos(az) * cosEl;
  const len = Math.hypot(x, y, z) || 1;
  return { x: x / len, y: y / len, z: z / len };
}

/** Canonical Taiwan golden-hour Low Sun lighting & atmosphere preset. */
export const LOW_SUN_PALETTE: LowSunPalette = {
  sunDir: computeLowSunDirection(11, 7.2),
  fogHex: 0xa8a9a1,
  fogDensity: 0.011,
  sunLightHex: 0xffca87,
  rimLightHex: 0xffc670,
  hemiSkyHex: 0x91bce4,
  hemiGroundHex: 0x6a5642,
};

/**
 * Computes deterministic ground-shadow offset vector cast by an object of height `h`
 * away from the low sun (clamped so shadows look dramatic without stretching infinitely).
 */
export function computeCastShadowOffset(sunDir: Vec3Tuple, objectHeight: number): { dx: number; dz: number; length: number } {
  const safeY = Math.max(0.22, sunDir.y);
  const factor = Math.min(3.6, 1 / safeY) * Math.max(0, objectHeight);
  const dx = -sunDir.x * factor;
  const dz = -sunDir.z * factor;
  return { dx, dz, length: Math.hypot(dx, dz) };
}

export interface WalkerPoseInput {
  distance: number;
  elapsed: number;
  vx: number;
  charge: number;
  fallTimer: number;
  fallSide: -1 | 1;
  fallType: string;
  scrambleTimer: number;
  scrambleSide: -1 | 1;
  laughTimer: number;
  slapstickTimer: number;
  isP1: boolean;
  otherX: number;
  selfX: number;
}

export interface WalkerPose3D {
  bodyY: number;
  pitchX: number;
  rollZ: number;
  yawY: number;
  leftLegRotX: number;
  rightLegRotX: number;
  leftArmRotX: number;
  rightArmRotX: number;
  rightArmRotZ: number;
  crouchFactor: number;
}

/**
 * Pure articulated 3D pose solver for a Taiwanese schoolboy walking away from the camera (-Z).
 */
export function computeWalkerPose3D(input: WalkerPoseInput): WalkerPose3D {
  const phaseOffset = input.isP1 ? 0 : Math.PI;
  const isLaughing = input.laughTimer > 0;
  const isScrambling = input.scrambleTimer > 0 && input.fallTimer <= 0;
  const isFalling = input.fallTimer > 0;
  const walking = !isFalling && !isScrambling && !isLaughing && input.slapstickTimer <= 0;

  if (isFalling) {
    if (input.fallType === 'paddy') {
      const m = mudPose(input.fallTimer, input.fallSide);
      return {
        bodyY: m.y - 0.31, pitchX: -0.16*m.land, yawY: m.panic*0.25, rollZ: m.roll,
        leftLegRotX: m.kick*0.68 + m.jump*0.7, rightLegRotX: -m.kick*0.68 - m.jump*0.7,
        leftArmRotX: 1.4*m.panic - m.stuck, rightArmRotX: -1.4*m.panic + m.stuck,
        rightArmRotZ: 1.45 + 0.8*m.panic - 0.85*m.stuck - 1.38*Math.min(1, Math.max(0, (m.t - 1.47)/0.28)),
        crouchFactor: 0,
      };
    }
    const sink = input.fallType === 'ditch' ? -0.24 : -0.05;
    const flail = Math.sin(input.elapsed * 18) * 0.35;
    return {
      bodyY: sink,
      pitchX: -0.85,
      rollZ: input.fallSide * 0.92,
      yawY: input.fallSide * 0.45,
      leftLegRotX: 0.6 + flail,
      rightLegRotX: -0.5 - flail,
      leftArmRotX: -1.1 + flail,
      rightArmRotX: -0.9 - flail,
      rightArmRotZ: 0.35,
      crouchFactor: 0,
    };
  }

  if (isScrambling) {
    const progress = Math.max(0, Math.min(1, 1 - input.scrambleTimer / 1.28));
    if (progress < 0.56) {
      const wobble = Math.sin(input.elapsed * 16) * 0.12;
      return {
        bodyY: -0.14,
        pitchX: -0.42,
        rollZ: input.scrambleSide * (0.28 + wobble),
        yawY: input.scrambleSide * 0.35,
        leftLegRotX: -0.75,
        rightLegRotX: -0.45,
        leftArmRotX: -0.8,
        rightArmRotX: -1.4,
        rightArmRotZ: -0.25,
        crouchFactor: 0.3,
      };
    }
    const riseT = (progress - 0.56) / 0.44;
    return {
      bodyY: -0.14 * (1 - riseT),
      pitchX: -0.32 * (1 - riseT),
      rollZ: Math.sin(riseT * Math.PI * 3) * 0.22 * (1 - riseT * 0.6),
      yawY: input.scrambleSide * 0.25 * (1 - riseT),
      leftLegRotX: -0.35 * (1 - riseT),
      rightLegRotX: 0.2 * (1 - riseT),
      leftArmRotX: -0.4 * (1 - riseT),
      rightArmRotX: -0.4 * (1 - riseT),
      rightArmRotZ: 0,
      crouchFactor: 0.25 * (1 - riseT),
    };
  }

  if (isLaughing) {
    const dir = input.otherX >= input.selfX ? 1 : -1;
    const bounce = Math.abs(Math.sin(input.elapsed * 19));
    return {
      bodyY: bounce * 0.045,
      pitchX: -0.14 - bounce * 0.08,
      rollZ: -dir * (0.06 + bounce * 0.05),
      yawY: -dir * 0.62,
      leftLegRotX: 0.1,
      rightLegRotX: -0.12,
      leftArmRotX: -0.65,
      rightArmRotX: -1.15 - bounce * 0.15,
      rightArmRotZ: dir * 0.45,
      crouchFactor: 0,
    };
  }

  const stridePhase = input.distance * 0.45 + phaseOffset;
  const stride = walking ? Math.sin(stridePhase) : 0;
  // The pelvis is highest when passing over the planted foot.
  const bob = -0.032 * stride * stride;
  const crouch = Math.max(0, Math.min(1, input.charge));
  const leanRoll = Math.max(-0.34, Math.min(0.34, -input.vx * 0.095));
  const yawTurn = Math.max(-0.28, Math.min(0.28, -input.vx * 0.075));

  return {
    bodyY: bob - crouch * 0.055,
    pitchX: -0.06 + crouch * 0.22,
    rollZ: leanRoll + stride * 0.03,
    yawY: yawTurn,
    leftLegRotX: stride * 0.56,
    rightLegRotX: -stride * 0.56,
    leftArmRotX: -stride * 0.48 - crouch * 0.35,
    rightArmRotX: stride * 0.48 - crouch * 0.35,
    rightArmRotZ: crouch * 0.22,
    crouchFactor: crouch,
  };
}

/** Two equal leg segments, with +X rotation moving the thigh toward -Z.
 * A planted sneaker stays flat while the other clears the road. */
export function solveWalkingLeg(phase: number, hipY: number, crouch: number) {
  const swing = Math.max(0, Math.cos(phase));
  const lift = 0.062 * swing * swing * (1 - crouch);
  const forward = 0.116 * Math.sin(phase) * (1 - 0.8 * crouch);
  const down = hipY - 0.041 - lift;
  const bend = Math.acos(Math.min(1, Math.hypot(forward, down) / 0.27));
  const hip = Math.atan2(forward, down) + bend;
  const knee = -2 * bend;
  return { hip, knee, ankle: -hip - knee - lift * 4 };
}

/** Deterministic fast Mulberry32 PRNG for countryside scenery layout. */
export function makeSeededRand(seedInit: number): () => number {
  let a = seedInit >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
