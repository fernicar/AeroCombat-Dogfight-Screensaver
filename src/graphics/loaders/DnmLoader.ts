import * as THREE from 'three';
import {
  AfterburnerPlumeHandle,
  createAfterburnerPlume,
  getAfterburnerPaletteFromRgb,
} from '../effects/AfterburnerShader';

const DNM_ANGLE_TO_RAD = Math.PI / 32768;
const SMOOTH_CREASE_COS = Math.cos((55 * Math.PI) / 180);
// YSFlight models (e.g. wg-light.dnm) hide child subtrees in specific states by translating a parent pivot far off-world (±100000 / -500) with disp=1
const FAR_HIDDEN_OFFSET_THRESHOLD = 100;

export interface DnmVertex {
  x: number;
  y: number;
  z: number;
  round: boolean;
}

export interface DnmFace {
  indices: number[];
  r: number;
  g: number;
  b: number;
  bright: boolean;
  nx: number;
  ny: number;
  nz: number;
  hasNormal: boolean;
}

export interface DnmMeshData {
  name: string;
  vertices: DnmVertex[];
  faces: DnmFace[];
}

export interface DnmStatePose {
  x: number;
  y: number;
  z: number;
  h: number;
  p: number;
  b: number;
  disp: boolean;
}

export interface DnmFrameData {
  frameIndex: number;
  name: string;
  nodeType: 'SRF' | 'LIN';
  fil: string;
  cla: number;
  rel: 'DEP' | 'IND';
  pos: DnmStatePose;
  cnt: [number, number, number];
  states: DnmStatePose[];
  children: string[];
  childIndices: number[];
}

export interface DnmParsedModel {
  dnmVersion: number;
  meshes: Map<string, DnmMeshData>;
  frames: Map<string, DnmFrameData>;
  frameList: DnmFrameData[];
  rootFrameNames: string[];
  rootFrameIndices: number[];
}

export type DnmPoseOverrideMode = 'flight' | 'raw-pos' | 'sta-0' | 'sta-1' | 'sta-2';

export interface DnmPartInfo {
  index: number;
  name: string;
  nodeType: 'SRF' | 'LIN';
  parentName: string | null;
  parentIndex: number | null;
  depth: number;
  childCount: number;
  fil: string;
  cla: number;
  stateCount: number;
  visible: boolean;
  visibilityOverride: boolean | null;
  hasGeometry: boolean;
  vertexCount: number;
  faceCount: number;
  isCockpit: boolean;
  isVariableWing: boolean;
  isAfterburner: boolean;
  pos: DnmStatePose;
  cnt: [number, number, number];
  states: DnmStatePose[];
  activeStateIndex: number | null;
  activeState: DnmStatePose | null;
  localPos: [number, number, number];
  localRotDeg: [number, number, number];
  modelPos: [number, number, number];
  modelRotDeg: [number, number, number];
}

export interface DnmModelStats {
  totalFaces: number;
  visibleFaces: number;
  totalVertices: number;
  frameCount: number;
  meshCount: number;
  missingFilNames: string[];
  rawSize: [number, number, number];
  appliedScale: number;
  hasCockpit: boolean;
  variableWingCount: number;
  afterburnerCount: number;
  thrustVectorCount: number;
}

interface DnmRuntimeState {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  disp: boolean;
  isFarHidden: boolean;
}

interface DnmRuntimeNode {
  index: number;
  name: string;
  nodeType: 'SRF' | 'LIN';
  parentName: string | null;
  parentIndex: number | null;
  depth: number;
  childCount: number;
  fil: string;
  cla: number;
  rawPos: DnmStatePose;
  rawCnt: [number, number, number];
  rawStates: DnmStatePose[];
  vertexCount: number;
  faceCount: number;
  group: THREE.Group;
  meshGroup: THREE.Group;
  meshes: THREE.Mesh[];
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  baseDisp: boolean;
  states: DnmRuntimeState[];
  isCockpit: boolean;
  isVariableWing: boolean;
  isAfterburner: boolean;
  allowBurnerScale: boolean;
  burnerPlumes: AfterburnerPlumeHandle[];
  visibilityOverride: boolean | null;
  activeStateIndex: number | null;
}

export interface DnmFlightState {
  isWrecked: boolean;
  isFiringGuns: boolean;
  bankAngle: number;
  time: number;
  cockpitHidden: boolean;
}

/**
 * Decodes YSFlight 15-bit color (FM-Towns G5 R5 B5 layout):
 * bits 10..14 = Green, bits 5..9 = Red, bits 0..4 = Blue.
 */
function decodeYs15BitColor(val: number): [number, number, number] {
  const g5 = (val >> 10) & 31;
  const r5 = (val >> 5) & 31;
  const b5 = val & 31;
  return [
    (r5 << 3) | (r5 >> 2),
    (g5 << 3) | (g5 >> 2),
    (b5 << 3) | (b5 >> 2),
  ];
}

/**
 * Converts YSFlight (heading, pitch, bank) 16-bit integer angles into a Three.js
 * right-handed Quaternion after mirroring X (x_3js = -x_ys).
 * Proven mapping: Euler(-pitch, +heading, -bank, 'YXZ').
 */
function dnmAnglesToQuaternion(h: number, p: number, b: number): THREE.Quaternion {
  const euler = new THREE.Euler(
    -p * DNM_ANGLE_TO_RAD,
    h * DNM_ANGLE_TO_RAD,
    -b * DNM_ANGLE_TO_RAD,
    'YXZ'
  );
  return new THREE.Quaternion().setFromEuler(euler);
}

/**
 * Parses a DNM POS or STA line tolerantly.
 * Standard format:  POS x y z h p b disp  (8 tokens)
 * Several real-world hand-edited YSFlight models (vf1s_sv, vf1as, vf1d, vf1j_jasdf, vt1, vf1ab, vf0)
 * omit one angle (7 tokens: POS x y z h p disp) or include an accidental extra 0 (9 tokens).
 */
function parseDnmPose(parts: string[]): DnmStatePose {
  const x = -parseFloat(parts[1]) || 0;
  const y = parseFloat(parts[2]) || 0;
  const z = parseFloat(parts[3]) || 0;

  if (parts.length === 8) {
    return {
      x,
      y,
      z,
      h: parseInt(parts[4], 10) || 0,
      p: parseInt(parts[5], 10) || 0,
      b: parseInt(parts[6], 10) || 0,
      disp: parseInt(parts[7], 10) !== 0,
    };
  }

  if (parts.length === 7) {
    // Missing one angle token (almost always bank=0), last token is disp (0 or 1)
    return {
      x,
      y,
      z,
      h: parseInt(parts[4], 10) || 0,
      p: parseInt(parts[5], 10) || 0,
      b: 0,
      disp: parseInt(parts[6], 10) !== 0,
    };
  }

  if (parts.length >= 9) {
    // Extra stray numeric token (e.g. "0 00" or extra "0" before disp); last token is disp
    return {
      x,
      y,
      z,
      h: parseInt(parts[4], 10) || 0,
      p: parseInt(parts[5], 10) || 0,
      b: parseInt(parts[6], 10) || 0,
      disp: parseInt(parts[parts.length - 1], 10) !== 0,
    };
  }

  return {
    x,
    y,
    z,
    h: parseInt(parts[4] || '0', 10) || 0,
    p: parseInt(parts[5] || '0', 10) || 0,
    b: 0,
    disp: true,
  };
}

