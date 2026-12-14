import {
  BattleEntity,
  JetModelPreset,
  ProceduralProfileId,
  Team,
} from '../../simulation/types';
import {
  LIVERY_SCHEMES,
  LiverySchemeId,
  NOSE_ART_VARIATIONS,
  NoseArtId,
} from '../models/LiveryDecalEngine';
import { getAvailableDecalSets } from '../models/DecalSetEngine';

export type ModderId =
  | 'ctrl'
  | 'impulsejp'
  | 'tyonibukunn'
  | 'kametaro'
  | 'makoto'
  | 'builtin';

export interface ModderMeta {
  id: Exclude<ModderId, 'builtin'>;
  name: string;
  shortName: string;
  creditFile?: string;
}

export const MODDER_METADATA: ModderMeta[] = [
  { id: 'ctrl', name: 'Ctrl', shortName: 'Ctrl' },
  {
    id: 'impulsejp',
    name: 'IMPULSEJP (IMPULSE)',
    shortName: 'IMPULSEJP',
    creditFile: 'VF0_credits.txt',
  },
  {
    id: 'makoto',
    name: 'Makoto (2004–2008)',
    shortName: 'Makoto',
    creditFile: 'HIGHMACS.txt · WhiteGlint.txt',
  },
  {
    id: 'kametaro',
    name: "Kametaro (Kametaro's Aircraft Pack)",
    shortName: 'Kametaro',
    creditFile: 'KAMETARO.txt',
  },
  {
    id: 'tyonibukunn',
    name: 'Yukikaze OVA Collection',
    shortName: 'tyonibukunn:F22Raptor:Grepyon',
    creditFile: 'tyonibukunn:F22Raptor:Grepyon',
  },
];

export interface ModelPresetOption {
  id: JetModelPreset;
  label: string;
  shortLabel: string;
  category:
    | 'Squadron Mixes'
    | 'VF-1 Valkyrie'
    | 'VF-1 Variants'
    | 'Macross Zero / Plus'
    | 'Zentradi'
    | 'Yukikaze OVA'
    | 'Yukikaze (Kametaro)'
    | 'Cowboy Bebop'
    | 'Gungriffon'
    | 'Armored Core'
    | 'Built-in';
  credit: string;
  authorId: ModderId;
  fileName?: string;
}

