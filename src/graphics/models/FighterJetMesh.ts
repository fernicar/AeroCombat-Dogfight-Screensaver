import * as THREE from 'three';
import { ProceduralProfileId, Team } from '../../simulation/types';
import { createDnmModelInstance, DnmModelInstance } from '../loaders/DnmLoader';
import {
  AfterburnerPlumeHandle,
  createAfterburnerPlume,
} from '../effects/AfterburnerShader';
import {
  WreckFireHandle,
  createWreckFireVolume,
} from '../effects/WreckFireShader';
import {
  applyTopDownLiveryUVs,
  applyUnfoldedTailLiveryUVs,
  cloneDecalPlacementConfig,
  createDefaultDecalPlacement,
  createLiveryAirframeMaterial,
  DecalPlacementConfig,
  getDefaultNoseArtForProfile,
  getDefaultSchemeForProfile,
  LiverySchemeId,
  NoseArtId,
  syncAirframeDecalMaterial,
} from './LiveryDecalEngine';
import { subscribeDecalSets } from './DecalSetEngine';
import {
  CockpitElementTuning,
  createDefaultCockpitTuning,
  createSdfPilotCockpit,
  SdfPilotHandle,
} from './SdfPilotShader';

const DNM_TARGET_MAX_DIM = 5.4;

type Vec3Tuple = [number, number, number];

interface SmoothAirfoilConfig {
  leRoot: Vec3Tuple;
  leTip: Vec3Tuple;
  teTip: Vec3Tuple;
  teRoot: Vec3Tuple;
  rootThick: number;
  tipThick: number;
  camber?: number;
}

interface SmoothFinConfig {
  baseZFront: number;
  baseZBack: number;
  baseX: number;
  baseY: number;
  tipZFront: number;
  tipZBack: number;
  tipX: number;
  tipY: number;
  rootThick: number;
  tipThick: number;
}

interface FuselageStation {
  z: number;
  deckHalfW: number;
  topY: number;
  shoulderHalfW: number;
  shoulderY: number;
  chineHalfW: number;
  chineY: number;
  bellyHalfW: number;
  bellyY: number;
  keelY?: number;
}

interface ProceduralAirframeResult {
  canopyMesh: THREE.Mesh;
  cockpitTubMesh: THREE.Mesh;
  pilotHandle: SdfPilotHandle;
  starNavLight: THREE.Mesh;
  portNavLight: THREE.Mesh;
  plume1: AfterburnerPlumeHandle;
  plume2: AfterburnerPlumeHandle;
  cockpitEyeOffset: THREE.Vector3;
  afterburnerGlowZ: number;
}

function mirrorPtX(p: Vec3Tuple): Vec3Tuple {
  return [-p[0], p[1], p[2]];
}

/**
 * Builds a countershaded, smooth-shaded fuselage loft from front (+Z) to aft (-Z).
 * Upper camo shell (group 0) and lower light-belly shell (group 1) have smooth vertex normals
 * across each curved shell while maintaining a crisp aerodynamic chine seam where they meet.
 */
function buildCountershadedFuselageGeometry(
  stations: FuselageStation[],
  capFront: boolean = false,
  capBack: boolean = true
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const upperCols = 7; // leftChine, leftShoulder, leftDeck, topCenter, rightDeck, rightShoulder, rightChine
  const lowerCols = 5; // rightChine, rightBelly, keelCenter, leftBelly, leftChine

  const addVertex = (x: number, y: number, z: number): number => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    return idx;
  };

  // 1. Upper Shell Vertex Grid
  const upperStart = 0;
  for (const s of stations) {
    const keel = s.keelY ?? s.bellyY - 0.02;
    void keel;
    addVertex(-s.chineHalfW, s.chineY, s.z);
    addVertex(-s.shoulderHalfW, s.shoulderY, s.z);
    addVertex(-s.deckHalfW, s.topY - 0.015, s.z);
    addVertex(0, s.topY, s.z);
    addVertex(s.deckHalfW, s.topY - 0.015, s.z);
    addVertex(s.shoulderHalfW, s.shoulderY, s.z);
    addVertex(s.chineHalfW, s.chineY, s.z);
  }

  // 2. Lower Shell Vertex Grid (Light Belly)
  const lowerStart = positions.length / 3;
  for (const s of stations) {
    const keel = s.keelY ?? s.bellyY - 0.025;
    addVertex(s.chineHalfW, s.chineY, s.z);
    addVertex(s.bellyHalfW, s.bellyY, s.z);
    addVertex(0, keel, s.z);
    addVertex(-s.bellyHalfW, s.bellyY, s.z);
    addVertex(-s.chineHalfW, s.chineY, s.z);
  }

  // Upper Shell Triangles (group 0 -> upper camo)
  const upperIdxStart = indices.length;
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < upperCols - 1; k++) {
      const a = upperStart + i * upperCols + k;
      const b = a + 1;
      const d = upperStart + (i + 1) * upperCols + k;
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  const upperIdxCount = indices.length - upperIdxStart;

  // Lower Shell Triangles (group 1 -> light belly)
  const lowerIdxStart = indices.length;
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < lowerCols - 1; k++) {
      const a = lowerStart + i * lowerCols + k;
      const b = a + 1;
      const d = lowerStart + (i + 1) * lowerCols + k;
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  const lowerIdxCount = indices.length - lowerIdxStart;

  // Optional Front & Back Caps (separate vertices so cap faces stay flat/crisp -> group 2 dark RAM/bulkhead)
  const capIdxStart = indices.length;
  if (capFront && stations.length > 0) {
    const s = stations[0];
    const keel = s.keelY ?? s.bellyY - 0.025;
    const ring: Vec3Tuple[] = [
      [0, s.topY, s.z],
      [-s.deckHalfW, s.topY - 0.015, s.z],
      [-s.shoulderHalfW, s.shoulderY, s.z],
      [-s.chineHalfW, s.chineY, s.z],
      [-s.bellyHalfW, s.bellyY, s.z],
      [0, keel, s.z],
      [s.bellyHalfW, s.bellyY, s.z],
      [s.chineHalfW, s.chineY, s.z],
      [s.shoulderHalfW, s.shoulderY, s.z],
      [s.deckHalfW, s.topY - 0.015, s.z],
    ];
    let cy = 0;
    for (const p of ring) cy += p[1];
    const centerIdx = addVertex(0, cy / ring.length, s.z);
    const ringIdx = ring.map((p) => addVertex(p[0], p[1], p[2]));
    for (let k = 0; k < ringIdx.length; k++) {
      const kn = (k + 1) % ringIdx.length;
      indices.push(centerIdx, ringIdx[k], ringIdx[kn]);
    }
  }

  if (capBack && stations.length > 0) {
    const s = stations[stations.length - 1];
    const keel = s.keelY ?? s.bellyY - 0.025;
    const ring: Vec3Tuple[] = [
      [0, s.topY, s.z],
      [-s.deckHalfW, s.topY - 0.015, s.z],
      [-s.shoulderHalfW, s.shoulderY, s.z],
      [-s.chineHalfW, s.chineY, s.z],
      [-s.bellyHalfW, s.bellyY, s.z],
      [0, keel, s.z],
      [s.bellyHalfW, s.bellyY, s.z],
      [s.chineHalfW, s.chineY, s.z],
      [s.shoulderHalfW, s.shoulderY, s.z],
      [s.deckHalfW, s.topY - 0.015, s.z],
    ];
    let cy = 0;
    for (const p of ring) cy += p[1];
    const centerIdx = addVertex(0, cy / ring.length, s.z);
    const ringIdx = ring.map((p) => addVertex(p[0], p[1], p[2]));
    for (let k = 0; k < ringIdx.length; k++) {
      const kn = (k + 1) % ringIdx.length;
      indices.push(centerIdx, ringIdx[kn], ringIdx[k]);
    }
  }
  const capIdxCount = indices.length - capIdxStart;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.addGroup(upperIdxStart, upperIdxCount, 0);
  geo.addGroup(lowerIdxStart, lowerIdxCount, 1);
  if (capIdxCount > 0) {
    geo.addGroup(capIdxStart, capIdxCount, 2);
  }
  geo.computeVertexNormals();
  return applyTopDownLiveryUVs(geo);
}

/**
 * Builds a smooth-shaded closed tubular loft from front (+Z) to aft (-Z).
 * Each ring must list M points counter-clockwise when viewed from +Z toward -Z.
 * Supports optional split into upper (group 0) and lower light-belly (group 1) halves.
 */
function buildSmoothTubeGeometry(
  rings: Vec3Tuple[][],
  options?: {
    capFront?: boolean;
    capBack?: boolean;
    countershaded?: boolean;
  }
): THREE.BufferGeometry {
  const capFront = options?.capFront ?? true;
  const capBack = options?.capBack ?? true;
  const countershaded = options?.countershaded ?? false;

  const m = rings[0].length;
  const cols = m + 1; // duplicate seam vertex so seam normal can be welded smoothly
  const positions: number[] = [];
  const indices: number[] = [];

  const addVertex = (p: Vec3Tuple): number => {
    const idx = positions.length / 3;
    positions.push(p[0], p[1], p[2]);
    return idx;
  };

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    for (let j = 0; j < m; j++) {
      addVertex(ring[j]);
    }
    addVertex(ring[0]);
  }

  // Group triangles into upper (group 0) and lower (group 1) if countershaded
  const upperTris: number[] = [];
  const lowerTris: number[] = [];

  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const d = (i + 1) * cols + j;
      const c = d + 1;

      const avgY =
        (rings[i][j][1] +
          rings[i][(j + 1) % m][1] +
          rings[i + 1][j][1] +
          rings[i + 1][(j + 1) % m][1]) *
        0.25;

      // Also compute ring center Y to compare top vs bottom half of nacelle
      let ringCy = 0;
      for (let k = 0; k < m; k++) ringCy += rings[i][k][1];
      ringCy /= m;

      const target = countershaded && avgY < ringCy - 0.01 ? lowerTris : upperTris;
      target.push(a, d, c, a, c, b);
    }
  }

  const upperStart = indices.length;
  indices.push(...upperTris);
  const upperCount = indices.length - upperStart;

  const lowerStart = indices.length;
  indices.push(...lowerTris);
  const lowerCount = indices.length - lowerStart;

  // Flat end caps
  const capStart = indices.length;
  if (capFront && rings.length > 0) {
    const first = rings[0];
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of first) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    const cIdx = addVertex([cx / m, cy / m, cz / m]);
    const rIdx = first.map((p) => addVertex(p));
    for (let j = 0; j < m; j++) {
      const jn = (j + 1) % m;
      indices.push(cIdx, rIdx[j], rIdx[jn]);
    }
  }
  if (capBack && rings.length > 0) {
    const last = rings[rings.length - 1];
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of last) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    const cIdx = addVertex([cx / m, cy / m, cz / m]);
    const rIdx = last.map((p) => addVertex(p));
    for (let j = 0; j < m; j++) {
      const jn = (j + 1) % m;
      indices.push(cIdx, rIdx[jn], rIdx[j]);
    }
  }
  const capCount = indices.length - capStart;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.addGroup(upperStart, upperCount, 0);
  if (lowerCount > 0) {
    geo.addGroup(lowerStart, lowerCount, 1);
  }
  if (capCount > 0) {
    geo.addGroup(capStart, capCount, countershaded ? 2 : 0);
  }
  geo.computeVertexNormals();

  // Weld circumferential seam normals smoothly across col 0 and col m
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < rings.length; i++) {
    const idx0 = i * cols;
    const idxM = idx0 + m;
    const nx = normAttr.getX(idx0) + normAttr.getX(idxM);
    const ny = normAttr.getY(idx0) + normAttr.getY(idxM);
    const nz = normAttr.getZ(idx0) + normAttr.getZ(idxM);
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(idx0, nx / len, ny / len, nz / len);
    normAttr.setXYZ(idxM, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;
  return applyTopDownLiveryUVs(geo);
}

/**
 * Builds a smooth-shaded, countershaded curved airfoil (wing, canard, LEVCON, or taileron).
 * Upper skin (group 0) uses smooth vertex normals over a 5-point biconvex camber curve;
 * Lower skin (group 1) uses smooth vertex normals for the light-colored belly underside.
 */
function buildSmoothAirfoilGeometry(
  cfg: SmoothAirfoilConfig,
  mirrorLeft: boolean = false,
  countershaded: boolean = true
): THREE.BufferGeometry {
  const camber = cfg.camber ?? 0.04;
  const tStops = [0.0, 0.22, 0.50, 0.78, 1.0];
  const upperProf = [0.0, 0.58 + camber, 0.62 + camber, 0.38, 0.0];
  const lowerProf = [0.0, -0.40 + camber * 0.2, -0.42 + camber * 0.2, -0.24, 0.0];

  const lerpPt = (a: Vec3Tuple, b: Vec3Tuple, t: number): Vec3Tuple => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];

  const maybeMirror = (p: Vec3Tuple): Vec3Tuple => (mirrorLeft ? mirrorPtX(p) : p);

  // 3 spanwise stations (root 0, mid 0.5, tip 1.0) so twist/taper shade smoothly
  const spanT = [0.0, 0.5, 1.0];
  const positions: number[] = [];
  const indices: number[] = [];

  const addVertex = (p: Vec3Tuple): number => {
    const idx = positions.length / 3;
    positions.push(p[0], p[1], p[2]);
    return idx;
  };

  // Build Upper Skin Grid (spanStations x chordStations)
  const upperGrid: number[][] = [];
  for (const s of spanT) {
    const le = lerpPt(cfg.leRoot, cfg.leTip, s);
    const te = lerpPt(cfg.teRoot, cfg.teTip, s);
    const thick = cfg.rootThick + (cfg.tipThick - cfg.rootThick) * s;
    const row: number[] = [];
    for (let c = 0; c < tStops.length; c++) {
      const p = lerpPt(le, te, tStops[c]);
      p[1] += thick * upperProf[c];
      row.push(addVertex(maybeMirror(p)));
    }
    upperGrid.push(row);
  }

  // Build Lower Skin Grid (separate vertices for sharp leading/trailing edge & clean countershading)
  const lowerGrid: number[][] = [];
  for (const s of spanT) {
    const le = lerpPt(cfg.leRoot, cfg.leTip, s);
    const te = lerpPt(cfg.teRoot, cfg.teTip, s);
    const thick = cfg.rootThick + (cfg.tipThick - cfg.rootThick) * s;
    const row: number[] = [];
    for (let c = 0; c < tStops.length; c++) {
      const p = lerpPt(le, te, tStops[c]);
      p[1] += thick * lowerProf[c];
      row.push(addVertex(maybeMirror(p)));
    }
    lowerGrid.push(row);
  }

  const pushOrientedTri = (a: number, b: number, c: number) => {
    if (mirrorLeft) {
      indices.push(a, c, b);
    } else {
      indices.push(a, b, c);
    }
  };

  // Upper skin quads (group 0)
  const upperStart = indices.length;
  for (let s = 0; s < spanT.length - 1; s++) {
    for (let c = 0; c < tStops.length - 1; c++) {
      const a = upperGrid[s][c];
      const b = upperGrid[s + 1][c];
      const cIdx = upperGrid[s + 1][c + 1];
      const d = upperGrid[s][c + 1];
      pushOrientedTri(a, b, cIdx);
      pushOrientedTri(a, cIdx, d);
    }
  }
  const upperCount = indices.length - upperStart;

  // Lower skin quads (group 1 if countershaded else 0)
  const lowerStart = indices.length;
  for (let s = 0; s < spanT.length - 1; s++) {
    for (let c = 0; c < tStops.length - 1; c++) {
      const a = lowerGrid[s][c];
      const b = lowerGrid[s + 1][c];
      const cIdx = lowerGrid[s + 1][c + 1];
      const d = lowerGrid[s][c + 1];
      pushOrientedTri(a, cIdx, b);
      pushOrientedTri(a, d, cIdx);
    }
  }
  const lowerCount = indices.length - lowerStart;

  // Root & Tip caps (separate vertices so edge caps don't pull skin normals sideways)
  const capStart = indices.length;
  const emitSideCap = (sIdx: number, flip: boolean) => {
    const le = lerpPt(cfg.leRoot, cfg.leTip, spanT[sIdx]);
    const te = lerpPt(cfg.teRoot, cfg.teTip, spanT[sIdx]);
    const thick = cfg.rootThick + (cfg.tipThick - cfg.rootThick) * spanT[sIdx];
    const leIdx = addVertex(maybeMirror(le));
    const teIdx = addVertex(maybeMirror(te));
    const upInner: number[] = [];
    const loInner: number[] = [];
    for (let c = 1; c < tStops.length - 1; c++) {
      const pu = lerpPt(le, te, tStops[c]);
      pu[1] += thick * upperProf[c];
      upInner.push(addVertex(maybeMirror(pu)));
      const pl = lerpPt(le, te, tStops[c]);
      pl[1] += thick * lowerProf[c];
      loInner.push(addVertex(maybeMirror(pl)));
    }
    const emit = (a: number, b: number, c: number) => {
      if (flip) pushOrientedTri(a, c, b);
      else pushOrientedTri(a, b, c);
    };
    emit(leIdx, loInner[0], upInner[0]);
    for (let k = 0; k < upInner.length - 1; k++) {
      emit(upInner[k], loInner[k], loInner[k + 1]);
      emit(upInner[k], loInner[k + 1], upInner[k + 1]);
    }
    const last = upInner.length - 1;
    emit(upInner[last], loInner[last], teIdx);
  };
  emitSideCap(0, true); // Root cap (-X)
  emitSideCap(spanT.length - 1, false); // Tip cap (+X)
  const capCount = indices.length - capStart;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.addGroup(upperStart, upperCount, 0);
  geo.addGroup(lowerStart, lowerCount, countershaded ? 1 : 0);
  geo.addGroup(capStart, capCount, 0);
  geo.computeVertexNormals();
  return applyTopDownLiveryUVs(geo);
}

