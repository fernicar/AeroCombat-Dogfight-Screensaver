import * as THREE from 'three';
import { ProceduralProfileId, Team } from '../../simulation/types';
import {
  preloadAllDecalSetTextures,
  resolveDecalSetTextures,
} from './DecalSetEngine';

export type LiverySchemeId =
  | 'splinter'
  | 'tiger'
  | 'airshow'
  | 'prototype'
  | 'camo'
  | 'aggressor'
  | 'arctic'
  | 'maritime'
  | 'razorback'
  | 'stealth-grid';

export type NoseArtId =
  | 'shark'
  | 'fangs'
  | 'emblem'
  | 'tiger'
  | 'dragon'
  | 'wasp'
  | 'viper'
  | 'ace'
  | 'razor'
  | 'none';

export const NOSE_ART_VARIATIONS: Exclude<NoseArtId, 'none'>[] = [
  'shark',
  'fangs',
  'emblem',
  'tiger',
  'dragon',
  'wasp',
  'viper',
  'ace',
  'razor',
];

export const LIVERY_SCHEMES: LiverySchemeId[] = [
  'splinter',
  'tiger',
  'airshow',
  'prototype',
  'camo',
  'aggressor',
  'arctic',
  'maritime',
  'razorback',
  'stealth-grid',
];

// Top-down orthographic airframe projection bounds in FighterJetMesh local space
// Wingspan X in [-3.60, +3.60], Length Z in [-4.00, +4.40]
const LIVERY_HALF_SPAN = 3.60;
const LIVERY_Z_MIN = -4.00;
const LIVERY_Z_MAX = 4.40;

// Side orthographic nose-art projection bounds (ahead of canopy sill / canards)
const NOSE_Z_FRONT = 3.96;
const NOSE_Z_BACK = 2.15;
const NOSE_Y_MIN = -0.22;
const NOSE_Y_MAX = 0.25;
const NOSE_ZONE_ASPECT = (NOSE_Z_FRONT - NOSE_Z_BACK) / (NOSE_Y_MAX - NOSE_Y_MIN);

// Dorsal upper-airframe decal projection bounds (wings + spine behind canopy, in [-1.65..+1.65] x [-2.40..+0.45])
const UPPER_HALF_W = 1.65;
const UPPER_Z_MIN = -2.40;
const UPPER_Z_MAX = 0.45;
const UPPER_ZONE_ASPECT = (UPPER_HALF_W * 2) / (UPPER_Z_MAX - UPPER_Z_MIN);

// Ventral under-airframe decal projection bounds (belly + inner underwings in [-1.65..+1.65] x [-2.40..+0.45])
const UNDER_HALF_W = 1.65;
const UNDER_Z_MIN = -2.40;
const UNDER_Z_MAX = 0.45;
const UNDER_ZONE_ASPECT = (UNDER_HALF_W * 2) / (UNDER_Z_MAX - UNDER_Z_MIN);

// Outer tail fin decal projection aspect ratio (chordFactor / spanFactor)
const TAIL_CHORD_SPAN_FACTOR = 0.78;
const TAIL_HEIGHT_SPAN_FACTOR = 0.90;
const TAIL_ZONE_ASPECT = TAIL_CHORD_SPAN_FACTOR / TAIL_HEIGHT_SPAN_FACTOR;

const LIVERY_TEX_SIZE = 1024;
const NOSE_TEX_W = 512;
const NOSE_TEX_H = 256;

export interface TailFinProjectionConfig {
  baseX: number;
  baseY: number;
  baseZFront: number;
  baseZBack: number;
  tipX: number;
  tipY: number;
  tipZFront: number;
  tipZBack: number;
  mirrorLeft: boolean;
  isUpperTail?: boolean;
  vertexSideRoles?: Float32Array;
}

interface TeamPalette {
  base: string;
  dark: string;
  mid: string;
  accent: string;
  ink: string;
  cream: string;
  bellyHex: number;
  eyeColor: string;
  mouthAccent: string;
}

const TEAM_PALETTES: Record<Team, TeamPalette> = {
  orange: {
    base: '#c4561a',
    dark: '#72280c',
    mid: '#df742c',
    accent: '#fb923c',
    ink: '#1a1d24',
    cream: '#f3ece2',
    bellyHex: 0xede2d7,
    eyeColor: '#fde047',
    mouthAccent: '#dc2626',
  },
  purple: {
    base: '#5f2c8e',
    dark: '#341654',
    mid: '#7c44b2',
    accent: '#c084fc',
    ink: '#161822',
    cream: '#ede9f6',
    bellyHex: 0xded8eb,
    eyeColor: '#67e8f9',
    mouthAccent: '#9333ea',
  },
};

export function getDefaultSchemeForProfile(profile: ProceduralProfileId): LiverySchemeId {
  switch (profile) {
    case 'j20':
      return 'splinter';
    case 'su57':
      return 'camo';
    case 'berkut':
      return 'prototype';
    case 'euro':
      return 'tiger';
    case 'raptor':
      return 'stealth-grid';
    case 'tomcat':
      return 'airshow';
  }
}

export function getDefaultNoseArtForProfile(profile: ProceduralProfileId): NoseArtId {
  switch (profile) {
    case 'j20':
      return 'fangs';
    case 'su57':
      return 'shark';
    case 'berkut':
      return 'razor';
    case 'euro':
      return 'tiger';
    case 'raptor':
      return 'emblem';
    case 'tomcat':
      return 'shark';
  }
}

/**
 * Computes top-down (x, z) UVs for fuselage, radome, nacelles, wings, canards, and tailerons,
 * plus:
 * - `aNoseUv`: side-projected (z, y) nose-art zone
 * - `aUpperUv`: dorsal wing/spine decal zone behind the canopy
 * - `aTailUv` / `aTailSide`: sentinel (-2, -2) / 0 (only vertical tails carry outer-face tail UVs)
 */
export function applyTopDownLiveryUVs(
  geo: THREE.BufferGeometry,
  offsetX: number = 0,
  offsetY: number = 0,
  offsetZ: number = 0
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;

  const count = pos.count;
  const uvs = new Float32Array(count * 2);
  const noseUvs = new Float32Array(count * 2);
  const upperUvs = new Float32Array(count * 2);
  const underUvs = new Float32Array(count * 2);
  const tailUvs = new Float32Array(count * 2);
  const tailSides = new Float32Array(count);

  const zSpan = LIVERY_Z_MAX - LIVERY_Z_MIN;
  const xSpan = LIVERY_HALF_SPAN * 2;
  const noseZSpan = NOSE_Z_FRONT - NOSE_Z_BACK;
  const noseYSpan = NOSE_Y_MAX - NOSE_Y_MIN;
  const upperXSpan = UPPER_HALF_W * 2;
  const upperZSpan = UPPER_Z_MAX - UPPER_Z_MIN;
  const underXSpan = UNDER_HALF_W * 2;
  const underZSpan = UNDER_Z_MAX - UNDER_Z_MIN;

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i) + offsetX;
    const y = pos.getY(i) + offsetY;
    const z = pos.getZ(i) + offsetZ;

    uvs[i * 2] = 0.5 + x / xSpan;
    uvs[i * 2 + 1] = (z - LIVERY_Z_MIN) / zSpan;

    noseUvs[i * 2] = (NOSE_Z_FRONT - z) / noseZSpan;
    noseUvs[i * 2 + 1] = (y - NOSE_Y_MIN) / noseYSpan;

    // Dorsal view (+Y) and chase view (+Z forward): screen left is +X (u=0), screen right is -X (u=1)
    upperUvs[i * 2] = 0.5 - x / upperXSpan;
    upperUvs[i * 2 + 1] = (z - UPPER_Z_MIN) / upperZSpan;

    // Ventral view (-Y looking up with nose +Z up): screen left is -X (u=0), screen right is +X (u=1)
    underUvs[i * 2] = 0.5 + x / underXSpan;
    underUvs[i * 2 + 1] = (z - UNDER_Z_MIN) / underZSpan;

    tailUvs[i * 2] = -2.0;
    tailUvs[i * 2 + 1] = -2.0;
    tailSides[i] = 0.0;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aNoseUv', new THREE.BufferAttribute(noseUvs, 2));
  geo.setAttribute('aUpperUv', new THREE.BufferAttribute(upperUvs, 2));
  geo.setAttribute('aUnderUv', new THREE.BufferAttribute(underUvs, 2));
  geo.setAttribute('aTailUv', new THREE.BufferAttribute(tailUvs, 2));
  geo.setAttribute('aTailSide', new THREE.BufferAttribute(tailSides, 1));
  return geo;
}

/**
 * Unfolds a vertical or canted stabilizer fin flat around its root hinge `(baseX, baseY)`
 * so top-down SVG livery stripes flow seamlessly off the fuselage deck, and computes
 * dedicated outer-face UVs (`aTailUv`, `aTailSide` = +1 right / -1 left / 0 inner or ventral).
 */
