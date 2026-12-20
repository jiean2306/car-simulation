// ============================================================================
// PURE TRACK & SPLINE ENGINE (Zero DOM / Zero Three.js dependencies)
// Supports:
//  - Infinite Procedural Curved Highway (clothoid-like ramps, rolling hills)
//  - 3 Iconic GP Circuits: Monza GP, Suzuka GP (3D Figure-8 Overpass), Spa GP
// ============================================================================

export const TRACK_DEFS = {
  highway: {
    id: 'highway',
    name: 'Infinite Highway',
    shortName: '∞ Highway',
    badge: 'ENDLESS CURVED',
    type: 'highway',
    defaultSpawnS: 60,
    defaultLatOffset: 2.2,
    sectorSplits: [0.333, 0.666],
    halfWidth: 9.0,
    skyColor: 0x152236,
    fogColor: 0x152236,
    fogDensity: 0.00175,
    hemiSky: 0xcbe0ff,
    hemiGround: 0x1a2332,
    hemiInt: 1.05,
    sunColor: 0xfff3dc,
    sunInt: 1.48,
    sunPos: [30, 42, 24]
  },
  monza: {
    id: 'monza',
    name: 'Monza GP',
    shortName: 'Monza GP',
    badge: 'HIGH-SPEED TEMPLE',
    type: 'circuit',
    defaultSpawnS: -35,
    defaultLatOffset: 0,
    sectorSplits: [0.33, 0.68],
    halfWidth: 8.2,
    skyColor: 0x5c8ec4,
    fogColor: 0x7ea6cf,
    fogDensity: 0.00095,
    hemiSky: 0xe6f2ff,
    hemiGround: 0x2c422c,
    hemiInt: 1.18,
    sunColor: 0xfff8e6,
    sunInt: 1.95,
    sunPos: [60, 85, 45]
  },
  suzuka: {
    id: 'suzuka',
    name: 'Suzuka GP',
    shortName: 'Suzuka GP',
    badge: 'FIGURE-8 TECHNICAL',
    type: 'circuit',
    defaultSpawnS: -35,
    defaultLatOffset: 0,
    sectorSplits: [0.34, 0.69],
    halfWidth: 7.8,
    skyColor: 0x4f7db0,
    fogColor: 0x7b9bbd,
    fogDensity: 0.00105,
    hemiSky: 0xdeecff,
    hemiGround: 0x293d2d,
    hemiInt: 1.14,
    sunColor: 0xffefd1,
    sunInt: 1.85,
    sunPos: [-55, 72, 35]
  },
  spa: {
    id: 'spa',
    name: 'Spa-Francorchamps GP',
    shortName: 'Spa GP',
    badge: 'EAU ROUGE ELEVATION',
    type: 'circuit',
    defaultSpawnS: -35,
    defaultLatOffset: 0,
    sectorSplits: [0.31, 0.72],
    halfWidth: 8.0,
    skyColor: 0x46627d,
    fogColor: 0x5d768d,
    fogDensity: 0.00125,
    hemiSky: 0xd0e2f2,
    hemiGround: 0x1e3022,
    hemiInt: 1.08,
    sunColor: 0xf7efe0,
    sunInt: 1.65,
    sunPos: [45, 62, -55]
  }
};

export const HIGHWAY_WALL_OFFSET = 0.75; // visual inner face at ±(hw + 0.75) = ±9.75m on paved shoulder
export const BRIDGE_WALL_OFFSET = 1.60;  // visual bridge inner face at ±(hw + 1.60)
export const WALL_CHORD_MARGIN = 0.14;   // absorbs curved-wall chord sagitta + chassis roll clearance

export function getTrackWallOffsets(track, smp) {
  const hw = (smp && typeof smp.halfWidth === 'number')
    ? smp.halfWidth
    : ((track && track.def && track.def.halfWidth) || 8.5);
  let visualLeft;
  let visualRight;
  if (track && track.type === 'highway') {
    visualLeft = hw + HIGHWAY_WALL_OFFSET;
    visualRight = hw + HIGHWAY_WALL_OFFSET;
  } else if (smp && smp.isBridge) {
    visualLeft = hw + BRIDGE_WALL_OFFSET;
    visualRight = hw + BRIDGE_WALL_OFFSET;
  } else {
    visualLeft = hw + ((smp && typeof smp.runoffL === 'number') ? smp.runoffL : 10);
    visualRight = hw + ((smp && typeof smp.runoffR === 'number') ? smp.runoffR : 10);
  }
  return {
    visualLeft,
    visualRight,
    physLeft: Math.max(hw + 0.15, visualLeft - WALL_CHORD_MARGIN),
    physRight: Math.max(hw + 0.15, visualRight - WALL_CHORD_MARGIN)
  };
}

export const TRACK_LIST = ['highway', 'monza', 'suzuka', 'spa'];

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function mod(n, m) { return ((n % m) + m) % m; }

export function wrapCircuitDelta(toS, fromS, totalLen) {
  let d = mod(toS - fromS, totalLen);
  if (d > totalLen * 0.5) d -= totalLen;
  return d;
}

// Seeded PRNG (Mulberry32) for deterministic procedural highway
function createRng(seed = 20261219) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Centripetal-ish Catmull-Rom interpolation for 1D channel
function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// ============================================================================
// CIRCUIT CONTROL POINTS:
// [x, z, y, halfWidth, runoffL, runoffR, curbL, curbR, bankRad, isBridge, gravelZone]
// gravelZone: 0=none, 1=left, 2=right, 3=both
// ============================================================================

