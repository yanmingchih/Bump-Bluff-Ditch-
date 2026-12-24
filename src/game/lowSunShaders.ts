import * as THREE from 'three';
import type { Vec3Tuple } from './lowSunMath';

const GLSL_NOISE_LIB = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  v += 0.65 * vnoise(p);
  v += 0.35 * vnoise(p * 2.13 + vec2(17.1, 31.7));
  return v;
}

float fbm3(vec2 p) {
  float v = 0.0;
  v += 0.55 * vnoise(p);
  v += 0.30 * vnoise(p * 2.07 + vec2(13.4, 29.2));
  v += 0.15 * vnoise(p * 4.31 + vec2(41.9, 11.3));
  return v;
}
`;

function toVec3(t: Vec3Tuple): THREE.Vector3 {
  return new THREE.Vector3(t.x, t.y, t.z).normalize();
}

function outputFooter(hdrComposer: boolean): string {
  return hdrComposer
    ? ''
    : `
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    `;
}

/**
 * 1. 《Low Sun》Golden-Hour HDR Atmospheric Sky Dome
 * Outputs true linear HDR radiance (> 1.0 on solar disc & Mie core so UnrealBloomPass blooms naturally!).
 */
export function createLowSunSkyMaterial(
  sunDir: Vec3Tuple,
  fogHex: number,
  hdrComposer = true
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: toVec3(sunDir) },
      uFogColor: { value: new THREE.Color(fogHex) },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uTime;
      varying vec3 vWorldDir;
      ${GLSL_NOISE_LIB}

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.15, 1.0);
        float hPos = max(0.0, h);

        vec3 zenithCol = vec3(0.012, 0.036, 0.13);
        vec3 midSkyCol = vec3(0.075, 0.125, 0.24);
        vec3 duskBand  = vec3(0.42,  0.14,  0.072);
        vec3 horizCol  = vec3(0.76,  0.29,  0.088);

        vec3 sky = mix(horizCol, duskBand, smoothstep(0.0, 0.065, hPos));
        sky = mix(sky, midSkyCol, smoothstep(0.055, 0.145, hPos));
        sky = mix(sky, zenithCol, smoothstep(0.12, 0.29, hPos));

        if (h < 0.0) {
          sky = mix(uFogColor, vec3(0.12, 0.06, 0.035), clamp(-h * 6.0, 0.0, 1.0));
        }

        // Physical Mie scattering & HDR sun disc (> 1.0 triggers realistic optical UnrealBloomPass glare!)
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float wideScatter = pow(sunDot, 7.0) * 0.34;
        float tightHalo   = pow(sunDot, 44.0) * 0.85;
        float coreGlow    = pow(sunDot, 320.0) * 1.9;
        float sunDisc     = smoothstep(0.9988, 0.9995, sunDot) * 3.8;

        sky += vec3(0.92, 0.27, 0.055) * wideScatter * (1.0 - smoothstep(0.14, 0.42, hPos));
        sky += vec3(1.0,  0.48, 0.12) * tightHalo;
        sky += vec3(1.0,  0.84, 0.50) * (coreGlow + sunDisc);

        // Layered golden-hour wispy stratocumulus clouds
        if (h > 0.02) {
          vec2 cloudUV = dir.xz / (h + 0.13) * 0.64;
          cloudUV.x += uTime * 0.004;
          cloudUV.y -= uTime * 0.002;
          float n1 = fbm3(cloudUV * vec2(1.3, 2.4));
          float n2 = fbm2(cloudUV * vec2(2.8, 4.8) + vec2(4.2, 1.7));
          float cloudMask = smoothstep(0.45, 0.76, n1 * 0.72 + n2 * 0.36);
          cloudMask *= smoothstep(0.02, 0.09, h) * (1.0 - smoothstep(0.24, 0.50, h));

          vec3 cloudShadow = vec3(0.045, 0.042, 0.085);
          vec3 cloudLit    = vec3(0.95,  0.38,  0.11);
          float rimLit = smoothstep(0.30, 0.96, sunDot) * 0.78 + (1.0 - n2) * 0.26;
          vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(rimLit, 0.0, 1.0));
          sky = mix(sky, cloudCol, cloudMask * 0.78);
        }

        // Seamless horizon haze matching FogExp2 linear color
        float mist = exp(-abs(h) * 24.0);
        sky = mix(sky, uFogColor * 0.92, mist * 0.45);

        gl_FragColor = vec4(sky, 1.0);
        ${outputFooter(hdrComposer)}
      }
    `,
  });
}

/**
 * 2. 《Low Sun》Swaying 3D Instanced Rice Stalks Shader (HDR linear compatible)
 */