export function applyUnfoldedTailLiveryUVs(
  geo: THREE.BufferGeometry,
  config: TailFinProjectionConfig
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  if (!pos) return geo;

  const count = pos.count;
  const uvs = new Float32Array(count * 2);
  const noseUvs = new Float32Array(count * 2);
  const upperUvs = new Float32Array(count * 2);
  const underUvs = new Float32Array(count * 2);
  const tailUvs = new Float32Array(count * 2);
  const tailSides = new Float32Array(count);

  const zSpan = LIVERY_Z_MAX - LIVERY_Z_MIN;
  const xSpan = LIVERY_HALF_SPAN * 2;
  const isCenterline = Math.abs(config.baseX) < 0.02;
  const pivotX = isCenterline ? 0 : config.mirrorLeft ? -config.baseX : config.baseX;
  const isUpperTail = config.isUpperTail ?? config.tipY > config.baseY;
  const finSpan = Math.max(
    0.25,
    Math.hypot(config.tipX - config.baseX, config.tipY - config.baseY)
  );

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? norm.getX(i) : 0;

    const dx = x - pivotX;
    const dy = y - config.baseY;
    const radial = Math.hypot(dx, dy);

    const outSign = isCenterline
      ? nx >= 0
        ? 1
        : -1
      : config.mirrorLeft
        ? -1
        : 1;

    const flatX = pivotX + outSign * radial;

    uvs[i * 2] = 0.5 + flatX / xSpan;
    uvs[i * 2 + 1] = (z - LIVERY_Z_MIN) / zSpan;

    // Outside nose, upper-deck & under-belly zones
    noseUvs[i * 2] = -2.0;
    noseUvs[i * 2 + 1] = -2.0;
    upperUvs[i * 2] = -2.0;
    upperUvs[i * 2 + 1] = -2.0;
    underUvs[i * 2] = -2.0;
    underUvs[i * 2 + 1] = -2.0;

    if (isUpperTail) {
      const s = Math.max(0, Math.min(1, radial / finSpan));
      const zF = config.baseZFront + (config.tipZFront - config.baseZFront) * s;
      const zB = config.baseZBack + (config.tipZBack - config.baseZBack) * s;
      const finCenterZ = 0.5 * (zF + zB);

      // +X outer face: LE (+Z) on left (u<0.5), TE (-Z) on right (u>0.5); -X outer flips in shader if requested
      tailUvs[i * 2] = 0.5 + (finCenterZ - z) / (finSpan * TAIL_CHORD_SPAN_FACTOR);
      tailUvs[i * 2 + 1] =
        (radial - 0.04 * finSpan) / (TAIL_HEIGHT_SPAN_FACTOR * finSpan);
      tailSides[i] = config.vertexSideRoles ? config.vertexSideRoles[i] : 0.0;
    } else {
      tailUvs[i * 2] = -2.0;
      tailUvs[i * 2 + 1] = -2.0;
      tailSides[i] = 0.0;
    }
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aNoseUv', new THREE.BufferAttribute(noseUvs, 2));
  geo.setAttribute('aUpperUv', new THREE.BufferAttribute(upperUvs, 2));
  geo.setAttribute('aUnderUv', new THREE.BufferAttribute(underUvs, 2));
  geo.setAttribute('aTailUv', new THREE.BufferAttribute(tailUvs, 2));
  geo.setAttribute('aTailSide', new THREE.BufferAttribute(tailSides, 1));
  return geo;
}

// =============================================================================
// SVG Livery Scheme Builders (1024 x 1024 Top-Down + Unfolded Tail Atlas)
// X = 512 is centerline; SVG Y = 0..1024 maps Z = +4.40..-4.00
// =============================================================================

