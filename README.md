# Zootopia Velocity — 3D Showroom & Driving Simulator

A Three.js 3D driving simulator featuring a virtualized spinning-platform car showroom, **Forza/GT7-style visual Garage Browser**, **31 brands / 82 dedicated 1-to-1 `.glb` car models** (everyday sedans, hatchbacks, wagons, kei cars, vans, pickup trucks, SUVs, muscle, classics, EVs, sports & supercars), an **Infinite Curved Highway**, **3 iconic GP Circuits** (`Monza GP`, `Suzuka GP` w/ 3D figure-8 overpass, `Spa-Francorchamps GP` w/ Eau Rouge elevation), **4 Driving Physics Presets (`Beginner / Sport / Pro / Hardcore`)**, **Neutral (`N`) gear + 2-Step Anti-Lag Launch Control**, Web Audio engine/tire synthesis, and runtime **Eco / Balanced / High** performance presets.

- **Live Demo (GitHub Pages):** https://jiean2306.github.io/car-simulation/

## Features

- **Playstyles & Tracks** (selectable in Showroom & Pause menu):
  - **Infinite Curved Highway (`∞ Hwy`)**: Endless procedural curved road with randomized sweeping bends, S-curves, chicanes, and gentle rolling hills. Includes Career / Time Attack / Free Run modes plus a **Traffic Density** toggle (`Off` / `Light` / `Norm` / `Heavy`).
  - **Monza GP** (`~5,325m`): High-speed temple with long straights, Prima Variante & Roggia chicanes, Curva Grande, Lesmo 1/2, Ascari, and Parabolica.
  - **Suzuka GP** (`~4,242m`): Technical **3D figure-8** layout with a real elevated overpass bridge (`8.0m` clearance) and height-aware collision projection.
  - **Spa-Francorchamps GP** (`~5,540m`): Mountain forest circuit featuring the **Eau Rouge / Raidillon** uphill climb (`~33.6m` elevation span), Kemmel Straight, Les Combes, Pouhon, and Bus Stop.
  - Free-run circuit freedom with wide drivable curbs, grass/gravel runoff, passive lap/sector timing, and zero forced off-track resets.
- **Hardcore Pure Sim 4-Wheel Physics + Driving Presets**:
  - 120 Hz fixed-substep 4-wheel dynamic weight transfer (longitudinal dive/squat, lateral roll, per-car `FF / FR / MR / RR / AWD` weight distribution & CoG height) and speed-scaled aerodynamic downforce.
  - Pacejka-style combined-slip tire model with friction circle, real brake lockup, pneumatic-trail self-aligning stability, strict energy/spin-decay damping, RWD oversteer, FWD understeer, AWD torque split, slope gravity, and surface physics (`Asphalt` / `Curb` / `Grass` / `Gravel`).
  - **4 Driving Physics Presets** (`Beginner` / **`Sport`** default / `Pro` / `Hardcore`) selectable in Showroom, Pause menu, and Driving HUD.
  - **`ABS` / `TC` / `ESC` / `CSA` (Counter-Steer Assist)** toggles live from the HUD or keys `1` / `2` / `3` / `4` (switching to `Custom` when individually toggled).
  - Pooled tire smoke, ring-buffer asphalt skidmarks, and looped tire screech / gravel scrub Web Audio.
- **Forza Horizon / GT7 Visual Garage Browser**:
  - Multi-column visual car cards with chassis SVG silhouettes, color-coded **PI Class badges** (`D / C / B / A / S / S+ / X`), year, drivetrain, aspiration, HP, top speed, and weight.
  - Body-type **Category tabs** with live counts (`All`, `Everyday`, `Sedan`, `Hatchback`, `Wagon`, `SUV & Truck`, `Van & Utility`, `Sports & Coupe`, `Muscle`, `Supercar`, `EV & Hybrid`, `Classic`), **Brand sidebar** with counts, **Drivetrain** filter, **Sort**, **Live Search**, and persisted **Favorites (`★`)**.
- **Neutral (`N`) Gear & 2-Step Launch Control**:
  - Full `R ↔ N ↔ 1..Max` gearbox with dedicated `N` shortcut key, HUD button, and mobile/virtual joystick button.
  - **Manual `N → 1` Clutch-Dump**: Free-rev in `N` with flywheel inertia and dump into `1st`.
  - **2-Step Anti-Lag Launch Control**: Hold `Brake + Throttle` at standstill (`N` or `1st`) to hold tunable Launch RPM, build turbo boost with anti-lag exhaust pops & flames, and release Brake to launch.
  - Live **Launch Telemetry Timer** (`0–100`, `0–200`, `400m`, and persisted per-car best `0–100`).
