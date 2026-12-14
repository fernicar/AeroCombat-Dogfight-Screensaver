import * as THREE from 'three';
import { createVolumetricCloudNoise3D } from '../environment/VolumetricCloudNoise';

export interface WreckFireHandle {
  mesh: THREE.Mesh;
  update: (time: number, localTrailDir: THREE.Vector3) => void;
  dispose: () => void;
}

let sharedWreckBoxGeo: THREE.BoxGeometry | null = null;
let sharedFallbackNoise3D: THREE.Data3DTexture | null = null;

function getSharedFallbackNoise(): THREE.Data3DTexture {
  if (!sharedFallbackNoise3D) {
    sharedFallbackNoise3D = createVolumetricCloudNoise3D(32);
  }
  return sharedFallbackNoise3D;
}

/**
 * Creates a 3D raymarched volumetric fire envelope shaped to an aircraft's fuselage and
 * wing roots, replacing the flat translucent fireball sphere.
 *
 * Uses the shared 3D Perlin-Worley Data3DTexture to carve turbulent flame tongues that
 * lick outward along the airstream/wake direction and blend into dark charred soot at
 * the outer fringes, connecting seamlessly into the VolumetricMissileTrails smoke column.
 */
export function createWreckFireVolume(
  sharedCloudNoise3D?: THREE.Data3DTexture
): WreckFireHandle {
  if (!sharedWreckBoxGeo) {
    sharedWreckBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  }

  const noiseTex = sharedCloudNoise3D ?? getSharedFallbackNoise();
  const seed = Math.random();

  // Bounding box roomy enough for fuselage + wing-root flames & trailing fire tongues
  const boxScale = new THREE.Vector3(5.6, 4.0, 7.2);

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uNoise3D: { value: noiseTex },
      uTime: { value: 0.0 },
      uSeed: { value: seed },
      uBoxScale: { value: boxScale.clone() },
      // Unit vector in jet-local space pointing opposite velocity (direction flames whip aft)
      uLocalTrailDir: { value: new THREE.Vector3(0, 0, -1) },
    },
    vertexShader: `
      uniform vec3 uBoxScale;

      out vec3 vLocalPos;
      out vec3 vLocalCam;
      out vec3 vHalfBox;
      out mat3 vRot;
      out vec3 vCenter;

      void main() {
        mat4 m = modelMatrix;
        vec3 col0 = m[0].xyz;
        vec3 col1 = m[1].xyz;
        vec3 col2 = m[2].xyz;
        vec3 s = vec3(length(col0), length(col1), length(col2));

        vec3 axisX = col0 / max(s.x, 1e-5);
        vec3 axisY = col1 / max(s.y, 1e-5);
        vec3 axisZ = col2 / max(s.z, 1e-5);

        vec3 metricScale = uBoxScale * s;
        vHalfBox = metricScale * 0.5;
        vLocalPos = position * metricScale;

        vec3 center = m[3].xyz;
        vec3 relCam = cameraPosition - center;
        vLocalCam = vec3(
          dot(relCam, axisX),
          dot(relCam, axisY),
          dot(relCam, axisZ)
        );

        vRot = mat3(axisX, axisY, axisZ);
        vCenter = center;

        vec4 worldPos = m * vec4(position * uBoxScale, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      precision highp float;
      precision highp sampler3D;

      uniform sampler3D uNoise3D;
      uniform float uTime;
      uniform float uSeed;
      uniform vec3 uLocalTrailDir;

      #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
        uniform float logDepthBufFC;
      #endif

      in vec3 vLocalPos;
      in vec3 vLocalCam;
      in vec3 vHalfBox;
      in mat3 vRot;
      in vec3 vCenter;

      out vec4 fragColor;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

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
        return vec2(
          max(0.0, max(max(tMin.x, tMin.y), tMin.z)),
          min(min(tMax.x, tMax.y), tMax.z)
        );
      }

      // Smooth minimum for blending fuselage & wing-root burn pockets organically
      float smin(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
        return mix(b, a, h) - k * h * (1.0 - h);
      }

      // Multi-lobe aircraft burn envelope centered on fuselage, cockpit/intakes & wing roots
      float aircraftFlameSdf(vec3 p, vec3 trailDir) {
        // Shift slightly along wake direction so fire streams off the airframe
        vec3 q = p - trailDir * 0.45;

        // 1. Central fuselage spine & engine bays (elongated along Z)
        float dFuselage = length(vec3(q.x / 1.15, (q.y - 0.05) / 0.85, (q.z + 0.15) / 2.25));

        // 2. Wing-root / internal fuel-cell burn pockets on port & starboard
        float dWings = length(vec3((abs(q.x) - 0.95) / 1.05, q.y / 0.62, (q.z + 0.45) / 1.25));

        // 3. Downstream flame tail stretching seamlessly into the smoke column
        float downstream = max(0.0, dot(p, trailDir));
        vec3 perpTrail = p - trailDir * downstream;
        float tailTaper = clamp(downstream / 3.4, 0.0, 1.0);
        float dTail = length(perpTrail) / mix(1.35, 1.85, tailTaper);
        dTail = max(dTail, tailTaper * 1.15);

        float bodyFlame = smin(dFuselage, dWings, 0.45);
        return smin(bodyFlame, dTail, 0.55);
      }

      void main() {
        vec3 ro = vLocalCam;
        vec3 rd = normalize(vLocalPos - vLocalCam);

        vec2 bounds = intersectBox(ro, rd, vHalfBox);
        float tNear = bounds.x;
        float tFar = bounds.y;
        if (tFar <= tNear) discard;

        vec3 trailDir = length(uLocalTrailDir) > 1e-4 ? normalize(uLocalTrailDir) : vec3(0.0, 0.0, -1.0);

        const int STEPS = 12;
        float stepSize = (tFar - tNear) / float(STEPS);
        float jitter = hash12(gl_FragCoord.xy + fract(uTime * 0.41) * 91.7);
        float t = tNear + stepSize * jitter;

        vec3 accumColor = vec3(0.0);
        float transmittance = 1.0;
        float hitT = -1.0;

        // Fast turbulent advection rushing downstream along the airstream
        float tScroll = uTime * 2.1 + uSeed * 19.3;
        vec3 flowMacro  = -trailDir * tScroll * 0.34 + vec3(0.0, -uTime * 0.18, 0.0);
        vec3 flowDetail = -trailDir * tScroll * 0.62 + vec3(uTime * 0.12, -uTime * 0.28, -uTime * 0.09);

        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * t;

          float sdf = aircraftFlameSdf(p, trailDir);
          if (sdf < 1.38) {
            // Soft outer boundary fade well inside the bounding box (zero clipped box walls)
            vec3 boxEdge = abs(p) / max(vHalfBox, vec3(0.1));
            float boxFade = 1.0 - smoothstep(0.76, 0.99, max(max(boxEdge.x, boxEdge.y), boxEdge.z));

            // Dual-octave 3D Perlin-Worley flame carving
            vec4 nMacro  = texture(uNoise3D, p * 0.14 + flowMacro);
            vec4 nDetail = texture(uNoise3D, p * 0.31 + flowDetail);

            float flameNoise = nMacro.a * 0.52 + nDetail.g * 0.32 + nDetail.b * 0.16;
            float lick = 1.0 - smoothstep(0.12, 1.32, sdf + (0.62 - flameNoise) * 0.85);
            float coreProximity = 1.0 - smoothstep(0.05, 0.92, sdf);

            // Outer boundary wisps turn smoky; inner sculpted tongues burn white-hot -> orange -> crimson
            float heat = clamp(coreProximity * 0.92 + (flameNoise - 0.35) * 0.65, 0.0, 1.15);
            float density = lick * boxFade;

            if (density > 0.015) {
              if (hitT < 0.0) {
                hitT = t;
              }

              vec3 sootCol    = vec3(0.07, 0.06, 0.07);
              vec3 emberRed   = vec3(0.92, 0.16, 0.02);
              vec3 fireOrange = vec3(1.0, 0.46, 0.05);
              vec3 fireGold   = vec3(1.0, 0.82, 0.36);
              vec3 whiteHot   = vec3(1.0, 0.97, 0.84);

              vec3 col;
              if (heat < 0.24) {
                col = mix(sootCol, emberRed, smoothstep(0.04, 0.24, heat));
              } else if (heat < 0.54) {
                col = mix(emberRed, fireOrange, (heat - 0.24) / 0.30);
              } else if (heat < 0.82) {
                col = mix(fireOrange, fireGold, (heat - 0.54) / 0.28);
              } else {
                col = mix(fireGold, whiteHot, clamp((heat - 0.82) / 0.28, 0.0, 1.0));
              }

              // Boost incandescent cores while keeping soot dark & smoky
              float emissiveBoost = 1.0 + smoothstep(0.32, 0.98, heat) * 0.65;
              col *= emissiveBoost;

              float sigma = mix(1.45, 2.75, smoothstep(0.15, 0.85, density));
              float stepAlpha = 1.0 - exp(-density * stepSize * sigma);

              accumColor += transmittance * stepAlpha * col;
              transmittance *= (1.0 - stepAlpha);
              if (transmittance < 0.04) break;
            }
          }

          t += stepSize;
        }

        float alpha = 1.0 - transmittance;
        if (alpha < 0.012 || hitT < 0.0) discard;

        vec3 finalCol = accumColor / alpha;
        fragColor = vec4(finalCol, clamp(alpha, 0.0, 0.96));

        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          vec3 worldHit = vCenter + vRot * (ro + rd * hitT);
          float viewZ = -(viewMatrix * vec4(worldHit, 1.0)).z;
          gl_FragDepth = log2(max(1.0, 1.0 + viewZ)) * logDepthBufFC * 0.5;
        #endif
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
  });

  const mesh = new THREE.Mesh(sharedWreckBoxGeo, material);
  mesh.name = 'VolumetricWreckFire';
  mesh.position.set(0, 0.05, -0.35);
  mesh.renderOrder = 2;
  mesh.visible = false;
  mesh.userData.isVolumetricFire = true;

  const update = (time: number, localTrailDir: THREE.Vector3) => {
    material.uniforms.uTime.value = time;
    material.uniforms.uLocalTrailDir.value.copy(localTrailDir);
  };

  const dispose = () => {
    material.dispose();
  };

  return { mesh, update, dispose };
}
