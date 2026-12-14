import * as THREE from 'three';
import { BattleEntity, MissileState, SkyTheme } from '../../simulation/types';
import { createVolumetricCloudNoise3D } from '../environment/VolumetricCloudNoise';

interface ActiveMissileTracker {
  headSegIndex: number;
  lastEndDriftX: number;
  lastEndDriftY: number;
  lastEndDriftZ: number;
  lastSizeBias: number;
  trailSeed: number;
}

/**
 * Single-Draw-Call 3D Raymarched Signed Distance Field (SDF) Macross Missile Smoke Trails.
 *
 * Replaces flat 1px lines and camera-facing billboards with true volumetric 3D tapered
 * capsules sculpted in world space by a tileable 3D Perlin-Worley Data3DTexture:
 * - Zero billboard rotation artifacts under rolling cockpit/chase/cinematic cameras.
 * - Continuous joint-locked capsule chains that gently swell, curl, and linger in midair
 *   for ~2.9s even after the missile detonates or despawns.
 * - Full lifespan animation: tight white-gold/orange rocket exhaust core -> chunky,
 *   high-contrast Macross anime smoke billows with 3D sun self-shadowing -> wispy
 *   eroding 3D clumps that dissolve smoothly into the sky.
 * - Exact logarithmic depth buffer output and exponential FogExp2 synchronization.
 */
export class VolumetricMissileTrails {
  public readonly mesh: THREE.InstancedMesh;
  public readonly material: THREE.ShaderMaterial;

  private static readonly MAX_SEGMENTS = 1200;
  private static readonly TRAIL_LIFESPAN = 2.95; // seconds lingering in midair for missiles
  private static readonly WRECK_LIFESPAN = 4.25; // seconds lingering fire/soot column for falling fighters
  private static readonly SEG_TARGET_LEN = 3.1; // world units before sealing & chaining next capsule
  private static readonly MAX_RENDER_DIST = 1950.0;

