import * as THREE from 'three';
import { Team } from '../../simulation/types';

export type CockpitElementId = 'pilot' | 'seat' | 'hud' | 'consoles' | 'decks';

export interface CockpitElementTransform {
  pos: [number, number, number];
  rotDeg: [number, number, number];
  scale: number;
}

export type CockpitElementTuning = Record<CockpitElementId, CockpitElementTransform>;

export const COCKPIT_ELEMENT_META: {
  id: CockpitElementId;
  label: string;
  hint: string;
}[] = [
  { id: 'pilot', label: 'Pilot', hint: 'Flight suit, helmet, ears, oxygen mask & visor' },
  { id: 'seat', label: 'Seat', hint: 'ACES II seat back, headrest bolsters & ejection loop' },
  { id: 'hud', label: 'HUD', hint: 'Glare shield, HUD struts & glowing combiner glass' },
  { id: 'consoles', label: 'Consoles', hint: 'Side avionics bays & switch bezels flanking the pilot' },
  { id: 'decks', label: 'Decks', hint: 'Trapezoidal cockpit floor, aft deck, actuator rails & coaming' },
];

export function createDefaultCockpitTuning(): CockpitElementTuning {
  return {
    pilot: { pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: 1 },
    seat: { pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: 1 },
    hud: { pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: 1 },
    consoles: { pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: 1 },
    decks: { pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: 1 },
  };
}

export interface SdfPilotHandle {
  mesh: THREE.Mesh;
  syncLighting: (
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ) => void;
  setElementTuning: (tuning: Partial<CockpitElementTuning>) => void;
  dispose: () => void;
}

export interface SdfPilotConfig {
  team: Team;
  boxWidth: number;
  boxHeight: number;
  boxLength: number;
  canopyZBack?: number;
  canopyZFront?: number;
  canopyHalfWidth?: number;
}

/**
 * Raymarched Signed Distance Field (SDF) Pilot & Cockpit Interior:
 * - Sculpted inside the canopy arch in isotropic metric local space:
 *   dark-gray trapezoidal cockpit floor & ribbed structural coaming extending ahead of the
 *   dashboard and behind the seat, side console avionics bays filling the oval canopy rim,
 *   ACES II ejection seat + side head-restraint bolsters + yellow ejection loop,
 *   flight-suit shoulders & harness, pilot helmet + oxygen mask, glossy gold/cyan visor,
 *   instrument glare-shield, and luminous emerald-cyan HUD combiner glass.
 * - Vertex-distance culled past 145m for zero fragment cost on distant aircraft.
 * - Clipped strictly inside the oval canopy dome so zero voxels spill outside the canopy sill.
 */
