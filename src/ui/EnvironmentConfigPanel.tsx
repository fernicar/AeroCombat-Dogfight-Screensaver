import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  GripHorizontal,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  EnvironmentConfig,
  EnvironmentExportPayload,
  EnvironmentRuntimeStats,
  parseImportedEnvironmentConfig,
} from '../graphics/environment/environmentConfig';
import { CloudMode, SkyTheme } from '../simulation/types';

type ConfigTab = 'volumetric' | 'canopy' | 'atmosphere' | 'terrain' | 'forest';

interface EnvironmentConfigPanelProps {
  config: EnvironmentConfig;
  skyTheme: SkyTheme;
  cloudMode: CloudMode;
  fps: number;
  runtimeStats: EnvironmentRuntimeStats;
  onChangeConfig: (next: EnvironmentConfig) => void;
  onSetCloudMode: (mode: CloudMode) => void;
  onSetSkyTheme: (theme: SkyTheme) => void;
  onResetDefaults: () => void;
  onClose: () => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  precision?: number;
  hint?: string;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  precision = 2,
  hint,
  onChange,
}) => {
  const formatted =
    precision === 0 ? Math.round(value).toString() : value.toFixed(precision);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-white/80 font-medium truncate" title={hint}>
          {label}
        </span>
        <span className="font-mono tabular-nums text-[11px] text-sky-300 shrink-0">
          {formatted}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1.5 bg-white/15 rounded-lg appearance-none cursor-pointer accent-sky-400 hover:accent-sky-300"
      />
    </div>
  );
};

