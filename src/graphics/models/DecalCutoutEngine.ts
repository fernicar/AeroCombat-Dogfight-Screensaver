import * as THREE from 'three';

export interface DecalCutoutOptions {
  /** Enable corner-seeded edge flood-fill background transparency (default true) */
  removeBackground?: boolean;
  /** RGB distance tolerance for background flood fill (0..140, default 46) */
  tolerance?: number;
  /** Anti-aliased soft edge transition width beyond tolerance (default 20) */
  feather?: number;
  /** Crop tightly around visible alpha pixels with small margin (default true) */
  autoCrop?: boolean;
  /** Add a subtle die-cut vinyl sticker outline around foreground silhouette ('none' | 'white' | 'dark') */
  outlineMode?: 'none' | 'white' | 'dark';
  /** Maximum output canvas side resolution in pixels after cropping (default 1024) */
  maxDimension?: number;
}

/**
 * Loads an image URL or data URL into an HTMLImageElement cleanly.
 */
export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img)
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error(`Failed to decode decal image: ${src.slice(0, 80)}`));
    img.src = src;
  });
}

/**
 * Checks if an ImageData already has meaningful transparency around its edges.
 */
function hasMeaningfulTransparency(data: Uint8ClampedArray, w: number, h: number): boolean {
  let transparentCount = 0;
  const stepX = Math.max(1, Math.floor(w / 24));
  const stepY = Math.max(1, Math.floor(h / 24));
  for (let x = 0; x < w; x += stepX) {
    if (data[(x * 4) + 3] < 235) transparentCount++;
    if (data[(((h - 1) * w + x) * 4) + 3] < 235) transparentCount++;
  }
  for (let y = 0; y < h; y += stepY) {
    if (data[(y * w * 4) + 3] < 235) transparentCount++;
    if (data[((y * w + w - 1) * 4) + 3] < 235) transparentCount++;
  }
  return transparentCount >= 8;
}

/**
 * Estimates background color by sampling the 4 corners (`3x3` patches).
 * Returns null if corners are highly inconsistent (meaning image is full-bleed artwork).
 */
function sampleUniformCornerBackground(
  data: Uint8ClampedArray,
  w: number,
  h: number
): [number, number, number] | null {
  const corners = [
    [0, 0],
    [Math.max(0, w - 3), 0],
    [0, Math.max(0, h - 3)],
    [Math.max(0, w - 3), Math.max(0, h - 3)],
  ];

  const samples: [number, number, number][] = [];
  for (const [cx, cy] of corners) {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        const px = Math.min(w - 1, cx + dx);
        const py = Math.min(h - 1, cy + dy);
        const i = (py * w + px) * 4;
        if (data[i + 3] > 200) {
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
          cnt++;
        }
      }
    }
    if (cnt > 0) {
      samples.push([sr / cnt, sg / cnt, sb / cnt]);
    }
  }

  if (samples.length < 3) return null;

  let avgR = 0;
  let avgG = 0;
  let avgB = 0;
  for (const [r, g, b] of samples) {
    avgR += r;
    avgG += g;
    avgB += b;
  }
  avgR /= samples.length;
  avgG /= samples.length;
  avgB /= samples.length;

  // Require at least 3 corners to match closely so full-bleed photos aren't shredded
  let matching = 0;
  for (const [r, g, b] of samples) {
    if (Math.hypot(r - avgR, g - avgG, b - avgB) < 48) {
      matching++;
    }
  }
  if (matching < 3) return null;

  return [Math.round(avgR), Math.round(avgG), Math.round(avgB)];
}

/**
 * Processes an uploaded or AI-generated image onto an HTMLCanvasElement:
 * 1) Corner-seeded BFS flood-fill transparency removal (preserves enclosed internal whites!)
 * 2) Edge anti-aliasing + background halo defringe
 * 3) Optional tight-crop around non-transparent pixels
 * 4) Optional die-cut vinyl outline around the silhouette
 */
