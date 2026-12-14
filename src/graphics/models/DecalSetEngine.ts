import * as THREE from 'three';
import {
  cutoutImageToDecalCanvas,
  createDecalTextureFromCanvas,
  DecalCutoutOptions,
  loadImageElement,
} from './DecalCutoutEngine';

export type DecalSlot = 'nose' | 'upper' | 'under' | 'tail' | 'tail-l' | 'tail-r';

export const DECAL_SLOTS: DecalSlot[] = ['nose', 'upper', 'under', 'tail', 'tail-l', 'tail-r'];

export interface ParsedDecalFile {
  fileName: string;
  setId: string;
  setName: string;
  slot: DecalSlot;
}

export interface DecalSlotAsset {
  fileName: string;
  slot: DecalSlot;
  source: 'builtin' | 'disk' | 'local';
  url: string;
  needsCutout: boolean;
  cutoutOptions?: DecalCutoutOptions;
  subtitle?: string;
}

export interface DecalSetDefinition {
  id: string;
  name: string;
  source: 'builtin' | 'disk' | 'local';
  slots: Partial<Record<DecalSlot, DecalSlotAsset>>;
}

export interface ResolvedDecalSetTextures {
  setId: string;
  upperTex: THREE.Texture | null;
  underTex: THREE.Texture | null;
  noseTex: THREE.Texture | null;
  tailLeftTex: THREE.Texture | null;
  tailRightTex: THREE.Texture | null;
  hasAnyDecal: boolean;
}

const DECAL_FILENAME_RE =
  /^(.*?)[-_](tail[-_]l|tail[-_]r|tail|upper|under|nose)\.(png|webp|jpg|jpeg|svg|gif)$/i;

/**
 * Formats a raw file stem into a readable display name (preserving clean multi-word titles).
 */