function buildLiverySvg(scheme: LiverySchemeId, p: TeamPalette): string {
  // Common radome collar Y (~z = +3.35 -> svgY = 128) & aft fin band (~svgY = 780..980)
  const radomeCone = `
    <path d="M 415 0 L 609 0 L 609 112 L 568 128 L 538 112 L 512 132 L 486 112 L 456 128 L 415 112 Z" fill="${p.ink}" />
    <path d="M 430 118 L 456 132 L 486 116 L 512 136 L 538 116 L 568 132 L 594 118" fill="none" stroke="${p.accent}" stroke-width="4" stroke-linejoin="miter" />
  `;

  // Subtle airframe panel lines & inspection seams (read cleanly up close without clutter)
  const panelLines = `
    <g stroke="${p.ink}" stroke-opacity="0.24" stroke-width="2" fill="none">
      <line x1="512" y1="135" x2="512" y2="950" />
      <rect x="448" y="455" width="128" height="225" rx="6" />
      <line x1="448" y1="565" x2="576" y2="565" />
      <line x1="115" y1="620" x2="448" y2="540" />
      <line x1="909" y1="620" x2="576" y2="540" />
      <line x1="150" y1="735" x2="448" y2="735" />
      <line x1="874" y1="735" x2="576" y2="735" />
    </g>
  `;

  if (scheme === 'splinter') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.base}" />
      <!-- Sharp stealth angular splinter shards across fuselage, wings & unfolded fins -->
      <polygon points="512,135 588,240 546,425 478,425 436,240" fill="${p.mid}" />
      <polygon points="365,305 512,265 492,510 290,460" fill="${p.dark}" />
      <polygon points="659,305 512,265 532,510 734,460" fill="${p.dark}" />
      <!-- Asymmetric wing angular splinter blocks -->
      <polygon points="445,470 250,535 160,720 355,695 452,585" fill="${p.dark}" />
      <polygon points="579,470 790,545 865,710 665,675 568,585" fill="${p.mid}" />
      <polygon points="155,595 275,610 210,795 85,745" fill="${p.mid}" />
      <polygon points="869,570 730,615 805,805 935,745" fill="${p.dark}" />
      <!-- Wingtip squadron tactical flashes -->
      <polygon points="75,650 132,650 112,795 40,765" fill="${p.accent}" />
      <polygon points="949,650 892,650 912,795 984,765" fill="${p.accent}" />
      <!-- Rear deck + unfolded tail fin continuous splinter continuation -->
      <polygon points="432,650 512,615 592,650 675,830 512,870 349,830" fill="${p.dark}" />
      <polygon points="385,755 215,825 185,965 370,945" fill="${p.mid}" />
      <polygon points="639,755 809,825 839,965 654,945" fill="${p.mid}" />
      <polygon points="218,865 148,915 170,985 255,965" fill="${p.accent}" />
      <polygon points="806,865 876,915 854,985 769,965" fill="${p.accent}" />
      ${panelLines}
      ${radomeCone}
    </svg>`;
  }

  if (scheme === 'tiger') {
    const stripes = [
      // Center-outward sweeping tiger stripes across forward canards/LERX, main wings, and unfolded tails
      'M 512 245 Q 450 260 390 295 Q 445 280 512 275 Q 579 280 634 295 Q 574 260 512 245 Z',
      'M 512 315 Q 425 328 335 375 Q 425 358 512 345 Q 599 358 689 375 Q 599 328 512 315 Z',
      'M 512 390 Q 380 412 275 462 Q 395 446 512 422 Q 629 446 749 462 Q 644 412 512 390 Z',
      'M 495 458 Q 330 492 175 565 Q 340 536 502 490 Z',
      'M 529 458 Q 694 492 849 565 Q 684 536 522 490 Z',
      'M 490 520 Q 290 568 105 652 Q 305 612 496 552 Z',
      'M 534 520 Q 734 568 919 652 Q 719 612 528 552 Z',
      'M 495 588 Q 275 638 65 725 Q 295 680 502 620 Z',
      'M 529 588 Q 749 638 959 725 Q 729 680 522 620 Z',
      'M 498 656 Q 315 696 145 772 Q 335 734 504 686 Z',
      'M 526 656 Q 709 696 879 772 Q 689 734 520 686 Z',
      // Aft fuselage + unfolded tail fin tiger stripes!
      'M 512 722 Q 355 752 215 826 Q 368 790 512 752 Q 656 790 809 826 Q 669 752 512 722 Z',
      'M 512 790 Q 345 828 178 905 Q 355 866 512 824 Q 669 866 846 905 Q 679 828 512 790 Z',
      'M 512 862 Q 355 900 185 968 Q 365 934 512 894 Q 659 934 839 968 Q 669 900 512 862 Z',
    ];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <defs>
        <linearGradient id="tigerBg" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="${p.base}" />
          <stop offset="30%" stop-color="${p.accent}" />
          <stop offset="50%" stop-color="${p.mid}" />
          <stop offset="70%" stop-color="${p.accent}" />
          <stop offset="100%" stop-color="${p.base}" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" fill="url(#tigerBg)" />
      <!-- Wingtip & tail-tip solid accent caps -->
      <rect x="0" y="610" width="95" height="200" fill="${p.accent}" opacity="0.7" />
      <rect x="929" y="610" width="95" height="200" fill="${p.accent}" opacity="0.7" />
      <!-- Organic Tiger Meet stripes with crisp accent shadow border -->
      <g fill="${p.ink}">
        ${stripes.map((d) => `<path d="${d}" />`).join('')}
      </g>
      <!-- Tail fin tip bright flash -->
      <polygon points="160,890 245,875 215,980 140,965" fill="${p.accent}" opacity="0.88" />
      <polygon points="864,890 779,875 809,980 884,965" fill="${p.accent}" opacity="0.88" />
      ${panelLines}
      ${radomeCone}
    </svg>`;
  }

  if (scheme === 'airshow') {
    // Bold high-contrast aerobatic demonstrator livery with speed chevrons, pinstripes & wing stars
    const drawStar = (cx: number, cy: number, rOuter: number, rInner: number) => {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? rOuter : rInner;
        pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
      }
      return `<circle cx="${cx}" cy="${cy}" r="${(rOuter * 1.18).toFixed(1)}" fill="${p.ink}" /><circle cx="${cx}" cy="${cy}" r="${(rOuter * 1.04).toFixed(1)}" fill="${p.cream}" /><polygon points="${pts.join(' ')}" fill="${p.base}" />`;
    };

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.base}" />
      <!-- Anti-glare black strip in front of cockpit -->
      <polygon points="482,125 542,125 552,275 472,275" fill="${p.ink}" />
      <!-- Dorsal spine speed arrow -->
      <polygon points="512,320 558,430 536,430 536,935 488,935 488,430 466,430" fill="${p.cream}" />
      <polygon points="512,350 542,425 524,425 524,935 500,935 500,425 482,425" fill="${p.accent}" />
      <!-- Sweeping aerobatic wing chevrons -->
      <polygon points="455,470 50,680 50,742 455,540" fill="${p.cream}" />
      <polygon points="569,470 974,680 974,742 569,540" fill="${p.cream}" />
      <polygon points="455,495 50,702 50,726 455,522" fill="${p.accent}" />
      <polygon points="569,495 974,702 974,726 569,522" fill="${p.accent}" />
      <!-- Wingtip accent blocks -->
      <rect x="0" y="640" width="96" height="190" fill="${p.accent}" />
      <rect x="928" y="640" width="96" height="190" fill="${p.accent}" />
      <!-- Continuous fuselage-to-tail fin aerobatic flash -->
      <polygon points="438,725 180,860 180,955 438,835" fill="${p.cream}" />
      <polygon points="586,725 844,860 844,955 586,835" fill="${p.cream}" />
      <polygon points="438,750 180,885 180,930 438,810" fill="${p.accent}" />
      <polygon points="586,750 844,885 844,930 586,810" fill="${p.accent}" />
      ${drawStar(255, 675, 42, 17)}
      ${drawStar(769, 675, 42, 17)}
      ${panelLines}
      <!-- Glossy accent nose cap -->
      <path d="M 415 0 L 609 0 L 609 112 L 512 135 L 415 112 Z" fill="${p.cream}" />
      <path d="M 415 0 L 609 0 L 609 65 L 512 85 L 415 65 Z" fill="${p.accent}" />
    </svg>`;
  }

  if (scheme === 'prototype') {
    // Experimental flight-test livery: obsidian spine, cream test panels, high-vis outer tips & photogrammetry fiducials
    const drawFiducial = (cx: number, cy: number, r: number) => `
      <g transform="translate(${cx},${cy})">
        <circle cx="0" cy="0" r="${r}" fill="#ffffff" stroke="#111318" stroke-width="3" />
        <path d="M 0 0 L 0 -${r} A ${r} ${r} 0 0 1 ${r} 0 Z" fill="#111318" />
        <path d="M 0 0 L 0 ${r} A ${r} ${r} 0 0 1 -${r} 0 Z" fill="#111318" />
      </g>
    `;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.ink}" />
      <!-- High-contrast cream prototype wing panels -->
      <polygon points="430,450 165,555 165,755 430,720" fill="${p.cream}" />
      <polygon points="594,450 859,555 859,755 594,720" fill="${p.cream}" />
      <!-- Flight-test high-visibility team wingtips & canard tips -->
      <polygon points="335,280 420,280 420,420 305,400" fill="${p.accent}" />
      <polygon points="689,280 604,280 604,420 719,400" fill="${p.accent}" />
      <polygon points="185,540 50,595 50,795 185,760" fill="${p.base}" />
      <polygon points="839,540 974,595 974,795 839,760" fill="${p.base}" />
      <!-- Diagonal hazard stripe band separating cream inner wing from flight-test tip -->
      <line x1="175" y1="545" x2="175" y2="760" stroke="${p.accent}" stroke-width="12" />
      <line x1="849" y1="545" x2="849" y2="760" stroke="${p.accent}" stroke-width="12" />
      <!-- Centerline telemetry measurement spine -->
      <rect x="498" y="150" width="28" height="790" fill="${p.cream}" opacity="0.88" />
      <rect x="506" y="150" width="12" height="790" fill="${p.accent}" />
      <!-- High-vis outer tail fin tips & stabilator test stripes -->
      <polygon points="340,785 155,865 155,980 340,940" fill="${p.base}" />
      <polygon points="684,785 869,865 869,980 684,940" fill="${p.base}" />
      <polygon points="245,830 140,875 140,980 245,955" fill="${p.accent}" />
      <polygon points="779,830 884,875 884,980 779,955" fill="${p.accent}" />
      <!-- Photogrammetry calibration targets -->
      ${drawFiducial(285, 645, 22)}
      ${drawFiducial(739, 645, 22)}
      ${drawFiducial(512, 315, 16)}
      ${drawFiducial(512, 745, 18)}
      ${panelLines}
      <!-- Precision test pitot nose cone -->
      <path d="M 415 0 L 609 0 L 609 110 L 512 128 L 415 110 Z" fill="${p.cream}" />
      <path d="M 415 0 L 609 0 L 609 55 L 512 65 L 415 55 Z" fill="${p.accent}" />
    </svg>`;
  }

  if (scheme === 'camo') {
    // 'camo' — Smooth sweeping multi-tone tactical patches (Su-57 / Flanker woodland/desert curves)
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.base}" />
      <path d="M 380 180 C 480 210 560 155 645 245 C 680 315 585 375 510 360 C 415 340 330 275 380 180 Z" fill="${p.mid}" />
      <path d="M 140 500 C 260 440 390 480 445 570 C 480 650 385 730 250 715 C 145 700 65 565 140 500 Z" fill="${p.dark}" />
      <path d="M 595 430 C 720 400 845 475 885 595 C 905 685 785 745 675 685 C 580 635 535 470 595 430 Z" fill="${p.dark}" />
      <path d="M 410 660 C 510 610 620 670 675 765 C 715 845 635 925 515 905 C 395 885 340 735 410 660 Z" fill="${p.mid}" />
      <path d="M 75 665 C 155 640 245 705 265 815 C 285 905 190 965 105 935 C 45 910 25 715 75 665 Z" fill="${p.mid}" />
      <path d="M 755 685 C 855 650 945 715 955 835 C 965 925 865 965 775 930 C 705 900 685 730 755 685 Z" fill="${p.mid}" />
      <path d="M 185 810 C 295 775 375 835 365 930 C 355 985 215 995 160 950 C 125 920 135 835 185 810 Z" fill="${p.dark}" />
      <path d="M 655 810 C 765 775 865 835 855 930 C 845 985 705 995 650 950 C 615 920 605 835 655 810 Z" fill="${p.dark}" />
      <polygon points="62,670 112,670 96,775 44,755" fill="${p.accent}" opacity="0.88" />
      <polygon points="962,670 912,670 928,775 980,755" fill="${p.accent}" opacity="0.88" />
      ${panelLines}
      ${radomeCone}
    </svg>`;
  }

  if (scheme === 'aggressor') {
    // 'aggressor' — Adversary squadron jagged chevron flankers + bold warning stripes & wingtip caps
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.cream}" />
      <!-- Forward fuselage aggressor saddle -->
      <polygon points="512,135 612,275 568,455 456,455 412,275" fill="${p.base}" />
      <!-- Bold jagged flanker chevrons across wings -->
      <polygon points="455,440 205,540 95,695 290,715 470,565" fill="${p.dark}" />
      <polygon points="569,440 819,540 929,695 734,715 554,565" fill="${p.dark}" />
      <polygon points="445,535 145,650 115,785 385,735 465,640" fill="${p.base}" />
      <polygon points="579,535 879,650 909,785 639,735 559,640" fill="${p.base}" />
      <!-- High-contrast adversary spine arrow & wingtip blocks -->
      <polygon points="512,350 562,485 538,885 486,885 462,485" fill="${p.ink}" />
      <polygon points="512,395 540,490 525,865 499,865 484,490" fill="${p.accent}" />
      <polygon points="52,610 135,635 110,795 35,765" fill="${p.accent}" />
      <polygon points="972,610 889,635 914,795 989,765" fill="${p.accent}" />
      <!-- Diagonal adversary tail fin slashes -->
      <polygon points="420,740 165,845 165,980 395,945" fill="${p.ink}" />
      <polygon points="604,740 859,845 859,980 629,945" fill="${p.ink}" />
      <polygon points="365,795 170,885 170,945 365,865" fill="${p.accent}" />
      <polygon points="659,795 854,885 854,945 659,865" fill="${p.accent}" />
      ${panelLines}
      ${radomeCone}
    </svg>`;
  }

  if (scheme === 'arctic') {
    // 'arctic' — High-contrast winter glacier/slate shattered frost shards + polar rescue wingtip/tail flashes
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="#dfe6ef" />
      <!-- Fractured glacier slate polygons -->
      <polygon points="512,135 595,245 530,395 450,360 445,215" fill="#94a3b8" />
      <polygon points="355,275 480,310 465,495 275,455" fill="#475569" />
      <polygon points="669,275 544,310 559,495 749,455" fill="#64748b" />
      <polygon points="455,465 215,540 130,685 335,705 460,580" fill="#334155" />
      <polygon points="569,465 805,540 895,685 690,705 564,580" fill="#475569" />
      <polygon points="340,610 475,585 455,775 215,795" fill="#cbd5e1" />
      <polygon points="684,610 549,585 569,775 809,795" fill="#94a3b8" />
      <!-- Arctic squadron high-vis team nose collar, wingtips & vertical tail flash -->
      <polygon points="50,625 145,645 120,805 32,770" fill="${p.base}" />
      <polygon points="974,625 879,645 904,805 992,770" fill="${p.base}" />
      <polygon points="390,765 170,845 175,980 390,945" fill="#334155" />
      <polygon points="634,765 854,845 849,980 634,945" fill="#334155" />
      <polygon points="260,830 155,875 168,980 285,958" fill="${p.accent}" />
      <polygon points="764,830 869,875 856,980 739,958" fill="${p.accent}" />
      <polygon points="456,125 568,125 546,245 478,245" fill="${p.ink}" />
      ${panelLines}
      <path d="M 415 0 L 609 0 L 609 112 L 512 135 L 415 112 Z" fill="${p.base}" />
      <path d="M 430 116 L 512 138 L 594 116" fill="none" stroke="#f8fafc" stroke-width="5" />
    </svg>`;
  }

  if (scheme === 'maritime') {
    // 'maritime' — Naval twin-tone splinter waves, hi-vis carrier intake bands & triple tail stripes
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.dark}" />
      <!-- Upper sea-air naval splinter panels -->
      <polygon points="512,130 635,310 565,595 459,595 389,310" fill="${p.mid}" />
      <polygon points="440,455 125,575 75,745 365,745 455,610" fill="${p.base}" />
      <polygon points="584,455 899,575 949,745 659,745 569,610" fill="${p.base}" />
      <!-- Crisp twin carrier leading-edge warning stripes -->
      <polygon points="455,445 75,640 85,668 455,478" fill="${p.cream}" />
      <polygon points="569,445 949,640 939,668 569,478" fill="${p.cream}" />
      <polygon points="455,468 75,662 82,678 455,488" fill="${p.accent}" />
      <polygon points="569,468 949,662 942,678 569,488" fill="${p.accent}" />
      <!-- Naval fuselage spine stripe -->
      <rect x="492" y="135" width="40" height="825" fill="${p.cream}" opacity="0.82" />
      <rect x="502" y="135" width="20" height="825" fill="${p.accent}" />
      <!-- Triple high-visibility carrier deck tail fin bars -->
      <polygon points="385,765 155,840 155,980 385,945" fill="${p.mid}" />
      <polygon points="639,765 869,840 869,980 639,945" fill="${p.mid}" />
      <rect x="145" y="855" width="215" height="22" fill="${p.cream}" />
      <rect x="145" y="892" width="215" height="24" fill="${p.accent}" />
      <rect x="145" y="930" width="215" height="22" fill="${p.cream}" />
      <rect x="664" y="855" width="215" height="22" fill="${p.cream}" />
      <rect x="664" y="892" width="215" height="24" fill="${p.accent}" />
      <rect x="664" y="930" width="215" height="22" fill="${p.cream}" />
      ${panelLines}
      ${radomeCone}
    </svg>`;
  }

  if (scheme === 'razorback') {
    // 'razorback' — Sharp spearhead spine dart + twin strake racing stripes sweeping cleanly onto wings & tails
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <rect width="1024" height="1024" fill="${p.ink}" />
      <!-- Colored outer wings & canard shoulders framed against obsidian fuselage -->
      <polygon points="445,455 55,610 55,785 445,735" fill="${p.base}" />
      <polygon points="579,455 969,610 969,785 579,735" fill="${p.base}" />
      <polygon points="340,260 445,275 445,435 280,410" fill="${p.base}" />
      <polygon points="684,260 579,275 579,435 744,410" fill="${p.base}" />
      <!-- Sharp twin spearhead strakes -->
      <polygon points="512,140 592,315 548,940 524,940 552,325 512,215 472,325 500,940 476,940 432,315" fill="${p.accent}" />
      <polygon points="512,175 568,320 532,940 492,940 456,320" fill="${p.cream}" opacity="0.92" />
      <polygon points="512,225 545,330 520,940 504,940 479,330" fill="${p.base}" />
      <!-- Swept razorback wing pinstripes -->
      <polygon points="445,515 70,695 70,730 445,565" fill="${p.cream}" />
      <polygon points="579,515 954,695 954,730 579,565" fill="${p.cream}" />
      <polygon points="445,540 70,715 70,745 445,590" fill="${p.accent}" />
      <polygon points="579,540 954,715 954,745 579,590" fill="${p.accent}" />
      <!-- Twin tail accent wedges -->
      <polygon points="410,775 160,860 160,975 410,925" fill="${p.base}" />
      <polygon points="614,775 864,860 864,975 614,925" fill="${p.base}" />
      <polygon points="365,830 160,895 160,945 365,885" fill="${p.accent}" />
      <polygon points="659,830 864,895 864,945 659,885" fill="${p.accent}" />
      ${panelLines}
      ${radomeCone}
    </svg>`;
  }

  // 'stealth-grid' — 5th-gen Have Glass RAM sawtooth panel grid, stealth edge trim & metallic sheen
  const gridDiamonds: string[] = [];
  for (let row = 0; row < 6; row++) {
    const cy = 260 + row * 120;
    for (let col = 0; col < 7; col++) {
      const cx = 140 + col * 124 + (row % 2 === 0 ? 0 : 62);
      gridDiamonds.push(
        `<polygon points="${cx},${cy - 44} ${cx + 52},${cy} ${cx},${cy + 44} ${cx - 52},${cy}" fill="${
          (row + col) % 2 === 0 ? p.dark : p.mid
        }" fill-opacity="0.34" stroke="${p.cream}" stroke-opacity="0.16" stroke-width="2" />`
      );
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
    <defs>
      <linearGradient id="haveGlassBg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${p.dark}" />
        <stop offset="45%" stop-color="${p.base}" />
        <stop offset="100%" stop-color="${p.dark}" />
      </linearGradient>
    </defs>
    <rect width="1024" height="1024" fill="url(#haveGlassBg)" />
    <g>${gridDiamonds.join('')}</g>
    <!-- Sawtooth RAM leading-edge & trailing-edge perimeter trim -->
    <polygon points="455,445 65,645 85,685 455,495" fill="${p.cream}" fill-opacity="0.52" />
    <polygon points="569,445 959,645 939,685 569,495" fill="${p.cream}" fill-opacity="0.52" />
    <polygon points="455,705 75,755 75,785 455,745" fill="${p.ink}" fill-opacity="0.65" />
    <polygon points="569,705 949,755 949,785 569,745" fill="${p.ink}" fill-opacity="0.65" />
    <!-- Dorsal stealth weapon-bay outline & tail RAM borders -->
    <polygon points="468,380 512,350 556,380 568,720 512,750 456,720" fill="${p.dark}" stroke="${p.accent}" stroke-opacity="0.65" stroke-width="4" />
    <polygon points="360,785 160,855 160,975 360,940" fill="${p.mid}" fill-opacity="0.45" stroke="${p.accent}" stroke-width="3" />
    <polygon points="664,785 864,855 864,975 664,940" fill="${p.mid}" fill-opacity="0.45" stroke="${p.accent}" stroke-width="3" />
    <polygon points="75,650 118,655 102,775 48,750" fill="${p.accent}" fill-opacity="0.82" />
    <polygon points="949,650 906,655 922,775 976,750" fill="${p.accent}" fill-opacity="0.82" />
    ${panelLines}
    ${radomeCone}
  </svg>`;
}

// =============================================================================
// SVG Nose-Art Side Decal Builders (512 x 256 Transparent PNG/Canvas)
// u1 = 0 (nose-forward left) -> u1 = 1 (aft cockpit right)
// =============================================================================

function buildNoseArtSvg(noseArt: NoseArtId, p: TeamPalette): string | null {
  if (noseArt === 'none') return null;

  if (noseArt === 'shark') {
    // Classic fierce Shark Mouth + Predator Eye (SVG left x=35 faces nose tip)
    const upperTeeth: string[] = [];
    const lowerTeeth: string[] = [];
    for (let i = 0; i < 8; i++) {
      const tx = 78 + i * 36;
      const topY = 128 + i * 1.5;
      const tipY = 166 + (i % 2 === 0 ? 6 : -4);
      upperTeeth.push(
        `<polygon points="${tx},${topY} ${tx + 17},${tipY} ${tx + 34},${topY + 1}" fill="#f8fafc" stroke="#18181b" stroke-width="2.5" stroke-linejoin="round" />`
      );
      const botY = 205 - i * 1.8;
      const bTipY = 168 - (i % 2 === 0 ? 4 : -6);
      lowerTeeth.push(
        `<polygon points="${tx + 14},${botY} ${tx + 28},${bTipY} ${tx + 42},${botY - 1}" fill="#f8fafc" stroke="#18181b" stroke-width="2.5" stroke-linejoin="round" />`
      );
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Fierce angry eyebrow + glowing slit eye -->
      <path d="M 195 48 L 315 62 L 295 92 L 210 88 Z" fill="#111827" />
      <ellipse cx="255" cy="74" rx="34" ry="15" transform="rotate(-7 255 74)" fill="${p.eyeColor}" stroke="#111827" stroke-width="3" />
      <ellipse cx="246" cy="74" rx="7" ry="13" fill="#09090b" />
      <circle cx="242" cy="70" r="3" fill="#ffffff" />

      <!-- Open snarling mouth outline & crimson/accent jaw border -->
      <path d="M 48 164 C 115 112, 265 112, 395 138 C 425 144, 422 178, 390 192 C 265 232, 115 216, 48 164 Z"
            fill="#14090d" stroke="${p.mouthAccent}" stroke-width="11" stroke-linejoin="round" />
      <path d="M 48 164 C 115 112, 265 112, 395 138 C 425 144, 422 178, 390 192 C 265 232, 115 216, 48 164 Z"
            fill="none" stroke="#09090b" stroke-width="3" stroke-linejoin="round" />
      ${upperTeeth.join('')}
      ${lowerTeeth.join('')}
    </svg>`;
  }

  if (noseArt === 'fangs') {
    // Angular stealth cyber-fangs + narrow visor optic eye (ideal for J-20 / angular chines)
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Narrow slanted optic eye -->
      <polygon points="190,62 308,76 286,96 206,88" fill="#09090b" />
      <polygon points="205,68 292,78 280,90 212,83" fill="${p.eyeColor}" />
      <!-- Angular sawtooth stealth fangs -->
      <polygon points="56,160 155,122 392,136 410,166 370,196 155,208" fill="#101218" stroke="${p.accent}" stroke-width="6" />
      <polygon points="92,147 118,186 144,132" fill="#f8fafc" />
      <polygon points="154,132 176,178 202,133" fill="#f8fafc" />
      <polygon points="212,134 234,178 260,136" fill="#f8fafc" />
      <polygon points="270,136 292,178 316,138" fill="#f8fafc" />
      <polygon points="130,204 152,164 174,202" fill="${p.cream}" />
      <polygon points="188,202 210,162 232,200" fill="${p.cream}" />
      <polygon points="246,198 268,160 290,196" fill="${p.cream}" />
    </svg>`;
  }

  if (noseArt === 'tiger') {
    // Fierce Tiger Jaw + swept whisker stripes + glowing predator eye
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Sweeping tiger face stripes aft toward cockpit -->
      <path d="M 275 42 Q 355 55 435 45 Q 375 74 295 66 Z" fill="${p.ink}" />
      <path d="M 310 92 Q 392 98 465 86 Q 402 118 320 112 Z" fill="${p.ink}" />
      <path d="M 325 142 Q 410 148 478 134 Q 418 168 335 162 Z" fill="${p.ink}" />
      <!-- Slanted amber/cyan predator eye -->
      <path d="M 192 52 L 302 68 L 282 94 L 204 86 Z" fill="#09090b" />
      <ellipse cx="248" cy="74" rx="28" ry="12" transform="rotate(-8 248 74)" fill="${p.eyeColor}" stroke="#09090b" stroke-width="2.5" />
      <ellipse cx="242" cy="74" rx="5" ry="10" fill="#09090b" />
      <!-- Snarling tiger snout & twin large canine fangs -->
      <path d="M 52 158 C 120 118, 250 118, 365 140 C 392 146, 390 176, 358 188 C 245 216, 118 206, 52 158 Z"
            fill="#140b0e" stroke="${p.accent}" stroke-width="8" stroke-linejoin="round" />
      <polygon points="86,144 106,192 128,136" fill="#ffffff" stroke="#09090b" stroke-width="2.5" />
      <polygon points="104,196 124,154 146,198" fill="#ffffff" stroke="#09090b" stroke-width="2.5" />
      <polygon points="154,136 172,172 192,136" fill="#f8fafc" stroke="#09090b" stroke-width="2" />
      <polygon points="202,138 220,172 240,138" fill="#f8fafc" stroke="#09090b" stroke-width="2" />
      <polygon points="250,140 268,174 286,142" fill="#f8fafc" stroke="#09090b" stroke-width="2" />
      <polygon points="296,144 318,188 338,146" fill="#ffffff" stroke="#09090b" stroke-width="2.5" />
    </svg>`;
  }

  if (noseArt === 'dragon') {
    // Eastern Dragon Snout + curved ivory horns/tusks + flowing whiskers
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Swept dragon crest & trailing whiskers -->
      <path d="M 190 48 C 255 34, 345 42, 445 26 C 375 56, 285 58, 215 68 Z" fill="${p.accent}" stroke="#09090b" stroke-width="2.5" />
      <path d="M 78 134 C 135 88, 260 88, 390 108 C 435 115, 458 100, 482 86 C 454 124, 412 134, 355 128" fill="none" stroke="${p.cream}" stroke-width="5" stroke-linecap="round" />
      <!-- Fierce glowing dragon eye -->
      <polygon points="198,66 298,74 274,98 206,92" fill="#09090b" />
      <polygon points="212,72 284,78 268,92 216,88" fill="${p.mouthAccent}" />
      <circle cx="242" cy="82" r="6" fill="${p.eyeColor}" />
      <!-- Dragon jaw with curved tusks -->
      <path d="M 54 164 C 135 122, 265 126, 388 148 L 368 186 C 255 212, 132 206, 54 164 Z"
            fill="#110a0f" stroke="${p.mouthAccent}" stroke-width="7" stroke-linejoin="round" />
      <path d="M 92 146 Q 112 184 82 204 Q 124 190 132 140 Z" fill="${p.cream}" stroke="#09090b" stroke-width="2" />
      <polygon points="154,136 172,172 190,136" fill="${p.cream}" stroke="#09090b" stroke-width="2" />
      <polygon points="204,138 222,174 240,140" fill="${p.cream}" stroke="#09090b" stroke-width="2" />
      <polygon points="256,142 274,176 292,144" fill="${p.cream}" stroke="#09090b" stroke-width="2" />
      <path d="M 314 148 Q 332 184 306 200 Q 348 186 352 150 Z" fill="${p.cream}" stroke="#09090b" stroke-width="2" />
    </svg>`;
  }

  if (noseArt === 'wasp') {
    // Yellowjacket Hornet Mandible + Diagonal Hazard Stripes + Segmented Eye
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Angled compound wasp eye -->
      <ellipse cx="238" cy="76" rx="44" ry="18" transform="rotate(-14 238 76)" fill="#09090b" stroke="${p.eyeColor}" stroke-width="4" />
      <ellipse cx="238" cy="76" rx="34" ry="11" transform="rotate(-14 238 76)" fill="${p.eyeColor}" opacity="0.88" />
      <!-- Diagonal black/accent hornet hazard stripes -->
      <polygon points="72,150 132,126 168,126 108,192 64,172" fill="${p.eyeColor}" stroke="#09090b" stroke-width="3" />
      <polygon points="158,126 202,126 154,198 112,196" fill="#09090b" />
      <polygon points="208,126 252,126 204,198 160,198" fill="${p.accent}" stroke="#09090b" stroke-width="3" />
      <polygon points="258,126 302,126 254,198 210,198" fill="#09090b" />
      <polygon points="308,126 352,126 304,198 260,198" fill="${p.eyeColor}" stroke="#09090b" stroke-width="3" />
      <!-- Sharp insect pincer silhouette at snout -->
      <path d="M 52 158 L 122 146 L 98 166 L 128 184 L 52 172 Z" fill="#09090b" stroke="${p.cream}" stroke-width="2.5" />
    </svg>`;
  }

  if (noseArt === 'viper') {
    // Cyber-Viper Twin Long Fangs + Tactical Reticle Eye + Slash Marks
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Tactical HUD optic eye -->
      <circle cx="242" cy="78" r="24" fill="#09090b" stroke="${p.eyeColor}" stroke-width="4" />
      <circle cx="242" cy="78" r="12" fill="none" stroke="${p.eyeColor}" stroke-width="2.5" />
      <line x1="210" y1="78" x2="274" y2="78" stroke="${p.accent}" stroke-width="2.5" />
      <!-- Viper venom hood & oversized dual fangs -->
      <path d="M 64 146 L 165 118 L 378 134 L 352 162 L 162 154 Z" fill="#0d1117" stroke="${p.accent}" stroke-width="4" />
      <polygon points="104,142 126,216 154,142" fill="#ffffff" stroke="#09090b" stroke-width="3" stroke-linejoin="round" />
      <polygon points="166,144 188,208 212,146" fill="#ffffff" stroke="#09090b" stroke-width="3" stroke-linejoin="round" />
      <!-- Twin claw slash stripes aft -->
      <polygon points="274,124 345,102 365,112 292,134" fill="${p.mouthAccent}" />
      <polygon points="292,144 378,120 398,130 310,154" fill="${p.eyeColor}" />
      <polygon points="310,164 398,140 416,150 326,174" fill="${p.cream}" />
    </svg>`;
  }

  if (noseArt === 'ace') {
    // Airshow Winged Roundel Crest + Ace Star + Kill-Mark Stars
    const starPts = (cx: number, cy: number, rOut: number, rIn: number) => {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? rOut : rIn;
        pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
      }
      return pts.join(' ');
    };
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Swept speed wings -->
      <polygon points="70,126 196,94 184,116 420,116 392,134 176,134" fill="${p.cream}" stroke="#09090b" stroke-width="3.5" />
      <polygon points="88,144 196,144 182,164 402,144 382,160 176,174" fill="${p.accent}" stroke="#09090b" stroke-width="3" />
      <!-- Squadron roundel medallion -->
      <circle cx="215" cy="128" r="46" fill="#09090b" stroke="${p.cream}" stroke-width="4" />
      <circle cx="215" cy="128" r="34" fill="${p.mouthAccent}" />
      <polygon points="${starPts(215, 128, 28, 11)}" fill="${p.cream}" />
      <!-- Three victory kill stars aft -->
      <polygon points="${starPts(312, 86, 13, 5.5)}" fill="${p.eyeColor}" stroke="#09090b" stroke-width="2" />
      <polygon points="${starPts(348, 86, 13, 5.5)}" fill="${p.eyeColor}" stroke="#09090b" stroke-width="2" />
      <polygon points="${starPts(384, 86, 13, 5.5)}" fill="${p.eyeColor}" stroke="#09090b" stroke-width="2" />
    </svg>`;
  }

  if (noseArt === 'razor') {
    // Forward-Swept Stealth Triple Blade Chevrons + Optical Sensor Slit
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
      <!-- Sleek glowing optic slit -->
      <polygon points="175,70 302,84 282,98 188,88" fill="#09090b" />
      <polygon points="190,76 286,86 276,93 196,84" fill="${p.eyeColor}" />
      <!-- Triple razor-sharp aerodynamic chevrons -->
      <polygon points="74,132 164,104 202,104 118,136 196,176 156,176" fill="${p.cream}" stroke="#09090b" stroke-width="3.5" stroke-linejoin="round" />
      <polygon points="154,134 244,106 282,106 198,138 276,178 236,178" fill="${p.accent}" stroke="#09090b" stroke-width="3.5" stroke-linejoin="round" />
      <polygon points="234,136 324,108 362,108 278,140 356,180 316,180" fill="${p.ink}" stroke="${p.cream}" stroke-width="3" stroke-linejoin="round" />
      <rect x="332" y="132" width="84" height="14" rx="4" fill="${p.eyeColor}" stroke="#09090b" stroke-width="2.5" />
    </svg>`;
  }

  // 'emblem' — Sharp lightning chevron + squadron stars
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">
    <polygon points="88,128 245,86 225,118 425,118 395,148 205,148 225,174" fill="${p.cream}" stroke="#111827" stroke-width="5" stroke-linejoin="round" />
    <polygon points="122,128 232,98 218,124 395,124 378,140 198,140 212,158" fill="${p.accent}" />
    <circle cx="332" cy="84" r="14" fill="${p.ink}" stroke="${p.cream}" stroke-width="2.5" />
    <circle cx="372" cy="84" r="14" fill="${p.ink}" stroke="${p.cream}" stroke-width="2.5" />
  </svg>`;
}