/**
 * Builds a smooth-shaded vertical or canted stabilizer fin.
 */
function buildSmoothFinGeometry(
  cfg: SmoothFinConfig,
  mirrorLeft: boolean = false
): THREE.BufferGeometry {
  const tStops = [0.0, 0.28, 0.58, 0.82, 1.0];
  const prof = [0.0, 0.48, 0.50, 0.30, 0.0];
  const maybeMirror = (p: Vec3Tuple): Vec3Tuple => (mirrorLeft ? mirrorPtX(p) : p);
  const isUpperTail = cfg.tipY > cfg.baseY;
  const isCenterline = Math.abs(cfg.baseX) < 0.02;

  const spanT = [0.0, 0.5, 1.0];
  const positions: number[] = [];
  const roles: number[] = [];
  const indices: number[] = [];

  const addVertex = (p: Vec3Tuple, sideRole: number): number => {
    const idx = positions.length / 3;
    positions.push(p[0], p[1], p[2]);
    roles.push(sideRole);
    return idx;
  };

  // Outer-face side tags (+1 right outer, -1 left outer, 0 inner face / caps / ventral fins)
  const outFaceRole = !isUpperTail ? 0 : isCenterline ? 1 : mirrorLeft ? -1 : 1;
  const inFaceRole = !isUpperTail ? 0 : isCenterline ? -1 : 0;

  const outerGrid: number[][] = [];
  const innerGrid: number[][] = [];

  for (const s of spanT) {
    const cx = cfg.baseX + (cfg.tipX - cfg.baseX) * s;
    const cy = cfg.baseY + (cfg.tipY - cfg.baseY) * s;
    const zF = cfg.baseZFront + (cfg.tipZFront - cfg.baseZFront) * s;
    const zB = cfg.baseZBack + (cfg.tipZBack - cfg.baseZBack) * s;
    const thick = cfg.rootThick + (cfg.tipThick - cfg.rootThick) * s;
    const outRow: number[] = [];
    const inRow: number[] = [];
    for (let c = 0; c < tStops.length; c++) {
      const z = zF + (zB - zF) * tStops[c];
      const dx = thick * prof[c];
      outRow.push(addVertex(maybeMirror([cx + dx, cy, z]), outFaceRole));
      inRow.push(addVertex(maybeMirror([cx - dx, cy, z]), inFaceRole));
    }
    outerGrid.push(outRow);
    innerGrid.push(inRow);
  }

  const pushOrientedTri = (a: number, b: number, c: number) => {
    if (mirrorLeft) {
      indices.push(a, c, b);
    } else {
      indices.push(a, b, c);
    }
  };

  for (let s = 0; s < spanT.length - 1; s++) {
    for (let c = 0; c < tStops.length - 1; c++) {
      // Outer (+X) face
      pushOrientedTri(outerGrid[s][c], outerGrid[s][c + 1], outerGrid[s + 1][c + 1]);
      pushOrientedTri(outerGrid[s][c], outerGrid[s + 1][c + 1], outerGrid[s + 1][c]);
      // Inner (-X) face
      pushOrientedTri(innerGrid[s][c], innerGrid[s + 1][c + 1], innerGrid[s][c + 1]);
      pushOrientedTri(innerGrid[s][c], innerGrid[s + 1][c], innerGrid[s + 1][c + 1]);
    }
  }

  // Tip & Base caps (role 0 so decals do not smear across fin tip edges)
  const emitCap = (sIdx: number, top: boolean) => {
    const s = spanT[sIdx];
    const cx = cfg.baseX + (cfg.tipX - cfg.baseX) * s;
    const cy = cfg.baseY + (cfg.tipY - cfg.baseY) * s;
    const zF = cfg.baseZFront + (cfg.tipZFront - cfg.baseZFront) * s;
    const zB = cfg.baseZBack + (cfg.tipZBack - cfg.baseZBack) * s;
    const thick = cfg.rootThick + (cfg.tipThick - cfg.rootThick) * s;
    const leIdx = addVertex(maybeMirror([cx, cy, zF]), 0);
    const teIdx = addVertex(maybeMirror([cx, cy, zB]), 0);
    const outInner: number[] = [];
    const inInner: number[] = [];
    for (let c = 1; c < tStops.length - 1; c++) {
      const z = zF + (zB - zF) * tStops[c];
      const dx = thick * prof[c];
      outInner.push(addVertex(maybeMirror([cx + dx, cy, z]), 0));
      inInner.push(addVertex(maybeMirror([cx - dx, cy, z]), 0));
    }
    const emit = (a: number, b: number, c: number) => {
      if (top) pushOrientedTri(a, b, c);
      else pushOrientedTri(a, c, b);
    };
    emit(leIdx, outInner[0], inInner[0]);
    for (let k = 0; k < outInner.length - 1; k++) {
      emit(outInner[k], outInner[k + 1], inInner[k + 1]);
      emit(outInner[k], inInner[k + 1], inInner[k]);
    }
    const last = outInner.length - 1;
    emit(outInner[last], teIdx, inInner[last]);
  };
  emitCap(0, false);
  emitCap(spanT.length - 1, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return applyUnfoldedTailLiveryUVs(geo, {
    baseX: cfg.baseX,
    baseY: cfg.baseY,
    baseZFront: cfg.baseZFront,
    baseZBack: cfg.baseZBack,
    tipX: cfg.tipX,
    tipY: cfg.tipY,
    tipZFront: cfg.tipZFront,
    tipZBack: cfg.tipZBack,
    mirrorLeft,
    isUpperTail,
    vertexSideRoles: new Float32Array(roles),
  });
}

/**
 * Builds a bubble stealth canopy with inverted triangle winding and inward-pointing normals.
 * With `THREE.FrontSide`, the outer near wall is culled automatically from any camera angle,
 * exposing the concave smoked-gray cockpit interior and the SDF pilot sitting inside.
 */
function buildSmoothCanopyGeometry(
  zFront: number,
  zPeak: number,
  zBack: number,
  baseY: number,
  peakY: number,
  halfWidth: number
): THREE.BufferGeometry {
  const rings: Vec3Tuple[][] = [];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const z = zFront + (zBack - zFront) * u;
    const peakU = (zPeak - zFront) / (zBack - zFront);
    const arch =
      u <= peakU
        ? Math.sin((u / Math.max(0.05, peakU)) * (Math.PI * 0.5))
        : Math.cos(((u - peakU) / Math.max(0.05, 1 - peakU)) * (Math.PI * 0.5));
    const h = Math.max(0.025, (peakY - baseY) * Math.pow(Math.max(0, arch), 0.78));
    const w = Math.max(0.04, halfWidth * Math.pow(Math.sin(u * Math.PI), 0.58));

    const pts: Vec3Tuple[] = [];
    const segs = 10;
    for (let j = 0; j < segs; j++) {
      // Trace semi-ellipse from right sill (+w, baseY) over top (0, baseY+h) to left sill (-w, baseY), then flat base
      const a = (j / (segs - 1)) * Math.PI;
      const x = Math.cos(a) * w;
      const y = baseY + Math.sin(a) * h;
      pts.push([x, y, z]);
    }
    rings.push(pts);
  }

  const geo = buildSmoothTubeGeometry(rings, { capFront: true, capBack: true });

  // Invert triangle winding so FrontSide culls the outer shell and draws the concave interior
  const idx = geo.getIndex();
  if (idx) {
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      const c = idx.getX(i + 2);
      idx.setX(i + 1, c);
      idx.setX(i + 2, b);
    }
    idx.needsUpdate = true;
  }

  // Flip vertex normals inward to light the concave cockpit shell accurately
  const norm = geo.getAttribute('normal');
  if (norm) {
    for (let i = 0; i < norm.count; i++) {
      norm.setXYZ(i, -norm.getX(i), -norm.getY(i), -norm.getZ(i));
    }
    norm.needsUpdate = true;
  }

  return geo;
}

/**
 * Samples the upper fuselage deck height at lateral offset |xAbs| and longitudinal station z
 * from a front-to-back FuselageStation list so cockpit tub flooring fits seamlessly over it.
 */
function sampleFuselageDeckY(
  stations: FuselageStation[],
  xAbs: number,
  z: number
): number {
  if (stations.length === 0) return 0.30;
  let a = stations[0];
  let b = stations[stations.length - 1];
  let t = 0;

  if (z >= a.z) {
    b = a;
  } else if (z <= b.z) {
    a = b;
  } else {
    for (let i = 0; i < stations.length - 1; i++) {
      const s0 = stations[i];
      const s1 = stations[i + 1];
      if (z <= s0.z && z >= s1.z) {
        a = s0;
        b = s1;
        t = (s0.z - z) / Math.max(1e-5, s0.z - s1.z);
        break;
      }
    }
  }

  const lerp = (u: number, v: number) => u + (v - u) * t;
  const deckW = lerp(a.deckHalfW, b.deckHalfW);
  const topY = lerp(a.topY, b.topY);
  const shoulderW = lerp(a.shoulderHalfW, b.shoulderHalfW);
  const shoulderY = lerp(a.shoulderY, b.shoulderY);
  const chineW = lerp(a.chineHalfW, b.chineHalfW);
  const chineY = lerp(a.chineY, b.chineY);

  const ax = Math.abs(xAbs);
  if (ax <= deckW) {
    const f = ax / Math.max(1e-4, deckW);
    return topY - 0.015 * f;
  }
  if (ax <= shoulderW) {
    const f = (ax - deckW) / Math.max(1e-4, shoulderW - deckW);
    return (topY - 0.015) + (shoulderY - (topY - 0.015)) * f;
  }
  const f = Math.min(1, (ax - shoulderW) / Math.max(1e-4, chineW - shoulderW));
  return shoulderY + (chineY - shoulderY) * f;
}

