import { CombatEvent, JetModelPreset, Team } from '../simulation/types';
import { isQueadluunRauJet } from '../graphics/loaders/modelCatalog';
import {
  getClipUrl,
  getJetDisplayCallsign,
  mapJetIdToSpeaker,
  RADIO_CATALOG,
  RADIO_CATALOG_BY_ID,
  RADIO_SPEAKERS,
  RadioClipDefinition,
  RadioEventCategory,
  RadioSpeakerId,
  RadioTeam,
} from './radioCatalog';
import { soundManager } from './SoundEffects';

export type ChatterDensity = 'quiet' | 'tactical' | 'intense';

export interface RadioFxConfig {
  enabled: boolean;
  fxEnabled: boolean;
  volume: number; // 0.0 .. 1.4
  drive: number; // 0.0 .. 1.0 (transceiver overdrive / headset grit)
  lowCutHz: number; // 150 .. 700 Hz
  highCutHz: number; // 1800 .. 4500 Hz
  presenceDb: number; // 0 .. 12 dB at ~1.65 kHz
  staticLevel: number; // 0.0 .. 1.0
  squelchLevel: number; // 0.0 .. 1.0
  rogerBeep: boolean;
  chatterDensity: ChatterDensity;
}

export interface ActiveRadioTransmission {
  clip: RadioClipDefinition;
  displayCallsign: string;
  displayTeam: RadioTeam;
  startedAt: number;
  durationMs: number;
  isAudition: boolean;
}

export interface ClipDiskStatus {
  id: string;
  filename: string;
  exists: boolean;
  sizeBytes: number;
}

export const DEFAULT_RADIO_FX_CONFIG: RadioFxConfig = {
  enabled: true,
  fxEnabled: true,
  volume: 0.85,
  drive: 0.52,
  lowCutHz: 380,
  highCutHz: 2850,
  presenceDb: 6.5,
  staticLevel: 0.34,
  squelchLevel: 0.58,
  rogerBeep: true,
  chatterDensity: 'tactical',
};

const STORAGE_KEY = 'aerocombat_radio_fx_v1';

interface QueuedTransmission {
  clip: RadioClipDefinition;
  displayCallsign: string;
  displayTeam: RadioTeam;
  queuedAt: number;
}

/**
 * Tactical Aviation Radio Communications Engine:
 * - Loads pre-generated Gemini TTS .wav clips from /public/comm/ (zero browser speechSynthesis fallback).
 * - Applies real-time Web Audio VHF/UHF military transceiver DSP:
 *     PTT mic click -> 24dB/oct narrow-band bandpass -> cockpit presence EQ ->
 *     asymmetric transceiver clipping -> speech-gated carrier static/crackle ->
 *     closing VHF squelch burst + optional Roger beep.
 * - Half-duplex single-channel radio queue with priority preemption, anti-spam pacing,
 *   and no-repeat variation selection across all dogfight events.
 */
class RadioCommsManager {
  private config: RadioFxConfig;
  private bufferCache = new Map<string, AudioBuffer>();
  private loadingBuffers = new Map<string, Promise<AudioBuffer | null>>();
  private availableClipIds = new Set<string>();
  private clipSizes = new Map<string, number>();

  // Pre-baked noise buffers for zero-allocation static & squelch synthesis
  private noiseCtx: AudioContext | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private crackleBuffer: AudioBuffer | null = null;

  // Half-duplex radio queue & playback tracking
  private isTransmitting = false;
  private activePriority: 1 | 2 | 3 = 1;
  private activeEndTimer: number | null = null;
  private activeSourceNodes: AudioNode[] = [];
  private activeStopFns: Array<() => void> = [];
  private queued: QueuedTransmission | null = null;
  private lastTransmissionEndMs = 0;
  private lastCategoryPlayMs = new Map<RadioEventCategory, number>();
  private lastPlayedClipByCategory = new Map<RadioEventCategory, string>();

  // Active squadron airframe presets & respawn model cycles (determines Meltrandi voice set)
  private orangeModelPreset: JetModelPreset = 'procedural';
  private purpleModelPreset: JetModelPreset = 'procedural';
  private jetModelCycles = new Map<string, number>();

  // Reactive listeners for HUD radio banner & Comms Studio panel
  private activeTransmission: ActiveRadioTransmission | null = null;
  private activeOutputBus: GainNode | null = null;
  private transmissionListeners = new Set<(tx: ActiveRadioTransmission | null) => void>();
  private statusListeners = new Set<(readyCount: number, totalCount: number) => void>();
  private configListeners = new Set<(cfg: RadioFxConfig) => void>();

  constructor() {
    this.config = this.loadSavedConfig();
  }

