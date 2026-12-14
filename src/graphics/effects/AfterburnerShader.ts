import * as THREE from 'three';

export interface AfterburnerPalette {
  coreColor: THREE.Color;
  outerColor: THREE.Color;
  tailColor: THREE.Color;
  flareColor: THREE.Color;
}

export interface AfterburnerPlumeConfig {
  radiusX: number;
  radiusY: number;
  length: number;
  palette?: AfterburnerPalette;
  seed?: number;
}

export interface AfterburnerPlumeHandle {
  group: THREE.Group;
  update: (time: number, throttle: number) => void;
  dispose: () => void;
}

// Shared singleton geometries & nozzle glow texture across all fighter jets (zero duplication)
let sharedOuterPlumeGeo: THREE.BufferGeometry | null = null;
let sharedInnerCoreGeo: THREE.BufferGeometry | null = null;
let sharedNozzleGlowTex: THREE.CanvasTexture | null = null;
let sharedFallbackTex: THREE.DataTexture | null = null;

/**
 * Creates a smooth, open-ended supersonic exhaust geometry running from nozzle root (z = 0)
 * to soft plume tip (z = -1) with subtle under-expansion bulge and smooth analytical normals.
 */
function buildTaperedPlumeGeometry(
  radialSegs: number,
  lengthSegs: number,
  bulgeAmount: number,
  taperPow: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const radiusAt = (t: number) => {
    const bulge = 1.0 + bulgeAmount * Math.sin(Math.min(1.0, t * 4.5) * Math.PI);
    const taper = Math.pow(Math.max(0.0, 1.0 - t), taperPow);
    return Math.max(0.04, bulge * (0.06 + 0.94 * taper));
  };

  for (let iy = 0; iy <= lengthSegs; iy++) {
    const t = iy / lengthSegs; // 0 = nozzle throat, 1 = exhaust tip
    const z = -t;
    const r = radiusAt(t);

    // Finite-difference slope dr/dz for smooth curved normals along the exhaust sheath
    const eps = 0.01;
    const rPrev = radiusAt(Math.max(0.0, t - eps));
    const rNext = radiusAt(Math.min(1.0, t + eps));
    const drdt = (rNext - rPrev) / (Math.min(1.0, t + eps) - Math.max(0.0, t - eps));
    // Surface tangent along +t is (drdt * cosA, drdt * sinA, -1) -> outward normal has nz = -drdt
    const nLen = Math.hypot(1.0, drdt);
    const nr = 1.0 / nLen;
    const nz = -drdt / nLen;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const angle = u * Math.PI * 2.0;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);

      positions.push(r * ca, r * sa, z);
      normals.push(nr * ca, nr * sa, nz);
      uvs.push(u, t);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < lengthSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function getSharedNozzleGlowTexture(): THREE.Texture {
  if (sharedNozzleGlowTex) return sharedNozzleGlowTex;
  if (typeof document !== 'undefined') {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size / 2;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.18, 'rgba(245, 250, 255, 0.92)');
      grad.addColorStop(0.42, 'rgba(180, 225, 255, 0.42)');
      grad.addColorStop(0.75, 'rgba(110, 175, 255, 0.10)');
      grad.addColorStop(1.0, 'rgba(60, 120, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Subtle optical starburst cross-spikes matching flare & shockwave flash optics
      ctx.save();
      ctx.translate(half, half);
      ctx.globalCompositeOperation = 'lighter';
      for (const angle of [0, Math.PI / 2]) {
        ctx.save();
        ctx.rotate(angle);
        const sg = ctx.createLinearGradient(-half * 0.92, 0, half * 0.92, 0);
        sg.addColorStop(0.0, 'rgba(180, 220, 255, 0)');
        sg.addColorStop(0.4, 'rgba(235, 248, 255, 0.32)');
        sg.addColorStop(0.5, 'rgba(255, 255, 255, 0.65)');
        sg.addColorStop(0.6, 'rgba(235, 248, 255, 0.32)');
        sg.addColorStop(1.0, 'rgba(180, 220, 255, 0)');
        ctx.fillStyle = sg;
        ctx.fillRect(-half * 0.92, -1.6, half * 1.84, 3.2);
        ctx.restore();
      }
      ctx.restore();

      sharedNozzleGlowTex = new THREE.CanvasTexture(canvas);
      sharedNozzleGlowTex.colorSpace = THREE.SRGBColorSpace;
      sharedNozzleGlowTex.needsUpdate = true;
      return sharedNozzleGlowTex;
    }
  }

  if (!sharedFallbackTex) {
    sharedFallbackTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    sharedFallbackTex.needsUpdate = true;
  }
  return sharedFallbackTex;
}

