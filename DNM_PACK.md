<!-- ZS:PLATFORM:WEB -->
<!-- ZS:LANGUAGE:TYPESCRIPT -->
<!-- ZS:FORMAT:YSFLIGHT_DNM -->
<!-- ZS:INTEGRATION:OPTIONAL_ASSET_PACK -->
<!-- ZS:COMPLEXITY:HIGH -->

# AeroCombat Dogfight Screensaver — Optional DNM Asset Pack Specification (`aerocombat-dogfight-screensaver-dnm-pack`)

> **Where to Find These `.dnm` Models & Credits:** These models (and many more) can be found under their respective author names at [https://ysfinder.jp/](https://ysfinder.jp/) or in the [YSFlight Addon Database](https://docs.google.com/spreadsheets/d/1caVHoWU6g1YSB-G-W5Q-j2JPuGtYxcZBVca0ul5vjTU/edit?usp=sharing).

## Description

This TINS specification defines the exact runtime behavior, parsing pipeline, visual shader upgrades, squadron mixes, audio routing, and attribution rules triggered when the optional **`aerocombat-dogfight-screensaver-dnm-pack`** archive is extracted into the application root so its 50 files reside under `public/dnm/`:

```text
aerocombat-dogfight-screensaver-dnm-pack/
└── public/dnm/
    ├── _vf1a.dnm, _vf1as.dnm, _vf1j.dnm, _vf1js.dnm, _vf1s.dnm, _vf1ss.dnm
    ├── vf1ab.dnm, vf1as.dnm, vf1d.dnm, vf1j_jasdf.dnm, vf1s_sv.dnm, ve1.dnm, vt1.dnm
    ├── vf0.dnm, vf11.dnm, vf11f.dnm, yf19.dnm, yf19f.dnm
    ├── yf21.dnm, yf21_b.dnm, yf21_bfp.dnm, yf21_bg.dnm, yf21fp_ver.02.dnm
    ├── queadlaunn-rau.dnm, queadlaunn-rau-c.dnm
    ├── ffr31.dnm, ffr31mrd.dnm, ffr31mrd_fg.dnm, ffr41.dnm, frx00.dnm, EP.dnm, limande.dnm
    ├── f15c_isaf.dnm, f15eisaf.dnm, f15j-p.dnm
    ├── FFR-41MR.DNM, ffr-41mr_ram.dnm, ffr-31mr-d.dnm, ffr-31mr.dnm, g_sylph.dnm
    ├── fa-1b.dnm, fa-2c.dnm, ts-x1.dnm, sfish.dnm
    ├── type12.dnm, wg-light.dnm
    └── HIGHMACS.txt, KAMETARO.txt, VF0_credits.txt, WhiteGlint.txt
```

Without this pack extracted, the application operates purely with its 6 built-in countershaded procedural fighter profiles and keeps third-party presets, squadron mixes, Meltrandi voice triggers, and modder credit banners completely hidden. The moment these files are extracted into `public/dnm/`, the application **auto-discovers** every `.dnm` file at runtime with zero recompilation—transforming legacy flat-shaded YSFlight `.dnm` hierarchies into volumetric-afterburner, logarithmic-depth WebGL2 fighters inside the raymarched SDF world and deterministic Song Video Recording pipeline.

---

## Functionality

### Pack Discovery & Runtime Activation

1. **Non-Blocking Auto-Discovery (`modelCatalog.ts` + `server.ts`)**
   - On startup, the client queries `GET /api/dnm/available`, where the Express server reads `public/dnm/` and returns a JSON array of all present `.dnm` filenames (`Cache-Control: no-store`).
   - In static-hosted builds without the `/api/dnm/available` endpoint, the catalog automatically falls back to parallel HTTP `Range: bytes=0-31` probes against `/dnm/<filename>`, confirming valid ASCII headers (`DYNAMODEL` or `SURF`) while rejecting SPA `text/html` fallback responses.
   - As soon as discovery completes, availability listeners update the HUD squadron pickers (`O` / `P`), the `DogfightCanvas` entity spawner, `RadioComms`, and the 3D Model Viewer dropdown dynamically.

2. **Unlocked Catalog: 46 Models + 2 Color Variants + 5 Squadron Mixes**
   - Extracting all 46 `.dnm` files unlocks **48 selectable individual airframe/mecha presets** (46 direct files plus 2 runtime color-remapped hash variants of Queadluun-Rau) alongside **5 multi-aircraft Squadron Mixes**.
   - **Team Cycling & Respawn Rotation:** In any Squadron Mix, each spawned fighter indexes its team's filtered roster using `(indexPart + modelCycleIndex) % roster.length`. Every time an aircraft is shot down and respawns (`modelCycleIndex++`), it rotates seamlessly to another unlocked `.dnm` airframe from that fleet.

3. **Exact Pack Manifest & Attribution Mapping**

| Contributor / Collection | Credit File in `public/dnm/` | Unlocked `.dnm` Files & Presets |
| :--- | :--- | :--- |
| **Ctrl** | — | `_vf1ss.dnm` (VF-1S Strike), `_vf1s.dnm` (Skull-1), `_vf1js.dnm` (VF-1J Super), `_vf1j.dnm` (VF-1J), `_vf1as.dnm` (VF-1A Super), `_vf1a.dnm` (VF-1A) |
| **IMPULSEJP (IMPULSE)** | `VF0_credits.txt` | `vf1s_sv.dnm`, `vf1as.dnm` (`vf1as` Alt), `vf1ab.dnm`, `vf1d.dnm`, `vf1j_jasdf.dnm`, `ve1.dnm`, `vt1.dnm`, `vf0.dnm`, `vf11.dnm`, `vf11f.dnm`, `yf19.dnm`, `yf19f.dnm`, `yf21.dnm`, `yf21_b.dnm`, `yf21_bfp.dnm`, `yf21_bg.dnm`, `yf21fp_ver.02.dnm`, `queadlaunn-rau.dnm` (+ `#variant=red`), `queadlaunn-rau-c.dnm` (+ `#variant=purple`) |
| **tyonibukunn:F22Raptor:Grepyon** | — | `ffr31.dnm`, `ffr31mrd.dnm`, `ffr31mrd_fg.dnm`, `ffr41.dnm`, `frx00.dnm`, `EP.dnm`, `limande.dnm`, `f15c_isaf.dnm`, `f15eisaf.dnm`, `f15j-p.dnm` |
| **Kametaro** | `KAMETARO.txt` | `FFR-41MR.DNM` (exact uppercase filename preserved), `ffr-41mr_ram.dnm`, `ffr-31mr-d.dnm`, `ffr-31mr.dnm`, `g_sylph.dnm`, `fa-1b.dnm`, `fa-2c.dnm`, `ts-x1.dnm`, `sfish.dnm` (*Swordfish II*) |
| **Makoto (2004–2008)** | `HIGHMACS.txt`, `WhiteGlint.txt` | `type12.dnm` (*Gungriffon HIGH-MACS Type 12*), `wg-light.dnm` (*Armored Core for Answer White Glint + VOB*) |

4. **Curated Squadron Mix Rosters Unlocked (`MIX_ROSTERS`)**
   - **`vf1-mix` (VF-1 Valkyrie Mix):** Orange flies Ctrl/IMPULSEJP hero Strike & Super Valkyries (`_vf1ss`, `_vf1s`, `_vf1js`, `vf1s_sv`); Purple flies mass-production, two-seat, and support Valkyries (`_vf1as`, `_vf1a`, `_vf1j`, `vf1ab`, `vf1as`, `vf1d`).
   - **`macross-plus` (Macross Plus Mix):** Orange flies YF-19/YF-21 Fast Pack prototypes (`yf19f`, `yf21fp_ver.02`, `yf19`, `yf21_bfp`); Purple flies VF-11 Thunderbolt & YF-21 variants (`vf11f`, `vf11`, `yf21`, `yf21_b`, `yf21_bg`, `yf19`).
   - **`zentradi-mix` (Queadluun-Rau Mix):** Combines `queadlaunn-rau.dnm`, `queadlaunn-rau-c.dnm`, `#variant=red`, and `#variant=purple` across both squadrons.
   - **`yukikaze-mix` (Yukikaze OVA Mix):** Unites both `tyonibukunn` and `Kametaro` fleets—Orange flies `ffr41`, `ffr31mrd`, `FFR-41MR.DNM`, `ffr-31mr-d`, `ffr-41mr_ram`; Purple flies `frx00`, `ffr31mrd_fg`, `ffr31`, `EP`, `fa-1b`, `fa-2c`, `ts-x1`, `g_sylph`.
   - **`all-macross` (Full Macross Fleet):** Cross-era aerial fleet combining VF-1, VF-0, YF-19/21, VF-11, and Queadluun-Rau units.

5. **Dynamic Meltrandi Radio Chatter & Conditional Credits**
   - Whenever any active aircraft resolves to `queadlaunn-rau*`, `RadioComms` automatically switches that unit's combat callouts (`missile_launch`, `gun_burst`, `flare_deployed`, `kill_air`, `mayday`, `respawn`) to the **Meltrandi (`meltrandi1` / `meltrandi2`)** voice bank and renders a fuchsia HUD transmission badge.
   - `HudOverlay` inspects active scene units via `getActiveModderIds` and displays the subtle bottom-right **Models** summary and **Credits** modal (`VF0_credits.txt`, `HIGHMACS.txt`, `WhiteGlint.txt`, `KAMETARO.txt`, `tyonibukunn:F22Raptor:Grepyon`) strictly when third-party `.dnm` models from the pack are actually in use.
   - Briefly: extracting the pack also populates the **3D Model Viewer** (`I`) so any of the 46 `.dnm` hierarchies can be inspected part-by-part (`Flight`, `Raw POS`, `STA 0/1/2` poses) or exported seamlessly in **Song Video Recording** (`R`).

---

## Technical Implementation

### Pack Extraction to Render & Audio Pipeline

```mermaid
flowchart LR
    EXT["Extract Pack into public/dnm/\n46 .dnm Models + 4 .txt Credit Files"] --> SCAN["Auto-Discovery\nGET /api/dnm/available or Range Probe"]
    SCAN --> CAT["modelCatalog.ts\nUnlock 48 Presets + 5 Mixes + Modder Credits"]
    CAT --> PARSE["DnmLoader.ts\nParse SURF/PCK & SRF/LIN Tree\nX-Mirror · 15-bit/RGB · Ear-Clip · 55° Smooth"]
    PARSE --> UP["Runtime Upgrade & Normalization\nScale Clamp [0.10..0.34] · #variant Recolor\nCLA 1 Wing Sweep · CLA 6/7 TVC"]
    UP --> SHAD["3-Layer Volumetric Afterburner Upgrade\nConnected-Component Nozzle Split -> GLSL Plumes"]
    SHAD --> SCENE["Unified Log-Depth Raymarched SDF World\nClouds · SDF Forest · Missile Smoke · Wreck Fire"]
    CAT -->|"queadlaunn-rau* Active"| RAD["RadioComms\nMeltrandi Voice Bank + VHF DSP"]
    SCENE & RAD --> REC["Song Video Recording Studio\nProcess Render (H.264/VP9 + OfflineAudioContext)"]
```

### YSFlight `.dnm` Parsing & Compatibility Rules (`DnmLoader.ts`)

1. **Coordinate & Rotation Conversion:**
   - YSFlight uses a left-handed coordinate frame with 16-bit integer angles (`0..65535 = 0..2π`).
   - All vertex positions, explicit normals, frame translations (`POS`/`STA`), and pivot centers (`CNT`) mirror X (`x_3js = -x_ys`), and angles convert via `DNM_ANGLE_TO_RAD = π / 32768` using `Euler(-pitch, +heading, -bank, 'YXZ')`.
   - Rigid hierarchy nodes compose strictly in YSFlight order: `T(pos - parent.cnt) * R(pos.hpb) * T(sta.xyz) * R(sta.hpb)`.

2. **Dialect & Legacy Pack Quirks Handled Across These 46 Files:**
   - **Short & Long Keywords:** Parses both `SURF / V / F / C / N / B / E` and legacy `Surf / VER / FAC / COL / NOR / BRI / END`, strips inline `#` comments, and supports quoted or unquoted `SRF`/`LIN` frame names and `CLD` child links.
   - **FM-Towns 15-bit Color Decoding:** Single-token `C`/`COL` integers decode from YSFlight's `G5 R5 B5` layout (`g = bits 10..14`, `r = bits 5..9`, `b = bits 0..4`), expanded cleanly to 8-bit sRGB and converted to linear GPU vertex colors (`THREE.SRGBColorSpace`).
   - **Tolerant `POS` / `STA` Token Parsing:** Handles standard 8-token lines alongside 7-token lines missing bank (seen in `vf1s_sv.dnm`, `vf1as.dnm`, `vf1d.dnm`, `vf1j_jasdf.dnm`, `vt1.dnm`, `vf1ab.dnm`, `vf0.dnm`) and 9+-token lines containing stray zeros.
   - **Multi-Root vs. Pre-`DNMVER 1` Hierarchy:** When `DNMVER === 0` (`vf1s_sv`, `vf1as`, `vf1d`, `vf1j_jasdf`), unreferenced `REL DEP` frames attach automatically to the first root frame; `DNMVER 1+` models (`type12.dnm`) preserve independent top-level roots.
   - **Far-Offset Hide Sentinels (`±100000 / -500`):** Models such as `wg-light.dnm` hide dormant subtrees by translating a state pose far off-world (`|coord| >= 100`) while keeping `disp = 1`. `DnmLoader` flags these as `isFarHidden`, keeping the node anchored at `basePos` with `visible = false` so bounding-box normalization and camera framing never jump off-world.
   - **Programmatic `#variant=red|purple` Recoloring:** When loading `queadlaunn-rau.dnm#variant=red` or `queadlaunn-rau-c.dnm#variant=purple`, green armor polygons (`g > 40 && g >= max(r, b) * 1.8`) are algebraically shifted in-memory to Crimson Red or Zentradi Purple without duplicating `.dnm` files on disk.

3. **Surface Reconstruction & Volumetric Shader Upgrades:**
   - **N-Gon Triangulation & Creases:** Concave/convex N-gons project onto an orthonormal 2D face basis derived from explicit or Newell normals and ear-clip via `THREE.ShapeUtils.triangulateShape` with enforced outward winding. Vertices marked `R` average adjacent face normals within a `55°` (`SMOOTH_CREASE_COS`) crease threshold; `BRI` (`B`) faces split into an unlit `MeshBasicMaterial` emissive group while remaining faces render via lit `MeshStandardMaterial`.
   - **Scale Normalization & Pilot Eye Offset:** Visible flight geometry is measured in `STA[0]` fighter mode and clamped to `[0.10, 0.34]` targeting `5.4` world units, recentering off-origin pivots (`queadlaunn-rau`, `vf0`) and placing `1st Person` cameras cleanly above `cok*` canopies or forward visors (`size.y > size.z * 1.2` tall mecha handling for `type12`, `wg-light`, and `queadlaunn-rau`).
   - **Kinematic Flight Articulation:**
     - **Variable-Sweep Wings (`CLA === 1` + heading sweep):** Smoothly interpolate between swept attack geometry and extended cruise wings based on gun firing and bank angle (used by `_vf1*`, `vf1*`, `yf19*`, `sfish`, etc.).
     - **Thrust-Vectoring Nozzles (`CLA 6 | 7`, `>= 3` states):** Deflect proportionally with aircraft bank.
   - **Volumetric Afterburner Replacement:** Burner meshes (`bur`, `barn`, `flame`, `ab.srf`, excluding mechanical nozzles/arms/waist) run Union-Find connected-component clustering—splitting combined multi-engine meshes (such as Kametaro's `ab.srf`) into individual nozzle boxes, extracting primary axis and brightness-weighted flame RGB palette, hiding the flat original polygons, and mounting 3-layer GLSL **Mach-diamond plasma afterburners (`AfterburnerShader`)**. On shootdown (`isWrecked = true`), burner plumes extinguish and yield to the raymarched SDF `WreckFireShader` and `VolumetricMissileTrails` smoke plumes.

### Data Structures

```typescript
interface DnmParsedModel {
  dnmVersion: number;
  meshes: Map<string, DnmMeshData>;      // PCK / SURF geometry blocks (mirrored X)
  frames: Map<string, DnmFrameData>;     // SRF / LIN hierarchy lookup
  frameList: DnmFrameData[];
  rootFrameNames: string[];
  rootFrameIndices: number[];
}

interface ModelPresetOption {
  id: JetModelPreset;                    // e.g. '_vf1ss', 'FFR-41MR', 'wg-light', 'yukikaze-mix'
  label: string;
  shortLabel: string;
  category:
    | 'Squadron Mixes' | 'VF-1 Valkyrie' | 'VF-1 Variants'
    | 'Macross Zero / Plus' | 'Zentradi' | 'Yukikaze OVA'
    | 'Yukikaze (Kametaro)' | 'Cowboy Bebop' | 'Gungriffon' | 'Armored Core';
  authorId: 'ctrl' | 'impulsejp' | 'tyonibukunn' | 'kametaro' | 'makoto';
  fileName?: string;                     // Optional override (e.g. 'FFR-41MR.DNM', '#variant=red')
}
```

---

## Style Guide

- **Visual Cohesion:** `.dnm` models inherit the scene's `ACESFilmicToneMapping`, directional sunlight, and `FogExp2` aerial haze automatically, while `getAfterburnerPaletteFromRgb` preserves each model author's original nozzle flame hue (blue, amber, violet, cyan) inside the animated Mach-diamond GLSL shader.
- **UI Presentation:** Model picker dropdowns group newly discovered presets cleanly by franchise/author category and surface a dedicated fuchsia badge when Meltrandi units transmit over VHF radio.

---

## Performance Requirements

- **Deduplicated Parsing & Geometry Sharing:** `loadParsedDnm` caches parsed `DnmParsedModel` ASTs by base URL so spawning 4+ aircraft of the same `.dnm` (or variant) fetches and parses the ASCII file once.
- **Mesh Grouping & Log-Depth Consistency:** Merging faces per `PCK` into at most two draw calls (`standardGeo` + `brightGeo`) keeps draw calls low even in full 6-aircraft `.dnm` mixes, ensuring 60 FPS live playback and smooth deterministic **Process Render** song video exports.

---

## Testing Scenarios

1. **Zero-Pack Baseline vs. Extracted Pack Activation:** Verify that before extraction only built-in procedural presets appear and `Credits` is hidden; extract `aerocombat-dogfight-screensaver-dnm-pack` into `public/dnm/` and confirm all 48 individual presets, 5 Squadron Mixes, and modder credits unlock immediately on reload (`GET /api/dnm/available`).
2. **Legacy Dialect & Edge-Case Models:** Load `vf1s_sv.dnm` (7-token `POS`, `DNMVER 0`), `FFR-41MR.DNM` (uppercase path + Kametaro split `ab.srf` dual volumetric plumes), `type12.dnm` (`DNMVER 1` multi-root mecha), and `wg-light.dnm` (`±100000` far-hidden subtree) to confirm clean geometry, proper scale clamping, and no off-world bounding artifacts.
3. **Queadluun-Rau Variants & Meltrandi Radio Trigger:** Select `zentradi-mix`; verify `#variant=red` and `#variant=purple` recolor green armor plates cleanly and trigger Meltrandi `.wav` VHF radio transmissions during missile/gun/wreck events.
4. **Song Video Export with DNM Fleet:** Select `yukikaze-mix` or `all-macross`, open Song Video Recording (`R`), and render an offline MP4/WebM to confirm `.dnm` variable-wing sweeps, volumetric afterburners, raymarched SDF clouds/smoke/fire, and spatialized SFX export cleanly at 60 FPS.