export function formatDecalSetDisplayName(rawBase: string): string {
  const spaced = rawBase
    .replace(/[_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return 'Custom';
  return spaced
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/**
 * Normalizes a decal set prefix so "Bayonetta", "bayonetta", and "Bayonetta_Set" group cleanly.
 */
export function normalizeDecalSetId(rawBase: string): string {
  return rawBase
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

/**
 * Parses filenames such as:
 *   Bayonetta-nose.png -> { setId: 'bayonetta', setName: 'Bayonetta', slot: 'nose' }
 *   ChunLi-tail-l.webp -> { setId: 'chunli', setName: 'Chun Li', slot: 'tail-l' }
 *   SharonApple-tail_r.png -> { setId: 'sharonapple', setName: 'Sharon Apple', slot: 'tail-r' }
 */
export function parseDecalFilename(fileName: string): ParsedDecalFile | null {
  const cleanName = fileName.split(/[\\/]/).pop() ?? fileName;
  const match = cleanName.match(DECAL_FILENAME_RE);
  if (!match) return null;

  const rawPrefix = match[1].trim();
  if (!rawPrefix) return null;

  const rawSlot = match[2].toLowerCase().replace('_', '-') as DecalSlot;
  const setId = normalizeDecalSetId(rawPrefix);
  if (!setId) return null;

  return {
    fileName: cleanName,
    setId,
    setName: formatDecalSetDisplayName(rawPrefix),
    slot: rawSlot,
  };
}

/**
 * Resolves the effective texture slots from a DecalSetDefinition.
 * Missing suffixes remain null ("none for that particular location").
 * - `tail-l` overrides left outer vertical tail only
 * - `tail-r` overrides right outer vertical tail only
 * - `tail` supplies whichever outer tail face has no explicit `-l` / `-r` override
 */
export function resolveSetSlotAssets(set: DecalSetDefinition): {
  upper: DecalSlotAsset | null;
  under: DecalSlotAsset | null;
  nose: DecalSlotAsset | null;
  tailLeft: DecalSlotAsset | null;
  tailRight: DecalSlotAsset | null;
} {
  return {
    upper: set.slots.upper ?? null,
    under: set.slots.under ?? null,
    nose: set.slots.nose ?? null,
    tailLeft: set.slots['tail-l'] ?? set.slots.tail ?? null,
    tailRight: set.slots['tail-r'] ?? set.slots.tail ?? null,
  };
}

/**
 * Generates an adult-heroine, solid-background sticker prompt tailored for Nano Banana / Gemini image tools.
 */
export function buildHeroineDecalPrompt(characterName: string, slot: DecalSlot): string {
  const subject = characterName.trim() || 'Ace Heroine';
  const framingBySlot: Record<DecalSlot, string> = {
    nose: 'shoulders-up three-quarter nose-art bust portrait looking cleanly toward the left, bold confident gaze',
    upper:
      'full-body dynamic diagonal action pose framed cleanly top-to-bottom for a fighter jet dorsal wing deck',
    under:
      'full-body dynamic diagonal action pose framed cleanly top-to-bottom for a fighter jet ventral belly and underwing deck',
    tail: 'tall upright full-figure hero stance framed cleanly inside a vertical 3:4 fighter jet tail fin silhouette',
    'tail-l':
      'tall upright full-figure hero stance facing right (toward nose) framed inside a vertical 3:4 left tail fin',
    'tail-r':
      'tall upright full-figure hero stance facing left (toward nose) framed inside a vertical 3:4 right tail fin',
  };

  return (
    `${subject} <subject>, mature adult woman, korean manwha shape style with photographic render colors. ` +
    `full-body dynamic action pose. Bold clean dark outer ink contour framing the entire silhouette, isolated cleanly ` +
    `centered on a completely flat pure solid white (#FFFFFF) background, zero cast shadows, zero text.`
  );
}

// =============================================================================
// IndexedDB Persistence for User-Dropped / Studio Cutout Decals
// =============================================================================

interface StoredLocalDecalRecord {
  fileName: string;
  setId: string;
  setName: string;
  slot: DecalSlot;
  dataUrl: string;
  updatedAt: number;
}

const IDB_NAME = 'aerocombat-decals-v1';
const IDB_STORE = 'decals';

function openDecalDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'fileName' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readAllLocalDecalRecords(): Promise<StoredLocalDecalRecord[]> {
  const db = await openDecalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? (req.result as StoredLocalDecalRecord[]) : []);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function putLocalDecalRecord(record: StoredLocalDecalRecord): Promise<void> {
  const db = await openDecalDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteLocalDecalRecord(fileName: string): Promise<void> {
  const db = await openDecalDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(fileName);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// =============================================================================
// Runtime Decal Set Registry + Decoded CanvasTexture Cache
// =============================================================================

const diskSlotAssets: DecalSlotAsset[] = [];
const localSlotAssets = new Map<string, DecalSlotAsset>();
const setChangeListeners = new Set<() => void>();
const textureCache = new Map<string, THREE.CanvasTexture>();
const textureReadyPromises = new Map<string, Promise<THREE.CanvasTexture | null>>();
let diskScanPromise: Promise<void> | null = null;
let localHydrated = false;
let localHydratePromise: Promise<void> | null = null;

function notifyDecalSetListeners(): void {
  for (const cb of setChangeListeners) {
    cb();
  }
}

export function subscribeDecalSets(listener: () => void): () => void {
  setChangeListeners.add(listener);
  return () => {
    setChangeListeners.delete(listener);
  };
}

/**
 * Returns all grouped decal sets discovered dynamically from `public/decal/` and Studio IndexedDB.
 */
export function getAvailableDecalSets(): DecalSetDefinition[] {
  const sets = new Map<string, DecalSetDefinition>();

  const mergeAsset = (
    setId: string,
    setName: string,
    asset: DecalSlotAsset
  ) => {
    let set = sets.get(setId);
    if (!set) {
      set = {
        id: setId,
        name: setName,
        source: asset.source,
        slots: {},
      };
      sets.set(setId, set);
    }
    set.slots[asset.slot] = asset;
  };

  for (const asset of diskSlotAssets) {
    const parsed = parseDecalFilename(asset.fileName);
    if (!parsed) continue;
    mergeAsset(parsed.setId, parsed.setName, asset);
  }

  for (const asset of localSlotAssets.values()) {
    const parsed = parseDecalFilename(asset.fileName);
    if (!parsed) continue;
    mergeAsset(parsed.setId, parsed.setName, asset);
  }

  return Array.from(sets.values());
}

export function getDecalSetById(setId: string): DecalSetDefinition | null {
  return getAvailableDecalSets().find((s) => s.id === setId) ?? null;
}

function getSlotCacheKey(asset: DecalSlotAsset): string {
  return `${asset.source}:${asset.fileName}:${asset.url.slice(0, 120)}`;
}

/**
 * Returns a CanvasTexture synchronously (starting 2x2 transparent, updating asynchronously once decoded & cut out).
 */
export function getOrLoadDecalSlotTexture(asset: DecalSlotAsset): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  const key = getSlotCacheKey(asset);
  const existing = textureCache.get(key);
  if (existing) return existing;

  const placeholder = document.createElement('canvas');
  placeholder.width = 4;
  placeholder.height = 4;
  const tex = createDecalTextureFromCanvas(placeholder);
  textureCache.set(key, tex);

  const ready = loadImageElement(asset.url)
    .then((img) => {
      const processed = cutoutImageToDecalCanvas(img, {
        removeBackground: asset.needsCutout,
        autoCrop: asset.needsCutout,
        tolerance: asset.cutoutOptions?.tolerance ?? 44,
        feather: asset.cutoutOptions?.feather ?? 20,
        outlineMode: asset.cutoutOptions?.outlineMode ?? 'none',
        maxDimension: asset.cutoutOptions?.maxDimension ?? 1024,
      });
      if (!processed) return tex;

      tex.image = processed;
      tex.needsUpdate = true;
      notifyDecalSetListeners();
      return tex;
    })
    .catch(() => tex);

  textureReadyPromises.set(key, ready);
  return tex;
}

export function resolveDecalSetTextures(
  setId: string | null | undefined
): ResolvedDecalSetTextures | null {
  if (!setId || setId === 'none' || setId === 'classic') {
    return null;
  }
  const set = getDecalSetById(setId);
  if (!set) return null;

  const assets = resolveSetSlotAssets(set);
  const upperTex = assets.upper ? getOrLoadDecalSlotTexture(assets.upper) : null;
  const underTex = assets.under ? getOrLoadDecalSlotTexture(assets.under) : null;
  const noseTex = assets.nose ? getOrLoadDecalSlotTexture(assets.nose) : null;
  const tailLeftTex = assets.tailLeft ? getOrLoadDecalSlotTexture(assets.tailLeft) : null;
  const tailRightTex = assets.tailRight ? getOrLoadDecalSlotTexture(assets.tailRight) : null;

  return {
    setId: set.id,
    upperTex,
    underTex,
    noseTex,
    tailLeftTex,
    tailRightTex,
    hasAnyDecal: Boolean(upperTex || underTex || noseTex || tailLeftTex || tailRightTex),
  };
}

/**
 * Hydrates IndexedDB local decals and scans `public/decal/` via `/api/decal/available`.
 */
export async function refreshAvailableDecalSets(force: boolean = false): Promise<DecalSetDefinition[]> {
  if (!localHydrated) {
    if (!localHydratePromise) {
      localHydratePromise = readAllLocalDecalRecords().then((records) => {
        localSlotAssets.clear();
        for (const rec of records) {
          localSlotAssets.set(rec.fileName, {
            fileName: rec.fileName,
            slot: rec.slot,
            source: 'local',
            url: rec.dataUrl,
            needsCutout: false,
          });
        }
        localHydrated = true;
      });
    }
    await localHydratePromise;
  }

  if (!diskScanPromise || force) {
    diskScanPromise = (async () => {
      try {
        const res = await fetch('/api/decal/available', { cache: 'no-store' });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && /application\/json/i.test(ct)) {
          const data = (await res.json()) as { files?: unknown };
          diskSlotAssets.length = 0;
          if (Array.isArray(data.files)) {
            for (const fname of data.files) {
              if (typeof fname !== 'string') continue;
              const parsed = parseDecalFilename(fname);
              if (!parsed) continue;
              const isJpg = /\.(jpg|jpeg)$/i.test(fname);
              diskSlotAssets.push({
                fileName: fname,
                slot: parsed.slot,
                source: 'disk',
                url: `/decal/${encodeURIComponent(fname)}`,
                needsCutout: isJpg,
              });
            }
          }
        }
      } catch {
        // Static build without Express backend
      }
      notifyDecalSetListeners();
    })();
  }

  await diskScanPromise;
  return getAvailableDecalSets();
}

/**
 * Registers or updates a transparent WebP/PNG/SVG decal in browser storage (IndexedDB) + live texture cache,
 * returning the formatted filename `{SetName}-{slot}.{ext}`.
 */
export async function registerLocalDecalSlot(
  setNameRaw: string,
  slot: DecalSlot,
  dataUrl: string
): Promise<{ fileName: string; setId: string }> {
  const cleanPrefix = (setNameRaw.trim() || 'Custom')
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .replace(/^[-_]+|[-_]+$/g, '') || 'Custom';
  const ext = dataUrl.startsWith('data:image/svg+xml')
    ? 'svg'
    : dataUrl.startsWith('data:image/webp')
      ? 'webp'
      : 'png';
  const fileName = `${cleanPrefix}-${slot}.${ext}`;
  const setId = normalizeDecalSetId(cleanPrefix);
  const setName = formatDecalSetDisplayName(cleanPrefix);

  // Invalidate cached texture if overwriting the same filename
  for (const key of Array.from(textureCache.keys())) {
    if (key.includes(`local:${fileName}:`)) {
      textureCache.get(key)?.dispose();
      textureCache.delete(key);
      textureReadyPromises.delete(key);
    }
  }

  const asset: DecalSlotAsset = {
    fileName,
    slot,
    source: 'local',
    url: dataUrl,
    needsCutout: false,
  };
  localSlotAssets.set(fileName, asset);

  await putLocalDecalRecord({
    fileName,
    setId,
    setName,
    slot,
    dataUrl,
    updatedAt: Date.now(),
  });

  // Prime texture immediately
  getOrLoadDecalSlotTexture(asset);
  const cacheKey = getSlotCacheKey(asset);
  await textureReadyPromises.get(cacheKey);
  notifyDecalSetListeners();

  return { fileName, setId };
}

/**
 * Removes a browser-saved custom decal slot.
 */
export async function removeLocalDecalSlot(fileName: string): Promise<void> {
  localSlotAssets.delete(fileName);
  for (const key of Array.from(textureCache.keys())) {
    if (key.includes(`local:${fileName}:`)) {
      textureCache.get(key)?.dispose();
      textureCache.delete(key);
      textureReadyPromises.delete(key);
    }
  }
  await deleteLocalDecalRecord(fileName);
  notifyDecalSetListeners();
}

/**
 * Persists a decal asset directly to `public/decal/{fileName}` via the dev/Express server
 * and refreshes the disk decal registry so it survives even across browsers.
 */
export async function saveDecalToProjectDisk(
  setNameRaw: string,
  slot: DecalSlot,
  dataUrl: string
): Promise<{ ok: true; fileName: string; url: string; setId: string }> {
  const cleanPrefix = (setNameRaw.trim() || 'Custom')
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .replace(/^[-_]+|[-_]+$/g, '') || 'Custom';
  const ext = dataUrl.startsWith('data:image/svg+xml')
    ? 'svg'
    : dataUrl.startsWith('data:image/webp')
      ? 'webp'
      : 'png';
  const fileName = `${cleanPrefix}-${slot}.${ext}`;

  const res = await fetch('/api/decal/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, dataUrl }),
  });

  const rawText = await res.text();
  let payload: { ok?: boolean; fileName?: string; url?: string; error?: string } = {};
  if (rawText) {
    try {
      payload = JSON.parse(rawText) as {
        ok?: boolean;
        fileName?: string;
        url?: string;
        error?: string;
      };
    } catch {
      throw new Error(
        `Server returned non-JSON response (HTTP ${res.status}): ${rawText.slice(0, 140)}`
      );
    }
  }
  if (!res.ok || !payload.ok) {
    throw new Error(
      payload.error || `Failed to save decal to public/decal/ (HTTP ${res.status}).`
    );
  }

  // Invalidate any cached disk texture for this filename
  for (const key of Array.from(textureCache.keys())) {
    if (key.includes(`disk:${fileName}:`)) {
      textureCache.get(key)?.dispose();
      textureCache.delete(key);
      textureReadyPromises.delete(key);
    }
  }

  await refreshAvailableDecalSets(true);
  const setId = normalizeDecalSetId(cleanPrefix);
  const set = getDecalSetById(setId);
  const diskAsset = set?.slots[slot];
  if (diskAsset) {
    getOrLoadDecalSlotTexture(diskAsset);
    await textureReadyPromises.get(getSlotCacheKey(diskAsset));
  }

  return {
    ok: true,
    fileName: payload.fileName ?? fileName,
    url: payload.url ?? `/decal/${fileName}`,
    setId,
  };
}

/**
 * Preloads & cuts out all registered decal sets asynchronously for the startup progress bar.
 */
export async function preloadAllDecalSetTextures(
  onItemLoaded?: (label: string) => void
): Promise<void> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return;
  }

  const sets = await refreshAvailableDecalSets();
  const tasks: Promise<void>[] = [];

  for (const set of sets) {
    for (const slot of DECAL_SLOTS) {
      const asset = set.slots[slot];
      if (!asset) continue;
      getOrLoadDecalSlotTexture(asset);
      const ready = textureReadyPromises.get(getSlotCacheKey(asset));
      if (ready) {
        tasks.push(
          ready.then(() => {
            onItemLoaded?.(`${set.name} · ${slot}`);
          })
        );
      }
    }
  }

  await Promise.all(tasks);
}
