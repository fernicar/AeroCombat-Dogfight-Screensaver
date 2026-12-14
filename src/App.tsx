import React, { useState, useEffect, useCallback, useRef } from 'react';
import { DogfightCanvas, DogfightCanvasHandle } from './graphics/DogfightCanvas';
import { HudOverlay } from './ui/HudOverlay';
import { ModelViewerModal } from './ui/ModelViewerModal';
import { EnvironmentConfigPanel } from './ui/EnvironmentConfigPanel';
import { RadioCommsPanel } from './ui/RadioCommsPanel';
import { VideoRecordingModal } from './ui/VideoRecordingModal';
import { RecordingProgressOverlay } from './ui/RecordingProgressOverlay';
import {
  DEFAULT_RECORDING_CONFIG,
  LoadedSongInfo,
  RecordingProgressState,
  VideoRecordingConfig,
  formatDurationClock,
  triggerVideoDownload,
} from './recording/types';
import {
  EnvironmentConfig,
  EnvironmentRuntimeStats,
  getDefaultEnvironmentConfig,
} from './graphics/environment/environmentConfig';
import {
  BattleEntity,
  CameraMode,
  CloudMode,
  CombatEvent,
  JetModelPreset,
  SkyTheme,
} from './simulation/types';
import { DiagnosticReport } from './simulation/diagnostics';
import { soundManager } from './audio/SoundEffects';
import { ActiveRadioTransmission, radioComms } from './audio/RadioComms';
import {
  DNM_MODEL_OPTIONS,
  getAvailablePresetOptions,
  isPresetAvailable,
  refreshAvailableDnmModels,
  subscribeDnmAvailability,
} from './graphics/loaders/modelCatalog';
import {
  getTotalLiveryPreloadCount,
  preloadAllLiveryTextures,
} from './graphics/models/LiveryDecalEngine';

const INDIVIDUAL_DNM_IDS = new Set<string>(DNM_MODEL_OPTIONS.map((o) => o.id));

