// --- Dogfight Simulation Physical & Tactical Constants ---
export const DEBUG = false;
export const RESPAWN_TIME = 5000; // ms
export const JET_SPEED = 35; // units/s
export const TURN_SPEED = 1.8; // rad/s
export const WORLD_RADIUS = 120; // sphere radius
export const ROLE_SWAP_BASE_TIME = 10; // seconds
export const ROLE_SWAP_RANDOMNESS = 2; // ±2 seconds
export const TRACER_SPEED = 150; // units/s
export const TRACER_LIFESPAN = 2; // seconds
export const FIRING_COOLDOWN = 3; // seconds
export const BURST_COUNT = 3; // bursts per gun cycle
export const TRACERS_PER_BURST = 5; // tracers per burst
export const TIME_BETWEEN_TRACERS = 0.06; // seconds
export const TIME_BETWEEN_BURSTS = 0.3; // seconds
export const DISENGAGE_ALTITUDE_RANGE = 30; // units relative to leader
export const ORANGE_COHESION_RADIUS = 40; // units from orange barycenter
export const ORANGE_COHESION_STRENGTH = 0.3; // pull strength
export const ORANGE_AVOIDANCE_RADIUS = 15; // units from teammate
export const ORANGE_AVOIDANCE_STRENGTH = 1.5; // repulsion strength
export const FIRING_CONE_DOT_PRODUCT = 0.97; // ~14° cone
export const ORANGE_TARGET_SWAP_TIME = 10; // seconds
export const MISSILE_SPEED = 100; // units/s
export const MISSILE_LIFESPAN = 5; // seconds
export const MISSILE_PROXIMITY_DETONATION_RANGE = 10; // units
export const LEAD_TARGET_DISTANCE = 10; // units ahead of target
export const MISSILE_TURN_SPEED = 3.0; // rad/s
export const MISSILES_PER_SALVO = 4; // ripple-fired 4-missile underwing Macross salvo
export const TIME_BETWEEN_SALVO_MISSILES = 0.2; // seconds (matches flare separation)
export const FLARE_LIFESPAN = 3; // seconds
export const FLARE_EJECTION_SPEED = 15; // units/s
export const FLARES_TO_DEPLOY = 6; // 3 pairs of flares
export const TIME_BETWEEN_FLARE_PAIRS = 0.2; // seconds
export const FLARE_DRAG = 0.5; // drag factor
export const FLARE_WING_OFFSET = 3; // units from jet centerline
export const CAMERA_TARGET_LERP_SPEED = 1.0;
export const WEAPON_RANGE_THRESHOLD = 60; // distance gating: >60 = missile, <=60 = guns

// Team aesthetics
export const ORANGE_BODY_COLOR = 0xC25418;
export const ORANGE_ACCENT_COLOR = 0xFB923C;
export const ORANGE_TRAIL_COLOR = 0xFB923C;

export const PURPLE_BODY_COLOR = 0x6B21A8;
export const PURPLE_ACCENT_COLOR = 0xC084FC;
export const PURPLE_TRAIL_COLOR = 0xC084FC;

export const GROUND_BASE_Y = -95.0;
export const GROUND_COLLISION_OFFSET = 1.0; // 1 meter above ground
export const OCEAN_SURFACE_OFFSET = -2.2; // Sea level sits 2.2 units below the coastal airbase plateau

// Fast deterministic 2D gradient noise for sharp ridged alpine terrain & coastline (zero heap allocations)
function terrainGradDot(ix: number, iz: number, dx: number, dz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  // 8 unit-ish gradient directions on the octagon
  switch (h & 7) {
    case 0: return dx;
    case 1: return -dx;
    case 2: return dz;
    case 3: return -dz;
    case 4: return (dx + dz) * 0.70710678;
    case 5: return (-dx + dz) * 0.70710678;
    case 6: return (dx - dz) * 0.70710678;
    default: return (-dx - dz) * 0.70710678;
  }
}

function terrainNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  // Quintic C2 smoothstep for crease-free interpolation
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const n00 = terrainGradDot(ix, iz, fx, fz);
  const n10 = terrainGradDot(ix + 1, iz, fx - 1, fz);
  const n01 = terrainGradDot(ix, iz + 1, fx, fz - 1);
  const n11 = terrainGradDot(ix + 1, iz + 1, fx - 1, fz - 1);

  const nx0 = n00 + (n10 - n00) * ux;
  const nx1 = n01 + (n11 - n01) * ux;
  return nx0 + (nx1 - nx0) * uz;
}

/**
 * Signed distance from the organic curving coastline:
 *   < 0 : inland continent (airbase & alpine mountain ranges)
 *   = 0 : shoreline
 *   > 0 : open ocean (toward the sunlit +X/+Z horizon)
 */
export function calculateCoastSignedDistance(x: number, z: number): number {
  // Ocean lies on the sunlit (+X, +Z) side so sunset/daylight glints across the water
  const axis = x * 0.76 + z * 0.65;
  const wobble =
    terrainNoise2D(x * 0.00055 + 2.4, z * 0.00055 - 4.1) * 260.0 +
    terrainNoise2D(x * 0.00145 - 7.1, z * 0.00145 + 3.6) * 85.0 +
    terrainNoise2D(x * 0.0032 + 1.9, z * 0.0032 - 5.2) * 24.0;
  return axis + wobble - 260.0;
}

/**
 * Computes the true terrain & seabed elevation relative to GROUND_BASE_Y.
 * - Flat coastal airbase plateau (0.0) around the origin.
 * - Curves down across sandy beaches and coastal cliffs into an open ocean basin on the +X/+Z side.
 * - Rises inland into sharp, concave alpine ridged multifractal mountain chains.
 */