export const MODEL_PRESET_OPTIONS: ModelPresetOption[] = [
  // Squadron Mixes
  { id: 'vf1-mix', label: 'VF-1 Valkyrie Mix', shortLabel: 'VF-1 Mix', category: 'Squadron Mixes', credit: 'by Ctrl & IMPULSEJP', authorId: 'ctrl' },
  { id: 'macross-plus', label: 'Macross Plus Mix', shortLabel: 'M+ Mix', category: 'Squadron Mixes', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'zentradi-mix', label: 'Queadluun-Rau Mix', shortLabel: 'Q-Rau Mix', category: 'Squadron Mixes', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yukikaze-mix', label: 'Yukikaze OVA Mix', shortLabel: 'Yuki Mix', category: 'Squadron Mixes', credit: 'by tyonibukunn:F22Raptor:Grepyon & Kametaro', authorId: 'tyonibukunn' },
  { id: 'all-macross', label: 'Full Macross Fleet', shortLabel: 'All Mix', category: 'Squadron Mixes', credit: 'by Ctrl & IMPULSEJP', authorId: 'impulsejp' },

  // VF-1 Valkyrie (Primary, by Ctrl)
  { id: '_vf1ss', label: 'VF-1S Strike Valkyrie', shortLabel: 'VF-1SS', category: 'VF-1 Valkyrie', credit: 'by Ctrl', authorId: 'ctrl' },
  { id: '_vf1s', label: 'VF-1S Skull-1', shortLabel: 'VF-1S', category: 'VF-1 Valkyrie', credit: 'by Ctrl', authorId: 'ctrl' },
  { id: '_vf1js', label: 'VF-1J Super Valkyrie', shortLabel: 'VF-1JS', category: 'VF-1 Valkyrie', credit: 'by Ctrl', authorId: 'ctrl' },
  { id: '_vf1j', label: 'VF-1J Valkyrie', shortLabel: 'VF-1J', category: 'VF-1 Valkyrie', credit: 'by Ctrl', authorId: 'ctrl' },
  { id: '_vf1as', label: 'VF-1A Super Valkyrie', shortLabel: 'VF-1AS', category: 'VF-1 Valkyrie', credit: 'by Ctrl', authorId: 'ctrl' },
  { id: '_vf1a', label: 'VF-1A Valkyrie', shortLabel: 'VF-1A', category: 'VF-1 Valkyrie', credit: 'by Ctrl', authorId: 'ctrl' },

  // VF-1 Variants & Support
  { id: 'vf1s_sv', label: 'VF-1S Super (SV)', shortLabel: 'VF-1S SV', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vf1as', label: 'VF-1A Super (Alt)', shortLabel: 'VF-1AS Alt', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vf1ab', label: 'VF-1A/B Valkyrie', shortLabel: 'VF-1AB', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vf1d', label: 'VF-1D Two-Seater', shortLabel: 'VF-1D', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vf1j_jasdf', label: 'VF-1J JASDF', shortLabel: 'VF-1J JASDF', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 've1', label: 'VE-1 Elintseeker', shortLabel: 'VE-1', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vt1', label: 'VT-1 Super Ostrich', shortLabel: 'VT-1', category: 'VF-1 Variants', credit: 'by IMPULSEJP', authorId: 'impulsejp' },

  // Macross Zero / Plus / 7
  { id: 'vf0', label: 'VF-0 Phoenix', shortLabel: 'VF-0', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vf11', label: 'VF-11B Thunderbolt', shortLabel: 'VF-11', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'vf11f', label: 'VF-11F Fast Pack', shortLabel: 'VF-11F', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf19', label: 'YF-19 Excalibur', shortLabel: 'YF-19', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf19f', label: 'YF-19 Fast Pack', shortLabel: 'YF-19F', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf21', label: 'YF-21 Sturmvogel', shortLabel: 'YF-21', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf21_b', label: 'YF-21 (B)', shortLabel: 'YF-21 B', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf21_bfp', label: 'YF-21 Fast Pack (B)', shortLabel: 'YF-21 BFP', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf21_bg', label: 'YF-21 (BG)', shortLabel: 'YF-21 BG', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'yf21fp_ver.02', label: 'YF-21 Fast Pack v2', shortLabel: 'YF-21 FP2', category: 'Macross Zero / Plus', credit: 'by IMPULSEJP', authorId: 'impulsejp' },

  // Zentradi
  { id: 'queadlaunn-rau', label: 'Queadluun-Rau', shortLabel: 'Q-Rau', category: 'Zentradi', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'queadlaunn-rau-c', label: 'Queadluun-Rau (Cmdr)', shortLabel: 'Q-Rau C', category: 'Zentradi', credit: 'by IMPULSEJP', authorId: 'impulsejp' },
  { id: 'queadlaunn-rau-red', label: 'Queadluun-Rau (Red)', shortLabel: 'Q-Rau Red', category: 'Zentradi', credit: 'by IMPULSEJP', authorId: 'impulsejp', fileName: 'queadlaunn-rau.dnm#variant=red' },
  { id: 'queadlaunn-rau-purple', label: 'Queadluun-Rau (Cmdr Purple)', shortLabel: 'Q-Rau Purp', category: 'Zentradi', credit: 'by IMPULSEJP', authorId: 'impulsejp', fileName: 'queadlaunn-rau-c.dnm#variant=purple' },

  // Yukikaze OVA (by tyonibukunn:F22Raptor:Grepyon)
  { id: 'ffr31', label: 'FFR-31 Sylph', shortLabel: 'FFR-31', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'ffr31mrd', label: 'FFR-31MR/D Super Sylph', shortLabel: 'FFR-31MR/D', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'ffr31mrd_fg', label: 'FFR-31MR/D Super Sylph (FG)', shortLabel: 'FFR-31 FG', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'ffr41', label: 'FFR-41MR Mave', shortLabel: 'FFR-41', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'frx00', label: 'FRX-00 Mave (Unmanned)', shortLabel: 'FRX-00', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'EP', label: 'EP Experimental Fighter', shortLabel: 'EP', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'limande', label: 'Limande VTOL', shortLabel: 'Limande', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'f15c_isaf', label: 'F-15C Eagle (ISAF)', shortLabel: 'F-15C ISAF', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'f15eisaf', label: 'F-15E Strike Eagle (ISAF)', shortLabel: 'F-15E ISAF', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },
  { id: 'f15j-p', label: 'F-15J-P Eagle', shortLabel: 'F-15J-P', category: 'Yukikaze OVA', credit: 'by tyonibukunn:F22Raptor:Grepyon', authorId: 'tyonibukunn' },

  // Yukikaze OVA (by Kametaro)
  { id: 'FFR-41MR', label: 'FFR-41MR Mave Yukikaze', shortLabel: 'Mave (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro', fileName: 'FFR-41MR.DNM' },
  { id: 'ffr-41mr_ram', label: 'FFR-41MR Mave FNX-Mk.XI', shortLabel: 'Mave Ram (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },
  { id: 'ffr-31mr-d', label: 'FFR-31MR/D Super Sylph Yukikaze', shortLabel: 'Sylph D (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },
  { id: 'ffr-31mr', label: 'FFR-31MR Super Sylph', shortLabel: 'Sylph (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },
  { id: 'g_sylph', label: 'Gray Sylph', shortLabel: 'G-Sylph (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },
  { id: 'fa-1b', label: 'FA-1B Fan I B', shortLabel: 'FA-1B (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },
  { id: 'fa-2c', label: 'FA-2C Fan II C', shortLabel: 'FA-2C (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },
  { id: 'ts-x1', label: 'TS-X1 Rafe', shortLabel: 'TS-X1 (K)', category: 'Yukikaze (Kametaro)', credit: 'by Kametaro', authorId: 'kametaro' },

  // Cowboy Bebop (by Kametaro)
  { id: 'sfish', label: 'Swordfish II (Cowboy Bebop)', shortLabel: 'Swordfish II', category: 'Cowboy Bebop', credit: 'by Kametaro', authorId: 'kametaro' },

  // Gungriffon (by Makoto)
  { id: 'type12', label: 'HIGH-MACS Type 12 (Gungriffon)', shortLabel: 'Type 12', category: 'Gungriffon', credit: 'by Makoto', authorId: 'makoto' },

  // Armored Core for Answer (by Makoto)
  { id: 'wg-light', label: 'White Glint + VOB (Armored Core fA)', shortLabel: 'White Glint', category: 'Armored Core', credit: 'by Makoto (2008)', authorId: 'makoto' },

  // Built-in procedural airframes
  { id: 'procedural', label: 'Built-in Mix (All 6 Profiles)', shortLabel: 'Built-in', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
  { id: 'proc-j20', label: 'Dragon (J-20 Canard-Delta)', shortLabel: 'Dragon J-20', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
  { id: 'proc-su57', label: 'Felon (Su-57 Wide Stealth)', shortLabel: 'Felon Su-57', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
  { id: 'proc-berkut', label: 'Berkut (Su-47 Forward-Swept)', shortLabel: 'Berkut FSW', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
  { id: 'proc-euro', label: 'Typhoon (Euro Canard-Delta)', shortLabel: 'Euro Delta', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
  { id: 'proc-raptor', label: 'Raptor (Diamond 2D-TVC)', shortLabel: 'Raptor 2D', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
  { id: 'proc-tomcat', label: 'Tomcat (Swept-Wing Twin-Tail)', shortLabel: 'Swing-Wing', category: 'Built-in', credit: 'Built-in', authorId: 'builtin' },
];

const PROCEDURAL_PRESET_MAP: Partial<Record<JetModelPreset, ProceduralProfileId>> = {
  'proc-j20': 'j20',
  'proc-su57': 'su57',
  'proc-berkut': 'berkut',
  'proc-euro': 'euro',
  'proc-raptor': 'raptor',
  'proc-tomcat': 'tomcat',
};

const PROCEDURAL_MIX_ROSTERS: Record<Team, ProceduralProfileId[]> = {
  orange: ['j20', 'euro', 'raptor', 'berkut', 'su57', 'tomcat'],
  purple: ['su57', 'berkut', 'tomcat', 'euro', 'j20', 'raptor'],
};

function isBuiltinPreset(preset: JetModelPreset): boolean {
  return preset === 'procedural' || preset in PROCEDURAL_PRESET_MAP;
}

const MIX_ROSTERS: Record<string, Record<Team, string[]>> = {
  'vf1-mix': {
    orange: ['/dnm/_vf1ss.dnm', '/dnm/_vf1s.dnm', '/dnm/_vf1js.dnm', '/dnm/vf1s_sv.dnm'],
    purple: ['/dnm/_vf1as.dnm', '/dnm/_vf1a.dnm', '/dnm/_vf1j.dnm', '/dnm/vf1ab.dnm', '/dnm/vf1as.dnm', '/dnm/vf1d.dnm'],
  },
  'macross-plus': {
    orange: ['/dnm/yf19f.dnm', '/dnm/yf21fp_ver.02.dnm', '/dnm/yf19.dnm', '/dnm/yf21_bfp.dnm'],
    purple: ['/dnm/vf11f.dnm', '/dnm/vf11.dnm', '/dnm/yf21.dnm', '/dnm/yf21_b.dnm', '/dnm/yf21_bg.dnm', '/dnm/yf19.dnm'],
  },
  'zentradi-mix': {
    orange: [
      '/dnm/queadlaunn-rau-c.dnm',
      '/dnm/queadlaunn-rau.dnm',
      '/dnm/queadlaunn-rau-c.dnm#variant=purple',
      '/dnm/queadlaunn-rau.dnm#variant=red',
    ],
    purple: [
      '/dnm/queadlaunn-rau.dnm#variant=red',
      '/dnm/queadlaunn-rau-c.dnm#variant=purple',
      '/dnm/queadlaunn-rau.dnm',
      '/dnm/queadlaunn-rau-c.dnm',
    ],
  },
  'yukikaze-mix': {
    orange: [
      '/dnm/ffr41.dnm',
      '/dnm/ffr31mrd.dnm',
      '/dnm/FFR-41MR.DNM',
      '/dnm/ffr-31mr-d.dnm',
      '/dnm/ffr-41mr_ram.dnm',
    ],
    purple: [
      '/dnm/frx00.dnm',
      '/dnm/ffr31mrd_fg.dnm',
      '/dnm/ffr31.dnm',
      '/dnm/EP.dnm',
      '/dnm/fa-1b.dnm',
      '/dnm/fa-2c.dnm',
      '/dnm/ts-x1.dnm',
      '/dnm/g_sylph.dnm',
    ],
  },
  'all-macross': {
    orange: ['/dnm/_vf1ss.dnm', '/dnm/vf0.dnm', '/dnm/yf19f.dnm', '/dnm/_vf1s.dnm', '/dnm/yf21fp_ver.02.dnm', '/dnm/_vf1js.dnm'],
    purple: [
      '/dnm/yf19f.dnm',
      '/dnm/yf21fp_ver.02.dnm',
      '/dnm/vf11f.dnm',
      '/dnm/queadlaunn-rau.dnm',
      '/dnm/queadlaunn-rau.dnm#variant=red',
      '/dnm/queadlaunn-rau-c.dnm#variant=purple',
      '/dnm/yf21_bg.dnm',
      '/dnm/_vf1a.dnm',
    ],
  },
};

export const DNM_MODEL_OPTIONS: ModelPresetOption[] = MODEL_PRESET_OPTIONS.filter(
  (o) => o.category !== 'Squadron Mixes' && o.category !== 'Built-in'
);

// Runtime availability state for optional files in public/dnm/
let availableFilesLower: Set<string> | null = null;
let availabilityScanPromise: Promise<Set<string>> | null = null;
const availabilityListeners = new Set<() => void>();

function extractFileNameFromUrl(url: string): string {
  const withoutHash = url.split('#')[0];
  const lastSlash = withoutHash.lastIndexOf('/');
  return lastSlash >= 0 ? withoutHash.slice(lastSlash + 1) : withoutHash;
}

function notifyAvailabilityListeners(): void {
  for (const cb of availabilityListeners) {
    cb();
  }
}

export function subscribeDnmAvailability(listener: () => void): () => void {
  availabilityListeners.add(listener);
  return () => {
    availabilityListeners.delete(listener);
  };
}

export function isDnmScanComplete(): boolean {
  return availableFilesLower !== null;
}

export function isDnmUrlAvailable(url: string): boolean {
  if (availableFilesLower === null) return false;
  const fname = extractFileNameFromUrl(url).toLowerCase();
  return availableFilesLower.has(fname);
}

async function probeDnmFilesFallback(): Promise<Set<string>> {
  const uniqueFileNames = Array.from(
    new Set(
      DNM_MODEL_OPTIONS.map((opt) =>
        extractFileNameFromUrl(opt.fileName ?? `${opt.id}.dnm`)
      )
    )
  );
  const found = new Set<string>();
  await Promise.all(
    uniqueFileNames.map(async (fileName) => {
      try {
        const res = await fetch(`/dnm/${fileName}`, {
          headers: { Range: 'bytes=0-31' },
        });
        if (!res.ok) return;
        const ct = res.headers.get('content-type') || '';
        if (/text\/html/i.test(ct)) return;
        const head = (await res.text()).trimStart();
        if (head.startsWith('DYNAMODEL') || head.startsWith('SURF')) {
          found.add(fileName.toLowerCase());
        }
      } catch {
        // Ignore missing model
      }
    })
  );
  return found;
}

export async function refreshAvailableDnmModels(force: boolean = false): Promise<Set<string>> {
  if (availabilityScanPromise && !force) {
    return availabilityScanPromise;
  }

  availabilityScanPromise = (async () => {
    let nextSet: Set<string>;
    try {
      const res = await fetch('/api/dnm/available', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && /application\/json/i.test(ct)) {
        const data = (await res.json()) as { files?: unknown };
        if (Array.isArray(data.files)) {
          nextSet = new Set(
            data.files
              .filter((f): f is string => typeof f === 'string')
              .map((f) => f.toLowerCase())
          );
          availableFilesLower = nextSet;
          notifyAvailabilityListeners();
          return nextSet;
        }
      }
    } catch {
      // Static build or offline fallback below
    }

    nextSet = await probeDnmFilesFallback();
    availableFilesLower = nextSet;
    notifyAvailabilityListeners();
    return nextSet;
  })();

  try {
    return await availabilityScanPromise;
  } finally {
    availabilityScanPromise = null;
  }
}

export function getPresetShortLabel(preset: JetModelPreset): string {
  return MODEL_PRESET_OPTIONS.find((o) => o.id === preset)?.shortLabel ?? preset;
}

export function getModelCreditLabel(id: string): string {
  return MODEL_PRESET_OPTIONS.find((o) => o.id === id)?.credit ?? 'Community Model';
}

export function getDnmUrlForPreset(id: string): string {
  const option = MODEL_PRESET_OPTIONS.find((o) => o.id === id);
  return `/dnm/${option?.fileName ?? `${id}.dnm`}`;
}

export function isPresetAvailable(preset: JetModelPreset): boolean {
  if (isBuiltinPreset(preset)) return true;
  if (availableFilesLower === null) return false;

  const mix = MIX_ROSTERS[preset];
  if (mix) {
    return mix.orange.some(isDnmUrlAvailable) || mix.purple.some(isDnmUrlAvailable);
  }

  return isDnmUrlAvailable(getDnmUrlForPreset(preset));
}

export function getAvailablePresetOptions(): ModelPresetOption[] {
  return MODEL_PRESET_OPTIONS.filter((opt) => isPresetAvailable(opt.id));
}

export function getAvailableDnmModelOptions(): ModelPresetOption[] {
  if (availableFilesLower === null) return [];
  return DNM_MODEL_OPTIONS.filter((opt) =>
    isDnmUrlAvailable(getDnmUrlForPreset(opt.id))
  );
}

export function getAvailableModderIds(): Set<Exclude<ModderId, 'builtin'>> {
  const present = new Set<Exclude<ModderId, 'builtin'>>();
  if (availableFilesLower === null) return present;

  for (const opt of DNM_MODEL_OPTIONS) {
    if (opt.authorId !== 'builtin' && isDnmUrlAvailable(getDnmUrlForPreset(opt.id))) {
      present.add(opt.authorId);
    }
  }
  return present;
}

const FILE_NAME_TO_AUTHOR: Map<string, Exclude<ModderId, 'builtin'>> = (() => {
  const map = new Map<string, Exclude<ModderId, 'builtin'>>();
  for (const opt of DNM_MODEL_OPTIONS) {
    if (opt.authorId !== 'builtin') {
      const fname = extractFileNameFromUrl(opt.fileName ?? `${opt.id}.dnm`).toLowerCase();
      map.set(fname, opt.authorId);
    }
  }
  return map;
})();

export function getModderIdForDnmUrl(
  url: string | null
): Exclude<ModderId, 'builtin'> | null {
  if (!url) return null;
  const fname = extractFileNameFromUrl(url).toLowerCase();
  return FILE_NAME_TO_AUTHOR.get(fname) ?? null;
}

/**
 * Returns the set of third-party modder IDs for models currently loaded in the scene.
 * Built-in procedural models return no third-party modder credit.
 */
export function getActiveModderIds(
  jets: Pick<BattleEntity, 'id' | 'team' | 'modelCycleIndex'>[],
  orangePreset: JetModelPreset,
  purplePreset: JetModelPreset
): Set<Exclude<ModderId, 'builtin'>> {
  const active = new Set<Exclude<ModderId, 'builtin'>>();
  if (availableFilesLower === null) return active;

  const roster: Pick<BattleEntity, 'id' | 'team' | 'modelCycleIndex'>[] =
    jets.length > 0
      ? jets
      : [
          { id: 'orange_0', team: 'orange', modelCycleIndex: 0 },
          { id: 'orange_1', team: 'orange', modelCycleIndex: 0 },
          { id: 'purple_0', team: 'purple', modelCycleIndex: 0 },
          { id: 'purple_1', team: 'purple', modelCycleIndex: 0 },
          { id: 'purple_2', team: 'purple', modelCycleIndex: 0 },
          { id: 'purple_3', team: 'purple', modelCycleIndex: 0 },
        ];

  for (const jet of roster) {
    const preset = jet.team === 'orange' ? orangePreset : purplePreset;
    const url = resolveDnmUrlForJet(
      jet.id,
      jet.team,
      preset,
      jet.modelCycleIndex ?? 0
    );
    const authorId = getModderIdForDnmUrl(url);
    if (authorId) {
      active.add(authorId);
    }
  }
  return active;
}

/**
 * Resolves the .dnm URL for a specific jet given its team, numeric index within the team,
 * active team preset, and respawn cycle offset.
 */
export function resolveDnmUrlForJet(
  jetId: string,
  team: Team,
  preset: JetModelPreset,
  modelCycleIndex: number = 0
): string | null {
  if (isBuiltinPreset(preset)) return null;
  if (availableFilesLower === null) return null;

  const mix = MIX_ROSTERS[preset];
  if (mix) {
    const roster = mix[team].filter(isDnmUrlAvailable);
    if (roster.length === 0) return null;
    const indexPart = parseInt(jetId.split('_')[1] || '0', 10) || 0;
    return roster[(indexPart + modelCycleIndex) % roster.length];
  }

  const url = getDnmUrlForPreset(preset);
  return isDnmUrlAvailable(url) ? url : null;
}

/**
 * Resolves the built-in procedural airframe profile for a jet when no .dnm model is loaded.
 */
export function resolveProceduralProfileForJet(
  jetId: string,
  team: Team,
  preset: JetModelPreset,
  modelCycleIndex: number = 0
): ProceduralProfileId {
  const fixed = PROCEDURAL_PRESET_MAP[preset];
  if (fixed) return fixed;

  const roster = PROCEDURAL_MIX_ROSTERS[team];
  const indexPart = parseInt(jetId.split('_')[1] || '0', 10) || 0;
  return roster[(indexPart + modelCycleIndex) % roster.length];
}

const SESSION_APPEARANCE_SEED = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 0x13579bdf;

function fnv1a32(str: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function buildBlockPermutation(
  len: number,
  jetSeed: number,
  block: number
): number[] {
  const arr = new Array<number>(len);
  for (let i = 0; i < len; i++) arr[i] = i;

  let state = (jetSeed ^ Math.imul(block + 1, 0x9e3779b1)) >>> 0;
  for (let i = len - 1; i > 0; i--) {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const r = ((t ^ (t >>> 14)) >>> 0) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[r];
    arr[r] = tmp;
  }
  return arr;
}

const rotatedIndexCache = new Map<
  string,
  { cycle: number; len: number; index: number }
>();

function pickRotatedRandomIndex(
  len: number,
  jetId: string,
  cycle: number,
  channelSalt: number
): number {
  if (len <= 1) return 0;
  const safeCycle = Math.max(0, Math.floor(cycle));
  const cacheKey = `${channelSalt}:${jetId}`;
  const cached = rotatedIndexCache.get(cacheKey);
  if (cached && cached.cycle === safeCycle && cached.len === len) {
    return cached.index;
  }

  const jetSeed = fnv1a32(jetId, (SESSION_APPEARANCE_SEED ^ channelSalt) >>> 0);
  const block = Math.floor(safeCycle / len);
  const posInBlock = safeCycle % len;
  const perm = buildBlockPermutation(len, jetSeed, block);

  // Prevent back-to-back repeats across block boundaries
  if (block > 0) {
    const prevPerm = buildBlockPermutation(len, jetSeed, block - 1);
    if (perm[0] === prevPerm[len - 1]) {
      const swap = perm[0];
      perm[0] = perm[1];
      perm[1] = swap;
    }
  }

  const index = perm[posInBlock];
  rotatedIndexCache.set(cacheKey, { cycle: safeCycle, len, index });
  return index;
}

/**
 * Resolves the SVG livery scheme for a procedural jet.
 * Independently randomizes across jets and rotates through all 10 schemes on every takedown/respawn.
 */
export function resolveLiverySchemeForJet(
  jetId: string,
  _preset: JetModelPreset,
  _profile: ProceduralProfileId,
  modelCycleIndex: number = 0
): LiverySchemeId {
  const idx = pickRotatedRandomIndex(
    LIVERY_SCHEMES.length,
    jetId,
    modelCycleIndex,
    0x9e3779b1
  );
  return LIVERY_SCHEMES[idx];
}

/**
 * Resolves the classic SVG nose-art decal for a procedural jet.
 * Independently randomizes across jets and rotates through all 9 nose-art variations on every takedown/respawn.
 */
export function resolveNoseArtForJet(
  jetId: string,
  _preset: JetModelPreset,
  _profile: ProceduralProfileId,
  modelCycleIndex: number = 0
): NoseArtId {
  const idx = pickRotatedRandomIndex(
    NOSE_ART_VARIATIONS.length,
    jetId,
    modelCycleIndex,
    0x85ebca6b
  );
  return NOSE_ART_VARIATIONS[idx];
}

const PROFILE_DECAL_ORDER: ProceduralProfileId[] = [
  'j20',
  'su57',
  'berkut',
  'euro',
  'raptor',
  'tomcat',
];

export function getDefaultDecalSetForProfile(profile: ProceduralProfileId): string | null {
  const sets = getAvailableDecalSets();
  if (sets.length === 0) return null;
  const idx = Math.max(0, PROFILE_DECAL_ORDER.indexOf(profile));
  return sets[idx % sets.length].id;
}

/**
 * Resolves the grouped Decal Set (`{Name}-nose`, `{Name}-upper`, `{Name}-under`, `{Name}-tail`,
 * `{Name}-tail-l`, `{Name}-tail-r`) dynamically from available sets, independently randomized
 * across jets and rotating on every takedown/respawn.
 */
export function resolveDecalSetForJet(
  jetId: string,
  _preset: JetModelPreset,
  _profile: ProceduralProfileId,
  modelCycleIndex: number = 0
): string | null {
  const sets = getAvailableDecalSets();
  if (sets.length === 0) return null;

  const idx = pickRotatedRandomIndex(
    sets.length,
    jetId,
    modelCycleIndex,
    0xc2b2ae35
  );
  return sets[idx].id;
}

/**
 * Returns true if the given jet is currently flying a Meltrandi Queadluun-Rau unit
 * (via Q-Rau Mix, individual Q-Rau presets, or the Q-Rau slot in Full Macross Fleet).
 */
export function isQueadluunRauJet(
  jetId: string,
  team: Team,
  preset: JetModelPreset,
  modelCycleIndex: number = 0
): boolean {
  const url = resolveDnmUrlForJet(jetId, team, preset, modelCycleIndex);
  return Boolean(url && url.includes('queadlaunn-rau'));
}
