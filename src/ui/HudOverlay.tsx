import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Camera,
  Check,
  ChevronDown,
  Cloud,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Info,
  Layers,
  Maximize2,
  Minimize2,
  Palette,
  Pause,
  Play,
  Radio,
  Settings,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DiagnosticReport } from '../simulation/diagnostics';
import {
  BattleEntity,
  CameraMode,
  CloudMode,
  CombatEvent,
  JetModelPreset,
  SkyTheme,
} from '../simulation/types';
import {
  getActiveModderIds,
  getAvailablePresetOptions,
  getPresetShortLabel,
  MODDER_METADATA,
  ModelPresetOption,
  subscribeDnmAvailability,
} from '../graphics/loaders/modelCatalog';
import { ActiveRadioTransmission } from '../audio/RadioComms';

interface HudOverlayProps {
  jets: BattleEntity[];
  fps: number;
  cameraMode: CameraMode;
  onSetCameraMode: (mode: CameraMode) => void;
  skyTheme: SkyTheme;
  onSetSkyTheme: (theme: SkyTheme) => void;
  cloudMode: CloudMode;
  onToggleCloudMode: () => void;
  orangeModelPreset: JetModelPreset;
  onSetOrangeModelPreset: (preset: JetModelPreset) => void;
  purpleModelPreset: JetModelPreset;
  onSetPurpleModelPreset: (preset: JetModelPreset) => void;
  onOpenModelViewer: () => void;
  onOverlayOpenChange?: (open: boolean) => void;
  isMuted: boolean;
  onToggleMute: () => void;
  isPaused: boolean;
  onTogglePause: () => void;
  wireframe: boolean;
  onToggleWireframe: () => void;
  lowFpsReport: DiagnosticReport | null;
  onDismissLowFpsAlert: () => void;
  recentEvents: CombatEvent[];
  activeTransmission: ActiveRadioTransmission | null;
  visible: boolean;
  onToggleVisible: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  isConfigOpen: boolean;
  onToggleConfig: () => void;
  isRadioPanelOpen: boolean;
  onToggleRadioPanel: () => void;
  forceHideAll?: boolean;
  onOpenRecordModal: () => void;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  jets,
  fps,
  cameraMode,
  onSetCameraMode,
  skyTheme,
  onSetSkyTheme,
  cloudMode,
  onToggleCloudMode,
  orangeModelPreset,
  onSetOrangeModelPreset,
  purpleModelPreset,
  onSetPurpleModelPreset,
  onOpenModelViewer,
  onOverlayOpenChange,
  isMuted,
  onToggleMute,
  isPaused,
  onTogglePause,
  wireframe,
  onToggleWireframe,
  lowFpsReport,
  onDismissLowFpsAlert,
  recentEvents,
  activeTransmission,
  visible,
  onToggleVisible,
  isFullscreen,
  onToggleFullscreen,
  isConfigOpen,
  onToggleConfig,
  isRadioPanelOpen,
  onToggleRadioPanel,
  forceHideAll = false,
  onOpenRecordModal,
}) => {
  const [copied, setCopied] = useState<boolean>(false);
  const [showJsonDetails, setShowJsonDetails] = useState<boolean>(false);
  const [openTeamPicker, setOpenTeamPicker] = useState<'orange' | 'purple' | null>(null);
  const [showCredits, setShowCredits] = useState<boolean>(false);

  const pickerContainerRef = useRef<HTMLDivElement | null>(null);

  // Notify parent when any interactive menu/modal is open so HUD doesn't auto-fade
  useEffect(() => {
    onOverlayOpenChange?.(openTeamPicker !== null || showCredits);
  }, [openTeamPicker, showCredits, onOverlayOpenChange]);

  // Close dropdowns on outside click or Escape
  useEffect(() => {
    if (!openTeamPicker && !showCredits) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (
        openTeamPicker &&
        pickerContainerRef.current &&
        !pickerContainerRef.current.contains(e.target as Node)
      ) {
        setOpenTeamPicker(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenTeamPicker(null);
        setShowCredits(false);
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openTeamPicker, showCredits]);

  const [dnmRevision, setDnmRevision] = useState<number>(0);

  useEffect(() => {
    return subscribeDnmAvailability(() => setDnmRevision((r) => r + 1));
  }, []);

  const availableModders = useMemo(() => {
    void dnmRevision;
    return getActiveModderIds(jets, orangeModelPreset, purpleModelPreset);
  }, [jets, orangeModelPreset, purpleModelPreset, dnmRevision]);

  const hasAnyModderCredits = availableModders.size > 0;

  useEffect(() => {
    if (!hasAnyModderCredits && showCredits) {
      setShowCredits(false);
    }
  }, [hasAnyModderCredits, showCredits]);

  const modderSummaryNames = useMemo(
    () =>
      MODDER_METADATA.filter((m) => availableModders.has(m.id)).map(
        (m) => m.shortName
      ),
    [availableModders]
  );

  const modderSummaryString = modderSummaryNames.join(' · ');

  const modderTooltipList = useMemo(
    () =>
      MODDER_METADATA.filter((m) => availableModders.has(m.id))
        .map((m) => m.shortName)
        .join(', '),
    [availableModders]
  );

  const availableCreditRefs = useMemo(
    () =>
      MODDER_METADATA.filter(
        (m) => availableModders.has(m.id) && m.id !== 'tyonibukunn' && m.creditFile
      )
        .map((m) => m.creditFile as string)
        .join(' · '),
    [availableModders]
  );

  const groupedPresets = useMemo(() => {
    void dnmRevision;
    const options = getAvailablePresetOptions();
    const groups: { category: ModelPresetOption['category']; options: ModelPresetOption[] }[] = [];
    for (const option of options) {
      let group = groups.find((g) => g.category === option.category);
      if (!group) {
        group = { category: option.category, options: [] };
        groups.push(group);
      }
      group.options.push(option);
    }
    return groups;
  }, [dnmRevision]);

  const orangeJets = jets.filter((j) => j.team === 'orange');
  const purpleJets = jets.filter((j) => j.team === 'purple');

  const orangeActiveCount = orangeJets.filter((j) => !j.isWrecked && !j.isDestroyed).length;
  const purpleActiveCount = purpleJets.filter((j) => !j.isWrecked && !j.isDestroyed).length;

  const cameraOptions: { id: CameraMode; label: string }[] = [
    { id: 'cinematic', label: 'Cinematic' },
    { id: 'director', label: "Director's View" },
    { id: 'chase', label: 'Eagle Chase' },
    { id: 'firstPerson', label: '1st Person' },
    { id: 'thirdPerson', label: '3rd Person' },
    { id: 'dogfight', label: 'Dogfight Cam' },
    { id: 'tactical', label: 'Tactical View' },
    { id: 'orbit', label: 'Free Orbit' },
  ];

  const themeOptions: { id: SkyTheme; label: string }[] = [
    { id: 'sunset', label: 'Sunset' },
    { id: 'twilight', label: 'Twilight' },
    { id: 'desert', label: 'Desert' },
    { id: 'vector', label: 'Retro 80s' },
  ];

  const handleCopyDiagnostics = () => {
    if (!lowFpsReport) return;
    const reportString = JSON.stringify(lowFpsReport, null, 2);
    navigator.clipboard.writeText(reportString).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  };

  const renderTeamDropdown = (team: 'orange' | 'purple') => {
    const isOrange = team === 'orange';
    const currentPreset = isOrange ? orangeModelPreset : purpleModelPreset;
    const onSelect = isOrange ? onSetOrangeModelPreset : onSetPurpleModelPreset;

    return (
      <div
        onWheel={(e) => e.stopPropagation()}
        className="absolute right-0 top-full mt-2 w-64 max-h-80 overflow-y-auto rounded-xl bg-neutral-950/95 border border-white/15 shadow-2xl p-1.5 z-40"
      >
        <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-white/10 mb-1">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${isOrange ? 'bg-orange-400' : 'bg-purple-400'}`}
            />
            <span className="text-[11px] font-semibold tracking-wide uppercase text-white/90">
              {isOrange ? 'Orange Squadron Model' : 'Purple Squadron Model'}
            </span>
          </div>
          <span className="text-[10px] font-mono text-white/40">
            {isOrange ? 'Key: O' : 'Key: P'}
          </span>
        </div>

        <div className="space-y-2 py-0.5">
          {groupedPresets.map((group) => (
            <div key={group.category}>
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-white/40">
                {group.category}
              </div>
              <div className="space-y-0.5">
                {group.options.map((opt) => {
                  const active = opt.id === currentPreset;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => {
                        onSelect(opt.id);
                        setOpenTeamPicker(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                        active
                          ? isOrange
                            ? 'bg-orange-500/20 text-orange-200 font-semibold border border-orange-400/30'
                            : 'bg-purple-500/20 text-purple-200 font-semibold border border-purple-400/30'
                          : 'text-white/75 hover:text-white hover:bg-white/10 border border-transparent'
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      {active && (
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isOrange ? 'text-orange-400' : 'text-purple-400'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {hasAnyModderCredits && (
          <div className="mt-1.5 pt-1.5 px-2.5 pb-1 border-t border-white/10 flex items-center justify-between text-[10px] text-white/45">
            <span className="truncate">Models: {modderSummaryString}</span>
            <button
              onClick={() => {
                setOpenTeamPicker(null);
                setShowCredits(true);
              }}
              className="text-sky-400 hover:text-sky-300 underline underline-offset-2 shrink-0 ml-2"
            >
              Credits
            </button>
          </div>
        )}
      </div>
    );
  };

  if (forceHideAll) {
    return null;
  }

  if (!visible) {
    return (
      <div className="absolute bottom-5 right-5 z-20 pointer-events-auto flex items-center gap-2">
        {hasAnyModderCredits && (
          <span className="text-[11px] text-white/45 bg-black/35 px-2.5 py-1.5 rounded-lg border border-white/5">
            Models: {modderSummaryString}
          </span>
        )}
        {isPaused && (
          <button
            onClick={onTogglePause}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-300 bg-amber-950/80 backdrop-blur-md border border-amber-500/40 rounded-lg shadow-lg hover:bg-amber-900 transition-all"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Resume</span>
          </button>
        )}
        <button
          onClick={onToggleVisible}
          className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white/80 hover:text-white bg-black/40 hover:bg-black/60 backdrop-blur-md border border-white/10 rounded-lg transition-all shadow-lg"
          title="Show Tactical HUD"
        >
          <Eye className="w-3.5 h-3.5 text-emerald-400" />
          <span>Show HUD</span>
        </button>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-4 md:p-6 z-10 transition-opacity duration-300">
      {/* Top Bar: Squadrons Status, FPS, Controls */}
      <header className="flex flex-wrap items-center justify-between gap-3 pointer-events-auto">
        <div className="flex items-center gap-4 bg-black/40 backdrop-blur-md border border-white/10 px-4 py-2.5 rounded-xl shadow-lg">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
            <span className="text-sm font-semibold tracking-wide text-white">
              AEROBATICS
            </span>
          </div>

          <div className="h-4 w-px bg-white/15" />

          {/* Squadron Status */}
          <div className="flex items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-orange-400" />
              <span className="font-medium text-orange-300">Orange</span>
              <span className="font-mono tabular-nums text-white/90">
                {orangeActiveCount}/2
              </span>
            </div>

            <span className="text-white/20">vs</span>

            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-purple-400" />
              <span className="font-medium text-purple-300">Purple</span>
              <span className="font-mono tabular-nums text-white/90">
                {purpleActiveCount}/4
              </span>
            </div>

            <div className="h-4 w-px bg-white/15" />

            {/* Live Framerate Readout */}
            <div className="flex items-center gap-1">
              <span className="text-white/40 text-[11px]">FPS:</span>
              <span
                className={`font-mono tabular-nums text-xs font-medium ${
                  fps <= 15
                    ? 'text-rose-400 font-bold'
                    : fps <= 30
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {fps || '--'}
              </span>
            </div>
          </div>
        </div>

        {/* Top Right Quick Actions */}
        <div
          ref={pickerContainerRef}
          className="flex flex-wrap items-center gap-1.5 bg-black/40 backdrop-blur-md border border-white/10 p-1 rounded-xl shadow-lg"
        >
          {/* Orange Squadron Model Picker */}
          <div className="relative">
            <button
              onClick={() =>
                setOpenTeamPicker((prev) => (prev === 'orange' ? null : 'orange'))
              }
              className={`px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 border ${
                openTeamPicker === 'orange'
                  ? 'bg-orange-500/25 text-orange-200 border-orange-400/45'
                  : 'bg-orange-950/45 hover:bg-orange-900/50 text-orange-200 border-orange-500/30'
              }`}
              title="Select Orange Squadron Model (O to cycle)"
            >
              <span className="w-2 h-2 rounded-full bg-orange-400 shrink-0" />
              <span className="text-[11px] font-mono font-medium max-w-[92px] truncate">
                {getPresetShortLabel(orangeModelPreset)}
              </span>
              <ChevronDown
                className={`w-3 h-3 text-orange-300/80 transition-transform ${
                  openTeamPicker === 'orange' ? 'rotate-180' : ''
                }`}
              />
            </button>
            {openTeamPicker === 'orange' && renderTeamDropdown('orange')}
          </div>

          {/* Purple Squadron Model Picker */}
          <div className="relative">
            <button
              onClick={() =>
                setOpenTeamPicker((prev) => (prev === 'purple' ? null : 'purple'))
              }
              className={`px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 border ${
                openTeamPicker === 'purple'
                  ? 'bg-purple-500/25 text-purple-200 border-purple-400/45'
                  : 'bg-purple-950/45 hover:bg-purple-900/50 text-purple-200 border-purple-500/30'
              }`}
              title="Select Purple Squadron Model (P to cycle)"
            >
              <span className="w-2 h-2 rounded-full bg-purple-400 shrink-0" />
              <span className="text-[11px] font-mono font-medium max-w-[92px] truncate">
                {getPresetShortLabel(purpleModelPreset)}
              </span>
              <ChevronDown
                className={`w-3 h-3 text-purple-300/80 transition-transform ${
                  openTeamPicker === 'purple' ? 'rotate-180' : ''
                }`}
              />
            </button>
            {openTeamPicker === 'purple' && renderTeamDropdown('purple')}
          </div>

          {/* 3D Model Viewer / Part Inspector Button */}
          <button
            onClick={() => {
              setOpenTeamPicker(null);
              setShowCredits(false);
              onOpenModelViewer();
            }}
            className="px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 bg-sky-500/15 hover:bg-sky-500/30 text-sky-200 border border-sky-400/35"
            title="Open 3D Model Viewer & Part Inspector (I)"
          >
            <Layers className="w-3.5 h-3.5 text-sky-400" />
            <span className="text-[11px] font-mono font-medium">Viewer</span>
          </button>

          <div className="h-4 w-px bg-white/15 mx-0.5 hidden sm:block" />

          {/* Pause / Resume Button */}
          <button
            onClick={onTogglePause}
            className={`p-2 rounded-lg transition-colors ${
              isPaused
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'text-white/70 hover:text-white hover:bg-white/10'
            }`}
            title={isPaused ? 'Resume Simulation (Space)' : 'Pause Simulation (Space)'}
          >
            {isPaused ? (
              <Play className="w-4 h-4 fill-current text-amber-400" />
            ) : (
              <Pause className="w-4 h-4" />
            )}
          </button>

          <button
            onClick={onToggleMute}
            className={`p-2 rounded-lg transition-colors ${
              !isMuted
                ? 'bg-white/15 text-white'
                : 'text-white/60 hover:text-white hover:bg-white/10'
            }`}
            title={isMuted ? 'Unmute Audio & Radio (M)' : 'Mute Audio & Radio (M)'}
          >
            {isMuted ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4 text-emerald-400" />
            )}
          </button>

          {/* Tactical Radio Comms & Realtime VHF Post-FX Panel */}
          <button
            onClick={() => {
              setOpenTeamPicker(null);
              setShowCredits(false);
              onToggleRadioPanel();
            }}
            className={`px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 border ${
              isRadioPanelOpen
                ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/45 shadow-sm'
                : activeTransmission
                  ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35'
                  : 'bg-white/5 text-white/70 hover:text-white border-white/10 hover:bg-white/10'
            }`}
            title="Tactical Radio Comms & Realtime VHF FX (V)"
          >
            <Radio
              className={`w-3.5 h-3.5 ${
                activeTransmission ? 'text-emerald-300 animate-pulse' : 'text-emerald-400/80'
              }`}
            />
            <span className="text-[11px] font-mono font-medium">Comms</span>
          </button>

          {/* Video Recording & Song Export Config */}
          <button
            onClick={() => {
              setOpenTeamPicker(null);
              setShowCredits(false);
              onOpenRecordModal();
            }}
            className="px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 border bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border-rose-400/35"
            title="Video Recording & Song Export Config (R)"
          >
            <Video className="w-3.5 h-3.5 text-rose-400" />
            <span className="text-[11px] font-mono font-medium">Record</span>
          </button>

          {/* Cloud Engine Toggle: 3D Volumetric Raymarching vs Dual Canopy Belt */}
          <button
            onClick={onToggleCloudMode}
            className={`px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 border ${
              cloudMode === 'volumetric'
                ? 'bg-sky-500/20 text-sky-200 border-sky-400/35'
                : 'bg-white/5 text-white/75 hover:text-white border-white/10 hover:bg-white/10'
            }`}
            title={
              cloudMode === 'volumetric'
                ? 'Clouds: 3D Volumetric Raymarched (Click or press L for Dual Canopy Belt)'
                : 'Clouds: Dual Raised Canopy + Horizon Belt (Click or press L for 3D Volumetric)'
            }
          >
            <Cloud className="w-3.5 h-3.5 text-sky-300" />
            <span className="text-[11px] font-mono font-medium">
              {cloudMode === 'volumetric' ? '3D Cloud' : 'Belt'}
            </span>
          </button>

          {/* Wireframe Debug Mode Toggle Button */}
          <button
            onClick={onToggleWireframe}
            className={`p-2 rounded-lg transition-colors flex items-center gap-1 ${
              wireframe
                ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 shadow-sm font-semibold'
                : 'text-white/60 hover:text-white hover:bg-white/10'
            }`}
            title={wireframe ? 'Disable Wireframe (W)' : 'Enable Wireframe Debug Mode (W)'}
          >
            <Box className="w-4 h-4" />
            <span className="text-[11px] font-mono hidden lg:inline">
              {wireframe ? 'WIRE' : ''}
            </span>
          </button>

          {/* Environment Config Cogwheel Button */}
          <button
            onClick={() => {
              setOpenTeamPicker(null);
              setShowCredits(false);
              onToggleConfig();
            }}
            className={`p-2 rounded-lg transition-colors flex items-center gap-1 border ${
              isConfigOpen
                ? 'bg-sky-500/25 text-sky-200 border-sky-400/45 shadow-sm'
                : 'text-white/70 hover:text-white hover:bg-white/10 border-transparent'
            }`}
            title="Environment Config Sliders & JSON Export (,)"
          >
            <Settings
              className={`w-4 h-4 transition-transform duration-200 ${
                isConfigOpen ? 'rotate-45 text-sky-300' : ''
              }`}
            />
          </button>

          {/* Credits Button (only shown when third-party .dnm models are present) */}
          {hasAnyModderCredits && (
            <button
              onClick={() => {
                setOpenTeamPicker(null);
                setShowCredits((v) => !v);
              }}
              className={`px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
                showCredits
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
              title={`3D Model Credits (${modderTooltipList})`}
            >
              <Info className="w-3.5 h-3.5 text-sky-400" />
              <span className="text-[11px] font-medium hidden xl:inline">Credits</span>
            </button>
          )}

          <button
            onClick={onToggleFullscreen}
            className="p-2 text-white/60 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen Screensaver (F)'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          <button
            onClick={onToggleVisible}
            className="p-2 text-white/60 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
            title="Hide HUD for Screensaver Mode (H)"
          >
            <EyeOff className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Model Credits Modal (only renders modder cards whose .dnm files are present) */}
      {showCredits && hasAnyModderCredits && (
        <div
          onWheel={(e) => e.stopPropagation()}
          className="my-auto mx-auto max-w-lg w-full pointer-events-auto bg-neutral-950/95 border border-white/15 p-5 rounded-2xl shadow-2xl z-30 max-h-[85vh] overflow-y-auto"
        >
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h2 className="text-base font-semibold text-white">3D Model Credits</h2>
              <p className="text-xs text-sky-300/90 mt-0.5">
                YSFlight <span className="font-mono">.dnm</span> Aircraft &amp; Mecha Contributors
              </p>
            </div>
            <button
              onClick={() => setShowCredits(false)}
              className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              title="Close Credits"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2.5 text-xs text-white/75 leading-relaxed">
            {availableModders.has('ctrl') && (
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">Ctrl</span>
                  <span className="text-[10px] font-mono text-white/45">_vf1* Series</span>
                </div>
                <p className="text-[11px] text-white/70">
                  Primary Macross VF-1 Valkyrie models:{' '}
                  <span className="font-mono text-white/85">_vf1ss</span>,{' '}
                  <span className="font-mono text-white/85">_vf1s</span>,{' '}
                  <span className="font-mono text-white/85">_vf1js</span>,{' '}
                  <span className="font-mono text-white/85">_vf1j</span>,{' '}
                  <span className="font-mono text-white/85">_vf1as</span>, &amp;{' '}
                  <span className="font-mono text-white/85">_vf1a</span>.
                </p>
              </div>
            )}

            {availableModders.has('impulsejp') && (
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">IMPULSEJP (IMPULSE)</span>
                  <span className="text-[10px] font-mono text-white/45">VF0_credits.txt</span>
                </div>
                <p className="text-[11px] text-white/70">
                  Macross aircraft models: VF-1 variants &amp; support (VF-1S SV, VF-1A/B, VF-1D,
                  VF-1J JASDF, VE-1, VT-1), VF-0 Phoenix, VF-11 Thunderbolt, YF-19 Excalibur, YF-21
                  Sturmvogel, and Queadluun-Rau.
                </p>
              </div>
            )}

            {availableModders.has('makoto') && (
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">Makoto (2004–2008)</span>
                  <span className="text-[10px] font-mono text-white/45">
                    HIGHMACS.txt · WhiteGlint.txt
                  </span>
                </div>
                <p className="text-[11px] text-white/70">
                  Gungriffon <span className="text-white/90">HIGH-MACS Type 12</span> (
                  <span className="font-mono text-white/85">type12.dnm</span> — McDonnell Douglas /
                  Mitsubishi Type 12 High Mobility Armored Combat System) &amp; Armored Core for Answer{' '}
                  <span className="text-white/90">White Glint + VOB</span> (
                  <span className="font-mono text-white/85">wg-light.dnm</span> — Light Model with
                  Vanguard Overed Boost).
                </p>
              </div>
            )}

            {availableModders.has('kametaro') && (
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">Kametaro (Kametaro&apos;s Aircraft Pack)</span>
                  <span className="text-[10px] font-mono text-white/45">KAMETARO.txt</span>
                </div>
                <p className="text-[11px] text-white/70">
                  Yukikaze OVA: <span className="text-white/90">FFR-41MR Mave</span> (
                  <span className="font-mono text-white/85">FFR-41MR.DNM</span>,{' '}
                  <span className="font-mono text-white/85">ffr-41mr_ram.dnm</span>),{' '}
                  <span className="text-white/90">FFR-31MR / MR-D Super Sylph</span> (
                  <span className="font-mono text-white/85">ffr-31mr.dnm</span>,{' '}
                  <span className="font-mono text-white/85">ffr-31mr-d.dnm</span>),{' '}
                  <span className="text-white/90">Gray Sylph</span> (
                  <span className="font-mono text-white/85">g_sylph.dnm</span>),{' '}
                  <span className="text-white/90">FA-1B / FA-2C Fan</span> (
                  <span className="font-mono text-white/85">fa-1b.dnm</span>,{' '}
                  <span className="font-mono text-white/85">fa-2c.dnm</span>), &amp;{' '}
                  <span className="text-white/90">TS-X1 Rafe</span> (
                  <span className="font-mono text-white/85">ts-x1.dnm</span>). Cowboy Bebop:{' '}
                  <span className="text-white/90">Swordfish II</span> (
                  <span className="font-mono text-white/85">sfish.dnm</span>).
                </p>
              </div>
            )}

            {availableModders.has('tyonibukunn') && (
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">Yukikaze OVA Collection</span>
                  <span className="text-[10px] font-mono text-sky-300/85">
                    tyonibukunn:F22Raptor:Grepyon
                  </span>
                </div>
                <p className="text-[11px] text-white/70">
                  FFR-31 Sylph, FFR-31MR/D Super Sylph (standard &amp; FG), FFR-41MR Mave, FRX-00,
                  EP, Limande VTOL, and F-15C/E ISAF &amp; F-15J-P models from the YSFlight community.
                </p>
              </div>
            )}

            <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1.5 text-[11px] text-white/65">
              <div className="font-mono uppercase tracking-wider text-white/45 text-[10px]">
                Camera &amp; Squadron Controls
              </div>
              <div className="flex justify-between">
                <span>Zoom Active Camera</span>
                <span className="font-mono text-white/85">Mouse Scroll Wheel</span>
              </div>
              <div className="flex justify-between">
                <span>Cycle Orange / Purple Aircraft</span>
                <span className="font-mono text-white/85">O / P</span>
              </div>
              <div className="flex justify-between">
                <span>Switch Camera / Sky / Pause</span>
                <span className="font-mono text-white/85">C / T / Space</span>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between">
            <span className="text-[11px] font-mono text-white/45">
              {availableCreditRefs ? `Refs: ${availableCreditRefs}` : ''}
            </span>
            <button
              onClick={() => setShowCredits(false)}
              className="px-3.5 py-1.5 text-xs font-semibold text-neutral-950 bg-white hover:bg-neutral-200 rounded-lg transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Auto-Pause Low FPS Error Modal Banner */}
      {isPaused && !showCredits && (
        <div className="my-auto mx-auto max-w-xl w-full pointer-events-auto bg-neutral-900/90 backdrop-blur-xl border border-white/15 p-5 rounded-2xl shadow-2xl animate-fadeIn">
          <div className="flex items-start gap-3.5 mb-3">
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">
                  {lowFpsReport
                    ? `Simulation Paused: Low Framerate (${lowFpsReport.fps} FPS)`
                    : 'Simulation Paused'}
                </h2>
                <span className="text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">
                  PAUSED
                </span>
              </div>
              <p className="text-xs text-white/70 mt-1">
                {lowFpsReport
                  ? 'Automatic pause triggered because FPS dropped to 10. The diagnostic data has been output to the Error log.'
                  : 'Simulation is currently paused. Press Space or click Resume to continue.'}
              </p>
            </div>
          </div>

          {/* Diagnostic Action Controls */}
          {lowFpsReport && (
            <div className="space-y-3 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between text-xs text-white/60">
                <span>Active Missiles: {lowFpsReport.simulation.missilesCount}</span>
                <span>Active Flares: {lowFpsReport.simulation.flaresCount}</span>
                <span>Draw Calls: {lowFpsReport.render.calls}</span>
                <span>Uptime: {lowFpsReport.uptimeSeconds}s</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleCopyDiagnostics}
                  className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-neutral-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-all shadow-md"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-neutral-950" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copied ? 'Copied to Clipboard!' : 'Copy Error Log'}</span>
                </button>

                <button
                  onClick={() => setShowJsonDetails((v) => !v)}
                  className="px-3 py-2 text-xs font-medium text-white/80 hover:text-white bg-white/10 hover:bg-white/15 rounded-lg transition-colors"
                >
                  {showJsonDetails ? 'Hide JSON Report' : 'View JSON Report'}
                </button>

                <button
                  onClick={() => {
                    onDismissLowFpsAlert();
                    onTogglePause();
                  }}
                  className="ml-auto flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-neutral-800 hover:bg-neutral-700 rounded-lg transition-colors border border-white/10"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Resume Simulation</span>
                </button>
              </div>

              {/* Collapsible JSON Log Preview for Easy Direct Copying */}
              {showJsonDetails && (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[11px] text-white/50 mb-1">
                    <span>Diagnostic Log Payload (logged to console.error):</span>
                  </div>
                  <pre className="p-3 bg-black/60 rounded-xl border border-white/10 text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-48 select-all">
                    {JSON.stringify(lowFpsReport, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {!lowFpsReport && (
            <div className="pt-2 border-t border-white/10 flex justify-end">
              <button
                onClick={onTogglePause}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-neutral-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors shadow-md"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Resume Simulation</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Middle: Active Radio Transmission Banner & Event Log */}
      <div className="max-w-md pointer-events-auto space-y-2 mt-auto mb-4 hidden sm:block">
        {activeTransmission && (
          <div className="rounded-xl bg-neutral-950/80 backdrop-blur-md border border-emerald-400/35 px-3 py-2 shadow-xl animate-fadeIn">
            <div className="flex items-center justify-between gap-2 mb-0.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full animate-pulse ${
                    activeTransmission.displayTeam === 'orange'
                      ? 'bg-orange-400'
                      : activeTransmission.displayTeam === 'purple'
                        ? 'bg-purple-400'
                        : activeTransmission.displayTeam === 'meltrandi'
                          ? 'bg-fuchsia-400'
                          : 'bg-sky-400'
                  }`}
                />
                <span
                  className={`text-[11px] font-mono font-bold tracking-wider uppercase ${
                    activeTransmission.displayTeam === 'orange'
                      ? 'text-orange-300'
                      : activeTransmission.displayTeam === 'purple'
                        ? 'text-purple-300'
                        : activeTransmission.displayTeam === 'meltrandi'
                          ? 'text-fuchsia-300'
                          : 'text-sky-300'
                  }`}
                >
                  {activeTransmission.displayCallsign}
                </span>
              </div>
              <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-400/80">
                VHF TX
              </span>
            </div>
            <p className="text-xs font-medium text-white/95 leading-snug">
              &ldquo;{activeTransmission.clip.text}&rdquo;
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-white/40 mb-1">
            <Crosshair className="w-3 h-3 text-white/40" />
            <span>Airspace Tactical Feed</span>
          </div>
          <div className="space-y-1">
            {recentEvents.slice(0, 3).map((event) => (
              <div
                key={event.timestamp + event.message}
                className="flex items-center gap-2 text-xs py-1 px-2.5 rounded-lg bg-black/35 backdrop-blur-sm border border-white/5 text-white/80 animate-fadeIn"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    event.team === 'orange' ? 'bg-orange-400' : 'bg-purple-400'
                  }`}
                />
                <span className="font-mono text-[11px] text-white/40">
                  {new Date(event.timestamp).toLocaleTimeString([], {
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
                <span className="truncate">{event.message}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Bar: Camera Controls, Atmosphere Switcher & Model Credits */}
      <footer className="flex flex-wrap items-center justify-between gap-3 pointer-events-auto bg-black/40 backdrop-blur-md border border-white/10 p-2 md:p-3 rounded-2xl shadow-xl">
        {/* Camera Selector */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs text-white/50 px-2 py-1">
            <Camera className="w-3.5 h-3.5 text-white/60" />
            <span className="hidden md:inline">Camera:</span>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-black/40 rounded-xl border border-white/5">
            {cameraOptions.map((opt) => (
              <button
                key={opt.id}
                onClick={() => onSetCameraMode(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all whitespace-nowrap ${
                  cameraMode === opt.id
                    ? 'bg-white/20 text-white shadow-sm font-semibold'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Atmosphere Selector & IMPULSEJP Attribution */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1.5 text-xs text-white/50 px-2 py-1">
              <Palette className="w-3.5 h-3.5 text-white/60" />
              <span className="hidden md:inline">Sky:</span>
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-black/40 rounded-xl border border-white/5">
              {themeOptions.map((thm) => (
                <button
                  key={thm.id}
                  onClick={() => onSetSkyTheme(thm.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-all whitespace-nowrap ${
                    skyTheme === thm.id
                      ? 'bg-white/20 text-white shadow-sm font-semibold'
                      : 'text-white/60 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {thm.label}
                </button>
              ))}
            </div>
          </div>

          {hasAnyModderCredits && (
            <button
              onClick={() => {
                setOpenTeamPicker(null);
                setShowCredits(true);
              }}
              className="text-[11px] text-white/55 hover:text-white px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 transition-colors whitespace-nowrap"
              title={`View 3D Model Credits (${modderTooltipList})`}
            >
              Models:{' '}
              <span className="font-semibold text-white/85">{modderSummaryString}</span>
            </button>
          )}
        </div>
      </footer>
    </div>
  );
};