// =============================================================================
// Cached CanvasTextures + Custom Livery Shader Material
// =============================================================================

const liveryTextureCache = new Map<string, THREE.CanvasTexture>();
const noseTextureCache = new Map<string, THREE.CanvasTexture>();
const liveryLoadPromises = new Map<string, Promise<THREE.CanvasTexture | null>>();
const noseLoadPromises = new Map<string, Promise<THREE.CanvasTexture | null>>();

function svgToCanvasTexture(
  cacheKey: string,
  cache: Map<string, THREE.CanvasTexture>,
  promiseMap: Map<string, Promise<THREE.CanvasTexture | null>>,
  width: number,
  height: number,
  svg: string,
  initialFill: string | null
): { texture: THREE.CanvasTexture | null; ready: Promise<THREE.CanvasTexture | null> } {
  const existing = cache.get(cacheKey);
  if (existing) {
    return {
      texture: existing,
      ready: promiseMap.get(cacheKey) ?? Promise.resolve(existing),
    };
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { texture: null, ready: Promise.resolve(null) };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { texture: null, ready: Promise.resolve(null) };
  }

  if (initialFill) {
    ctx.fillStyle = initialFill;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  cache.set(cacheKey, tex);

  const ready = new Promise<THREE.CanvasTexture | null>((resolve) => {
    const img = new Image();
    const finishDraw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      tex.needsUpdate = true;
      resolve(tex);
    };
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(finishDraw, finishDraw);
      } else {
        finishDraw();
      }
    };
    img.onerror = () => resolve(tex);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });

  promiseMap.set(cacheKey, ready);
  return { texture: tex, ready };
}

