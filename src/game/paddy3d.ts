import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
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
  createLowSunRiceMaterial,
  createLowSunSkyMaterial,
} from './lowSunShaders';
import { LOOP_LENGTH, NEAR_CLIP_WRAP_Z, POLE_SPACING, POLE_RADIUS, POLE_X, POLE_SLOTS } from './paddyLayout';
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

const ROAD_HALF_WIDTH = SCENES.paddy.roadHalfWidth; // Exact match with gameplay road edge (0.82)
const ROAD_LEN = 176;
const ROAD_REPEAT_Y = 58;
const PADDY_LEN = 196;
const PADDY_REPEAT_X = 36;
const PADDY_REPEAT_Y = 44;
const PADDY_Y = -0.14;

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
  shadeRadius?: number;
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
  private readonly sceneryTravel = { value: 0 };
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
  private riceInstancedMesh!: THREE.InstancedMesh;
  readonly economy: boolean;

  private readonly p1Rig: SchoolboyRig;
  private readonly p2Rig: SchoolboyRig;
  private readonly obstacleGroup = new THREE.Group();
  private readonly activeObstacles = new Map<number, ActiveObstacle3D>();

  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
  private disposed = false;
  private lastRenderMs = 0;
  private swSync: WebGLSync | null = null;
  private metrics: Paddy3DMetrics = {
    width: 1,
    height: 1,
    horizonY: 280,
    groundSpan: 440,
    roadHalfPx: 300,
    groundRatio: 0.68,
  };

  constructor(mount: HTMLElement) {
    this.mount = mount;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.economy = this.isSoftwareGl || window.matchMedia('(any-pointer: coarse), (max-width: 600px)').matches;
    const fullEffects = !this.economy;

    this.renderer = new THREE.WebGLRenderer({
      antialias: fullEffects,
      alpha: false,
      powerPreference: this.economy ? 'low-power' : 'default',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = fullEffects;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setPixelRatio(this.economy ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));

    const maxAniso = this.isSoftwareGl ? 1 : Math.min(this.economy ? 2 : 4, this.renderer.capabilities.getMaxAnisotropy() || 1);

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

    // Skip HDR postprocessing on mobile and software WebGL.
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let composerRT: THREE.WebGLRenderTarget | null = null;
    if (fullEffects) {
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
          0.095, // tasteful cinematic optical bloom strength
          0.58, // soft golden atmospheric spread radius
          1.2  // HDR threshold: only sun disc, water glints, dusk windows & red taillights bloom!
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
    if (fullEffects) {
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
        color: 0xb5b3b0,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.22,
        normalScale: new THREE.Vector2(0.18, 0.18),
      }),
      sunDir,
      ROAD_HALF_WIDTH,
      this.sceneryTravel,
      POLE_SPACING,
      POLE_X,
      NEAR_CLIP_WRAP_Z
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

    const fieldShade = new THREE.CanvasTexture(document.createElement('canvas'));
    fieldShade.wrapT = THREE.RepeatWrapping;
    fieldShade.flipY = false;
    this.disposables.push(fieldShade);
    const paddyMat = applyPhotoPaddyWaterHook(
      new THREE.MeshStandardMaterial({
        color: 0x9eb375,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.18,
        normalScale: new THREE.Vector2(0.45, 0.45),
      }),
      sunDir,
      this.paddyTimeUniform,
      this.sceneryTravel,
      fieldShade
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
        normalScale: new THREE.Vector2(0.45, 0.45),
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
        metalness: 0.0,
        envMapIntensity: 0.08,
        normalScale: new THREE.Vector2(0.32, 0.32),
      }),
      sunDir,
      0.14
    );
    const foliageMatB = applyLowSunRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xb0bc9e,
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.08,
        normalScale: new THREE.Vector2(0.26, 0.26),
      }),
      sunDir,
      0.12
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

    // Place the mountains at infinity, behind every real piece of geometry.
    const plate = new THREE.TextureLoader().load(
      '/src/assets/images/taiwan_paddy_pov_1797667737647.jpg',
      () => { if (!this.disposed) this.skyMat.uniforms.uReady.value = true; }
    );
    this.disposables.push(plate);
    plate.colorSpace = THREE.SRGBColorSpace;
    this.skyMat = createLowSunSkyMaterial(plate, LOW_SUN_PALETTE.fogHex, useHdrComposer);
    const sky = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(2, 2)), this.skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = 1;
    this.disposables.push(this.skyMat);
    this.scene.add(sky);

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
      fieldShade,
      this.sceneryTravel,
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

    this.bakeFieldShade(fieldShade);
    this.batchRoadsideMeshes(grassEmbankMat);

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
    const bankWidth = 0.57;
    // Weathered concrete channel lips frame the recessed drain.
    const channelGeo = this.trackGeo(new THREE.BoxGeometry(0.072, 0.17, ROAD_LEN));
    const uv = channelGeo.attributes.uv;
    const pos = channelGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) + pos.getY(i), -pos.getZ(i) * 0.2);
    }
    const channelMat = new THREE.MeshLambertMaterial({ color: 0x978e79, map: this.concreteMaps.map });
    channelMat.onBeforeCompile = shader => {
      shader.uniforms.uTravel = this.sceneryTravel;
      shader.vertexShader = 'uniform float uTravel;\n' + shader.vertexShader.replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vMapUv.y += uTravel * 0.2 * mapTransform[1][1];`
      );
    };
    const floorGeo = this.trackGeo(new THREE.BoxGeometry(0.21, 0.025, ROAD_LEN));
    const floorMat = new THREE.MeshBasicMaterial({color: 0x45493e});
    this.disposables.push(channelMat, floorMat);
    for (const side of [-1, 1]) {
      for (const offset of [0.54, 0.81]) {
        const wall = new THREE.Mesh(channelGeo, channelMat);
        wall.position.set(side * (ROAD_HALF_WIDTH + offset), -0.127, 14 - ROAD_LEN / 2);
        this.scene.add(wall);
      }
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.position.set(side * (ROAD_HALF_WIDTH + 0.675), -0.14, 14 - ROAD_LEN / 2);
      this.scene.add(floor);
    }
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

    // Each instance stores a permanent row position. The vertex shader scrolls
    // two 28 m parcels in sync with the dikes without uploading matrices per frame.
    const loop = this.riceMat.uniforms.uLoop.value as number;
    const matrices: THREE.Matrix4[] = [];
    const stalk = new THREE.Object3D();
    for (let row = 0; row < loop; row += 0.4) {
      for (const side of [-1, 1]) {
        if (rand() < 0.75) {
          stalk.position.set(side * (0.96 + rand() * 0.28), -0.064, row);
          stalk.scale.set(0.85, 0.28 + rand() * 0.42, 0.85);
          stalk.rotation.y = rand() * Math.PI;
          stalk.updateMatrix();
          matrices.push(stalk.matrix.clone());
        }
        if (Math.abs(row % 28 - 14) < 0.52) continue;
        const cols = this.economy ? 9 : 14;
        for (let c = 0; c < cols; c++) {
          stalk.position.set(side * (1.69 + c * 0.39 + rand() * 0.09), PADDY_Y - 0.015, row + rand() * 0.1);
          stalk.scale.set(1.65, 1.15 + rand() * 0.55, 1.65);
          stalk.rotation.y = rand() * Math.PI * 2;
          stalk.updateMatrix();
          matrices.push(stalk.matrix.clone());
        }
      }
    }
    this.riceInstancedMesh = new THREE.InstancedMesh(clumpGeo, this.riceMat, matrices.length);
    matrices.forEach((m, i) => this.riceInstancedMesh.setMatrixAt(i, m));
    this.riceInstancedMesh.frustumCulled = false;
    this.scene.add(this.riceInstancedMesh);
  }

  // Bake one 40 x 140 m strip. Both the water and swaying rice read the same
  // transmittance mask so no real-time shadow map is needed for landmarks.
  private bakeFieldShade(texture: THREE.CanvasTexture) {
    const canvas = texture.image as HTMLCanvasElement;
    canvas.width = 256;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(canvas.width / 40, canvas.height / LOOP_LENGTH);
    const patch = (x: number, z: number, width: number, length: number, strength: number) => {
      ctx.save();
      ctx.translate(x + 20, z);
      ctx.rotate(0.19);
      ctx.scale(width, length);
      const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      fade.addColorStop(0, `rgba(0,0,0,${strength})`);
      fade.addColorStop(0.55, `rgba(0,0,0,${strength * 0.72})`);
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(-1,-1,2,2);
      ctx.restore();
    };
    for (const prop of this.recycledProps) {
      const size = prop.shadeRadius;
      if (!size) continue;
      for (const offset of [0, LOOP_LENGTH]) {
        const z = prop.slotZ + offset;
        patch(prop.baseX, z, size, size, 0.86);
        patch(prop.baseX - size*0.45, z - size*2.4, size*1.28, size*2.65, 0.63);
      }
    }
    texture.needsUpdate = true;
  }

  /** Bake repeated rigid props into one draw per dedicated material. Move the
   * whole prop at the loop seam, including vertices of long sagging wires. */
  private batchRoadsideMeshes(bank: THREE.Material) {
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    const slots = new Map<THREE.Mesh, number>();
    for (const { obj, baseX, baseY, slotZ } of this.recycledProps) {
      obj.position.set(baseX, baseY, 0);
      obj.updateMatrixWorld(true);
      obj.traverse(child => {
        if (!(child instanceof THREE.Mesh)) return;
        const mat = child.material;
        // Leave shared gameplay/ground materials and sorted shadows untouched.
        if (Array.isArray(mat) || mat.transparent || mat === bank || mat === this.sharedConcreteMat) return;
        if (!batches.has(mat)) batches.set(mat, []);
        batches.get(mat)!.push(child);
        slots.set(child, slotZ);
      });
    }
    for (const [mat, meshes] of batches) {
      if (meshes.length < 3) continue;
      const parts = meshes.map(mesh => {
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        geo.applyMatrix4(mesh.matrixWorld);
        const slot = new Float32Array(geo.attributes.position.count).fill(slots.get(mesh)!);
        geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
        return geo;
      });
      const merged = mergeGeometries(parts);
      parts.forEach(part => part.dispose());
      if (!merged) continue;
      const compile = mat.onBeforeCompile.bind(mat);
      const key = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => key + '_roadside';
      mat.onBeforeCompile = (shader, renderer) => {
        compile(shader, renderer);
        shader.uniforms.uTravel = this.sceneryTravel;
        shader.vertexShader = 'attribute float aSlot; uniform float uTravel;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          transformed.z += ${NEAR_CLIP_WRAP_Z.toFixed(1)} - mod(aSlot - uTravel, ${LOOP_LENGTH.toFixed(1)});`
        );
      };
      const batch = new THREE.Mesh(this.trackGeo(merged), mat);
      batch.frustumCulled = false;
      this.scene.add(batch);
      meshes.forEach(mesh => mesh.removeFromParent());
    }
  }

  private addVillageSign(slotZ: number, title: string, subtitle: string, steel: THREE.Material) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 224;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#075648';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = ctx.fillStyle = '#fffde7';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(10, 10, 492, 204, 15);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = 'bold 96px sans-serif';
    ctx.fillText(title, 308, 117);
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(subtitle, 308, 176);
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(45, 100);
    ctx.lineTo(89, 54);
    ctx.lineTo(133, 100);
    ctx.moveTo(89, 54);
    ctx.lineTo(89, 175);
    ctx.stroke();
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.MeshBasicMaterial({ map });
    this.disposables.push(map, face);
    const sign = new THREE.Group();
    const panel = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(1.16, 0.51)), face);
    panel.position.set(0, 1.73, 0.045);
    const support = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.03, 0.04, 1.82, 8)), steel);
    support.position.y = 0.91;
    sign.add(support, panel);
    sign.rotation.y = 0.14;
    this.scene.add(sign);
    this.recycledProps.push({obj: sign, slotZ, baseX: -1.61, baseY: -0.08});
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

    const warnBlack = this.makeRimMat(0x181a1f, 0.65, 0.05, 0.3);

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
    // A diagonal warning sleeve like the ones at the edge of farm roads.
    const sleeve = document.createElement('canvas');
    sleeve.width = sleeve.height = 128;
    const paint = sleeve.getContext('2d')!;
    paint.fillStyle = '#26261f';
    paint.fillRect(0, 0, 128, 128);
    paint.strokeStyle = '#ecc044';
    paint.lineWidth = 12;
    for (let y = 0; y <= 256; y += 32) {
      paint.beginPath();
      paint.moveTo(0, y);
      paint.lineTo(128, y - 128);
      paint.stroke();
    }
    const sleeveMap = new THREE.CanvasTexture(sleeve);
    sleeveMap.colorSpace = THREE.SRGBColorSpace;
    const sleeveMat = new THREE.MeshLambertMaterial({ map: sleeveMap });
    const sleeveGeo = this.trackGeo(new THREE.CylinderGeometry(0.096, POLE_RADIUS, 0.65, 12, 1, true));
    this.disposables.push(sleeveMat, sleeveMap);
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
        new THREE.Vector3(wx, yTop - sag, POLE_SPACING * 0.5),
        new THREE.Vector3(wx, yTop, POLE_SPACING)
      );
      wireGeos.push(this.trackGeo(new THREE.TubeGeometry(curve, 14, 0.012, 4, false)));
    }

    for (const z of POLE_SLOTS) {
      const poleGrp = new THREE.Group();

      const shaft = new THREE.Mesh(poleShaftGeo, concreteMat);
      shaft.position.y = 2.22;
      poleGrp.add(shaft);

      const warning = new THREE.Mesh(sleeveGeo, sleeveMat);
      warning.position.y = 0.41;
      poleGrp.add(warning);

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

      this.scene.add(poleGrp);
      this.recycledProps.push({
        obj: poleGrp,
        slotZ: z,
        baseX: POLE_X,
        baseY: -0.06,
      });
    }

    this.addVillageSign(28, '稻香里', 'Daoxiang', steelMat);
    this.addVillageSign(102, '水尾橋', 'Shuiwei Bridge', steelMat);

    // 4. Photorealistic PBR Banyan Trees (Furrowed Bark + Displaced Leafy Canopy Clusters + Aerial Roots!)
    const canopyGeoA = this.trackGeo(buildOrganicCanopyGeo(0.92, 1.2));
    const canopyGeoB = this.trackGeo(buildOrganicCanopyGeo(0.70, 3.7));
    const canopyGeoC = this.trackGeo(buildOrganicCanopyGeo(0.60, 7.1));

    // A sparse outer layer breaks the silhouette of the opaque crown.
    // Generate this cutout once, then batch all leaf clusters together.
    const leaves = document.createElement('canvas');
    leaves.width = leaves.height = 256;
    const brush = leaves.getContext('2d')!;
    const leafRand = makeSeededRand(937);
    for (let twig = 0; twig < 38; twig++) {
      const angle = leafRand() * Math.PI * 2;
      const length = 45 + leafRand()*66;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      brush.strokeStyle = '#443e21';
      brush.beginPath();
      brush.moveTo(128,128);
      brush.lineTo(128 + length*dx,128 + length*dy);
      brush.stroke();
      for (let k = 0; k < 18; k++) {
        const d = length * (0.32 + leafRand()*0.68);
        const side = (k%2 ? 1 : -1) * (3 + leafRand()*11);
        brush.fillStyle = ['#263a19','#475524','#66722a','#91a343','#354922'][Math.floor(leafRand()*5)];
        brush.beginPath();
        brush.ellipse(128 + dx*d - dy*side,128 + dy*d + dx*side,6 + leafRand()*7,3 + leafRand()*3,angle + side*0.08,0,2*Math.PI);
        brush.fill();
      }
    }
    const leafMap = new THREE.CanvasTexture(leaves);
    leafMap.colorSpace = THREE.SRGBColorSpace;
    const fringe = new THREE.MeshBasicMaterial({map: leafMap, alphaTest: 0.52, side: THREE.DoubleSide});
    this.disposables.push(fringe,leafMap);
    const branchGeo = this.trackGeo(new THREE.PlaneGeometry(1,1));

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
        puff.scale.set(0.97 * scale, 0.73 * scale, 0.91 * scale);
        puff.position.set(px * scale, py * scale, pz * scale);
        puff.rotation.y = rand() * Math.PI * 2;
        grp.add(puff);
        const radius = geo === canopyGeoA ? 0.92 : geo === canopyGeoB ? 0.7 : 0.6;
        for (let n = 0; n < 7; n++) {
          const az = n * 2.4 + rand();
          const h = rand()*1.8 - 0.85;
          const spread = Math.sqrt(1 - h*h);
          const sprig = new THREE.Mesh(branchGeo,fringe);
          sprig.position.set(
            px + Math.cos(az)*spread*radius, py + h*radius*0.78, pz + Math.sin(az)*spread*radius
          ).multiplyScalar(scale);
          sprig.scale.setScalar(scale * radius * (0.75 + rand()*0.58));
          sprig.rotation.set(rand()-0.5,az,rand()*3);
          grp.add(sprig);
        }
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
      this.recycledProps.push({ obj: t, slotZ: spot.slotZ, baseX: spot.x, shadeRadius: spot.scale * 1.3, baseY: PADDY_Y });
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
      this.recycledProps.push({ obj: h, slotZ: hs.slotZ, baseX: hs.x, shadeRadius: 3.2, baseY: PADDY_Y });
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

    for (const lx of [-0.18, 0.18]) {
      const lantern = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.095, 10, 8)), lanternMat);
      lantern.scale.set(0.85, 1.18, 0.85);
      lantern.position.set(lx, 1.12, 0.56);
      shrine.add(lantern);
    }
    shrine.rotation.y = 0.48;
    this.scene.add(shrine);
    this.recycledProps.push({ obj: shrine, slotZ: 58, baseX: -3.9, shadeRadius: 1.4, baseY: PADDY_Y + 0.04 });
  }

  private syncObstacles(state: SimState): void {
    const seenIds = new Set<number>();

    for (let i = 0; i < state.obstacles.length; i++) {
      const ob = state.obstacles[i];
      // Pole geometry already belongs to the wired row above.
      if (ob.kind === 'pole') continue;
      if (ob.z < 2.2 || ob.z > 148) continue;
      seenIds.add(ob.id);

      let entry = this.activeObstacles.get(ob.id);
      if (!entry || entry.kind !== ob.kind) {
        if (entry) this.disposeObstacle(entry);
        const bundle = createObstacleMesh3D(ob.kind, LOW_SUN_PALETTE.sunDir);
        this.obstacleGroup.add(bundle.group);
        entry = { id: ob.id, kind: ob.kind, bundle };
        this.activeObstacles.set(ob.id, entry);
      }

      entry.bundle.group.position.set(ob.x, 0, -ob.z);
      if (ob.kind === 'cart') {
        entry.bundle.group.rotation.y = ob.side > 0 ? -0.04 : 0.04;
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

    const skyHeight = Math.max(1, metrics.horizonY);
    const cropScale = Math.max(metrics.width / 1200, skyHeight / 340);
    this.skyMat.uniforms.uCrop.value.set(
      metrics.width / (1200 * cropScale), skyHeight / (896 * cropScale), skyHeight / metrics.height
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
    this.riceMat.uniforms.uTravel.value = distance % this.riceMat.uniforms.uLoop.value;
    this.riceMat.uniforms.uTime.value = elapsed;
    this.paddyTimeUniform.value = elapsed;
    this.sceneryTravel.value = distance % LOOP_LENGTH;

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

    this.riceInstancedMesh.dispose();
    this.bloomPass?.dispose();
    this.composer?.dispose();
    this.composerRT?.dispose();
    this.envRT.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.mount) {
      this.mount.removeChild(this.renderer.domElement);
    }
  }
}