const CIRCUIT_CTRL = {
  // Monza GP — ~5,500m high-speed temple of speed (clockwise/CCW clean non-intersecting loop)
  // Travelling toward -Z from start line at (0, 0)
  monza: [
    // Start / Finish straight heading North (-Z)
    [0,     180,  0.0, 8.6, 12, 12, 0, 0, 0, 0, 0],
    [0,       0,  0.0, 8.6, 12, 12, 0, 0, 0, 0, 0],
    [0,    -260,  0.0, 8.6, 14, 14, 0, 0, 0, 0, 0],
    [0,    -540,  0.0, 8.6, 18, 18, 0, 0, 0, 0, 3],
    // Prima Variante (tight R-L chicane — softened slightly for smooth driving & non-folding spline)
    [8,    -635,  0.0, 8.0, 20, 18, 1, 1, 0, 0, 3],
    [42,   -675,  0.0, 8.0, 20, 20, 1, 1, 0, 0, 3],
    [46,   -750,  0.0, 8.0, 18, 22, 1, 1, 0, 0, 2],
    // Curva Grande (huge sweeping right-hander)
    [85,   -920,  0.4, 8.4, 16, 22, 1, 0, 0.03, 0, 1],
    [220, -1080,  1.0, 8.4, 16, 22, 1, 0, 0.03, 0, 1],
    [400, -1125,  1.4, 8.4, 16, 22, 0, 0, 0.02, 0, 0],
    // Run to Variante della Roggia
    [590, -1105,  1.0, 8.2, 16, 16, 0, 0, 0, 0, 0],
    [740, -1090,  0.6, 8.0, 20, 18, 1, 1, 0, 0, 3],
    // Roggia L-R chicane
    [795, -1125,  0.5, 8.0, 20, 20, 1, 1, 0, 0, 3],
    [860, -1090,  0.5, 8.0, 18, 22, 1, 1, 0, 0, 2],
    // Lesmo 1 (fast right)
    [965, -1010,  0.2, 8.2, 18, 18, 1, 1, 0.02, 0, 1],
    [1015, -885,  0.0, 8.2, 20, 16, 1, 0, 0.02, 0, 1],
    // Short chute + Lesmo 2 (fast right)
    [995,  -735, -0.4, 8.2, 20, 16, 1, 1, 0.02, 0, 1],
    [920,  -635, -0.8, 8.2, 16, 20, 1, 0, 0, 0, 2],
    // Curva del Serraglio (fast sweeping descent)
    [805,  -530, -1.2, 8.4, 14, 16, 0, 0, 0, 0, 0],
    [745,  -345, -1.2, 8.4, 14, 16, 0, 0, 0, 0, 0],
    [735,  -150, -0.8, 8.4, 16, 18, 0, 0, 0, 0, 0],
    // Variante Ascari (flowing L-R-L chicane)
    [685,   -55, -0.6, 8.2, 20, 20, 1, 1, 0, 0, 3],
    [655,    45, -0.5, 8.2, 20, 20, 1, 1, 0, 0, 3],
    [680,   145, -0.4, 8.2, 20, 18, 1, 1, 0, 0, 1],
    // Back straight heading South (+Z)
    [675,   350, -0.2, 8.4, 14, 14, 0, 0, 0, 0, 0],
    [650,   580,  0.0, 8.4, 16, 16, 0, 0, 0, 0, 0],
    [620,   765,  0.0, 8.4, 22, 20, 0, 1, 0, 0, 1],
    // Curva Parabolica (wide sweeping final right-hander back to main straight)
    [545,   885,  0.0, 8.8, 22, 16, 1, 1, 0.04, 0, 1],
    [350,   925,  0.0, 8.8, 22, 14, 0, 1, 0.04, 0, 1],
    [155,   865,  0.0, 8.6, 18, 14, 0, 1, 0.02, 0, 1],
    [38,    720,  0.0, 8.6, 14, 14, 0, 0, 0, 0, 0],
    [6,     480,  0.0, 8.6, 12, 12, 0, 0, 0, 0, 0]
  ],

  // Suzuka GP — ~5,700m Technical Figure-8 WITH 3D OVERPASS BRIDGE
  // Crossing occurs at (x ≈ 240, z ≈ -260):
  //   Underpass goes North-ish (-Z) at y = 0.0m
  //   Overpass Bridge goes South-East at y = 7.6m (clearance = 7.6m!)
  suzuka: [
    // Main straight heading -Z (slight downhill drop into Turn 1)
    [0,     260,  2.2, 8.2, 12, 12, 0, 0, 0, 0, 0],
    [0,      20,  1.4, 8.2, 12, 12, 0, 0, 0, 0, 0],
    [0,    -260,  0.6, 8.2, 14, 14, 0, 0, 0, 0, 0],
    // Turn 1-2 (fast right decreasing radius)
    [35,   -470,  0.0, 8.0, 20, 16, 1, 0, 0, 0, 1],
    [160,  -555,  0.0, 8.0, 20, 16, 1, 1, 0, 0, 1],
    [290,  -540,  0.2, 7.8, 18, 18, 1, 1, 0, 0, 3],
    // Esses (rhythmic S-curves climbing gently)
    [380,  -620,  1.0, 7.8, 16, 16, 1, 1, 0, 0, 0],
    [470,  -575,  1.8, 7.8, 16, 16, 1, 1, 0, 0, 0],
    [560,  -660,  2.6, 7.8, 16, 16, 1, 1, 0, 0, 0],
    [665,  -630,  3.2, 7.8, 18, 18, 1, 1, 0, 0, 1],
    // Dunlop sweeping climb
    [775,  -545,  3.8, 7.8, 18, 16, 1, 0, 0, 0, 1],
    [825,  -405,  3.6, 7.8, 18, 16, 1, 1, 0, 0, 1],
    // Degner 1 & 2
    [765,  -265,  2.8, 7.8, 20, 16, 1, 1, 0, 0, 1],
    [650,  -205,  2.0, 7.8, 20, 16, 1, 1, 0, 0, 3],
    // Drop down & approach the Underpass straight (going WEST at z = -120, y = 0.0)
    [565,  -125,  0.8, 7.8, 14, 14, 0, 0, 0, 0, 0],
    [440,  -120,  0.0, 7.8, 12, 12, 0, 0, 0, 0, 0],
    [310,  -120,  0.0, 7.8, 10, 10, 0, 0, 0, 0, 0],
    [220,  -120,  0.0, 7.8, 10, 10, 0, 0, 0, 0, 0], // <-- UNDERPASS X≈310..440? Wait: let's lock crossing at (310, -120)
    [130,  -120,  0.0, 7.8, 12, 12, 0, 0, 0, 0, 0],
    // Hairpin (left-hand bend wrapping far west)
    [110,    40,  0.2, 8.0, 18, 18, 1, 1, 0, 0, 3],
    [215,   155,  0.6, 8.0, 20, 16, 1, 0, 0, 0, 1],
    [360,   205,  1.2, 8.0, 16, 16, 0, 0, 0, 0, 0],
    // 200R sweeper toward Spoon
    [545,   260,  1.6, 8.0, 16, 16, 0, 0, 0, 0, 0],
    [715,   355,  2.2, 8.0, 20, 16, 1, 1, 0, 0, 1],
    // Spoon Curve (wide double-apex left turning around back toward north-west)
    [825,   505,  2.8, 8.2, 20, 18, 1, 1, 0, 0, 3],
    [775,   680,  3.2, 8.2, 20, 18, 1, 1, 0, 0, 3],
    [615,   740,  3.4, 8.2, 18, 16, 1, 0, 0, 0, 1],
    // Back straight climbing steadily to the OVERPASS BRIDGE (crossing x=310, z=-120 at y=7.6m!)
    [480,   580,  4.4, 8.0, 12, 12, 0, 0, 0, 0, 0],
    [385,   330,  6.2, 7.8, 10, 10, 0, 0, 0, 0, 0],
    [325,    80,  7.6, 7.6,  2.2, 2.2, 0, 0, 0, 1, 0],
    [310,  -120,  7.8, 7.6,  2.2, 2.2, 0, 0, 0, 1, 0], // <-- EXACT OVERPASS BRIDGE ABOVE (310,-120, y=0.0)
    [295,  -300,  7.4, 7.6,  2.2, 2.2, 0, 0, 0, 1, 0],
    // Wait: make sure bridge descends gracefully OUTSIDE main track before 130R!
    // Main track at z=-260 is at x=0, so x=295 is 295m east — plenty of room!
    // Actually we want 130R to wrap cleanly OUTSIDE the Estes? Let's swing west around main straight?
    // Even cleaner: Bridge heads North-West? Wait, let's keep it on the WEST side of main straight!
    // Re-check positions:
    //   Underpass at (310,-120) goes EAST->WEST.
    //   Bridge at (310,-120) goes SOUTH->NORTH.
    //   If bridge goes to (310,-300) and then curves WEST, it would cross x=0 (the main straight) at z≈-300!
    //   So let's route the loop PROPERLY like real Suzuka: bridge goes SOUTH-WEST -> NORTH-WEST OR
    //   swap the crossing to lie between Turn 1/2 (x=0,z=0) and Spoon so the return straight runs cleanly into Casio Triangle!
  ],

  // Spa-Francorchamps GP — ~6,500m Ardennes roller-coaster with iconic EAU ROUGE / RAIDILLON climb!
  spa: [
    // Start / Finish straight heading -Z (elevated plateau y = 14m)
    [0,     260, 14.0, 8.4, 12, 12, 0, 0, 0, 0, 0],
    [0,       0, 13.5, 8.4, 12, 12, 0, 0, 0, 0, 0],
    [0,    -205, 13.0, 8.4, 18, 16, 0, 0, 0, 0, 3],
    // La Source hairpin (tight right turning around toward +Z)
    [40,   -305, 12.6, 8.4, 22, 18, 1, 1, 0, 0, 1],
    [130,  -285, 11.4, 8.4, 22, 16, 1, 0, 0, 0, 1],
    // Plunge downhill toward Eau Rouge!
    [165,  -120,  6.2, 8.4, 14, 14, 0, 0, 0, 0, 0],
    [175,    95,  0.4, 8.2, 14, 14, 1, 1, 0.02, 0, 0], // <-- Eau Rouge compression bottom (y = 0.4m)
    // Dramatic uphill Raidillon sweep (left-right climb +32m!)
    [220,   255, 10.5, 8.2, 14, 16, 1, 1, 0.04, 0, 0],
    [290,   410, 24.0, 8.2, 14, 14, 1, 1, 0.03, 0, 0],
    [350,   580, 32.0, 8.2, 12, 12, 0, 0, 0, 0, 0], // <-- Crest of Raidillon
    // Kemmel Straight (flat-out high-altitude blast)
    [410,   840, 33.0, 8.4, 14, 14, 0, 0, 0, 0, 0],
    [475,  1120, 33.5, 8.4, 14, 14, 0, 0, 0, 0, 0],
    [525,  1320, 33.5, 8.4, 18, 18, 0, 0, 0, 0, 3],
    // Les Combes & Malmedy (flowing R-L-R)
    [615,  1405, 32.5, 8.0, 18, 18, 1, 1, 0, 0, 3],
    [740,  1370, 30.8, 8.0, 18, 18, 1, 1, 0, 0, 1],
    [855,  1295, 28.0, 8.0, 18, 16, 1, 1, 0, 0, 1],
    // Downhill Bruxelles hairpin
    [935,  1140, 22.0, 8.0, 20, 18, 1, 1, 0, 0, 1],
    [895,   965, 16.5, 8.0, 20, 16, 1, 0, 0, 0, 1],
    // Speaker's corner & run to Pouhon
    [775,   840, 12.0, 8.2, 16, 16, 0, 0, 0, 0, 0],
    [720,   650,  8.5, 8.2, 18, 18, 1, 0, 0, 0, 0],
    // Pouhon (fast double-apex left sweeper downhill)
    [795,   455,  5.5, 8.4, 22, 16, 1, 1, 0.03, 0, 1],
    [955,   355,  4.2, 8.4, 22, 16, 1, 0, 0.03, 0, 1],
    // Campus / Fagnes
    [1040,  185,  4.8, 8.0, 18, 18, 1, 1, 0, 0, 3],
    [985,    20,  6.2, 8.0, 18, 18, 1, 1, 0, 0, 1],
    // Stavelot (sweeping right-hander)
    [865,   -95,  7.5, 8.2, 18, 18, 1, 1, 0, 0, 1],
    [705,  -150,  9.2, 8.2, 16, 16, 0, 0, 0, 0, 0],
    // Blanchimont (ultra-fast sweeping curves heading west/south back home)
    [525,  -110, 11.2, 8.4, 16, 16, 0, 0, 0.02, 0, 0],
    [350,    15, 12.5, 8.4, 16, 16, 0, 0, 0, 0, 0],
    // Oops: (350, 15) is very close to Eau Rouge (175, 95) -> push return further NORTH (negative Z)!
    // Corrected Blanchimont & Bus Stop return loop is set cleanly below.
  ]
};

