import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  createDirectionalShadowPlane,
  createObstacleMesh3D,
  createSchoolboyRig,
  updateSchoolboyRig,
  type ObstacleMeshBundle,
  type SchoolboyRig,
} from './lowSunActors';
import { LOW_SUN_PALETTE, makeSeededRand } from './lowSunMath';
import {
  applyLowSunRimLight,
  applyPhotoAsphaltRoadHook,
  applyPhotoPaddyWaterHook,
  createLowSunMountainMaterial,
  createLowSunRiceMaterial,
  createLowSunSkyMaterial,
} from './lowSunShaders';
import { computeAlignedCameraParams, wrapLoopZ } from './paddy3dCamera';
import {
  createProceduralMicroPbrMaps,
  loadPhotorealPbrMaterialMaps,
  type PbrMaterialMaps,
} from './pbrTextureTools';
import { SCENES, type ObstacleKind } from './scenes';
import { PLAYER_BASE_Z, type SimState } from './sim';

export interface Paddy3DMetrics {
  width: number;
  height: number;
  horizonY: number;
  groundSpan: number;
  roadHalfPx: number;
  groundRatio: number;
}

const LOOP_LENGTH = 140; // ~10s scenic cycle at walking speed
const NEAR_CLIP_WRAP_Z = 6;
const ROAD_HALF_WIDTH = SCENES.paddy.roadHalfWidth; // Exact match with gameplay road edge (0.82)
const ROAD_LEN = 176;
const ROAD_REPEAT_Y = 58;
const PADDY_LEN = 196;
const PADDY_REPEAT_X = 36;
const PADDY_REPEAT_Y = 44;
const PADDY_Y = -0.14;
const POLE_SPACING = 20;

// Photorealistic seamless DSLR Taiwan PBR Albedo Textures (auto-paired with Sobel Normal + Roughness maps!)
const PBR_ASPHALT_URL = '/src/assets/images/pbr_taiwan_asphalt_1798094503908.jpg';
const PBR_PADDY_URL = '/src/assets/images/pbr_taiwan_paddy_1798094504262.jpg';
const PBR_CONCRETE_URL = '/src/assets/images/pbr_taiwan_concrete_1798094507567.jpg';
const PBR_CORRUGATED_URL = '/src/assets/images/pbr_taiwan_corrugated_1798094505377.jpg';
const PBR_FOLIAGE_URL = '/src/assets/images/pbr_banyan_foliage_1798094506197.jpg';
const PBR_GRASS_URL = '/src/assets/images/pbr_grass_embankment_1798094508465.jpg';

interface RecycledProp {
  obj: THREE.Object3D;
  slotZ: number;
  baseX: number;
  baseY: number;
}

interface RiceInstanceSlot {
  x: number;
  y: number;
  slotZ: number;
  scaleX: number;
  scaleY: number;
  rotY: number;
}

interface ActiveObstacle3D {
  id: number;
  kind: ObstacleKind;
  bundle: ObstacleMeshBundle;
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildRiceClumpGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vOffset = 0;

  const bladeCount = 5;
  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.28;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const tilt = 0.065 + (b % 3) * 0.025;
    const h = 0.23 + (b % 3) * 0.055;
    const w0 = 0.015;
    const w1 = 0.01;

    const px = -sinA;
    const pz = cosA;

    const r0x = cosA * 0.018;
    const r0z = sinA * 0.018;
    const midX = r0x + cosA * tilt * 0.48;
    const midZ = r0z + sinA * tilt * 0.48;
    const tipX = r0x + cosA * tilt * 1.15;
    const tipZ = r0z + sinA * tilt * 1.15;

