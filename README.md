<!-- ZS:PLATFORM:WEB -->
<!-- ZS:LANGUAGE:TYPESCRIPT -->
<!-- ZS:RENDERING:WEBGL2_RAYMARCH_SDF -->
<!-- ZS:COMPLEXITY:HIGH -->

# AeroCombat Dogfight Screensaver

> **Visual Showcase & Song Video Output:** [https://youtu.be/SFdy_kLsWgo](https://youtu.be/SFdy_kLsWgo)

## Description

**AeroCombat Dogfight Screensaver** is a fullscreen, autonomous 3D aerial combat visual synthesizer and song-video renderer built around **WebGL2 raymarched Signed Distance Fields (SDFs)**, stylized Macross-inspired missile choreography ("Itano Circus"), procedural spatial sound design, and a deterministic offline music-video export pipeline. Designed as an atmospheric desktop screensaver and cinematic music-video generator, it renders an endless 2-versus-4 jet engagement over a seamlessly refined hexagonal alpine coastline, flat coastal airbase, animated GLSL ocean, 24,000-tree SDF conifer forest, and a raymarched volumetric sky—with zero pre-authored video loops.

Every visual subsystem is engineered specifically for cohesive final-frame composition in both live playback and frame-accurate video export: camera framing anticipates weapon launches and frames duelists on projective thirds, aircraft silhouettes are sculpted with smooth-chine lofted countershading and crisp cockpit SDF interiors, and volumetric clouds, conifer canopies, missile smoke, and burning wreckage fire all raymarch directly into a unified **logarithmic depth buffer** so analytical SDF volumes intersect polygon meshes cleanly at any altitude or focal length.

Once tuned, any user-supplied soundtrack audio file drives a deterministic offline **Process Render** (or live **Real-Time Capture**) that steps physics, raymarched shaders, post-processing fades, spatialized Web Audio effects, and VHF radio chatter in lockstep to produce a zero-stutter 1080p/720p H.264 MP4 or VP9 WebM song video.

---

## Functionality

### Core Features

1. **Autonomous 2v4 Aerial Dogfight Simulation**
   - **Squadrons & Roles:** 2 Orange interceptors (`Eagle 1`, `Eagle 2`) engage 4 Purple adversaries (`Viper 1–4`) inside a hemispherical combat airspace centered above a coastal airbase.
   - **Role-Swapping AI:** Purple jets coordinate in pairs (`attacking` vs. `following` support roles), rotating every 12 seconds or upon target changes, while Orange jets dynamically swap targets every 10 seconds to keep engagements sweeping across the sky.
   - **Range-Gated Combat Doctrine:**
     - **Beyond 60 units (BVR / Mid-Range):** Ripple-fires 4-missile salvos (`0.13s` stagger) with dual-harmonic corkscrew trajectories ("Itano Circus"), triggering 6-flare defensive countermeasure bursts from the targeted jet.
     - **Within 60 units (WVR Dogfight):** Fires 5-round lead-predicted 20mm Vulcan tracer bursts with randomized evasion rolls.
   - **Tumbling Wreckage & Respawn Loop:** Critically hit aircraft ignite into a spiraling burning descent until terrain or ocean impact triggers a 3-layer shockwave detonation, after which a fresh fighter respawns cleanly into the engagement.

2. **Projective Director Camera & 8 Viewing Modes**
   - **`Director's View` (Default):** An action-anticipating cinematographer that forecasts imminent salvos, flares, and gun passes; transitions cleanly between **`back-chase`** (placing shooter and target in projective left/right thirds), **`reverse-target`** (looking past the evading defender toward incoming corkscrew missiles), **`wreck-fall`** (tracking burning spiral descents to impact), and crisp wide establishing orbits with horizon roll-rate clamping and explosion impact shake.
   - **Additional Modes:** `Cinematic`, `Eagle Chase`, `1st Person` (canopy/HUD perspective), `3rd Person`, `Dogfight Cam`, `Tactical View`, and interactive mouse `Free Orbit`.

3. **Raymarched SDF World & Visual Polish**
   - Unified logarithmic-depth rendering across a 4-theme sky system (**Sunset**, **Twilight**, **Desert**, **Retro 80s**), 3D raymarched cumulus cloud decks (toggleable against a lightweight dual-layer canopy belt), procedural countershaded airframes with vector SVG liveries and character cutout decals, Mach-diamond afterburners, selective chromatic-aberration explosion impact flashes, and auto-fading tactical HUD.
   - Compact **Environment & Radio Settings** sliders allow live tweaking of cloud/terrain/ocean/FX/VHF DSP parameters, and a **3D Model Viewer** allows inspecting airframes and loading optional third-party YSFlight `.dnm` aircraft models alongside built-in procedural jets.

4. **Procedural Soundscape & VHF Tactical Radio**
   - Real-time procedural Web Audio synthesis for 3-layer Doppler-shifted jet turbines, close-pass stereo flybys, rotary cannon bursts, ripple missile launches, flare pops, and multi-stage explosions routed through speed-of-sound delay and a 2.1-second alpine valley convolution reverb.
   - Pre-generated tactical voice lines (WAV clips in `public/comm/`, optionally generated via server-side Gemini TTS) routed through a real-time VHF/UHF military radio DSP chain (compression, 24dB/oct bandpass, oxygen-mask resonance, asymmetric saturation, squelch/PTT clicks, and Roger beeps).

5. **Song Video Recording Studio**
   - **Soundtrack Sync:** Drop any `.mp3`, `.wav`, `.m4a`, `.ogg`, or `.flac` track to automatically lock recording duration to the exact song length (or choose a fallback duration without audio).
   - **Process Render (Deterministic Offline):** Pauses real-time playback, resizes the renderer to exact `1080p` (`1920x1080` or `1080x1920`) or `720p` (`1280x720` or `720x1280`) at `60` or `30 FPS` (1:1 DPR), steps physics and raymarched shaders frame-by-frame with zero frame drops, renders a deterministic `OfflineAudioContext` audio mixdown (Song + spatial SFX + VHF Radio + Fade envelopes), and muxes an auto-downloaded MP4 (H.264 + AAC) or WebM (VP9 + Opus) directly in the browser.
   - **Real-Time Capture:** Records live simulation frames via `MediaRecorder` + live Web Audio stream with `Esc` stop-and-save support.

### User Interface & Controls

- **HUD Behavior:** Fullscreen WebGL canvas (`100vw x 100vh`) with a floating tactical HUD that auto-fades after `3.5s` of pointer inactivity (unless paused, hovered over a modal/panel, or toggled persistent).
- **Keyboard Shortcuts:**
  - `C`: Cycle camera modes
  - `T`: Cycle sky themes (`sunset`, `twilight`, `desert`, `vector`)
  - `L`: Toggle 3D Volumetric Raymarched Clouds vs. Dual Canopy Belt
  - `O` / `P`: Cycle Orange / Purple squadron aircraft presets
  - `I`: Open 3D Model Viewer (supports procedural jets & optional `.dnm` models)
  - `,`: Toggle Environment settings sliders
  - `V`: Toggle Radio Comms DSP panel
  - `R`: Open Song Video Recording Studio
  - `W`: Toggle wireframe debug overlay
  - `H`: Hide/Show HUD
  - `F`: Toggle browser fullscreen
  - `M`: Mute/Unmute audio
  - `Space`: Pause/Resume simulation

### User Flow: Recording a Song Video

1. Tune atmosphere (`T`, `L`, optional environment/radio sliders) and select squadrons (`O`, `P`) or camera (`C` -> `Director's View`).
2. Press `R` (or click **Record**) to open **Video Recording & Music Export**.
3. Drag and drop a song file; adjust **Resolution** (`1080p`/`720p`), **Orientation** (`Landscape`/`Portrait`), **FPS** (`60`/`30`), **Fade In / Fade Out** seconds, and **Song vs. SFX/Comms Balance** (including the one-click **Music Focus Mix** preset: `100%` song, `25%` SFX, `28%` Comms).
4. Click **Render & Download Video**; the HUD hides automatically, each frame renders deterministically, audio mixes offline, and the finished video downloads automatically.

---

## Technical Implementation

### Architecture & Render-to-Video Pipeline

```mermaid
flowchart LR
    subgraph SIM["Simulation & AI Core"]
        ENG["Dogfight Engine\n2v4 AI · Role Swap · Salvos · Wrecks"]
        DIR["Director Camera\nShot Anticipation · Thirds Framing"]
    end

    subgraph SDF["WebGL2 Raymarched SDF & Shader World (Log-Depth)"]
        CLD["Volumetric Cloud Shell\n48³ Perlin-Worley · 24-Step IGN"]
        FOR["SDF Conifer Forest\n24k Cubes · Vertex Cull · 3-Tier Cone SDF"]
        SMK["Volumetric Missile & Wreck Plumes\n1200 OBB Capsules · Capsule SDF Chain"]
        WFR["Wreckage Fire Shader\nsmin Fuselage + Wing Wake SDF"]
        PLT["SDF Pilot & Canopy Interior\n48-Step Sphere Trace · Oval Clip"]
        GEO["Lofted Airframes + SVG Liveries\n2:1 Adaptive Hex Terrain + GLSL Ocean"]
        PFX["Selective ExplosionPostFx\nACES Filmic · Radial Chromatic · Video Fade"]
    end

    subgraph AUD["Audio & Radio DSP"]
        SFX["Procedural Combat SFX\nDoppler Jets · Valley Reverb · Weapons"]
        COM["Gemini TTS WAV + VHF DSP\nBandpass · Mask EQ · Squelch · Queues"]
    end

    subgraph REC["Song Video Recording Studio"]
        SONG["User Soundtrack\nDecoded AudioBuffer"]
        OFFA["OfflineAudioContext\nDeterministic Spatial Mix + Fades"]
        WEBC["WebCodecs + Muxer\nSync 1/fps Frames -> H.264 MP4 / VP9 WebM"]
    end

    ENG --> DIR
    ENG --> SDF
    DIR --> SDF
    CLD & FOR & SMK & WFR & PLT & GEO --> PFX
    ENG --> SFX & COM
    PFX -->|"Canvas / VideoFrame (1/fps)"| WEBC
    SFX & COM & SONG --> OFFA -->|"Encoded Audio"| WEBC
```

---

### Raymarched Signed Distance Field (SDF) Systems

All volumetric and analytical SDF passes run in **WebGL2 GLSL3** with **logarithmic depth output (`gl_FragDepth = log2(clipW + 1.0) * logDepthBufFC * 0.5`)** so raymarched clouds, distant forests, missile trails, cockpit pilots, and opaque triangles occlude and intersect without z-fighting across thousands of world units.

1. **Volumetric 3D Cloud Shell (`VolumetricCloudNoise` + `EnvironmentManager`)**
   - **Pre-baked Tileable `Data3DTexture` (`48 x 48 x 48` RGBA):**
     - `R`: 2-octave periodic 3D gradient FBM (macro weather coverage).
     - `G`: `5³` inverted 3D Worley cellular noise (broad cumulus domes).
     - `B`: `10³` high-frequency inverted 3D Worley noise (billowing edge erosion).
     - `A`: Blended Perlin-Worley cumulus base shape (`remap`).
   - **Raymarch & Planetary Curvature:** A world-space fragment shader intersects either a flat slab or a cancellation-free spherical planetary cloud shell (`R_EARTH = 20000.0 / uCurvature`, default curvature `0.06`). Traces **24 steps** jittered by **Interleaved Gradient Noise (IGN)** to eliminate layer slicing.
   - **Empty-Space Skipping & Illumination:** Advances by `baseStep * 1.45` in empty sky, slowing in dense cloud regions; evaluates dual-lobe **Henyey-Greenstein** phase scattering (`g_back = -0.25`, `g_fwd = 0.68`) combined with a 2-tap sun-occlusion shadow march, Beer-Lambert absorption, powder dark-edge brightening, live white/gray contrast grading, and distance `FogExp2` horizon fade.

2. **Single-Draw-Call Instanced SDF Conifer Forest (`SdfForest`)**
   - **Vertex-Stage Culling (`24,000` Instances):** Renders the entire woodland in **1 draw call** using back-face unit bounding boxes (`[-0.5, 0.5] x [0, 1] x [-0.5, 0.5]`). Instances beyond `uMaxDistance` (`2150` units) are collapsed outside clip space in the vertex shader (`gl_Position = vec4(2.0, 2.0, 2.0, 1.0)`), costing zero fragment work in the distance.
   - **Canonical Sphere Tracing:** The inverse instance matrix transforms camera origin, ray direction, and sun vector into unit-cube space, performs an exact ray-AABB slab test, and **sphere-traces 12 steps** against:
     - A tapered central trunk (`sdTrunk`)
     - Three vertically stacked, exact capped-cone SDF tiers (`sdConeTier`) modulated by radial angular flute ripples (`sin(theta * N)`) and tier overhang creases.
   - **Shading:** Computes 3D tetrahedral finite-difference normals, vertical tier ambient occlusion, sky-hemisphere fill, wrapped Lambertian sun + rim backlighting, and logarithmic depth write.

3. **Single-Draw-Call Instanced Volumetric Missile Smoke & Wreckage Plumes (`VolumetricMissileTrails`)**
   - **Pooled OBB Capsule Chain (`1,200` Instances):** Each missile smoke segment or burning-wreckage plume span occupies an oriented bounding box (OBB) scaled slightly larger than its maximal expansion radius.
   - **Joint-Locked Tapered Capsule SDF:** Raymarches an ellipsoidal-cap segment SDF (`p - a - ba * clamp(...)`) whose start/end radii and ages interpolate continuously across segment joints so plumes stay watertight during high-G corkscrew turns.
   - **Macross Smoke Evolution:** Samples world-space 3D Perlin-Worley noise scrolling outward with segment age:
     - Missiles linger `~2.95s`; burning wreckage plumes linger `~4.25s`.
     - Transitions monotonically from incandescent white-gold rocket/fire core -> high-contrast anime cauliflower smoke illuminated by **1-tap volumetric sun self-shadowing** and Mie forward scattering -> wispy dissipation.

4. **Raymarched SDF Wreckage Fire Envelope (`WreckFireShader`)**
   - Attached directly in aircraft local space as a `5.6 x 4.0 x 7.2` bounding box when a jet is shot down.
   - Raymarches **12 steps** against a smooth-minimum (`smin`, `k = 0.42`) union of an angled fuselage spine capsule, port/starboard wing-root burn pockets, and a downstream airstream wake tail, eroded by dual-octave scrolling 3D Perlin-Worley turbulence along `-velocity` into incandescent core, flame orange, and dense trailing soot.

5. **Raymarched SDF Pilot & Cockpit Interior (`SdfPilotShader`)**
   - Embedded inside each procedural jet's bubble canopy (`THREE.FrontSide` on the outer glass exposes the concave cockpit volume without back-face occlusion; culled in vertex stage past `145m`).
   - Clips every sample cleanly against `sdInsideCanopyOval` so zero geometry ever protrudes outside the fuselage sill.
   - **48-step sphere trace** sculpting material IDs in cockpit space: ACES II ejection seat frame & headrest, yellow-black ejection pull handle, ribbed trapezoidal cockpit floor & side console bays, glare shield, flight-suited pilot (`smin` torso, shoulders, neck), flight helmet & oxygen mask, reflective metallic tinted visor (`gold` orange / `cyan` purple), and a translucent emerald-cyan angled **HUD combiner glass** (`mapHudGlass`).

---

### Procedural Airframes, Environment, Audio & Recording Details

- **Procedural Airframes & Liveries (`FighterJetMesh`, `LiveryDecalEngine`, `DecalSetEngine`):**
  - 6 procedural airframe profiles (`j20`, `su57`, `berkut`, `euro`, `raptor`, `tomcat`) built from countershaded cross-section lofts (smooth upper/lower normals split across crisp horizontal chine seams), biconvex wings, twin nozzles, underwing missiles, and inverted-normal canopies.
  - 10 top-down SVG livery schemes (`splinter`, `tiger`, `airshow`, `prototype`, `camo`, `aggressor`, `arctic`, `maritime`, `razorback`, `stealth-grid`) with continuous unfolded vertical-tail UVs, 9 vector nose-art packs, and support for multi-zone (`-nose`, `-upper`, `-under`, `-tail-l`, `-tail-r`) transparent cutout decal sets in `public/decal/`.
  - **3-Layer Afterburners (`AfterburnerShader`):** Outer Fresnel plasma sheath with Mach diamond compression waves, inner standing shock-diamond core cone, and additive optical throat flare.
  - **Optional `.dnm` Aircraft Support (`DnmLoader`):** Parses YSFlight `.dnm` rigid/hierarchical meshes for squadron selection and quick inspection in the 3D Model Viewer.
- **2:1 Adaptive Hexagonal Terrain & GLSL Ocean (`EnvironmentManager`):**
  - Regular hexagonal world (`~5,472` units across) subdivided with **2:1 balanced Red (`1->4`) and Green (`1->2` 30-60-90 closure) equilateral refinement**—producing **zero T-junctions** and full mountain silhouette fidelity at horizon range.
  - Heightfield combines a flat coastal airbase (`r <= 152`, `GROUND_BASE_Y = -95`) with concrete aprons and dual crossed runways, an organic curving coastline + ocean basin (`OCEAN_SURFACE_OFFSET = -2.2`), and 4-octave domain-warped rotated Musgrave ridged multifractal alpine peaks.
  - Matching hexagonal GLSL ocean evaluates 5 incommensurate domain-warped Gerstner-like swells + rotated C2 gradient-noise ripples, Fresnel sky reflection, dual-exponent sun specular glint, depth-graded turquoise-to-abyssal tint, and animated shoreline foam.
- **Selective Post-FX (`ExplosionPostFx`):** Uses an `EffectComposer` (`RenderPass -> ExplosionImpactShader -> OutputPass` ACES Filmic) **only when explosions flash or video fade overlays are active**, eliminating idle post-processing bandwidth during normal screensaver flight.
- **Data Structures:**

```typescript
interface BattleEntity {
  id: string;
  team: 'orange' | 'purple';
  callsign: string;
  profile: 'j20' | 'su57' | 'berkut' | 'euro' | 'raptor' | 'tomcat';
  position: Vec3;
  velocity: Vec3;
  quaternion: Quat;
  speed: number;
  hp: number;
  role: 'attacking' | 'following';
  targetId: string | null;
  isWrecked: boolean;
  afterburner: number;
}

interface VideoRecordingConfig {
  resolution: '1080p' | '720p';
  orientation: 'landscape' | 'portrait';
  fps: 30 | 60;
  mode: 'process' | 'realtime';
  fadeInSec: number;
  fadeOutSec: number;
  songVolume: number;        // 0.0 .. 1.5
  fallbackDurationSec: number;
}
```

- **Deterministic Offline Render & Audio Mix Algorithm (`processVideoEncoder.ts`, `offlineAudioMix.ts`):**
  1. Decode uploaded soundtrack into an `AudioBuffer`; lock `totalDurationSec = song.durationSec` and `totalFrames = round(totalDurationSec * fps)`.
  2. Resize WebGL renderer at `pixelRatio = 1.0` to target resolution (`1920x1080`, `1080x1920`, `1280x720`, or `720x1280`).
  3. Select best supported `VideoEncoder` (`avc1.640033` H.264 -> `vp09` VP9 -> `vp8`) + `AudioEncoder` (`mp4a.40.2` AAC -> `opus`) paired with `mp4-muxer` (`fastStart: 'in-memory'`) or `webm-muxer`.
  4. Loop `frame = 0 .. totalFrames - 1`: step simulation + camera + particle/SDF clocks by exact `dt = 1 / fps`, apply `computeFadeBlackAlpha(t, totalDuration, fadeIn, fadeOut)` inside `ExplosionPostFx`, render scene, wrap `<canvas>` in `new VideoFrame(canvas, { timestamp: frameTimeUs, duration: frameDurUs })`, encode with periodic keyframes (`every 2s`) and backpressure yield (`encodeQueueSize > 8`).
  5. While stepping frames, collect timestamped audio cue events (`vulcan`, `missile`, `flare`, `explosion`, `flyby`, `radioClip`) and continuous camera-relative jet engine power envelopes.
  6. Instantiate an `OfflineAudioContext(2, totalSamples, 48000)`, render stereo song gain + fade envelope, schedule all procedural SFX + convolution reverb + VHF-processed radio clips at sample-accurate timestamps, encode PCM chunks through `AudioEncoder`, flush both encoders, finalize muxer buffer, and trigger browser download.

- **Server Routes (`server.ts`, Express + Vite on Port `3000`):**
  - Serves `public/comm/` (`.wav` radio clips), `public/dnm/` (optional `.dnm` files), and `public/decal/` (custom decals).
  - Provides `/api/comm/status`, `/api/comm/generate` (optional server-side Gemini TTS WAV generation via `GEMINI_API_KEY`), `/api/dnm/available`, `/api/decal/available`, and `/api/decal/save`.

---

## Style Guide

- **Visual Palette & Contrast:** Harmonized across 4 sky themes (`sunset` amber-violet, `twilight` deep cobalt-indigo, `desert` warm ochre-cyan, `vector` retro synthwave grid-magenta) with `ACESFilmicToneMapping` (`exposure = 1.08`), `FogExp2` aerial perspective, and Orange (`#c4561a` / `#fb923c`) vs. Purple (`#5f2c8e` / `#c084fc`) squadrons readable against both alpine snow and bright clouds.
- **Typography & HUD:** Translucent dark glass (`bg-black/40 backdrop-blur-md border-white/10`), tabular monospace telemetry (`font-mono tabular-nums`), non-intrusive bottom-left tactical feed & VHF TX banner, auto-hidden during screensaver idle or video capture.

---

## Performance Requirements

- **Draw-Call Budget:** Forest (`24,000` SDF conifers) and Missile/Wreck volumetric smoke (`1,200` OBB raymarch capsules) each execute in **1 instanced draw call** with vertex-stage frustum/distance culling.
- **Idle Post-FX Zero Cost:** `EffectComposer` is bypassed completely unless an explosion flash or video fade is non-zero (`fadeBlackAlpha > 0.001`).
- **Low-FPS Safeguard:** Real-time playback monitors rolling framerate and auto-pauses with a copyable JSON diagnostic payload if frame rate drops critically (`<= 10 FPS`).
- **Deterministic Offline Export:** Process Render decouples visual complexity from monitor refresh rates so `1080p @ 60 FPS` raymarched output remains frame-perfect regardless of GPU frame time.

---

## Testing Scenarios

1. **Log-Depth SDF Interpenetration Check:** Confirm volumetric clouds, 3D SDF conifer trees, missile smoke capsules, and SDF canopy pilots occlude cleanly against procedural aircraft meshes and hexagonal mountain peaks without sorting pops or z-fighting.
2. **Macross Salvo & Director Framing:** Trigger a >60-unit engagement; verify 4-missile corkscrew launch, 6-flare response, and `Director's View` switching smoothly to `back-chase` or `reverse-target` before following a downed wreck to impact.
3. **Song Video Deterministic Export:** Load an MP3/WAV track, select `1080p Landscape 60 FPS` **Process Render**, set `2.0s` fade-in / `3.0s` fade-out with **Music Focus Mix**, and verify the downloaded MP4/WebM matches exact song duration with synchronized black fades, SFX, VHF comms, and zero HUD leakage.
4. **Environment Sliders & `.dnm` Model Viewer Spot-Check:** Open the Model Viewer (`I`) to inspect procedural and optional `.dnm` airframes, and confirm settings sliders update sky/cloud/VHF parameters live without affecting active video exports.