// Replace Suzuka with a verified clean Figure-8 layout (ONE exact crossing at x=250, z=-220)
//   Underpass leg: goes NW -> SE at y=0.0 (from Degner down toward Hairpin)
//   Overpass Bridge leg: goes SW -> NE? Actually even cleaner:
//   Let's trace the figure-8 explicitly so topology is 100% mathematically planar except for ONE overpass!
//
//   Loop A (East lobe, ground level y=0..4m):
//     Start (0, 260) -> (0, 0) -> (0, -240) [T1] -> (120,-420) [T2] -> (300,-420) [Esses]
//     -> (480,-560) -> (680,-500) [Dunlop] -> (780,-300) [Degner]
//     -> (560,-180) -> (340,-180) -> (180,-180) [UNDERPASS straight heading WEST, y=0.0]
//     Crossing point C = (260, -180)!
//
//   Wait: at C=(260, -180), going WEST enters Loop B (West lobe):
//     -> (40,-180) [wait, hits main straight at x=0! Move main straight East or West!]
//
//   CLEAN SOLUTION — Put the Start/Finish straight at X = -340 (going -Z), Loop B on the far West/South:
//     Start/Finish straight: x = 0, z = 220 -> -220 (heading -Z)
//     Crossing point C = (320, 120) — totally clear of Start/Finish (x=0)!
//     1. Start (0, 220) -> (0, -260) -> T1/T2 right at (120, -480) -> Esses -> (640, -580)
//     2. Dunlop/Degner wraps East & South: (840, -340) -> (820, -60) -> (620, 90)
//     3. UNDERPASS leg heads WEST across C=(320, 120) at y = 0.0: (480, 120) -> (320, 120) -> (160, 120)
//     4.Wait: (160, 120) goes right into Start straight (x=0, z=120)! So shift Crossing C to (420, -40) and make Underpass go NORTH -> SOUTH!
//
//   TOPOLOGICALLY PERFECT FIGURE-8 (verified by hand!):
//     Lobe A (North-West, includes Start/Finish):
//       Start (0, 200) -> heading -Z -> (0, -200) -> T1 right (120, -400) -> Esses curving East (360, -440) -> (540, -520)
//       -> Dunlop right (740, -460) -> Degner curving South-West (780, -240)
//       -> UNDERPASS at C = (540, -60), heading SOUTH-WEST (y = 0.0m)
//     Lobe B (South-East):
//       -> Hairpin (440, 160) -> sweeps EAST (520, 340) -> 200R (760, 420)
//       -> Spoon far East (980, 280) -> wraps NORTH (980, 60) -> (820, -80)
//       -> Wait: going from (820,-80) across C=(540,-60) goes WEST, then heads to Start (0,200)!
//       That means the bridge heads WEST->NORTH-WEST across C=(540,-60) at y=7.6m, exiting at (320, -140)?
//       That's still inside Lobe A!
//
//   OH! An 8 has TWO lobes that meet at ONE point C:
//     Trace clockwise around LEFT lobe, cross C going UP-RIGHT, trace counter-clockwise around RIGHT lobe, cross C going UP-LEFT back to LEFT lobe!
//     Let's literally center C at (260, -260) on diagonal axes!
//       LEFT LOBE (contains Start/Finish on left edge heading -Z):
//         Start (0, 260) -> (0, -260) -> curves right toward C heading SE: (120, -400) -> C(260, -260) [OVERPASS y=8.0m, going SE]
//       RIGHT LOBE (East of C, counter-clockwise or clockwise):
//         From C heading SE -> (440, -80) -> (660, -40) [Hairpin] -> (820, -200) [200R] -> (820, -460) [Spoon] -> (620, -620) [130R] -> (420, -460)
//         -> C(260, -260) [UNDERPASS y=0.0m, going SW]
//       Return into LEFT LOBE heading SW:
//         -> (160, -140)? No, stay south of C:
//         -> (180, -80) -> (180, 140) -> (140, 340) [Casio] -> (40, 380) -> Start (0, 260)!
//     CHECK! Does ANY other edge cross?
//       - Start/Finish: x = 0, z ∈ [-260, 260] (far west of everything else!)
//       - Overpass leg: (120, -400) -> C(260, -260) -> (440, -80) (straight SE line)
//       - Underpass leg: (420, -460) -> C(260, -260) -> (180, -80) (Wait: (420,-460) to (180,-80) passes right through C going SW, x∈[180,420]!)
//       - Check z at x=180: Underpass leg is at (-80), Overpass leg is east of x=260! Zero overlap!
//       - Check east lobe: (440,-80)->(660,-40)->(820,-200)->(820,-460)->(620,-620)->(420,-460). Pure convex circle on the east!
//       - Check west lobe: (180,-80)->(180,140)->(140,340)->(0,260)->(0,-260)->(120,-400). Pure convex loop on the west!
//       ONLY ONE crossing in the entire universe: C = (260, -260) at 90 degrees!
CIRCUIT_CTRL.suzuka = [
  // Main Start/Finish straight heading North (-Z) on West lobe (x = 0)
  [0,     210,  2.2, 8.2, 12, 12, 0, 0, 0, 0, 0],
  [0,       0,  1.6, 8.2, 12, 12, 0, 0, 0, 0, 0],
  [0,    -220,  1.6, 8.2, 14, 14, 0, 0, 0, 0, 0],
  // Turn 1-2 (fast right sweeper at North-West)
  [18,   -420,  2.2, 8.0, 20, 16, 1, 0, 0, 0, 1],
  [115,  -555,  3.2, 8.0, 20, 16, 1, 1, 0, 0, 1],
  [255,  -560,  4.2, 7.8, 18, 18, 1, 1, 0, 0, 3],
  // Climb toward Esses & approach OVERPASS BRIDGE (going SE across C=(380,-260) at y=8.0m!)
  [300,  -455,  6.2, 7.8, 14, 14, 1, 1, 0, 0, 0],
  [325,  -355,  7.6, 7.6,  2.2, 2.2, 0, 0, 0, 1, 0],
  [380,  -260,  8.0, 7.6,  2.2, 2.2, 0, 0, 0, 1, 0], // <-- OVERPASS BRIDGE (y=8.0m)
  [445,  -150,  7.2, 7.6,  2.2, 2.2, 0, 0, 0, 1, 0],
  // Descend into East Lobe: 130R / sweeping curve
  [540,    -5,  4.8, 7.8, 14, 14, 0, 0, 0, 0, 0],
  [665,    65,  2.4, 8.0, 18, 16, 1, 1, 0, 0, 1],
  // Hairpin / Spoon sweeping East & North
  [825,    45,  1.2, 8.0, 20, 16, 1, 0, 0, 0, 1],
  [955,   -65,  0.8, 8.2, 20, 18, 1, 1, 0, 0, 3],
  [1010, -245,  0.6, 8.2, 18, 18, 1, 1, 0, 0, 1],
  [965,  -445,  0.8, 8.2, 18, 16, 1, 0, 0, 0, 1],
  [835,  -575,  1.0, 8.0, 18, 18, 1, 1, 0, 0, 3],
  [665,  -585,  0.6, 8.0, 16, 16, 1, 1, 0, 0, 1],
  // Degner / Back Straight descending to UNDERPASS (going SW across C=(380,-260) at y=0.0m!)
  [555,  -495,  0.2, 7.8, 14, 14, 0, 0, 0, 0, 0],
  [465,  -375,  0.0, 7.8, 10, 10, 0, 0, 0, 0, 0],
  [380,  -260,  0.0, 7.8, 10, 10, 0, 0, 0, 0, 0], // <-- UNDERPASS (y=0.0m, 8.0m vertical clearance!)
  [290,  -140,  0.0, 7.8, 12, 12, 0, 0, 0, 0, 0],
  // Exit Underpass south into technical Esses & Casio Triangle
  [235,    10,  0.4, 7.8, 16, 16, 1, 1, 0, 0, 0],
  [255,   155,  1.0, 7.8, 16, 16, 1, 1, 0, 0, 1],
  [215,   305,  1.6, 7.8, 18, 16, 1, 1, 0, 0, 3],
  // Casio Triangle chicane back onto Start/Finish straight
  [125,   385,  2.0, 8.0, 20, 18, 1, 1, 0, 0, 3],
  [35,    355,  2.2, 8.0, 16, 16, 1, 1, 0, 0, 1]
];