export function createSdfPilotCockpit(cfg: SdfPilotConfig): SdfPilotHandle {
  const { team, boxWidth, boxHeight, boxLength } = cfg;
  const canopyZBack = cfg.canopyZBack ?? -boxLength * 0.5;
  const canopyZFront = cfg.canopyZFront ?? boxLength * 0.5;
  const canopyHalfWidth = cfg.canopyHalfWidth ?? boxWidth * 0.5;

  const geo = new THREE.BoxGeometry(boxWidth, boxHeight, boxLength);
  geo.translate(0, boxHeight * 0.5, 0);

  const visorColor =
    team === 'orange' ? new THREE.Color(0xf6b93b) : new THREE.Color(0x5eead4);
  const helmetColor =
    team === 'orange' ? new THREE.Color(0xdcd6cc) : new THREE.Color(0xcfd4e3);

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uBoxHalf: { value: new THREE.Vector3(boxWidth * 0.5, boxHeight, boxLength * 0.5) },
      uCanopyZSpan: { value: new THREE.Vector2(canopyZBack, canopyZFront) },
      uCanopyHalfW: { value: canopyHalfWidth },
      uSunDirection: { value: new THREE.Vector3(0.6, 0.45, 0.65).normalize() },
      uSunColor: { value: new THREE.Color(0xffb478) },
      uFogColor: { value: new THREE.Color(0xd97d54) },
      uFogDensity: { value: 0.00024 },
      uVisorColor: { value: visorColor },
      uHelmetColor: { value: helmetColor },
      uMaxDistance: { value: 145.0 },
      uPilotOffsetScale: { value: new THREE.Vector4(0, 0, 0, 1) },
      uPilotRotRad: { value: new THREE.Vector3(0, 0, 0) },
      uSeatOffsetScale: { value: new THREE.Vector4(0, 0, 0, 1) },
      uSeatRotRad: { value: new THREE.Vector3(0, 0, 0) },
      uHudOffsetScale: { value: new THREE.Vector4(0, 0, 0, 1) },
      uHudRotRad: { value: new THREE.Vector3(0, 0, 0) },
      uConsolesOffsetScale: { value: new THREE.Vector4(0, 0, 0, 1) },
      uConsolesRotRad: { value: new THREE.Vector3(0, 0, 0) },
      uDecksOffsetScale: { value: new THREE.Vector4(0, 0, 0, 1) },
      uDecksRotRad: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      out vec3 vLocalPos;
      out vec3 vLocalCamPos;
      out vec3 vLocalSunDir;
      out float vCamDist;
      flat out mat4 vModelMatrix;
      flat out mat4 vViewProjMatrix;

      uniform vec3 uSunDirection;
      uniform vec3 uBoxHalf;
      uniform float uMaxDistance;

      void main() {
        vec3 centerWorld = (modelMatrix * vec4(0.0, uBoxHalf.y * 0.5, 0.0, 1.0)).xyz;
        float camDist = length(cameraPosition - centerWorld);

        vModelMatrix = modelMatrix;
        vViewProjMatrix = projectionMatrix * viewMatrix;

        if (camDist > uMaxDistance) {
          vLocalPos = vec3(0.0);
          vLocalCamPos = vec3(0.0);
          vLocalSunDir = vec3(0.0, 1.0, 0.0);
          vCamDist = camDist;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        mat4 invModel = inverse(modelMatrix);

        vLocalPos = position;
        vLocalCamPos = (invModel * vec4(cameraPosition, 1.0)).xyz;
        vLocalSunDir = normalize((invModel * vec4(uSunDirection, 0.0)).xyz);
        vCamDist = camDist;

        gl_Position = vViewProjMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uBoxHalf;
      uniform vec2 uCanopyZSpan;
      uniform float uCanopyHalfW;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uVisorColor;
      uniform vec3 uHelmetColor;
      uniform float uMaxDistance;
      uniform vec4 uPilotOffsetScale;
      uniform vec3 uPilotRotRad;
      uniform vec4 uSeatOffsetScale;
      uniform vec3 uSeatRotRad;
      uniform vec4 uHudOffsetScale;
      uniform vec3 uHudRotRad;
      uniform vec4 uConsolesOffsetScale;
      uniform vec3 uConsolesRotRad;
      uniform vec4 uDecksOffsetScale;
      uniform vec3 uDecksRotRad;

      #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
        uniform float logDepthBufFC;
      #endif

      in vec3 vLocalPos;
      in vec3 vLocalCamPos;
      in vec3 vLocalSunDir;
      in float vCamDist;
      flat in mat4 vModelMatrix;
      flat in mat4 vViewProjMatrix;

      out vec4 fragColor;

      vec2 intersectCockpitBox(vec3 ro, vec3 rd) {
        vec3 invRd = 1.0 / (rd + vec3(1e-7));
        vec3 boxMin = vec3(-uBoxHalf.x, 0.0, -uBoxHalf.z);
        vec3 boxMax = vec3( uBoxHalf.x, uBoxHalf.y, uBoxHalf.z);
        vec3 t0 = (boxMin - ro) * invRd;
        vec3 t1 = (boxMax - ro) * invRd;
        vec3 tMin = min(t0, t1);
        vec3 tMax = max(t0, t1);
        float tNear = max(max(tMin.x, tMin.y), tMin.z);
        float tFar = min(min(tMax.x, tMax.y), tMax.z);
        return vec2(tNear, tFar);
      }

      float sdSphere(vec3 p, float r) {
        return length(p) - r;
      }

      float sdRoundBox(vec3 p, vec3 b, float r) {
        vec3 q = abs(p) - b;
        return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
      }

      float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
        vec3 pa = p - a, ba = b - a;
        float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
        return length(pa - ba * h) - r;
      }

      float sdTorus(vec3 p, vec2 t) {
        vec2 q = vec2(length(p.xz) - t.x, p.y);
        return length(q) - t.y;
      }

      float smin(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
        return mix(b, a, h) - k * h * (1.0 - h);
      }

      vec3 rotX(vec3 p, float a) {
        float c = cos(a);
        float s = sin(a);
        return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
      }

      vec3 rotY(vec3 p, float a) {
        float c = cos(a);
        float s = sin(a);
        return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
      }

      vec3 rotZ(vec3 p, float a) {
        float c = cos(a);
        float s = sin(a);
        return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
      }

      vec3 transformElem(vec3 q, vec3 pivot, vec4 offScale, vec3 rotRad) {
        vec3 d = q - (pivot + offScale.xyz);
        d = rotZ(d, -rotRad.z);
        d = rotX(d, -rotRad.x);
        d = rotY(d, -rotRad.y);
        d /= max(0.25, offScale.w);
        return d + pivot;
      }

      // Tuned baseline cockpit layout (applied before live inspector offsets)
      const vec4 BASE_PILOT_OFF_SCALE = vec4(0.0, -0.015, 0.17, 0.9);
      const vec3 BASE_PILOT_ROT_RAD = vec3(-0.33161256, 0.0, 0.0); // -19 deg pitch
      const vec4 BASE_SEAT_OFF_SCALE = vec4(0.0, -0.11, 0.15, 1.14);
      const vec3 BASE_SEAT_ROT_RAD = vec3(0.0, 0.0, 0.0);
      const vec4 BASE_HUD_OFF_SCALE = vec4(0.0, -0.045, 0.095, 1.0);
      const vec3 BASE_HUD_ROT_RAD = vec3(0.0, 0.0, 0.0);
      const vec4 BASE_CONSOLES_OFF_SCALE = vec4(0.0, -0.06, 0.15, 1.34);
      const vec3 BASE_CONSOLES_ROT_RAD = vec3(0.0, 0.0, 0.0);
      const vec4 BASE_DECKS_OFF_SCALE = vec4(0.0, -0.055, 0.015, 0.94);
      const vec3 BASE_DECKS_ROT_RAD = vec3(0.06981317, 0.0, 0.0); // +4 deg pitch

      // Exact canopy-oval dome clip so structural decks fill the oval canopy intersection cleanly
      float sdInsideCanopyOval(vec3 p) {
        float zTotal = max(0.05, uCanopyZSpan.y - uCanopyZSpan.x);
        float uCan = clamp((uCanopyZSpan.y - p.z) / zTotal, 0.02, 0.98);
        float peakU = clamp(uCanopyZSpan.y / zTotal, 0.12, 0.88);
        float arch = uCan <= peakU
          ? sin((uCan / peakU) * 1.5707963)
          : cos(((uCan - peakU) / max(0.05, 1.0 - peakU)) * 1.5707963);
        float ovalW = max(0.03, uCanopyHalfW * pow(sin(uCan * 3.14159265), 0.58) * 0.94);
        float ovalH = max(0.03, uBoxHalf.y * pow(max(0.0, arch), 0.78) * 0.96);
        vec2 ell = vec2(p.x / ovalW, max(p.y, 0.0) / ovalH);
        return (length(ell) - 1.0) * min(ovalW, ovalH);
      }

      // Material IDs:
      // 0 = ejection seat & switches, 1 = flight suit, 2 = helmet shell,
      // 3 = glossy pilot visor, 4 = glare shield & HUD projector,
      // 6 = yellow ejection handle, 7 = dark-gray trapezoidal cockpit deck / machinery
      vec2 mapPilotSdf(vec3 p) {
        float hScale = clamp(uBoxHalf.y / 0.32, 0.75, 1.25);
        vec3 q = p / hScale;
        float dOvalClip = sdInsideCanopyOval(p) / hScale;

        // 0. Dark-Gray Trapezoidal Cockpit Floor, Aft Machinery Deck & Forward Coaming
        vec3 qDecksTuned = transformElem(q, vec3(0.0, 0.045, 0.0), uDecksOffsetScale, uDecksRotRad);
        vec3 qDecks = transformElem(qDecksTuned, vec3(0.0, 0.045, 0.0), BASE_DECKS_OFF_SCALE, BASE_DECKS_ROT_RAD);
        float deckScale = max(0.25, uDecksOffsetScale.w) * BASE_DECKS_OFF_SCALE.w;
        float dBaseFloor = qDecks.y - 0.016;

        // Rear trapezoidal avionics / canopy actuator deck extending behind the seat
        float rearTap = mix(0.21, 0.08, clamp((-qDecks.z - 0.18) / 0.78, 0.0, 1.0));
        float dRearDeck = sdRoundBox(qDecks - vec3(0.0, 0.046, -0.52), vec3(rearTap, 0.048, 0.38), 0.014);
        // Twin canopy actuator struts / structural rails behind seat
        vec3 railP = qDecks - vec3(0.0, 0.098, -0.44);
        railP.x = abs(railP.x) - 0.082;
        float dRearRails = sdRoundBox(rotX(railP, -0.14), vec3(0.022, 0.018, 0.24), 0.006);
        dRearDeck = min(dRearDeck, dRearRails);

        // Forward trapezoidal dashboard coaming & nose avionics bay extending ahead of HUD
        float frontTap = mix(0.20, 0.075, clamp((qDecks.z - 0.34) / 0.65, 0.0, 1.0));
        float dFrontDeck = sdRoundBox(rotX(qDecks - vec3(0.0, 0.042, 0.60), 0.09), vec3(frontTap, 0.042, 0.34), 0.014);

        float dDecks = min(dBaseFloor, min(dRearDeck, dFrontDeck)) * deckScale;

        // Wide sloped side console decks & switch bezels flanking the pilot
        vec3 qConsolesTuned = transformElem(q, vec3(0.0, 0.055, 0.06), uConsolesOffsetScale, uConsolesRotRad);
        vec3 qConsoles = transformElem(qConsolesTuned, vec3(0.0, 0.055, 0.06), BASE_CONSOLES_OFF_SCALE, BASE_CONSOLES_ROT_RAD);
        float conScale = max(0.25, uConsolesOffsetScale.w) * BASE_CONSOLES_OFF_SCALE.w;
        float sideHalfX = mix(0.24, 0.14, clamp(abs(qConsoles.z) / 0.95, 0.0, 1.0));
        vec3 sideDeckP = vec3(abs(qConsoles.x) - 0.185, qConsoles.y - 0.042, qConsoles.z - 0.04);
        float dSideDecks = sdRoundBox(sideDeckP, vec3(sideHalfX * 0.55, 0.028, 0.42), 0.010);
        float consoleRib = sin(qConsoles.z * 58.0) * 0.0022;
        dSideDecks = (dSideDecks + consoleRib * step(0.115, abs(qConsoles.x))) * conScale;

        vec3 consoleP = qConsoles - vec3(0.0, 0.062, 0.08);
        consoleP.x = abs(consoleP.x) - 0.152;
        float dConsoles = sdRoundBox(consoleP, vec3(0.034, 0.022, 0.24), 0.007) * conScale;

        // Clip all structural deck content strictly inside the oval canopy sill
        float dStructure = max(min(dDecks, dSideDecks), dOvalClip);
        dConsoles = max(dConsoles, dOvalClip);

        // 1. ACES II Ejection Seat (reclined back behind pilot)
        vec3 qSeatTuned = transformElem(q, vec3(0.0, 0.155, -0.145), uSeatOffsetScale, uSeatRotRad);
        vec3 qSeat = transformElem(qSeatTuned, vec3(0.0, 0.155, -0.145), BASE_SEAT_OFF_SCALE, BASE_SEAT_ROT_RAD);
        float seatScale = max(0.25, uSeatOffsetScale.w) * BASE_SEAT_OFF_SCALE.w;
        vec3 seatP = rotX(qSeat - vec3(0.0, 0.155, -0.145), 0.20);
        float dSeatBack = sdRoundBox(seatP, vec3(0.088, 0.142, 0.030), 0.012);
        vec3 bolsterP = seatP - vec3(0.0, 0.082, 0.026);
        bolsterP.x = abs(bolsterP.x) - 0.082;
        float dBolsters = sdRoundBox(bolsterP, vec3(0.018, 0.055, 0.042), 0.008);
        float dSeat = min(dSeatBack, dBolsters) * seatScale;

        // Ejection seat yellow pull handle above headrest
        vec3 loopP = rotX(seatP - vec3(0.0, 0.148, 0.032), 0.6);
        float dHandle = sdTorus(loopP, vec2(0.030, 0.008)) * seatScale;

        // 2. Pilot Flight Suit Torso, Rounded Shoulders, Helmet & Visor
        vec3 qPilotTuned = transformElem(q, vec3(0.0, 0.14, 0.0), uPilotOffsetScale, uPilotRotRad);
        vec3 qPilot = transformElem(qPilotTuned, vec3(0.0, 0.14, 0.0), BASE_PILOT_OFF_SCALE, BASE_PILOT_ROT_RAD);
        float pilotScale = max(0.25, uPilotOffsetScale.w) * BASE_PILOT_OFF_SCALE.w;
        float dTorso = sdRoundBox(qPilot - vec3(0.0, 0.065, -0.02), vec3(0.095, 0.068, 0.062), 0.032);
        float dShoulders = sdCapsule(qPilot, vec3(-0.125, 0.104, -0.03), vec3(0.125, 0.104, -0.03), 0.050);
        float dNeck = sdCapsule(qPilot, vec3(0.0, 0.125, -0.01), vec3(0.0, 0.194, 0.0), 0.034);
        float dSuit = smin(smin(dTorso, dShoulders, 0.025), dNeck, 0.018) * pilotScale;

        // 3. Fighter Pilot Helmet + Sculpted Oxygen Mask
        float dHelmetDome = sdSphere(qPilot - vec3(0.0, 0.232, 0.005), 0.082);
        vec3 earP = qPilot - vec3(0.0, 0.218, 0.005);
        earP.x = abs(earP.x) - 0.070;
        float dEars = sdSphere(earP, 0.027);
        float dMask = sdCapsule(qPilot, vec3(0.0, 0.192, 0.032), vec3(0.0, 0.164, 0.100), 0.035);
        float dHelmet = smin(smin(dHelmetDome, dEars, 0.014), dMask, 0.015) * pilotScale;

        // 4. Wrap-around Glossy Sun Visor
        vec3 visorCenter = qPilot - vec3(0.0, 0.236, 0.022);
        float dVisorShell = sdSphere(visorCenter, 0.084);
        float dVisorCrop = max(dVisorShell, max(0.018 - visorCenter.z, abs(visorCenter.y + 0.002) - 0.034)) * pilotScale;

        // 5. Instrument Glare Shield & HUD Projector Frame
        vec3 qHudTuned = transformElem(q, vec3(0.0, 0.12, 0.31), uHudOffsetScale, uHudRotRad);
        vec3 qHud = transformElem(qHudTuned, vec3(0.0, 0.12, 0.31), BASE_HUD_OFF_SCALE, BASE_HUD_ROT_RAD);
        float hudScale = max(0.25, uHudOffsetScale.w) * BASE_HUD_OFF_SCALE.w;
        vec3 shieldP = rotX(qHud - vec3(0.0, 0.082, 0.34), -0.18);
        float dGlare = sdRoundBox(shieldP, vec3(0.145, 0.056, 0.115), 0.016);
        vec3 hudStrutP = rotX(qHud - vec3(0.0, 0.165, 0.295), 0.62);
        hudStrutP.x = abs(hudStrutP.x) - 0.074;
        float dHudStruts = sdRoundBox(hudStrutP, vec3(0.006, 0.056, 0.007), 0.002);
        dGlare = min(dGlare, dHudStruts) * hudScale;

        // Select closest solid SDF primitive & material ID
        vec2 res = vec2(dStructure, 7.0);
        float dSeatAndBezels = min(dSeat, dConsoles);
        if (dSeatAndBezels < res.x) res = vec2(dSeatAndBezels, 0.0);
        if (dSuit < res.x) res = vec2(dSuit, 1.0);
        if (dHelmet < res.x) res = vec2(dHelmet, 2.0);
        if (dVisorCrop < res.x) res = vec2(dVisorCrop, 3.0);
        if (dGlare < res.x) res = vec2(dGlare, 4.0);
        if (dHandle < res.x) res = vec2(dHandle, 6.0);

        return vec2(res.x * hScale, res.y);
      }

      float mapHudGlass(vec3 p) {
        float hScale = clamp(uBoxHalf.y / 0.32, 0.75, 1.25);
        vec3 q = p / hScale;
        vec3 qHudTuned = transformElem(q, vec3(0.0, 0.12, 0.31), uHudOffsetScale, uHudRotRad);
        vec3 qHud = transformElem(qHudTuned, vec3(0.0, 0.12, 0.31), BASE_HUD_OFF_SCALE, BASE_HUD_ROT_RAD);
        float hudScale = max(0.25, uHudOffsetScale.w) * BASE_HUD_OFF_SCALE.w;
        vec3 hudP = rotX(qHud - vec3(0.0, 0.185, 0.295), 0.62);
        return sdRoundBox(hudP, vec3(0.068, 0.052, 0.003), 0.002) * hudScale * hScale;
      }

      vec3 calcPilotNormal(vec3 p) {
        const vec2 e = vec2(0.0025, -0.0025);
        return normalize(
          e.xyy * mapPilotSdf(p + e.xyy).x +
          e.yyx * mapPilotSdf(p + e.yyx).x +
          e.yxy * mapPilotSdf(p + e.yxy).x +
          e.xxx * mapPilotSdf(p + e.xxx).x
        );
      }

      void main() {
        if (vCamDist > uMaxDistance) discard;

        vec3 ro = vLocalCamPos;
        vec3 rd = normalize(vLocalPos - vLocalCamPos);

        vec2 bounds = intersectCockpitBox(ro, rd);
        if (bounds.y <= max(0.0, bounds.x)) discard;

        float t = max(0.0, bounds.x);
        float tMax = bounds.y;
        float hitMat = -1.0;
        vec3 hitPos = vec3(0.0);
        float hudHitT = -1.0;

        for (int i = 0; i < 48; i++) {
          vec3 p = ro + rd * t;
          vec2 res = mapPilotSdf(p);
          if (hudHitT < 0.0) {
            float dHud = mapHudGlass(p);
            if (dHud < 0.003) {
              hudHitT = t;
            }
          }
          if (res.x < 0.0025) {
            hitPos = p;
            hitMat = res.y;
            break;
          }
          t += max(res.x * 0.85, 0.004);
          if (t > tMax) break;
        }

        if (hitMat < 0.0 && hudHitT < 0.0) discard;

        float distFade = smoothstep(uMaxDistance, uMaxDistance * 0.80, vCamDist);
        if (distFade <= 0.02) discard;

        if (hitMat < 0.0) {
          // Ray passed only through translucent HUD glass (no solid behind it)
          vec3 hudHitPos = ro + rd * hudHitT;
          vec3 worldHud = (vModelMatrix * vec4(hudHitPos, 1.0)).xyz;
          float hudDist = length(cameraPosition - worldHud);
          float hudFog = 1.0 - exp(-uFogDensity * uFogDensity * hudDist * hudDist);
          vec3 hudCol = mix(vec3(0.20, 0.98, 0.74), uFogColor, clamp(hudFog, 0.0, 1.0));
          fragColor = vec4(hudCol, 0.48 * distFade);
          #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
            float viewZ = -(viewMatrix * vec4(worldHud, 1.0)).z;
            gl_FragDepth = log2(max(1.0, 1.0 + viewZ)) * logDepthBufFC * 0.5;
          #else
            vec4 clipHud = vViewProjMatrix * vec4(worldHud, 1.0);
            gl_FragDepth = (clipHud.z / clipHud.w) * 0.5 + 0.5;
          #endif
          return;
        }

        vec3 n = calcPilotNormal(hitPos);
        vec3 viewDir = normalize(vLocalCamPos - hitPos);
        float ndotl = max(dot(n, vLocalSunDir), 0.0);
        float skyFill = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
        float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);

        vec3 halfVec = normalize(vLocalSunDir + viewDir);
        float spec = pow(max(dot(n, halfVec), 0.0), 28.0);

        vec3 col;
        float alpha = 1.0;

        if (hitMat < 0.5) {
          // ACES II seat & console bezels
          col = vec3(0.11, 0.12, 0.145) * (0.40 + 0.36 * skyFill + ndotl * 0.75 * uSunColor);
        } else if (hitMat < 1.5) {
          // Olive/slate flight suit
          vec3 suit = vec3(0.24, 0.27, 0.22);
          col = suit * (0.40 + 0.35 * skyFill) + suit * uSunColor * (ndotl * 0.85);
        } else if (hitMat < 2.5) {
          // Helmet shell + oxygen mask (evaluated in pilot local frame so mask stays aligned when moved/rotated)
          float hScaleHit = clamp(uBoxHalf.y / 0.32, 0.75, 1.25);
          vec3 qPilotHitTuned = transformElem(hitPos / hScaleHit, vec3(0.0, 0.14, 0.0), uPilotOffsetScale, uPilotRotRad);
          vec3 qPilotHit = transformElem(qPilotHitTuned, vec3(0.0, 0.14, 0.0), BASE_PILOT_OFF_SCALE, BASE_PILOT_ROT_RAD);
          bool isMask = qPilotHit.z > 0.030 && qPilotHit.y < 0.180;
          vec3 base = isMask ? vec3(0.14, 0.15, 0.17) : uHelmetColor;
          col = base * (0.42 + 0.34 * skyFill) + base * uSunColor * (ndotl * 0.95) + vec3(0.18) * spec;
        } else if (hitMat < 3.5) {
          // Glossy metallic tinted pilot visor
          float sharpSpec = pow(max(dot(n, halfVec), 0.0), 64.0);
          col = uVisorColor * (0.48 + 0.45 * skyFill + ndotl * 0.75)
              + uSunColor * sharpSpec * 1.45
              + vec3(0.45, 0.55, 0.65) * fresnel;
        } else if (hitMat < 4.5) {
          // Glare shield & HUD struts
          col = vec3(0.09, 0.10, 0.12) * (0.42 + 0.40 * skyFill + ndotl * 0.60);
        } else if (hitMat < 6.5) {
          // High-vis yellow-amber ejection pull loop
          col = vec3(0.95, 0.74, 0.12) * (0.45 + 0.35 * skyFill + ndotl * 0.85);
        } else {
          // Dark-gray machined cockpit floor, trapezoidal aft/forward structural decks & side panels
          float hScaleHit = clamp(uBoxHalf.y / 0.32, 0.75, 1.25);
          vec3 qDeckHitTuned = transformElem(hitPos / hScaleHit, vec3(0.0, 0.045, 0.0), uDecksOffsetScale, uDecksRotRad);
          vec3 qDeckHit = transformElem(qDeckHitTuned, vec3(0.0, 0.045, 0.0), BASE_DECKS_OFF_SCALE, BASE_DECKS_ROT_RAD) * hScaleHit;
          float panelGrid =
            smoothstep(0.04, 0.10, abs(fract(qDeckHit.x * 7.5) - 0.5)) *
            smoothstep(0.04, 0.10, abs(fract(qDeckHit.z * 5.2) - 0.5));
          vec3 deckBase = mix(vec3(0.075, 0.085, 0.105), vec3(0.115, 0.128, 0.152), panelGrid);
          col = deckBase * (0.42 + 0.38 * skyFill) + deckBase * uSunColor * (ndotl * 0.65);
        }

        if (hudHitT >= 0.0) {
          col = mix(col, vec3(0.22, 0.98, 0.75), 0.32);
        }

        // Seamless exponential horizon fog
        vec3 worldHit = (vModelMatrix * vec4(hitPos, 1.0)).xyz;
        float hitDist = length(cameraPosition - worldHit);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * hitDist * hitDist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        fragColor = vec4(col, alpha * distFade);

        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          float viewZ = -(viewMatrix * vec4(worldHit, 1.0)).z;
          gl_FragDepth = log2(max(1.0, 1.0 + viewZ)) * logDepthBufFC * 0.5;
        #else
          vec4 clipHit = vViewProjMatrix * vec4(worldHit, 1.0);
          gl_FragDepth = (clipHit.z / clipHit.w) * 0.5 + 0.5;
        #endif
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: true,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.isSdfCockpit = true;

  return {
    mesh,
    syncLighting(sunDir, sunColor, fogColor, fogDensity) {
      material.uniforms.uSunDirection.value.copy(sunDir).normalize();
      material.uniforms.uSunColor.value.copy(sunColor);
      material.uniforms.uFogColor.value.copy(fogColor);
      material.uniforms.uFogDensity.value = fogDensity;
    },
    setElementTuning(tuning) {
      const deg2Rad = Math.PI / 180;
      const apply = (
        cfgElem: CockpitElementTransform | undefined,
        offScaleUniform: THREE.Vector4,
        rotUniform: THREE.Vector3
      ) => {
        if (!cfgElem) return;
        offScaleUniform.set(
          cfgElem.pos[0],
          cfgElem.pos[1],
          cfgElem.pos[2],
          Math.max(0.25, cfgElem.scale)
        );
        rotUniform.set(
          cfgElem.rotDeg[0] * deg2Rad,
          cfgElem.rotDeg[1] * deg2Rad,
          cfgElem.rotDeg[2] * deg2Rad
        );
      };
      apply(tuning.pilot, material.uniforms.uPilotOffsetScale.value, material.uniforms.uPilotRotRad.value);
      apply(tuning.seat, material.uniforms.uSeatOffsetScale.value, material.uniforms.uSeatRotRad.value);
      apply(tuning.hud, material.uniforms.uHudOffsetScale.value, material.uniforms.uHudRotRad.value);
      apply(tuning.consoles, material.uniforms.uConsolesOffsetScale.value, material.uniforms.uConsolesRotRad.value);
      apply(tuning.decks, material.uniforms.uDecksOffsetScale.value, material.uniforms.uDecksRotRad.value);
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
