import * as THREE from '../vendor/three.module.js';
import { CAR_CATALOG, CAR_BY_ID } from './carCatalog.js';
import { getCarChassisDynamics, getCarAeroParams, getCarFinalDrive } from './physics.js';
import { sampleTrackPoint, wrapCircuitDelta } from './tracks.js';

export const playerConfig = {
  carId: 'fer_458',
  // Drivetrain & Performance Tuning
  aspirationMod: 'stock', // 'stock' | 'na_itb' | 'single_turbo' | 'twin_turbo' | 'supercharger'
  engineStage: 0,         // 0: Stock, 1: Stage 1, 2: Stage 2, 3: Stage 3 Race
  transmission: 'AT',     // 'AT' (Automatic) | 'MT' (Manual Sequential)
  gearRatioMode: 'stock', // 'stock' | 'short' (Acceleration) | 'long' (Top Speed)
  drivetrainMod: 'stock', // 'stock' | 'RWD' | 'AWD' | 'FWD'
  brakes: 1,              // 0: OEM, 1: Slotted Sport, 2: Brembo 6-Pot, 3: Carbon-Ceramic F1
  tires: 1,               // 0: Street, 1: Pilot Sport 4S, 2: P-Zero Trofeo Slick, 3: Drag/Track, 4: Drift
  suspension: 1,          // 0: Factory, 1: Lowered -25mm, 2: Coilovers -45mm, 3: Slammed -60mm

  // Visual Styling & Accessories
  paint: '#d91b24',
  accentColor: '#111827',
  finish: 'gloss',        // 'gloss' | 'metallic' | 'matte' | 'chrome' | 'pearl' | 'carbon'
  windowTint: 'smoke',    // 'clear' | 'smoke' | 'limo' | 'blue'
  headlightColor: '#fff5d6',
  rims: 'silver',         // 'silver' | 'gold' | 'black' | 'bronze' | 'chrome'
  caliperColor: '#ef4444',
  camberDeg: 0,           // 0 | -3 | -6
  spacerOffset: 0.0,      // 0.0 | 0.04 | 0.08
  frontAero: 'sport',     // 'stock' | 'sport' | 'canards' | 'fmic'
  spoiler: 'none',        // 'none' | 'lip' | 'gt' | 'timeattack'
  roofAcc: 'none',        // 'none' | 'scoop' | 'box' | 'zpd' | 'rally'
  exhaustStyle: 'quad',   // 'dual' | 'quad' | 'center'
  underglow: 'none',      // 'none' | '#38bdf8' | '#f43f5e' | '#f59e0b' | '#4ade80' | '#a855f7'
  livery: 'none',         // 'none' | 'stripes' | 'twotone'
  launchRpmOffset: 0      // -1000 | -500 | 0 | 500 | 1000
};

export function computeVehicleSpecs() {
  const base = CAR_BY_ID[playerConfig.carId] || CAR_CATALOG[0];

  let aspiration = base.aspiration;
  let maxBoostBar = base.maxBoostBar;
  let aspTorqueMult = 1.0;
  let aspPowerMult = 1.0;
  let redlineBonus = 0;

  if (playerConfig.aspirationMod === 'na_itb') {
    aspiration = 'NA';
    maxBoostBar = 0;
    redlineBonus = 650;
    aspPowerMult = base.aspiration === 'NA' ? 1.14 : 0.88;
    aspTorqueMult = base.aspiration === 'NA' ? 1.08 : 0.82;
  } else if (playerConfig.aspirationMod === 'single_turbo') {
    aspiration = 'TURBO';
    maxBoostBar = Math.max(1.45, base.maxBoostBar + 0.55);
    aspPowerMult = base.aspiration === 'NA' ? 1.42 : 1.22;
    aspTorqueMult = base.aspiration === 'NA' ? 1.48 : 1.26;
  } else if (playerConfig.aspirationMod === 'twin_turbo') {
    aspiration = 'TWIN-TURBO';
    maxBoostBar = Math.max(1.55, base.maxBoostBar + 0.60);
    aspPowerMult = base.aspiration === 'NA' ? 1.46 : 1.25;
    aspTorqueMult = base.aspiration === 'NA' ? 1.50 : 1.28;
  } else if (playerConfig.aspirationMod === 'supercharger') {
    aspiration = 'SUPERCHARGED';
    maxBoostBar = Math.max(1.15, base.maxBoostBar + 0.35);
    aspPowerMult = base.aspiration === 'NA' ? 1.34 : 1.15;
    aspTorqueMult = base.aspiration === 'NA' ? 1.42 : 1.20;
  }

  const stageMult = [1.0, 1.15, 1.32, 1.54][playerConfig.engineStage] || 1.0;
  if (maxBoostBar > 0) {
    maxBoostBar = +(maxBoostBar * [1.0, 1.12, 1.24, 1.38][playerConfig.engineStage]).toFixed(2);
  }

  const redline = Math.min(11500, base.redline + redlineBonus + playerConfig.engineStage * 150);
  const hp = Math.round(base.hp * aspPowerMult * stageMult);
  const torqueNm = Math.round(base.torqueNm * aspTorqueMult * stageMult);

  const drivetrain = playerConfig.drivetrainMod === 'stock' ? base.drivetrain : playerConfig.drivetrainMod;

  const tireGripMult = [0.88, 1.04, 1.18, 1.28, 0.74][playerConfig.tires] || 1.0;
  const suspGripMult = [0.96, 1.04, 1.12, 1.08][playerConfig.suspension] || 1.0;
  const aeroBonus = (playerConfig.spoiler === 'gt' || playerConfig.spoiler === 'timeattack') ? 0.06 : 0;
  const cornerG = +(base.baseGrip * tireGripMult * suspGripMult + aeroBonus).toFixed(2);

  const brakeMult = [0.92, 1.05, 1.18, 1.34][playerConfig.brakes] || 1.0;
  const brakeG = +(base.baseBrake * brakeMult * Math.min(1.18, tireGripMult)).toFixed(2);

  const rideHeight = [0.0, -0.012, -0.024, -0.036][playerConfig.suspension] || 0;
  const rollStiff = [0.095, 0.058, 0.032, 0.025][playerConfig.suspension] || 0.05;

  const numGears = base.gears || 6;
  const ratioScale = playerConfig.gearRatioMode === 'short' ? 1.12 : (playerConfig.gearRatioMode === 'long' ? 0.91 : 1.0);
  const gearRatios = [];
  const firstGear = 3.65;
  const topGear = 0.78;
  for (let g = 1; g <= numGears; g++) {
    const t = (g - 1) / Math.max(1, numGears - 1);
    gearRatios.push(+(firstGear * Math.pow(topGear / firstGear, t) * ratioScale).toFixed(3));
  }

  const aero = getCarAeroParams(base, playerConfig.spoiler);
  const drivetrainEff = drivetrain === 'AWD' ? 0.85 : 0.90;
  // Include drivetrain efficiency & rolling resistance allowance (matches physics.js aeroArea)
  const powerWatts = hp * 745.7 * drivetrainEff * 0.86;
  const physTopSpeedMs = Math.pow((2 * powerWatts) / (1.225 * aero.dragCoeff * aero.area), 1 / 3);
  const gearTopSpeedMs = physTopSpeedMs * (playerConfig.gearRatioMode === 'short' ? 0.91 : (playerConfig.gearRatioMode === 'long' ? 1.06 : 1.0));
  const maxSpeedMs = Math.min(physTopSpeedMs * 1.04, gearTopSpeedMs);
  const topSpeedKmh = Math.round(maxSpeedMs * 3.6);

  const isEV = /Dual-Motor|HyperEV|HyperV8s|Electric/i.test(base.engineCode) && playerConfig.aspirationMod === 'stock';
  const isHybrid = /Hybrid/i.test(base.engineCode);
  const finalDrive = getCarFinalDrive(base);

  const idleRpm = isEV ? 0 : (redline >= 8200 ? 980 : (redline <= 5500 ? 720 : 850));
  const launchStallRpm = isEV
    ? 2200
    : (aspiration === 'NA'
        ? (redline >= 8000 ? 4800 : 3500)
        : (aspiration === 'SUPERCHARGED' ? 3400 : (aspiration === 'TWIN-TURBO' ? 3800 : 4000)));

  const inertiaStageScale = 1 + playerConfig.engineStage * 0.10;
  let baseRevUp = 4400;
  let baseRevDrop = 2500;
  if (isEV) {
    baseRevUp = 8000;
    baseRevDrop = 5200;
  } else if (aspiration === 'NA') {
    baseRevUp = redline >= 8000 ? 6800 : 4400;
    baseRevDrop = redline >= 8000 ? 4200 : 2500;
  } else if (aspiration === 'TWIN-TURBO') {
    baseRevUp = 5400;
    baseRevDrop = 3200;
  } else if (aspiration === 'TURBO') {
    baseRevUp = 4600;
    baseRevDrop = 2800;
  } else if (aspiration === 'SUPERCHARGED') {
    baseRevUp = 5000;
    baseRevDrop = 3100;
  }
  const revUpRate = Math.round(baseRevUp * inertiaStageScale);
  const revDropRate = Math.round(baseRevDrop * inertiaStageScale);

  const spoolRpm = (aspiration === 'NA' || isEV)
    ? 0
    : (aspiration === 'SUPERCHARGED'
        ? 1200
        : (aspiration === 'TWIN-TURBO'
            ? 2250
            : Math.round(redline * (playerConfig.aspirationMod === 'single_turbo' ? 0.46 : 0.42))));
  const spoolRateUp = aspiration === 'SUPERCHARGED' ? 22.0 : (aspiration === 'TWIN-TURBO' ? 3.2 : 1.65);
  const spoolRateDown = aspiration === 'SUPERCHARGED' ? 24.0 : (aspiration === 'TWIN-TURBO' ? 5.5 : 4.8);

  const dynoPoints = [];
  for (let i = 0; i <= 28; i++) {
    const r = 1000 + (i / 28) * (redline - 1000);
    const steadyBoost = (aspiration === 'NA' || isEV || maxBoostBar <= 0)
      ? 1.0
      : (aspiration === 'SUPERCHARGED'
          ? Math.min(1, Math.max(0, (r - 1100) / Math.max(800, redline - 1100)))
          : Math.max(0, Math.min(1, (r - spoolRpm * 0.72) / Math.max(800, redline * (aspiration === 'TWIN-TURBO' ? 0.22 : 0.32)))));
    const d = sampleEngineCurve(r, redline, torqueNm, hp, aspiration, maxBoostBar, steadyBoost, isEV, isHybrid);
    dynoPoints.push({ rpm: Math.round(r), torque: Math.round(d.torqueNm), hp: Math.round(d.hp) });
  }

  const chassisDyn = getCarChassisDynamics(base, playerConfig);

  return {
    base,
    isEV,
    isHybrid,
    aspiration,
    drivetrain,
    hp,
    torqueNm,
    redline,
    idleRpm,
    launchStallRpm,
    revUpRate,
    revDropRate,
    maxBoostBar,
    spoolRpm,
    spoolRateUp,
    spoolRateDown,
    numGears,
    gearRatios,
    finalDrive,
    topSpeedKmh,
    maxSpeedMs,
    cornerG,
    brakeG,
    rideHeight,
    rollStiff,
    nosCap: 100 + playerConfig.engineStage * 15,
    dynoPoints,
    chassisDyn
  };
}