export function calculateTerrainBedHeight(x: number, z: number): number {
  const d = Math.sqrt(x * x + z * z);
  const flatRadius = 152.0;

  // Keep the airbase runways & apron strictly level at 0.0
  if (d <= flatRadius) {
    return 0.0;
  }

  // Smooth zero-slope departure from the flat airbase plateau
  const tFlat = Math.min(1.0, (d - flatRadius) / 210.0);
  const flatBlend = tFlat * tFlat * (3.0 - 2.0 * tFlat);

  // Coastline mask: 1.0 deep inland -> 0.0 at shoreline -> negative into ocean
  const coastDist = calculateCoastSignedDistance(x, z);

  // Ocean basin floor dropoff past the shoreline (blended by flatBlend so airfield never floods)
  if (coastDist > 60.0) {
    // Deep open ocean seabed (smoothly levels at -23.7 so ocean floor stays coarse & clean)
    const seaT = Math.min(1.0, (coastDist - 60.0) / 240.0);
    const seaSmooth = seaT * seaT * (3.0 - 2.0 * seaT);
    const seabed = OCEAN_SURFACE_OFFSET - 3.5 - seaSmooth * 18.0;

    // Occasional distant rocky coastal islands rising smoothly out of the ocean
    if (coastDist > 380.0) {
      const islandSeed = terrainNoise2D(x * 0.00095 - 12.7, z * 0.00095 + 6.3) * 1.45;
      if (islandSeed > 0.50) {
        const offT = Math.min(1.0, (coastDist - 380.0) / 220.0);
        const offMask = offT * offT * (3.0 - 2.0 * offT);
        const it = Math.min(1.0, (islandSeed - 0.50) / 0.50);
        const ridge =
          1.0 -
          Math.abs(
            Math.max(-1, Math.min(1, terrainNoise2D(x * 0.0036 + 4.1, z * 0.0036 - 2.2) * 1.45))
          );
        const islandH = Math.pow(it, 1.35) * offMask * (38.0 + ridge * ridge * 64.0);
        return (seabed + islandH) * flatBlend;
      }
    }

    return seabed * flatBlend;
  }

  // Progressive coastal elevation taper: full alpine heights deep inland (coastDist <= -1050),
  // stepping down through foothills and low coastal hills as terrain approaches the shoreline.
  const coastTaperSpan = 1050.0;
  let landMask = 1.0;
  let beachDrop = 0.0;
  if (coastDist > -coastTaperSpan) {
    const mT = Math.max(0.0, Math.min(1.0, -coastDist / coastTaperSpan));
    const smoothCoastal = mT * mT * (3.0 - 2.0 * mT);
    landMask = Math.pow(smoothCoastal, 1.2);
  }
  if (coastDist > -45.0) {
    // Gentle coastal apron dropping from 0.0 at coastDist=-45 through sea level at coastDist=0 to -5.7 at +60
    const bT = Math.max(0.0, Math.min(1.0, (coastDist + 45.0) / 105.0));
    const bSmooth = bT * bT * (3.0 - 2.0 * bT);
    beachDrop = bSmooth * (OCEAN_SURFACE_OFFSET - 3.5);
  }

  // Subtle organic domain warping so mountain chains curve naturally
  const warpFreq = 0.0014;
  const wx = x + terrainNoise2D(x * warpFreq + 3.1, z * warpFreq + 1.7) * 95.0;
  const wz = z + terrainNoise2D(x * warpFreq - 5.4, z * warpFreq + 8.3) * 95.0;

  // 4-octave rotated Musgrave ridged multifractal
  // 2D gradient noise peaks around ±0.7, so we scale by 1.45 to span [-1, 1]
  let px = wx * 0.0021;
  let pz = wz * 0.0021;
  let amplitude = 1.0;
  let weight = 1.0;
  let ridgedSum = 0.0;

  for (let oct = 0; oct < 4; oct++) {
    const n = Math.max(-1.0, Math.min(1.0, terrainNoise2D(px, pz) * 1.45));
    // Sharp V-ridge crest with steep concave alpine flanks
    let signal = 1.0 - Math.abs(n);
    signal = signal * signal;
    signal *= weight;
    weight = Math.max(0.08, Math.min(1.0, signal * 2.1));

    ridgedSum += signal * amplitude;

    // Rotate by orthonormal 3-4-5 matrix and scale by lacunarity ~2.08
    const nx = (px * 0.8 - pz * 0.6) * 2.08 + 11.3;
    const nz = (px * 0.6 + pz * 0.8) * 2.08 - 7.9;
    px = nx;
    pz = nz;
    amplitude *= 0.48;
  }

  // Concave alpine shaping: wide open valleys sweeping steeply into sharp pyramidal peaks
  const normalized = Math.max(0.0, Math.min(1.15, ridgedSum / 1.55));
  const shaped = Math.pow(normalized, 1.75);

  // Broad regional massif modulation so distinct mountain ranges separate across open valleys
  const massifRaw = Math.max(
    -1.0,
    Math.min(1.0, terrainNoise2D(wx * 0.001 + 17.2, wz * 0.001 - 9.4) * 1.45)
  );
  const massif = 0.42 + 0.72 * (massifRaw * 0.5 + 0.5);

  // Keep alpine peaks dramatic while staying cleanly beneath the distant cloud stratum
  const heightScale = 58.0 + Math.min(44.0, Math.max(0.0, (d - 280.0) * 0.032));
  const mountainH = shaped * massif * landMask * heightScale;

  return (mountainH + beachDrop) * flatBlend;
}

/**
 * Returns the solid/water surface elevation relative to GROUND_BASE_Y for flight collision avoidance
 * (clamped at ocean surface level so aircraft stay above water).
 */
export function calculateTerrainHeight(x: number, z: number): number {
  return Math.max(OCEAN_SURFACE_OFFSET, calculateTerrainBedHeight(x, z));
}
