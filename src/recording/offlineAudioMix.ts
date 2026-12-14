import * as THREE from 'three';
import { RadioFxConfig } from '../audio/RadioComms';
import { SfxVolumeConfig } from '../audio/SoundEffects';
import { RadioTeam } from '../audio/radioCatalog';
import { SoundEffectEvent } from '../simulation/types';

export interface RecordedOfflineSfxEvent {
  timeSec: number;
  fx: SoundEffectEvent;
  camPos: THREE.Vector3;
  camRight: THREE.Vector3;
}

export interface RecordedOfflineRadioEvent {
  timeSec: number;
  clipId: string;
  displayTeam: RadioTeam;
  lowCutHz: number;
  highCutHz: number;
}

export interface OfflineAudioMixOptions {
  songBuffer: AudioBuffer | null;
  durationSec: number;
  songVolume: number;
  fadeInSec: number;
  fadeOutSec: number;
  sfxVolume: SfxVolumeConfig;
  radioConfig: RadioFxConfig;
  sfxEvents: RecordedOfflineSfxEvent[];
  radioEvents: RecordedOfflineRadioEvent[];
  radioBuffers: Map<string, AudioBuffer>;
  sampleRate?: number;
}

/**
 * Renders the complete stereo soundtrack for an offline Process Render using OfflineAudioContext:
 * - Decoded user song track at configured songVolume
 * - Synthesized spatial combat SFX (engines, gun bursts, missile launches, flare pops, explosions)
 *   honoring Master, Engines, Weapons, and Explosions sliders
 * - Triggered tactical radio callouts with VHF bandpass filtering & Radio volume
 * - Master fade-in / fade-out envelope + soft compressor limiter
 */
