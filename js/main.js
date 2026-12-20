import * as THREE from '../vendor/three.module.js';
import { loadAllAssets } from './assets.js';
import { BRANDS, CAR_CATALOG, CAR_CATEGORIES, PI_CLASSES, computePerformanceIndex } from './carCatalog.js';
import { TRACK_DEFS, sampleTrackPoint, wrapCircuitDelta, getHighwayAheadSamples, getCircuitMinimapPoints, getTrackWallOffsets } from './tracks.js';
import { createPhysicsState, stepVehiclePhysics, shiftGear, setNeutralGear, resetPhysicsOnTrack, getTargetLaunchRpm, DRIVING_PRESETS, resolveTrackWallCollision, getCarCollisionBox, getCarPerimeterPoints } from './physics.js';
import { DISTRICTS, createWorldManager } from './world.js';
import { playerConfig, computeVehicleSpecs, createVehicleManager } from './vehicles.js';
import { createAudioSystem } from './audio.js';
import { createShowroom } from './showroom.js';
import { createControllerManager } from './gamepad.js';

const QUALITY_PRESETS = {
  eco:      { label: 'ECO',  pixelScale: 0.75, maxCachedGLBs: 2, useClearcoat: false, doubleSidePaint: false, mirrorResScale: 0.5, mirrorEvery: 2, farClip: 340 },
  balanced: { label: 'BAL',  pixelScale: 1.0,  maxCachedGLBs: 3, useClearcoat: true,  doubleSidePaint: false, mirrorResScale: 0.65, mirrorEvery: 1, farClip: 520 },
  high:     { label: 'HIGH', pixelScale: Math.min(2, window.devicePixelRatio || 1), maxCachedGLBs: 4, useClearcoat: true, doubleSidePaint: true, mirrorResScale: 0.9, mirrorEvery: 1, farClip: 760 }
};
const QUALITY_ORDER = ['eco', 'balanced', 'high'];