function extractQuotedOrSecondToken(line: string, parts: string[]): string {
  const firstQuote = line.indexOf('"');
  if (firstQuote >= 0) {
    const secondQuote = line.indexOf('"', firstQuote + 1);
    if (secondQuote > firstQuote) {
      return line.slice(firstQuote + 1, secondQuote);
    }
  }
  return parts[1] ? parts[1].replace(/^"|"$/g, '') : '';
}

/**
 * Parses a YSFlight DYNAMODEL (.dnm) or SURF (.srf) ASCII text file.
 * Supports both short keywords (SURF/V/F/C/N/B/E) and legacy long keywords (Surf/VER/FAC/COL/NOR/BRI/END),
 * as well as both SRF and LIN hierarchy nodes, duplicate frame names, and inline '#' comments.
 * Mirrors X (x -> -x) to convert YSFlight's left-handed coordinate system into Three.js's right-handed system.
 */
export function parseDnmText(text: string): DnmParsedModel {
  const lines = text.split(/\r?\n/);
  const meshes = new Map<string, DnmMeshData>();
  const frames = new Map<string, DnmFrameData>();
  const frameList: DnmFrameData[] = [];

  let dnmVersion = 0;
  let inHierarchy = false;
  let currentMesh: DnmMeshData | null = null;
  let inFace = false;
  let currentFace: DnmFace | null = null;
  let currentFrame: DnmFrameData | null = null;

  const commitCurrentFrame = () => {
    if (!currentFrame) return;
    currentFrame.frameIndex = frameList.length;
    frameList.push(currentFrame);
    // Keep the first occurrence by name for CLD resolution (matches YSFlight lookup order)
    if (!frames.has(currentFrame.name)) {
      frames.set(currentFrame.name, currentFrame);
    }
    currentFrame = null;
  };

  for (let i = 0; i < lines.length; i++) {
    // Strip inline '#' comments used in several Japanese YSFlight DNM models
    const raw = lines[i];
    const hashIdx = raw.indexOf('#');
    const line = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
    if (!line) continue;

    const parts = line.split(/\s+/);
    const kw = parts[0];

    if (kw === 'SRF' || kw === 'LIN') {
      commitCurrentFrame();
      inHierarchy = true;
      inFace = false;
      currentFace = null;
      const frameName = extractQuotedOrSecondToken(line, parts);
      currentFrame = {
        frameIndex: -1,
        name: frameName,
        nodeType: kw,
        fil: '',
        cla: 0,
        rel: 'DEP',
        pos: { x: 0, y: 0, z: 0, h: 0, p: 0, b: 0, disp: true },
        cnt: [0, 0, 0],
        states: [],
        children: [],
        childIndices: [],
      };
      continue;
    }

    if (!inHierarchy) {
      if (kw === 'DNMVER' && parts[1]) {
        dnmVersion = parseInt(parts[1], 10) || 0;
      } else if (kw === 'PCK') {
        const rawName = (parts[1] || '').toLowerCase();
        currentMesh = {
          name: rawName,
          vertices: [],
          faces: [],
        };
        meshes.set(rawName, currentMesh);
        inFace = false;
        currentFace = null;
      } else if (kw === 'SURF' || kw === 'Surf') {
        if (!currentMesh) {
          currentMesh = { name: 'default.srf', vertices: [], faces: [] };
          meshes.set(currentMesh.name, currentMesh);
        }
      } else if ((kw === 'F' || kw === 'FAC') && currentMesh) {
        inFace = true;
        currentFace = {
          indices: [],
          r: 200,
          g: 200,
          b: 200,
          bright: false,
          nx: 0,
          ny: 0,
          nz: 0,
          hasNormal: false,
        };
      } else if (kw === 'E' || kw === 'END') {
        if (inFace && currentFace && currentMesh) {
          if (currentFace.indices.length >= 3) {
            currentMesh.faces.push(currentFace);
          }
          inFace = false;
          currentFace = null;
        }
      } else if ((kw === 'V' || kw === 'VER') && currentMesh) {
        if (inFace && currentFace) {
          for (let j = 1; j < parts.length; j++) {
            const idx = parseInt(parts[j], 10);
            if (!Number.isNaN(idx)) currentFace.indices.push(idx);
          }
        } else if (parts.length >= 4) {
          const x = parseFloat(parts[1]);
          const y = parseFloat(parts[2]);
          const z = parseFloat(parts[3]);
          const round = parts[4] === 'R';
          // Mirror X to convert left-handed YSFlight to right-handed Three.js
          currentMesh.vertices.push({ x: -x, y, z, round });
        }
      } else if ((kw === 'C' || kw === 'COL') && inFace && currentFace) {
        if (parts.length >= 4) {
          currentFace.r = parseInt(parts[1], 10) || 0;
          currentFace.g = parseInt(parts[2], 10) || 0;
          currentFace.b = parseInt(parts[3], 10) || 0;
        } else if (parts.length >= 2) {
          const [r, g, b] = decodeYs15BitColor(parseInt(parts[1], 10) || 0);
          currentFace.r = r;
          currentFace.g = g;
          currentFace.b = b;
        }
      } else if ((kw === 'B' || kw === 'BRI') && inFace && currentFace) {
        currentFace.bright = true;
      } else if ((kw === 'N' || kw === 'NOR') && inFace && currentFace && parts.length >= 7) {
        const nx = -parseFloat(parts[4]); // Mirror X for normal as well
        const ny = parseFloat(parts[5]);
        const nz = parseFloat(parts[6]);
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-6) {
          currentFace.nx = nx / len;
          currentFace.ny = ny / len;
          currentFace.nz = nz / len;
          currentFace.hasNormal = true;
        }
      }
    } else if (currentFrame) {
      if (kw === 'FIL') {
        currentFrame.fil = (parts[1] || '').toLowerCase();
      } else if (kw === 'CLA') {
        currentFrame.cla = parseInt(parts[1], 10) || 0;
      } else if (kw === 'POS' && parts.length >= 4) {
        currentFrame.pos = parseDnmPose(parts);
      } else if (kw === 'STA' && parts.length >= 4) {
        currentFrame.states.push(parseDnmPose(parts));
      } else if (kw === 'CNT' && parts.length >= 4) {
        currentFrame.cnt = [
          -parseFloat(parts[1]) || 0,
          parseFloat(parts[2]) || 0,
          parseFloat(parts[3]) || 0,
        ];
      } else if (kw === 'REL' && parts[1]) {
        currentFrame.rel = parts[1].toUpperCase() === 'IND' ? 'IND' : 'DEP';
      } else if (kw === 'CLD' && parts[1]) {
        const childName = extractQuotedOrSecondToken(line, parts);
        if (childName) currentFrame.children.push(childName);
      } else if (kw === 'END') {
        commitCurrentFrame();
      }
    }
  }
  commitCurrentFrame();

  // Allow inspecting standalone .srf mesh files that contain PCK/SURF blocks without SRF hierarchy headers
  if (frameList.length === 0 && meshes.size > 0) {
    for (const meshName of meshes.keys()) {
      const synthetic: DnmFrameData = {
        frameIndex: frameList.length,
        name: meshName,
        nodeType: 'SRF',
        fil: meshName,
        cla: 0,
        rel: 'DEP',
        pos: { x: 0, y: 0, z: 0, h: 0, p: 0, b: 0, disp: true },
        cnt: [0, 0, 0],
        states: [],
        children: [],
        childIndices: [],
      };
      frameList.push(synthetic);
      frames.set(meshName, synthetic);
    }
  }

  // Resolve CLD names to frame indices; unreferenced frames (including duplicate-named siblings) become roots
  const referencedChildIndices = new Set<number>();
  for (const frame of frameList) {
    for (const childName of frame.children) {
      const target = frames.get(childName);
      if (target && target.frameIndex !== frame.frameIndex) {
        frame.childIndices.push(target.frameIndex);
        referencedChildIndices.add(target.frameIndex);
      }
    }
  }

  const rootFrameIndices: number[] = [];
  const rootFrameNames: string[] = [];
  for (const frame of frameList) {
    if (!referencedChildIndices.has(frame.frameIndex)) {
      rootFrameIndices.push(frame.frameIndex);
      rootFrameNames.push(frame.name);
    }
  }

  // Legacy pre-DNMVER-1 files treat the first frame as an implicit root for any
  // subsequent unreferenced REL DEP frames (e.g. vf1s_sv, vf1as, vf1d, vf1j_jasdf).
  // DNMVER 1+ files allow multiple independent top-level roots (e.g. type12).
  if (dnmVersion === 0 && rootFrameIndices.length > 1) {
    const primaryRootIdx = rootFrameIndices[0];
    const primaryRoot = frameList[primaryRootIdx];
    const remainingRoots: number[] = [primaryRootIdx];
    const remainingRootNames: string[] = [primaryRoot.name];
    for (let r = 1; r < rootFrameIndices.length; r++) {
      const idx = rootFrameIndices[r];
      const frame = frameList[idx];
      if (frame.rel === 'DEP') {
        primaryRoot.childIndices.push(idx);
        primaryRoot.children.push(frame.name);
      } else {
        remainingRoots.push(idx);
        remainingRootNames.push(frame.name);
      }
    }
    return {
      dnmVersion,
      meshes,
      frames,
      frameList,
      rootFrameNames: remainingRootNames,
      rootFrameIndices: remainingRoots,
    };
  }

  return { dnmVersion, meshes, frames, frameList, rootFrameNames, rootFrameIndices };
}

