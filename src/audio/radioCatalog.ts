export type RadioEventCategory =
  | 'missile_launch'
  | 'gun_burst'
  | 'flare_deployed'
  | 'kill_air'
  | 'mayday'
  | 'ground_impact'
  | 'respawn';

export type RadioSpeakerId =
  | 'eagle1'
  | 'eagle2'
  | 'viper1'
  | 'viper2'
  | 'meltrandi1'
  | 'meltrandi2'
  | 'awacs';

export type GeminiPrebuiltVoice =
  | 'Fenrir'
  | 'Kore'
  | 'Charon'
  | 'Puck'
  | 'Aoede'
  | 'Leda'
  | 'Zephyr';

export type RadioTeam = 'orange' | 'purple' | 'meltrandi' | 'awacs';

export interface RadioSpeakerProfile {
  id: RadioSpeakerId;
  callsign: string;
  team: RadioTeam;
  voiceName: GeminiPrebuiltVoice;
  /** Subtle pitch/EQ personality tint for realtime radio post-FX */
  highpassHz: number;
  lowpassHz: number;
  rogerBeep: boolean;
}

export interface RadioClipDefinition {
  id: string;
  filename: string;
  category: RadioEventCategory;
  speakerId: RadioSpeakerId;
  callsign: string;
  team: RadioTeam;
  voiceName: GeminiPrebuiltVoice;
  text: string;
  style: string;
  priority: 1 | 2 | 3;
}

export const RADIO_SPEAKERS: Record<RadioSpeakerId, RadioSpeakerProfile> = {
  eagle1: {
    id: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    highpassHz: 370,
    lowpassHz: 2900,
    rogerBeep: true,
  },
  eagle2: {
    id: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    highpassHz: 420,
    lowpassHz: 3100,
    rogerBeep: true,
  },
  viper1: {
    id: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    highpassHz: 340,
    lowpassHz: 2650,
    rogerBeep: false,
  },
  viper2: {
    id: 'viper2',
    callsign: 'VIPER WING',
    team: 'purple',
    voiceName: 'Puck',
    highpassHz: 390,
    lowpassHz: 2800,
    rogerBeep: false,
  },
  meltrandi1: {
    id: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    highpassHz: 405,
    lowpassHz: 3050,
    rogerBeep: false,
  },
  meltrandi2: {
    id: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    highpassHz: 435,
    lowpassHz: 3180,
    rogerBeep: false,
  },
  awacs: {
    id: 'awacs',
    callsign: 'AWACS SKY EYE',
    team: 'awacs',
    voiceName: 'Zephyr',
    highpassHz: 320,
    lowpassHz: 3250,
    rogerBeep: true,
  },
};

export const RADIO_CATEGORY_LABELS: Record<RadioEventCategory, string> = {
  missile_launch: 'Missile Salvo (Fox 2)',
  gun_burst: 'Vulcan Cannon Run',
  flare_deployed: 'Incoming / Flares',
  kill_air: 'Air-to-Air Kill',
  mayday: 'Pilot Hit / Mayday',
  ground_impact: 'Terrain Impact',
  respawn: 'Airspace Reinforcement',
};

const PILOT_STYLE_FOCUSED =
  'Crisp, urgent military fighter pilot over tactical cockpit radio, fast decisive cadence, slight adrenaline';
const PILOT_STYLE_INTENSE =
  'High-adrenaline fighter pilot pulling hard Gs over cockpit radio, strained, fast and urgent';
const PILOT_STYLE_TRIUMPH =
  'Sharp, energized fighter pilot confirming an aerial kill over cockpit radio, punchy delivery';
const PILOT_STYLE_MAYDAY =
  'Panicked, strained fighter pilot shouting over emergency cockpit radio while aircraft spins out';
const MELTRANDI_STYLE_FOCUSED =
  'Fierce, commanding female ace warrior pilot (Meltrandi militia) over tactical cockpit radio, intense, proud, fast decisive cadence';
const MELTRANDI_STYLE_INTENSE =
  'Fierce, high-adrenaline female ace warrior pilot pulling extreme Gs over cockpit radio, strained and urgent';
const MELTRANDI_STYLE_TRIUMPH =
  'Proud, fierce female ace warrior pilot confirming an aerial kill over cockpit radio, sharp victorious delivery';
const MELTRANDI_STYLE_MAYDAY =
  'Defiant, strained female warrior pilot shouting over emergency cockpit radio as her unit loses control';
const AWACS_STYLE =
  'Calm, authoritative airborne radar controller (AWACS) over military VHF radio, clipped and steady';

