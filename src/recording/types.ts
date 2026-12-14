export type VideoResolutionPreset = '1080p' | '720p';
export type VideoOrientation = 'landscape' | 'portrait';
export type RecordingMode = 'process' | 'realtime';

export interface VideoRecordingConfig {
  resolution: VideoResolutionPreset;
  orientation: VideoOrientation;
  fps: 30 | 60;
  mode: RecordingMode;
  fadeInSec: number;
  fadeOutSec: number;
  songVolume: number; // 0.0 .. 1.5
  fallbackDurationSec: number;
}

export interface LoadedSongInfo {
  fileName: string;
  durationSec: number;
  buffer: AudioBuffer;
}

export type RecordingPhase =
  | 'idle'
  | 'preparing'
  | 'rendering'
  | 'mixing_audio'
  | 'encoding_audio'
  | 'finalizing'
  | 'recording_live'
  | 'done'
  | 'error';

export interface RecordingProgressState {
  active: boolean;
  mode: RecordingMode;
  phase: RecordingPhase;
  currentFrame: number;
  totalFrames: number;
  elapsedSec: number;
  totalDurationSec: number;
  etaSec: number | null;
  containerLabel?: string;
  errorMessage?: string;
}

export const DEFAULT_RECORDING_CONFIG: VideoRecordingConfig = {
  resolution: '1080p',
  orientation: 'landscape',
  fps: 60,
  mode: 'process',
  fadeInSec: 2.0,
  fadeOutSec: 3.0,
  songVolume: 1.0,
  fallbackDurationSec: 20,
};

export function getDimensionsForConfig(
  resolution: VideoResolutionPreset,
  orientation: VideoOrientation
): { width: number; height: number } {
  const longSide = resolution === '1080p' ? 1920 : 1280;
  const shortSide = resolution === '1080p' ? 1080 : 720;
  return orientation === 'landscape'
    ? { width: longSide, height: shortSide }
    : { width: shortSide, height: longSide };
}

/**
 * Returns black fade overlay alpha in [0..1] where 1.0 = solid black and 0.0 = full scene.
 */
export function computeFadeBlackAlpha(
  timeSec: number,
  totalDurationSec: number,
  fadeInSec: number,
  fadeOutSec: number
): number {
  let visIn = 1.0;
  if (fadeInSec > 0.001) {
    visIn = Math.max(0, Math.min(1, timeSec / fadeInSec));
  }
  let visOut = 1.0;
  if (fadeOutSec > 0.001) {
    const remaining = totalDurationSec - timeSec;
    visOut = Math.max(0, Math.min(1, remaining / fadeOutSec));
  }
  const visibility = Math.min(visIn, visOut);
  return Math.max(0, Math.min(1, 1.0 - visibility));
}

export function formatDurationClock(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function buildRecordingFilename(
  songFileName: string | null,
  width: number,
  height: number,
  ext: string
): string {
  const base = songFileName
    ? songFileName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_')
    : 'aerobatics_dogfight';
  const trimmed = base.slice(0, 48) || 'aerobatics_dogfight';
  return `${trimmed}_${width}x${height}.${ext}`;
}

export function triggerVideoDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