export function cutoutImageToDecalCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  options?: DecalCutoutOptions
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const removeBg = options?.removeBackground ?? true;
  const tolerance = options?.tolerance ?? 46;
  const feather = options?.feather ?? 22;
  const autoCrop = options?.autoCrop ?? true;
  const outlineMode = options?.outlineMode ?? 'none';
  const maxDim = options?.maxDimension ?? 1024;

  const rawW =
    source instanceof HTMLImageElement
      ? source.naturalWidth || source.width
      : source.width;
  const rawH =
    source instanceof HTMLImageElement
      ? source.naturalHeight || source.height
      : source.height;
  if (rawW <= 0 || rawH <= 0) return null;

  // Fast path: no pixel analysis/crop/outline needed -> draw directly at final downscaled size
  if (!removeBg && !autoCrop && outlineMode === 'none') {
    const outScale = Math.min(1, maxDim / Math.max(rawW, rawH));
    const outW = Math.max(8, Math.round(rawW * outScale));
    const outH = Math.max(8, Math.round(rawH * outScale));
    const directCanvas = document.createElement('canvas');
    directCanvas.width = outW;
    directCanvas.height = outH;
    const dCtx = directCanvas.getContext('2d');
    if (!dCtx) return null;
    dCtx.clearRect(0, 0, outW, outH);
    dCtx.imageSmoothingEnabled = true;
    dCtx.imageSmoothingQuality = 'high';
    dCtx.drawImage(source, 0, 0, outW, outH);
    return directCanvas;
  }

  // Work at full native resolution (up to a safe 4096px memory ceiling) so crop runs BEFORE downscale
  const workScale = Math.min(1, 4096 / Math.max(rawW, rawH));
  const w = Math.max(8, Math.round(rawW * workScale));
  const h = Math.max(8, Math.round(rawH * workScale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Step 1: Flood-fill cutout at native resolution if solid background & no existing alpha mask
  if (removeBg && !hasMeaningfulTransparency(data, w, h)) {
    const bg = sampleUniformCornerBackground(data, w, h);
    if (bg) {
      const [bgR, bgG, bgB] = bg;
      const total = w * h;
      // 0 = unvisited, 1 = background, 2 = checked foreground
      const bgMask = new Uint8Array(total);
      const queue = new Int32Array(total);
      let head = 0;
      let tail = 0;

      const tryEnqueue = (px: number, py: number) => {
        const idx = py * w + px;
        if (bgMask[idx] !== 0) return;
        const p = idx * 4;
        const dist = Math.hypot(data[p] - bgR, data[p + 1] - bgG, data[p + 2] - bgB);
        if (dist <= tolerance) {
          bgMask[idx] = 1;
          queue[tail++] = idx;
        } else {
          bgMask[idx] = 2;
        }
      };

      for (let x = 0; x < w; x++) {
        tryEnqueue(x, 0);
        tryEnqueue(x, h - 1);
      }
      for (let y = 1; y < h - 1; y++) {
        tryEnqueue(0, y);
        tryEnqueue(w - 1, y);
      }

      while (head < tail) {
        const idx = queue[head++];
        const px = idx % w;
        const py = (idx - px) / w;
        if (px > 0) tryEnqueue(px - 1, py);
        if (px + 1 < w) tryEnqueue(px + 1, py);
        if (py > 0) tryEnqueue(px, py - 1);
        if (py + 1 < h) tryEnqueue(px, py + 1);
      }

      // Clear flood-reached background and softly feather/defringe immediate neighbor ring
      const softLimit = tolerance + Math.max(1, feather);
      for (let i = 0; i < total; i++) {
        if (bgMask[i] === 1) {
          data[i * 4 + 3] = 0;
          continue;
        }
        const px = i % w;
        const py = (i - px) / w;
        const touchesBg =
          (px > 0 && bgMask[i - 1] === 1) ||
          (px + 1 < w && bgMask[i + 1] === 1) ||
          (py > 0 && bgMask[i - w] === 1) ||
          (py + 1 < h && bgMask[i + w] === 1);
        if (touchesBg) {
          const p = i * 4;
          const dist = Math.hypot(data[p] - bgR, data[p + 1] - bgG, data[p + 2] - bgB);
          if (dist < softLimit) {
            const alphaFrac = Math.max(0, Math.min(1, (dist - tolerance) / Math.max(1, feather)));
            data[p + 3] = Math.round(data[p + 3] * alphaFrac);
          }
        }
      }

      ctx.putImageData(imgData, 0, 0);
    }
  }

  // Step 2: Tight crop around opaque silhouette at native resolution BEFORE downscaling
  let minX = 0;
  let minY = 0;
  let maxX = w - 1;
  let maxY = h - 1;

  if (autoCrop) {
    let foundMinX = w;
    let foundMinY = h;
    let foundMaxX = -1;
    let foundMaxY = -1;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 18) {
          if (x < foundMinX) foundMinX = x;
          if (y < foundMinY) foundMinY = y;
          if (x > foundMaxX) foundMaxX = x;
          if (y > foundMaxY) foundMaxY = y;
        }
      }
    }

    if (foundMaxX >= foundMinX && foundMaxY >= foundMinY) {
      const bw = foundMaxX - foundMinX + 1;
      const bh = foundMaxY - foundMinY + 1;
      const pad = Math.max(6, Math.round(Math.max(bw, bh) * 0.04));
      minX = Math.max(0, foundMinX - pad);
      minY = Math.max(0, foundMinY - pad);
      maxX = Math.min(w - 1, foundMaxX + pad);
      maxY = Math.min(h - 1, foundMaxY + pad);
    }
  }

  const cropW = Math.max(8, maxX - minX + 1);
  const cropH = Math.max(8, maxY - minY + 1);

  // Step 3: Downscale cropped bounds so the longest output dimension fits maxDim (e.g. 1024px)
  const outScale = Math.min(1, maxDim / Math.max(cropW, cropH));
  const outW = Math.max(8, Math.round(cropW * outScale));
  const outH = Math.max(8, Math.round(cropH * outScale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return workCanvas;

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';

  // Step 4: Optional die-cut sticker outline via radial silhouette stamp behind foreground
  if (outlineMode !== 'none') {
    const strokeRadius = Math.max(2, Math.round(Math.max(outW, outH) * 0.009));
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = outW;
    maskCanvas.height = outH;
    const mCtx = maskCanvas.getContext('2d');
    if (mCtx) {
      mCtx.imageSmoothingEnabled = true;
      mCtx.imageSmoothingQuality = 'high';
      mCtx.drawImage(workCanvas, minX, minY, cropW, cropH, 0, 0, outW, outH);
      mCtx.globalCompositeOperation = 'source-in';
      mCtx.fillStyle = outlineMode === 'white' ? '#f8fafc' : '#0f172a';
      mCtx.fillRect(0, 0, outW, outH);

      const dirs = 12;
      for (let i = 0; i < dirs; i++) {
        const a = (i / dirs) * Math.PI * 2;
        outCtx.drawImage(
          maskCanvas,
          Math.cos(a) * strokeRadius,
          Math.sin(a) * strokeRadius
        );
      }
    }
  }

  outCtx.drawImage(workCanvas, minX, minY, cropW, cropH, 0, 0, outW, outH);
  return outCanvas;
}

export function createDecalTextureFromCanvas(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
