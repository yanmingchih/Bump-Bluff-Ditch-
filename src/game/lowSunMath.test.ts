import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOW_SUN_PALETTE,
  SCHOOLBOY_HEIGHT_3D,
  computeCastShadowOffset,
  computeLowSunDirection,
  computeWalkerPose3D,
  makeSeededRand,
  solveWalkingLeg,
} from './lowSunMath.ts';

describe('Low Sun 3D golden-hour math & walker pose helpers', () => {
  it('normalizes low-sun direction pointing ahead (-Z) and slightly right (+X) above horizon (+Y)', () => {
    const d = computeLowSunDirection(14, 8.5);
    const len = Math.hypot(d.x, d.y, d.z);
    assert.ok(Math.abs(len - 1) < 1e-6, `Expected unit vector, got length ${len}`);
    assert.ok(d.z < -0.9, 'Sun must be ahead of the road (-Z) for backlit asphalt sheen');
    assert.ok(d.y > 0.1 && d.y < 0.25, 'Low sun elevation should stay near golden-hour angle');
    assert.ok(d.x > 0.15 && d.x < 0.35, 'Sun azimuth should sit slightly right of road center');
  });

  it('casts long shadows away from the sun (+Z and -X) proportional to height', () => {
    const s = computeCastShadowOffset(LOW_SUN_PALETTE.sunDir, SCHOOLBOY_HEIGHT_3D);
    assert.ok(s.dx < 0, 'Shadow should stretch toward left (-X) when sun is on the right');
    assert.ok(s.dz > 0, 'Shadow should stretch toward camera (+Z) when sun is ahead');
    assert.ok(s.length > SCHOOLBOY_HEIGHT_3D * 1.5, 'Low sun should produce long golden-hour shadows');
  });

  it('animates alternating legs/arms during walking and crouches while charging', () => {
    const walkA = computeWalkerPose3D({
      distance: 3.5,
      elapsed: 1.0,
      vx: 0,
      charge: 0,
      fallTimer: 0,
      fallSide: 1,
      fallType: 'none',
      scrambleTimer: 0,
      scrambleSide: 1,
      laughTimer: 0,
      slapstickTimer: 0,
      isP1: true,
      otherX: 0.3,
      selfX: -0.3,
    });
    assert.ok(walkA.leftLegRotX * walkA.rightLegRotX <= 0, 'Left and right legs should swing opposite each other');
    assert.ok(walkA.leftLegRotX * walkA.leftArmRotX <= 0, 'Left arm should counterbalance left leg');

    const charged = computeWalkerPose3D({
      distance: 3.5,
      elapsed: 1.0,
      vx: 0,
      charge: 1.0,
      fallTimer: 0,
      fallSide: 1,
      fallType: 'none',
      scrambleTimer: 0,
      scrambleSide: 1,
      laughTimer: 0,
      slapstickTimer: 0,
      isP1: true,
      otherX: 0.3,
      selfX: -0.3,
    });
    assert.ok(charged.bodyY < walkA.bodyY, 'Charging should lower the character into a crouch');
    assert.ok(charged.pitchX > walkA.pitchX, 'Charging should lean torso forward');
  });

  it('sinks character into rice paddy when fallType is paddy', () => {
    const fall = computeWalkerPose3D({
      distance: 10,
      elapsed: 2.0,
      vx: 0,
      charge: 0,
      fallTimer: 0.8,
      fallSide: -1,
      fallType: 'paddy',
      scrambleTimer: 0,
      scrambleSide: -1,
      laughTimer: 0,
      slapstickTimer: 0,
      isP1: false,
      otherX: 0,
      selfX: -1.1,
    });
    assert.ok(fall.bodyY < -0.1, 'Falling into paddy should dip character below road surface');
    assert.ok(Math.abs(fall.rollZ) > 0.7, 'Falling should topple character sideways');
  });

  it('keeps the support foot flat while the other knee bends through a stride', () => {
    for (const crouch of [0, 0.5, 1]) {
      for (let frame = 0; frame < 60; frame++) {
        const phase = frame * Math.PI / 30;
        const hipY = 0.31 - 0.032 * Math.sin(phase) ** 2 - 0.055 * crouch;
        const { hip, knee, ankle } = solveWalkingLeg(phase, hipY, crouch);
        const sole = hipY - 0.135 * (Math.cos(hip) + Math.cos(hip + knee)) - 0.041;
        assert.ok(sole >= -1e-6 && sole <= 0.06201);
        assert.ok(knee <= 0);
        if (Math.cos(phase) <= 0 || crouch === 1) {
          assert.ok(Math.abs(sole) < 1e-6);
          assert.ok(Math.abs(hip + knee + ankle) < 1e-6);
        }
      }
    }
  });

  it('produces deterministic seeded random sequences', () => {
    const r1 = makeSeededRand(2026);
    const r2 = makeSeededRand(2026);
    for (let i = 0; i < 6; i++) {
      assert.equal(r1(), r2());
    }
  });
});
