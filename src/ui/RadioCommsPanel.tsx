import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import {
  ActiveRadioTransmission,
  ChatterDensity,
  radioComms,
  RadioFxConfig,
} from '../audio/RadioComms';
import {
  SfxVolumeConfig,
  soundManager,
} from '../audio/SoundEffects';
import {
  RADIO_CATALOG,
  RADIO_CATEGORY_LABELS,
  RadioClipDefinition,
  RadioEventCategory,
} from '../audio/radioCatalog';

interface RadioCommsPanelProps {
  activeTransmission: ActiveRadioTransmission | null;
  onClose: () => void;
}

const CATEGORY_ORDER: RadioEventCategory[] = [
  'missile_launch',
  'flare_deployed',
  'gun_burst',
  'kill_air',
  'mayday',
  'ground_impact',
  'respawn',
];

export const RadioCommsPanel: React.FC<RadioCommsPanelProps> = ({
  activeTransmission,
  onClose,
}) => {
  const [config, setConfig] = useState<RadioFxConfig>(() => radioComms.getConfig());
  const [sfxVol, setSfxVol] = useState<SfxVolumeConfig>(() => soundManager.getVolumeConfig());
  const [activeTab, setActiveTab] = useState<'sfx' | 'fx' | 'clips'>('sfx');
  const [readyCount, setReadyCount] = useState<number>(() => radioComms.getReadyCounts().readyCount);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState<boolean>(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusTick, setStatusTick] = useState<number>(0);

  useEffect(() => {
    void radioComms.refreshStatus();
    const unsubStatus = radioComms.subscribeStatus((ready) => {
      setReadyCount(ready);
      setStatusTick((t) => t + 1);
    });
    const unsubSfx = soundManager.subscribeVolume(setSfxVol);
    const unsubRadioCfg = radioComms.subscribeConfig(setConfig);
    return () => {
      unsubStatus();
      unsubSfx();
      unsubRadioCfg();
    };
  }, []);

  const groupedClips = useMemo(() => {
    const map = new Map<RadioEventCategory, RadioClipDefinition[]>();
    for (const cat of CATEGORY_ORDER) map.set(cat, []);
    for (const clip of RADIO_CATALOG) {
      map.get(clip.category)?.push(clip);
    }
    return CATEGORY_ORDER.map((category) => ({
      category,
      label: RADIO_CATEGORY_LABELS[category],
      clips: map.get(category) ?? [],
    }));
  }, []);

  const updateFx = (patch: Partial<RadioFxConfig>) => {
    radioComms.updateConfig(patch);
    setConfig(radioComms.getConfig());
  };

  const handleGenerateOne = async (clipId: string, force: boolean) => {
    setErrorMessage(null);
    setGeneratingId(clipId);
    try {
      const res = await fetch('/api/comm/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clipId, force }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        sizeBytes?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      radioComms.markClipGenerated(clipId, data.sizeBytes ?? 1);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'TTS generation failed.');
    } finally {
      setGeneratingId(null);
    }
  };

  const handleGenerateBatch = async (forceAll: boolean) => {
    const targets = forceAll
      ? RADIO_CATALOG
      : RADIO_CATALOG.filter((c) => !radioComms.isClipReady(c.id));

    if (targets.length === 0) return;

    setErrorMessage(null);
    setBatchRunning(true);
    setBatchProgress({ done: 0, total: targets.length });

    let completed = 0;
    for (const clip of targets) {
      setGeneratingId(clip.id);
      let succeeded = false;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const res = await fetch('/api/comm/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clipId: clip.id, force: forceAll }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            sizeBytes?: number;
            error?: string;
            retryAfterSec?: number;
          };
          if (res.status === 429 && attempt === 1) {
            const waitSec = Math.min(65, Math.max(5, data.retryAfterSec ?? 22));
            setErrorMessage(`Rate limit reached — waiting ${waitSec}s before continuing…`);
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            setErrorMessage(null);
            continue;
          }
          if (!res.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          radioComms.markClipGenerated(clip.id, data.sizeBytes ?? 1);
          succeeded = true;
          break;
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : 'Batch generation failed.');
          break;
        }
      }
      completed++;
      setBatchProgress({ done: completed, total: targets.length });
      if (!succeeded) break;
    }

    setGeneratingId(null);
    setBatchRunning(false);
    await radioComms.refreshStatus();
  };

  const handleQuickAudition = () => {
    const readyClips = RADIO_CATALOG.filter((c) => radioComms.isClipReady(c.id));
    if (readyClips.length === 0) return;
    const pick = readyClips[Math.floor(Math.random() * readyClips.length)];
    void radioComms.auditionClip(pick.id);
  };

  const missingCount = RADIO_CATALOG.length - readyCount;

  return (
    <div
      onWheel={(e) => e.stopPropagation()}
      className="fixed top-20 right-4 md:right-6 z-30 w-[380px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-7.5rem)] flex flex-col rounded-2xl bg-neutral-950/92 backdrop-blur-xl border border-white/15 shadow-2xl text-white overflow-hidden pointer-events-auto"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-white/[0.03]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300">
            <Radio className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold tracking-wider uppercase text-white">
              Audio, SFX &amp; Radio Comms
            </h2>
            <p className="text-[11px] font-mono text-white/50 truncate">
              SFX {Math.round(sfxVol.master * 100)}% · Radio {Math.round(config.volume * 100)}%
            </p>
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors"
          title="Close Audio & Radio Panel (Esc)"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1.5 bg-black/40 border-b border-white/10">
        <button
          onClick={() => setActiveTab('sfx')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'sfx'
              ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
              : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
          }`}
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>SFX Mix</span>
        </button>
        <button
          onClick={() => setActiveTab('fx')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'fx'
              ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
              : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>VHF FX</span>
        </button>
        <button
          onClick={() => setActiveTab('clips')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'clips'
              ? 'bg-sky-500/20 text-sky-200 border border-sky-400/35'
              : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
          }`}
        >
          <Radio className="w-3.5 h-3.5" />
          <span>Voices ({readyCount}/{RADIO_CATALOG.length})</span>
        </button>
      </div>

      {/* Active Transmission Monitor */}
      {activeTransmission && (
        <div className="px-4 py-2 bg-emerald-950/50 border-b border-emerald-500/25 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                  activeTransmission.displayTeam === 'orange'
                    ? 'bg-orange-400'
                    : activeTransmission.displayTeam === 'purple'
                      ? 'bg-purple-400'
                      : activeTransmission.displayTeam === 'meltrandi'
                        ? 'bg-fuchsia-400'
                        : 'bg-sky-400'
                }`}
              />
              <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                TX: {activeTransmission.displayCallsign}
              </span>
            </div>
            <p className="text-[11px] text-white/90 truncate mt-0.5">
              &ldquo;{activeTransmission.clip.text}&rdquo;
            </p>
          </div>
        </div>
      )}

      {/* Error Notice */}
      {errorMessage && (
        <div className="px-4 py-2 bg-rose-950/70 border-b border-rose-500/35 text-[11px] text-rose-200">
          {errorMessage}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {activeTab === 'sfx' ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55">
                Combat SFX Mixer
              </span>
              <button
                onClick={() => soundManager.resetVolumeConfig()}
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-white/70 hover:text-white border border-white/10 transition-colors"
                title="Reset SFX Volumes to 100%"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="space-y-3">
              <SliderRow
                label="Master SFX Volume"
                value={sfxVol.master}
                min={0}
                max={1.5}
                step={0.02}
                display={`${Math.round(sfxVol.master * 100)}%`}
                onChange={(v) => soundManager.updateVolumeConfig({ master: v })}
              />
              <SliderRow
                label="Jet Engines & Doppler Flybys"
                value={sfxVol.engines}
                min={0}
                max={1.5}
                step={0.02}
                display={`${Math.round(sfxVol.engines * 100)}%`}
                onChange={(v) => soundManager.updateVolumeConfig({ engines: v })}
              />
              <SliderRow
                label="Guns, Missiles & Flares"
                value={sfxVol.weapons}
                min={0}
                max={1.5}
                step={0.02}
                display={`${Math.round(sfxVol.weapons * 100)}%`}
                onChange={(v) => soundManager.updateVolumeConfig({ weapons: v })}
              />
              <SliderRow
                label="Explosions & Shockwaves"
                value={sfxVol.explosions}
                min={0}
                max={1.5}
                step={0.02}
                display={`${Math.round(sfxVol.explosions * 100)}%`}
                onChange={(v) => soundManager.updateVolumeConfig({ explosions: v })}
              />
            </div>

            <div className="pt-3 border-t border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-white/55">
                  Voice Comms Level
                </span>
                <button
                  onClick={() => updateFx({ enabled: !config.enabled })}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                    config.enabled
                      ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-200'
                      : 'bg-white/5 border-white/10 text-white/50'
                  }`}
                >
                  {config.enabled ? 'Comms On' : 'Comms Off'}
                </button>
              </div>
              <SliderRow
                label="Radio Comms Volume"
                value={config.volume}
                min={0}
                max={1.4}
                step={0.02}
                display={`${Math.round(config.volume * 100)}%`}
                onChange={(v) => updateFx({ volume: v })}
              />
            </div>
          </>
        ) : activeTab === 'fx' ? (
          <>
            {/* Master Toggles */}
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => updateFx({ enabled: !config.enabled })}
                className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors text-left ${
                  config.enabled
                    ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                    : 'bg-white/5 border-white/10 text-white/55'
                }`}
              >
                <div className="text-[10px] font-mono uppercase opacity-70">Radio Channel</div>
                <div className="font-semibold mt-0.5">{config.enabled ? 'Active' : 'Muted'}</div>
              </button>

              <button
                onClick={() => updateFx({ fxEnabled: !config.fxEnabled })}
                className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors text-left ${
                  config.fxEnabled
                    ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                    : 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                }`}
              >
                <div className="text-[10px] font-mono uppercase opacity-70">Post-Effect DSP</div>
                <div className="font-semibold mt-0.5">
                  {config.fxEnabled ? 'VHF Radio FX' : 'Dry Raw TTS'}
                </div>
              </button>
            </div>

            {/* Quick Audition Bar */}
            <div className="flex items-center gap-2">
              <button
                onClick={handleQuickAudition}
                disabled={readyCount === 0}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 text-emerald-200 border border-emerald-400/35 transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Test Random Callout</span>
              </button>
              <button
                onClick={() => setConfig(radioComms.resetConfig())}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border border-white/10 transition-colors"
                title="Reset Radio FX to Defaults"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Chatter Density */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-white/70">Chatter Pacing</span>
                <span className="font-mono text-white/50 uppercase">{config.chatterDensity}</span>
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/50 border border-white/10">
                {(['quiet', 'tactical', 'intense'] as ChatterDensity[]).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => updateFx({ chatterDensity: mode })}
                    className={`py-1.5 rounded-lg text-[11px] font-medium capitalize transition-colors ${
                      config.chatterDensity === mode
                        ? 'bg-white/20 text-white font-semibold'
                        : 'text-white/55 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {/* Realtime DSP Sliders */}
            <div className="space-y-3 pt-1 border-t border-white/10">
              <SliderRow
                label="Radio Volume"
                value={config.volume}
                min={0}
                max={1.4}
                step={0.02}
                display={`${Math.round(config.volume * 100)}%`}
                onChange={(v) => updateFx({ volume: v })}
              />
              <SliderRow
                label="Transceiver Grit / Overdrive"
                value={config.drive}
                min={0}
                max={1}
                step={0.02}
                display={`${Math.round(config.drive * 100)}%`}
                onChange={(v) => updateFx({ drive: v })}
              />
              <SliderRow
                label="Low Cut (Oxygen Mask HPF)"
                value={config.lowCutHz}
                min={150}
                max={700}
                step={10}
                display={`${Math.round(config.lowCutHz)} Hz`}
                onChange={(v) => updateFx({ lowCutHz: v })}
              />
              <SliderRow
                label="High Cut (VHF Bandwidth LPF)"
                value={config.highCutHz}
                min={1800}
                max={4500}
                step={50}
                display={`${Math.round(config.highCutHz)} Hz`}
                onChange={(v) => updateFx({ highCutHz: v })}
              />
              <SliderRow
                label="Cockpit Clarity Boost (1.7kHz)"
                value={config.presenceDb}
                min={0}
                max={12}
                step={0.5}
                display={`+${config.presenceDb.toFixed(1)} dB`}
                onChange={(v) => updateFx({ presenceDb: v })}
              />
              <SliderRow
                label="Carrier Static & Crackle"
                value={config.staticLevel}
                min={0}
                max={1}
                step={0.02}
                display={`${Math.round(config.staticLevel * 100)}%`}
                onChange={(v) => updateFx({ staticLevel: v })}
              />
              <SliderRow
                label="PTT Clicks & Squelch Tail"
                value={config.squelchLevel}
                min={0}
                max={1}
                step={0.02}
                display={`${Math.round(config.squelchLevel * 100)}%`}
                onChange={(v) => updateFx({ squelchLevel: v })}
              />

              <label className="flex items-center justify-between pt-1 cursor-pointer select-none">
                <span className="text-xs text-white/75">Military Roger Beep (Eagle / AWACS)</span>
                <input
                  type="checkbox"
                  checked={config.rogerBeep}
                  onChange={(e) => updateFx({ rogerBeep: e.target.checked })}
                  className="accent-emerald-400 w-4 h-4 rounded"
                />
              </label>
            </div>
          </>
        ) : (
          <>
            {/* Batch Gemini TTS Generation Controls */}
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/90">
                  Gemini TTS Voice Pack
                </span>
                <span className="text-[11px] font-mono text-emerald-300">
                  {readyCount}/{RADIO_CATALOG.length} Ready
                </span>
              </div>

              {batchRunning && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-all duration-200"
                      style={{
                        width: `${
                          batchProgress.total > 0
                            ? Math.round((batchProgress.done / batchProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono text-white/55">
                    <span>Generating via gemini-3.8-flash-lite-tts…</span>
                    <span>
                      {batchProgress.done}/{batchProgress.total}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                {missingCount > 0 && (
                  <button
                    onClick={() => handleGenerateBatch(false)}
                    disabled={batchRunning}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500/25 hover:bg-sky-500/35 disabled:opacity-50 text-sky-200 border border-sky-400/40 transition-colors"
                  >
                    {batchRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>Generate Missing ({missingCount})</span>
                  </button>
                )}
                <button
                  onClick={() => handleGenerateBatch(true)}
                  disabled={batchRunning}
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 disabled:opacity-50 text-white/80 border border-white/10 transition-colors"
                  title="Regenerate every clip in public/comm/ via Gemini TTS"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${batchRunning ? 'animate-spin' : ''}`} />
                  <span>{missingCount > 0 ? 'Regen All' : 'Regenerate All Clips'}</span>
                </button>
              </div>
            </div>

            {/* Grouped Clip List */}
            <div className="space-y-3" data-tick={statusTick}>
              {groupedClips.map((group) => (
                <div key={group.category} className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-white/45 px-1">
                    {group.label}
                  </div>
                  <div className="space-y-1">
                    {group.clips.map((clip) => {
                      const ready = radioComms.isClipReady(clip.id);
                      const isBusy = generatingId === clip.id;
                      const isPlaying = activeTransmission?.clip.id === clip.id;
                      const badgeTone =
                        clip.team === 'orange'
                          ? 'text-orange-300 bg-orange-500/15 border-orange-400/30'
                          : clip.team === 'purple'
                            ? 'text-purple-300 bg-purple-500/15 border-purple-400/30'
                            : clip.team === 'meltrandi'
                              ? 'text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-400/30'
                              : 'text-sky-300 bg-sky-500/15 border-sky-400/30';

                      return (
                        <div
                          key={clip.id}
                          className={`rounded-xl p-2 border transition-colors ${
                            isPlaying
                              ? 'bg-emerald-500/15 border-emerald-400/45'
                              : 'bg-white/[0.03] border-white/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded border ${badgeTone}`}
                              >
                                {clip.callsign}
                              </span>
                              <span className="text-[10px] font-mono text-white/40">
                                {clip.voiceName}
                              </span>
                              {ready && (
                                <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {ready && (
                                <>
                                  <button
                                    onClick={() => void radioComms.auditionClip(clip.id, true)}
                                    className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 text-[10px] font-mono transition-colors"
                                    title="Play with Realtime VHF Radio FX"
                                  >
                                    FX
                                  </button>
                                  <button
                                    onClick={() => void radioComms.auditionClip(clip.id, false)}
                                    className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white/75 text-[10px] font-mono transition-colors"
                                    title="Play Dry Clean Gemini TTS WAV"
                                  >
                                    Dry
                                  </button>
                                  <a
                                    href={`/api/comm/download/${clip.id}`}
                                    download={clip.filename}
                                    className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/60 hover:text-white transition-colors"
                                    title={`Download ${clip.filename}`}
                                  >
                                    <Download className="w-3 h-3" />
                                  </a>
                                </>
                              )}
                              <button
                                onClick={() => void handleGenerateOne(clip.id, true)}
                                disabled={batchRunning || isBusy}
                                className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-40 text-white/60 hover:text-white transition-colors"
                                title={ready ? 'Regenerate via Gemini TTS' : 'Generate via Gemini TTS'}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin text-sky-300" />
                                ) : (
                                  <RefreshCw className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </div>
                          <p className="text-[11px] text-white/80 leading-snug">{clip.text}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-white/75">{label}</span>
      <span className="font-mono tabular-nums text-emerald-300/90">{display}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-white/15 accent-emerald-400"
    />
  </div>
);