(async function initGame() {
  const loadStatusEl = document.getElementById('load-status');
  try {
    const isMobile = /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && window.innerWidth <= 920 && !!(window.matchMedia && window.matchMedia('(hover: none)').matches));

    let qualityMode = localStorage.getItem('zv_quality') || (isMobile ? 'eco' : 'balanced');
    if (!(qualityMode in QUALITY_PRESETS)) qualityMode = 'balanced';

    const container = document.getElementById('canvas-container');
    const renderer = new THREE.WebGLRenderer({
      antialias: qualityMode !== 'eco',
      powerPreference: 'default'
    });
    renderer.setPixelRatio(QUALITY_PRESETS[qualityMode].pixelScale);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.autoClear = false;
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x152236);
    scene.fog = new THREE.FogExp2(0x152236, 0.00175);

    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.08, QUALITY_PRESETS[qualityMode].farClip);
    const rearMirrorCam = new THREE.PerspectiveCamera(54, 2.7, 0.25, 130);
    const leftMirrorCam = new THREE.PerspectiveCamera(52, 1.55, 0.25, 110);
    const rightMirrorCam = new THREE.PerspectiveCamera(52, 1.55, 0.25, 110);

    const hemiLight = new THREE.HemisphereLight(0xcbe0ff, 0x1a2332, 1.05);
    scene.add(hemiLight);
    const sunLight = new THREE.DirectionalLight(0xfff3dc, 1.48);
    sunLight.position.set(30, 42, 24);
    sunLight.castShadow = false;
    scene.add(sunLight);

    // ========================================================================
    // STAGGERED OFFSCREEN RENDER-TARGET MIRRORS (~80% less GPU than 3 full passes)
    // ========================================================================
    let mirrorsEnabled = !isMobile;
    const mirrorRearEl = document.getElementById('mirror-rear');
    const mirrorLeftEl = document.getElementById('mirror-left');
    const mirrorRightEl = document.getElementById('mirror-right');
    const mirrorsLayer = document.getElementById('mirrors-layer');
    const bswLeftEl = document.getElementById('bsw-left');
    const bswRightEl = document.getElementById('bsw-right');

    const mirrorRects = { rear: {}, left: {}, right: {} };
    const mirrorRTs = {
      rear:  new THREE.WebGLRenderTarget(180, 56, { depthBuffer: true, stencilBuffer: false }),
      left:  new THREE.WebGLRenderTarget(112, 70, { depthBuffer: true, stencilBuffer: false }),
      right: new THREE.WebGLRenderTarget(112, 70, { depthBuffer: true, stencilBuffer: false })
    };
    const mirrorScene = new THREE.Scene();
    const mirrorOrthoCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
    const mirrorQuads = {};
    const MIRROR_LIST = [['rear', rearMirrorCam], ['left', leftMirrorCam], ['right', rightMirrorCam]];
    MIRROR_LIST.forEach(([key]) => {
      const geo = new THREE.PlaneGeometry(1, 1);
      // Horizontally flip UV so rear-view mirrors behave like real mirrors
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
      const mat = new THREE.MeshBasicMaterial({ map: mirrorRTs[key].texture, depthTest: false, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mirrorScene.add(mesh);
      mirrorQuads[key] = mesh;
    });
    let mirrorRoundIdx = 0;
    let frameCounter = 0;
    let gameState = 'garage';
    let mirrorsNeedFullRefresh = true;

    function layoutMirrors() {
      const w = window.innerWidth, h = window.innerHeight;
      let rw = Math.min(240, Math.max(150, Math.floor(w * 0.20)));
      let rx = Math.floor((w - rw) / 2);
      if (gameState === 'playing' && w >= 640) {
        const leftCol = document.querySelector('.hud-left-col');
        const rightCol = document.querySelector('.hud-right-col');
        if (leftCol && rightCol) {
          const lRect = leftCol.getBoundingClientRect();
          const rRect = rightCol.getBoundingClientRect();
          const availL = Math.ceil(lRect.right + 10);
          const availR = Math.floor(rRect.left - 10);
          if (availR - availL >= 110) {
            rw = Math.min(rw, availR - availL);
            rx = Math.floor((availL + availR - rw) * 0.5);
          }
        }
      }
      const rh = Math.floor(rw * 0.30);
      const sw = Math.min(150, Math.max(106, Math.floor(w * 0.125))), sh = Math.floor(sw * 0.62);
      const sideY = Math.min(Math.floor(h * 0.50), Math.max(Math.floor(h * 0.46), h - sh - 170));

      mirrorRects.rear  = { x: rx, yTop: 12, w: rw, h: rh };
      mirrorRects.left  = { x: 12, yTop: sideY, w: sw, h: sh };
      mirrorRects.right = { x: w - sw - 12, yTop: sideY, w: sw, h: sh };

      const rtScale = QUALITY_PRESETS[qualityMode].mirrorResScale;
      [
        [mirrorRearEl, mirrorRects.rear, rearMirrorCam, 'rear'],
        [mirrorLeftEl, mirrorRects.left, leftMirrorCam, 'left'],
        [mirrorRightEl, mirrorRects.right, rightMirrorCam, 'right']
      ].forEach(([el, r, cam, key]) => {
        el.style.left = r.x + 'px';
        el.style.top = r.yTop + 'px';
        el.style.width = r.w + 'px';
        el.style.height = r.h + 'px';
        cam.aspect = r.w / r.h;
        cam.updateProjectionMatrix();
        mirrorRTs[key].setSize(Math.max(64, Math.floor(r.w * rtScale)), Math.max(40, Math.floor(r.h * rtScale)));
        const yBottom = h - r.yTop - r.h;
        mirrorQuads[key].position.set(r.x + r.w * 0.5, yBottom + r.h * 0.5, 0);
        mirrorQuads[key].scale.set(r.w, r.h, 1);
      });
      mirrorOrthoCam.right = w;
      mirrorOrthoCam.top = h;
      mirrorOrthoCam.updateProjectionMatrix();

      const otTop = (mirrorsEnabled && gameState === 'playing')
        ? (mirrorRects.rear.yTop + mirrorRects.rear.h + 10)
        : 18;
      document.documentElement.style.setProperty('--ot-feed-top', `${otTop}px`);
    }
    layoutMirrors();
    if (typeof ResizeObserver !== 'undefined') {
      const hudResizeObs = new ResizeObserver(() => {
        if (gameState === 'playing') layoutMirrors();
      });
      const lCol = document.querySelector('.hud-left-col');
      const rCol = document.querySelector('.hud-right-col');
      if (lCol) hudResizeObs.observe(lCol);
      if (rCol) hudResizeObs.observe(rCol);
    }

    // Load core 3D assets (only 1 GLB on boot!)
    const loadBarEl = document.getElementById('load-bar-fill');
    const loadingScreenEl = document.getElementById('loading-screen');
    const assets = await loadAllAssets(renderer, (pct, label) => {
      if (loadBarEl) loadBarEl.style.width = `${Math.round(pct * 100)}%`;
      if (loadStatusEl) loadStatusEl.textContent = label;
    });
    if (assets.hdrs.morning) scene.environment = assets.hdrs.morning;

    const world = createWorldManager(scene, renderer, hemiLight, sunLight, qualityMode);
    const vehicles = createVehicleManager(scene, assets);
    const audio = createAudioSystem();
    const showroom = createShowroom(assets, vehicles);
    const srLoadingPillEl = document.getElementById('sr-loading-pill');
    const srLoadingTxtEl = document.getElementById('sr-loading-txt');
    showroom.setLoadingListener((loading, def) => {
      if (srLoadingPillEl) srLoadingPillEl.classList.toggle('hidden', !loading);
      if (loading && srLoadingTxtEl) {
        srLoadingTxtEl.textContent = def ? `Loading ${def.brand} ${def.name}...` : 'Loading 3D model...';
      }
    });

    // Apply initial quality settings across subsystems
    function applyQualityPreset(nextMode) {
      qualityMode = nextMode in QUALITY_PRESETS ? nextMode : 'balanced';
      localStorage.setItem('zv_quality', qualityMode);
      const q = QUALITY_PRESETS[qualityMode];
      renderer.setPixelRatio(q.pixelScale);
      renderer.setSize(window.innerWidth, window.innerHeight);
      camera.far = q.farClip;
      camera.updateProjectionMatrix();
      assets.setMaxCachedModels(q.maxCachedGLBs);
      vehicles.setQualitySettings({ useClearcoat: q.useClearcoat, doubleSidePaint: q.doubleSidePaint });
      world.applyQuality(qualityMode);
      layoutMirrors();

      const lbl = `GFX: ${q.label}`;
      const b1 = document.getElementById('btn-sr-gfx');
      const b2 = document.getElementById('btn-hud-gfx');
      if (b1) b1.textContent = lbl;
      if (b2) b2.textContent = lbl;
      document.querySelectorAll('#pause-gfx-row .sr-mode').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.gfx === qualityMode);
      });
    }
    applyQualityPreset(qualityMode);

    let cachedSpecs = null;
    function getSpecs() {
      if (!cachedSpecs) cachedSpecs = computeVehicleSpecs();
      return cachedSpecs;
    }
    function invalidateSpecs() { cachedSpecs = null; }

    // Track state
    let activeTrackId = 'highway';
    let activeTrack = world.loadTrack(activeTrackId);
    let trafficDensity = localStorage.getItem('zv_traffic') || 'normal';

    // Driving Physics Preset (Default: Sport — balanced assists; persisted in localStorage)
    const PRESET_ORDER = ['beginner', 'sport', 'pro', 'hardcore'];
    let activeDrivingPreset = localStorage.getItem('zv_drive_preset') || 'sport';
    if (activeDrivingPreset !== 'custom' && !(activeDrivingPreset in DRIVING_PRESETS)) {
      activeDrivingPreset = 'sport';
    }
    const basePreset = DRIVING_PRESETS[activeDrivingPreset === 'custom' ? 'sport' : activeDrivingPreset];
    const assists = { ...basePreset };
    if (activeDrivingPreset === 'custom') {
      try {
        const saved = JSON.parse(localStorage.getItem('zv_assists') || '{}');
        if (typeof saved.abs === 'boolean') assists.abs = saved.abs;
        if (typeof saved.tc === 'boolean') assists.tc = saved.tc;
        if (typeof saved.esc === 'boolean') assists.esc = saved.esc;
        if (typeof saved.csa === 'boolean') assists.csa = saved.csa;
        if (typeof saved.tcStrength === 'number') assists.tcStrength = saved.tcStrength;
        if (typeof saved.escStrength === 'number') assists.escStrength = saved.escStrength;
        if (typeof saved.csaStrength === 'number') assists.csaStrength = saved.csaStrength;
        if (typeof saved.steerSmooth === 'number') assists.steerSmooth = saved.steerSmooth;
      } catch (_) {}
    }

    let playerCarDirty = true;
    let gameMode = 'career';
    let credits = parseInt(localStorage.getItem('zv_credits') || '25000', 10);
    const best0100ByCar = JSON.parse(localStorage.getItem('zv_best0100') || '{}');

    const phys = createPhysicsState(getSpecs(), activeTrack, activeTrack.def.defaultSpawnS, activeTrack.def.defaultLatOffset);
    const camPosSmooth = new THREE.Vector3(0, 2.5, 65);
    const camLookSmooth = new THREE.Vector3(0, 1.0, 40);
    function snapChaseCamera() {
      const fwdX = -Math.sin(phys.yaw), fwdZ = -Math.cos(phys.yaw);
      camPosSmooth.set(phys.x - fwdX * 5.45, phys.y + 2.05 - Math.sin(phys.slope) * 1.4, phys.z - fwdZ * 5.45);
      camLookSmooth.set(phys.x + fwdX * 14, phys.y + 0.95 + Math.sin(phys.slope) * 3.5, phys.z + fwdZ * 14);
    }
    snapChaseCamera();

    // Circuit lap timing state
    const lapState = {
      lap: 1,
      curTime: 0,
      bestTime: null,
      sectorTimes: [null, null, null],
      sectorStart: 0,
      lastSectorIdx: 0,
      prevS: phys.s
    };

    function resetLapState() {
      lapState.lap = 1;
      lapState.curTime = 0;
      lapState.bestTime = null;
      lapState.sectorTimes = [null, null, null];
      lapState.sectorStart = 0;
      lapState.lastSectorIdx = 0;
      lapState.prevS = phys.s;
    }

    function formatLapTime(sec) {
      if (sec == null || !Number.isFinite(sec)) return '--:--.--';
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      const cs = Math.floor((sec % 1) * 100);
      return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    }

    function switchTrack(trackId) {
      if (!(trackId in TRACK_DEFS)) return;
      activeTrackId = trackId;
      activeTrack = world.loadTrack(trackId);
      const def = activeTrack.def;
      invalidateSpecs();
      resetPhysicsOnTrack(phys, getSpecs(), activeTrack, def.defaultSpawnS, def.defaultLatOffset);
      snapChaseCamera();
      mirrorsNeedFullRefresh = true;
      resetLapState();
      scoreState.combo = 1.0;
      scoreState.comboTimer = 0;
      careerProgress = 0;
      timeAttackTimer = 32.0;
      nextCheckpointIdx = 0;

      if (activeTrack.type === 'highway') {
        world.updateWorld(phys.s);
        vehicles.setTrafficDensity(trafficDensity, phys.s, activeTrack);
      } else {
        vehicles.clearTraffic();
      }

      document.querySelectorAll('#track-selector .sr-mode, #pause-track-row .sr-mode').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.track === trackId);
      });
      const tb = document.getElementById('sr-traffic-bar');
      if (tb) tb.classList.toggle('hidden', activeTrack.type !== 'highway');
      const modeSel = document.getElementById('mode-selector');
      if (modeSel) modeSel.classList.toggle('hidden', activeTrack.type !== 'highway');
      const mCard = document.getElementById('mission-card');
      const lCard = document.getElementById('circuit-lap-card');
      if (mCard) mCard.classList.toggle('hidden', activeTrack.type !== 'highway');
      if (lCard) lCard.classList.toggle('hidden', activeTrack.type === 'highway');
      const mmLbl = document.getElementById('minimap-lbl');
      if (mmLbl) mmLbl.textContent = activeTrack.type === 'highway' ? 'Curved GPS' : activeTrack.def.shortName;
      const lapName = document.getElementById('lap-track-name');
      if (lapName) lapName.textContent = activeTrack.def.name.toUpperCase();

      updateMissionHUD();
      updateScoreHUD();
      syncShowroomOverlayOffsets();
    }

    if (loadingScreenEl) loadingScreenEl.classList.add('hidden');

    // ========================================================================
    // FORZA HORIZON / GT7 STYLE MULTI-COLUMN VISUAL GARAGE BROWSER
    // ========================================================================
    const FAV_STORAGE_KEY = 'zv_favorites';
    const favoriteIds = new Set();
    try {
      const rawFavs = JSON.parse(localStorage.getItem(FAV_STORAGE_KEY) || '[]');
      if (Array.isArray(rawFavs)) rawFavs.forEach(id => { if (typeof id === 'string') favoriteIds.add(id); });
    } catch (_) {}
    function saveFavorites() {
      try { localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify([...favoriteIds])); } catch (_) {}
    }

    const PI_CLASS_CSS = { D: 'pi-d', C: 'pi-c', B: 'pi-b', A: 'pi-a', S: 'pi-s', 'S+': 'pi-sp', X: 'pi-x' };
    const CAT_LABEL_MAP = new Map(CAR_CATEGORIES.map(cat => [cat.id, cat.label]));
    const carMetaCache = new Map();
    function getCarMeta(c) {
      let m = carMetaCache.get(c.id);
      if (m) return m;
      const pi = computePerformanceIndex(c);
      const isEV = /Dual-Motor|HyperEV|HyperV8s|Electric/i.test(c.engineCode || '') || c.category === 'ev';
      const aspShort = isEV ? 'EV' : (c.aspiration === 'NA' ? 'NA' : (c.aspiration === 'SUPERCHARGED' ? 'SC' : (c.aspiration === 'TWIN-TURBO' ? 'TT' : 'TURBO')));
      const aeroArea = { exotic: 2.05, coupe: 2.22, saloon: 2.28, sedan: 2.38, hatch: 2.35, wagon: 2.45, muscle: 2.42, suv: 3.02, pickup: 3.18, van: 3.45, minivan: 3.10, kei: 2.05 }[c.chassis] || 2.30;
      const eff = c.drivetrain === 'AWD' ? 0.85 : 0.90;
      const watts = c.hp * 745.7 * eff * 0.92;
      const cd = (c.drag || 0.29) * 1.18;
      const vTop = Math.pow(watts / Math.max(0.22, 0.5 * 1.225 * aeroArea * cd), 1 / 3);
      const estTopKmh = Math.max(115, Math.min(445, Math.round(vTop * 3.6)));
      const catId = c.category || 'sports';
      const catLabel = CAT_LABEL_MAP.get(catId) || catId;
      const searchBlob = `${c.brand} ${c.name} ${c.year || ''} ${c.engineCode || ''} ${c.chassis} ${c.drivetrain} ${c.aspiration} ${catLabel} ${pi.cls}`.toLowerCase();
      m = { pi, isEV, aspShort, estTopKmh, catId, catLabel, searchBlob };
      carMetaCache.set(c.id, m);
      return m;
    }

    const ALL_BRANDS = Array.from(new Set([...BRANDS, ...CAR_CATALOG.map(c => c.brand)]));

    const garageFilters = {
      category: 'all',
      piClass: 'All',
      drive: 'All',
      brand: 'All',
      favOnly: false,
      query: '',
      sort: 'pi_desc'
    };

    let showroomRoster = CAR_CATALOG;
    let showroomIndex = 0;
    let carDropdownOpen = false;

    const srTopEl = document.querySelector('.sr-top');
    const srActiveFilterChip = document.getElementById('sr-active-filter-chip');
    const srTopPiEl = document.getElementById('sr-top-pi');
    function syncShowroomOverlayOffsets() {
      if (!srTopEl || gameState !== 'garage') return;
      const rect = srTopEl.getBoundingClientRect();
      if (rect.height > 0) {
        const topPx = `${Math.ceil(rect.bottom + 8)}px`;
        document.documentElement.style.setProperty('--sr-drawer-top', topPx);
        document.documentElement.style.setProperty('--sr-dd-top', topPx);
        if (window.innerWidth > 640) {
          document.documentElement.style.setProperty('--sr-tb-top', topPx);
        }
      }
    }

    const dynoCanvas = document.getElementById('dyno-canvas');
    const dynoCtx = dynoCanvas ? dynoCanvas.getContext('2d') : null;
    const srCounterEl = document.getElementById('sr-counter');
    const btnCarDropdown = document.getElementById('btn-car-dropdown');
    const carDropdownPanel = document.getElementById('garage-browser');
    const btnGbClose = document.getElementById('btn-gb-close');
    const carDdSearchEl = document.getElementById('car-dd-search');
    const carDdCountEl = document.getElementById('car-dd-count');
    const gbSortEl = document.getElementById('gb-sort');
    const gbFavToggleEl = document.getElementById('gb-fav-toggle');
    const gbFavCountEl = document.getElementById('gb-fav-count');
    const gbResetBtnEl = document.getElementById('gb-reset-filters');
    const gbCatTabsEl = document.getElementById('gb-cat-tabs');
    function syncCatScrollFade() {
      if (!gbCatTabsEl) return;
      const canL = gbCatTabsEl.scrollLeft > 4;
      const canR = gbCatTabsEl.scrollLeft + gbCatTabsEl.clientWidth < gbCatTabsEl.scrollWidth - 4;
      gbCatTabsEl.classList.toggle('has-scroll-left', canL);
      gbCatTabsEl.classList.toggle('has-scroll-right', canR);
    }
    gbCatTabsEl?.addEventListener('scroll', syncCatScrollFade, { passive: true });
    const gbPiPillsEl = document.getElementById('gb-pi-pills');
    const gbDrivePillsEl = document.getElementById('gb-drive-pills');
    const gbBrandListEl = document.getElementById('gb-brand-list');
    const gbGridEl = document.getElementById('gb-grid');
    const srCarIdBtn = document.getElementById('sr-car-id-btn');
    if (carDdSearchEl) {
      carDdSearchEl.placeholder = `Search ${CAR_CATALOG.length} real 3D cars (brand, model, engine, year, class)...`;
    }

    function getChassisSvgIcon(chassis, color) {
      const c = color || '#38bdf8';
      const bodies = {
        suv:     '<path d="M5 20v-4l4-7h25l8 5 15 1.5c1.5.2 2.5 1.3 2.5 2.7V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M12 10h20l6 4H10z" fill="#0b1220" opacity=".78"/>',
        pickup:  '<path d="M4 20v-4.5l3-1.2V11h16l10-4h13l6 6.5 7 1.2c1.4.2 2 1.2 2 2.4V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M33 8.5h11l5 4.8H31z" fill="#0b1220" opacity=".78"/><rect x="6" y="13" width="16" height="2" rx="1" fill="#0b1220" opacity=".55"/>',
        van:     '<path d="M5 20v-10.5c0-1.5 1.1-2.5 2.6-2.5h33l9 4.5 8 2.2c1.6.4 2.4 1.4 2.4 2.8V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M39 8.5h7l6 4.5h-13z" fill="#0b1220" opacity=".78"/><rect x="9" y="9" width="26" height="4.5" rx="1.2" fill="#0b1220" opacity=".32"/>',
        minivan: '<path d="M5 20v-5l4-7.5h29l9 5 11 2c1.6.3 2.5 1.3 2.5 2.6V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M11 9.5h25l7 3.8H9z" fill="#0b1220" opacity=".78"/>',
        kei:     '<path d="M10 20v-4.5l3-7.5h25l6 5 9 1.6c1.2.2 2 1.2 2 2.4V20h-4.5a4.5 4.5 0 0 1-9 0H24a4.5 4.5 0 0 1-9 0z" fill="' + c + '"/><path d="M15 9.5h20l5 3.8H14z" fill="#0b1220" opacity=".78"/>',
        hatch:   '<path d="M7 20v-4l3-7h18l10 5 16 2c1.8.3 2.5 1.3 2.5 2.5V20h-5a5 5 0 0 1-10 0H22a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M12 10h14l7 4H10z" fill="#0b1220" opacity=".78"/>',
        wagon:   '<path d="M5 20v-4l3-7h26l8 5 15 2c1.8.3 2.5 1.3 2.5 2.5V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M10 10h22l7 4H9z" fill="#0b1220" opacity=".78"/>',
        saloon:  '<path d="M5 20v-3.5l6-4.5 9-3.5h15l10 4 13 2c1.8.4 2.5 1.3 2.5 2.5V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M19 9.5h14l8 3.5H14z" fill="#0b1220" opacity=".78"/>',
        sedan:   '<path d="M6 20v-3.5l5-4.5 9-3.5h14l9 4 14 2c1.8.4 2.5 1.3 2.5 2.5V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M19 9.5h13l7 3.5H14z" fill="#0b1220" opacity=".78"/>',
        coupe:   '<path d="M6 20v-3l6-4 9-4h12l10 4.5 14 1.8c1.8.4 2.5 1.2 2.5 2.4V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M19 10h12l8 3.5H15z" fill="#0b1220" opacity=".78"/>',
        muscle:  '<path d="M5 20v-4l4-3.5 10-4h13l9 4.5 16 1.2c1.8.3 2.5 1.3 2.5 2.5V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M18 9.5h12l7 3.5H14z" fill="#0b1220" opacity=".78"/>',
        classic: '<path d="M5 20v-3.5c1-4 7-7.5 16-7.5h12c7 0 12 3 15 5l11 1.5c1.5.2 2 1.1 2 2.3V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M20 10.5h11l8 3.2H16z" fill="#0b1220" opacity=".78"/>',
        exotic:  '<path d="M5 20v-2.5l5-3 12-5h11l11 4.5 13 2.2c1.6.3 2.5 1.1 2.5 2.3V20h-5a5 5 0 0 1-10 0H21a5 5 0 0 1-10 0z" fill="' + c + '"/><path d="M21 10.5h10l8 3.5H16z" fill="#0b1220" opacity=".80"/>'
      };
      const path = bodies[chassis] || bodies.coupe;
      return `<svg viewBox="0 0 64 28" xmlns="http://www.w3.org/2000/svg">${path}<circle cx="16" cy="20" r="4" fill="#1e293b" stroke="#e2e8f0" stroke-width="1.3"/><circle cx="48" cy="20" r="4" fill="#1e293b" stroke="#e2e8f0" stroke-width="1.3"/></svg>`;
    }

    function applyPiBadge(el, piObj) {
      if (!el || !piObj) return;
      el.textContent = `${piObj.cls} ${piObj.score}`;
      el.className = 'pi-badge ' + (PI_CLASS_CSS[piObj.cls] || 'pi-b');
      if (piObj.color) el.style.background = piObj.color;
    }

    function syncPaintUI(color) {
      const el = document.getElementById('custom-paint');
      if (el) el.value = color;
      document.querySelectorAll('#paint-swatches .swatch').forEach(sw => {
        sw.classList.toggle('active', sw.dataset.color.toLowerCase() === color.toLowerCase());
      });
    }
    function syncConfigChipUI(key, val) {
      document.querySelectorAll(`.chip-row[data-config="${key}"] .mod-chip`).forEach(ch => ch.classList.toggle('active', ch.dataset.val === val));
      document.querySelectorAll(`.dot-row[data-config="${key}"] .dot-chip`).forEach(ch => ch.classList.toggle('active', ch.dataset.val === val));
    }
    function applyCarDefSelection(c) {
      if (!c) return;
      playerConfig.carId = c.id;
      playerConfig.paint = c.defaultColor;
      playerConfig.spoiler = c.defaultSpoiler || 'none';
      playerConfig.rims = c.defaultRims || 'silver';
      playerConfig.finish = c.defaultFinish || 'gloss';
      syncPaintUI(c.defaultColor);
      syncConfigChipUI('spoiler', playerConfig.spoiler);
      syncConfigChipUI('rims', playerConfig.rims);
      syncConfigChipUI('finish', playerConfig.finish);
    }

    function matchesGarageFilters(c, omitKey = '') {
      const m = getCarMeta(c);
      if (omitKey !== 'category' && garageFilters.category !== 'all' && m.catId !== garageFilters.category) return false;
      if (omitKey !== 'piClass' && garageFilters.piClass !== 'All' && m.pi.cls !== garageFilters.piClass) return false;
      if (omitKey !== 'drive' && garageFilters.drive !== 'All' && c.drivetrain !== garageFilters.drive) return false;
      if (omitKey !== 'brand' && garageFilters.brand !== 'All' && c.brand !== garageFilters.brand) return false;
      if (omitKey !== 'favOnly' && garageFilters.favOnly && !favoriteIds.has(c.id)) return false;
      if (omitKey !== 'query' && garageFilters.query) {
        if (!m.searchBlob.includes(garageFilters.query)) return false;
      }
      return true;
    }

    function getFilteredGarageCars() {
      const list = CAR_CATALOG.filter(c => matchesGarageFilters(c));
      switch (garageFilters.sort) {
        case 'pi_asc':   list.sort((a, b) => getCarMeta(a).pi.score - getCarMeta(b).pi.score); break;
        case 'hp_desc':  list.sort((a, b) => b.hp - a.hp); break;
        case 'spd_desc': list.sort((a, b) => getCarMeta(b).estTopKmh - getCarMeta(a).estTopKmh); break;
        case 'wt_asc':   list.sort((a, b) => a.mass - b.mass); break;
        case 'brand_asc':list.sort((a, b) => (`${a.brand} ${a.name}`).localeCompare(`${b.brand} ${b.name}`)); break;
        case 'fav_first':list.sort((a, b) => (favoriteIds.has(b.id) ? 1 : 0) - (favoriteIds.has(a.id) ? 1 : 0) || getCarMeta(b).pi.score - getCarMeta(a).pi.score); break;
        case 'pi_desc':
        default:         list.sort((a, b) => getCarMeta(b).pi.score - getCarMeta(a).pi.score); break;
      }
      return list;
    }

    function hasActiveGarageFilter() {
      return garageFilters.category !== 'all' || garageFilters.piClass !== 'All' ||
        garageFilters.drive !== 'All' || garageFilters.brand !== 'All' ||
        garageFilters.favOnly || !!garageFilters.query;
    }

    function syncActiveFilterChip() {
      if (!srActiveFilterChip) return;
      const parts = [];
      if (garageFilters.favOnly) parts.push('★ Fav');
      if (garageFilters.category !== 'all') parts.push(CAT_LABEL_MAP.get(garageFilters.category) || garageFilters.category);
      if (garageFilters.piClass !== 'All') parts.push(`Class ${garageFilters.piClass}`);
      if (garageFilters.drive !== 'All') parts.push(garageFilters.drive);
      if (garageFilters.brand !== 'All') parts.push(garageFilters.brand);
      if (garageFilters.query) parts.push(`"${garageFilters.query}"`);
      const any = parts.length > 0;
      srActiveFilterChip.classList.toggle('hidden', !any);
      if (any) srActiveFilterChip.textContent = `${parts.slice(0, 2).join(' · ')}${parts.length > 2 ? ` +${parts.length - 2}` : ''} ✕`;
      if (gbResetBtnEl) gbResetBtnEl.classList.toggle('hidden', !any);
    }

    function resetGarageFilters() {
      garageFilters.category = 'all';
      garageFilters.piClass = 'All';
      garageFilters.drive = 'All';
      garageFilters.brand = 'All';
      garageFilters.favOnly = false;
      garageFilters.query = '';
      if (carDdSearchEl) carDdSearchEl.value = '';
      renderGarageBrowser();
    }

    function renderGarageBrowser() {
      if (gbFavCountEl) gbFavCountEl.textContent = String(favoriteIds.size);
      gbFavToggleEl?.classList.toggle('active', garageFilters.favOnly);
      syncActiveFilterChip();

      // Category Tabs with live counts
      if (gbCatTabsEl) {
        gbCatTabsEl.innerHTML = '';
        const catFrag = document.createDocumentFragment();
        CAR_CATEGORIES.forEach(cat => {
          const cnt = cat.id === 'all'
            ? CAR_CATALOG.filter(c => matchesGarageFilters(c, 'category')).length
            : CAR_CATALOG.filter(c => getCarMeta(c).catId === cat.id && matchesGarageFilters(c, 'category')).length;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gb-cat-tab' + (garageFilters.category === cat.id ? ' active' : '');
          btn.innerHTML = `<span>${cat.label}</span><span class="gb-cat-cnt">${cnt}</span>`;
          btn.addEventListener('click', () => { garageFilters.category = cat.id; renderGarageBrowser(); });
          catFrag.appendChild(btn);
        });
        gbCatTabsEl.appendChild(catFrag);
        requestAnimationFrame(syncCatScrollFade);
      }

      // PI Class Pills with Forza colors & live counts
      if (gbPiPillsEl) {
        gbPiPillsEl.innerHTML = '';
        const lbl = document.createElement('span');
        lbl.className = 'gb-sf-lbl';
        lbl.textContent = 'CLASS';
        gbPiPillsEl.appendChild(lbl);
        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'gb-sf-pill' + (garageFilters.piClass === 'All' ? ' active' : '');
        allBtn.textContent = 'All';
        allBtn.addEventListener('click', () => { garageFilters.piClass = 'All'; renderGarageBrowser(); });
        gbPiPillsEl.appendChild(allBtn);
        PI_CLASSES.forEach(pc => {
          const cnt = CAR_CATALOG.filter(c => getCarMeta(c).pi.cls === pc.id && matchesGarageFilters(c, 'piClass')).length;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gb-sf-pill gb-pi-pill' + (garageFilters.piClass === pc.id ? ' active' : '');
          btn.innerHTML = `<i class="gb-pi-dot" style="background:${pc.color}"></i><span>${pc.label}</span><span class="gb-cat-cnt">${cnt}</span>`;
          btn.addEventListener('click', () => { garageFilters.piClass = pc.id; renderGarageBrowser(); });
          gbPiPillsEl.appendChild(btn);
        });
      }

      // Drivetrain Pills active state
      gbDrivePillsEl?.querySelectorAll('.gb-sf-pill').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.drive === garageFilters.drive);
      });

      // Brand Sidebar with live counts
      if (gbBrandListEl) {
        gbBrandListEl.innerHTML = '';
        const bFrag = document.createDocumentFragment();
        const addBrandItem = (bName, cnt) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gb-brand-item' + (garageFilters.brand === bName ? ' active' : '');
          btn.innerHTML = `<span>${bName === 'All' ? 'All Brands' : bName}</span><span class="gb-brand-cnt">${cnt}</span>`;
          btn.addEventListener('click', () => { garageFilters.brand = bName; renderGarageBrowser(); });
          bFrag.appendChild(btn);
        };
        addBrandItem('All', CAR_CATALOG.filter(c => matchesGarageFilters(c, 'brand')).length);
        ALL_BRANDS.forEach(b => {
          const cnt = CAR_CATALOG.filter(c => c.brand === b && matchesGarageFilters(c, 'brand')).length;
          if (cnt > 0 || garageFilters.brand === b) addBrandItem(b, cnt);
        });
        gbBrandListEl.appendChild(bFrag);
      }

      // Multi-Column Car Cards Grid
      const items = getFilteredGarageCars();
      if (carDdCountEl) carDdCountEl.textContent = `${items.length} ${items.length === 1 ? 'car' : 'cars'}`;
      if (!gbGridEl) return;
      gbGridEl.innerHTML = '';
      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'gb-empty';
        empty.textContent = 'No cars match your current filters — click Reset to see all cars.';
        gbGridEl.appendChild(empty);
        return;
      }
      const gFrag = document.createDocumentFragment();
      items.forEach(c => {
        const m = getCarMeta(c);
        const isFav = favoriteIds.has(c.id);
        const isActive = c.id === playerConfig.carId;
        const card = document.createElement('div');
        card.className = 'gc-card' + (isActive ? ' active' : '');
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        const piClassName = PI_CLASS_CSS[m.pi.cls] || 'pi-b';
        const tintBg = `radial-gradient(ellipse at 50% 62%, ${c.defaultColor}40 0%, rgba(7,12,24,0.88) 78%)`;
        card.innerHTML =
          `<div class="gc-top">` +
            `<div class="gc-top-left">` +
              `<span class="pi-badge ${piClassName}" style="background:${m.pi.color}">${m.pi.cls} ${m.pi.score}</span>` +
              (c.year ? `<span class="gc-year">${c.year}</span>` : '') +
            `</div>` +
            `<button type="button" class="gc-fav${isFav ? ' on' : ''}" title="${isFav ? 'Remove Favorite' : 'Add Favorite'}" aria-label="Toggle Favorite">${isFav ? '★' : '☆'}</button>` +
          `</div>` +
          `<div class="gc-stage" style="background:${tintBg}">` +
            getChassisSvgIcon(c.chassis, c.defaultColor) +
            (isActive ? '<span class="gc-on-stage">ON STAGE</span>' : '') +
          `</div>` +
          `<div class="gc-id">` +
            `<span class="gc-brand">${c.brand}</span>` +
            `<span class="gc-name" title="${c.brand} ${c.name}">${c.name}</span>` +
          `</div>` +
          `<div class="gc-tags">` +
            `<span class="gc-tag cat">${m.catLabel}</span>` +
            `<span class="gc-tag">${c.drivetrain}</span>` +
            `<span class="gc-tag${m.isEV ? ' ev' : ''}">${m.aspShort}</span>` +
          `</div>` +
          `<div class="gc-stats">` +
            `<div class="gc-stat-cell"><span class="gc-stat-lbl">Power</span><span>${c.hp} HP</span></div>` +
            `<div class="gc-stat-cell"><span class="gc-stat-lbl">Top</span><span>${m.estTopKmh} km/h</span></div>` +
            `<div class="gc-stat-cell"><span class="gc-stat-lbl">Weight</span><span>${c.mass} kg</span></div>` +
          `</div>`;

        const favBtn = card.querySelector('.gc-fav');
        favBtn?.addEventListener('click', ev => {
          ev.stopPropagation();
          if (favoriteIds.has(c.id)) favoriteIds.delete(c.id);
          else favoriteIds.add(c.id);
          saveFavorites();
          renderGarageBrowser();
        });
        const pickCar = () => {
          const nextRoster = items.length ? items : CAR_CATALOG;
          showroomRoster = nextRoster;
          showroomIndex = Math.max(0, showroomRoster.findIndex(x => x.id === c.id));
          applyCarDefSelection(showroomRoster[showroomIndex]);
          playerCarDirty = true;
          showroom.setRoster(showroomRoster, showroomIndex);
          updateGarageStatsAndDynoUI();
          setCarDropdownOpen(false);
        };
        card.addEventListener('click', pickCar);
        card.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pickCar(); } });
        gFrag.appendChild(card);
      });
      gbGridEl.appendChild(gFrag);
    }

    function setCarDropdownOpen(open) {
      carDropdownOpen = !!open;
      if (carDropdownPanel) carDropdownPanel.classList.toggle('hidden', !carDropdownOpen);
      showroomUi?.classList.toggle('dd-open', carDropdownOpen);
      if (carDropdownOpen) {
        syncShowroomOverlayOffsets();
        setDrawerOpen(false);
        renderGarageBrowser();
        if (carDdSearchEl) setTimeout(() => carDdSearchEl.focus(), 20);
      }
    }
    btnCarDropdown?.addEventListener('click', e => { e.stopPropagation(); setCarDropdownOpen(!carDropdownOpen); });
    btnGbClose?.addEventListener('click', () => setCarDropdownOpen(false));
    srCarIdBtn?.addEventListener('click', e => { e.stopPropagation(); setCarDropdownOpen(!carDropdownOpen); });
    srActiveFilterChip?.addEventListener('click', () => {
      resetGarageFilters();
      showroomRoster = CAR_CATALOG;
      showroomIndex = Math.max(0, showroomRoster.findIndex(c => c.id === playerConfig.carId));
      showroom.setRoster(showroomRoster, showroomIndex);
      updateGarageStatsAndDynoUI();
    });
    gbResetBtnEl?.addEventListener('click', resetGarageFilters);
    gbFavToggleEl?.addEventListener('click', () => { garageFilters.favOnly = !garageFilters.favOnly; renderGarageBrowser(); });
    gbSortEl?.addEventListener('change', e => { garageFilters.sort = e.target.value; renderGarageBrowser(); });
    gbDrivePillsEl?.querySelectorAll('.gb-sf-pill').forEach(btn => {
      btn.addEventListener('click', () => { garageFilters.drive = btn.dataset.drive || 'All'; renderGarageBrowser(); });
    });
    carDdSearchEl?.addEventListener('input', e => {
      garageFilters.query = (e.target.value || '').trim().toLowerCase();
      renderGarageBrowser();
    });

    function selectShowroomIndex(nextIdx) {
      if (!showroomRoster.length) return;
      showroomIndex = ((nextIdx % showroomRoster.length) + showroomRoster.length) % showroomRoster.length;
      applyCarDefSelection(showroomRoster[showroomIndex]);
      playerCarDirty = true;
      updateGarageStatsAndDynoUI();
      showroom.setIndex(showroomIndex);
    }
    function stepShowroom(delta) { selectShowroomIndex(showroomIndex + delta); }

    function drawDynoGraph(specs) {
      if (!dynoCtx) return;
      const w = dynoCanvas.width, h = dynoCanvas.height;
      dynoCtx.clearRect(0, 0, w, h);
      dynoCtx.strokeStyle = 'rgba(255,255,255,0.08)';
      dynoCtx.lineWidth = 1;
      for (let y = 16; y < h; y += 18) { dynoCtx.beginPath(); dynoCtx.moveTo(0, y); dynoCtx.lineTo(w, y); dynoCtx.stroke(); }
      const pts = specs.dynoPoints;
      if (!pts || !pts.length) return;
      const maxVal = Math.max(400, specs.hp * 1.15, specs.torqueNm * 1.15);
      dynoCtx.strokeStyle = '#f59e0b'; dynoCtx.lineWidth = 2; dynoCtx.beginPath();
      pts.forEach((p, i) => { const x = 6 + (i / (pts.length - 1)) * (w - 12), y = h - 10 - (p.torque / maxVal) * (h - 20); if (i === 0) dynoCtx.moveTo(x, y); else dynoCtx.lineTo(x, y); });
      dynoCtx.stroke();
      dynoCtx.strokeStyle = '#38bdf8'; dynoCtx.lineWidth = 2; dynoCtx.beginPath();
      pts.forEach((p, i) => { const x = 6 + (i / (pts.length - 1)) * (w - 12), y = h - 10 - (p.hp / maxVal) * (h - 20); if (i === 0) dynoCtx.moveTo(x, y); else dynoCtx.lineTo(x, y); });
      dynoCtx.stroke();
      dynoCtx.fillStyle = '#f59e0b'; dynoCtx.font = '700 8.5px Inter, sans-serif'; dynoCtx.fillText(`TRQ ${specs.torqueNm}Nm`, 6, 11);
      dynoCtx.fillStyle = '#38bdf8'; dynoCtx.fillText(`PWR ${specs.hp}HP`, 78, 11);
      dynoCtx.fillStyle = '#94a3b8'; dynoCtx.fillText(`${specs.redline} RPM`, w - 48, h - 3);
    }

    function updateGarageStatsAndDynoUI() {
      invalidateSpecs();
      const s = getSpecs();
      const brandLblEl = document.getElementById('garage-brand-lbl');
      if (brandLblEl) brandLblEl.textContent = s.base.brand;
      document.getElementById('garage-car-title').textContent = s.base.name;
      document.getElementById('garage-eng-tag').textContent = s.base.engineCode;
      const driveEl = document.getElementById('garage-drive-tag');
      if (driveEl) driveEl.textContent = `${s.drivetrain} · ${s.chassisDyn.layout}`;
      const aspEl = document.getElementById('garage-asp-tag');
      if (aspEl) {
        aspEl.textContent = s.isEV ? 'EV' : (s.maxBoostBar > 0 ? `${s.aspiration} ${s.maxBoostBar}B` : 'NA');
        aspEl.classList.toggle('asp-na', s.aspiration === 'NA' && !s.isEV);
        aspEl.classList.toggle('asp-sc', s.aspiration === 'SUPERCHARGED' || s.isEV);
      }
      const piObj = getCarMeta(s.base).pi;
      applyPiBadge(srTopPiEl, piObj);
      applyPiBadge(document.getElementById('garage-pi-badge'), piObj);
      if (srCounterEl) srCounterEl.textContent = `${showroomIndex + 1} / ${showroomRoster.length}`;
      document.getElementById('st-spd').style.width = `${Math.min(100, (s.topSpeedKmh / 430) * 100)}%`;
      document.getElementById('stn-spd').textContent = `${s.topSpeedKmh} km/h`;
      document.getElementById('st-pwr').style.width = `${Math.min(100, (s.hp / 1300) * 100)}%`;
      document.getElementById('stn-pwr').textContent = `${s.hp} HP`;
      document.getElementById('st-trq').style.width = `${Math.min(100, (s.torqueNm / 1400) * 100)}%`;
      document.getElementById('stn-trq').textContent = `${s.torqueNm} Nm`;
      document.getElementById('st-grp').style.width = `${Math.min(100, (s.cornerG / 2.0) * 100)}%`;
      document.getElementById('stn-grp').textContent = `${s.cornerG.toFixed(2)} G`;
      document.getElementById('hud-car-name').textContent = `${s.base.brand} ${s.base.name}`;
      document.getElementById('hud-asp-badge').textContent = `${s.base.engineCode} · ${s.isEV ? 'EV' : s.aspiration}`;
      const lcLbl = document.getElementById('lc-rpm-lbl');
      if (lcLbl) lcLbl.textContent = String(getTargetLaunchRpm(s));
      const lcBestEl = document.getElementById('lc-best');
      if (lcBestEl) lcBestEl.textContent = best0100ByCar[s.base.id] ? `${best0100ByCar[s.base.id].toFixed(2)}s` : '—';
      drawDynoGraph(s);
    }

    syncActiveFilterChip();
    showroomIndex = Math.max(0, showroomRoster.findIndex(c => c.id === playerConfig.carId));
    applyCarDefSelection(showroomRoster[showroomIndex]);
    showroom.setRoster(showroomRoster, showroomIndex);
    updateGarageStatsAndDynoUI();

    // ========================================================================
    // TRANSMISSION, LAUNCH RPM, ASSISTS, TRACK & QUALITY CONTROLS
    // ========================================================================
    const creditsEl = document.getElementById('credits-val');
    function addCredits(amount) {
      credits += amount;
      localStorage.setItem('zv_credits', String(credits));
      if (creditsEl) creditsEl.textContent = `$${credits.toLocaleString()} CR`;
    }
    addCredits(0);

    function setTransmissionMode(mode) {
      playerConfig.transmission = mode;
      const isMT = mode === 'MT';
      const topBtn = document.getElementById('btn-trans-top');
      const botBtn = document.getElementById('btn-trans-mode');
      if (topBtn) {
        topBtn.textContent = isMT ? 'Gear: MANUAL (T)' : 'Gear: AUTO (T)';
        topBtn.classList.toggle('primary', isMT);
      }
      if (botBtn) botBtn.textContent = isMT ? 'MANUAL (T)' : 'AUTO (T)';
      document.querySelectorAll('.chip-row[data-config="transmission"] .mod-chip').forEach(ch => {
        ch.classList.toggle('active', ch.dataset.val === mode);
      });
    }
    function toggleTransmission() { setTransmissionMode(playerConfig.transmission === 'AT' ? 'MT' : 'AT'); }

    function handleManualShift(delta) {
      if (shiftGear(phys, delta, getSpecs(), { manual: true })) {
        audio.triggerShiftPop();
        controller?.rumble(0.26, 0.38, 65);
      }
    }
    function handleNeutral() {
      if (setNeutralGear(phys)) {
        audio.triggerShiftPop();
        controller?.rumble(0.14, 0.14, 40);
      }
    }
    function adjustLaunchRpm(delta) {
      playerConfig.launchRpmOffset = Math.max(-1500, Math.min(1500, (playerConfig.launchRpmOffset || 0) + delta));
      invalidateSpecs();
      const s = getSpecs();
      const lcLbl = document.getElementById('lc-rpm-lbl');
      if (lcLbl) lcLbl.textContent = String(getTargetLaunchRpm(s));
    }

    const btnHudPresetEl = document.getElementById('btn-hud-preset');
    function detectMatchingPreset() {
      for (const pk of PRESET_ORDER) {
        const p = DRIVING_PRESETS[pk];
        if (p.abs === assists.abs && p.tc === assists.tc && p.esc === assists.esc && p.csa === assists.csa) {
          return pk;
        }
      }
      return 'custom';
    }
    function applyDrivingPreset(presetKey) {
      const p = DRIVING_PRESETS[presetKey];
      if (!p) return;
      activeDrivingPreset = presetKey;
      Object.assign(assists, p);
      localStorage.setItem('zv_drive_preset', presetKey);
      syncAssistButtons();
    }
    function toggleIndividualAssist(key) {
      assists[key] = !assists[key];
      if (assists[key]) {
        if (key === 'tc' && !assists.tcStrength) assists.tcStrength = 0.65;
        if (key === 'esc' && !assists.escStrength) assists.escStrength = 0.60;
        if (key === 'csa' && !assists.csaStrength) assists.csaStrength = 0.50;
      }
      activeDrivingPreset = detectMatchingPreset();
      localStorage.setItem('zv_drive_preset', activeDrivingPreset);
      if (activeDrivingPreset === 'custom') {
        localStorage.setItem('zv_assists', JSON.stringify(assists));
      }
      syncAssistButtons();
    }
    function syncAssistButtons() {
      const a = document.getElementById('btn-abs');
      const t = document.getElementById('btn-tc');
      const e = document.getElementById('btn-esc');
      const c = document.getElementById('btn-csa');
      if (a) { a.textContent = assists.abs ? 'ABS: ON' : 'ABS: OFF'; a.classList.toggle('on', !!assists.abs); }
      if (t) { t.textContent = assists.tc ? 'TC: ON' : 'TC: OFF'; t.classList.toggle('on', !!assists.tc); }
      if (e) { e.textContent = assists.esc ? 'ESC: ON' : 'ESC: OFF'; e.classList.toggle('on', !!assists.esc); }
      if (c) { c.textContent = assists.csa ? 'CSA: ON' : 'CSA: OFF'; c.classList.toggle('on', !!assists.csa); }
      if (btnHudPresetEl) {
        const lbl = activeDrivingPreset === 'custom' ? 'CUSTOM' : (DRIVING_PRESETS[activeDrivingPreset]?.label || 'SPORT').toUpperCase();
        btnHudPresetEl.textContent = lbl;
        btnHudPresetEl.className = `assist-preset-pill preset-${activeDrivingPreset}`;
      }
      document.querySelectorAll('#sr-preset-bar .sr-mode, #pause-preset-row .sr-mode').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.preset === activeDrivingPreset);
      });
    }
    syncAssistButtons();
    document.querySelectorAll('#sr-preset-bar .sr-mode, #pause-preset-row .sr-mode').forEach(btn => {
      btn.addEventListener('click', () => applyDrivingPreset(btn.dataset.preset));
    });
    btnHudPresetEl?.addEventListener('click', () => {
      const curIdx = PRESET_ORDER.indexOf(activeDrivingPreset);
      const nextKey = PRESET_ORDER[(curIdx + 1) % PRESET_ORDER.length];
      applyDrivingPreset(nextKey);
      showOvertakeToast({ name: `${DRIVING_PRESETS[nextKey].label.toUpperCase()} PRESET`, color: '#38bdf8' }, 0, ['Assists updated']);
    });
    document.getElementById('btn-abs')?.addEventListener('click', () => toggleIndividualAssist('abs'));
    document.getElementById('btn-tc')?.addEventListener('click', () => toggleIndividualAssist('tc'));
    document.getElementById('btn-esc')?.addEventListener('click', () => toggleIndividualAssist('esc'));
    document.getElementById('btn-csa')?.addEventListener('click', () => toggleIndividualAssist('csa'));

    document.getElementById('btn-trans-top').addEventListener('click', toggleTransmission);
    document.getElementById('btn-trans-mode').addEventListener('click', toggleTransmission);
    document.getElementById('btn-gear-n')?.addEventListener('click', handleNeutral);
    document.getElementById('btn-shift-up').addEventListener('click', () => { setTransmissionMode('MT'); handleManualShift(1); });
    document.getElementById('btn-shift-down').addEventListener('click', () => { setTransmissionMode('MT'); handleManualShift(-1); });
    document.getElementById('btn-lc-down')?.addEventListener('click', () => adjustLaunchRpm(-250));
    document.getElementById('btn-lc-up')?.addEventListener('click', () => adjustLaunchRpm(250));

    function cycleQuality() {
      const idx = QUALITY_ORDER.indexOf(qualityMode);
      applyQualityPreset(QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length]);
    }
    document.getElementById('btn-sr-gfx')?.addEventListener('click', cycleQuality);
    document.getElementById('btn-hud-gfx')?.addEventListener('click', cycleQuality);
    document.querySelectorAll('#pause-gfx-row .sr-mode').forEach(btn => {
      btn.addEventListener('click', () => applyQualityPreset(btn.dataset.gfx));
    });

    document.querySelectorAll('#track-selector .sr-mode, #pause-track-row .sr-mode').forEach(btn => {
      btn.addEventListener('click', () => {
        switchTrack(btn.dataset.track);
        if (gameState === 'paused') setGameState('playing');
      });
    });

    document.querySelectorAll('#sr-traffic-bar .sr-mode').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.density === trafficDensity);
      btn.addEventListener('click', () => {
        trafficDensity = btn.dataset.density;
        localStorage.setItem('zv_traffic', trafficDensity);
        document.querySelectorAll('#sr-traffic-bar .sr-mode').forEach(b => b.classList.toggle('active', b.dataset.density === trafficDensity));
        if (activeTrack.type === 'highway') {
          vehicles.setTrafficDensity(trafficDensity, phys.s, activeTrack);
        }
      });
    });

    function resetCarStraightOnTrack() {
      resetPhysicsOnTrack(phys, getSpecs(), activeTrack, phys.s, 0);
      snapChaseCamera();
      world.clearEffects();
      showOvertakeToast({ name: 'CAR RESET', color: '#38bdf8' }, 0, ['Aligned straight on track']);
    }
    document.getElementById('btn-reset-track')?.addEventListener('click', resetCarStraightOnTrack);
    document.getElementById('btn-pause-reset-track')?.addEventListener('click', () => { resetCarStraightOnTrack(); setGameState('playing'); });

    // Career Missions & Time Attack (Highway)
    const CAREER_MISSIONS = [
      { id: 'nearmiss', title: 'Perform 3 Near-Miss Overtakes', target: 3, reward: 2500 },
      { id: 'topspeed', title: 'Reach 220 km/h High-Speed Blitz', target: 220, reward: 3000 },
      { id: 'combo',    title: 'Build a x2.00 Overtake Combo Chain', target: 2.0, reward: 4000 },
      { id: 'oncoming', title: 'Perform 3 Oncoming Lane Overtakes', target: 3, reward: 5000 },
      { id: 'cleanrun', title: 'Drive 1,000m Without Any Collision', target: 1000, reward: 6000 }
    ];
    let careerStageIdx = 0;
    let careerProgress = 0;
    let timeAttackTimer = 32.0;
    let nextCheckpointIdx = 0;

    const missionTypeLbl = document.getElementById('mission-type-lbl');
    const missionRewardLbl = document.getElementById('mission-reward-lbl');
    const missionTitleEl = document.getElementById('mission-title');
    const missionBarEl = document.getElementById('mission-bar');

    function updateMissionHUD() {
      if (activeTrack.type !== 'highway') return;
      if (gameMode === 'career') {
        const m = CAREER_MISSIONS[careerStageIdx % CAREER_MISSIONS.length];
        missionTypeLbl.textContent = `CAREER STAGE ${careerStageIdx + 1}`;
        missionRewardLbl.textContent = `+$${m.reward.toLocaleString()} CR`;
        missionTitleEl.textContent = `${m.title} (${Math.min(m.target, Math.floor(careerProgress * 10) / 10)}/${m.target})`;
        missionBarEl.style.width = `${Math.min(100, (careerProgress / m.target) * 100)}%`;
      } else if (gameMode === 'timeattack') {
        const targetDist = (Math.floor(phys.s / 600) + 1) * 600;
        missionTypeLbl.textContent = `TIME ATTACK · ${timeAttackTimer.toFixed(1)}s`;
        missionRewardLbl.textContent = '+$2,000 CR / GATE';
        missionTitleEl.textContent = `Next Gate: ${targetDist}m (${Math.max(0, Math.round(targetDist - phys.s))}m away)`;
        missionBarEl.style.width = `${Math.min(100, (timeAttackTimer / 35.0) * 100)}%`;
      } else {
        missionTypeLbl.textContent = 'FREERIDE · INFINITE CURVED HWY';
        missionRewardLbl.textContent = `${playerConfig.transmission} GEARBOX`;
        missionTitleEl.textContent = 'N = Neutral · Hold BRK+GAS = 2-Step Launch';
        missionBarEl.style.width = '100%';
      }
    }

    function advanceCareerMission() {
      const m = CAREER_MISSIONS[careerStageIdx % CAREER_MISSIONS.length];
      addCredits(m.reward);
      audio.playFanfare();
      showOvertakeToast({ name: `STAGE ${careerStageIdx + 1} COMPLETE!`, color: '#4ade80' }, m.reward, [`+$${m.reward.toLocaleString()} CR Earned`]);
      careerStageIdx++;
      careerProgress = 0;
      updateMissionHUD();
    }

    document.querySelectorAll('#mode-selector .sr-mode').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#mode-selector .sr-mode').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        gameMode = btn.dataset.mode;
        careerProgress = 0;
        timeAttackTimer = 32.0;
        updateMissionHUD();
      });
    });

    const scoreState = { total: 0, overtakes: 0, combo: 1.0, comboTimer: 0, bestGrade: '—', bestRank: 0 };
    const showroomUi = document.getElementById('showroom-ui');
    const customDrawer = document.getElementById('custom-drawer');
    const btnToggleCustom = document.getElementById('btn-toggle-custom');
    const pauseOverlay = document.getElementById('pause-overlay');
    const topHud = document.getElementById('top-hud');
    const bottomHud = document.getElementById('bottom-hud');
    const mobileControls = document.getElementById('mobile-controls');
    let drawerOpen = false;

    function setDrawerOpen(open) {
      drawerOpen = !!open;
      if (drawerOpen) syncShowroomOverlayOffsets();
      if (drawerOpen && carDropdownOpen) setCarDropdownOpen(false);
      customDrawer?.classList.toggle('open', drawerOpen);
      showroomUi?.classList.toggle('drawer-open', drawerOpen);
      btnToggleCustom?.classList.toggle('active', drawerOpen);
      showroom.setDrawerOpen(drawerOpen);
    }

    function syncMobileControls() {
      const virtualActive = (typeof controller !== 'undefined' && controller)
        ? controller.syncVirtualVisibility(gameState, isMobile)
        : false;
      mobileControls?.classList.toggle('hidden', !(gameState === 'playing' && isMobile && !virtualActive));
    }

    function setGameState(next) {
      gameState = next;
      if (next === 'playing') {
        if (playerCarDirty) {
          vehicles.rebuildPlayerCar();
          playerCarDirty = false;
        }
        if (vehicles.getPlayerCollisionBounds) {
          phys.collisionBox = vehicles.getPlayerCollisionBounds();
        }
        if (activeTrack.type === 'highway' && vehicles.trafficAgents.length === 0 && trafficDensity !== 'off') {
          vehicles.spawnTrafficFleet(trafficDensity, phys.s, activeTrack);
        }
        vehicles.setTrafficVisible(activeTrack.type === 'highway');
        snapChaseCamera();
        mirrorsNeedFullRefresh = true;
      }
      showroomUi?.classList.toggle('hidden', next !== 'garage');
      pauseOverlay.classList.toggle('hidden', next !== 'paused');
      topHud.classList.toggle('garage-hidden', next === 'garage');
      bottomHud.classList.toggle('garage-hidden', next === 'garage');
      mirrorsLayer.classList.toggle('hidden', !mirrorsEnabled || next !== 'playing');
      layoutMirrors();
      syncMobileControls();
      if (next === 'garage') requestAnimationFrame(syncShowroomOverlayOffsets);
      if (next !== 'garage') {
        setDrawerOpen(false);
        setCarDropdownOpen(false);
      }
      if (next === 'paused') {
        document.getElementById('pause-stats').textContent = activeTrack.type === 'highway'
          ? `Score: ${scoreState.total.toLocaleString()} · Overtakes: ${scoreState.overtakes} · Best: ${scoreState.bestGrade}`
          : `${activeTrack.def.name} · Lap ${lapState.lap} · Best: ${formatLapTime(lapState.bestTime)}`;
      }
      updateMissionHUD();
    }

    function resetRun() {
      invalidateSpecs();
      const s = getSpecs();
      if (activeTrack.type === 'highway') {
        activeTrack = world.loadTrack('highway');
      }
      resetPhysicsOnTrack(phys, s, activeTrack, activeTrack.def.defaultSpawnS, activeTrack.def.defaultLatOffset);
      snapChaseCamera();
      mirrorsNeedFullRefresh = true;
      resetLapState();
      scoreState.total = 0; scoreState.overtakes = 0; scoreState.combo = 1.0; scoreState.comboTimer = 0; scoreState.bestGrade = '—'; scoreState.bestRank = 0;
      careerProgress = 0; timeAttackTimer = 32.0; nextCheckpointIdx = 0;
      world.clearEffects();
      if (activeTrack.type === 'highway') {
        world.updateWorld(phys.s);
        vehicles.spawnTrafficFleet(trafficDensity, phys.s, activeTrack);
      }
      document.getElementById('combo-bar').style.width = '0%';
      updateScoreHUD();
      updateMissionHUD();
    }

    document.getElementById('btn-prev-car').addEventListener('click', () => stepShowroom(-1));
    document.getElementById('btn-next-car').addEventListener('click', () => stepShowroom(1));
    btnToggleCustom?.addEventListener('click', () => setDrawerOpen(!drawerOpen));
    document.getElementById('btn-close-custom')?.addEventListener('click', () => setDrawerOpen(false));
    document.getElementById('btn-pause').addEventListener('click', () => setGameState(gameState === 'paused' ? 'playing' : 'paused'));
    document.getElementById('btn-resume').addEventListener('click', () => { audio.ensureAudio(true); setGameState('playing'); });
    document.getElementById('btn-pause-garage').addEventListener('click', () => setGameState('garage'));
    document.getElementById('btn-pause-restart').addEventListener('click', () => { audio.ensureAudio(true); resetRun(); setGameState('playing'); });
    document.getElementById('btn-garage').addEventListener('click', () => { audio.ensureAudio(true); setGameState(gameState === 'garage' ? 'playing' : 'garage'); });
    document.getElementById('btn-drive-now').addEventListener('click', () => { audio.ensureAudio(true); setGameState('playing'); });

    const btnMirrors = document.getElementById('btn-mirrors');
    function toggleMirrors() {
      mirrorsEnabled = !mirrorsEnabled;
      btnMirrors.textContent = mirrorsEnabled ? 'Mirrors: ON (M)' : 'Mirrors: OFF (M)';
      btnMirrors.classList.toggle('active', mirrorsEnabled);
      mirrorsLayer.classList.toggle('hidden', !mirrorsEnabled || gameState !== 'playing');
      if (mirrorsEnabled) mirrorsNeedFullRefresh = true;
      layoutMirrors();
    }
    btnMirrors.addEventListener('click', toggleMirrors);
    btnMirrors.textContent = mirrorsEnabled ? 'Mirrors: ON (M)' : 'Mirrors: OFF (M)';
    btnMirrors.classList.toggle('active', mirrorsEnabled);

    // Overtake Toasts & Scoring
    const GRADES = [
      { rank: 1, name: 'CLEAN PASS', color: '#93c5fd', mult: 1.0 },
      { rank: 2, name: 'GREAT',      color: '#4ade80', mult: 1.35 },
      { rank: 3, name: 'SLICK',      color: '#facc15', mult: 1.75 },
      { rank: 4, name: 'INSANE!',    color: '#fb923c', mult: 2.25 },
      { rank: 5, name: 'GODLIKE!!',  color: '#f43f5e', mult: 3.0 }
    ];
    const otFeed = document.getElementById('overtake-feed');
    function showOvertakeToast(gObj, pts, tags) {
      const el = document.createElement('div');
      el.className = 'ot-toast';
      el.style.borderColor = gObj.color;
      el.innerHTML = `<div class="ot-grade" style="color:${gObj.color};">${gObj.name}${pts ? ' +' + pts : ''}</div><div class="ot-detail">${tags.join(' · ')}</div>`;
      otFeed.appendChild(el);
      while (otFeed.children.length > 3) otFeed.removeChild(otFeed.firstChild);
      setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 1850);
    }

    function evaluateOvertake(agent) {
      const speedKmh = phys.speed * 3.6;
      const relSpeedKmh = Math.abs(phys.vLong - agent.dir * agent.speed) * 3.6;
      const latGap = Math.max(0, Math.abs(phys.latOffset - agent.laneX) - (agent.halfW + 0.96));
      let skill = 0, proxBonus = 40;
      const tags = [];
      const isNearMiss = latGap < 1.45;
      const isOncoming = phys.latOffset < -0.2;
      if (latGap < 0.75) { skill += 3; proxBonus = 180; tags.push('Razor Close +180'); }
      else if (isNearMiss) { skill += 2; proxBonus = 100; tags.push('Near Miss +100'); }
      else { skill += 1; tags.push('Clean Gap +40'); }
      if (speedKmh > 220) { skill += 2; tags.push(`${Math.round(speedKmh)} km/h Blitz`); }
      else if (speedKmh > 140) { skill += 1; tags.push(`${Math.round(speedKmh)} km/h Fast`); }
      let riskMult = 1.0;
      if (isOncoming) { skill += 2; riskMult = 1.8; tags.push('Oncoming x1.8'); }
      if (Math.abs(phys.vLat) > 2.6) { skill += 1; tags.push('Drift Pass!'); }
      const gradeObj = GRADES[Math.min(GRADES.length - 1, Math.max(0, Math.floor((skill - 1) * 0.72)))];
      scoreState.overtakes++;
      scoreState.combo = Math.min(5.0, +(scoreState.combo + 0.25).toFixed(2));
      scoreState.comboTimer = 6.0;
      const pts = Math.round((100 + proxBonus + Math.round(relSpeedKmh * 1.4)) * gradeObj.mult * riskMult * scoreState.combo);
      scoreState.total += pts;
      addCredits(Math.round(pts * 0.35));
      if (gradeObj.rank > scoreState.bestRank) { scoreState.bestRank = gradeObj.rank; scoreState.bestGrade = gradeObj.name; }
      showOvertakeToast(gradeObj, pts, tags);
      audio.playChime(520 + gradeObj.rank * 95, 0.18);
      updateScoreHUD();
      if (gameMode === 'career') {
        const m = CAREER_MISSIONS[careerStageIdx % CAREER_MISSIONS.length];
        if (m.id === 'nearmiss' && isNearMiss) { careerProgress += 1; if (careerProgress >= m.target) advanceCareerMission(); }
        else if (m.id === 'oncoming' && isOncoming) { careerProgress += 1; if (careerProgress >= m.target) advanceCareerMission(); }
        else if (m.id === 'combo') { careerProgress = Math.max(careerProgress, scoreState.combo); if (careerProgress >= m.target) advanceCareerMission(); }
        updateMissionHUD();
      }
    }

    function updateScoreHUD() {
      document.getElementById('score-val').textContent = scoreState.total.toLocaleString();
      document.getElementById('ot-count').textContent = `Overtakes: ${scoreState.overtakes}`;
      document.getElementById('best-rating').textContent = `Best: ${scoreState.bestGrade}`;
      document.getElementById('combo-badge').textContent = `x${scoreState.combo.toFixed(2)} CHAIN`;
    }

    // ========================================================================
    // CONTROLS, CAMERA MODES & GAMEPAD MANAGER
    // ========================================================================
    const keys = {};
    let camModeIdx = 0;
    const CAM_MODES = ['Chase', 'Hood', 'Cockpit', 'Orbit'];
    let orbitYaw = 0.65, orbitPitch = 0.22, orbitDist = 5.6, dragging = false, lastMX = 0, lastMY = 0;
    const btnCam = document.getElementById('btn-cam');
    const srCtrlDot = document.getElementById('sr-ctrl-dot');
    const srCtrlLbl = document.getElementById('sr-ctrl-lbl');
    const hudCtrlDot = document.getElementById('hud-ctrl-dot');
    const hudCtrlLbl = document.getElementById('hud-ctrl-lbl');

    const pauseMenuBtns = [
      document.getElementById('btn-resume'),
      document.getElementById('btn-pause-reset-track'),
      document.getElementById('btn-pause-garage'),
      document.getElementById('btn-pause-controller'),
      document.getElementById('btn-pause-restart')
    ].filter(Boolean);
    let pauseFocusIdx = 0;
    function updatePauseFocusUI() { pauseMenuBtns.forEach((b, idx) => b.classList.toggle('gp-focus', idx === pauseFocusIdx)); }
    function clearPauseFocusUI() { pauseMenuBtns.forEach(b => b.classList.remove('gp-focus')); }

    let controllerModalOpen = false;
    let lastNosRumbleAt = 0;

    const controller = createControllerManager({
      onWakeAudio: () => audio.ensureAudio(false),
      onShiftUp: () => { if (gameState === 'playing') { setTransmissionMode('MT'); handleManualShift(1); } },
      onShiftDown: () => { if (gameState === 'playing') { setTransmissionMode('MT'); handleManualShift(-1); } },
      onNeutral: () => { if (gameState === 'playing') handleNeutral(); },
      onToggleTrans: () => toggleTransmission(),
      onCamera: () => { if (gameState === 'playing') { camModeIdx = (camModeIdx + 1) % CAM_MODES.length; btnCam.textContent = `Cam: ${CAM_MODES[camModeIdx]} (C)`; } },
      onMirrors: () => toggleMirrors(),
      onPause: () => {
        if (gameState === 'playing') { pauseFocusIdx = 0; setGameState('paused'); updatePauseFocusUI(); }
        else if (gameState === 'paused') { clearPauseFocusUI(); setGameState('playing'); }
      },
      onShowroom: () => { clearPauseFocusUI(); setGameState(gameState === 'garage' ? 'playing' : 'garage'); },
      onUiLeft: () => { if (gameState === 'garage') stepShowroom(-1); },
      onUiRight: () => { if (gameState === 'garage') stepShowroom(1); },
      onUiUp: () => { if (gameState === 'paused' && pauseMenuBtns.length) { pauseFocusIdx = (pauseFocusIdx - 1 + pauseMenuBtns.length) % pauseMenuBtns.length; updatePauseFocusUI(); } },
      onUiDown: () => { if (gameState === 'paused' && pauseMenuBtns.length) { pauseFocusIdx = (pauseFocusIdx + 1) % pauseMenuBtns.length; updatePauseFocusUI(); } },
      onUiConfirm: () => {
        if (gameState === 'garage') { audio.ensureAudio(false); setGameState('playing'); }
        else if (gameState === 'paused' && pauseMenuBtns[pauseFocusIdx]) pauseMenuBtns[pauseFocusIdx].click();
      },
      onUiBack: () => {
        if (gameState === 'garage') { if (carDropdownOpen) setCarDropdownOpen(false); else if (drawerOpen) setDrawerOpen(false); }
        else if (gameState === 'paused') { clearPauseFocusUI(); setGameState('playing'); }
      },
      onUiCustom: () => { if (gameState === 'garage') setDrawerOpen(!drawerOpen); },
      onUiMode: () => {
        if (gameState === 'garage' && activeTrack.type === 'highway') {
          const modeBtns = Array.from(document.querySelectorAll('#mode-selector .sr-mode'));
          if (modeBtns.length) { const curIdx = Math.max(0, modeBtns.findIndex(b => b.classList.contains('active'))); modeBtns[(curIdx + 1) % modeBtns.length].click(); }
        }
      },
      onVirtualModeChange: () => syncMobileControls(),
      onModalToggle: open => { controllerModalOpen = !!open; syncMobileControls(); },
      onConnectionChange: info => {
        const cls = info.connected ? 'connected' : (info.virtualMode !== 'off' ? 'virtual' : '');
        const hasBoth = info.connected && info.virtualMode !== 'off';
        const srText = hasBoth ? `${info.name} + Stick` : (info.connected ? info.name : (info.virtualMode !== 'off' ? 'Virtual Stick' : 'Joystick'));
        const hudText = hasBoth ? `${info.name} + Stick` : (info.connected ? info.name : (info.virtualMode !== 'off' ? 'Virtual Stick' : 'Joystick'));
        if (srCtrlDot) srCtrlDot.className = 'ctrl-dot' + (cls ? ' ' + cls : '');
        if (srCtrlLbl) srCtrlLbl.textContent = srText;
        if (hudCtrlDot) hudCtrlDot.className = 'ctrl-dot' + (cls ? ' ' + cls : '');
        if (hudCtrlLbl) hudCtrlLbl.textContent = hudText;
        layoutMirrors();
        if (info.eventText) showOvertakeToast({ name: info.eventText.toUpperCase(), color: info.connected ? '#4ade80' : '#f59e0b' }, 0, [info.connected ? 'Ready to drive' : 'Switched back to keyboard / touch']);
      }
    });

    document.getElementById('btn-sr-controller')?.addEventListener('click', () => controller.openModal());
    document.getElementById('btn-controller')?.addEventListener('click', () => controller.openModal());
    document.getElementById('btn-pause-controller')?.addEventListener('click', () => controller.openModal());

    window.addEventListener('keydown', e => {
      if (controller.isModalOpen()) {
        if (e.code === 'Escape') { e.preventDefault(); controller.handleEscape(); }
        return;
      }
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.code === 'Escape') { setCarDropdownOpen(false); document.activeElement.blur(); }
        return;
      }
      keys[e.code] = true;
      audio.ensureAudio(true);

      if (gameState === 'garage') {
        if (e.code === 'KeyF') { e.preventDefault(); setCarDropdownOpen(!carDropdownOpen); return; }
        if (!carDropdownOpen && e.code === 'ArrowLeft') { e.preventDefault(); stepShowroom(-1); return; }
        if (!carDropdownOpen && e.code === 'ArrowRight') { e.preventDefault(); stepShowroom(1); return; }
        if (e.code === 'Escape') {
          if (carDropdownOpen) setCarDropdownOpen(false);
          else if (drawerOpen) setDrawerOpen(false);
          else setGameState('playing');
          return;
        }
      }

      if (e.code === 'KeyP' || (e.code === 'Escape' && gameState === 'playing')) {
        setGameState(gameState === 'paused' ? 'playing' : 'paused');
      } else if (e.code === 'KeyG') {
        setGameState(gameState === 'garage' ? 'playing' : 'garage');
      } else if (e.code === 'KeyM') {
        toggleMirrors();
      } else if (e.code === 'KeyT') {
        toggleTransmission();
      } else if (e.code === 'KeyN' && gameState === 'playing') {
        handleNeutral();
      } else if (e.code === 'KeyR' && gameState === 'playing') {
        resetCarStraightOnTrack();
      } else if ((e.code === 'KeyE' || e.code === 'BracketRight' || e.code === 'PageUp') && gameState === 'playing') {
        setTransmissionMode('MT'); handleManualShift(1);
      } else if ((e.code === 'KeyQ' || e.code === 'BracketLeft' || e.code === 'PageDown') && gameState === 'playing') {
        setTransmissionMode('MT'); handleManualShift(-1);
      } else if (e.code === 'KeyC' && gameState === 'playing') {
        camModeIdx = (camModeIdx + 1) % CAM_MODES.length;
        btnCam.textContent = `Cam: ${CAM_MODES[camModeIdx]} (C)`;
      } else if (e.code === 'Digit1' && gameState === 'playing') {
        toggleIndividualAssist('abs');
      } else if (e.code === 'Digit2' && gameState === 'playing') {
        toggleIndividualAssist('tc');
      } else if (e.code === 'Digit3' && gameState === 'playing') {
        toggleIndividualAssist('esc');
      } else if (e.code === 'Digit4' && gameState === 'playing') {
        toggleIndividualAssist('csa');
      } else if (e.code === 'Minus' && gameState === 'playing') {
        adjustLaunchRpm(-250);
      } else if (e.code === 'Equal' && gameState === 'playing') {
        adjustLaunchRpm(250);
      }
    });
    window.addEventListener('keyup', e => { keys[e.code] = false; });

    function bindTouchHold(id, code) {
      const el = document.getElementById(id);
      if (!el) return;
      const set = (v, e) => { e.preventDefault(); if (v) audio.ensureAudio(true); keys[code] = v; };
      el.addEventListener('pointerdown', e => set(true, e));
      el.addEventListener('pointerup', e => set(false, e));
      el.addEventListener('pointercancel', e => set(false, e));
      el.addEventListener('pointerleave', e => set(false, e));
    }
    bindTouchHold('btn-steer-left', 'ArrowLeft');
    bindTouchHold('btn-steer-right', 'ArrowRight');
    bindTouchHold('btn-gas', 'ArrowUp');
    bindTouchHold('btn-brake', 'ArrowDown');
    bindTouchHold('btn-handbrake', 'Space');
    bindTouchHold('btn-nos', 'ShiftLeft');
    document.getElementById('btn-mc-shift-up')?.addEventListener('pointerdown', e => { e.preventDefault(); audio.ensureAudio(true); setTransmissionMode('MT'); handleManualShift(1); });
    document.getElementById('btn-mc-shift-down')?.addEventListener('pointerdown', e => { e.preventDefault(); audio.ensureAudio(true); setTransmissionMode('MT'); handleManualShift(-1); });
    document.getElementById('btn-mc-neutral')?.addEventListener('pointerdown', e => { e.preventDefault(); audio.ensureAudio(true); handleNeutral(); });

    renderer.domElement.addEventListener('pointerdown', e => {
      dragging = true;
      if (gameState === 'garage') showroom.onPointerDown(e);
      else { lastMX = e.clientX; lastMY = e.clientY; }
    });
    window.addEventListener('pointerup', e => { dragging = false; showroom.onPointerUp(e); });
    window.addEventListener('pointercancel', e => { dragging = false; showroom.onPointerUp(e); });
    window.addEventListener('pointermove', e => {
      if (gameState === 'garage') showroom.onPointerMove(e);
      else if (dragging && CAM_MODES[camModeIdx] === 'Orbit') {
        orbitYaw -= (e.clientX - lastMX) * 0.007;
        orbitPitch = Math.max(0.08, Math.min(0.85, orbitPitch + (e.clientY - lastMY) * 0.005));
        lastMX = e.clientX; lastMY = e.clientY;
      }
    });
    btnCam.addEventListener('click', () => { camModeIdx = (camModeIdx + 1) % CAM_MODES.length; btnCam.textContent = `Cam: ${CAM_MODES[camModeIdx]} (C)`; });

    // Customize Drawer Tabs & ZERO-REBUILD Material Live Tweaks
    document.querySelectorAll('.g-tab').forEach(tab => tab.addEventListener('click', () => {
      document.querySelectorAll('.g-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.g-section').forEach(s => s.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    }));

    document.querySelectorAll('.chip-row[data-mod]').forEach(row => {
      const k = row.dataset.mod;
      row.querySelectorAll('.mod-chip').forEach(b => b.addEventListener('click', () => {
        row.querySelectorAll('.mod-chip').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        playerConfig[k] = parseFloat(b.dataset.val);
        if (k === 'suspension' || k === 'camberDeg') {
          playerCarDirty = true;
          showroom.refreshCurrent();
        }
        updateGarageStatsAndDynoUI();
      }));
    });

    const INPLACE_CONFIG_KEYS = new Set(['finish', 'rims', 'caliperColor', 'windowTint', 'underglow']);
    document.querySelectorAll('.chip-row[data-config], .dot-row[data-config]').forEach(row => {
      const k = row.dataset.config;
      const btns = row.querySelectorAll('.mod-chip, .dot-chip');
      btns.forEach(b => b.addEventListener('click', () => {
        btns.forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        if (k === 'transmission') {
          setTransmissionMode(b.dataset.val);
          return;
        }
        playerConfig[k] = b.dataset.val;
        if (INPLACE_CONFIG_KEYS.has(k)) {
          const ok = showroom.updateMaterialsInPlace(playerConfig);
          if (!ok || !vehicles.updatePlayerMaterialsInPlace(playerConfig)) playerCarDirty = true;
        } else {
          playerCarDirty = true;
          showroom.refreshCurrent();
        }
        updateGarageStatsAndDynoUI();
      }));
    });

    document.querySelectorAll('#paint-swatches .swatch').forEach(sw => sw.addEventListener('click', () => {
      document.querySelectorAll('#paint-swatches .swatch').forEach(s => s.classList.remove('active'));
      sw.classList.add('active');
      playerConfig.paint = sw.dataset.color;
      document.getElementById('custom-paint').value = sw.dataset.color;
      showroom.updateMaterialsInPlace(playerConfig);
      if (!vehicles.updatePlayerMaterialsInPlace(playerConfig)) playerCarDirty = true;
    }));
    document.getElementById('custom-paint').addEventListener('input', e => {
      playerConfig.paint = e.target.value;
      showroom.updateMaterialsInPlace(playerConfig);
      if (!vehicles.updatePlayerMaterialsInPlace(playerConfig)) playerCarDirty = true;
    });
    document.getElementById('custom-accent').addEventListener('input', e => {
      playerConfig.accentColor = e.target.value;
      showroom.updateMaterialsInPlace(playerConfig);
      if (!vehicles.updatePlayerMaterialsInPlace(playerConfig)) playerCarDirty = true;
    });

    // ========================================================================
    // HUD CANVASES: TACHOMETER, DYNAMIC CURVED GPS / CIRCUIT MINIMAP
    // ========================================================================
    const tachCanvas = document.getElementById('tach-canvas');
    const tachCtx = tachCanvas ? tachCanvas.getContext('2d') : null;
    const waveCanvas = document.getElementById('wave-canvas');
    const waveCtx = waveCanvas ? waveCanvas.getContext('2d') : null;
    const radarCanvas = document.getElementById('radar-canvas');
    const radarCtx = radarCanvas ? radarCanvas.getContext('2d') : null;
    const hwAheadScratch = [];

    function drawTachometer(rpm, redline, wantNos) {
      if (!tachCtx) return;
      const w = tachCanvas.width, h = tachCanvas.height;
      const cx = w / 2, cy = h / 2, r = w * 0.42;
      tachCtx.clearRect(0, 0, w, h);
      const startA = Math.PI * 0.75, endA = Math.PI * 2.25;
      const maxDialRpm = Math.ceil((redline + 500) / 1000) * 1000;
      const frac = Math.min(1, Math.max(0, rpm / maxDialRpm));
      tachCtx.beginPath(); tachCtx.arc(cx, cy, r, startA, endA);
      tachCtx.strokeStyle = 'rgba(255,255,255,0.14)'; tachCtx.lineWidth = 10; tachCtx.lineCap = 'round'; tachCtx.stroke();
      // Launch RPM target tick
      const lcFrac = Math.min(1, Math.max(0, phys.lcTargetRpm / maxDialRpm));
      const lcA = startA + (endA - startA) * lcFrac;
      tachCtx.beginPath(); tachCtx.moveTo(cx + Math.cos(lcA) * (r - 12), cy + Math.sin(lcA) * (r - 12)); tachCtx.lineTo(cx + Math.cos(lcA) * (r + 5), cy + Math.sin(lcA) * (r + 5));
      tachCtx.strokeStyle = '#fb923c'; tachCtx.lineWidth = 2.5; tachCtx.stroke();
      tachCtx.beginPath(); tachCtx.arc(cx, cy, r, startA, startA + (endA - startA) * frac);
      tachCtx.strokeStyle = phys.lcState === 'armed' ? '#fb923c' : (wantNos ? '#38bdf8' : (rpm >= redline * 0.92 ? '#ef4444' : '#f59e0b'));
      tachCtx.lineWidth = 10; tachCtx.lineCap = 'round'; tachCtx.stroke();
      const maxTicks = Math.round(maxDialRpm / 1000);
      for (let i = 0; i <= maxTicks; i++) {
        const a = startA + (endA - startA) * (i / maxTicks);
        tachCtx.beginPath();
        tachCtx.moveTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8));
        tachCtx.lineTo(cx + Math.cos(a) * (r - 16), cy + Math.sin(a) * (r - 16));
        tachCtx.strokeStyle = (i * 1000 >= redline - 300) ? '#ef4444' : 'rgba(255,255,255,0.6)';
        tachCtx.lineWidth = 2; tachCtx.stroke();
      }
      const na = startA + (endA - startA) * frac;
      tachCtx.beginPath(); tachCtx.moveTo(cx, cy); tachCtx.lineTo(cx + Math.cos(na) * (r - 6), cy + Math.sin(na) * (r - 6));
      tachCtx.strokeStyle = '#fff'; tachCtx.lineWidth = 3; tachCtx.stroke();
      tachCtx.beginPath(); tachCtx.arc(cx, cy, 5, 0, Math.PI * 2); tachCtx.fillStyle = '#38bdf8'; tachCtx.fill();
      tachCtx.fillStyle = '#94a3b8'; tachCtx.font = '700 10px Inter, sans-serif'; tachCtx.textAlign = 'center';
      tachCtx.fillText(`${playerConfig.transmission} · x1K`, cx, cy + 28);
    }

    function drawMinimap() {
      if (!radarCtx) return;
      const w = radarCanvas.width, h = radarCanvas.height;
      radarCtx.clearRect(0, 0, w, h);

      if (activeTrack.type === 'circuit') {
        const pts = getCircuitMinimapPoints(activeTrack);
        if (!pts.length) return;
        const pad = 12, uw = w - pad * 2, uh = h - pad * 2;
        radarCtx.lineCap = 'round'; radarCtx.lineJoin = 'round';
        // Track base outline
        radarCtx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const px = pad + pts[i].nx * uw, py = pad + pts[i].nz * uh;
          if (i === 0) radarCtx.moveTo(px, py); else radarCtx.lineTo(px, py);
        }
        radarCtx.closePath();
        radarCtx.strokeStyle = 'rgba(148,163,184,0.38)'; radarCtx.lineWidth = 6; radarCtx.stroke();
        radarCtx.strokeStyle = '#e2e8f0'; radarCtx.lineWidth = 2.4; radarCtx.stroke();

        // Start/Finish tick
        radarCtx.fillStyle = '#4ade80';
        radarCtx.beginPath(); radarCtx.arc(pad + pts[0].nx * uw, pad + pts[0].nz * uh, 3.5, 0, Math.PI * 2); radarCtx.fill();

        // Highlight Suzuka overpass bridge segment so the figure-8 crossing reads clearly
        if (activeTrack.samples && activeTrack.samples.length) {
          const b0 = activeTrack.bounds;
          const bMidX = (b0.minX + b0.maxX) * 0.5;
          const bMidZ = (b0.minZ + b0.maxZ) * 0.5;
          radarCtx.beginPath();
          let inBridge = false;
          for (let i = 0; i < activeTrack.samples.length; i += 2) {
            const sp = activeTrack.samples[i];
            if (sp.isBridge) {
              const bx = pad + ((sp.x - bMidX) / b0.span + 0.5) * uw;
              const bz = pad + ((sp.z - bMidZ) / b0.span + 0.5) * uh;
              if (!inBridge) { radarCtx.moveTo(bx, bz); inBridge = true; }
              else radarCtx.lineTo(bx, bz);
            } else {
              inBridge = false;
            }
          }
          radarCtx.strokeStyle = 'rgba(56,189,248,0.85)';
          radarCtx.lineWidth = 3.2;
          radarCtx.stroke();
        }

        // Player directional arrow (oriented by car yaw)
        const b = activeTrack.bounds;
        const pnx = (phys.x - b.minX - (b.maxX - b.minX) * 0.5) / b.span + 0.5;
        const pnz = (phys.z - b.minZ - (b.maxZ - b.minZ) * 0.5) / b.span + 0.5;
        const px = pad + pnx * uw, py = pad + pnz * uh;
        const fx = -Math.sin(phys.yaw), fz = -Math.cos(phys.yaw);
        const rx = -fz, rz = fx;
        radarCtx.fillStyle = '#38bdf8';
        radarCtx.strokeStyle = '#fff';
        radarCtx.lineWidth = 1.4;
        radarCtx.beginPath();
        radarCtx.moveTo(px + fx * 6.5, py + fz * 6.5);
        radarCtx.lineTo(px - fx * 4.5 - rx * 4.2, py - fz * 4.5 - rz * 4.2);
        radarCtx.lineTo(px - fx * 4.5 + rx * 4.2, py - fz * 4.5 + rz * 4.2);
        radarCtx.closePath();
        radarCtx.fill();
        radarCtx.stroke();
      } else {
        // Dynamic Curved Highway GPS centered on player heading forward up
        getHighwayAheadSamples(activeTrack, phys.s, 260, 12, hwAheadScratch);
        if (hwAheadScratch.length < 2) return;
        const pSmp = sampleTrackPoint(activeTrack, phys.s);
        const cx = w * 0.5, cy = h * 0.78;
        const scale = 0.40;
        const cosH = pSmp.rx, sinH = pSmp.rz; // right vector = (cos(theta), sin(theta))
        const fwdX = pSmp.tx, fwdZ = pSmp.tz;
        const toMini = (wx, wz) => {
          const dx = wx - pSmp.x, dz = wz - pSmp.z;
          const localX = dx * cosH + dz * sinH;
          const localFwd = dx * fwdX + dz * fwdZ;
          return [cx + localX * scale, cy - localFwd * scale];
        };

        radarCtx.lineCap = 'round'; radarCtx.lineJoin = 'round';
        radarCtx.beginPath();
        for (let i = 0; i < hwAheadScratch.length; i++) {
          const [mx, my] = toMini(hwAheadScratch[i].x, hwAheadScratch[i].z);
          if (i === 0) radarCtx.moveTo(mx, my); else radarCtx.lineTo(mx, my);
        }
        radarCtx.strokeStyle = 'rgba(71,85,105,0.9)'; radarCtx.lineWidth = 13; radarCtx.stroke();
        radarCtx.strokeStyle = 'rgba(250,204,21,0.75)'; radarCtx.lineWidth = 1.5; radarCtx.stroke();

        // Traffic dots along curved spline
        for (let i = 0; i < vehicles.trafficAgents.length; i++) {
          const a = vehicles.trafficAgents[i];
          if (a.s < phys.s - 45 || a.s > phys.s + 240) continue;
          const smp = sampleTrackPoint(activeTrack, a.s);
          const [mx, my] = toMini(smp.x + smp.rx * a.laneX, smp.z + smp.rz * a.laneX);
          radarCtx.fillStyle = a.dir > 0 ? '#4ade80' : '#fb923c';
          radarCtx.fillRect(mx - 2.5, my - 3.5, 5, 7);
        }

        // Player arrow
        const [pmx, pmy] = toMini(phys.x, phys.z);
        radarCtx.fillStyle = '#38bdf8';
        radarCtx.beginPath();
        radarCtx.moveTo(pmx, pmy - 6); radarCtx.lineTo(pmx - 4.5, pmy + 5); radarCtx.lineTo(pmx + 4.5, pmy + 5);
        radarCtx.closePath(); radarCtx.fill();
      }
    }

    // Initialize highway UI visibility cleanly
    switchTrack('highway');
    setGameState('garage');

    // ========================================================================
    // MAIN SIMULATION & RENDER LOOP (Zero-GC Hot Path)
    // ========================================================================
    const clock = new THREE.Clock();
    const speedValEl = document.getElementById('speed-val');
    const gearValEl = document.getElementById('gear-val');
    const gearBadgeEl = document.getElementById('gear-badge');
    const btnGearNEl = document.getElementById('btn-gear-n');
    const rpmValEl = document.getElementById('rpm-val');
    const rpmFillEl = document.getElementById('rpm-fill');
    const nosValEl = document.getElementById('nos-val');
    const nosFillEl = document.getElementById('nos-fill');
    const comboBarEl = document.getElementById('combo-bar');
    const fpsEl = document.getElementById('fps-readout');
    const distLblEl = document.getElementById('district-label');
    const hudLiveHpEl = document.getElementById('hud-live-hp');
    const hudLiveTrqEl = document.getElementById('hud-live-trq');
    const hudLiveBoostEl = document.getElementById('hud-live-boost');
    const hudLiveGripEl = document.getElementById('hud-live-grip');
    const lcStatusEl = document.getElementById('lc-status');
    const lc0100El = document.getElementById('lc-0100');
    const lc0200El = document.getElementById('lc-0200');
    const lc400mEl = document.getElementById('lc-400m');
    const lcBestEl = document.getElementById('lc-best');
    const pbBrkEl = document.getElementById('pb-brk');
    const pbThrEl = document.getElementById('pb-thr');
    const pbStrEl = document.getElementById('pb-str');
    const whEls = [
      document.getElementById('wh-fl'),
      document.getElementById('wh-fr'),
      document.getElementById('wh-rl'),
      document.getElementById('wh-rr')
    ];
    const lapCurEl = document.getElementById('lap-current');
    const lapNumEl = document.getElementById('lap-count');
    const lapBestEl = document.getElementById('lap-best');
    const lapSecEl = document.getElementById('lap-sectors');
    const surfBadgeEl = document.getElementById('surface-badge');
    const btnAbsEl = document.getElementById('btn-abs');
    const btnTcEl = document.getElementById('btn-tc');
    const btnEscEl = document.getElementById('btn-esc');
    const btnCsaEl = document.getElementById('btn-csa');

    const _dp = new THREE.Vector3();
    const _dl = new THREE.Vector3();
    const _localAnchor = new THREE.Vector3();
    const _localLook = new THREE.Vector3();
    const _mRearPos = new THREE.Vector3();
    const _mRearLook = new THREE.Vector3();
    const _mSidePos = new THREE.Vector3();
    const _mSideLook = new THREE.Vector3();
    const _input = { throttle: 0, brake: 0, steer: 0, handbrake: false, nos: false, transmission: 'AT' };

    let elapsed = 0, fpsF = 0, fpsT = 0, lastFrameMs = 0, hudCanvasAcc = 0;

    function measurePlayerActualBounds() {
      const box = new THREE.Box3();
      const root = vehicles.playerChassis;
      if (!root) return null;
      root.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
      const mat = new THREE.Matrix4();
      const tmp = new THREE.Box3();
      let hasAny = false;
      root.traverse(n => {
        if (!n.isMesh || !n.visible || !n.geometry) return;
        let p = n;
        while (p && p !== root) {
          if (p.userData && p.userData.isCollisionIgnore) return;
          if (!p.visible) return;
          p = p.parent;
        }
        if (n.userData && n.userData.isCollisionIgnore) return;
        if (!n.geometry.boundingBox) n.geometry.computeBoundingBox();
        if (!n.geometry.boundingBox) return;
        mat.multiplyMatrices(inv, n.matrixWorld);
        tmp.copy(n.geometry.boundingBox).applyMatrix4(mat);
        if (!hasAny) { box.copy(tmp); hasAny = true; }
        else box.union(tmp);
      });
      if (!hasAny) return null;
      return {
        halfW: +Math.max(Math.abs(box.min.x), Math.abs(box.max.x)).toFixed(3),
        halfLFront: +Math.max(0, -box.min.z).toFixed(3),
        halfLRear: +Math.max(0, box.max.z).toFixed(3),
        min: [+box.min.x.toFixed(3), +box.min.y.toFixed(3), +box.min.z.toFixed(3)],
        max: [+box.max.x.toFixed(3), +box.max.y.toFixed(3), +box.max.z.toFixed(3)]
      };
    }

    // Debug/perf inspection hook for verification
    window.__gameDebug = {
      getState: () => ({
        gameState, activeTrackId, qualityMode, trafficDensity,
        gear: phys.gear, rpm: Math.round(phys.rpm), speedKmh: Math.round(phys.speed * 3.6),
        x: +phys.x.toFixed(2), y: +phys.y.toFixed(2), z: +phys.z.toFixed(2), s: +phys.s.toFixed(1),
        surface: phys.surfaceType, lcState: phys.lcState,
        launchTimer: { ...phys.launchTimer },
        drivingPreset: activeDrivingPreset,
        assists: { ...assists },
        catalogCount: CAR_CATALOG.length,
        cachedGLBs: assets.getCachedModelCount(),
        cachedGLBKeys: assets.getCachedModelKeys(),
        memory: { ...renderer.info.memory },
        drawCalls: renderer.info.render.calls
      }),
      getCollisionDebug: () => {
        const specs = getSpecs();
        const box = getCarCollisionBox(specs, phys);
        const pts = getCarPerimeterPoints(phys.x, phys.z, phys.yaw, box);
        const pSmp = sampleTrackPoint(activeTrack, phys.s);
        let maxVisualPen = 0;
        const perim = pts.map(pt => {
          const along = (pt.wx - pSmp.x) * pSmp.tx + (pt.wz - pSmp.z) * pSmp.tz;
          const smpK = sampleTrackPoint(activeTrack, phys.s + along);
          const lat = (pt.wx - smpK.x) * smpK.rx + (pt.wz - smpK.z) * smpK.rz;
          const wo = getTrackWallOffsets(activeTrack, smpK);
          const penL = -lat - wo.visualLeft;
          const penR = lat - wo.visualRight;
          if (penL > maxVisualPen) maxVisualPen = penL;
          if (penR > maxVisualPen) maxVisualPen = penR;
          return {
            lx: +pt.lx.toFixed(3), lz: +pt.lz.toFixed(3),
            lat: +lat.toFixed(3),
            wallVisualLeft: +wo.visualLeft.toFixed(3),
            wallVisualRight: +wo.visualRight.toFixed(3),
            wallPhysLeft: +wo.physLeft.toFixed(3),
            wallPhysRight: +wo.physRight.toFixed(3)
          };
        });
        return {
          x: +phys.x.toFixed(3), z: +phys.z.toFixed(3), yaw: +phys.yaw.toFixed(4),
          latOffset: +phys.latOffset.toFixed(3), speedKmh: +(phys.speed * 3.6).toFixed(2),
          collisionBox: box,
          maxVisualPen: +maxVisualPen.toFixed(4),
          perimeter: perim
        };
      },
      getCarActualBounds: measurePlayerActualBounds,
      setCar: async (carId) => {
        const idx = CAR_CATALOG.findIndex(c => c.id === carId);
        if (idx < 0) return false;
        showroomRoster = CAR_CATALOG;
        showroomIndex = idx;
        applyCarDefSelection(CAR_CATALOG[idx]);
        invalidateSpecs();
        playerCarDirty = true;
        showroom.setRoster(showroomRoster, showroomIndex);
        updateGarageStatsAndDynoUI();
        if (gameState !== 'garage') {
          vehicles.rebuildPlayerCar();
          playerCarDirty = false;
        }
        // Wait briefly for async GLB load to settle
        const key = CAR_CATALOG[idx].glbKey;
        for (let i = 0; i < 60; i++) {
          if (assets.getCachedModelKeys().includes(key)) break;
          await new Promise(r => setTimeout(r, 80));
        }
        if (gameState !== 'garage') {
          vehicles.rebuildPlayerCar();
          playerCarDirty = false;
        }
        if (vehicles.getPlayerCollisionBounds) {
          phys.collisionBox = vehicles.getPlayerCollisionBounds();
        }
        return true;
      },
      teleport: (s, lat = 0, yawOffset = 0, speedMs = 0) => {
        const specs = getSpecs();
        resetPhysicsOnTrack(phys, specs, activeTrack, s, lat);
        phys.yaw += yawOffset;
        const fwdX = -Math.sin(phys.yaw), fwdZ = -Math.cos(phys.yaw);
        phys.vx = fwdX * speedMs;
        phys.vz = fwdZ * speedMs;
        phys.vLong = speedMs;
        phys.vLat = 0;
        phys.vs = speedMs * Math.cos(yawOffset);
        phys.speed = Math.abs(speedMs);
        phys.yawRate = 0;
        if (speedMs > 1 && phys.gear <= 0) phys.gear = 2;
        if (vehicles.getPlayerCollisionBounds) phys.collisionBox = vehicles.getPlayerCollisionBounds();
        world.updateWorld(phys.s);
        snapChaseCamera();
        mirrorsNeedFullRefresh = true;
        return { s: phys.s, lat: phys.latOffset, yaw: phys.yaw, speedKmh: +(phys.speed * 3.6).toFixed(1) };
      },
      switchTrack,
      setGameState,
      applyQualityPreset
    };

    function animate(now = 0) {
      requestAnimationFrame(animate);
      if (document.hidden) { clock.getDelta(); return; }
      const minInterval = (gameState === 'garage' && !dragging) ? 20.0 : 14.0;
      if (lastFrameMs && (now - lastFrameMs) < minInterval) return;
      lastFrameMs = now;
      frameCounter++;

      const dt = Math.min(clock.getDelta(), 0.04);
      elapsed += dt;

      fpsF++; fpsT += dt;
      if (fpsT >= 0.4) { fpsEl.textContent = `${Math.round(fpsF / fpsT)} FPS`; fpsF = 0; fpsT = 0; }

      const ctrl = controller.update(dt, gameState);
      const specs = getSpecs();

      if (gameState === 'garage') {
        if (!controllerModalOpen && Math.abs(ctrl.lookX) > 0.05) showroom.spinTurntable(ctrl.lookX * dt * 2.4);
        audio.updateEngineAudio(900, specs.redline, 0, false, false, specs.base.soundProfile, specs.aspiration, 0);
        showroom.update(dt, elapsed);
        const W = window.innerWidth, H = window.innerHeight;
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, W, H);
        renderer.clear();
        renderer.render(showroom.scene, showroom.camera);
        return;
      }

      let warnLeft = false, warnRight = false;
      let throttle = 0, brake = 0, steerIn = 0, wantNos = false;

      if (gameState === 'playing' && !controllerModalOpen) {
        const kbThrottle = (keys['KeyW'] || keys['ArrowUp']) ? 1 : 0;
        const kbBrake = (keys['KeyS'] || keys['ArrowDown']) ? 1 : 0;
        const kbSteer = ((keys['KeyA'] || keys['ArrowLeft']) ? -1 : 0) + ((keys['KeyD'] || keys['ArrowRight']) ? 1 : 0);
        const kbHandbrake = !!keys['Space'];
        const kbNos = Boolean(keys['ShiftLeft'] || keys['ShiftRight']);

        throttle = Math.max(kbThrottle, ctrl.throttle);
        brake = Math.max(kbBrake, ctrl.brake);
        steerIn = Math.max(-1, Math.min(1, kbSteer + ctrl.steer));
        wantNos = Boolean((kbNos || ctrl.nos) && throttle > 0.05 && phys.nos > 1 && phys.gear !== 0);

        if (CAM_MODES[camModeIdx] === 'Orbit' && (Math.abs(ctrl.lookX) > 0.02 || Math.abs(ctrl.lookY) > 0.02)) {
          orbitYaw -= ctrl.lookX * dt * 2.2;
          orbitPitch = Math.max(0.08, Math.min(0.85, orbitPitch + ctrl.lookY * dt * 1.4));
        }

        _input.throttle = throttle;
        _input.brake = brake;
        _input.steer = steerIn;
        _input.handbrake = kbHandbrake || ctrl.handbrake;
        _input.nos = kbNos || ctrl.nos;
        _input.transmission = playerConfig.transmission;

        if (vehicles.getPlayerCollisionBounds) {
          const latestBounds = vehicles.getPlayerCollisionBounds();
          if (latestBounds && latestBounds !== phys.collisionBox) {
            phys.collisionBox = latestBounds;
          }
        }
        const prevS = phys.s;
        const events = stepVehiclePhysics(phys, _input, specs, activeTrack, assists, dt, elapsed);

        if (events.bovBoost > 0.25) audio.triggerTurboBOV(events.bovBoost);
        if (events.shiftPop) audio.triggerShiftPop();
        if (events.launchPop) {
          audio.triggerLaunchPop();
          controller.rumble(0.22, 0.34, 55);
        }
        if (events.wallHitIntensity > 0) {
          controller.rumble(events.wallHitIntensity * 0.85, events.wallHitIntensity * 0.55, 160);
          scoreState.combo = 1.0;
          scoreState.comboTimer = 0;
          if (comboBarEl) comboBarEl.style.width = '0%';
          if (activeTrack.type === 'highway' && gameMode === 'career' && CAREER_MISSIONS[careerStageIdx % CAREER_MISSIONS.length].id === 'cleanrun') {
            careerProgress = 0; updateMissionHUD();
          }
        }
        if (events.curbRumble > 0.1) controller.rumble(0.12 * events.curbRumble, 0.18 * events.curbRumble, 40);
        if (wantNos && now - lastNosRumbleAt > 110) { lastNosRumbleAt = now; controller.rumble(0.18, 0.32, 95); }

        audio.updateSurfaceAudio(events.tireScreech, events.surfaceGravel, true);
        world.emitTireEffects(phys, dt);

        // Save best 0–100 km/h per car
        if (phys.launchTimer.t0to100 !== null) {
          const cid = specs.base.id;
          if (!best0100ByCar[cid] || phys.launchTimer.t0to100 < best0100ByCar[cid]) {
            best0100ByCar[cid] = phys.launchTimer.t0to100;
            localStorage.setItem('zv_best0100', JSON.stringify(best0100ByCar));
          }
        }

        // Floating-origin recentering on Infinite Highway (prevents precision jitter far from origin!)
        if (activeTrack.type === 'highway' && Math.hypot(phys.x, phys.z) > 1800) {
          const dx = phys.x, dz = phys.z;
          activeTrack.shiftOrigin(dx, dz);
          world.shiftEffectsOrigin(dx, dz);
          phys.x -= dx; phys.z -= dz;
          camPosSmooth.x -= dx; camPosSmooth.z -= dz;
          camLookSmooth.x -= dx; camLookSmooth.z -= dz;
          world.updateWorld(phys.s);
        }

        // Highway Career / Time Attack / Traffic vs Circuit Lap Timing
        const distStep = Math.max(0, phys.s - prevS);
        if (activeTrack.type === 'highway') {
          if (scoreState.comboTimer > 0) {
            scoreState.comboTimer = Math.max(0, scoreState.comboTimer - dt);
            comboBarEl.style.width = `${(scoreState.comboTimer / 6.0) * 100}%`;
            if (scoreState.comboTimer === 0) { scoreState.combo = 1.0; updateScoreHUD(); }
          }
          const curSpeedKmh = phys.speed * 3.6;
          if (gameMode === 'career') {
            const m = CAREER_MISSIONS[careerStageIdx % CAREER_MISSIONS.length];
            if (m.id === 'topspeed') { careerProgress = Math.max(careerProgress, Math.round(curSpeedKmh)); updateMissionHUD(); if (careerProgress >= m.target) advanceCareerMission(); }
            else if (m.id === 'cleanrun' && distStep > 0 && distStep < 50) { careerProgress += distStep; updateMissionHUD(); if (careerProgress >= m.target) advanceCareerMission(); }
          } else if (gameMode === 'timeattack') {
            timeAttackTimer = Math.max(0, timeAttackTimer - dt);
            const gateIdx = Math.floor(phys.s / 600);
            if (gateIdx > nextCheckpointIdx) {
              nextCheckpointIdx = gateIdx;
              timeAttackTimer = Math.min(40, timeAttackTimer + 14.0);
              addCredits(2000);
              audio.playFanfare();
              showOvertakeToast({ name: `GATE ${gateIdx * 600}M!`, color: '#4ade80' }, 2000, ['+14.0s Bonus · +$2,000 CR']);
            }
            updateMissionHUD();
          }

          // Curved-Spline Traffic Agents
          for (let i = 0; i < vehicles.trafficAgents.length; i++) {
            const a = vehicles.trafficAgents[i];
            const prevRel = a.s - prevS;
            a.s += a.dir * a.speed * dt;
            if (a.overtakenCooldown > 0) a.overtakenCooldown -= dt;

            // Recycle traffic smoothly ahead/behind infinite window
            const rel = a.s - phys.s;
            if (rel < -160) { a.s = phys.s + 520 + (i * 29) % 90; a.overtakenCooldown = 0; }
            else if (rel > 640) { a.s = phys.s - 100 - (i * 19) % 40; a.overtakenCooldown = 0; }

            const curRel = a.s - phys.s;
            if (curRel > -18 && curRel < 4) {
              const dx = a.laneX - phys.latOffset;
              if (dx < -1.35 && dx > -5.5) warnLeft = true;
              if (dx > 1.35 && dx < 5.5) warnRight = true;
            }

            const smp = sampleTrackPoint(activeTrack, a.s);
            const ax = smp.x + smp.rx * a.laneX;
            const az = smp.z + smp.rz * a.laneX;
            a.mesh.position.set(ax, smp.y, az);
            a.mesh.rotation.y = Math.atan2(-smp.tx * a.dir, -smp.tz * a.dir);

            const absDz = Math.abs(curRel);
            const absDx = Math.abs(phys.latOffset - a.laneX);
            const pBox = getCarCollisionBox(specs, phys);
            const trackYaw = Math.atan2(-smp.tx, -smp.tz);
            const relAng = phys.yaw - trackYaw;
            const cRel = Math.abs(Math.cos(relAng)), sRel = Math.abs(Math.sin(relAng));
            const pHalfL = Math.max(pBox.halfLFront, pBox.halfLRear);
            const pHalfW = pBox.halfW * cRel + pHalfL * sRel;
            const pHalfS = pBox.halfW * sRel + pHalfL * cRel;
            const penX = (a.halfW + pHalfW) - absDx;
            const penS = (a.halfL + pHalfS) - absDz;
            if (penX > 0 && penS > 0) {
              const wo = getTrackWallOffsets(activeTrack, smp);
              if (penS < penX) {
                const sSign = phys.s >= a.s ? 1 : -1;
                phys.x += smp.tx * sSign * (penS + 0.08);
                phys.z += smp.tz * sSign * (penS + 0.08);
              } else {
                const pushSign = phys.latOffset >= a.laneX ? 1 : -1;
                const targetLat = phys.latOffset + pushSign * (penX + 0.08);
                const wallLimit = pushSign > 0 ? wo.physRight : wo.physLeft;
                if (Math.abs(targetLat) + pHalfW > wallLimit) {
                  // Never pinch player into the outer wall: resolve longitudinally instead!
                  const sSign = phys.s >= a.s ? 1 : -1;
                  phys.x += smp.tx * sSign * (penS + 0.12);
                  phys.z += smp.tz * sSign * (penS + 0.12);
                } else {
                  phys.x += smp.rx * pushSign * (penX + 0.08);
                  phys.z += smp.rz * pushSign * (penX + 0.08);
                }
              }
              phys.vx *= 0.52; phys.vz *= 0.52;
              resolveTrackWallCollision(phys, specs, activeTrack, { applyImpulse: false });
              phys.shake = 0.55;
              controller.rumble(1.0, 0.75, 260);
              scoreState.combo = 1.0; scoreState.comboTimer = 0; comboBarEl.style.width = '0%';
              updateScoreHUD();
              showOvertakeToast({ name: 'COLLISION!', color: '#ef4444' }, 0, ['Combo Chain Reset']);
              audio.playChime(110, 0.25, 'sawtooth', 0.2);
              a.overtakenCooldown = 3.0;
            } else if (prevRel > 0 && curRel <= 0 && Math.abs(prevRel - curRel) < 60 && phys.vLong > 10 && a.overtakenCooldown <= 0) {
              a.overtakenCooldown = 4.0;
              evaluateOvertake(a);
            }
          }
        } else {
          // Passive Circuit Lap & Sector Timing (Free Run, zero forced resets)
          lapState.curTime += dt;
          const totalLen = activeTrack.totalLen;
          const prevD = wrapCircuitDelta(0, lapState.prevS, totalLen);
          const curD = wrapCircuitDelta(0, phys.s, totalLen);
          const splits = activeTrack.def.sectorSplits;
          const curSecIdx = phys.s < totalLen * splits[0] ? 0 : (phys.s < totalLen * splits[1] ? 1 : 2);
          if (curSecIdx === lapState.lastSectorIdx + 1 && lapState.curTime > 4) {
            lapState.sectorTimes[lapState.lastSectorIdx] = lapState.curTime - lapState.sectorStart;
            lapState.sectorStart = lapState.curTime;
            lapState.lastSectorIdx = curSecIdx;
          }
          if (prevD > 0 && curD <= 0 && lapState.curTime > 20) {
            lapState.sectorTimes[2] = lapState.curTime - lapState.sectorStart;
            const finished = lapState.curTime;
            if (lapState.bestTime === null || finished < lapState.bestTime) {
              lapState.bestTime = finished;
              showOvertakeToast({ name: `BEST LAP ${formatLapTime(finished)}!`, color: '#4ade80' }, 0, [activeTrack.def.name]);
              audio.playFanfare();
            } else {
              showOvertakeToast({ name: `LAP ${lapState.lap}: ${formatLapTime(finished)}`, color: '#38bdf8' }, 0, ['Keep pushing!']);
            }
            lapState.lap++;
            lapState.curTime = 0;
            lapState.sectorStart = 0;
            lapState.lastSectorIdx = 0;
          }
          lapState.prevS = phys.s;
        }
      } else {
        audio.updateSurfaceAudio(0, 0, false);
      }

      audio.updateEngineAudio(phys.rpm, specs.redline, throttle, wantNos, gameState === 'playing', specs.base.soundProfile, specs.aspiration, phys.boostBar);
      bswLeftEl.classList.toggle('warn', warnLeft);
      bswRightEl.classList.toggle('warn', warnRight);

      vehicles.updatePlayerVisuals(phys, brake, wantNos, elapsed);
      world.updateWorld(phys.s);

      // 3D Camera Transform (Full Yaw, Elevation & Drift-Aware Chase Cam!)
      phys.shake = Math.max(0, phys.shake - dt * 2.4);
      const sx = (Math.random() - 0.5) * phys.shake;
      const sy = (Math.random() - 0.5) * phys.shake;
      const speedKmh = Math.round(phys.speed * 3.6);
      const targetFov = 54 + Math.min(16, speedKmh * 0.045) + (phys.nosActive ? 5 : 0);
      const nextFov = camera.fov + (targetFov - camera.fov) * Math.min(1, dt * 6);
      if (Math.abs(camera.fov - nextFov) > 0.01) { camera.fov = nextFov; camera.updateProjectionMatrix(); }

      const activeCamMode = CAM_MODES[camModeIdx];
      vehicles.setCockpitGlassMode(activeCamMode === 'Cockpit');
      const camAnchors = vehicles.getPlayerCamAnchors();
      vehicles.playerRoot.updateMatrixWorld(true);

      if (activeCamMode === 'Orbit') {
        const cx = phys.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
        const cy = phys.y + 0.85 + Math.sin(orbitPitch) * orbitDist;
        const cz = phys.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
        camera.position.set(cx, cy, cz);
        camera.lookAt(phys.x, phys.y + 0.72, phys.z);
      } else if (activeCamMode === 'Hood') {
        const h = camAnchors.hood;
        const hoodZ = h.z + 0.18;
        const hoodY = h.y + 0.04;
        _localAnchor.set(h.x, hoodY, hoodZ); vehicles.playerChassis.localToWorld(_localAnchor);
        _localLook.set(h.x, h.lookY - 0.85, h.z - 14); vehicles.playerChassis.localToWorld(_localLook);
        camera.position.set(_localAnchor.x + sx * 0.2, _localAnchor.y + sy * 0.2, _localAnchor.z);
        camera.lookAt(_localLook);
      } else if (activeCamMode === 'Cockpit') {
        const c = camAnchors.cockpit;
        _localAnchor.set(c.x, c.y, c.z); vehicles.playerChassis.localToWorld(_localAnchor);
        _localLook.set(c.x, c.lookY, c.z - 22); vehicles.playerChassis.localToWorld(_localLook);
        camera.position.set(_localAnchor.x + sx * 0.14, _localAnchor.y + sy * 0.14, _localAnchor.z);
        camera.lookAt(_localLook);
      } else {
        // Drift-aware Chase Cam: blends car yaw slightly with velocity heading so slip angle is readable
        let camYaw = phys.yaw;
        if (phys.vLong > 5) {
          const velYaw = Math.atan2(-phys.vx, -phys.vz);
          let diff = velYaw - phys.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          camYaw = phys.yaw + diff * 0.28;
        }
        const distBack = 5.45 + Math.min(1.5, speedKmh * 0.0045);
        const fwdX = -Math.sin(camYaw), fwdZ = -Math.cos(camYaw);
        _dp.set(phys.x - fwdX * distBack, phys.y + 2.05 - Math.sin(phys.slope) * 1.4, phys.z - fwdZ * distBack);
        _dl.set(phys.x + fwdX * 14, phys.y + 0.95 + Math.sin(phys.slope) * 3.5, phys.z + fwdZ * 14);
        camPosSmooth.lerp(_dp, Math.min(1, dt * 10.0));
        camLookSmooth.lerp(_dl, Math.min(1, dt * 12.0));
        camera.position.set(camPosSmooth.x + sx, camPosSmooth.y + sy, camPosSmooth.z);
        camera.lookAt(camLookSmooth);
      }

      // Dirty-checked HUD telemetry updates
      const setText = (el, val) => { if (el && el.textContent !== val) el.textContent = val; };
      const setWidth = (el, val) => { if (el && el.style.width !== val) el.style.width = val; };
      const setClass = (el, val) => { if (el && el.className !== val) el.className = val; };

      setText(speedValEl, String(speedKmh));
      const gearStr = phys.gear === -1 ? 'R' : (phys.gear === 0 ? 'N' : String(phys.gear));
      setText(gearValEl, gearStr);
      gearBadgeEl?.classList.toggle('is-neutral', phys.gear === 0);
      gearBadgeEl?.classList.toggle('is-reverse', phys.gear === -1);
      btnGearNEl?.classList.toggle('active', phys.gear === 0);

      setText(rpmValEl, `${Math.round(phys.rpm)} / ${specs.redline}`);
      setWidth(rpmFillEl, `${Math.min(100, (phys.rpm / specs.redline) * 100).toFixed(1)}%`);
      const nosStr = `${Math.round((phys.nos / specs.nosCap) * 100)}%`;
      setText(nosValEl, nosStr);
      setWidth(nosFillEl, nosStr);

      setText(hudLiveHpEl, `${phys.liveHp} HP`);
      setText(hudLiveTrqEl, `${phys.liveTorqueNm} Nm`);
      setText(hudLiveBoostEl, specs.isEV ? 'EV DIRECT' : (specs.aspiration === 'NA' ? 'NA ATMOS' : `+${phys.boostBar.toFixed(2)} BAR`));

      const gripText = phys.slipRatio > 0.98 ? 'WHEELSPIN!' : (phys.slipRatio > 0.72 ? 'SLIP / DRIFT' : `${Math.max(70, Math.round(100 - phys.slipRatio * 28))}% GRIP`);
      const gripColor = phys.slipRatio > 0.98 ? '#ef4444' : (phys.slipRatio > 0.72 ? '#f59e0b' : '#4ade80');
      if (hudLiveGripEl && hudLiveGripEl.textContent !== gripText) { hudLiveGripEl.textContent = gripText; hudLiveGripEl.style.color = gripColor; }

      // Launch Control & Timers
      if (lcStatusEl) {
        if (phys.lcState === 'armed') { setText(lcStatusEl, '2-STEP ARMED!'); setClass(lcStatusEl, 'lc-status armed'); }
        else if (phys.lcLaunchedTimer > 0) { setText(lcStatusEl, 'LAUNCHED!'); setClass(lcStatusEl, 'lc-status launched'); }
        else if (phys.gear === 0) { setText(lcStatusEl, 'NEUTRAL · REV!'); setClass(lcStatusEl, 'lc-status armed'); }
        else { setText(lcStatusEl, 'LC: BRK+GAS'); setClass(lcStatusEl, 'lc-status'); }
      }
      const lt = phys.launchTimer;
      setText(lc0100El, lt.t0to100 !== null ? `${lt.t0to100.toFixed(2)}s` : '—');
      setText(lc0200El, lt.t0to200 !== null ? `${lt.t0to200.toFixed(2)}s` : '—');
      setText(lc400mEl, lt.t400m !== null ? `${lt.t400m.toFixed(2)}s` : '—');
      if (lcBestEl && best0100ByCar[specs.base.id]) setText(lcBestEl, `${best0100ByCar[specs.base.id].toFixed(2)}s`);

      // Live pedal & 4-wheel grip/lockup widget
      setWidth(pbBrkEl, `${Math.round(brake * 100)}%`);
      setWidth(pbThrEl, `${Math.round(throttle * 100)}%`);
      if (pbStrEl) {
        const strL = `${(50 + steerIn * 44).toFixed(1)}%`;
        if (pbStrEl.style.left !== strL) pbStrEl.style.left = strL;
      }
      for (let i = 0; i < 4; i++) {
        const el = whEls[i];
        if (!el) continue;
        const w = phys.wheels[i];
        setClass(el, 'wh-box' + (w.locked ? ' lock' : (w.spinning || w.gripUsage > 0.96 ? ' slip' : (w.gripUsage > 0.7 ? ' warn' : ''))));
      }
      btnAbsEl?.classList.toggle('firing', !!phys.absActive);
      btnTcEl?.classList.toggle('firing', !!phys.tcActive);
      btnEscEl?.classList.toggle('firing', !!phys.escActive);
      btnCsaEl?.classList.toggle('firing', !!phys.csaActive);

      if (activeTrack.type === 'highway') {
        const blkIdx = Math.floor(phys.s / 200) % 12;
        const distObj = DISTRICTS[Math.floor(blkIdx / 3)];
        setText(distLblEl, `${distObj.name} · ${Math.round(phys.s)}m`);
      } else {
        setText(distLblEl, `${activeTrack.def.shortName} · ${Math.round(phys.s)}m / ${Math.round(activeTrack.totalLen)}m`);
        setText(lapCurEl, formatLapTime(lapState.curTime));
        setText(lapNumEl, `LAP ${lapState.lap}`);
        setText(lapBestEl, `BEST: ${formatLapTime(lapState.bestTime)}`);
        if (lapSecEl) {
          setText(lapSecEl, lapState.sectorTimes.map((v, i) => `S${i + 1} ${v !== null ? v.toFixed(1) : '—'}`).join(' · '));
        }
        if (surfBadgeEl) {
          const sf = phys.surfaceType.toUpperCase();
          if (surfBadgeEl.textContent !== sf) {
            surfBadgeEl.textContent = sf;
            surfBadgeEl.className = 'surf-badge ' + phys.surfaceType;
          }
        }
      }

      hudCanvasAcc += dt;
      if (hudCanvasAcc >= 0.033) {
        hudCanvasAcc = 0;
        drawTachometer(phys.rpm, specs.redline, phys.nosActive);
        if (waveCanvas && waveCtx) audio.drawEngineWaveform(waveCtx, waveCanvas.width, waveCanvas.height, phys.rpm, specs.redline, specs.aspiration, phys.boostBar);
        drawMinimap();
      }

      // ---- STAGGERED OFFSCREEN MIRROR UPDATE (1 mirror every N frames; full refresh on track/car switch) ----
      const mirrorEvery = QUALITY_PRESETS[qualityMode].mirrorEvery;
      const rearMirrorY = Math.max(1.52, ((camAnchors && camAnchors.cockpit) ? camAnchors.cockpit.y : 1.1) + 0.52);
      if (mirrorsEnabled && gameState === 'playing' && (mirrorsNeedFullRefresh || frameCounter % mirrorEvery === 0)) {
        const passCount = mirrorsNeedFullRefresh ? 3 : 1;
        mirrorsNeedFullRefresh = false;
        for (let mp = 0; mp < passCount; mp++) {
          const [mKey, mCam] = MIRROR_LIST[mirrorRoundIdx % 3];
          mirrorRoundIdx++;
          if (mKey === 'rear') {
            _mRearPos.set(0, rearMirrorY, 2.25); vehicles.playerChassis.localToWorld(_mRearPos);
            _mRearLook.set(0, rearMirrorY - 0.30, 42); vehicles.playerChassis.localToWorld(_mRearLook);
            mCam.position.copy(_mRearPos); mCam.lookAt(_mRearLook);
          } else if (mKey === 'left') {
            _mSidePos.set(-1.12, 1.02, 0.35); vehicles.playerChassis.localToWorld(_mSidePos);
            _mSideLook.set(-6.5, 0.92, 26); vehicles.playerChassis.localToWorld(_mSideLook);
            mCam.position.copy(_mSidePos); mCam.lookAt(_mSideLook);
          } else {
            _mSidePos.set(1.12, 1.02, 0.35); vehicles.playerChassis.localToWorld(_mSidePos);
            _mSideLook.set(6.5, 0.92, 26); vehicles.playerChassis.localToWorld(_mSideLook);
            mCam.position.copy(_mSidePos); mCam.lookAt(_mSideLook);
          }
          renderer.setRenderTarget(mirrorRTs[mKey]);
          renderer.setScissorTest(false);
          renderer.clear();
          renderer.render(scene, mCam);
        }
        renderer.setRenderTarget(null);
      }

      // ---- MAIN VIEWPORT RENDER ----
      const W = window.innerWidth, H = window.innerHeight;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.clear();
      renderer.render(scene, camera);

      // ---- LIGHTWEIGHT ORTHO COMPOSITE OF CACHED MIRROR TEXTURES ----
      if (mirrorsEnabled && gameState === 'playing') {
        const prevTM = renderer.toneMapping;
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.render(mirrorScene, mirrorOrthoCam);
        renderer.toneMapping = prevTM;
      }
    }

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      showroom.resize();
      layoutMirrors();
      syncMobileControls();
      syncShowroomOverlayOffsets();
      syncCatScrollFade();
    });

    animate();
  } catch (err) {
    console.error('Boot error:', err);
    if (loadStatusEl) loadStatusEl.textContent = 'Failed to load 3D engine — please refresh.';
  }
})();