  private loadSavedConfig(): RadioFxConfig {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_RADIO_FX_CONFIG };
      const parsed = JSON.parse(raw) as Partial<RadioFxConfig>;
      return {
        ...DEFAULT_RADIO_FX_CONFIG,
        ...parsed,
      };
    } catch {
      return { ...DEFAULT_RADIO_FX_CONFIG };
    }
  }

  public getConfig(): RadioFxConfig {
    return { ...this.config };
  }

  public setTeamModelPresets(orangePreset: JetModelPreset, purplePreset: JetModelPreset) {
    this.orangeModelPreset = orangePreset;
    this.purpleModelPreset = purplePreset;
  }

  private getTeamForJetId(jetId?: string, fallbackTeam: Team = 'orange'): Team {
    if (jetId?.startsWith('orange_')) return 'orange';
    if (jetId?.startsWith('purple_')) return 'purple';
    return fallbackTeam;
  }

  private resolveJetSpeaker(
    jetId: string,
    fallbackTeam: Team
  ): {
    speaker: RadioSpeakerId;
    displayCallsign: string;
    displayTeam: RadioTeam;
    isMeltrandi: boolean;
  } {
    const team = this.getTeamForJetId(jetId, fallbackTeam);
    const preset = team === 'orange' ? this.orangeModelPreset : this.purpleModelPreset;
    const cycle = this.jetModelCycles.get(jetId) ?? 0;
    const isMeltrandi = isQueadluunRauJet(jetId, team, preset, cycle);
    return {
      speaker: mapJetIdToSpeaker(jetId, isMeltrandi),
      displayCallsign: getJetDisplayCallsign(jetId, isMeltrandi),
      displayTeam: team,
      isMeltrandi,
    };
  }

  public updateConfig(patch: Partial<RadioFxConfig>) {
    this.config = { ...this.config, ...patch };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      // Ignore storage quota errors
    }
    if (this.activeOutputBus && soundManager.getAudioContext()) {
      const ctx = soundManager.getAudioContext()!;
      const masterRadioGain = Math.max(0, Math.min(1.5, this.config.volume));
      this.activeOutputBus.gain.setTargetAtTime(masterRadioGain, ctx.currentTime, 0.025);
    }
    for (const fn of this.configListeners) {
      fn({ ...this.config });
    }
    if (!this.config.enabled && this.isTransmitting && !this.activeTransmission?.isAudition) {
      this.stopCurrentTransmission();
    }
  }

  public resetConfig(): RadioFxConfig {
    this.config = { ...DEFAULT_RADIO_FX_CONFIG };
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    for (const fn of this.configListeners) {
      fn({ ...this.config });
    }
    return this.getConfig();
  }

  public subscribeConfig(listener: (cfg: RadioFxConfig) => void): () => void {
    this.configListeners.add(listener);
    listener({ ...this.config });
    return () => {
      this.configListeners.delete(listener);
    };
  }

  public subscribeTransmission(
    listener: (tx: ActiveRadioTransmission | null) => void
  ): () => void {
    this.transmissionListeners.add(listener);
    listener(this.activeTransmission);
    return () => {
      this.transmissionListeners.delete(listener);
    };
  }

  public subscribeStatus(
    listener: (readyCount: number, totalCount: number) => void
  ): () => void {
    this.statusListeners.add(listener);
    listener(this.availableClipIds.size, RADIO_CATALOG.length);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private notifyTransmission(tx: ActiveRadioTransmission | null) {
    this.activeTransmission = tx;
    for (const fn of this.transmissionListeners) {
      fn(tx);
    }
  }

  private notifyStatus() {
    const ready = this.availableClipIds.size;
    const total = RADIO_CATALOG.length;
    for (const fn of this.statusListeners) {
      fn(ready, total);
    }
  }

  public isClipReady(clipId: string): boolean {
    return this.availableClipIds.has(clipId);
  }

  public getClipSizeBytes(clipId: string): number {
    return this.clipSizes.get(clipId) ?? 0;
  }

  public getReadyCounts(): { readyCount: number; totalCount: number } {
    return {
      readyCount: this.availableClipIds.size,
      totalCount: RADIO_CATALOG.length,
    };
  }

  /**
   * Queries `/api/comm/status` to discover which generated WAV files exist in `public/comm/`
   * and updates the ready manifest.
   */
  public async refreshStatus(): Promise<ClipDiskStatus[]> {
    try {
      const res = await fetch('/api/comm/status', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { clips: ClipDiskStatus[] };
      this.availableClipIds.clear();
      this.clipSizes.clear();
      for (const c of data.clips) {
        if (c.exists) {
          this.availableClipIds.add(c.id);
          this.clipSizes.set(c.id, c.sizeBytes);
        }
      }
      this.notifyStatus();
      return data.clips;
    } catch {
      // Fallback: static hosting without API route — probe catalog cleanly in background
      return RADIO_CATALOG.map((clip) => ({
        id: clip.id,
        filename: clip.filename,
        exists: this.availableClipIds.has(clip.id),
        sizeBytes: this.clipSizes.get(clip.id) ?? 0,
      }));
    }
  }

  public markClipGenerated(clipId: string, sizeBytes: number) {
    this.availableClipIds.add(clipId);
    this.clipSizes.set(clipId, sizeBytes);
    // Invalidate decoded buffer cache so regenerated audio plays fresh immediately
    this.bufferCache.delete(clipId);
    this.loadingBuffers.delete(clipId);
    this.notifyStatus();
  }

  private ensureNoiseBuffers(ctx: AudioContext) {
    if (this.noiseCtx === ctx && this.whiteNoiseBuffer && this.crackleBuffer) return;
    this.noiseCtx = ctx;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.5);

    const white = ctx.createBuffer(1, len, sr);
    const wData = white.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this.whiteNoiseBuffer = white;

    const crackle = ctx.createBuffer(1, len, sr);
    const cData = crackle.getChannelData(0);
    for (let i = 0; i < len; i++) {
      // Sparse sharp static pops & VHF carrier interference ticks
      const r = Math.random();
      if (r < 0.008) {
        cData[i] = (Math.random() * 2 - 1) * 0.95;
      } else if (r < 0.04) {
        cData[i] = (Math.random() * 2 - 1) * 0.25;
      } else {
        cData[i] = (Math.random() * 2 - 1) * 0.035;
      }
    }
    this.crackleBuffer = crackle;
  }

  private createRadioSaturationCurve(driveNorm: number): Float32Array<ArrayBuffer> {
    const samples = 512;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    const drive = 1.15 + Math.max(0, Math.min(1, driveNorm)) * 11.5;
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      // Slight asymmetry emulates military carbon/oxygen-mask mic & transceiver limiter clipping
      const biased = x + 0.07 * driveNorm * x * x;
      curve[i] = Math.tanh(biased * drive) / norm;
    }
    return curve;
  }

  /**
   * Preloads all ready WAV clips for deterministic offline video audio mixing.
   */
  public async preloadReadyClips(ctx: BaseAudioContext): Promise<Map<string, AudioBuffer>> {
    const ready = RADIO_CATALOG.filter((c) => this.availableClipIds.has(c.id));
    const out = new Map<string, AudioBuffer>();
    await Promise.all(
      ready.map(async (clip) => {
        const buf = await this.loadAudioBuffer(clip, ctx);
        if (buf) out.set(clip.id, buf);
      })
    );
    return out;
  }

  /**
   * Resolves a ready radio clip & team speaker for a combat event without playing it immediately
   * (used by offline process renderer to schedule radio comms into OfflineAudioContext).
   */
  public resolveClipForEvent(event: CombatEvent): {
    clip: RadioClipDefinition;
    displayTeam: RadioTeam;
  } | null {
    if (!this.config.enabled || this.config.volume <= 0.001 || this.availableClipIds.size === 0) {
      return null;
    }

    let category: RadioEventCategory;
    let preferredSpeaker: RadioSpeakerId;
    let displayTeam: RadioTeam;
    let isMeltrandi = false;

    if (event.type === 'missile_launch') {
      category = 'missile_launch';
      const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
      preferredSpeaker = resolved.speaker;
      displayTeam = resolved.displayTeam;
      isMeltrandi = resolved.isMeltrandi;
    } else if (event.type === 'gun_burst') {
      category = 'gun_burst';
      const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
      preferredSpeaker = resolved.speaker;
      displayTeam = resolved.displayTeam;
      isMeltrandi = resolved.isMeltrandi;
      if (this.config.chatterDensity !== 'intense' && Math.random() > 0.55) return null;
    } else if (event.type === 'flare_deployed') {
      category = 'flare_deployed';
      const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
      preferredSpeaker = resolved.speaker;
      displayTeam = resolved.displayTeam;
      isMeltrandi = resolved.isMeltrandi;
      if (Math.random() > 0.52) return null;
    } else if (event.type === 'kill_shot' || (event.type === 'destroyed' && event.targetId)) {
      if (Math.random() < 0.44 && event.targetId) {
        category = 'mayday';
        const resolved = this.resolveJetSpeaker(event.targetId, event.team);
        preferredSpeaker = resolved.speaker;
        displayTeam = resolved.displayTeam;
        isMeltrandi = resolved.isMeltrandi;
      } else {
        category = 'kill_air';
        if (Math.random() < 0.25) {
          preferredSpeaker = 'awacs';
          displayTeam = 'awacs';
        } else {
          const shooterFallback: Team = event.team === 'orange' ? 'purple' : 'orange';
          const resolved = this.resolveJetSpeaker(event.sourceId, shooterFallback);
          preferredSpeaker = resolved.speaker;
          displayTeam = resolved.displayTeam;
          isMeltrandi = resolved.isMeltrandi;
        }
      }
    } else if (event.type === 'destroyed') {
      category = 'ground_impact';
      preferredSpeaker = 'awacs';
      displayTeam = 'awacs';
    } else if (event.type === 'respawn') {
      category = 'respawn';
      if (Math.random() < 0.3) {
        preferredSpeaker = 'awacs';
        displayTeam = 'awacs';
      } else {
        const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
        preferredSpeaker = resolved.speaker;
        displayTeam = resolved.displayTeam;
        isMeltrandi = resolved.isMeltrandi;
      }
    } else {
      return null;
    }

    const clip = this.selectVariation(category, preferredSpeaker, isMeltrandi);
    if (!clip) return null;
    if (clip.speakerId === 'awacs') {
      displayTeam = 'awacs';
    }
    return { clip, displayTeam };
  }

  private async loadAudioBuffer(clip: RadioClipDefinition, ctx: BaseAudioContext): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(clip.id);
    if (cached) return cached;

    const pending = this.loadingBuffers.get(clip.id);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const res = await fetch(`${getClipUrl(clip.filename)}?v=${this.clipSizes.get(clip.id) ?? 1}`, {
          cache: 'no-store',
        });
        if (!res.ok) return null;
        const arrayBuf = await res.arrayBuffer();
        if (arrayBuf.byteLength <= 44) return null;
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        this.bufferCache.set(clip.id, decoded);
        this.availableClipIds.add(clip.id);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loadingBuffers.delete(clip.id);
      }
    })();

    this.loadingBuffers.set(clip.id, promise);
    return promise;
  }

  /**
   * Stops any active radio transmission cleanly (used on priority preemption or mute/disable).
   */
  public stopCurrentTransmission() {
    if (this.activeEndTimer !== null) {
      window.clearTimeout(this.activeEndTimer);
      this.activeEndTimer = null;
    }
    for (const stopFn of this.activeStopFns) {
      try {
        stopFn();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeStopFns = [];
    for (const node of this.activeSourceNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.activeSourceNodes = [];
    this.activeOutputBus = null;
    this.isTransmitting = false;
    this.notifyTransmission(null);
  }

  /**
   * Maps simulation combat events to varied tactical radio callouts.
   */
  public handleCombatEvent(event: CombatEvent) {
    if (event.type === 'respawn' && event.sourceId) {
      this.jetModelCycles.set(
        event.sourceId,
        (this.jetModelCycles.get(event.sourceId) ?? 0) + 1
      );
    }
    if (!this.config.enabled || !soundManager.isPlaybackAllowed()) return;
    if (this.availableClipIds.size === 0) return;

    const nowMs = performance.now();
    const minGapMs =
      this.config.chatterDensity === 'quiet'
        ? 5400
        : this.config.chatterDensity === 'intense'
          ? 1250
          : 2800;

    let category: RadioEventCategory;
    let preferredSpeaker: RadioSpeakerId;
    let displayCallsign: string;
    let displayTeam: RadioTeam;
    let isMeltrandi = false;

    if (event.type === 'missile_launch') {
      category = 'missile_launch';
      const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
      preferredSpeaker = resolved.speaker;
      displayCallsign = resolved.displayCallsign;
      displayTeam = resolved.displayTeam;
      isMeltrandi = resolved.isMeltrandi;
    } else if (event.type === 'gun_burst') {
      category = 'gun_burst';
      const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
      preferredSpeaker = resolved.speaker;
      displayCallsign = resolved.displayCallsign;
      displayTeam = resolved.displayTeam;
      isMeltrandi = resolved.isMeltrandi;
      // Guns fire frequently in close furballs — keep gun chatter tactical rather than every burst
      if (this.config.chatterDensity !== 'intense' && Math.random() > 0.55) return;
    } else if (event.type === 'flare_deployed') {
      category = 'flare_deployed';
      const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
      preferredSpeaker = resolved.speaker;
      displayCallsign = resolved.displayCallsign;
      displayTeam = resolved.displayTeam;
      isMeltrandi = resolved.isMeltrandi;
      // Flares emit on the same tick as missile_launch — give a 50% chance to avoid instant collision
      if (Math.random() > 0.52) return;
    } else if (event.type === 'kill_shot' || (event.type === 'destroyed' && event.targetId)) {
      // Air-to-air kill: mix triumphant shooter/AWACS "Splash!" and victim "Mayday / I'm hit!"
      const playMayday = Math.random() < 0.44 && Boolean(event.targetId);
      if (playMayday && event.targetId) {
        category = 'mayday';
        // Note: on kill_shot/destroyed, event.team is the victim's team
        const resolved = this.resolveJetSpeaker(event.targetId, event.team);
        preferredSpeaker = resolved.speaker;
        displayCallsign = resolved.displayCallsign;
        displayTeam = resolved.displayTeam;
        isMeltrandi = resolved.isMeltrandi;
      } else {
        category = 'kill_air';
        if (Math.random() < 0.25) {
          preferredSpeaker = 'awacs';
          displayCallsign = 'AWACS SKY EYE';
          displayTeam = 'awacs';
        } else {
          const shooterFallback: Team = event.team === 'orange' ? 'purple' : 'orange';
          const resolved = this.resolveJetSpeaker(event.sourceId, shooterFallback);
          preferredSpeaker = resolved.speaker;
          displayCallsign = resolved.displayCallsign;
          displayTeam = resolved.displayTeam;
          isMeltrandi = resolved.isMeltrandi;
        }
      }
    } else if (event.type === 'destroyed') {
      category = 'ground_impact';
      preferredSpeaker = 'awacs';
      displayCallsign = 'AWACS SKY EYE';
      displayTeam = 'awacs';
    } else if (event.type === 'respawn') {
      category = 'respawn';
      if (Math.random() < 0.3) {
        preferredSpeaker = 'awacs';
        displayCallsign = 'AWACS SKY EYE';
        displayTeam = 'awacs';
      } else {
        const resolved = this.resolveJetSpeaker(event.sourceId, event.team);
        preferredSpeaker = resolved.speaker;
        displayCallsign = resolved.displayCallsign;
        displayTeam = resolved.displayTeam;
        isMeltrandi = resolved.isMeltrandi;
      }
    } else {
      return;
    }

    const clip = this.selectVariation(category, preferredSpeaker, isMeltrandi);
    if (!clip) return;
    if (clip.speakerId === 'awacs') {
      displayCallsign = clip.callsign;
      displayTeam = 'awacs';
    }

    // Per-category cooldown prevents hearing back-to-back calls of the exact same type
    const lastCatMs = this.lastCategoryPlayMs.get(category) ?? 0;
    const catCooldown =
      clip.priority === 3
        ? minGapMs * 0.65
        : category === 'respawn'
          ? minGapMs * 1.8
          : minGapMs * 1.2;
    if (nowMs - lastCatMs < catCooldown) return;

    // If a transmission is already active, either preempt (urgent) or queue 1 slot
    if (this.isTransmitting) {
      if (clip.priority === 3 && this.activePriority < 3 && !this.activeTransmission?.isAudition) {
        this.queued = { clip, displayCallsign, displayTeam, queuedAt: nowMs };
        this.stopCurrentTransmission();
        this.drainQueue();
      } else if (!this.queued || clip.priority > this.queued.clip.priority) {
        this.queued = { clip, displayCallsign, displayTeam, queuedAt: nowMs };
      }
      return;
    }

    // Enforce global breathing room between radio calls (urgent priority 3 cuts the gap in half)
    const effectiveGap = clip.priority === 3 ? minGapMs * 0.4 : minGapMs;
    if (nowMs - this.lastTransmissionEndMs < effectiveGap) {
      if (clip.priority >= 2) {
        this.queued = { clip, displayCallsign, displayTeam, queuedAt: nowMs };
      }
      return;
    }

    void this.playClip(clip, { isAudition: false, displayCallsign, displayTeam });
  }

  private selectVariation(
    category: RadioEventCategory,
    preferredSpeaker: RadioSpeakerId,
    isMeltrandi: boolean
  ): RadioClipDefinition | null {
    const readyInCategory = RADIO_CATALOG.filter(
      (c) => c.category === category && this.availableClipIds.has(c.id)
    );
    if (readyInCategory.length === 0) return null;

    const lastId = this.lastPlayedClipByCategory.get(category);
    const speakerMatches = readyInCategory.filter((c) => c.speakerId === preferredSpeaker);

    let pool: RadioClipDefinition[];
    if (speakerMatches.length > 0) {
      pool = speakerMatches;
    } else if (isMeltrandi) {
      // Strictly stay within the female-only Meltrandi set before falling back to other clips
      const meltrandiPool = readyInCategory.filter((c) => c.team === 'meltrandi');
      pool = meltrandiPool.length > 0 ? meltrandiPool : readyInCategory;
    } else {
      // Keep non-Q-Rau squadrons out of the Meltrandi voice pool unless nothing else is generated
      const standardPool = readyInCategory.filter((c) => c.team !== 'meltrandi');
      pool = standardPool.length > 0 ? standardPool : readyInCategory;
    }

    const nonRepeating = pool.length > 1 ? pool.filter((c) => c.id !== lastId) : pool;
    return nonRepeating[Math.floor(Math.random() * nonRepeating.length)] ?? pool[0];
  }

  private drainQueue() {
    if (this.isTransmitting || !this.queued) return;
    const next = this.queued;
    this.queued = null;
    // Drop stale queued calls older than 4.5s so callouts stay timely
    if (performance.now() - next.queuedAt > 4500) return;
    if (!this.config.enabled || !soundManager.isPlaybackAllowed()) return;
    void this.playClip(next.clip, {
      isAudition: false,
      displayCallsign: next.displayCallsign,
      displayTeam: next.displayTeam,
    });
  }

  /**
   * Manually auditions any generated clip from the Radio Comms Studio (works even if sim is muted/paused).
   */
  public async auditionClip(clipId: string, overrideFx?: boolean): Promise<boolean> {
    const clip = RADIO_CATALOG_BY_ID[clipId];
    if (!clip) return false;
    this.stopCurrentTransmission();
    return this.playClip(clip, {
      isAudition: true,
      overrideFx,
      displayCallsign: clip.callsign,
      displayTeam: clip.team,
    });
  }

  private async playClip(
    clip: RadioClipDefinition,
    options: {
      isAudition: boolean;
      overrideFx?: boolean;
      displayCallsign?: string;
      displayTeam?: RadioTeam;
    }
  ): Promise<boolean> {
    const ctx = soundManager.getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const buffer = await this.loadAudioBuffer(clip, ctx);
    if (!buffer) return false;

    // Re-check playback state after async fetch/decode
    if (!options.isAudition && (!this.config.enabled || !soundManager.isPlaybackAllowed())) {
      return false;
    }

    this.stopCurrentTransmission();
    this.ensureNoiseBuffers(ctx);

    const useFx = options.overrideFx !== undefined ? options.overrideFx : this.config.fxEnabled;
    const speaker = RADIO_SPEAKERS[clip.speakerId];
    const now = ctx.currentTime;

    const leadInSec = useFx ? 0.048 : 0.005;
    const voiceDur = buffer.duration;
    const tailSec = useFx ? 0.14 + (this.config.rogerBeep && speaker.rogerBeep ? 0.09 : 0) : 0.02;
    const totalSec = leadInSec + voiceDur + tailSec;

    this.isTransmitting = true;
    this.activePriority = clip.priority;
    if (!options.isAudition) {
      this.lastCategoryPlayMs.set(clip.category, performance.now());
      this.lastPlayedClipByCategory.set(clip.category, clip.id);
      soundManager.duckForRadio(totalSec);
    }

    const outputBus = ctx.createGain();
    const masterRadioGain = Math.max(0, Math.min(1.5, this.config.volume));
    outputBus.gain.setValueAtTime(masterRadioGain, now);
    this.activeOutputBus = outputBus;

    // Audition routes straight to destination so user can test even while screensaver is muted/paused
    const dest = options.isAudition
      ? ctx.destination
      : soundManager.getRadioDestination() ?? ctx.destination;
    outputBus.connect(dest);
    this.activeSourceNodes.push(outputBus);

    const displayTeam = options.displayTeam ?? clip.team;
    const displayCallsign = options.displayCallsign ?? clip.callsign;

    // Subtle stereo separation: Orange flight slight left, Purple flight slight right, AWACS center
    const panner = ctx.createStereoPanner();
    const panVal = displayTeam === 'orange' ? -0.18 : displayTeam === 'purple' ? 0.18 : 0;
    panner.pan.setValueAtTime(panVal, now);
    panner.connect(outputBus);
    this.activeSourceNodes.push(panner);

    // --- Voice Buffer Source ---
    const voiceSrc = ctx.createBufferSource();
    voiceSrc.buffer = buffer;
    this.activeStopFns.push(() => voiceSrc.stop());

    if (!useFx) {
      // Dry Gemini TTS playback (for direct A/B comparison in Radio Comms Studio)
      voiceSrc.connect(panner);
      voiceSrc.start(now + leadInSec);
    } else {
      // === REAL-TIME MILITARY VHF/UHF TRANSCEIVER POST-FX CHAIN ===
      const hpFreq = Math.max(150, Math.min(900, this.config.lowCutHz * (speaker.highpassHz / 380)));
      const lpFreq = Math.max(
        1500,
        Math.min(5000, this.config.highCutHz * (speaker.lowpassHz / 2900))
      );

      // 1. Heavy radio speech compressor (evens out whispers and G-strained shouts like real comms)
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-24, now);
      comp.knee.setValueAtTime(8, now);
      comp.ratio.setValueAtTime(10, now);
      comp.attack.setValueAtTime(0.002, now);
      comp.release.setValueAtTime(0.075, now);

      // 2. Steep 24dB/oct highpass (2 cascaded filters) strips chest bass for oxygen-mask timbre
      const hp1 = ctx.createBiquadFilter();
      hp1.type = 'highpass';
      hp1.frequency.setValueAtTime(hpFreq, now);
      hp1.Q.setValueAtTime(0.85, now);

      const hp2 = ctx.createBiquadFilter();
      hp2.type = 'highpass';
      hp2.frequency.setValueAtTime(hpFreq, now);
      hp2.Q.setValueAtTime(0.75, now);

      // 3. Steep 24dB/oct lowpass creates authentic narrow-band VHF voice ceiling
      const lp1 = ctx.createBiquadFilter();
      lp1.type = 'lowpass';
      lp1.frequency.setValueAtTime(lpFreq, now);
      lp1.Q.setValueAtTime(0.95, now);

      const lp2 = ctx.createBiquadFilter();
      lp2.type = 'lowpass';
      lp2.frequency.setValueAtTime(lpFreq, now);
      lp2.Q.setValueAtTime(0.75, now);

      // 4. Cockpit intelligibility presence peak + oxygen mask throat resonance
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.setValueAtTime(1680, now);
      presence.Q.setValueAtTime(1.35, now);
      presence.gain.setValueAtTime(this.config.presenceDb, now);

      const maskRes = ctx.createBiquadFilter();
      maskRes.type = 'peaking';
      maskRes.frequency.setValueAtTime(displayTeam === 'awacs' ? 1150 : 920, now);
      maskRes.Q.setValueAtTime(2.6, now);
      maskRes.gain.setValueAtTime(displayTeam === 'awacs' ? 1.2 : 2.8, now);

      // 5. Asymmetric transceiver overdrive / limiter saturation
      const preDrive = ctx.createGain();
      preDrive.gain.setValueAtTime(1.0 + this.config.drive * 1.85, now);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this.createRadioSaturationCurve(this.config.drive);
      shaper.oversample = '2x';

      // 6. Post-clip analog VHF cleanup lowpass (removes brittle digital fizz)
      const postLp = ctx.createBiquadFilter();
      postLp.type = 'lowpass';
      postLp.frequency.setValueAtTime(Math.min(5400, lpFreq + 680), now);
      postLp.Q.setValueAtTime(0.8, now);

      const voiceOut = ctx.createGain();
      voiceOut.gain.setValueAtTime(0.96, now);

      voiceSrc.connect(comp);
      comp.connect(hp1);
      hp1.connect(hp2);
      hp2.connect(lp1);
      lp1.connect(lp2);
      lp2.connect(presence);
      presence.connect(maskRes);
      maskRes.connect(preDrive);
      preDrive.connect(shaper);
      shaper.connect(postLp);
      postLp.connect(voiceOut);
      voiceOut.connect(panner);
      voiceSrc.start(now + leadInSec);

      // --- Layer B: Speech-gated VHF carrier static & micro-crackle bed ---
      if (this.config.staticLevel > 0.01 && this.whiteNoiseBuffer && this.crackleBuffer) {
        const staticStart = now;
        const staticEnd = now + leadInSec + voiceDur + 0.08;

        const hiss = ctx.createBufferSource();
        hiss.buffer = this.whiteNoiseBuffer;
        hiss.loop = true;

        const hissBp = ctx.createBiquadFilter();
        hissBp.type = 'bandpass';
        hissBp.frequency.setValueAtTime(1650, staticStart);
        hissBp.Q.setValueAtTime(0.7, staticStart);

        const hissGain = ctx.createGain();
        const hissAmt = this.config.staticLevel * 0.068;
        hissGain.gain.setValueAtTime(0.0001, staticStart);
        hissGain.gain.linearRampToValueAtTime(hissAmt, staticStart + 0.012);
        hissGain.gain.setValueAtTime(hissAmt, staticEnd - 0.018);
        hissGain.gain.exponentialRampToValueAtTime(0.0001, staticEnd);

        hiss.connect(hissBp);
        hissBp.connect(hissGain);
        hissGain.connect(panner);
        hiss.start(staticStart, Math.random() * 1.4, staticEnd - staticStart + 0.02);
        this.activeStopFns.push(() => hiss.stop());

        const crackle = ctx.createBufferSource();
        crackle.buffer = this.crackleBuffer;
        crackle.loop = true;

        const crackHp = ctx.createBiquadFilter();
        crackHp.type = 'bandpass';
        crackHp.frequency.setValueAtTime(2200, staticStart);
        crackHp.Q.setValueAtTime(1.1, staticStart);

        const crackGain = ctx.createGain();
        crackGain.gain.setValueAtTime(this.config.staticLevel * 0.14, staticStart);

        crackle.connect(crackHp);
        crackHp.connect(crackGain);
        crackGain.connect(panner);
        crackle.start(staticStart, Math.random() * 1.4, staticEnd - staticStart + 0.02);
        this.activeStopFns.push(() => crackle.stop());

        // Subtle 400Hz cockpit avionics electrical hum on fighter pilots
        if (displayTeam !== 'awacs') {
          const hum = ctx.createOscillator();
          hum.type = 'sine';
          hum.frequency.setValueAtTime(400 + (displayTeam === 'purple' ? 18 : 0), staticStart);
          const humGain = ctx.createGain();
          humGain.gain.setValueAtTime(this.config.staticLevel * 0.012, staticStart);
          hum.connect(humGain);
          humGain.connect(panner);
          hum.start(staticStart);
          hum.stop(staticEnd);
          this.activeStopFns.push(() => hum.stop());
        }
      }

      // --- Layer C: PTT Key-In Click & Open Squelch Burst ---
      if (this.config.squelchLevel > 0.01 && this.whiteNoiseBuffer) {
        const sq = this.config.squelchLevel;

        // Mic switch click at t=0
        const keyOsc = ctx.createOscillator();
        keyOsc.type = 'triangle';
        keyOsc.frequency.setValueAtTime(1650 + Math.random() * 240, now);
        keyOsc.frequency.exponentialRampToValueAtTime(420, now + 0.014);
        const keyGain = ctx.createGain();
        keyGain.gain.setValueAtTime(0.001, now);
        keyGain.gain.linearRampToValueAtTime(0.22 * sq, now + 0.0015);
        keyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
        keyOsc.connect(keyGain);
        keyGain.connect(panner);
        keyOsc.start(now);
        keyOsc.stop(now + 0.022);
        this.activeStopFns.push(() => keyOsc.stop());

        // Brief opening VHF carrier burst
        const openBurst = ctx.createBufferSource();
        openBurst.buffer = this.whiteNoiseBuffer;
        const openBp = ctx.createBiquadFilter();
        openBp.type = 'bandpass';
        openBp.frequency.setValueAtTime(2100 + Math.random() * 350, now);
        openBp.Q.setValueAtTime(1.5, now);
        const openGain = ctx.createGain();
        openGain.gain.setValueAtTime(0.001, now + 0.004);
        openGain.gain.linearRampToValueAtTime(0.22 * sq, now + 0.01);
        openGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.044);
        openBurst.connect(openBp);
        openBp.connect(openGain);
        openGain.connect(panner);
        openBurst.start(now + 0.004, Math.random() * 1.2, 0.05);
        this.activeStopFns.push(() => openBurst.stop());

        // --- Layer D: Closing VHF Squelch Tail ("kshht!") + Optional Military Roger Beep ---
        const tEnd = now + leadInSec + voiceDur;
        let squelchAt = tEnd + 0.01;

        if (this.config.rogerBeep && speaker.rogerBeep) {
          const beepAt = tEnd + 0.012;
          if (displayTeam === 'awacs') {
            // AWACS Sky Eye crisp dual-pip telemetry tone
            const pipFreqs = [1580, 1180];
            pipFreqs.forEach((f, idx) => {
              const tPip = beepAt + idx * 0.044;
              const osc = ctx.createOscillator();
              osc.type = 'sine';
              osc.frequency.setValueAtTime(f, tPip);
              const g = ctx.createGain();
              g.gain.setValueAtTime(0.0001, tPip);
              g.gain.linearRampToValueAtTime(0.11 * sq, tPip + 0.004);
              g.gain.setValueAtTime(0.11 * sq, tPip + 0.032);
              g.gain.exponentialRampToValueAtTime(0.0001, tPip + 0.04);
              osc.connect(g);
              g.connect(panner);
              osc.start(tPip);
              osc.stop(tPip + 0.044);
              this.activeStopFns.push(() => osc.stop());
            });
            squelchAt = beepAt + 0.088;
          } else {
            // Fighter flight single crisp Roger chirp
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(clip.speakerId === 'eagle1' ? 1320 : 1460, beepAt);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, beepAt);
            g.gain.linearRampToValueAtTime(0.105 * sq, beepAt + 0.004);
            g.gain.setValueAtTime(0.105 * sq, beepAt + 0.038);
            g.gain.exponentialRampToValueAtTime(0.0001, beepAt + 0.048);
            osc.connect(g);
            g.connect(panner);
            osc.start(beepAt);
            osc.stop(beepAt + 0.052);
            this.activeStopFns.push(() => osc.stop());
            squelchAt = beepAt + 0.05;
          }
        }

        // Closing squelch tail noise
        const closeBurst = ctx.createBufferSource();
        closeBurst.buffer = this.whiteNoiseBuffer;
        const closeBp = ctx.createBiquadFilter();
        closeBp.type = 'bandpass';
        closeBp.frequency.setValueAtTime(2450 + Math.random() * 420, squelchAt);
        closeBp.Q.setValueAtTime(1.3, squelchAt);
        const closeGain = ctx.createGain();
        closeGain.gain.setValueAtTime(0.0001, squelchAt);
        closeGain.gain.linearRampToValueAtTime(0.28 * sq, squelchAt + 0.006);
        closeGain.gain.exponentialRampToValueAtTime(0.0001, squelchAt + 0.072);
        closeBurst.connect(closeBp);
        closeBp.connect(closeGain);
        closeGain.connect(panner);
        closeBurst.start(squelchAt, Math.random() * 1.2, 0.08);
        this.activeStopFns.push(() => closeBurst.stop());
      }
    }

    const durationMs = Math.ceil(totalSec * 1000);
    this.notifyTransmission({
      clip,
      displayCallsign,
      displayTeam,
      startedAt: Date.now(),
      durationMs,
      isAudition: options.isAudition,
    });

    this.activeEndTimer = window.setTimeout(() => {
      this.activeEndTimer = null;
      this.isTransmitting = false;
      this.activeSourceNodes = [];
      this.activeStopFns = [];
      this.activeOutputBus = null;
      this.lastTransmissionEndMs = performance.now();
      this.notifyTransmission(null);
      if (!options.isAudition) {
        this.drainQueue();
      }
    }, durationMs + 40);

    return true;
  }
}

export const radioComms = new RadioCommsManager();
