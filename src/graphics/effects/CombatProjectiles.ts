import * as THREE from 'three';
import {
  BattleEntity,
  ExplosionParticle,
  FlareState,
  MissileState,
  Shockwave,
  SkyTheme,
  TracerState,
} from '../../simulation/types';
import { FLARE_LIFESPAN } from '../../simulation/constants';
import { DynamicLineTrail } from './RibbonTrails';
import { VolumetricMissileTrails } from './VolumetricMissileTrails';

function createFlareGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;

  // Radial incandescent bloom: white-hot core -> gold -> warm amber -> transparent
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.14, 'rgba(255, 252, 232, 0.98)');
  grad.addColorStop(0.28, 'rgba(255, 224, 130, 0.78)');
  grad.addColorStop(0.5, 'rgba(255, 140, 38, 0.32)');
  grad.addColorStop(0.76, 'rgba(255, 85, 15, 0.08)');
  grad.addColorStop(1.0, 'rgba(255, 60, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle optical diffraction starburst spikes
  ctx.save();
  ctx.translate(half, half);
  ctx.globalCompositeOperation = 'lighter';
  const spikes: Array<{ angle: number; len: number; width: number; alpha: number }> = [
    { angle: 0, len: half * 0.95, width: 2.2, alpha: 0.65 },
    { angle: Math.PI / 2, len: half * 0.95, width: 2.2, alpha: 0.65 },
    { angle: Math.PI / 4, len: half * 0.62, width: 1.5, alpha: 0.35 },
    { angle: -Math.PI / 4, len: half * 0.62, width: 1.5, alpha: 0.35 },
  ];
  for (const s of spikes) {
    ctx.save();
    ctx.rotate(s.angle);
    const spikeGrad = ctx.createLinearGradient(-s.len, 0, s.len, 0);
    spikeGrad.addColorStop(0.0, 'rgba(255, 190, 90, 0)');
    spikeGrad.addColorStop(0.38, `rgba(255, 235, 175, ${s.alpha * 0.55})`);
    spikeGrad.addColorStop(0.5, `rgba(255, 255, 255, ${s.alpha})`);
    spikeGrad.addColorStop(0.62, `rgba(255, 235, 175, ${s.alpha * 0.55})`);
    spikeGrad.addColorStop(1.0, 'rgba(255, 190, 90, 0)');
    ctx.fillStyle = spikeGrad;
    ctx.fillRect(-s.len, -s.width / 2, s.len * 2, s.width);
    ctx.restore();
  }
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createFlareSmokeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 244, 224, 0.42)');
  grad.addColorStop(0.35, 'rgba(220, 214, 206, 0.24)');
  grad.addColorStop(0.72, 'rgba(175, 175, 180, 0.08)');
  grad.addColorStop(1.0, 'rgba(150, 150, 160, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createExplosionFireballTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;

  // Multi-lobe turbulent plasma puff (organic silhouette, zero square edges)
  const lobes: Array<{ dx: number; dy: number; r: number; a: number }> = [
    { dx: 0, dy: 0, r: half * 0.74, a: 0.95 },
    { dx: -10, dy: -8, r: half * 0.56, a: 0.62 },
    { dx: 12, dy: -6, r: half * 0.52, a: 0.58 },
    { dx: -8, dy: 11, r: half * 0.54, a: 0.56 },
    { dx: 10, dy: 10, r: half * 0.48, a: 0.52 },
    { dx: 2, dy: -14, r: half * 0.44, a: 0.48 },
    { dx: -14, dy: 2, r: half * 0.42, a: 0.45 },
  ];

  ctx.globalCompositeOperation = 'lighter';
  for (const l of lobes) {
    const cx = half + l.dx;
    const cy = half + l.dy;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, l.r);
    g.addColorStop(0.0, `rgba(255, 255, 255, ${l.a})`);
    g.addColorStop(0.32, `rgba(255, 232, 185, ${l.a * 0.72})`);
    g.addColorStop(0.68, `rgba(255, 160, 70, ${l.a * 0.25})`);
    g.addColorStop(1.0, 'rgba(255, 80, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  // Enforce pure zero-alpha circular boundary well inside the quad edges
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(half, half, half * 0.3, half, half, half * 0.96);
  mask.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  mask.addColorStop(0.75, 'rgba(255, 255, 255, 0.7)');
  mask.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createExplosionSmokeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const half = size / 2;

  // Billowing cumulus soot puff with subtle directional self-shading
  const puffs: Array<{ dx: number; dy: number; r: number; shade: number; a: number }> = [
    { dx: 0, dy: 2, r: half * 0.72, shade: 175, a: 0.65 },
    { dx: -11, dy: -10, r: half * 0.56, shade: 230, a: 0.55 },
    { dx: 11, dy: -8, r: half * 0.52, shade: 215, a: 0.5 },
    { dx: -12, dy: 9, r: half * 0.5, shade: 155, a: 0.52 },
    { dx: 12, dy: 10, r: half * 0.48, shade: 145, a: 0.5 },
    { dx: 0, dy: -14, r: half * 0.45, shade: 245, a: 0.46 },
    { dx: 2, dy: 14, r: half * 0.44, shade: 135, a: 0.44 },
  ];

  for (const p of puffs) {
    const cx = half + p.dx;
    const cy = half + p.dy;
    const s = p.shade;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, p.r);
    g.addColorStop(0.0, `rgba(${s}, ${s}, ${s}, ${p.a})`);
    g.addColorStop(0.45, `rgba(${s}, ${s}, ${s}, ${p.a * 0.62})`);
    g.addColorStop(0.82, `rgba(${s}, ${s}, ${s}, ${p.a * 0.16})`);
    g.addColorStop(1.0, `rgba(${s}, ${s}, ${s}, 0.0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  // Soft circular feather so smoke sprites never clip at square corners
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(half, half, half * 0.25, half, half, half * 0.96);
  mask.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  mask.addColorStop(0.7, 'rgba(255, 255, 255, 0.72)');
  mask.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createFallbackWhiteTexture(): THREE.DataTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.needsUpdate = true;
  return tex;
}

/**
 * High-performance object pooling & rendering for Tracers, Missiles, Flares,
 * and Explosion FX with static memory allocations (no GC leaks).
 */
export class CombatProjectilesManager {
  public group: THREE.Group = new THREE.Group();

  // Reusable Tracer meshes
  private tracerMeshMap: Map<string, THREE.Mesh> = new Map();
  private tracerGeo: THREE.CylinderGeometry;
  private tracerMatYellow: THREE.MeshBasicMaterial;

  // Reusable Missile geometries, materials, and single-draw-call 3D volumetric SDF trails
  private missileMeshMap: Map<string, THREE.Group> = new Map();
  private volumetricMissileTrails: VolumetricMissileTrails;
  private missileBodyGeo: THREE.CylinderGeometry;
  private missileRadomeGeo: THREE.ConeGeometry;
  private missileRadomeMat: THREE.MeshStandardMaterial;
  private missileFinGeo: THREE.BoxGeometry;
  private missileMat: THREE.MeshStandardMaterial;
  private missileMotorGeo: THREE.ConeGeometry;
  private missileExhaustMat: THREE.MeshBasicMaterial;

  // Reusable Flare sprites and smoke trails
  private flareMeshMap: Map<
    string,
    {
      group: THREE.Group;
      glowSprite: THREE.Sprite;
      smokeSprite: THREE.Sprite;
      phase: number;
      trailPoints: THREE.Vector3[];
      trail: DynamicLineTrail;
    }
  > = new Map();
  private flareGlowTexture: THREE.CanvasTexture | null;
  private flareSmokeTexture: THREE.CanvasTexture | null;
  private flareGlowMat: THREE.SpriteMaterial;
  private flareSmokeMat: THREE.SpriteMaterial;
  private flareTrailMat: THREE.LineBasicMaterial;
  private flareCounter: number = 0;

  // Color helpers
  private tempColor: THREE.Color = new THREE.Color();
  private flareHeadColor: THREE.Color = new THREE.Color(0xfff1c4);
  private grayColor: THREE.Color = new THREE.Color(0x8a8f99);

  // Explosions & Shockwaves (Volumetric Fresnel Shockwaves + Dual 60° Mach Rings + Soft GLSL Particles)
  private shockwaveMeshes: Map<
    string,
    {
      group: THREE.Group;
      shellMesh: THREE.Mesh;
      shellMat: THREE.ShaderMaterial;
      ringsPivot: THREE.Group;
      diskMesh1: THREE.Mesh;
      diskMat1: THREE.ShaderMaterial;
      diskMesh2: THREE.Mesh;
      diskMat2: THREE.ShaderMaterial;
      flashSprite: THREE.Sprite;
      flashMat: THREE.SpriteMaterial;
      seed: number;
    }
  > = new Map();
  private sharedShockShellGeo: THREE.SphereGeometry;
  private sharedShockDiskGeo: THREE.PlaneGeometry;
  private shockwaveCounter: number = 0;

  private explosionFireTexture: THREE.Texture;
  private explosionSmokeTexture: THREE.Texture;
  private explosionSparkTexture: THREE.Texture;
  private fallbackTexture: THREE.DataTexture | null = null;

  private maxExplosionParticles: number = 280;
  private explosionFireSystem: THREE.Points;
  private explosionFireGeo: THREE.BufferGeometry;
  private explosionFireMat: THREE.ShaderMaterial;
  private firePositions: Float32Array;
  private fireColors: Float32Array;
  private fireSizes: Float32Array;
  private fireLives: Float32Array;
  private fireSeeds: Float32Array;
  private fireKinds: Float32Array;

  private explosionSmokeSystem: THREE.Points;
  private explosionSmokeGeo: THREE.BufferGeometry;
  private explosionSmokeMat: THREE.ShaderMaterial;
  private smokePositions: Float32Array;
  private smokeSizes: Float32Array;
  private smokeLives: Float32Array;
  private smokeSeeds: Float32Array;

  constructor(sharedCloudNoise3D?: THREE.Data3DTexture) {
    // Tracer asset
    this.tracerGeo = new THREE.CylinderGeometry(0.12, 0.12, 2.0, 6);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.tracerMatYellow = new THREE.MeshBasicMaterial({
      color: 0xffea00,
    });

    // Missile assets (Shared across all instances)
    this.missileBodyGeo = new THREE.CylinderGeometry(0.18, 0.18, 2.6, 8);
    this.missileRadomeGeo = new THREE.ConeGeometry(0.18, 0.6, 8);
    this.missileRadomeGeo.rotateX(Math.PI / 2);
    this.missileRadomeMat = new THREE.MeshStandardMaterial({ color: 0x333333 });

    this.missileFinGeo = new THREE.BoxGeometry(0.7, 0.04, 0.4);
    this.missileMat = new THREE.MeshStandardMaterial({
      color: 0xeeeeee,
      roughness: 0.3,
      metalness: 0.5,
      flatShading: true,
    });

    this.missileMotorGeo = new THREE.ConeGeometry(0.12, 0.8, 6);
    this.missileMotorGeo.rotateX(-Math.PI / 2);
    this.missileExhaustMat = new THREE.MeshBasicMaterial({
      color: 0xffaa33,
    });

    // Volumetric 3D raymarched SDF Macross smoke trails (single draw call, lingering wake)
    this.volumetricMissileTrails = new VolumetricMissileTrails(sharedCloudNoise3D);
    this.group.add(this.volumetricMissileTrails.mesh);

    // Flare assets (Glowing additive incandescent sprite + warm smoke halo, immune to wireframe mode)
    this.flareGlowTexture = createFlareGlowTexture();
    this.flareSmokeTexture = createFlareSmokeTexture();
    this.flareGlowMat = new THREE.SpriteMaterial({
      map: this.flareGlowTexture,
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.flareSmokeMat = new THREE.SpriteMaterial({
      map: this.flareSmokeTexture,
      color: 0xffffff,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    this.flareTrailMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
    });

    // Volumetric shockwave shared geometries (Fresnel compression sphere + tilted soft blast ring)
    this.sharedShockShellGeo = new THREE.SphereGeometry(1.0, 28, 18);
    this.sharedShockDiskGeo = new THREE.PlaneGeometry(2.8, 2.8);

    // Explosion procedural soft textures (fallback 1x1 only for headless environments)
    const fireTex = createExplosionFireballTexture();
    const smokeTex = createExplosionSmokeTexture();
    if (!fireTex || !smokeTex || !this.flareGlowTexture) {
      this.fallbackTexture = createFallbackWhiteTexture();
    }
    this.explosionFireTexture = fireTex ?? this.fallbackTexture!;
    this.explosionSmokeTexture = smokeTex ?? this.fallbackTexture!;
    this.explosionSparkTexture = this.flareGlowTexture ?? this.fallbackTexture!;

    const initialHalfHeight =
      typeof window !== 'undefined'
        ? window.innerHeight * Math.min(window.devicePixelRatio || 1, 2) * 0.5
        : 450.0;

    // Layer 1: Billowing volumetric soot/smoke particle system (NormalBlending, zero squares)
    this.smokePositions = new Float32Array(this.maxExplosionParticles * 3);
    this.smokeSizes = new Float32Array(this.maxExplosionParticles);
    this.smokeLives = new Float32Array(this.maxExplosionParticles);
    this.smokeSeeds = new Float32Array(this.maxExplosionParticles);

    this.explosionSmokeGeo = new THREE.BufferGeometry();
    const sPosAttr = new THREE.BufferAttribute(this.smokePositions, 3);
    sPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionSmokeGeo.setAttribute('position', sPosAttr);
    const sSizeAttr = new THREE.BufferAttribute(this.smokeSizes, 1);
    sSizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionSmokeGeo.setAttribute('aSize', sSizeAttr);
    const sLifeAttr = new THREE.BufferAttribute(this.smokeLives, 1);
    sLifeAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionSmokeGeo.setAttribute('aLife', sLifeAttr);
    const sSeedAttr = new THREE.BufferAttribute(this.smokeSeeds, 1);
    sSeedAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionSmokeGeo.setAttribute('aSeed', sSeedAttr);
    this.explosionSmokeGeo.setDrawRange(0, 0);

    this.explosionSmokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uSmokeMap: { value: this.explosionSmokeTexture },
        uHalfHeight: { value: initialHalfHeight },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute float aSize;
        attribute float aLife;
        attribute float aSeed;
        uniform float uHalfHeight;
        varying float vLife;
        varying float vSeed;

        void main() {
          vLife = aLife;
          vSeed = aSeed;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          float age = 1.0 - aLife;
          float worldSize = aSize * (0.72 + age * 1.35);
          float dist = max(1.0, -mvPosition.z);
          gl_PointSize = clamp(worldSize * projectionMatrix[1][1] * uHalfHeight / dist, 3.0, 190.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uSmokeMap;
        varying float vLife;
        varying float vSeed;

        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float r = length(p);
          if (r > 0.5) discard;

          float spinDir = vSeed > 0.5 ? 1.0 : -1.0;
          float angle = vSeed * 6.2831853 + (1.0 - vLife) * 0.95 * spinDir;
          float c = cos(angle);
          float s = sin(angle);
          vec2 rotUv = vec2(p.x * c - p.y * s, p.x * s + p.y * c) + 0.5;

          vec4 tex = texture2D(uSmokeMap, rotUv);
          float radialFade = smoothstep(0.5, 0.18, r);

          // Dark charcoal soot warming subtly from the inside while blast is young
          vec3 darkSoot = vec3(0.11, 0.11, 0.13);
          vec3 coolSmoke = vec3(0.28, 0.29, 0.32);
          vec3 smokeCol = mix(coolSmoke, darkSoot, vLife * 0.75) * (0.72 + 0.45 * tex.rgb);

          float innerFireGlow = smoothstep(0.42, 0.95, vLife) * smoothstep(0.42, 0.0, r);
          smokeCol += vec3(1.0, 0.44, 0.10) * innerFireGlow * 0.75;

          float fadeIn = smoothstep(1.0, 0.88, vLife);
          float fadeOut = smoothstep(0.0, 0.48, vLife);
          float alpha = tex.a * radialFade * fadeIn * fadeOut * 0.78;
          if (alpha <= 0.004) discard;

          gl_FragColor = vec4(smokeCol, alpha);
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.explosionSmokeSystem = new THREE.Points(
      this.explosionSmokeGeo,
      this.explosionSmokeMat
    );
    this.explosionSmokeSystem.frustumCulled = false;
    this.explosionSmokeSystem.renderOrder = 1;
    this.group.add(this.explosionSmokeSystem);

    // Layer 2: Incandescent Fireball, Core Flash & Starburst Sparks (AdditiveBlending, zero squares)
    this.firePositions = new Float32Array(this.maxExplosionParticles * 3);
    this.fireColors = new Float32Array(this.maxExplosionParticles * 3);
    this.fireSizes = new Float32Array(this.maxExplosionParticles);
    this.fireLives = new Float32Array(this.maxExplosionParticles);
    this.fireSeeds = new Float32Array(this.maxExplosionParticles);
    this.fireKinds = new Float32Array(this.maxExplosionParticles);

    this.explosionFireGeo = new THREE.BufferGeometry();
    const fPosAttr = new THREE.BufferAttribute(this.firePositions, 3);
    fPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionFireGeo.setAttribute('position', fPosAttr);
    const fColAttr = new THREE.BufferAttribute(this.fireColors, 3);
    fColAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionFireGeo.setAttribute('aColor', fColAttr);
    const fSizeAttr = new THREE.BufferAttribute(this.fireSizes, 1);
    fSizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionFireGeo.setAttribute('aSize', fSizeAttr);
    const fLifeAttr = new THREE.BufferAttribute(this.fireLives, 1);
    fLifeAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionFireGeo.setAttribute('aLife', fLifeAttr);
    const fSeedAttr = new THREE.BufferAttribute(this.fireSeeds, 1);
    fSeedAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionFireGeo.setAttribute('aSeed', fSeedAttr);
    const fKindAttr = new THREE.BufferAttribute(this.fireKinds, 1);
    fKindAttr.setUsage(THREE.DynamicDrawUsage);
    this.explosionFireGeo.setAttribute('aKind', fKindAttr);
    this.explosionFireGeo.setDrawRange(0, 0);

    this.explosionFireMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0.0 },
        uHalfHeight: { value: initialHalfHeight },
        uFireMap: { value: this.explosionFireTexture },
        uSparkMap: { value: this.explosionSparkTexture },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aLife;
        attribute float aSeed;
        attribute float aKind;
        uniform float uTime;
        uniform float uHalfHeight;

        varying vec3 vColor;
        varying float vLife;
        varying float vSeed;
        varying float vKind;

        void main() {
          vColor = aColor;
          vLife = aLife;
          vSeed = aSeed;
          vKind = aKind;

          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          float age = 1.0 - aLife;
          float worldSize = aSize;
          if (aKind > 1.5) {
            // Fast incandescent spark with crisp flare-like flicker
            float flicker = 0.84 + 0.24 * sin(uTime * 38.0 + aSeed * 62.83);
            worldSize *= (0.45 + 0.65 * aLife) * flicker;
          } else if (aKind > 0.5) {
            // White-hot detonation core expands quickly then shrinks away
            worldSize *= (0.75 + age * 1.15) * smoothstep(0.0, 0.35, aLife);
          } else {
            // Turbulent fireball puffs swell as they burn outward
            worldSize *= (0.65 + age * 0.95);
          }

          float dist = max(1.0, -mvPosition.z);
          gl_PointSize = clamp(worldSize * projectionMatrix[1][1] * uHalfHeight / dist, 2.5, 175.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uFireMap;
        uniform sampler2D uSparkMap;
        varying vec3 vColor;
        varying float vLife;
        varying float vSeed;
        varying float vKind;

        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float r = length(p);
          if (r > 0.5) discard;

          float spinDir = vSeed > 0.5 ? 1.0 : -1.0;
          float rotSpeed = vKind > 1.5 ? 2.4 : 1.35;
          float angle = vSeed * 6.2831853 + (1.0 - vLife) * rotSpeed * spinDir;
          float c = cos(angle);
          float s = sin(angle);
          vec2 rotUv = vec2(p.x * c - p.y * s, p.x * s + p.y * c) + 0.5;

          float radialMask = smoothstep(0.5, 0.12, r);

          if (vKind > 1.5) {
            // Flare-style incandescent diffraction starburst spark
            vec4 sparkTex = texture2D(uSparkMap, rotUv);
            vec3 hotCol = mix(vec3(1.0, 0.38, 0.05), vec3(1.0, 0.97, 0.84), smoothstep(0.15, 0.78, vLife));
            float intensity = sparkTex.a * radialMask * smoothstep(0.0, 0.28, vLife) * 1.15;
            if (intensity <= 0.004) discard;
            gl_FragColor = vec4(sparkTex.rgb * hotCol * intensity, intensity);
          } else {
            // Organic turbulent fireball / detonation core with blackbody cooling ramp
            vec4 fireTex = texture2D(uFireMap, rotUv);
            vec3 ember = vec3(0.85, 0.14, 0.02);
            vec3 blaze = vec3(1.0, 0.48, 0.08);
            vec3 whiteHot = vec3(1.0, 0.96, 0.82);

            float heat = clamp(vLife * (vKind > 0.5 ? 1.25 : 1.0) + (0.35 - r) * 0.45, 0.0, 1.0);
            vec3 ramp = heat < 0.45
              ? mix(ember, blaze, heat / 0.45)
              : mix(blaze, whiteHot, (heat - 0.45) / 0.55);

            vec3 finalCol = mix(ramp, ramp * (0.65 + 0.45 * vColor), 0.35);
            float env = smoothstep(0.0, 0.38, vLife) * (vKind > 0.5 ? 1.1 : 0.85);
            float alpha = fireTex.a * radialMask * env;
            if (alpha <= 0.004) discard;
            gl_FragColor = vec4(finalCol * alpha, alpha);
          }
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.explosionFireSystem = new THREE.Points(
      this.explosionFireGeo,
      this.explosionFireMat
    );
    this.explosionFireSystem.frustumCulled = false;
    this.explosionFireSystem.renderOrder = 2;
    this.group.add(this.explosionFireSystem);
  }

  public setViewportHeight(height: number, pixelRatio: number = 1) {
    const halfH = Math.max(100, height * pixelRatio * 0.5);
    this.explosionSmokeMat.uniforms.uHalfHeight.value = halfH;
    this.explosionFireMat.uniforms.uHalfHeight.value = halfH;
  }

  public syncAtmosphereLighting(
    theme: SkyTheme,
    sunDirection: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ) {
    this.volumetricMissileTrails.syncLighting(
      theme,
      sunDirection,
      sunColor,
      fogColor,
      fogDensity
    );
  }

  // Diagnostic counts
  public getStats() {
    return {
      tracerMeshes: this.tracerMeshMap.size,
      missileMeshes: this.missileMeshMap.size,
      missileTrailSegments: this.volumetricMissileTrails.getActiveSegmentCount(),
      flareMeshes: this.flareMeshMap.size,
      shockwaveMeshes: this.shockwaveMeshes.size,
    };
  }

  /**
   * Explicitly toggles wireframe on solid structural projectile materials only,
   * preventing shared materials from getting stuck in wireframe when projectiles despawn
   * and keeping incandescent flare sprites crisp in all modes.
   */
  public setWireframe(wireframe: boolean) {
    this.tracerMatYellow.wireframe = wireframe;
    this.missileMat.wireframe = wireframe;
    this.missileRadomeMat.wireframe = wireframe;
    this.missileExhaustMat.wireframe = wireframe;
  }

  // --- TRACERS ---
  public updateTracers(tracers: TracerState[]) {
    const activeIds = new Set<string>();

    for (const tracer of tracers) {
      activeIds.add(tracer.id);
      let mesh = this.tracerMeshMap.get(tracer.id);

      if (!mesh) {
        mesh = new THREE.Mesh(this.tracerGeo, this.tracerMatYellow);
        this.group.add(mesh);
        this.tracerMeshMap.set(tracer.id, mesh);
      }

      mesh.position.copy(tracer.position);
      mesh.quaternion.copy(tracer.quaternion);
    }

    // Clean up expired tracers
    for (const [id, mesh] of this.tracerMeshMap.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(mesh);
        this.tracerMeshMap.delete(id);
      }
    }
  }

  // --- MISSILES & VOLUMETRIC WRECKAGE TRAILS ---
  public updateMissiles(
    missiles: MissileState[],
    deltaSeconds: number = 1 / 60,
    jets?: BattleEntity[]
  ) {
    const activeIds = new Set<string>();

    for (const missile of missiles) {
      activeIds.add(missile.id);
      let missileGroup = this.missileMeshMap.get(missile.id);

      if (!missileGroup) {
        missileGroup = new THREE.Group();

        // Main cylindrical missile body
        const body = new THREE.Mesh(this.missileBodyGeo, this.missileMat);
        body.rotateX(Math.PI / 2);
        missileGroup.add(body);

        // Seeker radome tip
        const radome = new THREE.Mesh(this.missileRadomeGeo, this.missileRadomeMat);
        radome.position.set(0, 0, 1.4);
        missileGroup.add(radome);

        // Cruciform guidance fins (forward)
        const finFwd1 = new THREE.Mesh(this.missileFinGeo, this.missileMat);
        finFwd1.position.set(0, 0, 0.6);
        finFwd1.scale.set(0.6, 1, 0.6);
        missileGroup.add(finFwd1);

        const finFwd2 = finFwd1.clone();
        finFwd2.rotateZ(Math.PI / 2);
        missileGroup.add(finFwd2);

        // Cruciform tail control surfaces (rear)
        const finAft1 = new THREE.Mesh(this.missileFinGeo, this.missileMat);
        finAft1.position.set(0, 0, -1.0);
        missileGroup.add(finAft1);

        const finAft2 = finAft1.clone();
        finAft2.rotateZ(Math.PI / 2);
        missileGroup.add(finAft2);

        // Glowing rocket exhaust motor
        const motor = new THREE.Mesh(this.missileMotorGeo, this.missileExhaustMat);
        motor.position.set(0, 0, -1.6);
        missileGroup.add(motor);

        this.group.add(missileGroup);
        this.missileMeshMap.set(missile.id, missileGroup);
      }

      missileGroup.position.copy(missile.position);
      missileGroup.quaternion.copy(missile.quaternion);
    }

    // Clean up expired missile bodies (their 3D volumetric smoke wakes linger automatically!)
    for (const [id, missileGroup] of this.missileMeshMap.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(missileGroup);
        this.missileMeshMap.delete(id);
      }
    }

    // Advance 3D volumetric raymarched SDF trails (missiles + falling burning fighters + lingering wakes)
    this.volumetricMissileTrails.update(missiles, deltaSeconds, jets);
  }

  // --- FLARES ---
  public updateFlares(flares: FlareState[], timeSec?: number) {
    const activeIds = new Set<string>();
    const nowSec = timeSec !== undefined ? timeSec : performance.now() * 0.001;

    for (const flare of flares) {
      activeIds.add(flare.id);
      let item = this.flareMeshMap.get(flare.id);

      if (!item) {
        const flareGroup = new THREE.Group();

        const smokeSprite = new THREE.Sprite(this.flareSmokeMat);
        smokeSprite.scale.set(2.0, 2.0, 1);
        flareGroup.add(smokeSprite);

        const glowSprite = new THREE.Sprite(this.flareGlowMat);
        glowSprite.scale.set(3.0, 3.0, 1);
        flareGroup.add(glowSprite);

        // Smoke trail line (max 20 points with hot golden-white -> cool smoke gray gradient)
        const trail = new DynamicLineTrail(20, this.flareTrailMat, true);

        this.group.add(flareGroup);
        this.group.add(trail.line);

        this.flareCounter = (this.flareCounter + 1) % 1000;
        item = {
          group: flareGroup,
          glowSprite,
          smokeSprite,
          phase: this.flareCounter * 1.73,
          trailPoints: [],
          trail,
        };
        this.flareMeshMap.set(flare.id, item);
      }

      item.group.position.copy(flare.position);

      // Realistic magnesium flare flicker & smooth ignition/burnout envelope
      const lifeNorm = Math.max(0, Math.min(1, flare.life / FLARE_LIFESPAN));
      const age = FLARE_LIFESPAN - flare.life;
      const ignition = Math.min(1, age / 0.12);
      const burnout = Math.min(1, lifeNorm / 0.25);
      const flicker =
        0.88 +
        0.16 * Math.sin(nowSec * 44 + item.phase) +
        0.08 * Math.cos(nowSec * 29 + item.phase * 1.9);

      const glowScale = Math.max(0.01, (2.6 + 0.9 * ignition) * burnout * flicker);
      item.glowSprite.scale.set(glowScale, glowScale, 1);

      const smokeScale = Math.max(0.01, (1.4 + (1 - lifeNorm) * 1.4) * Math.min(1, lifeNorm / 0.18));
      item.smokeSprite.scale.set(smokeScale, smokeScale, 1);

      // Trail points (max 20 points)
      item.trailPoints.push(flare.position.clone());
      if (item.trailPoints.length > 20) {
        item.trailPoints.shift();
      }

      item.trail.update(item.trailPoints, (i, count) => {
        const t = count > 1 ? i / (count - 1) : 1;
        this.tempColor.lerpColors(this.grayColor, this.flareHeadColor, t * t);
        return this.tempColor;
      });
    }

    // Clean up expired flares
    for (const [id, item] of this.flareMeshMap.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(item.group);
        this.group.remove(item.trail.line);
        item.trail.dispose();
        this.flareMeshMap.delete(id);
      }
    }
  }

  // --- EXPLOSIONS & SHOCKWAVES ---
  public updateExplosions(
    explosions: ExplosionParticle[],
    shockwaves: Shockwave[],
    timeSec?: number
  ) {
    const nowSec = timeSec !== undefined ? timeSec : performance.now() * 0.001;
    this.explosionFireMat.uniforms.uTime.value = nowSec;

    // 1. Volumetric 3-Layer Atmospheric Shockwaves (Fresnel Shell + Soft Blast Ring + Core Flash)
    const activeSwIds = new Set<string>();
    for (const sw of shockwaves) {
      activeSwIds.add(sw.id);
      let item = this.shockwaveMeshes.get(sw.id);
      if (!item) {
        this.shockwaveCounter = (this.shockwaveCounter + 1) % 1000;
        const seed = (this.shockwaveCounter * 0.6180339887) % 1.0;

        const swGroup = new THREE.Group();

        // Layer A: Volumetric 3D Fresnel compression sphere (looks round & glowing from every angle)
        const shellMat = new THREE.ShaderMaterial({
          uniforms: {
            uColor: { value: sw.color.clone() },
            uOpacity: { value: sw.opacity },
            uProgress: { value: 0.0 },
            uSeed: { value: seed },
          },
          vertexShader: `
            #include <common>
            #include <logdepthbuf_pars_vertex>
            varying vec3 vWorldNormal;
            varying vec3 vWorldPos;
            varying vec3 vLocalPos;
            void main() {
              vLocalPos = position;
              vWorldNormal = normalize(mat3(modelMatrix) * normal);
              vec4 worldPos = modelMatrix * vec4(position, 1.0);
              vWorldPos = worldPos.xyz;
              gl_Position = projectionMatrix * viewMatrix * worldPos;
              #include <logdepthbuf_vertex>
            }
          `,
          fragmentShader: `
            #include <logdepthbuf_pars_fragment>
            uniform vec3 uColor;
            uniform float uOpacity;
            uniform float uProgress;
            uniform float uSeed;
            varying vec3 vWorldNormal;
            varying vec3 vWorldPos;
            varying vec3 vLocalPos;

            void main() {
              vec3 viewDir = normalize(cameraPosition - vWorldPos);
              float ndotv = abs(dot(normalize(vWorldNormal), viewDir));

              // Sharp luminous Fresnel compression rim + subtle interior glow
              float rim = pow(1.0 - ndotv, 2.75);
              float innerMist = pow(1.0 - ndotv, 1.2) * 0.14;

              // Subtle high-frequency pressure wave turbulence
              float ripple = 0.84 + 0.16 * sin(vLocalPos.x * 11.0 + uProgress * 9.0 + uSeed * 6.28)
                                         * cos(vLocalPos.y * 11.0 - uProgress * 7.5 + vLocalPos.z * 8.0);

              // Transitions from incandescent white-gold ignition -> warm amber -> cool vapor mist
              vec3 hotCore = vec3(1.0, 0.96, 0.85);
              vec3 mistCol = vec3(0.82, 0.90, 1.0);
              vec3 col = mix(hotCore, uColor, smoothstep(0.05, 0.35, uProgress));
              col = mix(col, mistCol, smoothstep(0.45, 0.95, uProgress) * 0.65);

              float alpha = (rim * 0.95 + innerMist) * ripple * uOpacity * 0.72;
              if (alpha <= 0.003) discard;
              gl_FragColor = vec4(col * alpha, alpha);
              #include <logdepthbuf_fragment>
            }
          `,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.FrontSide,
          toneMapped: false,
        });
        const shellMesh = new THREE.Mesh(this.sharedShockShellGeo, shellMat);
        shellMesh.renderOrder = 3;
        swGroup.add(shellMesh);

        // Layer B: Dual Soft Gaussian-feathered 3D Mach blast rings intersecting at 60°
        const createShockRingMaterial = (ringSeed: number) =>
          new THREE.ShaderMaterial({
            uniforms: {
              uColor: { value: sw.color.clone() },
              uOpacity: { value: sw.opacity },
              uProgress: { value: 0.0 },
              uSeed: { value: ringSeed },
            },
            vertexShader: `
              #include <common>
              #include <logdepthbuf_pars_vertex>
              varying vec2 vUv;
              void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                #include <logdepthbuf_vertex>
              }
            `,
            fragmentShader: `
              #include <logdepthbuf_pars_fragment>
              uniform vec3 uColor;
              uniform float uOpacity;
              uniform float uProgress;
              uniform float uSeed;
              varying vec2 vUv;

              void main() {
                vec2 p = (vUv - 0.5) * 2.0;
                float r = length(p);
                if (r >= 0.98) discard;

                float angle = atan(p.y, p.x);
                // Primary luminous Mach pressure crest + soft inner wake
                float ringWidth = mix(0.14, 0.075, uProgress);
                float crest = exp(-pow((r - 0.72) / ringWidth, 2.0));
                float wake = smoothstep(0.28, 0.72, r) * (1.0 - smoothstep(0.72, 0.88, r)) * 0.35;
                float streaks = 0.82 + 0.18 * sin(angle * 14.0 + uSeed * 6.283)
                                           * cos(angle * 7.0 - uProgress * 6.0);
                float edgeFade = smoothstep(0.98, 0.82, r);

                vec3 hotCol = mix(vec3(1.0, 0.95, 0.80), uColor, smoothstep(0.08, 0.5, uProgress));
                hotCol = mix(hotCol, vec3(0.9, 0.94, 1.0), smoothstep(0.55, 0.98, uProgress) * 0.45);

                float alpha = (crest + wake) * streaks * edgeFade * uOpacity * 0.76;
                if (alpha <= 0.003) discard;
                gl_FragColor = vec4(hotCol * alpha, alpha);
                #include <logdepthbuf_fragment>
              }
            `,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            toneMapped: false,
          });

        // Shared random 3D orientation per detonation; the two rings cross cleanly at a 60° dihedral angle
        const ringsPivot = new THREE.Group();
        ringsPivot.rotation.set(
          Math.PI * 0.5 + (seed - 0.5) * 0.75,
          seed * Math.PI * 2.0,
          ((seed * 7.3) % 1.0 - 0.5) * 0.75
        );

        const diskMat1 = createShockRingMaterial(seed);
        const diskMesh1 = new THREE.Mesh(this.sharedShockDiskGeo, diskMat1);
        diskMesh1.rotation.set(-Math.PI / 6, 0, 0); // -30°
        diskMesh1.renderOrder = 3;
        ringsPivot.add(diskMesh1);

        const diskMat2 = createShockRingMaterial((seed + 0.37) % 1.0);
        const diskMesh2 = new THREE.Mesh(this.sharedShockDiskGeo, diskMat2);
        diskMesh2.rotation.set(Math.PI / 6, 0, Math.PI * 0.25); // +30° -> exact 60° between both rings
        diskMesh2.renderOrder = 3;
        ringsPivot.add(diskMesh2);

        swGroup.add(ringsPivot);

        // Layer C: Initial incandescent starburst detonation flash (matches flare optical glow)
        const flashMat = new THREE.SpriteMaterial({
          map: this.explosionSparkTexture,
          color: 0xfff5d6,
          transparent: true,
          opacity: 1.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });
        const flashSprite = new THREE.Sprite(flashMat);
        flashSprite.renderOrder = 4;
        swGroup.add(flashSprite);

        this.group.add(swGroup);
        item = {
          group: swGroup,
          shellMesh,
          shellMat,
          ringsPivot,
          diskMesh1,
          diskMat1,
          diskMesh2,
          diskMat2,
          flashSprite,
          flashMat,
          seed,
        };
        this.shockwaveMeshes.set(sw.id, item);
      }

      const progress = Math.max(0, Math.min(1, sw.radius / Math.max(1, sw.maxRadius)));
      const op = Math.max(0, Math.min(1, sw.opacity));

      item.group.position.copy(sw.position);

      // Smoothly expand the 3D Fresnel sphere and dual 60° intersecting blast rings
      const shellScale = Math.max(0.4, sw.radius * 0.82);
      item.shellMesh.scale.setScalar(shellScale);
      item.shellMat.uniforms.uOpacity.value = op;
      item.shellMat.uniforms.uProgress.value = progress;

      const diskScale1 = Math.max(0.5, sw.radius * 1.08);
      item.diskMesh1.scale.setScalar(diskScale1);
      item.diskMat1.uniforms.uOpacity.value = op;
      item.diskMat1.uniforms.uProgress.value = progress;

      const diskScale2 = Math.max(0.48, sw.radius * 1.03);
      item.diskMesh2.scale.setScalar(diskScale2);
      item.diskMat2.uniforms.uOpacity.value = op;
      item.diskMat2.uniforms.uProgress.value = progress;

      // Blinding white-gold initial flash blooms rapidly then snaps out cleanly
      const flashEnvelope = Math.max(0, 1.0 - progress / 0.52);
      const flashAlpha = flashEnvelope * flashEnvelope * op;
      if (flashAlpha > 0.01) {
        item.flashSprite.visible = true;
        const flashScale = 5.5 + Math.sin(Math.min(1, progress / 0.52) * Math.PI * 0.75) * 14.5;
        item.flashSprite.scale.set(flashScale, flashScale, 1);
        item.flashMat.opacity = flashAlpha;
      } else {
        item.flashSprite.visible = false;
      }
    }

    for (const [id, item] of this.shockwaveMeshes.entries()) {
      if (!activeSwIds.has(id)) {
        this.group.remove(item.group);
        item.shellMat.dispose();
        item.diskMat1.dispose();
        item.diskMat2.dispose();
        item.flashMat.dispose();
        this.shockwaveMeshes.delete(id);
      }
    }

    // 2. Two-Layer Soft Explosion Particles (Zero per-frame allocations, zero squares)
    let fireCount = 0;
    let smokeCount = 0;
    const limit = Math.min(explosions.length, this.maxExplosionParticles);

    for (let i = 0; i < limit; i++) {
      const p = explosions[i];
      const lifeNorm = Math.max(0, Math.min(1, p.life / Math.max(0.001, p.maxLife)));
      const seed = p.seed ?? ((i * 0.6180339) % 1.0);

      // Classify legacy/untyped particles by color luminance as fallback
      const isSmoke =
        p.kind === 'smoke' ||
        (!p.kind && p.color.r < 0.3 && p.color.g < 0.3 && p.color.b < 0.3);

      if (isSmoke) {
        const idx = smokeCount * 3;
        this.smokePositions[idx] = p.position.x;
        this.smokePositions[idx + 1] = p.position.y;
        this.smokePositions[idx + 2] = p.position.z;
        this.smokeSizes[smokeCount] = p.size;
        this.smokeLives[smokeCount] = lifeNorm;
        this.smokeSeeds[smokeCount] = seed;
        smokeCount++;
      } else {
        const idx = fireCount * 3;
        this.firePositions[idx] = p.position.x;
        this.firePositions[idx + 1] = p.position.y;
        this.firePositions[idx + 2] = p.position.z;
        this.fireColors[idx] = p.color.r;
        this.fireColors[idx + 1] = p.color.g;
        this.fireColors[idx + 2] = p.color.b;
        this.fireSizes[fireCount] = p.size;
        this.fireLives[fireCount] = lifeNorm;
        this.fireSeeds[fireCount] = seed;
        this.fireKinds[fireCount] =
          p.kind === 'spark' ? 2.0 : p.kind === 'core' ? 1.0 : 0.0;
        fireCount++;
      }
    }

    if (smokeCount > 0) {
      this.explosionSmokeGeo.attributes.position.needsUpdate = true;
      this.explosionSmokeGeo.attributes.aSize.needsUpdate = true;
      this.explosionSmokeGeo.attributes.aLife.needsUpdate = true;
      this.explosionSmokeGeo.attributes.aSeed.needsUpdate = true;
      this.explosionSmokeGeo.setDrawRange(0, smokeCount);
      this.explosionSmokeSystem.visible = true;
    } else {
      this.explosionSmokeGeo.setDrawRange(0, 0);
      this.explosionSmokeSystem.visible = false;
    }

    if (fireCount > 0) {
      this.explosionFireGeo.attributes.position.needsUpdate = true;
      this.explosionFireGeo.attributes.aColor.needsUpdate = true;
      this.explosionFireGeo.attributes.aSize.needsUpdate = true;
      this.explosionFireGeo.attributes.aLife.needsUpdate = true;
      this.explosionFireGeo.attributes.aSeed.needsUpdate = true;
      this.explosionFireGeo.attributes.aKind.needsUpdate = true;
      this.explosionFireGeo.setDrawRange(0, fireCount);
      this.explosionFireSystem.visible = true;
    } else {
      this.explosionFireGeo.setDrawRange(0, 0);
      this.explosionFireSystem.visible = false;
    }
  }

  public dispose() {
    this.tracerGeo.dispose();
    this.tracerMatYellow.dispose();
    this.missileBodyGeo.dispose();
    this.missileRadomeGeo.dispose();
    this.missileRadomeMat.dispose();
    this.missileFinGeo.dispose();
    this.missileMat.dispose();
    this.missileMotorGeo.dispose();
    this.missileExhaustMat.dispose();
    this.volumetricMissileTrails.dispose();
    this.flareGlowTexture?.dispose();
    this.flareSmokeTexture?.dispose();
    this.flareGlowMat.dispose();
    this.flareSmokeMat.dispose();
    this.flareTrailMat.dispose();
    for (const item of this.shockwaveMeshes.values()) {
      item.shellMat.dispose();
      item.diskMat1.dispose();
      item.diskMat2.dispose();
      item.flashMat.dispose();
    }
    this.shockwaveMeshes.clear();
    this.sharedShockShellGeo.dispose();
    this.sharedShockDiskGeo.dispose();
    if (this.explosionFireTexture !== this.fallbackTexture) {
      this.explosionFireTexture.dispose();
    }
    if (this.explosionSmokeTexture !== this.fallbackTexture) {
      this.explosionSmokeTexture.dispose();
    }
    this.fallbackTexture?.dispose();
    this.explosionSmokeGeo.dispose();
    this.explosionSmokeMat.dispose();
    this.explosionFireGeo.dispose();
    this.explosionFireMat.dispose();
  }
}