export function sampleEngineCurve(rpm, redline, peakTorqueNm, peakHp, aspiration, maxBoostBar, boostFraction = 1.0, isEV = false, isHybrid = false) {
  const normRpm = Math.max(0, Math.min(1.08, (rpm - 800) / Math.max(1200, redline - 800)));
  let torqueFactor = 0.55;

  if (isEV) {
    torqueFactor = normRpm <= 0.55 ? 0.99 : Math.max(0.45, 0.99 * (0.55 / normRpm));
  } else if (aspiration === 'NA') {
    if (redline >= 7800) {
      const clampedNorm = Math.min(1, normRpm);
      const base = 0.56 + 0.36 * Math.pow(clampedNorm, 0.72);
      const highCam = clampedNorm > 0.50 ? 0.12 * Math.sin(((clampedNorm - 0.50) / 0.50) * Math.PI * 0.90) : 0;
      torqueFactor = base + highCam;
    } else {
      const baseFloor = isHybrid ? 0.80 : 0.64;
      torqueFactor = baseFloor + (1.0 - baseFloor) * Math.sin(Math.pow(Math.min(1, normRpm), 0.68) * Math.PI * 0.88);
    }
  } else if (aspiration === 'SUPERCHARGED') {
    const clampedNorm = Math.min(1, normRpm);
    const naBase = 0.56 + 0.22 * Math.sin(clampedNorm * Math.PI * 0.85);
    const scBoost = 0.30 * boostFraction * (0.58 + 0.42 * Math.min(1, clampedNorm * 1.35));
    const beltDrag = clampedNorm > 0.85 ? (clampedNorm - 0.85) * 0.40 : 0;
    torqueFactor = naBase + scBoost - beltDrag;
  } else {
    const clampedNorm = Math.min(1, normRpm);
    const hybridFill = isHybrid ? 0.16 * (1 - Math.min(1, clampedNorm * 2.0)) : 0;
    const offBoostNa = 0.48 + 0.22 * Math.sin(clampedNorm * Math.PI * 0.85) + hybridFill;
    const topTaper = clampedNorm > 0.86 ? 1.0 - (clampedNorm - 0.86) * 0.75 : 1.0;
    torqueFactor = offBoostNa + 0.46 * boostFraction * topTaper;
  }

  if (rpm > redline) {
    torqueFactor *= Math.max(0.08, 1.0 - ((rpm - redline) / 250));
  }

  const currentTorqueNm = peakTorqueNm * Math.max(0.32, Math.min(1.05, torqueFactor));
  const currentHp = (currentTorqueNm * Math.max(rpm, isEV ? 2500 : 0)) / 7127;
  return { torqueNm: currentTorqueNm, hp: currentHp };
}

/**
 * Maps every vehicle in the catalog to its unique
 * real 3D .GLB vehicle model file.
 */
export function pickRealGLBKey(carDef) {
  return (carDef && carDef.glbKey) || 'ferrari';
}

// Per-GLB forward orientation rotation around Y so every model faces -Z (highway forward)
const GLB_FORWARD_ROT_Y = {
  ferrari:              0,
  ferrari_f40:          Math.PI,
  ferrari_sf90xx:       Math.PI,
  porsche_gt3rs:        Math.PI,
  porsche_turbos:       Math.PI,
  porsche_carrera4s:    Math.PI,
  porsche_718:          Math.PI,
  porsche_918:          Math.PI,
  porsche_930:          Math.PI,
  porsche_mission_r:    Math.PI,
  porsche_917k:         Math.PI,
  sedan:                Math.PI,
  bmw_m3_g80:           0,
  bmw_m4_comp:          Math.PI,
  bmw_m4_csl:           Math.PI,
  bmwm5:                Math.PI,
  bmw_m5_f90:           Math.PI,
  bmw_m8:               Math.PI,
  mercedes_amg_gtr:     Math.PI,
  g63:                  Math.PI,
  mercedes_brabus_g900: Math.PI,
  audi_q3:              Math.PI,
  suv_q7:               Math.PI,
  toyota_supra_a90:     Math.PI,
  toyota_gr86:          Math.PI,
  toyota_grcorolla:     -Math.PI * 0.5,
  toyota_ae86:          0,
  toyota_camry:         Math.PI,
  toyota_rav4:          Math.PI,
  toyota_lc250:         Math.PI,
  gtr:                  Math.PI * 0.5,
  lamborghini:          Math.PI,
  lambo_aventador:      -Math.PI * 0.5,
  lambo_countach:       0,
  mclaren:              Math.PI,
  corvette:             Math.PI,
  ford_mustang:         Math.PI,
  ford_shelby_gt500:    Math.PI,
  dodge_challenger:     Math.PI,
  hyundai_ioniq5n:      Math.PI,
  tesla_model3:         0,
  jeep_wrangler:        Math.PI,
  saloon:               Math.PI,
  xiaomi_yu7:           Math.PI,
  // ---- 38 New Real 3D Vehicles ----
  toyota_corolla_2014:  Math.PI * 0.5,
  honda_prelude_1983:   Math.PI * 0.5,
  mini_countryman_2017: Math.PI * 0.5,
  volvo_v60_polestar:   Math.PI * 0.5,
  volvo_ex30:           Math.PI * 0.5,
  fiat_ducato:          Math.PI * 0.5,
  mercedes_sprinter:    Math.PI * 0.5,
  iveco_daily_2019:     Math.PI * 0.5,
  iveco_daily_1982:     Math.PI * 0.5,
  mitsubishi_delica:    Math.PI * 0.5,
  mazda_titan:          Math.PI * 0.5,
  dacia_duster:         Math.PI * 0.5,
  gmc_hummer_ev:        Math.PI * 0.5,
  hyundai_ioniq5:       Math.PI * 0.5,
  hyundai_tucson:       Math.PI * 0.5,
  nissan_350z:          Math.PI * 0.5,
  nissan_skyline_r32:   Math.PI * 0.5,
  audi_tt_roadster:     Math.PI * 0.5,
  bmw_x4:               Math.PI * 0.5,
  mercedes_sl65_black:  Math.PI * 0.5,
  city_micro_2007:      Math.PI * 0.5,
  urban_hatch_2011:     Math.PI * 0.5,
  classic_wagon_1980:   Math.PI * 0.5,
  ford_f150_raptor:     0,
  honda_civic_typer:    Math.PI,
  vw_golf_mk2:          Math.PI,
  porsche_panamera_st:  Math.PI,
  porsche_taycan:       Math.PI,
  chevy_camaro_ss:      Math.PI,
  mazda_miata_na:       Math.PI,
  nissan_skyline_r34:   0,
  nissan_silvia_s15:    0,
  lambo_centenario:     0,
  bmw_m3_e30:           Math.PI,
  chery_arrizo8:        Math.PI,
  mclaren_720s:         -Math.PI * 0.5,
  bugatti_chiron:       Math.PI * 0.5,
  koenigsegg_jesko:     Math.PI
};

function createRadialGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.36)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function createUnderglowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  // Soft wide halo + bright perimeter skirt ring so glow spills cleanly outside chassis shadow
  const layers = [
    { x: 18, y: 18, w: 220, h: 220, r: 58, blur: 20, alpha: 0.36 },
    { x: 34, y: 30, w: 188, h: 196, r: 46, blur: 14, alpha: 0.68 },
    { x: 46, y: 40, w: 164, h: 176, r: 36, blur: 8,  alpha: 0.95 }
  ];
  for (const l of layers) {
    ctx.save();
    ctx.fillStyle = `rgba(255,255,255,${l.alpha})`;
    ctx.shadowColor = 'rgba(255,255,255,0.95)';
    ctx.shadowBlur = l.blur;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(l.x, l.y, l.w, l.h, l.r);
    } else {
      ctx.rect(l.x, l.y, l.w, l.h);
    }
    ctx.fill();
    ctx.restore();
  }
  return new THREE.CanvasTexture(c);
}

function createContactShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 16, 128, 128, 122);
  g.addColorStop(0.0, 'rgba(0,0,0,0.72)');
  g.addColorStop(0.50, 'rgba(0,0,0,0.44)');
  g.addColorStop(0.78, 'rgba(0,0,0,0.14)');
  g.addColorStop(0.96, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

const smoothedGLBKeys = new Set();

/**
 * Computes crease-aware smooth vertex normals once per cached GLB for faceted meshes
 * (e.g. Porsche 911 Turbo S) while preserving crisp panel seams and sharp creases.
 */
function ensureSmoothNormals(sourceGLB, glbKey) {
  if (!sourceGLB || glbKey !== 'porsche_turbos' || smoothedGLBKeys.has(glbKey)) return;
  smoothedGLBKeys.add(glbKey);

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const creaseCos = 0.72; // ~44 deg crease angle preserves sharp body panel lines

  sourceGLB.traverse(node => {
    if (!node.isMesh || !node.geometry) return;
    const geom = node.geometry;
    const pos = geom.attributes && geom.attributes.position;
    if (!pos || pos.count < 3) return;

    const mats = Array.isArray(node.material) ? node.material : [node.material];
    mats.forEach(m => {
      if (m) {
        m.flatShading = false;
        m.needsUpdate = true;
      }
    });

    if (!geom.boundingBox) geom.computeBoundingBox();
    const extent = geom.boundingBox
      ? Math.max(
          geom.boundingBox.max.x - geom.boundingBox.min.x,
          geom.boundingBox.max.y - geom.boundingBox.min.y,
          geom.boundingBox.max.z - geom.boundingBox.min.z,
          1e-4
        )
      : 1;
    const qs = 25000 / extent;

    const indexAttr = geom.index;
    const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(pos.count / 3);
    if (triCount < 1) return;

    const faceNormX = new Float32Array(triCount);
    const faceNormY = new Float32Array(triCount);
    const faceNormZ = new Float32Array(triCount);
    const unitNormX = new Float32Array(triCount);
    const unitNormY = new Float32Array(triCount);
    const unitNormZ = new Float32Array(triCount);
    const posBuckets = new Map();

    const addRef = (vIdx, triIdx) => {
      const k = `${Math.round(pos.getX(vIdx) * qs)}|${Math.round(pos.getY(vIdx) * qs)}|${Math.round(pos.getZ(vIdx) * qs)}`;
      let list = posBuckets.get(k);
      if (!list) {
        list = [];
        posBuckets.set(k, list);
      }
      list.push(triIdx);
    };

    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      pA.fromBufferAttribute(pos, i0);
      pB.fromBufferAttribute(pos, i1);
      pC.fromBufferAttribute(pos, i2);
      cb.subVectors(pC, pB);
      ab.subVectors(pA, pB);
      cb.cross(ab);
      faceNormX[t] = cb.x;
      faceNormY[t] = cb.y;
      faceNormZ[t] = cb.z;
      const len = cb.length();
      if (len > 1e-12) {
        unitNormX[t] = cb.x / len;
        unitNormY[t] = cb.y / len;
        unitNormZ[t] = cb.z / len;
      }
      addRef(i0, t);
      addRef(i1, t);
      addRef(i2, t);
    }

    const outNorm = new Float32Array(pos.count * 3);
    for (let t = 0; t < triCount; t++) {
      const ux = unitNormX[t];
      const uy = unitNormY[t];
      const uz = unitNormZ[t];
      for (let c = 0; c < 3; c++) {
        const vIdx = indexAttr ? indexAttr.getX(t * 3 + c) : t * 3 + c;
        const k = `${Math.round(pos.getX(vIdx) * qs)}|${Math.round(pos.getY(vIdx) * qs)}|${Math.round(pos.getZ(vIdx) * qs)}`;
        const refs = posBuckets.get(k);
        let ax = 0;
        let ay = 0;
        let az = 0;
        if (refs) {
          for (let r = 0; r < refs.length; r++) {
            const nt = refs[r];
            const dot = ux * unitNormX[nt] + uy * unitNormY[nt] + uz * unitNormZ[nt];
            if (dot >= creaseCos) {
              ax += faceNormX[nt];
              ay += faceNormY[nt];
              az += faceNormZ[nt];
            }
          }
        }
        const alen = Math.hypot(ax, ay, az);
        if (alen > 1e-12) {
          outNorm[vIdx * 3] = ax / alen;
          outNorm[vIdx * 3 + 1] = ay / alen;
          outNorm[vIdx * 3 + 2] = az / alen;
        } else {
          outNorm[vIdx * 3] = ux;
          outNorm[vIdx * 3 + 1] = uy;
          outNorm[vIdx * 3 + 2] = uz;
        }
      }
    }
    geom.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  });
}

const rawBoundsCache = new Map();

/**
 * Normalizes any real 3D .GLB car model to face -Z, sit flush at Y = 0,
 * and match the target vehicle's exact factory length while preserving proportions.
 */
function normalizeRealGLB(modelClone, glbKey, carDef, spacerOffset = 0) {
  // Strip studio floors, flat baked shadow quads, fabric backdrops, dangling badges, and streetlamp posts
  const toRemove = [];
  modelClone.traverse(n => {
    const nm = n.name || '';
    const lnm = nm.toLowerCase();
    if (
      nm === 'Ground' ||
      nm === 'Fabric' ||
      nm === 'Obj_Shadow_Plane' ||
      nm === 'Plane_0' ||
      nm === 'Plane.007_28' ||
      nm === 'Plane.015_62' ||
      nm === 'Object_140' ||
      nm.startsWith('LanternGlass') ||
      (glbKey === 'porsche_930' && (nm === 'Cylinder.002_32' || nm === 'Cylinder.006_20')) ||
      (glbKey === 'gtr' && nm === 'GTR.029') ||
      (lnm.includes('shadow') && lnm.includes('plane'))
    ) {
      toRemove.push(n);
    }
  });
  toRemove.forEach(n => { if (n.parent) n.parent.remove(n); });

  const wrapper = new THREE.Group();
  const scaleGroup = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(modelClone);

  const rotY = GLB_FORWARD_ROT_Y[glbKey] !== undefined ? GLB_FORWARD_ROT_Y[glbKey] : Math.PI;
  inner.rotation.y = rotY;
  scaleGroup.add(inner);
  wrapper.add(scaleGroup);

  let cached = rawBoundsCache.get(glbKey);
  if (!cached) {
    wrapper.updateMatrixWorld(true);
    // Measure precise mesh/tire vertices once per GLB so rotated round tires sit flush with zero air gap
    const box = new THREE.Box3().setFromObject(wrapper, true);
    const size = new THREE.Vector3();
    box.getSize(size);

    // If width > length after initial rotation, rotate 90 degrees so length is along Z
    let extraRotY = 0;
    if (size.x > size.z * 1.15) {
      extraRotY = Math.PI * 0.5;
      inner.rotation.y = rotY + extraRotY;
      wrapper.updateMatrixWorld(true);
      box.setFromObject(wrapper, true);
      box.getSize(size);
    }

    const rawSteerBox = new THREE.Box3();
    modelClone.traverse(n => {
      if (!n.isMesh) return;
      const mName = Array.isArray(n.material)
        ? n.material.map(m => (m && m.name) || '').join(' ')
        : ((n.material && n.material.name) || '');
      const tag = ((n.name || '') + ' ' + mName).toLowerCase();
      if (/steer|volant/.test(tag)) {
        rawSteerBox.expandByObject(n, true);
      }
    });

    cached = {
      extraRotY,
      rawMin: box.min.clone(),
      rawMax: box.max.clone(),
      rawSize: size.clone(),
      hasSteer: !rawSteerBox.isEmpty(),
      rawSteerMin: rawSteerBox.isEmpty() ? null : rawSteerBox.min.clone(),
      rawSteerMax: rawSteerBox.isEmpty() ? null : rawSteerBox.max.clone()
    };
    rawBoundsCache.set(glbKey, cached);
  } else {
    inner.rotation.y = rotY + cached.extraRotY;
  }

  // Uniformly scale to target car length while keeping true-to-life proportions (supports 0.01x cm-exported GLBs)
  const targetLen = carDef.length || 4.55;
  const uniformScale = targetLen / Math.max(cached.rawSize.z, 1e-6);

  // Subtle proportion tailoring (e.g. compact hatchback vs long wagon vs wide track)
  let heightAdjust = carDef.heightScale || 1.0;
  let widthAdjust = (carDef.widthScale || 1.0) + (spacerOffset * 0.35);
  if (glbKey === 'suv_q7' && !carDef.heightScale) {
    if (carDef.chassis === 'hatch') {
      heightAdjust = 0.85;
      widthAdjust *= 0.94;
    } else if (carDef.chassis === 'wagon') {
      heightAdjust = 0.83;
    }
  }

  const sx = uniformScale * widthAdjust;
  const sy = uniformScale * heightAdjust;
  const sz = uniformScale;

  scaleGroup.scale.set(sx, sy, sz);
  scaleGroup.position.set(
    -((cached.rawMin.x + cached.rawMax.x) * 0.5) * sx,
    -cached.rawMin.y * sy,
    -((cached.rawMin.z + cached.rawMax.z) * 0.5) * sz
  );
  wrapper.updateMatrixWorld(true);

  modelClone.traverse(n => {
    if (n.isMesh && !/wheel|steer/i.test(n.name || '')) {
      n.updateMatrix();
      n.matrixAutoUpdate = false;
    }
  });

  const finalSize = new THREE.Vector3(
    cached.rawSize.x * sx,
    cached.rawSize.y * sy,
    cached.rawSize.z * sz
  );

  let steerBox = null;
  if (cached.hasSteer && cached.rawSteerMin && cached.rawSteerMax) {
    steerBox = new THREE.Box3(
      new THREE.Vector3(
        cached.rawSteerMin.x * sx + scaleGroup.position.x,
        cached.rawSteerMin.y * sy + scaleGroup.position.y,
        cached.rawSteerMin.z * sz + scaleGroup.position.z
      ),
      new THREE.Vector3(
        cached.rawSteerMax.x * sx + scaleGroup.position.x,
        cached.rawSteerMax.y * sy + scaleGroup.position.y,
        cached.rawSteerMax.z * sz + scaleGroup.position.z
      )
    );
  }

  return { group: wrapper, size: finalSize, steerBox };
}

/**
 * Traverses a real 3D .GLB car model and binds the user's custom Body Paint,
 * Two-Tone Accent/Carbon Hood & Roof, Window Glass Tint, Alloy Rim Color, and Brake Caliper Color.
 */