/**
 * Computes polygon normal via Newell's method when an explicit face normal is zero/missing.
 */
function computeNewellNormal(
  verts: DnmVertex[],
  indices: number[],
  out: THREE.Vector3
): boolean {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = indices.length;
  for (let i = 0; i < n; i++) {
    const curr = verts[indices[i]];
    const next = verts[indices[(i + 1) % n]];
    if (!curr || !next) continue;
    nx += (curr.y - next.y) * (curr.z + next.z);
    ny += (curr.z - next.z) * (curr.x + next.x);
    nz += (curr.x - next.x) * (curr.y + next.y);
  }
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-7) {
    out.set(0, 1, 0);
    return false;
  }
  out.set(nx / len, ny / len, nz / len);
  return true;
}

export type DnmColorVariant = 'red' | 'purple';

function parseDnmUrlVariant(url: string): {
  baseUrl: string;
  colorVariant: DnmColorVariant | null;
} {
  const hashIdx = url.indexOf('#');
  if (hashIdx === -1) return { baseUrl: url, colorVariant: null };
  const baseUrl = url.slice(0, hashIdx);
  const params = new URLSearchParams(url.slice(hashIdx + 1));
  const v = params.get('variant');
  if (v === 'red' || v === 'purple') {
    return { baseUrl, colorVariant: v };
  }
  return { baseUrl, colorVariant: null };
}

/**
 * Builds up to two merged BufferGeometries (lit standard & bright emissive) for a DNM PCK mesh
 * shifted by -cnt so rotations pivot cleanly around the frame's CNT origin.
 */
function buildPckGeometries(
  meshData: DnmMeshData,
  cnt: [number, number, number],
  colorVariant: DnmColorVariant | null = null
): { standardGeo: THREE.BufferGeometry | null; brightGeo: THREE.BufferGeometry | null } {
  const { vertices, faces } = meshData;
  if (vertices.length === 0 || faces.length === 0) {
    return { standardGeo: null, brightGeo: null };
  }

  const [cx, cy, cz] = cnt;

  // 1. Precompute face normals & vertex-to-face adjacency for smooth 'R' vertices
  const faceNormals: THREE.Vector3[] = new Array(faces.length);
  const vertFaces: number[][] = Array.from({ length: vertices.length }, () => []);

  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi];
    const fn = new THREE.Vector3();
    if (face.hasNormal) {
      fn.set(face.nx, face.ny, face.nz);
    } else {
      computeNewellNormal(vertices, face.indices, fn);
    }
    faceNormals[fi] = fn;

    for (let k = 0; k < face.indices.length; k++) {
      const vi = face.indices[k];
      if (vi >= 0 && vi < vertices.length) {
        vertFaces[vi].push(fi);
      }
    }
  }

  const stdPos: number[] = [];
  const stdNorm: number[] = [];
  const stdCol: number[] = [];

  const brtPos: number[] = [];
  const brtNorm: number[] = [];
  const brtCol: number[] = [];

  const tmpColor = new THREE.Color();
  const uAxis = new THREE.Vector3();
  const vAxis = new THREE.Vector3();
  const refAxis = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const triCross = new THREE.Vector3();
  const smoothNorm = new THREE.Vector3();

  const pushVertex = (
    posArr: number[],
    normArr: number[],
    colArr: number[],
    vertIdx: number,
    faceNormal: THREE.Vector3,
    r: number,
    g: number,
    b: number
  ) => {
    const v = vertices[vertIdx];
    posArr.push(v.x - cx, v.y - cy, v.z - cz);

    if (v.round) {
      smoothNorm.set(0, 0, 0);
      const adj = vertFaces[vertIdx];
      for (let a = 0; a < adj.length; a++) {
        const adjN = faceNormals[adj[a]];
        if (adjN.dot(faceNormal) >= SMOOTH_CREASE_COS) {
          smoothNorm.add(adjN);
        }
      }
      if (smoothNorm.lengthSq() > 1e-8) {
        smoothNorm.normalize();
      } else {
        smoothNorm.copy(faceNormal);
      }
      normArr.push(smoothNorm.x, smoothNorm.y, smoothNorm.z);
    } else {
      normArr.push(faceNormal.x, faceNormal.y, faceNormal.z);
    }

    colArr.push(r, g, b);
  };

  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi];
    const fn = faceNormals[fi];

    // Deduplicate consecutive identical vertex indices
    const cleanIndices: number[] = [];
    for (let k = 0; k < face.indices.length; k++) {
      const vi = face.indices[k];
      if (vi < 0 || vi >= vertices.length) continue;
      const prev = cleanIndices[cleanIndices.length - 1];
      if (prev === undefined || prev !== vi) {
        cleanIndices.push(vi);
      }
    }
    if (
      cleanIndices.length > 2 &&
      cleanIndices[0] === cleanIndices[cleanIndices.length - 1]
    ) {
      cleanIndices.pop();
    }
    if (cleanIndices.length < 3) continue;

    // Programmatically remap pure green armor panels when a red or purple variant is requested
    let rr = face.r;
    let rg = face.g;
    let rb = face.b;
    if (colorVariant && rg > 40 && rg >= Math.max(rr, rb) * 1.8) {
      const greenLuma = rg;
      if (colorVariant === 'red') {
        rr = Math.min(255, Math.round(greenLuma * 1.82));
        rg = Math.round(greenLuma * 0.20);
        rb = Math.round(greenLuma * 0.30);
      } else {
        rr = Math.min(255, Math.round(greenLuma * 1.24));
        rg = Math.round(greenLuma * 0.38);
        rb = Math.min(255, Math.round(greenLuma * 1.65));
      }
    }

    // Convert sRGB 8-bit face color to linear GPU vertex color
    tmpColor.setRGB(rr / 255, rg / 255, rb / 255, THREE.SRGBColorSpace);
    const cr = tmpColor.r;
    const cg = tmpColor.g;
    const cb = tmpColor.b;

    const posArr = face.bright ? brtPos : stdPos;
    const normArr = face.bright ? brtNorm : stdNorm;
    const colArr = face.bright ? brtCol : stdCol;

    let tris: number[][];
    if (cleanIndices.length === 3) {
      tris = [[0, 1, 2]];
    } else {
      // Project N-gon onto orthonormal 2D plane perpendicular to face normal and ear-clip
      if (Math.abs(fn.y) < 0.9) {
        refAxis.set(0, 1, 0);
      } else {
        refAxis.set(1, 0, 0);
      }
      uAxis.crossVectors(refAxis, fn).normalize();
      vAxis.crossVectors(fn, uAxis).normalize();

      const origin = vertices[cleanIndices[0]];
      const contour2D: THREE.Vector2[] = new Array(cleanIndices.length);
      for (let k = 0; k < cleanIndices.length; k++) {
        const pt = vertices[cleanIndices[k]];
        const dx = pt.x - origin.x;
        const dy = pt.y - origin.y;
        const dz = pt.z - origin.z;
        contour2D[k] = new THREE.Vector2(
          dx * uAxis.x + dy * uAxis.y + dz * uAxis.z,
          dx * vAxis.x + dy * vAxis.y + dz * vAxis.z
        );
      }

      tris = THREE.ShapeUtils.triangulateShape(contour2D, []);
      if (tris.length === 0) {
        for (let k = 1; k < cleanIndices.length - 1; k++) {
          tris.push([0, k, k + 1]);
        }
      }
    }

    for (let t = 0; t < tris.length; t++) {
      let i0 = cleanIndices[tris[t][0]];
      let i1 = cleanIndices[tris[t][1]];
      let i2 = cleanIndices[tris[t][2]];

      // Enforce triangle winding matches outward face normal
      const p0 = vertices[i0];
      const p1 = vertices[i1];
      const p2 = vertices[i2];
      e1.set(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
      e2.set(p2.x - p0.x, p2.y - p0.y, p2.z - p0.z);
      triCross.crossVectors(e1, e2);
      if (triCross.dot(fn) < 0) {
        const swap = i1;
        i1 = i2;
        i2 = swap;
      }

      pushVertex(posArr, normArr, colArr, i0, fn, cr, cg, cb);
      pushVertex(posArr, normArr, colArr, i1, fn, cr, cg, cb);
      pushVertex(posArr, normArr, colArr, i2, fn, cr, cg, cb);
    }
  }

  const createGeo = (pos: number[], norm: number[], col: number[]) => {
    if (pos.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    return geo;
  };

  return {
    standardGeo: createGeo(stdPos, stdNorm, stdCol),
    brightGeo: createGeo(brtPos, brtNorm, brtCol),
  };
}