export function getLiveryTexture(
  scheme: LiverySchemeId,
  team: Team
): THREE.CanvasTexture | null {
  const palette = TEAM_PALETTES[team];
  const svg = buildLiverySvg(scheme, palette);
  return svgToCanvasTexture(
    `${scheme}:${team}`,
    liveryTextureCache,
    liveryLoadPromises,
    LIVERY_TEX_SIZE,
    LIVERY_TEX_SIZE,
    svg,
    palette.base
  ).texture;
}

export function getNoseArtTexture(
  noseArt: NoseArtId,
  team: Team
): THREE.CanvasTexture | null {
  if (noseArt === 'none') return null;
  const palette = TEAM_PALETTES[team];
  const svg = buildNoseArtSvg(noseArt, palette);
  if (!svg) return null;
  return svgToCanvasTexture(
    `${noseArt}:${team}`,
    noseTextureCache,
    noseLoadPromises,
    NOSE_TEX_W,
    NOSE_TEX_H,
    svg,
    null
  ).texture;
}

const PRELOAD_NOSE_ARTS: Exclude<NoseArtId, 'none'>[] = NOSE_ART_VARIATIONS;

export function getTotalLiveryPreloadCount(): number {
  return LIVERY_SCHEMES.length * 2 + PRELOAD_NOSE_ARTS.length * 2;
}

