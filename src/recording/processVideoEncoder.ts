import {
  ArrayBufferTarget as Mp4ArrayBufferTarget,
  Muxer as Mp4Muxer,
} from 'mp4-muxer';
import {
  ArrayBufferTarget as WebMArrayBufferTarget,
  Muxer as WebMMuxer,
} from 'webm-muxer';

export interface CodecSelection {
  container: 'mp4' | 'webm';
  ext: 'mp4' | 'webm';
  mimeType: string;
  label: string;
  videoCodec: string;
  muxerVideoCodec: 'avc' | 'V_VP9' | 'V_VP8';
  audioCodec: string | null;
  muxerAudioCodec: 'aac' | 'A_OPUS' | null;
}

export async function probeSupportedWebCodecsContainer(
  width: number,
  height: number,
  fps: number
): Promise<CodecSelection | null> {
  if (typeof VideoEncoder === 'undefined') {
    return null;
  }

  const pixelCount = width * height;
  const bitrate = pixelCount >= 1920 * 1080 ? 12_000_000 : 7_500_000;

  // 1. Try H.264 / MP4 first (most universally playable container)
  const h264Candidates = ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a', 'avc1.42001f'];
  for (const codec of h264Candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
      });
      if (support.supported) {
        let aacSupported = false;
        if (typeof AudioEncoder !== 'undefined') {
          try {
            const aacSupport = await AudioEncoder.isConfigSupported({
              codec: 'mp4a.40.2',
              sampleRate: 48000,
              numberOfChannels: 2,
              bitrate: 192_000,
            });
            aacSupported = Boolean(aacSupport.supported);
          } catch {
            aacSupported = false;
          }
        }
        if (aacSupported) {
          return {
            container: 'mp4',
            ext: 'mp4',
            mimeType: 'video/mp4',
            label: 'MP4 (H.264 + AAC)',
            videoCodec: codec,
            muxerVideoCodec: 'avc',
            audioCodec: 'mp4a.40.2',
            muxerAudioCodec: 'aac',
          };
        }
      }
    } catch {
      // Try next candidate
    }
  }

  // 2. Fallback to WebM (VP9 / VP8 + Opus — natively supported across Chromium/Firefox WebCodecs)
  const webmCandidates: Array<{ codec: string; muxer: 'V_VP9' | 'V_VP8'; label: string }> = [
    { codec: 'vp09.00.10.08', muxer: 'V_VP9', label: 'WebM (VP9 + Opus)' },
    { codec: 'vp8', muxer: 'V_VP8', label: 'WebM (VP8 + Opus)' },
  ];

  for (const cand of webmCandidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: cand.codec,
        width,
        height,
        bitrate,
        framerate: fps,
      });
      if (support.supported) {
        let opusSupported = false;
        if (typeof AudioEncoder !== 'undefined') {
          try {
            const opusSupport = await AudioEncoder.isConfigSupported({
              codec: 'opus',
              sampleRate: 48000,
              numberOfChannels: 2,
              bitrate: 192_000,
            });
            opusSupported = Boolean(opusSupport.supported);
          } catch {
            opusSupported = false;
          }
        }
        return {
          container: 'webm',
          ext: 'webm',
          mimeType: 'video/webm',
          label: opusSupported ? cand.label : `${cand.label.split(' ')[0]} Video`,
          videoCodec: cand.codec,
          muxerVideoCodec: cand.muxer,
          audioCodec: opusSupported ? 'opus' : null,
          muxerAudioCodec: opusSupported ? 'A_OPUS' : null,
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

export class ProcessVideoEncoderSession {
  public readonly codecInfo: CodecSelection;
  private readonly width: number;
  private readonly height: number;
  private readonly fps: number;
  private readonly frameDurationUs: number;

  private mp4Muxer: Mp4Muxer<Mp4ArrayBufferTarget> | null = null;
  private webmMuxer: WebMMuxer<WebMArrayBufferTarget> | null = null;
  private videoEncoder: VideoEncoder;
  private audioEncoder: AudioEncoder | null = null;
  private encoderError: Error | null = null;

  constructor(
    codecInfo: CodecSelection,
    width: number,
    height: number,
    fps: number,
    hasAudio: boolean
  ) {
    this.codecInfo = codecInfo;
    this.width = width;
    this.height = height;
    this.fps = fps;
    this.frameDurationUs = Math.round(1_000_000 / fps);

    const includeAudio = hasAudio && Boolean(codecInfo.audioCodec && codecInfo.muxerAudioCodec);

    if (codecInfo.container === 'mp4') {
      const target = new Mp4ArrayBufferTarget();
      this.mp4Muxer = new Mp4Muxer({
        target,
        video: {
          codec: 'avc',
          width,
          height,
          frameRate: fps,
        },
        audio: includeAudio
          ? {
              codec: 'aac',
              numberOfChannels: 2,
              sampleRate: 48000,
            }
          : undefined,
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });
    } else {
      const target = new WebMArrayBufferTarget();
      this.webmMuxer = new WebMMuxer({
        target,
        video: {
          codec: codecInfo.muxerVideoCodec === 'V_VP8' ? 'V_VP8' : 'V_VP9',
          width,
          height,
          frameRate: fps,
        },
        audio: includeAudio
          ? {
              codec: 'A_OPUS',
              numberOfChannels: 2,
              sampleRate: 48000,
            }
          : undefined,
        firstTimestampBehavior: 'offset',
      });
    }

    this.videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (this.mp4Muxer) {
          this.mp4Muxer.addVideoChunk(chunk, meta);
        } else if (this.webmMuxer) {
          this.webmMuxer.addVideoChunk(chunk, meta);
        }
      },
      error: (err) => {
        this.encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });

    const bitrate = width * height >= 1920 * 1080 ? 12_000_000 : 7_500_000;
    this.videoEncoder.configure({
      codec: codecInfo.videoCodec,
      width,
      height,
      bitrate,
      framerate: fps,
    });

    if (includeAudio && codecInfo.audioCodec) {
      this.audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          if (this.mp4Muxer) {
            this.mp4Muxer.addAudioChunk(chunk, meta);
          } else if (this.webmMuxer) {
            this.webmMuxer.addAudioChunk(chunk, meta);
          }
        },
        error: (err) => {
          this.encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });

      this.audioEncoder.configure({
        codec: codecInfo.audioCodec,
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 192_000,
      });
    }
  }

  public async encodeVideoFrame(
    sourceCanvas: HTMLCanvasElement,
    frameIndex: number
  ): Promise<void> {
    if (this.encoderError) throw this.encoderError;

    // Capture the WebGL drawing buffer synchronously BEFORE any async yield,
    // since preserveDrawingBuffer is false and the browser may clear it across awaits.
    const timestampUs = Math.round((frameIndex * 1_000_000) / this.fps);
    const frame = new VideoFrame(sourceCanvas, {
      timestamp: timestampUs,
      duration: this.frameDurationUs,
    });

    try {
      // Backpressure: prevent WebCodecs queue from growing unbounded on fast offline loops
      while (this.videoEncoder.encodeQueueSize > 6) {
        if (this.encoderError) throw this.encoderError;
        await new Promise((r) => window.setTimeout(r, 4));
      }

      if (this.encoderError) throw this.encoderError;
      const keyFrame = frameIndex % (this.fps * 2) === 0;
      this.videoEncoder.encode(frame, { keyFrame });
    } finally {
      frame.close();
    }
  }

  public async encodeAudioBuffer(audioBuffer: AudioBuffer): Promise<void> {
    if (!this.audioEncoder) return;
    if (this.encoderError) throw this.encoderError;

    const sampleRate = audioBuffer.sampleRate;
    const totalFrames = audioBuffer.length;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 =
      audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0;

    const chunkFrames = 1024;
    for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
      if (this.encoderError) throw this.encoderError;
      while (this.audioEncoder.encodeQueueSize > 16) {
        await new Promise((r) => window.setTimeout(r, 4));
      }
      const frames = Math.min(chunkFrames, totalFrames - offset);
      const planar = new Float32Array(frames * 2);
      planar.set(ch0.subarray(offset, offset + frames), 0);
      planar.set(ch1.subarray(offset, offset + frames), frames);

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels: 2,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data: planar,
      });
      this.audioEncoder.encode(audioData);
      audioData.close();
    }
  }

  public async finalize(): Promise<Blob> {
    if (this.encoderError) throw this.encoderError;
    await this.videoEncoder.flush();
    this.videoEncoder.close();

    if (this.audioEncoder) {
      await this.audioEncoder.flush();
      this.audioEncoder.close();
    }
    if (this.encoderError) throw this.encoderError;

    if (this.mp4Muxer) {
      this.mp4Muxer.finalize();
      return new Blob([this.mp4Muxer.target.buffer], { type: 'video/mp4' });
    }
    if (this.webmMuxer) {
      this.webmMuxer.finalize();
      return new Blob([this.webmMuxer.target.buffer], { type: 'video/webm' });
    }
    throw new Error('No muxer initialized');
  }

  public abort(): void {
    try {
      if (this.videoEncoder.state !== 'closed') this.videoEncoder.close();
    } catch {
      // Ignore
    }
    try {
      if (this.audioEncoder && this.audioEncoder.state !== 'closed') {
        this.audioEncoder.close();
      }
    } catch {
      // Ignore
    }
  }
}

export function pickRealtimeMediaRecorderMimeType(): {
  mimeType: string;
  ext: 'mp4' | 'webm';
} {
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const cand of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(cand.mimeType)) {
      return cand;
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}
