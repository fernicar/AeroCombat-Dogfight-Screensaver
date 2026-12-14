import React, { useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Film,
  Loader2,
  Monitor,
  Music,
  Radio,
  Smartphone,
  Upload,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import { radioComms, RadioFxConfig } from '../audio/RadioComms';
import { SfxVolumeConfig, soundManager } from '../audio/SoundEffects';
import {
  formatDurationClock,
  getDimensionsForConfig,
  LoadedSongInfo,
  RecordingMode,
  VideoOrientation,
  VideoRecordingConfig,
  VideoResolutionPreset,
} from '../recording/types';

interface VideoRecordingModalProps {
  config: VideoRecordingConfig;
  song: LoadedSongInfo | null;
  onChangeConfig: (next: VideoRecordingConfig) => void;
  onSetSong: (song: LoadedSongInfo | null) => void;
  onStartRecording: () => void;
  onClose: () => void;
}

export const VideoRecordingModal: React.FC<VideoRecordingModalProps> = ({
  config,
  song,
  onChangeConfig,
  onSetSong,
  onStartRecording,
  onClose,
}) => {
  const [sfxVol, setSfxVol] = useState<SfxVolumeConfig>(() => soundManager.getVolumeConfig());
  const [radioCfg, setRadioCfg] = useState<RadioFxConfig>(() => radioComms.getConfig());
  const [decodingSong, setDecodingSong] = useState<boolean>(false);
  const [songError, setSongError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsubSfx = soundManager.subscribeVolume(setSfxVol);
    const unsubRadio = radioComms.subscribeConfig(setRadioCfg);
    return () => {
      unsubSfx();
      unsubRadio();
    };
  }, []);

  const dims = getDimensionsForConfig(config.resolution, config.orientation);
  const effectiveDurationSec = song ? song.durationSec : config.fallbackDurationSec;

  const updateConfig = (patch: Partial<VideoRecordingConfig>) => {
    onChangeConfig({ ...config, ...patch });
  };

  const handleDecodeSongFile = async (file: File) => {
    setSongError(null);
    setDecodingSong(true);
    try {
      const buf = await file.arrayBuffer();
      const decodeCtx = new OfflineAudioContext(1, 1, 48000);
      const decoded = await decodeCtx.decodeAudioData(buf.slice(0));
      if (!decoded || decoded.duration <= 0.1) {
        throw new Error('Decoded audio track has zero duration.');
      }
      onSetSong({
        fileName: file.name,
        durationSec: decoded.duration,
        buffer: decoded,
      });
    } catch (err) {
      setSongError(
        err instanceof Error
          ? `Could not decode audio: ${err.message}`
          : 'Unsupported or corrupted audio file.'
      );
    } finally {
      setDecodingSong(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleDecodeSongFile(file);
  };

  const applyMusicFocusMix = () => {
    updateConfig({ songVolume: 1.0 });
    soundManager.updateVolumeConfig({ master: 0.25 });
    radioComms.updateConfig({ volume: 0.28 });
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-neutral-950/95 border border-white/15 shadow-2xl overflow-hidden text-white">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10 bg-neutral-900/70">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-300">
              <Video className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-wide text-white">
                Video Recording &amp; Music Export
              </h2>
              <p className="text-[11px] text-white/55">
                Auto-downloads video on completion · HUD &amp; [Show HUD] hidden while recording
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors"
            title="Close Recording Config"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* 1. Soundtrack Loader (sets recording duration) */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55 flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-sky-400" />
                Soundtrack Audio (Sets Recording Duration)
              </span>
              <span className="text-[11px] font-mono tabular-nums text-sky-300">
                Length: {formatDurationClock(effectiveDurationSec)}
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.opus"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleDecodeSongFile(file);
                e.target.value = '';
              }}
            />

            {!song ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleDrop}
                onClick={() => !decodingSong && fileInputRef.current?.click()}
                className={`cursor-pointer rounded-xl border border-dashed p-4 transition-colors flex items-center justify-between gap-3 ${
                  isDragOver
                    ? 'border-sky-400 bg-sky-500/15'
                    : 'border-white/20 bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/35'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {decodingSong ? (
                    <Loader2 className="w-5 h-5 text-sky-400 animate-spin shrink-0" />
                  ) : (
                    <Upload className="w-5 h-5 text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white">
                      {decodingSong ? 'Decoding audio track...' : 'Load 1 song (.mp3, .wav, .m4a, .ogg, .flac)'}
                    </div>
                    <div className="text-[11px] text-white/50 truncate">
                      Drop audio file here or click to browse — video duration matches the song
                    </div>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-medium text-white shrink-0">
                  Choose File
                </span>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-400/35 bg-emerald-950/20 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Music className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {song.fileName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-emerald-300/85">
                      {formatDurationClock(song.durationSec)} ({song.durationSec.toFixed(1)}s) ·{' '}
                      {(song.buffer.sampleRate / 1000).toFixed(1)} kHz
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-white transition-colors"
                  >
                    Replace
                  </button>
                  <button
                    onClick={() => onSetSong(null)}
                    className="p-1.5 rounded-lg text-white/60 hover:text-rose-300 hover:bg-rose-500/15 transition-colors"
                    title="Clear song"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {songError && (
              <div className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-3 py-1.5">
                {songError}
              </div>
            )}

            {!song && (
              <div className="pt-1 flex items-center justify-between gap-4">
                <span className="text-[11px] text-white/55">
                  Duration without song (test clip)
                </span>
                <div className="flex items-center gap-2.5 w-52">
                  <input
                    type="range"
                    min={5}
                    max={180}
                    step={5}
                    value={config.fallbackDurationSec}
                    onChange={(e) =>
                      updateConfig({ fallbackDurationSec: Number(e.target.value) })
                    }
                    className="flex-1 accent-sky-400"
                  />
                  <span className="w-11 text-right text-[11px] font-mono tabular-nums text-white/80">
                    {config.fallbackDurationSec}s
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* 2. Recording Mode */}
          <section className="space-y-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-white/55 block">
              Recording Engine Mode
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  {
                    id: 'process' as RecordingMode,
                    title: 'Process Render (Offline)',
                    desc: 'No simulation on screen. Renders exact 30/60 FPS with zero stutter & offline audio mix.',
                    icon: Cpu,
                  },
                  {
                    id: 'realtime' as RecordingMode,
                    title: 'Real-Time Capture',
                    desc: 'Records live dogfight directly at target dimensions. Press Esc anytime to stop & save.',
                    icon: Film,
                  },
                ] as const
              ).map((opt) => {
                const active = config.mode === opt.id;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    onClick={() => updateConfig({ mode: opt.id })}
                    className={`text-left rounded-xl p-3 border transition-all ${
                      active
                        ? 'bg-sky-500/15 border-sky-400/50 text-white shadow-sm'
                        : 'bg-white/[0.03] border-white/10 text-white/70 hover:text-white hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <Icon
                        className={`w-4 h-4 ${active ? 'text-sky-300' : 'text-white/50'}`}
                      />
                      <span className="text-xs font-semibold">{opt.title}</span>
                    </div>
                    <p className="text-[11px] text-white/55 leading-snug">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Resolution, Orientation & FPS */}
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55 block">
                Resolution
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(['1080p', '720p'] as VideoResolutionPreset[]).map((res) => (
                  <button
                    key={res}
                    onClick={() => updateConfig({ resolution: res })}
                    className={`py-2 px-2 rounded-lg text-xs font-mono border transition-colors ${
                      config.resolution === res
                        ? 'bg-white/15 border-white/40 text-white font-semibold'
                        : 'bg-white/[0.03] border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {res === '1080p' ? '1080p' : '720p'}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55 block">
                Orientation
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'landscape' as VideoOrientation, label: 'Landscape', Icon: Monitor },
                    { id: 'portrait' as VideoOrientation, label: 'Portrait', Icon: Smartphone },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    onClick={() => updateConfig({ orientation: id })}
                    className={`py-2 px-2 rounded-lg text-xs border transition-colors flex items-center justify-center gap-1.5 ${
                      config.orientation === id
                        ? 'bg-white/15 border-white/40 text-white font-semibold'
                        : 'bg-white/[0.03] border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55 block">
                Frame Rate
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {([60, 30] as const).map((fpsVal) => (
                  <button
                    key={fpsVal}
                    onClick={() => updateConfig({ fps: fpsVal })}
                    className={`py-2 px-2 rounded-lg text-xs font-mono border transition-colors ${
                      config.fps === fpsVal
                        ? 'bg-white/15 border-white/40 text-white font-semibold'
                        : 'bg-white/[0.03] border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {fpsVal} FPS
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 4. Fade In & Fade Out */}
          <section className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55">
                Video &amp; Audio Fades
              </span>
              <span className="text-[11px] font-mono tabular-nums text-white/50">
                Output: {dims.width} × {dims.height} @ {config.fps}fps
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-white/75">Fade In</span>
                  <span className="font-mono tabular-nums text-sky-300">
                    {config.fadeInSec.toFixed(1)}s
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={config.fadeInSec}
                  onChange={(e) => updateConfig({ fadeInSec: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-white/75">Fade Out</span>
                  <span className="font-mono tabular-nums text-sky-300">
                    {config.fadeOutSec.toFixed(1)}s
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={config.fadeOutSec}
                  onChange={(e) => updateConfig({ fadeOutSec: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </div>
            </div>
          </section>

          {/* 5. Audio Mix Balance (Song vs SFX & Voice Comms) */}
          <section className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-white/55 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                Audio Balance (Song Focus vs SFX &amp; Comms)
              </span>
              <button
                onClick={applyMusicFocusMix}
                className="px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-[11px] font-medium text-emerald-200 transition-colors"
                title="Sets Song to 100%, SFX to 25%, and Comms to 28% so music leads"
              >
                Music Focus Mix
              </button>
            </div>

            <div className="space-y-2.5">
              {/* Song Volume */}
              <div className="flex items-center gap-3">
                <span className="w-36 text-xs text-white/85 shrink-0">Song Volume</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={config.songVolume}
                  onChange={(e) => updateConfig({ songVolume: Number(e.target.value) })}
                  className="flex-1 accent-emerald-400"
                />
                <span className="w-12 text-right text-xs font-mono tabular-nums text-emerald-300">
                  {Math.round(config.songVolume * 100)}%
                </span>
              </div>

              {/* Master SFX */}
              <div className="flex items-center gap-3">
                <span className="w-36 text-xs text-white/85 shrink-0">Master SFX</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={sfxVol.master}
                  onChange={(e) =>
                    soundManager.updateVolumeConfig({ master: Number(e.target.value) })
                  }
                  className="flex-1 accent-amber-400"
                />
                <span className="w-12 text-right text-xs font-mono tabular-nums text-amber-300">
                  {Math.round(sfxVol.master * 100)}%
                </span>
              </div>

              {/* Individual SFX Sub-Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pl-2 border-l border-white/10 pt-0.5">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-white/65">Engines / Flyby</span>
                    <span className="font-mono tabular-nums text-white/80">
                      {Math.round(sfxVol.engines * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={sfxVol.engines}
                    onChange={(e) =>
                      soundManager.updateVolumeConfig({ engines: Number(e.target.value) })
                    }
                    className="w-full accent-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-white/65">Weapons / Flares</span>
                    <span className="font-mono tabular-nums text-white/80">
                      {Math.round(sfxVol.weapons * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={sfxVol.weapons}
                    onChange={(e) =>
                      soundManager.updateVolumeConfig({ weapons: Number(e.target.value) })
                    }
                    className="w-full accent-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-white/65">Explosions</span>
                    <span className="font-mono tabular-nums text-white/80">
                      {Math.round(sfxVol.explosions * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={sfxVol.explosions}
                    onChange={(e) =>
                      soundManager.updateVolumeConfig({ explosions: Number(e.target.value) })
                    }
                    className="w-full accent-amber-400"
                  />
                </div>
              </div>

              {/* Voice Comms Volume & Toggle */}
              <div className="flex items-center gap-3 pt-1">
                <div className="w-36 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs text-white/85 flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-sky-400" />
                    Voice Comms
                  </span>
                  <button
                    onClick={() => radioComms.updateConfig({ enabled: !radioCfg.enabled })}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                      radioCfg.enabled
                        ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                        : 'bg-white/5 border-white/15 text-white/40'
                    }`}
                  >
                    {radioCfg.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.4}
                  step={0.05}
                  disabled={!radioCfg.enabled}
                  value={radioCfg.volume}
                  onChange={(e) =>
                    radioComms.updateConfig({ volume: Number(e.target.value) })
                  }
                  className="flex-1 accent-sky-400 disabled:opacity-40"
                />
                <span className="w-12 text-right text-xs font-mono tabular-nums text-sky-300">
                  {radioCfg.enabled ? `${Math.round(radioCfg.volume * 100)}%` : 'OFF'}
                </span>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/10 bg-neutral-900/70 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[11px] font-mono tabular-nums text-white/55">
            {dims.width}×{dims.height} · {config.fps} FPS · {formatDurationClock(effectiveDurationSec)} ·{' '}
            {config.mode === 'process' ? 'Offline Process Render' : 'Real-Time Capture'}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-white/75 hover:text-white bg-white/5 hover:bg-white/10 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={onStartRecording}
              disabled={decodingSong}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 transition-colors flex items-center gap-2 shadow-lg"
            >
              <Video className="w-3.5 h-3.5" />
              <span>
                {config.mode === 'process' ? 'Render & Download Video' : 'Start Real-Time Recording'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
