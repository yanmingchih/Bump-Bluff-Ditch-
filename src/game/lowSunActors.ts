import { mudPose, MUD_IMPACT, MUD_RELEASE } from './mudFall';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  SCHOOLBOY_HEIGHT_3D,
  computeCastShadowOffset,
  computeWalkerPose3D,
  solveWalkingLeg,
  makeSeededRand,
  type Vec3Tuple,
} from './lowSunMath';
import { applyLowSunRimLight } from './lowSunShaders';
import type { PbrMaterialMaps } from './pbrTextureTools';
import type { ObstacleKind } from './scenes';
import type { SimState, WalkerState } from './sim';

interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
}

export interface SchoolboyRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  leftLeg: LegRig;
  rightLeg: LegRig;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  headGroup: THREE.Group;
  packGroup: THREE.Group;
  frog: THREE.Mesh;
  groundShadow: THREE.Mesh;
  mudTintMats: Array<{ mat: THREE.MeshStandardMaterial; baseColor: THREE.Color; baseRoughness: number }>;
  wetTintMats: Array<{ mat: THREE.MeshStandardMaterial; baseColor: THREE.Color; baseRoughness: number }>;
  disposables: Array<THREE.BufferGeometry | THREE.Material>;
}

const _mudColor = new THREE.Color(0x523920);
const _wetDark = new THREE.Color(0x1f2f40);
const _flashWhite = new THREE.Color(0xffffff);

function makeSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 14, 24, 0.72)');
  grad.addColorStop(0.55, 'rgba(10, 14, 24, 0.36)');
  grad.addColorStop(1, 'rgba(10, 14, 24, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let sharedShadowTex: THREE.CanvasTexture | null = null;
function getSharedShadowTex(): THREE.CanvasTexture {
  if (!sharedShadowTex) sharedShadowTex = makeSoftShadowTexture();
  return sharedShadowTex;
}

/**
 * Builds a grounded elongated sunset shadow quad stretching away from `sunDir`.
 * Works seamlessly on both hardware WebGL and SwiftShader software WebGL!
 */
export function createDirectionalShadowPlane(
  sunDir: Vec3Tuple,
  width: number,
  objectHeight: number,
  opacity = 0.62
): { mesh: THREE.Mesh; geo: THREE.PlaneGeometry; mat: THREE.MeshBasicMaterial } {
  const cast = computeCastShadowOffset(sunDir, objectHeight);
  const length = Math.max(width * 1.15, cast.length * 0.92);
  const geo = new THREE.PlaneGeometry(width, length);
  geo.rotateX(-Math.PI / 2);
  // Shift geometry forward along +Z so origin sits at object base and shadow stretches away from sun
  const angle = Math.atan2(cast.dx, cast.dz);
  geo.translate(0, 0, length * 0.42);
  geo.rotateY(angle);

  const mat = new THREE.MeshBasicMaterial({
    map: getSharedShadowTex(),
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.008;
  mesh.renderOrder = 2;
  return { mesh, geo, mat };
}

/**
 * Builds an articulated 3D Taiwanese elementary schoolboy (`p1` orange backpack, `p2` blue backpack)
 * facing down -Z (behind-the-back POV) with woven fabric PBR normal/roughness maps and golden-hour rim lighting.
 * Total standing height = SCHOOLBOY_HEIGHT_3D (0.76 world units).
 */
export function createSchoolboyRig(
  variant: 'p1' | 'p2',
  sunDir: Vec3Tuple,
  fabricMaps?: PbrMaterialMaps
): SchoolboyRig {
  const isP1 = variant === 'p1';
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  const mudTintMats: SchoolboyRig['mudTintMats'] = [];
  const wetTintMats: SchoolboyRig['wetTintMats'] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const makeMat = (
    colorHex: number,
    roughness: number,
    rim = 0.55,
    flags: { mud?: boolean; wet?: boolean; metalness?: number; cloth?: boolean } = {}
  ): THREE.MeshStandardMaterial => {
    const mat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness,
        metalness: flags.metalness ?? 0.04,
        ...(flags.cloth && fabricMaps
          ? {
              map: fabricMaps.map,
              normalMap: fabricMaps.normalMap,
              normalScale: new THREE.Vector2(0.85, 0.85),
              roughnessMap: fabricMaps.roughnessMap,
            }
          : {}),
      }),
      sunDir,
      rim
    );
    disposables.push(mat);
    if (flags.mud) {
      mudTintMats.push({ mat, baseColor: new THREE.Color(colorHex), baseRoughness: roughness });
    }
    if (flags.wet || flags.mud) {
      wetTintMats.push({ mat, baseColor: new THREE.Color(colorHex), baseRoughness: roughness });
    }
    return mat;
  };

  const skinMat = makeMat(0xe8b996, 0.62, 0.5, { mud: true, wet: true });
  const hairMat = makeMat(0x211b19, 0.82, 0.32, { wet: true });
  const shirtMat = makeMat(isP1 ? 0xf2ede4 : 0xe9eef4, 0.84, 0.58, { mud: true, wet: true, cloth: true });
  const shortsMat = makeMat(isP1 ? 0x1d2b44 : 0x223042, 0.86, 0.42, { mud: true, wet: true, cloth: true });
  const sockMat = makeMat(0xebe9e3, 0.84, 0.4, { mud: true, cloth: true });
  const shoeMat = makeMat(isP1 ? 0xc93b2b : 0x28559a, 0.52, 0.48, { mud: true });
  const soleMat = makeMat(0xe5e2da, 0.72, 0.3, { mud: true });
  const packMainMat = makeMat(isP1 ? 0xe05d1e : 0x2568c7, 0.72, 0.72, { mud: true, wet: true, cloth: true });
  const packAccentMat = makeMat(isP1 ? 0x9c370b : 0x164180, 0.68, 0.52, { wet: true, cloth: true });
  const strapMat = makeMat(0x23262e, 0.76, 0.35, { cloth: true });
  const headbandMat = makeMat(0xf97316, 0.62, 0.62, { cloth: true });

  const root = new THREE.Group();

  // Long directional sunset shadow on road
  const shadow = createDirectionalShadowPlane(sunDir, 0.34, SCHOOLBOY_HEIGHT_3D, 0.64);
  disposables.push(shadow.geo, shadow.mat);
  root.add(shadow.mesh);
  const contactGeo = trackGeo(new THREE.PlaneGeometry(0.39, 0.26));
  contactGeo.rotateX(-Math.PI / 2);
  const contact = new THREE.Mesh(contactGeo, shadow.mat);
  contact.position.y = 0.009;
  shadow.mesh.add(contact);

  // Body pivot around hips (y = 0.31)
  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.31;
  root.add(bodyPivot);

  function sculpt(rings: number[][], depth = 1, folds = 0) {
    const geo = trackGeo(new THREE.LatheGeometry(rings.map(([y,r]) => new THREE.Vector2(r,y)), 16));
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const a = Math.atan2(pos.getZ(i), pos.getX(i));
      const wrinkle = 1 + folds * Math.sin(7*a + 18*y) * Math.cos(y*41);
      pos.setXYZ(i, pos.getX(i)*wrinkle, y, pos.getZ(i)*depth*wrinkle);
    }
    geo.computeVertexNormals();
    return geo;
  }

  const thighGeo = sculpt([[-0.119,0],[-0.119,0.048],[-0.115,0.052],[-0.108,0.05],[-0.04,0.052],[0.026,0.045]],1.12,0.05);
  const calfGeo = sculpt([[-0.13,0.018],[-0.077,0.024],[-0.045,0.03],[-0.012,0.029],[0.015,0.031],[0.04,0.026]],1.12);
  const sockGeo = sculpt([[-0.14,0.021],[-0.093,0.024],[-0.08,0.029],[-0.073,0.029],[-0.073,0.023]]);
  const shoeGeo = trackGeo(new RoundedBoxGeometry(0.063,0.047,0.115,2,0.021));
  const soleGeo = trackGeo(new RoundedBoxGeometry(0.067,0.016,0.122,1,0.008));
  const shoePos = shoeGeo.attributes.position;
  for (let i=0; i<shoePos.count; i++) {
    const toe = Math.max(0, -shoePos.getZ(i) / 0.058);
    shoePos.setY(i, shoePos.getY(i) - toe * (shoePos.getY(i)+0.016)*0.51);
  }
  shoeGeo.computeVertexNormals();
  const buildLeg = (side: number): LegRig => {
    const hip = new THREE.Group(), knee = new THREE.Group(), ankle = new THREE.Group();
    hip.position.x = side * 0.052;
    knee.position.y = ankle.position.y = -0.135;
    const shorts = new THREE.Mesh(thighGeo, shortsMat);
    const calf = new THREE.Mesh(calfGeo, skinMat);
    const shoe = new THREE.Mesh(shoeGeo, shoeMat);
    const sole = new THREE.Mesh(soleGeo, soleMat);
    shorts.castShadow = calf.castShadow = shoe.castShadow = true;
    shoe.position.set(0,-0.004,-0.02);
    sole.position.set(0,-0.033,-0.02);
    ankle.add(shoe, sole);
    knee.add(calf, new THREE.Mesh(sockGeo,sockMat), ankle);
    hip.add(shorts,knee);
    bodyPivot.add(hip);
    return {hip,knee,ankle};
  };
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // Rounded pelvis / shorts waistband
  const pelvis = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.068, 0.068, 6, 12)), shortsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.scale.set(0.85, 1, 0.82);
  pelvis.position.y = 0.022;
  pelvis.castShadow = true;
  bodyPivot.add(pelvis);

  // Sculpted organic torso (crisp Taiwanese short-sleeve elementary uniform shirt)
  const torso = new THREE.Mesh(sculpt([
    [0.032,0.088],[0.046,0.102],[0.051,0.099],[0.064,0.104],[0.081,0.096],
    [0.093,0.098],[0.12,0.091],[0.18,0.096],[0.244,0.112],[0.261,0.11],[0.288,0.046]
  ],0.65,0.045), shirtMat);
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Shirt collar
  const collar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.052, 0.066, 0.036, 12)), shirtMat);
  collar.position.y = 0.28;
  bodyPivot.add(collar);

  // Sculpted rounded 3D Backpack on the boy's back (+Z faces camera!)
  const packGroup = new THREE.Group();
  packGroup.position.set(0, 0.168, 0.084);
  bodyPivot.add(packGroup);

  const packBody = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.171,0.219,0.098,3,0.044)),packMainMat);
  packBody.castShadow = true;
  packGroup.add(packBody);
  const packPocket = new THREE.Mesh(trackGeo(new RoundedBoxGeometry(0.146,0.092,0.05,2,0.024)), packAccentMat);
  packPocket.position.set(0,-0.044,0.047);
  packGroup.add(packPocket);

  // Bake small rigid details of the same finish into one mesh per material.
  const trim: THREE.BufferGeometry[] = [];
  const reflectors: THREE.BufferGeometry[] = [];
  const handle = new THREE.TorusGeometry(0.022,0.005,5,12,Math.PI);
  trim.push(handle.toNonIndexed().translate(0,0.104,0));
  handle.dispose();
  for (const sign of [-1,1]) {
    trim.push(new RoundedBoxGeometry(0.025,0.136,0.14,1,0.012).translate(sign*0.077,0.037,-0.068));
    trim.push(new RoundedBoxGeometry(0.028,0.075,0.062,1,0.011).translate(sign*0.083,-0.049,0.003));
  }
  trim.push(new RoundedBoxGeometry(0.128,0.006,0.006,1,0.002).translate(0,-0.022,0.071));
  reflectors.push(new RoundedBoxGeometry(0.092,0.01,0.004,1,0.002).translate(0,-0.059,0.072));
  reflectors.push(new RoundedBoxGeometry(0.009,0.023,0.005,1,0.002).translate(0.044,-0.032,0.075));
  reflectors.push(new RoundedBoxGeometry(0.038,0.024,0.004,1,0.002).translate(0,0.048,0.05));
  packGroup.add(new THREE.Mesh(trackGeo(mergeGeometries(trim)),strapMat));
  packGroup.add(new THREE.Mesh(trackGeo(mergeGeometries(reflectors)),makeMat(0xffe7b4,0.42,0.25)));
  for (const part of [...trim,...reflectors]) part.dispose();

  // Articulated Arms
  const buildArm = (side: -1 | 1): THREE.Group => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.125, 0.248, 0);

    // Short uniform sleeve
    const sleeve = new THREE.Mesh(sculpt([[-0.057,0.026],[-0.056,0.046],[-0.05,0.047],[-0.045,0.044],[0.01,0.042],[0.044,0.033],[0.055,0.017],[0.056,0]],1.04,0.055), shirtMat);
    sleeve.position.y = -0.038;
    sleeve.rotation.z = side * 0.14;
    sleeve.castShadow = true;
    shoulder.add(sleeve);

    // Forearm
    const forearm = new THREE.Mesh(sculpt([[-0.075,0.016],[-0.054,0.018],[-0.012,0.024],[0.018,0.026],[0.04,0.024],[0.07,0.027]]), skinMat);
    forearm.position.set(side * 0.012, -0.132, -0.023);
    forearm.rotation.x = 0.26;
    forearm.castShadow = true;
    shoulder.add(forearm);

    // Hand
    const hand = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.026, 8, 8)), skinMat);
    hand.scale.set(0.68,1.18,0.88);
    hand.position.set(side * 0.014, -0.201, -0.041);
    shoulder.add(hand);

    return shoulder;
  };

  const leftArmPivot = buildArm(-1);
  const rightArmPivot = buildArm(1);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Head & Hair (total height reaches y = 0.31 + 0.365 + 0.085 = 0.76!)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.365, 0);
  bodyPivot.add(headGroup);

  const neck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.048, 10)), skinMat);
  neck.position.y = -0.06;
  headGroup.add(neck);

  const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.078, 14, 12)), skinMat);
  head.scale.set(0.96, 1.05, 0.98);
  head.castShadow = true;
  headGroup.add(head);

  // Ears (very recognizable from behind-the-back POV!)
  for (const ex of [-0.074, 0.074]) {
    const ear = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.018, 8, 8)), skinMat);
    ear.scale.set(0.55, 1.05, 0.8);
    ear.position.set(ex, -0.005, 0.004);
    headGroup.add(ear);
  }

  // A low hairline at the nape, swept crown and irregular locks. Bake the
  // highlights into vertex colors, keeping all the hair in one opaque draw.
  const random = makeSeededRand(isP1 ? 310 : 415);
  const cap = new THREE.SphereGeometry(0.084, 24, 13, 0, Math.PI*2, 0, Math.PI*0.71);
  const locks = [cap.toNonIndexed().scale(0.98,1.03,1.035).translate(0,0.005,0.002)];
  cap.dispose();
  for (let i = 0; i < 64; i++) {
    const az = i * 2.4;
    const polar = 0.18 + 1.86 * Math.sqrt(random());
    const r = 0.08 * Math.sin(polar);
    const tuft = new THREE.SphereGeometry(1, 6, 4);
    const lock = tuft.toNonIndexed();
    tuft.dispose();
    lock.scale(0.011 + 0.008*random(),0.025 + 0.014*random(),0.012)
      .rotateZ((isP1 ? 0.4 : -0.48) + random()*0.22)
      .rotateX(polar - Math.PI/2)
      .rotateY(az)
      .translate(r*Math.sin(az), 0.006 + 0.085*Math.cos(polar), r*Math.cos(az));
    locks.push(lock);
  }
  const hair = trackGeo(mergeGeometries(locks));
  const shades = new Float32Array(hair.attributes.position.count * 3);
  let cursor = 0;
  for (const lock of locks) {
    const count = lock.attributes.position.count*3;
    shades.fill(0.54 + random()*0.88, cursor, cursor + count);
    cursor += count;
    lock.dispose();
  }
  hair.setAttribute('color', new THREE.BufferAttribute(shades, 3));
  hairMat.vertexColors = true;
  const haircut = new THREE.Mesh(hair,hairMat);
  haircut.castShadow = true;
  headGroup.add(haircut);

  // Signature orange sports headband for P1 so local player pops instantly against sunset!
  if (isP1) {
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.085, 0.009, 8, 18)), headbandMat);
    band.rotation.x = Math.PI / 2 + 0.14;
    band.position.set(0, 0.024, 0.004);
    headGroup.add(band);
  }

  // A tiny stowaway emerges with the victim. One vertex-colored mesh.
  const pieces: THREE.BufferGeometry[] = [];
  const frogPart = (c: number,x: number,y: number,z: number,w: number,h: number,d: number) => {
    const piece = new THREE.SphereGeometry(1,10,6).scale(w,h,d).translate(x,y,z);
    const rgb = new THREE.Color(c);
    const colors = new THREE.BufferAttribute(new Float32Array(piece.attributes.position.count*3),3);
    for (let i=0; i<colors.count; i++) colors.setXYZ(i,rgb.r,rgb.g,rgb.b);
    piece.setAttribute('color',colors);
    pieces.push(piece);
  };
  frogPart(0x74c830,0,0.033,0,0.079,0.048,0.055);
  frogPart(0xffeea5,0,0.02,0.027,0.056,0.024,0.034);
  for (const dir of [-1,1]) {
    frogPart(0x469c22,dir*0.067,0.014,0,0.032,0.025,0.038);
    frogPart(0xfaffdb,dir*0.038,0.073,0.022,0.029,0.03,0.027);
    frogPart(0x172311,dir*0.038,0.073,0.045,0.014,0.019,0.009);
  }
  const frogMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  disposables.push(frogMat);
  const frog = new THREE.Mesh(trackGeo(mergeGeometries(pieces)),frogMat);
  for (const part of pieces) part.dispose();
  frog.visible = false;
  headGroup.add(frog);

  return {
    root,
    bodyPivot,
    leftLeg,
    rightLeg,
    leftArmPivot,
    rightArmPivot,
    headGroup,
    packGroup,
    frog,
    groundShadow: shadow.mesh,
    mudTintMats,
    wetTintMats,
    disposables,
  };
}

