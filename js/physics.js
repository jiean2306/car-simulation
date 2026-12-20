// ============================================================================
// HARDCORE PURE SIM 4-WHEEL VEHICLE PHYSICS + NEUTRAL (N) & LAUNCH CONTROL
// Zero DOM / Zero Three.js dependencies (unit-testable in Node).
// Coordinate system matches Three.js: -Z forward, +Y up, +X right.
//   fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw)
//   rightX = Math.cos(yaw), rightZ = -Math.sin(yaw)
//   Right steer (+steerIn) -> clockwise yaw -> negative yawRate.
// ============================================================================

import { sampleTrackPoint, projectOntoTrack, getTrackWallOffsets, wrapCircuitDelta } from './tracks.js';

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const FIXED_DT = 1 / 120;
const WHEEL_RADIUS = 0.335;
const FINAL_DRIVE = 3.42;

export const DRIVING_PRESETS = {
  beginner: { label: 'Beginner', abs: true,  tc: true,  tcStrength: 1.0,  esc: true,  escStrength: 1.0,  csa: true,  csaStrength: 0.85, steerSmooth: 0.70 },
  sport:    { label: 'Sport',    abs: true,  tc: true,  tcStrength: 0.55, esc: true,  escStrength: 0.45, csa: true,  csaStrength: 0.38, steerSmooth: 0.88 },
  pro:      { label: 'Pro',      abs: true,  tc: false, tcStrength: 0,    esc: false, escStrength: 0,    csa: false, csaStrength: 0,    steerSmooth: 1.0  },
  hardcore: { label: 'Hardcore', abs: false, tc: false, tcStrength: 0,    esc: false, escStrength: 0,    csa: false, csaStrength: 0,    steerSmooth: 1.0  }
};

const AERO_AREA_MAP = {
  exotic:  2.05,
  coupe:   2.22,
  saloon:  2.28,
  sedan:   2.38,
  hatch:   2.35,
  wagon:   2.45,
  muscle:  2.42,
  suv:     3.02,
  pickup:  3.35,
  van:     3.65,
  minivan: 3.15,
  kei:     2.00
};
const AERO_CD_ADJ_MAP = {
  exotic:  1.25,
  coupe:   1.22,
  saloon:  1.18,
  sedan:   1.18,
  hatch:   1.18,
  wagon:   1.18,
  muscle:  1.16,
  suv:     1.16,
  pickup:  1.28,
  van:     1.32,
  minivan: 1.18,
  kei:     1.24
};

export function getCarAeroParams(carDef, spoiler = 'none') {
  const chassis = (carDef && carDef.chassis) || 'coupe';
  const area = AERO_AREA_MAP[chassis] || 2.30;
  const cdAdj = AERO_CD_ADJ_MAP[chassis] || 1.18;
  const baseDrag = (carDef && carDef.drag) || 0.29;
  const dragCoeff = baseDrag * cdAdj * (spoiler === 'timeattack' ? 1.06 : 1.0);
  return { area, dragCoeff };
}