export async function renderOfflineAudioMix(
  options: OfflineAudioMixOptions
): Promise<AudioBuffer> {
  const sampleRate = options.sampleRate ?? 48000;
  const totalSamples = Math.max(sampleRate, Math.ceil(options.durationSec * sampleRate));
  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-3.0, 0);
  limiter.knee.setValueAtTime(10.0, 0);
  limiter.ratio.setValueAtTime(8.0, 0);
  limiter.attack.setValueAtTime(0.002, 0);
  limiter.release.setValueAtTime(0.15, 0);

  const masterFade = ctx.createGain();
  applyAudioFadeEnvelope(
    masterFade.gain,
    options.durationSec,
    options.fadeInSec,
    options.fadeOutSec
  );

  masterFade.connect(limiter);
  limiter.connect(ctx.destination);

  // 1. Song Track
  if (options.songBuffer && options.songVolume > 0.001) {
    const songSrc = ctx.createBufferSource();
    songSrc.buffer = options.songBuffer;
    const songGain = ctx.createGain();
    songGain.gain.setValueAtTime(options.songVolume, 0);
    songSrc.connect(songGain);
    songGain.connect(masterFade);
    songSrc.start(0, 0, Math.min(options.songBuffer.duration, options.durationSec));
  }

  // 2. Offline Procedural Combat SFX
  const sfxMaster = options.sfxVolume.master;
  if (sfxMaster > 0.001) {
    const sfxBus = ctx.createGain();
    sfxBus.gain.setValueAtTime(0.68 * sfxMaster, 0);

    const sfxComp = ctx.createDynamicsCompressor();
    sfxComp.threshold.setValueAtTime(-14, 0);
    sfxComp.knee.setValueAtTime(16, 0);
    sfxComp.ratio.setValueAtTime(6.0, 0);
    sfxComp.attack.setValueAtTime(0.003, 0);
    sfxComp.release.setValueAtTime(0.18, 0);
    sfxComp.connect(sfxBus);
    sfxBus.connect(masterFade);

    const { white, pink, crack } = createOfflineNoiseBuffers(ctx);

    // Continuous subtle jet turbine & afterburner ambience bed
    if (options.sfxVolume.engines > 0.001) {
      const engGain = ctx.createGain();
      engGain.gain.setValueAtTime(0.075 * options.sfxVolume.engines, 0);
      const bedLp = ctx.createBiquadFilter();
      bedLp.type = 'lowpass';
      bedLp.frequency.setValueAtTime(240, 0);
      bedLp.Q.setValueAtTime(1.2, 0);

      const rumble = ctx.createBufferSource();
      rumble.buffer = pink;
      rumble.loop = true;
      rumble.connect(bedLp);
      bedLp.connect(engGain);
      engGain.connect(sfxComp);
      rumble.start(0, 0, options.durationSec);
    }

    let lastGunT = -1;
    let lastExpT = -1;
    const tmp = new THREE.Vector3();

    for (const item of options.sfxEvents) {
      const t = item.timeSec;
      if (t < 0 || t >= options.durationSec - 0.05) continue;

      const fx = item.fx;
      const isExplosion = fx.kind === 'explosion';
      const catGain = isExplosion ? options.sfxVolume.explosions : options.sfxVolume.weapons;
      if (catGain <= 0.001) continue;

      if (fx.kind === 'gun_burst') {
        if (t - lastGunT < 0.08) continue;
        lastGunT = t;
      }
      if (fx.kind === 'explosion') {
        if (t - lastExpT < 0.05) continue;
        lastExpT = t;
      }

      tmp.subVectors(fx.position, item.camPos);
      const dist = Math.max(1.0, tmp.length());
      const dir = tmp.divideScalar(dist);
      const pan = Math.max(-0.9, Math.min(0.9, dir.dot(item.camRight)));
      const refDist = fx.kind === 'explosion' ? 115 : 80;
      const spatialGain = Math.max(0.1, Math.min(1.0, 1.0 / (1.0 + Math.pow(dist / refDist, 1.35))));

      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, t);
      const outGain = ctx.createGain();
      outGain.gain.setValueAtTime(spatialGain * catGain, t);
      outGain.connect(panner);
      panner.connect(sfxComp);

      if (fx.kind === 'gun_burst') {
        const src = ctx.createBufferSource();
        src.buffer = crack;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1600, t);
        bp.Q.setValueAtTime(1.3, t);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.32, t + 0.01);
        env.gain.exponentialRampToValueAtTime(0.001, Math.min(options.durationSec, t + 0.24));
        src.connect(bp);
        bp.connect(env);
        env.connect(outGain);
        src.start(t, Math.random() * 0.4, 0.25);
      } else if (fx.kind === 'missile_launch') {
        const src = ctx.createBufferSource();
        src.buffer = white;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(900, t);
        bp.frequency.exponentialRampToValueAtTime(2800, t + 0.14);
        bp.frequency.exponentialRampToValueAtTime(750, Math.min(options.durationSec, t + 0.65));
        bp.Q.setValueAtTime(1.3, t);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.42, t + 0.035);
        env.gain.exponentialRampToValueAtTime(0.001, Math.min(options.durationSec, t + 0.72));
        src.connect(bp);
        bp.connect(env);
        env.connect(outGain);
        src.start(t, Math.random() * 0.8, 0.75);
      } else if (fx.kind === 'flare_pop') {
        const src = ctx.createBufferSource();
        src.buffer = crack;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(3600, t);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.24, t + 0.008);
        env.gain.exponentialRampToValueAtTime(0.001, Math.min(options.durationSec, t + 0.26));
        src.connect(hp);
        hp.connect(env);
        env.connect(outGain);
        src.start(t, Math.random() * 0.4, 0.28);
      } else if (fx.kind === 'explosion') {
        const isGround = fx.variant === 'ground_impact';
        const isMissile = fx.variant === 'missile_impact';
        const dur = isGround ? 1.9 : isMissile ? 0.85 : 1.55;
        const endT = Math.min(options.durationSec, t + dur);

        const body = ctx.createBufferSource();
        body.buffer = pink;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(isMissile ? 2200 : 1850, t);
        lp.frequency.exponentialRampToValueAtTime(85, endT);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(isGround ? 0.92 : isMissile ? 0.56 : 0.82, t + 0.015);
        env.gain.exponentialRampToValueAtTime(0.001, endT);
        body.connect(lp);
        lp.connect(env);
        env.connect(outGain);
        body.start(t, Math.random() * 0.8, Math.max(0.05, endT - t));

        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(isGround ? 56 : 60, t);
        sub.frequency.exponentialRampToValueAtTime(22, Math.min(options.durationSec, t + 0.55));
        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.001, t);
        subGain.gain.linearRampToValueAtTime(isGround ? 0.36 : 0.26, t + 0.025);
        subGain.gain.exponentialRampToValueAtTime(0.001, Math.min(options.durationSec, t + 0.65));
        sub.connect(subGain);
        subGain.connect(outGain);
        sub.start(t);
        sub.stop(Math.min(options.durationSec, t + 0.68));
      }
    }
  }

  // 3. Offline Radio Comms Track
  if (
    options.radioConfig.enabled &&
    options.radioConfig.volume > 0.001 &&
    options.radioEvents.length > 0
  ) {
    const radioBus = ctx.createGain();
    radioBus.gain.setValueAtTime(Math.min(1.5, options.radioConfig.volume), 0);
    radioBus.connect(masterFade);

    for (const rev of options.radioEvents) {
      const buf = options.radioBuffers.get(rev.clipId);
      if (!buf || rev.timeSec < 0 || rev.timeSec >= options.durationSec - 0.1) continue;

      const src = ctx.createBufferSource();
      src.buffer = buf;

      const panner = ctx.createStereoPanner();
      const pan = rev.displayTeam === 'orange' ? -0.18 : rev.displayTeam === 'purple' ? 0.18 : 0;
      panner.pan.setValueAtTime(pan, rev.timeSec);
      panner.connect(radioBus);

      if (options.radioConfig.fxEnabled) {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(rev.lowCutHz, rev.timeSec);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(rev.highCutHz, rev.timeSec);
        const presence = ctx.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.setValueAtTime(1680, rev.timeSec);
        presence.gain.setValueAtTime(options.radioConfig.presenceDb * 0.75, rev.timeSec);

        src.connect(hp);
        hp.connect(lp);
        lp.connect(presence);
        presence.connect(panner);
      } else {
        src.connect(panner);
      }

      const playDur = Math.min(buf.duration, Math.max(0.05, options.durationSec - rev.timeSec));
      src.start(rev.timeSec, 0, playDur);
    }
  }

  return ctx.startRendering();
}