export const RADIO_CATALOG: RadioClipDefinition[] = [
  // --- Missile Launches (Fox 2) ---
  {
    id: 'missile_launch_eagle1_01',
    filename: 'missile_launch_eagle1_01.wav',
    category: 'missile_launch',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Fox two! Salvo away, tracking bandit!',
    style: PILOT_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'missile_launch_eagle1_02',
    filename: 'missile_launch_eagle1_02.wav',
    category: 'missile_launch',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Good tone! Missiles off the rail!',
    style: PILOT_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'missile_launch_eagle2_01',
    filename: 'missile_launch_eagle2_01.wav',
    category: 'missile_launch',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Fox two, Eagle two! Three away!',
    style: PILOT_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'missile_launch_eagle2_02',
    filename: 'missile_launch_eagle2_02.wav',
    category: 'missile_launch',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Locked on, firing full salvo!',
    style: PILOT_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'missile_launch_viper1_01',
    filename: 'missile_launch_viper1_01.wav',
    category: 'missile_launch',
    speakerId: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    text: 'Viper lead, Fox two! Watch them weave!',
    style: PILOT_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'missile_launch_viper2_01',
    filename: 'missile_launch_viper2_01.wav',
    category: 'missile_launch',
    speakerId: 'viper2',
    callsign: 'VIPER WING',
    team: 'purple',
    voiceName: 'Puck',
    text: 'Missiles out! Try dodging these!',
    style: PILOT_STYLE_FOCUSED,
    priority: 2,
  },

  // --- Vulcan Cannon Runs ---
  {
    id: 'gun_burst_eagle1_01',
    filename: 'gun_burst_eagle1_01.wav',
    category: 'gun_burst',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Too close for missiles, switching to guns!',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'gun_burst_eagle2_01',
    filename: 'gun_burst_eagle2_01.wav',
    category: 'gun_burst',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Guns hot! Lining him up!',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'gun_burst_viper1_01',
    filename: 'gun_burst_viper1_01.wav',
    category: 'gun_burst',
    speakerId: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    text: 'In range! Guns, guns, guns!',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'gun_burst_viper2_01',
    filename: 'gun_burst_viper2_01.wav',
    category: 'gun_burst',
    speakerId: 'viper2',
    callsign: 'VIPER WING',
    team: 'purple',
    voiceName: 'Puck',
    text: 'Got him in my sights! Firing cannon!',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },

  // --- Countermeasure Flares / Missile Evasion ---
  {
    id: 'flare_deployed_eagle1_01',
    filename: 'flare_deployed_eagle1_01.wav',
    category: 'flare_deployed',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Missile lock! Dumping flares, breaking hard!',
    style: PILOT_STYLE_INTENSE,
    priority: 2,
  },
  {
    id: 'flare_deployed_eagle1_02',
    filename: 'flare_deployed_eagle1_02.wav',
    category: 'flare_deployed',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Chaff, flare! Pulling hard left!',
    style: PILOT_STYLE_INTENSE,
    priority: 2,
  },
  {
    id: 'flare_deployed_eagle2_01',
    filename: 'flare_deployed_eagle2_01.wav',
    category: 'flare_deployed',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Inbound salvo! Flares out, evading!',
    style: PILOT_STYLE_INTENSE,
    priority: 2,
  },
  {
    id: 'flare_deployed_viper1_01',
    filename: 'flare_deployed_viper1_01.wav',
    category: 'flare_deployed',
    speakerId: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    text: 'Spiked! Deploying countermeasures!',
    style: PILOT_STYLE_INTENSE,
    priority: 2,
  },
  {
    id: 'flare_deployed_viper2_01',
    filename: 'flare_deployed_viper2_01.wav',
    category: 'flare_deployed',
    speakerId: 'viper2',
    callsign: 'VIPER WING',
    team: 'purple',
    voiceName: 'Puck',
    text: 'Incoming missiles! Popping flares!',
    style: PILOT_STYLE_INTENSE,
    priority: 2,
  },

  // --- Air-to-Air Kills ---
  {
    id: 'kill_air_eagle1_01',
    filename: 'kill_air_eagle1_01.wav',
    category: 'kill_air',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Splash one! Bandit going down in flames!',
    style: PILOT_STYLE_TRIUMPH,
    priority: 3,
  },
  {
    id: 'kill_air_eagle1_02',
    filename: 'kill_air_eagle1_02.wav',
    category: 'kill_air',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Direct hit! Scratch one bogey!',
    style: PILOT_STYLE_TRIUMPH,
    priority: 3,
  },
  {
    id: 'kill_air_eagle2_01',
    filename: 'kill_air_eagle2_01.wav',
    category: 'kill_air',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Splash! Target destroyed, good kill!',
    style: PILOT_STYLE_TRIUMPH,
    priority: 3,
  },
  {
    id: 'kill_air_viper1_01',
    filename: 'kill_air_viper1_01.wav',
    category: 'kill_air',
    speakerId: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    text: 'Target hit! He is going down!',
    style: PILOT_STYLE_TRIUMPH,
    priority: 3,
  },
  {
    id: 'kill_air_awacs_01',
    filename: 'kill_air_awacs_01.wav',
    category: 'kill_air',
    speakerId: 'awacs',
    callsign: 'AWACS SKY EYE',
    team: 'awacs',
    voiceName: 'Zephyr',
    text: 'Splash confirmed. One hostile down.',
    style: AWACS_STYLE,
    priority: 3,
  },

  // --- Mayday / Pilot Hit ---
  {
    id: 'mayday_eagle1_01',
    filename: 'mayday_eagle1_01.wav',
    category: 'mayday',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'I am hit! Losing hydraulics, going down!',
    style: PILOT_STYLE_MAYDAY,
    priority: 3,
  },
  {
    id: 'mayday_eagle2_01',
    filename: 'mayday_eagle2_01.wav',
    category: 'mayday',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Mayday, mayday! Engine fire, bailing out!',
    style: PILOT_STYLE_MAYDAY,
    priority: 3,
  },
  {
    id: 'mayday_viper1_01',
    filename: 'mayday_viper1_01.wav',
    category: 'mayday',
    speakerId: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    text: 'Dammit, I am hit! Losing altitude, ejecting!',
    style: PILOT_STYLE_MAYDAY,
    priority: 3,
  },
  {
    id: 'mayday_viper2_01',
    filename: 'mayday_viper2_01.wav',
    category: 'mayday',
    speakerId: 'viper2',
    callsign: 'VIPER WING',
    team: 'purple',
    voiceName: 'Puck',
    text: 'Controls are dead! Punching out!',
    style: PILOT_STYLE_MAYDAY,
    priority: 3,
  },

  // --- Terrain / Ocean Impact ---
  {
    id: 'ground_impact_awacs_01',
    filename: 'ground_impact_awacs_01.wav',
    category: 'ground_impact',
    speakerId: 'awacs',
    callsign: 'AWACS SKY EYE',
    team: 'awacs',
    voiceName: 'Zephyr',
    text: 'Aircraft impact confirmed on deck.',
    style: AWACS_STYLE,
    priority: 2,
  },
  {
    id: 'ground_impact_awacs_02',
    filename: 'ground_impact_awacs_02.wav',
    category: 'ground_impact',
    speakerId: 'awacs',
    callsign: 'AWACS SKY EYE',
    team: 'awacs',
    voiceName: 'Zephyr',
    text: 'Crash site marked. Airspace updating.',
    style: AWACS_STYLE,
    priority: 2,
  },

  // --- Respawn / Reinforcements ---
  {
    id: 'respawn_eagle1_01',
    filename: 'respawn_eagle1_01.wav',
    category: 'respawn',
    speakerId: 'eagle1',
    callsign: 'EAGLE 1',
    team: 'orange',
    voiceName: 'Fenrir',
    text: 'Eagle flight back on station, weapons free!',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'respawn_eagle2_01',
    filename: 'respawn_eagle2_01.wav',
    category: 'respawn',
    speakerId: 'eagle2',
    callsign: 'EAGLE 2',
    team: 'orange',
    voiceName: 'Kore',
    text: 'Eagle two entering airspace, ready to engage.',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'respawn_viper1_01',
    filename: 'respawn_viper1_01.wav',
    category: 'respawn',
    speakerId: 'viper1',
    callsign: 'VIPER LEAD',
    team: 'purple',
    voiceName: 'Charon',
    text: 'Viper flight reinforcing! Back in the fight!',
    style: PILOT_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'respawn_awacs_01',
    filename: 'respawn_awacs_01.wav',
    category: 'respawn',
    speakerId: 'awacs',
    callsign: 'AWACS SKY EYE',
    team: 'awacs',
    voiceName: 'Zephyr',
    text: 'New radar contact entering the combat zone.',
    style: AWACS_STYLE,
    priority: 1,
  },

  // --- Extra Female-Only Meltrandi Set (used by either team when flying Queadluun-Rau) ---
  {
    id: 'missile_launch_meltrandi1_01',
    filename: 'missile_launch_meltrandi1_01.wav',
    category: 'missile_launch',
    speakerId: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    text: 'Salvo away! Lock held, track them down!',
    style: MELTRANDI_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'missile_launch_meltrandi2_01',
    filename: 'missile_launch_meltrandi2_01.wav',
    category: 'missile_launch',
    speakerId: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    text: 'Missile pods open! Watch them weave!',
    style: MELTRANDI_STYLE_FOCUSED,
    priority: 2,
  },
  {
    id: 'gun_burst_meltrandi1_01',
    filename: 'gun_burst_meltrandi1_01.wav',
    category: 'gun_burst',
    speakerId: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    text: 'Closing in! Rapid cannon fire!',
    style: MELTRANDI_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'gun_burst_meltrandi2_01',
    filename: 'gun_burst_meltrandi2_01.wav',
    category: 'gun_burst',
    speakerId: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    text: 'Target in range! Firing cannons!',
    style: MELTRANDI_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'flare_deployed_meltrandi1_01',
    filename: 'flare_deployed_meltrandi1_01.wav',
    category: 'flare_deployed',
    speakerId: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    text: 'Missile lock! Breaking hard, flares out!',
    style: MELTRANDI_STYLE_INTENSE,
    priority: 2,
  },
  {
    id: 'flare_deployed_meltrandi2_01',
    filename: 'flare_deployed_meltrandi2_01.wav',
    category: 'flare_deployed',
    speakerId: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    text: 'Incoming salvo! Deploying countermeasures!',
    style: MELTRANDI_STYLE_INTENSE,
    priority: 2,
  },
  {
    id: 'kill_air_meltrandi1_01',
    filename: 'kill_air_meltrandi1_01.wav',
    category: 'kill_air',
    speakerId: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    text: 'Target destroyed! Glory to the fleet!',
    style: MELTRANDI_STYLE_TRIUMPH,
    priority: 3,
  },
  {
    id: 'kill_air_meltrandi2_01',
    filename: 'kill_air_meltrandi2_01.wav',
    category: 'kill_air',
    speakerId: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    text: 'Direct hit! Bandit going down!',
    style: MELTRANDI_STYLE_TRIUMPH,
    priority: 3,
  },
  {
    id: 'mayday_meltrandi1_01',
    filename: 'mayday_meltrandi1_01.wav',
    category: 'mayday',
    speakerId: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    text: 'Armor breached! Losing altitude, breaking out!',
    style: MELTRANDI_STYLE_MAYDAY,
    priority: 3,
  },
  {
    id: 'mayday_meltrandi2_01',
    filename: 'mayday_meltrandi2_01.wav',
    category: 'mayday',
    speakerId: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    text: 'Controls are gone! Ejecting!',
    style: MELTRANDI_STYLE_MAYDAY,
    priority: 3,
  },
  {
    id: 'respawn_meltrandi1_01',
    filename: 'respawn_meltrandi1_01.wav',
    category: 'respawn',
    speakerId: 'meltrandi1',
    callsign: 'Q-RAU LEAD',
    team: 'meltrandi',
    voiceName: 'Aoede',
    text: 'Meltrandi unit on station, engaging hostiles!',
    style: MELTRANDI_STYLE_FOCUSED,
    priority: 1,
  },
  {
    id: 'respawn_meltrandi2_01',
    filename: 'respawn_meltrandi2_01.wav',
    category: 'respawn',
    speakerId: 'meltrandi2',
    callsign: 'Q-RAU WING',
    team: 'meltrandi',
    voiceName: 'Leda',
    text: 'Entering combat airspace! Weapons hot!',
    style: MELTRANDI_STYLE_FOCUSED,
    priority: 1,
  },
];

