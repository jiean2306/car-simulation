import * as THREE from '../vendor/three.module.js';
import { TRACK_DEFS, createTrack, sampleTrackPoint, getTrackWallOffsets } from './tracks.js';
import { disposeObject3D } from './assets.js';

// Re-export legacy constants so any consumer reading them stays safe
export const NUM_BLOCKS = 12;
export const BLOCK_LEN = 200;
export const LOOP_LEN = NUM_BLOCKS * BLOCK_LEN;
export const STREAM_AHEAD = 280;
export const STREAM_BEHIND = 110;
export const STREAM_RADIUS = STREAM_AHEAD;

export const DISTRICTS = [
  { name: 'Sector 1 · Highway Flow',  color: '#38bdf8', start: 0, end: 3 },
  { name: 'Sector 2 · Canyon Bends',  color: '#4ade80', start: 3, end: 6 },
  { name: 'Sector 3 · Speed Trap',    color: '#f59e0b', start: 6, end: 9 },
  { name: 'Sector 4 · Apex Touge',    color: '#a855f7', start: 9, end: 12 }
];

export function mod(n, m) { return ((n % m) + m) % m; }
export function wrapDelta(toS, fromS, len = LOOP_LEN) {
  let d = mod(toS - fromS, len);
  if (d > len * 0.5) d -= len;
  return d;
}

