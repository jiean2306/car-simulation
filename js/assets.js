import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { DRACOLoader } from '../vendor/DRACOLoader.js';
import { RGBELoader } from '../vendor/RGBELoader.js';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.module.js';

const ASSET_VER = '?v=4';

const MODEL_URLS = {
  ferrari:              './assets/models/ferrari.glb',
  ferrari_f40:          './assets/models/ferrari_f40.glb',
  ferrari_sf90xx:       './assets/models/ferrari_sf90xx.glb',
  porsche_gt3rs:        './assets/models/porsche_gt3rs.glb',
  porsche_turbos:       './assets/models/porsche_turbos.glb',
  porsche_carrera4s:    './assets/models/porsche911.glb',
  porsche_718:          './assets/models/porsche_718.glb',
  porsche_918:          './assets/models/porsche_918.glb',
  porsche_930:          './assets/models/porsche_930.glb',
  porsche_mission_r:    './assets/models/porsche_mission_r.glb',
  porsche_917k:         './assets/models/porsche_917k.glb',
  sedan:                './assets/models/sedan.glb',
  bmw_m3_g80:           './assets/models/bmw_m3_g80.glb',
  bmw_m4_comp:          './assets/models/bmw_m4_comp.glb',
  bmw_m4_csl:           './assets/models/bmw_m4_csl.glb',
  bmwm5:                './assets/models/bmwm5.glb',
  bmw_m5_f90:           './assets/models/bmw_m5_f90.glb',
  bmw_m8:               './assets/models/bmw_m8.glb',
  mercedes_amg_gtr:     './assets/models/mercedes_amg_gtr.glb',
  g63:                  './assets/models/g63.glb',
  mercedes_brabus_g900: './assets/models/mercedes_brabus_g900.glb',
  audi_q3:              './assets/models/audi_q3.glb',
  suv_q7:               './assets/models/suv_q7.glb',
  toyota_supra_a90:     './assets/models/toyota_supra_a90.glb',
  toyota_gr86:          './assets/models/toyota_gr86.glb',
  toyota_grcorolla:     './assets/models/toyota_grcorolla.glb',
  toyota_ae86:          './assets/models/toyota_ae86.glb',
  toyota_camry:         './assets/models/toyota_camry.glb',
  toyota_rav4:          './assets/models/toyota_rav4.glb',
  toyota_lc250:         './assets/models/toyota_lc250.glb',
  gtr:                  './assets/models/gtr.glb',
  lamborghini:          './assets/models/lamborghini.glb',
  lambo_aventador:      './assets/models/lambo_aventador.glb',
  lambo_countach:       './assets/models/lambo_countach.glb',
  mclaren:              './assets/models/mclaren.glb',
  corvette:             './assets/models/corvette.glb',
  ford_mustang:         './assets/models/ford_mustang.glb',
  ford_shelby_gt500:    './assets/models/ford_shelby_gt500.glb',
  dodge_challenger:     './assets/models/dodge_challenger.glb',
  hyundai_ioniq5n:      './assets/models/hyundai_ioniq5n.glb',
  tesla_model3:         './assets/models/tesla_model3.glb',
  jeep_wrangler:        './assets/models/jeep_wrangler.glb',
  saloon:               './assets/models/saloon.glb',
  xiaomi_yu7:           './assets/models/xiaomi_yu7.glb',
  // ---- 38 New Real 3D Vehicles (Everyday, Vans, Trucks, Kei, Wagons, Classics, Supercars) ----
  toyota_corolla_2014:  './assets/models/toyota_corolla_2014.glb',
  honda_prelude_1983:   './assets/models/honda_prelude_1983.glb',
  mini_countryman_2017: './assets/models/mini_countryman_2017.glb',
  volvo_v60_polestar:   './assets/models/volvo_v60_polestar.glb',
  volvo_ex30:           './assets/models/volvo_ex30.glb',
  fiat_ducato:          './assets/models/fiat_ducato.glb',
  mercedes_sprinter:    './assets/models/mercedes_sprinter.glb',
  iveco_daily_2019:     './assets/models/iveco_daily_2019.glb',
  iveco_daily_1982:     './assets/models/iveco_daily_1982.glb',
  mitsubishi_delica:    './assets/models/mitsubishi_delica.glb',
  mazda_titan:          './assets/models/mazda_titan.glb',
  dacia_duster:         './assets/models/dacia_duster.glb',
  gmc_hummer_ev:        './assets/models/gmc_hummer_ev.glb',
  hyundai_ioniq5:       './assets/models/hyundai_ioniq5.glb',
  hyundai_tucson:       './assets/models/hyundai_tucson.glb',
  nissan_350z:          './assets/models/nissan_350z.glb',
  nissan_skyline_r32:   './assets/models/nissan_skyline_r32.glb',
  audi_tt_roadster:     './assets/models/audi_tt_roadster.glb',
  bmw_x4:               './assets/models/bmw_x4.glb',
  mercedes_sl65_black:  './assets/models/mercedes_sl65_black.glb',
  city_micro_2007:      './assets/models/city_micro_2007.glb',
  urban_hatch_2011:     './assets/models/urban_hatch_2011.glb',
  classic_wagon_1980:   './assets/models/classic_wagon_1980.glb',
  ford_f150_raptor:     './assets/models/ford_f150_raptor.glb',
  honda_civic_typer:    './assets/models/honda_civic_typer.glb',
  vw_golf_mk2:          './assets/models/vw_golf_mk2.glb',
  porsche_panamera_st:  './assets/models/porsche_panamera_st.glb',
  porsche_taycan:       './assets/models/porsche_taycan.glb',
  chevy_camaro_ss:      './assets/models/chevy_camaro_ss.glb',
  mazda_miata_na:       './assets/models/mazda_miata_na.glb',
  nissan_skyline_r34:   './assets/models/nissan_skyline_r34.glb',
  nissan_silvia_s15:    './assets/models/nissan_silvia_s15.glb',
  lambo_centenario:     './assets/models/lambo_centenario.glb',
  bmw_m3_e30:           './assets/models/bmw_m3_e30.glb',
  chery_arrizo8:        './assets/models/chery_arrizo8.glb',
  mclaren_720s:         './assets/models/mclaren_720s.glb',
  bugatti_chiron:       './assets/models/bugatti_chiron.glb',
  koenigsegg_jesko:     './assets/models/koenigsegg_jesko.glb'
};

