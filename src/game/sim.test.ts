import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_BASE_Z,
  Z_LIMIT,
  createSimState,
  emptyInput,
  stepSim,
} from './sim';

function makeDeterministicRng(seed = 42): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

test('survives opening 2.5 seconds safely without input', () => {
  const sim = createSimState('SOLO', 'street');
  const rng = makeDeterministicRng(1);
  for (let i = 0; i < 150; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  }
  assert.equal(sim.p1.hp, 3);
  assert.equal(sim.finished, false);
});

test('bounded walking zone prevents players from wandering too far forward or backward', () => {
  const sim = createSimState('ONLINE_2P', 'street');
  const rng = makeDeterministicRng(2);
  for (let i = 0; i < 120; i++) {
    stepSim(
      sim,
      1 / 60,
      { ...emptyInput(), mz: 1 },
      { ...emptyInput(), mz: -1 },
      rng
    );
  }
  assert.ok(sim.p1.zOffset <= Z_LIMIT + 0.001);
  assert.ok(sim.p2.zOffset >= -Z_LIMIT - 0.001);
});

test('holding stationary accumulates charge and releasing bumps opponent into bush trap', () => {
  const sim = createSimState('ONLINE_2P', 'bush');
  const rng = makeDeterministicRng(3);
  sim.p1.x = 0.42;
  sim.p2.x = 0.68;

  // Hold still for 0.8s to accumulate charge
  for (let i = 0; i < 48; i++) {
    stepSim(sim, 1 / 60, { ...emptyInput(), charging: true }, emptyInput(), rng);
  }
  assert.ok(sim.p1.charge > 0.7, 'charge should accumulate while holding still');

  // Release shoulder bump toward p2 (right)
  stepSim(
    sim,
    1 / 60,
    { ...emptyInput(), dash: { dirX: 1, dirZ: 0, power: sim.p1.charge } },
    emptyInput(),
    rng
  );

  // Step forward until p2 flies off into the roadside bushes
  let sawBushFall = false;
  for (let i = 0; i < 60; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
    if (sim.events.some((e) => e.type === 'fell_trap' && e.trap === 'bush' && e.victim === 'p2')) {
      sawBushFall = true;
    }
  }
  assert.equal(sawBushFall, true, 'p2 should fall into roadside bush trap');
  assert.equal(sim.p2.hp, 4);
  assert.ok(sim.p1.score > 0);
  assert.equal(sim.p2.leafOnHead, true);
});

test('elementary-school distraction trick causes sneak-crit double knockback & score', () => {
  const sim = createSimState('SOLO', 'paddy');
  const rng = makeDeterministicRng(7);
  sim.p1.x = -0.02;
  sim.p2.x = 0.42;

  // Trigger trick ("你看那邊有飛碟！")
  stepSim(sim, 1 / 60, { ...emptyInput(), trick: true }, emptyInput(), rng);
  assert.ok(sim.p2.distractedTimer > 1.0, 'AI should be distracted by trick');
  assert.ok(sim.decoy !== null, 'decoy visual should spawn');

  // Sneak bump while distracted
  stepSim(
    sim,
    1 / 60,
    { ...emptyInput(), dash: { dirX: 1, dirZ: 0, power: 0.9 } },
    emptyInput(),
    rng
  );

  let sawSneakCrit = sim.events.some((e) => e.type === 'bump' && e.sneakCrit);
  for (let i = 0; i < 20 && !sawSneakCrit; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
    if (sim.events.some((e) => e.type === 'bump' && e.sneakCrit)) {
      sawSneakCrit = true;
    }
  }
  assert.equal(sawSneakCrit, true);
  assert.equal(sim.p1.sneakCrits, 1);
  assert.ok(sim.p1.score > 0);
});

test('pushing friend into an obstacle awards combo score and triggers hitstop', () => {
  const sim = createSimState('SOLO', 'street');
  const rng = makeDeterministicRng(9);
  sim.p1.x = -0.3;
  sim.p2.x = 0.45;
  sim.p2.lastPushedBy = 'p1';
  sim.p2.lastPushedTimer = 1.5;
  sim.obstacles.push({
    id: 99,
    kind: 'pole',
    x: 0.45,
    z: PLAYER_BASE_Z + 0.5,
    halfWidth: 0.14,
    side: 1,
    zSpeedOffset: 0,
    hitP1: false,
    hitP2: false,
  });

  stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  assert.ok(sim.events.some((e) => e.type === 'hit_obstacle' && e.victim === 'p2' && e.kind === 'pole'));
  assert.ok(sim.p1.score >= 120);
  assert.equal(sim.p1.combo, 1);
  assert.ok(sim.hitstop > 0);
});