export function createLowSunRiceMaterial(
  sunDir: Vec3Tuple,
  fogHex: number,
  fogDensity: number,
  hdrComposer = true
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: { value: toVec3(sunDir) },
      uFogColor: { value: new THREE.Color(fogHex) },
      uFogDensity: { value: fogDensity },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying float vTip;
      varying vec3 vWorldPos;
      varying float vTint;

      void main() {
        vTip = clamp(uv.y, 0.0, 1.0);

        #ifdef USE_INSTANCING
          vec4 instOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec3 pos = position;
          float windPhase = instOrigin.x * 0.45 + instOrigin.z * 0.32 + uTime * 2.1;
          float bend = (sin(windPhase) * 0.075 + sin(windPhase * 2.1) * 0.025) * vTip * vTip;
          pos.x += bend;
          pos.z += bend * 0.45;
          vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          vTint = fract(sin(dot(instOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vTint = 0.5;
        #endif

        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vTip;
      varying vec3 vWorldPos;
      varying float vTint;

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        vec3 rootCol = vec3(0.012, 0.032, 0.008);
        vec3 tipCol  = mix(vec3(0.068, 0.125, 0.020), vec3(0.145, 0.135, 0.024), vTint);
        vec3 col = mix(rootCol, tipCol, smoothstep(0.0, 0.92, vTip));

        float backlit = pow(max(dot(-V, L), 0.0), 2.8);
        col += vec3(0.85, 0.45, 0.08) * (0.18 + 0.82 * backlit) * vTip * vTip * 0.42;

        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        ${outputFooter(hdrComposer)}
      }
    `,
  });
}

/**
 * 3. 《Low Sun》Layered Central Mountain Range Silhouette Shader (HDR linear compatible)
 */
export function createLowSunMountainMaterial(
  sunDir: Vec3Tuple,
  fogHex: number,
  baseColorHex: number,
  hazeStrength: number,
  hdrComposer = true
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: toVec3(sunDir) },
      uFogColor: { value: new THREE.Color(fogHex) },
      uBaseColor: { value: new THREE.Color(baseColorHex) },
      uHaze: { value: hazeStrength },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform vec3 uBaseColor;
      uniform float uHaze;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        float ndl = max(dot(N, L), 0.0);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.4) * max(dot(normalize(vec3(N.x, 0.25, N.z)), L), 0.0);

        vec3 shadowCol = uBaseColor * 0.48;
        vec3 litCol    = mix(uBaseColor, vec3(0.52, 0.22, 0.095), 0.52);
        vec3 col = mix(shadowCol, litCol, ndl * 0.65);
        col += vec3(0.95, 0.45, 0.14) * rim * 0.45;

        float valleyMist = exp(-max(0.0, vWorldPos.y + 0.5) * 0.24);
        col = mix(col, uFogColor, clamp(uHaze + valleyMist * 0.46, 0.0, 0.88));

        gl_FragColor = vec4(col, 1.0);
        ${outputFooter(hdrComposer)}
      }
    `,
  });
}

/**
 * 4. PBR Photo-Asphalt `onBeforeCompile` Hook:
 * Preserves real DSLR asphalt texture + Sobel normal map + tar roughness map,
 * while compositing crisp weathered Taiwanese white edge lines, worn tire tracks,
 * and focused Low Sun backlit golden sheen on glossy dark tar repair patches!
 */
export function applyPhotoAsphaltRoadHook(
  mat: THREE.MeshStandardMaterial,
  sunDir: Vec3Tuple,
  roadHalfWidth: number
): THREE.MeshStandardMaterial {
  const sunVec = toVec3(sunDir);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRoadSunDir = { value: sunVec };
    shader.uniforms.uRoadHalfW = { value: roadHalfWidth };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRoadWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vRoadWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRoadSunDir;
        uniform float uRoadHalfW;
        varying vec3 vRoadWorldPos;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float absRX = abs(vRoadWorldPos.x);
        // Subtle worn twin tire-track darkening
        float tireD = min(abs(vRoadWorldPos.x - 0.34), abs(vRoadWorldPos.x + 0.34));
        float tireMask = exp(-tireD * tireD * 22.0);
        diffuseColor.rgb *= mix(1.0, 0.78, tireMask);

        // Weathered Taiwanese solid white edge lines at both curbs (chipped by real asphalt luminance!)
        float lineDist = abs(absRX - (uRoadHalfW - 0.068));
        float lineBand = 1.0 - smoothstep(0.017, 0.032, lineDist);
        float texLuma = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        float chipMask = smoothstep(0.018, 0.075, texLuma);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.43, 0.37), lineBand * chipMask * 0.85);

        // Soft dusty gravel margin right at curb edges
        float curbDust = smoothstep(uRoadHalfW - 0.015, uRoadHalfW + 0.085, absRX);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.065, 0.052, 0.034), curbDust * 0.78);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float tireD2 = min(abs(vRoadWorldPos.x - 0.34), abs(vRoadWorldPos.x + 0.34));
        roughnessFactor = clamp(roughnessFactor - exp(-tireD2 * tireD2 * 22.0) * 0.16, 0.16, 0.94);`
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // Focused Low Sun backlit satin sheen across real photographed tar patches & dark asphalt aggregate
        vec3 rV = normalize(cameraPosition - vRoadWorldPos);
        vec3 rN = normalize(vec3(normal.x * 0.16, 1.0, normal.z * 0.16));
        vec3 rL = normalize(uRoadSunDir);
        vec3 rR = reflect(-rV, rN);
        float rFres = 0.02 + 0.98 * pow(1.0 - max(dot(rN, rV), 0.0), 4.6);
        float smoothness = clamp(1.0 - roughnessFactor, 0.0, 1.0);
        float rSunStreak = pow(max(dot(rR, rL), 0.0), mix(26.0, 74.0, smoothness));
        gl_FragColor.rgb += vec3(1.0, 0.50, 0.15) * rSunStreak * rFres * (0.07 + 0.40 * smoothness * smoothness);
        #include <dithering_fragment>
        `
      );
  };
  mat.customProgramCacheKey = () => 'pbr_photo_asphalt_lowsun_v2';
  return mat;
}

