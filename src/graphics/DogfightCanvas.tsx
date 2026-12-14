import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { soundManager } from '../audio/SoundEffects';
import { radioComms } from '../audio/RadioComms';
import {
  RecordedOfflineRadioEvent,
  RecordedOfflineSfxEvent,
  renderOfflineAudioMix,
} from '../recording/offlineAudioMix';
import {
  ProcessVideoEncoderSession,
  pickRealtimeMediaRecorderMimeType,
  probeSupportedWebCodecsContainer,
} from '../recording/processVideoEncoder';
import {
  LoadedSongInfo,
  RecordingProgressState,
  VideoRecordingConfig,
  buildRecordingFilename,
  computeFadeBlackAlpha,
  getDimensionsForConfig,
} from '../recording/types';
import { CAMERA_TARGET_LERP_SPEED, WORLD_RADIUS } from '../simulation/constants';
import { DiagnosticReport } from '../simulation/diagnostics';
import { SimulationEngine } from '../simulation/engine';
import {
  BattleEntity,
  CameraMode,
  CloudMode,
  CombatEvent,
  JetModelPreset,
  SkyTheme,
  SoundEffectEvent,
} from '../simulation/types';
import { CombatProjectilesManager } from './effects/CombatProjectiles';
import { ExplosionPostFx } from './effects/ExplosionPostFx';
import { JetTrailManager } from './effects/RibbonTrails';
import { DirectorCameraController } from './DirectorCamera';
import { EnvironmentManager } from './environment/EnvironmentManager';
import {
  EnvironmentConfig,
  EnvironmentRuntimeStats,
} from './environment/environmentConfig';
import {
  resolveDecalSetForJet,
  resolveDnmUrlForJet,
  resolveLiverySchemeForJet,
  resolveNoseArtForJet,
  resolveProceduralProfileForJet,
  subscribeDnmAvailability,
} from './loaders/modelCatalog';
import { subscribeDecalSets } from './models/DecalSetEngine';
import { FighterJetMesh } from './models/FighterJetMesh';

export interface RecordingOutputResult {
  blob: Blob;
  filename: string;
  containerLabel: string;
}

export interface DogfightCanvasHandle {
  runProcessRecording: (
    config: VideoRecordingConfig,
    song: LoadedSongInfo | null,
    onProgress: (state: RecordingProgressState) => void,
    abortSignal: AbortSignal
  ) => Promise<RecordingOutputResult>;
  startRealtimeRecording: (
    config: VideoRecordingConfig,
    song: LoadedSongInfo | null,
    onProgress: (state: RecordingProgressState) => void,
    onComplete: (result: RecordingOutputResult) => void,
    onError: (err: Error) => void
  ) => void;
  stopRealtimeRecording: () => void;
}

interface DogfightCanvasProps {
  cameraMode: CameraMode;
  skyTheme: SkyTheme;
  cloudMode: CloudMode;
  environmentConfig: EnvironmentConfig;
  orangeModelPreset: JetModelPreset;
  purpleModelPreset: JetModelPreset;
  isPaused: boolean;
  wireframe: boolean;
  onSimulationUpdate: (
    jets: BattleEntity[],
    events: CombatEvent[],
    fps: number
  ) => void;
  onEnvironmentStatsChange?: (stats: EnvironmentRuntimeStats) => void;
  onLowFpsTriggered: (report: DiagnosticReport) => void;
}

interface OfflineCollector {
  simTimeSec: number;
  frameSfxQueue: SoundEffectEvent[];
  sfxEvents: RecordedOfflineSfxEvent[];
  radioEvents: RecordedOfflineRadioEvent[];
  lastRadioTimeSec: number;
  lastCatTimeSec: Map<string, number>;
}

interface RealtimeRecordingSession {
  config: VideoRecordingConfig;
  song: LoadedSongInfo | null;
  width: number;
  height: number;
  totalDurationSec: number;
  startPerfMs: number;
  lastProgressEmitMs: number;
  mediaRecorder: MediaRecorder;
  combinedStream: MediaStream;
  canvasStream: MediaStream;
  songSource: AudioBufferSourceNode | null;
  songGain: GainNode | null;
  prevCssText: string;
  stopped: boolean;
  onProgress: (state: RecordingProgressState) => void;
  stopFn: () => void;
}

interface RecordingRuntimeBridge {
  stepOfflineFrame: (
    dt: number,
    simTimeSec: number,
    fadeBlackAlpha: number,
    collector: OfflineCollector
  ) => void;
  beginOfflineRender: (width: number, height: number) => void;
  endOfflineRender: () => void;
  startRealtimeCapture: (
    config: VideoRecordingConfig,
    song: LoadedSongInfo | null,
    onProgress: (state: RecordingProgressState) => void,
    onComplete: (result: RecordingOutputResult) => void,
    onError: (err: Error) => void
  ) => void;
  stopRealtimeCapture: () => void;
}