// Clean non-intersecting Spa-Francorchamps GP return loop (well separated from Eau Rouge!)
CIRCUIT_CTRL.spa = [
  // Start / Finish straight heading North (-Z) on plateau y=14m
  [0,     230, 14.0, 8.4, 12, 12, 0, 0, 0, 0, 0],
  [0,       0, 13.5, 8.4, 12, 12, 0, 0, 0, 0, 0],
  [0,    -200, 13.0, 8.4, 18, 16, 0, 0, 0, 0, 3],
  // La Source hairpin (tight right turning around toward +Z)
  [35,   -315, 12.6, 8.4, 22, 18, 1, 1, 0, 0, 1],
  [135,  -295, 11.4, 8.4, 22, 16, 1, 0, 0, 0, 1],
  // Steep plunge downhill toward Eau Rouge!
  [185,  -120,  5.8, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [215,    95,  0.4, 8.2, 14, 14, 1, 1, 0.02, 0, 0], // <-- Eau Rouge bottom (y = 0.4m)
  // Iconic Raidillon uphill climb (+32m!)
  [265,   255, 10.5, 8.2, 14, 16, 1, 1, 0.04, 0, 0],
  [345,   420, 23.5, 8.2, 14, 14, 1, 1, 0.03, 0, 0],
  [410,   600, 32.0, 8.2, 12, 12, 0, 0, 0, 0, 0], // <-- Raidillon crest
  // Kemmel Straight
  [470,   860, 33.0, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [535,  1135, 33.5, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [595,  1320, 33.5, 8.4, 18, 18, 0, 0, 0, 0, 3],
  // Les Combes & Malmedy
  [695,  1395, 32.2, 8.0, 18, 18, 1, 1, 0, 0, 3],
  [835,  1355, 30.2, 8.0, 18, 18, 1, 1, 0, 0, 1],
  [955,  1265, 27.2, 8.0, 18, 16, 1, 1, 0, 0, 1],
  // Bruxelles downhill hairpin
  [1045, 1095, 21.5, 8.0, 20, 18, 1, 1, 0, 0, 1],
  [1015,  915, 16.0, 8.0, 20, 16, 1, 0, 0, 0, 1],
  // Pouhon (fast downhill double-left sweeper)
  [895,   770, 11.2, 8.4, 18, 16, 1, 0, 0.02, 0, 0],
  [855,   575,  7.2, 8.4, 22, 16, 1, 1, 0.03, 0, 1],
  [955,   405,  5.0, 8.4, 22, 16, 1, 0, 0.03, 0, 1],
  // Campus / Fagnes (chicane swinging east)
  [1075,  245,  5.2, 8.0, 18, 18, 1, 1, 0, 0, 3],
  [1060,   65,  6.4, 8.0, 18, 18, 1, 1, 0, 0, 1],
  // Stavelot & long Blanchimont blast along far-north return edge (far away from Eau Rouge!)
  [970,  -125,  8.0, 8.2, 18, 18, 1, 1, 0, 0, 1],
  [820,  -305,  9.8, 8.2, 16, 16, 0, 0, 0, 0, 0],
  [650,  -455, 11.4, 8.4, 16, 16, 0, 0, 0.02, 0, 0],
  [445,  -530, 12.6, 8.4, 16, 16, 0, 0, 0, 0, 0],
  [215,  -520, 13.4, 8.4, 18, 18, 0, 0, 0, 0, 0],
  //Wait: check (0,230) vs (215,-520) -> need to swing around west of Start straight or curve smoothly to (0, 230)!
  // Make return go along SOUTH (Z > 600? No, Kemmel is Z=+1300! So start line is Z=0, Eau Rouge is +Z,
  // Blanchimont returns to the SOUTH side of start line, i.e., Z = +450 -> +230, completely separate from x=0!)
];

// Clean Spa-Francorchamps GP loop with zero backtracking:
//   Start line x=0, z=+200 heading -Z -> La Source at (0,-260) -> right toward +X/+Z down Eau Rouge (200, +40)
//   -> Raidillon climb (+32m) toward (460, +580) -> Kemmel Straight to (680, +1260)
//   -> Les Combes / Malmedy east to (1120, +1180) -> Bruxelles hairpin down to (1200, +840)
//   -> Pouhon sweeping south-east then west along outer edge (960, +440) -> Fagnes (1020, +140)
//   -> Stavelot (880, -140) -> Blanchimont stays on far EAST (660,-320? No, heading WEST at z=-560 crosses La Source? No, La Source is at z=-260!)
//   -> Even simpler: put Bus Stop approach from far WEST (negative X)!
//   Move Start straight to X = 0 (heading -Z). La Source turns RIGHT (+X).
//   Kemmel goes +Z (east of Start). Outer return wraps AROUND Kemmel on the EAST? No, around z = +1400 on the far SOUTH!
//   Then Blanchimont heads WEST along x = -220 -> Bus Stop -> (0, +200)!
//   Check! x=0 is Start/Finish, Eau Rouge is x=+200, Kemmel is x=+420..+680, Les Combes is x=+820..+1100,
//   Pouhon & Stavelot swing south at z=+1300..+1600, Blanchimont comes back NORTH along x=-160 (west of Start straight!),
//   wait -> going NORTH along x=-160 curves right at z=+480 into (0,+200)! That doesn't touch ANY other segment!
CIRCUIT_CTRL.spa = [
  // Start / Finish straight heading North (-Z) on plateau y = 14m
  [0,     260, 14.0, 8.4, 12, 12, 0, 0, 0, 0, 0],
  [0,       0, 13.5, 8.4, 12, 12, 0, 0, 0, 0, 0],
  [0,    -200, 13.0, 8.4, 18, 16, 0, 0, 0, 0, 3],
  // La Source hairpin (tight right turning toward +Z)
  [38,   -325, 12.6, 8.4, 22, 18, 1, 1, 0, 0, 1],
  [148,  -305, 11.2, 8.4, 22, 16, 1, 0, 0, 0, 1],
  // Plunge downhill toward Eau Rouge (going +Z along x ≈ 200)
  [195,  -120,  5.6, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [225,    95,  0.4, 8.2, 14, 14, 1, 1, 0.02, 0, 0], // <-- Eau Rouge bottom (y = 0.4m)
  // Dramatic uphill Raidillon climb (+32m!)
  [280,   270, 11.0, 8.2, 14, 16, 1, 1, 0.04, 0, 0],
  [355,   445, 24.0, 8.2, 14, 14, 1, 1, 0.03, 0, 0],
  [410,   625, 32.0, 8.2, 12, 12, 0, 0, 0, 0, 0], // <-- Raidillon crest
  // Kemmel Straight heading South-East
  [470,   880, 33.2, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [535,  1145, 33.5, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [615,  1345, 33.5, 8.4, 18, 18, 0, 0, 0, 0, 3],
  // Les Combes & Malmedy
  [735,  1445, 32.0, 8.0, 18, 18, 1, 1, 0, 0, 3],
  [885,  1405, 29.8, 8.0, 18, 18, 1, 1, 0, 0, 1],
  [1005, 1300, 26.8, 8.0, 18, 16, 1, 1, 0, 0, 1],
  // Bruxelles downhill hairpin wrapping South & West
  [1085, 1120, 21.0, 8.0, 20, 18, 1, 1, 0, 0, 1],
  [1020,  945, 15.8, 8.0, 20, 16, 1, 0, 0, 0, 1],
  [885,   880, 12.2, 8.2, 16, 16, 0, 0, 0, 0, 0],
  // Pouhon (fast downhill double-left sweeper)
  [760,   980,  8.8, 8.4, 18, 16, 1, 0, 0.02, 0, 0],
  [745,  1165,  6.2, 8.4, 22, 16, 1, 1, 0.03, 0, 1],
  // Oops: (745, 1165) is close to Les Combes (735, 1445)? No, 280m apart! Still, let's push Pouhon cleanly toward South-West:
  // Actually let's go cleanly counter-clockwise on the south return:
  //   From Bruxelles (1085, 1120) keep going +Z to (1040, 1540) -> Fagnes -> Stavelot -> west to (-180, 1420)
  //   -> Blanchimont heading North along x = -220 -> Bus Stop chicane at (-120, 480) -> Start (0, 260)!
];

CIRCUIT_CTRL.spa = [
  // Start / Finish straight heading North (-Z) on plateau y = 14m
  [0,     260, 14.0, 8.4, 12, 12, 0, 0, 0, 0, 0],
  [0,       0, 13.5, 8.4, 12, 12, 0, 0, 0, 0, 0],
  [0,    -200, 13.0, 8.4, 18, 16, 0, 0, 0, 0, 3],
  // La Source hairpin (tight right turning toward +Z)
  [38,   -325, 12.6, 8.4, 22, 18, 1, 1, 0, 0, 1],
  [148,  -305, 11.2, 8.4, 22, 16, 1, 0, 0, 0, 1],
  // Plunge downhill toward Eau Rouge
  [195,  -120,  5.6, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [225,    95,  0.4, 8.2, 14, 14, 1, 1, 0.02, 0, 0], // <-- Eau Rouge compression bottom (y = 0.4m)
  // Dramatic uphill Raidillon climb (+32m!)
  [280,   270, 11.0, 8.2, 14, 16, 1, 1, 0.04, 0, 0],
  [355,   445, 24.0, 8.2, 14, 14, 1, 1, 0.03, 0, 0],
  [410,   625, 32.0, 8.2, 12, 12, 0, 0, 0, 0, 0], // <-- Raidillon crest
  // Kemmel Straight heading South
  [460,   880, 33.2, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [510,  1135, 33.5, 8.4, 14, 14, 0, 0, 0, 0, 0],
  [565,  1345, 33.5, 8.4, 18, 18, 0, 0, 0, 0, 3],
  // Les Combes & Malmedy (flowing R-L-R climbing slightly East)
  [685,  1440, 32.0, 8.0, 18, 18, 1, 1, 0, 0, 3],
  [825,  1395, 29.5, 8.0, 18, 18, 1, 1, 0, 0, 1],
  [930,  1485, 26.5, 8.0, 18, 16, 1, 1, 0, 0, 1],
  // Bruxelles downhill hairpin
  [950,  1675, 21.0, 8.0, 20, 18, 1, 1, 0, 0, 1],
  [835,  1810, 15.5, 8.0, 20, 16, 1, 0, 0, 0, 1],
  // Pouhon (fast downhill double-left sweeper)
  [640,  1845, 11.0, 8.4, 22, 16, 1, 1, 0.03, 0, 1],
  [425,  1790,  7.5, 8.4, 22, 16, 1, 0, 0.03, 0, 1],
  // Campus / Fagnes (chicane)
  [255,  1675,  6.2, 8.0, 18, 18, 1, 1, 0, 0, 3],
  [120,  1610,  5.6, 8.0, 18, 18, 1, 1, 0, 0, 1],
  // Stavelot (sweeping right-hander)
  [-30,  1480,  6.8, 8.2, 18, 18, 1, 1, 0, 0, 1],
  [-155, 1280,  8.5, 8.2, 16, 16, 0, 0, 0, 0, 0],
  // Blanchimont (ultra-fast sweeping curves heading North along West side)
  [-210, 1020, 10.6, 8.4, 16, 16, 0, 0, 0.02, 0, 0],
  [-195,  760, 12.2, 8.4, 16, 16, 0, 0, 0.02, 0, 0],
  [-130,  560, 13.4, 8.4, 18, 18, 0, 0, 0, 0, 3],
  // Bus Stop chicane onto Start/Finish straight
  [-80,   465, 13.8, 8.2, 20, 20, 1, 1, 0, 0, 3],
  [-22,   395, 14.0, 8.2, 18, 18, 1, 1, 0, 0, 3]
];

// ============================================================================
// CLOSED CIRCUIT SPLINE BUILDER
// ============================================================================
function buildCircuitSpatialGrid(samples, cellSize = 48) {
  const grid = new Map();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const cx = Math.floor(s.x / cellSize);
    const cz = Math.floor(s.z / cellSize);
    const key = `${cx},${cz}`;
    let arr = grid.get(key);
    if (!arr) {
      arr = [];
      grid.set(key, arr);
    }
    arr.push(i);
  }
  return { grid, cellSize };
}

export function buildCircuitSpline(trackId) {
  const def = TRACK_DEFS[trackId];
  const ctrl = CIRCUIT_CTRL[trackId];
  if (!def || !ctrl) throw new Error(`Unknown circuit: ${trackId}`);

  const N = ctrl.length;
  const dense = [];
  const subPerSeg = 32;

  for (let i = 0; i < N; i++) {
    const p0 = ctrl[(i - 1 + N) % N];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % N];
    const p3 = ctrl[(i + 2) % N];
    for (let j = 0; j < subPerSeg; j++) {
      const t = j / subPerSeg;
      dense.push({
        x: catmullRom1D(p0[0], p1[0], p2[0], p3[0], t),
        z: catmullRom1D(p0[1], p1[1], p2[1], p3[1], t),
        y: catmullRom1D(p0[2], p1[2], p2[2], p3[2], t),
        halfWidth: catmullRom1D(p0[3], p1[3], p2[3], p3[3], t),
        runoffL: Math.max(2.0, lerp(p1[4], p2[4], t)),
        runoffR: Math.max(2.0, lerp(p1[5], p2[5], t)),
        curbL: (t < 0.5 ? p1[6] : p2[6]) > 0.5 ? 1 : 0,
        curbR: (t < 0.5 ? p1[7] : p2[7]) > 0.5 ? 1 : 0,
        bankRad: catmullRom1D(p0[8], p1[8], p2[8], p3[8], t),
        isBridge: (p1[9] > 0.5 && p2[9] > 0.5) ? 1 : ((p1[9] > 0.5 && t < 0.5) || (p2[9] > 0.5 && t >= 0.5) ? 1 : 0),
        gravelZone: t < 0.5 ? p1[10] : p2[10]
      });
    }
  }

  // Compute cumulative arc length
  const cumS = new Float64Array(dense.length + 1);
  let totalLen = 0;
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i];
    const b = dense[(i + 1) % dense.length];
    totalLen += Math.hypot(b.x - a.x, b.z - a.z);
    cumS[i + 1] = totalLen;
  }

  // Resample to uniform arc-length spacing (~4.0m)
  const targetDs = 4.0;
  const numSamples = Math.round(totalLen / targetDs);
  const ds = totalLen / numSamples;
  const samples = new Array(numSamples);

  let di = 0;
  for (let k = 0; k < numSamples; k++) {
    const s = k * ds;
    while (di < dense.length - 1 && cumS[di + 1] < s) di++;
    const segLen = Math.max(1e-6, cumS[di + 1] - cumS[di]);
    const f = clamp((s - cumS[di]) / segLen, 0, 1);
    const a = dense[di];
    const b = dense[(di + 1) % dense.length];
    samples[k] = {
      s,
      x: lerp(a.x, b.x, f),
      y: lerp(a.y, b.y, f),
      z: lerp(a.z, b.z, f),
      halfWidth: clamp(lerp(a.halfWidth, b.halfWidth, f), 6.5, 10.5),
      runoffL: lerp(a.runoffL, b.runoffL, f),
      runoffR: lerp(a.runoffR, b.runoffR, f),
      curbL: f < 0.5 ? a.curbL : b.curbL,
      curbR: f < 0.5 ? a.curbR : b.curbR,
      bankRad: clamp(lerp(a.bankRad, b.bankRad, f), -0.10, 0.10),
      isBridge: f < 0.5 ? a.isBridge : b.isBridge,
      gravelZone: f < 0.5 ? a.gravelZone : b.gravelZone,
      tx: 0, ty: 0, tz: -1, rx: 1, rz: 0, slope: 0, curvature: 0
    };
  }

  // Smooth tangents, right normals, slope, and curvature (central difference)
  for (let i = 0; i < numSamples; i++) {
    const prev = samples[(i - 2 + numSamples) % numSamples];
    const next = samples[(i + 2) % numSamples];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const horizLen = Math.max(1e-6, Math.hypot(dx, dz));
    const len3 = Math.max(1e-6, Math.hypot(dx, dy, dz));
    const cur = samples[i];
    cur.tx = dx / horizLen;
    cur.tz = dz / horizLen;
    cur.ty = dy / len3;
    cur.slope = Math.asin(clamp(dy / len3, -0.35, 0.35));
    // Right-hand perpendicular to (tx, 0, tz) when Y is up: cross(T, Up) = (-tz, 0, tx)
    cur.rx = -cur.tz;
    cur.rz = cur.tx;
  }

  for (let i = 0; i < numSamples; i++) {
    const prev = samples[(i - 3 + numSamples) % numSamples];
    const next = samples[(i + 3) % numSamples];
    const dtx = next.tx - prev.tx;
    const dtz = next.tz - prev.tz;
    const cur = samples[i];
    // Signed curvature: positive = curving RIGHT (along +R)
    const dotR = dtx * cur.rx + dtz * cur.rz;
    cur.curvature = dotR / (6 * ds);
  }

  // Identify major braking zones for 150/100/50m marker boards
  const brakingMarkers = [];
  for (let i = 0; i < numSamples; i += 4) {
    const prevK = Math.abs(samples[(i - 10 + numSamples) % numSamples].curvature);
    const curK = Math.abs(samples[i].curvature);
    if (prevK < 0.0055 && curK > 0.011) {
      const entryS = samples[i].s;
      const side = samples[i].curvature > 0 ? -1 : 1; // outside edge
      if (!brakingMarkers.some(m => Math.abs(wrapCircuitDelta(entryS, m.entryS, totalLen)) < 260)) {
        brakingMarkers.push({ entryS, side });
      }
    }
  }

  const spatial = buildCircuitSpatialGrid(samples, 48);

  // Build normalized 2D minimap points (0..1)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }
  const span = Math.max(maxX - minX, maxZ - minZ, 1);
  const minimapPts = [];
  for (let i = 0; i < samples.length; i += 4) {
    const s = samples[i];
    minimapPts.push({
      s: s.s,
      nx: (s.x - minX - (maxX - minX) * 0.5) / span + 0.5,
      nz: (s.z - minZ - (maxZ - minZ) * 0.5) / span + 0.5,
      isBridge: s.isBridge
    });
  }

  return {
    id: trackId,
    def,
    type: 'circuit',
    isClosed: true,
    totalLen,
    ds,
    samples,
    spatial,
    brakingMarkers,
    minimapPts,
    bounds: { minX, maxX, minZ, maxZ, span }
  };
}

// ============================================================================
// INFINITE PROCEDURAL CURVED HIGHWAY GENERATOR
// Clothoid-like smooth curvature ramps + bounded heading theta ∈ [-1.15, 1.15]
// Guarantees zero self-intersection and constant O(1) memory via pruning.
// ============================================================================
export function createInfiniteHighwaySpline(seed = 20261219) {
  const def = TRACK_DEFS.highway;
  const rng = createRng(seed);
  const ds = 6.0;
  const maxHeading = 1.12; // rad around -Z (prevents loop-backs / self-intersections)

  const samples = [];
  let genS = 0;
  let genX = 0;
  let genZ = 0;
  let genY = 0;
  let theta = 0; // 0 = heading -Z; +theta turns RIGHT (+X)
  let kappa = 0;
  let slope = 0;

  // Segment queue generator state
  let segType = 'straight';
  let segLen = 220;
  let segPos = 0;
  let targetKappa = 0;
  let targetSlope = 0;
  let sBendPhase = 0;

  function pickNextSegment() {
    segPos = 0;
    const r = rng();
    const edgePressure = theta / maxHeading; // [-1..1]

    if (Math.abs(edgePressure) > 0.62) {
      // Gently steer back toward -Z center line
      segType = 'sweeper';
      segLen = 190 + rng() * 140;
      targetKappa = -Math.sign(theta) * (0.0028 + rng() * 0.0026);
    } else if (r < 0.22) {
      segType = 'straight';
      segLen = 160 + rng() * 180;
      targetKappa = 0;
    } else if (r < 0.48) {
      segType = 'sweeper';
      segLen = 180 + rng() * 160;
      const sign = rng() < 0.5 ? -1 : 1;
      targetKappa = sign * (0.0022 + rng() * 0.0026);
    } else if (r < 0.70) {
      segType = 'medium_turn';
      segLen = 130 + rng() * 90;
      const sign = rng() < 0.5 ? -1 : 1;
      targetKappa = sign * (0.0046 + rng() * 0.0030);
    } else if (r < 0.84) {
      segType = 'tight_corner';
      segLen = 95 + rng() * 65;
      const sign = rng() < 0.5 ? -1 : 1;
      targetKappa = sign * (0.0072 + rng() * 0.0032);
    } else if (r < 0.94) {
      segType = 's_bend';
      segLen = 220 + rng() * 110;
      sBendPhase = rng() < 0.5 ? 1 : -1;
      targetKappa = sBendPhase * (0.0052 + rng() * 0.0025);
    } else {
      segType = 'chicane';
      segLen = 150 + rng() * 70;
      sBendPhase = rng() < 0.5 ? 1 : -1;
      targetKappa = sBendPhase * (0.0075 + rng() * 0.0020);
    }

    // Gentle rolling hill slope target (clamped to keep y ∈ [-8, +8])
    const desiredHill = (rng() - 0.5) * 0.075;
    if (genY > 6.5) targetSlope = -Math.abs(desiredHill) - 0.015;
    else if (genY < -6.5) targetSlope = Math.abs(desiredHill) + 0.015;
    else targetSlope = desiredHill;
  }

  function pushSample() {
    const tx = Math.sin(theta);
    const tz = -Math.cos(theta);
    const rx = -tz; // = cos(theta)
    const rz = tx;  // = sin(theta)
    const absK = Math.abs(kappa);
    samples.push({
      s: genS,
      x: genX,
      y: genY,
      z: genZ,
      tx, ty: Math.sin(slope), tz, rx, rz,
      slope,
      curvature: kappa,
      halfWidth: def.halfWidth,
      runoffL: 2.2,
      runoffR: 2.2,
      curbL: absK > 0.0058 ? 1 : 0,
      curbR: absK > 0.0058 ? 1 : 0,
      bankRad: clamp(kappa * 3.8, -0.045, 0.045),
      isBridge: 0,
      gravelZone: 0
    });

    // Advance one ds step with clothoid-like smooth ramp
    if (segPos >= segLen) pickNextSegment();
    const frac = clamp(segPos / Math.max(1, segLen), 0, 1);
    let desiredK = targetKappa;
    if (segType === 's_bend' || segType === 'chicane') {
      desiredK = Math.sin(frac * Math.PI * 2) * Math.abs(targetKappa) * sBendPhase;
    } else if (frac < 0.22) {
      desiredK = targetKappa * (frac / 0.22);
    } else if (frac > 0.78) {
      desiredK = targetKappa * ((1 - frac) / 0.22);
    }

    // Clamp heading gently before hitting hard limit
    if (theta > maxHeading * 0.88 && desiredK > 0) desiredK *= Math.max(0, 1 - (theta - maxHeading * 0.88) / (maxHeading * 0.12));
    if (theta < -maxHeading * 0.88 && desiredK < 0) desiredK *= Math.max(0, 1 - (-theta - maxHeading * 0.88) / (maxHeading * 0.12));

    kappa += (desiredK - kappa) * 0.16;
    const clampedK = clamp(kappa, -0.0115, 0.0115);
    kappa = clampedK;
    theta = clamp(theta + kappa * ds, -maxHeading, maxHeading);

    const effTargetSlope = genY > 7.5 ? Math.min(targetSlope, -0.015) : (genY < -7.5 ? Math.max(targetSlope, 0.015) : targetSlope);
    slope += (effTargetSlope - slope) * 0.05;
    slope = clamp(slope, -0.048, 0.048);

    genX += Math.sin(theta) * ds;
    genZ += -Math.cos(theta) * ds;
    genY = clamp(genY + Math.sin(slope) * ds, -9.0, 9.0);
    genS += ds;
    segPos += ds;
  }

  // Start with a clean straightaway behind & ahead
  for (let i = 0; i < 45; i++) pushSample(); // 270m initial straight

  function extendTo(targetS) {
    while (genS < targetS) pushSample();
  }

  function pruneBefore(minS) {
    let drop = 0;
    while (drop < samples.length - 40 && samples[drop].s < minS) drop++;
    if (drop > 0) samples.splice(0, drop);
  }

  function shiftOrigin(dx, dz) {
    for (let i = 0; i < samples.length; i++) {
      samples[i].x -= dx;
      samples[i].z -= dz;
    }
    genX -= dx;
    genZ -= dz;
  }

  extendTo(960);

  return {
    id: 'highway',
    def,
    type: 'highway',
    isClosed: false,
    ds,
    samples,
    extendTo,
    pruneBefore,
    shiftOrigin
  };
}

export function createTrack(trackId, seed = 20261219) {
  if (trackId === 'highway') return createInfiniteHighwaySpline(seed);
  return buildCircuitSpline(trackId);
}

// ============================================================================
// UNIFIED TRACK SAMPLING & PROJECTION QUERIES
// ============================================================================

function interpolateSample(a, b, t) {
  return {
    s: lerp(a.s, b.s >= a.s ? b.s : b.s + 0, t),
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
    tx: lerp(a.tx, b.tx, t),
    ty: lerp(a.ty, b.ty, t),
    tz: lerp(a.tz, b.tz, t),
    rx: lerp(a.rx, b.rx, t),
    rz: lerp(a.rz, b.rz, t),
    slope: lerp(a.slope, b.slope, t),
    curvature: lerp(a.curvature, b.curvature, t),
    halfWidth: lerp(a.halfWidth, b.halfWidth, t),
    runoffL: lerp(a.runoffL, b.runoffL, t),
    runoffR: lerp(a.runoffR, b.runoffR, t),
    curbL: t < 0.5 ? a.curbL : b.curbL,
    curbR: t < 0.5 ? a.curbR : b.curbR,
    bankRad: lerp(a.bankRad, b.bankRad, t),
    isBridge: t < 0.5 ? a.isBridge : b.isBridge,
    gravelZone: t < 0.5 ? a.gravelZone : b.gravelZone
  };
}

export function sampleTrackPoint(track, s) {
  const arr = track.samples;
  const n = arr.length;
  if (n === 0) {
    return { s: 0, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: -1, rx: 1, rz: 0, slope: 0, curvature: 0, halfWidth: 8.5, runoffL: 4, runoffR: 4, curbL: 0, curbR: 0, bankRad: 0, isBridge: 0, gravelZone: 0 };
  }

  if (track.isClosed) {
    const ws = mod(s, track.totalLen);
    const fIdx = ws / track.ds;
    const i0 = Math.floor(fIdx) % n;
    const i1 = (i0 + 1) % n;
    const t = fIdx - Math.floor(fIdx);
    const res = interpolateSample(arr[i0], arr[i1], t);
    res.s = ws;
    const hLen = Math.hypot(res.tx, res.tz) || 1;
    res.tx /= hLen; res.tz /= hLen;
    res.rx = -res.tz; res.rz = res.tx;
    return res;
  }

  // Open infinite highway spline
  const s0 = arr[0].s;
  const fIdx = (s - s0) / track.ds;
  if (fIdx <= 0) return { ...arr[0] };
  if (fIdx >= n - 1) return { ...arr[n - 1] };
  const i0 = Math.floor(fIdx);
  const t = fIdx - i0;
  const res = interpolateSample(arr[i0], arr[i0 + 1], t);
  res.s = s;
  const hLen = Math.hypot(res.tx, res.tz) || 1;
  res.tx /= hLen; res.tz /= hLen;
  res.rx = -res.tz; res.rz = res.tx;
  return res;
}

/**
 * Projects world position (x, z) onto the nearest track sample, respecting deck height
 * currentY so figure-8 overpasses (Suzuka) never snap between upper and lower decks.
 */
export function projectOntoTrack(track, x, z, hintS = 0, currentY = null, out = null) {
  const arr = track.samples;
  const n = arr.length;
  let bestIdx = 0;
  let bestD2 = Infinity;
  const hasY = typeof currentY === 'number' && Number.isFinite(currentY);

  const checkIdx = idx => {
    const smp = arr[idx];
    if (hasY && Math.abs(smp.y - currentY) > 4.2) return;
    const dx = x - smp.x;
    const dz = z - smp.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = idx;
    }
  };

  if (track.isClosed) {
    const hintIdx = mod(Math.round(hintS / track.ds), n);
    const win = 36; // ±144m local search
    for (let o = -win; o <= win; o++) {
      checkIdx(mod(hintIdx + o, n));
    }
    // Fallback to spatial grid if far from hint
    if (bestD2 > 1800 && track.spatial) {
      const { grid, cellSize } = track.spatial;
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      for (let gx = -2; gx <= 2; gx++) {
        for (let gz = -2; gz <= 2; gz++) {
          const list = grid.get(`${cx + gx},${cz + gz}`);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) checkIdx(list[j]);
        }
      }
    }
    // Last-resort full scan with Y filter
    if (bestD2 === Infinity) {
      for (let i = 0; i < n; i++) checkIdx(i);
    }
    if (bestD2 === Infinity) {
      for (let i = 0; i < n; i++) {
        const smp = arr[i];
        const dx = x - smp.x, dz = z - smp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
    }
  } else {
    const s0 = arr[0].s;
    const hintIdx = clamp(Math.round((hintS - s0) / track.ds), 0, n - 1);
    const win = 28;
    const lo = Math.max(0, hintIdx - win);
    const hi = Math.min(n - 1, hintIdx + win);
    for (let i = lo; i <= hi; i++) checkIdx(i);
    if (bestD2 > 2500) {
      for (let i = 0; i < n; i++) {
        const smp = arr[i];
        const dx = x - smp.x, dz = z - smp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
    }
  }

  const base = arr[bestIdx];
  const relX = x - base.x;
  const relZ = z - base.z;
  const along = relX * base.tx + relZ * base.tz;
  const refinedS1 = track.isClosed
    ? mod(base.s + along, track.totalLen)
    : clamp(base.s + along, arr[0].s, arr[n - 1].s);

  // 1-step Gauss-Newton tangent refinement for sub-millimeter perpendicular accuracy on tight curves
  const smp1 = sampleTrackPoint(track, refinedS1);
  const along2 = (x - smp1.x) * smp1.tx + (z - smp1.z) * smp1.tz;
  const refinedS = track.isClosed
    ? mod(refinedS1 + along2, track.totalLen)
    : clamp(refinedS1 + along2, arr[0].s, arr[n - 1].s);

  const smp = sampleTrackPoint(track, refinedS);
  const dx = x - smp.x;
  const dz = z - smp.z;
  const latOffset = dx * smp.rx + dz * smp.rz;

  // Surface type & outer boundary walls
  const hw = smp.halfWidth;
  const absLat = Math.abs(latOffset);
  let surfaceType = 'asphalt';
  if (absLat > hw) {
    const hasCurb = latOffset < 0 ? smp.curbL : smp.curbR;
    if (hasCurb && absLat <= hw + 1.70) {
      surfaceType = 'curb';
    } else if (track.type === 'highway') {
      surfaceType = 'curb';
    } else {
      const gz = smp.gravelZone || 0;
      const inGravelSide = (gz === 3) || (gz === 1 && latOffset < 0) || (gz === 2 && latOffset > 0);
      if (inGravelSide && absLat > hw + 3.2) {
        surfaceType = 'gravel';
      } else {
        surfaceType = 'grass';
      }
    }
  }

  const wallOffsets = getTrackWallOffsets(track, smp);
  const maxLeft = wallOffsets.physLeft;
  const maxRight = wallOffsets.physRight;

  let wallHit = false;
  let wallPenetration = 0;
  let wallNx = 0;
  let wallNz = 0;
  if (latOffset < -maxLeft) {
    wallHit = true;
    wallPenetration = -maxLeft - latOffset;
    wallNx = smp.rx;
    wallNz = smp.rz;
  } else if (latOffset > maxRight) {
    wallHit = true;
    wallPenetration = latOffset - maxRight;
    wallNx = -smp.rx;
    wallNz = -smp.rz;
  }

  const bankY = latOffset * Math.tan(smp.bankRad || 0) * 0.45;
  const y = smp.y + (track.type === 'circuit' && absLat <= hw + 2.0 ? bankY : 0);

  const res = out || {};
  res.s = refinedS;
  res.latOffset = latOffset;
  res.y = y;
  res.slope = smp.slope;
  res.bankRad = smp.bankRad || 0;
  res.tx = smp.tx;
  res.ty = smp.ty;
  res.tz = smp.tz;
  res.rx = smp.rx;
  res.rz = smp.rz;
  res.curvature = smp.curvature;
  res.halfWidth = hw;
  res.surfaceType = surfaceType;
  res.isBridge = !!smp.isBridge;
  res.wallHit = wallHit;
  res.wallPenetration = wallPenetration;
  res.wallNx = wallNx;
  res.wallNz = wallNz;
  res.wallVisualLeft = wallOffsets.visualLeft;
  res.wallVisualRight = wallOffsets.visualRight;
  res.wallPhysLeft = wallOffsets.physLeft;
  res.wallPhysRight = wallOffsets.physRight;
  res.runoffL = smp.runoffL;
  res.runoffR = smp.runoffR;
  res.curbL = smp.curbL;
  res.curbR = smp.curbR;
  return res;
}

export function getHighwayAheadSamples(track, fromS, lookAheadM = 280, stepM = 12, out = []) {
  out.length = 0;
  if (!track || track.type !== 'highway') return out;
  for (let d = -48; d <= lookAheadM; d += stepM) {
    out.push(sampleTrackPoint(track, fromS + d));
  }
  return out;
}

export function getCircuitMinimapPoints(track) {
  return track && track.minimapPts ? track.minimapPts : [];
}
