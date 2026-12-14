import { CloudMode, SkyTheme } from '../../simulation/types';

export interface VolumetricCloudConfig {
  whitePoint: number;
  grayPoint: number;
  contrast: number;
  coverage: number;
  density: number;
  shadowStrength: number;
  baseAltitude: number;
  layerThickness: number;
  curvature: number;
  fogBlend: number;
  windSpeed: number;
}

export interface CanopyCloudConfig {
  canopyHeight: number;
  canopyCoverage: number;
  canopyOpacity: number;
  beltInnerHeight: number;
  beltDrop: number;
  beltCoverage: number;
  beltOpacity: number;
}

export interface AtmosphereConfig {
  fogDensity: number;
  fogHorizonMix: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  exposure: number;
}

export interface TerrainConfig {
  hexRadiusCells: number;
  baseTriSide: number;
  maxSubdivisionLevel: number;
}

export interface ForestConfig {
  density: number;
  treeScale: number;
  maxDistance: number;
}

export interface EnvironmentConfig {
  volumetricClouds: VolumetricCloudConfig;
  canopyClouds: CanopyCloudConfig;
  atmosphere: AtmosphereConfig;
  terrain: TerrainConfig;
  forest: ForestConfig;
}

export interface EnvironmentExportPayload {
  version: 1;
  skyTheme: SkyTheme;
  cloudMode: CloudMode;
  config: EnvironmentConfig;
}

export interface EnvironmentRuntimeStats {
  terrainTriangles: number;
  worldRadius: number;
  forestTreesVisible: number;
  forestTreesPool: number;
}

function degAzimuth(x: number, z: number): number {
  const deg = (Math.atan2(x, z) * 180) / Math.PI;
  return Math.round(((deg + 360) % 360) * 10) / 10;
}