/**
 * Live animated instance of a parsed YSFlight .dnm aircraft model.
 */
export class DnmModelInstance {
  public readonly root: THREE.Group = new THREE.Group();
  public readonly cockpitCameraOffset: THREE.Vector3 = new THREE.Vector3(0, 0.28, 0.88);

  private readonly modelContainer: THREE.Group = new THREE.Group();
  private readonly nodes: DnmRuntimeNode[] = [];
  private readonly standardMat: THREE.MeshStandardMaterial;
  private readonly brightMat: THREE.MeshBasicMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly tempPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private wingSweepBlend = 0.25;
  private readonly parsedMeshCount: number;
  private readonly missingFilNames: string[] = [];
  private rawModelSize: [number, number, number] = [0, 0, 0];
  private appliedScale = 1;

  constructor(
    parsed: DnmParsedModel,
    targetMaxDimension: number = 5.4,
    colorVariant: DnmColorVariant | null = null
  ) {
    this.parsedMeshCount = parsed.meshes.size;
    this.root.add(this.modelContainer);

    this.standardMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });

    this.brightMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    const geoCache = new Map<
      string,
      { standardGeo: THREE.BufferGeometry | null; brightGeo: THREE.BufferGeometry | null }
    >();

    const buildFrameRecursive = (
      frameIndex: number,
      parentName: string | null,
      parentIndex: number | null,
      depth: number,
      parentGroup: THREE.Group,
      parentCnt: [number, number, number],
      visited: Set<number>
    ) => {
      if (visited.has(frameIndex)) return;
      const frame = parsed.frameList[frameIndex];
      if (!frame) return;
      visited.add(frameIndex);

      const nodeIndex = this.nodes.length;
      const group = new THREE.Group();
      group.name = frame.name;
      parentGroup.add(group);

      const meshGroup = new THREE.Group();
      meshGroup.name = `${frame.name}_mesh`;
      group.add(meshGroup);

      const nodeMeshes: THREE.Mesh[] = [];
      const meshData = parsed.meshes.get(frame.fil);
      if (frame.fil && !meshData && !this.missingFilNames.includes(frame.fil)) {
        this.missingFilNames.push(frame.fil);
      }
      if (meshData && meshData.faces.length > 0) {
        const cacheKey = `${frame.fil}|${frame.cnt[0]},${frame.cnt[1]},${frame.cnt[2]}`;
        let built = geoCache.get(cacheKey);
        if (!built) {
          built = buildPckGeometries(meshData, frame.cnt, colorVariant);
          geoCache.set(cacheKey, built);
          if (built.standardGeo) this.geometries.push(built.standardGeo);
          if (built.brightGeo) this.geometries.push(built.brightGeo);
        }

        if (built.standardGeo) {
          const m = new THREE.Mesh(built.standardGeo, this.standardMat);
          m.userData.dnmNodeIndex = nodeIndex;
          m.userData.dnmFrameName = frame.name;
          m.userData.dnmFil = frame.fil;
          meshGroup.add(m);
          nodeMeshes.push(m);
        }
        if (built.brightGeo) {
          const m = new THREE.Mesh(built.brightGeo, this.brightMat);
          m.userData.dnmNodeIndex = nodeIndex;
          m.userData.dnmFrameName = frame.name;
          m.userData.dnmFil = frame.fil;
          meshGroup.add(m);
          nodeMeshes.push(m);
        }
      }

      const basePos = new THREE.Vector3(
        frame.pos.x - parentCnt[0],
        frame.pos.y - parentCnt[1],
        frame.pos.z - parentCnt[2]
      );
      const baseQuat = dnmAnglesToQuaternion(frame.pos.h, frame.pos.p, frame.pos.b);

      const states: DnmRuntimeState[] = frame.states.map((s) => ({
        pos: new THREE.Vector3(s.x, s.y, s.z),
        quat: dnmAnglesToQuaternion(s.h, s.p, s.b),
        disp: s.disp,
        isFarHidden:
          Math.max(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)) >=
          FAR_HIDDEN_OFFSET_THRESHOLD,
      }));

      const filLower = frame.fil.toLowerCase();
      const nameLower = frame.name.toLowerCase();
      const isCockpit =
        filLower.startsWith('cok') ||
        filLower.includes('cockpit') ||
        filLower.includes('canop') ||
        nameLower.includes('cokpit');
      const hasWingTarget =
        filLower.includes('wing') ||
        nameLower.includes('wing') ||
        nameLower.includes('launcher') ||
        frame.childIndices.some((childIdx) => {
          const childFrame = parsed.frameList[childIdx];
          return childFrame ? childFrame.fil.toLowerCase().includes('wing') : false;
        });
      const sweepsInHeading =
        frame.states.length >= 2 && frame.states[0].h !== frame.states[1].h;
      const isVariableWing =
        frame.cla === 1 && states.length >= 2 && hasWingTarget && sweepsInHeading;
      const isFlameName =
        (filLower.includes('bur') ||
          filLower.includes('barn') ||
          filLower.includes('flame') ||
          filLower === 'ab.srf') &&
        !filLower.includes('nozz') &&
        !filLower.includes('nozle') &&
        !filLower.includes('nzl') &&
        !filLower.includes('engine') &&
        !filLower.includes('waist') &&
        !filLower.includes('arm');
      const isAfterburner = frame.cla === 2 || isFlameName;
      let allowBurnerScale = isFlameName;
      if (allowBurnerScale) {
        for (let m = 0; m < nodeMeshes.length; m++) {
          const geo = nodeMeshes[m].geometry;
          if (!geo.boundingSphere) geo.computeBoundingSphere();
          if (geo.boundingSphere && geo.boundingSphere.center.length() > 3.0) {
            allowBurnerScale = false;
            break;
          }
        }
      }

      // Upgrade actual flame burner meshes with our 3-layer volumetric GLSL plasma plume.
      // Connected-component grouping ensures combined twin-engine meshes (e.g. Kametaro ab.srf) get one plume per nozzle.
      const burnerPlumes: AfterburnerPlumeHandle[] = [];
      if (isFlameName && meshData && meshData.vertices.length > 0 && meshData.faces.length > 0 && nodeMeshes.length > 0) {
        const vCount = meshData.vertices.length;
        const parentUf = Int32Array.from({ length: vCount }, (_, idx) => idx);
        const findRoot = (a: number): number => {
          while (parentUf[a] !== a) {
            parentUf[a] = parentUf[parentUf[a]];
            a = parentUf[a];
          }
          return a;
        };
        const unionVerts = (a: number, b: number) => {
          const ra = findRoot(a);
          const rb = findRoot(b);
          if (ra !== rb) parentUf[rb] = ra;
        };

        for (let fi = 0; fi < meshData.faces.length; fi++) {
          const indices = meshData.faces[fi].indices;
          const first = indices[0];
          if (first === undefined || first < 0 || first >= vCount) continue;
          for (let k = 1; k < indices.length; k++) {
            const vk = indices[k];
            if (vk >= 0 && vk < vCount) unionVerts(first, vk);
          }
        }

        const compFaces = new Map<number, DnmFace[]>();
        for (let fi = 0; fi < meshData.faces.length; fi++) {
          const fc = meshData.faces[fi];
          const first = fc.indices.find((idx) => idx >= 0 && idx < vCount);
          if (first === undefined) continue;
          const root = findRoot(first);
          let list = compFaces.get(root);
          if (!list) {
            list = [];
            compFaces.set(root, list);
          }
          list.push(fc);
        }

        const [cx, cy, cz] = frame.cnt;
        let compOrder = 0;
        for (const facesGroup of compFaces.values()) {
          const compBox = new THREE.Box3();
          const pt = new THREE.Vector3();
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          let weightSum = 0;

          for (let fi = 0; fi < facesGroup.length; fi++) {
            const fc = facesGroup[fi];
            for (let k = 0; k < fc.indices.length; k++) {
              const v = meshData.vertices[fc.indices[k]];
              if (v) {
                pt.set(v.x - cx, v.y - cy, v.z - cz);
                compBox.expandByPoint(pt);
              }
            }
            const sat = Math.max(fc.r, fc.g, fc.b) - Math.min(fc.r, fc.g, fc.b);
            const w = (fc.bright ? 2.0 : 1.0) * (0.25 + sat / 255);
            rSum += fc.r * w;
            gSum += fc.g * w;
            bSum += fc.b * w;
            weightSum += w;
          }

          if (compBox.isEmpty()) continue;
          const sz = new THREE.Vector3();
          const ct = new THREE.Vector3();
          compBox.getSize(sz);
          compBox.getCenter(ct);
          const maxDim = Math.max(sz.x, sz.y, sz.z);
          const minDim = Math.min(sz.x, sz.y, sz.z);
          const isWideHousing = sz.x > 2.4 && sz.x > sz.z * 1.5 && sz.x > sz.y * 1.5;

          // Confirm it is an elongated jet plume (not a wide twin-engine mechanical housing)
          if (!isWideHousing && maxDim >= 0.85 && maxDim >= minDim * 1.1) {
            const dir = new THREE.Vector3(0, 0, -1);
            const rootPos = ct.clone();
            let radiusX = 0.35;
            let radiusY = 0.35;

            if (sz.y >= sz.z && sz.y >= sz.x) {
              const goPos = Math.abs(compBox.max.y) >= Math.abs(compBox.min.y);
              dir.set(0, goPos ? 1 : -1, 0);
              rootPos.y = goPos ? compBox.min.y : compBox.max.y;
              radiusX = Math.max(0.24, sz.x * 0.54);
              radiusY = Math.max(0.24, sz.z * 0.54);
            } else if (sz.x > sz.z && sz.x > sz.y) {
              const goPos = Math.abs(compBox.max.x) >= Math.abs(compBox.min.x);
              dir.set(goPos ? 1 : -1, 0, 0);
              rootPos.x = goPos ? compBox.min.x : compBox.max.x;
              radiusX = Math.max(0.24, sz.z * 0.54);
              radiusY = Math.max(0.24, sz.y * 0.54);
            } else {
              const goPos = Math.abs(compBox.max.z) >= Math.abs(compBox.min.z);
              dir.set(0, 0, goPos ? 1 : -1);
              rootPos.z = goPos ? compBox.min.z : compBox.max.z;
              radiusX = Math.max(0.24, sz.x * 0.54);
              radiusY = Math.max(0.24, sz.y * 0.54);
            }

            const palette =
              weightSum > 0
                ? getAfterburnerPaletteFromRgb(
                    rSum / weightSum,
                    gSum / weightSum,
                    bSum / weightSum
                  )
                : undefined;

            const plume = createAfterburnerPlume({
              radiusX,
              radiusY,
              length: maxDim * 1.12,
              palette,
              seed: (((nodeIndex + compOrder * 0.37) * 0.6180339) % 1.0),
            });
            plume.group.position.copy(rootPos);
            plume.group.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 0, -1),
              dir
            );
            meshGroup.add(plume.group);
            burnerPlumes.push(plume);
            compOrder++;
          }
        }

        if (burnerPlumes.length > 0) {
          // Hide legacy opaque low-poly flame faces in favor of the volumetric shader plume(s)
          for (let m = 0; m < nodeMeshes.length; m++) {
            nodeMeshes[m].visible = false;
          }
        }
      }

      const runtimeNode: DnmRuntimeNode = {
        index: nodeIndex,
        name: frame.name,
        nodeType: frame.nodeType,
        parentName,
        parentIndex,
        depth,
        childCount: frame.childIndices.length,
        fil: frame.fil,
        cla: frame.cla,
        rawPos: frame.pos,
        rawCnt: frame.cnt,
        rawStates: frame.states,
        vertexCount: meshData ? meshData.vertices.length : 0,
        faceCount: meshData ? meshData.faces.length : 0,
        group,
        meshGroup,
        meshes: nodeMeshes,
        basePos,
        baseQuat,
        baseDisp: frame.pos.disp,
        states,
        isCockpit,
        isVariableWing,
        isAfterburner,
        allowBurnerScale,
        burnerPlumes,
        visibilityOverride: null,
        activeStateIndex: null,
      };
      this.nodes.push(runtimeNode);

      group.position.copy(basePos);
      group.quaternion.copy(baseQuat);
      meshGroup.visible = frame.pos.disp;

      for (const childIdx of frame.childIndices) {
        buildFrameRecursive(
          childIdx,
          frame.name,
          nodeIndex,
          depth + 1,
          group,
          frame.cnt,
          visited
        );
      }
      visited.delete(frameIndex);
    };

    const visited = new Set<number>();
    for (const rootIdx of parsed.rootFrameIndices) {
      buildFrameRecursive(rootIdx, null, null, 0, this.modelContainer, [0, 0, 0], visited);
    }

    // Apply initial Fighter flight configuration before measuring bounds
    this.updateFlightState({
      isWrecked: false,
      isFiringGuns: false,
      bankAngle: 0,
      time: 0,
      cockpitHidden: false,
    });

    // Auto-normalize scale across heterogeneous Macross models (VF-1, VF-0, YF-19, YF-21, Queadluun-Rau)
    this.root.updateMatrixWorld(true);
    const fullBox = new THREE.Box3();
    const meshBox = new THREE.Box3();
    this.modelContainer.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.visible && !obj.userData.isAfterburnerPlume) {
        // Check ancestor visibility up to modelContainer
        let vis = true;
        let p: THREE.Object3D | null = obj.parent;
        while (p && p !== this.modelContainer) {
          if (!p.visible) {
            vis = false;
            break;
          }
          p = p.parent;
        }
        if (vis) {
          meshBox.setFromObject(obj);
          fullBox.union(meshBox);
        }
      }
    });

    if (!fullBox.isEmpty()) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      fullBox.getSize(size);
      fullBox.getCenter(center);

      const maxDim = Math.max(size.x, size.y, size.z, 1);
      const scale = THREE.MathUtils.clamp(targetMaxDimension / maxDim, 0.10, 0.34);
      this.rawModelSize = [size.x, size.y, size.z];
      this.appliedScale = scale;
      this.modelContainer.scale.setScalar(scale);

      // Recenter models whose pivot sits far off vertical/longitudinal center (e.g. Queadluun-Rau or VF-0)
      const offsetY = Math.abs(center.y) > 1.8 ? -center.y * scale : 0;
      const offsetZ = Math.abs(center.z) > 2.5 ? -center.z * scale : 0;
      this.modelContainer.position.set(0, offsetY, offsetZ);
      this.root.updateMatrixWorld(true);

      // Compute ideal 1st-person pilot eye offset in root space
      const cokBox = new THREE.Box3();
      for (const node of this.nodes) {
        if (node.isCockpit && node.meshGroup.visible) {
          meshBox.setFromObject(node.meshGroup);
          if (!meshBox.isEmpty()) cokBox.union(meshBox);
        }
      }

      if (!cokBox.isEmpty()) {
        const cokCenter = new THREE.Vector3();
        cokBox.getCenter(cokCenter);
        this.cockpitCameraOffset.set(
          0,
          cokBox.max.y - 0.03,
          cokCenter.z + (cokBox.max.z - cokBox.min.z) * 0.12
        );
      } else {
        // Models without a separate canopy mesh (VF-0, YF-19, YF-21, Queadluun-Rau):
        // position cleanly just above the upper forward spine / visor so there is no fuselage clipping
        const scaledMaxY = fullBox.max.y * scale + offsetY;
        const scaledMaxZ = fullBox.max.z * scale + offsetZ;
        const isTallMecha = size.y > size.z * 1.2;
        if (isTallMecha) {
          this.cockpitCameraOffset.set(0, scaledMaxY * 0.65, scaledMaxZ + 0.15);
        } else {
          this.cockpitCameraOffset.set(0, scaledMaxY * 0.55 + 0.12, scaledMaxZ * 0.42);
        }
      }
    }
  }

  public setWireframe(wireframe: boolean) {
    this.standardMat.wireframe = wireframe;
    this.brightMat.wireframe = wireframe;
  }

  public getPartInfos(): DnmPartInfo[] {
    this.root.updateMatrixWorld(true);
    const invModelMatrix = new THREE.Matrix4().copy(this.modelContainer.matrixWorld).invert();
    const relMatrix = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    const RAD2DEG = 180 / Math.PI;
    const cleanZero = (n: number) => (Math.abs(n) < 0.005 ? 0 : n);

    const quatToDnmHpbDeg = (q: THREE.Quaternion): [number, number, number] => {
      tmpEuler.setFromQuaternion(q, 'YXZ');
      return [
        cleanZero(tmpEuler.y * RAD2DEG),
        cleanZero(-tmpEuler.x * RAD2DEG),
        cleanZero(-tmpEuler.z * RAD2DEG),
      ];
    };

    return this.nodes.map((node) => {
      relMatrix.multiplyMatrices(invModelMatrix, node.group.matrixWorld);
      relMatrix.decompose(tmpPos, tmpQuat, tmpScale);

      return {
        index: node.index,
        name: node.name,
        nodeType: node.nodeType,
        parentName: node.parentName,
        parentIndex: node.parentIndex,
        depth: node.depth,
        childCount: node.childCount,
        fil: node.fil,
        cla: node.cla,
        stateCount: node.states.length,
        visible: this.isNodeHierarchyVisible(node),
        visibilityOverride: node.visibilityOverride,
        hasGeometry: node.meshes.length > 0,
        vertexCount: node.vertexCount,
        faceCount: node.faceCount,
        isCockpit: node.isCockpit,
        isVariableWing: node.isVariableWing,
        isAfterburner: node.isAfterburner,
        pos: node.rawPos,
        cnt: node.rawCnt,
        states: node.rawStates,
        activeStateIndex: node.activeStateIndex,
        activeState:
          node.activeStateIndex !== null ? node.rawStates[node.activeStateIndex] ?? null : null,
        localPos: [
          cleanZero(node.group.position.x),
          cleanZero(node.group.position.y),
          cleanZero(node.group.position.z),
        ],
        localRotDeg: quatToDnmHpbDeg(node.group.quaternion),
        modelPos: [cleanZero(tmpPos.x), cleanZero(tmpPos.y), cleanZero(tmpPos.z)],
        modelRotDeg: quatToDnmHpbDeg(tmpQuat),
      };
    });
  }

  public getModelStats(): DnmModelStats {
    let totalFaces = 0;
    let visibleFaces = 0;
    let totalVertices = 0;
    let hasCockpit = false;
    let variableWingCount = 0;
    let afterburnerCount = 0;
    let thrustVectorCount = 0;

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      totalFaces += n.faceCount;
      totalVertices += n.vertexCount;
      if (this.isNodeHierarchyVisible(n)) visibleFaces += n.faceCount;
      if (n.isCockpit) hasCockpit = true;
      if (n.isVariableWing) variableWingCount++;
      if (n.isAfterburner) afterburnerCount++;
      if ((n.cla === 6 || n.cla === 7) && n.states.length >= 3) thrustVectorCount++;
    }

    return {
      totalFaces,
      visibleFaces,
      totalVertices,
      frameCount: this.nodes.length,
      meshCount: this.parsedMeshCount,
      missingFilNames: [...this.missingFilNames],
      rawSize: [...this.rawModelSize] as [number, number, number],
      appliedScale: this.appliedScale,
      hasCockpit,
      variableWingCount,
      afterburnerCount,
      thrustVectorCount,
    };
  }

  public getPartMeshes(nodeIndex: number): THREE.Mesh[] {
    const node = this.nodes[nodeIndex];
    return node ? node.meshes : [];
  }

  public getSubtreeNodeIndices(nodeIndex: number): number[] {
    if (nodeIndex < 0 || nodeIndex >= this.nodes.length) return [];
    const included = new Set<number>([nodeIndex]);
    const result: number[] = [nodeIndex];
    for (let i = nodeIndex + 1; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.parentIndex !== null && included.has(n.parentIndex)) {
        included.add(n.index);
        result.push(n.index);
      }
    }
    return result;
  }

  private isNodeHierarchyVisible(node: DnmRuntimeNode): boolean {
    if (!node.meshGroup.visible) return false;
    let cur: DnmRuntimeNode | undefined = node;
    while (cur) {
      if (!cur.group.visible) return false;
      cur = cur.parentIndex !== null ? this.nodes[cur.parentIndex] : undefined;
    }
    return true;
  }

  public getSubtreeMeshes(nodeIndex: number, visibleOnly: boolean = true): THREE.Mesh[] {
    const indices = this.getSubtreeNodeIndices(nodeIndex);
    const meshes: THREE.Mesh[] = [];
    for (let i = 0; i < indices.length; i++) {
      const node = this.nodes[indices[i]];
      if (visibleOnly && !this.isNodeHierarchyVisible(node)) continue;
      for (let m = 0; m < node.meshes.length; m++) {
        meshes.push(node.meshes[m]);
      }
    }
    return meshes;
  }

  public getAllMeshes(): THREE.Mesh[] {
    const result: THREE.Mesh[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (!this.isNodeHierarchyVisible(node)) continue;
      for (let m = 0; m < node.meshes.length; m++) {
        result.push(node.meshes[m]);
      }
    }
    return result;
  }

  public setPartVisibilityOverride(
    nodeIndex: number,
    visible: boolean | null,
    includeDescendants: boolean = false
  ) {
    const node = this.nodes[nodeIndex];
    if (!node) return;
    if (includeDescendants) {
      const indices = this.getSubtreeNodeIndices(nodeIndex);
      for (let i = 0; i < indices.length; i++) {
        this.nodes[indices[i]].visibilityOverride = visible;
      }
    } else {
      node.visibilityOverride = visible;
    }
  }

  public clearVisibilityOverrides() {
    for (let i = 0; i < this.nodes.length; i++) {
      this.nodes[i].visibilityOverride = null;
    }
  }

  /**
   * Applies a diagnostic pose mode (used by the Model Viewer) and enforces any per-part
   * visibility overrides or "show hidden parts" toggles.
   */
  public applyInspectionPose(
    mode: DnmPoseOverrideMode,
    showHiddenParts: boolean,
    isolatedNodeIndex: number | null = null
  ) {
    if (mode === 'flight') {
      this.updateFlightState({
        isWrecked: false,
        isFiringGuns: false,
        bankAngle: 0,
        time: 0,
        cockpitHidden: false,
      });
    } else {
      for (let i = 0; i < this.nodes.length; i++) {
        const node = this.nodes[i];
        node.meshGroup.scale.set(1, 1, 1);

        if (mode === 'raw-pos' || node.states.length === 0) {
          node.activeStateIndex = null;
          node.group.visible = true;
          node.group.position.copy(node.basePos);
          node.group.quaternion.copy(node.baseQuat);
          node.meshGroup.visible = node.baseDisp;
        } else {
          const desiredIdx = mode === 'sta-0' ? 0 : mode === 'sta-1' ? 1 : 2;
          const clampedIdx = Math.min(desiredIdx, node.states.length - 1);
          const st = node.states[clampedIdx];
          node.activeStateIndex = clampedIdx;
          node.group.quaternion.copy(node.baseQuat).multiply(st.quat);
          if (st.isFarHidden) {
            // Keep hidden subtree anchored at basePos so Focus/Show Hidden never jumps 100k units away
            node.group.position.copy(node.basePos);
            node.group.visible = false;
            node.meshGroup.visible = false;
          } else {
            node.group.visible = true;
            // YSFlight rigid matrix order: T(pos - parent.cnt) * R(pos.hpb) * T(sta.xyz) * R(sta.hpb)
            this.tempPos.copy(st.pos).applyQuaternion(node.baseQuat);
            node.group.position.copy(node.basePos).add(this.tempPos);
            node.meshGroup.visible = st.disp;
          }
        }
      }
    }

    const isolatedSubtree =
      isolatedNodeIndex !== null ? new Set(this.getSubtreeNodeIndices(isolatedNodeIndex)) : null;
    const isolatedAncestors = new Set<number>();
    if (isolatedNodeIndex !== null) {
      let anc = this.nodes[isolatedNodeIndex]?.parentIndex ?? null;
      while (anc !== null) {
        isolatedAncestors.add(anc);
        anc = this.nodes[anc]?.parentIndex ?? null;
      }
    }

    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (isolatedSubtree !== null) {
        // Isolating a LIN or parent container keeps its entire subtree and ancestor chain visible
        node.group.visible = isolatedSubtree.has(node.index) || isolatedAncestors.has(node.index);
        node.meshGroup.visible = isolatedSubtree.has(node.index);
      } else if (node.visibilityOverride !== null) {
        if (node.visibilityOverride) {
          let cur: DnmRuntimeNode | undefined = node;
          while (cur) {
            cur.group.visible = true;
            cur = cur.parentIndex !== null ? this.nodes[cur.parentIndex] : undefined;
          }
        }
        node.meshGroup.visible = node.visibilityOverride;
      } else if (showHiddenParts) {
        node.group.visible = true;
        node.meshGroup.visible = true;
      }
    }

    this.root.updateMatrixWorld(true);
  }

  public updateFlightState(state: DnmFlightState) {
    // Variable-sweep wings: sweep further back during gun attack / hard banking, open slightly in cruise
    const targetSweep = state.isFiringGuns
      ? 0.05
      : THREE.MathUtils.clamp(0.45 - Math.abs(state.bankAngle) * 0.28, 0.08, 0.45);
    this.wingSweepBlend += (targetSweep - this.wingSweepBlend) * 0.08;

    const burnerFlicker =
      0.92 + Math.sin(state.time * 32) * 0.1 + Math.cos(state.time * 47) * 0.05;
    const burnerThrottle = state.isFiringGuns
      ? 1.32
      : 0.96 + Math.min(0.28, Math.abs(state.bankAngle) * 0.25);
    const thrustVecFactor = THREE.MathUtils.clamp(state.bankAngle / 1.1, -1, 1);

    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      const states = node.states;

      if (states.length === 0) {
        node.activeStateIndex = null;
        node.group.visible = true;
        node.group.position.copy(node.basePos);
        node.group.quaternion.copy(node.baseQuat);
        const visible =
          node.baseDisp &&
          !(state.cockpitHidden && node.isCockpit) &&
          !(state.isWrecked && node.burnerPlumes.length > 0);
        node.meshGroup.visible = visible;
        if (visible && node.burnerPlumes.length > 0) {
          for (let p = 0; p < node.burnerPlumes.length; p++) {
            node.burnerPlumes[p].update(state.time, burnerThrottle);
          }
        }
        continue;
      }

      if (node.isVariableWing) {
        // Variable-geometry wings: interpolate smoothly between STA[0] (swept) and STA[1] (unswept)
        node.activeStateIndex = this.wingSweepBlend >= 0.5 ? 1 : 0;
        node.group.visible = !(states[0].isFarHidden || states[1].isFarHidden);
        this.tempPos
          .lerpVectors(states[0].pos, states[1].pos, this.wingSweepBlend)
          .applyQuaternion(node.baseQuat);
        this.tempQuat.slerpQuaternions(
          states[0].quat,
          states[1].quat,
          this.wingSweepBlend
        );
        node.group.position.copy(node.basePos).add(this.tempPos);
        node.group.quaternion.copy(node.baseQuat).multiply(this.tempQuat);
        node.meshGroup.visible =
          node.group.visible && states[0].disp && !(state.cockpitHidden && node.isCockpit);
      } else if (node.cla === 2 && states.length >= 2) {
        // Afterburners: STA[1] when flying, STA[0] (hidden) when wrecked
        const idx = state.isWrecked ? 0 : 1;
        const st = states[idx];
        node.activeStateIndex = idx;
        node.group.quaternion.copy(node.baseQuat).multiply(st.quat);
        if (st.isFarHidden) {
          node.group.position.copy(node.basePos);
          node.group.visible = false;
          node.meshGroup.visible = false;
        } else {
          node.group.visible = true;
          this.tempPos.copy(st.pos).applyQuaternion(node.baseQuat);
          node.group.position.copy(node.basePos).add(this.tempPos);
          node.meshGroup.visible = st.disp;
        }
        if (node.meshGroup.visible && node.burnerPlumes.length > 0) {
          node.meshGroup.scale.set(1, 1, 1);
          for (let p = 0; p < node.burnerPlumes.length; p++) {
            node.burnerPlumes[p].update(state.time, burnerThrottle);
          }
        } else if (node.meshGroup.visible && node.allowBurnerScale) {
          const thrustBoost = state.isFiringGuns ? 1.25 : 1.0;
          node.meshGroup.scale.set(
            burnerFlicker,
            burnerFlicker,
            burnerFlicker * thrustBoost
          );
        } else {
          node.meshGroup.scale.set(1, 1, 1);
        }
      } else if ((node.cla === 6 || node.cla === 7) && states.length >= 3) {
        // Thrust-vectoring nozzles: blend between neutral STA[0] and STA[1]/STA[2]
        const targetIdx = thrustVecFactor >= 0 ? 1 : 2;
        const stTarget = states[targetIdx];
        const t = Math.abs(thrustVecFactor) * 0.7;
        node.activeStateIndex = t > 0.05 ? targetIdx : 0;
        node.group.visible = !(states[0].isFarHidden || stTarget.isFarHidden);
        this.tempPos
          .lerpVectors(states[0].pos, stTarget.pos, t)
          .applyQuaternion(node.baseQuat);
        this.tempQuat.slerpQuaternions(states[0].quat, stTarget.quat, t);
        node.group.position.copy(node.basePos).add(this.tempPos);
        node.group.quaternion.copy(node.baseQuat).multiply(this.tempQuat);
        node.meshGroup.visible =
          node.group.visible && states[0].disp && !(state.cockpitHidden && node.isCockpit);
      } else {
        // Fighter / flight state (STA[0]): landing gear retracted, Fighter mode pose
        const st = states[0];
        node.activeStateIndex = 0;
        node.group.quaternion.copy(node.baseQuat).multiply(st.quat);
        if (st.isFarHidden) {
          // YSFlight hide-by-far-offset sentinel: hide this node & its entire child subtree in place
          node.group.position.copy(node.basePos);
          node.group.visible = false;
          node.meshGroup.visible = false;
        } else {
          node.group.visible = true;
          this.tempPos.copy(st.pos).applyQuaternion(node.baseQuat);
          node.group.position.copy(node.basePos).add(this.tempPos);
          const visible =
            st.disp &&
            !(state.cockpitHidden && node.isCockpit) &&
            !(state.isWrecked && node.burnerPlumes.length > 0);
          node.meshGroup.visible = visible;
          if (visible && node.burnerPlumes.length > 0) {
            for (let p = 0; p < node.burnerPlumes.length; p++) {
              node.burnerPlumes[p].update(state.time, burnerThrottle);
            }
          }
        }
      }
    }
  }

  public dispose() {
    for (const node of this.nodes) {
      for (let p = 0; p < node.burnerPlumes.length; p++) {
        node.burnerPlumes[p].dispose();
      }
    }
    for (const geo of this.geometries) {
      geo.dispose();
    }
    this.standardMat.dispose();
    this.brightMat.dispose();
  }
}

