import React, { useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Crosshair, RotateCcw } from 'lucide-react';
import {
  createDefaultDecalPlacement,
  DecalPlacementConfig,
  DecalPlacementZone,
  DecalSlotPlacement,
} from '../graphics/models/LiveryDecalEngine';
import { ProceduralProfileId } from '../simulation/types';

interface DecalPlacementPanelProps {
  placement: DecalPlacementConfig;
  onChange: (next: DecalPlacementConfig) => void;
  tailInvertLeft: boolean;
  onTailInvertLeftChange: (next: boolean) => void;
  profile: ProceduralProfileId;
  decalSetId: string;
}

const ZONE_META: { id: DecalPlacementZone; label: string; hint: string }[] = [
  { id: 'upper', label: 'Upper', hint: 'Dorsal wings & spine behind canopy' },
  { id: 'under', label: 'Under', hint: 'Ventral belly & underwing deck' },
  { id: 'nose', label: 'Nose', hint: 'Side radome / fuselage nose art' },
  { id: 'tail', label: 'Tail', hint: 'Outer faces of vertical stabilizers' },
];

function isZoneModified(zoneId: DecalPlacementZone, slot: DecalSlotPlacement): boolean {
  const def = createDefaultDecalPlacement()[zoneId];
  return (
    Math.abs(slot.x - def.x) > 1e-3 ||
    Math.abs(slot.y - def.y) > 1e-3 ||
    Math.abs(slot.scale - def.scale) > 1e-3 ||
    Math.abs(slot.rotDeg - def.rotDeg) > 0.1 ||
    Math.abs(slot.opacity - def.opacity) > 1e-3 ||
    slot.flipX !== def.flipX
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const DecalPlacementPanel: React.FC<DecalPlacementPanelProps> = ({
  placement,
  onChange,
  tailInvertLeft,
  onTailInvertLeftChange,
  profile,
  decalSetId,
}) => {
  const [open, setOpen] = useState<boolean>(false);
  const [zone, setZone] = useState<DecalPlacementZone>('upper');
  const [copied, setCopied] = useState<boolean>(false);
  const [dragging, setDragging] = useState<boolean>(false);
  const padRef = useRef<HTMLDivElement | null>(null);

  const activeSlot = placement[zone];
  const anyModified = ZONE_META.some((z) => isZoneModified(z.id, placement[z.id]));

  const updateSlot = (patch: Partial<DecalSlotPlacement>) => {
    onChange({
      ...placement,
      [zone]: {
        ...activeSlot,
        ...patch,
      },
    });
  };

  const resetSlot = () => {
    const def = createDefaultDecalPlacement();
    onChange({
      ...placement,
      [zone]: def[zone],
    });
  };

  const resetAll = () => {
    onChange(createDefaultDecalPlacement());
  };

  const handleCopyJson = () => {
    const round2 = (n: number) => Number(n.toFixed(3));
    const formatted: Record<DecalPlacementZone, DecalSlotPlacement> = {
      upper: {
        x: round2(placement.upper.x),
        y: round2(placement.upper.y),
        scale: round2(placement.upper.scale),
        rotDeg: Number(placement.upper.rotDeg.toFixed(1)),
        opacity: round2(placement.upper.opacity),
        flipX: placement.upper.flipX,
      },
      under: {
        x: round2(placement.under.x),
        y: round2(placement.under.y),
        scale: round2(placement.under.scale),
        rotDeg: Number(placement.under.rotDeg.toFixed(1)),
        opacity: round2(placement.under.opacity),
        flipX: placement.under.flipX,
      },
      nose: {
        x: round2(placement.nose.x),
        y: round2(placement.nose.y),
        scale: round2(placement.nose.scale),
        rotDeg: Number(placement.nose.rotDeg.toFixed(1)),
        opacity: round2(placement.nose.opacity),
        flipX: placement.nose.flipX,
      },
      tail: {
        x: round2(placement.tail.x),
        y: round2(placement.tail.y),
        scale: round2(placement.tail.scale),
        rotDeg: Number(placement.tail.rotDeg.toFixed(1)),
        opacity: round2(placement.tail.opacity),
        flipX: placement.tail.flipX,
      },
    };
    const payload = JSON.stringify(
      {
        profile,
        decalSet: decalSetId,
        tailInvertLeft,
        decalPlacement: formatted,
      },
      null,
      2
    );
    navigator.clipboard.writeText(payload).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    });
  };

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    // Map normalized pad [0..1] around center (0.5, 0.5) into [-0.55..+0.55] offset range
    const x = clamp(Number(((nx - 0.5) * 1.1).toFixed(3)), -0.55, 0.55);
    const y = clamp(Number(((0.5 - ny) * 1.1).toFixed(3)), -0.55, 0.55);
    updateSlot({ x, y });
  };

  // Blueprint marker screen position (in SVG 0..200 x 0..120 coords)
  const markerX = 100 + (activeSlot.x / 0.55) * 78;
  const markerY = 60 - (activeSlot.y / 0.55) * 44;
  const boxSize = clamp(34 * activeSlot.scale, 12, 86);

  return (
    <div className="rounded-xl border border-white/12 bg-white/[0.025] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors"
      >
        <span className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-fuchsia-300">
          <Crosshair className="w-3.5 h-3.5" />
          <span>Live Decal Placement</span>
          {anyModified && (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" title="Custom placement active" />
          )}
        </span>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-white/50" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-white/50" />
        )}
      </button>

      {open && (
        <div className="p-2.5 pt-1.5 border-t border-white/10 space-y-2.5">
          {/* Header Actions: Reset All + Copy JSON */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-white/50 truncate">
              {ZONE_META.find((z) => z.id === zone)?.hint}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={resetAll}
                className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/5 hover:bg-white/15 text-white/70 hover:text-white border border-white/10 flex items-center gap-1"
                title="Reset all 4 decal slots to defaults"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>All</span>
              </button>
              <button
                type="button"
                onClick={handleCopyJson}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono border flex items-center gap-1 transition-colors ${
                  copied
                    ? 'bg-emerald-500/25 border-emerald-400/45 text-emerald-200'
                    : 'bg-sky-500/20 hover:bg-sky-500/30 border-sky-400/40 text-sky-100'
                }`}
                title="Copy JSON placement config to clipboard"
              >
                {copied ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                <span>{copied ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* Zone Tabs */}
          <div className="grid grid-cols-4 gap-1">
            {ZONE_META.map((z) => {
              const active = zone === z.id;
              const dirty = isZoneModified(z.id, placement[z.id]);
              return (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => setZone(z.id)}
                  className={`relative px-2 py-1 rounded-md border text-[10px] font-mono text-center transition-colors ${
                    active
                      ? 'bg-fuchsia-500/20 border-fuchsia-400/45 text-fuchsia-100 font-semibold'
                      : 'bg-white/[0.03] border-white/10 text-white/70 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  {z.label}
                  {dirty && (
                    <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-amber-400" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Interactive 2D Aircraft Silhouette Blueprint Pad */}
          <div
            ref={padRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
              updateFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!dragging) return;
              updateFromPointer(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              setDragging(false);
            }}
            onPointerCancel={() => setDragging(false)}
            className="relative w-full h-28 rounded-lg border border-sky-400/25 bg-slate-950/90 overflow-hidden cursor-crosshair select-none touch-none"
            title="Drag anywhere on the silhouette to reposition decal live on the 3D jet"
          >
            <svg viewBox="0 0 200 120" className="w-full h-full pointer-events-none">
              {/* Subtle Blueprint Grid */}
              <defs>
                <pattern id="bpGrid" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path
                    d="M 20 0 L 0 0 0 20"
                    fill="none"
                    stroke="rgba(56,189,248,0.10)"
                    strokeWidth="0.7"
                  />
                </pattern>
              </defs>
              <rect width="200" height="120" fill="url(#bpGrid)" />
              <line x1="100" y1="0" x2="100" y2="120" stroke="rgba(56,189,248,0.18)" strokeDasharray="3 3" />
              <line x1="0" y1="60" x2="200" y2="60" stroke="rgba(56,189,248,0.18)" strokeDasharray="3 3" />

              {/* Zone-Specific Airframe Silhouette */}
              {zone === 'upper' && (
                <g fill="rgba(56,189,248,0.08)" stroke="rgba(125,211,252,0.55)" strokeWidth="1.2">
                  {/* Top-down fighter silhouette (nose up) */}
                  <path d="M 100 6 L 109 28 L 122 36 L 114 48 L 166 76 L 164 88 L 120 82 L 130 106 L 108 108 L 105 98 L 95 98 L 92 108 L 70 106 L 80 82 L 36 88 L 34 76 L 86 48 L 78 36 L 91 28 Z" />
                  <ellipse cx="100" cy="34" rx="4.5" ry="12" fill="rgba(56,189,248,0.22)" />
                </g>
              )}

              {zone === 'under' && (
                <g fill="rgba(56,189,248,0.08)" stroke="rgba(125,211,252,0.55)" strokeWidth="1.2">
                  {/* Bottom-up ventral fighter silhouette (nose up) */}
                  <path d="M 100 6 L 109 28 L 122 36 L 114 48 L 166 76 L 164 88 L 120 82 L 130 106 L 108 108 L 105 98 L 95 98 L 92 108 L 70 106 L 80 82 L 36 88 L 34 76 L 86 48 L 78 36 L 91 28 Z" />
                  {/* Twin nacelle intakes & ventral weapons bay outline */}
                  <rect x="93" y="49" width="14" height="32" rx="2" fill="rgba(56,189,248,0.12)" strokeDasharray="3 2" />
                  <line x1="87" y1="45" x2="87" y2="96" stroke="rgba(125,211,252,0.38)" />
                  <line x1="113" y1="45" x2="113" y2="96" stroke="rgba(125,211,252,0.38)" />
                </g>
              )}

              {zone === 'nose' && (
                <g fill="rgba(56,189,248,0.08)" stroke="rgba(125,211,252,0.55)" strokeWidth="1.2">
                  {/* Side profile nose-cone -> canopy -> intake */}
                  <path d="M 16 64 C 46 53, 86 45, 118 42 C 134 32, 158 32, 178 44 L 188 46 L 188 76 L 112 76 C 74 75, 38 71, 16 64 Z" />
                  <path d="M 120 42 C 136 31, 158 32, 174 44 Z" fill="rgba(56,189,248,0.22)" />
                </g>
              )}

              {zone === 'tail' && (
                <g fill="rgba(56,189,248,0.08)" stroke="rgba(125,211,252,0.55)" strokeWidth="1.2">
                  {/* Side profile swept vertical stabilizer fin */}
                  <path d="M 42 102 L 84 18 L 134 18 L 154 102 Z" />
                  <line x1="58" y1="90" x2="146" y2="90" stroke="rgba(125,211,252,0.25)" strokeDasharray="3 2" />
                </g>
              )}

              {/* Live Decal Footprint Box + Crosshair */}
              <g
                transform={`translate(${markerX.toFixed(1)}, ${markerY.toFixed(1)}) rotate(${activeSlot.rotDeg.toFixed(1)})`}
                opacity={clamp(0.35 + activeSlot.opacity * 0.65, 0.25, 1)}
              >
                <rect
                  x={-boxSize / 2}
                  y={-boxSize / 2}
                  width={boxSize}
                  height={boxSize}
                  rx="3"
                  fill="rgba(232,121,249,0.16)"
                  stroke="#e879f9"
                  strokeWidth="1.3"
                  strokeDasharray="4 2"
                />
                {/* Orientation Up Arrow */}
                <path
                  d={`M 0 ${(-boxSize / 2 + 2).toFixed(1)} L -3 ${(-boxSize / 2 + 8).toFixed(1)} L 3 ${(-boxSize / 2 + 8).toFixed(1)} Z`}
                  fill="#f0abfc"
                />
                {activeSlot.flipX && (
                  <text
                    x="0"
                    y="3"
                    textAnchor="middle"
                    fill="#38bdf8"
                    fontSize="8"
                    fontFamily="monospace"
                  >
                    FLIP
                  </text>
                )}
              </g>
              <circle cx={markerX} cy={markerY} r="3" fill="#f0abfc" />
            </svg>
            <div className="absolute bottom-1 left-1.5 text-[9px] font-mono text-sky-300/70 pointer-events-none">
              Drag blueprint to move
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={resetSlot}
              className="absolute bottom-1 right-1.5 px-1.5 py-0.5 rounded bg-slate-900/80 border border-white/15 text-[9px] font-mono text-white/70 hover:text-white"
            >
              Reset {zone}
            </button>
          </div>

          {/* Numeric Sliders */}
          <div className="space-y-1.5">
            {(
              [
                {
                  key: 'x',
                  label: 'Pos X',
                  min: -0.55,
                  max: 0.55,
                  step: 0.01,
                  val: activeSlot.x,
                  fmt: (v: number) => (v >= 0 ? `+${v.toFixed(2)}` : v.toFixed(2)),
                },
                {
                  key: 'y',
                  label: 'Pos Y',
                  min: -0.55,
                  max: 0.55,
                  step: 0.01,
                  val: activeSlot.y,
                  fmt: (v: number) => (v >= 0 ? `+${v.toFixed(2)}` : v.toFixed(2)),
                },
                {
                  key: 'scale',
                  label: 'Scale',
                  min: 0.25,
                  max: 2.2,
                  step: 0.02,
                  val: activeSlot.scale,
                  fmt: (v: number) => `${v.toFixed(2)}x`,
                },
                {
                  key: 'rotDeg',
                  label: 'Rotate',
                  min: -180,
                  max: 180,
                  step: 1,
                  val: activeSlot.rotDeg,
                  fmt: (v: number) => `${Math.round(v)}°`,
                },
                {
                  key: 'opacity',
                  label: 'Opacity',
                  min: 0,
                  max: 1,
                  step: 0.02,
                  val: activeSlot.opacity,
                  fmt: (v: number) => `${Math.round(v * 100)}%`,
                },
              ] as const
            ).map((cfg) => (
              <div key={cfg.key} className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                  <span className="text-white/60">{cfg.label}</span>
                  <span className="text-fuchsia-200">{cfg.fmt(cfg.val)}</span>
                </div>
                <input
                  type="range"
                  min={cfg.min}
                  max={cfg.max}
                  step={cfg.step}
                  value={cfg.val}
                  onChange={(e) =>
                    updateSlot({ [cfg.key]: parseFloat(e.target.value) } as Partial<DecalSlotPlacement>)
                  }
                  className="w-full accent-fuchsia-400 h-1.5 cursor-pointer"
                />
              </div>
            ))}
          </div>

          {/* Symmetry & Mirror Toggles */}
          <div className="space-y-1 pt-0.5">
            <label className="flex items-center justify-between text-[11px] cursor-pointer">
              <span className="text-white/75">Mirror / Flip Horizontal ({zone})</span>
              <input
                type="checkbox"
                checked={activeSlot.flipX}
                onChange={(e) => updateSlot({ flipX: e.target.checked })}
                className="accent-fuchsia-400"
              />
            </label>
            {zone === 'tail' && (
              <label className="flex items-center justify-between text-[11px] cursor-pointer">
                <span className="text-white/75">Invert Left Tail (L/R Symmetry)</span>
                <input
                  type="checkbox"
                  checked={tailInvertLeft}
                  onChange={(e) => onTailInvertLeftChange(e.target.checked)}
                  className="accent-fuchsia-400"
                />
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