function applyCustomMaterialsToGLB(modelClone, glbKey, mats, twoTone, castShadow = false) {
  const { bodyMat, accentMat, glassMat, rimMat, calMat, matCarbon, brakeMat } = mats;

  modelClone.traverse(node => {
    if (!node.isMesh || !node.material) return;
    node.castShadow = !!castShadow;
    node.receiveShadow = false;

    const nName = (node.name || '').toLowerCase();
    const applyToSingleMat = origMat => {
      const mName = ((origMat && origMat.name) || '').toLowerCase();
      const hasDiffuseTex = !!(origMat && origMat.map);
      const isTransparentCoat = !!(origMat && origMat.transparent && origMat.opacity < 0.95);

      // 1. Primary Body Paint (protect textured atlases/badges/liveries from flat overwrite)
      if (mName.startsWith('paint 2') && !hasDiffuseTex) {
        return twoTone ? accentMat : bodyMat;
      }

      const isPalettePaint =
        (glbKey === 'toyota_supra_a90' && nName.startsWith('paint_') && mName === 'palettematerial003') ||
        (glbKey === 'hyundai_ioniq5n' && nName.includes('paint_geo') && !nName.includes('red_paint') && mName === 'palettematerial004');

      const isPaint =
        isPalettePaint ||
        (!hasDiffuseTex &&
         !isTransparentCoat &&
         (nName === 'body' ||
          mName === 'body' ||
          mName === 'body_color' ||
          mName === 'paint' ||
          mName === 'coat' ||
          mName === 'bodycolor' ||
          mName === 'new_material' ||
          mName === 'mat8' ||
          mName === 'sennapaint' ||
          mName === 'sennapaintmain' ||
          mName === 'bodypaint.001' ||
          mName === 'hoodpainttextured1mtl' ||
          mName === 'meshesbody151mtl' ||
          mName === 'm4xnme_paint' ||
          mName === 'bm_carpaint_max1' ||
          mName === 'mt_body' ||
          mName === 'mt_mirrorcover' ||
          mName === 'primary.003' ||
          mName === 'color_2' ||
          mName === 'car_paint' ||
          mName === 'tdummy_material_0_085' ||
          mName === 'rtmi_1203070001_002' ||
          mName === 'jmi_1355060001_004' ||
          mName === 'mmat_gallardo_base1' ||
          mName === 'material.012' ||
          mName === 'body_alt' ||
          mName === 'body_alt_2' ||
          mName === 'body_mirror' ||
          mName === 'f-150_paint' ||
          mName === 'body01id9491mtl' ||
          mName === 'paintid9490011mtl' ||
          mName === 'porsche_panamerasportturismorewardrecycled_2021paint_material' ||
          mName === 'por_taycan_paint' ||
          mName === 'cchevrolet_camaross_2016paint_material1' ||
          mName === 'paint-0' ||
          mName === 'bmw_e30_m3_paint' ||
          mName.startsWith('paint 1') ||
          (glbKey === 'ferrari_f40' && mName === 'material') ||
          (glbKey === 'suv_q7' && mName === 'material') ||
          (glbKey === 'xiaomi_yu7' && mName === 'carpaint') ||
          mName.includes('carpaint') ||
          mName.includes('car_paint') ||
          mName.includes('paint_material') ||
          mName.includes('body_paint') ||
          mName.includes('coloured_material')));

      if (isPaint && !mName.includes('black') && !mName.includes('secondary') && !mName.includes('trim') && !mName.includes('caliper')) {
        if (twoTone && (nName.includes('hood') || nName.includes('roof') || nName.includes('bonnet'))) {
          return accentMat;
        }
        return bodyMat;
      }

      // 2. Window Glass (excluding headlight/taillight lenses and screens)
      const isPaletteGlass =
        (glbKey === 'toyota_supra_a90' && mName === 'palettematerial001') ||
        (glbKey === 'hyundai_ioniq5n' && mName === 'palettematerial002');

      const isWindow =
        isPaletteGlass ||
        (glbKey === 'ford_mustang' && mName === 'glass_clear' && !nName.includes('headlight') && !nName.includes('tailight') && !nName.includes('bumper') && !nName.includes('cylinder')) ||
        ((nName === 'glass' ||
          mName === 'glass_gray' ||
          mName === 'glass' ||
          mName === 'glass_18' ||
          mName === 'glass_d' ||
          mName === 'glass.002' ||
          mName === 'glass.003' ||
          mName === 'dark_glass' ||
          mName === 'frost_glass' ||
          mName === 'window' ||
          mName === 'windows' ||
          mName === 'window1mtl' ||
          mName === 'rearleftdoorwindow1mtl' ||
          mName === 'mesheswindows1mtl' ||
          mName === 'bm_glass_windowfront_low1' ||
          mName === 'window_black' ||
          mName === 'window_glass' ||
          mName === 'front_glass' ||
          mName === 'tinted_glass' ||
          mName === 'f40_window' ||
          mName === 'f40_window.001' ||
          mName === 'f40_glass' ||
          mName === 'vidiro' ||
          mName === 'vidrio2' ||
          mName === 'vidrionegro' ||
          mName === 'mat17' ||
          mName === 'senna_glass' ||
          mName === 'd_glass' ||
          mName === 'rtmi_glass1' ||
          mName === 'mt_windscreens' ||
          mName === 'mt_glass_translucent' ||
          mName === 'body_glass' ||
          mName === 'glass_parts' ||
          mName === 'windshieldid1330011mtl' ||
          mName === 'windshield' ||
          mName === 'porsche_panamerasportturismorewardrecycled_2021window_material' ||
          mName === 'generic_windows_2' ||
          mName === 'cchevrolet_camaross_2016window_material1' ||
          mName === 'glass-0' ||
          mName === 'glass-1' ||
          mName === 'glass-2' ||
          mName === 'jeskovehicle_exterior_mm_windows1' ||
          mName === 'glass_blask' ||
          mName === 'car_windows.etc.png' ||
          mName === 'マテリアル.037' ||
          mName === 'マテリアル.653' ||
          mName.startsWith('extwindowsglass') ||
          mName.startsWith('intwindows') ||
          mName.startsWith('m4xnme_glassclear') ||
          mName.includes('untitledmat_glass') ||
          mName.includes('window_material') ||
          mName.includes('mmat_glass') ||
          mName.includes('twixer_992_glass.002')) &&
         !nName.includes('headlight') &&
         !mName.includes('light') &&
         !mName.includes('red') &&
         !mName.includes('amber') &&
         !mName.includes('screen') &&
         !mName.includes('int'));

      if (isWindow) {
        return glassMat;
      }

      // 3. Alloy Rims (protect combined tire+rim UV atlases via !hasDiffuseTex so rubber stays dark)
      const isDedicatedRim =
        (glbKey === 'toyota_gr86' && nName.includes('_rim_')) ||
        (glbKey === 'ford_shelby_gt500' && mName === 'glossblack' && nName.includes('gt500.wheel.')) ||
        (glbKey === 'ford_mustang' && nName.includes('frdperofrmcrim') && (mName === 'material_205' || mName.startsWith('aluminium_clean')));

      const isRim =
        isDedicatedRim ||
        (!hasDiffuseTex &&
         (nName.startsWith('rim_') ||
          mName === '930_rim' ||
          mName === 'wheel_rim' ||
          mName === 'gt4_rimface' ||
          mName === 'carrera4s_rimface' ||
          mName === 'mat22' ||
          mName === 'alum' ||
          mName === 'rim1' ||
          mName === 'rim2' ||
          mName === 'mt_alloywheels' ||
          mName === 'meshesm8rim1mtl' ||
          mName === 'meshesm8rim0011mtl' ||
          mName === 'bm_rim_main_max1' ||
          mName === 'bm_rim_secondary_max1' ||
          mName === 'ao_chrome_rim' ||
          mName === 'wheelcolor1mtl' ||
          mName === 'yu7rim_c1' ||
          mName === 'f40_rrims' ||
          mName === 'rim' ||
          mName === 'rims' ||
          mName === 'rim_black' ||
          mName === 'rim_metal' ||
          mName === 'rim_dark' ||
          mName === 'rim_machined' ||
          mName === 'rim_aero' ||
          mName === 'rim_gray' ||
          mName === 'rim_white' ||
          mName === 'rim_steel' ||
          mName === 'rim_plastic' ||
          mName === 'steel_wheel' ||
          mName === 'f-150_rim' ||
          mName === 'f-150_rim_1' ||
          mName === 'rimid18260041mtl' ||
          mName === 'porsche_panamerasportturismorewardrecycled_2021_wheel4a_3d_3dwheel8a_material' ||
          mName === 'por_taycan_wheel' ||
          mName === 'cchevrolet_camaross_2016_wheel1a_3d_3dwheel1a_material1' ||
          mName === 'bmw_e30_m3_rim' ||
          mName === 'jeskovehicle_exterior_mm_wheel1' ||
          mName.includes('wheels_chrome')));

      if (isRim) {
        return rimMat;
      }

      // 4. Brake Calipers
      const isCaliper =
        nName === 'brake' ||
        nName === 'brakes' ||
        mName === 'brake' ||
        mName === 'caliper' ||
        mName === 'calipers' ||
        mName === 'calliper' ||
        mName === 'caliper1mtl' ||
        mName === 'calliperpaintrl1mtl' ||
        mName === 'brake_caliper' ||
        mName === 'caliperid18260061mtl' ||
        mName === 'caliper-paint' ||
        mName === 'brembo_calipers' ||
        mName === 'mt_brakecaliper' ||
        mName === 'calip_1' ||
        mName === 'calip_2' ||
        mName === 'f40_mechanics.001' ||
        mName.includes('callipera') ||
        mName.includes('amdb11_caliper') ||
        mName.includes('tire_brake');

      if (isCaliper) {
        return calMat;
      }

      // 5. Taillights / Brakelights
      if (
        nName === 'lights_red' ||
        mName === 'taillight_glass' ||
        mName === 'taillight' ||
        mName === 'redglass' ||
        mName === 'rearlight' ||
        mName === 'super_brakelight' ||
        mName.includes('brakelight')
      ) {
        return brakeMat;
      }

      // 6. Carbon Fiber Trim (preserve textured meshes unless explicitly untextured carbon trim)
      if (!hasDiffuseTex && mName.includes('carbon')) {
        return twoTone ? accentMat : matCarbon;
      }

      origMat.envMapIntensity = 1.38;
      return origMat;
    };

    if (Array.isArray(node.material)) {
      node.material = node.material.map(applyToSingleMat);
    } else {
      node.material = applyToSingleMat(node.material);
    }
  });
}

