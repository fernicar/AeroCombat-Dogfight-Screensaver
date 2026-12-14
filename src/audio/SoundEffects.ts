import * as THREE from 'three';
import { BattleEntity, CameraMode } from '../simulation/types';

export type ExplosionSoundVariant = 'air_kill' | 'ground_impact' | 'missile_impact';

export interface SfxVolumeConfig {
  master: number; // 0.0 .. 1.5
  engines: number; // 0.0 .. 1.5
  weapons: number; // 0.0 .. 1.5
  explosions: number; // 0.0 .. 1.5
}

export const DEFAULT_SFX_VOLUME_CONFIG: SfxVolumeConfig = {
  master: 1.0,
  engines: 1.0,
  weapons: 1.0,
  explosions: 1.0,
};

const SFX_STORAGE_KEY = 'aerocombat_sfx_volume_v1';

interface SpatialParams {
  gain: number;
  pan: number;
  airCutoff: number;
  reverbSend: number;
  delaySec: number;
}

type SfxCategory = 'engines' | 'weapons' | 'explosions';

/**
 * High-impact, 100% procedural Web Audio API combat soundscape for dogfight aerobatics.
 *
 * Features:
 * - Zero external audio files, zero per-event noise buffer allocations (pre-baked stereo buffers).
 * - Master dynamics compressor + open-sky alpine valley convolution reverb + warm saturation.
 * - Independent Master, Engines/Flyby, Weapons/Flares, and Explosions gain sliders.
 * - True 3D camera-relative stereo panning, inverse-distance rolloff, atmospheric high-frequency
 *   absorption, and speed-of-sound delay for distant explosions.
 * - Continuous multi-layer fighter jet turbine & afterburner roar with real-time radial Doppler
 *   pitch shifting and triggered stereo close-pass flyby whooshes.
 * - Layered Macross ripple-fire rocket pod launches, 20mm rotary Vulcan cannon bursts,
 *   pyrotechnic magnesium flare cartridge pops, and sub-bass shockwave explosions.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  public isMuted: boolean = true; // Default muted for Screensaver courtesy
  private isPaused: boolean = false;
  private recordingForceUnmuted: boolean = false;
  private recordingFadeGain: number = 1.0;

  private volumeConfig: SfxVolumeConfig = this.loadSavedVolumeConfig();
  private volumeListeners = new Set<(config: SfxVolumeConfig) => void>();

  // Master buses & spatial reverb
  private outputGain: GainNode | null = null;
  private masterGain: GainNode | null = null; // SFX master gain (0.68 * volumeConfig.master)
  private radioMasterBus: GainNode | null = null; // Separate headset radio bus bypassing SFX master
  private compressor: DynamicsCompressorNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbBus: GainNode | null = null;
  private convolver: ConvolverNode | null = null;

  // Per-category SFX sub-mix buses (instant 0ms slider updates)
  private engineDryBus: GainNode | null = null;
  private engineRevBus: GainNode | null = null;
  private weaponsDryBus: GainNode | null = null;
  private weaponsRevBus: GainNode | null = null;
  private explosionsDryBus: GainNode | null = null;
  private explosionsRevBus: GainNode | null = null;

  // Optional MediaStream capture destination for real-time video recording
  private captureDest: MediaStreamAudioDestinationNode | null = null;

  // Pre-baked reusable audio buffers & saturation curves
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private crackNoiseBuffer: AudioBuffer | null = null;
  private softSatCurve: Float32Array<ArrayBuffer> | null = null;
  private heavySatCurve: Float32Array<ArrayBuffer> | null = null;
  private crunchSatCurve: Float32Array<ArrayBuffer> | null = null;

  // Continuous fighter turbine + afterburner wash bed
  private engineBedGain: GainNode | null = null;
  private jetWashFilter: BiquadFilterNode | null = null;
  private jetWashGain: GainNode | null = null;
  private jetRumbleFilter: BiquadFilterNode | null = null;
  private jetRumbleGain: GainNode | null = null;
  private turbineOsc1: OscillatorNode | null = null;
  private turbineOsc2: OscillatorNode | null = null;
  private turbineFilter: BiquadFilterNode | null = null;
  private turbineGain: GainNode | null = null;
  private enginePanner: StereoPannerNode | null = null;

  // Camera spatial reference updated every animation frame
  private camPos = new THREE.Vector3(0, 60, 150);
  private camRight = new THREE.Vector3(1, 0, 0);
  private camForward = new THREE.Vector3(0, 0, -1);
  private camVel = new THREE.Vector3(0, 0, 0);
  private prevCamPos = new THREE.Vector3(0, 60, 150);
  private hasCamSample = false;

  // Flyby tracking per jet
  private prevJetDist: Map<string, number> = new Map();
  private flybyCooldown: Map<string, number> = new Map();

  // Reusable scratch math
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpRelVel = new THREE.Vector3();

  // Voice throttling timestamps (prevents muddy stacking during intense salvos)
  private lastExplosionTime = 0;
  private lastGunTime = 0;

  private loadSavedVolumeConfig(): SfxVolumeConfig {
    try {
      const raw = window.localStorage.getItem(SFX_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SFX_VOLUME_CONFIG };
      const parsed = JSON.parse(raw) as Partial<SfxVolumeConfig>;
      return {
        master: clampVol(parsed.master, DEFAULT_SFX_VOLUME_CONFIG.master),
        engines: clampVol(parsed.engines, DEFAULT_SFX_VOLUME_CONFIG.engines),
        weapons: clampVol(parsed.weapons, DEFAULT_SFX_VOLUME_CONFIG.weapons),
        explosions: clampVol(parsed.explosions, DEFAULT_SFX_VOLUME_CONFIG.explosions),
      };
    } catch {
      return { ...DEFAULT_SFX_VOLUME_CONFIG };
    }
  }

  public getVolumeConfig(): SfxVolumeConfig {
    return { ...this.volumeConfig };
  }

  public updateVolumeConfig(patch: Partial<SfxVolumeConfig>): SfxVolumeConfig {
    this.volumeConfig = {
      master: patch.master !== undefined ? clampVol(patch.master, this.volumeConfig.master) : this.volumeConfig.master,
      engines: patch.engines !== undefined ? clampVol(patch.engines, this.volumeConfig.engines) : this.volumeConfig.engines,
      weapons: patch.weapons !== undefined ? clampVol(patch.weapons, this.volumeConfig.weapons) : this.volumeConfig.weapons,
      explosions: patch.explosions !== undefined ? clampVol(patch.explosions, this.volumeConfig.explosions) : this.volumeConfig.explosions,
    };
    try {
      window.localStorage.setItem(SFX_STORAGE_KEY, JSON.stringify(this.volumeConfig));
    } catch {
      // Ignore storage quota errors
    }
    this.applyVolumeGains();
    for (const fn of this.volumeListeners) {
      fn({ ...this.volumeConfig });
    }
    return this.getVolumeConfig();
  }

  public resetVolumeConfig(): SfxVolumeConfig {
    this.volumeConfig = { ...DEFAULT_SFX_VOLUME_CONFIG };
    try {
      window.localStorage.removeItem(SFX_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    this.applyVolumeGains();
    for (const fn of this.volumeListeners) {
      fn({ ...this.volumeConfig });
    }
    return this.getVolumeConfig();
  }

  public subscribeVolume(listener: (config: SfxVolumeConfig) => void): () => void {
    this.volumeListeners.add(listener);
    listener({ ...this.volumeConfig });
    return () => {
      this.volumeListeners.delete(listener);
    };
  }

  private applyVolumeGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0.68 * this.volumeConfig.master, now, 0.025);
    }
    if (this.engineDryBus) {
      this.engineDryBus.gain.setTargetAtTime(this.volumeConfig.engines, now, 0.025);
    }
    if (this.engineRevBus) {
      this.engineRevBus.gain.setTargetAtTime(this.volumeConfig.engines, now, 0.025);
    }
    if (this.weaponsDryBus) {
      this.weaponsDryBus.gain.setTargetAtTime(this.volumeConfig.weapons, now, 0.025);
    }
    if (this.weaponsRevBus) {
      this.weaponsRevBus.gain.setTargetAtTime(this.volumeConfig.weapons, now, 0.025);
    }
    if (this.explosionsDryBus) {
      this.explosionsDryBus.gain.setTargetAtTime(this.volumeConfig.explosions, now, 0.025);
    }
    if (this.explosionsRevBus) {
      this.explosionsRevBus.gain.setTargetAtTime(this.volumeConfig.explosions, now, 0.025);
    }
  }

  private createSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
    const samples = 512;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  private createReusableBuffers(ctx: AudioContext) {
    const sr = ctx.sampleRate;

    // 1. Seamless 3.0s stereo white noise
    const len = Math.floor(sr * 3.0);
    const white = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = white.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    this.whiteNoiseBuffer = white;

    // 2. Seamless 3.0s stereo pink/brownish noise (Voss-McCartney inspired 1/f filter)
    const pink = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = pink.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.13;
        b6 = w * 0.115926;
      }
      // Cross-fade loop boundary for click-free looping
      const fade = Math.min(2048, Math.floor(len * 0.05));
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        data[len - fade + i] = data[len - fade + i] * (1 - t) + data[i] * t;
      }
    }
    this.pinkNoiseBuffer = pink;

    // 3. Crisp high-energy transient / crackle buffer for muzzle snaps & explosion debris
    const crackLen = Math.floor(sr * 1.2);
    const crack = ctx.createBuffer(2, crackLen, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = crack.getChannelData(ch);
      for (let i = 0; i < crackLen; i++) {
        const raw = Math.random() * 2 - 1;
        // Spiky distribution for supersonic crackle & burning debris snaps
        const spike = Math.sign(raw) * Math.pow(Math.abs(raw), 0.55);
        data[i] = spike;
      }
    }
    this.crackNoiseBuffer = crack;

    // 4. Open-sky / alpine valley stereo convolution impulse response (2.1s lush canyon tail)
    const irLen = Math.floor(sr * 2.1);
    const ir = ctx.createBuffer(2, irLen, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < irLen; i++) {
        const t = i / irLen;
        // Smooth early reflection swell + long exponential mountain valley decay
        const env = Math.min(1, i / (sr * 0.025)) * Math.pow(1 - t, 2.75);
        const w = (Math.random() * 2 - 1) * env;
        // Air absorption darkens the reverb tail over time
        const alpha = 0.32 * (1 - t * 0.72) + 0.05;
        lp += (w - lp) * alpha;
        data[i] = lp * 0.85;
      }
    }
    if (this.convolver) {
      this.convolver.buffer = ir;
    }

    this.softSatCurve = this.createSaturationCurve(2.2);
    this.heavySatCurve = this.createSaturationCurve(6.5);
    this.crunchSatCurve = this.createSaturationCurve(15.0);
  }

  public init() {
    if (this.ctx) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Global mute/pause output bus -> speakers (+ optional recording capture stream)
      this.outputGain = ctx.createGain();
      const active = (!this.isMuted || this.recordingForceUnmuted) && !this.isPaused;
      this.outputGain.gain.setValueAtTime(active ? 1.0 : 0.0, ctx.currentTime);
      this.outputGain.connect(ctx.destination);

      // Master compressor prevents distortion during massive Macross salvos & multi-explosions
      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-13, ctx.currentTime);
      this.compressor.knee.setValueAtTime(16, ctx.currentTime);
      this.compressor.ratio.setValueAtTime(6.5, ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      this.compressor.release.setValueAtTime(0.18, ctx.currentTime);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.setValueAtTime(
        0.68 * this.volumeConfig.master,
        ctx.currentTime
      );

      // Separate radio master bus so SFX slider never lowers cockpit radio voice level
      this.radioMasterBus = ctx.createGain();
      this.radioMasterBus.gain.setValueAtTime(1.0, ctx.currentTime);
      this.radioMasterBus.connect(this.outputGain);

      this.dryBus = ctx.createGain();
      this.dryBus.gain.setValueAtTime(1.0, ctx.currentTime);
      this.dryBus.connect(this.compressor);

      // Open-sky alpine valley convolution reverb bus
      this.reverbBus = ctx.createGain();
      this.reverbBus.gain.setValueAtTime(0.42, ctx.currentTime);
      this.convolver = ctx.createConvolver();
      const reverbFilter = ctx.createBiquadFilter();
      reverbFilter.type = 'lowpass';
      reverbFilter.frequency.setValueAtTime(2600, ctx.currentTime);
      this.reverbBus.connect(this.convolver);
      this.convolver.connect(reverbFilter);
      reverbFilter.connect(this.compressor);

      // Sub-mix category buses
      this.engineDryBus = ctx.createGain();
      this.engineDryBus.gain.setValueAtTime(this.volumeConfig.engines, ctx.currentTime);
      this.engineDryBus.connect(this.dryBus);

      this.engineRevBus = ctx.createGain();
      this.engineRevBus.gain.setValueAtTime(this.volumeConfig.engines, ctx.currentTime);
      this.engineRevBus.connect(this.reverbBus);

      this.weaponsDryBus = ctx.createGain();
      this.weaponsDryBus.gain.setValueAtTime(this.volumeConfig.weapons, ctx.currentTime);
      this.weaponsDryBus.connect(this.dryBus);

      this.weaponsRevBus = ctx.createGain();
      this.weaponsRevBus.gain.setValueAtTime(this.volumeConfig.weapons, ctx.currentTime);
      this.weaponsRevBus.connect(this.reverbBus);

      this.explosionsDryBus = ctx.createGain();
      this.explosionsDryBus.gain.setValueAtTime(this.volumeConfig.explosions, ctx.currentTime);
      this.explosionsDryBus.connect(this.dryBus);

      this.explosionsRevBus = ctx.createGain();
      this.explosionsRevBus.gain.setValueAtTime(this.volumeConfig.explosions, ctx.currentTime);
      this.explosionsRevBus.connect(this.reverbBus);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.outputGain);

      this.createReusableBuffers(ctx);
      this.startAmbientJetEngineBed();
    } catch (e) {
      console.warn('Web Audio not supported or blocked by browser', e);
    }
  }

  private syncOutputGain(rampTimeSec: number = 0.04) {
    if (!this.ctx || !this.outputGain) return;
    const active = (!this.isMuted || this.recordingForceUnmuted) && !this.isPaused;
    const target = active ? this.recordingFadeGain : 0.0;
    this.outputGain.gain.setTargetAtTime(target, this.ctx.currentTime, rampTimeSec);
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (!this.ctx) {
      this.init();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.syncOutputGain(0.04);
  }

  public setPaused(paused: boolean) {
    this.isPaused = paused;
    this.syncOutputGain(0.07);
  }

  /**
   * Forces playback active during Real-Time Video Recording so the user's configured
   * SFX & Radio volumes are mixed cleanly even if the screensaver was initially muted.
   */
  public setRecordingForceUnmuted(active: boolean) {
    this.recordingForceUnmuted = active;
    if (!active) {
      this.recordingFadeGain = 1.0;
    }
    if (active && !this.ctx) {
      this.init();
    }
    if (active && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.syncOutputGain(0.02);
  }

  public setRecordingFadeGain(gain: number) {
    this.recordingFadeGain = Math.max(0, Math.min(1, gain));
    if (!this.ctx || !this.outputGain) return;
    const active = (!this.isMuted || this.recordingForceUnmuted) && !this.isPaused;
    const target = active ? this.recordingFadeGain : 0.0;
    this.outputGain.gain.setValueAtTime(target, this.ctx.currentTime);
  }

  /**
   * Ensures a MediaStreamAudioDestinationNode exists connected to the live SFX/Radio output
   * (used by Real-Time Video Recording to mix live combat audio + song).
   */
  public getOrCreateCaptureDestination(): MediaStreamAudioDestinationNode | null {
    const ctx = this.getAudioContext();
    if (!ctx || !this.outputGain) return null;
    if (!this.captureDest) {
      this.captureDest = ctx.createMediaStreamDestination();
      this.outputGain.connect(this.captureDest);
    }
    return this.captureDest;
  }

  public getRecordingMixDestination(): AudioNode | null {
    this.getAudioContext();
    return this.outputGain;
  }

  /**
   * Ensures the shared Web Audio context exists and returns it for synchronized RadioComms DSP.
   */
  public getAudioContext(): AudioContext | null {
    if (!this.ctx) {
      this.init();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Returns the dedicated radio master bus (bypassing SFX master & compressor) so cockpit
   * radio comms respect global Mute & Pause while keeping independent Radio vs SFX volumes.
   */
  public getRadioDestination(): AudioNode | null {
    if (!this.ctx) {
      this.init();
    }
    return this.radioMasterBus ?? this.outputGain;
  }

  /**
   * Temporarily dips ambient jet wash slightly so incoming radio transmissions cut clearly through explosions.
   */
  public duckForRadio(durationSec: number) {
    if (!this.ctx || !this.engineBedGain || !this.isPlaybackAllowed()) return;
    const now = this.ctx.currentTime;
    const current = this.engineBedGain.gain.value;
    const ducked = Math.max(0.06, current * 0.62);
    this.engineBedGain.gain.cancelScheduledValues(now);
    this.engineBedGain.gain.setValueAtTime(current, now);
    this.engineBedGain.gain.linearRampToValueAtTime(ducked, now + 0.06);
    this.engineBedGain.gain.setValueAtTime(ducked, now + Math.max(0.15, durationSec));
  }

  public isPlaybackAllowed(): boolean {
    return (!this.isMuted || this.recordingForceUnmuted) && !this.isPaused;
  }

  private isAudioActive(): boolean {
    return Boolean(
      this.ctx &&
        this.isPlaybackAllowed() &&
        this.dryBus &&
        this.reverbBus &&
        this.whiteNoiseBuffer &&
        this.pinkNoiseBuffer &&
        this.crackNoiseBuffer
    );
  }

  /**
   * Computes camera-relative stereo pan, physical distance rolloff, air absorption,
   * reverb send, and subtle speed-of-sound delay for any 3D combat event.
   */
  private computeSpatial(worldPos?: THREE.Vector3, refDist: number = 65): SpatialParams {
    if (!worldPos) {
      return { gain: 0.9, pan: 0, airCutoff: 14000, reverbSend: 0.28, delaySec: 0 };
    }
    this.tmpVec.subVectors(worldPos, this.camPos);
    const dist = Math.max(1.0, this.tmpVec.length());
    const dir = this.tmpVec.divideScalar(dist);

    const pan = THREE.MathUtils.clamp(dir.dot(this.camRight), -0.92, 0.92);
    // Smooth distance attenuation keeping distant dogfights audible & atmospheric
    const gain = THREE.MathUtils.clamp(
      1.0 / (1.0 + Math.pow(dist / refDist, 1.35)),
      0.11,
      1.0
    );
    const distNorm = THREE.MathUtils.clamp((dist - 20) / 230, 0, 1);
    const airCutoff = THREE.MathUtils.lerp(15000, 1500, distNorm);
    const reverbSend = THREE.MathUtils.lerp(0.18, 0.72, distNorm);
    // Subtle speed-of-sound delay for distant blasts (capped so UI feels snappy)
    const delaySec = THREE.MathUtils.clamp((dist - 35) / 720, 0, 0.24);

    return { gain, pan, airCutoff, reverbSend, delaySec };
  }

  private connectSpatialOutput(
    sourceNode: AudioNode,
    spatial: SpatialParams,
    reverbBoost: number = 1.0,
    category: SfxCategory = 'weapons'
  ) {
    if (!this.ctx || !this.dryBus || !this.reverbBus) return;
    const dryTarget =
      category === 'engines'
        ? (this.engineDryBus ?? this.dryBus)
        : category === 'explosions'
          ? (this.explosionsDryBus ?? this.dryBus)
          : (this.weaponsDryBus ?? this.dryBus);
    const revTarget =
      category === 'engines'
        ? (this.engineRevBus ?? this.reverbBus)
        : category === 'explosions'
          ? (this.explosionsRevBus ?? this.reverbBus)
          : (this.weaponsRevBus ?? this.reverbBus);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(spatial.pan, this.ctx.currentTime);

    const distGain = this.ctx.createGain();
    distGain.gain.setValueAtTime(spatial.gain, this.ctx.currentTime);

    sourceNode.connect(distGain);
    distGain.connect(panner);
    panner.connect(dryTarget);

    const sendGain = this.ctx.createGain();
    sendGain.gain.setValueAtTime(
      Math.min(1.0, spatial.reverbSend * reverbBoost),
      this.ctx.currentTime
    );
    panner.connect(sendGain);
    sendGain.connect(revTarget);
  }

  /**
   * Continuous multi-layer fighter jet turbine & afterburner rumble bed.
   * Replaces the flat sawtooth drone with real broadband jet wash + dual harmonic turbines.
   */
  private startAmbientJetEngineBed() {
    if (!this.ctx || !this.dryBus || !this.pinkNoiseBuffer || !this.whiteNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    this.engineBedGain = ctx.createGain();
    this.engineBedGain.gain.setValueAtTime(0.22, now);

    this.enginePanner = ctx.createStereoPanner();
    this.enginePanner.pan.setValueAtTime(0, now);
    this.engineBedGain.connect(this.enginePanner);
    this.enginePanner.connect(this.engineDryBus ?? this.dryBus);

    // Layer 1: Deep afterburner rumble (pink noise -> warm lowpass)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = this.pinkNoiseBuffer;
    rumbleSrc.loop = true;

    this.jetRumbleFilter = ctx.createBiquadFilter();
    this.jetRumbleFilter.type = 'lowpass';
    this.jetRumbleFilter.frequency.setValueAtTime(190, now);
    this.jetRumbleFilter.Q.setValueAtTime(1.4, now);

    this.jetRumbleGain = ctx.createGain();
    this.jetRumbleGain.gain.setValueAtTime(0.45, now);

    rumbleSrc.connect(this.jetRumbleFilter);
    this.jetRumbleFilter.connect(this.jetRumbleGain);
    this.jetRumbleGain.connect(this.engineBedGain);
    rumbleSrc.start(now);

    // Layer 2: Aerodynamic jet exhaust wash & high-speed air rush (white noise -> bandpass)
    const washSrc = ctx.createBufferSource();
    washSrc.buffer = this.whiteNoiseBuffer;
    washSrc.loop = true;

    this.jetWashFilter = ctx.createBiquadFilter();
    this.jetWashFilter.type = 'bandpass';
    this.jetWashFilter.frequency.setValueAtTime(520, now);
    this.jetWashFilter.Q.setValueAtTime(1.1, now);

    this.jetWashGain = ctx.createGain();
    this.jetWashGain.gain.setValueAtTime(0.16, now);

    washSrc.connect(this.jetWashFilter);
    this.jetWashFilter.connect(this.jetWashGain);
    this.jetWashGain.connect(this.engineBedGain);
    washSrc.start(now);

    // Layer 3: Dual-harmonic fighter turbofan turbine whine (Doppler-modulated in real time)
    this.turbineOsc1 = ctx.createOscillator();
    this.turbineOsc1.type = 'triangle';
    this.turbineOsc1.frequency.setValueAtTime(340, now);

    this.turbineOsc2 = ctx.createOscillator();
    this.turbineOsc2.type = 'sine';
    this.turbineOsc2.frequency.setValueAtTime(686, now);

    this.turbineFilter = ctx.createBiquadFilter();
    this.turbineFilter.type = 'bandpass';
    this.turbineFilter.frequency.setValueAtTime(620, now);
    this.turbineFilter.Q.setValueAtTime(4.2, now);

    this.turbineGain = ctx.createGain();
    this.turbineGain.gain.setValueAtTime(0.032, now);

    this.turbineOsc1.connect(this.turbineFilter);
    this.turbineOsc2.connect(this.turbineFilter);
    this.turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.engineBedGain);
    this.turbineOsc1.start(now);
    this.turbineOsc2.start(now);
  }

  /**
   * Updates 3D camera basis, modulates live fighter turbine & afterburner ambience,
   * and triggers stereo Doppler flyby roars whenever a jet streaks closely past the camera.
   */
  public updateSpatialEnvironment(
    camera: THREE.Camera,
    jets: BattleEntity[],
    cameraMode: CameraMode,
    deltaSeconds: number
  ) {
    const dt = Math.max(0.004, Math.min(deltaSeconds, 0.1));
    this.camPos.copy(camera.position);
    this.camRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
    this.camForward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    if (this.hasCamSample) {
      this.camVel.subVectors(this.camPos, this.prevCamPos).divideScalar(dt);
    } else {
      this.camVel.set(0, 0, 0);
      this.hasCamSample = true;
    }
    this.prevCamPos.copy(this.camPos);

    if (!this.isAudioActive() || !this.ctx) return;

    const now = this.ctx.currentTime;
    const isCockpitOrFollow =
      cameraMode === 'firstPerson' ||
      cameraMode === 'thirdPerson' ||
      cameraMode === 'chase';

    // Find closest active jet & check for dramatic close-pass Doppler flybys
    let closestJet: BattleEntity | null = null;
    let closestDist = Infinity;

    for (const jet of jets) {
      if (jet.isDestroyed) continue;

      const dist = jet.position.distanceTo(this.camPos);
      if (!jet.isWrecked && dist < closestDist) {
        closestDist = dist;
        closestJet = jet;
      }

      // Close-pass Doppler flyby trigger (skip the followed jet in cockpit/chase modes)
      const prevDist = this.prevJetDist.get(jet.id) ?? dist;
      this.prevJetDist.set(jet.id, dist);

      const cd = Math.max(0, (this.flybyCooldown.get(jet.id) ?? 0) - dt);
      this.flybyCooldown.set(jet.id, cd);

      const isFollowedLeader = isCockpitOrFollow && jet.id === 'green_0';
      if (
        !isFollowedLeader &&
        !jet.isWrecked &&
        cd <= 0 &&
        dist < 44 &&
        prevDist > dist &&
        dist < 32
      ) {
        // Compute relative closing speed
        this.tmpVec.subVectors(jet.position, this.camPos).normalize();
        this.tmpRelVel.subVectors(jet.velocity, this.camVel);
        const approachSpeed = -this.tmpRelVel.dot(this.tmpVec);
        if (approachSpeed > 22) {
          this.playJetFlyby(jet.position, jet.velocity, dist);
          this.flybyCooldown.set(jet.id, 3.2);
        }
      }
    }

    // Smoothly modulate continuous turbine & afterburner bed
    if (
      this.engineBedGain &&
      this.jetRumbleFilter &&
      this.jetRumbleGain &&
      this.jetWashFilter &&
      this.jetWashGain &&
      this.turbineOsc1 &&
      this.turbineOsc2 &&
      this.turbineFilter &&
      this.turbineGain &&
      this.enginePanner
    ) {
      const proximity = closestJet
        ? THREE.MathUtils.clamp(1.0 - (closestDist - 8) / 145, 0.14, 1.0)
        : 0.14;

      let dopplerRatio = 1.0;
      let pan = 0.0;
      if (closestJet && !isCockpitOrFollow) {
        this.tmpVec.subVectors(closestJet.position, this.camPos);
        const d = Math.max(1, this.tmpVec.length());
        this.tmpVec.divideScalar(d);
        pan = THREE.MathUtils.clamp(this.tmpVec.dot(this.camRight) * 0.65, -0.75, 0.75);
        this.tmpRelVel.subVectors(closestJet.velocity, this.camVel);
        const radialVel = this.tmpRelVel.dot(this.tmpVec); // negative = approaching
        dopplerRatio = THREE.MathUtils.clamp(1.0 / (1.0 + radialVel / 185), 0.72, 1.38);
      }

      const modeBedGain =
        cameraMode === 'firstPerson'
          ? 0.28
          : cameraMode === 'thirdPerson' || cameraMode === 'chase'
            ? 0.34
            : 0.16 + proximity * 0.22;

      const rumbleCutoff =
        cameraMode === 'firstPerson'
          ? 165
          : THREE.MathUtils.lerp(140, 420, proximity);

      const washFreq =
        cameraMode === 'firstPerson'
          ? 410
          : THREE.MathUtils.lerp(360, 1150, proximity);

      const washLevel =
        cameraMode === 'firstPerson'
          ? 0.12
          : THREE.MathUtils.lerp(0.08, 0.28, proximity);

      const baseTurbine = cameraMode === 'firstPerson' ? 310 : 345 * dopplerRatio;

      this.engineBedGain.gain.setTargetAtTime(modeBedGain, now, 0.08);
      this.jetRumbleFilter.frequency.setTargetAtTime(rumbleCutoff, now, 0.08);
      this.jetRumbleGain.gain.setTargetAtTime(0.42 + proximity * 0.35, now, 0.08);
      this.jetWashFilter.frequency.setTargetAtTime(washFreq, now, 0.08);
      this.jetWashGain.gain.setTargetAtTime(washLevel, now, 0.08);
      this.turbineOsc1.frequency.setTargetAtTime(baseTurbine, now, 0.06);
      this.turbineOsc2.frequency.setTargetAtTime(baseTurbine * 2.02, now, 0.06);
      this.turbineFilter.frequency.setTargetAtTime(baseTurbine * 1.9, now, 0.06);
      this.turbineGain.gain.setTargetAtTime(
        (cameraMode === 'firstPerson' ? 0.042 : 0.015 + proximity * 0.045),
        now,
        0.08
      );
      this.enginePanner.pan.setTargetAtTime(pan, now, 0.08);
    }
  }

  /**
   * Dramatic high-speed stereo Doppler fighter jet flyby whoosh.
   */
  public playJetFlyby(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    dist: number
  ) {
    if (!this.isAudioActive() || !this.ctx || !this.pinkNoiseBuffer || !this.dryBus || !this.reverbBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const duration = 0.85;

    // Determine left->right or right->left stereo sweep across the camera
    this.tmpVec.subVectors(position, this.camPos).normalize();
    const startPan = THREE.MathUtils.clamp(this.tmpVec.dot(this.camRight), -0.9, 0.9);
    const velDir = this.tmpRelVel.copy(velocity).normalize();
    const panDelta = velDir.dot(this.camRight);
    const endPan = THREE.MathUtils.clamp(startPan + panDelta * 1.4, -0.95, 0.95);

    const intensity = THREE.MathUtils.clamp(1.0 - dist / 46, 0.3, 1.0);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(startPan, now);
    panner.pan.linearRampToValueAtTime(endPan, now + duration);
    panner.connect(this.engineDryBus ?? this.dryBus);

    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.35, now);
    panner.connect(revSend);
    revSend.connect(this.engineRevBus ?? this.reverbBus);

    // Sweeping afterburner roar (high-to-low Doppler filter pass)
    const noise = ctx.createBufferSource();
    noise.buffer = this.pinkNoiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.6, now);
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + 0.24);
    filter.frequency.exponentialRampToValueAtTime(190, now + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.exponentialRampToValueAtTime(0.42 * intensity, now + 0.23);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(env);
    env.connect(panner);
    noise.start(now, Math.random() * 1.8, duration + 0.05);

    // Descending turbine scream (classic fighter Doppler pitch drop)
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(760 + Math.random() * 120, now);
    osc.frequency.exponentialRampToValueAtTime(215, now + duration * 0.9);

    const oscFilter = ctx.createBiquadFilter();
    oscFilter.type = 'bandpass';
    oscFilter.frequency.setValueAtTime(1100, now);
    oscFilter.frequency.exponentialRampToValueAtTime(280, now + duration * 0.9);
    oscFilter.Q.setValueAtTime(3.2, now);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.exponentialRampToValueAtTime(0.095 * intensity, now + 0.2);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.92);

    osc.connect(oscFilter);
    oscFilter.connect(oscGain);
    oscGain.connect(panner);
    osc.start(now);
    osc.stop(now + duration);
  }

  /**
   * 20mm Rotary Vulcan Cannon Burst ("BRRRRT"):
   * Fires a tight 5-round mechanical & supersonic percussion volley synced with tracers.
   */
  public playGunBurst(worldPos?: THREE.Vector3) {
    if (!this.isAudioActive() || !this.ctx || !this.crackNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this.lastGunTime < 0.08) return;
    this.lastGunTime = now;

    const spatial = this.computeSpatial(worldPos, 75);
    const startAt = now + spatial.delaySec * 0.5;

    const burstBus = ctx.createGain();
    burstBus.gain.setValueAtTime(0.85, startAt);

    // Warm saturation gives the cannon real mechanical bite
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.softSatCurve;

    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(spatial.airCutoff, startAt);

    burstBus.connect(shaper);
    shaper.connect(airLp);
    this.connectSpatialOutput(airLp, spatial, 0.75, 'weapons');

    const rounds = 5;
    const roundStep = 0.056; // Matches ~60ms tracer cadence (~1050 rpm percussive feel)

    for (let i = 0; i < rounds; i++) {
      const t = startAt + i * roundStep + (Math.random() - 0.5) * 0.004;
      const pitchVar = 0.94 + Math.random() * 0.12;

      // 1. Mechanical breech punch (fast pitch-dropped thump)
      const thump = ctx.createOscillator();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(175 * pitchVar, t);
      thump.frequency.exponentialRampToValueAtTime(52 * pitchVar, t + 0.042);

      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.001, t);
      thumpGain.gain.linearRampToValueAtTime(0.34, t + 0.003);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, t + 0.048);

      thump.connect(thumpGain);
      thumpGain.connect(burstBus);
      thump.start(t);
      thump.stop(t + 0.052);

      // 2. Supersonic muzzle crack (filtered transient burst)
      const crack = ctx.createBufferSource();
      crack.buffer = this.crackNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650 * pitchVar, t);
      bp.Q.setValueAtTime(1.4, t);

      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, t);
      crackGain.gain.linearRampToValueAtTime(0.42, t + 0.002);
      crackGain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);

      crack.connect(bp);
      bp.connect(crackGain);
      crackGain.connect(burstBus);
      crack.start(t, Math.random() * 0.8, 0.055);
    }
  }

  /**
   * Macross Micro-Missile Pod Launch ("CLACK-FSHHHHHH"):
   * Metallic launch rail kick + pressurized solid-rocket exhaust roar + seeker Doppler whine.
   * Slight pitch stepping across salvoSlot (0, 1, 2) gives unmistakable anime ripple-fire rhythm.
   */
  public playMissileLaunch(worldPos?: THREE.Vector3, salvoSlot: number = 0) {
    if (!this.isAudioActive() || !this.ctx || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const spatial = this.computeSpatial(worldPos, 95);
    const startAt = now + spatial.delaySec * 0.4;

    const slotPitch = 1.0 + (salvoSlot % 3) * 0.075 + (Math.random() - 0.5) * 0.03;

    const missileBus = ctx.createGain();
    missileBus.gain.setValueAtTime(0.95, startAt);

    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(spatial.airCutoff, startAt);

    missileBus.connect(airLp);
    this.connectSpatialOutput(airLp, spatial, 1.05, 'weapons');

    // Layer 1: Pneumatic pod ejection thump & metallic rail clack
    const kickOsc = ctx.createOscillator();
    kickOsc.type = 'triangle';
    kickOsc.frequency.setValueAtTime(220 * slotPitch, startAt);
    kickOsc.frequency.exponentialRampToValueAtTime(48, startAt + 0.075);

    const kickGain = ctx.createGain();
    kickGain.gain.setValueAtTime(0.001, startAt);
    kickGain.gain.linearRampToValueAtTime(0.32, startAt + 0.004);
    kickGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.085);

    kickOsc.connect(kickGain);
    kickGain.connect(missileBus);
    kickOsc.start(startAt);
    kickOsc.stop(startAt + 0.09);

    // Layer 2: Solid-rocket motor ignition hiss & roaring thrust tear-away
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.whiteNoiseBuffer;
    hiss.loop = true;

    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.Q.setValueAtTime(1.35, startAt);
    hissFilter.frequency.setValueAtTime(850 * slotPitch, startAt);
    hissFilter.frequency.exponentialRampToValueAtTime(3400 * slotPitch, startAt + 0.14);
    hissFilter.frequency.exponentialRampToValueAtTime(920 * slotPitch, startAt + 0.72);

    const hissGain = ctx.createGain();
    hissGain.gain.setValueAtTime(0.001, startAt);
    hissGain.gain.linearRampToValueAtTime(0.46, startAt + 0.035);
    hissGain.gain.exponentialRampToValueAtTime(0.18, startAt + 0.28);
    hissGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.78);

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.softSatCurve;

    hiss.connect(hissFilter);
    hissFilter.connect(shaper);
    shaper.connect(hissGain);
    hissGain.connect(missileBus);
    hiss.start(startAt, Math.random() * 1.8, 0.82);

    // Layer 3: Low rocket throat roar (gives real thrust body under the hiss)
    const roar = ctx.createBufferSource();
    roar.buffer = this.pinkNoiseBuffer;
    roar.loop = true;

    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'lowpass';
    roarFilter.frequency.setValueAtTime(680 * slotPitch, startAt);
    roarFilter.frequency.exponentialRampToValueAtTime(220, startAt + 0.65);

    const roarGain = ctx.createGain();
    roarGain.gain.setValueAtTime(0.001, startAt);
    roarGain.gain.linearRampToValueAtTime(0.36, startAt + 0.04);
    roarGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.68);

    roar.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(missileBus);
    roar.start(startAt, Math.random() * 1.8, 0.72);

    // Layer 4: Subtle anime rocket shriek / seeker sweep
    const shriek = ctx.createOscillator();
    shriek.type = 'sawtooth';
    shriek.frequency.setValueAtTime(720 * slotPitch, startAt + 0.02);
    shriek.frequency.exponentialRampToValueAtTime(1680 * slotPitch, startAt + 0.18);
    shriek.frequency.exponentialRampToValueAtTime(640 * slotPitch, startAt + 0.52);

    const shriekBp = ctx.createBiquadFilter();
    shriekBp.type = 'bandpass';
    shriekBp.frequency.setValueAtTime(1450 * slotPitch, startAt);
    shriekBp.Q.setValueAtTime(4.5, startAt);

    const shriekGain = ctx.createGain();
    shriekGain.gain.setValueAtTime(0.001, startAt);
    shriekGain.gain.linearRampToValueAtTime(0.055, startAt + 0.06);
    shriekGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.54);

    shriek.connect(shriekBp);
    shriekBp.connect(shriekGain);
    shriekGain.connect(missileBus);
    shriek.start(startAt);
    shriek.stop(startAt + 0.56);
  }

  /**
   * Countermeasure Magnesium Flare Dispenser ("POP-TSSS!"):
   * Crisp pyrotechnic mortar cartridge thump + bright sizzling magnesium ignition fizz.
   */
  public playFlarePop(worldPos?: THREE.Vector3) {
    if (!this.isAudioActive() || !this.ctx || !this.crackNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const spatial = this.computeSpatial(worldPos, 70);
    const startAt = now + spatial.delaySec * 0.4;
    const pitchVar = 0.92 + Math.random() * 0.16;

    const flareBus = ctx.createGain();
    flareBus.gain.setValueAtTime(0.85, startAt);
    this.connectSpatialOutput(flareBus, spatial, 0.65, 'weapons');

    // 1. Pyrotechnic cartridge mortar pop
    const popOsc = ctx.createOscillator();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(360 * pitchVar, startAt);
    popOsc.frequency.exponentialRampToValueAtTime(68 * pitchVar, startAt + 0.065);

    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.001, startAt);
    popGain.gain.linearRampToValueAtTime(0.28, startAt + 0.003);
    popGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.075);

    popOsc.connect(popGain);
    popGain.connect(flareBus);
    popOsc.start(startAt);
    popOsc.stop(startAt + 0.08);

    // 2. Crisp dispenser snap + bright sizzling magnesium burn hiss
    const sizzle = ctx.createBufferSource();
    sizzle.buffer = this.crackNoiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3200 * pitchVar, startAt);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(5800 * pitchVar, startAt);
    bp.Q.setValueAtTime(0.9, startAt);

    const sizzleGain = ctx.createGain();
    sizzleGain.gain.setValueAtTime(0.001, startAt);
    sizzleGain.gain.linearRampToValueAtTime(0.24, startAt + 0.008);
    sizzleGain.gain.exponentialRampToValueAtTime(0.07, startAt + 0.09);
    sizzleGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.30);

    sizzle.connect(hp);
    hp.connect(bp);
    bp.connect(sizzleGain);
    sizzleGain.connect(flareBus);
    sizzle.start(startAt, Math.random() * 0.7, 0.34);
  }

  /**
   * Multi-stage cinematic shockwave explosion tailored by impact type:
   * - 'air_kill': Supersonic shockwave crack + deep sub-bass drop + turbulent fireball + shrapnel tail.
   * - 'ground_impact': Massive earth-shaking detonation with extended low-end rumble & valley thunder.
   * - 'missile_impact': Crisp, tight high-explosive warhead blast.
   */
  public playExplosion(
    worldPos?: THREE.Vector3,
    variant: ExplosionSoundVariant = 'air_kill'
  ) {
    if (
      !this.isAudioActive() ||
      !this.ctx ||
      !this.whiteNoiseBuffer ||
      !this.pinkNoiseBuffer ||
      !this.crackNoiseBuffer
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Slight throttle to avoid overlapping blasts phase-clipping on the exact same millisecond
    if (now - this.lastExplosionTime < 0.05) return;
    this.lastExplosionTime = now;

    const isGround = variant === 'ground_impact';
    const isMissile = variant === 'missile_impact';
    const refDist = isMissile ? 85 : 125;
    const spatial = this.computeSpatial(worldPos, refDist);
    const startAt = now + spatial.delaySec;
    const pitchVar = 0.88 + Math.random() * 0.24;

    const expBus = ctx.createGain();
    expBus.gain.setValueAtTime(isMissile ? 0.78 : isGround ? 1.15 : 1.02, startAt);

    // Master explosion bus soft saturation glues the noise peak & fireball crunch together
    const busShaper = ctx.createWaveShaper();
    busShaper.curve = this.softSatCurve;

    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.setValueAtTime(spatial.airCutoff, startAt);

    expBus.connect(busShaper);
    busShaper.connect(airLp);
    this.connectSpatialOutput(airLp, spatial, isGround ? 1.55 : isMissile ? 0.95 : 1.35, 'explosions');

    const totalDur = isGround ? 2.25 : isMissile ? 0.95 : 1.85;

    // Layer 1: Violent distorted broadband noise peak (eliminates any "kick drum" tone; sounds like a real blast rip!)
    const peakNoise = ctx.createBufferSource();
    peakNoise.buffer = this.whiteNoiseBuffer;
    peakNoise.loop = true;

    const peakPreGain = ctx.createGain();
    peakPreGain.gain.setValueAtTime(2.6, startAt);

    const peakCrunch = ctx.createWaveShaper();
    peakCrunch.curve = this.crunchSatCurve;

    const peakBp = ctx.createBiquadFilter();
    peakBp.type = 'bandpass';
    peakBp.frequency.setValueAtTime((isMissile ? 1950 : 1450) * pitchVar, startAt);
    peakBp.frequency.exponentialRampToValueAtTime(260, startAt + (isMissile ? 0.24 : 0.42));
    peakBp.Q.setValueAtTime(0.55, startAt);

    const peakGain = ctx.createGain();
    peakGain.gain.setValueAtTime(0.001, startAt);
    peakGain.gain.linearRampToValueAtTime(isMissile ? 0.76 : 0.92, startAt + 0.002);
    peakGain.gain.exponentialRampToValueAtTime(isMissile ? 0.16 : 0.28, startAt + 0.085);
    peakGain.gain.exponentialRampToValueAtTime(0.001, startAt + (isMissile ? 0.28 : 0.46));

    peakNoise.connect(peakPreGain);
    peakPreGain.connect(peakCrunch);
    peakCrunch.connect(peakBp);
    peakBp.connect(peakGain);
    peakGain.connect(expBus);
    peakNoise.start(startAt, Math.random() * 1.5, 0.5);

    // Layer 2: Snare-like supersonic shockwave whip/crack overlay right on top of the peak
    // (plus a tiny 22ms secondary fuel-ignition tear on aircraft kills for a fierce "KRA-KOOOM!")
    const crackTimes = isMissile ? [0] : [0, 0.022 + Math.random() * 0.012];
    for (let c = 0; c < crackTimes.length; c++) {
      const ct = startAt + crackTimes[c];
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = this.crackNoiseBuffer;

      const crackHp = ctx.createBiquadFilter();
      crackHp.type = 'highpass';
      crackHp.frequency.setValueAtTime((c === 0 ? 1350 : 900) * pitchVar, ct);

      const crackPeak = ctx.createBiquadFilter();
      crackPeak.type = 'peaking';
      crackPeak.frequency.setValueAtTime((c === 0 ? 3100 : 2100) * pitchVar, ct);
      crackPeak.Q.setValueAtTime(1.1, ct);
      crackPeak.gain.setValueAtTime(9.0, ct);

      const crackDist = ctx.createWaveShaper();
      crackDist.curve = this.heavySatCurve;

      const crackGain = ctx.createGain();
      const lvl = c === 0 ? (isMissile ? 0.62 : 0.74) : 0.52;
      crackGain.gain.setValueAtTime(0.001, ct);
      crackGain.gain.linearRampToValueAtTime(lvl, ct + 0.0015);
      crackGain.gain.exponentialRampToValueAtTime(0.001, ct + (c === 0 ? 0.13 : 0.22));

      crackSrc.connect(crackHp);
      crackHp.connect(crackPeak);
      crackPeak.connect(crackDist);
      crackDist.connect(crackGain);
      crackGain.connect(expBus);
      crackSrc.start(ct, Math.random() * 0.6, 0.26);
    }

    // Layer 3: Felt sub-bass air pressure wave ONLY (soft attack, starts low at 58 Hz so it never sounds like a kick drum)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime((isGround ? 54 : isMissile ? 64 : 58) * pitchVar, startAt);
    subOsc.frequency.exponentialRampToValueAtTime(
      isGround ? 19 : isMissile ? 28 : 22,
      startAt + (isGround ? 0.75 : isMissile ? 0.30 : 0.58)
    );

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, startAt);
    subGain.gain.linearRampToValueAtTime(isGround ? 0.38 : isMissile ? 0.22 : 0.30, startAt + 0.028);
    subGain.gain.exponentialRampToValueAtTime(
      0.001,
      startAt + (isGround ? 0.90 : isMissile ? 0.35 : 0.70)
    );

    subOsc.connect(subGain);
    subGain.connect(expBus);
    subOsc.start(startAt);
    subOsc.stop(startAt + (isGround ? 0.95 : isMissile ? 0.38 : 0.74));

    // Layer 4: Overdriven roaring fireball & thunderous pressure wave (heavy-saturated pink noise + turbulent flutter)
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.pinkNoiseBuffer;
    bodySrc.loop = true;

    const bodyDrive = ctx.createGain();
    bodyDrive.gain.setValueAtTime(2.2, startAt);

    const bodyShaper = ctx.createWaveShaper();
    bodyShaper.curve = this.heavySatCurve;

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.Q.setValueAtTime(1.15, startAt);
    bodyFilter.frequency.setValueAtTime((isMissile ? 2400 : 2100) * pitchVar, startAt);
    bodyFilter.frequency.exponentialRampToValueAtTime(
      isGround ? 65 : 90,
      startAt + totalDur * 0.85
    );

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.001, startAt);
    bodyGain.gain.linearRampToValueAtTime(isGround ? 0.88 : isMissile ? 0.56 : 0.78, startAt + 0.015);
    bodyGain.gain.exponentialRampToValueAtTime(
      isGround ? 0.32 : 0.20,
      startAt + totalDur * 0.34
    );
    bodyGain.gain.exponentialRampToValueAtTime(0.001, startAt + totalDur);

    // Turbulent roaring flame amplitude flutter
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(13 + Math.random() * 8, startAt);
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(0.14, startAt);
    lfo.connect(lfoDepth);
    lfoDepth.connect(bodyGain.gain);
    lfo.start(startAt);
    lfo.stop(startAt + totalDur);

    bodySrc.connect(bodyDrive);
    bodyDrive.connect(bodyShaper);
    bodyShaper.connect(bodyFilter);
    bodyFilter.connect(bodyGain);
    bodyGain.connect(expBus);
    bodySrc.start(startAt, Math.random() * 1.6, totalDur + 0.05);

    // Layer 5: Secondary crackling debris / burning shrapnel tail (for full aircraft blasts)
    if (!isMissile) {
      const debris = ctx.createBufferSource();
      debris.buffer = this.crackNoiseBuffer;
      debris.loop = true;

      const debrisBp = ctx.createBiquadFilter();
      debrisBp.type = 'bandpass';
      debrisBp.frequency.setValueAtTime(isGround ? 880 : 1450, startAt + 0.06);
      debrisBp.frequency.exponentialRampToValueAtTime(360, startAt + totalDur * 0.78);
      debrisBp.Q.setValueAtTime(1.4, startAt);

      const debrisGain = ctx.createGain();
      debrisGain.gain.setValueAtTime(0.001, startAt + 0.04);
      debrisGain.gain.linearRampToValueAtTime(0.28, startAt + 0.12);
      debrisGain.gain.exponentialRampToValueAtTime(0.001, startAt + totalDur * 0.72);

      debris.connect(debrisBp);
      debrisBp.connect(debrisGain);
      debrisGain.connect(expBus);
      debris.start(startAt + 0.04, Math.random() * 0.6, totalDur * 0.74);
    }
  }
}

function clampVol(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1.5, value));
}

export const soundManager = new SoundEngine();
