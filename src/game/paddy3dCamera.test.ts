import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAlignedCameraParams, wrapLoopZ } from './paddy3dCamera';

test('computeAlignedCameraParams aligns 3D ground projection 1:1 with 2D gameplay road coordinates', () => {
  const width = 390;
  const height = 844;
  const horizonY = height * 0.31;
  const groundSpan = height - horizonY;
  const roadHalfPx = 126.75;
  const groundRatio = 0.62;
  const playerBaseZ = 5.6;

  const cam = computeAlignedCameraParams(
    width,
    height,
    horizonY,
    groundSpan,
    roadHalfPx,
    groundRatio,
    playerBaseZ
  );

  // Verify focal length produces exact pixel projection for road edge at player depth and far depth
  for (const wz of [playerBaseZ, 12.0, 28.0]) {
    for (const wx of [-0.92, 0, 0.92]) {
      const expectedSx = width * 0.5 + wx * roadHalfPx * (playerBaseZ / wz);
      const expectedSy = horizonY + groundSpan * groundRatio * (playerBaseZ / wz);

      // Simulate Three.js pinhole projection with setViewOffset(width, height, 0, viewOffsetY, width, height)
      const projectedSx = width * 0.5 + (cam.focalPx * wx) / wz;
      const centerHorizonY = height * 0.5 - cam.viewOffsetY;
      const projectedSy = centerHorizonY + (cam.focalPx * cam.camY) / wz;

      assert.ok(Math.abs(projectedSx - expectedSx) < 1e-6, `sx mismatch at wz=${wz}, wx=${wx}`);
      assert.ok(Math.abs(projectedSy - expectedSy) < 1e-6, `sy mismatch at wz=${wz}, wx=${wx}`);
    }
  }
  assert.ok(cam.fovDeg > 20 && cam.fovDeg < 110, `reasonable vertical fov: ${cam.fovDeg}`);
});

test('wrapLoopZ recycles 3D scenery slots seamlessly across arbitrary walking distances', () => {
  const loopLen = 140;
  const nearZ = 6;
  const z0 = wrapLoopZ(20, 0, loopLen, nearZ);
  assert.equal(z0, -14);

  // Walking 10m forward moves object 10m closer (+10 on Three.js Z axis)
  const z1 = wrapLoopZ(20, 10, loopLen, nearZ);
  assert.equal(z1, -4);

  // Walking past nearZ wraps cleanly back to the far horizon end
  const zWrapped = wrapLoopZ(20, 21, loopLen, nearZ);
  assert.equal(zWrapped, nearZ - (loopLen - 1));

  // Exact full loop returns to starting Z
  const zCycle = wrapLoopZ(20, loopLen * 5, loopLen, nearZ);
  assert.equal(zCycle, z0);
});