/** Updates a 3D schoolboy rig to match SimState's live physics, animations, squash/stretch, and wet/mud FX. */
export function updateSchoolboyRig(
  rig: SchoolboyRig,
  w: WalkerState,
  other: WalkerState,
  state: SimState,
  playerBaseZ: number
): void {
  const mud = w.fallType === 'paddy' && w.fallTimer > 0 ? mudPose(w.fallTimer, w.fallSide) : null;
  const isP1 = w.id === 'p1';
  const wz = playerBaseZ + w.zOffset;
  const pose = computeWalkerPose3D({
    distance: state.distance,
    elapsed: state.elapsed,
    vx: w.vx,
    charge: w.charge,
    fallTimer: w.fallTimer,
    fallSide: w.fallSide,
    fallType: w.fallType,
    scrambleTimer: w.scrambleTimer,
    scrambleSide: w.scrambleSide,
    laughTimer: w.laughTimer,
    slapstickTimer: state.slapstickTimer,
    isP1,
    otherX: other.x,
    selfX: w.x,
  });

  // Charge vibration + wet shiver
  const chargeShake = w.charge > 0.45 ? Math.sin(state.elapsed * 55) * w.charge * 0.008 : 0;
  const wetShiver = w.wetTimer > 0 && w.fallTimer <= 0 ? Math.sin(state.elapsed * 42 + (isP1 ? 0 : 2)) * 0.005 : 0;

  rig.root.position.set(w.x + chargeShake + wetShiver, 0, -wz);

  // Invulnerability flicker
  const showFrog = state.sceneId === 'paddy' && w.muddyTimer > 5.4 && (!mud || mud.t > MUD_RELEASE);
  const blink = !showFrog && w.invulnTimer > 0 && Math.floor(w.invulnTimer * 16) % 2 === 0 && w.fallTimer <= 0 && w.scrambleTimer <= 0;
  rig.bodyPivot.visible = !blink;

  // Apply articulated pose + squash/stretch
  rig.bodyPivot.position.y = 0.31 + pose.bodyY;
  const pitch = pose.pitchX - 0.44 * pose.crouchFactor;
  rig.bodyPivot.rotation.set(pitch, pose.yawY, pose.rollZ);
  rig.bodyPivot.scale.set(w.squashX, w.squashY, 1);

  // Keep straps close to the shoulders while the bag bobs with each step.
  const stride = pose.leftLegRotX - pose.rightLegRotX;
  rig.packGroup.position.y = 0.168 + Math.abs(stride) * 0.009;
  rig.packGroup.rotation.z = stride * 0.052;
  const walking = w.fallTimer <= 0 && w.scrambleTimer <= 0 && w.laughTimer <= 0 && state.slapstickTimer <= 0;
  const phase = state.distance * 0.45 + (isP1 ? 0 : Math.PI);
  for (const leg of [rig.leftLeg, rig.rightLeg]) {
    const left = leg === rig.leftLeg;
    if (walking) {
      const hipY = rig.bodyPivot.position.y + Math.sin(pose.rollZ) * leg.hip.position.x;
      const angles = solveWalkingLeg(phase + (left ? 0 : Math.PI), hipY, pose.crouchFactor);
      leg.hip.rotation.x = angles.hip - pitch;
      leg.knee.rotation.x = angles.knee;
      leg.ankle.rotation.x = angles.ankle;
    } else {
      leg.hip.rotation.x = left ? pose.leftLegRotX : pose.rightLegRotX;
      leg.knee.rotation.x = leg.ankle.rotation.x = 0;
    }
  }
  const split = mud ? mud.stuck*0.58 + mud.jump*0.7 : 0;
  rig.leftLeg.hip.rotation.z = -split;
  rig.rightLeg.hip.rotation.z = split;
  rig.leftArmPivot.rotation.z = mud ? -pose.rightArmRotZ : 0;
  if (mud) {
    rig.bodyPivot.scale.set(1 + mud.land*0.27,1 - mud.land*0.24,1);
    rig.leftLeg.knee.rotation.x = -0.55 * (mud.stuck + mud.kick);
    rig.rightLeg.knee.rotation.x = -0.55 * (mud.stuck - mud.kick);
  }
  rig.frog.visible = showFrog;
  if (rig.frog.visible) {
    const hop = Math.max(0, 5.8 - w.muddyTimer) / 0.4;
    rig.frog.position.set(-hop*0.65,0.092 + 0.018*Math.abs(Math.sin(state.elapsed*12)) + hop*(1-hop)*1.18,0);
    rig.frog.scale.setScalar(Math.min(1,(w.muddyTimer - 5.4)*6));
  }
  rig.leftArmPivot.rotation.x = pose.leftArmRotX;
  rig.rightArmPivot.rotation.x = pose.rightArmRotX;
  rig.rightArmPivot.rotation.z = pose.rightArmRotZ;

  // Look subtly toward rival when laughing or distracted
  rig.headGroup.rotation.y = w.distractedTimer > 0 ? Math.sin(state.elapsed * 10) * 0.45 : 0;

  // Shadow scales smoothly when tumbling or sinking into paddy
  const shadowVis = w.fallType !== 'paddy' || w.fallTimer <= 0;
  rig.groundShadow.visible = shadowVis;
  rig.groundShadow.scale.setScalar(w.scrambleTimer > 0 || w.fallTimer > 0 ? 1.25 : 1.0);

  // Live wet / muddy / hitFlash material response
  const mudAmt = mud && mud.t < MUD_IMPACT ? 0 : Math.min(0.62, w.muddyTimer * 0.21);
  const wetAmt = mud && mud.t < MUD_IMPACT ? 0 : w.wetTimer > 0 ? Math.min(0.45, (w.wetTimer / 3.0) * 0.45) : 0;
  const flashAmt = w.hitFlash > 0 ? Math.min(0.55, w.hitFlash * 2.4) : 0;

  // Restore the original material before each tint, including socks and shoes.
  for (const entry of rig.wetTintMats) {
    entry.mat.color.copy(entry.baseColor);
    if (wetAmt > 0) entry.mat.color.lerp(_wetDark, wetAmt);
    entry.mat.roughness = Math.max(0.18, entry.baseRoughness - wetAmt * 0.48);
  }
  for (const entry of rig.mudTintMats) {
    if (mudAmt > 0) {
      entry.mat.color.lerp(_mudColor, mudAmt);
      entry.mat.roughness = Math.min(0.92, entry.mat.roughness + mudAmt * 0.25);
    }
    if (flashAmt > 0) {
      entry.mat.color.lerp(_flashWhite, flashAmt);
    }
  }
}