    positions.push(
      r0x - px * w0, 0, r0z - pz * w0,
      r0x + px * w0, 0, r0z + pz * w0,
      midX - px * w1, h * 0.56, midZ - pz * w1,
      midX + px * w1, h * 0.56, midZ + pz * w1,
      tipX, h, tipZ
    );
    uvs.push(0, 0, 1, 0, 0, 0.58, 1, 0.58, 0.5, 1.0);
    indices.push(
      vOffset, vOffset + 1, vOffset + 2,
      vOffset + 1, vOffset + 3, vOffset + 2,
      vOffset + 2, vOffset + 3, vOffset + 4
    );
    vOffset += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Organic vertex-displaced leafy foliage lobe so 3D banyan crowns have natural leafy silhouettes. */
function buildOrganicCanopyGeo(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const len = Math.hypot(vx, vy, vz) || 1;
    const nx = vx / len;
    const ny = vy / len;
    const nz = vz / len;
    const bump =
      Math.sin(nx * 5.2 + seed) * Math.cos(nz * 4.8 + seed * 1.7) * 0.14 +
      Math.sin(ny * 7.1 + nx * 3.9 + seed * 0.6) * 0.08;
    const rScale = 1 + bump;
    pos.setXYZ(i, vx * rScale, vy * rScale, vz * rScale);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildMountainRidgeGeometry(
  radius: number,
  baseHeight: number,
  peakAmp: number,
  seed: number
): THREE.BufferGeometry {
  const segsX = 96;
  const segsY = 10;
  const positions: number[] = [];
  const indices: number[] = [];

  const ridgeNoise = (t: number): number => {
    const a = Math.sin(t * 2.7 + seed) * 0.5 + 0.5;
    const b = Math.sin(t * 6.3 + seed * 1.9) * 0.5 + 0.5;
    const c = Math.sin(t * 13.7 + seed * 3.1) * 0.5 + 0.5;
    const d = Math.abs(Math.sin(t * 4.1 + seed * 0.7));
    return a * 0.42 + b * 0.3 + c * 0.14 + d * 0.24;
  };

  for (let iy = 0; iy <= segsY; iy++) {
    const v = iy / segsY;
    for (let ix = 0; ix <= segsX; ix++) {
      const u = ix / segsX;
      const theta = -Math.PI * 0.62 + u * Math.PI * 1.24;
      const radialPush = radius + (1 - v) * 8.5;
      const x = Math.sin(theta) * radialPush;
      const z = -Math.cos(theta) * radialPush;

      const valley = 1 - 0.36 * Math.exp(-theta * theta * 10);
      const crestH = (baseHeight + ridgeNoise(theta * 3.2) * peakAmp) * valley;
      const y = -2.2 + Math.pow(v, 0.85) * (crestH + 2.2);

      positions.push(x, y, z);
    }
  }

  for (let iy = 0; iy < segsY; iy++) {
    for (let ix = 0; ix < segsX; ix++) {
      const a = iy * (segsX + 1) + ix;
      const b = a + 1;
      const c = a + (segsX + 1);
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Photorealistic PBR + HDR Bloom《Low Sun》3D Countryside World (`鄉間稻田小路`):
 * - Real seamless DSLR PBR textures (asphalt, flooded rice paddy, weathered concrete,
 *   corrugated galvanized iron roofing, dense banyan foliage canopy, wild grass embankment)
 *   + auto-generated wrap-around Sobel Normal Maps & domain-aware PBR Roughness Maps
 * - Procedural woven fabric & furrowed bark PBR maps on 3D schoolboys & tree trunks
 * - HDR EffectComposer + UnrealBloomPass + OutputPass with ACES Filmic Tone Mapping
 */
export class Paddy3DWorld {
  private readonly mount: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly isSoftwareGl: boolean;
  private readonly envRT: THREE.WebGLRenderTarget;

  private readonly composer: EffectComposer | null;
  private readonly bloomPass: UnrealBloomPass | null;
  private readonly composerRT: THREE.WebGLRenderTarget | null;

  private readonly skyMat: THREE.ShaderMaterial;
  private readonly riceMat: THREE.ShaderMaterial;
  private readonly paddyTimeUniform = { value: 0 };

  private readonly asphaltMaps: PbrMaterialMaps;
  private readonly paddyMaps: PbrMaterialMaps;
  private readonly grassMaps: PbrMaterialMaps;
  private readonly concreteMaps: PbrMaterialMaps;
  private readonly corrugatedMaps: PbrMaterialMaps;
  private readonly foliageMaps: PbrMaterialMaps;
  private readonly fabricMaps: PbrMaterialMaps;
  private readonly barkMaps: PbrMaterialMaps;

  private readonly sharedConcreteMat: THREE.MeshStandardMaterial;

  private readonly recycledProps: RecycledProp[] = [];
  private readonly riceSlots: RiceInstanceSlot[] = [];
  private riceInstancedMesh!: THREE.InstancedMesh;
  private readonly dummyObj = new THREE.Object3D();

  private readonly p1Rig: SchoolboyRig;
  private readonly p2Rig: SchoolboyRig;
  private readonly obstacleGroup = new THREE.Group();
  private readonly activeObstacles = new Map<number, ActiveObstacle3D>();

  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private disposed = false;
  private lastRenderMs = 0;
  private swSync: WebGLSync | null = null;
  private metrics: Paddy3DMetrics = {
    width: 1280,
    height: 720,
    horizonY: 280,
    groundSpan: 440,
    roadHalfPx: 300,
    groundRatio: 0.68,
  };

  constructor(mount: HTMLElement) {
    this.mount = mount;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));

    const maxAniso = this.isSoftwareGl ? 1 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);

    const canvas = this.renderer.domElement;
    canvas.style.position = 'absolute';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.pointerEvents = 'none';
    this.mount.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(LOW_SUN_PALETTE.fogHex);
    this.scene.fog = new THREE.FogExp2(LOW_SUN_PALETTE.fogHex, LOW_SUN_PALETTE.fogDensity);

    // PMREM environment IBL for metallic tin roofs, stainless water towers, glass & glossy water
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.42;
    roomEnv.dispose();
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.2, 340);
    this.camera.rotation.set(0, 0, 0);

    // HDR EffectComposer + UnrealBloomPass + OutputPass on hardware GPUs
    // (Bypassed on CPU SwiftShader software WebGL per Three.js postprocessing guidelines so frames stay responsive!)
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let composerRT: THREE.WebGLRenderTarget | null = null;
    if (!this.isSoftwareGl) {
      try {
        const rtType = this.renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
        composerRT = new THREE.WebGLRenderTarget(this.metrics.width, this.metrics.height, {
          type: rtType,
          format: THREE.RGBAFormat,
        });
        composer = new EffectComposer(this.renderer, composerRT);
        composer.addPass(new RenderPass(this.scene, this.camera));
        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(this.metrics.width, this.metrics.height),
          0.34, // tasteful cinematic optical bloom strength
          0.58, // soft golden atmospheric spread radius
          0.92  // HDR threshold: only sun disc, water glints, dusk windows & red taillights bloom!
        );
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
      } catch {
        composerRT?.dispose();
        composer = null;
        bloomPass = null;
        composerRT = null;
      }
    }
    this.composer = composer;
    this.bloomPass = bloomPass;
    this.composerRT = composerRT;
    const useHdrComposer = Boolean(this.composer);

    // Low-angle golden-hour sunlight + twilight cobalt sky fill
    const { sunDir } = LOW_SUN_PALETTE;
    const hemi = new THREE.HemisphereLight(
      LOW_SUN_PALETTE.hemiSkyHex,
      LOW_SUN_PALETTE.hemiGroundHex,
      0.92
    );
    this.scene.add(hemi);

    const sunLight = new THREE.DirectionalLight(LOW_SUN_PALETTE.sunLightHex, 2.75);
    sunLight.position.set(sunDir.x * 42, sunDir.y * 42 + 2.5, sunDir.z * 42 - 14);
    sunLight.target.position.set(0, 0, -14);
    if (!this.isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(1024, 1024);
      sunLight.shadow.camera.near = 2;
      sunLight.shadow.camera.far = 90;
      sunLight.shadow.camera.left = -12;
      sunLight.shadow.camera.right = 12;
      sunLight.shadow.camera.top = 12;
      sunLight.shadow.camera.bottom = -12;
      sunLight.shadow.bias = -0.0005;
    }
    this.scene.add(sunLight, sunLight.target);

    const fillLight = new THREE.DirectionalLight(0x7ca0d4, 0.62);
    fillLight.position.set(-4, 6, 12);
    this.scene.add(fillLight);

    // Load all 6 Photorealistic DSLR Seamless PBR Material Map Sets + 2 Procedural Micro-PBR Sets
    this.fabricMaps = createProceduralMicroPbrMaps('fabric', 4, 4, maxAniso);
    this.barkMaps = createProceduralMicroPbrMaps('bark', 2, 4, maxAniso);

    const roadMat = applyPhotoAsphaltRoadHook(
      new THREE.MeshStandardMaterial({
        color: 0x9c9a96,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.22,
        normalScale: new THREE.Vector2(0.52, 0.52),
      }),
      sunDir,
      ROAD_HALF_WIDTH
    );
    this.disposables.push(roadMat);
    this.asphaltMaps = loadPhotorealPbrMaterialMaps(PBR_ASPHALT_URL, 'asphalt', {
      repeatX: 1.0,
      repeatY: ROAD_REPEAT_Y,
      normalStrength: 1.8,
      anisotropy: maxAniso,
      onReady: (m) => {
        roadMat.normalMap = m.normalMap;
        roadMat.roughnessMap = m.roughnessMap;
        roadMat.needsUpdate = true;
      },
    });
    roadMat.map = this.asphaltMaps.map;
    roadMat.normalMap = this.asphaltMaps.normalMap;
    roadMat.roughnessMap = this.asphaltMaps.roughnessMap;

    const paddyMat = applyPhotoPaddyWaterHook(
      new THREE.MeshStandardMaterial({
        color: 0xc2c8bc,
        roughness: 1.0,
        metalness: 0.06,
        normalScale: new THREE.Vector2(1.25, 1.25),
      }),
      sunDir,
      this.paddyTimeUniform
    );
    this.disposables.push(paddyMat);
    this.paddyMaps = loadPhotorealPbrMaterialMaps(PBR_PADDY_URL, 'paddy', {
      repeatX: PADDY_REPEAT_X,
      repeatY: PADDY_REPEAT_Y,
      normalStrength: 3.0,
      anisotropy: maxAniso,
      onReady: (m) => {
        paddyMat.normalMap = m.normalMap;
        paddyMat.roughnessMap = m.roughnessMap;
        paddyMat.needsUpdate = true;
      },
    });
    paddyMat.map = this.paddyMaps.map;
    paddyMat.normalMap = this.paddyMaps.normalMap;
    paddyMat.roughnessMap = this.paddyMaps.roughnessMap;

    const grassEmbankMat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xa0a690,
        roughness: 1.0,
        metalness: 0.02,
        normalScale: new THREE.Vector2(1.5, 1.5),
      }),
      sunDir,
      0.22
    );
    this.disposables.push(grassEmbankMat);
    this.grassMaps = loadPhotorealPbrMaterialMaps(PBR_GRASS_URL, 'grass', {
      repeatX: 0.85,
      repeatY: 74,
      normalStrength: 3.4,
      anisotropy: maxAniso,
      onReady: (m) => {
        grassEmbankMat.normalMap = m.normalMap;
        grassEmbankMat.roughnessMap = m.roughnessMap;
        grassEmbankMat.needsUpdate = true;
      },
    });
    grassEmbankMat.map = this.grassMaps.map;
    grassEmbankMat.normalMap = this.grassMaps.normalMap;
    grassEmbankMat.roughnessMap = this.grassMaps.roughnessMap;

    this.sharedConcreteMat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xd0cec8,
        roughness: 1.0,
        metalness: 0.03,
        normalScale: new THREE.Vector2(1.5, 1.5),
      }),
      sunDir,
      0.42
    );
    const shrineRedMat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0x8c251d,
        roughness: 0.88,
        metalness: 0.04,
        normalScale: new THREE.Vector2(1.25, 1.25),
      }),
      sunDir,
      0.44
    );
    const shrineRoofMat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0x963f22,
        roughness: 0.84,
        metalness: 0.05,
        normalScale: new THREE.Vector2(1.35, 1.35),
      }),
      sunDir,
      0.54
    );
    this.disposables.push(this.sharedConcreteMat, shrineRedMat, shrineRoofMat);
    this.concreteMaps = loadPhotorealPbrMaterialMaps(PBR_CONCRETE_URL, 'concrete', {
      repeatX: 1.5,
      repeatY: 3.5,
      normalStrength: 3.5,
      anisotropy: maxAniso,
      onReady: (m) => {
        for (const target of [this.sharedConcreteMat, shrineRedMat, shrineRoofMat]) {
          target.normalMap = m.normalMap;
          target.roughnessMap = m.roughnessMap;
          target.needsUpdate = true;
        }
      },
    });
    this.sharedConcreteMat.map = this.concreteMaps.map;
    for (const target of [this.sharedConcreteMat, shrineRedMat, shrineRoofMat]) {
      target.normalMap = this.concreteMaps.normalMap;
      target.roughnessMap = this.concreteMaps.roughnessMap;
    }

    const corrugatedMat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xd8dfd8,
        roughness: 0.92,
        metalness: 0.45,
        normalScale: new THREE.Vector2(2.2, 2.2),
      }),
      sunDir,
      0.55
    );
    this.disposables.push(corrugatedMat);
    this.corrugatedMaps = loadPhotorealPbrMaterialMaps(PBR_CORRUGATED_URL, 'corrugated', {
      repeatX: 2.2,
      repeatY: 2.0,
      normalStrength: 4.2,
      anisotropy: maxAniso,
      onReady: (m) => {
        corrugatedMat.normalMap = m.normalMap;
        corrugatedMat.roughnessMap = m.roughnessMap;
        corrugatedMat.needsUpdate = true;
      },
    });
    corrugatedMat.map = this.corrugatedMaps.map;
    corrugatedMat.normalMap = this.corrugatedMaps.normalMap;
    corrugatedMat.roughnessMap = this.corrugatedMaps.roughnessMap;

    const foliageMatA = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xd8e0cc,
        roughness: 0.92,
        metalness: 0.02,
        normalScale: new THREE.Vector2(1.9, 1.9),
      }),
      sunDir,
      0.68
    );
    const foliageMatB = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xb0bc9e,
        roughness: 0.96,
        metalness: 0.02,
        normalScale: new THREE.Vector2(1.8, 1.8),
      }),
      sunDir,
      0.52
    );
    this.disposables.push(foliageMatA, foliageMatB);
    this.foliageMaps = loadPhotorealPbrMaterialMaps(PBR_FOLIAGE_URL, 'foliage', {
      repeatX: 2.4,
      repeatY: 2.4,
      normalStrength: 4.0,
      anisotropy: maxAniso,
      onReady: (m) => {
        foliageMatA.normalMap = m.normalMap;
        foliageMatA.roughnessMap = m.roughnessMap;
        foliageMatB.normalMap = m.normalMap;
        foliageMatB.roughnessMap = m.roughnessMap;
        foliageMatA.needsUpdate = true;
        foliageMatB.needsUpdate = true;
      },
    });
    foliageMatA.map = this.foliageMaps.map;
    foliageMatA.normalMap = this.foliageMaps.normalMap;
    foliageMatA.roughnessMap = this.foliageMaps.roughnessMap;
    foliageMatB.map = this.foliageMaps.map;
    foliageMatB.normalMap = this.foliageMaps.normalMap;
    foliageMatB.roughnessMap = this.foliageMaps.roughnessMap;

    // 1. Atmospheric Golden-Hour HDR Sky Dome
    this.skyMat = createLowSunSkyMaterial(sunDir, LOW_SUN_PALETTE.fogHex, useHdrComposer);
    const skyGeo = new THREE.SphereGeometry(280, 32, 20);
    this.disposables.push(skyGeo, this.skyMat);
    this.scene.add(new THREE.Mesh(skyGeo, this.skyMat));

    // 2. Sculpted 3D Central Mountain Range Horizon Layers
    const farMtGeo = buildMountainRidgeGeometry(176, 4.2, 8.2, 1.3);
    const farMtMat = createLowSunMountainMaterial(
      sunDir,
      LOW_SUN_PALETTE.fogHex,
      0x1e263b,
      0.44,
      useHdrComposer
    );
    this.disposables.push(farMtGeo, farMtMat);
    this.scene.add(new THREE.Mesh(farMtGeo, farMtMat));

    const nearMtGeo = buildMountainRidgeGeometry(142, 1.4, 4.4, 4.7);
    const nearMtMat = createLowSunMountainMaterial(
      sunDir,
      LOW_SUN_PALETTE.fogHex,
      0x2a2427,
      0.28,
      useHdrComposer
    );
    this.disposables.push(nearMtGeo, nearMtMat);
    this.scene.add(new THREE.Mesh(nearMtGeo, nearMtMat));

    // 3. Photorealistic PBR Asphalt Road Mesh
    const roadGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 + 0.18, ROAD_LEN, 1, 1);
    roadGeo.rotateX(-Math.PI / 2);
    this.disposables.push(roadGeo);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.position.set(0, 0, -ROAD_LEN * 0.5 + 14);
    roadMesh.receiveShadow = true;
    this.scene.add(roadMesh);

    // 4. Photorealistic PBR Sloped Grass & Earth Road Embankments
    this.buildRoadEmbankments(grassEmbankMat);

    // 5. Photorealistic PBR Flooded Rice Paddy Water & Crop Plain
    const paddyGeo = new THREE.PlaneGeometry(170, PADDY_LEN, 1, 1);
    paddyGeo.rotateX(-Math.PI / 2);
    this.disposables.push(paddyGeo);
    const paddyMesh = new THREE.Mesh(paddyGeo, paddyMat);
    paddyMesh.position.set(0, PADDY_Y, -88);
    paddyMesh.receiveShadow = true;
    this.scene.add(paddyMesh);

    // 6. Swaying 3D Instanced Rice Stalks rising out of the photorealistic flooded paddies
    this.riceMat = createLowSunRiceMaterial(
      sunDir,
      LOW_SUN_PALETTE.fogHex,
      LOW_SUN_PALETTE.fogDensity,
      useHdrComposer
    );
    this.disposables.push(this.riceMat);
    this.buildRiceFieldInstances();

    // 7. Full-3D Photorealistic PBR Countryside Architecture, Catenary Poles & Leafy Banyan Trees
    this.buildCountrysideScenery(
      corrugatedMat,
      foliageMatA,
      foliageMatB,
      grassEmbankMat,
      shrineRedMat,
      shrineRoofMat
    );

    // 8. Live 3D Articulated Taiwanese Schoolboys with Woven Cloth PBR Maps
    this.p1Rig = createSchoolboyRig('p1', sunDir, this.fabricMaps);
    this.p2Rig = createSchoolboyRig('p2', sunDir, this.fabricMaps);
    this.scene.add(this.p1Rig.root, this.p2Rig.root);

    // 9. Live 3D Collidable Road Obstacles container
    this.scene.add(this.obstacleGroup);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.disposables.push(g);
    return g;
  }

  private makeRimMat(
    colorHex: number,
    roughness: number,
    metalness = 0.04,
    rim = 0.45,
    emissiveHex?: number,
    emissiveIntensity = 0
  ): THREE.MeshStandardMaterial {
    const mat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness,
        metalness,
        emissive: emissiveHex ?? 0x000000,
        emissiveIntensity,
      }),
      LOW_SUN_PALETTE.sunDir,
      rim
    );
    this.disposables.push(mat);
    return mat;
  }

  private buildRoadEmbankments(grassEmbankMat: THREE.MeshStandardMaterial): void {
    const bankWidth = 0.88;
    const slopeDrop = Math.abs(PADDY_Y) + 0.02;
    const bankHyp = Math.hypot(bankWidth, slopeDrop);
    const slopeAngle = Math.atan2(slopeDrop, bankWidth);

    for (const side of [-1, 1] as const) {
      // Photorealistic grass/gravel sloped bank meeting the asphalt edge organically and descending into flooded rice paddies
      const bankGeo = this.trackGeo(new THREE.PlaneGeometry(bankHyp, ROAD_LEN, 1, 1));
      bankGeo.rotateX(-Math.PI / 2);
      bankGeo.rotateZ(-side * slopeAngle);
      const bank = new THREE.Mesh(bankGeo, grassEmbankMat);
      bank.position.set(
        side * (ROAD_HALF_WIDTH + 0.05 + bankWidth * 0.5),
        -slopeDrop * 0.5 - 0.004,
        -ROAD_LEN * 0.5 + 14
      );
      bank.receiveShadow = true;
      this.scene.add(bank);
    }
  }

  private buildRiceFieldInstances(): void {
    const rand = makeSeededRand(90210);
    const clumpGeo = this.trackGeo(buildRiceClumpGeometry());

    // Dense 3D swaying foreground/midground rice tufts rising out of the photorealistic paddy texture
    for (let zSlot = 0; zSlot < LOOP_LENGTH; zSlot += 1.55) {
      for (const side of [-1, 1] as const) {
        if (rand() < 0.78) {
          this.riceSlots.push({
            x: side * (ROAD_HALF_WIDTH + 0.22 + rand() * 0.36),
            y: -0.05 - rand() * 0.06,
            slotZ: zSlot + rand() * 1.0,
            scaleX: 1.0 + rand() * 0.5,
            scaleY: 0.92 + rand() * 0.6,
            rotY: rand() * Math.PI * 2,
          });
        }

        const cols = this.isSoftwareGl ? 3 : 4;
        for (let c = 0; c < cols; c++) {
          const baseDist = ROAD_HALF_WIDTH + 1.0 + c * 1.15;
          if (zSlot % 28 < 2.2) continue;
          this.riceSlots.push({
            x: side * (baseDist + (rand() - 0.5) * 0.25),
            y: PADDY_Y - 0.01,
            slotZ: zSlot + (rand() - 0.5) * 0.5,
            scaleX: 1.12 + rand() * 0.45,
            scaleY: 0.88 + rand() * 0.45,
            rotY: rand() * Math.PI * 2,
          });
        }
      }
    }

    this.riceInstancedMesh = new THREE.InstancedMesh(clumpGeo, this.riceMat, this.riceSlots.length);
    this.riceInstancedMesh.frustumCulled = false;
    this.scene.add(this.riceInstancedMesh);
  }

  private buildCountrysideScenery(
    corrugatedMat: THREE.MeshStandardMaterial,
    foliageMatA: THREE.MeshStandardMaterial,
    foliageMatB: THREE.MeshStandardMaterial,
    grassEmbankMat: THREE.MeshStandardMaterial,
    shrineRedMat: THREE.MeshStandardMaterial,
    shrineRoofMat: THREE.MeshStandardMaterial
  ): void {
    const rand = makeSeededRand(7741);

    const concreteMat = this.sharedConcreteMat;
    const steelMat = this.makeRimMat(0x6c7580, 0.42, 0.68, 0.5);
    const ceramicMat = this.makeRimMat(0xe7e3da, 0.26, 0.1, 0.55);
    const wireMat = this.makeRimMat(0x16171b, 0.4, 0.5, 0.78);
    const barkMat = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xb09880,
        map: this.barkMaps.map,
        normalMap: this.barkMaps.normalMap,
        normalScale: new THREE.Vector2(2.0, 2.0),
        roughnessMap: this.barkMaps.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
      }),
      LOW_SUN_PALETTE.sunDir,
      0.38
    );
    this.disposables.push(barkMat);

    const warnYellow = this.makeRimMat(0xeab308, 0.45, 0.08, 0.55);
    const warnBlack = this.makeRimMat(0x181a1f, 0.65, 0.05, 0.3);
    const delineatorOrange = this.makeRimMat(0xff6b1a, 0.2, 0.2, 0.85, 0xff5a00, 0.75);

    const stainlessMat = this.makeRimMat(0xcbd5e1, 0.20, 0.88, 0.72);
    // HDR emissive (> 1.4) so UnrealBloomPass makes dusk windows & shrine lanterns softly glow!
    const warmWindowMat = this.makeRimMat(0xffc970, 0.2, 0.0, 0.2, 0xffa833, 2.6);
    const lanternMat = this.makeRimMat(0xff4c24, 0.3, 0.0, 0.3, 0xff3b18, 2.5);

    // 1. Transverse 3D Paddy Irrigation Dikes (`田埂`) textured with photorealistic grass/earth PBR
    const dikeGeo = this.trackGeo(new THREE.BoxGeometry(24, 0.16, 0.56));
    for (let z = 14; z < LOOP_LENGTH; z += 28) {
      for (const side of [-1, 1] as const) {
        const dike = new THREE.Mesh(dikeGeo, grassEmbankMat);
        this.scene.add(dike);
        this.recycledProps.push({
          obj: dike,
          slotZ: z,
          baseX: side * (ROAD_HALF_WIDTH + 12.6),
          baseY: PADDY_Y + 0.04,
        });
      }
    }

    // 2. Roadside Weathered Concrete Taipower Utility Poles + Continuous Sagging Catenary Wires
    const poleX = ROAD_HALF_WIDTH + 0.66;
    const poleShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.062, 0.098, 4.6, 10));
    const crossGeo = this.trackGeo(new THREE.BoxGeometry(1.05, 0.06, 0.06));
    const insGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.032, 0.09, 8));
    const drumGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.38, 10));

    const wireGeos: THREE.TubeGeometry[] = [];
    const wireOffsetsX = [-0.42, -0.14, 0.42];
    for (let wIdx = 0; wIdx < wireOffsetsX.length; wIdx++) {
      const wx = wireOffsetsX[wIdx];
      const yTop = wIdx === 1 ? 4.32 : 4.24;
      const sag = wIdx === 1 ? 0.56 : 0.68;
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(wx, yTop, 0),
        new THREE.Vector3(wx, yTop - sag, -POLE_SPACING * 0.5),
        new THREE.Vector3(wx, yTop, -POLE_SPACING)
      );
      wireGeos.push(this.trackGeo(new THREE.TubeGeometry(curve, 14, 0.012, 4, false)));
    }

    for (let z = 0; z < LOOP_LENGTH; z += POLE_SPACING) {
      const poleGrp = new THREE.Group();

      const shaft = new THREE.Mesh(poleShaftGeo, concreteMat);
      shaft.position.y = 2.22;
      poleGrp.add(shaft);

      for (let i = 0; i < 3; i++) {
        const bGeo = this.trackGeo(new THREE.CylinderGeometry(0.098, 0.1, 0.12, 10));
        const b = new THREE.Mesh(bGeo, i % 2 === 0 ? warnYellow : warnBlack);
        b.position.y = 0.2 + i * 0.12;
        poleGrp.add(b);
      }

      const cross = new THREE.Mesh(crossGeo, steelMat);
      cross.position.set(0, 4.18, 0);
      poleGrp.add(cross);

      for (const ix of wireOffsetsX) {
        const ins = new THREE.Mesh(insGeo, ceramicMat);
        ins.position.set(ix, 4.25, 0);
        poleGrp.add(ins);
      }

      if ((z / POLE_SPACING) % 2 === 0) {
        const drum = new THREE.Mesh(drumGeo, steelMat);
        drum.position.set(0.18, 3.45, 0.04);
        poleGrp.add(drum);
      }

      for (const wg of wireGeos) {
        poleGrp.add(new THREE.Mesh(wg, wireMat));
      }

      const sh = createDirectionalShadowPlane(LOW_SUN_PALETTE.sunDir, 0.24, 3.2, 0.42);
      this.disposables.push(sh.geo, sh.mat);
      sh.mesh.position.y = 0.02;
      poleGrp.add(sh.mesh);

      this.scene.add(poleGrp);
      this.recycledProps.push({
        obj: poleGrp,
        slotZ: z,
        baseX: poleX,
        baseY: -0.06,
      });
    }

    // 3. Taiwanese Roadside Yellow-Black Reflective Delineator Posts every 14m
    const delPostGeo = this.trackGeo(new THREE.CylinderGeometry(0.028, 0.032, 0.48, 8));
    const delCapGeo = this.trackGeo(new THREE.BoxGeometry(0.068, 0.095, 0.035));
    for (let z = 5; z < LOOP_LENGTH; z += 14) {
      for (const side of [-1, 1] as const) {
        const postGrp = new THREE.Group();
        const post = new THREE.Mesh(delPostGeo, warnBlack);
        post.position.y = 0.24;
        postGrp.add(post);

        const cap = new THREE.Mesh(delCapGeo, delineatorOrange);
        cap.position.set(0, 0.44, 0.015);
        postGrp.add(cap);

        this.scene.add(postGrp);
        this.recycledProps.push({
          obj: postGrp,
          slotZ: z + (side > 0 ? 4 : 0),
          baseX: side * (ROAD_HALF_WIDTH + 0.14),
          baseY: -0.02,
        });
      }
    }

    // 4. Photorealistic PBR Banyan Trees (Furrowed Bark + Displaced Leafy Canopy Clusters + Aerial Roots!)
    const canopyGeoA = this.trackGeo(buildOrganicCanopyGeo(0.92, 1.2));
    const canopyGeoB = this.trackGeo(buildOrganicCanopyGeo(0.70, 3.7));
    const canopyGeoC = this.trackGeo(buildOrganicCanopyGeo(0.60, 7.1));

    const buildTree = (scale: number): THREE.Group => {
      const grp = new THREE.Group();
      const trunk = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.11 * scale, 0.21 * scale, 1.5 * scale, 10)),
        barkMat
      );
      trunk.position.y = 0.75 * scale;
      grp.add(trunk);

      // Multi-branch limbs + hanging Taiwanese banyan aerial roots
      for (let b = 0; b < 3; b++) {
        const a = (b / 3) * Math.PI * 2 + 0.4;
        const limb = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.05 * scale, 0.095 * scale, 0.95 * scale, 8)),
          barkMat
        );
        limb.position.set(Math.cos(a) * 0.26 * scale, 1.42 * scale, Math.sin(a) * 0.26 * scale);
        limb.rotation.z = -Math.cos(a) * 0.56;
        limb.rotation.x = Math.sin(a) * 0.56;
        grp.add(limb);

        const rootVine = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.012 * scale, 0.016 * scale, 1.2 * scale, 5)),
          barkMat
        );
        rootVine.position.set(Math.cos(a) * 0.52 * scale, 0.85 * scale, Math.sin(a) * 0.52 * scale);
        grp.add(rootVine);
      }

      // Layered vertex-displaced leafy foliage lobes textured with real DSLR banyan leaf clusters!
      const puffs: Array<[number, number, number, THREE.BufferGeometry, boolean]> = [
        [0, 2.08, 0, canopyGeoA, false],
        [-0.58, 1.82, 0.24, canopyGeoB, true],
        [0.64, 1.88, -0.18, canopyGeoB, true],
        [0.14, 2.52, -0.12, canopyGeoC, true],
        [-0.32, 1.72, -0.45, canopyGeoC, false],
        [0.44, 1.66, 0.42, canopyGeoC, false],
      ];
      for (const [px, py, pz, geo, isLight] of puffs) {
        const puff = new THREE.Mesh(geo, isLight ? foliageMatA : foliageMatB);
        puff.scale.set(1.14 * scale, 0.84 * scale, 1.06 * scale);
        puff.position.set(px * scale, py * scale, pz * scale);
        puff.rotation.y = rand() * Math.PI * 2;
        grp.add(puff);
      }
      return grp;
    };

    const treeSpots: Array<{ slotZ: number; x: number; scale: number }> = [
      { slotZ: 12, x: -5.6, scale: 1.25 },
      { slotZ: 27, x: 6.4, scale: 1.35 },
      { slotZ: 46, x: -7.8, scale: 1.45 },
      { slotZ: 63, x: 5.2, scale: 1.15 },
      { slotZ: 82, x: -4.9, scale: 1.3 },
      { slotZ: 98, x: 8.6, scale: 1.5 },
      { slotZ: 116, x: -8.2, scale: 1.35 },
      { slotZ: 132, x: 5.8, scale: 1.2 },
    ];
    for (const spot of treeSpots) {
      const t = buildTree(spot.scale);
      t.rotation.y = rand() * Math.PI * 2;
      this.scene.add(t);
      this.recycledProps.push({ obj: t, slotZ: spot.slotZ, baseX: spot.x, baseY: PADDY_Y });
    }

    // 5. Photorealistic PBR Taiwanese Farmhouses (`農舍`) — Weathered Concrete + Corrugated Tin Roof + Stainless Water Tower + HDR Dusk Windows
    const buildFarmhouse = (): THREE.Group => {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(3.8, 2.3, 3.0)), concreteMat);
      body.position.y = 1.15;
      grp.add(body);

      // Sloped weathered dark-green corrugated galvanized iron roof (`台灣鐵皮浪板`)
      const roof = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(4.3, 0.16, 3.5)), corrugatedMat);
      roof.position.set(0, 2.42, 0);
      roof.rotation.z = 0.08;
      grp.add(roof);

      // Iconic Taiwanese stainless steel rooftop water tower (`白鐵水塔`)
      const towerLegs = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 0.42, 8)), steelMat);
      towerLegs.position.set(1.15, 2.7, -0.6);
      grp.add(towerLegs);
      const towerTank = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.78, 12)), stainlessMat);
      towerTank.position.set(1.15, 3.25, -0.6);
      grp.add(towerTank);
      const towerCap = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(0.37, 0.22, 12)), stainlessMat);
      towerCap.position.set(1.15, 3.75, -0.6);
      grp.add(towerCap);

      // Dark window frames + HDR warm glowing evening interiors
      for (const wx of [-0.95, 0.85]) {
        const frame = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.78, 0.64, 0.05)), warnBlack);
        frame.position.set(wx, 1.25, 1.49);
        grp.add(frame);
        const win = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.66, 0.52, 0.07)), warmWindowMat);
        win.position.set(wx, 1.25, 1.50);
        grp.add(win);
      }
      const sideWin = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.07, 0.52, 0.68)), warmWindowMat);
      sideWin.position.set(-1.91, 1.25, 0.35);
      grp.add(sideWin);

      return grp;
    };

    const houseSpots: Array<{ slotZ: number; x: number; rotY: number }> = [
      { slotZ: 34, x: -12.5, rotY: 0.25 },
      { slotZ: 74, x: 13.8, rotY: -0.32 },
      { slotZ: 118, x: -14.2, rotY: 0.18 },
    ];
    for (const hs of houseSpots) {
      const h = buildFarmhouse();
      h.rotation.y = hs.rotY;
      this.scene.add(h);
      this.recycledProps.push({ obj: h, slotZ: hs.slotZ, baseX: hs.x, baseY: PADDY_Y });
    }

    // 6. Traditional Roadside Earth God Shrine (`土地公廟`) with Concrete Plinth, Glowing Altar & Red Lanterns
    const shrine = new THREE.Group();
    const plinth = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.55, 0.24, 1.35)), concreteMat);
    plinth.position.y = 0.12;
    shrine.add(plinth);

    const shrineBody = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.16, 1.02, 0.98)), shrineRedMat);
    shrineBody.position.y = 0.75;
    shrine.add(shrineBody);

    const altarGlow = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.56, 0.62, 0.08)), warmWindowMat);
    altarGlow.position.set(0, 0.66, 0.48);
    shrine.add(altarGlow);

    const roofLower = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(1.18, 0.46, 4)), shrineRoofMat);
    roofLower.rotation.y = Math.PI / 4;
    roofLower.scale.set(1.12, 1, 0.96);
    roofLower.position.y = 1.48;
    shrine.add(roofLower);
    const roofRidge = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.62, 0.12, 0.16)), shrineRoofMat);
    roofRidge.position.y = 1.72;
    shrine.add(roofRidge);

    for (const lx of [-0.52, 0.52]) {
      const lantern = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.095, 10, 8)), lanternMat);
      lantern.scale.set(0.85, 1.18, 0.85);
      lantern.position.set(lx, 1.12, 0.56);
      shrine.add(lantern);
    }
    shrine.rotation.y = 0.48;
    this.scene.add(shrine);
    this.recycledProps.push({ obj: shrine, slotZ: 58, baseX: -3.9, baseY: PADDY_Y + 0.04 });
  }

  private syncObstacles(state: SimState): void {
    const seenIds = new Set<number>();

    for (let i = 0; i < state.obstacles.length; i++) {
      const ob = state.obstacles[i];
      if (ob.z < 2.2 || ob.z > 148) continue;
      seenIds.add(ob.id);

      let entry = this.activeObstacles.get(ob.id);
      if (!entry || entry.kind !== ob.kind) {
        if (entry) this.disposeObstacle(entry);
        const bundle = createObstacleMesh3D(ob.kind, LOW_SUN_PALETTE.sunDir, this.sharedConcreteMat);
        this.obstacleGroup.add(bundle.group);
        entry = { id: ob.id, kind: ob.kind, bundle };
        this.activeObstacles.set(ob.id, entry);
      }

      entry.bundle.group.position.set(ob.x, 0, -ob.z);
      if (ob.kind === 'cart') {
        entry.bundle.group.rotation.y = ob.side > 0 ? -0.04 : 0.04;
      } else if (ob.kind === 'pole') {
        entry.bundle.group.rotation.y = ob.side > 0 ? 0 : Math.PI;
      }
    }

    for (const [id, entry] of this.activeObstacles.entries()) {
      if (!seenIds.has(id)) {
        this.disposeObstacle(entry);
        this.activeObstacles.delete(id);
      }
    }
  }

  private disposeObstacle(entry: ActiveObstacle3D): void {
    this.obstacleGroup.remove(entry.bundle.group);
    for (const d of entry.bundle.disposables) {
      d.dispose();
    }
  }

  syncMetrics(metrics: Paddy3DMetrics): void {
    if (this.disposed) return;
    const sizeChanged = metrics.width !== this.metrics.width || metrics.height !== this.metrics.height;
    this.metrics = { ...metrics };

    if (sizeChanged) {
      this.renderer.setSize(metrics.width, metrics.height, false);
      if (this.composer) {
        this.composer.setSize(metrics.width, metrics.height);
      }
      if (this.bloomPass) {
        this.bloomPass.setSize(metrics.width, metrics.height);
      }
      this.lastRenderMs = 0;
    }

    const params = computeAlignedCameraParams(
      metrics.width,
      metrics.height,
      metrics.horizonY,
      metrics.groundSpan,
      metrics.roadHalfPx,
      metrics.groundRatio,
      PLAYER_BASE_Z
    );

    this.camera.fov = params.fovDeg;
    this.camera.aspect = Math.max(0.1, metrics.width / Math.max(1, metrics.height));
    this.camera.position.set(0, params.camY, 0);
    this.camera.setViewOffset(
      metrics.width,
      metrics.height,
      0,
      params.viewOffsetY,
      metrics.width,
      metrics.height
    );
    this.camera.updateProjectionMatrix();
  }

  private scrollPbrBundle(bundle: PbrMaterialMaps, offsetY: number): void {
    bundle.map.offset.y = offsetY;
    bundle.normalMap.offset.y = offsetY;
    bundle.roughnessMap.offset.y = offsetY;
  }

  render(state: SimState, shakeX = 0, shakeY = 0): void {
    if (this.disposed) return;

    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      if (this.swSync && typeof gl.getSyncParameter === 'function') {
        const status = gl.getSyncParameter(this.swSync, gl.SYNC_STATUS);
        if (status !== gl.SIGNALED) {
          return;
        }
        gl.deleteSync(this.swSync);
        this.swSync = null;
        this.lastRenderMs = performance.now();
      }
      const now = performance.now();
      if (this.lastRenderMs > 0 && now - this.lastRenderMs < 140) {
        return;
      }
    }

    const { distance, elapsed } = state;

    // 1. Update shader uniforms & zero-slip world-space scrolling of photorealistic PBR textures
    this.skyMat.uniforms.uTime.value = elapsed;
    this.riceMat.uniforms.uTime.value = elapsed;
    this.paddyTimeUniform.value = elapsed;

    // PlaneGeometry UV.y runs opposite to -Z (moving texture toward +Z / viewer as distance increases!)
    const roadOffsetY = (distance * (ROAD_REPEAT_Y / ROAD_LEN)) % 1;
    const paddyOffsetY = (distance * (PADDY_REPEAT_Y / PADDY_LEN)) % 1;
    const grassOffsetY = (distance * (74 / ROAD_LEN)) % 1;
    this.scrollPbrBundle(this.asphaltMaps, roadOffsetY);
    this.scrollPbrBundle(this.paddyMaps, paddyOffsetY);
    this.scrollPbrBundle(this.grassMaps, grassOffsetY);

    // 2. Sync recycled 3D countryside landmarks
    for (let i = 0; i < this.recycledProps.length; i++) {
      const p = this.recycledProps[i];
      const wz = wrapLoopZ(p.slotZ, distance, LOOP_LENGTH, NEAR_CLIP_WRAP_Z);
      p.obj.position.set(p.baseX, p.baseY, wz);
    }

    // 3. Sync instanced swaying 3D rice rows
    const dummy = this.dummyObj;
    for (let i = 0; i < this.riceSlots.length; i++) {
      const s = this.riceSlots[i];
      const wz = wrapLoopZ(s.slotZ, distance, LOOP_LENGTH, NEAR_CLIP_WRAP_Z);
      dummy.position.set(s.x, s.y, wz);
      dummy.rotation.set(0, s.rotY, 0);
      dummy.scale.set(s.scaleX, s.scaleY, s.scaleX);
      dummy.updateMatrix();
      this.riceInstancedMesh.setMatrixAt(i, dummy.matrix);
    }
    this.riceInstancedMesh.instanceMatrix.needsUpdate = true;

    // 4. Sync 3D articulated Taiwanese schoolboys (`p1` & `p2`)
    updateSchoolboyRig(this.p1Rig, state.p1, state.p2, state, PLAYER_BASE_Z);
    updateSchoolboyRig(this.p2Rig, state.p2, state.p1, state, PLAYER_BASE_Z);

    // 5. Sync live 3D collidable road obstacles
    this.syncObstacles(state);

    // 6. Mirror 2D impact screen shake identically onto the 3D camera
    if (shakeX !== 0 || shakeY !== 0) {
      const params = computeAlignedCameraParams(
        this.metrics.width,
        this.metrics.height,
        this.metrics.horizonY,
        this.metrics.groundSpan,
        this.metrics.roadHalfPx,
        this.metrics.groundRatio,
        PLAYER_BASE_Z
      );
      this.camera.setViewOffset(
        this.metrics.width,
        this.metrics.height,
        -shakeX,
        params.viewOffsetY - shakeY,
        this.metrics.width,
        this.metrics.height
      );
      this.camera.updateProjectionMatrix();
    }

    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        this.swSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
      this.lastRenderMs = performance.now();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.swSync) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.deleteSync === 'function') gl.deleteSync(this.swSync);
      this.swSync = null;
    }

    for (const entry of this.activeObstacles.values()) {
      this.disposeObstacle(entry);
    }
    this.activeObstacles.clear();

    for (const d of this.p1Rig.disposables) d.dispose();
    for (const d of this.p2Rig.disposables) d.dispose();
    for (const d of this.disposables) d.dispose();

    const allPbrSets = [
      this.asphaltMaps,
      this.paddyMaps,
      this.grassMaps,
      this.concreteMaps,
      this.corrugatedMaps,
      this.foliageMaps,
      this.fabricMaps,
      this.barkMaps,
    ];
    for (const set of allPbrSets) {
      for (const t of set.disposables) t.dispose();
    }

    this.composer?.dispose();
    this.composerRT?.dispose();
    this.envRT.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.mount) {
      this.mount.removeChild(this.renderer.domElement);
    }
  }
}