- **Optimization & Quality Presets (`Eco` / `Balanced` / `High`)**:
  - Boots only **1** core `.glb` (`ferrari`), backed by a strict LRU cache (`pinGLBKeys` + deep recursive GPU `.dispose()`) and **zero-rebuild in-place material updates** in the Showroom.
  - Staggered offscreen `WebGLRenderTarget` mirrors composited via lightweight ortho quads.
  - Ultra-lightweight shared low-poly procedural traffic fleet on Highway (player car stays 100% full-detail `.glb`).
  - Idle Web Audio suspension and zero-GC hot simulation loop.
- **Sim-Ready HUD**:
  - Dynamic **Curved GPS** (Highway) & **Full Circuit Minimap** (GP tracks).
  - Live **Pedal/Steer input bars** and **4-Wheel Grip/Lockup diagram** (`FL`, `FR`, `RL`, `RR`).
  - **Circuit Lap/Sector card** + **Launch Control & Timer card**.
- **Universal Joystick & Controller Support**: Xbox, PlayStation, Nintendo, DirectInput/USB pads, flight sticks/HOTAS, racing wheels, and On-Screen Virtual Analog Joystick with remapping (including `Neutral Gear (N)`), calibration, and rumble.

## Controls

| Key / Input | Action |
|---|---|
| `←` / `→` (Showroom) | Previous / Next car platform |
| `Drag` (Showroom) | Spin car on turntable |
| `W` / `↑` | Throttle |
| `S` / `↓` | Brake / Reverse |
| `A` / `D` or `←` / `→` | Steer |
| `Space` | Handbrake |
| `Shift` | Nitrous Boost |
| `N` | Shift directly to **Neutral (`N`)** |
| `S` + `W` (standstill) | Arm **2-Step Launch Control** (release `S` to launch) |
| `-` / `=` | Adjust Launch Control RPM `-250` / `+250` |
| `T` | Toggle `AT` (Auto) / `MT` (Manual Sequential) |
| `E` / `Q` (or `+` / `-` HUD) | Upshift / Downshift (`R ↔ N ↔ 1..Max`) |
| `F` (Showroom) | Open / close **Garage Browser** |
| `1` / `2` / `3` / `4` | Toggle `ABS` / `TC` / `ESC` / `CSA` (default preset: `Sport`) |
| `R` | Reset car straight on track at current position |
| `C` | Cycle camera (`Chase`, `Hood`, `Cockpit`, `Orbit`) |
| `M` | Toggle staggered live mirrors |
| `G` / `P` | Showroom / Pause |

## Run Locally

```powershell
node server.js
```

Then open http://localhost:8480/ in your browser.

## Project Structure

- `index.html` — Showroom UI, track picker, customization drawer, and sim driving HUD
- `css/style.css` — Glassmorphism showroom, sim telemetry, and responsive touch styling
- `js/tracks.js` — Pure JS track & spline engine (Infinite Curved Highway + Monza/Suzuka/Spa GP)
- `js/physics.js` — Pure JS 120 Hz 4-wheel Pacejka sim physics, `N` gear & 2-Step Launch Control
- `js/main.js` — Main loop, staggered render-target mirrors, dynamic minimap, cameras, and UI controller
- `js/world.js` — Multi-track 3D builder, Suzuka overpass, Spa elevation, pooled skidmarks & tire smoke
- `js/vehicles.js` — `.glb` normalization, in-place material updates, GPU disposal & low-poly traffic fleet
- `js/assets.js` — Single-GLB fast boot, strict LRU cache & deep GPU disposal
- `js/showroom.js` — Virtualized 3-platform spinning showroom with LRU cache & in-place paint updates
- `js/audio.js` — Web Audio engine, turbo/BOV, 2-step pops, tire screech & gravel scrub + idle suspend
- `js/gamepad.js` — Universal Gamepad, Racing Wheel, Flight Stick & Virtual Analog Joystick engine
- `js/carCatalog.js` — 31-brand / 82-car 1-to-1 `.glb` catalog, categories, PI class scoring & engine specs
- `server.js` — Lightweight static HTTP server for local development