export const EnvironmentConfigPanel: React.FC<EnvironmentConfigPanelProps> = ({
  config,
  skyTheme,
  cloudMode,
  fps,
  runtimeStats,
  onChangeConfig,
  onSetCloudMode,
  onSetSkyTheme,
  onResetDefaults,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<ConfigTab>(
    cloudMode === 'volumetric' ? 'volumetric' : 'canopy'
  );
  const [copied, setCopied] = useState(false);
  const [showJsonDrawer, setShowJsonDrawer] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragStartRef = useRef<{
    mouseX: number;
    mouseY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const exportPayload: EnvironmentExportPayload = useMemo(
    () => ({
      version: 1,
      skyTheme,
      cloudMode,
      config,
    }),
    [skyTheme, cloudMode, config]
  );

  const exportJsonText = useMemo(
    () => JSON.stringify(exportPayload, null, 2),
    [exportPayload]
  );

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      originX: dragOffset.x,
      originY: dragOffset.y,
    };
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.mouseX;
    const dy = e.clientY - dragStartRef.current.mouseY;
    setDragOffset({
      x: dragStartRef.current.originX + dx,
      y: dragStartRef.current.originY + dy,
    });
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleCopyJson = () => {
    navigator.clipboard.writeText(exportJsonText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleDownloadJson = () => {
    const blob = new Blob([exportJsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aerobatics-env-${skyTheme}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const applyParsedJson = (text: string) => {
    try {
      const parsed = JSON.parse(text);
      const result = parseImportedEnvironmentConfig(parsed, skyTheme);
      if (!result) {
        setImportFeedback('Invalid JSON structure');
        return;
      }
      if (result.skyTheme && result.skyTheme !== skyTheme) {
        onSetSkyTheme(result.skyTheme);
      }
      if (result.cloudMode && result.cloudMode !== cloudMode) {
        onSetCloudMode(result.cloudMode);
      }
      onChangeConfig(result.config);
      setImportFeedback('Imported config');
      setTimeout(() => setImportFeedback(null), 2200);
    } catch {
      setImportFeedback('Could not parse JSON');
    }
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        applyParsedJson(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const updateVolumetric = <K extends keyof EnvironmentConfig['volumetricClouds']>(
    key: K,
    value: EnvironmentConfig['volumetricClouds'][K]
  ) => {
    onChangeConfig({
      ...config,
      volumetricClouds: { ...config.volumetricClouds, [key]: value },
    });
  };

  const updateCanopy = <K extends keyof EnvironmentConfig['canopyClouds']>(
    key: K,
    value: EnvironmentConfig['canopyClouds'][K]
  ) => {
    onChangeConfig({
      ...config,
      canopyClouds: { ...config.canopyClouds, [key]: value },
    });
  };

  const updateAtmosphere = <K extends keyof EnvironmentConfig['atmosphere']>(
    key: K,
    value: EnvironmentConfig['atmosphere'][K]
  ) => {
    onChangeConfig({
      ...config,
      atmosphere: { ...config.atmosphere, [key]: value },
    });
  };

  const updateTerrain = <K extends keyof EnvironmentConfig['terrain']>(
    key: K,
    value: EnvironmentConfig['terrain'][K]
  ) => {
    onChangeConfig({
      ...config,
      terrain: { ...config.terrain, [key]: value },
    });
  };

  const updateForest = <K extends keyof EnvironmentConfig['forest']>(
    key: K,
    value: EnvironmentConfig['forest'][K]
  ) => {
    onChangeConfig({
      ...config,
      forest: { ...config.forest, [key]: value },
    });
  };

  const tabs: { id: ConfigTab; label: string }[] = [
    { id: 'volumetric', label: '3D Cloud' },
    { id: 'canopy', label: '2-Layer' },
    { id: 'atmosphere', label: 'Fog & Sun' },
    { id: 'terrain', label: 'Ground' },
    { id: 'forest', label: 'SDF Forest' },
  ];

  const worldDiameterKm = ((runtimeStats.worldRadius * 2) / 1000).toFixed(2);
  const formattedTris =
    runtimeStats.terrainTriangles >= 1000
      ? `${(runtimeStats.terrainTriangles / 1000).toFixed(1)}k`
      : `${runtimeStats.terrainTriangles}`;

  return (
    <aside
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
      }}
      className="fixed top-20 right-4 md:right-6 z-30 pointer-events-auto w-[340px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-11rem)] flex flex-col rounded-2xl bg-neutral-950/92 border border-white/15 shadow-2xl text-white overflow-hidden"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/10 cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-4 h-4 text-white/40 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white leading-tight truncate">
              Environment Config
            </h2>
            <div className="flex items-center gap-1.5 text-[11px] text-white/50 mt-0.5">
              <span className="capitalize">{skyTheme}</span>
              <span aria-hidden="true">·</span>
              <span>{cloudMode === 'volumetric' ? '3D Clouds' : '2-Layer Belt'}</span>
            </div>
          </div>
        </div>

        <button
          onClick={onClose}
          className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors shrink-0"
          title="Close Environment Config (Esc)"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Category Tabs */}
      <div className="px-3 pt-2.5 pb-2 border-b border-white/10">
        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-white/[0.04]">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-1 py-1.5 text-[11px] font-medium rounded-lg transition-colors whitespace-nowrap truncate ${
                  active
                    ? 'bg-sky-500/25 text-sky-200 font-semibold'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Sliders Area */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {activeTab === 'volumetric' && (
          <>
            {cloudMode !== 'volumetric' && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10 text-xs text-white/70">
                <span>Currently viewing 2-Layer Belt</span>
                <button
                  onClick={() => onSetCloudMode('volumetric')}
                  className="px-2.5 py-1 text-[11px] font-semibold text-sky-200 bg-sky-500/20 hover:bg-sky-500/30 rounded-md transition-colors whitespace-nowrap"
                >
                  Switch to 3D
                </button>
              </div>
            )}

            <SliderRow
              label="White Point"
              value={config.volumetricClouds.whitePoint}
              min={0.2}
              max={2.0}
              step={0.01}
              hint="Upper luminance shoulder (lower pushes cloud tops brighter white)"
              onChange={(v) => updateVolumetric('whitePoint', v)}
            />
            <SliderRow
              label="Gray Point"
              value={config.volumetricClouds.grayPoint}
              min={-0.3}
              max={0.65}
              step={0.01}
              hint="Lower shadow floor (negative lifts dark shadows, positive deepens dark-gray cloud bellies)"
              onChange={(v) => updateVolumetric('grayPoint', v)}
            />
            <SliderRow
              label="Contrast Strength"
              value={config.volumetricClouds.contrast}
              min={0.0}
              max={1.5}
              step={0.01}
              onChange={(v) => updateVolumetric('contrast', v)}
            />
            <SliderRow
              label="Coverage Threshold"
              value={config.volumetricClouds.coverage}
              min={0.05}
              max={0.85}
              step={0.01}
              hint="Lower = more cloud cover, higher = clearer sky"
              onChange={(v) => updateVolumetric('coverage', v)}
            />
            <SliderRow
              label="Optical Density"
              value={config.volumetricClouds.density}
              min={0.4}
              max={12.0}
              step={0.1}
              precision={1}
              onChange={(v) => updateVolumetric('density', v)}
            />
            <SliderRow
              label="Self-Shadow Depth"
              value={config.volumetricClouds.shadowStrength}
              min={0.0}
              max={0.15}
              step={0.001}
              precision={3}
              onChange={(v) => updateVolumetric('shadowStrength', v)}
            />
            <SliderRow
              label="Deck Base Altitude"
              value={config.volumetricClouds.baseAltitude}
              min={40}
              max={600}
              step={2}
              precision={0}
              unit=" m"
              onChange={(v) => updateVolumetric('baseAltitude', v)}
            />
            <SliderRow
              label="Deck Thickness"
              value={config.volumetricClouds.layerThickness}
              min={20}
              max={450}
              step={2}
              precision={0}
              unit=" m"
              onChange={(v) => updateVolumetric('layerThickness', v)}
            />
            <SliderRow
              label="Cloud Curvature"
              value={config.volumetricClouds.curvature}
              min={0.0}
              max={1.0}
              step={0.02}
              hint="0 = perfectly flat cloud plane (never touches ocean); higher = domed planetary arc"
              onChange={(v) => updateVolumetric('curvature', v)}
            />
            <SliderRow
              label="Horizon Fog Blend"
              value={config.volumetricClouds.fogBlend}
              min={0.0}
              max={1.0}
              step={0.02}
              onChange={(v) => updateVolumetric('fogBlend', v)}
            />
            <SliderRow
              label="Wind Speed"
              value={config.volumetricClouds.windSpeed}
              min={0.0}
              max={5.0}
              step={0.05}
              unit="x"
              onChange={(v) => updateVolumetric('windSpeed', v)}
            />
          </>
        )}

        {activeTab === 'canopy' && (
          <>
            {cloudMode !== 'canopy' && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10 text-xs text-white/70">
                <span>Currently viewing 3D Volumetric</span>
                <button
                  onClick={() => onSetCloudMode('canopy')}
                  className="px-2.5 py-1 text-[11px] font-semibold text-sky-200 bg-sky-500/20 hover:bg-sky-500/30 rounded-md transition-colors whitespace-nowrap"
                >
                  Switch to 2-Layer
                </button>
              </div>
            )}

            <div className="text-[11px] font-semibold text-white/50 pt-0.5">
              Upper Canopy Layer
            </div>
            <SliderRow
              label="Canopy Altitude"
              value={config.canopyClouds.canopyHeight}
              min={60}
              max={700}
              step={2}
              precision={0}
              unit=" m"
              onChange={(v) => updateCanopy('canopyHeight', v)}
            />
            <SliderRow
              label="Canopy Threshold"
              value={config.canopyClouds.canopyCoverage}
              min={0.05}
              max={0.85}
              step={0.01}
              onChange={(v) => updateCanopy('canopyCoverage', v)}
            />
            <SliderRow
              label="Canopy Density"
              value={config.canopyClouds.canopyOpacity}
              min={0.0}
              max={1.0}
              step={0.02}
              onChange={(v) => updateCanopy('canopyOpacity', v)}
            />

            <div className="text-[11px] font-semibold text-white/50 pt-2 border-t border-white/10">
              Spherical Horizon Belt
            </div>
            <SliderRow
              label="Belt Inner Altitude"
              value={config.canopyClouds.beltInnerHeight}
              min={40}
              max={500}
              step={2}
              precision={0}
              unit=" m"
              onChange={(v) => updateCanopy('beltInnerHeight', v)}
            />
            <SliderRow
              label="Belt Curvature Drop"
              value={config.canopyClouds.beltDrop}
              min={0}
              max={500}
              step={5}
              precision={0}
              unit=" m"
              onChange={(v) => updateCanopy('beltDrop', v)}
            />
            <SliderRow
              label="Belt Threshold"
              value={config.canopyClouds.beltCoverage}
              min={0.05}
              max={0.85}
              step={0.01}
              onChange={(v) => updateCanopy('beltCoverage', v)}
            />
            <SliderRow
              label="Belt Density"
              value={config.canopyClouds.beltOpacity}
              min={0.0}
              max={1.0}
              step={0.02}
              onChange={(v) => updateCanopy('beltOpacity', v)}
            />
          </>
        )}

        {activeTab === 'atmosphere' && (
          <>
            <SliderRow
              label="Fog Density"
              value={config.atmosphere.fogDensity * 1000}
              min={0.0}
              max={2.5}
              step={0.01}
              precision={2}
              unit=" ×10⁻³"
              onChange={(v) => updateAtmosphere('fogDensity', v / 1000)}
            />
            <SliderRow
              label="Fog Horizon Glow"
              value={config.atmosphere.fogHorizonMix}
              min={0.0}
              max={1.0}
              step={0.02}
              precision={2}
              hint="Blends atmospheric fog from deep dusk shadow (0) to glowing sky horizon color (1)"
              onChange={(v) => updateAtmosphere('fogHorizonMix', v)}
            />
            <SliderRow
              label="Sun Elevation"
              value={config.atmosphere.sunElevationDeg}
              min={-2}
              max={89}
              step={0.2}
              precision={1}
              unit="°"
              onChange={(v) => updateAtmosphere('sunElevationDeg', v)}
            />
            <SliderRow
              label="Sun Azimuth"
              value={config.atmosphere.sunAzimuthDeg}
              min={0}
              max={360}
              step={0.5}
              precision={1}
              unit="°"
              onChange={(v) => updateAtmosphere('sunAzimuthDeg', v)}
            />
            <SliderRow
              label="Sun Light Intensity"
              value={config.atmosphere.sunIntensity}
              min={0.2}
              max={10.0}
              step={0.1}
              precision={1}
              onChange={(v) => updateAtmosphere('sunIntensity', v)}
            />
            <SliderRow
              label="Tone Exposure"
              value={config.atmosphere.exposure}
              min={0.3}
              max={2.5}
              step={0.02}
              precision={2}
              onChange={(v) => updateAtmosphere('exposure', v)}
            />
          </>
        )}

        {activeTab === 'terrain' && (
          <>
            <div className="flex items-center justify-between text-[11px] text-white/55 pb-2 border-b border-white/10 font-mono tabular-nums">
              <span>Diameter: {worldDiameterKm} km</span>
              <span>Mesh: {formattedTris} tris</span>
            </div>

            <SliderRow
              label="Ground Extent (Hex Rings)"
              value={config.terrain.hexRadiusCells}
              min={16}
              max={120}
              step={2}
              precision={0}
              hint="Expands the regular hexagonal terrain & ocean footprint"
              onChange={(v) => updateTerrain('hexRadiusCells', Math.round(v))}
            />
            <SliderRow
              label="Base Triangle Side"
              value={config.terrain.baseTriSide}
              min={24}
              max={160}
              step={2}
              precision={0}
              unit=" m"
              onChange={(v) => updateTerrain('baseTriSide', Math.round(v))}
            />
            <SliderRow
              label="Adaptive Subdivision"
              value={config.terrain.maxSubdivisionLevel}
              min={0}
              max={2}
              step={1}
              precision={0}
              hint="0 = coarse equilateral grid, 1 = medium ridges, 2 = full alpine detail"
              onChange={(v) => updateTerrain('maxSubdivisionLevel', Math.round(v))}
            />
          </>
        )}

        {activeTab === 'forest' && (
          <>
            <div className="flex items-center justify-between text-[11px] text-white/55 pb-2 border-b border-white/10 font-mono tabular-nums">
              <span>Active 3D SDF Trees</span>
              <span className="text-emerald-300">
                {runtimeStats.forestTreesVisible.toLocaleString()} /{' '}
                {runtimeStats.forestTreesPool.toLocaleString()}
              </span>
            </div>

            <SliderRow
              label="SDF Forest Density"
              value={config.forest.density * 100}
              min={0}
              max={100}
              step={1}
              precision={0}
              unit="%"
              onChange={(v) => updateForest('density', v / 100)}
            />
            <SliderRow
              label="Tree Canopy Scale"
              value={config.forest.treeScale}
              min={0.15}
              max={2.5}
              step={0.05}
              precision={2}
              unit="x"
              onChange={(v) => updateForest('treeScale', v)}
            />
            <SliderRow
              label="Forest Render Range"
              value={config.forest.maxDistance}
              min={300}
              max={4500}
              step={50}
              precision={0}
              unit=" m"
              onChange={(v) => updateForest('maxDistance', Math.round(v))}
            />
          </>
        )}

        {/* Optional Collapsible JSON Inspector / Paste Area */}
        {showJsonDrawer && (
          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-white/55">
              <span>Live JSON Payload (paste to apply)</span>
              {importFeedback && (
                <span className="text-emerald-300 font-medium">{importFeedback}</span>
              )}
            </div>
            <textarea
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              rows={7}
              spellCheck={false}
              className="w-full p-2.5 rounded-lg bg-black/70 border border-white/15 font-mono text-[11px] text-emerald-300 focus:outline-none focus:border-sky-400 resize-y"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setJsonInput(exportJsonText)}
                className="px-2.5 py-1 text-[11px] text-white/70 hover:text-white bg-white/5 hover:bg-white/10 rounded-md transition-colors"
              >
                Sync Current
              </button>
              <button
                onClick={() => applyParsedJson(jsonInput)}
                className="px-2.5 py-1 text-[11px] font-semibold text-neutral-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-colors"
              >
                Apply JSON
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live FPS & Footprint Summary Strip */}
      <div className="px-4 py-2 border-t border-white/10 bg-white/[0.02] flex items-center justify-between text-[11px] font-mono tabular-nums text-white/60">
        <div className="flex items-center gap-1.5">
          <span
            className={`font-semibold ${
              fps <= 20
                ? 'text-rose-400'
                : fps <= 40
                ? 'text-amber-300'
                : 'text-emerald-400'
            }`}
          >
            {fps || '--'} FPS
          </span>
          <span aria-hidden="true">·</span>
          <span>{formattedTris} tris</span>
          <span aria-hidden="true">·</span>
          <span>{runtimeStats.forestTreesVisible.toLocaleString()} trees</span>
        </div>
        {importFeedback && !showJsonDrawer && (
          <span className="text-emerald-300 font-sans text-[11px]">{importFeedback}</span>
        )}
      </div>

      {/* Action Footer: Reset, JSON Toggle, Import, Copy, Export */}
      <div className="px-3 py-2.5 border-t border-white/10 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            onClick={onResetDefaults}
            className="p-2 rounded-lg text-white/65 hover:text-white hover:bg-white/10 transition-colors"
            title="Reset all sliders to defaults for current sky"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => {
              const next = !showJsonDrawer;
              if (next) setJsonInput(exportJsonText);
              setShowJsonDrawer(next);
            }}
            className={`p-2 rounded-lg transition-colors ${
              showJsonDrawer
                ? 'bg-sky-500/25 text-sky-200'
                : 'text-white/65 hover:text-white hover:bg-white/10'
            }`}
            title="Inspect or paste JSON config"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            className="p-2 rounded-lg text-white/65 hover:text-white hover:bg-white/10 transition-colors"
            title="Import JSON config file"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileImport}
            className="hidden"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={handleCopyJson}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white/85 hover:text-white bg-white/10 hover:bg-white/15 transition-colors whitespace-nowrap"
            title="Copy configuration JSON to clipboard"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Copy JSON'}</span>
          </button>

          <button
            onClick={handleDownloadJson}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-neutral-950 bg-sky-400 hover:bg-sky-300 transition-colors whitespace-nowrap"
            title="Download configuration as JSON file"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