export function getDefaultEnvironmentConfig(theme: SkyTheme): EnvironmentConfig {
  // User-tuned expansive high-detail hexagonal ground & dense smaller SDF forest defaults
  const baseTerrain: TerrainConfig = {
    hexRadiusCells: 70,
    baseTriSide: 48,
    maxSubdivisionLevel: 2,
  };

  const baseForest: ForestConfig = {
    density: 0.65,
    treeScale: 0.45,
    maxDistance: 2150,
  };

  switch (theme) {
    case 'sunset':
      return {
        volumetricClouds: {
          whitePoint: 0.71,
          grayPoint: 0.0,
          contrast: 0.42,
          coverage: 0.5,
          density: 3.6,
          shadowStrength: 0.01,
          baseAltitude: 214,
          layerThickness: 92,
          curvature: 0.06,
          fogBlend: 0.66,
          windSpeed: 1.0,
        },
        canopyClouds: {
          canopyHeight: 328,
          canopyCoverage: 0.56,
          canopyOpacity: 0.56,
          beltInnerHeight: 224,
          beltDrop: 200,
          beltCoverage: 0.47,
          beltOpacity: 0.74,
        },
        atmosphere: {
          fogDensity: 0.00024,
          fogHorizonMix: 0.8,
          sunElevationDeg: 2.0,
          sunAzimuthDeg: 50.7,
          sunIntensity: 5.0,
          exposure: 0.9,
        },
        terrain: { ...baseTerrain },
        forest: { ...baseForest },
      };

    case 'twilight':
      return {
        volumetricClouds: {
          whitePoint: 0.82,
          grayPoint: 0.02,
          contrast: 0.52,
          coverage: 0.48,
          density: 4.0,
          shadowStrength: 0.024,
          baseAltitude: 214,
          layerThickness: 110,
          curvature: 0.06,
          fogBlend: 0.55,
          windSpeed: 1.0,
        },
        canopyClouds: {
          canopyHeight: 328,
          canopyCoverage: 0.46,
          canopyOpacity: 0.65,
          beltInnerHeight: 224,
          beltDrop: 200,
          beltCoverage: 0.44,
          beltOpacity: 0.74,
        },
        atmosphere: {
          fogDensity: 0.00028,
          fogHorizonMix: 0.85,
          sunElevationDeg: 45.0,
          sunAzimuthDeg: degAzimuth(140, 120),
          sunIntensity: 3.2,
          exposure: 1.0,
        },
        terrain: { ...baseTerrain },
        forest: { ...baseForest },
      };

    case 'desert':
      return {
        volumetricClouds: {
          whitePoint: 0.84,
          grayPoint: 0.02,
          contrast: 0.5,
          coverage: 0.46,
          density: 3.8,
          shadowStrength: 0.024,
          baseAltitude: 214,
          layerThickness: 105,
          curvature: 0.06,
          fogBlend: 0.58,
          windSpeed: 1.0,
        },
        canopyClouds: {
          canopyHeight: 328,
          canopyCoverage: 0.44,
          canopyOpacity: 0.62,
          beltInnerHeight: 224,
          beltDrop: 200,
          beltCoverage: 0.42,
          beltOpacity: 0.72,
        },
        atmosphere: {
          fogDensity: 0.00032,
          fogHorizonMix: 0.82,
          sunElevationDeg: 45.0,
          sunAzimuthDeg: degAzimuth(80, 60),
          sunIntensity: 3.4,
          exposure: 1.0,
        },
        terrain: { ...baseTerrain },
        forest: { ...baseForest, density: 0.3 },
      };

    case 'vector':
      return {
        volumetricClouds: {
          whitePoint: 0.8,
          grayPoint: 0.02,
          contrast: 0.55,
          coverage: 0.5,
          density: 4.0,
          shadowStrength: 0.026,
          baseAltitude: 214,
          layerThickness: 110,
          curvature: 0.06,
          fogBlend: 0.55,
          windSpeed: 1.0,
        },
        canopyClouds: {
          canopyHeight: 328,
          canopyCoverage: 0.48,
          canopyOpacity: 0.65,
          beltInnerHeight: 224,
          beltDrop: 200,
          beltCoverage: 0.46,
          beltOpacity: 0.74,
        },
        atmosphere: {
          fogDensity: 0.00028,
          fogHorizonMix: 0.82,
          sunElevationDeg: 45.0,
          sunAzimuthDeg: degAzimuth(0, 100),
          sunIntensity: 2.6,
          exposure: 1.0,
        },
        terrain: { ...baseTerrain },
        forest: { ...baseForest },
      };
  }
}

export function cloneEnvironmentConfig(cfg: EnvironmentConfig): EnvironmentConfig {
  return {
    volumetricClouds: { ...cfg.volumetricClouds },
    canopyClouds: { ...cfg.canopyClouds },
    atmosphere: { ...cfg.atmosphere },
    terrain: { ...cfg.terrain },
    forest: { ...cfg.forest },
  };
}

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

/**
 * Safely merges a user-imported JSON object (either raw EnvironmentConfig or full EnvironmentExportPayload)
 * onto a fallback base config, clamping every numeric value into wide, safe rendering bounds.
 */
