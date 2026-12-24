import * as THREE from 'three';
import {
  SCHOOLBOY_HEIGHT_3D,
  computeCastShadowOffset,
  computeWalkerPose3D,
  type Vec3Tuple,
} from './lowSunMath';
import { applyLowSunRimLight } from './lowSunShaders';
import type { PbrMaterialMaps } from './pbrTextureTools';
import type { ObstacleKind } from './scenes';
import type { SimState, WalkerState } from './sim';

export interface SchoolboyRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  headGroup: THREE.Group;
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
    if (flags.wet) {
      wetTintMats.push({ mat, baseColor: new THREE.Color(colorHex), baseRoughness: roughness });
    }
    return mat;
  };

  const skinMat = makeMat(0xe8b996, 0.62, 0.5, { mud: true, wet: true });
  const hairMat = makeMat(0x18161a, 0.58, 0.72, { wet: true });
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

  // Body pivot around hips (y = 0.31)
  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.31;
  root.add(bodyPivot);

  // Helper to build one articulated leg (hip -> shorts hem -> calf -> white sock -> sneaker)
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.056, 0, 0);

    // Shorts thigh cylinder
    const shortLeg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.047, 0.044, 0.115, 10)), shortsMat);
    shortLeg.position.y = -0.052;
    shortLeg.castShadow = true;
    hip.add(shortLeg);

    // Exposed calf
    const calf = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.035, 0.029, 0.12, 10)), skinMat);
    calf.position.y = -0.155;
    calf.castShadow = true;
    hip.add(calf);

    // White tube sock
    const sock = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.031, 0.029, 0.068, 10)), sockMat);
    sock.position.y = -0.236;
    hip.add(sock);

    // Sneaker upper + white sole (pointing toward -Z!)
    const shoe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.062, 0.044, 0.115)), shoeMat);
    shoe.position.set(0, -0.282, -0.02);
    shoe.castShadow = true;
    hip.add(shoe);

    const sole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.066, 0.015, 0.122)), soleMat);
    sole.position.set(0, -0.304, -0.02);
    hip.add(sole);

    return hip;
  };

  const leftLegPivot = buildLeg(-1);
  const rightLegPivot = buildLeg(1);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  // Rounded pelvis / shorts waistband
  const pelvis = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.068, 0.068, 6, 12)), shortsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.scale.set(0.85, 1, 0.82);
  pelvis.position.y = 0.022;
  pelvis.castShadow = true;
  bodyPivot.add(pelvis);

  // Sculpted organic torso (crisp Taiwanese short-sleeve elementary uniform shirt)
  const torso = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.088, 0.125, 8, 14)), shirtMat);
  torso.scale.set(1.16, 1.0, 0.72);
  torso.position.y = 0.168;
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

  const packBody = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.072, 0.105, 8, 12)), packMainMat);
  packBody.scale.set(1.22, 1.0, 0.66);
  packBody.castShadow = true;
  packGroup.add(packBody);

  const packPocket = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.048, 0.056, 6, 10)), packAccentMat);
  packPocket.rotation.z = Math.PI / 2;
  packPocket.scale.set(0.95, 1.0, 0.56);
  packPocket.position.set(0, -0.036, 0.042);
  packGroup.add(packPocket);

  // Backpack reflective horizontal safety strip (catches warm low-sun glow!)
  const packStrip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.125, 0.013, 0.008)),
    makeMat(0xfef08a, 0.25, 0.8)
  );
  packStrip.position.set(0, -0.028, 0.068);
  packGroup.add(packStrip);

  // Top carry handle
  const handle = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.022, 0.0065, 6, 10, Math.PI)), strapMat);
  handle.position.set(0, 0.122, -0.005);
  packGroup.add(handle);

  // Shoulder straps wrapping over uniform shoulders
  for (const sx of [-0.066, 0.066]) {
    const strap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.024, 0.155, 0.125)), strapMat);
    strap.position.set(sx, 0.018, -0.082);
    packGroup.add(strap);
  }

  // Articulated Arms
  const buildArm = (side: -1 | 1): THREE.Group => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.125, 0.248, 0);

    // Short uniform sleeve
    const sleeve = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.038, 0.035, 0.09, 10)), shirtMat);
    sleeve.position.y = -0.038;
    sleeve.rotation.z = side * 0.14;
    sleeve.castShadow = true;
    shoulder.add(sleeve);

    // Forearm
    const forearm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.023, 0.135, 10)), skinMat);
    forearm.position.set(side * 0.012, -0.132, -0.01);
    forearm.castShadow = true;
    shoulder.add(forearm);

    // Hand
    const hand = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.026, 8, 8)), skinMat);
    hand.position.set(side * 0.014, -0.205, -0.014);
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

  // Sculpted dark Taiwanese schoolboy hair cap covering crown & back of head
  const hairCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.083, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.64)), hairMat);
  hairCap.scale.set(0.98, 1.04, 1.02);
  hairCap.position.set(0, 0.005, 0.006);
  hairCap.castShadow = true;
  headGroup.add(hairCap);

  const hairBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.118, 0.056, 0.05)), hairMat);
  hairBack.position.set(0, -0.025, 0.054);
  headGroup.add(hairBack);

  // Signature orange sports headband for P1 so local player pops instantly against sunset!
  if (isP1) {
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.077, 0.011, 8, 18)), headbandMat);
    band.rotation.x = Math.PI / 2 + 0.14;
    band.position.set(0, 0.024, 0.004);
    headGroup.add(band);
  }

  return {
    root,
    bodyPivot,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    headGroup,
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
  const blink = w.invulnTimer > 0 && Math.floor(w.invulnTimer * 16) % 2 === 0 && w.fallTimer <= 0 && w.scrambleTimer <= 0;
  rig.bodyPivot.visible = !blink;

  // Apply articulated pose + squash/stretch
  rig.bodyPivot.position.y = 0.31 + pose.bodyY;
  rig.bodyPivot.rotation.set(pose.pitchX, pose.yawY, pose.rollZ);
  rig.bodyPivot.scale.set(w.squashX, w.squashY, 1);

  rig.leftLegPivot.rotation.x = pose.leftLegRotX;
  rig.rightLegPivot.rotation.x = pose.rightLegRotX;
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
  const mudAmt = w.muddyTimer > 0 ? Math.min(0.62, (w.muddyTimer / 3.0) * 0.62) : 0;
  const wetAmt = w.wetTimer > 0 ? Math.min(0.45, (w.wetTimer / 3.0) * 0.45) : 0;
  const flashAmt = w.hitFlash > 0 ? Math.min(0.55, w.hitFlash * 2.4) : 0;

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
 * - `pole`: Road-edge Taipower concrete utility pole with yellow-black warning band, crossarm & insulators
 * - `cone`: Safety-orange traffic cone with dual reflective silver bands
 */
export function createObstacleMesh3D(
  kind: ObstacleKind,
  sunDir: Vec3Tuple,
  sharedConcreteMat?: THREE.MeshStandardMaterial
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
  } else if (kind === 'pole') {
    // Road-edge Taipower concrete utility pole (uses shared photorealistic weathered concrete PBR!)
    const concreteMat = sharedConcreteMat ?? makeMat(0x7c7972, 0.88, 0.02, 0.58);
    const warnYellow = makeMat(0xeab308, 0.42, 0.08, 0.55);
    const warnBlack = makeMat(0x1a1c20, 0.62, 0.08, 0.35);
    const steelMat = makeMat(0x6c7580, 0.45, 0.65, 0.55);
    const ceramicMat = makeMat(0xeae6de, 0.25, 0.1, 0.6);

    const sh = createDirectionalShadowPlane(sunDir, 0.26, 2.2, 0.56);
    disposables.push(sh.geo, sh.mat);
    group.add(sh.mesh);

    // Tapered concrete shaft (tall dramatic silhouette against golden sunset!)
    const shaft = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.068, 0.105, 3.6, 12)), concreteMat);
    shaft.position.y = 1.8;
    shaft.castShadow = true;
    group.add(shaft);

    // Iconic Taiwanese yellow-and-black hazard wrap near road level
    for (let i = 0; i < 4; i++) {
      const band = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.106 - i * 0.002, 0.108 - i * 0.002, 0.12, 12)),
        i % 2 === 0 ? warnYellow : warnBlack
      );
      band.position.y = 0.22 + i * 0.12;
      group.add(band);
    }

    // Galvanized steel crossarm + white porcelain insulators near top
    const crossarm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.065, 0.065)), steelMat);
    crossarm.position.set(0, 3.28, 0);
    group.add(crossarm);

    for (const ix of [-0.38, -0.18, 0.18, 0.38]) {
      const ins = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.026, 0.034, 0.095, 8)), ceramicMat);
      ins.position.set(ix, 3.36, 0);
      group.add(ins);
    }

    // Pole-mounted cylindrical Taipower transformer drum
    const drum = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.42, 12)), steelMat);
    drum.position.set(0.17, 2.68, 0.02);
    group.add(drum);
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
