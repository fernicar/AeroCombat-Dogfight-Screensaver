import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export type ExplosionFlashVariant = 'air_kill' | 'ground_impact' | 'missile_impact';

const ExplosionImpactShader = {
  name: 'ExplosionImpactShader',
  uniforms: {
    tDiffuse: { value: null },
    uFlash: { value: 0.0 },
    uChroma: { value: 0.0 },
    uFadeBlack: { value: 0.0 },
    uEpicenter: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uFlash;
    uniform float uChroma;
    uniform float uFadeBlack;
    uniform vec2 uEpicenter;
    uniform float uAspect;
    varying vec2 vUv;

    void main() {
      vec2 toFrag = vUv - uEpicenter;
      vec2 aspectVec = vec2(toFrag.x * uAspect, toFrag.y);
      float dist = length(aspectVec);
      vec2 dir = dist > 1e-4 ? (toFrag / dist) : vec2(0.0);

      // Instantaneous radial chromatic aberration radiating from explosion epicenter
      float radialWeight = smoothstep(0.02, 0.68, dist);
      float shift = uChroma * 0.019 * (0.28 + 0.92 * radialWeight);
      vec2 pinchUv = vUv - dir * (uChroma * 0.0045 * (1.0 - smoothstep(0.0, 0.85, dist)));

      vec2 uvR = clamp(pinchUv + dir * shift, 0.001, 0.999);
      vec2 uvG = clamp(pinchUv, 0.001, 0.999);
      vec2 uvB = clamp(pinchUv - dir * shift, 0.001, 0.999);

      float r = texture2D(tDiffuse, uvR).r;
      float g = texture2D(tDiffuse, uvG).g;
      float b = texture2D(tDiffuse, uvB).b;
      float a = texture2D(tDiffuse, uvG).a;
      vec3 col = vec3(r, g, b);

      // Instant high-energy white flash + localized radial glare in linear HDR before OutputPass ACESFilmic
      float localizedGlow = exp(-dist * 2.5) * uFlash;
      float fullVeil = uFlash * 0.72;
      col *= (1.0 + uFlash * 1.15);
      col += vec3(1.0, 0.985, 0.95) * (fullVeil + localizedGlow * 1.35);

      // Perceptually smooth video fade-in / fade-out envelope (linear before OutputPass sRGB conversion)
      if (uFadeBlack > 0.0005) {
        float vis = pow(clamp(1.0 - uFadeBlack, 0.0, 1.0), 2.2);
        col *= vis;
      }

      gl_FragColor = vec4(col, a);
    }
  `,
};

/**
 * Selective post-processing controller for explosion white flash + instant radial chromatic aberration.
 * Zero idle overhead: bypasses EffectComposer completely when no explosion impulse is active.
 */
export class ExplosionPostFx {
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly impactPass: ShaderPass;
  private readonly outputPass: OutputPass;

  private flashIntensity = 0;
  private chromaIntensity = 0;
  private fadeBlack = 0;
  private aspect = 16 / 9;

  private hasWorldEpicenter = false;
  private readonly epicenterWorld = new THREE.Vector3();
  private readonly tmpToExplosion = new THREE.Vector3();
  private readonly tmpCamForward = new THREE.Vector3();
  private readonly tmpProjected = new THREE.Vector3();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const pixelRatio = renderer.getPixelRatio();
    this.aspect = safeW / safeH;

    const samples = renderer.capabilities.isWebGL2
      ? Math.min(4, renderer.capabilities.maxSamples || 0)
      : 0;

    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(safeW * pixelRatio)),
      Math.max(1, Math.floor(safeH * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples,
      }
    );

    this.composer = new EffectComposer(renderer, renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(safeW, safeH);

    this.renderPass = new RenderPass(scene, camera);
    this.impactPass = new ShaderPass(ExplosionImpactShader);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.impactPass);
    this.composer.addPass(this.outputPass);
  }

  public trigger(
    worldPos: THREE.Vector3,
    variant: ExplosionFlashVariant,
    camera: THREE.Camera
  ): void {
    const dist = camera.position.distanceTo(worldPos);
    let distGain: number;
    if (dist < 35) {
      distGain = 1.0;
    } else if (dist <= 140) {
      const t = (dist - 35) / 105;
      distGain = THREE.MathUtils.lerp(1.0, 0.36, t);
    } else {
      distGain = Math.max(0.18, 0.36 - (dist - 140) * 0.0005);
    }

    // Crisp camera-flash impulse on air kills; noticeably softer flash on ground/missile impacts
    const flashVariantScale =
      variant === 'air_kill' ? 1.05 : variant === 'ground_impact' ? 0.28 : 0.22;
    const chromaVariantScale =
      variant === 'air_kill' ? 1.15 : variant === 'ground_impact' ? 0.45 : 0.35;

    camera.getWorldDirection(this.tmpCamForward);
    this.tmpToExplosion.subVectors(worldPos, camera.position);
    const inFront = this.tmpToExplosion.dot(this.tmpCamForward) > 0.5;

    const dirDamp = inFront ? 1.0 : 0.45;
    const flashImpulse = distGain * flashVariantScale * dirDamp;
    const chromaImpulse = distGain * chromaVariantScale * dirDamp;

    this.flashIntensity = Math.min(1.25, Math.max(this.flashIntensity, flashImpulse));
    this.chromaIntensity = Math.min(1.35, Math.max(this.chromaIntensity, chromaImpulse));

    this.epicenterWorld.copy(worldPos);
    this.hasWorldEpicenter = inFront;
    this.syncUniforms(camera);
  }

  public setFadeBlack(alpha: number): void {
    this.fadeBlack = THREE.MathUtils.clamp(alpha, 0, 1);
  }

  public clearImpulses(): void {
    this.flashIntensity = 0;
    this.chromaIntensity = 0;
  }

  public isActive(): boolean {
    return (
      this.flashIntensity > 0.001 ||
      this.chromaIntensity > 0.001 ||
      this.fadeBlack > 0.0005
    );
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    this.aspect = safeW / safeH;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(safeW, safeH);
    this.impactPass.uniforms.uAspect.value = this.aspect;
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    dt: number,
    isPaused: boolean
  ): void {
    if (!this.isActive()) {
      renderer.render(scene, camera);
      return;
    }

    this.syncUniforms(camera);
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.composer.render(dt);

    // Decay after rendering the current frame so frame 0 hits the instantaneous camera-flash peak,
    // then snaps off within ~55-75ms like a xenon camera strobe.
    if (!isPaused) {
      this.flashIntensity *= Math.exp(-52.0 * dt);
      this.chromaIntensity *= Math.exp(-24.0 * dt);
      if (this.flashIntensity < 0.002) this.flashIntensity = 0;
      if (this.chromaIntensity < 0.002) this.chromaIntensity = 0;
    }
  }

  private syncUniforms(camera: THREE.Camera): void {
    const uniforms = this.impactPass.uniforms;
    uniforms.uFlash.value = this.flashIntensity;
    uniforms.uChroma.value = this.chromaIntensity;
    uniforms.uFadeBlack.value = this.fadeBlack;
    uniforms.uAspect.value = this.aspect;

    const epi = uniforms.uEpicenter.value as THREE.Vector2;
    if (this.hasWorldEpicenter) {
      camera.getWorldDirection(this.tmpCamForward);
      this.tmpToExplosion.subVectors(this.epicenterWorld, camera.position);
      if (this.tmpToExplosion.dot(this.tmpCamForward) > 0.5) {
        this.tmpProjected.copy(this.epicenterWorld).project(camera);
        epi.set(
          THREE.MathUtils.clamp(this.tmpProjected.x * 0.5 + 0.5, -0.25, 1.25),
          THREE.MathUtils.clamp(this.tmpProjected.y * 0.5 + 0.5, -0.25, 1.25)
        );
        return;
      }
    }
    epi.set(0.5, 0.5);
  }

  public dispose(): void {
    this.impactPass.dispose();
    this.outputPass.dispose();
    this.renderPass.dispose();
    this.composer.dispose();
  }
}