/**
 * Pre-decodes and caches all SVG livery schemes, nose-art decals, and heroine decal sets
 * before simulation starts, reporting per-texture progress for the startup loading bar.
 */
export async function preloadAllLiveryTextures(
  onProgress?: (loaded: number, total: number, label: string) => void
): Promise<void> {
  const baseTotal = getTotalLiveryPreloadCount();
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    onProgress?.(baseTotal, baseTotal, 'Ready');
    return;
  }

  let loaded = 0;
  let total = baseTotal;
  const tasks: Promise<void>[] = [];
  const teams: Team[] = ['orange', 'purple'];

  for (const team of teams) {
    const palette = TEAM_PALETTES[team];
    for (const scheme of LIVERY_SCHEMES) {
      const svg = buildLiverySvg(scheme, palette);
      const { ready } = svgToCanvasTexture(
        `${scheme}:${team}`,
        liveryTextureCache,
        liveryLoadPromises,
        LIVERY_TEX_SIZE,
        LIVERY_TEX_SIZE,
        svg,
        palette.base
      );
      tasks.push(
        ready.then(() => {
          loaded++;
          onProgress?.(loaded, Math.max(total, loaded), `${team.toUpperCase()} · ${scheme}`);
        })
      );
    }

    for (const noseArt of PRELOAD_NOSE_ARTS) {
      const svg = buildNoseArtSvg(noseArt, palette);
      if (!svg) continue;
      const { ready } = svgToCanvasTexture(
        `${noseArt}:${team}`,
        noseTextureCache,
        noseLoadPromises,
        NOSE_TEX_W,
        NOSE_TEX_H,
        svg,
        null
      );
      tasks.push(
        ready.then(() => {
          loaded++;
          onProgress?.(loaded, Math.max(total, loaded), `${team.toUpperCase()} · ${noseArt} decal`);
        })
      );
    }
  }

  const decalPreloadPromise = preloadAllDecalSetTextures((decalLabel) => {
    loaded++;
    total = Math.max(total, loaded);
    onProgress?.(loaded, total, `Decal · ${decalLabel}`);
  });

  await Promise.all([...tasks, decalPreloadPromise]);
}

let sharedEmptyDecalTexture: THREE.DataTexture | null = null;
function getEmptyDecalTexture(): THREE.DataTexture {
  if (!sharedEmptyDecalTexture) {
    const data = new Uint8Array([0, 0, 0, 0]);
    sharedEmptyDecalTexture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    sharedEmptyDecalTexture.needsUpdate = true;
  }
  return sharedEmptyDecalTexture;
}

function getTextureAspectRatio(tex: THREE.Texture | null): number {
  if (!tex || !tex.image) return 1.0;
  const img = tex.image as {
    naturalWidth?: number;
    naturalHeight?: number;
    width?: number;
    height?: number;
  };
  const w = img.naturalWidth || img.width || 1;
  const h = img.naturalHeight || img.height || 1;
  return h > 0 ? Math.max(0.1, w / h) : 1.0;
}

function hasDecalContent(tex: THREE.Texture | null): boolean {
  if (!tex || !tex.image) return false;
  const img = tex.image as { width?: number; height?: number };
  // 4x4 placeholder awaits async decode/cutout; becomes real bitmap once loaded
  return (img.width ?? 0) > 4 && (img.height ?? 0) > 4;
}

export type DecalPlacementZone = 'upper' | 'under' | 'nose' | 'tail';

export interface DecalSlotPlacement {
  x: number;
  y: number;
  scale: number;
  rotDeg: number;
  opacity: number;
  flipX: boolean;
}

export type DecalPlacementConfig = Record<DecalPlacementZone, DecalSlotPlacement>;

export const DEFAULT_CLASSIC_NOSE_PLACEMENT: DecalSlotPlacement = {
  x: 0,
  y: 0,
  scale: 1,
  rotDeg: 0,
  opacity: 1,
  flipX: false,
};

export function createDefaultDecalPlacement(): DecalPlacementConfig {
  return {
    upper: { x: 0, y: -0.12, scale: 1.37, rotDeg: 0, opacity: 1, flipX: false },
    under: { x: 0, y: 0, scale: 1.47, rotDeg: 0, opacity: 1, flipX: false },
    nose: { x: 0.37, y: 0.08, scale: 0.87, rotDeg: 0, opacity: 1, flipX: false },
    tail: { x: 0, y: 0, scale: 1, rotDeg: 0, opacity: 1, flipX: false },
  };
}

export function cloneDecalPlacementConfig(
  cfg?: Partial<Record<DecalPlacementZone, Partial<DecalSlotPlacement>>> | null
): DecalPlacementConfig {
  const def = createDefaultDecalPlacement();
  if (!cfg) return def;
  return {
    upper: { ...def.upper, ...(cfg.upper ?? {}) },
    under: { ...def.under, ...(cfg.under ?? {}) },
    nose: { ...def.nose, ...(cfg.nose ?? {}) },
    tail: { ...def.tail, ...(cfg.tail ?? {}) },
  };
}

export interface LiveryMaterialOptions {
  decalSetId?: string | null;
  tailInvertLeft?: boolean;
  decalPlacement?: DecalPlacementConfig;
}

interface LiveryMaterialUserData {
  team: Team;
  noseArt: NoseArtId;
  decalSetId: string | null;
  tailInvertLeft: boolean;
  decalPlacement: DecalPlacementConfig;
  shaderUniforms?: Record<string, THREE.IUniform>;
}

function applyZonePlacementUniforms(
  uniforms: Record<string, THREE.IUniform>,
  prefix: 'uUpper' | 'uUnder' | 'uNose' | 'uClassicNose' | 'uTail',
  slot: DecalSlotPlacement
): void {
  const vec = uniforms[`${prefix}Placement`]?.value as THREE.Vector4 | undefined;
  if (vec) {
    vec.set(
      slot.x,
      slot.y,
      Math.max(0.1, slot.scale),
      (slot.rotDeg * Math.PI) / 180
    );
  }
  if (uniforms[`${prefix}FlipX`]) {
    uniforms[`${prefix}FlipX`].value = slot.flipX ? 1.0 : 0.0;
  }
  if (uniforms[`${prefix}Opacity`]) {
    uniforms[`${prefix}Opacity`].value = Math.max(0, Math.min(1, slot.opacity));
  }
}

/**
 * Syncs texture samplers, presence flags, placement transforms, and aspect ratios on an existing livery airframe material.
 * Called automatically on shader compile AND whenever async decal cutouts finish decoding or settings change.
 */