const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap', 'specularMap'];

/**
 * Recursively disposes GPU resources on a Three.js Object3D tree.
 */
export function disposeObject3D(root, opts = {}) {
  if (!root) return;
  const disposeGeos = !!opts.disposeGeometries;
  const disposeMats = !!opts.disposeMaterials;
  const disposeTexs = !!opts.disposeTextures;
  const excludeMats = opts.excludeMaterials || null;
  const excludeGeos = opts.excludeGeometries || null;
  const excludeTexs = opts.excludeTextures || null;
  const seenGeos = new Set();
  const seenMats = new Set();
  const seenTexs = new Set();

  root.traverse(node => {
    if (disposeGeos && node.geometry && (!excludeGeos || !excludeGeos.has(node.geometry)) && !seenGeos.has(node.geometry)) {
      seenGeos.add(node.geometry);
      node.geometry.dispose();
    }
    if ((disposeMats || disposeTexs) && node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m || seenMats.has(m)) continue;
        seenMats.add(m);
        if (disposeTexs) {
          for (let j = 0; j < TEX_SLOTS.length; j++) {
            const tex = m[TEX_SLOTS[j]];
            if (tex && tex.isTexture && (!excludeTexs || !excludeTexs.has(tex)) && !seenTexs.has(tex)) {
              seenTexs.add(tex);
              tex.dispose();
            }
          }
        }
        if (disposeMats && (!excludeMats || !excludeMats.has(m))) {
          m.dispose();
        }
      }
    }
  });
}

