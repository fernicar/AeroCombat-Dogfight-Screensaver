import * as THREE from 'three';

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let h =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function periodicValueNoise3D(
  x: number,
  y: number,
  z: number,
  period: number,
  seed: number
): number {
  const px = x * period;
  const py = y * period;
  const pz = z * period;

  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);

  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const x0 = ((ix % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const z0 = ((iz % period) + period) % period;
  const z1 = (z0 + 1) % period;

  const c000 = hash3(x0, y0, z0, seed);
  const c100 = hash3(x1, y0, z0, seed);
  const c010 = hash3(x0, y1, z0, seed);
  const c110 = hash3(x1, y1, z0, seed);
  const c001 = hash3(x0, y0, z1, seed);
  const c101 = hash3(x1, y0, z1, seed);
  const c011 = hash3(x0, y1, z1, seed);
  const c111 = hash3(x1, y1, z1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;

  const y00 = x00 + (x10 - x00) * uy;
  const y01 = x01 + (x11 - x01) * uy;

  return y00 + (y01 - y00) * uz;
}

function buildWorleyGrid(cells: number, seed: number): Float32Array {
  const pts = new Float32Array(cells * cells * cells * 3);
  let ptr = 0;
  for (let z = 0; z < cells; z++) {
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        pts[ptr++] = hash3(x, y, z, seed);
        pts[ptr++] = hash3(x, y, z, seed + 17);
        pts[ptr++] = hash3(x, y, z, seed + 37);
      }
    }
  }
  return pts;
}

function samplePeriodicWorley3D(
  x: number,
  y: number,
  z: number,
  cells: number,
  pts: Float32Array
): number {
  const px = x * cells;
  const py = y * cells;
  const pz = z * cells;

  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);

  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;

  let minDistSq = 10.0;
  const cellsSq = cells * cells;

  for (let dz = -1; dz <= 1; dz++) {
    let nz = iz + dz;
    if (nz < 0) nz += cells;
    else if (nz >= cells) nz -= cells;
    const zBase = nz * cellsSq;

    for (let dy = -1; dy <= 1; dy++) {
      let ny = iy + dy;
      if (ny < 0) ny += cells;
      else if (ny >= cells) ny -= cells;
      const yBase = zBase + ny * cells;

      for (let dx = -1; dx <= 1; dx++) {
        let nx = ix + dx;
        if (nx < 0) nx += cells;
        else if (nx >= cells) nx -= cells;

        const pIdx = (yBase + nx) * 3;
        const ox = dx + pts[pIdx] - fx;
        const oy = dy + pts[pIdx + 1] - fy;
        const oz = dz + pts[pIdx + 2] - fz;
        const d2 = ox * ox + oy * oy + oz * oz;
        if (d2 < minDistSq) minDistSq = d2;
      }
    }
  }

  // Inverted cellular distance -> puffy cauliflower cumulus billows in [0, 1]
  return Math.max(0, 1.0 - Math.sqrt(minDistSq));
}

/**
 * Generates a tileable 3D Perlin-Worley Data3DTexture for hardware-trilinear
 * volumetric cloud raymarching (inspired by Horizon Zero Dawn / MSFS clouds).
 * - R: Macro 3D smooth FBM
 * - G: Low-frequency inverted 3D Worley cumulus domes
 * - B: High-frequency inverted 3D Worley edge erosion detail
 * - A: Pre-blended Perlin-Worley cumulus base density
 */
export function createVolumetricCloudNoise3D(size: number = 48): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4);
  const worleyLowPts = buildWorleyGrid(5, 101);
  const worleyHighPts = buildWorleyGrid(10, 211);

  const invSize = 1.0 / size;
  let ptr = 0;

  for (let z = 0; z < size; z++) {
    const fz = z * invSize;
    for (let y = 0; y < size; y++) {
      const fy = y * invSize;
      for (let x = 0; x < size; x++) {
        const fx = x * invSize;

        // 2-octave periodic smooth 3D FBM
        const fbm =
          periodicValueNoise3D(fx, fy, fz, 4, 13) * 0.67 +
          periodicValueNoise3D(fx, fy, fz, 8, 59) * 0.33;

        // 3D Worley billowing cumulus puffs at 2 octaves
        const wLow = samplePeriodicWorley3D(fx, fy, fz, 5, worleyLowPts);
        const wHigh = samplePeriodicWorley3D(fx, fy, fz, 10, worleyHighPts);

        // Pre-combined Perlin-Worley base density (smooth remap)
        const baseDensity = Math.max(0, Math.min(1, fbm * 0.58 + wLow * 0.52 - 0.08));

        data[ptr++] = Math.round(fbm * 255);
        data[ptr++] = Math.round(wLow * 255);
        data[ptr++] = Math.round(wHigh * 255);
        data[ptr++] = Math.round(baseDensity * 255);
      }
    }
  }

  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