function getSharedPlumeGeometries() {
  if (!sharedOuterPlumeGeo) {
    sharedOuterPlumeGeo = buildTaperedPlumeGeometry(24, 18, 0.12, 0.72);
  }
  if (!sharedInnerCoreGeo) {
    sharedInnerCoreGeo = buildTaperedPlumeGeometry(18, 16, 0.06, 0.85);
  }
  return { outerGeo: sharedOuterPlumeGeo, innerGeo: sharedInnerCoreGeo };
}

/**
 * Predefined physically inspired afterburner palettes:
 * - Cyan-blue thermonuclear (VF-1 Valkyrie, procedural stealth fighter)
 * - Amber-gold jet fuel (F-15, YF-19, FAST-pack verniers)
 * - Magenta-violet plasma (Zentradi Queadluun-Rau, YF-21)
 */
export function getAfterburnerPaletteFromRgb(r: number, g: number, b: number): AfterburnerPalette {
  const maxC = Math.max(r, g, b, 1);
  const rn = r / maxC;
  const gn = g / maxC;
  const bn = b / maxC;

  // Magenta / violet plasma (high R + high B, lower G)
  if (rn > 0.72 && bn > 0.68 && gn < 0.78) {
    return {
      coreColor: new THREE.Color(0xffb8ff),
      outerColor: new THREE.Color(0xd93cff),
      tailColor: new THREE.Color(0x6b18cc),
      flareColor: new THREE.Color(0xffccff),
    };
  }

  // Hot hydrocarbon / vernier orange-gold (high R, lower B)
  if (rn > 0.75 && bn < 0.55) {
    return {
      coreColor: new THREE.Color(0xffe088),
      outerColor: new THREE.Color(0xff6b1a),
      tailColor: new THREE.Color(0xb82208),
      flareColor: new THREE.Color(0xffe8aa),
    };
  }

  // Signature supersonic cyan-cobalt thermonuclear plasma (default)
  return {
    coreColor: new THREE.Color(0x9cf0ff),
    outerColor: new THREE.Color(0x2e88ff),
    tailColor: new THREE.Color(0x4b24d8),
    flareColor: new THREE.Color(0xb8f2ff),
  };
}

/**
 * Creates a 3-layer volumetric GLSL afterburner plume:
 * 1) Outer Fresnel-feathered ionized plasma sheath with downstream turbulence & Mach wave glow
 * 2) Inner incandescent supersonic Mach shock-diamond core
 * 3) Optical nozzle-throat bloom sprite with diffraction spikes
 *
 * Local coordinates: nozzle exit sits at (0, 0, 0) and exhaust fires along -Z.
 */