export interface ObstacleMeshBundle {
  group: THREE.Group;
  disposables: Array<THREE.BufferGeometry | THREE.Material>;
}

/**
 * Builds 100% full-3D composite Taiwanese countryside obstacles (ZERO flat cutout cards!):
 * - `cart`: Iconic Taiwanese sky-blue flatbed farm truck (`小發財車`) with glowing red taillights & cargo crates
 * - `cone`: Safety-orange traffic cone with dual reflective silver bands
 */
export function createObstacleMesh3D(
  kind: Exclude<ObstacleKind, 'pole'>,
  sunDir: Vec3Tuple
): ObstacleMeshBundle {
  const group = new THREE.Group();
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const makeMat = (
    colorHex: number,
    roughness: number,
    metalness = 0.08,
    rim = 0.52,
    emissiveHex?: number,
    emissiveIntensity = 0
  ): THREE.MeshStandardMaterial => {
    const mat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness,
        metalness,
        emissive: emissiveHex ?? 0x000000,
        emissiveIntensity,
      }),
      sunDir,
      rim
    );
    disposables.push(mat);
    return mat;
  };

  if (kind === 'cart') {
    // Iconic Taiwanese Sky-Blue Mini Farm Truck ("中華菱利 / 小發財車") parked on road shoulder
    const truckBlue = makeMat(0x2876c4, 0.36, 0.25, 0.68);
    const truckDarkBlue = makeMat(0x1b4f85, 0.42, 0.2, 0.5);
    const glassMat = makeMat(0x162231, 0.12, 0.65, 0.9);
    const tireMat = makeMat(0x18191d, 0.85, 0.05, 0.25);
    const rimMat = makeMat(0xb8c0cc, 0.35, 0.72, 0.5);
    const woodMat = makeMat(0x9a6d3c, 0.84, 0.02, 0.48);
    const tarpMat = makeMat(0x1d4d7c, 0.72, 0.05, 0.5);
    const tailLightMat = makeMat(0xff2e1f, 0.2, 0.1, 0.3, 0xff2211, 2.2);
    const amberLightMat = makeMat(0xffaa22, 0.2, 0.1, 0.3, 0xff9911, 1.4);
    const metalRackMat = makeMat(0x8893a2, 0.45, 0.62, 0.55);

    const sh = createDirectionalShadowPlane(sunDir, 0.74, 0.95, 0.68);
    disposables.push(sh.geo, sh.mat);
    group.add(sh.mesh);

    // Lower chassis + flatbed deck (width ~0.58, length ~1.25 along Z)
    const bed = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.58, 0.16, 0.82)), truckBlue);
    bed.position.set(0, 0.26, 0.18);
    bed.castShadow = true;
    group.add(bed);

    // Side tailgate panels (classic Taiwan blue flatbed walls)
    const tailgateBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.58, 0.18, 0.04)), truckDarkBlue);
    tailgateBack.position.set(0, 0.41, 0.57);
    group.add(tailgateBack);

    for (const sx of [-0.275, 0.275]) {
      const sideWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.035, 0.18, 0.8)), truckBlue);
      sideWall.position.set(sx, 0.41, 0.18);
      group.add(sideWall);
    }

    // Cab (front at -Z)
    const cabLower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.34, 0.46)), truckBlue);
    cabLower.position.set(0, 0.36, -0.42);
    cabLower.castShadow = true;
    group.add(cabLower);

    const cabUpper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.52, 0.30, 0.40)), truckBlue);
    cabUpper.position.set(0, 0.67, -0.40);
    cabUpper.castShadow = true;
    group.add(cabUpper);

    // Rear cab window & dark glass
    const rearGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.18, 0.025)), glassMat);
    rearGlass.position.set(0, 0.69, -0.20);
    group.add(rearGlass);

    // Headboard steel protective rack behind cab
    const rackBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.54, 0.035, 0.035)), metalRackMat);
    rackBar.position.set(0, 0.84, -0.19);
    group.add(rackBar);
    for (const rx of [-0.25, 0, 0.25]) {
      const post = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.03, 0.36, 0.03)), metalRackMat);
      post.position.set(rx, 0.66, -0.19);
      group.add(post);
    }

    // Cargo: stacked produce crates & blue farmer tarp on the flatbed
    const crateA = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.22, 0.28)), woodMat);
    crateA.position.set(-0.12, 0.46, 0.06);
    crateA.castShadow = true;
    group.add(crateA);

    const crateB = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.19, 0.26)), woodMat);
    crateB.position.set(0.13, 0.44, 0.28);
    crateB.rotation.y = 0.08;
    crateB.castShadow = true;
    group.add(crateB);

    const tarp = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.48, 0.14, 0.34)), tarpMat);
    tarp.position.set(0.02, 0.52, 0.04);
    tarp.rotation.z = -0.05;
    group.add(tarp);

    // Rear bumper + glowing red taillights & amber turn signals facing the players!
    const bumper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.06, 0.06)), tireMat);
    bumper.position.set(0, 0.18, 0.60);
    group.add(bumper);

    const plate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.075, 0.015)), makeMat(0xf1f5f9, 0.5, 0.1, 0.2));
    plate.position.set(0, 0.25, 0.60);
    group.add(plate);

    for (const lx of [-0.21, 0.21]) {
      const tail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.09, 0.055, 0.025)), tailLightMat);
      tail.position.set(lx, 0.27, 0.60);
      group.add(tail);
      const turn = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, 0.055, 0.025)), amberLightMat);
      turn.position.set(lx * 1.18, 0.27, 0.60);
      group.add(turn);
    }

    // 4 Rubber Wheels with silver rims
    const wheelGeo = trackGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.085, 14));
    wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.092, 10));
    hubGeo.rotateZ(Math.PI / 2);
    for (const wx of [-0.28, 0.28]) {
      for (const wz of [-0.38, 0.34]) {
        const wMesh = new THREE.Mesh(wheelGeo, tireMat);
        wMesh.position.set(wx, 0.13, wz);
        group.add(wMesh);
        const hMesh = new THREE.Mesh(hubGeo, rimMat);
        hMesh.position.set(wx, 0.13, wz);
        group.add(hMesh);
      }
    }
  } else {
    // Reflective orange traffic safety cone (`三角錐`)
    const baseMat = makeMat(0x1a1c22, 0.82, 0.06, 0.3);
    const orangeMat = makeMat(0xf25c19, 0.42, 0.05, 0.72);
    const reflectMat = makeMat(0xf8fafc, 0.18, 0.35, 0.85, 0xffd28a, 0.35);

    const sh = createDirectionalShadowPlane(sunDir, 0.28, 0.42, 0.56);
    disposables.push(sh.geo, sh.mat);
    group.add(sh.mesh);

    const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.036, 0.24)), baseMat);
    base.position.y = 0.018;
    group.add(base);

    const cone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.095, 0.38, 14)), orangeMat);
    cone.position.y = 0.22;
    cone.castShadow = true;
    group.add(cone);

    const collarA = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.044, 0.060, 0.068, 14, 1, true)), reflectMat);
    collarA.position.y = 0.27;
    group.add(collarA);

    const collarB = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.068, 0.080, 0.048, 14, 1, true)), reflectMat);
    collarB.position.y = 0.16;
    group.add(collarB);
  }

  return { group, disposables };
}