// ============================================================================
// PROCEDURAL CANVAS TEXTURES (shared across track switches, tiny RAM footprint)
// ============================================================================
function makeHighwayRoadTexture(maxAniso) {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s; c.height = s;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#222831';
  ctx.fillRect(0, 0, s, s);

  [0.125, 0.375, 0.625, 0.875].forEach(frac => {
    const g = ctx.createLinearGradient(s * frac - 30, 0, s * frac + 30, 0);
    g.addColorStop(0, 'rgba(12,15,20,0)');
    g.addColorStop(0.5, 'rgba(12,15,20,0.34)');
    g.addColorStop(1, 'rgba(12,15,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(s * frac - 30, 0, 60, s);
  });

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(10, 0, 7, s);
  ctx.fillRect(s - 17, 0, 7, s);

  for (let y = 16; y < s; y += 64) {
    ctx.fillRect(s * 0.25 - 3, y, 6, 32);
    ctx.fillRect(s * 0.75 - 3, y, 6, 32);
  }

  ctx.fillStyle = '#eab308';
  ctx.fillRect(s * 0.486, 0, 5, s);
  ctx.fillRect(s * 0.514 - 5, 0, 5, s);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCircuitRoadTexture(maxAniso) {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s; c.height = s;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#252a32';
  ctx.fillRect(0, 0, s, s);

  // Subtle racing line rubber darken
  const rg = ctx.createLinearGradient(s * 0.2, 0, s * 0.8, 0);
  rg.addColorStop(0, 'rgba(8,10,14,0)');
  rg.addColorStop(0.5, 'rgba(8,10,14,0.28)');
  rg.addColorStop(1, 'rgba(8,10,14,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, s, s);

  // Fine asphalt grain
  for (let i = 0; i < 650; i++) {
    const x = (i * 197) % s;
    const y = (i * 353) % s;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, y, 2, 3);
  }

  // Crisp FIA white track edge lines
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(10, 0, 11, s);
  ctx.fillRect(s - 21, 0, 11, s);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCurbTexture(maxAniso) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 64, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCheckeredTexture(maxAniso) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  const sq = 16;
  for (let y = 0; y < 64; y += sq) {
    for (let x = 0; x < 256; x += sq) {
      ctx.fillStyle = (((x / sq) + (y / sq)) % 2 === 0) ? '#f8fafc' : '#0f172a';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSmokeTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  g.addColorStop(0.0, 'rgba(235,240,248,0.85)');
  g.addColorStop(0.45, 'rgba(215,222,232,0.42)');
  g.addColorStop(1.0, 'rgba(200,210,225,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// Helper: builds a non-indexed or indexed ribbon BufferGeometry along track samples
function fillRibbonBuffers(posArr, uvArr, samples, leftOffFn, rightOffFn, yOffFn, vScale, closeLoop, totalLen = 0) {
  const segCount = closeLoop ? samples.length : (samples.length - 1);
  let pi = 0, ui = 0;
  for (let i = 0; i < segCount; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const sA = a.s;
    const sB = (closeLoop && i === samples.length - 1)
      ? (totalLen > a.s ? totalLen : a.s + Math.hypot(b.x - a.x, b.z - a.z))
      : b.s;

    const aL = leftOffFn(a), aR = rightOffFn(a);
    const bL = leftOffFn(b), bR = rightOffFn(b);
    const yaL = yOffFn(a, aL), yaR = yOffFn(a, aR);
    const ybL = yOffFn(b, bL), ybR = yOffFn(b, bR);

    const x0 = a.x + a.rx * aL, y0 = a.y + yaL, z0 = a.z + a.rz * aL;
    const x1 = a.x + a.rx * aR, y1 = a.y + yaR, z1 = a.z + a.rz * aR;
    const x2 = b.x + b.rx * bL, y2 = b.y + ybL, z2 = b.z + b.rz * bL;
    const x3 = b.x + b.rx * bR, y3 = b.y + ybR, z3 = b.z + b.rz * bR;

    const v0 = sA * vScale;
    const v1 = sB * vScale;

    // Tri 1: (0, 1, 2) CCW facing +Y (right-hand cross: (1-0) x (2-0) = +R x +F = +Y? Wait: +R is (+X), +F is (-Z), X x (-Z) = +Y!)
    posArr[pi++] = x0; posArr[pi++] = y0; posArr[pi++] = z0;
    posArr[pi++] = x1; posArr[pi++] = y1; posArr[pi++] = z1;
    posArr[pi++] = x2; posArr[pi++] = y2; posArr[pi++] = z2;
    uvArr[ui++] = 0; uvArr[ui++] = v0;
    uvArr[ui++] = 1; uvArr[ui++] = v0;
    uvArr[ui++] = 0; uvArr[ui++] = v1;

    // Tri 2: (1, 3, 2)
    posArr[pi++] = x1; posArr[pi++] = y1; posArr[pi++] = z1;
    posArr[pi++] = x3; posArr[pi++] = y3; posArr[pi++] = z3;
    posArr[pi++] = x2; posArr[pi++] = y2; posArr[pi++] = z2;
    uvArr[ui++] = 1; uvArr[ui++] = v0;
    uvArr[ui++] = 1; uvArr[ui++] = v1;
    uvArr[ui++] = 0; uvArr[ui++] = v1;
  }
}

function buildWallRibbonGeo(samples, offsetFn, height, closeLoop, thickness = 0.25) {
  const segCount = closeLoop ? samples.length : (samples.length - 1);
  const pos = new Float32Array(segCount * 6 * 3 * 2); // outer + inner/top
  let pi = 0;
  for (let i = 0; i < segCount; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const oa = offsetFn(a), ob = offsetFn(b);
    const x0 = a.x + a.rx * oa, y0 = a.y, z0 = a.z + a.rz * oa;
    const x1 = b.x + b.rx * ob, y1 = b.y, z1 = b.z + b.rz * ob;
    const tSign = oa >= 0 ? 1 : -1;
    const ox0 = x0 + a.rx * tSign * thickness, oz0 = z0 + a.rz * tSign * thickness;
    const ox1 = x1 + b.rx * tSign * thickness, oz1 = z1 + b.rz * tSign * thickness;

    // Inner face (oriented inward toward track center for proper sun specular)
    if (oa < 0) {
      pos[pi++] = x0; pos[pi++] = y0; pos[pi++] = z0;
      pos[pi++] = x1; pos[pi++] = y1; pos[pi++] = z1;
      pos[pi++] = x0; pos[pi++] = y0 + height; pos[pi++] = z0;
      pos[pi++] = x1; pos[pi++] = y1; pos[pi++] = z1;
      pos[pi++] = x1; pos[pi++] = y1 + height; pos[pi++] = z1;
      pos[pi++] = x0; pos[pi++] = y0 + height; pos[pi++] = z0;
    } else {
      pos[pi++] = x0; pos[pi++] = y0; pos[pi++] = z0;
      pos[pi++] = x0; pos[pi++] = y0 + height; pos[pi++] = z0;
      pos[pi++] = x1; pos[pi++] = y1; pos[pi++] = z1;
      pos[pi++] = x1; pos[pi++] = y1; pos[pi++] = z1;
      pos[pi++] = x0; pos[pi++] = y0 + height; pos[pi++] = z0;
      pos[pi++] = x1; pos[pi++] = y1 + height; pos[pi++] = z1;
    }

    // Top cap
    pos[pi++] = x0; pos[pi++] = y0 + height; pos[pi++] = z0;
    pos[pi++] = x1; pos[pi++] = y1 + height; pos[pi++] = z1;
    pos[pi++] = ox0; pos[pi++] = y0 + height; pos[pi++] = oz0;
    pos[pi++] = x1; pos[pi++] = y1 + height; pos[pi++] = z1;
    pos[pi++] = ox1; pos[pi++] = y1 + height; pos[pi++] = oz1;
    pos[pi++] = ox0; pos[pi++] = y0 + height; pos[pi++] = oz0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

// ============================================================================
// MAIN WORLD MANAGER
// ============================================================================
export function createWorldManager(scene, renderer, hemiLight, sunLight, initialQuality = 'balanced') {
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const texHighway = makeHighwayRoadTexture(maxAniso);
  const texCircuit = makeCircuitRoadTexture(maxAniso);
  const texCurb = makeCurbTexture(maxAniso);
  const texCheck = makeCheckeredTexture(maxAniso);
  const texSmoke = makeSmokeTexture();

  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  let currentTrack = null;
  let qualityMode = initialQuality;

  // Dynamic Highway state (pre-allocated streaming ribbon + instanced props)
  let hwState = null;
  let checkpointGates = [];

  // Shared materials reused across tracks
  const matHwRoad = new THREE.MeshStandardMaterial({ map: texHighway, roughness: 0.78, metalness: 0.04, envMapIntensity: 0.35 });
  const matCircRoad = new THREE.MeshStandardMaterial({ map: texCircuit, roughness: 0.80, metalness: 0.05, envMapIntensity: 0.32 });
  const matCurb = new THREE.MeshStandardMaterial({ map: texCurb, roughness: 0.72, metalness: 0.04, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const matGrass = new THREE.MeshStandardMaterial({ color: 0x2a402e, roughness: 0.94, metalness: 0.0 });
  const matGravel = new THREE.MeshStandardMaterial({ color: 0x8f8370, roughness: 0.96, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5 });
  const matShoulder = new THREE.MeshStandardMaterial({ color: 0x38414e, roughness: 0.86, metalness: 0.04 });
  const matRail = new THREE.MeshStandardMaterial({ color: 0x9aa6b8, roughness: 0.42, metalness: 0.65, side: THREE.DoubleSide });
  const matBridge = new THREE.MeshStandardMaterial({ color: 0x768599, roughness: 0.78, metalness: 0.14, side: THREE.DoubleSide });
  const matPost = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.4 });
  const matTreeLeaf = new THREE.MeshStandardMaterial({ color: 0x265434, roughness: 0.85 });
  const matTreeTrunk = new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.92 });
  const matBldgA = new THREE.MeshStandardMaterial({ color: 0x1f2d40, roughness: 0.58, metalness: 0.22 });
  const matBldgB = new THREE.MeshStandardMaterial({ color: 0x2b3c54, roughness: 0.55, metalness: 0.25 });
  const matStand = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.25 });
  const matBoard = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
  const matBoardAccent = new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide });
  const matCheck = new THREE.MeshBasicMaterial({ map: texCheck, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const sharedWorldMats = new Set([
    matHwRoad, matCircRoad, matCurb, matGrass, matGravel, matShoulder, matRail,
    matBridge, matPost, matTreeLeaf, matTreeTrunk, matBldgA, matBldgB,
    matStand, matBoard, matBoardAccent, matCheck
  ]);

  // ============================================================================
  // POOLED RING-BUFFER SKIDMARKS (1 draw call, zero GC)
  // ============================================================================
  const MAX_SKIDS = 900;
  const skidPos = new Float32Array(MAX_SKIDS * 6 * 3);
  const skidGeo = new THREE.BufferGeometry();
  const skidPosAttr = new THREE.BufferAttribute(skidPos, 3);
  skidPosAttr.setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('position', skidPosAttr);
  skidGeo.setDrawRange(0, 0);
  const skidMat = new THREE.MeshBasicMaterial({
    color: 0x0b0e12,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    side: THREE.DoubleSide
  });
  const skidMesh = new THREE.Mesh(skidGeo, skidMat);
  skidMesh.frustumCulled = false;
  scene.add(skidMesh);
  let skidHead = 0;
  let skidCount = 0;
  const prevWheelPos = [null, null, null, null];

  // ============================================================================
  // POOLED TIRE SMOKE PARTICLES (1 Points draw call, zero GC)
  // ============================================================================
  const MAX_SMOKE = 160;
  const smokePos = new Float32Array(MAX_SMOKE * 3);
  const smokeVel = new Float32Array(MAX_SMOKE * 3);
  const smokeLife = new Float32Array(MAX_SMOKE);
  const smokeGeo = new THREE.BufferGeometry();
  const smokePosAttr = new THREE.BufferAttribute(smokePos, 3);
  smokePosAttr.setUsage(THREE.DynamicDrawUsage);
  smokeGeo.setAttribute('position', smokePosAttr);
  for (let i = 0; i < MAX_SMOKE; i++) {
    smokePos[i * 3 + 1] = -999;
    smokeLife[i] = 0;
  }
  const smokeMat = new THREE.PointsMaterial({
    map: texSmoke,
    color: 0xe2e8f0,
    size: 2.4,
    transparent: true,
    opacity: 0.52,
    depthWrite: false
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  scene.add(smokePoints);
  let smokeHead = 0;
  let smokeEmitAcc = 0;

  function clearEffects() {
    skidHead = 0;
    skidCount = 0;
    skidGeo.setDrawRange(0, 0);
    for (let i = 0; i < 4; i++) prevWheelPos[i] = null;
    for (let i = 0; i < MAX_SMOKE; i++) {
      smokeLife[i] = 0;
      smokePos[i * 3 + 1] = -999;
    }
    smokePosAttr.needsUpdate = true;
  }

  function shiftEffectsOrigin(dx, dz) {
    const active = Math.min(skidCount, MAX_SKIDS);
    for (let i = 0; i < active * 6; i++) {
      skidPos[i * 3] -= dx;
      skidPos[i * 3 + 2] -= dz;
    }
    if (active > 0) skidPosAttr.needsUpdate = true;
    for (let i = 0; i < 4; i++) {
      if (prevWheelPos[i]) {
        prevWheelPos[i].x -= dx;
        prevWheelPos[i].z -= dz;
      }
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (smokeLife[i] > 0) {
        smokePos[i * 3] -= dx;
        smokePos[i * 3 + 2] -= dz;
      }
    }
    smokePosAttr.needsUpdate = true;
  }

  function pushSkidQuad(ax, ay, az, bx, by, bz, halfW = 0.13) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.12 || len > 5.0) return;
    const nx = (-dz / len) * halfW;
    const nz = (dx / len) * halfW;
    const y0 = ay + 0.032, y1 = by + 0.032;
    let pi = skidHead * 18;
    skidPos[pi++] = ax - nx; skidPos[pi++] = y0; skidPos[pi++] = az - nz;
    skidPos[pi++] = ax + nx; skidPos[pi++] = y0; skidPos[pi++] = az + nz;
    skidPos[pi++] = bx - nx; skidPos[pi++] = y1; skidPos[pi++] = bz - nz;
    skidPos[pi++] = ax + nx; skidPos[pi++] = y0; skidPos[pi++] = az + nz;
    skidPos[pi++] = bx + nx; skidPos[pi++] = y1; skidPos[pi++] = bz + nz;
    skidPos[pi++] = bx - nx; skidPos[pi++] = y1; skidPos[pi++] = bz - nz;
    skidHead = (skidHead + 1) % MAX_SKIDS;
    if (skidCount < MAX_SKIDS) skidCount++;
    skidGeo.setDrawRange(0, skidCount * 6);
    skidPosAttr.needsUpdate = true;
  }

  function emitSmokePuff(x, y, z, colorMode) {
    const i = smokeHead;
    smokePos[i * 3] = x + (Math.random() - 0.5) * 0.25;
    smokePos[i * 3 + 1] = y + 0.22;
    smokePos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.25;
    smokeVel[i * 3] = (Math.random() - 0.5) * 1.1;
    smokeVel[i * 3 + 1] = 1.0 + Math.random() * 1.2;
    smokeVel[i * 3 + 2] = (Math.random() - 0.5) * 1.1;
    smokeLife[i] = 1.0;
    smokeHead = (smokeHead + 1) % MAX_SMOKE;
    smokeMat.color.setHex(colorMode === 'gravel' ? 0xb5a489 : 0xe2e8f0);
  }

  function emitTireEffects(phys, dt) {
    const maxBudget = qualityMode === 'eco' ? 0.35 : (qualityMode === 'balanced' ? 0.7 : 1.0);
    smokeEmitAcc += dt * maxBudget;
    const allowSmoke = smokeEmitAcc >= 0.025;
    if (allowSmoke) smokeEmitAcc = 0;

    for (let i = 0; i < 4; i++) {
      const w = phys.wheels[i];
      const onAsphalt = w.surface === 'asphalt' || w.surface === 'curb';
      const slipping = w.locked || w.spinning || (phys.speed > 4 && Math.abs(w.alpha) > 0.22);
      if (onAsphalt && slipping && phys.speed > 2.0) {
        const prev = prevWheelPos[i];
        if (prev) {
          pushSkidQuad(prev.x, prev.y, prev.z, w.worldX, w.worldY, w.worldZ, w.locked ? 0.14 : 0.12);
        }
        prevWheelPos[i] = { x: w.worldX, y: w.worldY, z: w.worldZ };
        if (allowSmoke) emitSmokePuff(w.worldX, w.worldY, w.worldZ, 'smoke');
      } else {
        prevWheelPos[i] = null;
        if (allowSmoke && (w.surface === 'gravel' || w.surface === 'grass') && phys.speed > 6.5) {
          emitSmokePuff(w.worldX, w.worldY, w.worldZ, 'gravel');
        }
      }
    }

    // Update live smoke particles
    let dirty = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (smokeLife[i] <= 0) continue;
      smokeLife[i] -= dt * 1.15;
      if (smokeLife[i] <= 0) {
        smokePos[i * 3 + 1] = -999;
      } else {
        smokePos[i * 3] += smokeVel[i * 3] * dt;
        smokePos[i * 3 + 1] += smokeVel[i * 3 + 1] * dt;
        smokePos[i * 3 + 2] += smokeVel[i * 3 + 2] * dt;
      }
      dirty = true;
    }
    if (dirty) smokePosAttr.needsUpdate = true;
  }

  // ============================================================================
  // BUILD INFINITE CURVED HIGHWAY (dynamic streaming ribbons + instanced props)
  // ============================================================================
  function buildHighwayVisuals(track) {
    const segs = 128; // 128 * 6m = 768m ribbon window
    const makeRibbon = (mat) => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(segs * 6 * 3);
      const uv = new Float32Array(segs * 6 * 2);
      const pAttr = new THREE.BufferAttribute(pos, 3);
      const uAttr = new THREE.BufferAttribute(uv, 2);
      pAttr.setUsage(THREE.DynamicDrawUsage);
      uAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pAttr);
      geo.setAttribute('uv', uAttr);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      worldGroup.add(mesh);
      return { geo, pos, uv, pAttr, uAttr, mesh };
    };

    const road = makeRibbon(matHwRoad);
    const shL = makeRibbon(matShoulder);
    const shR = makeRibbon(matShoulder);
    const skirtL = makeRibbon(matGrass);
    const skirtR = makeRibbon(matGrass);

    const makeRail = () => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(segs * 18 * 3); // solid 3D Jersey barrier: inner + top + outer
      const pAttr = new THREE.BufferAttribute(pos, 3);
      pAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pAttr);
      const mesh = new THREE.Mesh(geo, matRail);
      mesh.frustumCulled = false;
      worldGroup.add(mesh);
      return { geo, pos, pAttr, mesh };
    };
    const railL = makeRail();
    const railR = makeRail();

    // Instanced roadside props
    const poleCount = 32;
    const treeCount = 48;
    const bldgCount = 16;
    const lampPoleGeo = new THREE.CylinderGeometry(0.09, 0.12, 6.2, 6);
    const lampArmGeo = new THREE.BoxGeometry(1.8, 0.1, 0.12);
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.25, 2.8, 5);
    const crownGeo = new THREE.DodecahedronGeometry(1.9, 0);
    const bldgGeoA = new THREE.BoxGeometry(22, 42, 26);

    const poleInst = new THREE.InstancedMesh(lampPoleGeo, matPost, poleCount);
    const armInst = new THREE.InstancedMesh(lampArmGeo, matPost, poleCount);
    const trunkInst = new THREE.InstancedMesh(trunkGeo, matTreeTrunk, treeCount);
    const crownInst = new THREE.InstancedMesh(crownGeo, matTreeLeaf, treeCount);
    const bldgInst = new THREE.InstancedMesh(bldgGeoA, matBldgA, bldgCount);
    [poleInst, armInst, trunkInst, crownInst, bldgInst].forEach(im => {
      im.frustumCulled = false;
      worldGroup.add(im);
    });

    hwState = {
      segs, lastAnchorS: -99999,
      road, shL, shR, skirtL, skirtR, railL, railR,
      poleInst, armInst, trunkInst, crownInst, bldgInst,
      poleCount, treeCount, bldgCount,
      tmpSamples: new Array(segs + 1),
      dummy: new THREE.Object3D()
    };

    rebuildHighwayWindow(track, 0, true);
  }

  function rebuildHighwayWindow(track, playerS, force = false) {
    if (!hwState) return;
    const anchorS = Math.floor(playerS / 24) * 24;
    if (!force && anchorS === hwState.lastAnchorS) return;
    hwState.lastAnchorS = anchorS;

    // Extend & prune infinite spline smoothly (constant O(1) memory)
    track.extendTo(anchorS + 780);
    track.pruneBefore(anchorS - 240);

    const { segs, tmpSamples } = hwState;
    const startS = anchorS - 144;
    for (let i = 0; i <= segs; i++) {
      tmpSamples[i] = sampleTrackPoint(track, startS + i * 6.0);
    }

    const hw = track.def.halfWidth;
    const edgeBank = (a, sideSign) => sideSign * hw * Math.tan(a.bankRad) * 0.35;
    fillRibbonBuffers(hwState.road.pos, hwState.road.uv, tmpSamples, () => -hw, () => hw, (a, lat) => lat * Math.tan(a.bankRad) * 0.35, 1 / 16, false);
    fillRibbonBuffers(hwState.shL.pos, hwState.shL.uv, tmpSamples, () => -hw - 2.6, () => -hw, (a) => edgeBank(a, -1) - 0.02, 0.05, false);
    fillRibbonBuffers(hwState.shR.pos, hwState.shR.uv, tmpSamples, () => hw, () => hw + 2.6, (a) => edgeBank(a, 1) - 0.02, 0.05, false);
    fillRibbonBuffers(hwState.skirtL.pos, hwState.skirtL.uv, tmpSamples, () => -120, () => -hw - 2.6, (a) => edgeBank(a, -1) - 0.18, 0.02, false);
    fillRibbonBuffers(hwState.skirtR.pos, hwState.skirtR.uv, tmpSamples, () => hw + 2.6, () => 120, (a) => edgeBank(a, 1) - 0.18, 0.02, false);

    [hwState.road, hwState.shL, hwState.shR, hwState.skirtL, hwState.skirtR].forEach(r => {
      r.pAttr.needsUpdate = true;
      r.uAttr.needsUpdate = true;
      r.geo.computeVertexNormals();
    });

    // Solid 3D concrete/steel Jersey-style barrier ribbons (inner + top cap + outer face)
    const BARRIER_THICK = 0.32;
    const BARRIER_BOT = -0.04;
    const BARRIER_TOP = 0.92;
    const updateRail = (rObj, sideSign) => {
      let pi = 0;
      for (let i = 0; i < segs; i++) {
        const a = tmpSamples[i], b = tmpSamples[i + 1];
        const wA = getTrackWallOffsets(track, a);
        const wB = getTrackWallOffsets(track, b);
        const offA = sideSign * (sideSign < 0 ? wA.visualLeft : wA.visualRight);
        const offB = sideSign * (sideSign < 0 ? wB.visualLeft : wB.visualRight);
        const outOffA = offA + sideSign * BARRIER_THICK;
        const outOffB = offB + sideSign * BARRIER_THICK;
        const eYa = edgeBank(a, sideSign), eYb = edgeBank(b, sideSign);
        const y0B = a.y + eYa + BARRIER_BOT, y0T = a.y + eYa + BARRIER_TOP;
        const y1B = b.y + eYb + BARRIER_BOT, y1T = b.y + eYb + BARRIER_TOP;

        const ix0 = a.x + a.rx * offA, iz0 = a.z + a.rz * offA;
        const ix1 = b.x + b.rx * offB, iz1 = b.z + b.rz * offB;
        const ox0 = a.x + a.rx * outOffA, oz0 = a.z + a.rz * outOffA;
        const ox1 = b.x + b.rx * outOffB, oz1 = b.z + b.rz * outOffB;

        if (sideSign < 0) {
          // Inner face (+R facing road)
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0B; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          // Top cap (+Y)
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = oz1;
          // Outer face (-R)
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0B; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = oz1;
        } else {
          // Inner face (-R facing road)
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0B; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = iz1;
          // Top cap (+Y)
          rObj.pos[pi++] = ix0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = iz0;
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = iz1;
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ix1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = iz1;
          // Outer face (+R)
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0B; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1B; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ox1; rObj.pos[pi++] = y1T; rObj.pos[pi++] = oz1;
          rObj.pos[pi++] = ox0; rObj.pos[pi++] = y0T; rObj.pos[pi++] = oz0;
        }
      }
      rObj.pAttr.needsUpdate = true;
      rObj.geo.computeVertexNormals();
    };
    updateRail(hwState.railL, -1);
    updateRail(hwState.railR, 1);

    // Instanced lamp poles, trees, and skyline towers locked to world S spacing (zero sliding!)
    const dummy = hwState.dummy;
    const basePoleS = Math.floor((anchorS - 120) / 48) * 48;
    for (let i = 0; i < hwState.poleCount; i++) {
      const side = (i % 2 === 0) ? -1 : 1;
      const ps = basePoleS + Math.floor(i / 2) * 48;
      const smp = sampleTrackPoint(track, ps);
      const yaw = Math.atan2(-smp.tx, -smp.tz);
      dummy.position.set(smp.x + smp.rx * side * (hw + 1.65), smp.y + 3.1, smp.z + smp.rz * side * (hw + 1.65));
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hwState.poleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(smp.x + smp.rx * side * (hw + 0.85), smp.y + 6.15, smp.z + smp.rz * side * (hw + 0.85));
      dummy.updateMatrix();
      hwState.armInst.setMatrixAt(i, dummy.matrix);
    }
    hwState.poleInst.instanceMatrix.needsUpdate = true;
    hwState.armInst.instanceMatrix.needsUpdate = true;

    const baseTreeS = Math.floor((anchorS - 120) / 30) * 30;
    for (let i = 0; i < hwState.treeCount; i++) {
      const side = (i % 2 === 0) ? -1 : 1;
      const ts = baseTreeS + Math.floor(i / 2) * 30;
      const jitter = ((Math.sin(ts * 12.9898) * 43758.5453) % 1 + 1) % 1;
      const distOff = hw + 6.5 + jitter * 14.0;
      const smp = sampleTrackPoint(track, ts);
      const sc = 0.85 + jitter * 0.55;
      dummy.position.set(smp.x + smp.rx * side * distOff, smp.y + 1.3 * sc, smp.z + smp.rz * side * distOff);
      dummy.rotation.set(0, jitter * 6.28, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      hwState.trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(smp.x + smp.rx * side * distOff, smp.y + 3.6 * sc, smp.z + smp.rz * side * distOff);
      dummy.updateMatrix();
      hwState.crownInst.setMatrixAt(i, dummy.matrix);
    }
    hwState.trunkInst.instanceMatrix.needsUpdate = true;
    hwState.crownInst.instanceMatrix.needsUpdate = true;

    const baseBldgS = Math.floor((anchorS - 120) / 96) * 96;
    for (let i = 0; i < hwState.bldgCount; i++) {
      const side = (i % 2 === 0) ? -1 : 1;
      const bs = baseBldgS + Math.floor(i / 2) * 96;
      const hJit = ((Math.sin(bs * 7.13) * 19283.4) % 1 + 1) % 1;
      const smp = sampleTrackPoint(track, bs);
      const hScale = 0.55 + hJit * 0.95;
      const distOff = hw + 38 + hJit * 18;
      dummy.position.set(smp.x + smp.rx * side * distOff, smp.y + 21 * hScale - 2, smp.z + smp.rz * side * distOff);
      dummy.rotation.set(0, Math.atan2(-smp.tx, -smp.tz), 0);
      dummy.scale.set(1, hScale, 1);
      dummy.updateMatrix();
      hwState.bldgInst.setMatrixAt(i, dummy.matrix);
    }
    hwState.bldgInst.instanceMatrix.needsUpdate = true;
  }

  // ============================================================================
  // BUILD GP CIRCUIT (Monza / Suzuka w/ 3D Overpass / Spa w/ Eau Rouge Climb)
  // ============================================================================
  function buildCircuitVisuals(track) {
    const samples = track.samples;
    const n = samples.length;

    // 1. Main racing asphalt ribbon
    const roadGeo = new THREE.BufferGeometry();
    const rPos = new Float32Array(n * 6 * 3);
    const rUv = new Float32Array(n * 6 * 2);
    const bankY = (a, lat) => lat * Math.tan(a.bankRad) * 0.45;
    fillRibbonBuffers(rPos, rUv, samples, a => -a.halfWidth, a => a.halfWidth, bankY, 1 / 14, true, track.totalLen);
    roadGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(rUv, 2));
    roadGeo.computeVertexNormals();
    worldGroup.add(new THREE.Mesh(roadGeo, matCircRoad));

    // 2. Wide runoff aprons (skip wide grass on Suzuka bridge deck so underpass stays clear!)
    const nonBridgeSamples = samples.map(s => ({ ...s }));
    const makeConditionalRibbon = (sideSign, innerFn, outerFn, mat, filterFn, yBias, matchOuterBank = false) => {
      const tris = [];
      const uvs = [];
      for (let i = 0; i < n; i++) {
        const a = nonBridgeSamples[i];
        const b = nonBridgeSamples[(i + 1) % n];
        if (!filterFn(a, b)) continue;
        const a0 = innerFn(a), a1 = outerFn(a);
        const b0 = innerFn(b), b1 = outerFn(b);
        const v0 = a.s * 0.25;
        const sB = (i === n - 1) ? track.totalLen : b.s;
        const v1 = sB * 0.25;
        const ax0 = a.x + a.rx * a0, az0 = a.z + a.rz * a0;
        const ax1 = a.x + a.rx * a1, az1 = a.z + a.rz * a1;
        const bx0 = b.x + b.rx * b0, bz0 = b.z + b.rz * b0;
        const bx1 = b.x + b.rx * b1, bz1 = b.z + b.rz * b1;
        const aEdge = sideSign * a.halfWidth, bEdge = sideSign * b.halfWidth;
        const ay0 = a.y + bankY(a, aEdge) + yBias;
        const ay1 = a.y + bankY(a, matchOuterBank ? a1 : aEdge) + yBias;
        const by0 = b.y + bankY(b, bEdge) + yBias;
        const by1 = b.y + bankY(b, matchOuterBank ? b1 : bEdge) + yBias;
        if (sideSign > 0) {
          tris.push(ax0, ay0, az0, ax1, ay1, az1, bx0, by0, bz0, ax1, ay1, az1, bx1, by1, bz1, bx0, by0, bz0);
          uvs.push(0, v0, 1, v0, 0, v1, 1, v0, 1, v1, 0, v1);
        } else {
          tris.push(ax1, ay1, az1, ax0, ay0, az0, bx1, by1, bz1, ax0, ay0, az0, bx0, by0, bz0, bx1, by1, bz1);
          uvs.push(0, v0, 1, v0, 0, v1, 1, v0, 1, v1, 0, v1);
        }
      }
      if (!tris.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.computeVertexNormals();
      worldGroup.add(new THREE.Mesh(geo, mat));
    };

    // Grass runoff (non-bridge, matched to banked road edge so grass never pokes through asphalt)
    makeConditionalRibbon(-1, a => -a.halfWidth, a => -a.halfWidth - a.runoffL - 26, matGrass, (a, b) => !a.isBridge && !b.isBridge, -0.09);
    makeConditionalRibbon(1, a => a.halfWidth, a => a.halfWidth + a.runoffR + 26, matGrass, (a, b) => !a.isBridge && !b.isBridge, -0.09);

    // Outer gravel traps where specified
    makeConditionalRibbon(-1, a => -a.halfWidth - 3.2, a => -a.halfWidth - a.runoffL, matGravel, (a, b) => !a.isBridge && !b.isBridge && (a.gravelZone === 1 || a.gravelZone === 3), -0.045);
    makeConditionalRibbon(1, a => a.halfWidth + 3.2, a => a.halfWidth + a.runoffR, matGravel, (a, b) => !a.isBridge && !b.isBridge && (a.gravelZone === 2 || a.gravelZone === 3), -0.045);

    // Red/White FIA rumble curbs (slope-matched cleanly to road edges & 1.70m physics curb width)
    makeConditionalRibbon(-1, a => -a.halfWidth, a => -a.halfWidth - 1.70, matCurb, (a, b) => a.curbL && b.curbL, 0.032, true);
    makeConditionalRibbon(1, a => a.halfWidth, a => a.halfWidth + 1.70, matCurb, (a, b) => a.curbR && b.curbR, 0.032, true);

    // Outer FIA barriers (single source of truth via getTrackWallOffsets)
    worldGroup.add(new THREE.Mesh(buildWallRibbonGeo(samples, a => -getTrackWallOffsets(track, a).visualLeft, 1.15, true, 0.35), matRail));
    worldGroup.add(new THREE.Mesh(buildWallRibbonGeo(samples, a => getTrackWallOffsets(track, a).visualRight, 1.15, true, 0.35), matRail));

    // Suzuka Overpass Bridge solid box-girder deck (underside + side fascias + deck shoulders) & height-fitted support piers
    const bridgeTris = [];
    const pierLocations = [];
    for (let i = 0; i < n; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % n];
      if (!a.isBridge && !b.isBridge) continue;
      const hwA = a.halfWidth + 1.85;
      const hwB = b.halfWidth + 1.85;
      const ax0 = a.x - a.rx * hwA, az0 = a.z - a.rz * hwA;
      const ax1 = a.x + a.rx * hwA, az1 = a.z + a.rz * hwA;
      const bx0 = b.x - b.rx * hwB, bz0 = b.z - b.rz * hwB;
      const bx1 = b.x + b.rx * hwB, bz1 = b.z + b.rz * hwB;
      const ayBot = a.y - 1.1, byBot = b.y - 1.1;
      const ayTop = a.y - 0.03, byTop = b.y - 0.03;
      // Underside slab
      bridgeTris.push(ax0, ayBot, az0, bx0, byBot, bz0, ax1, ayBot, az1, ax1, ayBot, az1, bx0, byBot, bz0, bx1, byBot, bz1);
      // Top shoulder apron (so bridge barriers sit on solid concrete)
      bridgeTris.push(ax0, ayTop, az0, ax1, ayTop, az1, bx0, byTop, bz0, ax1, ayTop, az1, bx1, byTop, bz1, bx0, byTop, bz0);
      // Left side girder fascia
      bridgeTris.push(ax0, ayBot, az0, ax0, ayTop, az0, bx0, byBot, bz0, ax0, ayTop, az0, bx0, byTop, bz0, bx0, byBot, bz0);
      // Right side girder fascia
      bridgeTris.push(ax1, ayBot, az1, bx1, byBot, bz1, ax1, ayTop, az1, ax1, ayTop, az1, bx1, byBot, bz1, bx1, byTop, bz1);
      if (i % 12 === 0 && a.y > 2.2) pierLocations.push(a);
    }
    if (bridgeTris.length) {
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bridgeTris, 3));
      bGeo.computeVertexNormals();
      worldGroup.add(new THREE.Mesh(bGeo, matBridge));

      const pierGeo = new THREE.BoxGeometry(1.8, 1.0, 1.8);
      pierLocations.forEach(p => {
        if (Math.abs(p.y - 8.0) < 0.7) return; // keep crossing span completely clear for underpass road!
        [-1, 1].forEach(side => {
          const px = p.x + p.rx * side * (p.halfWidth + 0.9);
          const pz = p.z + p.rz * side * (p.halfWidth + 0.9);
          // Ensure pier never lands on the underpass road or its runoff
          let hitsRoad = false;
          for (let k = 0; k < n; k += 2) {
            const o = samples[k];
            if (o.isBridge) continue;
            if (Math.hypot(px - o.x, pz - o.z) < o.halfWidth + 8.5) { hitsRoad = true; break; }
          }
          if (hitsRoad) return;
          const topY = p.y - 1.05;
          const botY = -1.2;
          const h = Math.max(0.5, topY - botY);
          const pier = new THREE.Mesh(pierGeo, matBridge);
          pier.scale.set(1, h, 1);
          pier.position.set(px, botY + h * 0.5, pz);
          worldGroup.add(pier);
        });
      });
    }

    // Start / Finish Checkered Strip & Overhead Gantry + Grandstands
    const startS = sampleTrackPoint(track, 0);
    const startYaw = Math.atan2(-startS.tx, -startS.tz);
    const checkMesh = new THREE.Mesh(new THREE.PlaneGeometry(startS.halfWidth * 2, 4.0), matCheck);
    checkMesh.rotation.set(-Math.PI / 2, 0, 0);
    checkMesh.position.set(0, 0.045, 0);

    const gantry = new THREE.Group();
    gantry.position.set(startS.x, startS.y, startS.z);
    gantry.rotation.y = startYaw;
    gantry.add(checkMesh);
    const gSpan = startS.halfWidth * 2 + 4.0;
    const pillarGeo = new THREE.BoxGeometry(0.9, 8.5, 0.9);
    [-gSpan * 0.5, gSpan * 0.5].forEach(gx => {
      const p = new THREE.Mesh(pillarGeo, matPost);
      p.position.set(gx, 4.25, 0);
      gantry.add(p);
    });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(gSpan + 1.0, 1.5, 0.8), matBoardAccent);
    beam.position.set(0, 7.6, 0);
    gantry.add(beam);
    // Main grandstand alongside Start/Finish
    const stand = new THREE.Mesh(new THREE.BoxGeometry(14, 11, 72), matStand);
    stand.position.set(startS.halfWidth + 24, 5.5, 0);
    gantry.add(stand);
    worldGroup.add(gantry);

    // Braking marker boards (150m, 100m, 50m)
    const boardGeo = new THREE.BoxGeometry(1.8, 1.3, 0.14);
    (track.brakingMarkers || []).forEach(m => {
      [150, 100, 50].forEach(dist => {
        const bs = sampleTrackPoint(track, m.entryS - dist);
        if (bs.isBridge) return;
        const board = new THREE.Mesh(boardGeo, dist === 50 ? matBoardAccent : matBoard);
        board.position.set(bs.x + bs.rx * m.side * (bs.halfWidth + 3.2), bs.y + 1.1, bs.z + bs.rz * m.side * (bs.halfWidth + 3.2));
        board.rotation.y = Math.atan2(-bs.tx, -bs.tz);
        worldGroup.add(board);
      });
    });

    // Instanced trees around circuit perimeter (density scaled by quality preset)
    const step = qualityMode === 'eco' ? 14 : (qualityMode === 'balanced' ? 9 : 6);
    const treeTransforms = [];
    for (let i = 0; i < n; i += step) {
      const s = samples[i];
      if (s.isBridge) continue;
      [-1, 1].forEach(side => {
        const off = s.halfWidth + (side < 0 ? s.runoffL : s.runoffR) + 12 + ((i * 19) % 18);
        const tx = s.x + s.rx * side * off;
        const tz = s.z + s.rz * side * off;
        // Skip trees that land too close to another segment (e.g. Suzuka underpass/overpass or Spa hairpins!)
        let tooClose = false;
        for (let k = 0; k < n; k += 2) {
          const o = samples[k];
          if (Math.hypot(tx - o.x, tz - o.z) < o.halfWidth + 10.5) { tooClose = true; break; }
        }
        if (!tooClose) treeTransforms.push({ x: tx, y: s.y, z: tz, sc: 0.9 + ((i * 13) % 7) * 0.14 });
      });
    }
    if (treeTransforms.length) {
      const trunkGeo = new THREE.CylinderGeometry(0.24, 0.34, 3.6, 5);
      const crownGeo = new THREE.ConeGeometry(2.6, 6.8, 6);
      const tInst = new THREE.InstancedMesh(trunkGeo, matTreeTrunk, treeTransforms.length);
      const cInst = new THREE.InstancedMesh(crownGeo, matTreeLeaf, treeTransforms.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < treeTransforms.length; i++) {
        const tf = treeTransforms[i];
        dummy.position.set(tf.x, tf.y + 1.8 * tf.sc, tf.z);
        dummy.rotation.set(0, i * 1.1, 0);
        dummy.scale.set(tf.sc, tf.sc, tf.sc);
        dummy.updateMatrix();
        tInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(tf.x, tf.y + 5.6 * tf.sc, tf.z);
        dummy.updateMatrix();
        cInst.setMatrixAt(i, dummy.matrix);
      }
      tInst.instanceMatrix.needsUpdate = true;
      cInst.instanceMatrix.needsUpdate = true;
      worldGroup.add(tInst, cInst);
    }

    // Large low terrain base below the lowest point of the circuit (eliminates void gaps & road clipping)
    let minY = Infinity;
    for (let i = 0; i < n; i++) {
      if (samples[i].y < minY) minY = samples[i].y;
    }
    const b = track.bounds;
    const baseSize = Math.max(b.span * 2.2, 4200);
    const basePlane = new THREE.Mesh(new THREE.PlaneGeometry(baseSize, baseSize), matGrass);
    basePlane.rotation.x = -Math.PI / 2;
    basePlane.position.set((b.minX + b.maxX) * 0.5, (Number.isFinite(minY) ? minY : 0) - 0.85, (b.minZ + b.maxZ) * 0.5);
    worldGroup.add(basePlane);
  }

  function loadTrack(trackId) {
    // Cleanly dispose previous track geometry
    disposeObject3D(worldGroup, { disposeGeometries: true, disposeMaterials: true, excludeMaterials: sharedWorldMats });
    while (worldGroup.children.length) worldGroup.remove(worldGroup.children[0]);
    hwState = null;
    clearEffects();

    const id = trackId in TRACK_DEFS ? trackId : 'highway';
    currentTrack = createTrack(id);
    const def = currentTrack.def;

    // Atmosphere & Lighting
    scene.background = new THREE.Color(def.skyColor);
    scene.fog = new THREE.FogExp2(def.fogColor, qualityMode === 'eco' ? def.fogDensity * 1.35 : def.fogDensity);
    if (hemiLight) {
      hemiLight.color.setHex(def.hemiSky);
      hemiLight.groundColor.setHex(def.hemiGround);
      hemiLight.intensity = def.hemiInt;
    }
    if (sunLight) {
      sunLight.color.setHex(def.sunColor);
      sunLight.intensity = def.sunInt;
      sunLight.position.set(def.sunPos[0], def.sunPos[1], def.sunPos[2]);
    }

    checkpointGates = [];
    if (currentTrack.type === 'highway') {
      buildHighwayVisuals(currentTrack);
      for (let i = 0; i < 4; i++) {
        checkpointGates.push({ blockIdx: i * 3, s: (i + 1) * 600, name: DISTRICTS[i].name, color: DISTRICTS[i].color });
      }
    } else {
      buildCircuitVisuals(currentTrack);
      const len = currentTrack.totalLen;
      [0, def.sectorSplits[0], def.sectorSplits[1]].forEach((f, idx) => {
        checkpointGates.push({ blockIdx: idx, s: len * f, name: `Sector ${idx + 1}`, color: '#38bdf8' });
      });
    }

    return currentTrack;
  }

  function updateWorld(playerS) {
    if (!currentTrack) return;
    if (currentTrack.type === 'highway' && hwState) {
      rebuildHighwayWindow(currentTrack, playerS, false);
    }
  }

  function applyQuality(mode) {
    qualityMode = mode;
    if (currentTrack) {
      const def = currentTrack.def;
      if (scene.fog) scene.fog.density = mode === 'eco' ? def.fogDensity * 1.35 : def.fogDensity;
    }
    smokeMat.size = mode === 'eco' ? 1.9 : 2.4;
  }

  return {
    loadTrack,
    updateWorld,
    emitTireEffects,
    clearEffects,
    shiftEffectsOrigin,
    applyQuality,
    getTrack: () => currentTrack,
    getCheckpointGates: () => checkpointGates
  };
}
