import * as THREE from 'three';

export type Team = 'orange' | 'purple';
export type AiRole = 'attacking' | 'following';
export type CameraMode =
  | 'cinematic'
  | 'director'
  | 'chase'
  | 'firstPerson'
  | 'thirdPerson'
  | 'dogfight'
  | 'orbit'
  | 'tactical';
export type SkyTheme = 'sunset' | 'twilight' | 'desert' | 'vector';
export type CloudMode = 'volumetric' | 'canopy';
export type ProceduralProfileId =
  | 'j20'
  | 'su57'
  | 'berkut'
  | 'euro'
  | 'raptor'
  | 'tomcat';

export type JetModelPreset =
  | 'vf1-mix'
  | 'macross-plus'
  | 'zentradi-mix'
  | 'yukikaze-mix'
  | 'all-macross'
  | '_vf1ss'
  | '_vf1s'
  | '_vf1js'
  | '_vf1j'
  | '_vf1as'
  | '_vf1a'
  | 'vf1s_sv'
  | 'vf1as'
  | 'vf1ab'
  | 'vf1d'
  | 'vf1j_jasdf'
  | 've1'
  | 'vt1'
  | 'vf0'
  | 'vf11'
  | 'vf11f'
  | 'yf19'
  | 'yf19f'
  | 'yf21'
  | 'yf21_b'
  | 'yf21_bfp'
  | 'yf21_bg'
  | 'yf21fp_ver.02'
  | 'queadlaunn-rau'
  | 'queadlaunn-rau-c'
  | 'queadlaunn-rau-red'
  | 'queadlaunn-rau-purple'
  | 'ffr31'
  | 'ffr31mrd'
  | 'ffr31mrd_fg'
  | 'ffr41'
  | 'frx00'
  | 'EP'
  | 'limande'
  | 'f15c_isaf'
  | 'f15eisaf'
  | 'f15j-p'
  | 'FFR-41MR'
  | 'fa-1b'
  | 'fa-2c'
  | 'ffr-31mr-d'
  | 'ffr-31mr'
  | 'ffr-41mr_ram'
  | 'g_sylph'
  | 'ts-x1'
  | 'sfish'
  | 'type12'
  | 'wg-light'
  | 'procedural'
  | 'proc-j20'
  | 'proc-su57'
  | 'proc-berkut'
  | 'proc-euro'
  | 'proc-raptor'
  | 'proc-tomcat';

export interface TracerState {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  life: number;
  sourceTeam: Team;
}

export interface FlareState {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
}

export interface MissileState {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  life: number;
  maxLife: number;
  age: number;
  targetId: string | null;
  sourceId: string;
  sourceTeam: Team;
  willDetonate: boolean;
  // Macross "Itano Circus" flight choreography
  launchKick: THREE.Vector3;
  weavePhase: number;
  weaveFreq: number;
  weaveAmp: number;
  breakOffDir: THREE.Vector3;
  lostLock: boolean;
}

export interface BurstState {
  active: boolean;
  burstsLeft: number;
  tracersLeftInBurst: number;
  nextShotTimer: number;
  isKillShot: boolean;
}

export interface FlareDeploymentState {
  deploying: boolean;
  flaresLeft: number;
  nextFlareTimer: number;
}

export interface MissileSalvoState {
  active: boolean;
  missilesLeft: number;
  salvoIndex: number;
  nextMissileTimer: number;
  targetId: string | null;
  salvoWillHit: boolean;
}

export interface BattleEntity {
  id: string;
  callsign: string;
  team: Team;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  isDestroyed: boolean;
  isWrecked: boolean;
  destroyedAt: number | null;
  // Visual banking & rotation smoothing
  bankAngle: number;
  targetBankAngle: number;
  previousPosition: THREE.Vector3;
  // AI
  aiState: AiRole;
  targetId: string | null;
  partnerId: string | null;
  roleChangeTimer: number;
  disengagementAltitude: number | null;
  // Combat
  fireCooldown: number;
  burstState: BurstState;
  flareState: FlareDeploymentState;
  missileSalvoState: MissileSalvoState;
  wreckageAngularVelocity: THREE.Vector3 | null;
  modelCycleIndex?: number;
}

export type ExplosionParticleKind = 'core' | 'fire' | 'spark' | 'smoke';

export interface ExplosionParticle {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  color: THREE.Color;
  size: number;
  maxLife: number;
  life: number;
  kind?: ExplosionParticleKind;
  seed?: number;
}

export interface Shockwave {
  id: string;
  position: THREE.Vector3;
  radius: number;
  maxRadius: number;
  opacity: number;
  color: THREE.Color;
}

export interface CombatEvent {
  type: 'missile_launch' | 'gun_burst' | 'flare_deployed' | 'kill_shot' | 'destroyed' | 'respawn';
  sourceId: string;
  targetId?: string;
  position: THREE.Vector3;
  team: Team;
  message: string;
  timestamp: number;
}

export interface SoundEffectEvent {
  kind: 'gun_burst' | 'missile_launch' | 'flare_pop' | 'explosion';
  position: THREE.Vector3;
  variant?: 'air_kill' | 'ground_impact' | 'missile_impact';
  salvoSlot?: number;
}