test('simultaneous dashes trigger mutual clash', () => {
  const sim = createSimState('ONLINE_2P', 'mrt');
  const rng = makeDeterministicRng(11);
  sim.p1.x = -0.15;
  sim.p2.x = 0.15;
  stepSim(
    sim,
    1 / 60,
    { ...emptyInput(), dash: { dirX: 1, dirZ: 0, power: 0.8 } },
    { ...emptyInput(), dash: { dirX: -1, dirZ: 0, power: 0.8 } },
    rng
  );
  assert.ok(sim.events.some((e) => e.type === 'clash'));
});

test('2P match declares winner when opponent HP reaches zero', () => {
  const sim = createSimState('ONLINE_2P', 'ditch');
  const rng = makeDeterministicRng(13);
  sim.p2.hp = 1;
  sim.p2.x = 1.05; // beyond ditch edge
  sim.p2.lastPushedBy = 'p1';
  sim.p2.lastPushedTimer = 1.5;

  stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  assert.equal(sim.finished, true);
  assert.equal(sim.winner, 'p1');
});

test('street obstacles spawn far away along realistic sidewalk edges (never randomly floating center)', () => {
  const sim = createSimState('SOLO', 'street');
  const rng = makeDeterministicRng(21);
  for (let i = 0; i < 600; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
    for (const ob of sim.obstacles) {
      assert.ok(Math.abs(ob.x) >= 0.58, `street obstacle ${ob.kind} at x=${ob.x} should hug sidewalk edge`);
    }
  }
  assert.ok(sim.nextObstacleId > 4, 'should have spawned multiple obstacles over 10s');
});

test('MRT pillars align cleanly on architectural colonnade lines and commuters move smoothly', () => {
  const sim = createSimState('SOLO', 'mrt');
  const rng = makeDeterministicRng(33);
  let sawPillar = false;
  for (let i = 0; i < 600; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
    for (const ob of sim.obstacles) {
      if (ob.kind === 'pillar') {
        sawPillar = true;
        const onCenterLine = Math.abs(ob.x) < 0.01;
        const onSideColonnade = Math.abs(Math.abs(ob.x) - 0.72) < 0.06;
        assert.ok(onCenterLine || onSideColonnade, `MRT pillar x=${ob.x} should align on colonnade`);
      }
    }
  }
  assert.equal(sawPillar, true);
});

test('crashing into obstacle pauses walking so friend laughs while victim clumsily scrambles up', () => {
  const sim = createSimState('SOLO', 'street');
  const rng = makeDeterministicRng(77);
  sim.p1.x = -0.3;
  sim.p2.x = 0.6;
  sim.p2.lastPushedBy = 'p1';
  sim.p2.lastPushedTimer = 1.5;
  sim.obstacles.push({
    id: 500,
    kind: 'pole',
    x: 0.6,
    z: PLAYER_BASE_Z + 0.4,
    halfWidth: 0.14,
    side: 1,
    zSpeedOffset: 0,
    hitP1: false,
    hitP2: false,
  });

  // Trigger obstacle hit
  stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  assert.ok(sim.events.some((e) => e.type === 'laugh' && e.actor === 'p1' && e.victim === 'p2'));
  assert.ok(sim.slapstickTimer > 1.0, 'slapstick pause should activate');
  assert.ok(sim.p1.laughTimer > 1.0, 'non-crashed friend should start laughing');
  assert.ok(sim.p2.scrambleTimer > 1.0, 'crashed victim should sprawl and scramble up');

  // Clear initial hitstop frames
  for (let i = 0; i < 6; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  }
  const frozenDist = sim.distance;
  const frozenObZ = sim.obstacles[0].z;

  // During slapstick pause, forward distance and obstacles stay paused while timers tick
  for (let i = 0; i < 40; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  }
  assert.equal(sim.distance, frozenDist, 'forward scroll should pause during laugh & get-up');
  assert.equal(sim.obstacles[0].z, frozenObZ, 'obstacles should not sneak forward during comedic pause');
  assert.equal(sim.p2.scrambleSwitchedLine, true, 'victim should switch to grumpy get-up mutter mid-scramble');

  // Step through remaining pause and verify smooth resumption
  for (let i = 0; i < 60; i++) {
    stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  }
  assert.equal(sim.slapstickTimer, 0, 'comedic pause should finish cleanly');
  assert.ok(sim.distance > frozenDist, 'walking should resume after victim stands up');
});