export const DogfightCanvas = forwardRef<DogfightCanvasHandle, DogfightCanvasProps>(
  (
    {
      cameraMode,
      skyTheme,
      cloudMode,
      environmentConfig,
      orangeModelPreset,
      purpleModelPreset,
      isPaused,
      wireframe,
      onSimulationUpdate,
      onEnvironmentStatsChange,
      onLowFpsTriggered,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const cameraModeRef = useRef<CameraMode>(cameraMode);
    const skyThemeRef = useRef<SkyTheme>(skyTheme);
    const cloudModeRef = useRef<CloudMode>(cloudMode);
    const environmentConfigRef = useRef<EnvironmentConfig>(environmentConfig);
    const orangeModelPresetRef = useRef<JetModelPreset>(orangeModelPreset);
    const purpleModelPresetRef = useRef<JetModelPreset>(purpleModelPreset);
    const isPausedRef = useRef<boolean>(isPaused);
    const wireframeRef = useRef<boolean>(wireframe);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const environmentRef = useRef<EnvironmentManager | null>(null);
    const engineRef = useRef<SimulationEngine | null>(null);
    const jetMeshMapRef = useRef<Map<string, FighterJetMesh> | null>(null);
    const projectilesManagerRef = useRef<CombatProjectilesManager | null>(null);
    const onEnvironmentStatsChangeRef = useRef(onEnvironmentStatsChange);

    const processRenderingRef = useRef<boolean>(false);
    const offlineCollectorRef = useRef<OfflineCollector | null>(null);
    const realtimeSessionRef = useRef<RealtimeRecordingSession | null>(null);
    const runtimeBridgeRef = useRef<RecordingRuntimeBridge | null>(null);

    useEffect(() => {
      onEnvironmentStatsChangeRef.current = onEnvironmentStatsChange;
    }, [onEnvironmentStatsChange]);

    useEffect(() => {
      cameraModeRef.current = cameraMode;
    }, [cameraMode]);

    useEffect(() => {
      skyThemeRef.current = skyTheme;
    }, [skyTheme]);

    useEffect(() => {
      cloudModeRef.current = cloudMode;
      environmentRef.current?.setCloudMode(cloudMode);
    }, [cloudMode]);

    const terrainRebuildTimerRef = useRef<number | null>(null);
    const lastAppliedTerrainKeyRef = useRef<string>(
      `${environmentConfig.terrain.hexRadiusCells}:${environmentConfig.terrain.baseTriSide}:${environmentConfig.terrain.maxSubdivisionLevel}`
    );

    useEffect(() => {
      environmentConfigRef.current = environmentConfig;
      const env = environmentRef.current;
      const scene = sceneRef.current;
      if (!env || !scene) return;

      const nextTerrainKey = `${environmentConfig.terrain.hexRadiusCells}:${environmentConfig.terrain.baseTriSide}:${environmentConfig.terrain.maxSubdivisionLevel}`;
      const needsTerrainRebuild = nextTerrainKey !== lastAppliedTerrainKeyRef.current;

      // Apply all shader, cloud, fog, sun, and SDF forest updates instantaneously at 0ms
      env.applyConfig(
        environmentConfig,
        scene,
        rendererRef.current ?? undefined,
        cameraRef.current ?? undefined,
        needsTerrainRebuild
      );
      const lighting = env.getAtmosphereLighting();
      projectilesManagerRef.current?.syncAtmosphereLighting(
        lighting.theme,
        lighting.sunDirection,
        lighting.sunColor,
        lighting.fogColor,
        lighting.fogDensity
      );
      if (jetMeshMapRef.current) {
        for (const mesh of jetMeshMapRef.current.values()) {
          mesh.syncAtmosphereLighting(
            lighting.sunDirection,
            lighting.sunColor,
            lighting.fogColor,
            lighting.fogDensity
          );
        }
      }
      onEnvironmentStatsChangeRef.current?.(env.getRuntimeStats());

      if (needsTerrainRebuild) {
        if (terrainRebuildTimerRef.current !== null) {
          window.clearTimeout(terrainRebuildTimerRef.current);
        }
        terrainRebuildTimerRef.current = window.setTimeout(() => {
          terrainRebuildTimerRef.current = null;
          const currentEnv = environmentRef.current;
          const currentScene = sceneRef.current;
          if (!currentEnv || !currentScene) return;
          const latest = environmentConfigRef.current;
          lastAppliedTerrainKeyRef.current = `${latest.terrain.hexRadiusCells}:${latest.terrain.baseTriSide}:${latest.terrain.maxSubdivisionLevel}`;
          currentEnv.applyConfig(
            latest,
            currentScene,
            rendererRef.current ?? undefined,
            cameraRef.current ?? undefined,
            false
          );
          onEnvironmentStatsChangeRef.current?.(currentEnv.getRuntimeStats());
        }, 220);
      }

      return () => {
        if (terrainRebuildTimerRef.current !== null) {
          window.clearTimeout(terrainRebuildTimerRef.current);
          terrainRebuildTimerRef.current = null;
        }
      };
    }, [environmentConfig]);

    useEffect(() => {
      orangeModelPresetRef.current = orangeModelPreset;
      radioComms.setTeamModelPresets(orangeModelPreset, purpleModelPresetRef.current);
      const meshMap = jetMeshMapRef.current;
      const jets = engineRef.current?.jets;
      if (!meshMap) return;
      for (const [jetId, mesh] of meshMap.entries()) {
        if (mesh.team === 'orange') {
          const cycle = jets?.find((j) => j.id === jetId)?.modelCycleIndex ?? 0;
          const prof = resolveProceduralProfileForJet(jetId, 'orange', orangeModelPreset, cycle);
          mesh.setProceduralProfile(
            prof,
            resolveLiverySchemeForJet(jetId, orangeModelPreset, prof, cycle),
            resolveNoseArtForJet(jetId, orangeModelPreset, prof, cycle),
            resolveDecalSetForJet(jetId, orangeModelPreset, prof, cycle)
          );
          mesh.setDnmModel(resolveDnmUrlForJet(jetId, 'orange', orangeModelPreset, cycle));
        }
      }
    }, [orangeModelPreset]);

    useEffect(() => {
      purpleModelPresetRef.current = purpleModelPreset;
      radioComms.setTeamModelPresets(orangeModelPresetRef.current, purpleModelPreset);
      const meshMap = jetMeshMapRef.current;
      const jets = engineRef.current?.jets;
      if (!meshMap) return;
      for (const [jetId, mesh] of meshMap.entries()) {
        if (mesh.team === 'purple') {
          const cycle = jets?.find((j) => j.id === jetId)?.modelCycleIndex ?? 0;
          const prof = resolveProceduralProfileForJet(jetId, 'purple', purpleModelPreset, cycle);
          mesh.setProceduralProfile(
            prof,
            resolveLiverySchemeForJet(jetId, purpleModelPreset, prof, cycle),
            resolveNoseArtForJet(jetId, purpleModelPreset, prof, cycle),
            resolveDecalSetForJet(jetId, purpleModelPreset, prof, cycle)
          );
          mesh.setDnmModel(resolveDnmUrlForJet(jetId, 'purple', purpleModelPreset, cycle));
        }
      }
    }, [purpleModelPreset]);

    useEffect(() => {
      const syncAllJetModels = () => {
        radioComms.setTeamModelPresets(orangeModelPresetRef.current, purpleModelPresetRef.current);
        const meshMap = jetMeshMapRef.current;
        const jets = engineRef.current?.jets;
        if (!meshMap) return;
        for (const [jetId, mesh] of meshMap.entries()) {
          const preset =
            mesh.team === 'orange' ? orangeModelPresetRef.current : purpleModelPresetRef.current;
          const cycle = jets?.find((j) => j.id === jetId)?.modelCycleIndex ?? 0;
          const prof = resolveProceduralProfileForJet(jetId, mesh.team, preset, cycle);
          mesh.setProceduralProfile(
            prof,
            resolveLiverySchemeForJet(jetId, preset, prof, cycle),
            resolveNoseArtForJet(jetId, preset, prof, cycle),
            resolveDecalSetForJet(jetId, preset, prof, cycle)
          );
          mesh.setDnmModel(resolveDnmUrlForJet(jetId, mesh.team, preset, cycle));
        }
      };
      const unsubDnm = subscribeDnmAvailability(syncAllJetModels);
      const unsubDecals = subscribeDecalSets(syncAllJetModels);
      return () => {
        unsubDnm();
        unsubDecals();
      };
    }, []);

    useEffect(() => {
      isPausedRef.current = isPaused;
      soundManager.setPaused(isPaused);
    }, [isPaused]);

    useEffect(() => {
      wireframeRef.current = wireframe;
      if (jetMeshMapRef.current) {
        for (const mesh of jetMeshMapRef.current.values()) {
          mesh.setWireframe(wireframe);
        }
      }
      projectilesManagerRef.current?.setWireframe(wireframe);
      if (!sceneRef.current) return;
      const projectilesGroup = projectilesManagerRef.current?.group ?? null;
      sceneRef.current.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          if (child === environmentRef.current?.skyMesh) return;
          if (child === environmentRef.current?.cloudStratumMesh) return;
          if (child === environmentRef.current?.cloudBeltMesh) return;
          if (child === environmentRef.current?.cloudVolMesh) return;
          if (child === environmentRef.current?.sdfForest.mesh) return;
          if (child.userData.isAfterburnerPlume) return;
          if (child.userData.isVolumetricFire) return;
          if (child.userData.isSdfCockpit) return;
          if (projectilesGroup) {
            let ancestor: THREE.Object3D | null = child.parent;
            while (ancestor) {
              if (ancestor === projectilesGroup) return;
              ancestor = ancestor.parent;
            }
          }
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => {
              if ('wireframe' in m) m.wireframe = wireframe;
            });
          } else if ('wireframe' in child.material) {
            child.material.wireframe = wireframe;
          }
        }
      });
    }, [wireframe]);

    useImperativeHandle(
      ref,
      () => ({
        runProcessRecording: async (config, song, onProgress, abortSignal) => {
          const bridge = runtimeBridgeRef.current;
          const renderer = rendererRef.current;
          if (!bridge || !renderer) {
            throw new Error('3D viewport is not initialized yet.');
          }
          if (realtimeSessionRef.current || processRenderingRef.current) {
            throw new Error('A video recording session is already in progress.');
          }

          const { width, height } = getDimensionsForConfig(
            config.resolution,
            config.orientation
          );
          const totalDurationSec = Math.max(
            1,
            song ? song.durationSec : config.fallbackDurationSec
          );
          const fps = config.fps;
          const totalFrames = Math.max(1, Math.round(totalDurationSec * fps));
          const dt = 1 / fps;

          onProgress({
            active: true,
            mode: 'process',
            phase: 'preparing',
            currentFrame: 0,
            totalFrames,
            elapsedSec: 0,
            totalDurationSec,
            etaSec: null,
          });

          const codecInfo = await probeSupportedWebCodecsContainer(width, height, fps);
          if (!codecInfo) {
            throw new Error(
              'WebCodecs VideoEncoder is unavailable or does not support the requested resolution in this browser. Use Real-Time Capture mode instead.'
            );
          }

          if (abortSignal.aborted) {
            throw new DOMException('Recording cancelled', 'AbortError');
          }

          const radioCfg = radioComms.getConfig();
          const sfxVol = soundManager.getVolumeConfig();

          let radioBuffers = new Map<string, AudioBuffer>();
          if (radioCfg.enabled && radioCfg.volume > 0.001) {
            const decodeCtx = new OfflineAudioContext(1, 1, 48000);
            radioBuffers = await radioComms.preloadReadyClips(decodeCtx);
          }

          if (abortSignal.aborted) {
            throw new DOMException('Recording cancelled', 'AbortError');
          }

          const session = new ProcessVideoEncoderSession(
            codecInfo,
            width,
            height,
            fps,
            true
          );

          const collector: OfflineCollector = {
            simTimeSec: 0,
            frameSfxQueue: [],
            sfxEvents: [],
            radioEvents: [],
            lastRadioTimeSec: -10,
            lastCatTimeSec: new Map(),
          };

          const wasPaused = isPausedRef.current;
          soundManager.setPaused(true);
          radioComms.stopCurrentTransmission();

          bridge.beginOfflineRender(width, height);
          const renderStartMs = performance.now();
          let lastYieldMs = renderStartMs;
          let lastUiEmitMs = renderStartMs;

          try {
            for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
              if (abortSignal.aborted) {
                throw new DOMException('Recording cancelled', 'AbortError');
              }

              const simTimeSec = frameIdx * dt;
              collector.simTimeSec = simTimeSec;
              const fadeAlpha = computeFadeBlackAlpha(
                simTimeSec,
                totalDurationSec,
                config.fadeInSec,
                config.fadeOutSec
              );

              bridge.stepOfflineFrame(dt, simTimeSec, fadeAlpha, collector);
              await session.encodeVideoFrame(renderer.domElement, frameIdx);

              const nowMs = performance.now();
              if (nowMs - lastUiEmitMs >= 90 || frameIdx === totalFrames - 1) {
                lastUiEmitMs = nowMs;
                const elapsedWallSec = (nowMs - renderStartMs) / 1000;
                const done = frameIdx + 1;
                const fpsRate = done > 4 && elapsedWallSec > 0.05 ? done / elapsedWallSec : 0;
                const etaSec = fpsRate > 0 ? Math.max(0, (totalFrames - done) / fpsRate) : null;
                onProgress({
                  active: true,
                  mode: 'process',
                  phase: 'rendering',
                  currentFrame: done,
                  totalFrames,
                  elapsedSec: simTimeSec,
                  totalDurationSec,
                  etaSec,
                  containerLabel: codecInfo.label,
                });
              }

              // Yield cleanly every ~12ms so Cancel button & progress UI remain responsive
              if (nowMs - lastYieldMs >= 12) {
                lastYieldMs = nowMs;
                await new Promise((r) => window.setTimeout(r, 0));
              }
            }

            if (abortSignal.aborted) {
              throw new DOMException('Recording cancelled', 'AbortError');
            }

            onProgress({
              active: true,
              mode: 'process',
              phase: 'mixing_audio',
              currentFrame: totalFrames,
              totalFrames,
              elapsedSec: totalDurationSec,
              totalDurationSec,
              etaSec: null,
              containerLabel: codecInfo.label,
            });

            const mixedAudioBuffer = await renderOfflineAudioMix({
              songBuffer: song ? song.buffer : null,
              durationSec: totalDurationSec,
              songVolume: config.songVolume,
              fadeInSec: config.fadeInSec,
              fadeOutSec: config.fadeOutSec,
              sfxVolume: sfxVol,
              radioConfig: radioCfg,
              sfxEvents: collector.sfxEvents,
              radioEvents: collector.radioEvents,
              radioBuffers,
              sampleRate: 48000,
            });

            if (abortSignal.aborted) {
              throw new DOMException('Recording cancelled', 'AbortError');
            }

            onProgress({
              active: true,
              mode: 'process',
              phase: 'encoding_audio',
              currentFrame: totalFrames,
              totalFrames,
              elapsedSec: totalDurationSec,
              totalDurationSec,
              etaSec: null,
              containerLabel: codecInfo.label,
            });

            await session.encodeAudioBuffer(mixedAudioBuffer);

            if (abortSignal.aborted) {
              throw new DOMException('Recording cancelled', 'AbortError');
            }

            onProgress({
              active: true,
              mode: 'process',
              phase: 'finalizing',
              currentFrame: totalFrames,
              totalFrames,
              elapsedSec: totalDurationSec,
              totalDurationSec,
              etaSec: 0,
              containerLabel: codecInfo.label,
            });

            const blob = await session.finalize();
            const filename = buildRecordingFilename(
              song ? song.fileName : null,
              width,
              height,
              codecInfo.ext
            );
            return {
              blob,
              filename,
              containerLabel: codecInfo.label,
            };
          } catch (err) {
            session.abort();
            throw err;
          } finally {
            bridge.endOfflineRender();
            soundManager.setPaused(wasPaused);
          }
        },

        startRealtimeRecording: (config, song, onProgress, onComplete, onError) => {
          const bridge = runtimeBridgeRef.current;
          if (!bridge) {
            onError(new Error('3D viewport is not initialized yet.'));
            return;
          }
          bridge.startRealtimeCapture(config, song, onProgress, onComplete, onError);
        },

        stopRealtimeRecording: () => {
          runtimeBridgeRef.current?.stopRealtimeCapture();
        },
      }),
      []
    );

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      // 1. Scene, Camera & Renderer
      const scene = new THREE.Scene();
      sceneRef.current = scene;
      scene.background = new THREE.Color(0xef7a3c);

      const camera = new THREE.PerspectiveCamera(
        60,
        container.clientWidth / container.clientHeight,
        0.15,
        7000
      );
      cameraRef.current = camera;
      camera.position.set(0, 60, 150);

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        logarithmicDepthBuffer: true,
        powerPreference: 'high-performance',
      });
      rendererRef.current = renderer;
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setClearColor(0xef7a3c, 1.0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = environmentConfigRef.current.atmosphere.exposure;
      container.appendChild(renderer.domElement);

      // 2. Orbit Controls
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.minDistance = 8;
      controls.maxDistance = 420;
      controls.target.set(0, 0, 0);

      // 3. Environment
      const environment = new EnvironmentManager(scene);
      environmentRef.current = environment;
      scene.add(environment.group);
      environment.setTheme(skyThemeRef.current, scene);
      environment.setCloudMode(cloudModeRef.current);
      environment.applyConfig(environmentConfigRef.current, scene, renderer, camera);
      onEnvironmentStatsChangeRef.current?.(environment.getRuntimeStats());

      // 3b. Explosion White Flash & Chromatic Aberration + Video Fade Post-FX
      const explosionPostFx = new ExplosionPostFx(
        renderer,
        scene,
        camera,
        container.clientWidth,
        container.clientHeight
      );

      // 4. Combat Simulation Engine
      const engine = new SimulationEngine();
      engineRef.current = engine;

      engine.onSoundEffect = (fx) => {
        const offline = offlineCollectorRef.current;
        if (offline) {
          offline.frameSfxQueue.push(fx);
          if (fx.kind === 'explosion') {
            explosionPostFx.trigger(fx.position, fx.variant ?? 'air_kill', camera);
          }
          return;
        }
        switch (fx.kind) {
          case 'gun_burst':
            soundManager.playGunBurst(fx.position);
            break;
          case 'missile_launch':
            soundManager.playMissileLaunch(fx.position, fx.salvoSlot ?? 0);
            break;
          case 'flare_pop':
            soundManager.playFlarePop(fx.position);
            break;
          case 'explosion':
            soundManager.playExplosion(fx.position, fx.variant ?? 'air_kill');
            explosionPostFx.trigger(fx.position, fx.variant ?? 'air_kill', camera);
            break;
        }
      };

      radioComms.setTeamModelPresets(orangeModelPresetRef.current, purpleModelPresetRef.current);
      engine.onCombatEvent = (event) => {
        const offline = offlineCollectorRef.current;
        if (offline) {
          const resolved = radioComms.resolveClipForEvent(event);
          if (resolved) {
            const cfg = radioComms.getConfig();
            const minGapSec =
              cfg.chatterDensity === 'quiet'
                ? 5.4
                : cfg.chatterDensity === 'intense'
                  ? 1.25
                  : 2.8;
            const catCooldown =
              resolved.clip.priority === 3
                ? minGapSec * 0.65
                : resolved.clip.category === 'respawn'
                  ? minGapSec * 1.8
                  : minGapSec * 1.2;
            const lastCat = offline.lastCatTimeSec.get(resolved.clip.category) ?? -100;
            const globalGap = resolved.clip.priority === 3 ? minGapSec * 0.45 : minGapSec;

            if (
              offline.simTimeSec - offline.lastRadioTimeSec >= globalGap &&
              offline.simTimeSec - lastCat >= catCooldown
            ) {
              offline.lastRadioTimeSec = offline.simTimeSec;
              offline.lastCatTimeSec.set(resolved.clip.category, offline.simTimeSec);
              offline.radioEvents.push({
                timeSec: offline.simTimeSec,
                clipId: resolved.clip.id,
                displayTeam: resolved.displayTeam,
                lowCutHz: cfg.lowCutHz,
                highCutHz: cfg.highCutHz,
              });
            }
          }
          return;
        }
        radioComms.handleCombatEvent(event);
      };

      // 5. Jet Models & Trail Managers
      const jetMeshMap = new Map<string, FighterJetMesh>();
      jetMeshMapRef.current = jetMeshMap;
      const jetTrailMap = new Map<string, JetTrailManager>();
      const jetsGroup = new THREE.Group();
      scene.add(jetsGroup);

      const initialLighting = environment.getAtmosphereLighting();
      const sharedNoise3D = environment.getCloudNoise3D();
      for (const jet of engine.jets) {
        const initialPreset =
          jet.team === 'orange' ? orangeModelPresetRef.current : purpleModelPresetRef.current;
        const cycle = jet.modelCycleIndex ?? 0;
        const initialProfile = resolveProceduralProfileForJet(jet.id, jet.team, initialPreset, cycle);
        const mesh = new FighterJetMesh(
          jet.team,
          sharedNoise3D,
          initialProfile,
          resolveLiverySchemeForJet(jet.id, initialPreset, initialProfile, cycle),
          resolveNoseArtForJet(jet.id, initialPreset, initialProfile, cycle),
          resolveDecalSetForJet(jet.id, initialPreset, initialProfile, cycle)
        );
        mesh.syncAtmosphereLighting(
          initialLighting.sunDirection,
          initialLighting.sunColor,
          initialLighting.fogColor,
          initialLighting.fogDensity
        );
        mesh.setWireframe(wireframeRef.current);
        mesh.setDnmModel(resolveDnmUrlForJet(jet.id, jet.team, initialPreset));
        jetsGroup.add(mesh);
        jetMeshMap.set(jet.id, mesh);

        const trail = new JetTrailManager(jet.team);
        scene.add(trail.group);
        jetTrailMap.set(jet.id, trail);
      }

      // 6. Combat Projectiles
      const projectilesManager = new CombatProjectilesManager(environment.getCloudNoise3D());
      projectilesManager.syncAtmosphereLighting(
        initialLighting.theme,
        initialLighting.sunDirection,
        initialLighting.sunColor,
        initialLighting.fogColor,
        initialLighting.fogDensity
      );
      projectilesManager.setWireframe(wireframeRef.current);
      projectilesManager.setViewportHeight(container.clientHeight, renderer.getPixelRatio());
      projectilesManagerRef.current = projectilesManager;
      scene.add(projectilesManager.group);

      // 7. Resize & Scroll-Wheel Zoom Handlers
      const handleResize = () => {
        if (!container) return;
        // Never overwrite target resolution while offline or real-time recording is active
        if (processRenderingRef.current || realtimeSessionRef.current) return;
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width <= 0 || height <= 0) return;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height);
        const pixelRatio = renderer.getPixelRatio();
        projectilesManager.setViewportHeight(height, pixelRatio);
        explosionPostFx.setSize(width, height, pixelRatio);
      };
      window.addEventListener('resize', handleResize);

      // Per-camera zoom state (damped smoothly every frame)
      type ZoomableMode =
        | 'cinematic'
        | 'director'
        | 'chase'
        | 'thirdPerson'
        | 'dogfight'
        | 'tactical';
      const targetZoom: Record<ZoomableMode, number> = {
        cinematic: 1.0,
        director: 1.0,
        chase: 1.0,
        thirdPerson: 1.0,
        dogfight: 1.0,
        tactical: 1.0,
      };
      const currentZoom: Record<ZoomableMode, number> = {
        cinematic: 1.0,
        director: 1.0,
        chase: 1.0,
        thirdPerson: 1.0,
        dogfight: 1.0,
        tactical: 1.0,
      };
      let targetFirstPersonFov = 60;
      let currentFov = 60;
      let directorDesiredFov = 58;
      const directorCamera = new DirectorCameraController();

      const handleWheel = (e: WheelEvent) => {
        const activeMode = cameraModeRef.current;
        if (activeMode === 'orbit') return;

        e.preventDefault();
        const step = (Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120)) / 120;
        if (step === 0) return;

        if (activeMode === 'firstPerson') {
          targetFirstPersonFov = THREE.MathUtils.clamp(
            targetFirstPersonFov + step * 5.0,
            26,
            85
          );
        } else {
          const next = targetZoom[activeMode] * (1 + step * 0.14);
          const minZ =
            activeMode === 'thirdPerson' ||
            activeMode === 'chase' ||
            activeMode === 'director'
              ? 0.42
              : 0.35;
          const maxZ = activeMode === 'tactical' ? 2.1 : 2.8;
          targetZoom[activeMode] = THREE.MathUtils.clamp(next, minZ, maxZ);
        }
      };
      renderer.domElement.addEventListener('wheel', handleWheel, { passive: false });

      // 8. FPS Tracking & Auto-Pause State
      const startTime = performance.now();
      let lastTime = performance.now();
      let animationFrameId: number;
      let uiThrottleTimer = 0;
      let cinematicAngle = 0;
      let appliedTheme = skyThemeRef.current;
      let lastCameraMode: CameraMode = cameraModeRef.current;
      let lastFollowedJetId: string | null = null;

      // Reusable math helpers
      const zAxis = new THREE.Vector3(0, 0, 1);
      const yAxis = new THREE.Vector3(0, 1, 0);
      const xAxis = new THREE.Vector3(1, 0, 0);
      const rotY180 = new THREE.Quaternion().setFromAxisAngle(yAxis, Math.PI);
      const thirdPersonPitchDown = new THREE.Quaternion().setFromAxisAngle(xAxis, -0.14);
      const bankQuat = new THREE.Quaternion();
      const jetVisualQuat = new THREE.Quaternion();
      const desiredCamQuat = new THREE.Quaternion();
      const desiredCamPos = new THREE.Vector3();
      const localOffset = new THREE.Vector3();
      const offlineCamRight = new THREE.Vector3();

      const applyAircraftAlignedCamera = (
        mode: 'firstPerson' | 'thirdPerson',
        leaderJet: BattleEntity,
        dt: number,
        snap: boolean
      ) => {
        bankQuat.setFromAxisAngle(zAxis, leaderJet.bankAngle);
        jetVisualQuat.copy(leaderJet.quaternion).multiply(bankQuat);

        if (mode === 'firstPerson') {
          const jetMesh = jetMeshMap.get(leaderJet.id);
          if (jetMesh) {
            jetMesh.getCockpitCameraOffset(localOffset);
          } else {
            localOffset.set(0, 0.396, 0.468);
          }
          localOffset.applyQuaternion(jetVisualQuat);
          camera.position.copy(leaderJet.position).add(localOffset);
          camera.quaternion.copy(jetVisualQuat).multiply(rotY180);
        } else {
          const zoom = currentZoom.thirdPerson;
          localOffset.set(0, 3.0 * zoom, -12.5 * zoom).applyQuaternion(jetVisualQuat);
          desiredCamPos.copy(leaderJet.position).add(localOffset);
          desiredCamQuat
            .copy(jetVisualQuat)
            .multiply(rotY180)
            .multiply(thirdPersonPitchDown);

          const wrappedOrJumped =
            snap || camera.position.distanceTo(desiredCamPos) > WORLD_RADIUS * 0.8;

          if (wrappedOrJumped) {
            camera.position.copy(desiredCamPos);
            camera.quaternion.copy(desiredCamQuat);
          } else {
            const posAlpha = 1 - Math.exp(-10.0 * dt);
            const rotAlpha = 1 - Math.exp(-8.5 * dt);
            camera.position.lerp(desiredCamPos, posAlpha);
            camera.quaternion.slerp(desiredCamQuat, rotAlpha);
          }
        }
      };

      const syncSkyThemeAndZoom = (deltaSeconds: number) => {
        if (skyThemeRef.current !== appliedTheme) {
          appliedTheme = skyThemeRef.current;
          environment.setTheme(appliedTheme, scene);
          environment.applyConfig(environmentConfigRef.current, scene, renderer, camera);
          const themeLighting = environment.getAtmosphereLighting();
          projectilesManager.syncAtmosphereLighting(
            themeLighting.theme,
            themeLighting.sunDirection,
            themeLighting.sunColor,
            themeLighting.fogColor,
            themeLighting.fogDensity
          );
          for (const mesh of jetMeshMap.values()) {
            mesh.syncAtmosphereLighting(
              themeLighting.sunDirection,
              themeLighting.sunColor,
              themeLighting.fogColor,
              themeLighting.fogDensity
            );
          }
          onEnvironmentStatsChangeRef.current?.(environment.getRuntimeStats());
        }

        const zoomDamp = 1 - Math.exp(-10.0 * deltaSeconds);
        currentZoom.cinematic = THREE.MathUtils.lerp(
          currentZoom.cinematic,
          targetZoom.cinematic,
          zoomDamp
        );
        currentZoom.director = THREE.MathUtils.lerp(
          currentZoom.director,
          targetZoom.director,
          zoomDamp
        );
        currentZoom.chase = THREE.MathUtils.lerp(currentZoom.chase, targetZoom.chase, zoomDamp);
        currentZoom.thirdPerson = THREE.MathUtils.lerp(
          currentZoom.thirdPerson,
          targetZoom.thirdPerson,
          zoomDamp
        );
        currentZoom.dogfight = THREE.MathUtils.lerp(
          currentZoom.dogfight,
          targetZoom.dogfight,
          zoomDamp
        );
        currentZoom.tactical = THREE.MathUtils.lerp(
          currentZoom.tactical,
          targetZoom.tactical,
          zoomDamp
        );

        const desiredFov =
          cameraModeRef.current === 'firstPerson'
            ? targetFirstPersonFov
            : cameraModeRef.current === 'director'
              ? directorDesiredFov
              : 60;
        currentFov = THREE.MathUtils.lerp(currentFov, desiredFov, zoomDamp);
        if (Math.abs(camera.fov - currentFov) > 0.02) {
          camera.fov = currentFov;
          camera.updateProjectionMatrix();
        }
      };

      const stepActiveSimulationFrame = (
        deltaSeconds: number,
        simTimeSec: number,
        isOffline: boolean
      ) => {
        const simResult = engine.update(deltaSeconds);
        environment.update(deltaSeconds);

        const activeOrangeJets = simResult.jets.filter(
          (j) => j.team === 'orange' && !j.isDestroyed && !j.isWrecked
        );

        const mode = cameraModeRef.current;
        const modeChanged = mode !== lastCameraMode;
        let firstPersonJetId: string | null = null;

        if (mode === 'cinematic') {
          controls.enabled = false;
          controls.target.lerp(
            simResult.barycenter,
            deltaSeconds * CAMERA_TARGET_LERP_SPEED
          );

          cinematicAngle += deltaSeconds * 0.08;
          const zoom = currentZoom.cinematic;
          const orbitRadius = (145 + Math.sin(cinematicAngle * 0.5) * 25) * zoom;
          const orbitElevation = (45 + Math.cos(cinematicAngle * 0.3) * 20) * zoom;

          const targetCamPos = new THREE.Vector3(
            controls.target.x + Math.sin(cinematicAngle) * orbitRadius,
            controls.target.y + orbitElevation,
            controls.target.z + Math.cos(cinematicAngle) * orbitRadius
          );

          camera.position.lerp(targetCamPos, Math.min(1, deltaSeconds * 2.2));
          camera.lookAt(controls.target);
        } else if (mode === 'director') {
          controls.enabled = false;
          if (modeChanged) {
            directorCamera.reset();
          }
          const dirFrame = directorCamera.update(
            simResult.jets,
            simResult.missiles,
            engine.events,
            deltaSeconds,
            camera.aspect,
            currentZoom.director,
            modeChanged
          );
          if (dirFrame) {
            camera.position.copy(dirFrame.position);
            camera.quaternion.copy(dirFrame.quaternion);
            directorDesiredFov = dirFrame.fov;
          }
        } else if (mode === 'chase') {
          controls.enabled = false;
          const leaderJet =
            activeOrangeJets.find((j) => j.id === 'orange_0') ||
            activeOrangeJets[0] ||
            simResult.jets[0];

          if (leaderJet) {
            const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(
              leaderJet.quaternion
            );
            const up = new THREE.Vector3(0, 1, 0).applyQuaternion(
              leaderJet.quaternion
            );
            const zoom = currentZoom.chase;

            const chaseCamPos = leaderJet.position
              .clone()
              .sub(forward.clone().multiplyScalar(16 * zoom))
              .add(up.clone().multiplyScalar(4.5 * zoom));

            const lookTarget = leaderJet.position
              .clone()
              .add(forward.clone().multiplyScalar(25));

            camera.position.lerp(chaseCamPos, Math.min(1, deltaSeconds * 5.0));
            controls.target.lerp(lookTarget, Math.min(1, deltaSeconds * 6.0));
            camera.lookAt(controls.target);
          }
        } else if (mode === 'firstPerson' || mode === 'thirdPerson') {
          controls.enabled = false;
          const leaderJet =
            activeOrangeJets.find((j) => j.id === 'orange_0') ||
            activeOrangeJets[0] ||
            simResult.jets[0];

          if (leaderJet) {
            if (mode === 'firstPerson') {
              firstPersonJetId = leaderJet.id;
            }
            const shouldSnap = modeChanged || lastFollowedJetId !== leaderJet.id;
            applyAircraftAlignedCamera(mode, leaderJet, deltaSeconds, shouldSnap);
            lastFollowedJetId = leaderJet.id;
          }
        } else if (mode === 'dogfight') {
          controls.enabled = false;
          const firingJet =
            simResult.jets.find(
              (j) => j.burstState.active && !j.isDestroyed && !j.isWrecked
            ) ||
            activeOrangeJets[0] ||
            simResult.jets[0];

          if (firingJet) {
            controls.target.lerp(firingJet.position, deltaSeconds * 3.0);
            const zoom = currentZoom.dogfight;
            const offset = new THREE.Vector3(25 * zoom, 15 * zoom, 30 * zoom);
            const targetCamPos = firingJet.position.clone().add(offset);
            camera.position.lerp(targetCamPos, Math.min(1, deltaSeconds * 2.5));
            camera.lookAt(controls.target);
          }
        } else if (mode === 'tactical') {
          controls.enabled = false;
          const highTarget = new THREE.Vector3(0, 0, 0);
          controls.target.lerp(highTarget, deltaSeconds * 2.0);
          const zoom = currentZoom.tactical;
          const topDownPos = new THREE.Vector3(0, 200 * zoom, 110 * zoom);
          camera.position.lerp(topDownPos, Math.min(1, deltaSeconds * 3.0));
          camera.lookAt(controls.target);
        } else {
          controls.enabled = true;
          if (activeOrangeJets.length > 0) {
            controls.target.lerp(
              simResult.barycenter,
              deltaSeconds * CAMERA_TARGET_LERP_SPEED
            );
          }
          controls.update();
        }

        lastCameraMode = mode;

        // Update Jet 3D Visuals & Trails
        for (const jet of simResult.jets) {
          const mesh = jetMeshMap.get(jet.id);
          const trail = jetTrailMap.get(jet.id);

          if (mesh) {
            const teamPreset =
              jet.team === 'orange' ? orangeModelPresetRef.current : purpleModelPresetRef.current;
            const cycle = jet.modelCycleIndex ?? 0;
            const prof = resolveProceduralProfileForJet(jet.id, jet.team, teamPreset, cycle);
            mesh.setProceduralProfile(
              prof,
              resolveLiverySchemeForJet(jet.id, teamPreset, prof, cycle),
              resolveNoseArtForJet(jet.id, teamPreset, prof, cycle),
              resolveDecalSetForJet(jet.id, teamPreset, prof, cycle)
            );
            mesh.setDnmModel(
              resolveDnmUrlForJet(jet.id, jet.team, teamPreset, cycle)
            );
            mesh.position.copy(jet.position);
            mesh.quaternion.copy(jet.quaternion);
            mesh.visible = !jet.isDestroyed;
            mesh.setCockpitHidden(jet.id === firstPersonJetId);

            mesh.updateVisuals(
              jet.isWrecked,
              jet.bankAngle,
              simTimeSec,
              jet.burstState.active,
              jet.velocity
            );
          }

          if (trail) {
            if (!jet.isDestroyed) {
              trail.update(jet.position, jet.quaternion, jet.isWrecked);
            } else {
              trail.clearNormalTrail();
            }
          }
        }

        // Update Projectiles & Particles
        projectilesManager.updateTracers(simResult.tracers);
        projectilesManager.updateMissiles(simResult.missiles, deltaSeconds, simResult.jets);
        projectilesManager.updateFlares(simResult.flares, simTimeSec);
        projectilesManager.updateExplosions(
          engine.explosions,
          engine.shockwaves,
          simTimeSec
        );

        if (!isOffline) {
          soundManager.updateSpatialEnvironment(camera, simResult.jets, mode, deltaSeconds);
        }

        explosionPostFx.render(renderer, scene, camera, deltaSeconds, false);
        return simResult;
      };

      // Expose bridge methods for Process Render & Real-Time Recording
      let offlineSavedOpacity = '';
      runtimeBridgeRef.current = {
        beginOfflineRender: (width, height) => {
          processRenderingRef.current = true;
          offlineSavedOpacity = renderer.domElement.style.opacity;
          renderer.domElement.style.opacity = '0';
          renderer.setPixelRatio(1);
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          projectilesManager.setViewportHeight(height, 1);
          explosionPostFx.setSize(width, height, 1);
          explosionPostFx.clearImpulses();
          explosionPostFx.setFadeBlack(0);
        },
        stepOfflineFrame: (dt, simTimeSec, fadeBlackAlpha, collector) => {
          offlineCollectorRef.current = collector;
          collector.frameSfxQueue.length = 0;
          syncSkyThemeAndZoom(dt);
          explosionPostFx.setFadeBlack(fadeBlackAlpha);
          stepActiveSimulationFrame(dt, simTimeSec, true);

          if (collector.frameSfxQueue.length > 0) {
            offlineCamRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
            const camPosCopy = camera.position.clone();
            const camRightCopy = offlineCamRight.clone();
            for (const fx of collector.frameSfxQueue) {
              collector.sfxEvents.push({
                timeSec: simTimeSec,
                fx,
                camPos: camPosCopy,
                camRight: camRightCopy,
              });
            }
            collector.frameSfxQueue.length = 0;
          }
          offlineCollectorRef.current = null;
        },
        endOfflineRender: () => {
          offlineCollectorRef.current = null;
          processRenderingRef.current = false;
          explosionPostFx.setFadeBlack(0);
          explosionPostFx.clearImpulses();
          renderer.domElement.style.opacity = offlineSavedOpacity;
          renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
          handleResize();
          lastTime = performance.now();
        },

        startRealtimeCapture: (config, song, onProgress, onComplete, onError) => {
          if (realtimeSessionRef.current || processRenderingRef.current) {
            onError(new Error('A recording session is already running.'));
            return;
          }

          const { width, height } = getDimensionsForConfig(
            config.resolution,
            config.orientation
          );
          const totalDurationSec = Math.max(
            1,
            song ? song.durationSec : config.fallbackDurationSec
          );
          const { mimeType, ext } = pickRealtimeMediaRecorderMimeType();
          const containerLabel = ext === 'mp4' ? 'MP4' : 'WebM';

          if (typeof MediaRecorder === 'undefined') {
            onError(new Error('MediaRecorder is not supported in this browser.'));
            return;
          }

          soundManager.setRecordingForceUnmuted(true);
          const audioCtx = soundManager.getAudioContext();
          const captureDest = soundManager.getOrCreateCaptureDestination();
          const mixDest = soundManager.getRecordingMixDestination();

          if (!audioCtx || !captureDest) {
            soundManager.setRecordingForceUnmuted(false);
            onError(new Error('Unable to initialize Web Audio capture stream.'));
            return;
          }
          if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
          }

          // Size WebGL drawing buffer cleanly to exact target dimensions & aspect
          const prevCssText = renderer.domElement.style.cssText;
          renderer.setPixelRatio(1);
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          projectilesManager.setViewportHeight(height, 1);
          explosionPostFx.setSize(width, height, 1);

          // Fit portrait or landscape frame proportionally inside centered viewport without stretching
          renderer.domElement.style.position = 'absolute';
          renderer.domElement.style.left = '50%';
          renderer.domElement.style.top = '50%';
          renderer.domElement.style.transform = 'translate(-50%, -50%)';
          renderer.domElement.style.width = `min(100vw, calc(100vh * ${width} / ${height}))`;
          renderer.domElement.style.height = `min(100vh, calc(100vw * ${height} / ${width}))`;

          // Initialize black fade at t=0
          const initialFadeAlpha = computeFadeBlackAlpha(
            0,
            totalDurationSec,
            config.fadeInSec,
            config.fadeOutSec
          );
          explosionPostFx.setFadeBlack(initialFadeAlpha);
          soundManager.setRecordingFadeGain(1.0 - initialFadeAlpha);

          // Schedule song playback routed into shared outputGain (speakers + captureDest)
          let songSource: AudioBufferSourceNode | null = null;
          let songGain: GainNode | null = null;
          if (song && mixDest) {
            songSource = audioCtx.createBufferSource();
            songSource.buffer = song.buffer;
            songGain = audioCtx.createGain();
            songGain.gain.setValueAtTime(config.songVolume, audioCtx.currentTime);
            songSource.connect(songGain);
            songGain.connect(mixDest);
            songSource.start(audioCtx.currentTime);
          }

          const canvasStream = renderer.domElement.captureStream(config.fps);
          const tracks: MediaStreamTrack[] = [
            ...canvasStream.getVideoTracks(),
            ...captureDest.stream.getAudioTracks(),
          ];
          const combinedStream = new MediaStream(tracks);

          const pixelCount = width * height;
          const videoBitsPerSecond = pixelCount >= 1920 * 1080 ? 12_000_000 : 7_500_000;
          let recorder: MediaRecorder;
          try {
            recorder = new MediaRecorder(combinedStream, {
              mimeType,
              videoBitsPerSecond,
            });
          } catch {
            try {
              recorder = new MediaRecorder(combinedStream);
            } catch (err) {
              if (songSource) {
                try {
                  songSource.stop();
                } catch {
                  // Ignore
                }
              }
              soundManager.setRecordingFadeGain(1.0);
              soundManager.setRecordingForceUnmuted(false);
              renderer.domElement.style.cssText = prevCssText;
              renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
              explosionPostFx.setFadeBlack(0);
              handleResize();
              onError(err instanceof Error ? err : new Error('Failed to start MediaRecorder.'));
              return;
            }
          }

          const chunks: Blob[] = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              chunks.push(ev.data);
            }
          };

          const cleanupSession = () => {
            const active = realtimeSessionRef.current;
            if (active && active.mediaRecorder === recorder) {
              realtimeSessionRef.current = null;
            }
            if (songSource) {
              try {
                songSource.stop();
                songSource.disconnect();
              } catch {
                // Ignore
              }
            }
            if (songGain) {
              try {
                songGain.disconnect();
              } catch {
                // Ignore
              }
            }
            canvasStream.getTracks().forEach((t) => t.stop());
            soundManager.setRecordingFadeGain(1.0);
            soundManager.setRecordingForceUnmuted(false);
            explosionPostFx.setFadeBlack(0);
            renderer.domElement.style.cssText = prevCssText;
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
            handleResize();
          };

          recorder.onerror = () => {
            cleanupSession();
            onError(new Error('Real-time MediaRecorder encountered a capture error.'));
          };

          recorder.onstop = () => {
            cleanupSession();
            const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
            const filename = buildRecordingFilename(
              song ? song.fileName : null,
              width,
              height,
              ext
            );
            onComplete({
              blob,
              filename,
              containerLabel,
            });
          };

          const stopFn = () => {
            const active = realtimeSessionRef.current;
            if (!active || active.stopped) return;
            active.stopped = true;
            if (recorder.state !== 'inactive') {
              try {
                recorder.stop();
              } catch {
                cleanupSession();
              }
            } else {
              cleanupSession();
            }
          };

          const startPerfMs = performance.now();
          realtimeSessionRef.current = {
            config,
            song,
            width,
            height,
            totalDurationSec,
            startPerfMs,
            lastProgressEmitMs: startPerfMs,
            mediaRecorder: recorder,
            combinedStream,
            canvasStream,
            songSource,
            songGain,
            prevCssText,
            stopped: false,
            onProgress,
            stopFn,
          };

          recorder.start(250);
          onProgress({
            active: true,
            mode: 'realtime',
            phase: 'recording_live',
            currentFrame: 0,
            totalFrames: Math.round(totalDurationSec * config.fps),
            elapsedSec: 0,
            totalDurationSec,
            etaSec: totalDurationSec,
            containerLabel,
          });
        },

        stopRealtimeCapture: () => {
          realtimeSessionRef.current?.stopFn();
        },
      };

      // Rolling FPS tracking
      const fpsWindow: number[] = [];
      const maxWindowSize = 25;
      let currentCalculatedFps = 60;
      let frameCount = 0;
      let hasTriggeredLowFpsError = false;

      const animate = (currentTime: number) => {
        animationFrameId = requestAnimationFrame(animate);

        // During offline Process Render, the rAF loop yields entirely so there's zero GPU contention
        if (processRenderingRef.current) {
          lastTime = currentTime;
          return;
        }

        const deltaMs = currentTime - lastTime;
        const deltaSeconds = Math.min(deltaMs / 1000, 0.1);
        lastTime = currentTime;
        frameCount++;

        // Compute rolling FPS
        if (deltaMs > 0) {
          const instantFps = 1000 / deltaMs;
          fpsWindow.push(instantFps);
          if (fpsWindow.length > maxWindowSize) fpsWindow.shift();
          const sum = fpsWindow.reduce((a, b) => a + b, 0);
          currentCalculatedFps = sum / fpsWindow.length;
        }

        // Real-Time Video Recording fade & auto-stop tracking
        const rtSession = realtimeSessionRef.current;
        if (rtSession && !rtSession.stopped) {
          const elapsedSec = Math.max(0, (currentTime - rtSession.startPerfMs) / 1000);
          const fadeAlpha = computeFadeBlackAlpha(
            elapsedSec,
            rtSession.totalDurationSec,
            rtSession.config.fadeInSec,
            rtSession.config.fadeOutSec
          );
          explosionPostFx.setFadeBlack(fadeAlpha);
          soundManager.setRecordingFadeGain(1.0 - fadeAlpha);

          if (currentTime - rtSession.lastProgressEmitMs >= 100) {
            rtSession.lastProgressEmitMs = currentTime;
            rtSession.onProgress({
              active: true,
              mode: 'realtime',
              phase: 'recording_live',
              currentFrame: Math.round(elapsedSec * rtSession.config.fps),
              totalFrames: Math.round(rtSession.totalDurationSec * rtSession.config.fps),
              elapsedSec: Math.min(elapsedSec, rtSession.totalDurationSec),
              totalDurationSec: rtSession.totalDurationSec,
              etaSec: Math.max(0, rtSession.totalDurationSec - elapsedSec),
            });
          }

          if (elapsedSec >= rtSession.totalDurationSec) {
            rtSession.stopFn();
          }
        }

        // --- AUTOMATIC PAUSE ON FPS <= 10 (disabled during real-time recording) ---
        const uptimeSec = (currentTime - startTime) / 1000;
        if (
          !rtSession &&
          uptimeSec > 3.0 &&
          !hasTriggeredLowFpsError &&
          currentCalculatedFps <= 10.0
        ) {
          hasTriggeredLowFpsError = true;

          const report: DiagnosticReport = {
            timestamp: new Date().toISOString(),
            fps: Math.round(currentCalculatedFps * 10) / 10,
            frameDeltaMs: Math.round(deltaMs * 10) / 10,
            frameCount,
            uptimeSeconds: Math.round(uptimeSec * 10) / 10,
            triggerReason: `Framerate dropped to ${currentCalculatedFps.toFixed(1)} FPS (<= 10.0 FPS threshold)`,
            memory: {
              geometries: renderer.info.memory.geometries,
              textures: renderer.info.memory.textures,
            },
            render: {
              calls: renderer.info.render.calls,
              triangles: renderer.info.render.triangles,
              points: renderer.info.render.points,
              lines: renderer.info.render.lines,
              frame: renderer.info.render.frame,
            },
            simulation: {
              jetsTotal: engine.jets.length,
              jetsAlive: engine.jets.filter((j) => !j.isDestroyed && !j.isWrecked).length,
              jetsWrecked: engine.jets.filter((j) => j.isWrecked).length,
              tracersCount: engine.tracers.length,
              missilesCount: engine.missiles.length,
              flaresCount: engine.flares.length,
              explosionsCount: engine.explosions.length,
              shockwavesCount: engine.shockwaves.length,
            },
            projectileMeshPool: projectilesManager.getStats(),
            jetsDetail: engine.jets.map((j) => ({
              id: j.id,
              team: j.team,
              role: j.aiState,
              isWrecked: j.isWrecked,
              isDestroyed: j.isDestroyed,
              targetId: j.targetId,
              altitude: Math.round(j.position.y * 10) / 10,
              speed: Math.round(j.velocity.length() * 10) / 10,
            })),
          };

          console.error(
            `[AeroCombat ERROR] AUTOMATIC PAUSE TRIGGERED: Low FPS threshold breached (${currentCalculatedFps.toFixed(1)} FPS <= 10.0 FPS). Diagnostic Report:\n` +
              JSON.stringify(report, null, 2)
          );

          onLowFpsTriggered(report);
        }

        syncSkyThemeAndZoom(deltaSeconds);

        // If paused (and not recording live), keep camera interactive without advancing physics
        if (isPausedRef.current && !rtSession) {
          const pausedMode = cameraModeRef.current;
          const pausedModeChanged = pausedMode !== lastCameraMode;
          if (pausedModeChanged) {
            for (const mesh of jetMeshMap.values()) mesh.setCockpitHidden(false);
            if (pausedMode === 'director') {
              directorCamera.reset();
            }
          }
          if (pausedMode === 'firstPerson' || pausedMode === 'thirdPerson') {
            controls.enabled = false;
            const activeOrange = engine.jets.filter(
              (j) => j.team === 'orange' && !j.isDestroyed && !j.isWrecked
            );
            const leaderJet =
              activeOrange.find((j) => j.id === 'orange_0') ||
              activeOrange[0] ||
              engine.jets[0];
            if (leaderJet) {
              if (pausedMode === 'firstPerson') {
                jetMeshMap.get(leaderJet.id)?.setCockpitHidden(true);
              }
              applyAircraftAlignedCamera(
                pausedMode,
                leaderJet,
                deltaSeconds,
                pausedModeChanged
              );
              lastFollowedJetId = leaderJet.id;
            }
          } else if (pausedMode === 'director') {
            controls.enabled = false;
            const dirFrame = directorCamera.update(
              engine.jets,
              engine.missiles,
              engine.events,
              0.001,
              camera.aspect,
              currentZoom.director,
              pausedModeChanged
            );
            if (dirFrame) {
              camera.position.copy(dirFrame.position);
              camera.quaternion.copy(dirFrame.quaternion);
              directorDesiredFov = dirFrame.fov;
            }
          } else if (pausedMode === 'orbit') {
            controls.enabled = true;
            controls.update();
          }
          lastCameraMode = pausedMode;
          explosionPostFx.render(renderer, scene, camera, deltaSeconds, true);

          uiThrottleTimer += deltaSeconds;
          if (uiThrottleTimer > 0.15) {
            uiThrottleTimer = 0;
            onSimulationUpdate([...engine.jets], [...engine.events], currentCalculatedFps);
          }
          return;
        }

        stepActiveSimulationFrame(deltaSeconds, currentTime * 0.001, false);

        // Throttled UI State synchronization (paused during active recording for max frame pacing)
        if (!rtSession) {
          uiThrottleTimer += deltaSeconds;
          if (uiThrottleTimer > 0.12) {
            uiThrottleTimer = 0;
            onSimulationUpdate(
              [...engine.jets],
              [...engine.events],
              Math.round(currentCalculatedFps)
            );
          }
        }
      };

      animationFrameId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(animationFrameId);
        realtimeSessionRef.current?.stopFn();
        runtimeBridgeRef.current = null;
        window.removeEventListener('resize', handleResize);
        renderer.domElement.removeEventListener('wheel', handleWheel);
        controls.dispose();
        explosionPostFx.dispose();
        environment.dispose();
        projectilesManager.dispose();
        projectilesManagerRef.current = null;
        for (const mesh of jetMeshMap.values()) mesh.dispose();
        jetMeshMapRef.current = null;
        for (const trail of jetTrailMap.values()) trail.dispose();
        renderer.dispose();
        rendererRef.current = null;
        cameraRef.current = null;
        environmentRef.current = null;
        if (container.contains(renderer.domElement)) {
          container.removeChild(renderer.domElement);
        }
      };
    }, [onLowFpsTriggered, onSimulationUpdate]);

    return (
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full overflow-hidden bg-black"
      />
    );
  }
);

DogfightCanvas.displayName = 'DogfightCanvas';
