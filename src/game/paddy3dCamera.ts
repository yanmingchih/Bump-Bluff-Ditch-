export interface AlignedCameraParams {
  fovDeg: number;
  camY: number;
  viewOffsetY: number;
  focalPx: number;
}

/**
 * Computes exact Three.js PerspectiveCamera parameters (fov, height, and vertical viewOffset)
 * so that ground points (x = wx, y = 0, z = -wz) project to the exact same screen pixel (sx, sy)
 * as the 2D gameplay overlay's perspective formula:
 *   inv = playerBaseZ / wz
 *   sx  = width * 0.5 + wx * roadHalfPx * inv
 *   sy  = horizonY + groundSpan * groundRatio * inv
 */
export function computeAlignedCameraParams(
  width: number,
  height: number,
  horizonY: number,
  groundSpan: number,
  roadHalfPx: number,
  groundRatio: number,
  playerBaseZ: number
): AlignedCameraParams {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const safeRoadHalfPx = Math.max(1, roadHalfPx);
  const focalPx = safeRoadHalfPx * playerBaseZ;
  const fovRad = 2 * Math.atan((safeH * 0.5) / focalPx);
  const fovDeg = (fovRad * 180) / Math.PI;
  const camY = (groundSpan * groundRatio) / safeRoadHalfPx;
  const viewOffsetY = safeH * 0.5 - horizonY;

  return {
    fovDeg,
    camY,
    viewOffsetY,
    focalPx,
  };
}

/**
 * Wraps a world-space repeating prop depth cleanly into [-farZ, nearZ] as the player walks
 * forward by `distance` meters (positive distance moves scenery toward +Z / viewer).
 */
export function wrapLoopZ(
  slotOffset: number,
  distance: number,
  loopLength: number,
  nearZ = 8
): number {
  if (loopLength <= 0) return -slotOffset;
  const raw = ((slotOffset - distance) % loopLength + loopLength) % loopLength;
  // raw in [0, loopLength) represents distance ahead of nearZ; map to Three.js -Z axis
  return nearZ - raw;
}