export const RADIO_CATALOG_BY_ID: Record<string, RadioClipDefinition> = Object.fromEntries(
  RADIO_CATALOG.map((clip) => [clip.id, clip])
);

export function getClipUrl(filename: string): string {
  return `/comm/${filename}`;
}

export function mapJetIdToSpeaker(jetId: string, isMeltrandiUnit: boolean = false): RadioSpeakerId {
  if (isMeltrandiUnit) {
    switch (jetId) {
      case 'orange_0':
      case 'purple_0':
      case 'purple_2':
        return 'meltrandi1';
      case 'orange_1':
      case 'purple_1':
      case 'purple_3':
        return 'meltrandi2';
      default:
        return 'meltrandi1';
    }
  }
  switch (jetId) {
    case 'orange_0':
      return 'eagle1';
    case 'orange_1':
      return 'eagle2';
    case 'purple_0':
    case 'purple_2':
      return 'viper1';
    case 'purple_1':
    case 'purple_3':
      return 'viper2';
    default:
      return 'awacs';
  }
}

export function getJetDisplayCallsign(jetId: string, isMeltrandiUnit: boolean = false): string {
  const suffix = isMeltrandiUnit ? ' · Q-RAU' : '';
  switch (jetId) {
    case 'orange_0':
      return `EAGLE 1${suffix}`;
    case 'orange_1':
      return `EAGLE 2${suffix}`;
    case 'purple_0':
      return `VIPER 1${suffix}`;
    case 'purple_1':
      return `VIPER 2${suffix}`;
    case 'purple_2':
      return `VIPER 3${suffix}`;
    case 'purple_3':
      return `VIPER 4${suffix}`;
    default:
      return 'AWACS SKY EYE';
  }
}