/**
 * Builds the dark-gray trapezoidal & oval-conforming cockpit interior tub floor
 * filling the canopy-fuselage intersection behind the seat, ahead of the dashboard,
 * and out along the side sills so zero fuselage camo shows inside the canopy.
 */
function buildCockpitTubGeometry(
  zFront: number,
  zPeak: number,
  zBack: number,
  baseY: number,
  peakY: number,
  halfWidth: number,
  stations: FuselageStation[]
): THREE.BufferGeometry {
  const steps = 10;
  const cols = 7; // -edge, -side, -well, 0, +well, +side, +edge
  const positions: number[] = [];
  const indices: number[] = [];
  const peakU = (zPeak - zFront) / (zBack - zFront);

  for (let i = 0; i <= steps; i++) {
    const u = 0.04 + (i / steps) * 0.92;
    const z = zFront + (zBack - zFront) * u;
    const arch =
      u <= peakU
        ? Math.sin((u / Math.max(0.05, peakU)) * (Math.PI * 0.5))
        : Math.cos(((u - peakU) / Math.max(0.05, 1 - peakU)) * (Math.PI * 0.5));
    const h = Math.max(0.025, (peakY - baseY) * Math.pow(Math.max(0, arch), 0.78));
    const w = Math.max(0.04, halfWidth * Math.pow(Math.sin(u * Math.PI), 0.58)) * 0.96;

    const canopyCeiling = (x: number) =>
      baseY + h * Math.sqrt(Math.max(0, 1 - Math.min(0.99, (x / w) ** 2)));

    // Trapezoidal front/rear structural extensions rising behind seat and ahead of HUD
    const frontDeckRaise = u < 0.28 ? ((0.28 - u) / 0.24) * 0.022 : 0;
    const rearDeckRaise = u > 0.72 ? ((u - 0.72) / 0.24) * 0.026 : 0;
    const centerFuse = sampleFuselageDeckY(stations, 0, z);
    const centerFloorY = Math.min(
      canopyCeiling(0) - 0.010,
      Math.max(baseY + 0.042, centerFuse + 0.008) + frontDeckRaise + rearDeckRaise
    );

    const xWell = w * 0.42;
    const xSide = w * 0.70;
    const xEdge = w;

    const wellY = Math.min(
      canopyCeiling(xWell) - 0.009,
      Math.max(centerFloorY, sampleFuselageDeckY(stations, xWell, z) + 0.007)
    );
    const sideY = Math.min(
      canopyCeiling(xSide) - 0.007,
      Math.max(wellY + 0.012, sampleFuselageDeckY(stations, xSide, z) + 0.007)
    );
    const edgeY = Math.min(
      canopyCeiling(xEdge * 0.96) - 0.002,
      Math.max(baseY + 0.004, sampleFuselageDeckY(stations, xEdge, z) + 0.004)
    );

    const xs = [-xEdge, -xSide, -xWell, 0, xWell, xSide, xEdge];
    const ys = [edgeY, sideY, wellY, centerFloorY, wellY, sideY, edgeY];
    for (let j = 0; j < cols; j++) {
      positions.push(xs[j], ys[j], z);
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const d = (i + 1) * cols + j;
      const c = d + 1;
      // Oriented upward (+Y)
      indices.push(a, c, d, a, b, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth stealth nose radome tapering to a sharp tip at zTip.
 */
function buildSmoothRadomeGeometry(
  zTip: number,
  zMid: number,
  zBase: number,
  base: Omit<FuselageStation, 'z'>
): THREE.BufferGeometry {
  return buildCountershadedFuselageGeometry(
    [
      {
        z: zTip,
        deckHalfW: 0.008,
        topY: 0.015,
        shoulderHalfW: 0.015,
        shoulderY: 0.006,
        chineHalfW: 0.022,
        chineY: 0.0,
        bellyHalfW: 0.012,
        bellyY: -0.014,
        keelY: -0.018,
      },
      {
        z: zMid,
        deckHalfW: base.deckHalfW * 0.45,
        topY: base.topY * 0.52,
        shoulderHalfW: base.shoulderHalfW * 0.54,
        shoulderY: base.shoulderY * 0.48,
        chineHalfW: base.chineHalfW * 0.58,
        chineY: base.chineY * 0.5,
        bellyHalfW: base.bellyHalfW * 0.55,
        bellyY: base.bellyY * 0.52,
        keelY: (base.keelY ?? base.bellyY - 0.02) * 0.52,
      },
      {
        z: zBase,
        ...base,
      },
    ],
    true,
    false
  );
}

/**
 * Builds a smooth circular or serrated exhaust nozzle along Z.
 */
function buildSmoothNozzleGeometry(
  radiusFront: number,
  radiusExit: number,
  length: number,
  segments: number = 16,
  serrated: boolean = false
): THREE.BufferGeometry {
  const zFront = length * 0.45;
  const zMid = 0;
  const zExit = -length * 0.55;

  const frontRing: Vec3Tuple[] = [];
  const midRing: Vec3Tuple[] = [];
  const exitRing: Vec3Tuple[] = [];

  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const tooth = serrated ? (i % 2 === 0 ? 0.045 : -0.04) : 0;
    const rMid = radiusFront * 0.5 + radiusExit * 0.52;
    frontRing.push([ca * radiusFront, sa * radiusFront, zFront]);
    midRing.push([ca * rMid, sa * rMid, zMid]);
    exitRing.push([ca * radiusExit, sa * radiusExit, zExit + tooth]);
  }

  return buildSmoothTubeGeometry([frontRing, midRing, exitRing], {
    capFront: false,
    capBack: false,
  });
}

/**
 * Builds a flat 2D rectangular thrust-vectoring stealth nozzle (F-22 Raptor style).
 */
function buildRectangular2DNozzleGeometry(
  halfW: number,
  halfHFront: number,
  halfHExit: number,
  length: number
): THREE.BufferGeometry {
  const zF = length * 0.45;
  const zE = -length * 0.55;
  const hw = halfW;
  const hwe = halfW * 0.94;
  const ring = (x: number, y: number, z: number): Vec3Tuple[] => [
    [x, y * 0.6, z],
    [x * 0.72, y, z],
    [-x * 0.72, y, z],
    [-x, y * 0.6, z],
    [-x, -y * 0.6, z],
    [-x * 0.72, -y, z],
    [x * 0.72, -y, z],
    [x, -y * 0.6, z],
  ];
  return buildSmoothTubeGeometry([ring(hw, halfHFront, zF), ring(hwe, halfHExit, zE)], {
    capFront: false,
    capBack: false,
  });
}

/**
 * Mirror-clones an exhaust nozzle geometry forward across its front ring (`zFront = length * 0.45`),
 * extends it forward (4.0x nozzle length) while tapering XY radially by 40% toward the forward tip,
 * recomputes & welds seam normals, and maps top-down livery UVs so the painted collar blends
 * seamlessly into the airframe/nacelles.
 */
function buildMirroredNozzleCollarGeometry(
  sourceGeo: THREE.BufferGeometry,
  length: number,
  worldX: number,
  worldY: number,
  worldZ: number
): THREE.BufferGeometry {
  const geo = sourceGeo.clone();
  const zFront = length * 0.45;
  const forwardScale = 4.0;
  const tipShrink = 0.40; // 40% radial shrink at the forward embedded end

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const u = Math.min(1.0, Math.max(0.0, (zFront - z) / Math.max(1e-4, length)));
    const xyScale = 1.0 - tipShrink * u;
    posAttr.setXYZ(i, x * xyScale, y * xyScale, zFront + (zFront - z) * forwardScale);
  }
  posAttr.needsUpdate = true;

  const idxAttr = geo.getIndex();
  if (idxAttr) {
    for (let i = 0; i < idxAttr.count; i += 3) {
      const b = idxAttr.getX(i + 1);
      const c = idxAttr.getX(i + 2);
      idxAttr.setX(i + 1, c);
      idxAttr.setX(i + 2, b);
    }
    idxAttr.needsUpdate = true;
  }

  geo.clearGroups();
  const triCount = idxAttr ? idxAttr.count : posAttr.count;
  geo.addGroup(0, triCount, 0);

  // Recompute normals for the 4x stretch + 40% taper, then weld circumferential seam vertices
  geo.computeVertexNormals();
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const seamBuckets = new Map<string, number[]>();
  for (let i = 0; i < posAttr.count; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1e4)},${Math.round(posAttr.getY(i) * 1e4)},${Math.round(posAttr.getZ(i) * 1e4)}`;
    let list = seamBuckets.get(key);
    if (!list) {
      list = [];
      seamBuckets.set(key, list);
    }
    list.push(i);
  }
  for (const list of seamBuckets.values()) {
    if (list.length <= 1) continue;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (const idx of list) {
      nx += normAttr.getX(idx);
      ny += normAttr.getY(idx);
      nz += normAttr.getZ(idx);
    }
    const nLen = Math.hypot(nx, ny, nz) || 1;
    for (const idx of list) {
      normAttr.setXYZ(idx, nx / nLen, ny / nLen, nz / nLen);
    }
  }
  normAttr.needsUpdate = true;

  return applyTopDownLiveryUVs(geo, worldX, worldY, worldZ);
}

export class FighterJetMesh extends THREE.Group {
  public team: Team;
  public baseColor: number;
  public accentColor: number;

  // Internal visual parts for animation
  private afterburnerPlume1!: AfterburnerPlumeHandle;
  private afterburnerPlume2!: AfterburnerPlumeHandle;
  private afterburnerGlow: THREE.PointLight;
  private portNavLight!: THREE.Mesh;
  private starNavLight!: THREE.Mesh;
  private wreckFire: WreckFireHandle;
  private wreckLight: THREE.PointLight;
  private canopyMesh!: THREE.Mesh;
  private cockpitTubMesh!: THREE.Mesh;
  private pilotHandle!: SdfPilotHandle;
  private innerVisualGroup: THREE.Group;
  private proceduralGroup: THREE.Group;
  private cockpitEyeOffset = new THREE.Vector3(0, 0.38, 0.94);

  // Cached atmosphere lighting for SDF cockpit shader across rebuilds/respawns
  private cachedSunDir = new THREE.Vector3(0.6, 0.45, 0.65).normalize();
  private cachedSunColor = new THREE.Color(0xffb478);
  private cachedFogColor = new THREE.Color(0xd97d54);
  private cachedFogDensity = 0.00024;

  // Optional YSFlight .dnm model state
  private dnmInstance: DnmModelInstance | null = null;
  private dnmUrl: string | null = null;
  private proceduralProfile: ProceduralProfileId;
  private liverySchemeOverride: LiverySchemeId | null = null;
  private noseArtOverride: NoseArtId | null = null;
  private decalSetOverride: string | null = null;
  private tailInvertLeft = true;
  private decalPlacement: DecalPlacementConfig = createDefaultDecalPlacement();
  private activeLiveryMat: THREE.MeshStandardMaterial | null = null;
  private unsubscribeDecalSets: (() => void) | null = null;
  private loadRequestId = 0;
  private isDisposed = false;
  private cockpitHidden = false;
  private canopyShellHidden = false;
  private sdfPilotHidden = false;
  private plumesHidden = false;
  private wireframeEnabled = false;
  private cockpitTuning: CockpitElementTuning = createDefaultCockpitTuning();

  // Scratch vectors for airstream flame alignment
  private readonly tmpTrailDir = new THREE.Vector3(0, 0, -1);
  private readonly tmpInvWorldQuat = new THREE.Quaternion();

  constructor(
    team: Team,
    sharedCloudNoise3D?: THREE.Data3DTexture,
    initialProfile?: ProceduralProfileId,
    initialLiveryScheme?: LiverySchemeId,
    initialNoseArt?: NoseArtId,
    initialDecalSet?: string | null,
    initialTailInvertLeft: boolean = true,
    initialDecalPlacement?: DecalPlacementConfig
  ) {
    super();
    this.team = team;

    this.baseColor = team === 'orange' ? 0xc25418 : 0x5b2886;
    this.accentColor = team === 'orange' ? 0xfb923c : 0xc084fc;
    this.proceduralProfile = initialProfile ?? (team === 'orange' ? 'j20' : 'su57');
    this.liverySchemeOverride = initialLiveryScheme ?? null;
    this.noseArtOverride = initialNoseArt ?? null;
    this.decalSetOverride = initialDecalSet ?? null;
    this.tailInvertLeft = initialTailInvertLeft;
    if (initialDecalPlacement) {
      this.decalPlacement = cloneDecalPlacementConfig(initialDecalPlacement);
    }

    this.innerVisualGroup = new THREE.Group();
    this.add(this.innerVisualGroup);

    this.proceduralGroup = new THREE.Group();
    this.proceduralGroup.scale.set(0.62, 0.62, 0.62);
    this.innerVisualGroup.add(this.proceduralGroup);

    this.afterburnerGlow = new THREE.PointLight(0x00ccff, 2.5, 8);
    this.afterburnerGlow.position.set(0, 0, -2.3);
    this.innerVisualGroup.add(this.afterburnerGlow);

    this.wreckFire = createWreckFireVolume(sharedCloudNoise3D);
    this.innerVisualGroup.add(this.wreckFire.mesh);

    this.wreckLight = new THREE.PointLight(0xff7722, 0, 32);
    this.innerVisualGroup.add(this.wreckLight);

    this.unsubscribeDecalSets = subscribeDecalSets(() => {
      if (!this.isDisposed && this.activeLiveryMat) {
        syncAirframeDecalMaterial(this.activeLiveryMat);
      }
    });

    this.rebuildProceduralAirframe(this.proceduralProfile);
  }

  private disposeProceduralAirframe() {
    this.activeLiveryMat = null;
    if (this.afterburnerPlume1) this.afterburnerPlume1.dispose();
    if (this.afterburnerPlume2) this.afterburnerPlume2.dispose();
    if (this.pilotHandle) this.pilotHandle.dispose();

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    this.proceduralGroup.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !obj.userData.isAfterburnerPlume &&
        !obj.userData.isVolumetricFire &&
        !obj.userData.isSdfCockpit
      ) {
        if (!disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });

    while (this.proceduralGroup.children.length > 0) {
      this.proceduralGroup.remove(this.proceduralGroup.children[0]);
    }
  }

  private rebuildProceduralAirframe(profile: ProceduralProfileId) {
    this.disposeProceduralAirframe();

    const isOrange = this.team === 'orange';
    const scheme = this.liverySchemeOverride ?? getDefaultSchemeForProfile(profile);
    const noseArt = this.noseArtOverride ?? getDefaultNoseArtForProfile(profile);

    // Unified SVG-livery airframe material with unfolded-tail UVs, multi-slot decal sets,
    // and programmatic local normal.y < 0 countershaded belly lightening
    const liveryMat = createLiveryAirframeMaterial(this.team, scheme, noseArt, {
      decalSetId: this.decalSetOverride,
      tailInvertLeft: this.tailInvertLeft,
      decalPlacement: this.decalPlacement,
    });
    this.activeLiveryMat = liveryMat;

    const ramEdgeMat = new THREE.MeshStandardMaterial({
      color: 0x171c22,
      roughness: 0.56,
      metalness: 0.30,
      flatShading: false,
    });

    const intakeDarkMat = new THREE.MeshStandardMaterial({
      color: 0x090c10,
      roughness: 0.9,
      metalness: 0.15,
    });

    // Inverted-normal smoked-gray canopy: outer wall culls so concave cockpit shell + SDF pilot show cleanly
    const canopyMat = new THREE.MeshStandardMaterial({
      color: isOrange ? 0x7b828d : 0x767c8a,
      emissive: 0x1d222b,
      emissiveIntensity: 0.20,
      roughness: 0.34,
      metalness: 0.30,
      side: THREE.FrontSide,
      flatShading: false,
    });

    // Dark-gray cockpit interior tub/floor matching the oval canopy intersection
    const cockpitTubMat = new THREE.MeshStandardMaterial({
      color: 0x1b2028,
      roughness: 0.78,
      metalness: 0.24,
      side: THREE.FrontSide,
      flatShading: false,
    });

    const nozzleMat = new THREE.MeshStandardMaterial({
      color: 0x22262c,
      roughness: 0.46,
      metalness: 0.84,
      flatShading: false,
    });

    const nozzleGlowCoreMat = new THREE.MeshBasicMaterial({
      color: 0x1e4268,
    });

    const bodyMats = [liveryMat, liveryMat, ramEdgeMat];
    const radomeMats = [liveryMat, liveryMat, ramEdgeMat];
    const navGeo = new THREE.SphereGeometry(0.055, 8, 8);

    const built = this.buildProfileGeometry(profile, {
      liveryMat,
      ramEdgeMat,
      intakeDarkMat,
      canopyMat,
      cockpitTubMat,
      nozzleMat,
      nozzleGlowCoreMat,
      bodyMats,
      radomeMats,
      navGeo,
    });

    this.canopyMesh = built.canopyMesh;
    this.cockpitTubMesh = built.cockpitTubMesh;
    this.pilotHandle = built.pilotHandle;
    this.starNavLight = built.starNavLight;
    this.portNavLight = built.portNavLight;
    this.afterburnerPlume1 = built.plume1;
    this.afterburnerPlume2 = built.plume2;
    this.cockpitEyeOffset.copy(built.cockpitEyeOffset);
    this.afterburnerGlow.position.set(0, 0, built.afterburnerGlowZ);

    this.pilotHandle.syncLighting(
      this.cachedSunDir,
      this.cachedSunColor,
      this.cachedFogColor,
      this.cachedFogDensity
    );
    this.pilotHandle.setElementTuning(this.cockpitTuning);

    this.canopyMesh.visible = !this.cockpitHidden && !this.canopyShellHidden;
    this.cockpitTubMesh.visible = !this.cockpitHidden;
    this.pilotHandle.mesh.visible = !this.cockpitHidden && !this.sdfPilotHidden;
    this.afterburnerPlume1.group.visible = !this.plumesHidden;
    this.afterburnerPlume2.group.visible = !this.plumesHidden;
    if (this.wireframeEnabled) {
      this.applyProceduralWireframe(true);
    }
  }

  private buildProfileGeometry(
    profile: ProceduralProfileId,
    mats: {
      liveryMat: THREE.Material;
      ramEdgeMat: THREE.Material;
      intakeDarkMat: THREE.Material;
      canopyMat: THREE.Material;
      cockpitTubMat: THREE.Material;
      nozzleMat: THREE.Material;
      nozzleGlowCoreMat: THREE.Material;
      bodyMats: THREE.Material[];
      radomeMats: THREE.Material[];
      navGeo: THREE.BufferGeometry;
    }
  ): ProceduralAirframeResult {
    const g = this.proceduralGroup;
    const addCountershadedAirfoil = (
      cfg: SmoothAirfoilConfig,
      mat: THREE.Material,
      mirror: boolean
    ) => {
      const geo = buildSmoothAirfoilGeometry(cfg, mirror, true);
      g.add(new THREE.Mesh(geo, [mat, mat]));
    };

    const addSymAirfoil = (
      cfg: SmoothAirfoilConfig,
      mat: THREE.Material = mats.liveryMat
    ) => {
      addCountershadedAirfoil(cfg, mat, false);
      addCountershadedAirfoil(cfg, mat, true);
    };

    const addSymFin = (
      cfg: SmoothFinConfig,
      mat: THREE.Material = mats.liveryMat
    ) => {
      g.add(new THREE.Mesh(buildSmoothFinGeometry(cfg, false), mat));
      g.add(new THREE.Mesh(buildSmoothFinGeometry(cfg, true), mat));
    };

    const addNozzlePair = (
      nozGeo: THREE.BufferGeometry,
      coreGeo: THREE.BufferGeometry,
      length: number,
      offsetX: number,
      offsetY: number,
      nozZ: number = -3.38,
      coreZ: number = -3.48
    ) => {
      for (const side of [1, -1] as const) {
        const x = side * offsetX;
        const collarGeo = buildMirroredNozzleCollarGeometry(nozGeo, length, x, offsetY, nozZ);
        const collar = new THREE.Mesh(collarGeo, mats.liveryMat);
        collar.position.set(x, offsetY, nozZ);
        g.add(collar);

        const noz = new THREE.Mesh(nozGeo, mats.nozzleMat);
        noz.position.set(x, offsetY, nozZ);
        g.add(noz);

        const core = new THREE.Mesh(coreGeo, mats.nozzleGlowCoreMat);
        core.position.set(x, offsetY, coreZ);
        g.add(core);
      }
    };

    const addNavLights = (x: number, y: number, z: number) => {
      const star = new THREE.Mesh(
        mats.navGeo,
        new THREE.MeshBasicMaterial({ color: 0x00ff44 })
      );
      star.position.set(x, y, z);
      g.add(star);

      const port = new THREE.Mesh(
        mats.navGeo,
        new THREE.MeshBasicMaterial({ color: 0xff1122 })
      );
      port.position.set(-x, y, z);
      g.add(port);
      return { star, port };
    };

    const addCanopyAndSdfPilot = (
      zFront: number,
      zPeak: number,
      zBack: number,
      baseY: number,
      peakY: number,
      halfWidth: number,
      stations: FuselageStation[]
    ) => {
      const canopyMesh = new THREE.Mesh(
        buildSmoothCanopyGeometry(zFront, zPeak, zBack, baseY, peakY, halfWidth),
        mats.canopyMat
      );
      g.add(canopyMesh);

      const cockpitTubMesh = new THREE.Mesh(
        buildCockpitTubGeometry(zFront, zPeak, zBack, baseY, peakY, halfWidth, stations),
        mats.cockpitTubMat
      );
      g.add(cockpitTubMesh);

      const cockpitFloorY = Math.max(
        baseY + 0.042,
        sampleFuselageDeckY(stations, 0, zPeak) + 0.006
      );
      const boxHeight = Math.max(0.24, (peakY - cockpitFloorY) * 0.97);
      const pilotHandle = createSdfPilotCockpit({
        team: this.team,
        boxWidth: halfWidth * 1.94,
        boxHeight,
        boxLength: (zFront - zBack) * 0.94,
        canopyZBack: zBack - zPeak,
        canopyZFront: zFront - zPeak,
        canopyHalfWidth: halfWidth,
      });
      pilotHandle.mesh.position.set(0, cockpitFloorY - 0.004, zPeak);
      g.add(pilotHandle.mesh);

      return { canopyMesh, cockpitTubMesh, pilotHandle };
    };

    const addUnderwingMissiles = (
      wingCfg: SmoothAirfoilConfig,
      sInner: number,
      sOuter: number
    ) => {
      const lerp3 = (a: Vec3Tuple, b: Vec3Tuple, t: number): Vec3Tuple => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ];

      const missileBodyMat = new THREE.MeshStandardMaterial({
        color: 0xe6ebf2,
        roughness: 0.32,
        metalness: 0.35,
      });
      const missileFinMat = new THREE.MeshStandardMaterial({
        color: 0xc2cad6,
        roughness: 0.42,
        metalness: 0.45,
      });
      const missileSeekerMat = new THREE.MeshStandardMaterial({
        color: 0x1c222b,
        roughness: 0.22,
        metalness: 0.68,
      });
      const missileBandMat = new THREE.MeshStandardMaterial({
        color: 0x8f6b36,
        roughness: 0.38,
        metalness: 0.55,
      });

      const stations = [
        // Inboard medium-range AAM (AIM-120 / R-77 class)
        { s: sInner, radius: 0.056, bodyLen: 1.32, coneLen: 0.26, finFwdSpan: 0.23, finAftSpan: 0.27, fwdOffset: 0.14 },
        // Outboard agile IR AAM (AIM-9X / R-73 class)
        { s: sOuter, radius: 0.048, bodyLen: 1.18, coneLen: 0.20, finFwdSpan: 0.20, finAftSpan: 0.24, fwdOffset: 0.16 },
      ];

      for (const st of stations) {
        const le = lerp3(wingCfg.leRoot, wingCfg.leTip, st.s);
        const te = lerp3(wingCfg.teRoot, wingCfg.teTip, st.s);
        const thick = wingCfg.rootThick + (wingCfg.tipThick - wingCfg.rootThick) * st.s;
        const anchor = lerp3(le, te, 0.42);
        const wingBottomY = anchor[1] - thick * 0.38;

        const pylonGeo = new THREE.BoxGeometry(0.042, 0.115, 0.72);
        const railGeo = new THREE.BoxGeometry(0.056, 0.028, 1.02);
        const bodyGeo = new THREE.CylinderGeometry(st.radius, st.radius, st.bodyLen, 10);
        bodyGeo.rotateX(Math.PI / 2);
        const coneGeo = new THREE.ConeGeometry(st.radius, st.coneLen, 10);
        coneGeo.rotateX(Math.PI / 2);
        const bandGeo = new THREE.CylinderGeometry(st.radius * 1.045, st.radius * 1.045, 0.06, 10);
        bandGeo.rotateX(Math.PI / 2);
        const exhaustGeo = new THREE.CylinderGeometry(st.radius * 0.72, st.radius * 0.88, 0.07, 10);
        exhaustGeo.rotateX(Math.PI / 2);
        const finFwdGeo = new THREE.BoxGeometry(st.finFwdSpan, 0.014, 0.17);
        const finAftGeo = new THREE.BoxGeometry(st.finAftSpan, 0.014, 0.21);

        const pylonCenterY = wingBottomY - 0.038;
        const railCenterY = wingBottomY - 0.095;
        const missileCenterY = railCenterY - st.radius - 0.022;
        const missileZ = anchor[2] + st.fwdOffset;

        for (const side of [1, -1] as const) {
          const x = side * anchor[0];

          const pylon = new THREE.Mesh(pylonGeo, mats.ramEdgeMat);
          pylon.position.set(x, pylonCenterY, anchor[2] + 0.04);
          g.add(pylon);

          const rail = new THREE.Mesh(railGeo, mats.ramEdgeMat);
          rail.position.set(x, railCenterY, missileZ);
          g.add(rail);

          const missileGrp = new THREE.Group();
          missileGrp.position.set(x, missileCenterY, missileZ);

          const body = new THREE.Mesh(bodyGeo, missileBodyMat);
          missileGrp.add(body);

          const cone = new THREE.Mesh(coneGeo, missileSeekerMat);
          cone.position.z = st.bodyLen * 0.5 + st.coneLen * 0.5;
          missileGrp.add(cone);

          const warheadBand = new THREE.Mesh(bandGeo, missileBandMat);
          warheadBand.position.z = st.bodyLen * 0.28;
          missileGrp.add(warheadBand);

          const aftBand = new THREE.Mesh(bandGeo, mats.ramEdgeMat);
          aftBand.position.z = -st.bodyLen * 0.12;
          missileGrp.add(aftBand);

          const exhaust = new THREE.Mesh(exhaustGeo, mats.nozzleMat);
          exhaust.position.z = -st.bodyLen * 0.5 - 0.03;
          missileGrp.add(exhaust);

          for (const angle of [Math.PI * 0.25, -Math.PI * 0.25]) {
            const finF = new THREE.Mesh(finFwdGeo, missileFinMat);
            finF.position.z = st.bodyLen * 0.22;
            finF.rotation.z = angle;
            missileGrp.add(finF);

            const finA = new THREE.Mesh(finAftGeo, missileFinMat);
            finA.position.z = -st.bodyLen * 0.36;
            finA.rotation.z = angle;
            missileGrp.add(finA);
          }

          g.add(missileGrp);
        }
      }
    };

    // Helper for oval/circular nacelle tubes with light countershaded underside
    const buildCountershadedNacelle = (
      cx: number,
      zStations: { z: number; rx: number; ryTop: number; ryBot: number; cy: number }[],
      matSet: THREE.Material[]
    ) => {
      const rings: Vec3Tuple[][] = [];
      const segs = 12;
      for (const st of zStations) {
        const ring: Vec3Tuple[] = [];
        for (let j = 0; j < segs; j++) {
          const a = (j / segs) * Math.PI * 2;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const ry = sa >= 0 ? st.ryTop : st.ryBot;
          ring.push([cx + ca * st.rx, st.cy + sa * ry, st.z]);
        }
        rings.push(ring);
      }
      g.add(
        new THREE.Mesh(
          buildSmoothTubeGeometry(rings, {
            capFront: false,
            capBack: true,
            countershaded: true,
          }),
          matSet
        )
      );
    };

    // =========================================================================
    // 1. J-20 ("Dragon") — Canard-Delta, DSI Cheek Intakes, V-Tails + Ventral Fins
    // =========================================================================
    if (profile === 'j20') {
      const radBase: Omit<FuselageStation, 'z'> = {
        deckHalfW: 0.12,
        topY: 0.25,
        shoulderHalfW: 0.28,
        shoulderY: 0.18,
        chineHalfW: 0.45,
        chineY: 0.05,
        bellyHalfW: 0.28,
        bellyY: -0.18,
        keelY: -0.22,
      };
      g.add(new THREE.Mesh(buildSmoothRadomeGeometry(4.25, 3.60, 2.90, radBase), mats.radomeMats));

      const j20Stations: FuselageStation[] = [
        { z: 2.90, ...radBase },
        { z: 1.95, deckHalfW: 0.20, topY: 0.34, shoulderHalfW: 0.36, shoulderY: 0.25, chineHalfW: 0.58, chineY: 0.07, bellyHalfW: 0.42, bellyY: -0.24, keelY: -0.28 },
        { z: 0.85, deckHalfW: 0.24, topY: 0.38, shoulderHalfW: 0.48, shoulderY: 0.27, chineHalfW: 0.82, chineY: 0.07, bellyHalfW: 0.56, bellyY: -0.30, keelY: -0.33 },
        { z: -0.75, deckHalfW: 0.25, topY: 0.38, shoulderHalfW: 0.62, shoulderY: 0.26, chineHalfW: 0.90, chineY: 0.06, bellyHalfW: 0.65, bellyY: -0.31, keelY: -0.33 },
        { z: -2.25, deckHalfW: 0.22, topY: 0.34, shoulderHalfW: 0.64, shoulderY: 0.23, chineHalfW: 0.86, chineY: 0.05, bellyHalfW: 0.58, bellyY: -0.26, keelY: -0.28 },
        { z: -3.28, deckHalfW: 0.16, topY: 0.26, shoulderHalfW: 0.56, shoulderY: 0.18, chineHalfW: 0.72, chineY: 0.02, bellyHalfW: 0.46, bellyY: -0.19, keelY: -0.20 },
      ];
      const bodyGeo = buildCountershadedFuselageGeometry(j20Stations);
      g.add(new THREE.Mesh(bodyGeo, mats.bodyMats));

      // EOTS chin sensor pod
      const eots = new THREE.Mesh(new THREE.OctahedronGeometry(0.10, 1), mats.ramEdgeMat);
      eots.scale.set(0.85, 0.65, 1.5);
      eots.position.set(0, -0.22, 2.55);
      g.add(eots);

      // Canopy + Dark-Gray Cockpit Tub + SDF Pilot Cockpit
      const { canopyMesh, cockpitTubMesh, pilotHandle } = addCanopyAndSdfPilot(
        2.38,
        1.48,
        0.45,
        0.31,
        0.68,
        0.31,
        j20Stations
      );

      // Side DSI cheek intakes (SVG livery + normal.y < 0 countershaded lower fairing + round intake cavity)
      for (const side of [1, -1] as const) {
        buildCountershadedNacelle(
          side * 0.68,
          [
            { z: 1.24, rx: 0.21, ryTop: 0.18, ryBot: 0.16, cy: -0.02 },
            { z: 0.45, rx: 0.25, ryTop: 0.21, ryBot: 0.19, cy: -0.02 },
            { z: -1.65, rx: 0.24, ryTop: 0.20, ryBot: 0.18, cy: -0.02 },
            { z: -2.90, rx: 0.18, ryTop: 0.15, ryBot: 0.14, cy: -0.01 },
          ],
          mats.bodyMats
        );
        const cav = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.22, 12), mats.intakeDarkMat);
        cav.rotation.x = Math.PI / 2;
        cav.scale.set(1.02, 1.0, 0.84);
        cav.position.set(side * 0.68, -0.02, 1.20);
        g.add(cav);

        const bumpGeo = new THREE.SphereGeometry(0.13, 10, 8);
        bumpGeo.scale(0.65, 1.0, 1.8);
        applyTopDownLiveryUVs(bumpGeo, side * 0.56, -0.02, 1.26);
        const bump = new THREE.Mesh(bumpGeo, mats.liveryMat);
        bump.position.set(side * 0.56, -0.02, 1.26);
        g.add(bump);
      }

      // Forward swept canards (+7 deg dihedral, SVG livery)
      addSymAirfoil(
        { leRoot: [0.52, 0.08, 2.08], leTip: [1.56, 0.21, 0.98], teTip: [1.52, 0.20, 0.56], teRoot: [0.58, 0.07, 1.02], rootThick: 0.08, tipThick: 0.03 },
        mats.liveryMat
      );

      // Dark RAM LERX edge + Main cropped delta wings (SVG livery)
      addSymAirfoil(
        { leRoot: [0.58, 0.06, 1.08], leTip: [1.10, 0.06, 0.42], teTip: [1.10, 0.05, 0.12], teRoot: [0.74, 0.05, 0.12], rootThick: 0.085, tipThick: 0.045 },
        mats.ramEdgeMat
      );
      const j20Wing: SmoothAirfoilConfig = {
        leRoot: [0.76, 0.05, 0.48],
        leTip: [3.38, -0.02, -1.48],
        teTip: [3.34, -0.02, -2.02],
        teRoot: [0.78, 0.04, -2.32],
        rootThick: 0.13,
        tipThick: 0.04,
      };
      addSymAirfoil(j20Wing, mats.liveryMat);
      addUnderwingMissiles(j20Wing, 0.28, 0.58);

      // Outward-canted V-tails + ventral fins (unfolded-pivot livery UVs)
      addSymFin(
        { baseZFront: -2.08, baseZBack: -3.22, baseX: 0.72, baseY: 0.16, tipZFront: -2.92, tipZBack: -3.52, tipX: 1.56, tipY: 1.48, rootThick: 0.09, tipThick: 0.035 },
        mats.liveryMat
      );
      addSymFin(
        { baseZFront: -2.18, baseZBack: -3.12, baseX: 0.56, baseY: -0.18, tipZFront: -2.64, tipZBack: -3.26, tipX: 0.90, tipY: -0.76, rootThick: 0.06, tipThick: 0.025 },
        mats.liveryMat
      );

      // Serrated twin nozzles + painted mirror-cloned forward collars
      const nozGeo = buildSmoothNozzleGeometry(0.35, 0.30, 0.52, 16, true);
      const coreGeo = new THREE.CircleGeometry(0.22, 14);
      coreGeo.rotateY(Math.PI);
      addNozzlePair(nozGeo, coreGeo, 0.52, 0.39, -0.02);

      const plume1 = createAfterburnerPlume({ radiusX: 0.27, radiusY: 0.27, length: 1.95, seed: Math.random() });
      plume1.group.position.set(0.39, -0.02, -3.62);
      g.add(plume1.group);
      const plume2 = createAfterburnerPlume({ radiusX: 0.27, radiusY: 0.27, length: 1.95, seed: Math.random() });
      plume2.group.position.set(-0.39, -0.02, -3.62);
      g.add(plume2.group);

      const { star, port } = addNavLights(3.38, -0.01, -1.52);
      return { canopyMesh, cockpitTubMesh, pilotHandle, starNavLight: star, portNavLight: port, plume1, plume2, cockpitEyeOffset: new THREE.Vector3(0, 0.38, 0.94), afterburnerGlowZ: -2.3 };
    }

    // =========================================================================
    // 2. Su-57 ("Felon") — Wide Tunnel, LEVCONs, Spaced Twin Nacelles & Tail Sting
    // =========================================================================
    if (profile === 'su57') {
      const radBase: Omit<FuselageStation, 'z'> = {
        deckHalfW: 0.14,
        topY: 0.25,
        shoulderHalfW: 0.30,
        shoulderY: 0.18,
        chineHalfW: 0.48,
        chineY: 0.04,
        bellyHalfW: 0.32,
        bellyY: -0.15,
        keelY: -0.17,
      };
      g.add(new THREE.Mesh(buildSmoothRadomeGeometry(4.20, 3.55, 2.85, radBase), mats.radomeMats));

      const su57Stations: FuselageStation[] = [
        { z: 2.85, ...radBase },
        { z: 1.85, deckHalfW: 0.24, topY: 0.32, shoulderHalfW: 0.42, shoulderY: 0.23, chineHalfW: 0.68, chineY: 0.06, bellyHalfW: 0.50, bellyY: -0.17, keelY: -0.18 },
        { z: 0.70, deckHalfW: 0.30, topY: 0.33, shoulderHalfW: 0.72, shoulderY: 0.21, chineHalfW: 1.06, chineY: 0.06, bellyHalfW: 0.65, bellyY: -0.13, keelY: -0.13 },
        { z: -1.10, deckHalfW: 0.28, topY: 0.31, shoulderHalfW: 0.80, shoulderY: 0.19, chineHalfW: 1.12, chineY: 0.05, bellyHalfW: 0.64, bellyY: -0.11, keelY: -0.11 },
        { z: -2.45, deckHalfW: 0.20, topY: 0.25, shoulderHalfW: 0.62, shoulderY: 0.14, chineHalfW: 0.90, chineY: 0.03, bellyHalfW: 0.42, bellyY: -0.09, keelY: -0.09 },
        { z: -3.55, deckHalfW: 0.06, topY: 0.10, shoulderHalfW: 0.13, shoulderY: 0.06, chineHalfW: 0.16, chineY: 0.0, bellyHalfW: 0.10, bellyY: -0.06, keelY: -0.07 },
      ];
      const bodyGeo = buildCountershadedFuselageGeometry(su57Stations);
      g.add(new THREE.Mesh(bodyGeo, mats.bodyMats));

      const { canopyMesh, cockpitTubMesh, pilotHandle } = addCanopyAndSdfPilot(
        2.34,
        1.48,
        0.42,
        0.28,
        0.65,
        0.33,
        su57Stations
      );

      // Wide-spaced SVG-livery engine nacelles with smooth round intake cavities
      for (const side of [1, -1] as const) {
        buildCountershadedNacelle(
          side * 0.72,
          [
            { z: 1.00, rx: 0.25, ryTop: 0.18, ryBot: 0.20, cy: -0.05 },
            { z: -0.35, rx: 0.29, ryTop: 0.21, ryBot: 0.25, cy: -0.05 },
            { z: -2.05, rx: 0.29, ryTop: 0.20, ryBot: 0.23, cy: -0.04 },
            { z: -3.26, rx: 0.24, ryTop: 0.16, ryBot: 0.18, cy: -0.03 },
          ],
          mats.bodyMats
        );
        const cav = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.24, 12), mats.intakeDarkMat);
        cav.rotation.x = Math.PI / 2;
        cav.scale.set(1.12, 1.0, 0.86);
        cav.position.set(side * 0.72, -0.05, 0.96);
        g.add(cav);
      }

      // Movable LEVCONs + Broad Trapezoidal Wings (SVG livery)
      addSymAirfoil(
        { leRoot: [0.58, 0.06, 2.02], leTip: [1.34, 0.09, 0.88], teTip: [1.32, 0.08, 0.56], teRoot: [0.88, 0.06, 0.56], rootThick: 0.08, tipThick: 0.035 },
        mats.liveryMat
      );
      const su57Wing: SmoothAirfoilConfig = {
        leRoot: [0.92, 0.05, 0.62],
        leTip: [3.48, -0.02, -1.06],
        teTip: [3.44, -0.02, -1.76],
        teRoot: [0.96, 0.04, -2.02],
        rootThick: 0.13,
        tipThick: 0.04,
      };
      addSymAirfoil(su57Wing, mats.liveryMat);
      addUnderwingMissiles(su57Wing, 0.26, 0.56);

      // Horizontal Tailerons + Wide Canted Twin Vertical Tails (unfolded-pivot livery UVs)
      addSymAirfoil(
        { leRoot: [0.96, -0.03, -2.28], leTip: [2.36, -0.06, -3.12], teTip: [2.30, -0.06, -3.48], teRoot: [0.98, -0.03, -3.28], rootThick: 0.075, tipThick: 0.028 },
        mats.liveryMat
      );
      addSymFin(
        { baseZFront: -2.02, baseZBack: -3.16, baseX: 0.96, baseY: 0.14, tipZFront: -2.78, tipZBack: -3.42, tipX: 1.54, tipY: 1.24, rootThick: 0.09, tipThick: 0.035 },
        mats.liveryMat
      );

      // Wide-spaced circular TVC nozzles + painted mirror-cloned forward collars
      const nozGeo = buildSmoothNozzleGeometry(0.35, 0.30, 0.54, 18, false);
      const coreGeo = new THREE.CircleGeometry(0.22, 16);
      coreGeo.rotateY(Math.PI);
      addNozzlePair(nozGeo, coreGeo, 0.54, 0.72, -0.03);

      const plume1 = createAfterburnerPlume({ radiusX: 0.27, radiusY: 0.27, length: 1.95, seed: Math.random() });
      plume1.group.position.set(0.72, -0.03, -3.62);
      g.add(plume1.group);
      const plume2 = createAfterburnerPlume({ radiusX: 0.27, radiusY: 0.27, length: 1.95, seed: Math.random() });
      plume2.group.position.set(-0.72, -0.03, -3.62);
      g.add(plume2.group);

      const { star, port } = addNavLights(3.48, -0.01, -1.12);
      return { canopyMesh, cockpitTubMesh, pilotHandle, starNavLight: star, portNavLight: port, plume1, plume2, cockpitEyeOffset: new THREE.Vector3(0, 0.37, 0.92), afterburnerGlowZ: -2.3 };
    }

    // =========================================================================
    // 3. Su-47 ("Berkut") — Forward-Swept Wings, Canards, Dual Asymmetric Tail Stingers
    // =========================================================================
    if (profile === 'berkut') {
      const radBase: Omit<FuselageStation, 'z'> = {
        deckHalfW: 0.11,
        topY: 0.24,
        shoulderHalfW: 0.25,
        shoulderY: 0.17,
        chineHalfW: 0.38,
        chineY: 0.04,
        bellyHalfW: 0.25,
        bellyY: -0.17,
        keelY: -0.20,
      };
      g.add(new THREE.Mesh(buildSmoothRadomeGeometry(4.32, 3.65, 2.95, radBase), mats.radomeMats));

      const berkutStations: FuselageStation[] = [
        { z: 2.95, ...radBase },
        { z: 1.90, deckHalfW: 0.19, topY: 0.33, shoulderHalfW: 0.34, shoulderY: 0.24, chineHalfW: 0.50, chineY: 0.06, bellyHalfW: 0.36, bellyY: -0.22, keelY: -0.25 },
        { z: 0.65, deckHalfW: 0.24, topY: 0.36, shoulderHalfW: 0.48, shoulderY: 0.26, chineHalfW: 0.68, chineY: 0.06, bellyHalfW: 0.48, bellyY: -0.26, keelY: -0.28 },
        { z: -1.15, deckHalfW: 0.26, topY: 0.35, shoulderHalfW: 0.62, shoulderY: 0.24, chineHalfW: 0.88, chineY: 0.05, bellyHalfW: 0.60, bellyY: -0.25, keelY: -0.26 },
        { z: -2.55, deckHalfW: 0.20, topY: 0.30, shoulderHalfW: 0.62, shoulderY: 0.20, chineHalfW: 0.84, chineY: 0.04, bellyHalfW: 0.56, bellyY: -0.21, keelY: -0.22 },
        { z: -3.26, deckHalfW: 0.14, topY: 0.24, shoulderHalfW: 0.54, shoulderY: 0.16, chineHalfW: 0.68, chineY: 0.02, bellyHalfW: 0.44, bellyY: -0.16, keelY: -0.17 },
      ];
      const bodyGeo = buildCountershadedFuselageGeometry(berkutStations);
      g.add(new THREE.Mesh(bodyGeo, mats.bodyMats));

      const { canopyMesh, cockpitTubMesh, pilotHandle } = addCanopyAndSdfPilot(
        2.46,
        1.56,
        0.52,
        0.30,
        0.67,
        0.30,
        berkutStations
      );

      // Sculpted semi-circular D-shaped cheek air intakes
      for (const side of [1, -1] as const) {
        buildCountershadedNacelle(
          side * 0.60,
          [
            { z: 1.28, rx: 0.22, ryTop: 0.18, ryBot: 0.18, cy: 0.01 },
            { z: 0.10, rx: 0.25, ryTop: 0.20, ryBot: 0.20, cy: 0.0 },
            { z: -2.10, rx: 0.24, ryTop: 0.18, ryBot: 0.18, cy: -0.01 },
            { z: -3.26, rx: 0.20, ryTop: 0.15, ryBot: 0.15, cy: -0.02 },
          ],
          mats.bodyMats
        );
        const cav = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.22, 10), mats.intakeDarkMat);
        cav.rotation.x = Math.PI / 2;
        cav.position.set(side * 0.62, 0.01, 1.24);
        g.add(cav);
      }

      // Forward-swept small canards (+5 deg dihedral)
      addSymAirfoil(
        { leRoot: [0.46, 0.08, 1.98], leTip: [1.32, 0.16, 1.32], teTip: [1.28, 0.15, 0.94], teRoot: [0.54, 0.07, 1.06], rootThick: 0.07, tipThick: 0.028 },
        mats.liveryMat
      );

      // Wing-root forward strake fairing connecting into the forward-swept wing
      addSymAirfoil(
        { leRoot: [0.64, 0.05, -0.02], leTip: [1.14, 0.04, -0.58], teTip: [1.14, 0.04, -1.62], teRoot: [0.74, 0.04, -2.02], rootThick: 0.11, tipThick: 0.08 },
        mats.liveryMat
      );

      // Signature Forward-Swept Main Wings (sweeping forward to x = +-3.38, z = +0.58)
      const berkutWing: SmoothAirfoilConfig = {
        leRoot: [0.92, 0.04, -0.58],
        leTip: [3.38, -0.01, 0.58],
        teTip: [3.34, -0.01, -0.10],
        teRoot: [0.88, 0.04, -1.86],
        rootThick: 0.12,
        tipThick: 0.036,
      };
      addSymAirfoil(berkutWing, mats.liveryMat);
      addUnderwingMissiles(berkutWing, 0.28, 0.58);

      // Compact aft horizontal tailerons + tall twin slightly-canted vertical stabilizers
      addSymAirfoil(
        { leRoot: [0.68, -0.02, -2.38], leTip: [1.72, -0.04, -3.12], teTip: [1.66, -0.04, -3.44], teRoot: [0.70, -0.02, -3.26], rootThick: 0.065, tipThick: 0.026 },
        mats.liveryMat
      );
      addSymFin(
        { baseZFront: -2.02, baseZBack: -3.22, baseX: 0.72, baseY: 0.16, tipZFront: -2.86, tipZBack: -3.48, tipX: 1.08, tipY: 1.48, rootThick: 0.085, tipThick: 0.032 },
        mats.liveryMat
      );

      // Authentic Su-47 asymmetric twin aft tail-stinger booms (starboard longer radar boom)
      const rightSting = applyTopDownLiveryUVs(
        buildCountershadedFuselageGeometry([
          { z: -3.05, deckHalfW: 0.05, topY: 0.11, shoulderHalfW: 0.10, shoulderY: 0.08, chineHalfW: 0.12, chineY: 0.0, bellyHalfW: 0.08, bellyY: -0.08, keelY: -0.09 },
          { z: -3.92, deckHalfW: 0.015, topY: 0.04, shoulderHalfW: 0.03, shoulderY: 0.02, chineHalfW: 0.04, chineY: 0.0, bellyHalfW: 0.025, bellyY: -0.03, keelY: -0.035 },
        ]),
        0.76,
        0,
        0
      );
      const rStingMesh = new THREE.Mesh(rightSting, mats.bodyMats);
      rStingMesh.position.x = 0.76;
      g.add(rStingMesh);

      const leftSting = applyTopDownLiveryUVs(
        buildCountershadedFuselageGeometry([
          { z: -3.05, deckHalfW: 0.05, topY: 0.11, shoulderHalfW: 0.10, shoulderY: 0.08, chineHalfW: 0.12, chineY: 0.0, bellyHalfW: 0.08, bellyY: -0.08, keelY: -0.09 },
          { z: -3.48, deckHalfW: 0.015, topY: 0.04, shoulderHalfW: 0.03, shoulderY: 0.02, chineHalfW: 0.04, chineY: 0.0, bellyHalfW: 0.025, bellyY: -0.03, keelY: -0.035 },
        ]),
        -0.76,
        0,
        0
      );
      const lStingMesh = new THREE.Mesh(leftSting, mats.bodyMats);
      lStingMesh.position.x = -0.76;
      g.add(lStingMesh);

      // Close-set twin nozzles + painted mirror-cloned forward collars
      const nozGeo = buildSmoothNozzleGeometry(0.34, 0.29, 0.52, 16, false);
      const coreGeo = new THREE.CircleGeometry(0.21, 14);
      coreGeo.rotateY(Math.PI);
      addNozzlePair(nozGeo, coreGeo, 0.52, 0.40, -0.02);

      const plume1 = createAfterburnerPlume({ radiusX: 0.26, radiusY: 0.26, length: 1.95, seed: Math.random() });
      plume1.group.position.set(0.40, -0.02, -3.62);
      g.add(plume1.group);
      const plume2 = createAfterburnerPlume({ radiusX: 0.26, radiusY: 0.26, length: 1.95, seed: Math.random() });
      plume2.group.position.set(-0.40, -0.02, -3.62);
      g.add(plume2.group);

      const { star, port } = addNavLights(3.38, -0.01, 0.35);
      return { canopyMesh, cockpitTubMesh, pilotHandle, starNavLight: star, portNavLight: port, plume1, plume2, cockpitEyeOffset: new THREE.Vector3(0, 0.38, 0.96), afterburnerGlowZ: -2.3 };
    }

    // =========================================================================
    // 4. Euro-Delta ("Typhoon / Rafale") — Single Tall Fin, Close-Coupled Canards, Tailless Delta
    // =========================================================================
    if (profile === 'euro') {
      const radBase: Omit<FuselageStation, 'z'> = {
        deckHalfW: 0.08,
        topY: 0.22,
        shoulderHalfW: 0.22,
        shoulderY: 0.15,
        chineHalfW: 0.30,
        chineY: 0.03,
        bellyHalfW: 0.22,
        bellyY: -0.16,
        keelY: -0.19,
      };
      g.add(new THREE.Mesh(buildSmoothRadomeGeometry(4.15, 3.45, 2.70, radBase), mats.radomeMats));

      const euroStations: FuselageStation[] = [
        { z: 2.70, ...radBase },
        { z: 1.75, deckHalfW: 0.15, topY: 0.31, shoulderHalfW: 0.32, shoulderY: 0.22, chineHalfW: 0.44, chineY: 0.05, bellyHalfW: 0.36, bellyY: -0.24, keelY: -0.28 },
        { z: 0.65, deckHalfW: 0.20, topY: 0.35, shoulderHalfW: 0.42, shoulderY: 0.24, chineHalfW: 0.56, chineY: 0.05, bellyHalfW: 0.48, bellyY: -0.34, keelY: -0.37 },
        { z: -1.15, deckHalfW: 0.22, topY: 0.35, shoulderHalfW: 0.48, shoulderY: 0.23, chineHalfW: 0.64, chineY: 0.04, bellyHalfW: 0.48, bellyY: -0.30, keelY: -0.33 },
        { z: -2.45, deckHalfW: 0.16, topY: 0.28, shoulderHalfW: 0.44, shoulderY: 0.18, chineHalfW: 0.56, chineY: 0.02, bellyHalfW: 0.38, bellyY: -0.22, keelY: -0.23 },
        { z: -3.28, deckHalfW: 0.10, topY: 0.20, shoulderHalfW: 0.38, shoulderY: 0.13, chineHalfW: 0.48, chineY: 0.0, bellyHalfW: 0.32, bellyY: -0.16, keelY: -0.17 },
      ];
      const bodyGeo = buildCountershadedFuselageGeometry(euroStations);
      g.add(new THREE.Mesh(bodyGeo, mats.bodyMats));

      // Typhoon signature under-chin split box intake scoop (normal.y < 0 countershaded belly)
      const chinBoxGeo = new THREE.BoxGeometry(0.64, 0.24, 1.35);
      applyTopDownLiveryUVs(chinBoxGeo, 0, -0.30, 0.72);
      const chinBox = new THREE.Mesh(chinBoxGeo, mats.liveryMat);
      chinBox.position.set(0, -0.30, 0.72);
      g.add(chinBox);
      const chinDark = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.19, 0.18), mats.intakeDarkMat);
      chinDark.position.set(0, -0.30, 1.33);
      g.add(chinDark);
      const chinSplitter = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.23, 0.26), mats.ramEdgeMat);
      chinSplitter.position.set(0, -0.30, 1.34);
      g.add(chinSplitter);

      // High-visibility bubble canopy
      const { canopyMesh, cockpitTubMesh, pilotHandle } = addCanopyAndSdfPilot(
        2.35,
        1.50,
        0.38,
        0.28,
        0.68,
        0.29,
        euroStations
      );

      // Close-coupled forward canards
      addSymAirfoil(
        { leRoot: [0.36, 0.10, 2.26], leTip: [1.34, 0.16, 1.56], teTip: [1.30, 0.15, 1.18], teRoot: [0.42, 0.09, 1.44], rootThick: 0.065, tipThick: 0.025 },
        mats.liveryMat
      );

      // Tailless full-chord compound delta wing (SVG livery)
      const euroWing: SmoothAirfoilConfig = {
        leRoot: [0.54, 0.04, 0.92],
        leTip: [3.26, -0.04, -1.68],
        teTip: [3.22, -0.04, -2.32],
        teRoot: [0.52, 0.03, -2.54],
        rootThick: 0.13,
        tipThick: 0.038,
      };
      addSymAirfoil(euroWing, mats.liveryMat);
      addUnderwingMissiles(euroWing, 0.28, 0.58);

      // Wingtip ECM pods (Eurofighter physical feature)
      for (const side of [1, -1] as const) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.15, 10), mats.ramEdgeMat);
        pod.rotation.x = Math.PI / 2;
        pod.position.set(side * 3.26, -0.04, -1.96);
        g.add(pod);
      }

      // Single tall swept centerline vertical stabilizer (unfolded left/right from spine) + dorsal ESM pod
      const singleFinGeo = buildSmoothFinGeometry(
        { baseZFront: -1.18, baseZBack: -3.26, baseX: 0, baseY: 0.24, tipZFront: -2.68, tipZBack: -3.48, tipX: 0, tipY: 1.62, rootThick: 0.095, tipThick: 0.035 },
        false
      );
      g.add(new THREE.Mesh(singleFinGeo, mats.liveryMat));

      const topPod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.96, 10), mats.ramEdgeMat);
      topPod.rotation.x = Math.PI / 2;
      topPod.position.set(0, 1.56, -3.05);
      g.add(topPod);

      // Close-set twin Eurojet nozzles + painted mirror-cloned forward collars
      const nozGeo = buildSmoothNozzleGeometry(0.28, 0.25, 0.50, 16, false);
      const coreGeo = new THREE.CircleGeometry(0.19, 14);
      coreGeo.rotateY(Math.PI);
      addNozzlePair(nozGeo, coreGeo, 0.50, 0.29, -0.03);

      const plume1 = createAfterburnerPlume({ radiusX: 0.23, radiusY: 0.23, length: 1.85, seed: Math.random() });
      plume1.group.position.set(0.29, -0.03, -3.60);
      g.add(plume1.group);
      const plume2 = createAfterburnerPlume({ radiusX: 0.23, radiusY: 0.23, length: 1.85, seed: Math.random() });
      plume2.group.position.set(-0.29, -0.03, -3.60);
      g.add(plume2.group);

      const { star, port } = addNavLights(3.26, -0.04, -1.68);
      return { canopyMesh, cockpitTubMesh, pilotHandle, starNavLight: star, portNavLight: port, plume1, plume2, cockpitEyeOffset: new THREE.Vector3(0, 0.39, 0.96), afterburnerGlowZ: -2.3 };
    }

    // =========================================================================
    // 5. F-22 ("Raptor") — No Canards, Diamond Wings, 2D Rectangular TVC Nozzles
    // =========================================================================
    if (profile === 'raptor') {
      const radBase: Omit<FuselageStation, 'z'> = {
        deckHalfW: 0.13,
        topY: 0.25,
        shoulderHalfW: 0.30,
        shoulderY: 0.17,
        chineHalfW: 0.48,
        chineY: 0.04,
        bellyHalfW: 0.32,
        bellyY: -0.17,
        keelY: -0.19,
      };
      g.add(new THREE.Mesh(buildSmoothRadomeGeometry(4.12, 3.46, 2.75, radBase), mats.radomeMats));

      const raptorStations: FuselageStation[] = [
        { z: 2.75, ...radBase },
        { z: 1.72, deckHalfW: 0.22, topY: 0.34, shoulderHalfW: 0.42, shoulderY: 0.24, chineHalfW: 0.68, chineY: 0.05, bellyHalfW: 0.50, bellyY: -0.22, keelY: -0.23 },
        { z: 0.55, deckHalfW: 0.26, topY: 0.36, shoulderHalfW: 0.68, shoulderY: 0.23, chineHalfW: 0.98, chineY: 0.05, bellyHalfW: 0.70, bellyY: -0.26, keelY: -0.27 },
        { z: -1.15, deckHalfW: 0.26, topY: 0.35, shoulderHalfW: 0.72, shoulderY: 0.22, chineHalfW: 1.02, chineY: 0.04, bellyHalfW: 0.72, bellyY: -0.26, keelY: -0.27 },
        { z: -2.55, deckHalfW: 0.20, topY: 0.28, shoulderHalfW: 0.64, shoulderY: 0.17, chineHalfW: 0.92, chineY: 0.03, bellyHalfW: 0.60, bellyY: -0.20, keelY: -0.21 },
        { z: -3.28, deckHalfW: 0.14, topY: 0.21, shoulderHalfW: 0.56, shoulderY: 0.12, chineHalfW: 0.80, chineY: 0.01, bellyHalfW: 0.52, bellyY: -0.14, keelY: -0.15 },
      ];
      const bodyGeo = buildCountershadedFuselageGeometry(raptorStations);
      g.add(new THREE.Mesh(bodyGeo, mats.bodyMats));

      const { canopyMesh, cockpitTubMesh, pilotHandle } = addCanopyAndSdfPilot(
        2.42,
        1.54,
        0.45,
        0.30,
        0.68,
        0.32,
        raptorStations
      );

      // Shoulder air intakes (SVG livery + smooth round intake cavity)
      for (const side of [1, -1] as const) {
        buildCountershadedNacelle(
          side * 0.66,
          [
            { z: 1.48, rx: 0.24, ryTop: 0.16, ryBot: 0.18, cy: -0.04 },
            { z: 0.35, rx: 0.27, ryTop: 0.18, ryBot: 0.22, cy: -0.04 },
            { z: -1.85, rx: 0.26, ryTop: 0.17, ryBot: 0.20, cy: -0.04 },
            { z: -3.15, rx: 0.22, ryTop: 0.14, ryBot: 0.16, cy: -0.03 },
          ],
          mats.bodyMats
        );
        const cav = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.22, 12), mats.intakeDarkMat);
        cav.rotation.x = Math.PI / 2;
        cav.scale.set(1.12, 1.0, 0.82);
        cav.position.set(side * 0.66, -0.04, 1.44);
        g.add(cav);
      }

      // Sharp trapezoidal diamond main wings + aligned horizontal stabilators (no canards!)
      const raptorWing: SmoothAirfoilConfig = {
        leRoot: [0.84, 0.05, 0.68],
        leTip: [3.40, -0.02, -1.24],
        teTip: [3.34, -0.02, -1.94],
        teRoot: [0.88, 0.04, -1.56],
        rootThick: 0.13,
        tipThick: 0.038,
      };
      addSymAirfoil(raptorWing, mats.liveryMat);
      addUnderwingMissiles(raptorWing, 0.26, 0.56);

      addSymAirfoil(
        { leRoot: [0.84, 0.0, -2.02], leTip: [2.26, -0.04, -3.08], teTip: [2.20, -0.04, -3.52], teRoot: [0.86, 0.0, -3.22], rootThick: 0.08, tipThick: 0.028 },
        mats.liveryMat
      );

      // Wide outward-canted twin vertical tails (+28 deg, unfolded-pivot livery UVs)
      addSymFin(
        { baseZFront: -1.86, baseZBack: -3.14, baseX: 0.74, baseY: 0.16, tipZFront: -2.72, tipZBack: -3.44, tipX: 1.44, tipY: 1.34, rootThick: 0.095, tipThick: 0.035 },
        mats.liveryMat
      );

      // Signature 2D Rectangular Thrust-Vectoring Nozzles + painted mirror-cloned forward collars
      const rectNozGeo = buildRectangular2DNozzleGeometry(0.35, 0.21, 0.16, 0.56);
      const rectCoreGeo = new THREE.PlaneGeometry(0.46, 0.18);
      rectCoreGeo.rotateY(Math.PI);
      addNozzlePair(rectNozGeo, rectCoreGeo, 0.56, 0.45, -0.02);

      const plume1 = createAfterburnerPlume({ radiusX: 0.33, radiusY: 0.16, length: 1.90, seed: Math.random() });
      plume1.group.position.set(0.45, -0.02, -3.62);
      g.add(plume1.group);
      const plume2 = createAfterburnerPlume({ radiusX: 0.33, radiusY: 0.16, length: 1.90, seed: Math.random() });
      plume2.group.position.set(-0.45, -0.02, -3.62);
      g.add(plume2.group);

      const { star, port } = addNavLights(3.40, -0.02, -1.28);
      return { canopyMesh, cockpitTubMesh, pilotHandle, starNavLight: star, portNavLight: port, plume1, plume2, cockpitEyeOffset: new THREE.Vector3(0, 0.39, 0.95), afterburnerGlowZ: -2.3 };
    }

    // =========================================================================
    // 6. Tomcat ("Swing-Wing") — Wide Pancake Twin-Tail Interceptor, Swept Combat Wings
    // =========================================================================
    const radBase: Omit<FuselageStation, 'z'> = {
      deckHalfW: 0.12,
      topY: 0.24,
      shoulderHalfW: 0.27,
      shoulderY: 0.16,
      chineHalfW: 0.38,
      chineY: 0.03,
      bellyHalfW: 0.26,
      bellyY: -0.16,
      keelY: -0.18,
    };
    g.add(new THREE.Mesh(buildSmoothRadomeGeometry(4.24, 3.55, 2.80, radBase), mats.radomeMats));

    const tomcatStations: FuselageStation[] = [
      { z: 2.80, ...radBase },
      { z: 1.75, deckHalfW: 0.22, topY: 0.32, shoulderHalfW: 0.40, shoulderY: 0.22, chineHalfW: 0.62, chineY: 0.05, bellyHalfW: 0.45, bellyY: -0.17, keelY: -0.18 },
      { z: 0.50, deckHalfW: 0.28, topY: 0.32, shoulderHalfW: 0.72, shoulderY: 0.21, chineHalfW: 1.10, chineY: 0.05, bellyHalfW: 0.66, bellyY: -0.12, keelY: -0.12 },
      { z: -1.35, deckHalfW: 0.26, topY: 0.29, shoulderHalfW: 0.76, shoulderY: 0.19, chineHalfW: 1.14, chineY: 0.04, bellyHalfW: 0.66, bellyY: -0.11, keelY: -0.11 },
      { z: -2.65, deckHalfW: 0.18, topY: 0.23, shoulderHalfW: 0.60, shoulderY: 0.14, chineHalfW: 0.88, chineY: 0.02, bellyHalfW: 0.48, bellyY: -0.09, keelY: -0.10 },
      { z: -3.26, deckHalfW: 0.08, topY: 0.14, shoulderHalfW: 0.22, shoulderY: 0.09, chineHalfW: 0.34, chineY: 0.01, bellyHalfW: 0.18, bellyY: -0.07, keelY: -0.08 },
    ];
    const bodyGeo = buildCountershadedFuselageGeometry(tomcatStations);
    g.add(new THREE.Mesh(bodyGeo, mats.bodyMats));

    // Long tandem twin-seat canopy + dark-gray cockpit tub + SDF pilot cockpit
    const { canopyMesh, cockpitTubMesh, pilotHandle } = addCanopyAndSdfPilot(
      2.44,
      1.56,
      0.25,
      0.28,
      0.67,
      0.31,
      tomcatStations
    );

    // Wide-spaced nacelles with smooth round intakes
    for (const side of [1, -1] as const) {
      buildCountershadedNacelle(
        side * 0.68,
        [
          { z: 1.12, rx: 0.25, ryTop: 0.18, ryBot: 0.21, cy: -0.05 },
          { z: -0.45, rx: 0.28, ryTop: 0.20, ryBot: 0.24, cy: -0.05 },
          { z: -2.15, rx: 0.27, ryTop: 0.18, ryBot: 0.22, cy: -0.04 },
          { z: -3.26, rx: 0.23, ryTop: 0.15, ryBot: 0.18, cy: -0.03 },
        ],
        mats.bodyMats
      );
      const cav = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.24, 12), mats.intakeDarkMat);
      cav.rotation.x = Math.PI / 2;
      cav.scale.set(1.10, 1.0, 0.88);
      cav.position.set(side * 0.68, -0.05, 1.08);
      g.add(cav);
    }

    // Swept variable-geometry wing glove + combat swept wings (SVG livery)
    addSymAirfoil(
      { leRoot: [0.64, 0.06, 1.28], leTip: [1.34, 0.06, 0.18], teTip: [1.34, 0.05, -0.58], teRoot: [0.84, 0.05, -0.58], rootThick: 0.11, tipThick: 0.08 },
      mats.liveryMat
    );
    const tomcatWing: SmoothAirfoilConfig = {
      leRoot: [1.06, 0.05, 0.12],
      leTip: [3.26, -0.02, -2.26],
      teTip: [3.16, -0.02, -2.74],
      teRoot: [0.96, 0.04, -1.18],
      rootThick: 0.12,
      tipThick: 0.036,
    };
    addSymAirfoil(tomcatWing, mats.liveryMat);
    addUnderwingMissiles(tomcatWing, 0.26, 0.56);

    // Large all-moving tailerons + slightly canted twin vertical tails (unfolded-pivot livery UVs)
    addSymAirfoil(
      { leRoot: [0.88, -0.02, -2.02], leTip: [2.32, -0.04, -3.02], teTip: [2.26, -0.04, -3.48], teRoot: [0.92, -0.02, -3.22], rootThick: 0.08, tipThick: 0.028 },
      mats.liveryMat
    );
    addSymFin(
      { baseZFront: -1.88, baseZBack: -3.12, baseX: 0.84, baseY: 0.14, tipZFront: -2.62, tipZBack: -3.32, tipX: 1.08, tipY: 1.38, rootThick: 0.085, tipThick: 0.032 },
      mats.liveryMat
    );

    const nozGeo = buildSmoothNozzleGeometry(0.34, 0.29, 0.54, 18, false);
    const coreGeo = new THREE.CircleGeometry(0.21, 16);
    coreGeo.rotateY(Math.PI);
    addNozzlePair(nozGeo, coreGeo, 0.54, 0.68, -0.03);

    const plume1 = createAfterburnerPlume({ radiusX: 0.26, radiusY: 0.26, length: 1.95, seed: Math.random() });
    plume1.group.position.set(0.68, -0.03, -3.62);
    g.add(plume1.group);
    const plume2 = createAfterburnerPlume({ radiusX: 0.26, radiusY: 0.26, length: 1.95, seed: Math.random() });
    plume2.group.position.set(-0.68, -0.03, -3.62);
    g.add(plume2.group);

    const { star, port } = addNavLights(3.26, -0.02, -2.28);
    return { canopyMesh, cockpitTubMesh, pilotHandle, starNavLight: star, portNavLight: port, plume1, plume2, cockpitEyeOffset: new THREE.Vector3(0, 0.38, 0.96), afterburnerGlowZ: -2.3 };
  }

  public setProceduralProfile(
    profile: ProceduralProfileId,
    liveryScheme?: LiverySchemeId,
    noseArt?: NoseArtId,
    decalSetId?: string | null
  ) {
    const nextOverride = liveryScheme ?? null;
    const nextNoseOverride = noseArt ?? null;
    const nextDecalSet =
      decalSetId !== undefined ? decalSetId : this.decalSetOverride;

    const needsGeometryRebuild =
      profile !== this.proceduralProfile ||
      nextOverride !== this.liverySchemeOverride;

    if (needsGeometryRebuild) {
      this.proceduralProfile = profile;
      this.liverySchemeOverride = nextOverride;
      this.noseArtOverride = nextNoseOverride;
      this.decalSetOverride = nextDecalSet;
      this.rebuildProceduralAirframe(profile);
      return;
    }

    if (
      nextNoseOverride !== this.noseArtOverride ||
      nextDecalSet !== this.decalSetOverride
    ) {
      this.noseArtOverride = nextNoseOverride;
      this.decalSetOverride = nextDecalSet;
      if (this.activeLiveryMat) {
        syncAirframeDecalMaterial(this.activeLiveryMat, {
          noseArt: nextNoseOverride ?? getDefaultNoseArtForProfile(profile),
          decalSetId: nextDecalSet,
        });
      }
    }
  }

  public setDecalSet(decalSetId: string | null) {
    if (decalSetId === this.decalSetOverride) return;
    this.decalSetOverride = decalSetId;
    if (this.activeLiveryMat) {
      syncAirframeDecalMaterial(this.activeLiveryMat, { decalSetId });
    }
  }

  public setNoseArt(noseArt: NoseArtId | null) {
    if (noseArt === this.noseArtOverride) return;
    this.noseArtOverride = noseArt;
    if (this.activeLiveryMat) {
      syncAirframeDecalMaterial(this.activeLiveryMat, {
        noseArt: noseArt ?? getDefaultNoseArtForProfile(this.proceduralProfile),
      });
    }
  }

  public getDecalSetId(): string | null {
    return this.decalSetOverride;
  }

  public setTailInvertLeft(invert: boolean) {
    if (invert === this.tailInvertLeft) return;
    this.tailInvertLeft = invert;
    if (this.activeLiveryMat) {
      syncAirframeDecalMaterial(this.activeLiveryMat, { tailInvertLeft: invert });
    }
  }

  public getTailInvertLeft(): boolean {
    return this.tailInvertLeft;
  }

  public setDecalPlacement(placement: DecalPlacementConfig) {
    this.decalPlacement = cloneDecalPlacementConfig(placement);
    if (this.activeLiveryMat) {
      syncAirframeDecalMaterial(this.activeLiveryMat, {
        decalPlacement: this.decalPlacement,
      });
    }
  }

  public getDecalPlacement(): DecalPlacementConfig {
    return cloneDecalPlacementConfig(this.decalPlacement);
  }

  public refreshDecalUniforms() {
    if (this.activeLiveryMat) {
      syncAirframeDecalMaterial(this.activeLiveryMat);
    }
  }

  public getProceduralProfile(): ProceduralProfileId {
    return this.proceduralProfile;
  }

  public getLiveryScheme(): LiverySchemeId {
    return this.liverySchemeOverride ?? getDefaultSchemeForProfile(this.proceduralProfile);
  }

  public getNoseArt(): NoseArtId {
    return this.noseArtOverride ?? getDefaultNoseArtForProfile(this.proceduralProfile);
  }

  /**
   * Loads and swaps in a YSFlight .dnm model, or reverts to the procedural model if url is null.
   */
  public setDnmModel(url: string | null) {
    if (url === this.dnmUrl) return;
    this.dnmUrl = url;
    const reqId = ++this.loadRequestId;

    // Clean up existing DNM model if reverting to procedural
    if (!url) {
      if (this.dnmInstance) {
        this.innerVisualGroup.remove(this.dnmInstance.root);
        this.dnmInstance.dispose();
        this.dnmInstance = null;
      }
      this.proceduralGroup.visible = true;
      return;
    }

    createDnmModelInstance(url, DNM_TARGET_MAX_DIM)
      .then((instance) => {
        if (this.isDisposed || reqId !== this.loadRequestId) {
          instance.dispose();
          return;
        }
        if (this.dnmInstance) {
          this.innerVisualGroup.remove(this.dnmInstance.root);
          this.dnmInstance.dispose();
        }
        this.dnmInstance = instance;
        this.dnmInstance.setWireframe(this.wireframeEnabled);
        this.innerVisualGroup.add(instance.root);
        this.proceduralGroup.visible = false;
      })
      .catch((err) => {
        console.warn(`[FighterJetMesh] Could not load DNM "${url}":`, err);
        if (!this.isDisposed && reqId === this.loadRequestId) {
          this.proceduralGroup.visible = true;
        }
      });
  }

  /**
   * Returns the local-space 1st-person pilot eye offset matching the currently active airframe.
   */
  public getCockpitCameraOffset(target: THREE.Vector3): THREE.Vector3 {
    if (this.dnmInstance) {
      return target.copy(this.dnmInstance.cockpitCameraOffset);
    }
    return target.copy(this.cockpitEyeOffset);
  }

  private applyProceduralWireframe(wireframe: boolean) {
    this.proceduralGroup.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !obj.userData.isAfterburnerPlume &&
        !obj.userData.isVolumetricFire &&
        !obj.userData.isSdfCockpit
      ) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && 'wireframe' in m) {
            (m as THREE.MeshStandardMaterial).wireframe = wireframe;
          }
        }
      }
    });
  }

  public syncAtmosphereLighting(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ) {
    this.cachedSunDir.copy(sunDir).normalize();
    this.cachedSunColor.copy(sunColor);
    this.cachedFogColor.copy(fogColor);
    this.cachedFogDensity = fogDensity;
    this.pilotHandle?.syncLighting(
      this.cachedSunDir,
      this.cachedSunColor,
      this.cachedFogColor,
      this.cachedFogDensity
    );
  }

  public setWireframe(wireframe: boolean) {
    this.wireframeEnabled = wireframe;
    if (this.dnmInstance) {
      this.dnmInstance.setWireframe(wireframe);
    }
    this.applyProceduralWireframe(wireframe);
  }

  public updateVisuals(
    isWrecked: boolean,
    bankAngle: number,
    time: number,
    isFiringGuns: boolean,
    velocity?: THREE.Vector3
  ) {
    // Banking roll
    this.innerVisualGroup.rotation.z = bankAngle;

    if (this.dnmInstance) {
      this.dnmInstance.updateFlightState({
        isWrecked,
        isFiringGuns,
        bankAngle,
        time,
        cockpitHidden: this.cockpitHidden,
      });
    }

    if (isWrecked) {
      this.wreckFire.mesh.visible = true;
      if (velocity && velocity.lengthSq() > 0.25) {
        this.innerVisualGroup.getWorldQuaternion(this.tmpInvWorldQuat).invert();
        this.tmpTrailDir
          .copy(velocity)
          .negate()
          .normalize()
          .applyQuaternion(this.tmpInvWorldQuat);
      } else {
        this.tmpTrailDir.set(0, 0, -1);
      }
      this.wreckFire.update(time, this.tmpTrailDir);
      this.wreckLight.intensity = 5.5 + Math.sin(time * 22) * 2.2;

      this.afterburnerPlume1.group.visible = false;
      this.afterburnerPlume2.group.visible = false;
      this.afterburnerGlow.intensity = 0;
    } else {
      this.wreckFire.mesh.visible = false;
      this.wreckLight.intensity = 0;

      if (this.proceduralGroup.visible) {
        this.afterburnerPlume1.group.visible = !this.plumesHidden;
        this.afterburnerPlume2.group.visible = !this.plumesHidden;
        const throttle = isFiringGuns
          ? 1.32
          : 0.96 + Math.min(0.28, Math.abs(bankAngle) * 0.25);
        this.afterburnerPlume1.update(time, throttle);
        this.afterburnerPlume2.update(time, throttle);

        const strobe = Math.sin(time * 8) > 0.4;
        (this.starNavLight.material as THREE.MeshBasicMaterial).color.setHex(
          strobe ? 0x00ff66 : 0x004411
        );
        (this.portNavLight.material as THREE.MeshBasicMaterial).color.setHex(
          strobe ? 0xff2222 : 0x440000
        );
      }

      if (isFiringGuns) {
        this.afterburnerGlow.color.setHex(0xffaa22);
        this.afterburnerGlow.intensity = 4.0;
      } else {
        this.afterburnerGlow.color.setHex(0x00ccff);
        this.afterburnerGlow.intensity = 2.0 + Math.sin(time * 20) * 0.5;
      }
    }
  }

  public setCockpitHidden(hidden: boolean) {
    this.cockpitHidden = hidden;
    this.canopyMesh.visible = !hidden && !this.canopyShellHidden;
    this.cockpitTubMesh.visible = !hidden;
    this.pilotHandle.mesh.visible = !hidden && !this.sdfPilotHidden;
  }

  public setCanopyShellVisible(visible: boolean) {
    this.canopyShellHidden = !visible;
    this.canopyMesh.visible = !this.cockpitHidden && visible;
  }

  public setSdfPilotVisible(visible: boolean) {
    this.sdfPilotHidden = !visible;
    this.pilotHandle.mesh.visible = !this.cockpitHidden && visible;
  }

  public setPlumesVisible(visible: boolean) {
    this.plumesHidden = !visible;
    this.afterburnerPlume1.group.visible = visible;
    this.afterburnerPlume2.group.visible = visible;
    this.afterburnerGlow.intensity = visible ? 2.0 : 0;
  }

  public setCockpitElementTuning(tuning: CockpitElementTuning) {
    this.cockpitTuning = {
      pilot: { pos: [...tuning.pilot.pos], rotDeg: [...tuning.pilot.rotDeg], scale: tuning.pilot.scale },
      seat: { pos: [...tuning.seat.pos], rotDeg: [...tuning.seat.rotDeg], scale: tuning.seat.scale },
      hud: { pos: [...tuning.hud.pos], rotDeg: [...tuning.hud.rotDeg], scale: tuning.hud.scale },
      consoles: { pos: [...tuning.consoles.pos], rotDeg: [...tuning.consoles.rotDeg], scale: tuning.consoles.scale },
      decks: { pos: [...tuning.decks.pos], rotDeg: [...tuning.decks.rotDeg], scale: tuning.decks.scale },
    };
    this.pilotHandle?.setElementTuning(this.cockpitTuning);
  }

  public getCockpitElementTuning(): CockpitElementTuning {
    return this.cockpitTuning;
  }

  public getCockpitInspectCenter(target: THREE.Vector3): THREE.Vector3 {
    const s = this.proceduralGroup.scale;
    const p = this.pilotHandle.mesh.position;
    return target.set(p.x * s.x, (p.y + 0.16) * s.y, p.z * s.z);
  }

  public getProceduralStats() {
    let meshCount = 0;
    let totalTriangles = 0;
    this.proceduralGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.isAfterburnerPlume && !obj.userData.isVolumetricFire) {
        meshCount++;
        const idx = obj.geometry.getIndex();
        const pos = obj.geometry.getAttribute('position');
        totalTriangles += idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
      }
    });
    const boxPos = this.pilotHandle.mesh.position;
    const uBoxHalf = (this.pilotHandle.mesh.material as THREE.ShaderMaterial).uniforms.uBoxHalf
      .value as THREE.Vector3;
    return {
      profile: this.proceduralProfile,
      scheme: this.getLiveryScheme(),
      noseArt: this.getNoseArt(),
      decalSetId: this.decalSetOverride,
      tailInvertLeft: this.tailInvertLeft,
      meshCount,
      totalTriangles,
      canopyVisible: this.canopyMesh.visible,
      sdfPilotVisible: this.pilotHandle.mesh.visible,
      pilotPos: [boxPos.x, boxPos.y, boxPos.z] as [number, number, number],
      sdfBoxSize: [uBoxHalf.x * 2, uBoxHalf.y, uBoxHalf.z * 2] as [number, number, number],
    };
  }

  public dispose() {
    this.isDisposed = true;
    this.loadRequestId++;
    this.unsubscribeDecalSets?.();
    this.unsubscribeDecalSets = null;
    if (this.dnmInstance) {
      this.innerVisualGroup.remove(this.dnmInstance.root);
      this.dnmInstance.dispose();
      this.dnmInstance = null;
    }
    this.disposeProceduralAirframe();
    this.wreckFire.dispose();
  }
}