export async function loadAllAssets(renderer, onProgress) {
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('./assets/draco/');

  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  const rgbeLoader = new RGBELoader();
  const texLoader = new THREE.TextureLoader();

  // Strict LRU cache: key -> scene (Map maintains insertion order; touch moves to end)
  const modelsCache = new Map();
  const modelsProxy = new Proxy({}, {
    get(_, prop) { return typeof prop === 'string' ? (modelsCache.get(prop) || null) : undefined; },
    has(_, prop) { return typeof prop === 'string' && modelsCache.has(prop); },
    ownKeys() { return Array.from(modelsCache.keys()); },
    getOwnPropertyDescriptor(_, prop) {
      return modelsCache.has(prop) ? { enumerable: true, configurable: true, value: modelsCache.get(prop) } : undefined;
    }
  });

  const pendingLoads = {};
  const failedLoads = new Set();
  const pinnedKeys = new Set(['ferrari']);
  const evictionListeners = [];
  let maxCachedModels = 3;

  function touchCache(key) {
    if (!modelsCache.has(key)) return;
    const val = modelsCache.get(key);
    modelsCache.delete(key);
    modelsCache.set(key, val);
  }

  function evictIfNeeded(protectKey = null) {
    if (modelsCache.size <= maxCachedModels) return;
    const keys = Array.from(modelsCache.keys());
    for (let i = 0; i < keys.length && modelsCache.size > maxCachedModels; i++) {
      const k = keys[i];
      if (pinnedKeys.has(k) || k === protectKey) continue;
      const oldScene = modelsCache.get(k);
      modelsCache.delete(k);
      if (oldScene) {
        disposeObject3D(oldScene, { disposeGeometries: true, disposeMaterials: true, disposeTextures: true });
      }
      for (let j = 0; j < evictionListeners.length; j++) {
        try { evictionListeners[j](k); } catch (_) {}
      }
    }
  }

  function pinGLBKeys(keysIterable) {
    pinnedKeys.clear();
    if (keysIterable) {
      for (const k of keysIterable) {
        if (k) pinnedKeys.add(k);
      }
    }
    evictIfNeeded();
  }

  function setMaxCachedModels(n) {
    maxCachedModels = Math.max(1, Math.min(8, n | 0));
    evictIfNeeded();
  }

  function onEvict(fn) {
    if (typeof fn === 'function') evictionListeners.push(fn);
  }

  // Boot items: 1 HDR + 3 lightweight textures + ONLY 1 GLB ('ferrari' ~1.6 MB) for fast boot & low RAM!
  const bootKeys = ['ferrari'];
  const progressItems = ['hdr', 'ao', 'carbonC', 'carbonN', ...bootKeys.map(k => `glb_${k}`)];
  const progressMap = Object.fromEntries(progressItems.map(id => [id, 0]));
  let lastLabel = 'Initializing 3D Showroom...';

  function emitProgress(id, frac, label = null) {
    if (id && id in progressMap) progressMap[id] = Math.max(progressMap[id], Math.min(1, frac));
    if (label) lastLabel = label;
    if (!onProgress) return;
    const sum = Object.values(progressMap).reduce((a, b) => a + b, 0);
    const pct = 0.06 + 0.94 * (sum / progressItems.length);
    onProgress(Math.min(1, pct), lastLabel);
  }

  if (onProgress) onProgress(0.06, 'Initializing 3D Showroom...');

  function withTimeout(promise, ms, fallback, onTimeout = null) {
    let timer = null;
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => {
        if (onTimeout) onTimeout();
        resolve(fallback);
      }, ms);
    });
    return Promise.race([
      promise.then(val => {
        if (timer) clearTimeout(timer);
        return val;
      }),
      timeoutPromise
    ]);
  }

  function loadGLBKey(key, onStepLabel = null, progId = null) {
    if (modelsCache.has(key)) {
      touchCache(key);
      if (progId) emitProgress(progId, 1);
      return Promise.resolve(modelsCache.get(key));
    }
    if (failedLoads.has(key)) {
      if (progId) emitProgress(progId, 1);
      return Promise.resolve(null);
    }
    if (pendingLoads[key]) return pendingLoads[key];
    const url = MODEL_URLS[key];
    if (!url) {
      if (progId) emitProgress(progId, 1);
      return Promise.resolve(null);
    }

    pendingLoads[key] = new Promise(resolve => {
      gltfLoader.load(
        url + ASSET_VER,
        gltf => {
          delete pendingLoads[key];
          const sc = gltf ? gltf.scene : null;
          if (!sc) {
            failedLoads.add(key);
          } else {
            modelsCache.set(key, sc);
            evictIfNeeded(key);
          }
          if (progId) emitProgress(progId, 1);
          if (onStepLabel) onStepLabel();
          resolve(sc);
        },
        xhr => {
          if (progId && xhr && xhr.lengthComputable && xhr.total > 0) {
            emitProgress(progId, 0.95 * (xhr.loaded / xhr.total), `Streaming ${key.toUpperCase()} 3D Model...`);
          }
        },
        err => {
          delete pendingLoads[key];
          console.warn('GLB load warning:', url, err);
          failedLoads.add(key);
          if (progId) emitProgress(progId, 1);
          if (onStepLabel) onStepLabel();
          resolve(null);
        }
      );
    });
    return pendingLoads[key];
  }

  function loadHDR(url, label, progId) {
    return new Promise(resolve => {
      rgbeLoader.load(
        url,
        tex => {
          tex.mapping = THREE.EquirectangularReflectionMapping;
          emitProgress(progId, 1, label);
          resolve(tex);
        },
        xhr => {
          if (xhr && xhr.lengthComputable && xhr.total > 0) {
            emitProgress(progId, 0.95 * (xhr.loaded / xhr.total));
          }
        },
        () => {
          emitProgress(progId, 1, label);
          resolve(null);
        }
      );
    });
  }

  function loadTex(url, repeatX = 1, repeatY = 1, isColor = true, label = null, progId = null) {
    return new Promise(resolve => {
      texLoader.load(
        url,
        tex => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(repeatX, repeatY);
          tex.anisotropy = maxAniso;
          if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
          if (progId) emitProgress(progId, 1, label);
          resolve(tex);
        },
        undefined,
        () => {
          if (progId) emitProgress(progId, 1, label);
          resolve(null);
        }
      );
    });
  }

  const BOOT_TIMEOUT_MS = 12000;
  const [
    hdrMorning,
    ferrariAO,
    carbonColor,
    carbonNormal
  ] = await Promise.all([
    withTimeout(loadHDR('./assets/hdr/blouberg_sunrise_2_1k.hdr', 'Loaded Studio Reflection Map (.HDR)', 'hdr'), BOOT_TIMEOUT_MS, null, () => emitProgress('hdr', 1)),
    withTimeout(loadTex('./assets/textures/ferrari_ao.png', 1, 1, false, 'Loaded Chassis Contact Shadow Map', 'ao'), BOOT_TIMEOUT_MS, null, () => emitProgress('ao', 1)),
    withTimeout(loadTex('./assets/textures/Carbon.png', 48, 48, true, 'Loaded Carbon Fiber Weave Maps', 'carbonC'), BOOT_TIMEOUT_MS, null, () => emitProgress('carbonC', 1)),
    withTimeout(loadTex('./assets/textures/Carbon_Normal.png', 48, 48, false, null, 'carbonN'), BOOT_TIMEOUT_MS, null, () => emitProgress('carbonN', 1)),
    ...bootKeys.map(k =>
      withTimeout(
        loadGLBKey(k, () => emitProgress(`glb_${k}`, 1, `Loaded 3D ${k.toUpperCase()} Chassis (.GLB)`), `glb_${k}`),
        BOOT_TIMEOUT_MS,
        null,
        () => emitProgress(`glb_${k}`, 1)
      )
    )
  ]);

  return {
    models: modelsProxy,
    ensureGLBModel: loadGLBKey,
    isGLBFailed: k => failedLoads.has(k),
    pinGLBKeys,
    setMaxCachedModels,
    onEvict,
    getCachedModelCount: () => modelsCache.size,
    getCachedModelKeys: () => Array.from(modelsCache.keys()),
    disposeObject3D,
    hdrs: {
      morning: hdrMorning
    },
    textures: {
      ferrariAO,
      carbonColor,
      carbonNormal
    }
  };
}
