import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { computeAlignedCameraParams, wrapLoopZ } from './paddy3dCamera';
import {
  buildPaddyRoughnessPixels,
  featherOrganicEdgesRGBA,
  processChromaKeyRGBA,
  toneBalancePaddyTileRGBA,
  type ChromaKeyMode,
} from './photoChromaKey';
import { SCENES, type ObstacleKind } from './scenes';
import { PLAYER_BASE_Z, type ObstacleEntity } from './sim';

export interface Paddy3DMetrics {
  width: number;
  height: number;
  horizonY: number;
  groundSpan: number;
  roadHalfPx: number;
  groundRatio: number;
}

const LOOP_LENGTH = 140; // ~10s scenic cycle at 14 m/s walking speed
const NEAR_CLIP_WRAP_Z = 6;
const ROAD_HALF_WIDTH = SCENES.paddy.roadHalfWidth; // Exact match with gameplay road edge (0.82)
const ROAD_LEN = LOOP_LENGTH + 24;
const ROAD_REPEAT_Y = 26;
const PADDY_LEN = LOOP_LENGTH + 28;
const PADDY_REPEAT_Y = 24;

// 100% Real DSLR Taiwan Countryside Assets
const ASPHALT_TILE_URL = '/src/assets/images/paddy_asphalt_tile_1797772836249.jpg';
const HORIZON_PANO_URL = '/src/assets/images/paddy_horizon_pano_1797772838764.jpg';
const PADDY_FIELD_TILE_URL = '/src/assets/images/paddy_field_tile_1797772838906.jpg';
const BANYAN_TREE_URL = '/src/assets/images/paddy_banyan_tree_photo_1797774431820.jpg';
const FARMHOUSE_URL = '/src/assets/images/paddy_farmhouse_photo_1797774436084.jpg';
const ROADSIDE_WEEDS_URL = '/src/assets/images/paddy_roadside_weeds_photo_1797774434578.jpg';
const SHRINE_URL = '/src/assets/images/paddy_shrine_photo_1797774435850.jpg';
const TRAFFIC_CONE_URL = '/src/assets/images/paddy_traffic_cone_photo_1797774435438.jpg';
const BLUE_TRUCK_URL = '/src/assets/images/ob_blue_truck_1797700741080.jpg';
const UTILITY_POLE_URL = '/src/assets/images/ob_taiwan_pole_1797700738088.jpg';

interface RecycledProp {
  obj: THREE.Object3D;
  slotZ: number;
  baseX: number;
  baseY: number;
}

interface WeedSlot {
  x: number;
  y: number;
  slotZ: number;
  scaleX: number;
  scaleY: number;
  rotY: number;
  phase: number;
  swayAmp: number;
}

interface PhotoCardEntry {
  mesh: THREE.Mesh;
  targetHeight: number;
  flipX: boolean;
}

interface KeyedPhotoAsset {
  material: THREE.MeshBasicMaterial;
  aspect: number;
  baseAnchorX: number;
  loaded: boolean;
  cards: PhotoCardEntry[];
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

function makeSeededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** Natural earthy mossy dirt shoulder texture so asphalt blends seamlessly into flooded paddies (zero plastic curbs!). */
function createMossyShoulderTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#4f553c';
  ctx.fillRect(0, 0, size, size);

