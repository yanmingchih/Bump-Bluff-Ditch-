import { SCENES } from './scenes.ts';
import { wrapLoopZ } from './paddy3dCamera.ts';

// One repeating line of wired poles shared by the server, AI and scenery.
// The concrete base just touches the outside edge of the asphalt.
export const LOOP_LENGTH = 140;
export const NEAR_CLIP_WRAP_Z = 6;
export const POLE_SPACING = 28;
export const POLE_RADIUS = 0.1;
export const POLE_X = SCENES.paddy.roadHalfWidth + 0.09;
export const POLE_SLOTS = Array.from({ length: LOOP_LENGTH / POLE_SPACING }, (_, i) => i * POLE_SPACING);

export function poleDepth(slot: number, distance: number) {
  return -wrapLoopZ(slot, distance, LOOP_LENGTH, NEAR_CLIP_WRAP_Z);
}

// A parked vehicle can spawn beyond the visible loop. Check the infinite row.
export function nearWiredPole(z: number, distance: number) {
  const along = z + distance + NEAR_CLIP_WRAP_Z;
  return Math.abs(along - Math.round(along / POLE_SPACING) * POLE_SPACING) < 3;
}