export function syncAirframeDecalMaterial(
  mat: THREE.MeshStandardMaterial,
  options?: {
    noseArt?: NoseArtId;
    decalSetId?: string | null;
    tailInvertLeft?: boolean;
    decalPlacement?: DecalPlacementConfig;
  }
): void {
  const ud = mat.userData as LiveryMaterialUserData | undefined;
  if (!ud) return;

  if (options?.noseArt !== undefined) ud.noseArt = options.noseArt;
  if (options?.decalSetId !== undefined) ud.decalSetId = options.decalSetId;
  if (options?.tailInvertLeft !== undefined) ud.tailInvertLeft = options.tailInvertLeft;
  if (options?.decalPlacement !== undefined) {
    ud.decalPlacement = cloneDecalPlacementConfig(options.decalPlacement);
  }

  const uniforms = ud.shaderUniforms;
  if (!uniforms) return;

  const empty = getEmptyDecalTexture();
  const useDecalSet = Boolean(
    ud.decalSetId && ud.decalSetId !== 'none' && ud.decalSetId !== 'classic'
  );
  const resolvedSet = useDecalSet ? resolveDecalSetTextures(ud.decalSetId) : null;

  const classicNoseTex =
    ud.decalSetId === 'none' ? null : getNoseArtTexture(ud.noseArt, ud.team);
  uniforms.uClassicNoseDecal.value = classicNoseTex ?? empty;
  uniforms.uHasClassicNoseDecal.value = classicNoseTex ? 1.0 : 0.0;

  if (resolvedSet) {
    // Set semantics: only populated slots render; missing suffixes render none
    const upperTex = hasDecalContent(resolvedSet.upperTex) ? resolvedSet.upperTex : null;
    const underTex = hasDecalContent(resolvedSet.underTex) ? resolvedSet.underTex : null;
    const noseTex = hasDecalContent(resolvedSet.noseTex) ? resolvedSet.noseTex : null;
    const tailLTex = hasDecalContent(resolvedSet.tailLeftTex) ? resolvedSet.tailLeftTex : null;
    const tailRTex = hasDecalContent(resolvedSet.tailRightTex) ? resolvedSet.tailRightTex : null;

    uniforms.uUpperDecal.value = upperTex ?? empty;
    uniforms.uHasUpperDecal.value = upperTex ? 1.0 : 0.0;
    uniforms.uUpperTexAspect.value = getTextureAspectRatio(upperTex);

    uniforms.uUnderDecal.value = underTex ?? empty;
    uniforms.uHasUnderDecal.value = underTex ? 1.0 : 0.0;
    uniforms.uUnderTexAspect.value = getTextureAspectRatio(underTex);

    uniforms.uNoseDecal.value = noseTex ?? empty;
    uniforms.uHasNoseDecal.value = noseTex ? 1.0 : 0.0;
    uniforms.uNoseTexAspect.value = getTextureAspectRatio(noseTex);
    uniforms.uNoseFitAspect.value = 1.0;

    uniforms.uTailLeftDecal.value = tailLTex ?? empty;
    uniforms.uHasTailLeftDecal.value = tailLTex ? 1.0 : 0.0;
    uniforms.uTailLTexAspect.value = getTextureAspectRatio(tailLTex);

    uniforms.uTailRightDecal.value = tailRTex ?? empty;
    uniforms.uHasTailRightDecal.value = tailRTex ? 1.0 : 0.0;
    uniforms.uTailRTexAspect.value = getTextureAspectRatio(tailRTex);
  } else {
    uniforms.uUpperDecal.value = empty;
    uniforms.uHasUpperDecal.value = 0.0;
    uniforms.uUpperTexAspect.value = 1.0;

    uniforms.uUnderDecal.value = empty;
    uniforms.uHasUnderDecal.value = 0.0;
    uniforms.uUnderTexAspect.value = 1.0;

    uniforms.uNoseDecal.value = empty;
    uniforms.uHasNoseDecal.value = 0.0;
    uniforms.uNoseTexAspect.value = 1.0;
    uniforms.uNoseFitAspect.value = 1.0;

    uniforms.uTailLeftDecal.value = empty;
    uniforms.uHasTailLeftDecal.value = 0.0;
    uniforms.uTailLTexAspect.value = 1.0;

    uniforms.uTailRightDecal.value = empty;
    uniforms.uHasTailRightDecal.value = 0.0;
    uniforms.uTailRTexAspect.value = 1.0;
  }

  uniforms.uTailInvertLeft.value = ud.tailInvertLeft ? 1.0 : 0.0;
  const placement = ud.decalPlacement ?? createDefaultDecalPlacement();
  applyZonePlacementUniforms(uniforms, 'uUpper', placement.upper);
  applyZonePlacementUniforms(uniforms, 'uUnder', placement.under);
  applyZonePlacementUniforms(uniforms, 'uClassicNose', DEFAULT_CLASSIC_NOSE_PLACEMENT);
  applyZonePlacementUniforms(uniforms, 'uNose', placement.nose);
  applyZonePlacementUniforms(uniforms, 'uTail', placement.tail);
}

/**
 * Builds the procedural airframe PBR material that stamps:
 * 1) Top-down + unfolded-tail SVG livery texture (`map`)
 * 2) Programmatic `localNormal.y < 0` belly countershading (40% desaturate + 40% lighten)
 * 3) Set-based Upper Deck decal (`uUpperDecal` over `aUpperUv`, dorsal normal only)
 * 4) Set-based Under Belly decal (`uUnderDecal` over `aUnderUv`, ventral normal only)
 * 5) Side-projected Nose Art decal (`uNoseDecal` over `aNoseUv`, either set `-nose` or classic SVG)
 * 6) Outer-face Vertical Tail decals (`uTailLeftDecal` / `uTailRightDecal` over `aTailUv`, `aTailSide = +-1`)
 */
