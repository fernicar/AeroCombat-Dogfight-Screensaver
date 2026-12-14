import * as THREE from 'three';
import {
  GROUND_BASE_Y,
  OCEAN_SURFACE_OFFSET,
  calculateTerrainBedHeight,
} from '../../simulation/constants';
import { SkyTheme } from '../../simulation/types';
import { ForestConfig } from './environmentConfig';

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  baseRadius: number;
  baseHeight: number;
  yaw: number;
  seed: number;
}

/**
 * High-Density Single-Draw-Call 3D Raymarched Signed Distance Field (SDF) Conifer Forest:
 * - Supports up to 24,000 instanced 3D SDF pines across vast hexagonal landscapes.
 * - Vertex-shader distance culling discards out-of-range bounding boxes before rasterization
 *   (zero fragment shader overhead for far-away trees!).
 * - Fragment shader performs exact ray-AABB intersection in local tree space and sphere-traces
 *   a multi-tiered alpine conifer + trunk SDF with real 3D normals, sun lighting, horizon FogExp2
 *   blending, and logarithmic depth buffer output.
 */
export class SdfForest {
  public readonly mesh: THREE.InstancedMesh;
  public readonly material: THREE.ShaderMaterial;

  private static readonly MAX_TREES = 24000;
  private placements: TreePlacement[] = [];
  private activeWorldRadius: number = 0;
  private currentScale: number = 0.45;
  private currentDensity: number = 0.65;
  private currentMaxDistance: number = 2150;

  // Reusable scratch objects (zero per-update GC)
  private readonly dummyMatrix = new THREE.Matrix4();
  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly yAxis = new THREE.Vector3(0, 1, 0);

