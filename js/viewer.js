import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const params = new URLSearchParams(window.location.search);
const PROJECT_SLUG = (params.get('project') || 'lampadario-lego').replace(/[^a-zA-Z0-9_-]/g, '');
const AUTOLOAD = params.get('autoload') === '1';
const INIT_EXPLODE = Math.max(0, Math.min(1, parseFloat(params.get('explode') || '0') || 0));
const INIT_SECTION = params.has('section') ? Math.max(0, Math.min(1, parseFloat(params.get('section') || '0') || 0)) : null;
const INIT_LIGHT = params.has('light') ? parseInt(params.get('light'), 10) : null;
const HIDE_UI = params.get('clean') === '1';
const PARAM_CAM = params.get('cam') ? params.get('cam').split(',').map(Number) : null;
const PARAM_TARGET = params.get('target') ? params.get('target').split(',').map(Number) : null;

const BASE_PATH = `./models/${PROJECT_SLUG}`;

const els = {
  root: document.getElementById('viewer-root'),
  cover: document.getElementById('cover-overlay'),
  poster: document.getElementById('cover-poster'),
  coverTitle: document.getElementById('cover-title'),
  coverSub: document.getElementById('cover-subtitle'),
  coverHints: document.getElementById('cover-hints'),
  btnLaunch: document.getElementById('btn-launch-3d'),
  loader: document.getElementById('loader-overlay'),
  loaderBar: document.getElementById('loader-bar'),
  loaderPct: document.getElementById('loader-pct'),
  canvasWrap: document.getElementById('canvas-wrap'),
  hudTop: document.getElementById('hud-top'),
  hudName: document.getElementById('hud-project-name'),
  hudBottom: document.getElementById('hud-bottom'),
  btnReset: document.getElementById('btn-reset'),
  btnSpin: document.getElementById('btn-spin'),
  btnXray: document.getElementById('btn-xray'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  ctrlExplode: document.getElementById('ctrl-explode'),
  btnExplode: document.getElementById('btn-explode-toggle'),
  sliderExplode: document.getElementById('slider-explode'),
  explodeVal: document.getElementById('explode-val'),
  ctrlRelay: document.getElementById('ctrl-relay'),
  relayLabel: document.getElementById('relay-label'),
  relaySwitch: document.getElementById('relay-switch'),
  partBox: document.getElementById('part-inspector'),
  partName: document.getElementById('part-name'),
  partDesc: document.getElementById('part-desc'),
  partClose: document.getElementById('part-close'),
  watermark: document.getElementById('watermark'),
};

let config = null;
let started = false;
let isSectionMode = false;
let isSingleLightMode = false;

// Three.js state
let renderer, scene, camera, controls, modelRoot, studioGrid, deskSurface;
let animId = null;
let targetSlider = 0;   // 0..1 (explode OR section depending on mode)
let currentSlider = 0;
let xrayActive = false;
let autoSpin = false;
let lightState = 3; // bitmask: relay 0..3 or single 0..1
let clipPlane = null;
let clipHelperFrame = null;

const partNodes = [];   // { node, basePos, explodeVec, key, meta }
const meshRecords = []; // { mesh, origMat, xrayMat, edgeLines, partKey, clippable }
const lightRig = [];    // { cfg, pointLight, spotLight, spotTarget, haloSprite, floorGlow, bulbMats, basePos, explodeVec }

function makeGlowTexture(warm = true) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size/2, size/2, 2, size/2, size/2, size/2);
  if (warm) {
    g.addColorStop(0.0, 'rgba(255, 250, 224, 0.95)');
    g.addColorStop(0.28, 'rgba(255, 222, 145, 0.55)');
    g.addColorStop(0.62, 'rgba(255, 194, 95, 0.16)');
    g.addColorStop(1.0, 'rgba(255, 180, 80, 0.0)');
  } else {
    g.addColorStop(0.0, 'rgba(255, 252, 240, 0.95)');
    g.addColorStop(0.32, 'rgba(255, 244, 214, 0.48)');
    g.addColorStop(0.68, 'rgba(255, 232, 185, 0.14)');
    g.addColorStop(1.0, 'rgba(255, 225, 170, 0.0)');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGaussianGlowTexture(colorHex = '#e8f4ff') {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const col = new THREE.Color(colorHex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  const gr = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
  // Smooth Gaussian-like falloff that reaches true zero well before edge (r=0.92)
  gr.addColorStop(0.00, `rgba(255, 255, 255, 1.0)`);
  gr.addColorStop(0.14, `rgba(${r}, ${g}, ${b}, 0.72)`);
  gr.addColorStop(0.32, `rgba(${r}, ${g}, ${b}, 0.34)`);
  gr.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.11)`);
  gr.addColorStop(0.78, `rgba(${r}, ${g}, ${b}, 0.025)`);
  gr.addColorStop(0.94, `rgba(${r}, ${g}, ${b}, 0.0)`);
  gr.addColorStop(1.00, `rgba(${r}, ${g}, ${b}, 0.0)`);
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFloorPoolTexture(colorHex = '#fff3d1') {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const col = new THREE.Color(colorHex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  const gr = ctx.createRadialGradient(size/2, size/2, 6, size/2, size/2, size/2);
  gr.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, 0.56)`);
  gr.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, 0.34)`);
  gr.addColorStop(0.70, `rgba(${r}, ${g}, ${b}, 0.10)`);
  gr.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0.0)`);
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