  // Flat typed-array segment pool (zero per-frame heap allocations)
  private readonly segActive = new Uint8Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segP0 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS * 3);
  private readonly segP1 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS * 3);
  private readonly segV0 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS * 3);
  private readonly segV1 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS * 3);
  private readonly segAge0 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segAge1 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segSeed = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segSize0 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segSize1 = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segHeat = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS); // >=0 missile, <0 wreckage fire/soot
  private readonly segLiveHead = new Uint8Array(VolumetricMissileTrails.MAX_SEGMENTS);
  private readonly segStyle = new Uint8Array(VolumetricMissileTrails.MAX_SEGMENTS); // 0 = missile, 1 = wreckage

  // Per-instance GPU attributes
  private readonly capsuleMetaArray = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS * 4);
  private readonly agesSeedArray = new Float32Array(VolumetricMissileTrails.MAX_SEGMENTS * 4);
  private readonly capsuleMetaAttr: THREE.InstancedBufferAttribute;
  private readonly agesSeedAttr: THREE.InstancedBufferAttribute;

  private nextAllocCursor = 0;
  private activeSegmentCount = 0;
  private elapsedTime = 0;
  private trackers: Map<string, ActiveMissileTracker> = new Map();
  private readonly activeMissileIdsScratch: Set<string> = new Set();

  // Owned fallback 3D noise if caller doesn't share EnvironmentManager's texture
  private ownedNoise3D: THREE.Data3DTexture | null = null;

  // Reusable math scratch (zero GC in hot loop)
  private readonly tmpP0 = new THREE.Vector3();
  private readonly tmpP1 = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpNozzle = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  constructor(sharedCloudNoise3D?: THREE.Data3DTexture) {
    let noiseTex = sharedCloudNoise3D;
    if (!noiseTex) {
      this.ownedNoise3D = createVolumetricCloudNoise3D(32);
      noiseTex = this.ownedNoise3D;
    }

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.capsuleMetaAttr = new THREE.InstancedBufferAttribute(this.capsuleMetaArray, 4);
    this.capsuleMetaAttr.setUsage(THREE.DynamicDrawUsage);
    boxGeo.setAttribute('aCapsuleMeta', this.capsuleMetaAttr);

    this.agesSeedAttr = new THREE.InstancedBufferAttribute(this.agesSeedArray, 4);
    this.agesSeedAttr.setUsage(THREE.DynamicDrawUsage);
    boxGeo.setAttribute('aAgesSeed', this.agesSeedAttr);

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        uNoise3D: { value: noiseTex },
        uTime: { value: 0.0 },
        uSunDirection: { value: new THREE.Vector3(220, 34.5, 180).normalize() },
        uSunColor: { value: new THREE.Color(0xffcfa0) },
        uLitSmokeColor: { value: new THREE.Color(0xfff5ec) },
        uShadowSmokeColor: { value: new THREE.Color(0x303647) },
        uFogColor: { value: new THREE.Color(0xd26c3d) },
        uFogDensity: { value: 0.00024 },
        uMaxDistance: { value: VolumetricMissileTrails.MAX_RENDER_DIST },
      },
      vertexShader: `
        in vec4 aCapsuleMeta; // x=halfLen, y=axialCap, z=r0, w=r1
        in vec4 aAgesSeed;    // x=age0, y=age1, z=seed, w=heatBoost

        uniform float uMaxDistance;

        out vec3 vLocalPos;
        out vec3 vLocalCam;
        out vec3 vCapHalfBox;
        out vec3 vCenter;
        out mat3 vRot;
        out vec4 vCapsuleMeta;
        out vec4 vAgesSeed;

        void main() {
          mat4 instModel = modelMatrix * instanceMatrix;
          vec3 center = instModel[3].xyz;
          float camDist = length(cameraPosition - center);

          // Discard out-of-range capsules in vertex shader (zero fragment cost)
          if (camDist > uMaxDistance || aCapsuleMeta.z + aCapsuleMeta.w < 0.01) {
            vLocalPos = vec3(0.0);
            vLocalCam = vec3(0.0);
            vCapHalfBox = vec3(0.0);
            vCenter = center;
            vRot = mat3(1.0);
            vCapsuleMeta = vec4(0.0);
            vAgesSeed = vec4(1.0);
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec3 col0 = instModel[0].xyz;
          vec3 col1 = instModel[1].xyz;
          vec3 col2 = instModel[2].xyz;
          vec3 boxScale = vec3(length(col0), length(col1), length(col2));

          vec3 axisX = col0 / max(boxScale.x, 1e-5);
          vec3 axisY = col1 / max(boxScale.y, 1e-5);
          vec3 axisZ = col2 / max(boxScale.z, 1e-5);

          vCapHalfBox = boxScale * 0.5;
          vLocalPos = position * boxScale;

          vec3 relCam = cameraPosition - center;
          vLocalCam = vec3(
            dot(relCam, axisX),
            dot(relCam, axisY),
            dot(relCam, axisZ)
          );

          vCenter = center;
          vRot = mat3(axisX, axisY, axisZ);
          vCapsuleMeta = aCapsuleMeta;
          vAgesSeed = aAgesSeed;

          vec4 worldPos = instModel * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        precision highp float;
        precision highp sampler3D;

        uniform sampler3D uNoise3D;
        uniform float uTime;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uLitSmokeColor;
        uniform vec3 uShadowSmokeColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          uniform float logDepthBufFC;
        #endif

        in vec3 vLocalPos;
        in vec3 vLocalCam;
        in vec3 vCapHalfBox;
        in vec3 vCenter;
        in mat3 vRot;
        in vec4 vCapsuleMeta;
        in vec4 vAgesSeed;

        out vec4 fragColor;

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        // Exact ray-AABB intersection in metric capsule space [-halfBox, +halfBox]
        vec2 intersectBox(vec3 ro, vec3 rd, vec3 halfBox) {
          vec3 safeRd = vec3(
            abs(rd.x) < 1e-5 ? (rd.x < 0.0 ? -1e-5 : 1e-5) : rd.x,
            abs(rd.y) < 1e-5 ? (rd.y < 0.0 ? -1e-5 : 1e-5) : rd.y,
            abs(rd.z) < 1e-5 ? (rd.z < 0.0 ? -1e-5 : 1e-5) : rd.z
          );
          vec3 invRd = 1.0 / safeRd;
          vec3 t0 = (-halfBox - ro) * invRd;
          vec3 t1 = ( halfBox - ro) * invRd;
          vec3 tMin = min(t0, t1);
          vec3 tMax = max(t0, t1);
          float tNear = max(0.0, max(max(tMin.x, tMin.y), tMin.z));
          float tFar  = min(min(tMax.x, tMax.y), tMax.z);
          return vec2(tNear, tFar);
        }

        void main() {
          vec3 ro = vLocalCam;
          vec3 rd = normalize(vLocalPos - vLocalCam);

          vec2 bounds = intersectBox(ro, rd, vCapHalfBox);
          float tNear = bounds.x;
          float tFar = bounds.y;
          if (tFar <= tNear) discard;

          float halfLen  = vCapsuleMeta.x;
          float axialCap = max(vCapsuleMeta.y, 0.25);
          float r0       = max(vCapsuleMeta.z, 0.08);
          float r1       = max(vCapsuleMeta.w, 0.08);
          float age0     = vAgesSeed.x;
          float age1     = vAgesSeed.y;
          float seed     = vAgesSeed.z;
          float heatRaw  = vAgesSeed.w;
          bool isWreck   = heatRaw < 0.0;
          float heatCap  = abs(heatRaw);

          const int STEPS = 10;
          float marchLen = tFar - tNear;
          float stepSize = marchLen / float(STEPS);
          float jitter = hash12(gl_FragCoord.xy + fract(uTime * 0.37) * 73.1);
          float t = tNear + stepSize * jitter;

          vec3 worldRd = normalize(vRot * rd);
          float cosSunView = dot(worldRd, uSunDirection);
          // Subtle silver-lining Mie forward scattering when looking near the sun
          float forwardScatter = pow(clamp(cosSunView * 0.5 + 0.5, 0.0, 1.0), 4.0) * 0.42;

          vec3 accumColor = vec3(0.0);
          float transmittance = 1.0;
          float hitT = -1.0;
          float peakMotorHeat = 0.0;
          float ageAccum = 0.0;
          float weightAccum = 0.0;

          vec3 windMacro = vec3(uTime * 0.020, -uTime * 0.048, uTime * 0.015);
          vec3 windDetail = vec3(-uTime * 0.036, -uTime * 0.092, uTime * 0.028);

          for (int i = 0; i < STEPS; i++) {
            vec3 localP = ro + rd * t;

            // Interpolate lifespan and radius continuously along the capsule spine
            float u = clamp((localP.z + halfLen) / max(2.0 * halfLen, 0.001), 0.0, 1.0);
            float age = mix(age0, age1, u);
            float r = mix(r0, r1, u);

            // Flattened ellipsoidal-cap capsule SDF so thick mature smoke never over-stacks at bends
            float radialDist = length(localP.xy);
            float dz = max(0.0, abs(localP.z) - halfLen);
            float normDist = length(vec2(radialDist / max(r, 0.05), dz / axialCap));

            if (normDist < 1.12 && age < 0.995) {
              vec3 worldP = vCenter + vRot * localP;

              // World-space 3D Perlin-Worley sampling -> 100% seamless across adjacent segments
              vec4 nMacro = texture(uNoise3D, worldP * 0.072 + windMacro);
              vec4 nDetail = texture(uNoise3D, worldP * 0.185 + windDetail);

              // Chunky Macross cauliflower smoke lobes: R=smooth FBM, G=Worley domes, B=edge wisps, A=combined
              float puff = nMacro.a * 0.58 + nDetail.g * 0.28 + nDetail.b * 0.14;
              float radialCore = 1.0 - smoothstep(0.08, 1.02, normDist);

              // Turbulence blooms quickly after ignition and holds full expanded silhouette
              // (fixed outer threshold ensures the plume never visually shrinks after expanding!)
              float lumpiness = mix(0.32, 0.82, smoothstep(0.02, 0.30, age));
              float shaped = radialCore - (1.0 - puff) * lumpiness * (0.36 + 0.64 * normDist);
              float silhouette = smoothstep(0.06, 0.25, shaped);

              // Dissolve internally across the full expanded volume rather than shrinking inward
              float internalWisps = mix(1.0, smoothstep(0.14, 0.78, puff), smoothstep(0.45, 0.96, age));
              float lifeFade = 1.0 - smoothstep(0.22, 1.0, age);
              float smokeDensity = silhouette * internalWisps * lifeFade;

              // Incandescent flame core: tight rocket flash on missiles, roaring turbulent fire tongue on downed fighters
              float flameLen = isWreck ? 0.44 : 0.14;
              float flameTurbulence = isWreck ? (0.68 + 0.58 * (nDetail.g * 0.6 + nDetail.b * 0.4)) : 1.0;
              float motorHeat = (1.0 - smoothstep(0.0, flameLen, age))
                              * smoothstep(isWreck ? 0.92 : 0.72, 0.04, normDist)
                              * heatCap
                              * flameTurbulence;

              // Subtle axial cap feathering to keep overlapping joints silky smooth
              float capSmooth = 1.0 - smoothstep(0.0, axialCap, dz) * 0.35;
              // For burning wrecks, let body flames dominate right at the airframe (age < 0.10) before billowing into thick dark soot
              float smokeBaseScale = isWreck ? mix(0.26, 0.68, smoothstep(0.0, 0.12, age)) : 0.55;
              float localDensity = max(smokeDensity * smokeBaseScale, motorHeat * 1.15) * capSmooth;

              if (localDensity > 0.008) {
                if (hitT < 0.0) {
                  hitT = t;
                }
                peakMotorHeat = max(peakMotorHeat, motorHeat);
                ageAccum += age * localDensity;
                weightAccum += localDensity;

                // True 3D directional lighting: geometric billow normal + 1-tap sun self-shadow
                vec3 axisLocal = vec3(0.0, 0.0, clamp(localP.z, -halfLen, halfLen));
                vec3 radialLocal = localP - axisLocal;
                float rLen = length(radialLocal);
                vec3 radialWorld = rLen > 1e-4 ? normalize(vRot * radialLocal) : uSunDirection;
                float geomSun = dot(radialWorld, uSunDirection) * 0.5 + 0.5;

                // 1-tap volumetric occlusion toward the sun for chunky 3D self-shadow folds
                vec3 sunProbeWorld = worldP + uSunDirection * (r * 0.55);
                float sunOcc = texture(uNoise3D, sunProbeWorld * 0.072 + windMacro).a;
                float selfLight = clamp(
                  geomSun * 0.62 + (1.0 - sunOcc * 0.72) * 0.48 + forwardScatter,
                  0.0,
                  1.15
                );

                float contrastLight = smoothstep(0.14, 0.88, selfLight);
                vec3 smokeColor;

                if (isWreck) {
                  // Heavy dark oily charcoal soot with sunlit ash rims + glowing ember underlight
                  vec3 sootDark = vec3(0.055, 0.055, 0.068);
                  vec3 sootLit  = mix(vec3(0.24, 0.23, 0.25), uSunColor * 0.34, 0.28);
                  smokeColor = mix(sootDark, sootLit, contrastLight);
                  smokeColor *= (0.90 + 0.18 * nMacro.r);

                  // Roaring white-gold -> bright orange -> deep crimson flames licking through the soot
                  if (motorHeat > 0.01) {
                    vec3 emberRed  = vec3(0.85, 0.16, 0.02);
                    vec3 fireMid   = vec3(1.0, 0.46, 0.06);
                    vec3 fireWhite = vec3(1.0, 0.94, 0.72);
                    float h = clamp(motorHeat, 0.0, 1.0);
                    vec3 flameCol = h < 0.48
                      ? mix(emberRed, fireMid, h / 0.48)
                      : mix(fireMid, fireWhite, (h - 0.48) / 0.52);
                    smokeColor = mix(smokeColor, flameCol * 1.55, clamp(h * 1.35, 0.0, 1.0));
                  }
                } else {
                  // Bold Macross anime contrast between sunlit ivory crowns and cool charcoal bellies
                  vec3 litCol = mix(uLitSmokeColor, uLitSmokeColor * (0.72 + 0.55 * uSunColor), 0.45);
                  vec3 shadowCol = mix(uShadowSmokeColor, uFogColor * 0.52, 0.38);

                  // Smoke ages from bright crisp white-cream -> slightly cooler silvery-gray mist
                  vec3 agedLit = mix(litCol, mix(litCol, uFogColor, 0.32), smoothstep(0.45, 0.98, age));
                  smokeColor = mix(shadowCol, agedLit, contrastLight);

                  // Subtle per-puff tint variation for hand-drawn anime richness
                  smokeColor *= (0.94 + 0.12 * nMacro.r + 0.04 * (seed - 0.5));

                  // Blend blazing rocket motor exhaust glow into fresh missile trail segments
                  if (motorHeat > 0.01) {
                    vec3 fireOuter = vec3(1.0, 0.42, 0.08);
                    vec3 fireCore = vec3(1.0, 0.96, 0.80);
                    vec3 flameCol = mix(fireOuter, fireCore, smoothstep(0.2, 0.82, motorHeat));
                    smokeColor = mix(smokeColor, flameCol * 1.45, clamp(motorHeat * 1.25, 0.0, 1.0));
                  }
                }

                // Soft translucent Beer-Lambert volumetric absorption (half-visible smoke from launch)
                float sigma = isWreck ? mix(0.58, 0.42, age) : mix(0.46, 0.34, age);
                float stepAlpha = 1.0 - exp(-localDensity * stepSize * sigma);

                accumColor += transmittance * stepAlpha * smokeColor;
                transmittance *= (1.0 - stepAlpha);
                if (transmittance < 0.06) break;
              }
            }

            t += stepSize;
          }

          float rawAlpha = 1.0 - transmittance;
          if (rawAlpha < 0.01 || hitT < 0.0) discard;

          vec3 finalCol = accumColor / rawAlpha;

          // Keep smoke cleanly half-visible from the start and fade smoothly to 0 across lifespan,
          // while allowing blazing fire/motor exhaust cores to stay bright
          float avgAge = weightAccum > 1e-4 ? clamp(ageAccum / weightAccum, 0.0, 1.0) : 0.0;
          float baseCap = isWreck ? 0.62 : 0.52;
          float smokeAlphaCap = mix(baseCap, 0.0, smoothstep(0.22, 1.0, avgAge));
          float alphaCap = mix(smokeAlphaCap, 0.92, clamp(peakMotorHeat * 1.15, 0.0, 1.0));
          float alpha = min(rawAlpha, alphaCap);
          if (alpha < 0.008) discard;

          // Match scene exponential horizon fog (FogExp2) seamlessly
          vec3 worldHit = vCenter + vRot * (ro + rd * hitT);
          float hitDist = length(cameraPosition - worldHit);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * hitDist * hitDist);
          finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

          fragColor = vec4(finalCol, alpha);

          #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
            float viewZ = -(viewMatrix * vec4(worldHit, 1.0)).z;
            gl_FragDepth = log2(max(1.0, 1.0 + viewZ)) * logDepthBufFC * 0.5;
          #endif
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.mesh = new THREE.InstancedMesh(
      boxGeo,
      this.material,
      VolumetricMissileTrails.MAX_SEGMENTS
    );
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 1;
  }

  /**
   * Computes strictly monotonic billowing radius over normalized age [0..1]:
   * expands rapidly at ignition and continues gently expanding until fade-out (never shrinks).
   */
  private computeRadius(age: number, sizeBias: number, style: number = 0): number {
    const a = Math.max(0, Math.min(1, age));
    const earlyBloom = 1.0 - Math.exp(-a * 6.5);
    const steadyExpand = Math.pow(a, 0.85) * 1.2;
    if (style === 1) {
      // Burning wreckage starts broad across the entire fuselage/wing-roots and billows out into a wide soot column
      return (1.18 + earlyBloom * 1.28 + steadyExpand * 1.22) * sizeBias;
    }
    return (0.5 + earlyBloom * 1.48 + steadyExpand) * sizeBias;
  }

  private allocateSegment(): number {
    const max = VolumetricMissileTrails.MAX_SEGMENTS;
    // Prefer an inactive slot first
    for (let i = 0; i < max; i++) {
      const idx = (this.nextAllocCursor + i) % max;
      if (this.segActive[idx] === 0) {
        this.nextAllocCursor = (idx + 1) % max;
        return idx;
      }
    }
    // Pool full: recycle the oldest non-live-head segment
    let oldestIdx = 0;
    let maxAge = -1;
    for (let i = 0; i < max; i++) {
      if (this.segLiveHead[i] === 0 && this.segAge0[i] > maxAge) {
        maxAge = this.segAge0[i];
        oldestIdx = i;
      }
    }
    this.nextAllocCursor = (oldestIdx + 1) % max;
    return oldestIdx;
  }

  private randomDriftComponent(scale: number): number {
    return (Math.random() - 0.5) * 2.0 * scale;
  }

  private startSegment(
    p0x: number,
    p0y: number,
    p0z: number,
    p1x: number,
    p1y: number,
    p1z: number,
    v0x: number,
    v0y: number,
    v0z: number,
    v1x: number,
    v1y: number,
    v1z: number,
    age0: number,
    age1: number,
    size0: number,
    size1: number,
    seed: number,
    heatBoost: number,
    style: number
  ): number {
    const idx = this.allocateSegment();
    const o = idx * 3;
    this.segActive[idx] = 1;
    this.segLiveHead[idx] = 1;
    this.segStyle[idx] = style;
    this.segP0[o] = p0x;
    this.segP0[o + 1] = p0y;
    this.segP0[o + 2] = p0z;
    this.segP1[o] = p1x;
    this.segP1[o + 1] = p1y;
    this.segP1[o + 2] = p1z;
    this.segV0[o] = v0x;
    this.segV0[o + 1] = v0y;
    this.segV0[o + 2] = v0z;
    this.segV1[o] = v1x;
    this.segV1[o + 1] = v1y;
    this.segV1[o + 2] = v1z;
    this.segAge0[idx] = age0;
    this.segAge1[idx] = age1;
    this.segSize0[idx] = size0;
    this.segSize1[idx] = size1;
    this.segSeed[idx] = seed;
    this.segHeat[idx] = style === 1 ? -Math.abs(heatBoost) : Math.abs(heatBoost);
    return idx;
  }

  /**
   * Synchronizes volumetric smoke lighting & atmospheric fog with active sky theme and config.
   */
  public syncLighting(
    theme: SkyTheme,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ) {
    const u = this.material.uniforms;
    u.uSunDirection.value.copy(sunDir).normalize();
    u.uSunColor.value.copy(sunColor);
    u.uFogColor.value.copy(fogColor);
    u.uFogDensity.value = fogDensity;

    switch (theme) {
      case 'sunset':
        u.uLitSmokeColor.value.setHex(0xfff1e4);
        u.uShadowSmokeColor.value.setHex(0x3a2c3e);
        break;
      case 'twilight':
        u.uLitSmokeColor.value.setHex(0xf4f8ff);
        u.uShadowSmokeColor.value.setHex(0x28354b);
        break;
      case 'desert':
        u.uLitSmokeColor.value.setHex(0xfff9ee);
        u.uShadowSmokeColor.value.setHex(0x4a433d);
        break;
      case 'vector':
        u.uLitSmokeColor.value.setHex(0xd8f3ff);
        u.uShadowSmokeColor.value.setHex(0x162638);
        break;
    }
  }

  private emitTrailPoint(
    trackerId: string,
    emitPos: THREE.Vector3,
    emitDir: THREE.Vector3,
    style: number,
    sizeMin: number,
    sizeRange: number,
    driftScale: number,
    heatMag: number
  ) {
    this.activeMissileIdsScratch.add(trackerId);
    let tracker = this.trackers.get(trackerId);

    if (!tracker) {
      const vx = this.randomDriftComponent(driftScale);
      const vy = (style === 1 ? 1.8 : 0.8) + Math.random() * 1.4;
      const vz = this.randomDriftComponent(driftScale);
      const sizeBias = sizeMin + Math.random() * sizeRange;
      const seed = Math.random();

      const backX = emitPos.x - emitDir.x * 0.45;
      const backY = emitPos.y - emitDir.y * 0.45;
      const backZ = emitPos.z - emitDir.z * 0.45;

      const segIdx = this.startSegment(
        backX,
        backY,
        backZ,
        emitPos.x,
        emitPos.y,
        emitPos.z,
        vx,
        vy,
        vz,
        vx,
        vy,
        vz,
        0.015,
        0.0,
        sizeBias,
        sizeBias,
        seed,
        heatMag,
        style
      );

      tracker = {
        headSegIndex: segIdx,
        lastEndDriftX: vx,
        lastEndDriftY: vy,
        lastEndDriftZ: vz,
        lastSizeBias: sizeBias,
        trailSeed: seed,
      };
      this.trackers.set(trackerId, tracker);
      return;
    }

    let headIdx = tracker.headSegIndex;
    if (this.segActive[headIdx] === 0) {
      headIdx = this.startSegment(
        emitPos.x - emitDir.x * 0.4,
        emitPos.y - emitDir.y * 0.4,
        emitPos.z - emitDir.z * 0.4,
        emitPos.x,
        emitPos.y,
        emitPos.z,
        tracker.lastEndDriftX,
        tracker.lastEndDriftY,
        tracker.lastEndDriftZ,
        tracker.lastEndDriftX,
        tracker.lastEndDriftY,
        tracker.lastEndDriftZ,
        0.01,
        0.0,
        tracker.lastSizeBias,
        tracker.lastSizeBias,
        tracker.trailSeed,
        heatMag,
        style
      );
      tracker.headSegIndex = headIdx;
    }

    const ho = headIdx * 3;
    this.segP1[ho] = emitPos.x;
    this.segP1[ho + 1] = emitPos.y;
    this.segP1[ho + 2] = emitPos.z;
    this.segAge1[headIdx] = 0.0;

    const dx = this.segP1[ho] - this.segP0[ho];
    const dy = this.segP1[ho + 1] - this.segP0[ho + 1];
    const dz = this.segP1[ho + 2] - this.segP0[ho + 2];
    const segLen = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const targetLen = style === 1 ? 2.8 : VolumetricMissileTrails.SEG_TARGET_LEN;

    if (segLen >= targetLen) {
      this.segLiveHead[headIdx] = 0;

      const nextVx = tracker.lastEndDriftX * 0.55 + this.randomDriftComponent(driftScale * 1.15);
      const nextVy = (style === 1 ? 1.6 : 0.7) + Math.random() * 1.5 + tracker.lastEndDriftY * 0.25;
      const nextVz = tracker.lastEndDriftZ * 0.55 + this.randomDriftComponent(driftScale * 1.15);
      const nextSize = sizeMin + Math.random() * sizeRange;

      this.segV1[ho] = nextVx;
      this.segV1[ho + 1] = nextVy;
      this.segV1[ho + 2] = nextVz;
      this.segSize1[headIdx] = nextSize;

      const newHeadIdx = this.startSegment(
        emitPos.x,
        emitPos.y,
        emitPos.z,
        emitPos.x,
        emitPos.y,
        emitPos.z,
        nextVx,
        nextVy,
        nextVz,
        nextVx,
        nextVy,
        nextVz,
        0.0,
        0.0,
        nextSize,
        nextSize,
        (tracker.trailSeed + 0.173) % 1.0,
        heatMag,
        style
      );

      tracker.headSegIndex = newHeadIdx;
      tracker.lastEndDriftX = nextVx;
      tracker.lastEndDriftY = nextVy;
      tracker.lastEndDriftZ = nextVz;
      tracker.lastSizeBias = nextSize;
    }
  }

  /**
   * Advances all active and lingering 3D smoke capsules for live missiles AND
   * falling burning fighter wreckage, then uploads the single instanced GPU buffer.
   */
  public update(
    missiles: MissileState[],
    deltaSeconds: number,
    jets?: BattleEntity[]
  ) {
    const dt = Math.max(0, Math.min(deltaSeconds, 0.1));
    this.elapsedTime += dt;
    this.material.uniforms.uTime.value = this.elapsedTime;

    const missileAgeDelta = dt / VolumetricMissileTrails.TRAIL_LIFESPAN;
    const wreckAgeDelta = dt / VolumetricMissileTrails.WRECK_LIFESPAN;
    const drag = Math.exp(-dt * 1.15);
    const max = VolumetricMissileTrails.MAX_SEGMENTS;

    // 1. Age & drift all active smoke capsules (including lingering wakes from exploded missiles & jets)
    for (let i = 0; i < max; i++) {
      if (this.segActive[i] === 0) continue;

      const ageDelta = this.segStyle[i] === 1 ? wreckAgeDelta : missileAgeDelta;
      const thermalLift = this.segStyle[i] === 1 ? 1.45 : 0.55;

      this.segAge0[i] += ageDelta;
      if (this.segLiveHead[i] === 0) {
        this.segAge1[i] += ageDelta;
      }

      // Expire capsule cleanly once both endpoints have dissolved past age 1.0
      if (this.segAge0[i] >= 1.0 && this.segAge1[i] >= 1.0) {
        this.segActive[i] = 0;
        this.segLiveHead[i] = 0;
        continue;
      }

      const o = i * 3;
      // Gently curl & rise with thermal wake drift while staying joint-locked across segments
      this.segP0[o] += this.segV0[o] * dt;
      this.segP0[o + 1] += this.segV0[o + 1] * dt;
      this.segP0[o + 2] += this.segV0[o + 2] * dt;
      this.segV0[o] *= drag;
      this.segV0[o + 1] = this.segV0[o + 1] * drag + thermalLift * dt;
      this.segV0[o + 2] *= drag;

      if (this.segLiveHead[i] === 0) {
        this.segP1[o] += this.segV1[o] * dt;
        this.segP1[o + 1] += this.segV1[o + 1] * dt;
        this.segP1[o + 2] += this.segV1[o + 2] * dt;
        this.segV1[o] *= drag;
        this.segV1[o + 1] = this.segV1[o + 1] * drag + thermalLift * dt;
        this.segV1[o + 2] *= drag;
      }
    }

    // 2. Track live missiles & falling burning fighters
    this.activeMissileIdsScratch.clear();

    for (let mIdx = 0; mIdx < missiles.length; mIdx++) {
      const missile = missiles[mIdx];
      this.tmpForward.set(0, 0, 1).applyQuaternion(missile.quaternion);
      this.tmpNozzle.copy(missile.position).addScaledVector(this.tmpForward, -1.45);
      this.emitTrailPoint(
        missile.id,
        this.tmpNozzle,
        this.tmpForward,
        0,
        0.84,
        0.34,
        2.1,
        1.0
      );
    }

    if (jets) {
      for (let jIdx = 0; jIdx < jets.length; jIdx++) {
        const jet = jets[jIdx];
        if (!jet.isWrecked || jet.isDestroyed) continue;
        if (jet.velocity.lengthSq() > 0.04) {
          this.tmpForward.copy(jet.velocity).normalize();
        } else {
          this.tmpForward.set(0, -1, 0);
        }
        // Anchor the smoke origin slightly ahead/across the burning fuselage center so the column emerges seamlessly from the engulfing fire
        this.tmpNozzle.copy(jet.position).addScaledVector(this.tmpForward, 0.35);
        const wreckTrackerId = `wreck_${jet.id}_${jet.destroyedAt ?? 0}`;
        this.emitTrailPoint(
          wreckTrackerId,
          this.tmpNozzle,
          this.tmpForward,
          1,
          1.62,
          0.55,
          2.6,
          1.0
        );
      }
    }

    // 3. Release live head locks for missiles/wrecks that detonated or impacted (smoke lingers naturally!)
    for (const [id, tracker] of this.trackers.entries()) {
      if (!this.activeMissileIdsScratch.has(id)) {
        const idx = tracker.headSegIndex;
        if (this.segActive[idx] === 1) {
          this.segLiveHead[idx] = 0;
          // Dim rocket/flame glow on the detached tip once body is gone
          this.segHeat[idx] = this.segStyle[idx] === 1 ? -0.35 : 0.25;
        }
        this.trackers.delete(id);
      }
    }

    // 4. Pack all active capsules into dense GPU instanced buffers (single draw call)
    let instanceCount = 0;
    for (let i = 0; i < max; i++) {
      if (this.segActive[i] === 0) continue;

      const o = i * 3;
      this.tmpP0.set(this.segP0[o], this.segP0[o + 1], this.segP0[o + 2]);
      this.tmpP1.set(this.segP1[o], this.segP1[o + 1], this.segP1[o + 2]);
      this.tmpDir.subVectors(this.tmpP1, this.tmpP0);
      const len = this.tmpDir.length();
      if (len < 0.05) continue;

      this.tmpDir.multiplyScalar(1.0 / len);
      this.tmpMid.addVectors(this.tmpP0, this.tmpP1).multiplyScalar(0.5);

      const age0 = Math.min(1.0, this.segAge0[i]);
      const age1 = Math.min(1.0, this.segAge1[i]);
      const style = this.segStyle[i];
      const r0 = this.computeRadius(age0, this.segSize0[i], style);
      const r1 = this.computeRadius(age1, this.segSize1[i], style);
      const rMax = Math.max(r0, r1);
      const halfLen = len * 0.5;
      const axialCap = Math.min(rMax, Math.max(0.5, halfLen * 0.56));

      // Tight world-space oriented bounding box around the tapered capsule
      const boxXY = rMax * 2.3;
      const boxZ = (halfLen + axialCap * 1.15) * 2.0;

      // Robust quaternion from +Z to segment direction (handles exact antiparallel -Z safely)
      if (this.tmpDir.z < -0.9995) {
        this.tmpQuat.set(0, 1, 0, 0);
      } else {
        this.tmpQuat.setFromUnitVectors(this.zAxis, this.tmpDir);
      }
      this.tmpScale.set(boxXY, boxXY, boxZ);
      this.tmpMatrix.compose(this.tmpMid, this.tmpQuat, this.tmpScale);

      this.mesh.setMatrixAt(instanceCount, this.tmpMatrix);

      const m4 = instanceCount * 4;
      this.capsuleMetaArray[m4] = halfLen;
      this.capsuleMetaArray[m4 + 1] = axialCap;
      this.capsuleMetaArray[m4 + 2] = r0;
      this.capsuleMetaArray[m4 + 3] = r1;

      this.agesSeedArray[m4] = age0;
      this.agesSeedArray[m4 + 1] = age1;
      this.agesSeedArray[m4 + 2] = this.segSeed[i];
      this.agesSeedArray[m4 + 3] = this.segHeat[i];

      instanceCount++;
    }

    this.activeSegmentCount = instanceCount;
    this.mesh.count = instanceCount;
    this.mesh.visible = instanceCount > 0;

    if (instanceCount > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.capsuleMetaAttr.needsUpdate = true;
      this.agesSeedAttr.needsUpdate = true;
    }
  }

  public getActiveSegmentCount(): number {
    return this.activeSegmentCount;
  }

  public dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.ownedNoise3D?.dispose();
    this.trackers.clear();
  }
}
