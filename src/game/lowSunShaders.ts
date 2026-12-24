import * as THREE from 'three';
import type { Vec3Tuple } from './lowSunMath';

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

/** A distant photographic plate. Only sample the sky and mountains above the
 * vanishing point of the existing 1200 x 896 paddy photograph. */
export function createLowSunSkyMaterial(photo: THREE.Texture, fogHex: number, hdrComposer: boolean) {
  return new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: {
      uPhoto: { value: photo },
      uFog: { value: new THREE.Color(fogHex) },
      uCrop: { value: new THREE.Vector3(1, 1, 0.4) },
      uReady: { value: false },
    },
    vertexShader: /* glsl */ `
      varying vec2 vScreen;
      void main() {
        vScreen = uv;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPhoto;
      uniform vec3 uFog;
      uniform vec3 uCrop;
      uniform bool uReady;
      varying vec2 vScreen;
      void main() {
        float elevation = (vScreen.y - 1.0 + uCrop.z) / uCrop.z;
        vec2 coord = vec2(0.5 + (vScreen.x - 0.5) * uCrop.x, 0.62 + max(0.0, elevation) * uCrop.y);
        vec3 sky = uReady ? texture2D(uPhoto, coord).rgb : mix(uFog, vec3(0.15,0.39,0.75), max(elevation,0.0));
        float haze = 1.0 - smoothstep(0.0, 0.095, elevation);
        vec2 delta = (coord - vec2(0.607, 0.811)) * vec2(1.34, 1.0);
        float d = dot(delta, delta);
        sky *= vec3(0.89, 0.84, 0.83);
        sky += vec3(1.0,0.57,0.23) * (0.36 * exp(-d * 49.0) + 1.3 * exp(-d * 450.0));
        sky += vec3(3.0,2.5,1.6) * (1.0 - smoothstep(0.000032,0.00006,d));
        gl_FragColor = vec4(mix(sky, uFog, haze), 1.0);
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
  shade: THREE.Texture,
  travel: { value: number },
  hdrComposer = true
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: { value: toVec3(sunDir) },
      uFogColor: { value: new THREE.Color(fogHex) },
      uFogDensity: { value: fogDensity },
      uTime: { value: 0 },
      uTravel: { value: 0 },
      uLoop: { value: 56 },
      uFieldShade: { value: shade },
      uFieldTravel: travel,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTravel;
      uniform float uLoop;
      varying float vTip;
      varying vec3 vWorldPos;
      varying float vTint;

      void main() {
        vTip = clamp(uv.y, 0.0, 1.0);

        #ifdef USE_INSTANCING
          vec4 instOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec3 pos = position;
          float windPhase = instOrigin.x * 0.85 + instOrigin.z * 0.67 + uTime * 2.1;
          float bend = (sin(windPhase) * 0.075 + sin(windPhase * 2.1) * 0.025) * vTip * vTip;
          float slide = mod(uTravel - instOrigin.z, uLoop);
          pos.x += bend;
          pos.z += bend * 0.45;
          vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          wp.z = wp.z - instOrigin.z + slide - uLoop + 6.0;
          wp.y -= smoothstep(33.0, 48.0, -wp.z) * 0.68;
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
      uniform sampler2D uFieldShade;
      uniform float uFieldTravel;
      varying float vTip;
      varying vec3 vWorldPos;
      varying float vTint;

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        vec3 rootCol = vec3(0.012, 0.032, 0.008);
        vec3 tipCol  = mix(vec3(0.065, 0.18, 0.013), vec3(0.32, 0.35, 0.026), vTint);
        vec3 col = mix(rootCol, tipCol, smoothstep(0.0, 0.92, vTip));

        float backlit = pow(max(dot(-V, L), 0.0), 2.8);
        col += vec3(0.85, 0.45, 0.08) * (0.18 + 0.82 * backlit) * vTip * vTip * 0.17;

        vec2 fieldUV = vec2(0.5 + vWorldPos.x / 40.0, (uFieldTravel + 6.0 - vWorldPos.z) / 140.0);
        col *= mix(vec3(0.22,0.29,0.39),vec3(1.0),texture2D(uFieldShade,fieldUV).r);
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
 * 4. PBR Photo-Asphalt `onBeforeCompile` Hook:
 * Preserves real DSLR asphalt texture + Sobel normal map + tar roughness map,
 * while compositing crisp weathered Taiwanese white edge lines, worn tire tracks,
 * and focused Low Sun backlit golden sheen on glossy dark tar repair patches!
 */
export function applyPhotoAsphaltRoadHook(
  mat: THREE.MeshStandardMaterial,
  sunDir: Vec3Tuple,
  roadHalfWidth: number,
  travel: { value: number },
  poleSpacing: number,
  poleX: number,
  wrapZ: number
): THREE.MeshStandardMaterial {
  const sunVec = toVec3(sunDir);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRoadSunDir = { value: sunVec };
    shader.uniforms.uTravel = travel;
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
        uniform float uTravel;
        uniform float uRoadHalfW;
        varying vec3 vRoadWorldPos;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float absRX = abs(vRoadWorldPos.x);
        // A second, rotated texture scale breaks up the repeated aggregate.
        vec2 surface = vec2(vRoadWorldPos.x, vRoadWorldPos.z - uTravel);
        vec3 wear = texture2D(map, surface.yx * vec2(0.15, 0.73)).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, wear * diffuse, 0.31);
        // Subtle worn twin tire-track darkening
        float tireD = min(abs(vRoadWorldPos.x - 0.34), abs(vRoadWorldPos.x + 0.34));
        float tireMask = exp(-tireD * tireD * 22.0);
        diffuseColor.rgb *= mix(1.0, 0.78, tireMask);

        // Weathered Taiwanese solid white edge lines at both curbs (chipped by real asphalt luminance!)
        float lineDist = abs(absRX - (uRoadHalfW - 0.068));
        float lineBand = 1.0 - smoothstep(0.012, 0.021, lineDist);
        float texLuma = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        float chipMask = smoothstep(0.004, 0.026, texLuma);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.43, 0.37), lineBand * (0.03 + chipMask * 0.13));

        // Soft dusty gravel margin right at curb edges
        float curbDust = smoothstep(uRoadHalfW - 0.015, uRoadHalfW + 0.085, absRX);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.065, 0.052, 0.034), curbDust * 0.78);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float tireD2 = min(abs(vRoadWorldPos.x - 0.34), abs(vRoadWorldPos.x + 0.34));
        roughnessFactor = clamp(roughnessFactor - exp(-tireD2 * tireD2 * 22.0) * 0.16, 0.56, 0.94);`
      )
      .replace(
        '#include <opaque_fragment>',
        `
        // Project the line of roadside poles onto the road using the same loop
        // as their meshes. Soft edges replace a real-time mobile shadow pass.
        float depth = mod(vRoadWorldPos.z - uTravel - ${wrapZ.toFixed(1)}, ${poleSpacing.toFixed(1)});
        float slope = uRoadSunDir.x / -uRoadSunDir.z;
        float across = abs(vRoadWorldPos.x - ${poleX.toFixed(3)} + slope * depth);
        float penumbra = 0.038 + depth * 0.006;
        float pole = (1.0 - smoothstep(0.055, 0.095 + penumbra, across)) * (1.0 - smoothstep(14.0,18.0,depth));
        outgoingLight *= mix(vec3(1.0),vec3(0.43,0.52,0.64),pole);
        // Focused Low Sun backlit satin sheen across real photographed tar patches & dark asphalt aggregate
        vec3 rV = normalize(cameraPosition - vRoadWorldPos);
        vec3 rN = normalize(vec3(normal.x * 0.16, 1.0, normal.z * 0.16));
        vec3 rL = normalize(uRoadSunDir);
        vec3 rR = reflect(-rV, rN);
        float rFres = 0.02 + 0.98 * pow(1.0 - max(dot(rN, rV), 0.0), 4.6);
        float smoothness = clamp(1.0 - roughnessFactor, 0.0, 1.0);
        float rSunStreak = pow(max(dot(rR, rL), 0.0), mix(26.0, 74.0, smoothness));
        outgoingLight += vec3(1.0, 0.50, 0.15) * rSunStreak * rFres * (0.035 + 0.18 * smoothness * smoothness);
        #include <opaque_fragment>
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
  timeUniform: { value: number },
  travel: { value: number },
  shade: THREE.Texture
): THREE.MeshStandardMaterial {
  const sunVec = toVec3(sunDir);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPaddySunDir = { value: sunVec };
    shader.uniforms.uPaddyTime = timeUniform;
    shader.uniforms.uFieldTravel = travel;
    shader.uniforms.uFieldShade = { value: shade };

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
        uniform float uFieldTravel;
        uniform sampler2D uFieldShade;
        varying vec3 vPaddyWorldPos;`
      )
      .replace(
        '#include <opaque_fragment>',
        `
        // The distant rice canopy takes over as individual stalks recede.
        float canopy = max(smoothstep(25.0, 44.0, -vPaddyWorldPos.z), smoothstep(4.0, 5.4, abs(vPaddyWorldPos.x)));
        float parcel = mod(uFieldTravel - vPaddyWorldPos.z + 6.0, 28.0);
        float gaps = smoothstep(0.35, 0.85, abs(parcel - 14.0));
        float rowPhase = (abs(vPaddyWorldPos.x) - 1.73) * 16.11;
        float contrast = 1.0 - smoothstep(1.0, 3.1, fwidth(rowPhase));
        float rows = 0.46 + 0.19 * contrast * cos(rowPhase) + 0.08 * sin(parcel * 0.9);
        float crop = canopy * gaps;
        vec3 blades = mix(vec3(0.085, 0.115, 0.016), vec3(0.34, 0.32, 0.05), rows);
        outgoingLight = mix(outgoingLight, blades + diffuseColor.rgb * 0.48, crop * 0.9);
        #include <opaque_fragment>
        // Water mask directly derived from our photo roughnessMap (water = low roughness < 0.35!)
        float waterMask = (1.0 - crop) * (1.0 - smoothstep(0.16, 0.42, roughnessFactor));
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
                        + vec3(1.0, 0.80, 0.42) * pow(sDot, 110.0) * 0.55;
          vec3 reflTotal = skyRefl + sunGlint;

          // Fade water reflection subtly with distance fog so distant paddies blend cleanly into horizon
          float wDist = length(cameraPosition - vPaddyWorldPos);
          float wNear = exp(-0.00008 * wDist * wDist);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, reflTotal, waterMask * wFres * 0.36 * wNear);
        }
        vec2 fieldUV = vec2(0.5 + vPaddyWorldPos.x / 40.0, (uFieldTravel + 6.0 - vPaddyWorldPos.z) / 140.0);
        gl_FragColor.rgb *= mix(vec3(0.22,0.29,0.39),vec3(1.0),texture2D(uFieldShade,fieldUV).r);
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