async function initCover() {
  try {
    const res = await fetch(`${BASE_PATH}/config.json?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Config non trovato');
    config = await res.json();
  } catch (err) {
    els.coverTitle.textContent = 'Progetto 3D non trovato';
    els.coverSub.textContent = `Controlla il parametro ?project=${PROJECT_SLUG}`;
    els.btnLaunch.classList.add('hidden');
    return;
  }

  isSectionMode = Boolean(config.section);
  isSingleLightMode = config.lightControl === 'single';

  const assetVer = config.version || 1;
  if (config.accent) {
    document.documentElement.style.setProperty('--accent', config.accent);
  }
  document.title = `${config.title} — Coperleo 3D Viewer`;
  els.coverTitle.textContent = config.title || PROJECT_SLUG;
  els.coverSub.textContent = config.subtitle || '';
  if (config.hints && els.coverHints) {
    els.coverHints.textContent = config.hints;
  }
  els.hudName.textContent = (config.title || PROJECT_SLUG).toUpperCase();
  if (config.copyright) {
    els.watermark.textContent = config.copyright;
  }
  if (config.poster) {
    els.poster.src = `${BASE_PATH}/${config.poster}?v=${assetVer}`;
  } else {
    els.poster.classList.add('hidden');
  }

  if (isSectionMode) {
    targetSlider = INIT_SECTION !== null ? INIT_SECTION : (config.section.defaultVal || 0);
    currentSlider = targetSlider;
    els.btnExplode.textContent = targetSlider > 0.05 ? 'INTERO' : 'SEZIONE';
    els.btnExplode.classList.toggle('active', targetSlider > 0.05);
  } else {
    targetSlider = INIT_EXPLODE;
    currentSlider = INIT_EXPLODE;
  }

  if (INIT_LIGHT !== null && !Number.isNaN(INIT_LIGHT)) {
    lightState = Math.max(0, Math.min(isSingleLightMode ? 1 : 3, INIT_LIGHT));
  } else if (typeof config.defaultLightState === 'number') {
    lightState = config.defaultLightState;
  } else if (isSingleLightMode) {
    lightState = 1;
  }

  // Configure Light Switch UI for single-lamp vs 3-position relay
  if (isSingleLightMode) {
    els.relayLabel.textContent = 'LUCE';
    els.relayLabel.title = 'Accendi o spegni la lampada (puoi cliccare anche il pulsantino sul filo!)';
    els.relaySwitch.innerHTML = `
      <button type="button" class="relay-btn" data-state="0" title="Lampada spenta">OFF</button>
      <button type="button" class="relay-btn" data-state="1" title="Lampada accesa">ON</button>
    `;
  }

  els.btnLaunch.addEventListener('click', launch3D);

  if (AUTOLOAD) {
    launch3D();
  }
}

function launch3D() {
  if (started || !config) return;
  started = true;

  els.cover.classList.add('fade-out');
  setTimeout(() => els.cover.classList.add('hidden'), 360);
  els.loader.classList.remove('hidden');

  setupThree();
  loadModel();
}

function setupThree() {
  const w = els.canvasWrap.clientWidth || window.innerWidth;
  const h = els.canvasWrap.clientHeight || window.innerHeight;

  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: HIDE_UI,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = config.exposure || 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (isSectionMode) {
    renderer.localClippingEnabled = true;
  }
  els.canvasWrap.appendChild(renderer.domElement);

  scene = new THREE.Scene();

  // Studio PBR reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = config.envIntensity ?? 0.65;
  pmrem.dispose();

  // Balanced three-point studio lighting (leaves room for warm LED lamps to shine!)
  const studioScale = config.studioLightScale ?? 1.0;
  const hemi = new THREE.HemisphereLight(0xdce8ff, 0x1a1e28, 0.55 * studioScale);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 1.35 * studioScale);
  key.position.set(2.4, 3.2, 3.5);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x8ec8ff, 0.65 * studioScale);
  rim.position.set(-3.0, 1.2, -2.6);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0xffe8d0, 0.38 * studioScale);
  fill.position.set(-1.5, -2.0, 2.2);
  scene.add(fill);

  // Subtle technical studio grid below model
  const gridY = typeof config.gridY === 'number' ? config.gridY : -0.92;
  studioGrid = new THREE.GridHelper(4.8, 24, 0x252c36, 0x141820);
  studioGrid.position.y = gridY;
  studioGrid.material.transparent = true;
  studioGrid.material.opacity = 0.42;
  scene.add(studioGrid);

  // Optional subtle matte desk disc for desk lamps so downward light illuminates the surface!
  if (config.deskPlane) {
    const deskGeo = new THREE.CircleGeometry(config.deskPlane.radius || 1.85, 64);
    deskGeo.rotateX(-Math.PI / 2);
    const deskMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(config.deskPlane.color || '#10141c'),
      roughness: 0.88,
      metalness: 0.05,
      transparent: true,
      opacity: config.deskPlane.opacity ?? 0.92,
    });
    deskSurface = new THREE.Mesh(deskGeo, deskMat);
    deskSurface.position.y = gridY + 0.001;
    scene.add(deskSurface);
  }

  // Setup section clipping plane if configured
  if (isSectionMode) {
    const s = config.section;
    const normalArr = s.normal || [0, 0, -1];
    const normal = new THREE.Vector3(...normalArr).normalize();
    clipPlane = new THREE.Plane(normal, s.start ?? 1.2);
  }

  const camCfg = config.camera || {};
  camera = new THREE.PerspectiveCamera(camCfg.fov || 36, w / h, 0.05, 50);
  const cp = (PARAM_CAM && PARAM_CAM.length === 3) ? PARAM_CAM : (camCfg.position || [-0.42, -0.48, 2.58]);
  camera.position.set(cp[0], cp[1], cp[2]);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = camCfg.minDistance || 0.7;
  controls.maxDistance = camCfg.maxDistance || 6.5;
  const ct = (PARAM_TARGET && PARAM_TARGET.length === 3) ? PARAM_TARGET : (camCfg.target || [0.02, -0.08, 0]);
  controls.target.set(ct[0], ct[1], ct[2]);
  controls.update();

  window.addEventListener('resize', onResize);
  setupPointerPick();
}

function loadModel() {
  const loader = new GLTFLoader();
  const assetVer = config.version || 1;
  const url = `${BASE_PATH}/${config.model || 'model.glb'}?v=${assetVer}`;

  loader.load(
    url,
    (gltf) => {
      modelRoot = gltf.scene;
      scene.add(modelRoot);

      const partsCfg = config.parts || {};
      const accentHex = config.accent || '#ffffff';
      const unclippedSet = new Set((config.section && config.section.unclippedParts) || []);

      // Collect semantic nodes & prepare independent X-Ray materials + CAD edge lines + clipping
      modelRoot.traverse((obj) => {
        if (obj.name && partsCfg[obj.name]) {
          const meta = partsCfg[obj.name];
          partNodes.push({
            node: obj,
            basePos: obj.position.clone(),
            explodeVec: new THREE.Vector3(...(meta.explode || [0, 0, 0])),
            key: obj.name,
            meta,
          });
        }
        if (obj.isMesh) {
          // Find owning semantic part key
          let cur = obj;
          let ownerKey = null;
          while (cur && cur !== modelRoot) {
            if (cur.name && partsCfg[cur.name]) { ownerKey = cur.name; break; }
            cur = cur.parent;
          }

          const clippable = isSectionMode && !unclippedSet.has(ownerKey) && !unclippedSet.has(obj.name);

          // Clone material so each mesh is fully independent
          obj.material = obj.material.clone();
          const origMat = obj.material;
          if (origMat.transparent && origMat.opacity < 0.88) {
            origMat.depthWrite = false;
            origMat.envMapIntensity = 1.5;
            obj.renderOrder = 3;
          }
          if (clippable && clipPlane) {
            origMat.side = THREE.DoubleSide;
            origMat.clippingPlanes = [clipPlane];
            origMat.clipShadows = true;
          }

          const xrayMat = new THREE.MeshPhysicalMaterial({
            color: origMat.color ? origMat.color.clone().lerp(new THREE.Color(accentHex), 0.35) : new THREE.Color(accentHex),
            transparent: true,
            opacity: 0.16,
            roughness: 0.25,
            metalness: 0.1,
            side: clippable ? THREE.DoubleSide : THREE.FrontSide,
            depthTest: true,
            depthWrite: false,
          });
          if (clippable && clipPlane) {
            xrayMat.clippingPlanes = [clipPlane];
          }

          // Crisp technical edges visible in X-Ray mode
          const edgesGeo = new THREE.EdgesGeometry(obj.geometry, 32);
          const edgesMat = new THREE.LineBasicMaterial({
            color: accentHex,
            transparent: true,
            opacity: 0.42,
          });
          if (clippable && clipPlane) {
            edgesMat.clippingPlanes = [clipPlane];
          }
          const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat);
          edgeLines.visible = false;
          obj.add(edgeLines);

          meshRecords.push({ mesh: obj, origMat, xrayMat, edgeLines, partKey: ownerKey, clippable });
        }
      });

      // Setup interactive Lights (supports PointLight + optional downward SpotLight + desk pool + multiple emissive meshes)
      if (Array.isArray(config.lights) && config.lights.length > 0) {
        const glowTex = makeGlowTexture(true);
        config.lights.forEach((lcfg) => {
          const basePos = new THREE.Vector3(...lcfg.position);
          const explodeVec = new THREE.Vector3(...(lcfg.explode || [0, 0, 0]));
          const lColor = new THREE.Color(lcfg.color || '#ffdf9e');

          const pt = new THREE.PointLight(lColor, 0, lcfg.distance || 2.6, lcfg.decay ?? 1.8);
          pt.position.copy(basePos);
          scene.add(pt);

          let spotLight = null;
          let spotTarget = null;
          if (Array.isArray(lcfg.spotTarget)) {
            spotLight = new THREE.SpotLight(
              lColor,
              0,
              lcfg.spotDistance || 4.0,
              lcfg.spotAngle || Math.PI / 2.6,
              lcfg.spotPenumbra ?? 0.72,
              lcfg.spotDecay ?? 1.25
            );
            spotLight.position.copy(basePos);
            spotTarget = new THREE.Object3D();
            spotTarget.position.set(...lcfg.spotTarget);
            scene.add(spotTarget);
            spotLight.target = spotTarget;
            scene.add(spotLight);
          }

          let halo = null;
          if (lcfg.halo !== false) {
            const spriteMat = new THREE.SpriteMaterial({
              map: glowTex,
              color: lColor,
              transparent: true,
              opacity: 0,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            });
            halo = new THREE.Sprite(spriteMat);
            halo.position.copy(basePos);
            const hs = lcfg.haloScale || 0.46;
            if (Array.isArray(hs)) {
              halo.scale.set(hs[0], hs[1], 1);
            } else {
              halo.scale.set(hs, hs, 1);
            }
            scene.add(halo);
          }

          // Optional volumetric linear neon tube glow (edge-free overlapping Gaussian sprites along the tube)
          let neonGroup = null;
          const neonMaterials = [];
          if (lcfg.neonTube) {
            const nt = lcfg.neonTube;
            const len = nt.length || 1.15;
            const nColor = nt.color || lcfg.color || '#eef7ff';
            const gTex = makeGaussianGlowTexture(nColor);
            neonGroup = new THREE.Group();
            neonGroup.position.copy(basePos);

            // Inner tight bright core sprites (11 overlapping along X)
            const count = nt.count || 11;
            const coreSize = nt.coreSize || 0.28;
            const coreOp = nt.coreOpacity ?? 0.34;
            const wideSize = nt.wideSize || 0.72;
            const wideOp = nt.wideOpacity ?? 0.14;

            for (let i = 0; i < count; i++) {
              const u = count > 1 ? (i / (count - 1)) - 0.5 : 0;
              const xOff = u * (len * 0.90);
              const edgeFade = 1.0 - 0.18 * Math.pow(Math.abs(u * 2), 2.5);

              // Tight bright inner halo
              const mCore = new THREE.SpriteMaterial({
                map: gTex,
                color: new THREE.Color(nColor),
                transparent: true,
                opacity: 0,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
              });
              const sCore = new THREE.Sprite(mCore);
              sCore.position.set(xOff, 0, 0);
              sCore.scale.set(coreSize, coreSize, 1);
              sCore.renderOrder = 5;
              neonGroup.add(sCore);
              neonMaterials.push({ mat: mCore, maxOpacity: coreOp * edgeFade });

              // Wide soft atmospheric bloom radiating outside the acrylic tube
              if (i % 2 === 0) {
                const mWide = new THREE.SpriteMaterial({
                  map: gTex,
                  color: new THREE.Color(nColor),
                  transparent: true,
                  opacity: 0,
                  blending: THREE.AdditiveBlending,
                  depthWrite: false,
                });
                const sWide = new THREE.Sprite(mWide);
                sWide.position.set(xOff, -0.02, 0);
                sWide.scale.set(wideSize, wideSize * 0.92, 1);
                sWide.renderOrder = 4;
                neonGroup.add(sWide);
                neonMaterials.push({ mat: mWide, maxOpacity: wideOp * edgeFade });
              }
            }

            scene.add(neonGroup);
          }

          // Optional warm floor light pool projected onto the desk under the lamp
          let floorGlow = null;
          if (lcfg.floorPool) {
            const fp = lcfg.floorPool;
            const poolGeo = new THREE.PlaneGeometry(fp.sizeX || fp.size || 1.35, fp.sizeZ || fp.size || 1.35);
            poolGeo.rotateX(-Math.PI / 2);
            const poolMat = new THREE.MeshBasicMaterial({
              map: makeFloorPoolTexture(fp.color || lcfg.color || '#fff1cf'),
              transparent: true,
              opacity: 0,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            });
            floorGlow = new THREE.Mesh(poolGeo, poolMat);
            floorGlow.position.set(fp.x || 0, (fp.y ?? (config.gridY ?? -0.92)) + 0.004, fp.z || 0);
            floorGlow.renderOrder = 2;
            scene.add(floorGlow);
          }

          // Collect one or more emissive meshes (e.g. LED puck emitter + bottom diffuser plate)
          const bulbMats = [];
          const meshSpecs = Array.isArray(lcfg.meshes)
            ? lcfg.meshes
            : (lcfg.mesh ? [{ name: lcfg.mesh, emissive: lcfg.emissive || '#ffcf70', intensity: lcfg.emissiveIntensity || 1.9 }] : []);

          for (const spec of meshSpecs) {
            const rec = meshRecords.find((r) => r.partKey === spec.name || r.mesh.name === spec.name);
            if (rec) {
              bulbMats.push({
                mat: rec.origMat,
                emissive: spec.emissive || lcfg.emissive || '#ffcf70',
                intensity: spec.intensity ?? lcfg.emissiveIntensity ?? 1.9,
              });
            }
          }

          lightRig.push({ cfg: lcfg, pointLight: pt, spotLight, spotTarget, haloSprite: halo, neonGroup, neonMaterials, floorGlow, bulbMats, basePos, explodeVec });
        });

        if (!HIDE_UI) {
          els.ctrlRelay.classList.remove('hidden');
        }
        applyLightState(lightState);
      }

      // Apply initial explode or section
      if (isSectionMode) {
        applySection(currentSlider);
      } else {
        applyExplode(currentSlider);
      }
      els.sliderExplode.value = String(Math.round(currentSlider * 100));
      els.explodeVal.textContent = `${Math.round(currentSlider * 100)}%`;

      // Reveal HUD & start render loop
      els.loader.classList.add('hidden');
      if (!HIDE_UI) {
        els.hudTop.classList.remove('hidden');
        els.hudBottom.classList.remove('hidden');
      } else {
        els.watermark.classList.add('hidden');
        document.querySelector('.cad-corners').classList.add('hidden');
      }
      bindControls();
      animate();
      window.__VIEWER_READY__ = true;
    },
    (xhr) => {
      if (xhr.total > 0) {
        const pct = Math.min(100, Math.round((xhr.loaded / xhr.total) * 100));
        els.loaderBar.style.width = `${pct}%`;
        els.loaderPct.textContent = `${pct}%`;
      }
    },
    (err) => {
      console.error(err);
      els.loaderPct.textContent = 'Errore nel caricamento del modello 3D.';
    }
  );
}

function applyExplode(t) {
  for (const p of partNodes) {
    p.node.position.copy(p.basePos).addScaledVector(p.explodeVec, t);
  }
  for (const l of lightRig) {
    const pos = l.basePos.clone().addScaledVector(l.explodeVec, t);
    l.pointLight.position.copy(pos);
    if (l.haloSprite) l.haloSprite.position.copy(pos);
    if (l.neonGroup) l.neonGroup.position.copy(pos);
  }
  if (studioGrid) {
    const baseY = typeof config.gridY === 'number' ? config.gridY : -0.92;
    studioGrid.position.y = baseY - t * 0.72;
    studioGrid.material.opacity = 0.42 * (1.0 - t * 0.65);
  }
}

function applySection(t) {
  if (!clipPlane || !config.section) return;
  const s = config.section;
  const startC = s.start ?? 1.2;
  const endC = s.end ?? -0.15;
  // When t === 0, push plane far outside so nothing is clipped
  if (t <= 0.001) {
    clipPlane.constant = startC + 1.5;
  } else {
    clipPlane.constant = startC + (endC - startC) * t;
  }
}

function applyLightState(state) {
  lightState = state;
  lightRig.forEach((l, idx) => {
    const isOn = isSingleLightMode ? Boolean(state) : Boolean((state >> idx) & 1);
    l.pointLight.intensity = isOn ? (l.cfg.intensity ?? 2.4) : 0.0;
    if (l.spotLight) {
      l.spotLight.intensity = isOn ? (l.cfg.spotIntensity ?? 5.5) : 0.0;
    }
    if (l.haloSprite) {
      l.haloSprite.material.opacity = isOn ? (l.cfg.haloOpacity ?? 0.72) : 0.0;
      l.haloSprite.visible = isOn;
    }
    if (l.neonGroup) {
      l.neonGroup.visible = isOn;
      for (const nm of l.neonMaterials) {
        nm.mat.opacity = isOn ? nm.maxOpacity : 0.0;
      }
    }
    if (l.floorGlow) {
      l.floorGlow.material.opacity = isOn ? (l.cfg.floorPool?.opacity ?? 0.92) : 0.0;
      l.floorGlow.visible = isOn;
    }
    for (const bm of l.bulbMats) {
      if (isOn) {
        bm.mat.emissive = new THREE.Color(bm.emissive);
        bm.mat.emissiveIntensity = bm.intensity;
      } else {
        bm.mat.emissive = new THREE.Color(0x000000);
        bm.mat.emissiveIntensity = 0.0;
      }
      bm.mat.needsUpdate = true;
    }
  });

  document.querySelectorAll('.relay-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.state, 10) === state);
  });
}

function setXray(enabled) {
  xrayActive = enabled;
  els.btnXray.classList.toggle('active', enabled);
  const keepOpaque = new Set((config.xrayKeepOpaque) || []);
  for (const r of meshRecords) {
    const isBulbGlass = lightRig.some((l) =>
      l.cfg.mesh === r.partKey ||
      (Array.isArray(l.cfg.meshes) && l.cfg.meshes.some((m) => m.name === r.partKey || m.name === r.mesh.name))
    );
    if (isBulbGlass || keepOpaque.has(r.partKey)) continue;
    r.mesh.material = enabled ? r.xrayMat : r.origMat;
    r.mesh.material.needsUpdate = true;
    r.mesh.renderOrder = enabled ? 10 : 0;
    r.edgeLines.visible = enabled;
  }
}

function bindControls() {
  const togglePct = isSectionMode ? Math.round((config.section.toggleVal ?? 0.54) * 100) : 100;
  const openLabel = isSectionMode ? 'INTERO' : 'CHIUDI';
  const closedLabel = isSectionMode ? 'SEZIONE' : 'ESPLODI';

  els.sliderExplode.addEventListener('input', () => {
    const val = parseInt(els.sliderExplode.value, 10);
    targetSlider = val / 100;
    els.explodeVal.textContent = `${val}%`;
    const active = isSectionMode ? val > 5 : val > 50;
    els.btnExplode.classList.toggle('active', active);
    els.btnExplode.textContent = active ? openLabel : closedLabel;
  });

  els.btnExplode.addEventListener('click', () => {
    const goOpen = isSectionMode ? targetSlider < 0.08 : targetSlider < 0.5;
    const pct = goOpen ? togglePct : 0;
    targetSlider = pct / 100;
    els.sliderExplode.value = String(pct);
    els.explodeVal.textContent = `${pct}%`;
    els.btnExplode.classList.toggle('active', goOpen);
    els.btnExplode.textContent = goOpen ? openLabel : closedLabel;
  });

  document.querySelectorAll('.relay-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyLightState(parseInt(btn.dataset.state, 10));
    });
  });

  els.btnXray.addEventListener('click', () => setXray(!xrayActive));

  els.btnSpin.addEventListener('click', () => {
    autoSpin = !autoSpin;
    controls.autoRotate = autoSpin;
    controls.autoRotateSpeed = 1.6;
    els.btnSpin.classList.toggle('active', autoSpin);
  });

  els.btnReset.addEventListener('click', () => {
    const camCfg = config.camera || {};
    const cp = camCfg.position || [-0.35, -0.35, 2.55];
    const ct = camCfg.target || [0, -0.05, 0];
    camera.position.set(cp[0], cp[1], cp[2]);
    controls.target.set(ct[0], ct[1], ct[2]);
    controls.update();
    targetSlider = 0;
    els.sliderExplode.value = '0';
    els.explodeVal.textContent = '0%';
    els.btnExplode.classList.remove('active');
    els.btnExplode.textContent = closedLabel;
    if (xrayActive) setXray(false);
    els.partBox.classList.add('hidden');
  });

  els.btnFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      els.root.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  els.partClose.addEventListener('click', () => {
    els.partBox.classList.add('hidden');
  });
}

function setupPointerPick() {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0, downY = 0;

  renderer.domElement.addEventListener('pointerdown', (e) => {
    downX = e.clientX; downY = e.clientY;
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    if (HIDE_UI || !modelRoot) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(meshRecords.map((r) => r.mesh), false);
    // Ignore hits clipped away by the active section plane
    const validHit = hits.find((h) => {
      const rec = meshRecords.find((r) => r.mesh === h.object);
      if (rec && rec.clippable && clipPlane && currentSlider > 0.001) {
        return clipPlane.distanceToPoint(h.point) >= -0.002;
      }
      return true;
    });
    if (validHit) {
      const rec = meshRecords.find((r) => r.mesh === validHit.object);
      if (rec && rec.partKey && config.parts?.[rec.partKey]) {
        const meta = config.parts[rec.partKey];
        if (meta.toggleLight && isSingleLightMode) {
          const nextState = lightState ? 0 : 1;
          applyLightState(nextState);
          els.partName.textContent = `${meta.label || rec.partKey} · ${nextState ? 'ACCESA' : 'SPENTA'}`;
          els.partDesc.textContent = meta.desc || '';
          els.partBox.classList.remove('hidden');
          return;
        }
        els.partName.textContent = meta.label || rec.partKey;
        els.partDesc.textContent = meta.desc || '';
        els.partBox.classList.remove('hidden');
      }
    }
  });
}

function onResize() {
  if (!renderer || !camera) return;
  const w = els.canvasWrap.clientWidth || window.innerWidth;
  const h = els.canvasWrap.clientHeight || window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function animate() {
  animId = requestAnimationFrame(animate);
  if (Math.abs(currentSlider - targetSlider) > 0.0005) {
    currentSlider += (targetSlider - currentSlider) * 0.14;
    if (isSectionMode) {
      applySection(currentSlider);
    } else {
      applyExplode(currentSlider);
    }
  }
  controls.update();
  renderer.render(scene, camera);
}

// Expose debug hook for automated studio captures
window.__COPERLEO_VIEWER__ = {
  setView(camPos, target, sliderVal = 0, lightVal = 1, xray = false) {
    if (!camera || !controls) return;
    camera.position.set(camPos[0], camPos[1], camPos[2]);
    controls.target.set(target[0], target[1], target[2]);
    controls.update();
    currentSlider = targetSlider = sliderVal;
    if (isSectionMode) {
      applySection(sliderVal);
    } else {
      applyExplode(sliderVal);
    }
    applyLightState(lightVal);
    setXray(xray);
    renderer.render(scene, camera);
  },
};

initCover();