export function createLiveryAirframeMaterial(
  team: Team,
  scheme: LiverySchemeId,
  noseArt: NoseArtId,
  options?: LiveryMaterialOptions
): THREE.MeshStandardMaterial {
  const liveryTex = getLiveryTexture(scheme, team);
  const empty = getEmptyDecalTexture();

  const mat = new THREE.MeshStandardMaterial({
    color: liveryTex ? 0xffffff : team === 'orange' ? 0xc25418 : 0x5e2b8c,
    map: liveryTex,
    roughness: 0.44,
    metalness: 0.30,
    flatShading: false,
  });

  const userData: LiveryMaterialUserData = {
    team,
    noseArt,
    decalSetId: options?.decalSetId ?? null,
    tailInvertLeft: options?.tailInvertLeft ?? true,
    decalPlacement: cloneDecalPlacementConfig(options?.decalPlacement),
  };
  mat.userData = userData;

  mat.customProgramCacheKey = () => 'aerocombat-livery-v7';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uUpperDecal = { value: empty };
    shader.uniforms.uHasUpperDecal = { value: 0.0 };
    shader.uniforms.uUpperTexAspect = { value: 1.0 };
    shader.uniforms.uUpperPlacement = { value: new THREE.Vector4(0, 0, 1, 0) };
    shader.uniforms.uUpperFlipX = { value: 0.0 };
    shader.uniforms.uUpperOpacity = { value: 1.0 };

    shader.uniforms.uUnderDecal = { value: empty };
    shader.uniforms.uHasUnderDecal = { value: 0.0 };
    shader.uniforms.uUnderTexAspect = { value: 1.0 };
    shader.uniforms.uUnderPlacement = { value: new THREE.Vector4(0, 0, 1, 0) };
    shader.uniforms.uUnderFlipX = { value: 0.0 };
    shader.uniforms.uUnderOpacity = { value: 1.0 };

    shader.uniforms.uClassicNoseDecal = { value: empty };
    shader.uniforms.uHasClassicNoseDecal = { value: 0.0 };
    shader.uniforms.uClassicNosePlacement = { value: new THREE.Vector4(0, 0, 1, 0) };
    shader.uniforms.uClassicNoseFlipX = { value: 0.0 };
    shader.uniforms.uClassicNoseOpacity = { value: 1.0 };

    shader.uniforms.uNoseDecal = { value: empty };
    shader.uniforms.uHasNoseDecal = { value: 0.0 };
    shader.uniforms.uNoseTexAspect = { value: 1.0 };
    shader.uniforms.uNoseFitAspect = { value: 1.0 };
    shader.uniforms.uNosePlacement = { value: new THREE.Vector4(0, 0, 1, 0) };
    shader.uniforms.uNoseFlipX = { value: 0.0 };
    shader.uniforms.uNoseOpacity = { value: 1.0 };

    shader.uniforms.uTailLeftDecal = { value: empty };
    shader.uniforms.uHasTailLeftDecal = { value: 0.0 };
    shader.uniforms.uTailLTexAspect = { value: 1.0 };

    shader.uniforms.uTailRightDecal = { value: empty };
    shader.uniforms.uHasTailRightDecal = { value: 0.0 };
    shader.uniforms.uTailRTexAspect = { value: 1.0 };
    shader.uniforms.uTailPlacement = { value: new THREE.Vector4(0, 0, 1, 0) };
    shader.uniforms.uTailFlipX = { value: 0.0 };
    shader.uniforms.uTailOpacity = { value: 1.0 };

    shader.uniforms.uTailInvertLeft = { value: userData.tailInvertLeft ? 1.0 : 0.0 };

    userData.shaderUniforms = shader.uniforms;
    syncAirframeDecalMaterial(mat);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aNoseUv;
        attribute vec2 aUpperUv;
        attribute vec2 aUnderUv;
        attribute vec2 aTailUv;
        attribute float aTailSide;
        varying vec2 vNoseUv;
        varying vec2 vUpperUv;
        varying vec2 vUnderUv;
        varying vec2 vTailUv;
        varying float vTailSide;
        varying vec3 vLiveryLocalNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vNoseUv = aNoseUv;
        vUpperUv = aUpperUv;
        vUnderUv = aUnderUv;
        vTailUv = aTailUv;
        vTailSide = aTailSide;
        vLiveryLocalNormal = normalize(normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uUpperDecal;
        uniform float uHasUpperDecal;
        uniform float uUpperTexAspect;
        uniform vec4 uUpperPlacement;
        uniform float uUpperFlipX;
        uniform float uUpperOpacity;

        uniform sampler2D uUnderDecal;
        uniform float uHasUnderDecal;
        uniform float uUnderTexAspect;
        uniform vec4 uUnderPlacement;
        uniform float uUnderFlipX;
        uniform float uUnderOpacity;

        uniform sampler2D uClassicNoseDecal;
        uniform float uHasClassicNoseDecal;
        uniform vec4 uClassicNosePlacement;
        uniform float uClassicNoseFlipX;
        uniform float uClassicNoseOpacity;

        uniform sampler2D uNoseDecal;
        uniform float uHasNoseDecal;
        uniform float uNoseTexAspect;
        uniform float uNoseFitAspect;
        uniform vec4 uNosePlacement;
        uniform float uNoseFlipX;
        uniform float uNoseOpacity;

        uniform sampler2D uTailLeftDecal;
        uniform float uHasTailLeftDecal;
        uniform float uTailLTexAspect;

        uniform sampler2D uTailRightDecal;
        uniform float uHasTailRightDecal;
        uniform float uTailRTexAspect;
        uniform vec4 uTailPlacement;
        uniform float uTailFlipX;
        uniform float uTailOpacity;

        uniform float uTailInvertLeft;

        varying vec2 vNoseUv;
        varying vec2 vUpperUv;
        varying vec2 vUnderUv;
        varying vec2 vTailUv;
        varying float vTailSide;
        varying vec3 vLiveryLocalNormal;

        vec2 fitDecalUv(vec2 uv, float texAspect, float zoneAspect) {
          float ratio = max(0.05, texAspect) / max(0.05, zoneAspect);
          vec2 outUv = uv;
          if (ratio > 1.0) {
            outUv.y = (uv.y - 0.5) * ratio + 0.5;
          } else {
            outUv.x = (uv.x - 0.5) / ratio + 0.5;
          }
          return outUv;
        }

        vec2 applyZonePlacementUv(
          vec2 zoneUv,
          float texAspect,
          float zoneAspect,
          float fitAspect,
          vec4 placement,
          float flipX
        ) {
          vec2 shifted = zoneUv - placement.xy;
          vec2 aspectUv = fitAspect > 0.5
            ? fitDecalUv(shifted, texAspect, zoneAspect)
            : shifted;
          float physAsp = max(0.05, texAspect);
          vec2 p = aspectUv - vec2(0.5);
          p.x *= physAsp;
          float sc = max(0.1, placement.z);
          p /= sc;
          float c = cos(placement.w);
          float s = sin(placement.w);
          p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
          p.x /= physAsp;
          vec2 outUv = p + vec2(0.5);
          if (flipX > 0.5) {
            outUv.x = 1.0 - outUv.x;
          }
          return outUv;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Programmatic countershaded belly via local normal.y < 0: 40% desaturate + 40% lighten only
        float bellyFactor = smoothstep(0.08, -0.34, vLiveryLocalNormal.y);
        float schemeLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 bellyDesat = mix(diffuseColor.rgb, vec3(schemeLuma), 0.40);
        vec3 bellyLightened = mix(bellyDesat, vec3(0.84, 0.83, 0.82), 0.40);
        diffuseColor.rgb = mix(diffuseColor.rgb, bellyLightened, bellyFactor);

        // 1) Upper Dorsal Airframe Decal (strictly dorsal surfaces behind canopy, excluding tails)
        if (uHasUpperDecal > 0.5 &&
            uUpperOpacity > 0.005 &&
            abs(vTailSide) < 0.25 &&
            vUpperUv.x >= -0.6 && vUpperUv.x <= 1.6 &&
            vUpperUv.y >= -0.6 && vUpperUv.y <= 1.6) {
          float dorsalWeight = smoothstep(0.32, 0.62, vLiveryLocalNormal.y);
          if (dorsalWeight > 0.01) {
            vec2 fittedUpper = applyZonePlacementUv(
              vUpperUv,
              uUpperTexAspect,
              ${UPPER_ZONE_ASPECT.toFixed(4)},
              1.0,
              uUpperPlacement,
              uUpperFlipX
            );
            if (fittedUpper.x >= 0.0 && fittedUpper.x <= 1.0 &&
                fittedUpper.y >= 0.0 && fittedUpper.y <= 1.0) {
              float edgeU = smoothstep(0.0, 0.025, fittedUpper.x) * smoothstep(1.0, 0.975, fittedUpper.x) *
                            smoothstep(0.0, 0.025, fittedUpper.y) * smoothstep(1.0, 0.975, fittedUpper.y);
              vec4 upperSample = texture2D(uUpperDecal, fittedUpper);
              float upperAlpha = upperSample.a * dorsalWeight * edgeU * uUpperOpacity;
              diffuseColor.rgb = mix(diffuseColor.rgb, upperSample.rgb, clamp(upperAlpha, 0.0, 1.0));
            }
          }
        }

        // 1b) Under Ventral Airframe Decal (strictly ventral belly & underwing surfaces, excluding tails)
        if (uHasUnderDecal > 0.5 &&
            uUnderOpacity > 0.005 &&
            abs(vTailSide) < 0.25 &&
            vUnderUv.x >= -0.6 && vUnderUv.x <= 1.6 &&
            vUnderUv.y >= -0.6 && vUnderUv.y <= 1.6) {
          float ventralWeight = smoothstep(-0.32, -0.62, vLiveryLocalNormal.y);
          if (ventralWeight > 0.01) {
            vec2 fittedUnder = applyZonePlacementUv(
              vUnderUv,
              uUnderTexAspect,
              ${UNDER_ZONE_ASPECT.toFixed(4)},
              1.0,
              uUnderPlacement,
              uUnderFlipX
            );
            if (fittedUnder.x >= 0.0 && fittedUnder.x <= 1.0 &&
                fittedUnder.y >= 0.0 && fittedUnder.y <= 1.0) {
              float edgeL = smoothstep(0.0, 0.025, fittedUnder.x) * smoothstep(1.0, 0.975, fittedUnder.x) *
                            smoothstep(0.0, 0.025, fittedUnder.y) * smoothstep(1.0, 0.975, fittedUnder.y);
              vec4 underSample = texture2D(uUnderDecal, fittedUnder);
              float underAlpha = underSample.a * ventralWeight * edgeL * uUnderOpacity;
              diffuseColor.rgb = mix(diffuseColor.rgb, underSample.rgb, clamp(underAlpha, 0.0, 1.0));
            }
          }
        }

        // 2a) Classic SVG Nose Art Decal (painted shark mouth / fangs / emblem along forward nose)
        if (uHasClassicNoseDecal > 0.5 &&
            uClassicNoseOpacity > 0.005 &&
            vNoseUv.x >= -0.6 && vNoseUv.x <= 1.6 &&
            vNoseUv.y >= -0.6 && vNoseUv.y <= 1.6) {
          vec2 fittedClassicNose = applyZonePlacementUv(
            vNoseUv,
            ${NOSE_ZONE_ASPECT.toFixed(4)},
            ${NOSE_ZONE_ASPECT.toFixed(4)},
            0.0,
            uClassicNosePlacement,
            uClassicNoseFlipX
          );
          if (fittedClassicNose.x >= 0.0 && fittedClassicNose.x <= 1.0 &&
              fittedClassicNose.y >= 0.0 && fittedClassicNose.y <= 1.0) {
            float cNoseEdgeX = smoothstep(0.0, 0.04, fittedClassicNose.x) * smoothstep(1.0, 0.96, fittedClassicNose.x);
            float cNoseEdgeY = smoothstep(0.0, 0.05, fittedClassicNose.y) * smoothstep(1.0, 0.95, fittedClassicNose.y);
            float cSideWeight = smoothstep(0.16, 0.44, abs(vLiveryLocalNormal.x));
            vec4 cNoseSample = texture2D(uClassicNoseDecal, fittedClassicNose);
            float cDecalAlpha = cNoseSample.a * cSideWeight * cNoseEdgeX * cNoseEdgeY * (1.0 - bellyFactor * 0.25) * uClassicNoseOpacity;
            diffuseColor.rgb = mix(diffuseColor.rgb, cNoseSample.rgb, clamp(cDecalAlpha, 0.0, 1.0));
          }
        }

        // 2b) Side-Projected Set '-nose' Decal (positioned independently by placement.nose)
        if (uHasNoseDecal > 0.5 &&
            uNoseOpacity > 0.005 &&
            vNoseUv.x >= -0.6 && vNoseUv.x <= 1.6 &&
            vNoseUv.y >= -0.6 && vNoseUv.y <= 1.6) {
          vec2 fittedNose = applyZonePlacementUv(
            vNoseUv,
            uNoseTexAspect,
            ${NOSE_ZONE_ASPECT.toFixed(4)},
            uNoseFitAspect,
            uNosePlacement,
            uNoseFlipX
          );
          if (fittedNose.x >= 0.0 && fittedNose.x <= 1.0 &&
              fittedNose.y >= 0.0 && fittedNose.y <= 1.0) {
            float noseEdgeX = smoothstep(0.0, 0.04, fittedNose.x) * smoothstep(1.0, 0.96, fittedNose.x);
            float noseEdgeY = smoothstep(0.0, 0.05, fittedNose.y) * smoothstep(1.0, 0.95, fittedNose.y);
            float sideWeight = smoothstep(0.16, 0.44, abs(vLiveryLocalNormal.x));
            vec4 noseSample = texture2D(uNoseDecal, fittedNose);
            float decalAlpha = noseSample.a * sideWeight * noseEdgeX * noseEdgeY * (1.0 - bellyFactor * 0.25) * uNoseOpacity;
            diffuseColor.rgb = mix(diffuseColor.rgb, noseSample.rgb, clamp(decalAlpha, 0.0, 1.0));
          }
        }

        // 3) Outer-Face Vertical Tail Fin Decals ('-tail', '-tail-l', '-tail-r')
        if (abs(vTailSide) > 0.5 &&
            uTailOpacity > 0.005 &&
            vTailUv.x >= -0.5 && vTailUv.x <= 1.5 &&
            vTailUv.y >= -0.4 && vTailUv.y <= 1.4) {
          bool isRightFace = vTailSide > 0.0;
          float hasSide = isRightFace ? uHasTailRightDecal : uHasTailLeftDecal;
          if (hasSide > 0.5) {
            vec2 rawTailUv = isRightFace
              ? vTailUv
              : vec2(uTailInvertLeft > 0.5 ? (1.0 - vTailUv.x) : vTailUv.x, vTailUv.y);
            float texAsp = isRightFace ? uTailRTexAspect : uTailLTexAspect;
            vec2 fittedTail = applyZonePlacementUv(
              rawTailUv,
              texAsp,
              ${TAIL_ZONE_ASPECT.toFixed(4)},
              1.0,
              uTailPlacement,
              uTailFlipX
            );
            if (fittedTail.x >= 0.0 && fittedTail.x <= 1.0 &&
                fittedTail.y >= 0.0 && fittedTail.y <= 1.0) {
              float tailEdge = smoothstep(0.0, 0.025, fittedTail.x) * smoothstep(1.0, 0.975, fittedTail.x) *
                               smoothstep(0.0, 0.025, fittedTail.y) * smoothstep(1.0, 0.975, fittedTail.y);
              vec4 tailSample = isRightFace
                ? texture2D(uTailRightDecal, fittedTail)
                : texture2D(uTailLeftDecal, fittedTail);
              float tailAlpha = tailSample.a * tailEdge * uTailOpacity;
              diffuseColor.rgb = mix(diffuseColor.rgb, tailSample.rgb, clamp(tailAlpha, 0.0, 1.0));
            }
          }
        }`
      );
  };

  return mat;
}