export default function App() {
  const [jets, setJets] = useState<BattleEntity[]>([]);
  const [recentEvents, setRecentEvents] = useState<CombatEvent[]>([]);
  const [fps, setFps] = useState<number>(60);
  const [cameraMode, setCameraMode] = useState<CameraMode>('cinematic');
  const [skyTheme, setSkyTheme] = useState<SkyTheme>('sunset');
  const [cloudMode, setCloudMode] = useState<CloudMode>('volumetric');
  const [environmentConfig, setEnvironmentConfig] = useState<EnvironmentConfig>(() =>
    getDefaultEnvironmentConfig('sunset')
  );
  const [environmentStats, setEnvironmentStats] = useState<EnvironmentRuntimeStats>({
    terrainTriangles: 0,
    worldRadius: 2736,
    forestTreesVisible: 0,
    forestTreesPool: 0,
  });
  const [showConfigPanel, setShowConfigPanel] = useState<boolean>(false);
  const [showRadioPanel, setShowRadioPanel] = useState<boolean>(false);
  const [activeTransmission, setActiveTransmission] = useState<ActiveRadioTransmission | null>(null);
  const [orangeModelPreset, setOrangeModelPreset] = useState<JetModelPreset>('procedural');
  const [purpleModelPreset, setPurpleModelPreset] = useState<JetModelPreset>('procedural');
  const [liveryLoadState, setLiveryLoadState] = useState<{
    ready: boolean;
    loaded: number;
    total: number;
    label: string;
  }>(() => ({
    ready: false,
    loaded: 0,
    total: getTotalLiveryPreloadCount(),
    label: 'Preparing SVG livery schemes...',
  }));
  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [lowFpsReport, setLowFpsReport] = useState<DiagnosticReport | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const [isOverlayOpen, setIsOverlayOpen] = useState<boolean>(false);
  const [showModelViewer, setShowModelViewer] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showRecordModal, setShowRecordModal] = useState<boolean>(false);
  const [recordingConfig, setRecordingConfig] = useState<VideoRecordingConfig>(() => ({
    ...DEFAULT_RECORDING_CONFIG,
  }));
  const [loadedSong, setLoadedSong] = useState<LoadedSongInfo | null>(null);
  const [recordingProgress, setRecordingProgress] = useState<RecordingProgressState>({
    active: false,
    mode: 'process',
    phase: 'idle',
    currentFrame: 0,
    totalFrames: 0,
    elapsedSec: 0,
    totalDurationSec: 0,
    etaSec: null,
  });
  const [recordingNotice, setRecordingNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const idleTimerRef = useRef<number | null>(null);
  const canvasRef = useRef<DogfightCanvasHandle | null>(null);
  const recordingAbortRef = useRef<AbortController | null>(null);
  const originalTitleRef = useRef<string>(document.title);
  const isRecording = recordingProgress.active;

  useEffect(() => {
    let cancelled = false;
    void radioComms.refreshStatus();
    const unsubRadio = radioComms.subscribeTransmission(setActiveTransmission);

    const syncPresetAvailability = () => {
      setOrangeModelPreset((prev) => (isPresetAvailable(prev) ? prev : 'procedural'));
      setPurpleModelPreset((prev) => (isPresetAvailable(prev) ? prev : 'procedural'));
    };

    const unsubDnm = subscribeDnmAvailability(syncPresetAvailability);
    void refreshAvailableDnmModels();

    void preloadAllLiveryTextures((loaded, total, label) => {
      if (cancelled) return;
      setLiveryLoadState({
        ready: loaded >= total,
        loaded,
        total,
        label,
      });
    }).then(() => {
      if (cancelled) return;
      const total = getTotalLiveryPreloadCount();
      setLiveryLoadState({
        ready: true,
        loaded: total,
        total,
        label: 'All liveries cached',
      });
    });

    return () => {
      cancelled = true;
      unsubRadio();
      unsubDnm();
    };
  }, []);

  // Switch sky theme cleanly: load the theme's atmospheric/sun/cloud defaults while preserving user's terrain & forest tuning
  const handleSelectSkyTheme = useCallback((nextTheme: SkyTheme) => {
    setSkyTheme(nextTheme);
    setEnvironmentConfig((prev) => {
      const defaults = getDefaultEnvironmentConfig(nextTheme);
      return {
        ...defaults,
        terrain: { ...prev.terrain },
        forest: { ...prev.forest },
      };
    });
  }, []);

  // Sync simulation data from the 3D canvas
  const handleSimulationUpdate = useCallback(
    (updatedJets: BattleEntity[], events: CombatEvent[], calculatedFps: number) => {
      setJets(updatedJets);
      setRecentEvents(events);
      setFps(calculatedFps);
    },
    []
  );

  // Triggered automatically when FPS drops to <= 10
  const handleLowFpsTriggered = useCallback((report: DiagnosticReport) => {
    setIsPaused(true);
    setLowFpsReport(report);
    // Ensure HUD is visible so the user sees the error notification and copy button
    setHudVisible(true);
  }, []);

  // Toggle Sound
  const handleToggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    soundManager.setMuted(nextMuted);
    if (nextMuted) {
      radioComms.stopCurrentTransmission();
    }
  }, [isMuted]);

  // Toggle Pause Mode
  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => !prev);
  }, []);

  // Toggle Fullscreen
  const handleToggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  // Cycle Camera Mode
  const cycleCameraMode = useCallback(() => {
    const modes: CameraMode[] = [
      'cinematic',
      'director',
      'chase',
      'firstPerson',
      'thirdPerson',
      'dogfight',
      'tactical',
      'orbit',
    ];
    setCameraMode((prev) => {
      const idx = modes.indexOf(prev);
      return modes[(idx + 1) % modes.length];
    });
  }, []);

  // Cycle Sky Theme
  const cycleSkyTheme = useCallback(() => {
    const themes: SkyTheme[] = ['sunset', 'twilight', 'desert', 'vector'];
    const idx = themes.indexOf(skyTheme);
    handleSelectSkyTheme(themes[(idx + 1) % themes.length]);
  }, [skyTheme, handleSelectSkyTheme]);

  // Toggle Cloud Renderer (3D Volumetric Raymarching vs Dual Canopy Belt)
  const handleToggleCloudMode = useCallback(() => {
    setCloudMode((prev) => (prev === 'volumetric' ? 'canopy' : 'volumetric'));
  }, []);

  // Cycle Orange / Purple Team Airframe Models
  const cycleOrangeModelPreset = useCallback(() => {
    const available = getAvailablePresetOptions().map((o) => o.id);
    if (available.length === 0) return;
    setOrangeModelPreset((prev) => {
      const idx = available.indexOf(prev);
      return available[(idx + 1) % available.length];
    });
  }, []);

  const cyclePurpleModelPreset = useCallback(() => {
    const available = getAvailablePresetOptions().map((o) => o.id);
    if (available.length === 0) return;
    setPurpleModelPreset((prev) => {
      const idx = available.indexOf(prev);
      return available[(idx + 1) % available.length];
    });
  }, []);

  // Recording lifecycle: launch Process Render or Real-Time Capture
  useEffect(() => {
    if (recordingProgress.active && recordingProgress.mode === 'realtime') {
      document.title = `REC ${formatDurationClock(recordingProgress.elapsedSec)} / ${formatDurationClock(recordingProgress.totalDurationSec)} — ${originalTitleRef.current}`;
    } else if (!recordingProgress.active) {
      document.title = originalTitleRef.current;
    }
  }, [
    recordingProgress.active,
    recordingProgress.mode,
    recordingProgress.elapsedSec,
    recordingProgress.totalDurationSec,
  ]);

  useEffect(() => {
    if (!recordingNotice) return;
    const id = window.setTimeout(() => setRecordingNotice(null), 6000);
    return () => window.clearTimeout(id);
  }, [recordingNotice]);

  const resetIdleRecordingState = useCallback(() => {
    setRecordingProgress({
      active: false,
      mode: 'process',
      phase: 'idle',
      currentFrame: 0,
      totalFrames: 0,
      elapsedSec: 0,
      totalDurationSec: 0,
      etaSec: null,
    });
  }, []);

  const handleStartRecording = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || recordingProgress.active) return;

    setRecordingNotice(null);
    setShowRecordModal(false);
    setShowConfigPanel(false);
    setShowRadioPanel(false);
    setShowModelViewer(false);

    if (recordingConfig.mode === 'process') {
      const controller = new AbortController();
      recordingAbortRef.current = controller;
      try {
        const result = await canvas.runProcessRecording(
          recordingConfig,
          loadedSong,
          setRecordingProgress,
          controller.signal
        );
        triggerVideoDownload(result.blob, result.filename);
        setRecordingNotice({
          kind: 'success',
          text: `Saved ${result.filename} (${result.containerLabel})`,
        });
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setRecordingNotice({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Process render failed.',
          });
        }
      } finally {
        recordingAbortRef.current = null;
        resetIdleRecordingState();
      }
    } else {
      setIsPaused(false);
      canvas.startRealtimeRecording(
        recordingConfig,
        loadedSong,
        setRecordingProgress,
        (result) => {
          triggerVideoDownload(result.blob, result.filename);
          resetIdleRecordingState();
          setRecordingNotice({
            kind: 'success',
            text: `Saved ${result.filename} (${result.containerLabel})`,
          });
        },
        (err) => {
          resetIdleRecordingState();
          setRecordingNotice({
            kind: 'error',
            text: err.message || 'Real-time recording failed.',
          });
        }
      );
    }
  }, [recordingConfig, loadedSong, recordingProgress.active, resetIdleRecordingState]);

  const handleCancelRecording = useCallback(() => {
    if (!recordingProgress.active) return;
    if (recordingProgress.mode === 'process') {
      recordingAbortRef.current?.abort();
    } else {
      canvasRef.current?.stopRealtimeRecording();
    }
  }, [recordingProgress.active, recordingProgress.mode]);

  // Inactivity detection for pure Screensaver experience
  const resetIdleTimer = useCallback(() => {
    if (isRecording) return;

    // Keep HUD visible while paused or while a selector/credits/config/radio/record panel is open
    if (
      isPaused ||
      isOverlayOpen ||
      showModelViewer ||
      showConfigPanel ||
      showRadioPanel ||
      showRecordModal
    ) {
      setHudVisible(true);
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
      }
      return;
    }

    setHudVisible(true);
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
    }
    // Auto-fade HUD after 5 seconds of inactivity
    idleTimerRef.current = window.setTimeout(() => {
      if (
        !isPaused &&
        !isOverlayOpen &&
        !showModelViewer &&
        !showConfigPanel &&
        !showRadioPanel &&
        !showRecordModal
      ) {
        setHudVisible(false);
      }
    }, 5000);
  }, [
    isRecording,
    isPaused,
    isOverlayOpen,
    showModelViewer,
    showConfigPanel,
    showRadioPanel,
    showRecordModal,
  ]);

  useEffect(() => {
    window.addEventListener('mousemove', resetIdleTimer);
    window.addEventListener('touchstart', resetIdleTimer);
    resetIdleTimer();

    return () => {
      window.removeEventListener('mousemove', resetIdleTimer);
      window.removeEventListener('touchstart', resetIdleTimer);
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, [resetIdleTimer]);

  // Keyboard navigation shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isRecording) {
        if (e.key === 'Escape') {
          e.preventDefault();
          handleCancelRecording();
        }
        return;
      }

      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return;

      // Do not intercept simulation keys while the 3D Model Viewer is open
      if (showModelViewer) return;

      if (e.key === 'Escape' && (showConfigPanel || showRadioPanel || showRecordModal)) {
        setShowConfigPanel(false);
        setShowRadioPanel(false);
        setShowRecordModal(false);
        return;
      }

      if (e.key === ',') {
        setShowRadioPanel(false);
        setShowRecordModal(false);
        setShowConfigPanel((v) => !v);
        resetIdleTimer();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePause();
        resetIdleTimer();
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'v':
          setShowConfigPanel(false);
          setShowRecordModal(false);
          setShowRadioPanel((v) => !v);
          resetIdleTimer();
          break;
        case 'r':
          setShowConfigPanel(false);
          setShowRadioPanel(false);
          setShowRecordModal((v) => !v);
          resetIdleTimer();
          break;
        case 'c':
          cycleCameraMode();
          resetIdleTimer();
          break;
        case 't':
          cycleSkyTheme();
          resetIdleTimer();
          break;
        case 'm':
          handleToggleMute();
          resetIdleTimer();
          break;
        case 'w':
          setWireframe((v) => !v);
          resetIdleTimer();
          break;
        case 'o':
          cycleOrangeModelPreset();
          resetIdleTimer();
          break;
        case 'p':
          cyclePurpleModelPreset();
          resetIdleTimer();
          break;
        case 'i':
          setShowModelViewer(true);
          break;
        case 'l':
          handleToggleCloudMode();
          resetIdleTimer();
          break;
        case 'h':
          setHudVisible((v) => !v);
          break;
        case 'f':
          handleToggleFullscreen();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isRecording,
    handleCancelRecording,
    showModelViewer,
    showConfigPanel,
    showRadioPanel,
    showRecordModal,
    cycleCameraMode,
    cycleSkyTheme,
    cycleOrangeModelPreset,
    cyclePurpleModelPreset,
    handleToggleCloudMode,
    handleToggleMute,
    handleTogglePause,
    handleToggleFullscreen,
    resetIdleTimer,
  ]);

  const initialViewerModelId = INDIVIDUAL_DNM_IDS.has(orangeModelPreset)
    ? orangeModelPreset
    : INDIVIDUAL_DNM_IDS.has(purpleModelPreset)
    ? purpleModelPreset
    : undefined;

  return (
    <main className="relative w-screen h-screen overflow-hidden select-none bg-neutral-950 font-sans">
      {/* 3D Combat Dogfight Viewport */}
      <DogfightCanvas
        ref={canvasRef}
        cameraMode={cameraMode}
        skyTheme={skyTheme}
        cloudMode={cloudMode}
        environmentConfig={environmentConfig}
        orangeModelPreset={orangeModelPreset}
        purpleModelPreset={purpleModelPreset}
        isPaused={(isPaused && !isRecording) || showModelViewer || !liveryLoadState.ready}
        wireframe={wireframe}
        onSimulationUpdate={handleSimulationUpdate}
        onEnvironmentStatsChange={setEnvironmentStats}
        onLowFpsTriggered={handleLowFpsTriggered}
      />

      {/* SVG Livery Pre-Cache Loading Bar */}
      {!liveryLoadState.ready && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/70 backdrop-blur-md">
          <div className="w-[min(420px,90vw)] rounded-xl border border-white/15 bg-neutral-900/90 p-5 shadow-2xl">
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
                Caching Squadron Liveries
              </span>
              <span className="font-mono text-xs text-neutral-300">
                {liveryLoadState.loaded} / {liveryLoadState.total}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-sm bg-neutral-800 border border-white/10">
              <div
                className="h-full bg-gradient-to-r from-orange-500 via-amber-400 to-purple-500 transition-[width] duration-150 ease-out"
                style={{
                  width: `${
                    liveryLoadState.total > 0
                      ? Math.min(100, Math.round((liveryLoadState.loaded / liveryLoadState.total) * 100))
                      : 100
                  }%`,
                }}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono text-neutral-400">
              <span className="truncate">{liveryLoadState.label}</span>
              <span>
                {liveryLoadState.total > 0
                  ? Math.round((liveryLoadState.loaded / liveryLoadState.total) * 100)
                  : 100}
                %
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Floating Aerospace HUD Overlay & Pause Controller */}
      <HudOverlay
        jets={jets}
        fps={fps}
        cameraMode={cameraMode}
        onSetCameraMode={(mode) => {
          setCameraMode(mode);
          resetIdleTimer();
        }}
        skyTheme={skyTheme}
        onSetSkyTheme={(theme) => {
          handleSelectSkyTheme(theme);
          resetIdleTimer();
        }}
        cloudMode={cloudMode}
        onToggleCloudMode={() => {
          handleToggleCloudMode();
          resetIdleTimer();
        }}
        orangeModelPreset={orangeModelPreset}
        onSetOrangeModelPreset={(preset) => {
          setOrangeModelPreset(preset);
          resetIdleTimer();
        }}
        purpleModelPreset={purpleModelPreset}
        onSetPurpleModelPreset={(preset) => {
          setPurpleModelPreset(preset);
          resetIdleTimer();
        }}
        onOpenModelViewer={() => {
          setShowConfigPanel(false);
          setShowRadioPanel(false);
          setShowModelViewer(true);
        }}
        onOverlayOpenChange={setIsOverlayOpen}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
        isPaused={isPaused}
        onTogglePause={handleTogglePause}
        wireframe={wireframe}
        onToggleWireframe={() => setWireframe((v) => !v)}
        lowFpsReport={lowFpsReport}
        onDismissLowFpsAlert={() => setLowFpsReport(null)}
        recentEvents={recentEvents}
        activeTransmission={activeTransmission}
        visible={hudVisible && liveryLoadState.ready}
        onToggleVisible={() => setHudVisible((v) => !v)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={handleToggleFullscreen}
        isConfigOpen={showConfigPanel}
        onToggleConfig={() => {
          setShowRadioPanel(false);
          setShowRecordModal(false);
          setShowConfigPanel((v) => !v);
          resetIdleTimer();
        }}
        isRadioPanelOpen={showRadioPanel}
        onToggleRadioPanel={() => {
          setShowConfigPanel(false);
          setShowRecordModal(false);
          setShowRadioPanel((v) => !v);
          resetIdleTimer();
        }}
        forceHideAll={isRecording}
        onOpenRecordModal={() => {
          setShowConfigPanel(false);
          setShowRadioPanel(false);
          setShowRecordModal(true);
          resetIdleTimer();
        }}
      />

      {/* Floating Draggable Environment Configuration Panel */}
      {showConfigPanel && !showModelViewer && !isRecording && (
        <EnvironmentConfigPanel
          config={environmentConfig}
          skyTheme={skyTheme}
          cloudMode={cloudMode}
          fps={fps}
          runtimeStats={environmentStats}
          onChangeConfig={setEnvironmentConfig}
          onSetCloudMode={(mode) => {
            setCloudMode(mode);
            resetIdleTimer();
          }}
          onSetSkyTheme={(theme) => {
            handleSelectSkyTheme(theme);
            resetIdleTimer();
          }}
          onResetDefaults={() => setEnvironmentConfig(getDefaultEnvironmentConfig(skyTheme))}
          onClose={() => {
            setShowConfigPanel(false);
            resetIdleTimer();
          }}
        />
      )}

      {/* Floating Tactical Radio Comms & Realtime VHF Post-FX Studio */}
      {showRadioPanel && !showModelViewer && !isRecording && (
        <RadioCommsPanel
          activeTransmission={activeTransmission}
          onClose={() => {
            setShowRadioPanel(false);
            resetIdleTimer();
          }}
        />
      )}

      {/* Video Recording & Music Export Modal */}
      {showRecordModal && !showModelViewer && !isRecording && (
        <VideoRecordingModal
          config={recordingConfig}
          song={loadedSong}
          onChangeConfig={setRecordingConfig}
          onSetSong={setLoadedSong}
          onStartRecording={() => void handleStartRecording()}
          onClose={() => {
            setShowRecordModal(false);
            resetIdleTimer();
          }}
        />
      )}

      {/* Process Render Progress Overlay (replaces live screen simulation while rendering offline) */}
      <RecordingProgressOverlay
        progress={recordingProgress}
        config={recordingConfig}
        song={loadedSong}
        onCancel={handleCancelRecording}
      />

      {/* Post-recording Completion / Error Toast */}
      {recordingNotice && !isRecording && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
          <div
            onClick={() => setRecordingNotice(null)}
            className={`cursor-pointer px-4 py-2 rounded-xl border text-xs font-medium shadow-2xl backdrop-blur-md ${
              recordingNotice.kind === 'success'
                ? 'bg-emerald-950/90 border-emerald-400/40 text-emerald-200'
                : 'bg-rose-950/90 border-rose-400/40 text-rose-200'
            }`}
          >
            {recordingNotice.text}
          </div>
        </div>
      )}

      {/* Interactive 3D DNM Model Viewer & Part Inspector */}
      {showModelViewer && !isRecording && (
        <ModelViewerModal
          initialModelId={initialViewerModelId}
          onClose={() => {
            setShowModelViewer(false);
            resetIdleTimer();
          }}
        />
      )}
    </main>
  );
}
