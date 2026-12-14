import * as THREE from 'three';
import { CloudMode, SkyTheme } from '../../simulation/types';
import {
  GROUND_BASE_Y,
  OCEAN_SURFACE_OFFSET,
  calculateTerrainBedHeight,
} from '../../simulation/constants';
import { createVolumetricCloudNoise3D } from './VolumetricCloudNoise';
import {
  EnvironmentConfig,
  EnvironmentRuntimeStats,
  cloneEnvironmentConfig,
  getDefaultEnvironmentConfig,
} from './environmentConfig';
import { SdfForest } from './SdfForest';

/**
 * High-fidelity Flight Simulator Environment:
 * - Sky Dome with physically inspired Sun Disc, Corona & Mie Scattering
 * - Switchable Cloud Engine:
 *     1) 'volumetric': Real-time 3D Volumetric Raymarched Clouds (Data3DTexture + GLSL3 + 3D LogDepth)
 *     2) 'canopy': Raised High Cloud Stratum + Curved Spherical Horizon Cloud Belt (open center zenith)
 * - Huge Regular Hexagonal Adaptive Equilateral Terrain (2:1 Red-Green 1->4 & 1->2 refinement)
 * - Animated GLSL Coastal Ocean with waves, Fresnel sky reflection, sun specular path & shoreline shallows
 * - Single-draw-call 3D Raymarched SDF Conifer Forest
 * - Flat coastal airbase complex with clean runways
 */
export class EnvironmentManager {
  public group: THREE.Group = new THREE.Group();
  public skyMesh: THREE.Mesh;
  public cloudStratumMesh: THREE.Mesh;
  public cloudMaterial: THREE.ShaderMaterial;
  public cloudBeltMesh: THREE.Mesh;
  public cloudBeltMaterial: THREE.ShaderMaterial;
  public cloudVolMesh: THREE.Mesh;
  public cloudVolMaterial: THREE.ShaderMaterial;
  public terrainGroup: THREE.Group;
  public terrainMesh: THREE.Mesh;
  public terrainGeo: THREE.BufferGeometry;
  public oceanMesh: THREE.Mesh;
  public oceanMaterial: THREE.ShaderMaterial;
  public sdfForest: SdfForest;
  public sunLight: THREE.DirectionalLight;
  public hemiLight: THREE.HemisphereLight;
  public rimLight: THREE.DirectionalLight;

  private currentTheme: SkyTheme = 'sunset';
  private cloudMode: CloudMode = 'volumetric';
  private currentConfig: EnvironmentConfig = getDefaultEnvironmentConfig('sunset');
  private cloudNoise3D: THREE.Data3DTexture;
  private terrainMat: THREE.MeshStandardMaterial;
  private runwayMaterial: THREE.MeshBasicMaterial;
  private apronTexture: THREE.CanvasTexture | null = null;
  private apronMaterial: THREE.MeshStandardMaterial;
  private apronCurbMaterial: THREE.MeshStandardMaterial;
  private apronMarkingMaterial: THREE.MeshBasicMaterial;
  private currentFogColor: THREE.Color = new THREE.Color(0xd26c3d);
  private themeFogDarkColor: THREE.Color = new THREE.Color(0x5c3640);
  private themeHorizonColor: THREE.Color = new THREE.Color(0xef7a3c);
  private currentSunDir: THREE.Vector3 = new THREE.Vector3(220, 34.5, 180).normalize();
  private windSpeedScale: number = 1.0;

  // Terrain height, slope & distance cache for dynamic theme coloring
  private vertexHeights: number[] = [];
  private vertexDistances: number[] = [];
  private vertexSlopeY: number[] = [];
  private vertexCount: number = 0;
  private terrainTriangles: number = 0;

  // Active hexagonal terrain parameters (modifiable live via config panel)
  private activeHexRadiusCells: number = this.currentConfig.terrain.hexRadiusCells;
  private activeBaseTriSide: number = this.currentConfig.terrain.baseTriSide;
  private activeMaxSubdivisionLevel: number = this.currentConfig.terrain.maxSubdivisionLevel;
  private activeWorldRadius: number =
    this.currentConfig.terrain.hexRadiusCells * this.currentConfig.terrain.baseTriSide;

  constructor(scene: THREE.Scene) {
    // 1. Vast Sky Dome with Sun Disc, Atmospheric Mie Scattering & Horizon Fog Match (Radius 3600, BackSide)
    const skyGeo = new THREE.SphereGeometry(3600, 36, 24);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(0x182444) },
        bottomColor: { value: new THREE.Color(0xef8844) },
        horizonColor: { value: new THREE.Color(0xffaa66) },
        uFogColor: { value: new THREE.Color(0xd26c3d) },
        uFogDensity: { value: 0.00024 },
        uSunDirection: { value: new THREE.Vector3(220, 34.5, 180).normalize() },
        uSunColor: { value: new THREE.Color(0xffe6b8) },
        uSunHaloColor: { value: new THREE.Color(0xff7d32) },
        uSunDiscEdge: { value: 0.9991 },
        offset: { value: 20.0 },
        exponent: { value: 0.5 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform vec3 horizonColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uSunHaloColor;
        uniform float uSunDiscEdge;
        uniform float offset;
        uniform float exponent;
        varying vec3 vWorldPosition;

        void main() {
          // Ray from camera to infinity so the sun aligns exactly with ocean & cloud lighting
          vec3 rayDir = normalize(vWorldPosition - cameraPosition);
          float h = rayDir.y;

          vec3 sky;
          if (h >= 0.0) {
            sky = mix(horizonColor, topColor, pow(h, exponent));
          } else {
            sky = mix(horizonColor, bottomColor, pow(clamp(-h * 1.5, 0.0, 1.0), exponent));
          }

          // Physically inspired solar disc + inner corona + Mie atmospheric horizon glow
          vec3 sunDir = normalize(uSunDirection);
          float sunDot = max(dot(rayDir, sunDir), 0.0);
          float aboveHorizon = smoothstep(-0.04, 0.025, h);

          float broadHaze = pow(sunDot, 4.0) * exp(-abs(h) * 4.5) * 0.36;
          float mieHalo = pow(sunDot, 16.0) * 0.48;
          float innerCorona = pow(sunDot, 180.0) * 1.15;
          float sunDisc = smoothstep(uSunDiscEdge, min(0.99992, uSunDiscEdge + 0.00048), sunDot);

          sky += uSunHaloColor * (broadHaze + mieHalo) * aboveHorizon;

          // Blend sky horizon seam seamlessly into active atmospheric fog color so terrain & ocean melt into sky
          float horizFogBand = exp(-abs(h) * 14.0) * clamp(uFogDensity * 1800.0, 0.0, 0.92);
          sky = mix(sky, uFogColor, horizFogBand);

          // Keep solar disc & bright inner corona shining cleanly through horizon haze
          sky += uSunColor * (innerCorona + sunDisc * 2.6) * aboveHorizon;

          gl_FragColor = vec4(sky, 1.0);
          #include <logdepthbuf_fragment>
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.group.add(this.skyMesh);

    // 2A. Raised High Cloud Canopy (Dual-Canopy Plan B — well above orbit camera & dogfight zone)
    const cloudGeo = new THREE.PlaneGeometry(6800, 6800, 80, 80);
    cloudGeo.rotateX(-Math.PI / 2);

    const posAttr = cloudGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const r2 = x * x + z * z;
      // Raised high to Y = +215 so jets and orbit camera stay beneath it, arching gently outward
      const y = 215.0 - r2 * 0.000009;
      posAttr.setY(i, y);
    }
    cloudGeo.computeVertexNormals();

    this.cloudMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0.0 },
        uSunDirection: { value: new THREE.Vector3(1.0, 0.5, 1.0).normalize() },
        uSunColor: { value: new THREE.Color(0xffd5bb) },
        uAmbientColor: { value: new THREE.Color(0x382836) },
        uCoverage: { value: 0.44 },
        uOpacity: { value: 0.85 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPos.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform float uTime;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uAmbientColor;
        uniform float uCoverage;
        uniform float uOpacity;
        varying vec3 vWorldPosition;

        // Hash function for procedural grid noise
        vec2 hash2(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
        }

        // Gradient noise
        float gnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(dot(hash2(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
                dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
            mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
                dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);
        }

        // Cellular Worley noise for organic cumulus billows
        float worley(vec2 p) {
          vec2 n = floor(p);
          vec2 f = fract(p);
          float dis = 1.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = hash2(n + g) * 0.5 + 0.5;
              vec2 delta = g + o - f;
              dis = min(dis, length(delta));
            }
          }
          return 1.0 - dis;
        }

        // Multi-frequency fractal with curl domain warping
        float cloudDensity(vec2 pos, float t) {
          vec2 wind = vec2(t * 0.012, t * 0.007);
          vec2 uv = pos * 0.0016 + wind;

          // Domain warping simulates fluid atmospheric turbulence
          vec2 warp = vec2(
            gnoise(uv * 1.8 + vec2(1.7, 9.2)),
            gnoise(uv * 1.8 + vec2(8.3, 2.8))
          ) * 0.32;

          vec2 wuv = uv + warp;

          // Cumulus puffy billows
          float w1 = worley(wuv * 2.2);
          float w2 = worley(wuv * 4.4) * 0.5;
          float w3 = worley(wuv * 8.8) * 0.25;
          float base = (w1 + w2 + w3) / 1.75;

          // High-frequency wisps
          float wisps = gnoise(wuv * 7.0) * 0.22 + gnoise(wuv * 14.0) * 0.1;

          return clamp(base + wisps, 0.0, 1.0);
        }

