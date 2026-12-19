# Zootopia Velocity — 3D Showroom & Driving Simulator

A Three.js 3D driving simulator featuring a virtualized spinning-platform car showroom, 16 real-world automotive brands (44 dedicated 1-to-1 `.glb` models with zero rebadging), searchable car picker, live visual customization, AT/MT sequential transmission, NA/Turbo/Supercharged/EV powertrain physics, Web Audio engine synthesis, and highway overtake gameplay.

- **Live Demo (GitHub Pages):** https://jiean2306.github.io/car-simulation/

## Features

- **3D Spinning-Platform Showroom**: Browse 44 dedicated real 3D `.glb` cars across 16 brands (`Ferrari`, `Porsche`, `BMW`, `Mercedes-Benz`, `Audi`, `Toyota`, `Nissan`, `Lamborghini`, `McLaren`, `Chevrolet`, `Ford`, `Dodge`, `Hyundai`, `Tesla`, `Jeep`, `Xiaomi`) via a virtualized 3-platform turntable pool, brand filters, or a searchable model dropdown with chassis icons, backed by Draco + Meshopt lazy-streaming.
- **Live Customization & Dyno**: Customize paint, finish, rims, brake calipers, rear wings, roof accessories, underglow, glass tint, camber, ride height, stage tune, turbo/supercharger, tires, brakes, and AT/MT transmission with a real-time torque/power dyno curve.
- **Physics, Cameras & Audio**: Throttle-driven engine RPM (braking slows the car without artificially clamping RPM), induction-specific torque curves and turbo spool lag, lower-gear redline speed locks in Manual mode, Chase/Hood/Cockpit/Orbit cameras, live Rear/Left/Right mirrors, GPS traffic radar, and engine sound-wave oscilloscope.
- **Universal Joystick & Controller Support**: Plug-and-play support for Xbox, PlayStation, Nintendo, generic DirectInput/USB pads, arcade sticks, flight sticks/HOTAS, and sim racing wheels/pedals (including multi-device rigs) via the Web Gamepad API, complete with interactive remapping, deadzone/sensitivity/linearity curves, rest/center calibration, raw axis/button diagnostics, rumble feedback, presets, and an optional On-Screen Virtual Analog Joystick (`Analog Stick + Pedals` or `Single 360° Stick`) for both desktop and mobile.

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
| `T` | Toggle `AT` (Auto) / `MT` (Manual Sequential) |
| `E` / `Q` (or `+` / `-`) | Upshift / Downshift |
| `C` | Cycle camera (`Chase`, `Hood`, `Cockpit`, `Orbit`) |
| `M` | Toggle live mirrors |
| `G` / `P` | Showroom / Pause |

### Default Gamepad / Joystick Controls

Open **Joystick** (in the Showroom or Highway toolbar) to switch presets (`Standard Pad`, `Dual-Stick GT`, `Flight Stick`, `Racing Wheel`, `Generic USB`), enable the **On-Screen Virtual Analog Joystick**, calibrate axes, inspect raw HID inputs, or remap any button/axis interactively.

| Action | Xbox / PS / Switch | Racing Wheel | Flight Stick |
|---|---|---|---|
| Steer | Left Stick X / D-Pad | Wheel Axis 0 | Stick X / Hat L/R |
| Throttle / Brake | `RT`/`LT` · `R2`/`L2` · `ZR`/`ZL` | Auto-detected Pedals (normal & inverted) | Stick Y Forward / Back |
| Nitrous / Handbrake | `A`/`B` · `✕`/`○` · `B`/`A` | `Btn 0` / `Btn 1` | Trigger / `Btn 1` |
| Shift Down / Up | `LB`/`RB` · `L1`/`R1` · `L`/`R` | L-Paddle / R-Paddle | `Btn 2` / `Btn 3` |
| Toggle AT/MT · Camera | `X`/`Y` · `□`/`△` · `Y`/`X` | `Btn 2` / `Btn 3` | `Btn 5` / `Btn 4` |
| Mirrors · Showroom · Pause | `D-Up` · `Back` · `Start` | `Hat Up` · `Select` · `Start` | `Btn 6` · `Btn 7` · `Btn 8` |
| Orbit Camera / Spin Car | Right Stick | — | Twist Axis (if present) |

## Run Locally

```powershell
node server.js
```

Then open http://localhost:8480/ in your browser.

## Project Structure

- `index.html` — Showroom UI, customization drawer, and driving HUD
- `css/style.css` — Glassmorphism showroom & telemetry styling
- `js/main.js` — Main simulation loop, physics, HUD, and showroom controller
- `js/gamepad.js` — Universal Gamepad, Racing Wheel, Flight Stick & Virtual Analog Joystick engine
- `js/showroom.js` — 3D spinning-platform showroom scene and camera controller
- `js/carCatalog.js` — 16-brand / 44-car 1-to-1 `.glb` catalog and engine specs
- `js/vehicles.js` — `.glb` normalization, material customization, and traffic fleet
- `js/assets.js` — Three.js GLTF/HDR/texture loader and lazy asset cache
- `js/world.js` — Streaming highway environment
- `js/audio.js` — Web Audio API engine & turbo synth + waveform renderer
- `assets/models/` — Real 3D `.glb` vehicle models
- `vendor/` — Local Three.js & GLTFLoader modules
- `server.js` — Lightweight static HTTP server for local development

## Publish to GitHub Pages

1. Push `main` to GitHub (`https://github.com/jiean2306/car-simulation.git`).
2. Open **Settings → Pages** (`https://github.com/jiean2306/car-simulation/settings/pages`).
3. Set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, and click **Save**.
