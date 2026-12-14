import React from 'react';
import { Cpu, Music, X } from 'lucide-react';
import {
  formatDurationClock,
  getDimensionsForConfig,
  LoadedSongInfo,
  RecordingProgressState,
  VideoRecordingConfig,
} from '../recording/types';

interface RecordingProgressOverlayProps {
  progress: RecordingProgressState;
  config: VideoRecordingConfig;
  song: LoadedSongInfo | null;
  onCancel: () => void;
}

const PHASE_LABELS: Record<RecordingProgressState['phase'], string> = {
  idle: 'Initializing...',
  preparing: 'Preparing encoder & radio assets...',
  rendering: 'Rendering frames offline...',
  mixing_audio: 'Mixing song, spatial SFX & radio audio...',
  encoding_audio: 'Encoding audio track...',
  finalizing: 'Muxing & finalizing video file...',
  recording_live: 'Recording live...',
  done: 'Complete',
  error: 'Render failed',
};

export const RecordingProgressOverlay: React.FC<RecordingProgressOverlayProps> = ({
  progress,
  config,
  song,
  onCancel,
}) => {
  if (!progress.active || progress.mode !== 'process') {
    return null;
  }

  const dims = getDimensionsForConfig(config.resolution, config.orientation);
  const pct =
    progress.totalFrames > 0
      ? Math.min(100, Math.round((progress.currentFrame / progress.totalFrames) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950 p-6">
      <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-neutral-900/95 p-6 shadow-2xl space-y-5 text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-wide text-white">
                Process Rendering Video
              </h2>
              <p className="text-[11px] font-mono text-white/55 mt-0.5">
                {dims.width}×{dims.height} · {config.fps} FPS
                {progress.containerLabel ? ` · ${progress.containerLabel}` : ''}
              </p>
            </div>
          </div>

          <button
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-white/75 hover:text-white bg-white/10 hover:bg-rose-500/25 border border-white/10 hover:border-rose-400/40 transition-colors flex items-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>
        </div>

        {song && (
          <div className="flex items-center gap-2 rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2 text-xs text-white/80">
            <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">{song.fileName}</span>
            <span className="ml-auto font-mono tabular-nums text-white/50 shrink-0">
              {formatDurationClock(song.durationSec)}
            </span>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-sky-300 font-medium">{PHASE_LABELS[progress.phase]}</span>
            <span className="font-mono tabular-nums text-white/85">{pct}%</span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-800 border border-white/10">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 transition-[width] duration-150 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-white/55 pt-1">
            <span>
              Frame {progress.currentFrame.toLocaleString()} / {progress.totalFrames.toLocaleString()}
            </span>
            <span>
              {progress.etaSec !== null && progress.phase === 'rendering'
                ? `ETA ${formatDurationClock(progress.etaSec)}`
                : `${formatDurationClock(progress.elapsedSec)} / ${formatDurationClock(progress.totalDurationSec)}`}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-white/45 leading-relaxed">
          Live screen simulation is suspended so GPU rendering runs smoothly without stutter. Your
          finished video will download automatically when complete.
        </p>
      </div>
    </div>
  );
};