export function createVehicleManager(scene, assets) {
  const playerRoot = new THREE.Group();
  const playerChassis = new THREE.Group();
  playerRoot.add(playerChassis);
  scene.add(playerRoot);

  // Clear cached bounds when assets.js evicts a GLB from the LRU cache
  if (assets.onEvict) {
    assets.onEvict(key => {
      rawBoundsCache.delete(key);
      smoothedGLBKeys.delete(key);
    });
  }

  let qualitySettings = {
    useClearcoat: true,
    doubleSidePaint: false
  };

  function setQualitySettings(q = {}) {
    if (typeof q.useClearcoat === 'boolean') qualitySettings.useClearcoat = q.useClearcoat;
    if (typeof q.doubleSidePaint === 'boolean') qualitySettings.doubleSidePaint = q.doubleSidePaint;
  }

  const radialGlowTex = createRadialGlowTexture();
  const underglowTex = createUnderglowTexture();
  const contactShadowTex = createContactShadowTexture();

  const matCarbon = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    map: assets.textures.carbonColor || null,
    normalMap: assets.textures.carbonNormal || null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.24,
    metalness: 0.36,
    envMapIntensity: 1.25,
    side: THREE.FrontSide
  });

  const matChrome = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.08,
    metalness: 0.96,
    envMapIntensity: 1.5,
    side: THREE.FrontSide
  });

  const matDarkTrim = new THREE.MeshStandardMaterial({
    color: 0x12161f,
    roughness: 0.48,
    metalness: 0.35,
    side: THREE.FrontSide
  });

  const sharedMatsSet = new Set([matCarbon, matChrome, matDarkTrim]);

  let currentPlayerHandle = null;
  let playerWheels = [];
  let playerFrontSteerNodes = [];
  let playerNosFlames = [];
  let playerBrakeLightMat = null;
  let playerSteeringWheel = null;
  let zpdLightbarMeshes = [];
  let playerGlassMat = null;
  let playerBaseGlassOpacity = 0.68;
  let playerCollisionBounds = null;
  let playerCamAnchors = {
    hood: { x: 0, y: 1.28, z: -0.95, lookY: 1.10 },
    cockpit: { x: -0.35, y: 1.12, z: -0.05, lookY: 1.01 }
  };

  function applyPaintParams(mat, hexColor, finish) {
    if (!mat || mat === matCarbon) return;
    mat.color.set(hexColor);
    const isPhysical = !!mat.isMeshPhysicalMaterial;
    if (finish === 'chrome') {
      mat.roughness = 0.04; mat.metalness = 0.99; mat.envMapIntensity = 1.75;
      if (isPhysical) { mat.clearcoat = 1.0; mat.clearcoatRoughness = 0.02; mat.sheen = 0.0; }
    } else if (finish === 'matte') {
      mat.roughness = 0.52; mat.metalness = 0.22; mat.envMapIntensity = 1.15;
      if (isPhysical) { mat.clearcoat = 0.08; mat.clearcoatRoughness = 0.42; mat.sheen = 0.0; }
    } else {
      mat.roughness = finish === 'metallic' ? 0.16 : (finish === 'pearl' ? 0.12 : 0.10);
      mat.metalness = finish === 'metallic' ? 0.82 : (finish === 'pearl' ? 0.58 : 0.25);
      mat.envMapIntensity = 1.50;
      if (isPhysical) {
        mat.clearcoat = 1.0;
        mat.clearcoatRoughness = finish === 'pearl' ? 0.03 : 0.045;
        mat.sheen = finish === 'pearl' ? 0.45 : 0.0;
      }
    }
    mat.needsUpdate = true;
  }

  function makeBodyPaintMat(hexColor, finish) {
    if (finish === 'carbon') return matCarbon;
    const side = qualitySettings.doubleSidePaint ? THREE.DoubleSide : THREE.FrontSide;
    if (!qualitySettings.useClearcoat) {
      const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(hexColor), side });
      applyPaintParams(m, hexColor, finish);
      return m;
    }
    const m = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(hexColor), side });
    applyPaintParams(m, hexColor, finish);
    return m;
  }

  const GLASS_TINTS = {
    clear: { color: 0x1e293b, opacity: 0.40 },
    smoke: { color: 0x0d1526, opacity: 0.68 },
    limo:  { color: 0x050811, opacity: 0.88 },
    blue:  { color: 0x0c4a6e, opacity: 0.62 }
  };

  function makeWindowGlassMat(tint) {
    const cfg = GLASS_TINTS[tint] || GLASS_TINTS.smoke;
    return new THREE.MeshStandardMaterial({
      color: cfg.color,
      roughness: 0.06,
      metalness: 0.25,
      transparent: true,
      opacity: cfg.opacity,
      envMapIntensity: 1.45,
      side: THREE.DoubleSide
    });
  }

  const RIM_COLORS = {
    silver: 0xe2e8f0,
    gold:   0xeab308,
    black:  0x141820,
    bronze: 0x9a5b2c,
    chrome: 0xffffff
  };

  function disposeCarInstance(handle) {
    if (!handle) return;
    if (handle.ownedGeos) {
      for (let i = 0; i < handle.ownedGeos.length; i++) handle.ownedGeos[i].dispose();
      handle.ownedGeos.length = 0;
    }
    if (handle.ownedMats) {
      for (let i = 0; i < handle.ownedMats.length; i++) {
        const m = handle.ownedMats[i];
        if (m && !sharedMatsSet.has(m)) m.dispose();
      }
      handle.ownedMats.length = 0;
    }
  }

  function updateCarMaterialsInPlace(handle, cfg) {
    if (!handle || !handle.mats) return false;
    const { bodyMat, accentMat, glassMat, rimMat, calMat, ugMat, ugMesh } = handle.mats;
    // Switching to/from carbon or livery requires a structural rebuild
    if ((cfg.finish === 'carbon') !== (bodyMat === matCarbon)) return false;
    if (handle.lastLivery !== cfg.livery) return false;

    applyPaintParams(bodyMat, cfg.paint, cfg.finish);
    applyPaintParams(accentMat, cfg.accentColor, cfg.finish === 'matte' ? 'matte' : 'metallic');

    if (glassMat) {
      const gc = GLASS_TINTS[cfg.windowTint] || GLASS_TINTS.smoke;
      glassMat.color.setHex(gc.color);
      glassMat.opacity = gc.opacity;
      if (handle === currentPlayerHandle) playerBaseGlassOpacity = gc.opacity;
    }
    if (rimMat) {
      rimMat.color.setHex(RIM_COLORS[cfg.rims] || 0xe2e8f0);
      rimMat.roughness = cfg.rims === 'chrome' ? 0.06 : 0.18;
      rimMat.metalness = cfg.rims === 'chrome' ? 0.98 : 0.88;
    }
    if (calMat) {
      calMat.color.set(cfg.caliperColor);
    }
    if (ugMesh && ugMat) {
      if (cfg.underglow && cfg.underglow !== 'none') {
        ugMesh.visible = true;
        ugMat.color.set(cfg.underglow);
      } else {
        ugMesh.visible = false;
      }
    }
    return true;
  }

  function buildCarModel(carDef, overrideOpts = null, castShadow = true) {
    const useStock = overrideOpts !== null;
    const specs = computeVehicleSpecs();
    const cfg = useStock
      ? {
          paint: overrideOpts.paint || carDef.defaultColor,
          accentColor: '#111827',
          finish: 'gloss',
          windowTint: 'smoke',
          headlightColor: '#fff5d6',
          rims: 'silver',
          caliperColor: '#ef4444',
          camberDeg: 0,
          spacerOffset: 0,
          spoiler: 'none',
          roofAcc: 'none',
          underglow: 'none',
          livery: 'none'
        }
      : playerConfig;
    const rh = useStock ? 0 : specs.rideHeight;

    const root = new THREE.Group();
    const wheels = [];
    const frontSteer = [];
    const ownedGeos = [];
    const ownedMats = [];
    const trackGeo = g => { ownedGeos.push(g); return g; };
    const trackMat = m => { if (m && !sharedMatsSet.has(m)) ownedMats.push(m); return m; };
    let steeringWheel = null;

    const bodyMat = trackMat(makeBodyPaintMat(cfg.paint, cfg.finish));
    const accentMat = trackMat(makeBodyPaintMat(cfg.accentColor, cfg.finish === 'matte' ? 'matte' : 'metallic'));
    const glassMat = trackMat(makeWindowGlassMat(cfg.windowTint));

    const rimMat = trackMat(new THREE.MeshStandardMaterial({
      color: RIM_COLORS[cfg.rims] || 0xe2e8f0,
      roughness: cfg.rims === 'chrome' ? 0.06 : 0.18,
      metalness: cfg.rims === 'chrome' ? 0.98 : 0.88,
      envMapIntensity: 1.4
    }));
    const calMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color(cfg.caliperColor),
      roughness: 0.25,
      metalness: 0.5
    }));
    const hlGlowMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color(cfg.headlightColor),
      emissive: new THREE.Color(cfg.headlightColor),
      emissiveIntensity: 3.2,
      roughness: 0.1
    }));
    const brakeMat = trackMat(new THREE.MeshStandardMaterial({
      color: 0xff1e1e,
      emissive: 0xff1111,
      emissiveIntensity: 2.2,
      roughness: 0.15
    }));

    const glbKey = pickRealGLBKey(carDef);
    let sourceGLB = assets.models[glbKey];
    let pending = null;

    let carSize = new THREE.Vector3(carDef.width || 1.92, 1.38, carDef.length || 4.55);
    let steerBox = null;
    const settleY = -0.008;
    const yOffset = (useStock ? 0 : rh) + settleY;

    if (!sourceGLB) {
      if (assets.ensureGLBModel && !(assets.isGLBFailed && assets.isGLBFailed(glbKey))) {
        pending = assets.ensureGLBModel(glbKey);
        if (!useStock && castShadow) {
          const expectedCarId = playerConfig.carId;
          pending.then(loaded => {
            if (loaded && playerConfig.carId === expectedCarId) {
              rebuildPlayerCar();
            }
          });
        }
        if (!castShadow) {
          return { group: root, root, pending, wheels, frontSteer, steeringWheel, brakeMat, glassMat, carSize, glbKey, steerBox, yOffset, flames: [], lightbarPair: [] };
        }
      }
      sourceGLB = assets.models.sedan || assets.models.ferrari;
    }

    const camberRad = (cfg.camberDeg * Math.PI) / 180;

    if (sourceGLB) {
      ensureSmoothNormals(sourceGLB, glbKey);
      const modelClone = sourceGLB.clone(true);
      applyCustomMaterialsToGLB(
        modelClone,
        glbKey,
        { bodyMat, accentMat, glassMat, rimMat, calMat, matCarbon, brakeMat },
        cfg.livery === 'twotone',
        castShadow
      );

      const norm = normalizeRealGLB(modelClone, glbKey, carDef, cfg.spacerOffset);
      carSize = norm.size;
      steerBox = norm.steerBox;
      norm.group.position.y = yOffset;
      root.add(norm.group);

      // Hook up wheel & steering nodes if present on the GLB
      ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].forEach(wName => {
        const wNode = modelClone.getObjectByName(wName);
        if (wNode) {
          wNode.rotation.order = 'YXZ';
          const isLeft = wName.endsWith('l');
          wNode.rotation.z = isLeft ? -camberRad : camberRad;
          wheels.push({ node: wNode, axis: 'x', dir: 1 });
          if (wName === 'wheel_fl' || wName === 'wheel_fr') {
            frontSteer.push({ node: wNode, axis: 'y', baseRot: 0 });
          }
        }
      });
      steeringWheel = modelClone.getObjectByName('steering_wheel');
    }

    const rearZ = carSize.z * 0.485;

    // Downward body surface raycaster so wings & roof accessories anchor flush to curved canopies & factory decks
    let _surfaceRayMeshes = null;
    const _downRC = new THREE.Raycaster();
    const _downOrigin = new THREE.Vector3();
    const _downDir = new THREE.Vector3(0, -1, 0);
    function sampleBodyTopY(x, z, fallbackY, minAllowedY = 0.25) {
      if (!_surfaceRayMeshes) {
        root.updateMatrixWorld(true);
        _surfaceRayMeshes = [];
        root.traverse(n => {
          if (n.isMesh && n.visible && !n.userData.isRayIgnore) _surfaceRayMeshes.push(n);
        });
      }
      if (!_surfaceRayMeshes.length) return fallbackY;
      _downOrigin.set(x, carSize.y + 0.8 + yOffset, z);
      _downRC.set(_downOrigin, _downDir);
      _downRC.far = carSize.y + 1.2;
      const hits = _downRC.intersectObjects(_surfaceRayMeshes, false);
      for (let i = 0; i < hits.length; i++) {
        const hy = hits[i].point.y;
        if (hy >= minAllowedY && hy <= carSize.y + 0.15 + yOffset) return hy;
      }
      return fallbackY;
    }

    // ---- OPTIONAL CUSTOM REAR AERO WING (Only when explicitly added by player!) ----
    const activeWing = cfg.spoiler;
    const isHighDeckGLB = (
      glbKey === 'suv_q7' ||
      glbKey === 'g63' ||
      glbKey === 'mercedes_brabus_g900' ||
      glbKey === 'audi_q3' ||
      glbKey === 'jeep_wrangler' ||
      glbKey === 'xiaomi_yu7' ||
      glbKey === 'toyota_rav4' ||
      glbKey === 'toyota_lc250' ||
      glbKey === 'toyota_grcorolla' ||
      glbKey === 'hyundai_ioniq5n' ||
      glbKey === 'hyundai_ioniq5' ||
      glbKey === 'fiat_ducato' ||
      glbKey === 'mercedes_sprinter' ||
      glbKey === 'iveco_daily_2019' ||
      glbKey === 'iveco_daily_1982' ||
      glbKey === 'mitsubishi_delica' ||
      glbKey === 'mazda_titan' ||
      glbKey === 'ford_f150_raptor' ||
      glbKey === 'gmc_hummer_ev' ||
      glbKey === 'dacia_duster' ||
      glbKey === 'hyundai_tucson' ||
      glbKey === 'mini_countryman_2017' ||
      glbKey === 'volvo_ex30' ||
      glbKey === 'volvo_v60_polestar' ||
      glbKey === 'classic_wagon_1980' ||
      glbKey === 'porsche_panamera_st' ||
      glbKey === 'bmw_x4' ||
      glbKey === 'vw_golf_mk2' ||
      glbKey === 'city_micro_2007' ||
      glbKey === 'urban_hatch_2011'
    );
    const baseDeckY = (isHighDeckGLB ? carSize.y * 0.94 : carSize.y * 0.68) + yOffset;
    const HAS_FACTORY_WING = (
      glbKey === 'ferrari_f40' ||
      glbKey === 'porsche_gt3rs' ||
      glbKey === 'mclaren' ||
      glbKey === 'lambo_countach' ||
      glbKey === 'porsche_917k' ||
      glbKey === 'porsche_mission_r' ||
      glbKey === 'mercedes_amg_gtr'
    );

    if (activeWing === 'lip') {
      const lipZ = rearZ - 0.14;
      const lipDeckY = sampleBodyTopY(0, lipZ, baseDeckY, carSize.y * 0.35 + yOffset);
      const lip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(carSize.x * 0.72, 0.03, 0.08)), matCarbon);
      lip.position.set(0, lipDeckY + 0.015, lipZ);
      lip.rotation.x = -0.22;
      root.add(lip);
    } else if (activeWing === 'gt' || activeWing === 'timeattack') {
      const isTA = activeWing === 'timeattack';
      const wingRise = isTA ? (HAS_FACTORY_WING ? 0.14 : 0.20) : (HAS_FACTORY_WING ? 0.11 : 0.15);
      const wingZ = rearZ - (HAS_FACTORY_WING ? 0.28 : 0.18);
      const strutX = Math.min(0.36, carSize.x * 0.22);
      const hitL = sampleBodyTopY(-strutX, wingZ, baseDeckY, carSize.y * 0.35 + yOffset);
      const hitR = sampleBodyTopY(strutX, wingZ, baseDeckY, carSize.y * 0.35 + yOffset);
      const hitC = sampleBodyTopY(0, wingZ, baseDeckY, carSize.y * 0.35 + yOffset);
      const anchorDeckY = HAS_FACTORY_WING
        ? Math.max(hitL, hitR, hitC, carSize.y * 0.72 + yOffset)
        : Math.max(hitL, hitR, hitC);
      const wingY = anchorDeckY + wingRise;
      const wingW = carSize.x * (isTA ? 0.86 : 0.76);

      const blade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wingW, 0.022, isTA ? 0.17 : 0.13)), matCarbon);
      blade.position.set(0, wingY, wingZ);
      blade.rotation.x = -0.10;
      blade.castShadow = !!castShadow;
      root.add(blade);

      const epGeo = trackGeo(new THREE.BoxGeometry(0.014, isTA ? 0.10 : 0.07, isTA ? 0.19 : 0.15));
      [-wingW * 0.5, wingW * 0.5].forEach(ex => {
        const ep = new THREE.Mesh(epGeo, matCarbon);
        ep.position.set(ex, wingY - 0.01, wingZ);
        root.add(ep);
      });

      [-strutX, strutX].forEach((sx, idx) => {
        const sBaseY = Math.min(anchorDeckY, idx === 0 ? hitL : hitR) - 0.015;
        const sH = Math.max(0.06, wingY - sBaseY);
        const strut = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.018, sH, 0.065)), matDarkTrim);
        strut.position.set(sx, sBaseY + sH * 0.5, wingZ + 0.01);
        strut.rotation.x = 0.08;
        root.add(strut);
      });
    }

    // ---- CUSTOM ROOF ACCESSORIES (anchored flush to actual raycast canopy/roof Y) ----
    const lightbarPair = [];
    if (cfg.roofAcc === 'scoop') {
      const sZ = -0.05;
      const roofY = sampleBodyTopY(0, sZ, carSize.y + yOffset, carSize.y * 0.55 + yOffset);
      const rScoop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.06, 0.36)), matCarbon);
      rScoop.position.set(0, roofY + 0.022, sZ);
      root.add(rScoop);
    } else if (cfg.roofAcc === 'box') {
      const bZ = 0.10;
      const roofY = sampleBodyTopY(0, bZ, carSize.y + yOffset, carSize.y * 0.55 + yOffset);
      const rBox = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(carSize.x * 0.38, 0.17, carSize.z * 0.34)), matCarbon);
      rBox.position.set(0, roofY + 0.082, bZ);
      rBox.castShadow = !!castShadow;
      root.add(rBox);
      [-0.22, 0.22].forEach(rx => {
        const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.035, 0.045, carSize.z * 0.26)), matDarkTrim);
        rail.position.set(rx, roofY + 0.005, bZ);
        root.add(rail);
      });
    } else if (cfg.roofAcc === 'zpd') {
      const barZ = 0.02;
      const roofC = sampleBodyTopY(0, barZ, carSize.y + yOffset, carSize.y * 0.55 + yOffset);
      const roofL = sampleBodyTopY(-0.30, barZ, roofC, carSize.y * 0.45 + yOffset);
      const roofR = sampleBodyTopY(0.30, barZ, roofC, carSize.y * 0.45 + yOffset);
      const barBaseY = Math.max(roofC, Math.min(roofL, roofR) + 0.03) + 0.028;

      // Dark anodized base rail & mounting feet spanning down flush onto curved canopies
      const barW = Math.min(0.92, carSize.x * 0.48);
      const baseRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(barW, 0.018, 0.165)), matDarkTrim);
      baseRail.position.set(0, barBaseY - 0.012, barZ);
      root.add(baseRail);

      [-barW * 0.34, barW * 0.34].forEach((fx, idx) => {
        const fSurfaceY = (idx === 0 ? roofL : roofR) - 0.018;
        const fH = Math.max(0.03, (barBaseY - 0.01) - fSurfaceY);
        const foot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, fH, 0.12)), matDarkTrim);
        foot.position.set(fx, fSurfaceY + fH * 0.5, barZ);
        root.add(foot);
      });

      // Center opaque housing pod + chrome dividers
      const pod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.062, 0.17)), matDarkTrim);
      pod.position.set(0, barBaseY + 0.024, barZ);
      root.add(pod);

      // Saturated Red & Royal Blue beacons (avoid ACES blowout to cyan/orange)
      const rMat = trackMat(new THREE.MeshStandardMaterial({
        color: 0xcc1111,
        emissive: 0xee0000,
        emissiveIntensity: 1.85,
        roughness: 0.14,
        metalness: 0.15
      }));
      const bMat = trackMat(new THREE.MeshStandardMaterial({
        color: 0x1144dd,
        emissive: 0x0044ff,
        emissiveIntensity: 1.85,
        roughness: 0.14,
        metalness: 0.15
      }));
      const lensW = (barW - 0.16) * 0.5;
      const lensGeo = trackGeo(new THREE.BoxGeometry(lensW, 0.056, 0.155));
      const rBar = new THREE.Mesh(lensGeo, rMat);
      const bBar = new THREE.Mesh(lensGeo, bMat);
      rBar.position.set(-(0.075 + lensW * 0.5), barBaseY + 0.023, barZ);
      bBar.position.set(+(0.075 + lensW * 0.5), barBaseY + 0.023, barZ);
      root.add(rBar, bBar);

      const capGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.058, 0.162));
      [-barW * 0.5, barW * 0.5].forEach(ex => {
        const cap = new THREE.Mesh(capGeo, matDarkTrim);
        cap.position.set(ex, barBaseY + 0.022, barZ);
        root.add(cap);
      });
      lightbarPair.push({ rMat, bMat });
    } else if (cfg.roofAcc === 'rally') {
      const rZ = -0.18;
      const roofY = sampleBodyTopY(0, rZ, carSize.y + yOffset, carSize.y * 0.55 + yOffset);
      const bar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.024, 0.06)), matDarkTrim);
      bar.position.set(0, roofY + 0.008, rZ);
      root.add(bar);
      const podGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.055, 10));
      [-0.30, -0.10, 0.10, 0.30].forEach(lx => {
        const pod = new THREE.Mesh(podGeo, hlGlowMat);
        pod.rotation.x = Math.PI / 2;
        pod.position.set(lx, roofY + 0.042, rZ - 0.01);
        root.add(pod);
      });
    }

    // ---- SOFT RADIAL GROUND CONTACT SHADOW ----
    const aoPlane = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(carSize.x * 1.16, carSize.z * 1.06)),
      trackMat(new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        blending: THREE.NormalBlending,
        transparent: true,
        depthWrite: false
      }))
    );
    aoPlane.rotation.x = -Math.PI / 2;
    aoPlane.position.y = 0.008;
    aoPlane.userData.isRayIgnore = true;
    aoPlane.userData.isCollisionIgnore = true;
    root.add(aoPlane);

    // ---- SOFT NEON UNDERGLOW SKIRT HALO (always mounted so live toggling needs zero rebuild) ----
    const hasUg = !!(cfg.underglow && cfg.underglow !== 'none');
    const ugMat = trackMat(new THREE.MeshBasicMaterial({
      map: underglowTex,
      color: new THREE.Color(hasUg ? cfg.underglow : '#38bdf8'),
      transparent: true,
      opacity: 0.90,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    const ugMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(carSize.x * 1.56, carSize.z * 1.28)), ugMat);
    ugMesh.rotation.x = -Math.PI / 2;
    ugMesh.position.y = 0.018;
    ugMesh.renderOrder = 2;
    ugMesh.visible = hasUg;
    ugMesh.userData.isRayIgnore = true;
    ugMesh.userData.isCollisionIgnore = true;
    root.add(ugMesh);

    // ---- NITROUS & 2-STEP LAUNCH CONTROL EXHAUST FLAMES ----
    const flames = [];
    const flameMat = trackMat(new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending
    }));
    const flameGeo = trackGeo(new THREE.ConeGeometry(0.08, 1.10, 8));
    [-0.40, 0.40].forEach(ex => {
      const fl = new THREE.Mesh(flameGeo, flameMat);
      fl.rotation.x = Math.PI / 2;
      fl.position.set(ex, 0.22 + yOffset, rearZ + 0.46);
      fl.visible = false;
      fl.userData.isRayIgnore = true;
      fl.userData.isCollisionIgnore = true;
      root.add(fl);
      flames.push(fl);
    });

    // Measure tight structural 3D collision bounds in root-local frame (excludes shadows, underglow, flames)
    root.updateMatrixWorld(true);
    const invRootMat = root.matrixWorld.clone().invert();
    const structBox = new THREE.Box3();
    const tmpBox = new THREE.Box3();
    root.traverse(n => {
      if (!n.isMesh || !n.visible || !n.geometry) return;
      if (n.userData && n.userData.isCollisionIgnore) return;
      let ancestor = n.parent;
      let skip = false;
      while (ancestor && ancestor !== root) {
        if (!ancestor.visible || (ancestor.userData && ancestor.userData.isCollisionIgnore)) { skip = true; break; }
        ancestor = ancestor.parent;
      }
      if (skip) return;
      if (!n.geometry.boundingBox) n.geometry.computeBoundingBox();
      if (!n.geometry.boundingBox) return;
      tmpBox.copy(n.geometry.boundingBox).applyMatrix4(n.matrixWorld).applyMatrix4(invRootMat);
      structBox.union(tmpBox);
    });
    const baseW = carDef.width || 1.94;
    const baseL = carDef.length || 4.55;
    const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const rawHalfW = !structBox.isEmpty() ? Math.max(Math.abs(structBox.min.x), Math.abs(structBox.max.x)) : baseW * 0.5;
    const rawHalfLFront = !structBox.isEmpty() ? Math.max(0, -structBox.min.z) : baseL * 0.5;
    const rawHalfLRear = !structBox.isEmpty() ? Math.max(0, structBox.max.z) : baseL * 0.5;
    const collisionBounds = {
      halfW: +clampVal(rawHalfW, baseW * 0.48, baseW * 0.78).toFixed(4),
      halfLFront: +clampVal(rawHalfLFront, baseL * 0.46, baseL * 0.65).toFixed(4),
      halfLRear: +clampVal(rawHalfLRear, baseL * 0.46, baseL * 0.65).toFixed(4)
    };

    return {
      group: root,
      root,
      pending,
      wheels,
      frontSteer,
      steeringWheel,
      brakeMat,
      glassMat,
      flameMat,
      mats: { bodyMat, accentMat, glassMat, rimMat, calMat, ugMat, ugMesh, hlGlowMat },
      lastLivery: cfg.livery,
      ownedGeos,
      ownedMats,
      carSize,
      collisionBounds,
      glbKey,
      steerBox,
      yOffset,
      flames,
      lightbarPair
    };
  }

  function rebuildPlayerCar() {
    if (currentPlayerHandle) {
      disposeCarInstance(currentPlayerHandle);
      currentPlayerHandle = null;
    }
    while (playerChassis.children.length) playerChassis.remove(playerChassis.children[0]);
    const specs = computeVehicleSpecs();
    const built = buildCarModel(specs.base, null, false);
    currentPlayerHandle = built;
    playerChassis.add(built.root);
    playerWheels = built.wheels;
    playerFrontSteerNodes = built.frontSteer;
    playerNosFlames = built.flames;
    playerBrakeLightMat = built.brakeMat;
    playerSteeringWheel = built.steeringWheel;
    zpdLightbarMeshes = built.lightbarPair;
    playerGlassMat = built.glassMat || null;
    playerBaseGlassOpacity = playerGlassMat ? playerGlassMat.opacity : 0.68;
    playerCollisionBounds = built.collisionBounds || null;

    // If GLB wasn't ready yet, retry once loaded
    if (built.pending) {
      const expectedCarId = playerConfig.carId;
      built.pending.then(loaded => {
        if (loaded && playerConfig.carId === expectedCarId) {
          rebuildPlayerCar();
        }
      });
    }

    // Dynamic Hood & Raycast-Verified Cockpit (Driver Seat) Camera Anchors
    const W = built.carSize ? built.carSize.x : 1.96;
    const H = built.carSize ? built.carSize.y : 1.38;
    const L = built.carSize ? built.carSize.z : 4.55;
    const yOff = built.yOffset || 0;
    const sb = built.steerBox;

    const hoodAnchor = {
      x: 0,
      y: H * 0.72 + 0.14 + yOff,
      z: -L * 0.28,
      lookY: H * 0.64 + yOff
    };

    let seatX = (built.glbKey === 'gtr' ? 1 : -1) * W * 0.17;
    if (sb && Math.abs((sb.min.x + sb.max.x) * 0.5) > 0.08) {
      seatX = (sb.min.x + sb.max.x) * 0.5;
    }
    let seatY = H * 0.79 + yOff;
    if (sb) {
      seatY = Math.min(H * 0.86 + yOff, Math.max(sb.max.y + yOff + 0.18, H * 0.79 + yOff));
    }
    let seatZ = -L * 0.05;
    if (sb) {
      seatZ = Math.min(sb.max.z + 0.22, 0.04);
    }

    built.root.updateMatrixWorld(true);
    const rayMeshes = [];
    built.root.traverse(n => {
      if (n.isMesh && n.visible && !n.userData.isRayIgnore) rayMeshes.push(n);
    });
    const rc = new THREE.Raycaster();
    const rayDir = new THREE.Vector3(0, -0.025, -1).normalize();
    const isOpaqueHit = hit => {
      const m = Array.isArray(hit.object.material)
        ? hit.object.material[hit.face ? hit.face.materialIndex : 0]
        : hit.object.material;
      if (!m || m === built.glassMat) return false;
      if (m.transparent && m.opacity < 0.85) return false;
      return true;
    };

    for (let step = 0; step < 6; step++) {
      rc.set(new THREE.Vector3(seatX, seatY, seatZ), rayDir);
      rc.far = L * 0.45;
      const hits = rc.intersectObjects(rayMeshes, false).filter(isOpaqueHit);
      if (hits.length === 0) break;
      if (step < 2 && seatY < H * 0.87 + yOff) {
        seatY += 0.05;
      } else {
        seatZ -= 0.11;
      }
      if (seatZ < -L * 0.25) {
        seatZ = -L * 0.22;
        seatY = Math.max(seatY, H * 0.82 + yOff);
        break;
      }
    }

    playerCamAnchors = {
      hood: hoodAnchor,
      cockpit: { x: seatX, y: seatY, z: seatZ, lookY: seatY - 0.11 }
    };
  }

  function getPlayerCamAnchors() {
    return playerCamAnchors;
  }

  function setCockpitGlassMode(inCockpit) {
    if (!playerGlassMat) return;
    const target = inCockpit ? 0.10 : playerBaseGlassOpacity;
    if (Math.abs(playerGlassMat.opacity - target) > 0.01) {
      playerGlassMat.opacity = target;
      playerGlassMat.depthWrite = false;
    }
  }

  // ============================================================================
  // ULTRA-LIGHTWEIGHT LOW-POLY PROCEDURAL TRAFFIC FLEET (~120 tris / car)
  // Shares static geometries & materials so highway traffic uses near-zero RAM/GPU!
  // ============================================================================
  const trafficAgents = [];
  const trafficColors = ['#dc2626', '#0284c7', '#f59e0b', '#16a34a', '#e2e8f0', '#334155', '#7c3aed', '#e11d48'];
  const DENSITY_COUNT = { off: 0, light: 6, normal: 12, heavy: 20 };
  let currentTrafficDensity = 'normal';
  let trafficShared = null;

  function getTrafficShared() {
    if (trafficShared) return trafficShared;
    const geos = {
      bodySedan: new THREE.BoxGeometry(1.88, 0.56, 4.45),
      cabSedan:  new THREE.BoxGeometry(1.62, 0.48, 2.25),
      bodySuv:   new THREE.BoxGeometry(1.98, 0.72, 4.65),
      cabSuv:    new THREE.BoxGeometry(1.78, 0.62, 2.95),
      bodyCoupe: new THREE.BoxGeometry(1.90, 0.46, 4.35),
      cabCoupe:  new THREE.BoxGeometry(1.56, 0.40, 1.90),
      wheel:     new THREE.CylinderGeometry(0.32, 0.32, 0.22, 8),
      headLamp:  new THREE.BoxGeometry(0.32, 0.14, 0.08),
      tailLamp:  new THREE.BoxGeometry(0.42, 0.14, 0.08)
    };
    geos.wheel.rotateZ(Math.PI / 2);

    const bodyMats = trafficColors.map(hex => new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex),
      roughness: 0.32,
      metalness: 0.48
    }));
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.55 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85, metalness: 0.05 });
    const hlMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });
    const tlMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex, transparent: true, depthWrite: false, opacity: 0.78
    });
    const shadowGeo = new THREE.PlaneGeometry(2.35, 4.95);
    shadowGeo.rotateX(-Math.PI / 2);

    trafficShared = { geos, bodyMats, glassMat, tireMat, hlMat, tlMat, shadowMat, shadowGeo };
    return trafficShared;
  }

  function makeLowPolyTrafficMesh(archetype, colorIdx) {
    const sh = getTrafficShared();
    const g = new THREE.Group();
    const bodyMat = sh.bodyMats[colorIdx % sh.bodyMats.length];

    const isSuv = archetype === 'suv';
    const isCoupe = archetype === 'coupe';
    const bGeo = isSuv ? sh.geos.bodySuv : (isCoupe ? sh.geos.bodyCoupe : sh.geos.bodySedan);
    const cGeo = isSuv ? sh.geos.cabSuv : (isCoupe ? sh.geos.cabCoupe : sh.geos.cabSedan);
    const bY = isSuv ? 0.64 : (isCoupe ? 0.48 : 0.54);
    const cY = isSuv ? 1.24 : (isCoupe ? 0.88 : 1.02);
    const cZ = isSuv ? 0.16 : 0.18;
    const zFront = isSuv ? -2.33 : (isCoupe ? -2.18 : -2.23);
    const zRear = -zFront;

    const ao = new THREE.Mesh(sh.shadowGeo, sh.shadowMat);
    ao.position.y = 0.03;
    g.add(ao);

    const body = new THREE.Mesh(bGeo, bodyMat);
    body.position.y = bY;
    g.add(body);

    const cab = new THREE.Mesh(cGeo, sh.glassMat);
    cab.position.set(0, cY, cZ);
    g.add(cab);

    const wheelCoords = [[-0.90, 0.32, -1.36], [0.90, 0.32, -1.36], [-0.90, 0.32, 1.38], [0.90, 0.32, 1.38]];
    for (let i = 0; i < 4; i++) {
      const wm = new THREE.Mesh(sh.geos.wheel, sh.tireMat);
      wm.position.set(wheelCoords[i][0], wheelCoords[i][1], wheelCoords[i][2]);
      g.add(wm);
    }

    [-0.62, 0.62].forEach(lx => {
      const hl = new THREE.Mesh(sh.geos.headLamp, sh.hlMat);
      hl.position.set(lx, bY + 0.04, zFront);
      g.add(hl);
      const tl = new THREE.Mesh(sh.geos.tailLamp, sh.tlMat);
      tl.position.set(lx, bY + 0.06, zRear);
      g.add(tl);
    });

    return g;
  }

  function clearTraffic() {
    for (let i = 0; i < trafficAgents.length; i++) {
      scene.remove(trafficAgents[i].mesh);
    }
    trafficAgents.length = 0;
  }

  function spawnTrafficFleet(densityOrLen = 'normal', playerS = 60, track = null) {
    clearTraffic();
    const density = typeof densityOrLen === 'string' ? densityOrLen : currentTrafficDensity;
    currentTrafficDensity = density;
    const total = DENSITY_COUNT[density] ?? 12;
    if (total === 0) return;

    const lanes = [
      { laneX: -6.6, dir: -1, baseSpd: 20 },
      { laneX: -2.2, dir: -1, baseSpd: 25 },
      { laneX:  2.2, dir:  1, baseSpd: 22 },
      { laneX:  6.6, dir:  1, baseSpd: 18 }
    ];
    const archetypes = ['sedan', 'coupe', 'suv'];
    const spanAhead = 560;
    const spanBehind = 160;

    for (let i = 0; i < total; i++) {
      const ln = lanes[i % lanes.length];
      const frac = Math.floor(i / lanes.length) / Math.max(1, Math.ceil(total / lanes.length));
      const startOffset = -spanBehind + 100 + frac * (spanAhead + spanBehind - 100) + ((i * 37) % 55);
      const s = playerS + startOffset;
      const arch = archetypes[i % archetypes.length];
      const mesh = makeLowPolyTrafficMesh(arch, i);
      if (track) {
        const smp = sampleTrackPoint(track, s);
        mesh.position.set(smp.x + smp.rx * ln.laneX, smp.y, smp.z + smp.rz * ln.laneX);
        mesh.rotation.y = Math.atan2(-smp.tx * ln.dir, -smp.tz * ln.dir);
      }
      scene.add(mesh);
      trafficAgents.push({
        mesh,
        laneX: ln.laneX,
        baseLaneX: ln.laneX,
        s,
        dir: ln.dir,
        speed: ln.baseSpd + (i % 3) * 2.4,
        halfW: 0.94,
        halfL: 2.25,
        overtakenCooldown: 0
      });
    }
  }

  function setTrafficDensity(level, playerS = 60, track = null) {
    currentTrafficDensity = level in DENSITY_COUNT ? level : 'normal';
    if (track && track.type === 'highway') {
      spawnTrafficFleet(currentTrafficDensity, playerS, track);
    } else {
      clearTraffic();
    }
  }

  function setTrafficVisible(vis) {
    for (let i = 0; i < trafficAgents.length; i++) {
      trafficAgents[i].mesh.visible = !!vis;
    }
  }

  function updatePlayerVisuals(phys, brake, wantNos, elapsed) {
    playerRoot.position.set(phys.x, phys.y || 0, phys.z || 0);
    playerRoot.rotation.y = phys.yaw !== undefined ? phys.yaw : (phys.heading || 0);
    playerChassis.rotation.x = phys.pitch || 0;
    playerChassis.rotation.z = phys.roll || 0;

    if (playerBrakeLightMat) {
      playerBrakeLightMat.emissiveIntensity = brake > 0.05 ? 4.8 : 1.5;
    }

    const launchFlame = (phys.lcFlameTimer || 0) > 0;
    const showFlames = !!(wantNos || launchFlame);
    if (currentPlayerHandle && currentPlayerHandle.flameMat) {
      currentPlayerHandle.flameMat.color.setHex(wantNos ? 0x38bdf8 : 0xff7b1a);
    }
    for (let i = 0; i < playerNosFlames.length; i++) {
      const fl = playerNosFlames[i];
      fl.visible = showFlames;
      if (showFlames) fl.scale.set(1, (wantNos ? 0.85 : 0.65) + Math.random() * 0.7, 1);
    }

    const frontSpin = phys.frontWheelSpin !== undefined ? phys.frontWheelSpin : phys.wheelSpin;
    const rearSpin = phys.rearWheelSpin !== undefined ? phys.rearWheelSpin : phys.wheelSpin;
    for (let i = 0; i < playerWheels.length; i++) {
      const w = playerWheels[i];
      const isFront = !!(w.node && /_f/.test(w.node.name || ''));
      w.node.rotation[w.axis] = (isFront ? frontSpin : rearSpin) * w.dir;
    }

    // Positive steerAngle = RIGHT turn -> negative Y rotation in Three.js
    for (let i = 0; i < playerFrontSteerNodes.length; i++) {
      const fs = playerFrontSteerNodes[i];
      fs.node.rotation[fs.axis] = fs.baseRot - phys.steerAngle * 0.85;
    }

    if (playerSteeringWheel) {
      playerSteeringWheel.rotation.y = -phys.steerAngle * 2.6;
    }

    if (zpdLightbarMeshes.length) {
      const strobe = Math.sin(elapsed * 22) > 0;
      for (let i = 0; i < zpdLightbarMeshes.length; i++) {
        zpdLightbarMeshes[i].rMat.emissiveIntensity = strobe ? 2.1 : 0.14;
        zpdLightbarMeshes[i].bMat.emissiveIntensity = strobe ? 0.14 : 2.1;
      }
    }
  }

  return {
    playerRoot,
    playerChassis,
    trafficAgents,
    buildCarModel,
    disposeCarInstance,
    updateCarMaterialsInPlace,
    setQualitySettings,
    rebuildPlayerCar,
    getPlayerCamAnchors,
    getPlayerCollisionBounds: () => playerCollisionBounds,
    setCockpitGlassMode,
    spawnTrafficFleet,
    clearTraffic,
    setTrafficDensity,
    getTrafficDensity: () => currentTrafficDensity,
    setTrafficVisible,
    updatePlayerVisuals,
    updatePlayerMaterialsInPlace: cfg => updateCarMaterialsInPlace(currentPlayerHandle, cfg),
    getActiveGLBKey: () => currentPlayerHandle ? currentPlayerHandle.glbKey : null
  };
}