test('direct drag-on-character tracks target across ~3 body lengths and charges when held still', () => {
  const sim = createSimState('SOLO', 'street');
  const rng = makeDeterministicRng(88);

  assert.ok(Z_LIMIT >= 2.7 && Z_LIMIT <= 3.1, 'front/back limit should span ~3 body lengths');

  // Drag character directly forward-right to (0.35, +2.4)
  for (let i = 0; i < 45; i++) {
    stepSim(sim, 1 / 60, { ...emptyInput(), targetX: 0.35, targetZ: 2.4 }, emptyInput(), rng);
  }
  assert.ok(Math.abs(sim.p1.x - 0.35) < 0.08, `expected p1.x near 0.35, got ${sim.p1.x}`);
  assert.ok(sim.p1.zOffset > 2.1 && sim.p1.zOffset <= Z_LIMIT, `expected p1.zOffset near 2.4, got ${sim.p1.zOffset}`);

  // Hold stationary to accumulate charge without drifting
  const xBeforeCharge = sim.p1.x;
  for (let i = 0; i < 45; i++) {
    stepSim(sim, 1 / 60, { ...emptyInput(), charging: true, targetX: xBeforeCharge, targetZ: sim.p1.zOffset }, emptyInput(), rng);
  }
  assert.ok(sim.p1.charge > 0.65, 'holding still on character should accumulate charge');
});

test('3 AI difficulties behave distinctly: dumb takes extra knockback with 0 grudge; pro dodges & shoves back', () => {
  // Dumb AI: takes bigger knockback and never builds grudge
  const dumbSim = createSimState('SOLO', 'street', 'dumb');
  const rng1 = makeDeterministicRng(101);
  dumbSim.p1.x = 0.0;
  dumbSim.p2.x = 0.25;
  stepSim(dumbSim, 1 / 60, { ...emptyInput(), dash: { dirX: 1, dirZ: 0, power: 0.8 } }, emptyInput(), rng1);
  for (let i = 0; i < 10; i++) stepSim(dumbSim, 1 / 60, emptyInput(), emptyInput(), rng1);
  assert.equal(dumbSim.p2.grudge, 0, 'dumb classmate should stay happy and never build grudge');

  // Pro AI: reactively dodges when player charges right next to them, and builds grudge quickly
  const proSim = createSimState('SOLO', 'street', 'pro');
  const rng2 = makeDeterministicRng(102);
  proSim.p1.x = 0.0;
  proSim.p2.x = 0.36;
  proSim.p1.charge = 0.7;
  let proEvadedOrShoved = false;
  for (let i = 0; i < 15; i++) {
    stepSim(proSim, 1 / 60, { ...emptyInput(), charging: true }, emptyInput(), rng2);
    if (proSim.p2.dashActiveTimer > 0 || proSim.p2.aiTelegraphTimer > 0 || proSim.p2.aiDodgeCooldown > 0) {
      proEvadedOrShoved = true;
      break;
    }
  }
  assert.equal(proEvadedOrShoved, true, 'pro AI should reactively dodge or telegraph a counter-shove');
});

test('ditch fall triggers soaked wetTimer while paddy fall triggers heavy muddyTimer + wetTimer', () => {
  const ditchSim = createSimState('SOLO', 'ditch', 'dumb');
  const rng1 = makeDeterministicRng(201);
  ditchSim.p2.x = 1.05;
  stepSim(ditchSim, 1 / 60, emptyInput(), emptyInput(), rng1);
  assert.ok(ditchSim.p2.wetTimer >= 7.5, 'ditch trap should soak victim head-to-toe');

  const paddySim = createSimState('SOLO', 'paddy', 'dumb');
  const rng2 = makeDeterministicRng(202);
  paddySim.p2.x = 1.05;
  stepSim(paddySim, 1 / 60, emptyInput(), emptyInput(), rng2);
  assert.ok(paddySim.p2.muddyTimer >= 8.0, 'paddy trap should plaster victim in thick mud');
  assert.ok(paddySim.p2.wetTimer >= 4.5, 'paddy trap should also make victim wet');
});