export function applyAudioFadeEnvelope(
  gainParam: AudioParam,
  durationSec: number,
  fadeInSec: number,
  fadeOutSec: number,
  startOffsetSec: number = 0
): void {
  const safeIn = Math.max(0, Math.min(durationSec * 0.48, fadeInSec));
  const safeOut = Math.max(0, Math.min(durationSec * 0.48, fadeOutSec));
  const fadeOutStart = Math.max(safeIn, durationSec - safeOut);

  if (safeIn > 0.01) {
    gainParam.setValueAtTime(0.0001, startOffsetSec);
    gainParam.linearRampToValueAtTime(1.0, startOffsetSec + safeIn);
  } else {
    gainParam.setValueAtTime(1.0, startOffsetSec);
  }

  if (safeOut > 0.01) {
    gainParam.setValueAtTime(1.0, startOffsetSec + fadeOutStart);
    gainParam.linearRampToValueAtTime(0.0001, startOffsetSec + durationSec);
  }
}

function createOfflineNoiseBuffers(ctx: BaseAudioContext): {
  white: AudioBuffer;
  pink: AudioBuffer;
  crack: AudioBuffer;
} {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 2.0);
  const white = ctx.createBuffer(2, len, sr);
  const pink = ctx.createBuffer(2, len, sr);
  const crackLen = Math.floor(sr * 1.0);
  const crack = ctx.createBuffer(2, crackLen, sr);

  for (let ch = 0; ch < 2; ch++) {
    const wData = white.getChannelData(ch);
    const pData = pink.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      wData[i] = w;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.153852;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.13;
      b6 = w * 0.115926;
    }

    const cData = crack.getChannelData(ch);
    for (let i = 0; i < crackLen; i++) {
      const raw = Math.random() * 2 - 1;
      cData[i] = Math.sign(raw) * Math.pow(Math.abs(raw), 0.55);
    }
  }

  return { white, pink, crack };
}