/**
 * 5. PBR Photo-Paddy `onBeforeCompile` Hook:
 * Preserves real DSLR flooded Taiwanese rice paddy photo + Sobel normal map + water-vs-rice roughness map,
 * adding animated rippling golden sunset sky reflections & HDR sun-glint ONLY on the flooded water pixels!
 */
export function applyPhotoPaddyWaterHook(
  mat: THREE.MeshStandardMaterial,
  sunDir: Vec3Tuple,
  timeUniform: { value: number }
): THREE.MeshStandardMaterial {
  const sunVec = toVec3(sunDir);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPaddySunDir = { value: sunVec };
    shader.uniforms.uPaddyTime = timeUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPaddyWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vPaddyWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uPaddySunDir;
        uniform float uPaddyTime;
        varying vec3 vPaddyWorldPos;`
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // Water mask directly derived from our photo roughnessMap (water = low roughness < 0.35!)
        float waterMask = 1.0 - smoothstep(0.16, 0.42, roughnessFactor);
        if (waterMask > 0.01) {
          float wRipX = sin(vPaddyWorldPos.x * 7.5 + uPaddyTime * 1.9 + vPaddyWorldPos.z * 2.1) * 0.05;
          float wRipZ = cos(vPaddyWorldPos.z * 6.2 - uPaddyTime * 1.5 + vPaddyWorldPos.x * 1.8) * 0.05;
          vec3 wN = normalize(vec3(wRipX, 1.0, wRipZ));
          vec3 wV = normalize(cameraPosition - vPaddyWorldPos);
          vec3 wL = normalize(uPaddySunDir);
          vec3 wR = reflect(-wV, wN);

          float wFres = 0.06 + 0.94 * pow(1.0 - max(dot(wN, wV), 0.0), 3.6);
          vec3 skyRefl = mix(vec3(0.48, 0.18, 0.06), vec3(0.035, 0.072, 0.17), smoothstep(0.0, 0.30, clamp(wR.y, 0.0, 1.0)));
          float sDot = max(dot(wR, wL), 0.0);
          vec3 sunGlint = vec3(1.0, 0.52, 0.14) * pow(sDot, 14.0) * 0.48
                        + vec3(1.0, 0.80, 0.42) * pow(sDot, 110.0) * 1.65;
          vec3 reflTotal = skyRefl + sunGlint;

          // Fade water reflection subtly with distance fog so distant paddies blend cleanly into horizon
          float wDist = length(cameraPosition - vPaddyWorldPos);
          float wNear = exp(-0.00008 * wDist * wDist);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, reflTotal, waterMask * wFres * 0.72 * wNear);
        }
        #include <dithering_fragment>
        `
      );
  };
  mat.customProgramCacheKey = () => 'pbr_photo_paddy_lowsun_v1';
  return mat;
}

/**
 * 6. Golden Low-Sun Rim-Light Hook for MeshStandardMaterial (schoolboys, banyan leaves, poles, trucks)
 */
export function applyLowSunRimLight(
  mat: THREE.MeshStandardMaterial,
  sunDir: Vec3Tuple,
  intensity = 0.46
): THREE.MeshStandardMaterial {
  const sunVec = toVec3(sunDir);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimSunDir = { value: sunVec };
    shader.uniforms.uRimIntensity = { value: intensity };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRimSunDir;
        uniform float uRimIntensity;`
      )
      .replace(
        '#include <dithering_fragment>',
        `
        vec3 rimV = normalize(vViewPosition);
        vec3 rimN = normalize(normal);
        vec3 rimSunV = normalize((viewMatrix * vec4(uRimSunDir, 0.0)).xyz);
        float rimFres = pow(1.0 - max(dot(rimN, rimV), 0.0), 2.8);
        float rimSunAlign = smoothstep(-0.2, 0.85, dot(rimN, rimSunV)) * 0.7 + 0.3;
        gl_FragColor.rgb += vec3(0.95, 0.48, 0.15) * rimFres * rimSunAlign * uRimIntensity;
        #include <dithering_fragment>
        `
      );
  };
  mat.customProgramCacheKey = () => `lowsun_rim_${intensity.toFixed(2)}`;
  return mat;
}