  constructor() {
    // Unit box centered on XZ [-0.5, 0.5] and resting on ground Y [0, 1]
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    boxGeo.translate(0, 0.5, 0);

    // Per-instance random seed for subtle canopy silhouette & foliage hue variation
    const seedArray = new Float32Array(SdfForest.MAX_TREES);
    boxGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArray, 1));

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        uSunDirection: { value: new THREE.Vector3(220, 34.5, 180).normalize() },
        uSunColor: { value: new THREE.Color(0xffb478) },
        uFoliageLight: { value: new THREE.Color(0x3a6434) },
        uFoliageDark: { value: new THREE.Color(0x162b1c) },
        uTrunkColor: { value: new THREE.Color(0x3a261a) },
        uFogColor: { value: new THREE.Color(0xd97d54) },
        uFogDensity: { value: 0.00024 },
        uMaxDistance: { value: 2150.0 },
      },
      vertexShader: `
        in float aSeed;

        out vec3 vLocalPos;
        out vec3 vLocalCamPos;
        out vec3 vLocalSunDir;
        out mat4 vInstModelMatrix;
        out float vCamDist;
        out float vSeed;

        uniform vec3 uSunDirection;
        uniform float uMaxDistance;

        void main() {
          mat4 instModel = modelMatrix * instanceMatrix;
          vec3 centerWorld = (instModel * vec4(0.0, 0.45, 0.0, 1.0)).xyz;
          float camDist = length(cameraPosition - centerWorld);

          // Early vertex-stage hardware culling: trees beyond uMaxDistance generate zero fragments!
          if (camDist > uMaxDistance) {
            vLocalPos = vec3(0.0);
            vLocalCamPos = vec3(0.0);
            vLocalSunDir = vec3(0.0, 1.0, 0.0);
            vInstModelMatrix = instModel;
            vCamDist = camDist;
            vSeed = aSeed;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec4 worldPos = instModel * vec4(position, 1.0);

          // Exact inverse of instance transform maps camera ray & sun into canonical tree space
          mat4 invInst = inverse(instModel);
          vLocalPos = position;
          vLocalCamPos = (invInst * vec4(cameraPosition, 1.0)).xyz;
          vLocalSunDir = normalize((invInst * vec4(uSunDirection, 0.0)).xyz);
          vInstModelMatrix = instModel;
          vCamDist = camDist;
          vSeed = aSeed;

          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunColor;
        uniform vec3 uFoliageLight;
        uniform vec3 uFoliageDark;
        uniform vec3 uTrunkColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uMaxDistance;

        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          uniform float logDepthBufFC;
        #endif

        in vec3 vLocalPos;
        in vec3 vLocalCamPos;
        in vec3 vLocalSunDir;
        in mat4 vInstModelMatrix;
        in float vCamDist;
        in float vSeed;

        out vec4 fragColor;

        // Ray-AABB intersection against canonical unit tree bounds [-0.5, 0.5] x [0, 1] x [-0.5, 0.5]
        vec2 intersectUnitTreeBox(vec3 ro, vec3 rd) {
          vec3 invRd = 1.0 / rd;
          vec3 t0 = (vec3(-0.5, 0.0, -0.5) - ro) * invRd;
          vec3 t1 = (vec3( 0.5, 1.0,  0.5) - ro) * invRd;
          vec3 tMin = min(t0, t1);
          vec3 tMax = max(t0, t1);
          float tNear = max(max(tMin.x, tMin.y), tMin.z);
          float tFar = min(min(tMax.x, tMax.y), tMax.z);
          return vec2(tNear, tFar);
        }

        // Exact capped cone SDF centered at base y=0 with radius rBase and height h
        float sdConeTier(vec3 p, float rBase, float h) {
          float qx = length(p.xz);
          vec2 q = vec2(qx, p.y);
          vec2 e = vec2(-rBase, h);
          vec2 w = q - vec2(rBase, 0.0);
          float proj = clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
          vec2 a = w - e * proj;
          vec2 b = vec2(max(qx - rBase, 0.0), p.y);
          float dSide = length(a);
          float dBase = length(b);
          float s = max(
            e.y * (q.x - rBase) - e.x * q.y,
            -q.y
          );
          float d = sqrt(min(dSide * dSide, dBase * dBase));
          return (s < 0.0) ? -d : d;
        }

        // Returns vec2(signedDistance, materialId: 0=trunk, 1=foliage)
        vec2 mapTreeSdf(vec3 p, float seed) {
          // 1. Tapering wooden trunk from y=0.0 to y=0.34
          float trunkRadius = mix(0.085, 0.045, clamp(p.y / 0.34, 0.0, 1.0));
          float dTrunk = max(length(p.xz) - trunkRadius, max(-p.y, p.y - 0.34));

          // 2. Three stacked organic pine foliage tiers with subtle fluted bough lobes
          float angle = atan(p.z, p.x);
          float phase = seed * 6.28318;
          float boughRipple = 0.022 * sin(angle * 5.0 + phase + p.y * 9.0)
                            + 0.012 * cos(angle * 8.0 - phase * 1.7);

          float dTier1 = sdConeTier(p - vec3(0.0, 0.14, 0.0), 0.44, 0.40) + boughRipple;
          float dTier2 = sdConeTier(p - vec3(0.0, 0.36, 0.0), 0.36, 0.38) + boughRipple * 0.85;
          float dTier3 = sdConeTier(p - vec3(0.0, 0.58, 0.0), 0.26, 0.38) + boughRipple * 0.65;

          float dFoliage = min(dTier1, min(dTier2, dTier3));

          if (dFoliage < dTrunk) {
            return vec2(dFoliage, 1.0);
          }
          return vec2(dTrunk, 0.0);
        }

        vec3 calcTreeNormal(vec3 p, float seed) {
          const vec2 e = vec2(0.009, -0.009);
          return normalize(
            e.xyy * mapTreeSdf(p + e.xyy, seed).x +
            e.yyx * mapTreeSdf(p + e.yyx, seed).x +
            e.yxy * mapTreeSdf(p + e.yxy, seed).x +
            e.xxx * mapTreeSdf(p + e.xxx, seed).x
          );
        }

        void main() {
          if (vCamDist > uMaxDistance) discard;

          vec3 ro = vLocalCamPos;
          vec3 rd = normalize(vLocalPos - vLocalCamPos);

          vec2 bounds = intersectUnitTreeBox(ro, rd);
          if (bounds.y <= max(0.0, bounds.x)) discard;

          float t = max(0.0, bounds.x);
          float tMax = bounds.y;
          float hitMat = -1.0;
          vec3 hitPos = vec3(0.0);

          // Crisp 12-step sphere trace tuned for high-density 60 FPS forests
          for (int i = 0; i < 12; i++) {
            vec3 p = ro + rd * t;
            vec2 res = mapTreeSdf(p, vSeed);
            if (res.x < 0.006) {
              hitPos = p;
              hitMat = res.y;
              break;
            }
            t += max(res.x * 0.92, 0.02);
            if (t > tMax) break;
          }

          if (hitMat < 0.0) discard;

          vec3 n = calcTreeNormal(hitPos, vSeed);
          float ndotl = max(dot(n, vLocalSunDir), 0.0);
          float skyFill = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
          float tierAo = clamp(0.36 + hitPos.y * 0.80, 0.3, 1.0);

          vec3 baseCol;
          if (hitMat > 0.5) {
            float shadeMix = clamp(hitPos.y * 0.72 + (vSeed - 0.5) * 0.25, 0.0, 1.0);
            baseCol = mix(uFoliageDark, uFoliageLight, shadeMix);
          } else {
            baseCol = uTrunkColor;
          }

          vec3 lit = baseCol * (0.28 + 0.34 * skyFill) * tierAo
                   + baseCol * uSunColor * (ndotl * 1.15 * tierAo);

          // Seamless exponential horizon fog matching Three.js FogExp2 & Sky Dome
          vec3 worldHit = (vInstModelMatrix * vec4(hitPos, 1.0)).xyz;
          float hitDist = length(cameraPosition - worldHit);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * hitDist * hitDist);
          lit = mix(lit, uFogColor, clamp(fogFactor, 0.0, 1.0));

          // Smooth outer range fade so distant forest edge melts cleanly
          float distFade = smoothstep(uMaxDistance, uMaxDistance * 0.76, vCamDist);
          if (distFade <= 0.02) discard;

          fragColor = vec4(lit, distFade);

          #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
            float viewZ = -(viewMatrix * vec4(worldHit, 1.0)).z;
            gl_FragDepth = log2(max(1.0, 1.0 + viewZ)) * logDepthBufFC * 0.5;
          #endif
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: true,
    });

    this.mesh = new THREE.InstancedMesh(boxGeo, this.material, SdfForest.MAX_TREES);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  private hash2(x: number, z: number): number {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  private groveNoise(x: number, z: number): number {
    const nx = x * 0.0055;
    const nz = z * 0.0055;
    const ix = Math.floor(nx);
    const iz = Math.floor(nz);
    const fx = nx - ix;
    const fz = nz - iz;
    const ux = fx * fx * (3 - 2 * fx);
    const uz = fz * fz * (3 - 2 * fz);
    const a = this.hash2(ix, iz);
    const b = this.hash2(ix + 1, iz);
    const c = this.hash2(ix, iz + 1);
    const d = this.hash2(ix + 1, iz + 1);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  }

  public rebuildForWorldRadius(worldRadius: number, config: ForestConfig) {
    this.activeWorldRadius = worldRadius;
    this.placements = [];

    const maxSampleRadius = Math.min(worldRadius * 0.94, 4800);
    let state = 0x51f0a3c7;
    const nextRand = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const maxAttempts = SdfForest.MAX_TREES * 4;
    const hexInRadius = worldRadius * (Math.sqrt(3) / 2) * 0.95;

    for (
      let attempt = 0;
      attempt < maxAttempts && this.placements.length < SdfForest.MAX_TREES;
      attempt++
    ) {
      // Rich clustering in visible inner-to-mid foothills & valleys while still populating far ridges
      const rNorm = Math.pow(nextRand(), 0.68);
      const r = 166 + rNorm * (maxSampleRadius - 166);
      const angle = nextRand() * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;

      const absX = Math.abs(x);
      const absZ = Math.abs(z);
      if (absZ > hexInRadius || absX * 0.8660254 + absZ * 0.5 > hexInRadius) continue;

      const h = calculateTerrainBedHeight(x, z);
      if (h < OCEAN_SURFACE_OFFSET + 3.6 || h > 35.0) continue;

      const eps = 6.0;
      const hx = calculateTerrainBedHeight(x + eps, z) - h;
      const hz = calculateTerrainBedHeight(x, z + eps) - h;
      const slope = Math.hypot(hx, hz) / eps;
      if (slope > 0.5) continue;

      const cluster = this.groveNoise(x, z);
      if (cluster < 0.30 && nextRand() > 0.16) continue;

      const sizeJitter = 0.72 + nextRand() * 0.66;
      const baseHeight = (8.5 + (1.0 - Math.min(1, h / 35.0)) * 4.0) * sizeJitter;
      const baseRadius = baseHeight * (0.45 + nextRand() * 0.14);

      this.placements.push({
        x,
        y: GROUND_BASE_Y + h - 0.55,
        z,
        baseRadius,
        baseHeight,
        yaw: nextRand() * Math.PI * 2,
        seed: nextRand(),
      });
    }

    // Fisher-Yates shuffle so density slider thins/thickens uniformly across the landscape
    for (let i = this.placements.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = this.placements[i];
      this.placements[i] = this.placements[j];
      this.placements[j] = tmp;
    }

    const seedAttr = this.mesh.geometry.getAttribute('aSeed') as THREE.InstancedBufferAttribute;
    const seedArr = seedAttr.array as Float32Array;
    for (let i = 0; i < this.placements.length; i++) {
      seedArr[i] = this.placements[i].seed;
    }
    seedAttr.needsUpdate = true;

    this.applyConfig(config, true);
  }

  public applyConfig(config: ForestConfig, forceMatrixRebuild: boolean = false) {
    const scaleChanged =
      forceMatrixRebuild || Math.abs(config.treeScale - this.currentScale) > 0.001;
    this.currentScale = config.treeScale;
    this.currentDensity = Math.max(0, Math.min(1, config.density));
    this.currentMaxDistance = config.maxDistance;

    this.material.uniforms.uMaxDistance.value = this.currentMaxDistance;

    if (scaleChanged) {
      for (let i = 0; i < this.placements.length; i++) {
        const p = this.placements[i];
        this.dummyPos.set(p.x, p.y, p.z);
        this.dummyQuat.setFromAxisAngle(this.yAxis, p.yaw);
        this.dummyScale.set(
          p.baseRadius * 2.0 * this.currentScale,
          p.baseHeight * this.currentScale,
          p.baseRadius * 2.0 * this.currentScale
        );
        this.dummyMatrix.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
        this.mesh.setMatrixAt(i, this.dummyMatrix);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }

    const visibleCount = Math.round(this.placements.length * this.currentDensity);
    this.mesh.count = visibleCount;
    this.mesh.visible = visibleCount > 0;
  }

  public applyThemeLighting(
    theme: SkyTheme,
    sunDir: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number
  ) {
    this.material.uniforms.uSunDirection.value.copy(sunDir);
    this.material.uniforms.uFogColor.value.copy(fogColor);
    this.material.uniforms.uFogDensity.value = fogDensity;

    switch (theme) {
      case 'sunset':
        this.material.uniforms.uSunColor.value.setHex(0xffb478);
        this.material.uniforms.uFoliageLight.value.setHex(0x3b582d);
        this.material.uniforms.uFoliageDark.value.setHex(0x16241a);
        this.material.uniforms.uTrunkColor.value.setHex(0x3a241b);
        break;
      case 'twilight':
        this.material.uniforms.uSunColor.value.setHex(0xfff7e6);
        this.material.uniforms.uFoliageLight.value.setHex(0x2f6b32);
        this.material.uniforms.uFoliageDark.value.setHex(0x103018);
        this.material.uniforms.uTrunkColor.value.setHex(0x462d1e);
        break;
      case 'desert':
        this.material.uniforms.uSunColor.value.setHex(0xffeec8);
        this.material.uniforms.uFoliageLight.value.setHex(0x5d6634);
        this.material.uniforms.uFoliageDark.value.setHex(0x2b301b);
        this.material.uniforms.uTrunkColor.value.setHex(0x523925);
        break;
      case 'vector':
        this.material.uniforms.uSunColor.value.setHex(0xd8f4ff);
        this.material.uniforms.uFoliageLight.value.setHex(0x009944);
        this.material.uniforms.uFoliageDark.value.setHex(0x004422);
        this.material.uniforms.uTrunkColor.value.setHex(0x443322);
        break;
    }
  }

  public getStats() {
    return {
      visible: this.mesh.count,
      pool: this.placements.length,
      worldRadius: this.activeWorldRadius,
    };
  }

  public dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