        void main() {
          float dist = length(vWorldPosition.xz);

          // Radial horizon fade: prevents hard edges at expanded hexagonal world perimeter
          float horizonFade = smoothstep(3100.0, 1750.0, dist);
          if (horizonFade <= 0.001) discard;

          float density = cloudDensity(vWorldPosition.xz, uTime);

          // Soft alpha thresholding
          float coverage = uCoverage;
          float alpha = smoothstep(coverage, coverage + 0.26, density);
          alpha *= horizonFade;

          if (alpha <= 0.005) discard;

          // Sunward light scattering & silver lining
          vec2 sunStep = normalize(uSunDirection.xz) * 16.0;
          float densityTowardSun = cloudDensity(vWorldPosition.xz + sunStep, uTime);
          float sunExposure = clamp((density - densityTowardSun) * 2.2 + 0.5, 0.0, 1.0);

          // Forward scattering glow toward sun
          vec3 viewDir = normalize(cameraPosition - vWorldPosition);
          float forwardScatter = pow(max(0.0, dot(viewDir, -uSunDirection)), 4.0) * 0.5;

          vec3 col = mix(uAmbientColor, uSunColor, clamp(sunExposure + forwardScatter, 0.0, 1.0));

          gl_FragColor = vec4(col, alpha * uOpacity);
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: false, // Zero z-fighting: cloud stratum writes no depth
      side: THREE.DoubleSide,
    });

    this.cloudStratumMesh = new THREE.Mesh(cloudGeo, this.cloudMaterial);
    this.group.add(this.cloudStratumMesh);

    // 2B. Curved Spherical Horizon Cloud Belt (Plan B companion: open center zenith + distant 360° cloud belt)
    const beltGeo = new THREE.RingGeometry(550, 3350, 72, 24);
    beltGeo.rotateX(-Math.PI / 2);

    this.cloudBeltMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0.0 },
        uSunDirection: { value: new THREE.Vector3(220, 34.5, 180).normalize() },
        uSunColor: { value: new THREE.Color(0xffd5bb) },
        uAmbientColor: { value: new THREE.Color(0x382836) },
        uHorizonColor: { value: new THREE.Color(0xef7a3c) },
        uCoverage: { value: 0.42 },
        uOpacity: { value: 0.84 },
        uBeltInnerHeight: { value: 190.0 },
        uBeltDrop: { value: 245.0 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform float uBeltInnerHeight;
        uniform float uBeltDrop;
        varying vec3 vWorldPosition;
        void main() {
          vec3 pos = position;
          float r = length(pos.xz);
          float t = clamp((r - 550.0) / (3350.0 - 550.0), 0.0, 1.0);
          // Smooth live-tunable spherical arch from inner rim down toward far horizon
          pos.y = uBeltInnerHeight - uBeltDrop * pow(t, 1.65);
          vec4 worldPos = modelMatrix * vec4(pos, 1.0);
          vWorldPosition = worldPos.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform float uTime;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uAmbientColor;
        uniform vec3 uHorizonColor;
        uniform float uCoverage;
        uniform float uOpacity;
        varying vec3 vWorldPosition;

        vec2 hash2(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
        }

        float gnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(dot(hash2(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
                dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
            mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
                dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);
        }

        float worley(vec2 p) {
          vec2 n = floor(p);
          vec2 f = fract(p);
          float dis = 1.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = hash2(n + g) * 0.5 + 0.5;
              dis = min(dis, length(g + o - f));
            }
          }
          return 1.0 - dis;
        }

        float beltDensity(vec2 xz, float t) {
          vec2 wind = vec2(t * 0.0085, t * 0.005);
          vec2 uv = xz * 0.00125 + wind;
          vec2 warp = vec2(
            gnoise(uv * 1.6 + vec2(3.1, 7.4)),
            gnoise(uv * 1.6 + vec2(6.9, 1.8))
          ) * 0.28;
          vec2 wuv = uv + warp;
          float w1 = worley(wuv * 2.0);
          float w2 = worley(wuv * 4.2) * 0.45;
          float wisps = gnoise(wuv * 6.5) * 0.2;
          return clamp((w1 + w2) / 1.45 + wisps, 0.0, 1.0);
        }

        void main() {
          float dist = length(vWorldPosition.xz);
          // Open zenith hole in the center (reveals the high canopy above) + smooth outer horizon fade
          float innerFade = smoothstep(580.0, 1320.0, dist);
          float outerFade = smoothstep(3340.0, 2350.0, dist);
          float beltMask = innerFade * outerFade;
          if (beltMask <= 0.002) discard;

          float density = beltDensity(vWorldPosition.xz, uTime);
          float alpha = smoothstep(uCoverage - 0.04, uCoverage + 0.24, density) * beltMask;
          if (alpha <= 0.005) discard;

          vec2 sunStep = normalize(uSunDirection.xz) * 20.0;
          float dSun = beltDensity(vWorldPosition.xz + sunStep, uTime);
          float sunExp = clamp((density - dSun) * 2.1 + 0.52, 0.0, 1.0);

          vec3 viewDir = normalize(vWorldPosition - cameraPosition);
          float forwardScatter = pow(max(0.0, dot(viewDir, normalize(uSunDirection))), 5.0) * 0.55;

          vec3 col = mix(uAmbientColor, uSunColor, clamp(sunExp + forwardScatter, 0.0, 1.0));
          // Atmospheric aerial perspective melts the distant cloud belt into the horizon glow
          float aerial = smoothstep(1400.0, 3150.0, dist) * 0.52;
          col = mix(col, uHorizonColor, aerial);

          gl_FragColor = vec4(col, alpha * uOpacity);
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.cloudBeltMesh = new THREE.Mesh(beltGeo, this.cloudBeltMaterial);
    this.group.add(this.cloudBeltMesh);

    // 2C. Real-Time 3D Volumetric Raymarched Clouds (Data3DTexture + GLSL3 + True 3D LogDepth)
    this.cloudNoise3D = createVolumetricCloudNoise3D(48);
    const volGeo = new THREE.SphereGeometry(3500, 32, 20);
    this.cloudVolMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        uNoise3D: { value: this.cloudNoise3D },
        uTime: { value: 0.0 },
        uSunDirection: { value: new THREE.Vector3(220, 34.5, 180).normalize() },
        uSunColor: { value: new THREE.Color(0xffe6c8) },
        uAmbientColor: { value: new THREE.Color(0x26202c) },
        uHorizonColor: { value: new THREE.Color(0xef7a3c) },
        uCoverage: { value: 0.47 },
        uFogDensity: { value: 0.00044 },
        uWhitePoint: { value: 0.96 },
        uGrayPoint: { value: 0.04 },
        uContrast: { value: 0.65 },
        uDensityScale: { value: 4.8 },
        uShadowStrength: { value: 0.044 },
        uCloudBaseAlt: { value: 214.0 },
        uCloudTopAlt: { value: 306.0 },
        uCurvature: { value: 0.06 },
        uFogBlend: { value: 0.66 },
        uMaxRayDist: { value: 4200.0 },
      },
      vertexShader: `
        out vec3 vWorldPosition;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        precision highp sampler3D;

        uniform sampler3D uNoise3D;
        uniform float uTime;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uAmbientColor;
        uniform vec3 uHorizonColor;
        uniform float uCoverage;
        uniform float uFogDensity;
        uniform float uWhitePoint;
        uniform float uGrayPoint;
        uniform float uContrast;
        uniform float uDensityScale;
        uniform float uShadowStrength;
        uniform float uCloudBaseAlt;
        uniform float uCloudTopAlt;
        uniform float uCurvature;
        uniform float uFogBlend;
        uniform float uMaxRayDist;
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          uniform float logDepthBufFC;
        #endif

        in vec3 vWorldPosition;
        out vec4 fragColor;

        // Cancellation-free sphere intersection for Earth centered at (0, -rEarth, 0) with radius (rEarth + alt)
        vec2 intersectEarthShell(vec3 ro, vec3 rd, float rEarth, float alt) {
          float b = ro.x * rd.x + (ro.y + rEarth) * rd.y + ro.z * rd.z;
          float c = dot(ro, ro) - alt * alt + 2.0 * rEarth * (ro.y - alt);
          float h = b * b - c;
          if (h < 0.0) return vec2(-1.0);
          h = sqrt(h);
          return vec2(-b - h, -b + h);
        }

        // Cancellation-free altitude above Earth surface (flat plane when uCurvature < 0.005)
        float getCloudAltitude(vec3 p, float rEarth) {
          if (uCurvature < 0.005) return p.y;
          vec3 d = vec3(p.x, p.y + rEarth, p.z);
          float num = dot(p, p) + 2.0 * rEarth * p.y;
          return num / (length(d) + rEarth);
        }

        float hgPhase(float cosTheta, float g) {
          float g2 = g * g;
          float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
          return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
        }

        float sampleCloudDensity(vec3 p, float heightFrac) {
          // Flat cumulus base + rounded towering anvil tops (vertical SDF profile)
          float heightProfile = smoothstep(0.0, 0.14, heightFrac) * smoothstep(1.0, 0.36, heightFrac);
          if (heightProfile <= 0.001) return 0.0;

          vec3 wind = vec3(uTime * 5.2, 0.0, uTime * 3.1);

          // Low-frequency macro weather map for distinct cloud banks & clear sky corridors
          float weather = texture(uNoise3D, vec3((p.xz + wind.xz * 0.45) * 0.00027, 0.27)).r;

          // Primary 3D Perlin-Worley cumulus structure via single hardware trilinear fetch
          vec3 uvw = (p + wind) * vec3(0.00095, 0.0034, 0.00095);
          vec4 n = texture(uNoise3D, uvw);

          // Erode outer cloud lobes with high-frequency 3D Worley puffs
          float baseShape = mix(n.a, n.g, 0.32) * (0.55 + 0.72 * weather);
          float threshold = mix(uCoverage + 0.08, uCoverage - 0.12, heightProfile);
          float d = baseShape - threshold;
          if (d <= 0.0) return 0.0;

          // Fine cauliflower detail erosion at cloud silhouettes
          float detail = texture(uNoise3D, (p + wind * 1.35) * vec3(0.0026, 0.0065, 0.0026)).b;
          d -= (1.0 - detail) * 0.24 * (1.0 - smoothstep(0.0, 0.36, d));

          return clamp(d * heightProfile * uDensityScale, 0.0, 1.0);
        }

        void main() {
          vec3 ro = cameraPosition;
          vec3 rd = normalize(vWorldPosition - ro);

          float hBot = uCloudBaseAlt;
          float hTop = max(uCloudTopAlt, hBot + 20.0);
          float rEarth = 20000.0 / max(uCurvature, 0.005);

          float tStart = 0.0;
          float tEnd = 0.0;

          if (uCurvature < 0.005) {
            // Perfectly flat horizontal cloud deck (zero downward droop — never touches the ocean)
            if (abs(rd.y) < 0.0002) {
              if (ro.y < hBot || ro.y > hTop) discard;
              tStart = 0.0;
              tEnd = uMaxRayDist;
            } else {
              float tA = (hBot - ro.y) / rd.y;
              float tB = (hTop - ro.y) / rd.y;
              float tNear = min(tA, tB);
              float tFar = max(tA, tB);
              if (tFar <= 0.0) discard;
              tStart = max(0.0, tNear);
              tEnd = tFar;
            }
          } else {
            // Spherical planetary shell (uCurvature 0.06 -> R_EARTH ~ 333km, only ~17m drop at 3.36km)
            float camAlt = getCloudAltitude(ro, rEarth);
            vec2 hitBot = intersectEarthShell(ro, rd, rEarth, hBot);
            vec2 hitTop = intersectEarthShell(ro, rd, rEarth, hTop);

            if (camAlt < hBot) {
              if (hitBot.y <= 0.0 || hitTop.y <= 0.0) discard;
              tStart = max(0.0, hitBot.y);
              tEnd = hitTop.y;
            } else if (camAlt > hTop) {
              if (hitTop.y <= 0.0) discard;
              tStart = max(0.0, hitTop.x);
              tEnd = (hitBot.x > 0.0) ? hitBot.x : hitTop.y;
            } else {
              tStart = 0.0;
              tEnd = (hitBot.x > 0.0) ? min(hitBot.x, hitTop.y) : hitTop.y;
            }
          }

          tEnd = min(tEnd, uMaxRayDist);
          float marchLen = tEnd - tStart;
          if (marchLen <= 1.0) discard;

          // Interleaved Gradient Noise jitter removes raymarching slice banding cleanly
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

          const int MAX_STEPS = 24;
          float baseStep = marchLen / float(MAX_STEPS);
          float t = tStart + baseStep * ign;

          vec3 sunDir = normalize(uSunDirection);
          float cosTheta = dot(rd, sunDir);
          // Dual-lobe Henyey-Greenstein phase: bright forward silver-lining + gentle back-scatter
          float phase = mix(hgPhase(cosTheta, -0.25), hgPhase(cosTheta, 0.68), 0.65);
          float sunPhaseBoost = 0.55 + clamp(phase * 1.85, 0.0, 2.2);

          vec3 lightAccum = vec3(0.0);
          float transmittance = 1.0;
          float weightedT = 0.0;
          float weightSum = 0.0;
          float invLayerH = 1.0 / max(1.0, hTop - hBot);

          for (int i = 0; i < MAX_STEPS; i++) {
            if (t >= tEnd || transmittance < 0.03) break;

            vec3 p = ro + rd * t;
            float alt = getCloudAltitude(p, rEarth);
            float hFrac = clamp((alt - hBot) * invLayerH, 0.0, 1.0);

            float density = sampleCloudDensity(p, hFrac);

            if (density > 0.004) {
              // Fast 2-tap sun shadow march toward sun for volumetric self-shadowing
              vec3 pSun1 = p + sunDir * 26.0;
              float h1 = clamp((getCloudAltitude(pSun1, rEarth) - hBot) * invLayerH, 0.0, 1.0);
              float dSun1 = sampleCloudDensity(pSun1, h1);

              vec3 pSun2 = p + sunDir * 78.0;
              float h2 = clamp((getCloudAltitude(pSun2, rEarth) - hBot) * invLayerH, 0.0, 1.0);
              float dSun2 = sampleCloudDensity(pSun2, h2);

              float opticalSun = (dSun1 * 28.0 + dSun2 * 64.0) * uShadowStrength;
              // Deeper Beer-Lambert self-shadowing with rich dark-gray multiple-scattering floor
              float beer = max(exp(-opticalSun), exp(-opticalSun * 0.28) * 0.18);
              float powder = mix(0.65, 1.0, 1.0 - exp(-density * baseStep * 0.09));
              // Vertical exposure contrast: bright sunlit crowns vs deeply shaded cloud bases
              float topBias = mix(0.36, 1.28, smoothstep(0.08, 0.82, hFrac));
              float sunEnergy = beer * powder * sunPhaseBoost * topBias;

              // Deep dark-gray undersides transitioning to bright white sunlit cumulus tops
              vec3 bellyCol = uAmbientColor * 0.34;
              vec3 crownAmbient = mix(uAmbientColor * 0.78, uSunColor * 0.52, pow(hFrac, 1.6));
              vec3 ambientTerm = mix(bellyCol, crownAmbient, smoothstep(0.05, 0.85, hFrac));
              vec3 sampleCol = ambientTerm + uSunColor * sunEnergy * 1.48;

              float stepExtinction = exp(-density * baseStep * 0.030);
              float stepAlpha = 1.0 - stepExtinction;

              lightAccum += transmittance * sampleCol * stepAlpha;
              weightedT += t * transmittance * stepAlpha;
              weightSum += transmittance * stepAlpha;
              transmittance *= stepExtinction;

              t += baseStep;
            } else {
              // SDF-style empty-space acceleration through clear sky
              t += baseStep * 1.45;
            }
          }

          float alpha = 1.0 - transmittance;
          if (alpha <= 0.008) discard;

          float avgT = weightedT / max(0.0001, weightSum);

          // Aerial perspective + smooth world-perimeter fade
          float horizonFade = smoothstep(uMaxRayDist, uMaxRayDist * 0.58, avgT);
          alpha *= horizonFade;
          if (alpha <= 0.006) discard;

          vec3 finalCol = lightAccum / max(0.001, 1.0 - transmittance);

          // Live tunable White Point & Gray Point contrast grading
          float lum = dot(finalCol, vec3(0.2126, 0.7152, 0.0722));
          float grayP = min(uGrayPoint, uWhitePoint - 0.04);
          float whiteP = max(uWhitePoint, grayP + 0.04);
          float contrastedLum = smoothstep(grayP, whiteP, clamp(lum, 0.0, 1.6)) * 1.22;
          float targetLum = mix(lum, contrastedLum, uContrast);
          finalCol *= targetLum / max(lum, 0.0001);
          finalCol = clamp(finalCol, 0.0, 1.42);

          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * avgT * avgT * 0.65);
          finalCol = mix(finalCol, uHorizonColor, clamp(fogFactor * uFogBlend, 0.0, 0.85));

          fragColor = vec4(finalCol, alpha * 0.96);

          #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
            float viewZ = -(viewMatrix * vec4(ro + rd * avgT, 1.0)).z;
            gl_FragDepth = log2(max(1.0, 1.0 + viewZ)) * logDepthBufFC * 0.5;
          #endif
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });

    this.cloudVolMesh = new THREE.Mesh(volGeo, this.cloudVolMaterial);
    this.group.add(this.cloudVolMesh);

    // Apply initial cloud renderer visibility
    this.setCloudMode(this.cloudMode);

    // 3. Regular Hexagonal Adaptive Equilateral Terrain + Coastal Ocean + 3D SDF Forest
    this.terrainGroup = new THREE.Group();

    const { geometry, mesh, material } = this.buildEquilateralTriangularTerrain(
      this.activeHexRadiusCells,
      this.activeBaseTriSide,
      this.activeMaxSubdivisionLevel
    );
    this.terrainGeo = geometry;
    this.terrainMesh = mesh;
    this.terrainMat = material;
    this.terrainGroup.add(this.terrainMesh);

    const { oceanMesh, oceanMaterial } = this.buildHexagonalOcean(
      this.activeHexRadiusCells,
      this.activeBaseTriSide
    );
    this.oceanMesh = oceanMesh;
    this.oceanMaterial = oceanMaterial;
    this.terrainGroup.add(this.oceanMesh);

    this.sdfForest = new SdfForest();
    this.sdfForest.rebuildForWorldRadius(this.activeWorldRadius, this.currentConfig.forest);
    this.terrainGroup.add(this.sdfForest.mesh);

    // 4. Airbase Takeoff/Landing Complex & Concrete Perimeter Apron (Sits on the flat plateau at Y = -95)
    // Procedural light-gray concrete slab texture with subtle expansion joints & aggregate grain
    if (typeof document !== 'undefined') {
      const cSize = 256;
      const canvas = document.createElement('canvas');
      canvas.width = cSize;
      canvas.height = cSize;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#aeb4bc';
        ctx.fillRect(0, 0, cSize, cSize);

        // Subtle deterministic concrete aggregate & weather variation across 4x4 slab panels
        const tiles = 4;
        const step = cSize / tiles;
        for (let ty = 0; ty < tiles; ty++) {
          for (let tx = 0; tx < tiles; tx++) {
            const hash = Math.sin(tx * 12.9898 + ty * 78.233) * 43758.5453;
            const frac = hash - Math.floor(hash);
            const shade = Math.round(166 + (frac - 0.5) * 16);
            ctx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 7})`;
            ctx.fillRect(tx * step + 1, ty * step + 1, step - 2, step - 2);
          }
        }

        // Fine expansion joint seams between poured concrete slabs
        ctx.strokeStyle = 'rgba(72, 78, 86, 0.42)';
        ctx.lineWidth = 2;
        for (let i = 0; i <= tiles; i++) {
          const p = i * step;
          ctx.beginPath();
          ctx.moveTo(p, 0);
          ctx.lineTo(p, cSize);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, p);
          ctx.lineTo(cSize, p);
          ctx.stroke();
        }

        this.apronTexture = new THREE.CanvasTexture(canvas);
        this.apronTexture.wrapS = THREE.RepeatWrapping;
        this.apronTexture.wrapT = THREE.RepeatWrapping;
        this.apronTexture.colorSpace = THREE.SRGBColorSpace;
        this.apronTexture.repeat.set(0.032, 0.032);
        this.apronTexture.needsUpdate = true;
      }
    }

    this.apronMaterial = new THREE.MeshStandardMaterial({
      color: 0xc2c7ce,
      map: this.apronTexture,
      roughness: 0.92,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -3.0,
    });

    this.apronCurbMaterial = new THREE.MeshStandardMaterial({
      color: 0x7e858f,
      roughness: 0.95,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1.0,
      polygonOffsetUnits: -2.0,
    });

    this.apronMarkingMaterial = new THREE.MeshBasicMaterial({
      color: 0xd9a83e,
      polygonOffset: true,
      polygonOffsetFactor: -2.5,
      polygonOffsetUnits: -5.0,
    });

    // Main Concrete Perimeter & Construction Apron Shape (stays strictly inside flatRadius = 152)
    // Shape2D (x, y) rotated -PI/2 around X maps to world (x, Y, -y)
    const buildApronShape = (expand: number): THREE.Shape => {
      const s = new THREE.Shape();
      // Start at north-west corner of primary runway collar (world Z = -146 => shape y = +146)
      s.moveTo(-17 - expand, 146 + expand);
      s.lineTo(17 + expand, 146 + expand);
      // Down east side of runway collar to east construction/taxiway apron
      s.lineTo(17 + expand, 78 + expand);
      s.lineTo(66 + expand, 78 + expand);
      s.lineTo(86 + expand, 58 + expand);
      s.lineTo(86 + expand, -68 - expand);
      s.lineTo(64 + expand, -90 - expand);
      s.lineTo(17 + expand, -90 - expand);
      // South end of primary runway collar (world Z = +146 => shape y = -146)
      s.lineTo(17 + expand, -146 - expand);
      s.lineTo(-17 - expand, -146 - expand);
      // Up west side into wide west construction & hangar floor pad
      s.lineTo(-17 - expand, -98 - expand);
      s.lineTo(-68 - expand, -98 - expand);
      s.lineTo(-92 - expand, -74 - expand);
      s.lineTo(-92 - expand, 74 + expand);
      s.lineTo(-68 - expand, 98 + expand);
      s.lineTo(-17 - expand, 98 + expand);
      s.closePath();
      return s;
    };

    // Subtle darker outer curb framing around the light-gray concrete pad
    const apronCurbGeo = new THREE.ShapeGeometry(buildApronShape(2.4));
    apronCurbGeo.rotateX(-Math.PI / 2);
    const apronCurbMesh = new THREE.Mesh(apronCurbGeo, this.apronCurbMaterial);
    apronCurbMesh.position.set(0, -94.87, 0);
    this.terrainGroup.add(apronCurbMesh);

    // Light-gray poured concrete perimeter & construction floor extending out from the runway
    const apronGeo = new THREE.ShapeGeometry(buildApronShape(0));
    apronGeo.rotateX(-Math.PI / 2);
    const apronMesh = new THREE.Mesh(apronGeo, this.apronMaterial);
    apronMesh.position.set(0, -94.82, 0);
    this.terrainGroup.add(apronMesh);

    // Matching light-gray concrete shoulder collar under the secondary crosswind runway
    const crossCollarGeo = new THREE.PlaneGeometry(24, 208);
    crossCollarGeo.rotateX(-Math.PI / 2);
    // Scale UVs into world-space meters so concrete tile size matches main apron seamlessly
    const crossUv = crossCollarGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < crossUv.count; i++) {
      crossUv.setXY(i, crossUv.getX(i) * 24, crossUv.getY(i) * 208);
    }
    const crossCollarMesh = new THREE.Mesh(crossCollarGeo, this.apronMaterial);
    crossCollarMesh.position.set(45, -94.8, 25);
    crossCollarMesh.rotation.y = 0.45;
    this.terrainGroup.add(crossCollarMesh);

    // Subtle yellow apron safety hold-short lines along the west & east construction floor edges
    const westApronLineGeo = new THREE.PlaneGeometry(0.85, 192);
    westApronLineGeo.rotateX(-Math.PI / 2);
    const westApronLine = new THREE.Mesh(westApronLineGeo, this.apronMarkingMaterial);
    westApronLine.position.set(-19.5, -94.75, 0);
    this.terrainGroup.add(westApronLine);

    const eastApronLineGeo = new THREE.PlaneGeometry(0.85, 162);
    eastApronLineGeo.rotateX(-Math.PI / 2);
    const eastApronLine = new THREE.Mesh(eastApronLineGeo, this.apronMarkingMaterial);
    eastApronLine.position.set(19.5, -94.75, 6);
    this.terrainGroup.add(eastApronLine);

    this.runwayMaterial = new THREE.MeshBasicMaterial({
      color: 0x222226,
      polygonOffset: true,
      polygonOffsetFactor: -3.0,
      polygonOffsetUnits: -6.0,
    });

    // Primary Runway (Heading 360 / 180)
    const runway1Geo = new THREE.PlaneGeometry(20, 280);
    runway1Geo.rotateX(-Math.PI / 2);
    const runway1 = new THREE.Mesh(runway1Geo, this.runwayMaterial);
    runway1.position.set(0, -94.6, 0);
    this.terrainGroup.add(runway1);

    // Secondary Crosswind Runway
    const runway2Geo = new THREE.PlaneGeometry(16, 200);
    runway2Geo.rotateX(-Math.PI / 2);
    const runway2 = new THREE.Mesh(runway2Geo, this.runwayMaterial);
    runway2.position.set(45, -94.55, 25);
    runway2.rotation.y = 0.45;
    this.terrainGroup.add(runway2);

    // Runway Centerline Striping
    const stripeMat = new THREE.MeshBasicMaterial({
      color: 0xeeeeee,
      polygonOffset: true,
      polygonOffsetFactor: -4.0,
      polygonOffsetUnits: -8.0,
    });
    for (let i = -120; i <= 120; i += 20) {
      const stripeGeo = new THREE.PlaneGeometry(1.4, 10);
      stripeGeo.rotateX(-Math.PI / 2);
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.set(0, -94.4, i);
      this.terrainGroup.add(stripe);
    }

    // Runway Threshold Lighting
    const lightMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
    const lightGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
    for (let x = -10; x <= 10; x += 3.5) {
      const l1 = new THREE.Mesh(lightGeo, lightMat);
      l1.position.set(x, -94.0, -140);
      this.terrainGroup.add(l1);

      const l2 = new THREE.Mesh(lightGeo, lightMat);
      l2.position.set(x, -94.0, 140);
      this.terrainGroup.add(l2);
    }

    this.group.add(this.terrainGroup);

    // 5. Lighting Setup
    this.hemiLight = new THREE.HemisphereLight(0xddeeff, 0x223344, 1.2);
    this.group.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffeedd, 2.6);
    this.sunLight.position.set(160, 100, 160);
    this.group.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x7799bb, 0.8);
    this.rimLight.position.set(-160, -40, -160);
    this.group.add(this.rimLight);

    // Scale sky & cloud domes to match initial terrain footprint
    this.syncDomeScales();

    // Apply default theme and vertex colors
    this.setTheme('sunset', scene);
  }

  /**
   * Generates a vast, true Regular Hexagonal Adaptive Equilateral Terrain using
   * 2:1 balanced Red-Green refinement with NO outer edge coarsening cutoff:
   * - Exact regular hexagon footprint (6 straight sides at 120° corners, ~5,472 units across).
   * - Flat coastal airbase and deep open ocean floor remain coarse equilateral triangles.
   * - Coastlines, cliffs, islands, and mountain ranges adaptively subdivide 1->4
   *   all the way to the hexagonal perimeter (s = 72 -> 36 -> 18).
   * - Transition boundaries cleanly bisect (1->2) equilateral triangles into pairs
   *   of 30-60-90 right triangles with zero T-junctions.
   * - Smooth shared vertex normals are computed across the watertight indexed mesh.
   */
  private buildEquilateralTriangularTerrain(
    hexRadiusCells: number = this.activeHexRadiusCells,
    baseTriSide: number = this.activeBaseTriSide,
    maxSubdivisionLevel: number = this.activeMaxSubdivisionLevel
  ) {
    const MAX_LEVEL = Math.max(0, Math.min(2, Math.round(maxSubdivisionLevel)));
    const GRID_STEP = 1 << MAX_LEVEL;
    const S0 = baseTriSide;
    const R_HEX = Math.max(12, Math.round(hexRadiusCells));
    const sFine = S0 / GRID_STEP;
    const hFine = sFine * (Math.sqrt(3) / 2);
    this.activeWorldRadius = R_HEX * S0;

    // Deduplicated vertex pool keyed by packed integer skew-lattice coordinates (u, v)
    // World XZ: x = (u + v * 0.5) * sFine, z = v * hFine
    const vertexMap = new Map<number, number>();
    const vU: number[] = [];
    const vV: number[] = [];
    const vX: number[] = [];
    const vZ: number[] = [];
    const vH: number[] = [];
    const vD: number[] = [];

    const keyOf = (u: number, v: number) => (u + 32768) * 65536 + (v + 32768);

    const getOrAddVertex = (u: number, v: number): number => {
      const k = keyOf(u, v);
      const existing = vertexMap.get(k);
      if (existing !== undefined) return existing;

      const idx = vU.length;
      const x = (u + v * 0.5) * sFine;
      const z = v * hFine;
      const d = Math.sqrt(x * x + z * z);
      const h = calculateTerrainBedHeight(x, z);

      vertexMap.set(k, idx);
      vU.push(u);
      vV.push(v);
      vX.push(x);
      vZ.push(z);
      vH.push(h);
      vD.push(d);
      return idx;
    };

    interface Tri {
      a: number;
      b: number;
      c: number;
      level: number;
    }

    // 1. Seed true Regular Hexagon of Level-0 equilateral triangles:
    // A coarse lattice point (cu, cv) lies on/inside the hexagon iff |cu| <= R, |cv| <= R, |cu + cv| <= R.
    const inHex = (cu: number, cv: number) =>
      Math.abs(cu) <= R_HEX && Math.abs(cv) <= R_HEX && Math.abs(cu + cv) <= R_HEX;

    let tris: Tri[] = [];
    for (let cv = -R_HEX; cv < R_HEX; cv++) {
      for (let cu = -R_HEX; cu < R_HEX; cu++) {
        const u0 = cu * GRID_STEP;
        const u1 = (cu + 1) * GRID_STEP;
        const v0 = cv * GRID_STEP;
        const v1 = (cv + 1) * GRID_STEP;

        // Up-pointing equilateral triangle: (cu, cv), (cu, cv+1), (cu+1, cv)
        if (inHex(cu, cv) && inHex(cu, cv + 1) && inHex(cu + 1, cv)) {
          const a = getOrAddVertex(u0, v0);
          const b = getOrAddVertex(u1, v0);
          const c = getOrAddVertex(u0, v1);
          tris.push({ a, b: c, c: b, level: 0 });
        }

        // Down-pointing equilateral triangle: (cu+1, cv), (cu, cv+1), (cu+1, cv+1)
        if (inHex(cu + 1, cv) && inHex(cu, cv + 1) && inHex(cu + 1, cv + 1)) {
          const b = getOrAddVertex(u1, v0);
          const c = getOrAddVertex(u0, v1);
          const d = getOrAddVertex(u1, v1);
          tris.push({ a: b, b: c, c: d, level: 0 });
        }
      }
    }

    // Helper: Red (1->4) equilateral subdivision preserving +Y winding
    const splitRed = (t: Tri): [Tri, Tri, Tri, Tri] => {
      const mab = getOrAddVertex((vU[t.a] + vU[t.b]) >> 1, (vV[t.a] + vV[t.b]) >> 1);
      const mbc = getOrAddVertex((vU[t.b] + vU[t.c]) >> 1, (vV[t.b] + vV[t.c]) >> 1);
      const mca = getOrAddVertex((vU[t.c] + vU[t.a]) >> 1, (vV[t.c] + vV[t.a]) >> 1);
      const nextLevel = t.level + 1;
      return [
        { a: t.a, b: mab, c: mca, level: nextLevel },
        { a: mab, b: t.b, c: mbc, level: nextLevel },
        { a: mca, b: mbc, c: t.c, level: nextLevel },
        { a: mab, b: mbc, c: mca, level: nextLevel },
      ];
    };

    // Helper: Pure geometric curvature, relief & shoreline criterion (ZERO outer distance cutoff!)
    const shouldSubdivide = (t: Tri): boolean => {
      if (t.level >= MAX_LEVEL) return false;

      const ax = vX[t.a], az = vZ[t.a], ah = vH[t.a];
      const bx = vX[t.b], bz = vZ[t.b], bh = vH[t.b];
      const cx = vX[t.c], cz = vZ[t.c], ch = vH[t.c];

      const centX = (ax + bx + cx) / 3;
      const centZ = (az + bz + cz) / 3;
      const centDistSq = centX * centX + centZ * centZ;

      // Only the strictly flat airbase interior stays coarse at Level 0
      if (centDistSq < 138.0 * 138.0) return false;

      // Sample edge midpoints and centroid to measure true geometric deviation
      const hAB = calculateTerrainBedHeight((ax + bx) * 0.5, (az + bz) * 0.5);
      const hBC = calculateTerrainBedHeight((bx + cx) * 0.5, (bz + cz) * 0.5);
      const hCA = calculateTerrainBedHeight((cx + ax) * 0.5, (cz + az) * 0.5);
      const hC = calculateTerrainBedHeight(centX, centZ);

      const maxH = Math.max(ah, bh, ch, hAB, hBC, hCA, hC);
      const minH = Math.min(ah, bh, ch, hAB, hBC, hCA, hC);
      const relief = maxH - minH;

      // Deep flat ocean seabed well beneath the water surface stays coarse Level 0
      if (maxH < OCEAN_SURFACE_OFFSET - 3.0 && relief < 2.2) return false;

      const errAB = Math.abs(hAB - (ah + bh) * 0.5);
      const errBC = Math.abs(hBC - (bh + ch) * 0.5);
      const errCA = Math.abs(hCA - (ch + ah) * 0.5);
      const errC = Math.abs(hC - (ah + bh + ch) / 3);
      const maxErr = Math.max(errAB, errBC, errCA, errC);

      // Keep curved shoreline & beach shelf finely tessellated
      const crossesShoreline =
        maxH >= OCEAN_SURFACE_OFFSET - 1.5 && minH <= OCEAN_SURFACE_OFFSET + 2.5;

      if (t.level === 0) {
        return crossesShoreline || maxErr > 1.35 || relief > 9.0 || maxH > 20.0;
      }
      // Level 1 -> Level 2: sharp ridges, steep peaks, and curved shoreline contour (no distance cutoff)
      return (crossesShoreline && relief > 1.8) || maxErr > 1.75 || (relief > 16.5 && maxErr > 0.85);
    };

    // 2. Adaptive Red Refinement Passes (level 0 -> MAX_LEVEL)
    for (let pass = 0; pass < MAX_LEVEL; pass++) {
      const nextTris: Tri[] = [];
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        if (t.level === pass && shouldSubdivide(t)) {
          const [t0, t1, t2, t3] = splitRed(t);
          nextTris.push(t0, t1, t2, t3);
        } else {
          nextTris.push(t);
        }
      }
      tris = nextTris;
    }

    // 3. Enforce 2:1 Balance & Red-Green Conformity (fixed-point propagation):
    // Any triangle with >= 2 split edges OR a neighbor >1 level finer is upgraded to Red (1->4).
    const findEdgeMidpoint = (i0: number, i1: number): number | undefined => {
      const du = vU[i0] + vU[i1];
      const dv = vV[i0] + vV[i1];
      if ((du & 1) !== 0 || (dv & 1) !== 0) return undefined;
      return vertexMap.get(keyOf(du >> 1, dv >> 1));
    };

    let changed = true;
    let safety = 0;
    while (changed && safety < 20) {
      changed = false;
      safety++;
      const nextTris: Tri[] = [];

      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        if (t.level >= MAX_LEVEL) {
          nextTris.push(t);
          continue;
        }

        const mab = findEdgeMidpoint(t.a, t.b);
        const mbc = findEdgeMidpoint(t.b, t.c);
        const mca = findEdgeMidpoint(t.c, t.a);

        const splitCount =
          (mab !== undefined ? 1 : 0) +
          (mbc !== undefined ? 1 : 0) +
          (mca !== undefined ? 1 : 0);

        let hasDeepNeighbor = false;
        if (mab !== undefined) {
          if (findEdgeMidpoint(t.a, mab) !== undefined || findEdgeMidpoint(mab, t.b) !== undefined) {
            hasDeepNeighbor = true;
          }
        }
        if (!hasDeepNeighbor && mbc !== undefined) {
          if (findEdgeMidpoint(t.b, mbc) !== undefined || findEdgeMidpoint(mbc, t.c) !== undefined) {
            hasDeepNeighbor = true;
          }
        }
        if (!hasDeepNeighbor && mca !== undefined) {
          if (findEdgeMidpoint(t.c, mca) !== undefined || findEdgeMidpoint(mca, t.a) !== undefined) {
            hasDeepNeighbor = true;
          }
        }

        if (splitCount >= 2 || hasDeepNeighbor) {
          const [t0, t1, t2, t3] = splitRed(t);
          nextTris.push(t0, t1, t2, t3);
          changed = true;
        } else {
          nextTris.push(t);
        }
      }

      tris = nextTris;
    }

    // 4. Emit Final Indices with Green (1->2) Right-Triangle Transition Closure
    const indices: number[] = [];
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      const mab = t.level < MAX_LEVEL ? findEdgeMidpoint(t.a, t.b) : undefined;
      const mbc = t.level < MAX_LEVEL ? findEdgeMidpoint(t.b, t.c) : undefined;
      const mca = t.level < MAX_LEVEL ? findEdgeMidpoint(t.c, t.a) : undefined;

      if (mab !== undefined) {
        // Bisect equilateral triangle into 2 congruent 30-60-90 right triangles
        indices.push(t.a, mab, t.c);
        indices.push(mab, t.b, t.c);
      } else if (mbc !== undefined) {
        indices.push(t.a, t.b, mbc);
        indices.push(t.a, mbc, t.c);
      } else if (mca !== undefined) {
        indices.push(t.a, t.b, mca);
        indices.push(mca, t.b, t.c);
      } else {
        indices.push(t.a, t.b, t.c);
      }
    }

    // 5. Assemble Indexed BufferGeometry & Compute Smooth Shared Vertex Normals
    this.vertexCount = vU.length;
    const positions = new Float32Array(this.vertexCount * 3);
    const colors = new Float32Array(this.vertexCount * 3);
    this.vertexHeights = vH;
    this.vertexDistances = vD;

    for (let i = 0; i < this.vertexCount; i++) {
      const pIdx = i * 3;
      positions[pIdx] = vX[i];
      positions[pIdx + 1] = GROUND_BASE_Y + vH[i];
      positions[pIdx + 2] = vZ[i];
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    this.terrainTriangles = Math.floor(indices.length / 3);

    // Cache smooth vertex normal Y (cos of slope angle) for rock-face vs snow-cap coloring
    const normalAttr = geometry.attributes.normal as THREE.BufferAttribute;
    this.vertexSlopeY = new Array(this.vertexCount);
    for (let i = 0; i < this.vertexCount; i++) {
      this.vertexSlopeY[i] = normalAttr.getY(i);
    }

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: false, // Smooth interpolated vertex normals across every triangle edge
      roughness: 0.88,
      metalness: 0.06,
    });

    const mesh = new THREE.Mesh(geometry, material);

    return { geometry, mesh, material };
  }

  /**
   * Builds the animated coastal ocean plane on the exact same regular hexagonal equilateral lattice
   * footprint as the terrain, with animated GLSL waves, Fresnel sky reflection, sun specular glint,
   * shallow coastal turquoise tinting, shoreline surf foam, and horizon fog matching.
   */
  private buildHexagonalOcean(
    hexRadiusCells: number = this.activeHexRadiusCells,
    baseTriSide: number = this.activeBaseTriSide
  ) {
    const R_OCEAN = Math.max(12, Math.round(hexRadiusCells));
    const s = baseTriSide;
    const h = s * (Math.sqrt(3) / 2);
    const waterY = GROUND_BASE_Y + OCEAN_SURFACE_OFFSET;

    const inHex = (cu: number, cv: number) =>
      Math.abs(cu) <= R_OCEAN && Math.abs(cv) <= R_OCEAN && Math.abs(cu + cv) <= R_OCEAN;

    const vMap = new Map<number, number>();
    const posList: number[] = [];
    const depthList: number[] = [];
    const depthCache = new Map<number, number>();
    const keyOf = (cu: number, cv: number) => (cu + 32768) * 65536 + (cv + 32768);

    const sampleDepth = (cu: number, cv: number): number => {
      const k = keyOf(cu, cv);
      const hit = depthCache.get(k);
      if (hit !== undefined) return hit;
      const x = (cu + cv * 0.5) * s;
      const z = cv * h;
      const d = OCEAN_SURFACE_OFFSET - calculateTerrainBedHeight(x, z);
      depthCache.set(k, d);
      return d;
    };

    const getVert = (cu: number, cv: number): number => {
      const k = keyOf(cu, cv);
      const hit = vMap.get(k);
      if (hit !== undefined) return hit;

      const idx = depthList.length;
      const x = (cu + cv * 0.5) * s;
      const z = cv * h;
      const waterDepth = sampleDepth(cu, cv);

      vMap.set(k, idx);
      posList.push(x, waterY, z);
      depthList.push(waterDepth);
      return idx;
    };

    const indices: number[] = [];
    for (let cv = -R_OCEAN; cv < R_OCEAN; cv++) {
      for (let cu = -R_OCEAN; cu < R_OCEAN; cu++) {
        if (inHex(cu, cv) && inHex(cu, cv + 1) && inHex(cu + 1, cv)) {
          // Only allocate vertices & emit water triangles where at least one vertex is near or below sea level
          if (
            sampleDepth(cu, cv) > -3.0 ||
            sampleDepth(cu + 1, cv) > -3.0 ||
            sampleDepth(cu, cv + 1) > -3.0
          ) {
            const a = getVert(cu, cv);
            const b = getVert(cu + 1, cv);
            const c = getVert(cu, cv + 1);
            indices.push(a, c, b);
          }
        }
        if (inHex(cu + 1, cv) && inHex(cu, cv + 1) && inHex(cu + 1, cv + 1)) {
          if (
            sampleDepth(cu + 1, cv) > -3.0 ||
            sampleDepth(cu, cv + 1) > -3.0 ||
            sampleDepth(cu + 1, cv + 1) > -3.0
          ) {
            const b = getVert(cu + 1, cv);
            const c = getVert(cu, cv + 1);
            const d = getVert(cu + 1, cv + 1);
            indices.push(b, c, d);
          }
        }
      }
    }

    const oceanGeo = new THREE.BufferGeometry();
    oceanGeo.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3));
    oceanGeo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(depthList, 1));
    oceanGeo.setIndex(indices);
    oceanGeo.computeVertexNormals();

    const oceanMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0.0 },
        uSunDirection: { value: new THREE.Vector3(220, 34.5, 180).normalize() },
        uSunColor: { value: new THREE.Color(0xffbb77) },
        uDeepColor: { value: new THREE.Color(0x0b2239) },
        uShallowColor: { value: new THREE.Color(0x1f6b78) },
        uSkyHorizonColor: { value: new THREE.Color(0xef7a3c) },
        uFogColor: { value: new THREE.Color(0x3a222e) },
        uFogDensity: { value: 0.00042 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute float aWaterDepth;
        varying vec3 vWorldPos;
        varying float vWaterDepth;
        void main() {
          vWaterDepth = aWaterDepth;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform float uTime;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyHorizonColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying vec3 vWorldPos;
        varying float vWaterDepth;

        vec2 oceanHash2(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
        }

        // Smooth C2 gradient noise returning vec3(value, dN/dx, dN/dz) with zero grid periodicity
        vec3 oceanNoiseD(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
          vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

          vec2 ga = oceanHash2(i + vec2(0.0, 0.0));
          vec2 gb = oceanHash2(i + vec2(1.0, 0.0));
          vec2 gc = oceanHash2(i + vec2(0.0, 1.0));
          vec2 gd = oceanHash2(i + vec2(1.0, 1.0));

          float va = dot(ga, f - vec2(0.0, 0.0));
          float vb = dot(gb, f - vec2(1.0, 0.0));
          float vc = dot(gc, f - vec2(0.0, 1.0));
          float vd = dot(gd, f - vec2(1.0, 1.0));

          float k0 = va;
          float k1 = vb - va;
          float k2 = vc - va;
          float k4 = va - vb - vc + vd;

          float val = k0 + k1 * u.x + k2 * u.y + k4 * u.x * u.y;
          vec2 grad = mix(mix(ga, gb, u.x), mix(gc, gd, u.x), u.y)
                    + du * (vec2(k1, k2) + k4 * u.yx);
          return vec3(val, grad.x, grad.y);
        }

        // Non-repeating organic sea surface normal: domain-warped incommensurate swells + multi-octave FBM slopes
        vec3 computeWaveNormal(vec2 p, float t, float detailFade, out float windPatch) {
          // Broad wind-gust / sea-state variation (~250-600 units) breaks up uniform ocean sheen
          vec3 macroA = oceanNoiseD(p * 0.0031 + vec2(t * 0.018, -t * 0.011));
          vec3 macroB = oceanNoiseD(p * 0.0079 + vec2(-t * 0.024, t * 0.019) + vec2(7.3, 19.1));
          windPatch = clamp(0.62 + 0.55 * macroA.x + 0.30 * macroB.x, 0.25, 1.35);

          // Organic phase warp curves wave trains so parallel crests never form an infinite grid
          float phaseWarpA = macroA.x * 3.4 + macroB.x * 1.7;
          float phaseWarpB = macroB.x * 2.9 - macroA.x * 2.1;

          vec2 slope = vec2(0.0);

          // 5 incommensurate directional swells (irrational angles & wavelengths)
          vec2 d1 = vec2(0.848, 0.530);
          slope += d1 * (cos(dot(p, d1) * 0.031 + phaseWarpA + t * 0.92) * 0.036);

          vec2 d2 = vec2(-0.421, 0.907);
          slope += d2 * (cos(dot(p, d2) * 0.047 - phaseWarpB - t * 1.18) * 0.028);

          vec2 d3 = vec2(0.276, -0.961);
          slope += d3 * (cos(dot(p, d3) * 0.073 + phaseWarpB * 0.8 + t * 1.67) * 0.021 * detailFade);

          vec2 d4 = vec2(-0.954, -0.300);
          slope += d4 * (cos(dot(p, d4) * 0.119 - phaseWarpA * 0.7 + t * 2.34) * 0.015 * detailFade);

          vec2 d5 = vec2(0.618, -0.786);
          slope += d5 * (cos(dot(p, d5) * 0.187 + phaseWarpA * 0.5 - t * 2.91) * 0.010 * detailFade);

          // Multi-octave rotated gradient-noise ripples eliminate any periodic interference lattice
          vec2 pRot1 = mat2(0.8, -0.6, 0.6, 0.8) * p;
          vec3 n1 = oceanNoiseD(pRot1 * 0.027 + vec2(t * 0.34, t * 0.21));
          vec2 n1Slope = mat2(0.8, 0.6, -0.6, 0.8) * (n1.yz * 0.027);
          slope += n1Slope * (1.25 * windPatch);

          vec2 pRot2 = mat2(-0.52, -0.854, 0.854, -0.52) * p;
          vec3 n2 = oceanNoiseD(pRot2 * 0.068 + vec2(-t * 0.48, t * 0.39) + vec2(13.7, 5.2));
          vec2 n2Slope = mat2(-0.52, 0.854, -0.854, -0.52) * (n2.yz * 0.068);
          slope += n2Slope * (0.48 * windPatch * detailFade);

          vec2 pRot3 = mat2(0.36, -0.933, 0.933, 0.36) * p;
          vec3 n3 = oceanNoiseD(pRot3 * 0.153 + vec2(t * 0.67, -t * 0.53) + vec2(29.4, 11.8));
          vec2 n3Slope = mat2(0.36, 0.933, -0.933, 0.36) * (n3.yz * 0.153);
          slope += n3Slope * (0.19 * windPatch * detailFade);

          // Gentle broad macro swell undulation visible even far out toward the horizon
          slope += macroA.yz * (0.0031 * 4.5) + macroB.yz * (0.0079 * 2.2);

          return normalize(vec3(-slope.x, 1.0, -slope.y));
        }

        void main() {
          vec3 viewVec = cameraPosition - vWorldPos;
          float camDist = length(viewVec);
          vec3 viewDir = viewVec / max(camDist, 0.001);

          // Attenuate high-frequency wave chop in the far distance to prevent shimmer aliasing
          float detailFade = clamp(1.0 - camDist / 2200.0, 0.12, 1.0);
          float windPatch = 1.0;
          vec3 rawN = computeWaveNormal(vWorldPos.xz, uTime, detailFade, windPatch);
          float farFlatten = clamp(1.0 - camDist / 3200.0, 0.25, 1.0);
          vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), rawN, farFlatten));

          // Depth-based shallow turquoise to deep ocean gradient with subtle wind-patch tinting
          float depthT = clamp(vWaterDepth / 10.5, 0.0, 1.0);
          vec3 waterBase = mix(uShallowColor, uDeepColor, smoothstep(0.0, 1.0, depthT));
          waterBase *= mix(0.92, 1.08, clamp(windPatch - 0.25, 0.0, 1.0));

          // Physically inspired Fresnel sky reflection
          float ndotv = max(dot(N, viewDir), 0.0);
          float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);

          // Diffuse sun warmth on wave faces
          float ndotl = max(dot(N, uSunDirection), 0.0);
          vec3 litWater = waterBase * (0.55 + 0.55 * ndotl);

          // Reflected sky + horizon glow
          vec3 col = mix(litWater, uSkyHorizonColor, fresnel * 0.82);

          // Sun specular glitter path across ocean swells (varied subtly by wind gusts)
          vec3 halfVec = normalize(uSunDirection + viewDir);
          float ndoth = max(dot(N, halfVec), 0.0);
          float broadGlint = pow(ndoth, 46.0) * 0.42;
          float sharpSparkle = pow(ndoth, 300.0) * (1.1 + 0.55 * windPatch);
          col += uSunColor * (broadGlint + sharpSparkle);

          // Subtle animated shoreline foam / surf band where water meets the beach
          float waveLap = sin(vWaterDepth * 3.8 - uTime * 2.4 + vWorldPos.x * 0.04 + vWorldPos.z * 0.03) * 0.5 + 0.5;
          float shoreBand = 1.0 - smoothstep(0.0, 1.6, max(vWaterDepth, 0.0));
          float foam = shoreBand * (0.45 + 0.55 * waveLap) * step(-0.25, vWaterDepth);
          col = mix(col, mix(vec3(0.95, 0.97, 1.0), uSunColor, 0.25), foam * 0.65);

          // Match Three.js FogExp2 seamlessly into the sky horizon
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          // Soft feather transparency right at the waterline so beach meets sea smoothly
          float alpha = mix(0.86, 0.98, smoothstep(0.0, 2.5, max(vWaterDepth, 0.0)));
          gl_FragColor = vec4(col, alpha);
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: true,
    });

    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMaterial);
    return { oceanMesh, oceanMaterial };
  }

  /**
   * Colorizes the adaptive equilateral terrain based on height, slope steepness, coastline, and sky theme.
   */
  private updateTerrainColors(theme: SkyTheme) {
    if (!this.terrainGeo) return;
    const colorsAttr = this.terrainGeo.attributes.color as THREE.BufferAttribute;
    const colors = colorsAttr.array as Float32Array;

    const colSeabed = new THREE.Color();
    const colBeach = new THREE.Color();
    const colFlat = new THREE.Color();
    const colHill = new THREE.Color();
    const colSlope = new THREE.Color();
    const colPeak = new THREE.Color();

    switch (theme) {
      case 'sunset':
        colSeabed.setHex(0x162936); // Deep coastal seabed
        colBeach.setHex(0x8c7356); // Warm dusk sand
        colFlat.setHex(0x22381e); // Warm airfield turf
        colHill.setHex(0x364925); // Golden sunset meadow
        colSlope.setHex(0x3c3643); // Alpine slate rock
        colPeak.setHex(0xf5ebe4); // Warm sunset snow
        break;

      case 'twilight':
        colSeabed.setHex(0x173545); // Coastal shallows bed
        colBeach.setHex(0xc2b28b); // Sunlit sandy beach
        colFlat.setHex(0x244820); // Pristine flight sim green
        colHill.setHex(0x325c28); // Farmland green
        colSlope.setHex(0x3a4858); // Mountain stone
        colPeak.setHex(0xffffff); // Pure snow
        break;

      case 'desert':
        colSeabed.setHex(0x223d46); // Red Sea / Gulf seabed
        colBeach.setHex(0xb89668); // Coastal dunes
        colFlat.setHex(0x6e5238); // Desert packed dirt
        colHill.setHex(0x8a6644); // Sandstone
        colSlope.setHex(0x8e4c2e); // Canyon rock
        colPeak.setHex(0xdcc29e); // High desert summit
        break;

      case 'vector':
        colSeabed.setHex(0x002244);
        colBeach.setHex(0x448866);
        colFlat.setHex(0x006622); // Retro 80s flight sim green
        colHill.setHex(0x008833);
        colSlope.setHex(0x226644);
        colPeak.setHex(0xffffff);
        break;
    }

    const tempColor = new THREE.Color();

    for (let i = 0; i < this.vertexCount; i++) {
      const h = this.vertexHeights[i];
      const d = this.vertexDistances[i];
      const ny = this.vertexSlopeY[i] ?? 1.0;
      const steepness = Math.max(0, Math.min(1, (0.92 - ny) / 0.38));
      const cIdx = i * 3;

      if (d <= 152) {
        tempColor.copy(colFlat);
      } else if (h < OCEAN_SURFACE_OFFSET - 1.2) {
        // Underwater seabed
        const t = Math.max(0, Math.min(1, (OCEAN_SURFACE_OFFSET - 1.2 - h) / 8.0));
        tempColor.lerpColors(colBeach, colSeabed, t);
      } else if (h < 1.2) {
        // Sandy shoreline & coastal bluff transition
        const t = Math.max(0, Math.min(1, (h - (OCEAN_SURFACE_OFFSET - 1.2)) / (1.2 - (OCEAN_SURFACE_OFFSET - 1.2))));
        tempColor.lerpColors(colBeach, colFlat, t * t);
        if (steepness > 0.3) {
          tempColor.lerp(colSlope, (steepness - 0.3) * 0.85);
        }
      } else if (h < 14) {
        const t = (h - 1.2) / 12.8;
        tempColor.lerpColors(colFlat, colHill, t);
        if (steepness > 0.25) {
          tempColor.lerp(colSlope, (steepness - 0.25) * 0.75);
        }
      } else if (h < 40) {
        const t = (h - 14) / 26;
        tempColor.lerpColors(colHill, colSlope, Math.min(1.0, t + steepness * 0.45));
      } else {
        // Exposed dark rock on very steep cliff faces, snow clinging to ridges & high peaks
        const snowLine = Math.min(1.0, (h - 40) / 24);
        const snowAmount = Math.max(0.0, Math.min(1.0, snowLine * (1.18 - steepness * 0.55)));
        tempColor.lerpColors(colSlope, colPeak, snowAmount);
      }

      colors[cIdx] = tempColor.r;
      colors[cIdx + 1] = tempColor.g;
      colors[cIdx + 2] = tempColor.b;
    }

    colorsAttr.needsUpdate = true;
  }

  public setTheme(theme: SkyTheme, scene: THREE.Scene) {
    this.currentTheme = theme;
    const shaderMat = this.skyMesh.material as THREE.ShaderMaterial;

    const fogMix = this.currentConfig.atmosphere.fogHorizonMix;

    switch (theme) {
      case 'sunset': {
        const top = new THREE.Color(0x182444);
        const horiz = new THREE.Color(0xef7a3c);
        const bot = new THREE.Color(0x351d28);
        const fogDark = new THREE.Color(0x5c3640);
        this.themeFogDarkColor.copy(fogDark);
        this.themeHorizonColor.copy(horiz);
        const fogCol = fogDark.clone().lerp(horiz, fogMix);
        const fogDensity = 0.00024;

        shaderMat.uniforms.topColor.value.copy(top);
        shaderMat.uniforms.horizonColor.value.copy(horiz);
        shaderMat.uniforms.bottomColor.value.copy(bot);
        shaderMat.uniforms.uFogColor.value.copy(fogCol);
        shaderMat.uniforms.uFogDensity.value = fogDensity;

        scene.background = horiz.clone().lerp(top, 0.35);
        scene.fog = new THREE.FogExp2(fogCol.getHex(), fogDensity);

        this.sunLight.color.setHex(0xffaa66);
        this.sunLight.intensity = 2.8;
        this.sunLight.position.set(220, 34.5, 180);
        this.hemiLight.color.setHex(0xffeedd);
        this.hemiLight.groundColor.setHex(0x2a1a24);

        const sunDir = new THREE.Vector3(220, 34.5, 180).normalize();
        shaderMat.uniforms.uSunDirection.value.copy(sunDir);
        shaderMat.uniforms.uSunColor.value.setHex(0xffe6b8);
        shaderMat.uniforms.uSunHaloColor.value.setHex(0xff7d32);
        shaderMat.uniforms.uSunDiscEdge.value = 0.9991;

        this.cloudMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudMaterial.uniforms.uSunColor.value.setHex(0xffd5bb);
        this.cloudMaterial.uniforms.uAmbientColor.value.setHex(0x382836);
        this.cloudMaterial.uniforms.uCoverage.value = 0.44;

        this.cloudBeltMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudBeltMaterial.uniforms.uSunColor.value.setHex(0xffd5bb);
        this.cloudBeltMaterial.uniforms.uAmbientColor.value.setHex(0x382836);
        this.cloudBeltMaterial.uniforms.uHorizonColor.value.copy(horiz);
        this.cloudBeltMaterial.uniforms.uCoverage.value = 0.42;

        this.cloudVolMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudVolMaterial.uniforms.uSunColor.value.setHex(0xffe6c8);
        this.cloudVolMaterial.uniforms.uAmbientColor.value.setHex(0x26202c);
        this.cloudVolMaterial.uniforms.uHorizonColor.value.copy(fogCol);
        this.cloudVolMaterial.uniforms.uCoverage.value = 0.47;
        this.cloudVolMaterial.uniforms.uFogDensity.value = fogDensity;

        this.oceanMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.oceanMaterial.uniforms.uSunColor.value.setHex(0xffb86b);
        this.oceanMaterial.uniforms.uDeepColor.value.setHex(0x0c1e34);
        this.oceanMaterial.uniforms.uShallowColor.value.setHex(0x1e5c68);
        this.oceanMaterial.uniforms.uSkyHorizonColor.value.copy(horiz);
        this.oceanMaterial.uniforms.uFogColor.value.copy(fogCol);
        this.oceanMaterial.uniforms.uFogDensity.value = fogDensity;
        break;
      }

      case 'twilight': {
        const top = new THREE.Color(0x1d62a8);
        const horiz = new THREE.Color(0x7dc0ec);
        const bot = new THREE.Color(0x1c3a20);
        const fogDark = new THREE.Color(0x4c82b3);
        this.themeFogDarkColor.copy(fogDark);
        this.themeHorizonColor.copy(horiz);
        const fogCol = fogDark.clone().lerp(horiz, fogMix);
        const fogDensity = 0.00038;

        shaderMat.uniforms.topColor.value.copy(top);
        shaderMat.uniforms.horizonColor.value.copy(horiz);
        shaderMat.uniforms.bottomColor.value.copy(bot);
        shaderMat.uniforms.uFogColor.value.copy(fogCol);
        shaderMat.uniforms.uFogDensity.value = fogDensity;

        scene.background = horiz.clone().lerp(top, 0.4);
        scene.fog = new THREE.FogExp2(fogCol.getHex(), fogDensity);

        this.sunLight.color.setHex(0xffffff);
        this.sunLight.intensity = 3.0;
        this.sunLight.position.set(140, 184.4, 120);
        this.hemiLight.color.setHex(0xddeeff);
        this.hemiLight.groundColor.setHex(0x2c4a25);

        const sunDir = new THREE.Vector3(140, 184.4, 120).normalize();
        shaderMat.uniforms.uSunDirection.value.copy(sunDir);
        shaderMat.uniforms.uSunColor.value.setHex(0xfffdf2);
        shaderMat.uniforms.uSunHaloColor.value.setHex(0xa8d8ff);
        shaderMat.uniforms.uSunDiscEdge.value = 0.9994;

        this.cloudMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudMaterial.uniforms.uSunColor.value.setHex(0xffffff);
        this.cloudMaterial.uniforms.uAmbientColor.value.setHex(0x6688aa);
        this.cloudMaterial.uniforms.uCoverage.value = 0.40;

        this.cloudBeltMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudBeltMaterial.uniforms.uSunColor.value.setHex(0xffffff);
        this.cloudBeltMaterial.uniforms.uAmbientColor.value.setHex(0x6688aa);
        this.cloudBeltMaterial.uniforms.uHorizonColor.value.copy(horiz);
        this.cloudBeltMaterial.uniforms.uCoverage.value = 0.39;

        this.cloudVolMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudVolMaterial.uniforms.uSunColor.value.setHex(0xffffff);
        this.cloudVolMaterial.uniforms.uAmbientColor.value.setHex(0x354354);
        this.cloudVolMaterial.uniforms.uHorizonColor.value.copy(fogCol);
        this.cloudVolMaterial.uniforms.uCoverage.value = 0.46;
        this.cloudVolMaterial.uniforms.uFogDensity.value = fogDensity;

        this.oceanMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.oceanMaterial.uniforms.uSunColor.value.setHex(0xfff6e5);
        this.oceanMaterial.uniforms.uDeepColor.value.setHex(0x09355c);
        this.oceanMaterial.uniforms.uShallowColor.value.setHex(0x1b8d9a);
        this.oceanMaterial.uniforms.uSkyHorizonColor.value.copy(horiz);
        this.oceanMaterial.uniforms.uFogColor.value.copy(fogCol);
        this.oceanMaterial.uniforms.uFogDensity.value = fogDensity;
        break;
      }

      case 'desert': {
        const top = new THREE.Color(0x2d6898);
        const horiz = new THREE.Color(0xe6be8a);
        const bot = new THREE.Color(0x734825);
        const fogDark = new THREE.Color(0x9c7b58);
        this.themeFogDarkColor.copy(fogDark);
        this.themeHorizonColor.copy(horiz);
        const fogCol = fogDark.clone().lerp(horiz, fogMix);
        const fogDensity = 0.00042;

        shaderMat.uniforms.topColor.value.copy(top);
        shaderMat.uniforms.horizonColor.value.copy(horiz);
        shaderMat.uniforms.bottomColor.value.copy(bot);
        shaderMat.uniforms.uFogColor.value.copy(fogCol);
        shaderMat.uniforms.uFogDensity.value = fogDensity;

        scene.background = horiz.clone().lerp(top, 0.3);
        scene.fog = new THREE.FogExp2(fogCol.getHex(), fogDensity);

        this.sunLight.color.setHex(0xfff5dd);
        this.sunLight.intensity = 3.2;
        this.sunLight.position.set(80, 100, 60);
        this.hemiLight.color.setHex(0xffeedd);
        this.hemiLight.groundColor.setHex(0x5c381c);

        const sunDir = new THREE.Vector3(80, 100, 60).normalize();
        shaderMat.uniforms.uSunDirection.value.copy(sunDir);
        shaderMat.uniforms.uSunColor.value.setHex(0xfff6d8);
        shaderMat.uniforms.uSunHaloColor.value.setHex(0xffc478);
        shaderMat.uniforms.uSunDiscEdge.value = 0.9993;

        this.cloudMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudMaterial.uniforms.uSunColor.value.setHex(0xffe6cc);
        this.cloudMaterial.uniforms.uAmbientColor.value.setHex(0x5a3e30);
        this.cloudMaterial.uniforms.uCoverage.value = 0.38;

        this.cloudBeltMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudBeltMaterial.uniforms.uSunColor.value.setHex(0xffe6cc);
        this.cloudBeltMaterial.uniforms.uAmbientColor.value.setHex(0x5a3e30);
        this.cloudBeltMaterial.uniforms.uHorizonColor.value.copy(horiz);
        this.cloudBeltMaterial.uniforms.uCoverage.value = 0.37;

        this.cloudVolMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudVolMaterial.uniforms.uSunColor.value.setHex(0xfff5e2);
        this.cloudVolMaterial.uniforms.uAmbientColor.value.setHex(0x423834);
        this.cloudVolMaterial.uniforms.uHorizonColor.value.copy(fogCol);
        this.cloudVolMaterial.uniforms.uCoverage.value = 0.45;
        this.cloudVolMaterial.uniforms.uFogDensity.value = fogDensity;

        this.oceanMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.oceanMaterial.uniforms.uSunColor.value.setHex(0xfff0cc);
        this.oceanMaterial.uniforms.uDeepColor.value.setHex(0x0b3a4a);
        this.oceanMaterial.uniforms.uShallowColor.value.setHex(0x228b8a);
        this.oceanMaterial.uniforms.uSkyHorizonColor.value.copy(horiz);
        this.oceanMaterial.uniforms.uFogColor.value.copy(fogCol);
        this.oceanMaterial.uniforms.uFogDensity.value = fogDensity;
        break;
      }

      case 'vector': {
        const top = new THREE.Color(0x0044aa);
        const horiz = new THREE.Color(0x3388ee);
        const bot = new THREE.Color(0x006622);
        const fogDark = new THREE.Color(0x114488);
        this.themeFogDarkColor.copy(fogDark);
        this.themeHorizonColor.copy(horiz);
        const fogCol = fogDark.clone().lerp(horiz, fogMix);
        const fogDensity = 0.00042;

        shaderMat.uniforms.topColor.value.copy(top);
        shaderMat.uniforms.horizonColor.value.copy(horiz);
        shaderMat.uniforms.bottomColor.value.copy(bot);
        shaderMat.uniforms.uFogColor.value.copy(fogCol);
        shaderMat.uniforms.uFogDensity.value = fogDensity;

        scene.background = new THREE.Color(0x0044aa);
        scene.fog = new THREE.FogExp2(fogCol.getHex(), fogDensity);

        this.sunLight.color.setHex(0xffffff);
        this.sunLight.intensity = 2.4;
        this.sunLight.position.set(0, 100, 100);
        this.hemiLight.color.setHex(0x88ccff);
        this.hemiLight.groundColor.setHex(0x116622);

        const sunDir = new THREE.Vector3(0, 100, 100).normalize();
        shaderMat.uniforms.uSunDirection.value.copy(sunDir);
        shaderMat.uniforms.uSunColor.value.setHex(0xeef9ff);
        shaderMat.uniforms.uSunHaloColor.value.setHex(0x44aaff);
        shaderMat.uniforms.uSunDiscEdge.value = 0.9994;

        this.cloudMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudMaterial.uniforms.uSunColor.value.setHex(0xffffff);
        this.cloudMaterial.uniforms.uAmbientColor.value.setHex(0x003366);
        this.cloudMaterial.uniforms.uCoverage.value = 0.44;

        this.cloudBeltMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudBeltMaterial.uniforms.uSunColor.value.setHex(0xffffff);
        this.cloudBeltMaterial.uniforms.uAmbientColor.value.setHex(0x003366);
        this.cloudBeltMaterial.uniforms.uHorizonColor.value.copy(horiz);
        this.cloudBeltMaterial.uniforms.uCoverage.value = 0.42;

        this.cloudVolMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.cloudVolMaterial.uniforms.uSunColor.value.setHex(0xffffff);
        this.cloudVolMaterial.uniforms.uAmbientColor.value.setHex(0x182c48);
        this.cloudVolMaterial.uniforms.uHorizonColor.value.copy(fogCol);
        this.cloudVolMaterial.uniforms.uCoverage.value = 0.48;
        this.cloudVolMaterial.uniforms.uFogDensity.value = fogDensity;

        this.oceanMaterial.uniforms.uSunDirection.value.copy(sunDir);
        this.oceanMaterial.uniforms.uSunColor.value.setHex(0x99ddff);
        this.oceanMaterial.uniforms.uDeepColor.value.setHex(0x002458);
        this.oceanMaterial.uniforms.uShallowColor.value.setHex(0x006699);
        this.oceanMaterial.uniforms.uSkyHorizonColor.value.copy(horiz);
        this.oceanMaterial.uniforms.uFogColor.value.copy(fogCol);
        this.oceanMaterial.uniforms.uFogDensity.value = fogDensity;
        break;
      }
    }

    // Sync active fog color & sun vector with the 3D SDF forest
    if (scene.fog instanceof THREE.FogExp2) {
      this.currentFogColor.copy(scene.fog.color);
      this.currentSunDir.copy(shaderMat.uniforms.uSunDirection.value);
      this.sdfForest.applyThemeLighting(
        theme,
        this.currentSunDir,
        this.currentFogColor,
        scene.fog.density
      );
    }

    // Update triangular lattice vertex colors for the new theme
    this.updateTerrainColors(theme);
  }

  /**
   * Applies live EnvironmentConfig slider values across clouds, fog, sun, terrain extent, and SDF forest.
   */
  public applyConfig(
    config: EnvironmentConfig,
    scene: THREE.Scene,
    renderer?: THREE.WebGLRenderer,
    camera?: THREE.PerspectiveCamera,
    skipTerrainRebuild: boolean = false
  ) {
    this.currentConfig = cloneEnvironmentConfig(config);
    const { volumetricClouds, canopyClouds, atmosphere, terrain, forest } = this.currentConfig;

    // 1. 3D Volumetric Cloud Uniforms
    const vU = this.cloudVolMaterial.uniforms;
    vU.uWhitePoint.value = volumetricClouds.whitePoint;
    vU.uGrayPoint.value = volumetricClouds.grayPoint;
    vU.uContrast.value = volumetricClouds.contrast;
    vU.uCoverage.value = volumetricClouds.coverage;
    vU.uDensityScale.value = volumetricClouds.density;
    vU.uShadowStrength.value = volumetricClouds.shadowStrength;
    vU.uCloudBaseAlt.value = volumetricClouds.baseAltitude;
    vU.uCloudTopAlt.value = volumetricClouds.baseAltitude + volumetricClouds.layerThickness;
    vU.uCurvature.value = volumetricClouds.curvature;
    vU.uFogBlend.value = volumetricClouds.fogBlend;
    this.windSpeedScale = volumetricClouds.windSpeed;

    // 2. 2-Layer Canopy & Spherical Belt Clouds (instant 0ms live height/curvature/density updates)
    this.cloudStratumMesh.position.y = canopyClouds.canopyHeight - 215.0;
    this.cloudMaterial.uniforms.uCoverage.value = canopyClouds.canopyCoverage;
    this.cloudMaterial.uniforms.uOpacity.value = canopyClouds.canopyOpacity;

    this.cloudBeltMaterial.uniforms.uBeltInnerHeight.value = canopyClouds.beltInnerHeight;
    this.cloudBeltMaterial.uniforms.uBeltDrop.value = canopyClouds.beltDrop;
    this.cloudBeltMaterial.uniforms.uCoverage.value = canopyClouds.beltCoverage;
    this.cloudBeltMaterial.uniforms.uOpacity.value = canopyClouds.beltOpacity;

    // 3. Atmosphere: Sun Elevation/Azimuth/Intensity, Harmonized Fog Color & Density, Exposure
    const elRad = THREE.MathUtils.degToRad(atmosphere.sunElevationDeg);
    const azRad = THREE.MathUtils.degToRad(atmosphere.sunAzimuthDeg);
    const cosEl = Math.cos(elRad);
    this.currentSunDir
      .set(Math.sin(azRad) * cosEl, Math.sin(elRad), Math.cos(azRad) * cosEl)
      .normalize();

    this.sunLight.position.copy(this.currentSunDir).multiplyScalar(280);
    this.sunLight.intensity = atmosphere.sunIntensity;

    // Blend fog smoothly between theme dusk shadow and glowing sky horizon so terrain & ocean match sky
    this.currentFogColor
      .copy(this.themeFogDarkColor)
      .lerp(this.themeHorizonColor, atmosphere.fogHorizonMix);

    const skyMat = this.skyMesh.material as THREE.ShaderMaterial;
    skyMat.uniforms.uSunDirection.value.copy(this.currentSunDir);
    skyMat.uniforms.uFogColor.value.copy(this.currentFogColor);
    skyMat.uniforms.uFogDensity.value = atmosphere.fogDensity;

    this.cloudMaterial.uniforms.uSunDirection.value.copy(this.currentSunDir);
    this.cloudBeltMaterial.uniforms.uSunDirection.value.copy(this.currentSunDir);
    this.cloudBeltMaterial.uniforms.uHorizonColor.value
      .copy(this.themeHorizonColor)
      .lerp(this.currentFogColor, 0.5);
    this.cloudVolMaterial.uniforms.uSunDirection.value.copy(this.currentSunDir);
    this.cloudVolMaterial.uniforms.uHorizonColor.value
      .copy(this.themeHorizonColor)
      .lerp(this.currentFogColor, 0.65);
    this.oceanMaterial.uniforms.uSunDirection.value.copy(this.currentSunDir);

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(this.currentFogColor);
      scene.fog.density = atmosphere.fogDensity;
    }
    this.oceanMaterial.uniforms.uFogColor.value.copy(this.currentFogColor);
    this.oceanMaterial.uniforms.uFogDensity.value = atmosphere.fogDensity;
    this.cloudVolMaterial.uniforms.uFogDensity.value = atmosphere.fogDensity;

    if (renderer) {
      renderer.toneMappingExposure = atmosphere.exposure;
    }

    // 4. Dynamic Ground & Ocean Mesh Extent / Tessellation Rebuild (only when terrain params change)
    const terrainChanged =
      !skipTerrainRebuild &&
      (terrain.hexRadiusCells !== this.activeHexRadiusCells ||
        terrain.baseTriSide !== this.activeBaseTriSide ||
        terrain.maxSubdivisionLevel !== this.activeMaxSubdivisionLevel);

    if (terrainChanged) {
      this.rebuildTerrainAndOcean(
        terrain.hexRadiusCells,
        terrain.baseTriSide,
        terrain.maxSubdivisionLevel,
        camera
      );
      this.sdfForest.rebuildForWorldRadius(this.activeWorldRadius, forest);
    } else {
      this.sdfForest.applyConfig(forest);
      if (camera) {
        const desiredFar = Math.max(8500, this.activeWorldRadius * 2.8);
        if (Math.abs(camera.far - desiredFar) > 50) {
          camera.far = desiredFar;
          camera.updateProjectionMatrix();
        }
      }
    }

    // Sync SDF forest sun & fog uniforms
    this.sdfForest.applyThemeLighting(
      this.currentTheme,
      this.currentSunDir,
      this.currentFogColor,
      atmosphere.fogDensity
    );
  }

  private syncDomeScales(camera?: THREE.PerspectiveCamera) {
    const domeScale = Math.max(1.0, (this.activeWorldRadius * 1.32) / 3600.0);
    this.skyMesh.scale.setScalar(domeScale);
    this.cloudVolMesh.scale.setScalar(domeScale);
    this.cloudStratumMesh.scale.set(domeScale, 1.0, domeScale);
    this.cloudBeltMesh.scale.set(domeScale, 1.0, domeScale);
    this.cloudVolMaterial.uniforms.uMaxRayDist.value = Math.max(
      3350.0,
      this.activeWorldRadius * 1.24
    );

    if (camera) {
      const desiredFar = Math.max(8500, this.activeWorldRadius * 2.8);
      if (Math.abs(camera.far - desiredFar) > 50) {
        camera.far = desiredFar;
        camera.updateProjectionMatrix();
      }
    }
  }

  private rebuildTerrainAndOcean(
    hexRadiusCells: number,
    baseTriSide: number,
    maxSubdivisionLevel: number,
    camera?: THREE.PerspectiveCamera
  ) {
    const prevTerrainWire = this.terrainMat.wireframe;
    const prevOceanWire = this.oceanMaterial.wireframe;

    this.activeHexRadiusCells = hexRadiusCells;
    this.activeBaseTriSide = baseTriSide;
    this.activeMaxSubdivisionLevel = maxSubdivisionLevel;

    // Replace terrain mesh cleanly
    this.terrainGroup.remove(this.terrainMesh);
    this.terrainGeo.dispose();
    const rebuiltTerrain = this.buildEquilateralTriangularTerrain(
      hexRadiusCells,
      baseTriSide,
      maxSubdivisionLevel
    );
    rebuiltTerrain.material.dispose(); // Reuse existing terrainMat so references stay valid
    this.terrainGeo = rebuiltTerrain.geometry;
    this.terrainMesh = new THREE.Mesh(this.terrainGeo, this.terrainMat);
    this.terrainMat.wireframe = prevTerrainWire;
    this.terrainGroup.add(this.terrainMesh);
    this.updateTerrainColors(this.currentTheme);

    // Replace ocean geometry cleanly while preserving synced oceanMaterial uniforms
    this.terrainGroup.remove(this.oceanMesh);
    this.oceanMesh.geometry.dispose();
    const rebuiltOcean = this.buildHexagonalOcean(hexRadiusCells, baseTriSide);
    rebuiltOcean.oceanMaterial.dispose();
    this.oceanMesh = new THREE.Mesh(rebuiltOcean.oceanMesh.geometry, this.oceanMaterial);
    this.oceanMaterial.wireframe = prevOceanWire;
    this.terrainGroup.add(this.oceanMesh);

    this.syncDomeScales(camera);
  }

  public getRuntimeStats(): EnvironmentRuntimeStats {
    const forestStats = this.sdfForest.getStats();
    return {
      terrainTriangles: this.terrainTriangles,
      worldRadius: Math.round(this.activeWorldRadius),
      forestTreesVisible: forestStats.visible,
      forestTreesPool: forestStats.pool,
    };
  }

  public getCloudNoise3D(): THREE.Data3DTexture {
    return this.cloudNoise3D;
  }

  public getAtmosphereLighting(): {
    theme: SkyTheme;
    sunDirection: THREE.Vector3;
    sunColor: THREE.Color;
    fogColor: THREE.Color;
    fogDensity: number;
  } {
    return {
      theme: this.currentTheme,
      sunDirection: this.currentSunDir,
      sunColor: this.sunLight.color,
      fogColor: this.currentFogColor,
      fogDensity: this.currentConfig.atmosphere.fogDensity,
    };
  }

  public setCloudMode(mode: CloudMode) {
    this.cloudMode = mode;
    const isVolumetric = mode === 'volumetric';
    this.cloudVolMesh.visible = isVolumetric;
    this.cloudStratumMesh.visible = !isVolumetric;
    this.cloudBeltMesh.visible = !isVolumetric;
  }

  public update(delta: number) {
    // Advance fluid wind drift in the active cloud renderer and animated swells in the ocean
    const cloudDelta = delta * this.windSpeedScale;
    if (this.cloudMode === 'volumetric') {
      this.cloudVolMaterial.uniforms.uTime.value += cloudDelta;
    } else {
      this.cloudMaterial.uniforms.uTime.value += cloudDelta;
      this.cloudBeltMaterial.uniforms.uTime.value += cloudDelta;
    }
    if (this.oceanMaterial) {
      this.oceanMaterial.uniforms.uTime.value += delta;
    }
  }

  public dispose() {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.cloudStratumMesh.geometry.dispose();
    this.cloudMaterial.dispose();
    this.cloudBeltMesh.geometry.dispose();
    this.cloudBeltMaterial.dispose();
    this.cloudVolMesh.geometry.dispose();
    this.cloudVolMaterial.dispose();
    this.cloudNoise3D.dispose();
    this.sdfForest.dispose();
    this.terrainGeo.dispose();
    this.terrainMat.dispose();
    this.apronTexture?.dispose();
    this.apronMaterial.dispose();
    this.apronCurbMaterial.dispose();
    this.apronMarkingMaterial.dispose();
    this.runwayMaterial.dispose();
    this.oceanMesh.geometry.dispose();
    this.oceanMaterial.dispose();
    this.terrainGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
  }
}