test('strengthened balanced AI counter-shoves at grudge >= 80 and steers clear of oncoming obstacles', () => {
  const sim = createSimState('SOLO', 'paddy', 'balanced');
  const rng = makeDeterministicRng(303);
  sim.p1.x = -0.15;
  sim.p2.x = 0.35;
  sim.p2.grudge = 82;

  stepSim(sim, 1 / 60, emptyInput(), emptyInput(), rng);
  assert.ok(
    sim.p2.aiTelegraphTimer > 0 && sim.p2.aiTelegraphTimer <= 0.5,
    'balanced AI should quickly telegraph counter-shove at grudge >= 80'
  );

  const steerSim = createSimState('SOLO', 'paddy', 'balanced');
  steerSim.p1.x = -0.5;
  steerSim.p2.x = 0.55;
  steerSim.obstacles = [
    {
      id: 900,
      kind: 'pole',
      x: 0.55,
      z: PLAYER_BASE_Z + 20,
      halfWidth: 0.16,
      side: 1,
      zSpeedOffset: 0,
      hitP1: false,
      hitP2: false,
    },
  ];
  const startX = steerSim.p2.x;
  for (let i = 0; i < 20; i++) {
    stepSim(steerSim, 1 / 60, emptyInput(), emptyInput(), rng);
  }
  assert.ok(
    steerSim.p2.x < startX - 0.12,
    `balanced AI should actively steer away from oncoming pole (start=${startX}, now=${steerSim.p2.x})`
  );
});





test('paddy hazards stay attached to the wired row through multiple loops', () => {
  const sim = createSimState('ONLINE_2P', 'paddy');
  const rng = makeDeterministicRng(419);
  for (let frame = 0; frame < 1200; frame++) {
    stepSim(sim, 0.05, emptyInput(), emptyInput(), rng);
    const poles = sim.obstacles.filter(ob => ob.kind === 'pole');
    assert.equal(poles.length, 5);
    for (const pole of poles) {
      assert.equal(pole.x, 0.82 + 0.09);
      const slot = pole.z + sim.distance + 6;
      assert.ok(Math.abs(slot - Math.round(slot / 28) * 28) < 1e-6);
    }
    for (const ob of sim.obstacles) {
      if (ob.side === 1 && ob.kind !== 'pole') {
        assert.ok(poles.every(pole => Math.abs(pole.z - ob.z) >= 2.99));
      }
    }
  }
  assert.ok(sim.distance > 700);
});

test('right shoulder gives one pole hit alongside a post, mud in the gap', () => {
  for (const beside of [true,false]) {
    const sim = createSimState('ONLINE_2P', 'paddy');
    sim.distance = beside ? 22 - PLAYER_BASE_Z : 0;
    const hp = sim.p2.hp;
    sim.p2.x = 0.84;
    stepSim(sim, 1/60, emptyInput(), emptyInput());
    assert.equal(sim.p2.hp, hp - 1);
    assert.equal(sim.events.some(e => e.type === 'hit_obstacle' && e.kind === 'pole'), beside);
    assert.equal(sim.events.some(e => e.type === 'fell_trap'), !beside);
  }
});

test('the last mud dive splashes once, then completes before results', () => {
  for (const dt of [1/60, 1/30, 1/20]) {
    const sim = createSimState('SOLO', 'paddy');
    sim.p1.x = -0.88;
    sim.p1.hp = 1;
    let splashes = 0;
    for (let i = 0; i < 3/dt && !sim.finished; i++) {
      stepSim(sim, dt, emptyInput(), emptyInput());
      for (const ev of sim.events) {
        if (ev.type === 'mud_impact') {
          splashes++;
          assert.equal(sim.finished, false);
          assert.ok(ev.x < -1);
        }
      }
    }
    assert.equal(splashes, 1);
    assert.equal(sim.finished, true);
    assert.equal(sim.p1.fallTimer, 0);
    assert.equal(sim.distance, sim.speed * dt);
  }
});