export function parseImportedEnvironmentConfig(
  raw: unknown,
  fallbackTheme: SkyTheme
): { config: EnvironmentConfig; skyTheme?: SkyTheme; cloudMode?: CloudMode } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const validThemes: SkyTheme[] = ['sunset', 'twilight', 'desert', 'vector'];
  const validModes: CloudMode[] = ['volumetric', 'canopy'];

  const importedTheme =
    typeof obj.skyTheme === 'string' && validThemes.includes(obj.skyTheme as SkyTheme)
      ? (obj.skyTheme as SkyTheme)
      : undefined;
  const importedMode =
    typeof obj.cloudMode === 'string' && validModes.includes(obj.cloudMode as CloudMode)
      ? (obj.cloudMode as CloudMode)
      : undefined;

  const base = getDefaultEnvironmentConfig(importedTheme ?? fallbackTheme);
  const src = (
    obj.config && typeof obj.config === 'object' ? obj.config : obj
  ) as Record<string, Record<string, unknown> | undefined>;

  const vc = src.volumetricClouds ?? {};
  const cc = src.canopyClouds ?? {};
  const at = src.atmosphere ?? {};
  const tr = src.terrain ?? {};
  const fr = src.forest ?? {};

  const config: EnvironmentConfig = {
    volumetricClouds: {
      whitePoint: clampNum(vc.whitePoint, base.volumetricClouds.whitePoint, 0.2, 2.0),
      grayPoint: clampNum(vc.grayPoint, base.volumetricClouds.grayPoint, -0.3, 0.7),
      contrast: clampNum(vc.contrast, base.volumetricClouds.contrast, 0.0, 1.5),
      coverage: clampNum(vc.coverage, base.volumetricClouds.coverage, 0.05, 0.85),
      density: clampNum(vc.density, base.volumetricClouds.density, 0.4, 12.0),
      shadowStrength: clampNum(vc.shadowStrength, base.volumetricClouds.shadowStrength, 0.0, 0.15),
      baseAltitude: clampNum(vc.baseAltitude, base.volumetricClouds.baseAltitude, 40, 600),
      layerThickness: clampNum(vc.layerThickness, base.volumetricClouds.layerThickness, 20, 450),
      curvature: clampNum(vc.curvature, base.volumetricClouds.curvature, 0.0, 1.0),
      fogBlend: clampNum(vc.fogBlend, base.volumetricClouds.fogBlend, 0.0, 1.0),
      windSpeed: clampNum(vc.windSpeed, base.volumetricClouds.windSpeed, 0.0, 5.0),
    },
    canopyClouds: {
      canopyHeight: clampNum(cc.canopyHeight, base.canopyClouds.canopyHeight, 60, 700),
      canopyCoverage: clampNum(cc.canopyCoverage, base.canopyClouds.canopyCoverage, 0.05, 0.85),
      canopyOpacity: clampNum(cc.canopyOpacity, base.canopyClouds.canopyOpacity, 0.0, 1.0),
      beltInnerHeight: clampNum(cc.beltInnerHeight, base.canopyClouds.beltInnerHeight, 40, 500),
      beltDrop: clampNum(cc.beltDrop, base.canopyClouds.beltDrop, 0, 500),
      beltCoverage: clampNum(cc.beltCoverage, base.canopyClouds.beltCoverage, 0.05, 0.85),
      beltOpacity: clampNum(cc.beltOpacity, base.canopyClouds.beltOpacity, 0.0, 1.0),
    },
    atmosphere: {
      fogDensity: clampNum(at.fogDensity, base.atmosphere.fogDensity, 0.0, 0.0025),
      fogHorizonMix: clampNum(at.fogHorizonMix, base.atmosphere.fogHorizonMix, 0.0, 1.0),
      sunElevationDeg: clampNum(at.sunElevationDeg, base.atmosphere.sunElevationDeg, -2.0, 89.0),
      sunAzimuthDeg: clampNum(at.sunAzimuthDeg, base.atmosphere.sunAzimuthDeg, 0, 360),
      sunIntensity: clampNum(at.sunIntensity, base.atmosphere.sunIntensity, 0.2, 10.0),
      exposure: clampNum(at.exposure, base.atmosphere.exposure, 0.3, 2.5),
    },
    terrain: {
      hexRadiusCells: Math.round(
        clampNum(tr.hexRadiusCells, base.terrain.hexRadiusCells, 16, 120)
      ),
      baseTriSide: Math.round(
        clampNum(tr.baseTriSide, base.terrain.baseTriSide, 24, 160)
      ),
      maxSubdivisionLevel: Math.round(
        clampNum(tr.maxSubdivisionLevel, base.terrain.maxSubdivisionLevel, 0, 2)
      ),
    },
    forest: {
      density: clampNum(fr.density, base.forest.density, 0.0, 1.0),
      treeScale: clampNum(fr.treeScale, base.forest.treeScale, 0.15, 2.5),
      maxDistance: clampNum(fr.maxDistance, base.forest.maxDistance, 300, 4500),
    },
  };

  return { config, skyTheme: importedTheme, cloudMode: importedMode };
}