const parsedDnmCache = new Map<string, Promise<DnmParsedModel>>();

/**
 * Fetches and parses a YSFlight .dnm file with in-memory caching so multiple jets
 * sharing the same airframe never re-fetch or re-parse the text.
 */
export function loadParsedDnm(url: string): Promise<DnmParsedModel> {
  const { baseUrl } = parseDnmUrlVariant(url);
  let cached = parsedDnmCache.get(baseUrl);
  if (!cached) {
    cached = fetch(baseUrl).then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load DNM model "${baseUrl}" (${res.status})`);
      }
      const contentType = res.headers.get('content-type') || '';
      if (/text\/html/i.test(contentType)) {
        throw new Error(`DNM model "${baseUrl}" not found`);
      }
      const text = await res.text();
      const head = text.trimStart();
      if (!head.startsWith('DYNAMODEL') && !head.startsWith('SURF')) {
        throw new Error(`Invalid DNM header in "${baseUrl}"`);
      }
      const parsed = parseDnmText(text);
      if (parsed.meshes.size === 0 && parsed.frames.size === 0) {
        throw new Error(`Empty DNM model "${baseUrl}"`);
      }
      return parsed;
    });
    parsedDnmCache.set(baseUrl, cached);
  }
  return cached;
}

export async function createDnmModelInstance(
  url: string,
  targetMaxDimension: number = 5.4
): Promise<DnmModelInstance> {
  const { baseUrl, colorVariant } = parseDnmUrlVariant(url);
  const parsed = await loadParsedDnm(baseUrl);
  return new DnmModelInstance(parsed, targetMaxDimension, colorVariant);
}

export function createDnmModelInstanceFromText(
  text: string,
  targetMaxDimension: number = 5.4
): DnmModelInstance {
  const parsed = parseDnmText(text);
  if (parsed.meshes.size === 0 || parsed.frames.size === 0) {
    throw new Error('No valid YSFlight DNM/SRF geometry found in this file.');
  }
  return new DnmModelInstance(parsed, targetMaxDimension);
}