export function getCarFinalDrive(carDef) {
  const hp = (carDef && carDef.hp) || 300;
  const torque = (carDef && carDef.torqueNm) || 350;
  const mass = (carDef && carDef.mass) || 1500;
  const twRatio = torque / Math.max(800, mass); // Nm/kg
  if (twRatio < 0.19) return 4.35;      // e.g. Camry, RAV4, AE86, GR86, Q3
  if (twRatio < 0.27) return 3.92;      // e.g. GR Corolla, Mustang S197, LC250
  if (hp >= 750) return 3.32;
  return FINAL_DRIVE;
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

// Tire compound characteristics (Street, Sport, Slick, Track, Drift)
// muSlide < muPeak creates real lockup loss-of-steering and snap-oversteer!
const TIRE_COMPOUNDS = [
  { name: 'Street', muScale: 0.88, slideRatio: 0.77, B: 8.5,  C: 1.55, peakAlpha: 0.16, peakKappa: 0.14 },
  { name: 'Sport',  muScale: 1.02, slideRatio: 0.78, B: 10.0, C: 1.62, peakAlpha: 0.14, peakKappa: 0.13 },
  { name: 'Slick',  muScale: 1.15, slideRatio: 0.74, B: 12.2, C: 1.72, peakAlpha: 0.12, peakKappa: 0.11 },
  { name: 'Track',  muScale: 1.22, slideRatio: 0.73, B: 12.8, C: 1.75, peakAlpha: 0.115, peakKappa: 0.105 },
  { name: 'Drift',  muScale: 0.76, slideRatio: 0.88, B: 7.0,  C: 1.38, peakAlpha: 0.22, peakKappa: 0.18 }
];

const SURFACE_PROPS = {
  asphalt: { grip: 1.00, rollDrag: 1.0, rumble: 0.0 },
  curb:    { grip: 0.90, rollDrag: 1.35, rumble: 0.32 },
  grass:   { grip: 0.48, rollDrag: 4.8, rumble: 0.45 },
  gravel:  { grip: 0.36, rollDrag: 9.5, rumble: 0.72 }
};

/**
 * Pure Pacejka Magic Formula normalized shape: returns [-1..1+] with realistic
 * drop-off from peak friction to kinetic sliding friction beyond optimal slip.
 */
function pacejkaFactor(slip, B, C, slideRatio) {
  const sAbs = Math.abs(slip);
  if (sAbs < 1e-6) return 0;
  // Progressive E=0.72 yields a smoother, more catchable breakaway into drift than sharp snap-oversteer
  const E = 0.72;
  const bs = B * sAbs;
  const val = Math.sin(C * Math.atan(bs - E * (bs - Math.atan(bs))));
  // Keep realistic traction past peak (drops from 1.0 peak down toward slideRatio)
  const peakFactor = clamp(Math.max(val, slideRatio * Math.min(1, sAbs * 4)), 0, 1.02);
  const highBlend = clamp((sAbs - 0.30) / 0.90, 0, 1);
  return Math.sign(slip) * (peakFactor * (1 - highBlend * 0.45) + slideRatio * (highBlend * 0.45));
}

/**
 * Computes per-car chassis dynamics (weight distribution, CoG height, downforce, inertia, launch RPM).
 */
export function getCarChassisDynamics(carDef, playerConfig = {}) {
  const id = (carDef && carDef.id) || '';
  const chassis = (carDef && carDef.chassis) || 'coupe';
  const drivetrain = (playerConfig.drivetrainMod && playerConfig.drivetrainMod !== 'stock')
    ? playerConfig.drivetrainMod
    : ((carDef && carDef.drivetrain) || 'RWD');

  let layout = 'FR';
  let frontWeightFrac = 0.52;
  let cgHeight = 0.48;

  const isRR = id === 'por_gt3rs' || id === 'por_turbos' || id === 'por_carrera4s' || id === 'por_930';
  const isMR = id.startsWith('fer_') || id.startsWith('lam_') || id.startsWith('mcl_') ||
               id === 'chv_zr1' || id === 'por_gt4' || id === 'por_918' || id === 'por_917k' || id === 'por_missionr';

  if (isRR) {
    layout = 'RR';
    frontWeightFrac = 0.39;
    cgHeight = 0.43;
  } else if (isMR) {
    layout = 'MR';
    frontWeightFrac = 0.43;
    cgHeight = 0.39;
  } else if (drivetrain === 'FWD') {
    layout = 'FF';
    frontWeightFrac = 0.61;
    cgHeight = 0.52;
  } else if (chassis === 'suv' || chassis === 'pickup') {
    layout = drivetrain === 'AWD' ? (chassis === 'pickup' ? 'AWD-TRUCK' : 'AWD-SUV') : (chassis === 'pickup' ? 'FR-TRUCK' : 'FR-SUV');
    frontWeightFrac = chassis === 'pickup' ? 0.56 : 0.53;
    cgHeight = chassis === 'pickup' ? 0.74 : 0.72;
  } else if (chassis === 'van' || chassis === 'minivan') {
    layout = drivetrain === 'AWD' ? 'AWD-VAN' : (drivetrain === 'FWD' ? 'FF-VAN' : 'FR-VAN');
    frontWeightFrac = chassis === 'minivan' ? 0.56 : 0.54;
    cgHeight = chassis === 'van' ? 0.78 : 0.66;
  } else if (chassis === 'kei') {
    layout = drivetrain === 'AWD' ? 'AWD-KEI' : (drivetrain === 'FWD' ? 'FF-KEI' : 'FR-KEI');
    frontWeightFrac = 0.58;
    cgHeight = 0.58;
  } else if (drivetrain === 'AWD') {
    layout = 'AWD';
    frontWeightFrac = 0.51;
    cgHeight = 0.46;
  }

  const length = (carDef && carDef.length) || 4.55;
  const width = (carDef && carDef.width) || 1.92;
  const wheelbase = clamp(length * 0.59, 2.25, 3.45);
  const trackWidth = clamp(width * 0.84, 1.38, 1.85);

  const baseClMap = {
    exotic:  0.55,
    coupe:   0.28,
    sedan:   0.16,
    muscle:  0.14,
    hatch:   0.18,
    saloon:  0.22,
    wagon:   0.12,
    suv:     0.04,
    pickup:  0.02,
    van:     0.01,
    minivan: 0.03,
    kei:     0.03
  };
  const wingBonusMap = {
    none:       0.0,
    lip:        0.12,
    gt:         0.42,
    timeattack: 0.75
  };
  const spoiler = playerConfig.spoiler || (carDef && carDef.defaultSpoiler) || 'none';
  const downforceCl = (baseClMap[chassis] || 0.18) + (wingBonusMap[spoiler] || 0);
  const frontAeroFrac = spoiler === 'timeattack' ? 0.34 : (spoiler === 'gt' ? 0.38 : 0.44);

  const susp = playerConfig.suspension ?? 1;
  cgHeight = Math.max(0.32, cgHeight - susp * 0.018);

  const redline = (carDef && carDef.redline) || 7500;
  const aspiration = (carDef && carDef.aspiration) || 'NA';
  const isEV = /Dual-Motor|HyperEV|HyperV8s|Electric/i.test((carDef && carDef.engineCode) || '') &&
               (!playerConfig.aspirationMod || playerConfig.aspirationMod === 'stock');

  const defaultLaunchRpm = isEV
    ? 2200
    : Math.round(clamp(
        aspiration === 'NA' ? redline * 0.56 : (aspiration === 'SUPERCHARGED' ? redline * 0.48 : redline * 0.58),
        2800,
        Math.min(6800, redline - 900)
      ));

  const yawInertiaFactor = layout === 'MR' ? 0.24 : (layout === 'RR' ? 0.29 : 0.27);
  const mass = (carDef && carDef.mass) || 1500;
  const yawInertia = Math.max(1200, mass * (length * length + width * width) * yawInertiaFactor * 0.5);

  // Torque split (front fraction) for AWD / RWD / FWD
  let awdFrontSplit = 0.0;
  if (drivetrain === 'FWD') awdFrontSplit = 1.0;
  else if (drivetrain === 'AWD') awdFrontSplit = isMR || isRR ? 0.30 : (chassis === 'suv' ? 0.45 : 0.36);

  return {
    layout,
    drivetrain,
    frontWeightFrac,
    rearWeightFrac: 1 - frontWeightFrac,
    cgHeight,
    wheelbase,
    trackWidth,
    downforceCl,
    frontAeroFrac,
    spoiler,
    yawInertia,
    awdFrontSplit,
    defaultLaunchRpm,
    tireCompoundIdx: clamp(playerConfig.tires ?? 1, 0, TIRE_COMPOUNDS.length - 1),
    camberDeg: playerConfig.camberDeg ?? 0,
    launchRpmOffset: playerConfig.launchRpmOffset ?? 0,
    rollStiffFactor: [1.22, 0.96, 0.72, 0.60][susp] || 0.96
  };
}

function makeWheelState(isFront, isLeft, lx, lz) {
  return {
    isFront,
    isLeft,
    lx, // lateral offset (+right, -left)
    lz, // longitudinal offset (-front, +rear)
    omega: 0,
    load: 3500,
    kappa: 0,
    alpha: 0,
    gripUsage: 0,
    locked: false,
    spinning: false,
    surface: 'asphalt',
    fx: 0,
    fy: 0,
    worldX: 0,
    worldY: 0,
    worldZ: 0
  };
}

export function createPhysicsState(specs, track, spawnS = 0, latOffset = 0) {
  const dyn = specs.chassisDyn || getCarChassisDynamics(specs.base, {});
  const halfWb = dyn.wheelbase * 0.5;
  const halfTw = dyn.trackWidth * 0.5;

  const smp = sampleTrackPoint(track, spawnS);
  const x = smp.x + smp.rx * latOffset;
  const z = smp.z + smp.rz * latOffset;
  const yaw = Math.atan2(-smp.tx, -smp.tz);

  const phys = {
    x,
    y: smp.y,
    z,
    vx: 0, // world m/s
    vz: 0, // world m/s
    yaw,
    yawRate: 0,
    vLong: 0,
    vLat: 0,
    vs: 0, // signed forward speed for compatibility
    speed: 0,
    s: smp.s,
    latOffset,
    surfaceType: 'asphalt',
    slope: smp.slope,
    bankRad: smp.bankRad || 0,
    isBridge: !!smp.isBridge,
    steerAngle: 0,
    pitch: smp.slope,
    roll: 0,
    longAccel: 0,
    latAccel: 0,

    // Gearbox: -1 = R, 0 = N (Neutral), 1..numGears = Forward
    gear: 1,
    neutralLockedAT: false,
    rpm: specs.idleRpm,
    clutch: 1.0,
    clutchRampRate: 8.0,
    launchFlywheelBoost: 0.0,
    shiftCutTimer: 0.0,
    prevThrottle: 0,

    // Forced induction & live output
    boostBar: 0.0,
    liveHp: 60,
    liveTorqueNm: 260,
    slipRatio: 0.0,

    // 2-Step Anti-Lag Launch Control
    lcState: 'off', // 'off' | 'armed' | 'launched'
    lcTargetRpm: dyn.defaultLaunchRpm,
    lcLaunchedTimer: 0.0,
    lcPopCooldown: 0.0,
    lcFlameTimer: 0.0,

    // Nitrous & Camera shake
    nos: specs.nosCap,
    nosActive: false,
    shake: 0,

    // Independent wheel spins for visual realism (locked fronts stop while rears spin!)
    wheelSpin: 0,
    frontWheelSpin: 0,
    rearWheelSpin: 0,

    // 4-wheel array: [FL, FR, RL, RR]
    wheels: [
      makeWheelState(true,  true,  -halfTw, -halfWb),
      makeWheelState(true,  false,  halfTw, -halfWb),
      makeWheelState(false, true,  -halfTw,  halfWb),
      makeWheelState(false, false,  halfTw,  halfWb)
    ],

    // Active assist indicators
    absActive: false,
    tcActive: false,
    escActive: false,
    csaActive: false,

    // Fixed-timestep accumulator
    accum: 0,

    // Launch Telemetry Timer (0–100 / 0–200 / 400m)
    launchTimer: {
      state: 'ready', // 'ready' | 'running' | 'done'
      time: 0,
      dist: 0,
      t0to100: null,
      t0to200: null,
      t400m: null,
      trap400mKmh: null
    },

    // Optional measured 3D structural bounds from vehicles.js (falls back to nominal catalog bounds)
    collisionBox: null,

    // Reusable projection scratch
    _proj: {},

    // Per-frame events for audio / rumble / effects
    events: {
      bovBoost: 0,
      shiftPop: false,
      launchPop: false,
      wallHitIntensity: 0,
      tireScreech: 0,
      surfaceGravel: 0,
      curbRumble: 0
    }
  };

  updateWheelWorldPositions(phys);
  return phys;
}

export function resetPhysicsOnTrack(phys, specs, track, s, latOffset = 0) {
  const dyn = specs.chassisDyn || getCarChassisDynamics(specs.base, {});
  const smp = sampleTrackPoint(track, s);
  phys.x = smp.x + smp.rx * latOffset;
  phys.z = smp.z + smp.rz * latOffset;
  phys.y = smp.y;
  phys.yaw = Math.atan2(-smp.tx, -smp.tz);
  phys.vx = 0;
  phys.vz = 0;
  phys.yawRate = 0;
  phys.vLong = 0;
  phys.vLat = 0;
  phys.vs = 0;
  phys.speed = 0;
  phys.s = smp.s;
  phys.latOffset = latOffset;
  phys.surfaceType = 'asphalt';
  phys.slope = smp.slope;
  phys.bankRad = smp.bankRad || 0;
  phys.isBridge = !!smp.isBridge;
  phys.steerAngle = 0;
  phys.pitch = smp.slope;
  phys.roll = 0;
  phys.longAccel = 0;
  phys.latAccel = 0;
  phys.gear = 1;
  phys.neutralLockedAT = false;
  phys.rpm = specs.idleRpm;
  phys.clutch = 1.0;
  phys.launchFlywheelBoost = 0;
  phys.boostBar = 0;
  phys.shiftCutTimer = 0;
  phys.lcState = 'off';
  phys.lcTargetRpm = getTargetLaunchRpm(specs);
  phys.lcLaunchedTimer = 0;
  phys.lcFlameTimer = 0;
  phys.slipRatio = 0;
  phys.nos = specs.nosCap;
  phys.nosActive = false;
  phys.shake = 0;
  phys.accum = 0;
  phys.absActive = false;
  phys.tcActive = false;
  phys.escActive = false;
  phys.csaActive = false;
  phys.launchTimer.state = 'ready';
  phys.launchTimer.time = 0;
  phys.launchTimer.dist = 0;
  phys.launchTimer.t0to100 = null;
  phys.launchTimer.t0to200 = null;
  phys.launchTimer.t400m = null;
  phys.launchTimer.trap400mKmh = null;
  const halfWb = dyn.wheelbase * 0.5;
  const halfTw = dyn.trackWidth * 0.5;
  phys.wheels[0].lx = -halfTw; phys.wheels[0].lz = -halfWb;
  phys.wheels[1].lx =  halfTw; phys.wheels[1].lz = -halfWb;
  phys.wheels[2].lx = -halfTw; phys.wheels[2].lz =  halfWb;
  phys.wheels[3].lx =  halfTw; phys.wheels[3].lz =  halfWb;
  for (let i = 0; i < 4; i++) {
    const w = phys.wheels[i];
    w.omega = 0; w.kappa = 0; w.alpha = 0; w.gripUsage = 0;
    w.locked = false; w.spinning = false; w.fx = 0; w.fy = 0;
    w.surface = 'asphalt';
  }
  updateWheelWorldPositions(phys);
}

export function getTargetLaunchRpm(specs) {
  const dyn = specs.chassisDyn || { defaultLaunchRpm: Math.round(specs.redline * 0.55), launchRpmOffset: 0 };
  const raw = dyn.defaultLaunchRpm + (dyn.launchRpmOffset || 0);
  return Math.round(clamp(raw, specs.idleRpm + 800, Math.max(specs.idleRpm + 1000, specs.redline - 400)));
}

/**
 * Shifts gearbox through R (-1) <-> N (0) <-> 1..numGears.
 * Handles manual N->1 clutch-dump launch energy and rev-matched downshifts.
 */
export function shiftGear(phys, delta, specs, options = {}) {
  if (!delta) return false;
  const prevGear = phys.gear;
  let nextGear = clamp(prevGear + delta, -1, specs.numGears);

  // Prevent slamming into Reverse at forward speed > 3 m/s
  if (nextGear === -1 && phys.vLong > 3.0) {
    nextGear = 0;
  }
  if (nextGear === prevGear) return false;

  // Trigger BOV flutter on upshift under boost
  if (delta > 0 && nextGear >= 2 && specs.aspiration.includes('TURBO') && phys.boostBar > 0.25) {
    phys.events.bovBoost = Math.max(phys.events.bovBoost, phys.boostBar);
    phys.boostBar *= 0.48;
  }

  // Manual N -> 1 clutch dump (or 2-Step launch release)
  if (prevGear === 0 && nextGear === 1) {
    phys.neutralLockedAT = false;
    const revExcess = Math.max(0, phys.rpm - specs.idleRpm) / Math.max(1000, specs.redline - specs.idleRpm);
    if (phys.speed < 4.0 && revExcess > 0.16) {
      phys.clutch = 0.15;
      phys.clutchRampRate = phys.lcState === 'armed' ? 12.0 : 9.5;
      phys.launchFlywheelBoost = revExcess * (phys.lcState === 'armed' ? 1.45 : 1.15);
      if (phys.lcState === 'armed') {
        phys.lcState = 'launched';
        phys.lcLaunchedTimer = 0.40;
        phys.lcFlameTimer = 0.22;
      }
      phys.events.shiftPop = true;
    } else {
      phys.clutch = 0.5;
      phys.clutchRampRate = 10.0;
    }
    phys.gear = 1;
    phys.shiftCutTimer = 0.035;
    return true;
  }

  phys.gear = nextGear;
  if (nextGear === 0) {
    phys.neutralLockedAT = !!options.manual;
    phys.clutch = 0.0;
    return true;
  }

  phys.neutralLockedAT = false;
  phys.events.shiftPop = true;

  // Rev-match blip on manual downshift
  if (delta < 0 && nextGear >= 1) {
    const gIdx = clamp(nextGear - 1, 0, specs.numGears - 1);
    const ratio = specs.gearRatios[gIdx];
    const topRatio = specs.gearRatios[specs.numGears - 1];
    const gMaxMs = Math.max(11, specs.maxSpeedMs * (topRatio / ratio));
    const newWheelRpm = (Math.abs(phys.vLong) / gMaxMs) * specs.redline;
    phys.rpm = Math.min(specs.redline * 0.96, Math.max(phys.rpm + 420, newWheelRpm));
  }

  phys.shiftCutTimer = (prevGear >= 1 && nextGear >= 1) ? 0.075 : 0.04;
  return true;
}

export function setNeutralGear(phys) {
  if (phys.gear === 0 && phys.neutralLockedAT) return false;
  phys.gear = 0;
  phys.neutralLockedAT = true;
  phys.clutch = 0.0;
  phys.shiftCutTimer = 0;
  return true;
}

function updateWheelWorldPositions(phys) {
  const sinY = Math.sin(phys.yaw);
  const cosY = Math.cos(phys.yaw);
  for (let i = 0; i < 4; i++) {
    const w = phys.wheels[i];
    // Local +right = (cosY, -sinY), Local +rear = (sinY, cosY)
    w.worldX = phys.x + w.lx * cosY + w.lz * sinY;
    w.worldZ = phys.z - w.lx * sinY + w.lz * cosY;
    w.worldY = phys.y;
  }
}

function sampleTorqueInternal(rpm, redline, peakTorqueNm, aspiration, maxBoostBar, boostFraction, isEV, isHybrid = false) {
  const normRpm = clamp((rpm - 800) / Math.max(1200, redline - 800), 0, 1.08);
  let torqueFactor = 0.55;
  if (isEV) {
    torqueFactor = normRpm <= 0.55 ? 0.99 : Math.max(0.45, 0.99 * (0.55 / normRpm));
  } else if (aspiration === 'NA') {
    if (redline >= 7800) {
      const c = Math.min(1, normRpm);
      const base = 0.56 + 0.36 * Math.pow(c, 0.72);
      const highCam = c > 0.50 ? 0.12 * Math.sin(((c - 0.50) / 0.50) * Math.PI * 0.90) : 0;
      torqueFactor = base + highCam;
    } else {
      const baseFloor = isHybrid ? 0.80 : 0.64;
      torqueFactor = baseFloor + (1.0 - baseFloor) * Math.sin(Math.pow(Math.min(1, normRpm), 0.68) * Math.PI * 0.88);
    }
  } else if (aspiration === 'SUPERCHARGED') {
    const c = Math.min(1, normRpm);
    const naBase = 0.56 + 0.22 * Math.sin(c * Math.PI * 0.85);
    const scBoost = 0.30 * boostFraction * (0.58 + 0.42 * Math.min(1, c * 1.35));
    const beltDrag = c > 0.85 ? (c - 0.85) * 0.40 : 0;
    torqueFactor = naBase + scBoost - beltDrag;
  } else {
    const c = Math.min(1, normRpm);
    const hybridFill = isHybrid ? 0.16 * (1 - Math.min(1, c * 2.0)) : 0;
    const offBoost = 0.48 + 0.22 * Math.sin(c * Math.PI * 0.85) + hybridFill;
    const topTaper = c > 0.86 ? 1.0 - (c - 0.86) * 0.75 : 1.0;
    torqueFactor = offBoost + 0.46 * boostFraction * topTaper;
  }
  if (rpm > redline) torqueFactor *= Math.max(0.08, 1.0 - ((rpm - redline) / 250));
  return peakTorqueNm * clamp(torqueFactor, 0.32, 1.05);
}

/**
 * Returns conservative outer collision half-extents for a car:
 * merges catalog nominal bounds with measured 3D structural GLB bounds (+0.04m safety margin).
 */
export function getCarCollisionBox(specs, phys = null) {
  const carDef = (specs && specs.base) || {};
  const nomHalfW = Math.max((carDef.width || 1.94) * 0.54, 0.84);
  const nomHalfL = (carDef.length || 4.55) * 0.5 + 0.08;
  const measured = phys && phys.collisionBox;
  if (!measured) {
    return { halfW: nomHalfW, halfLFront: nomHalfL, halfLRear: nomHalfL };
  }
  return {
    halfW: Math.max(nomHalfW, (measured.halfW || 0) + 0.04),
    halfLFront: Math.max(nomHalfL, (measured.halfLFront || 0) + 0.04),
    halfLRear: Math.max(nomHalfL, (measured.halfLRear || 0) + 0.04)
  };
}

/**
 * Returns the 6 OBB perimeter test points (4 corners + 2 side midpoints) in local & world XZ.
 * Local +X = right, local -Z = front, local +Z = rear.
 */
export function getCarPerimeterPoints(x, z, yaw, box) {
  const hw = box.halfW;
  const hlf = box.halfLFront;
  const hlr = box.halfLRear;
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const locals = [
    [-hw, -hlf],
    [ hw, -hlf],
    [-hw,  hlr],
    [ hw,  hlr],
    [-hw,    0],
    [ hw,    0]
  ];
  const pts = new Array(6);
  for (let i = 0; i < 6; i++) {
    const lx = locals[i][0];
    const lz = locals[i][1];
    pts[i] = {
      lx,
      lz,
      wx: x + lx * cosY + lz * sinY,
      wz: z - lx * sinY + lz * cosY
    };
  }
  return pts;
}

function updatePerWheelSurfacesFromProj(phys, proj, track) {
  const sinY2 = Math.sin(phys.yaw);
  const cosY2 = Math.cos(phys.yaw);
  const sLen = track.samples.length;
  const gzSampleIdx = (track.isClosed && sLen > 0)
    ? (((Math.floor(proj.s / (track.ds || 4)) % sLen) + sLen) % sLen)
    : -1;
  const gz = gzSampleIdx >= 0 ? (track.samples[gzSampleIdx]?.gravelZone || 0) : 0;
  for (let i = 0; i < 4; i++) {
    const w = phys.wheels[i];
    w.worldX = phys.x + w.lx * cosY2 + w.lz * sinY2;
    w.worldZ = phys.z - w.lx * sinY2 + w.lz * cosY2;
    w.worldY = phys.y;

    const wLat = proj.latOffset + ((w.worldX - phys.x) * proj.rx + (w.worldZ - phys.z) * proj.rz);
    const absWL = Math.abs(wLat);
    if (absWL <= proj.halfWidth) {
      w.surface = 'asphalt';
    } else if (track.type === 'highway') {
      w.surface = 'curb';
    } else if ((wLat < 0 ? proj.curbL : proj.curbR) && absWL <= proj.halfWidth + 1.70) {
      w.surface = 'curb';
    } else {
      const inGravel = (gz === 3) || (gz === 1 && wLat < 0) || (gz === 2 && wLat > 0);
      w.surface = (inGravel && absWL > proj.halfWidth + 3.2) ? 'gravel' : 'grass';
    }
  }
}

/**
 * 6-point OBB curved-track wall collision resolver with anti-sticking rigid-body impulse,
 * strictly dissipative Coulomb wall friction, residual inward velocity clamp, and
 * powered low-speed nose/tail un-wedge assist.
 */
export function resolveTrackWallCollision(phys, specs, track, options = {}) {
  const applyImpulse = options.applyImpulse !== false;
  const throttle = clamp(options.throttle || 0, 0, 1);
  const steerIn = clamp(options.steerIn || 0, -1, 1);
  const dt = typeof options.dt === 'number' && options.dt > 0 ? options.dt : FIXED_DT;
  const dyn = (specs && specs.chassisDyn) || getCarChassisDynamics(specs && specs.base, {});
  const mass = (specs && specs.base && specs.base.mass) || 1500;
  const box = getCarCollisionBox(specs, phys);
  const sArr = track.samples;
  const sCount = sArr.length;
  const maxS = sCount > 0 ? sArr[sCount - 1].s : 0;
  const minS = sCount > 0 ? sArr[0].s : 0;

  let anyHit = false;
  let maxImpact = 0;
  let baseProj = projectOntoTrack(track, phys.x, phys.z, phys.s, phys.y, phys._proj);

  for (let iter = 0; iter < 3; iter++) {
    const pts = getCarPerimeterPoints(phys.x, phys.z, phys.yaw, box);
    const baseSmp = sampleTrackPoint(track, baseProj.s);

    let leftPenMax = 0, leftNx = 0, leftNz = 0, leftWSum = 0, leftRxSum = 0, leftRzSum = 0;
    let leftDeepRx = 0, leftDeepRz = 0;
    let rightPenMax = 0, rightNx = 0, rightNz = 0, rightWSum = 0, rightRxSum = 0, rightRzSum = 0;
    let rightDeepRx = 0, rightDeepRz = 0;

    for (let k = 0; k < 6; k++) {
      const p = pts[k];
      const relX = p.wx - baseSmp.x;
      const relZ = p.wz - baseSmp.z;
      const along = relX * baseSmp.tx + relZ * baseSmp.tz;
      let sk = track.isClosed
        ? (((baseSmp.s + along) % track.totalLen) + track.totalLen) % track.totalLen
        : clamp(baseSmp.s + along, minS, maxS);
      let smpk = sampleTrackPoint(track, sk);
      // 1-step tangent refinement per corner for curved-wall accuracy
      const along2 = (p.wx - smpk.x) * smpk.tx + (p.wz - smpk.z) * smpk.tz;
      sk = track.isClosed
        ? (((sk + along2) % track.totalLen) + track.totalLen) % track.totalLen
        : clamp(sk + along2, minS, maxS);
      smpk = sampleTrackPoint(track, sk);

      const latK = (p.wx - smpk.x) * smpk.rx + (p.wz - smpk.z) * smpk.rz;
      const offsets = getTrackWallOffsets(track, smpk);
      const rxP = p.wx - phys.x;
      const rzP = p.wz - phys.z;

      if (latK < -offsets.physLeft) {
        const pen = -offsets.physLeft - latK;
        leftWSum += pen;
        leftRxSum += rxP * pen;
        leftRzSum += rzP * pen;
        if (pen > leftPenMax) {
          leftPenMax = pen;
          leftNx = smpk.rx;
          leftNz = smpk.rz;
          leftDeepRx = rxP;
          leftDeepRz = rzP;
        }
      } else if (latK > offsets.physRight) {
        const pen = latK - offsets.physRight;
        rightWSum += pen;
        rightRxSum += rxP * pen;
        rightRzSum += rzP * pen;
        if (pen > rightPenMax) {
          rightPenMax = pen;
          rightNx = -smpk.rx;
          rightNz = -smpk.rz;
          rightDeepRx = rxP;
          rightDeepRz = rzP;
        }
      }
    }

    if (leftPenMax <= 0 && rightPenMax <= 0) break;
    anyHit = true;

    const useRight = rightPenMax >= leftPenMax;
    const maxPen = useRight ? rightPenMax : leftPenMax;
    const nx = useRight ? rightNx : leftNx;
    const nz = useRight ? rightNz : leftNz;
    const wSum = useRight ? rightWSum : leftWSum;
    const rxc = wSum > 1e-6 ? (useRight ? rightRxSum : leftRxSum) / wSum : (useRight ? rightDeepRx : leftDeepRx);
    const rzc = wSum > 1e-6 ? (useRight ? rightRzSum : leftRzSum) / wSum : (useRight ? rightDeepRz : leftDeepRz);
    const deepRx = useRight ? rightDeepRx : leftDeepRx;
    const deepRz = useRight ? rightDeepRz : leftDeepRz;

    // Positional correction with tight 4mm margin (eliminates old +0.05m jitter)
    phys.x += nx * (maxPen + 0.004);
    phys.z += nz * (maxPen + 0.004);

    if (applyImpulse && iter === 0) {
      const vcx = phys.vx + phys.yawRate * rzc;
      const vcz = phys.vz - phys.yawRate * rxc;
      const vn = vcx * nx + vcz * nz;
      if (vn < 0) {
        const rCrossN = rzc * nx - rxc * nz;
        const invEffMass = (1 / mass) + (rCrossN * rCrossN) / dyn.yawInertia;
        const e = clamp((Math.abs(vn) - 1.5) / 6.0, 0, 1) * 0.22;
        const jN = -(1 + e) * vn / invEffMass;

        phys.vx += (jN / mass) * nx;
        phys.vz += (jN / mass) * nz;
        phys.yawRate = clamp(phys.yawRate + (jN * rCrossN) / dyn.yawInertia, -3.8, 3.8);

        // Strictly dissipative Coulomb tangential friction (muWall = 0.20)
        const tx = -nz;
        const tz = nx;
        const vt = vcx * tx + vcz * tz;
        const rCrossT = rzc * tx - rxc * tz;
        const invEffMassT = (1 / mass) + (rCrossT * rCrossT) / dyn.yawInertia;
        const jtMax = 0.20 * jN;
        const jt = clamp(-vt / invEffMassT, -jtMax, jtMax);
        phys.vx += (jt / mass) * tx;
        phys.vz += (jt / mass) * tz;
        phys.yawRate = clamp(phys.yawRate + (jt * rCrossT) / dyn.yawInertia, -3.8, 3.8);

        const impact = clamp(-vn / 14, 0.15, 1.0);
        maxImpact = Math.max(maxImpact, impact);
        phys.shake = Math.max(phys.shake, impact * 0.48);
        if (phys.events) phys.events.wallHitIntensity = Math.max(phys.events.wallHitIntensity, impact);
      }

      // Residual inward normal velocity clamp so car glides parallel instead of grinding inward
      const postVnCenter = phys.vx * nx + phys.vz * nz;
      if (postVnCenter < 0) {
        phys.vx -= postVnCenter * nx;
        phys.vz -= postVnCenter * nz;
      }

      // Low-speed powered nose/tail un-wedge eligibility (strictly ZERO when throttle <= 0.1!)
      const spdNow = Math.hypot(phys.vx, phys.vz);
      const fX = -Math.sin(phys.yaw);
      const fZ = -Math.cos(phys.yaw);
      const unWedging = throttle > 0.1 && Math.abs(steerIn) > 0.1 && spdNow < 5.0 && Math.abs(fX * nx + fZ * nz) > 0.65;
      const steerPivotDir = -steerIn * (phys.gear === -1 ? -1 : 1);

      // Damp any post-impulse yawRate that keeps driving the deepest corner into the wall
      // (preserve commanded pivot direction while actively un-wedging at low speed)
      const deepRcrossN = deepRz * nx - deepRx * nz;
      const deepVcx = phys.vx + phys.yawRate * deepRz;
      const deepVcz = phys.vz - phys.yawRate * deepRx;
      if (!(unWedging && phys.yawRate * steerPivotDir > 0) && deepVcx * nx + deepVcz * nz < 0 && deepRcrossN * phys.yawRate < 0) {
        phys.yawRate *= 0.25;
      }

      if (unWedging) {
        const targetYawRate = steerPivotDir * 1.15;
        phys.yawRate = clamp(phys.yawRate + (targetYawRate - phys.yawRate) * Math.min(1, dt * 36), -1.6, 1.6);
      }
    }

    baseProj = projectOntoTrack(track, phys.x, phys.z, baseProj.s, phys.y, phys._proj);
  }

  // Sync track state, velocities, and all 4 wheel world positions/surfaces so visuals never clip walls
  phys.s = baseProj.s;
  phys.latOffset = baseProj.latOffset;
  phys.y = baseProj.y;
  phys.slope = baseProj.slope;
  phys.bankRad = baseProj.bankRad;
  phys.isBridge = baseProj.isBridge;
  phys.surfaceType = baseProj.surfaceType;

  const sinY = Math.sin(phys.yaw);
  const cosY = Math.cos(phys.yaw);
  phys.vLong = phys.vx * (-sinY) + phys.vz * (-cosY);
  phys.vLat = phys.vx * cosY + phys.vz * (-sinY);
  phys.vs = phys.vLong;
  phys.speed = Math.hypot(phys.vLong, phys.vLat);
  updatePerWheelSurfacesFromProj(phys, baseProj, track);

  return { hit: anyHit, impact: maxImpact };
}

/**
 * Single 120 Hz fixed-step physics update.
 */
function stepSubstep(phys, input, specs, track, assists, dt, elapsed) {
  const dyn = specs.chassisDyn || getCarChassisDynamics(specs.base, {});
  const mass = specs.base.mass;
  const compound = TIRE_COMPOUNDS[dyn.tireCompoundIdx] || TIRE_COMPOUNDS[1];
  const halfWb = dyn.wheelbase * 0.5;
  const halfTw = dyn.trackWidth * 0.5;

  const throttle = clamp(input.throttle || 0, 0, 1);
  const brake = clamp(input.brake || 0, 0, 1);
  const steerIn = clamp(input.steer || 0, -1, 1);
  const handbrake = !!input.handbrake;
  const wantNos = !!(input.nos && throttle > 0.05 && phys.nos > 1 && phys.gear !== 0);
  const transmission = input.transmission || 'MT';

  // Forward (-Z at yaw=0) & Right (+X at yaw=0) unit vectors
  const sinY = Math.sin(phys.yaw);
  const cosY = Math.cos(phys.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  const vLong = phys.vx * fwdX + phys.vz * fwdZ;
  const vLat = phys.vx * rightX + phys.vz * rightZ;
  const spdAbs = Math.hypot(vLong, vLat);
  phys.vLong = vLong;
  phys.vLat = vLat;
  phys.vs = vLong;
  phys.speed = spdAbs;

  // Steering rack angle with preset-scaled smoothing & optional Counter-Steer Assist (CSA)
  const assistCfg = assists || {};
  const steerSmooth = typeof assistCfg.steerSmooth === 'number' ? clamp(assistCfg.steerSmooth, 0.4, 1.2) : 1.0;
  const tcStrength = assistCfg.tc ? (typeof assistCfg.tcStrength === 'number' ? clamp(assistCfg.tcStrength, 0, 1) : 1.0) : 0;
  const escStrength = assistCfg.esc ? (typeof assistCfg.escStrength === 'number' ? clamp(assistCfg.escStrength, 0, 1) : 1.0) : 0;
  const csaStrength = assistCfg.csa ? (typeof assistCfg.csaStrength === 'number' ? clamp(assistCfg.csaStrength, 0, 1) : 0.85) : 0;

  const maxSteer = 0.56 / (1.0 + spdAbs * 0.017);
  let effSteerCmd = steerIn * Math.max(0.18, maxSteer);
  let csaActive = false;
  let csaYawDamp = 0;
  if (csaStrength > 0 && vLong > 4.0) {
    // Active drift-gyro CSA: gentle peak-grip-safe counter-steer + strictly dissipative yaw damping
    // (never pushes front tires past Pacejka peak on FWD/SUV/vans and never tank-slaps past 0).
    const desiredYaw = -effSteerCmd * Math.min(spdAbs / dyn.wheelbase, 1.8) * 0.85;
    const yawErr = phys.yawRate - desiredYaw;
    if (Math.abs(yawErr) > 0.08) {
      if (Math.abs(steerIn) > 0.05) {
        const csAngle = clamp(yawErr * 0.025 * csaStrength, -0.06, 0.06);
        effSteerCmd = clamp(effSteerCmd + csAngle, -maxSteer, maxSteer);
      }
      csaYawDamp = csaStrength * 2.2;
      csaActive = true;
    }
  }
  phys.csaActive = csaActive;
  const steerRate = (Math.abs(effSteerCmd) > Math.abs(phys.steerAngle) ? 9.2 : 12.5) * steerSmooth;
  phys.steerAngle += (effSteerCmd - phys.steerAngle) * Math.min(1, dt * steerRate);

  // Detect throttle lift off under turbo boost -> BOV flutter
  if (phys.prevThrottle > 0.5 && throttle < 0.08 && specs.aspiration.includes('TURBO') && phys.boostBar > 0.30) {
    phys.events.bovBoost = Math.max(phys.events.bovBoost, phys.boostBar);
  }
  phys.prevThrottle = throttle;

  // Nitrous update
  phys.nosActive = wantNos;
  if (wantNos) phys.nos = Math.max(0, phys.nos - 24 * dt);
  else phys.nos = Math.min(specs.nosCap, phys.nos + 9 * dt);

  if (phys.shiftCutTimer > 0) phys.shiftCutTimer = Math.max(0, phys.shiftCutTimer - dt);
  if (phys.lcLaunchedTimer > 0) {
    phys.lcLaunchedTimer = Math.max(0, phys.lcLaunchedTimer - dt);
    if (phys.lcLaunchedTimer === 0 && phys.lcState === 'launched') phys.lcState = 'off';
  }
  if (phys.lcFlameTimer > 0) phys.lcFlameTimer = Math.max(0, phys.lcFlameTimer - dt);
  if (phys.lcPopCooldown > 0) phys.lcPopCooldown = Math.max(0, phys.lcPopCooldown - dt);

  // 2-Step Anti-Lag Launch Control State Machine
  const targetLcRpm = getTargetLaunchRpm(specs);
  phys.lcTargetRpm = targetLcRpm;
  const canArmLC = spdAbs < 1.35 && brake > 0.25 && throttle > 0.35 && (phys.gear === 0 || phys.gear === 1);
  if (canArmLC) {
    phys.lcState = 'armed';
  } else if (phys.lcState === 'armed') {
    if (throttle < 0.15) {
      phys.lcState = 'off';
    } else if (brake <= 0.25) {
      // Brake released -> LAUNCH!
      if (phys.gear === 0) {
        phys.gear = 1;
        phys.neutralLockedAT = false;
      }
      phys.lcState = 'launched';
      phys.lcLaunchedTimer = 0.42;
      phys.lcFlameTimer = 0.24;
      phys.clutch = 0.22;
      phys.clutchRampRate = 12.5;
      phys.launchFlywheelBoost = 1.4;
      phys.events.launchPop = true;
    }
  }

  // Gear ratio & wheel-coupled RPM
  const activeGearIdx = clamp((phys.gear >= 1 ? phys.gear : 1) - 1, 0, specs.numGears - 1);
  const curGearRatio = phys.gear === -1 ? 3.45 : (phys.gear === 0 ? 0 : specs.gearRatios[activeGearIdx]);
  const topGearRatio = specs.gearRatios[specs.numGears - 1];
  const baseGearMaxMs = phys.gear >= 1
    ? Math.max(11, specs.maxSpeedMs * (topGearRatio / curGearRatio))
    : (phys.gear === -1 ? 16.5 : 999);

  // Average driven wheel speed for engine coupling
  const drivenOmega = dyn.drivetrain === 'FWD'
    ? (phys.wheels[0].omega + phys.wheels[1].omega) * 0.5
    : (dyn.drivetrain === 'AWD'
        ? (phys.wheels[0].omega + phys.wheels[1].omega + phys.wheels[2].omega + phys.wheels[3].omega) * 0.25
        : (phys.wheels[2].omega + phys.wheels[3].omega) * 0.5);
  const wheelBasedMs = phys.gear === -1 ? Math.max(0, -drivenOmega * WHEEL_RADIUS) : Math.max(0, drivenOmega * WHEEL_RADIUS);
  // Couple RPM to actual vehicle speed + slight slip allowance (so clutch-dump wheelspin builds RPM smoothly without insta-hitting redline limiter)
  const effectiveSpeedForRpm = phys.gear === 0 ? 0 : Math.max(Math.abs(vLong), wheelBasedMs * 0.52);
  const wheelCoupledRpm = phys.gear === 0 ? 0 : (effectiveSpeedForRpm / baseGearMaxMs) * specs.redline;

  // Automatic (AT) mode shifting (respects manual N lock!)
  if (transmission === 'AT' && !phys.neutralLockedAT && phys.lcState !== 'armed') {
    if (phys.gear === 0) {
      if (throttle > 0.1) {
        phys.gear = 1;
        phys.clutch = 0.25;
        phys.clutchRampRate = 9.0;
      }
    } else if (vLong < -0.5 && brake > 0.1 && throttle < 0.05) {
      phys.gear = -1;
    } else if (phys.gear === -1 && throttle > 0.05 && vLong > -0.6) {
      phys.gear = 1;
    } else if (phys.gear >= 1) {
      const upFrac = throttle > 0.55 ? 0.92 : 0.62;
      const downFrac = throttle > 0.55 ? 0.45 : 0.28;
      if (wheelCoupledRpm >= specs.redline * upFrac && phys.gear < specs.numGears && phys.shiftCutTimer <= 0) {
        shiftGear(phys, 1, specs);
      } else if (wheelCoupledRpm < specs.redline * downFrac && phys.gear > 1 && phys.shiftCutTimer <= 0) {
        phys.gear--;
      }
    }
  } else if (transmission === 'AT' && !phys.neutralLockedAT && phys.lcState === 'armed' && brake > 0.25 && throttle < 0.05) {
    phys.gear = -1;
  }

  // Clutch engagement ramp
  if (phys.gear === 0) {
    phys.clutch = 0.0;
  } else {
    phys.clutch = Math.min(1.0, phys.clutch + phys.clutchRampRate * dt);
  }
  phys.launchFlywheelBoost = Math.max(0, phys.launchFlywheelBoost - dt * 3.8);

  // Crankshaft RPM Simulation (Neutral free-rev + 2-Step LC + coupled drive!)
  let hitRevLimiter = false;
  const effThrottle = phys.shiftCutTimer > 0 ? 0 : throttle;

  if (phys.lcState === 'armed') {
    // 2-Step ignition-cut hold with crisp bounce & exhaust pops
    const targetWithBounce = targetLcRpm + Math.sin(elapsed * 145) * 110;
    if (phys.rpm < targetWithBounce - 80) {
      phys.rpm = Math.min(specs.redline, phys.rpm + specs.revUpRate * 1.15 * effThrottle * dt);
    } else {
      phys.rpm += (targetWithBounce - phys.rpm) * Math.min(1, dt * 28);
    }
    if (phys.lcPopCooldown <= 0) {
      phys.events.launchPop = true;
      phys.lcFlameTimer = 0.085;
      phys.lcPopCooldown = 0.095 + Math.random() * 0.045;
    }
  } else if (phys.gear === 0) {
    // NEUTRAL: completely free-revving flywheel (no speed coupling!)
    if (effThrottle > 0.01) {
      phys.rpm += specs.revUpRate * 1.25 * effThrottle * dt;
      if (phys.rpm >= specs.redline) {
        hitRevLimiter = true;
        phys.rpm = specs.redline - (Math.sin(elapsed * 78) > 0 ? 180 : 0);
      }
    } else {
      phys.rpm = Math.max(specs.idleRpm, phys.rpm - specs.revDropRate * 1.18 * dt);
    }
  } else {
    const isRevLimited = phys.gear >= 1 && vLong >= baseGearMaxMs * (phys.gear >= specs.numGears && wantNos ? 1.08 : 0.996);
    if (isRevLimited) {
      hitRevLimiter = true;
      phys.rpm = specs.redline - (Math.sin(elapsed * 66) > 0 ? 160 : 0);
    } else if (effThrottle > 0) {
      const stallBlend = clamp(1.0 - (spdAbs - 4.0) / 8.0, 0, 1);
      const launchFloor = specs.idleRpm + (specs.launchStallRpm - specs.idleRpm) * effThrottle * stallBlend;
      const slipFloor = phys.clutch < 0.95
        ? specs.idleRpm + (specs.redline * 0.78 - specs.idleRpm) * effThrottle
        : (phys.gear <= 1 && stallBlend > 0 ? launchFloor : wheelCoupledRpm);
      const target = Math.max(wheelCoupledRpm, slipFloor);
      if (phys.rpm < target) {
        phys.rpm = Math.min(specs.redline, phys.rpm + specs.revUpRate * effThrottle * dt);
        if (wheelCoupledRpm > phys.rpm && phys.clutch > 0.85) phys.rpm = Math.min(specs.redline, wheelCoupledRpm);
      } else {
        phys.rpm += (Math.min(specs.redline, Math.max(specs.idleRpm, wheelCoupledRpm)) - phys.rpm) * Math.min(1, dt * (8 + phys.clutch * 12));
      }
    } else {
      const coastFloor = phys.shiftCutTimer > 0
        ? specs.idleRpm
        : Math.max(specs.idleRpm, wheelCoupledRpm * (transmission === 'AT' ? 0.55 : 0.96));
      if (phys.rpm > coastFloor) {
        phys.rpm = Math.max(coastFloor, phys.rpm - specs.revDropRate * dt);
      } else {
        phys.rpm += (coastFloor - phys.rpm) * Math.min(1, dt * 10);
      }
    }
  }

  // Forced induction spool physics (Anti-lag builds boost rapidly in 2-Step LC!)
  if (specs.aspiration === 'NA' || specs.isEV || specs.maxBoostBar <= 0) {
    phys.boostBar = 0;
  } else if (phys.lcState === 'armed') {
    const antiLagTarget = specs.maxBoostBar * 0.86;
    phys.boostBar += (antiLagTarget - phys.boostBar) * Math.min(1, dt * 5.8);
  } else if (specs.aspiration === 'SUPERCHARGED') {
    const rpmFrac = Math.max(0, (phys.rpm - specs.spoolRpm) / Math.max(1000, specs.redline - specs.spoolRpm));
    const targetB = effThrottle > 0 ? specs.maxBoostBar * Math.pow(Math.min(1, rpmFrac), 0.72) * effThrottle : 0;
    phys.boostBar += (targetB - phys.boostBar) * Math.min(1, dt * specs.spoolRateUp);
  } else {
    const exhaustFlow = effThrottle * Math.pow(Math.max(0, phys.rpm / specs.redline), 1.32);
    const canSpool = effThrottle > 0 && phys.rpm > specs.spoolRpm * 0.65;
    const rpmCap = canSpool
      ? specs.maxBoostBar * clamp((phys.rpm - specs.spoolRpm * 0.65) / Math.max(900, specs.redline * 0.36), 0, 1)
      : 0;
    const rate = canSpool ? specs.spoolRateUp * (0.34 + 0.96 * exhaustFlow) : specs.spoolRateDown;
    phys.boostBar += (rpmCap - phys.boostBar) * Math.min(1, dt * rate);
  }

  const boostFrac = specs.maxBoostBar > 0 ? phys.boostBar / specs.maxBoostBar : 1.0;
  const isHybrid = !!specs.isHybrid || /Hybrid/i.test((specs.base && specs.base.engineCode) || '');
  const engTorque = sampleTorqueInternal(phys.rpm, specs.redline, specs.torqueNm, specs.aspiration, specs.maxBoostBar, boostFrac, specs.isEV, isHybrid);
  const activeThrottle = (phys.shiftCutTimer > 0 || hitRevLimiter || phys.lcState === 'armed') ? 0 : throttle;
  // Progressive 1st-gear NOS ramp at low speed keeps RWD muscle cars planted off the line
  const nosRamp = phys.gear === 1 ? clamp(0.35 + (spdAbs / 10.0) * 0.65, 0.35, 1.0) : 1.0;
  const nosMult = wantNos ? (1.0 + 0.35 * nosRamp) : 1.0;
  const flywheelMult = 1.0 + phys.launchFlywheelBoost * 0.45;
  const engineTorqueNow = phys.gear === 0
    ? engTorque * (0.08 + 0.92 * throttle)
    : engTorque * (0.06 + 0.94 * activeThrottle) * nosMult * flywheelMult;

  phys.liveTorqueNm = Math.round(engineTorqueNow);
  phys.liveHp = Math.round((phys.liveTorqueNm * Math.max(phys.rpm, specs.isEV ? 2500 : 0)) / 7127);

  // Aerodynamic drag & speed-scaled downforce (chassis-scaled frontal area matches vehicles.js)
  const dynPress = 0.5 * AIR_DENSITY * spdAbs * spdAbs;
  const aero = getCarAeroParams(specs.base, dyn.spoiler);
  const aeroArea = aero.area;
  const dragCoeff = aero.dragCoeff;
  const aeroDragLong = dynPress * dragCoeff * aeroArea * (vLong / Math.max(0.1, spdAbs));
  const downforceN = dynPress * dyn.downforceCl * aeroArea;
  const frontAeroN = downforceN * dyn.frontAeroFrac;
  const rearAeroN = downforceN * (1 - dyn.frontAeroFrac);

  // Slope & Bank gravity components along car axes
  const gravLong = -mass * GRAVITY * Math.sin(phys.slope);
  const gravLat = mass * GRAVITY * Math.sin(phys.bankRad || 0);

  // 4-Wheel Dynamic Weight Transfer (static + longitudinal dive/squat + lateral roll + aero)
  const staticF = mass * GRAVITY * dyn.frontWeightFrac;
  const staticR = mass * GRAVITY * dyn.rearWeightFrac;
  const longTransfer = (mass * phys.longAccel * dyn.cgHeight) / dyn.wheelbase; // + on accel shifts weight REAR
  const latTransfer = (mass * phys.latAccel * dyn.cgHeight) / dyn.trackWidth;  // + when turning right shifts weight LEFT

  const totalF = Math.max(staticF * 0.25, staticF - longTransfer + frontAeroN);
  const totalR = Math.max(staticR * 0.25, staticR + longTransfer + rearAeroN);
  const minWheelN = mass * GRAVITY * 0.04;

  // Front weight transfer gets ~54% of roll moment; positive latAccel (rightward) loads LEFT wheels (-lx)
  const latTransferF = latTransfer * 0.54;
  const latTransferR = latTransfer * 0.46;

  phys.wheels[0].load = Math.max(minWheelN, totalF * 0.5 + latTransferF); // FL
  phys.wheels[1].load = Math.max(minWheelN, totalF * 0.5 - latTransferF); // FR
  phys.wheels[2].load = Math.max(minWheelN, totalR * 0.5 + latTransferR); // RL
  phys.wheels[3].load = Math.max(minWheelN, totalR * 0.5 - latTransferR); // RR

  // Drive & Brake torques per wheel
  const drivetrainEff = dyn.drivetrain === 'AWD' ? 0.85 : 0.90;
  const finalDrive = specs.finalDrive || getCarFinalDrive(specs.base);
  const signedGearRatio = phys.gear === -1 ? -curGearRatio : curGearRatio;
  let totalDriveTorque = 0;
  if (phys.gear !== 0 && activeThrottle > 0 && phys.lcState !== 'armed') {
    const clutchFactor = clamp(0.45 + 0.55 * phys.clutch, 0.45, 1.0);
    totalDriveTorque = engineTorqueNow * signedGearRatio * finalDrive * drivetrainEff * clutchFactor;
    if (phys.gear >= 1 && vLong >= baseGearMaxMs * (phys.gear >= specs.numGears && wantNos ? 1.08 : 1.0)) {
      totalDriveTorque = 0;
    }
  }

  // Per-wheel traction control (applied cleanly per tire below so lightly loaded axles
  // never spin OR rob grip from planted axles, e.g. RR-AWD por_carrera4s / RWD muscle).
  let tcActive = false;

  // Brake bias: 62% front / 38% rear (realistic racing bias -> front locks first without ABS)
  const maxTotalBrakeTorque = mass * specs.brakeG * GRAVITY * WHEEL_RADIUS * 1.18;
  const frontBrakeTorqueEach = brake * maxTotalBrakeTorque * 0.31;
  const rearBrakeTorqueEach = brake * maxTotalBrakeTorque * 0.19;
  const handbrakeTorqueEach = handbrake ? mass * 3.8 * WHEEL_RADIUS : 0;

  // Standing-still hold check: never fight throttle when launching in gear!
  // Hold Neutral only on near-flat ground (<0.015 rad ≈ 0.85°) so cars roll naturally on slopes like Spa Eau Rouge/Raidillon.
  const isParked = spdAbs < 0.35 && Math.abs(phys.yawRate) < 0.15 && (
    brake > 0.2 ||
    handbrake ||
    (phys.gear === 0 && Math.abs(phys.slope) < 0.015) ||
    (phys.gear !== 0 && throttle === 0 && Math.abs(phys.slope) < 0.04)
  );

  // ESC stabilizing brake differential — smoothly tapers to 0 as yawErr→0 to prevent tank-slapper overshoot
  let escFL = 0, escFR = 0, escRL = 0, escRR = 0;
  let escActive = false;
  if (escStrength > 0 && spdAbs > 6.0) {
    const desiredYaw = -phys.steerAngle * Math.min(spdAbs / dyn.wheelbase, 1.8) * 0.88;
    const yawErr = phys.yawRate - desiredYaw;
    const yawThresh = 0.22 - escStrength * 0.06; // Beginner reacts earlier (0.16) than Sport (0.19)
    if (Math.abs(yawErr) > yawThresh) {
      const escGain = clamp((Math.abs(yawErr) - yawThresh) / 0.70, 0, 1.0);
      const escForce = escGain * mass * 1.45 * WHEEL_RADIUS * escStrength;
      if (yawErr > 0) {
        escFR = escForce;
        escRR = escForce * 0.4;
      } else {
        escFL = escForce;
        escRL = escForce * 0.4;
      }
      escActive = true;
    }
  }
  phys.escActive = escActive;

  // Integrate 4-wheel tire forces in car local frame
  const cosS = Math.cos(phys.steerAngle);
  const sinS = Math.sin(phys.steerAngle);
  // Camber bonus on lateral grip, slight straight-line braking penalty at aggressive camber
  const camberAbs = Math.abs(dyn.camberDeg || 0);
  const camberLatBonus = 1.0 + Math.min(0.08, camberAbs * 0.013);
  const camberLongPen = 1.0 - Math.min(0.05, camberAbs * 0.008);

  let sumFx = 0;
  let sumFy = 0;
  let sumMz = 0; // yaw moment: + = CCW (left turn), - = CW (right turn)
  let absActive = false;
  let maxScreech = 0;
  let maxGravel = 0;
  let maxCurb = 0;
  let totalRollDrag = 0;

  // Engine compression braking when off throttle in gear
  const engineBrakeTorque = (activeThrottle === 0 && phys.gear > 0 && spdAbs > 1.2)
    ? mass * 0.22 * (curGearRatio / topGearRatio) * WHEEL_RADIUS
    : 0;

  for (let i = 0; i < 4; i++) {
    const w = phys.wheels[i];
    const surf = SURFACE_PROPS[w.surface] || SURFACE_PROPS.asphalt;
    if (w.surface === 'gravel') maxGravel = Math.max(maxGravel, clamp(spdAbs / 18, 0, 1));
    if (w.surface === 'curb') maxCurb = Math.max(maxCurb, clamp(spdAbs / 18, 0, 1));

    // Local wheel velocity including yawRate x lever arm
    // Right-hand Y-up (+X right, +Y up, -Z fwd, +Z rear): yawRate > 0 is CCW (left turn)
    //   v_rot = Omega x r = (+yawRate * lz, 0, -yawRate * lx)
    //   dvLong = +yawRate * lx, dvLat = +yawRate * lz (front lz < 0 shifts left = -X)
    const vCarLongW = vLong + phys.yawRate * w.lx;
    const vCarLatW = vLat + phys.yawRate * w.lz;

    // Rotate velocity into wheel heading frame (steered front wheels rotate by -steerAngle on ground)
    // Positive steerAngle = RIGHT turn -> wheel points toward (+sinS * right, +cosS * fwd)
    const vWheelLong = w.isFront ? (vCarLongW * cosS + vCarLatW * sinS) : vCarLongW;
    const vWheelLat  = w.isFront ? (-vCarLongW * sinS + vCarLatW * cosS) : vCarLatW;

    // Wheel torque allocation
    const driveShare = w.isFront ? dyn.awdFrontSplit * 0.5 : (1 - dyn.awdFrontSplit) * 0.5;
    let tDrive = totalDriveTorque * driveShare;
    let tBrake = w.isFront ? frontBrakeTorqueEach : (rearBrakeTorqueEach + handbrakeTorqueEach);
    if (i === 0) tBrake += escFL;
    else if (i === 1) tBrake += escFR;
    else if (i === 2) tBrake += escRL;
    else tBrake += escRR;
    tBrake += engineBrakeTorque * driveShare;

    // ABS pulse modulation (only when enabled)
    if (assists.abs && brake > 0.1 && spdAbs > 2.5 && w.kappa < -0.15) {
      tBrake *= 0.28;
      absActive = true;
    }

    // Tire peak grip force
    const mu = specs.base.baseGrip * compound.muScale * surf.grip;
    const Fmax = w.load * mu;

    // Standing-still wheel slip damping: allow clean launch torque without dividing by 0
    const Iwheel = 2.8;
    const vRef = Math.max(Math.abs(vWheelLong), 1.6);
    const omegaSpeed = w.omega * WHEEL_RADIUS;
    const rawKappa = (omegaSpeed - vWheelLong) / vRef;
    w.kappa = clamp(rawKappa, -1.5, 1.8);
    // Lateral slip angle: ramp cleanly down to 0.02 m/s contact-patch speed so even slow
    // spinning in place scrubs energy strictly to 0 with zero perpetual spin.
    const wheelPatchSpd = Math.hypot(vWheelLong, vWheelLat);
    const alphaRamp = clamp((wheelPatchSpd - 0.02) / 1.25, 0, 1);
    w.alpha = alphaRamp <= 0 ? 0 : Math.atan2(vWheelLat, Math.max(Math.abs(vWheelLong), 1.8)) * alphaRamp;

    // Pacejka longitudinal & lateral forces in wheel frame
    const fxNorm = pacejkaFactor(w.kappa, compound.B * 1.15, compound.C, compound.slideRatio);
    const fyNorm = -pacejkaFactor(w.alpha, compound.B * 0.92, compound.C, compound.slideRatio);

    let fxW = fxNorm * Fmax * camberLongPen;
    let fyW = fyNorm * Fmax * camberLatBonus;

    // Friction Circle: combined braking/acceleration + cornering shares total grip!
    const normMag = Math.hypot(fxW / Math.max(1, Fmax), fyW / Math.max(1, Fmax));
    if (normMag > 1.0) {
      fxW /= normMag;
      fyW /= normMag;
    }

    // Per-wheel TC scaled by tcStrength: 1.0 (Beginner/default) locks right on Pacejka peak (0.11),
    // 0.55 (Sport) allows lively controllable slip (~0.24) while preventing runaway spins.
    if (tcStrength > 0 && phys.gear >= 1 && tDrive > 0) {
      const peakMult = 0.96 + (1 - tcStrength) * 0.22;
      const peakSafeT = Fmax * camberLongPen * WHEEL_RADIUS * peakMult;
      if (tDrive > peakSafeT) {
        tDrive = peakSafeT;
        tcActive = true;
      }
    }

    // Real brake lockup: when wheel locks up without ABS, kinetic sliding drops & steering authority vanishes!
    w.locked = !!(brake > 0.25 && spdAbs > 3.2 && w.kappa < -0.28 && (!assists.abs || (handbrake && !w.isFront)));
    if (w.locked) {
      const lockSign = vWheelLong >= 0 ? -1 : 1;
      fxW = lockSign * Fmax * compound.slideRatio * 0.92;
      fyW *= 0.22; // Locked front wheels slide straight!
      w.omega = 0;
    } else {
      // Exact impulse-clamped wheel angular velocity update:
      // - Zero phantom acceleration drag & zero extra rotational mass
      // - Tire reaction torque cannot reverse/overshoot the relative slip velocity -> zero oscillation
      // - Coasts cleanly to exact rolling speed omegaEq = vWheelLong / R (fixes Spa rollback & B-11)
      const brakeDir = Math.abs(w.omega) > 0.05 ? Math.sign(w.omega) : (Math.abs(vWheelLong) > 0.05 ? Math.sign(vWheelLong) : 0);
      let nextOmega = 0;
      if (!isParked) {
        const omegaEq = vWheelLong / WHEEL_RADIUS;
        const slipNow = w.omega - omegaEq;
        const dOmegaFree = ((tDrive - brakeDir * tBrake) / Iwheel) * dt;
        const dOmegaTireMax = Math.abs(slipNow + dOmegaFree);
        const rawTire = (fxW * WHEEL_RADIUS / Iwheel) * dt;
        const dOmegaTire = Math.sign(rawTire) * Math.min(Math.abs(rawTire), dOmegaTireMax);
        nextOmega = w.omega + dOmegaFree - dOmegaTire;
      }
      // Prevent brake torque from reversing wheel spin direction when stopping
      if (tDrive === 0 && tBrake > 0 && Math.sign(nextOmega) !== Math.sign(w.omega) && Math.abs(w.omega) < 4.5) {
        nextOmega = 0;
      }
      // Realistic driven wheel speed cap (cannot spin faster than current gear redline headroom)
      if (phys.gear >= 1 && tDrive > 0 && driveShare > 0.01) {
        const maxSpinOmega = baseGearMaxMs * (phys.gear >= specs.numGears && wantNos ? 1.08 : 1.02) / WHEEL_RADIUS;
        if (nextOmega > maxSpinOmega) nextOmega = maxSpinOmega;
        if (tcStrength > 0) {
          const allowedSlip = 0.11 + (1 - tcStrength) * 0.28;
          const tcOmegaMax = (Math.max(0, vWheelLong) + allowedSlip * vRef) / WHEEL_RADIUS;
          if (nextOmega > tcOmegaMax) {
            nextOmega = tcOmegaMax;
            tcActive = true;
          }
        }
      }
      w.omega = clamp(nextOmega, -60, 260);
    }

    w.spinning = !!(Math.abs(w.kappa) > 0.24 && tDrive !== 0 && spdAbs > 0.6) || (handbrake && !w.isFront && spdAbs > 3.5);
    const isHardEvent = w.locked || w.spinning || Math.abs(w.alpha) > 0.14;
    const activeSlipKappa = (tDrive !== 0 || brake > 0.05 || handbrake) ? Math.abs(w.kappa) : 0;
    w.gripUsage = clamp(
      isHardEvent
        ? Math.max(normMag, activeSlipKappa * 1.4, Math.abs(w.alpha) * 2.5)
        : Math.max(activeSlipKappa * 1.4, Math.abs(w.alpha) * 2.5, (brake > 0.05 || tDrive > 0) ? normMag * 0.65 : 0),
      0,
      1.5
    );

    // Tire screech intensity on asphalt/curb
    if (w.surface === 'asphalt' || w.surface === 'curb') {
      const slipMag = Math.max(w.locked ? 0.95 : 0, Math.abs(w.alpha) * 2.2, Math.abs(w.kappa) * 1.3 - 0.18);
      if (slipMag > 0.28 && spdAbs > 2.2) {
        maxScreech = Math.max(maxScreech, clamp((slipMag - 0.24) * 1.15, 0, 1));
      }
    }

    // Rotate wheel forces back to car local frame
    const fxCar = w.isFront ? (fxW * cosS - fyW * sinS) : fxW;
    const fyCar = w.isFront ? (fxW * sinS + fyW * cosS) : fyW;

    w.fx = fxCar;
    w.fy = fyCar;
    sumFx += fxCar;
    sumFy += fyCar;

    // Torque around +Y (CCW positive):
    //   +fyCar (right) on front wheel (lz < 0) -> CW (-yaw) -> +fyCar * lz is negative!
    //   +fxCar (forward) on right wheel (lx > 0) -> CCW (+yaw) -> +fxCar * lx is positive!
    sumMz += (w.lx * fxCar + w.lz * fyCar);

    // Surface rolling resistance
    totalRollDrag += (14 + mass * 0.004) * surf.rollDrag * 0.25;
  }

  phys.absActive = absActive;
  phys.tcActive = tcActive;

  // Standing-still brake hold so parked car on slope doesn't creep backward
  // (also locks zero-creep in Neutral when stationary at low speed with zero wheel drive!)
  if (isParked) {
    phys.vx = 0;
    phys.vz = 0;
    phys.yawRate = 0;
    phys.longAccel = 0;
    phys.latAccel = 0;
  } else {
    // Semi-implicit translational & angular integration (strictly dissipative, zero Euler energy gain!)
    const rollForceLong = vLong * totalRollDrag;
    const netFx = sumFx - aeroDragLong - rollForceLong + gravLong;
    // Suppress tiny slow-speed bank-creep lateral drift in Neutral so hill rollback stays straight
    const effGravLat = (phys.gear === 0 && spdAbs < 3.0) ? 0 : gravLat;
    const netFy = sumFy - vLat * (12 + totalRollDrag * 0.15) + effGravLat;

    const aLong = netFx / mass;
    const aLat = netFy / mass;

    const linDamp = (totalDriveTorque === 0 && Math.abs(phys.slope) < 0.015 && spdAbs < 2.0) ? 0.45 : 0.0;
    const axWorld = aLong * fwdX + aLat * rightX;
    const azWorld = aLong * fwdZ + aLat * rightZ;
    phys.vx = (phys.vx + axWorld * dt) / (1 + linDamp * dt);
    phys.vz = (phys.vz + azWorld * dt) / (1 + linDamp * dt);

    // Prevent driven wheels from lagging below the newly integrated forward speed under full throttle
    // (eliminates 120Hz negative-fx flip-flop on high-torque AWD launches such as por_carrera4s / toy_grc).
    if (totalDriveTorque > 0 && brake === 0 && !handbrake) {
      const nextVLong = phys.vx * fwdX + phys.vz * fwdZ;
      if (nextVLong > 0) {
        const minOm = nextVLong / WHEEL_RADIUS;
        for (let i = 0; i < 4; i++) {
          const share = i < 2 ? dyn.awdFrontSplit : (1 - dyn.awdFrontSplit);
          if (share > 0.01 && phys.wheels[i].omega < minOm) phys.wheels[i].omega = minOm;
        }
      }
    }

    // Semi-implicit yaw damping + subtle pneumatic-trail self-aligning stability + loose-surface yaw drag + CSA gyro
    const baseYawDamp = spdAbs > 3.0 ? 0.72 : (spdAbs > 1.2 ? 2.6 : 5.2);
    const trailDamp = (Math.abs(steerIn) < 0.05 && spdAbs > 2.0) ? 0.35 : 0.0;
    const offroadDamp = (phys.surfaceType === 'gravel' || phys.surfaceType === 'grass') ? 0.45 : 0.0;
    const totalYawDamp = baseYawDamp + trailDamp + offroadDamp + csaYawDamp;
    const nextYawRate = (phys.yawRate + (sumMz / dyn.yawInertia) * dt) / (1 + totalYawDamp * dt);
    phys.yawRate = clamp(Math.abs(nextYawRate) < 1e-4 && throttle === 0 ? 0 : nextYawRate, -3.8, 3.8);
    phys.yaw += phys.yawRate * dt;

    // Strict energy-dissipation clamp at very low unpowered speed so cars always settle cleanly to rest
    if (throttle === 0 && brake === 0 && Math.abs(phys.slope) < 0.015 && Math.abs(phys.bankRad || 0) < 0.015) {
      const nextSpd = Math.hypot(phys.vx, phys.vz);
      if (nextSpd > spdAbs + 1e-5) {
        const s = spdAbs / Math.max(nextSpd, 1e-9);
        phys.vx *= s;
        phys.vz *= s;
      }
      if (nextSpd < 0.025 && Math.abs(phys.yawRate) < 0.03) {
        phys.vx = 0; phys.vz = 0; phys.yawRate = 0;
        for (let i = 0; i < 4; i++) phys.wheels[i].omega = 0;
      }
    }

    // Smoothly track longitudinal/lateral G for weight transfer & chassis visual pitch/roll
    phys.longAccel += (aLong - phys.longAccel) * Math.min(1, dt * 16);
    phys.latAccel += (aLat - phys.latAccel) * Math.min(1, dt * 16);
  }

  // Integrate world position
  phys.x += phys.vx * dt;
  phys.z += phys.vz * dt;

  // Project onto track & resolve 6-point OBB curved-wall collisions (height-aware for Suzuka overpass!)
  resolveTrackWallCollision(phys, specs, track, { applyImpulse: true, throttle, steerIn, dt });

  // Aggregate slip ratio & wheel visual spins
  let worstSlip = 0;
  for (let i = 0; i < 4; i++) worstSlip = Math.max(worstSlip, phys.wheels[i].gripUsage);
  phys.slipRatio = worstSlip;

  const frontAvgOmega = (phys.wheels[0].omega + phys.wheels[1].omega) * 0.5;
  const rearAvgOmega = (phys.wheels[2].omega + phys.wheels[3].omega) * 0.5;
  phys.frontWheelSpin -= frontAvgOmega * dt;
  phys.rearWheelSpin -= rearAvgOmega * dt;
  phys.wheelSpin = (phys.frontWheelSpin + phys.rearWheelSpin) * 0.5;

  // Chassis visual pitch (terrain slope + dive/squat) & roll (bank + body roll)
  const targetPitch = phys.slope + clamp(phys.longAccel * 0.0042, -0.05, 0.06);
  const targetRoll = (phys.bankRad || 0) * 0.55 + clamp(phys.latAccel * 0.0052 * dyn.rollStiffFactor, -0.085, 0.085);
  phys.pitch += (targetPitch - phys.pitch) * Math.min(1, dt * 11);
  phys.roll += (targetRoll - phys.roll) * Math.min(1, dt * 11);

  phys.events.tireScreech = Math.max(phys.events.tireScreech, maxScreech);
  phys.events.surfaceGravel = Math.max(phys.events.surfaceGravel, maxGravel);
  phys.events.curbRumble = Math.max(phys.events.curbRumble, maxCurb);

  // Launch Telemetry Timer (0–100 / 0–200 / 400m)
  const lt = phys.launchTimer;
  if (spdAbs < 0.25 && throttle < 0.05) {
    if (lt.state === 'done' || lt.state === 'running') {
      lt.state = 'ready';
      lt.time = 0; lt.dist = 0;
      lt.t0to100 = null; lt.t0to200 = null; lt.t400m = null; lt.trap400mKmh = null;
    }
  } else if (lt.state === 'ready' && vLong > 0.45 && throttle > 0.25) {
    lt.state = 'running';
    lt.time = 0;
    lt.dist = 0;
    lt.t0to100 = null; lt.t0to200 = null; lt.t400m = null; lt.trap400mKmh = null;
  } else if (lt.state === 'running') {
    lt.time += dt;
    lt.dist += Math.max(0, vLong) * dt;
    const kmh = vLong * 3.6;
    if (lt.t0to100 === null && kmh >= 100) lt.t0to100 = +lt.time.toFixed(2);
    if (lt.t0to200 === null && kmh >= 200) lt.t0to200 = +lt.time.toFixed(2);
    if (lt.t400m === null && lt.dist >= 400) {
      lt.t400m = +lt.time.toFixed(2);
      lt.trap400mKmh = Math.round(kmh);
      lt.state = 'done';
    }
    if (lt.time > 35 && lt.t400m === null) {
      lt.state = 'done';
    }
  }
}

/**
 * Advances vehicle physics with fixed 120 Hz sub-steps (max 6 substeps/frame).
 */
export function stepVehiclePhysics(phys, input, specs, track, assists, dt, elapsed = 0) {
  phys.events.bovBoost = 0;
  phys.events.shiftPop = false;
  phys.events.launchPop = false;
  phys.events.wallHitIntensity = 0;
  phys.events.tireScreech = 0;
  phys.events.surfaceGravel = 0;
  phys.events.curbRumble = 0;

  phys.accum = Math.min(phys.accum + Math.min(dt, 0.05), FIXED_DT * 6);
  let steps = 0;
  while (phys.accum >= FIXED_DT && steps < 6) {
    stepSubstep(phys, input, specs, track, assists, FIXED_DT, elapsed);
    phys.accum -= FIXED_DT;
    steps++;
  }
  return phys.events;
}

export function getCircuitDelta(toS, fromS, track) {
  return track.isClosed ? wrapCircuitDelta(toS, fromS, track.totalLen) : (toS - fromS);
}