export function createAfterburnerPlume(config: AfterburnerPlumeConfig): AfterburnerPlumeHandle {
  const { outerGeo, innerGeo } = getSharedPlumeGeometries();
  const palette = config.palette ?? getAfterburnerPaletteFromRgb(68, 221, 255);
  const seed = config.seed ?? Math.random();

  const group = new THREE.Group();
  group.name = 'VolumetricAfterburnerPlume';

  // Layer 1: Outer Volumetric Fresnel Plasma Sheath
  const outerMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uThrottle: { value: 1.0 },
      uSeed: { value: seed },
      uCoreColor: { value: palette.coreColor.clone() },
      uOuterColor: { value: palette.outerColor.clone() },
      uTailColor: { value: palette.tailColor.clone() },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uTime;
      uniform float uThrottle;
      uniform float uSeed;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        float t = uv.y; // 0 at nozzle throat -> 1 at plume tip
        float angle = uv.x * 6.2831853;

        // Subtle high-frequency supersonic shear flutter along the exhaust jet
        float flutter = sin(t * 22.0 - uTime * 54.0 + uSeed * 6.283) * 0.045
                      + cos(angle * 3.0 + t * 14.0 - uTime * 41.0) * 0.025;
        float radialBreath = 1.0 + flutter * smoothstep(0.0, 0.25, t) * (0.85 + 0.3 * uThrottle);

        vec3 displaced = vec3(
          position.x * radialBreath,
          position.y * radialBreath,
          position.z * (0.92 + 0.22 * uThrottle + 0.06 * sin(uTime * 46.0 + uSeed * 19.0))
        );

        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform float uThrottle;
      uniform float uSeed;
      uniform vec3 uCoreColor;
      uniform vec3 uOuterColor;
      uniform vec3 uTailColor;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        float t = vUv.y; // 0 = nozzle exit, 1 = soft tail tip
        float angle = vUv.x * 6.2831853;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndotv = abs(dot(normalize(vWorldNormal), viewDir));

        // Volumetric thickness profile: dense glowing plasma core that feathers smoothly to 0 at edges
        float coreThickness = pow(ndotv, 1.15);
        // Ionized supersonic shear-layer rim shimmer (brightens subtly just inside the soft edge)
        float shearRim = pow(1.0 - ndotv, 2.2) * smoothstep(0.0, 0.30, ndotv) * 0.72;

        // Supersonic streaming plasma turbulence rushing aft from the nozzle
        float stream1 = 0.5 + 0.5 * sin(t * 18.0 - uTime * 52.0 + sin(angle * 3.0) * 0.8 + uSeed * 6.28);
        float stream2 = 0.5 + 0.5 * cos(t * 31.0 - uTime * 74.0 + angle * 5.0 - uSeed * 11.0);
        float turbulence = 0.72 + 0.28 * mix(stream1, stream2, 0.45);

        // Standing Mach shock-diamond compression waves oscillating slightly with throttle
        float diamondPhase = t * 23.0 - 0.9 - sin(uTime * 36.0 + uSeed * 17.0) * 0.16;
        float machDiamonds = pow(max(0.0, cos(diamondPhase)), 4.2) * exp(-t * 2.15);

        // Soft feathered nozzle entrance & tail dissipation (zero sharp mesh edges)
        float nozzleEntry = smoothstep(0.0, 0.055, t);
        float tailFade = pow(1.0 - smoothstep(0.06, 1.0, t), 1.45);
        float envelope = nozzleEntry * tailFade;

        // Blackbody thermal gradient: white-hot throat -> vibrant plasma -> deep ionized tail
        vec3 whiteHot = vec3(1.0, 0.98, 0.93);
        vec3 col = mix(whiteHot, uCoreColor, smoothstep(0.03, 0.28, t));
        col = mix(col, uOuterColor, smoothstep(0.20, 0.65, t));
        col = mix(col, uTailColor, smoothstep(0.55, 0.96, t));

        // Mach shock diamonds flash white-hot along the center axis
        col = mix(col, whiteHot, clamp(machDiamonds * 0.72 * coreThickness, 0.0, 0.85));

        float intensity = (coreThickness * (0.78 + machDiamonds * 0.95) + shearRim)
                        * turbulence * envelope * (0.76 + 0.26 * uThrottle);
        if (intensity <= 0.004) discard;

        gl_FragColor = vec4(col * intensity * 1.15, intensity);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.scale.set(config.radiusX, config.radiusY, config.length);
  outerMesh.renderOrder = 3;
  outerMesh.userData.isAfterburnerPlume = true;
  group.add(outerMesh);

  // Layer 2: Inner Incandescent Mach Shock-Diamond Core
  const innerMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uThrottle: { value: 1.0 },
      uSeed: { value: seed },
      uCoreColor: { value: palette.coreColor.clone() },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uTime;
      uniform float uThrottle;
      uniform float uSeed;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        float t = uv.y;
        // Pinch the inner plasma core rhythmically at each standing Mach diamond node
        float diamondPinch = 0.78 + 0.30 * abs(cos(t * 11.5 - 0.45 - sin(uTime * 36.0 + uSeed * 17.0) * 0.08));
        vec3 displaced = vec3(
          position.x * diamondPinch,
          position.y * diamondPinch,
          position.z * (0.94 + 0.24 * uThrottle + 0.05 * cos(uTime * 58.0 + uSeed * 13.0))
        );

        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform float uThrottle;
      uniform float uSeed;
      uniform vec3 uCoreColor;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        float t = vUv.y;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndotv = abs(dot(normalize(vWorldNormal), viewDir));

        // Tight central luminous beam that never shows hard edges
        float beam = pow(ndotv, 1.75);

        // 4 crisp standing supersonic Mach diamond beads decaying gracefully aft
        float wave = cos(t * 23.0 - 0.9 - sin(uTime * 36.0 + uSeed * 17.0) * 0.16);
        float diamonds = pow(max(0.0, wave), 5.0) * 1.45 + 0.32;
        float flicker = 0.88 + 0.12 * sin(uTime * 64.0 - t * 28.0 + uSeed * 21.0);

        float env = smoothstep(0.0, 0.04, t) * pow(1.0 - smoothstep(0.05, 1.0, t), 1.65);
        vec3 whiteHot = vec3(1.0, 0.99, 0.95);
        vec3 col = mix(whiteHot, uCoreColor, smoothstep(0.15, 0.85, t) * 0.65);

        float alpha = beam * diamonds * flicker * env * (0.82 + 0.28 * uThrottle);
        if (alpha <= 0.004) discard;

        gl_FragColor = vec4(col * alpha * 1.35, alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.scale.set(config.radiusX * 0.56, config.radiusY * 0.56, config.length * 0.78);
  innerMesh.renderOrder = 4;
  innerMesh.userData.isAfterburnerPlume = true;
  group.add(innerMesh);

  // Layer 3: Incandescent Nozzle Throat Glow Sprite
  const glowMat = new THREE.SpriteMaterial({
    map: getSharedNozzleGlowTexture(),
    color: palette.flareColor.clone(),
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const baseGlowScale = Math.max(config.radiusX, config.radiusY) * 3.1;
  const glowSprite = new THREE.Sprite(glowMat);
  glowSprite.position.set(0, 0, -Math.min(config.length * 0.08, baseGlowScale * 0.12));
  glowSprite.scale.set(baseGlowScale, baseGlowScale, 1);
  glowSprite.renderOrder = 4;
  glowSprite.userData.isAfterburnerPlume = true;
  group.add(glowSprite);

  const update = (time: number, throttle: number) => {
    outerMat.uniforms.uTime.value = time;
    outerMat.uniforms.uThrottle.value = throttle;
    innerMat.uniforms.uTime.value = time;
    innerMat.uniforms.uThrottle.value = throttle;

    const pulse =
      0.92 +
      0.10 * Math.sin(time * 44.0 + seed * 17.3) +
      0.06 * Math.cos(time * 67.0 + seed * 31.7);
    const s = baseGlowScale * (0.85 + 0.24 * throttle) * pulse;
    glowSprite.scale.set(s, s, 1);
    glowMat.opacity = Math.min(1.0, (0.68 + 0.24 * throttle) * pulse);
  };

  const dispose = () => {
    outerMat.dispose();
    innerMat.dispose();
    glowMat.dispose();
  };

  return { group, update, dispose };
}