  const rand = makeSeededRand(6161);
  for (let i = 0; i < 3600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const sz = 1 + rand() * 3.5;
    const pick = rand();
    if (pick < 0.42) {
      const g = Math.floor(72 + rand() * 48);
      ctx.fillStyle = `rgba(${Math.floor(g * 0.72)},${g},${Math.floor(g * 0.44)},0.58)`;
    } else if (pick < 0.78) {
      const d = Math.floor(66 + rand() * 44);
      ctx.fillStyle = `rgba(${d + 14},${d + 6},${d - 8},0.54)`;
    } else {
      const p = Math.floor(110 + rand() * 52);
      ctx.fillStyle = `rgba(${p},${p - 2},${p - 8},0.46)`;
    }
    ctx.fillRect(x, y, sz, sz);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 28);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/** Subtle water-ripple bump map paired with the photographic flooded paddy tile. */
function createPaddyRippleBump(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  const rand = makeSeededRand(9001);
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 10 + rand() * 26;
    const v = i % 2 === 0 ? 156 : 102;
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, w, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, PADDY_REPEAT_Y);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/** Soft radial AO contact shadow for grounding real DSLR vehicles, poles, trees & farmhouses on 3D surfaces. */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5);
  g.addColorStop(0, 'rgba(10, 14, 18, 0.72)');
  g.addColorStop(0.55, 'rgba(10, 14, 18, 0.34)');
  g.addColorStop(1, 'rgba(10, 14, 18, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Angled afternoon cast ground shadow gradient (sun coming from upper-right -> cast left-back). */
function createCastShadowTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(w, h * 0.5, 0, h * 0.5);
  g.addColorStop(0, 'rgba(10, 16, 24, 0.52)');
  g.addColorStop(0.55, 'rgba(12, 18, 28, 0.28)');
  g.addColorStop(1, 'rgba(12, 18, 28, 0)');
  ctx.fillStyle = g;
  // Soft rounded shadow silhouette
  ctx.beginPath();
  ctx.ellipse(w * 0.54, h * 0.5, w * 0.46, h * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 100% Photorealistic 3D Taiwan Countryside (鄉間稻田小路) rendered with Three.js.
 * Every surface, horizon, roadside weed strip, tree, farmhouse, shrine, and collidable road obstacle
 * uses real DSLR photography grounded in one unified 3D coordinate space with zero-slip ground scroll,
 * pixel-derived asphalt relief & flooded paddy wetness specular, angled sunlight shadows, and valley fog.
 */
export class Paddy3DWorld {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly isSoftwareGl: boolean;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly maxAniso: number;

  private readonly roadTexture: THREE.Texture;
  private roadAlbedo: THREE.Texture | null = null;
  private roadBump: THREE.Texture | null = null;
  private readonly shoulderTex: THREE.CanvasTexture;
  private readonly paddyFieldTex: THREE.Texture;
  private paddyAlbedo: THREE.Texture | null = null;
  private readonly paddyBump: THREE.CanvasTexture;
  private paddyRoughness: THREE.Texture | null = null;

  private readonly cardPlaneGeo: THREE.PlaneGeometry;
  private readonly shadowPlaneGeo: THREE.PlaneGeometry;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly castShadowMat: THREE.MeshBasicMaterial;

  private readonly recycledProps: RecycledProp[] = [];
  private readonly weedSlots: WeedSlot[] = [];
  private weedMesh: THREE.InstancedMesh | null = null;
  private readonly dummy = new THREE.Object3D();

  // Unified real-DSLR 3D collidable obstacle pools (Blue Farm Truck, Taipower Utility Pole, Safety Cone)
  private readonly obstaclePools: Record<'pole' | 'cart' | 'cone', THREE.Group[]> = {
    pole: [],
    cart: [],
    cone: [],
  };
  private readonly obstaclePhotoMeshes: Record<'pole' | 'cart' | 'cone', THREE.Mesh[]> = {
    pole: [],
    cart: [],
    cone: [],
  };

  private readonly photoAssets: Record<string, KeyedPhotoAsset> = {};

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private metrics: Paddy3DMetrics = {
    width: 1280,
    height: 720,
    horizonY: 250,
    groundSpan: 470,
    roadHalfPx: 290,
    groundRatio: 0.78,
  };
  private baseCamY = 2.6;
  private syncedKey = '';
  private disposed = false;
  private swBusy = false;
  private swTimerId = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');

    this.maxAniso = this.isSoftwareGl ? 4 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7cb6e2);
    // Humid East Rift Valley mountain mist matched seamlessly to HORIZON_PANO_URL
    this.scene.fog = new THREE.FogExp2(0xbfd4e4, 0.0066);

    // Outdoor sky-bounce PBR environment map
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    if ('environmentIntensity' in this.scene) {
      (this.scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.42;
    }
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.3, 460);
    this.camera.position.set(0, 2.6, 0);
    this.camera.rotation.set(0, 0, 0);

    // Calibrated sunny Taiwan afternoon sunlight (upper-right key matching every DSLR photo + cool sky fill)
    const hemi = new THREE.HemisphereLight(0xaad4f6, 0x56643a, 0.56);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4df, 1.85);
    sun.position.set(22, 34, 14);
    if (!this.isSoftwareGl) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 110;
      sun.shadow.camera.left = -16;
      sun.shadow.camera.right = 16;
      sun.shadow.camera.top = 24;
      sun.shadow.camera.bottom = -24;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.02;
    }
    this.scene.add(sun);

    const texLoader = new THREE.TextureLoader();

    // Shared plane geometry pivoted at bottom-center (y in [0..1]) so every photo sits flush on ground!
    this.cardPlaneGeo = new THREE.PlaneGeometry(1, 1);
    this.cardPlaneGeo.translate(0, 0.5, 0);
    this.shadowPlaneGeo = new THREE.PlaneGeometry(1, 1);
    this.geometries.push(this.cardPlaneGeo, this.shadowPlaneGeo);

    const contactTex = createContactShadowTexture();
    const castTex = createCastShadowTexture();
    this.textures.push(contactTex, castTex);

    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.64,
    });
    this.castShadowMat = new THREE.MeshBasicMaterial({
      map: castTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.44,
    });
    this.materials.push(this.contactShadowMat, this.castShadowMat);

    // 1. REAL DSLR Taiwan East Rift Valley Sky + Central Mountain Range Panorama Backdrop
    const panoRadius = 188;
    const panoArc = Math.PI * 0.78;
    const panoGeo = new THREE.CylinderGeometry(
      panoRadius,
      panoRadius,
      92,
      36,
      1,
      true,
      Math.PI - panoArc * 0.5,
      panoArc
    );
    const panoUv = panoGeo.attributes.uv;
    for (let i = 0; i < panoUv.count; i++) {
      panoUv.setX(i, 1 - panoUv.getX(i));
    }
    const panoMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    this.geometries.push(panoGeo);
    this.materials.push(panoMat);
    const panoMesh = new THREE.Mesh(panoGeo, panoMat);
    panoMesh.position.set(0, 24.5, 0);
    panoMesh.visible = false;
    this.scene.add(panoMesh);

    const panoTex = texLoader.load(HORIZON_PANO_URL, (tex) => {
      if (this.disposed) return;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAniso;
      panoMat.map = tex;
      panoMat.needsUpdate = true;
      panoMesh.visible = true;
    });
    this.textures.push(panoTex);

    // Upper zenith sky cap so tall portrait mobile screens never expose a hard panorama edge
    const zenithGeo = new THREE.PlaneGeometry(420, 420);
    const zenithMat = new THREE.MeshBasicMaterial({ color: 0x1668c2, fog: false, depthWrite: false });
    this.geometries.push(zenithGeo);
    this.materials.push(zenithMat);
    const zenith = new THREE.Mesh(zenithGeo, zenithMat);
    zenith.rotation.x = Math.PI / 2;
    zenith.position.set(0, 71, -60);
    this.scene.add(zenith);

    // 2. REAL DSLR Weathered Taiwan Rural Asphalt Road (with pixel-derived bump & soft earthy shoulder edge!)
    const roadGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2.24, ROAD_LEN, 1, 1);
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.03,
    });
    this.geometries.push(roadGeo);
    this.materials.push(roadMat);

    this.roadTexture = texLoader.load(ASPHALT_TILE_URL, (tex) => {
      if (this.disposed) return;
      const img = tex.image as HTMLImageElement | undefined;
      if (img && img.width > 0) {
        const built = this.buildAsphaltMapsFromPhoto(img);
        roadMat.map = built.albedo;
        roadMat.bumpMap = built.bump;
        roadMat.bumpScale = 0.036;
        roadMat.needsUpdate = true;
        this.roadAlbedo = built.albedo;
        this.roadBump = built.bump;
        this.textures.push(built.albedo, built.bump);
      } else {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(1, ROAD_REPEAT_Y);
        tex.anisotropy = this.maxAniso;
        roadMat.map = tex;
        roadMat.needsUpdate = true;
      }
    });
    this.roadTexture.colorSpace = THREE.SRGBColorSpace;
    this.roadTexture.wrapS = THREE.RepeatWrapping;
    this.roadTexture.wrapT = THREE.RepeatWrapping;
    this.roadTexture.repeat.set(1, ROAD_REPEAT_Y);
    this.roadTexture.anisotropy = this.maxAniso;
    roadMat.map = this.roadTexture;
    this.textures.push(this.roadTexture);

    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, -LOOP_LENGTH * 0.5 + NEAR_CLIP_WRAP_Z);
    roadMesh.receiveShadow = !this.isSoftwareGl;
    this.scene.add(roadMesh);

    // Tight natural mossy-dirt rural shoulder transition (replaces wide flat brown strip)
    this.shoulderTex = createMossyShoulderTexture(this.maxAniso);
    this.textures.push(this.shoulderTex);
    const shoulderGeo = new THREE.PlaneGeometry(0.42, ROAD_LEN, 1, 1);
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.shoulderTex,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.geometries.push(shoulderGeo);
    this.materials.push(shoulderMat);

    for (const side of [-1, 1]) {
      const bank = new THREE.Mesh(shoulderGeo, shoulderMat);
      bank.rotation.x = -Math.PI / 2;
      bank.rotation.y = side * 0.24;
      bank.position.set(side * (ROAD_HALF_WIDTH + 0.24), -0.068, -LOOP_LENGTH * 0.5 + NEAR_CLIP_WRAP_Z);
      bank.receiveShadow = !this.isSoftwareGl;
      this.scene.add(bank);
    }

    // 3. REAL DSLR Flooded Taiwanese Rice Paddy Plains (seamless dense emerald blend — zero white zebra striping!)
    this.paddyBump = createPaddyRippleBump(this.maxAniso);
    this.paddyBump.repeat.set(14, PADDY_REPEAT_Y);
    const paddyGeo = new THREE.PlaneGeometry(86, PADDY_LEN, 1, 1);
    const paddyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      bumpMap: this.paddyBump,
      bumpScale: 0.018,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.35,
    });
    this.geometries.push(paddyGeo);
    this.materials.push(paddyMat);

    this.paddyFieldTex = texLoader.load(PADDY_FIELD_TILE_URL, (tex) => {
      if (this.disposed) return;
      const img = tex.image as HTMLImageElement | undefined;
      if (img && img.width > 0) {
        const built = this.buildSeamlessPaddyMapsFromPhoto(img);
        paddyMat.map = built.albedo;
        paddyMat.roughnessMap = built.roughness;
        paddyMat.roughness = 1.0;
        paddyMat.needsUpdate = true;
        this.paddyAlbedo = built.albedo;
        this.paddyRoughness = built.roughness;
        this.textures.push(built.albedo, built.roughness);
      } else {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(14, PADDY_REPEAT_Y);
        tex.anisotropy = this.maxAniso;
        paddyMat.map = tex;
        paddyMat.needsUpdate = true;
      }
    });
    this.paddyFieldTex.colorSpace = THREE.SRGBColorSpace;
    this.paddyFieldTex.wrapS = THREE.RepeatWrapping;
    this.paddyFieldTex.wrapT = THREE.RepeatWrapping;
    this.paddyFieldTex.repeat.set(14, PADDY_REPEAT_Y);
    this.paddyFieldTex.anisotropy = this.maxAniso;
    paddyMat.map = this.paddyFieldTex;
    this.textures.push(this.paddyFieldTex, this.paddyBump);

    for (const side of [-1, 1]) {
      const paddy = new THREE.Mesh(paddyGeo, paddyMat);
      paddy.rotation.x = -Math.PI / 2;
      paddy.position.set(side * 43.9, -0.14, -LOOP_LENGTH * 0.5 + NEAR_CLIP_WRAP_Z);
      paddy.receiveShadow = !this.isSoftwareGl;
      this.scene.add(paddy);
    }

    // 4. Register & async-process all 100% real DSLR chroma-keyed photo assets (with edge despill & color bleed!)
    this.registerKeyedPhotoAsset('banyan', BANYAN_TREE_URL, 'magenta', 768);
    this.registerKeyedPhotoAsset('farmhouse', FARMHOUSE_URL, 'magenta', 768);
    this.registerKeyedPhotoAsset('shrine', SHRINE_URL, 'green', 640);
    this.registerKeyedPhotoAsset('truck', BLUE_TRUCK_URL, 'green', 768);
    // Crop right past the rightmost ceramic insulator (0.78) to eliminate floating 1px photo wire dots!
    this.registerKeyedPhotoAsset('pole', UTILITY_POLE_URL, 'green', 768, { rightCropFraction: 0.78 });
    this.registerKeyedPhotoAsset('cone', TRAFFIC_CONE_URL, 'green', 512);
    // Organically feather vertical borders so roadside wild weeds never look like rectangular cardboard!
    this.registerKeyedPhotoAsset('weeds', ROADSIDE_WEEDS_URL, 'magenta', 640, { featherEdges: true });

    // 5. Build real DSLR countryside scenery (banyan trees, Taiwan farmhouses, Earth God shrine, Taipower poles + wires, berms)
    this.buildCorridorLandmarks();

    // 6. Build unified real DSLR 3D collidable road obstacles (Blue Mitsubishi Truck, Taipower Pole, Scuffed Cone)
    this.buildObstaclePools();

    // 7. Build real DSLR instanced roadside wild weeds & rice stalks hugging both asphalt edges (single draw call!)
    this.buildRoadsideWeedsInstanced();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.container.appendChild(this.renderer.domElement);
  }

  /**
   * Generates a softly feathered-shoulder albedo & luminance micro-relief bump map directly from the DSLR asphalt photo,
   * so road cracks catch sunlight and asphalt edges melt naturally into roadside gravel & wild weeds.
   */
  private buildAsphaltMapsFromPhoto(img: HTMLImageElement): {
    albedo: THREE.CanvasTexture;
    bump: THREE.CanvasTexture;
  } {
    const size = 512;
    const ac = document.createElement('canvas');
    ac.width = size;
    ac.height = size;
    const actx = ac.getContext('2d')!;
    actx.drawImage(img, 0, 0, size, size);

    // Blend the outermost 5% asphalt borders subtly into mottled rural gravel/moss so there is zero hard CG edge
    const leftGrad = actx.createLinearGradient(0, 0, size * 0.055, 0);
    leftGrad.addColorStop(0, 'rgba(78, 86, 62, 0.92)');
    leftGrad.addColorStop(0.55, 'rgba(72, 78, 60, 0.35)');
    leftGrad.addColorStop(1, 'rgba(72, 78, 60, 0)');
    actx.fillStyle = leftGrad;
    actx.fillRect(0, 0, size * 0.06, size);

    const rightGrad = actx.createLinearGradient(size, 0, size * 0.945, 0);
    rightGrad.addColorStop(0, 'rgba(78, 86, 62, 0.92)');
    rightGrad.addColorStop(0.55, 'rgba(72, 78, 60, 0.35)');
    rightGrad.addColorStop(1, 'rgba(72, 78, 60, 0)');
    actx.fillStyle = rightGrad;
    actx.fillRect(size * 0.94, 0, size * 0.06, size);

    // Derive crisp pixel-accurate grayscale relief bump map from actual asphalt luminance
    const imgData = actx.getImageData(0, 0, size, size);
    const bc = document.createElement('canvas');
    bc.width = size;
    bc.height = size;
    const bctx = bc.getContext('2d')!;
    const bData = bctx.createImageData(size, size);
    const src = imgData.data;
    const dst = bData.data;
    for (let i = 0; i < size * size; i++) {
      const o = i * 4;
      const lum = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2];
      // Boost contrast around mid-gray so asphalt cracks & pebbles pop subtly in grazing sunlight
      const v = Math.max(0, Math.min(255, Math.round(128 + (lum - 116) * 1.45)));
      dst[o] = v;
      dst[o + 1] = v;
      dst[o + 2] = v;
      dst[o + 3] = 255;
    }
    bctx.putImageData(bData, 0, 0);

    const albedo = new THREE.CanvasTexture(ac);
    albedo.colorSpace = THREE.SRGBColorSpace;
    albedo.wrapS = THREE.RepeatWrapping;
    albedo.wrapT = THREE.RepeatWrapping;
    albedo.repeat.set(1, ROAD_REPEAT_Y);
    albedo.anisotropy = this.maxAniso;

    const bump = new THREE.CanvasTexture(bc);
    bump.wrapS = THREE.RepeatWrapping;
    bump.wrapT = THREE.RepeatWrapping;
    bump.repeat.set(1, ROAD_REPEAT_Y);
    bump.anisotropy = this.maxAniso;

    return { albedo, bump };
  }

  /**
   * Cross-blends and tone-balances the flooded rice paddy photo into a seamless lush emerald rice-sea tile
   * (eliminating harsh white sky-glare zebra stripes at grazing angles) + derives a satin water roughness map.
   */
  private buildSeamlessPaddyMapsFromPhoto(img: HTMLImageElement): {
    albedo: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    // Base tile
    ctx.drawImage(img, 0, 0, size, size);
    // Offset half-tile blend in X/Y so the bright center water channel fills with lush green rice rows seamlessly
    ctx.save();
    ctx.globalAlpha = 0.46;
    const offX = Math.floor(size * 0.48);
    const offY = Math.floor(size * 0.36);
    ctx.drawImage(img, offX - size, offY - size, size, size);
    ctx.drawImage(img, offX, offY - size, size, size);
    ctx.drawImage(img, offX - size, offY, size, size);
    ctx.drawImage(img, offX, offY, size, size);
    ctx.restore();

    const imgData = ctx.getImageData(0, 0, size, size);
    const roughPixels = buildPaddyRoughnessPixels(imgData.data, size * size);
    toneBalancePaddyTileRGBA(imgData.data, size * size);
    ctx.putImageData(imgData, 0, 0);

    const rc = document.createElement('canvas');
    rc.width = size;
    rc.height = size;
    const rctx = rc.getContext('2d')!;
    const rOut = rctx.createImageData(size, size);
    rOut.data.set(roughPixels);
    rctx.putImageData(rOut, 0, 0);

    const albedo = new THREE.CanvasTexture(c);
    albedo.colorSpace = THREE.SRGBColorSpace;
    albedo.wrapS = THREE.RepeatWrapping;
    albedo.wrapT = THREE.RepeatWrapping;
    albedo.repeat.set(14, PADDY_REPEAT_Y);
    albedo.anisotropy = this.maxAniso;

    const roughness = new THREE.CanvasTexture(rc);
    roughness.wrapS = THREE.RepeatWrapping;
    roughness.wrapT = THREE.RepeatWrapping;
    roughness.repeat.set(14, PADDY_REPEAT_Y);
    roughness.anisotropy = this.maxAniso;

    return { albedo, roughness };
  }

  /**
   * Loads a real DSLR chroma-keyed photo, runs edge-despill + 3-pass color-bleed padding + tight grounded cropping,
   * and updates every registered 3D photo-card mesh with its exact real-world aspect ratio & grounded base anchor.
   */
  private registerKeyedPhotoAsset(
    key: string,
    url: string,
    mode: ChromaKeyMode,
    maxDim: number,
    opts?: { rightCropFraction?: number; featherEdges?: boolean }
  ): KeyedPhotoAsset {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      alphaTest: opts?.featherEdges ? 0.04 : 0.36,
      transparent: Boolean(opts?.featherEdges),
      depthWrite: !opts?.featherEdges,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.materials.push(mat);

    const asset: KeyedPhotoAsset = {
      material: mat,
      aspect: 1,
      baseAnchorX: 0.5,
      loaded: false,
      cards: [],
    };
    this.photoAssets[key] = asset;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      if (this.disposed) return;
      const cropRight = opts?.rightCropFraction ?? 1;
      const srcW = Math.max(16, Math.round(img.naturalWidth * cropRight));
      const srcH = img.naturalHeight;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const sw = Math.max(16, Math.round(srcW * scale));
      const sh = Math.max(16, Math.round(srcH * scale));

      const work = document.createElement('canvas');
      work.width = sw;
      work.height = sh;
      const wctx = work.getContext('2d', { willReadFrequently: true })!;
      wctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, sw, sh);
      const raw = wctx.getImageData(0, 0, sw, sh);

      const cropped = processChromaKeyRGBA(raw.data, sw, sh, mode, 3);
      if (opts?.featherEdges) {
        featherOrganicEdgesRGBA(cropped.data, cropped.width, cropped.height);
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = cropped.width;
      outCanvas.height = cropped.height;
      const octx = outCanvas.getContext('2d')!;
      const outImg = octx.createImageData(cropped.width, cropped.height);
      outImg.data.set(cropped.data);
      octx.putImageData(outImg, 0, 0);

      const tex = new THREE.CanvasTexture(outCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      this.textures.push(tex);

      asset.aspect = cropped.width / Math.max(1, cropped.height);
      asset.baseAnchorX = cropped.baseAnchorX;
      asset.loaded = true;
      mat.map = tex;
      mat.needsUpdate = true;

      for (const entry of asset.cards) {
        this.applyPhotoCardLayout(entry, asset);
      }

      if (key === 'weeds' && this.weedMesh) {
        this.weedMesh.visible = true;
      }
    };
    img.src = url;

    return asset;
  }

  private applyPhotoCardLayout(entry: PhotoCardEntry, asset: KeyedPhotoAsset): void {
    const w = entry.targetHeight * asset.aspect;
    const h = entry.targetHeight;
    entry.mesh.scale.set(entry.flipX ? -w : w, h, 1);
    // Align grounded base (trunk, concrete pole shaft, truck tires, cone base) dead-on x = 0!
    const anchorOffset = (0.5 - asset.baseAnchorX) * w;
    entry.mesh.position.x = entry.flipX ? -anchorOffset : anchorOffset;
    entry.mesh.visible = true;
  }

  private createPhotoCardMesh(assetKey: string, targetHeight: number, flipX = false): THREE.Mesh {
    const asset = this.photoAssets[assetKey];
    const mesh = new THREE.Mesh(this.cardPlaneGeo, asset.material);
    mesh.visible = false;
    const entry: PhotoCardEntry = { mesh, targetHeight, flipX };
    asset.cards.push(entry);
    if (asset.loaded) {
      this.applyPhotoCardLayout(entry, asset);
    }
    return mesh;
  }

  private createGroundedShadow(width: number, depth: number, y = 0.014): THREE.Mesh {
    const m = new THREE.Mesh(this.shadowPlaneGeo, this.contactShadowMat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    m.scale.set(width, depth, 1);
    return m;
  }

  /** Angled afternoon ground shadow cast toward left-back (consistent with upper-right sunlight in all DSLR photos). */
  private createCastSunShadow(length: number, width: number, y = 0.012): THREE.Mesh {
    const m = new THREE.Mesh(this.shadowPlaneGeo, this.castShadowMat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = -0.34;
    m.position.set(-length * 0.44, y, -length * 0.16);
    m.scale.set(length, width, 1);
    return m;
  }

  /**
   * Builds 100% real DSLR countryside scenery recycled along the 140m loop:
   * mature Taiwanese banyan trees, authentic corrugated-roof rural farmhouses, field-edge Earth God shrine,
   * outer dike Taipower utility poles connected by sagging 3D overhead wires, and muddy transverse paddy berms.
   */
  private buildCorridorLandmarks(): void {
    const wireMat = new THREE.MeshStandardMaterial({ color: 0x1a1e22, roughness: 0.72, metalness: 0.12 });
    this.materials.push(wireMat);

    const span = 20;
    const wireCurveA = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.62, 4.62, 0),
      new THREE.Vector3(-0.62, 4.08, -span * 0.5),
      new THREE.Vector3(-0.62, 4.62, -span),
    ]);
    const wireCurveB = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.62, 4.62, 0),
      new THREE.Vector3(0.62, 4.14, -span * 0.5),
      new THREE.Vector3(0.62, 4.62, -span),
    ]);
    const wireGeoA = new THREE.TubeGeometry(wireCurveA, 10, 0.014, 4, false);
    const wireGeoB = new THREE.TubeGeometry(wireCurveB, 10, 0.014, 4, false);
    this.geometries.push(wireGeoA, wireGeoB);

    // 1. Outer Field-Dike Real DSLR Taipower Utility Poles + Sagging Overhead Power Lines
    const poleCount = Math.floor(LOOP_LENGTH / span);
    for (let i = 0; i < poleCount; i++) {
      const slotZ = i * span + 6;

      const poleGroup = new THREE.Group();
      poleGroup.add(this.createGroundedShadow(0.65, 0.65, 0.02));
      poleGroup.add(this.createCastSunShadow(2.4, 0.28, 0.018));
      poleGroup.add(this.createPhotoCardMesh('pole', 5.35, false));
      poleGroup.add(new THREE.Mesh(wireGeoA, wireMat));
      poleGroup.add(new THREE.Mesh(wireGeoB, wireMat));
      this.addRecycledProp(poleGroup, slotZ, ROAD_HALF_WIDTH + 2.55, -0.14);
    }

    // 2. Real DSLR Mature Taiwanese Banyan Trees (老榕樹)
    const treePlacements = [
      { slotZ: 22, x: -5.1, h: 5.5, flipX: false },
      { slotZ: 62, x: 6.2, h: 5.1, flipX: true },
      { slotZ: 96, x: -5.8, h: 6.0, flipX: true },
      { slotZ: 128, x: 5.2, h: 4.9, flipX: false },
    ];
    for (const tp of treePlacements) {
      const grp = new THREE.Group();
      grp.add(this.createGroundedShadow(tp.h * 0.72, tp.h * 0.45, 0.02));
      grp.add(this.createCastSunShadow(tp.h * 0.85, tp.h * 0.42, 0.018));
      grp.add(this.createPhotoCardMesh('banyan', tp.h, tp.flipX));
      this.addRecycledProp(grp, tp.slotZ, tp.x, -0.16);
    }

    // 3. Real DSLR Taiwanese Countryside Farmhouses (台灣鄉下透天鐵皮農舍 + 白鐵水塔)
    const housePlacements = [
      { slotZ: 42, x: -11.4, h: 6.3, flipX: false },
      { slotZ: 108, x: 12.2, h: 6.1, flipX: true },
    ];
    for (const hp of housePlacements) {
      const grp = new THREE.Group();
      grp.add(this.createGroundedShadow(hp.h * 1.15, hp.h * 0.62, 0.04));
      grp.add(this.createPhotoCardMesh('farmhouse', hp.h, hp.flipX));
      // Add real DSLR roadside weed bank along the brick courtyard base so it blends organically into the paddies!
      const baseWeeds = this.createPhotoCardMesh('weeds', 0.92, hp.flipX);
      baseWeeds.position.set(0, 0.05, 0.25);
      grp.add(baseWeeds);
      this.addRecycledProp(grp, hp.slotZ, hp.x, -0.24);
    }

    // 4. Real DSLR Field-Edge Earth God Shrine (福德正神 土地公廟)
    const shrineGrp = new THREE.Group();
    shrineGrp.add(this.createGroundedShadow(2.7, 1.5, 0.02));
    shrineGrp.add(this.createCastSunShadow(2.2, 1.1, 0.018));
    shrineGrp.add(this.createPhotoCardMesh('shrine', 2.45, false));
    this.addRecycledProp(shrineGrp, 76, -3.95, -0.14);
  }

  /**
   * Builds unified real-DSLR 3D collidable obstacle pools standing directly on the 3D asphalt road
   * (Blue Mitsubishi Farm Truck, Road-Edge Taipower Utility Pole, Scuffed Taiwanese Safety Cone).
   */
  private buildObstaclePools(): void {
    const buildRoadPole = (): { group: THREE.Group; photo: THREE.Mesh } => {
      const g = new THREE.Group();
      g.add(this.createGroundedShadow(0.46, 0.42));
      g.add(this.createCastSunShadow(1.65, 0.22));
      const photo = this.createPhotoCardMesh('pole', 4.65, false);
      g.add(photo);
      g.visible = false;
      this.scene.add(g);
      return { group: g, photo };
    };

    const buildBlueTruck = (): { group: THREE.Group; photo: THREE.Mesh } => {
      const g = new THREE.Group();
      // Grounded dark chassis underside AO shadow + angled afternoon cast shadow on the asphalt
      g.add(this.createGroundedShadow(0.92, 1.35, 0.015));
      g.add(this.createCastSunShadow(1.32, 0.78, 0.012));
      const photo = this.createPhotoCardMesh('truck', 0.98, false);
      g.add(photo);
      g.visible = false;
      this.scene.add(g);
      return { group: g, photo };
    };

    const buildTrafficCone = (): { group: THREE.Group; photo: THREE.Mesh } => {
      const g = new THREE.Group();
      g.add(this.createGroundedShadow(0.38, 0.36, 0.015));
      g.add(this.createCastSunShadow(0.58, 0.22, 0.012));
      const photo = this.createPhotoCardMesh('cone', 0.5, false);
      g.add(photo);
      g.visible = false;
      this.scene.add(g);
      return { group: g, photo };
    };

    for (let i = 0; i < 6; i++) {
      const p = buildRoadPole();
      this.obstaclePools.pole.push(p.group);
      this.obstaclePhotoMeshes.pole.push(p.photo);

      const c = buildBlueTruck();
      this.obstaclePools.cart.push(c.group);
      this.obstaclePhotoMeshes.cart.push(c.photo);

      const k = buildTrafficCone();
      this.obstaclePools.cone.push(k.group);
      this.obstaclePhotoMeshes.cone.push(k.photo);
    }
  }

  /**
   * Single-draw-call InstancedMesh of low, softly alpha-feathered DSLR Taiwanese roadside grass tufts
   * tucked naturally along the asphalt-to-paddy shoulder (zero floating mid-field boxes!).
   */
  private buildRoadsideWeedsInstanced(): void {
    const asset = this.photoAssets.weeds;
    const rand = makeSeededRand(4242);

    const edgeStep = 3.8;
    const edgeCount = Math.floor(LOOP_LENGTH / edgeStep);
    for (const side of [-1, 1]) {
      for (let i = 0; i < edgeCount; i++) {
        if (rand() < 0.35) continue;
        const slotZ = i * edgeStep + (side > 0 ? 1.8 : 0) + (rand() - 0.5) * 1.4;
        const h = 0.19 + rand() * 0.13;
        const w = h * (2.5 + rand() * 0.6);
        this.weedSlots.push({
          x: side * (ROAD_HALF_WIDTH + 0.28 + rand() * 0.16),
          y: -0.095,
          slotZ,
          scaleX: (rand() > 0.5 ? 1 : -1) * w,
          scaleY: h,
          rotY: (rand() - 0.5) * 0.16,
          phase: rand() * Math.PI * 2,
          swayAmp: 0.025,
        });
      }
    }

    const inst = new THREE.InstancedMesh(this.cardPlaneGeo, asset.material, this.weedSlots.length);
    inst.frustumCulled = false;
    inst.visible = asset.loaded;
    this.weedMesh = inst;
    this.updateWeedInstances(0, 0);
    this.scene.add(inst);
  }

  private updateWeedInstances(distance: number, elapsed: number): void {
    if (!this.weedMesh) return;
    const count = this.weedSlots.length;
    for (let i = 0; i < count; i++) {
      const s = this.weedSlots[i];
      const z = wrapLoopZ(s.slotZ, distance, LOOP_LENGTH, NEAR_CLIP_WRAP_Z);
      const sway = Math.sin(elapsed * 2.0 + s.phase + s.x * 0.35) * s.swayAmp;
      this.dummy.position.set(s.x, s.y, z);
      this.dummy.rotation.set(0, s.rotY, sway);
      this.dummy.scale.set(s.scaleX, s.scaleY, 1);
      this.dummy.updateMatrix();
      this.weedMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.weedMesh.instanceMatrix.needsUpdate = true;
  }

  private mapObstaclePoolKey(kind: ObstacleKind): 'pole' | 'cart' | 'cone' {
    if (kind === 'cart' || kind === 'scooter' || kind === 'transformer') return 'cart';
    if (kind === 'cone' || kind === 'pot' || kind === 'bench') return 'cone';
    return 'pole';
  }

  private syncObstacles(obstacles: readonly ObstacleEntity[]): void {
    const used = { pole: 0, cart: 0, cone: 0 };
    const poleAsset = this.photoAssets.pole;

    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      if (ob.z < 5.2 || ob.z > 152) continue;

      const key = this.mapObstaclePoolKey(ob.kind);
      const pool = this.obstaclePools[key];
      const idx = used[key];
      if (idx >= pool.length) continue;
      used[key] = idx + 1;

      const group = pool[idx];
      group.visible = true;
      group.position.set(ob.x, 0, -ob.z);

      // Mirror left-side utility poles so crossarm power wires extend outward into the field naturally!
      if (key === 'pole' && poleAsset.loaded) {
        const photo = this.obstaclePhotoMeshes.pole[idx];
        const w = 4.65 * poleAsset.aspect;
        const flipLeft = ob.side < 0;
        photo.scale.set(flipLeft ? -w : w, 4.65, 1);
        const anchorOffset = (0.5 - poleAsset.baseAnchorX) * w;
        photo.position.x = flipLeft ? -anchorOffset : anchorOffset;
      }
    }

    for (const key of ['pole', 'cart', 'cone'] as const) {
      const pool = this.obstaclePools[key];
      for (let i = used[key]; i < pool.length; i++) {
        pool[i].visible = false;
      }
    }
  }

  private addRecycledProp(obj: THREE.Object3D, slotZ: number, baseX: number, baseY: number): void {
    obj.position.set(baseX, baseY, wrapLoopZ(slotZ, 0, LOOP_LENGTH, NEAR_CLIP_WRAP_Z));
    this.scene.add(obj);
    this.recycledProps.push({ obj, slotZ, baseX, baseY });
  }

  syncMetrics(m: Paddy3DMetrics): void {
    const w = Math.max(240, Math.floor(m.width));
    const h = Math.max(320, Math.floor(m.height));
    const key = `${w}|${h}|${m.horizonY.toFixed(1)}|${m.groundSpan.toFixed(1)}|${m.roadHalfPx.toFixed(1)}|${m.groundRatio.toFixed(3)}`;
    if (key === this.syncedKey) return;
    this.syncedKey = key;
    this.metrics = m;

    if (this.isSoftwareGl) {
      const scale = Math.min(1, 760 / Math.max(w, h));
      this.renderer.setPixelRatio(scale);
    }
    this.renderer.setSize(w, h, false);

    const aligned = computeAlignedCameraParams(
      w,
      h,
      m.horizonY,
      m.groundSpan,
      m.roadHalfPx,
      m.groundRatio,
      PLAYER_BASE_Z
    );

    this.baseCamY = aligned.camY;
    this.camera.fov = aligned.fovDeg;
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, 0, aligned.viewOffsetY, w, h);
    this.camera.position.set(0, this.baseCamY, 0);
    this.camera.updateProjectionMatrix();
  }

  /** Renders one unified photorealistic 3D frame synchronized 1:1 with walking distance, obstacles & impact shake. */
  render(
    distance: number,
    elapsed: number,
    obstacles: readonly ObstacleEntity[],
    shakeX = 0,
    shakeY = 0
  ): void {
    if (this.disposed) return;
    if (this.isSoftwareGl && this.swBusy) return;

    // 100% zero-slip ground UV scroll locked to exact road/paddy meter ratios
    const roadScroll = (distance / ROAD_LEN) * ROAD_REPEAT_Y;
    this.roadTexture.offset.y = roadScroll;
    if (this.roadAlbedo) this.roadAlbedo.offset.y = roadScroll;
    if (this.roadBump) this.roadBump.offset.y = roadScroll;

    this.shoulderTex.offset.y = (distance / ROAD_LEN) * 28;

    const paddyScroll = (distance / PADDY_LEN) * PADDY_REPEAT_Y;
    this.paddyFieldTex.offset.y = paddyScroll;
    if (this.paddyAlbedo) this.paddyAlbedo.offset.y = paddyScroll;
    if (this.paddyRoughness) this.paddyRoughness.offset.y = paddyScroll;
    this.paddyBump.offset.y = paddyScroll + elapsed * 0.035;

    // Recycle all real DSLR countryside landmarks seamlessly
    for (let i = 0; i < this.recycledProps.length; i++) {
      const p = this.recycledProps[i];
      p.obj.position.z = wrapLoopZ(p.slotZ, distance, LOOP_LENGTH, NEAR_CLIP_WRAP_Z);
    }

    // Sync real DSLR 3D collidable road obstacles (Blue Truck, Taipower Pole, Safety Cone)
    this.syncObstacles(obstacles);

    // Update swaying instanced real DSLR roadside weeds & rice stalks
    this.updateWeedInstances(distance, elapsed);

    // Sync subtle impact shake with 2D character overlay
    const sxWorld = (shakeX / Math.max(1, this.metrics.roadHalfPx)) * 0.45;
    const syWorld = (-shakeY / Math.max(1, this.metrics.roadHalfPx)) * 0.45;
    this.camera.position.set(sxWorld, this.baseCamY + syWorld, 0);

    this.renderer.render(this.scene, this.camera);

    // Pace software WebGL (SwiftShader) via WebGL2 fence sync
    if (this.isSoftwareGl) {
      this.swBusy = true;
      const gl = this.renderer.getContext();
      if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (this.disposed) return;
          const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (state === gl.UNSIGNALED) {
            this.swTimerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            this.swTimerId = window.setTimeout(() => {
              this.swBusy = false;
            }, 80);
          }
        };
        this.swTimerId = window.setTimeout(poll, 5);
      } else {
        this.swTimerId = window.setTimeout(() => {
          this.swBusy = false;
        }, 80);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.swTimerId) {
      window.clearTimeout(this.swTimerId);
      this.swTimerId = 0;
    }
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.envRT.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
