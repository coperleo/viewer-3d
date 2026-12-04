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
const INIT_TILT = params.has('tilt') ? parseFloat(params.get('tilt')) : null;
const INIT_HOIST = params.has('hoist') ? Math.max(0, Math.min(1, parseFloat(params.get('hoist')))) : null;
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
  ctrlSim: document.getElementById('ctrl-sim'),
  btnSimPlay: document.getElementById('btn-sim-play'),
  btnSimSpeed: document.getElementById('btn-sim-speed'),
  simReadout: document.getElementById('sim-readout'),
  btnSimReset: document.getElementById('btn-sim-reset'),
  ctrlTilt: document.getElementById('ctrl-tilt'),
  btnTiltPlay: document.getElementById('btn-tilt-play'),
  sliderTilt: document.getElementById('slider-tilt'),
  tiltVal: document.getElementById('tilt-val'),
  ctrlHoist: document.getElementById('ctrl-hoist'),
  hoistLabel: document.getElementById('hoist-label'),
  hoistPresets: document.getElementById('hoist-presets'),
  ctrlFan: document.getElementById('ctrl-fan'),
  btnFanPower: document.getElementById('btn-fan-power'),
  sliderFan: document.getElementById('slider-fan'),
  fanVal: document.getElementById('fan-val'),
  hudLampsetBar: document.getElementById('hud-lampset-bar'),
  lampsetButtons: document.getElementById('lampset-buttons'),
  btnLampsetShell: document.getElementById('btn-lampset-shell'),
  btnLampsetCam: document.getElementById('btn-lampset-cam'),
  ctrlLedstrip: document.getElementById('ctrl-ledstrip'),
  btnLedPower: document.getElementById('btn-led-power'),
  ledstripEffects: document.getElementById('ledstrip-effects'),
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

// Optional String Art live weaving simulator state
let stringSim = null;
// Optional Basculating / Pivoting Head Rig state (v2.3)
let tiltRig = null;
// Optional Motorized Hoist / Height Preset Rig state (v2.4)
let hoistRig = null;
// Optional Turbo Fan + Virtual Potentiometer + 3D Airflow Simulator state (v2.5)
let fanSim = null;
// Optional Multi-Lamp Variant Switcher + Live 120-LED WS2815 Simulator state (v2.6)
let lampSetSim = null;
let lastFrameTime = performance.now();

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
            const matches = meshRecords.filter((r) => {
              const nameOk = !spec.name || r.partKey === spec.name || r.mesh.name === spec.name;
              const matOk = !spec.material || (r.origMat && r.origMat.name === spec.material);
              return nameOk && matOk;
            });
            for (const rec of matches) {
              bulbMats.push({
                mat: rec.origMat,
                emissive: spec.emissive || lcfg.emissive || '#ffcf70',
                intensity: spec.intensity ?? lcfg.emissiveIntensity ?? 1.9,
              });
            }
          }

          lightRig.push({ cfg: lcfg, pointLight: pt, spotLight, spotTarget, haloSprite: halo, neonGroup, neonMaterials, floorGlow, bulbMats, basePos, explodeVec });
        });

        if (!HIDE_UI && !(config.fanSim && config.fanSim.syncLight)) {
          els.ctrlRelay.classList.remove('hidden');
        }
        applyLightState(lightState);
      }

      // Setup optional String Art live weaving simulation
      if (config.stringArtSim) {
        initStringArtSim(config.stringArtSim);
      }

      // Setup optional Basculating / Pivoting Head Rig (v2.3)
      if (config.tiltRig) {
        initTiltRig(config.tiltRig);
      }

      // Setup optional Motorized Hoist Rig (v2.4)
      if (config.hoistRig) {
        initHoistRig(config.hoistRig);
      }

      // Setup optional Turbo Fan + Virtual Potentiometer + Airflow Rig (v2.5)
      if (config.fanSim) {
        initFanSim(config.fanSim);
      }

      // Setup optional Multi-Lamp 6-Variant Switcher + Live 120-LED WS2815 Strip (v2.6)
      if (config.lampSetSim) {
        initLampSetSim(config.lampSetSim);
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
      lastFrameTime = performance.now();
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
    if (l.spotLight) l.spotLight.position.copy(pos);
    if (l.haloSprite) l.haloSprite.position.copy(pos);
    if (l.neonGroup) l.neonGroup.position.copy(pos);
  }
  if (studioGrid) {
    const baseY = typeof config.gridY === 'number' ? config.gridY : -0.92;
    studioGrid.position.y = baseY - t * 0.72;
    studioGrid.material.opacity = 0.42 * (1.0 - t * 0.65);
  }
  if (stringSim) {
    // Keep woven Einstein strings riding cleanly with the exploded circular board!
    const boardPart = partNodes.find((p) => p.key === 'quadro_einstein');
    if (boardPart) {
      stringSim.wovenGroup.position.copy(stringSim.basePivot).addScaledVector(boardPart.explodeVec, t);
    }
    const showLive = t < 0.04;
    stringSim.liveThread.visible = showLive;
    stringSim.pinMarker.visible = showLive;
  }
  if (hoistRig) {
    const showDyn = t < 0.03;
    hoistRig.dynamicGroup.visible = showDyn;
    if (t > 0.03 && hoistRig.drop > 0.001) {
      // Gently return hoist to compact ALTA pose during full explode so camera frames all parts cleanly
      hoistRig.animating = false;
      hoistRig.drop = 0;
      hoistRig.targetDrop = 0;
      applyHoistDrop(0, false);
    }
  }
  if (lampSetSim) {
    if (t > 0.03 && (lampSetSim.shellOpen || lampSetSim.shellProgress > 0.005)) {
      lampSetSim.shellOpen = false;
      lampSetSim.shellTarget = 0;
      lampSetSim.shellProgress = 0;
      applyLampShellAnim(0);
      updateLampSetHUD();
    }
    const stripPart = partNodes.find((p) => p.key === lampSetSim.cfg.stripPartName);
    if (stripPart && lampSetSim.ledInstanced) {
      lampSetSim.ledInstanced.position.copy(stripPart.basePos).addScaledVector(stripPart.explodeVec, t);
    }
    if (lampSetSim.wallGlowGroup) {
      lampSetSim.wallGlowGroup.visible = lampSetSim.powered && t < 0.15;
    }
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
  if (tiltRig) {
    updateTiltFloorPool();
  }
  if (hoistRig) {
    updateHoistLightMood();
  }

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
    if (tiltRig) {
      tiltRig.angleDeg = tiltRig.defaultAngleDeg;
      tiltRig.targetAngleDeg = tiltRig.defaultAngleDeg;
      tiltRig.playing = tiltRig.autoPlay;
      tiltRig.phase = tiltRig.initialPhase;
      applyTiltAngle();
      updateTiltHUD();
    }
    if (hoistRig) {
      hoistRig.animating = false;
      hoistRig.activePresetIdx = hoistRig.defaultPresetIdx;
      hoistRig.drop = hoistRig.defaultDrop;
      hoistRig.targetDrop = hoistRig.defaultDrop;
      applyHoistDrop(hoistRig.drop, false);
      updateHoistHUD();
    }
    if (lampSetSim) {
      lampSetSim.shellOpen = false;
      lampSetSim.shellTarget = 0;
      lampSetSim.shellProgress = 0;
      lampSetSim.camMode = 'full';
      lampSetSim.camLerp = null;
      applyLampShellAnim(0);
      updateLampSetHUD();
    }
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
    const pickables = meshRecords.filter((r) => {
      let cur = r.mesh;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    }).map((r) => r.mesh);
    const hits = raycaster.intersectObjects(pickables, false);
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
        if (meta.toggleFan && fanSim) {
          setFanPowered(!fanSim.powered);
          els.partName.textContent = `${meta.label || rec.partKey} · ${fanSim.powered ? 'ACCESO' : 'SPENTO'}`;
          els.partDesc.textContent = meta.desc || '';
          els.partBox.classList.remove('hidden');
          return;
        }
        if (meta.cycleThrottle && fanSim) {
          if (!fanSim.powered) setFanPowered(true);
          const steps = [0.35, 0.70, 1.0];
          const nextT = steps.find((s) => s > fanSim.throttle + 0.06) ?? steps[0];
          setFanThrottle(nextT);
          els.partName.textContent = `${meta.label || rec.partKey} · ${Math.round(nextT * 100)}%`;
          els.partDesc.textContent = meta.desc || '';
          els.partBox.classList.remove('hidden');
          return;
        }
        if (meta.toggleShell && lampSetSim) {
          setLampShellOpen(!lampSetSim.shellOpen);
          els.partName.textContent = `${meta.label || rec.partKey}`;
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

// ── String Art Robot Live Weaving Simulator (v2.2) ──
async function initStringArtSim(scfg) {
  const assetVer = config.version || 1;
  let pins = [];
  try {
    const r = await fetch(`${BASE_PATH}/${scfg.pinsFile}?v=${assetVer}`);
    pins = await r.json();
  } catch (e) {
    console.warn('StringArt pins load failed:', e);
    return;
  }
  if (!Array.isArray(pins) || pins.length < 2) return;

  const pinCount = scfg.pinCount || 200;
  const maxLines = pins.length - 1;
  const nailR = scfg.nailRadius || 0.8037;
  const nailY = scfg.nailWrapLocalY || 0.084;
  const basePivot = new THREE.Vector3(...(scfg.boardPivot || [0, 0, 0]));

  // Find rotating board nodes, pinion node and servo lever+BIC node
  const boardNodes = (scfg.boardRotateNodes || [])
    .map((k) => partNodes.find((p) => p.key === k)?.node)
    .filter(Boolean);
  const pinionNode = partNodes.find((p) => p.key === scfg.pinionNode)?.node || null;
  const leverNode = partNodes.find((p) => p.key === scfg.leverNode)?.node || null;

  // Precompute local 3D positions of all 200 nails around boardPivot
  const pinLocalPos = [];
  for (let i = 0; i < pinCount; i++) {
    const ang = (i / pinCount) * Math.PI * 2;
    pinLocalPos.push(new THREE.Vector3(nailR * Math.cos(ang), nailY, nailR * Math.sin(ang)));
  }

  // Pre-fill all 1500 Einstein chord vertices into one static BufferGeometry (zero GC!)
  const chordPositions = new Float32Array(maxLines * 2 * 3);
  for (let k = 0; k < maxLines; k++) {
    const p0 = pinLocalPos[pins[k] % pinCount];
    const p1 = pinLocalPos[pins[k + 1] % pinCount];
    const base = k * 6;
    // Slight deterministic micro-jitter in Y so overlapping chords layer realistically without z-fighting
    const dy = ((k % 17) / 17 - 0.5) * 0.008;
    chordPositions[base + 0] = p0.x; chordPositions[base + 1] = p0.y + dy; chordPositions[base + 2] = p0.z;
    chordPositions[base + 3] = p1.x; chordPositions[base + 4] = p1.y + dy; chordPositions[base + 5] = p1.z;
  }

  const wovenGeo = new THREE.BufferGeometry();
  wovenGeo.setAttribute('position', new THREE.BufferAttribute(chordPositions, 3));
  const initCount = Math.min(maxLines, Math.max(0, scfg.initialLines ?? 100));
  wovenGeo.setDrawRange(0, initCount * 2);

  const wovenMat = new THREE.LineBasicMaterial({
    color: 0x101116,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const wovenLines = new THREE.LineSegments(wovenGeo, wovenMat);
  wovenLines.renderOrder = 2;

  const wovenGroup = new THREE.Group();
  wovenGroup.position.copy(basePivot);
  wovenGroup.add(wovenLines);

  // Subtle glowing white ring/dot marking the current active nail being wrapped
  const markerGeo = new THREE.SphereGeometry(0.016, 12, 12);
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pinMarker = new THREE.Mesh(markerGeo, markerMat);
  pinMarker.position.copy(pinLocalPos[pins[initCount] % pinCount]);
  wovenGroup.add(pinMarker);

  scene.add(wovenGroup);

  // Live taut thread: Pulley -> BIC Top -> BIC Tip -> Current Last Pin on rotating board
  const livePos = new Float32Array(4 * 3);
  const liveGeo = new THREE.BufferGeometry();
  liveGeo.setAttribute('position', new THREE.BufferAttribute(livePos, 3));
  const liveMat = new THREE.LineBasicMaterial({
    color: 0xd0d8e6,
    transparent: true,
    opacity: 0.88,
  });
  const liveThread = new THREE.Line(liveGeo, liveMat);
  liveThread.frustumCulled = false;
  liveThread.renderOrder = 6;
  scene.add(liveThread);

  const stepRad = (Math.PI * 2) / pinCount;
  const headAngle = scfg.headAngleRad ?? Math.PI;
  const pinToTheta = (p) => ((p % pinCount) / pinCount) * Math.PI * 2 - headAngle;

  const startTheta = pinToTheta(pins[initCount]);
  const sIn = scfg.servoAngleIn ?? 0.46;
  const sOut = scfg.servoAngleOut ?? -0.04;

  stringSim = {
    cfg: scfg,
    pins,
    pinCount,
    maxLines,
    basePivot,
    boardNodes,
    pinionNode,
    leverNode,
    pinLocalPos,
    wovenGroup,
    wovenGeo,
    pinMarker,
    liveThread,
    liveGeo,
    pulleyWorld: new THREE.Vector3(...(scfg.pulleyWorld || [0, 0.3, 0])),
    bicTipLocal: new THREE.Vector3(...(scfg.bicTipLocal || [0, -0.16, 0])),
    bicTopLocal: new THREE.Vector3(...(scfg.bicTopLocal || [0, 0.06, 0])),
    playing: scfg.autoStart !== false,
    speeds: [1, 5, 25],
    speedIdx: 1, // default 5x: super crisp & lively!
    lineIdx: initCount,
    theta: startTheta,
    targetTheta: startTheta,
    servoAngle: sIn,
    servoIn: sIn,
    servoOut: sOut,
    stepRad,
    pinToTheta,
    phase: 'ROTATE_TO_PRE', // ROTATE_TO_PRE -> SERVO_OUT -> WRAP_STEP -> SERVO_IN
    phaseTimer: 0,
    fastAccum: 0,
  };

  // Prepare first move
  prepareNextSimTarget();
  applySimTransforms();
  updateSimHUD();

  if (!HIDE_UI && els.ctrlSim) {
    els.ctrlSim.classList.remove('hidden');
  }
  if (els.btnSimPlay) {
    els.btnSimPlay.addEventListener('click', () => {
      if (!stringSim) return;
      if (stringSim.lineIdx >= stringSim.maxLines) {
        resetStringSim(0);
        stringSim.playing = true;
      } else {
        stringSim.playing = !stringSim.playing;
      }
      updateSimHUD();
    });
  }
  if (els.btnSimSpeed) {
    els.btnSimSpeed.addEventListener('click', () => {
      if (!stringSim) return;
      stringSim.speedIdx = (stringSim.speedIdx + 1) % stringSim.speeds.length;
      updateSimHUD();
    });
  }
  if (els.btnSimReset) {
    els.btnSimReset.addEventListener('click', () => {
      if (!stringSim) return;
      resetStringSim(0);
      stringSim.playing = true;
      updateSimHUD();
    });
  }
}

function shortestAngleDelta(fromRad, toRad) {
  let d = (toRad - fromRad) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function prepareNextSimTarget() {
  if (!stringSim) return;
  if (stringSim.lineIdx >= stringSim.maxLines) {
    stringSim.playing = false;
    stringSim.servoAngle = stringSim.servoIn;
    updateSimHUD();
    return;
  }
  const nextPin = stringSim.pins[stringSim.lineIdx + 1] % stringSim.pinCount;
  const preTheta = stringSim.pinToTheta(nextPin) - stringSim.stepRad * 0.5;
  const delta = shortestAngleDelta(stringSim.theta, preTheta);
  stringSim.targetTheta = stringSim.theta + delta;
  stringSim.phase = 'ROTATE_TO_PRE';
  stringSim.phaseTimer = 0;
}

function resetStringSim(startLines = 0) {
  if (!stringSim) return;
  stringSim.lineIdx = Math.min(stringSim.maxLines, Math.max(0, startLines));
  stringSim.wovenGeo.setDrawRange(0, stringSim.lineIdx * 2);
  stringSim.theta = stringSim.pinToTheta(stringSim.pins[stringSim.lineIdx]);
  stringSim.servoAngle = stringSim.servoIn;
  stringSim.fastAccum = 0;
  prepareNextSimTarget();
  applySimTransforms();
  updateSimHUD();
}

function updateSimHUD() {
  if (!stringSim) return;
  if (els.btnSimPlay) {
    const done = stringSim.lineIdx >= stringSim.maxLines;
    els.btnSimPlay.textContent = stringSim.playing ? '⏸ PAUSA' : (done ? '▶ RIPETI' : '▶ SIMULA');
    els.btnSimPlay.classList.toggle('active', stringSim.playing);
  }
  if (els.btnSimSpeed) {
    els.btnSimSpeed.textContent = `${stringSim.speeds[stringSim.speedIdx]}×`;
  }
  if (els.simReadout) {
    els.simReadout.textContent = `${String(stringSim.lineIdx).padStart(4, '0')}/${stringSim.maxLines}`;
  }
}

function applySimTransforms() {
  if (!stringSim) return;
  const th = stringSim.theta;
  for (const n of stringSim.boardNodes) {
    n.rotation.y = th;
  }
  stringSim.wovenGroup.rotation.y = th;
  if (stringSim.pinionNode) {
    stringSim.pinionNode.rotation.y = -th * (stringSim.cfg.gearRatio || 3.0);
  }
  if (stringSim.leverNode) {
    stringSim.leverNode.rotation.z = stringSim.servoAngle;
    stringSim.leverNode.updateWorldMatrix(true, false);
  }
  stringSim.wovenGroup.updateWorldMatrix(true, false);

  const curPin = stringSim.pins[Math.min(stringSim.lineIdx, stringSim.maxLines)] % stringSim.pinCount;
  const lastLocal = stringSim.pinLocalPos[curPin];
  stringSim.pinMarker.position.copy(lastLocal);

  // Update live thread polyline: Pulley -> BIC Top -> BIC Tip -> Current Pin on rotating board
  if (stringSim.leverNode) {
    const p0 = stringSim.pulleyWorld;
    const p1 = stringSim.bicTopLocal.clone().applyMatrix4(stringSim.leverNode.matrixWorld);
    const p2 = stringSim.bicTipLocal.clone().applyMatrix4(stringSim.leverNode.matrixWorld);
    const p3 = lastLocal.clone().applyMatrix4(stringSim.wovenGroup.matrixWorld);
    const arr = stringSim.liveGeo.attributes.position.array;
    arr[0] = p0.x; arr[1] = p0.y; arr[2] = p0.z;
    arr[3] = p1.x; arr[4] = p1.y; arr[5] = p1.z;
    arr[6] = p2.x; arr[7] = p2.y; arr[8] = p2.z;
    arr[9] = p3.x; arr[10] = p3.y; arr[11] = p3.z;
    stringSim.liveGeo.attributes.position.needsUpdate = true;
  }
}

function stepStringArtSim(dt) {
  if (!stringSim || !stringSim.playing || currentSlider > 0.03) return;
  if (stringSim.lineIdx >= stringSim.maxLines) {
    stringSim.playing = false;
    updateSimHUD();
    return;
  }

  const spd = stringSim.speeds[stringSim.speedIdx];

  // At 25x turbo timelapse: spin wheel smoothly while weaving ~38 chords/sec + oscillating BIC!
  if (spd >= 20) {
    stringSim.fastAccum += dt * 38.0;
    const add = Math.floor(stringSim.fastAccum);
    if (add > 0) {
      stringSim.fastAccum -= add;
      stringSim.lineIdx = Math.min(stringSim.maxLines, stringSim.lineIdx + add);
      stringSim.wovenGeo.setDrawRange(0, stringSim.lineIdx * 2);
      const pNow = stringSim.pins[stringSim.lineIdx] % stringSim.pinCount;
      const target = stringSim.pinToTheta(pNow);
      const d = shortestAngleDelta(stringSim.theta, target);
      stringSim.theta += d * 0.42;
      // Fast servo flutter mimicking rapid BIC wrap
      const osc = 0.5 + 0.5 * Math.sin(performance.now() * 0.038);
      stringSim.servoAngle = stringSim.servoOut + (stringSim.servoIn - stringSim.servoOut) * osc;
      updateSimHUD();
      if (stringSim.lineIdx >= stringSim.maxLines) {
        stringSim.playing = false;
        stringSim.servoAngle = stringSim.servoIn;
        updateSimHUD();
      }
    } else {
      const pNow = stringSim.pins[stringSim.lineIdx] % stringSim.pinCount;
      const d = shortestAngleDelta(stringSim.theta, stringSim.pinToTheta(pNow));
      stringSim.theta += d * Math.min(1, dt * 14);
    }
    applySimTransforms();
    return;
  }

  // Exact 4-phase physical GRBL-Servo cycle at 1x and 5x!
  const rotSpeed = 3.2 * spd;     // rad/sec
  const servoDur = 0.14 / spd;    // seconds for servo swing
  const wrapDur = 0.12 / spd;     // seconds for 1-pin wrap step

  if (stringSim.phase === 'ROTATE_TO_PRE') {
    const diff = stringSim.targetTheta - stringSim.theta;
    const step = rotSpeed * dt;
    if (Math.abs(diff) <= step) {
      stringSim.theta = stringSim.targetTheta;
      stringSim.phase = 'SERVO_OUT';
      stringSim.phaseTimer = 0;
    } else {
      stringSim.theta += Math.sign(diff) * step;
    }
  } else if (stringSim.phase === 'SERVO_OUT') {
    stringSim.phaseTimer += dt;
    const u = Math.min(1, stringSim.phaseTimer / servoDur);
    stringSim.servoAngle = stringSim.servoIn + (stringSim.servoOut - stringSim.servoIn) * u;
    if (u >= 1) {
      stringSim.phase = 'WRAP_STEP';
      stringSim.phaseTimer = 0;
      stringSim.wrapStartTheta = stringSim.theta;
    }
  } else if (stringSim.phase === 'WRAP_STEP') {
    stringSim.phaseTimer += dt;
    const u = Math.min(1, stringSim.phaseTimer / wrapDur);
    stringSim.theta = stringSim.wrapStartTheta + stringSim.stepRad * u;
    if (u >= 1) {
      // Commit this wrapped Einstein chord!
      stringSim.lineIdx = Math.min(stringSim.maxLines, stringSim.lineIdx + 1);
      stringSim.wovenGeo.setDrawRange(0, stringSim.lineIdx * 2);
      updateSimHUD();
      stringSim.phase = 'SERVO_IN';
      stringSim.phaseTimer = 0;
    }
  } else if (stringSim.phase === 'SERVO_IN') {
    stringSim.phaseTimer += dt;
    const u = Math.min(1, stringSim.phaseTimer / servoDur);
    stringSim.servoAngle = stringSim.servoOut + (stringSim.servoIn - stringSim.servoOut) * u;
    if (u >= 1) {
      prepareNextSimTarget();
    }
  }

  applySimTransforms();
}

// ── Basculating / Pivoting Head Rig (v2.3) ──
function initTiltRig(tcfg) {
  const pivot = new THREE.Vector3(...(tcfg.pivot || [0, 0, 0]));
  const axis = tcfg.axis || 'x';
  const group = new THREE.Group();
  group.name = 'tilt_pivot_group';
  group.position.copy(pivot);
  scene.add(group);

  const nodeNames = new Set(tcfg.nodes || []);
  for (const p of partNodes) {
    if (nodeNames.has(p.key)) {
      group.add(p.node);
      p.basePos.sub(pivot);
      p.node.position.copy(p.basePos);
    }
  }

  // Reparent attached lights & glow sprites into the pivoting group so the beam tilts in 3D!
  for (const l of lightRig) {
    if (l.cfg.attachTilt) {
      group.add(l.pointLight);
      l.basePos.sub(pivot);
      l.pointLight.position.copy(l.basePos);
      if (l.spotLight) {
        group.add(l.spotLight);
        l.spotLight.position.copy(l.basePos);
      }
      if (l.spotTarget) {
        group.add(l.spotTarget);
        l.spotTarget.position.sub(pivot);
      }
      if (l.haloSprite) {
        group.add(l.haloSprite);
        l.haloSprite.position.copy(l.basePos);
      }
      if (l.neonGroup) {
        group.add(l.neonGroup);
        l.neonGroup.position.copy(l.basePos);
      }
    }
  }

  const defaultDeg = typeof tcfg.defaultAngleDeg === 'number' ? tcfg.defaultAngleDeg : 32;
  const minDeg = typeof tcfg.minDeg === 'number' ? tcfg.minDeg : -180;
  const maxDeg = typeof tcfg.maxDeg === 'number' ? tcfg.maxDeg : 180;
  const sweepMin = typeof tcfg.sweepMinDeg === 'number' ? tcfg.sweepMinDeg : -60;
  const sweepMax = typeof tcfg.sweepMaxDeg === 'number' ? tcfg.sweepMaxDeg : 145;
  const period = tcfg.sweepPeriodSec || 11.0;
  const autoPlay = (INIT_TILT === null) && (tcfg.autoPlay !== false);

  // Compute starting sinusoidal phase matching defaultDeg inside [sweepMin, sweepMax]
  const mid = 0.5 * (sweepMin + sweepMax);
  const amp = Math.max(1e-3, 0.5 * (sweepMax - sweepMin));
  const norm = Math.max(-1, Math.min(1, (defaultDeg - mid) / amp));
  const initPhase = Math.asin(norm);

  const startDeg = (INIT_TILT !== null && !Number.isNaN(INIT_TILT))
    ? Math.max(minDeg, Math.min(maxDeg, INIT_TILT))
    : defaultDeg;

  tiltRig = {
    cfg: tcfg,
    group,
    pivot,
    axis,
    minDeg,
    maxDeg,
    defaultAngleDeg: defaultDeg,
    sweepMin,
    sweepMax,
    period,
    autoPlay,
    playing: autoPlay,
    phase: initPhase,
    initialPhase: initPhase,
    angleDeg: startDeg,
    targetAngleDeg: startDeg,
    emitNormal: new THREE.Vector3(...(tcfg.emitNormal || [0, -1, 0])).normalize(),
  };

  if (els.sliderTilt) {
    els.sliderTilt.min = String(minDeg);
    els.sliderTilt.max = String(maxDeg);
    els.sliderTilt.value = String(Math.round(startDeg));
  }
  applyTiltAngle();
  updateTiltHUD();

  if (!HIDE_UI && els.ctrlTilt) {
    els.ctrlTilt.classList.remove('hidden');
  }
  if (els.btnTiltPlay) {
    els.btnTiltPlay.addEventListener('click', () => {
      if (!tiltRig) return;
      tiltRig.playing = !tiltRig.playing;
      if (tiltRig.playing) {
        const m = 0.5 * (tiltRig.sweepMin + tiltRig.sweepMax);
        const a = Math.max(1e-3, 0.5 * (tiltRig.sweepMax - tiltRig.sweepMin));
        const cl = Math.max(-1, Math.min(1, (tiltRig.angleDeg - m) / a));
        tiltRig.phase = Math.asin(cl);
      }
      updateTiltHUD();
    });
  }
  if (els.sliderTilt) {
    els.sliderTilt.addEventListener('input', () => {
      if (!tiltRig) return;
      tiltRig.playing = false;
      tiltRig.targetAngleDeg = parseFloat(els.sliderTilt.value);
      tiltRig.angleDeg = tiltRig.targetAngleDeg;
      applyTiltAngle();
      updateTiltHUD();
    });
  }
}

function updateTiltFloorPool() {
  if (!tiltRig) return;
  const dir = tiltRig.emitNormal.clone().applyQuaternion(tiltRig.group.quaternion);
  const gridY = typeof config.gridY === 'number' ? config.gridY : -0.58;

  lightRig.forEach((l, idx) => {
    if (!l.floorGlow || !l.cfg.attachTilt) return;
    const isOn = isSingleLightMode ? Boolean(lightState) : Boolean((lightState >> idx) & 1);
    if (!isOn) {
      l.floorGlow.material.opacity = 0;
      l.floorGlow.visible = false;
      return;
    }
    const baseOp = l.cfg.floorPool?.opacity ?? 0.82;
    const downFactor = Math.max(0, -dir.y);
    if (downFactor > 0.08) {
      // Intersect tilted lamp emission ray with the desk plane
      const origin = tiltRig.pivot;
      const tHit = (gridY + 0.004 - origin.y) / dir.y;
      const hitZ = Math.max(-1.45, Math.min(1.45, origin.z + dir.z * tHit));
      const hitX = Math.max(-1.45, Math.min(1.45, origin.x + dir.x * tHit));
      l.floorGlow.position.set(hitX, gridY + 0.004, hitZ);
      const stretch = Math.min(1.85, 1.0 / Math.max(0.55, downFactor));
      l.floorGlow.scale.set(1.0, 1.0, stretch);
      l.floorGlow.material.opacity = baseOp * Math.pow(downFactor, 0.55);
      l.floorGlow.visible = true;
    } else {
      // Aimed upward toward wall/ceiling: leave only a very soft ambient desk glow
      l.floorGlow.position.set(0, gridY + 0.004, 0);
      l.floorGlow.scale.set(1.15, 1.0, 1.15);
      l.floorGlow.material.opacity = baseOp * 0.14;
      l.floorGlow.visible = true;
    }
  });
}

function applyTiltAngle() {
  if (!tiltRig) return;
  const rad = THREE.MathUtils.degToRad(tiltRig.angleDeg);
  tiltRig.group.rotation[tiltRig.axis] = rad;
  tiltRig.group.updateMatrixWorld(true);
  updateTiltFloorPool();
}

function updateTiltHUD() {
  if (!tiltRig) return;
  if (els.btnTiltPlay) {
    els.btnTiltPlay.textContent = tiltRig.playing ? '⏸ BASCULA' : '▶ BASCULA';
    els.btnTiltPlay.classList.toggle('active', tiltRig.playing);
  }
  const rounded = Math.round(tiltRig.angleDeg);
  if (els.sliderTilt && document.activeElement !== els.sliderTilt) {
    els.sliderTilt.value = String(rounded);
  }
  if (els.tiltVal) {
    els.tiltVal.textContent = `${rounded > 0 ? '+' : ''}${rounded}°`;
  }
}

function stepTiltRig(dt) {
  if (!tiltRig) return;
  if (tiltRig.playing && currentSlider < 0.04) {
    tiltRig.phase += (dt * Math.PI * 2) / tiltRig.period;
    const mid = 0.5 * (tiltRig.sweepMin + tiltRig.sweepMax);
    const amp = 0.5 * (tiltRig.sweepMax - tiltRig.sweepMin);
    tiltRig.angleDeg = mid + amp * Math.sin(tiltRig.phase);
    applyTiltAngle();
    updateTiltHUD();
  } else if (Math.abs(tiltRig.targetAngleDeg - tiltRig.angleDeg) > 0.05) {
    tiltRig.angleDeg += (tiltRig.targetAngleDeg - tiltRig.angleDeg) * 0.16;
    applyTiltAngle();
    updateTiltHUD();
  }
}

function animate() {
  animId = requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (Math.abs(currentSlider - targetSlider) > 0.0005) {
    currentSlider += (targetSlider - currentSlider) * 0.14;
    if (isSectionMode) {
      applySection(currentSlider);
    } else {
      applyExplode(currentSlider);
    }
  }
  stepStringArtSim(dt);
  stepTiltRig(dt);
  stepHoistRig(dt);
  stepFanSim(dt);
  stepLampSetSim(dt);
  controls.update();
  renderer.render(scene, camera);
}

// ── Motorized Hoist / Height Preset Rig (v2.4) ──
function buildDynamicWireTube(p0, p1, sideSign, loopScale, dropNorm) {
  // Parametric smooth S-loop Bezier curve that curls organically when ALTA (drop=0) and stretches out when BASSA (drop=1)
  const slack = Math.max(0.06, 1.0 - 0.84 * dropNorm) * loopScale;
  const dy = p0.y - p1.y;
  const c1 = new THREE.Vector3(
    p0.x + sideSign * (0.28 * slack + 0.04),
    p0.y - dy * (0.36 + 0.08 * slack),
    p0.z + 0.14 * slack
  );
  const c2 = new THREE.Vector3(
    p1.x + sideSign * (0.24 * slack + 0.02),
    p1.y + dy * (0.26 - 0.04 * slack),
    p1.z - 0.10 * slack
  );
  const curve = new THREE.CubicBezierCurve3(p0, c1, c2, p1);
  return new THREE.TubeGeometry(curve, 26, 0.0048, 7, false);
}

function initHoistRig(hcfg) {
  const group = new THREE.Group();
  group.name = 'hoist_moving_group';
  scene.add(group);

  const nodeNames = new Set(hcfg.movingNodes || []);
  for (const p of partNodes) {
    if (nodeNames.has(p.key)) {
      group.add(p.node);
    }
  }

  for (const l of lightRig) {
    if (l.cfg.attachHoist) {
      group.add(l.pointLight);
      if (l.spotLight) group.add(l.spotLight);
      if (l.haloSprite) group.add(l.haloSprite);
      if (l.neonGroup) group.add(l.neonGroup);
    }
  }

  const shaftNode = partNodes.find((p) => p.key === hcfg.shaftNode)?.node || null;
  const ulnRecs = meshRecords.filter((r) => r.partKey === hcfg.ulnLedNode);

  // Dynamic group holding the 2 taut vertical nylon winch lines + 2 looping red 12V wires
  const dynamicGroup = new THREE.Group();
  dynamicGroup.name = 'hoist_dynamic_cables';
  scene.add(dynamicGroup);

  const nylonMat = new THREE.MeshStandardMaterial({
    color: 0xe6eff8,
    roughness: 0.24,
    metalness: 0.08,
    transparent: true,
    opacity: 0.72,
  });
  const nylonGeo = new THREE.CylinderGeometry(0.0026, 0.0026, 1.0, 8);
  const nylonMeshes = (hcfg.nylonLines || []).map((ln) => {
    const m = new THREE.Mesh(nylonGeo, nylonMat);
    dynamicGroup.add(m);
    return {
      mesh: m,
      top: new THREE.Vector3(...ln.top),
      botBase: new THREE.Vector3(...ln.bot),
    };
  });

  const redMat = new THREE.MeshStandardMaterial({
    color: 0xd92626,
    roughness: 0.42,
    metalness: 0.03,
  });
  const redWireMeshes = (hcfg.redWires || []).map((rw) => {
    const p0 = new THREE.Vector3(...rw.top);
    const p1 = new THREE.Vector3(...rw.bot);
    const geo = buildDynamicWireTube(p0, p1, rw.side ?? -1.0, rw.loopScale ?? 1.0, 0);
    const m = new THREE.Mesh(geo, redMat);
    dynamicGroup.add(m);
    return {
      mesh: m,
      top: p0,
      botBase: p1,
      side: rw.side ?? -1.0,
      loopScale: rw.loopScale ?? 1.0,
    };
  });

  const presets = Array.isArray(hcfg.presets) && hcfg.presets.length > 0
    ? hcfg.presets
    : [
        { id: 'alta', label: 'ALTA · STANZA', shortLabel: 'ALTA', drop: 0.0 },
        { id: 'media', label: 'MEDIA', shortLabel: 'MEDIA', drop: 0.5 },
        { id: 'bassa', label: 'BASSA · SCRIVANIA', shortLabel: 'BASSA', drop: 1.0 },
      ];
  const defIdx = Math.max(0, Math.min(presets.length - 1, hcfg.defaultPreset ?? 0));
  const defDrop = presets[defIdx].drop ?? 0.0;
  const startDrop = (INIT_HOIST !== null && !Number.isNaN(INIT_HOIST)) ? INIT_HOIST : defDrop;

  // Pick closest preset index for HUD highlight
  let startIdx = defIdx;
  let bestDist = 999;
  presets.forEach((pr, idx) => {
    const d = Math.abs((pr.drop ?? 0) - startDrop);
    if (d < bestDist) { bestDist = d; startIdx = idx; }
  });

  hoistRig = {
    cfg: hcfg,
    group,
    dynamicGroup,
    shaftNode,
    shaftAxis: hcfg.shaftAxis || 'x',
    shaftTurns: hcfg.shaftTurns ?? 14.0,
    ulnRecs,
    nylonMeshes,
    redWireMeshes,
    travelY: hcfg.travelY ?? 0.72,
    durationSec: hcfg.durationSec ?? 1.85,
    presets,
    defaultPresetIdx: defIdx,
    defaultDrop: defDrop,
    activePresetIdx: startIdx,
    fromPresetIdx: startIdx,
    toPresetIdx: startIdx,
    moodBlend: 1.0,
    drop: startDrop,
    startDrop: startDrop,
    targetDrop: startDrop,
    animating: false,
    animElapsed: 0,
    animDur: hcfg.durationSec ?? 1.85,
    blinkPhase: 0,
  };

  if (els.hoistLabel && hcfg.label) {
    els.hoistLabel.textContent = hcfg.label;
  }
  if (els.hoistPresets) {
    els.hoistPresets.innerHTML = presets.map((pr, idx) =>
      `<button type="button" class="hoist-btn" data-preset="${idx}" title="${pr.desc || pr.label}">${pr.shortLabel || pr.label}</button>`
    ).join('');
    els.hoistPresets.querySelectorAll('.hoist-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.preset, 10);
        triggerHoistPreset(idx, true);
      });
    });
  }

  applyHoistDrop(startDrop, false);
  updateHoistHUD();

  if (!HIDE_UI && els.ctrlHoist) {
    els.ctrlHoist.classList.remove('hidden');
  }
}

function triggerHoistPreset(idx, showCard = false) {
  if (!hoistRig) return;
  const pr = hoistRig.presets[idx];
  if (!pr) return;
  // If exploded, collapse smoothly first so hoist kinematics show cleanly!
  if (targetSlider > 0.05) {
    targetSlider = 0;
    els.sliderExplode.value = '0';
    els.explodeVal.textContent = '0%';
    els.btnExplode.classList.remove('active');
    els.btnExplode.textContent = 'ESPLODI';
  }
  // Automatically switch light ON when user triggers an Alexa routine preset!
  if (isSingleLightMode && lightState === 0) {
    applyLightState(1);
  }
  hoistRig.fromPresetIdx = hoistRig.activePresetIdx;
  hoistRig.toPresetIdx = idx;
  hoistRig.activePresetIdx = idx;
  hoistRig.startDrop = hoistRig.drop;
  hoistRig.targetDrop = pr.drop ?? 0;
  const delta = Math.abs(hoistRig.targetDrop - hoistRig.startDrop);
  // Fast, snappy ~1.85s full travel (or quick 0.7s color crossfade if same height!)
  hoistRig.animDur = Math.max(0.65, hoistRig.durationSec * Math.max(0.58, delta));
  hoistRig.animElapsed = 0;
  hoistRig.moodBlend = 0.0;
  hoistRig.animating = (delta > 0.002) || (hoistRig.fromPresetIdx !== hoistRig.toPresetIdx);
  updateHoistHUD();
  if (showCard && pr.desc && els.partBox) {
    els.partName.textContent = pr.label || pr.shortLabel;
    els.partDesc.textContent = pr.desc;
    els.partBox.classList.remove('hidden');
  }
  if (!hoistRig.animating) {
    hoistRig.moodBlend = 1.0;
    applyHoistDrop(hoistRig.targetDrop, false);
  }
}

function updateHoistHUD() {
  if (!hoistRig || !els.hoistPresets) return;
  els.hoistPresets.querySelectorAll('.hoist-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.preset, 10) === hoistRig.activePresetIdx);
  });
}

function updateHoistLightMood() {
  if (!hoistRig) return;
  const pFrom = hoistRig.presets[hoistRig.fromPresetIdx] || hoistRig.presets[0];
  const pTo = hoistRig.presets[hoistRig.toPresetIdx] || hoistRig.presets[hoistRig.activePresetIdx] || hoistRig.presets[0];
  const b = Math.max(0, Math.min(1, hoistRig.moodBlend ?? 1.0));

  const colA = new THREE.Color(pFrom?.lightColor || '#ffd08a');
  const colB = new THREE.Color(pTo?.lightColor || '#dceeff');
  const emA = new THREE.Color(pFrom?.emissive || '#ffd696');
  const emB = new THREE.Color(pTo?.emissive || '#e4f2ff');

  const curCol = colA.clone().lerp(colB, b);
  const curEm = emA.clone().lerp(emB, b);
  const intScale = (pFrom?.intensityScale ?? 0.70) + ((pTo?.intensityScale ?? 1.25) - (pFrom?.intensityScale ?? 0.70)) * b;
  const poolScale = (pFrom?.poolScale ?? 1.40) + ((pTo?.poolScale ?? 0.75) - (pFrom?.poolScale ?? 1.40)) * b;
  const poolOp = (pFrom?.poolOpacity ?? 0.42) + ((pTo?.poolOpacity ?? 0.96) - (pFrom?.poolOpacity ?? 0.42)) * b;

  lightRig.forEach((l, idx) => {
    if (!l.cfg.attachHoist) return;
    const isOn = isSingleLightMode ? Boolean(lightState) : Boolean((lightState >> idx) & 1);
    l.pointLight.color.copy(curCol);
    l.pointLight.intensity = isOn ? (l.cfg.intensity ?? 2.5) * intScale : 0.0;
    if (l.spotLight) {
      l.spotLight.color.copy(curCol);
      l.spotLight.intensity = isOn ? (l.cfg.spotIntensity ?? 8.0) * intScale : 0.0;
    }
    if (l.neonGroup) {
      l.neonGroup.visible = isOn;
      for (const nm of l.neonMaterials) {
        nm.mat.color.copy(curCol);
        nm.mat.opacity = isOn ? nm.maxOpacity * Math.min(1.4, intScale) : 0.0;
      }
    }
    if (l.floorGlow) {
      l.floorGlow.visible = isOn;
      l.floorGlow.material.color.copy(curCol);
      l.floorGlow.material.opacity = isOn ? poolOp : 0.0;
      l.floorGlow.scale.set(poolScale, 1.0, poolScale);
    }
    for (const bm of l.bulbMats) {
      if (isOn) {
        bm.mat.emissive.copy(curEm);
        bm.mat.emissiveIntensity = bm.intensity * intScale;
      } else {
        bm.mat.emissive.setHex(0x000000);
        bm.mat.emissiveIntensity = 0.0;
      }
      bm.mat.needsUpdate = true;
    }
  });
}

function applyHoistDrop(dropNorm, motorActive = false) {
  if (!hoistRig) return;
  const d = Math.max(0, Math.min(1, dropNorm));
  const dy = d * hoistRig.travelY;

  // Move suspended assembly (mid hub + pyramid cables + braid + lower chandelier + lights)
  hoistRig.group.position.y = -dy;

  // Spin ceiling winch drum proportionally to cable travel!
  if (hoistRig.shaftNode) {
    hoistRig.shaftNode.rotation[hoistRig.shaftAxis] = d * hoistRig.shaftTurns * Math.PI * 2;
  }

  // Update 2 taut vertical nylon winch threads
  for (const ln of hoistRig.nylonMeshes) {
    const bot = ln.botBase.clone();
    bot.y -= dy;
    const len = Math.max(0.01, ln.top.y - bot.y);
    ln.mesh.position.set(
      0.5 * (ln.top.x + bot.x),
      0.5 * (ln.top.y + bot.y),
      0.5 * (ln.top.z + bot.z)
    );
    ln.mesh.scale.set(1.0, len, 1.0);
  }

  // Update 2 dynamic looping red 12V power wires
  for (const rw of hoistRig.redWireMeshes) {
    const bot = rw.botBase.clone();
    bot.y -= dy;
    const newGeo = buildDynamicWireTube(rw.top, bot, rw.side, rw.loopScale, d);
    rw.mesh.geometry.dispose();
    rw.mesh.geometry = newGeo;
  }

  // Blink ULN2003 red phase LEDs ONLY while stepper motor is actively moving (myStepper.disableOutputs() at rest!)
  for (const rec of hoistRig.ulnRecs) {
    if (motorActive) {
      const pulse = 0.55 + 0.45 * Math.sin(hoistRig.blinkPhase * 28.0);
      rec.origMat.emissive.setRGB(1.0 * pulse, 0.08 * pulse, 0.04 * pulse);
      rec.origMat.emissiveIntensity = 2.8;
    } else {
      rec.origMat.emissive.setHex(0x000000);
      rec.origMat.emissiveIntensity = 0.0;
    }
    rec.origMat.needsUpdate = true;
  }

  updateHoistLightMood();
}

function stepHoistRig(dt) {
  if (!hoistRig || !hoistRig.animating) return;
  hoistRig.animElapsed += dt;
  hoistRig.blinkPhase += dt;
  const u = Math.min(1.0, hoistRig.animElapsed / hoistRig.animDur);
  // Smooth easeInOutCubic
  const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  hoistRig.drop = hoistRig.startDrop + (hoistRig.targetDrop - hoistRig.startDrop) * ease;
  hoistRig.moodBlend = ease;
  const movingPhysically = Math.abs(hoistRig.targetDrop - hoistRig.startDrop) > 0.002;
  if (u >= 1.0) {
    hoistRig.drop = hoistRig.targetDrop;
    hoistRig.moodBlend = 1.0;
    hoistRig.fromPresetIdx = hoistRig.toPresetIdx;
    hoistRig.animating = false;
    applyHoistDrop(hoistRig.drop, false);
  } else {
    applyHoistDrop(hoistRig.drop, movingPhysically);
  }
}

// ── Turbo Fan + Virtual Potentiometer + Aircraft Switch + 3D Airflow Simulator (v2.5) ──
function makeAirWispTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
  g.addColorStop(0.32, 'rgba(215, 238, 255, 0.52)');
  g.addColorStop(0.72, 'rgba(170, 215, 255, 0.12)');
  g.addColorStop(1.0, 'rgba(150, 200, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function evalAirflowPos(af, u, laneAng, radialFrac, outVec) {
  // 3-stage physical streamline:
  // Stage 0 [0.00..0.38]: Solder fume suction cone -> intakeMouth -> intakeCollar -> rotorCenter
  // Stage 1 [0.38..0.66]: Centrifugal spiral vortex around rotorCenter inside volute -> outletCollar
  // Stage 2 [0.66..1.00]: High-speed tangential exhaust jet up through outletTip -> window plume
  if (u < 0.38) {
    const s = u / 0.38; // 0..1
    const easeIn = s * s;
    const coneStart = af.suctionOrigin;
    const mouth = af.intakeMouth;
    const collar = af.intakeCollar;
    const rotor = af.rotorCenter;
    // Piecewise smooth Catmull-like blend from suction cone -> mouth -> rotor
    let bx, by, bz;
    if (s < 0.45) {
      const k = s / 0.45;
      bx = coneStart.x + (mouth.x - coneStart.x) * k;
      by = coneStart.y + (mouth.y - coneStart.y) * k;
      bz = coneStart.z + (mouth.z - coneStart.z) * k;
    } else if (s < 0.78) {
      const k = (s - 0.45) / 0.33;
      bx = mouth.x + (collar.x - mouth.x) * k;
      by = mouth.y + (collar.y - mouth.y) * k;
      bz = mouth.z + (collar.z - mouth.z) * k;
    } else {
      const k = (s - 0.78) / 0.22;
      bx = collar.x + (rotor.x - collar.x) * k;
      by = collar.y + (rotor.y - collar.y) * k;
      bz = collar.z + (rotor.z - collar.z) * k;
    }
    // Wide smoky plume outside narrowing rapidly into the intake collar, starting gentle pre-swirl!
    const spread = (0.34 * Math.pow(1.0 - s, 1.55) + 0.14 * (1.0 - s) + 0.08) * radialFrac;
    const swirl = laneAng - easeIn * 2.2;
    outVec.set(
      bx + Math.cos(swirl) * spread,
      by + Math.sin(swirl) * spread,
      bz + (1.0 - s) * 0.03 * Math.sin(laneAng * 2.0)
    );
  } else if (u < 0.66) {
    const s = (u - 0.38) / 0.28; // 0..1 inside centrifugal impeller & volute!
    const rotor = af.rotorCenter;
    const outC = af.outletCollar;
    // Clockwise spiral (decreasing angle in XY) sweeping out from radius 0.09 -> voluteRadius toward top-left exit (ang ~ 155°)
    const r = (0.075 + s * (af.voluteRadius * 1.08 - 0.075)) * (0.72 + 0.28 * radialFrac);
    const startAng = laneAng - 2.2;
    const targetAng = Math.PI * 0.66; // top-left tangent exit
    const spiralAng = startAng - s * 4.4;
    const blend = Math.pow(s, 2.2);
    const sx = rotor.x + Math.cos(spiralAng) * r;
    const sy = rotor.y + Math.sin(spiralAng) * r;
    const sz = rotor.z + 0.06 + s * (outC.z - rotor.z - 0.06);
    // Smoothly converge into outletCollar at s -> 1
    outVec.set(
      sx * (1.0 - blend) + (outC.x + Math.cos(laneAng) * 0.12 * radialFrac) * blend,
      sy * (1.0 - blend) + (outC.y + Math.sin(laneAng) * 0.04 * radialFrac) * blend,
      sz * (1.0 - blend) + (outC.z + Math.sin(laneAng) * 0.12 * radialFrac) * blend
    );
  } else {
    const s = (u - 0.66) / 0.34; // 0..1 exhaust duct + rising exhaust plume!
    const outC = af.outletCollar;
    const outT = af.outletTip;
    const plumeEnd = af.exhaustPlumeEnd;
    let bx, by, bz;
    if (s < 0.48) {
      const k = s / 0.48;
      bx = outC.x + (outT.x - outC.x) * k;
      by = outC.y + (outT.y - outC.y) * k;
      bz = outC.z + (outT.z - outC.z) * k;
    } else {
      const k = (s - 0.48) / 0.52;
      bx = outT.x + (plumeEnd.x - outT.x) * k;
      by = outT.y + (plumeEnd.y - outT.y) * k;
      bz = outT.z + (plumeEnd.z - outT.z) * k;
    }
    const spread = (0.12 + 0.20 * Math.pow(Math.max(0, s - 0.42), 1.25)) * radialFrac;
    const twist = laneAng - s * 3.0;
    outVec.set(
      bx + Math.cos(twist) * spread,
      by + 0.02 * Math.sin(twist),
      bz + Math.sin(twist) * spread
    );
  }
}

function initFanSim(fcfg) {
  const rotorRec = partNodes.find((p) => p.key === fcfg.rotorNode) || null;
  const coverRec = partNodes.find((p) => p.key === fcfg.coverNode) || null;
  const leverRec = partNodes.find((p) => p.key === fcfg.leverNode) || null;
  const knobRec = partNodes.find((p) => p.key === fcfg.knobNode) || null;

  const powered = fcfg.defaultPowered !== false;
  const throttle = typeof fcfg.defaultThrottle === 'number' ? fcfg.defaultThrottle : 0.72;

  // Build 3D volumetric airflow particles + streamline velocity streaks (zero per-frame GC!)
  let airflow = null;
  if (fcfg.airflow) {
    const ac = fcfg.airflow;
    const count = ac.particleCount || 140;
    const intakeMouth = new THREE.Vector3(...ac.intakeMouth);
    const intakeCollar = new THREE.Vector3(...ac.intakeCollar);
    const rotorCenter = new THREE.Vector3(...ac.rotorCenter);
    const outletCollar = new THREE.Vector3(...ac.outletCollar);
    const outletTip = new THREE.Vector3(...ac.outletTip);

    // Suction origin ~0.48 units forward-left of intakeMouth (where soldering iron emits smoke!)
    const inDir = intakeMouth.clone().sub(intakeCollar).normalize();
    const suctionOrigin = intakeMouth.clone().addScaledVector(inDir, 0.48).add(new THREE.Vector3(-0.08, -0.10, 0.14));
    // Exhaust plume extends ~0.42 units past outletTip
    const exDir = outletTip.clone().sub(outletCollar).normalize();
    const exhaustPlumeEnd = outletTip.clone().addScaledVector(exDir, 0.44).add(new THREE.Vector3(-0.06, 0.12, -0.08));

    const phases = new Float32Array(count);
    const laneAngles = new Float32Array(count);
    const radFracs = new Float32Array(count);
    const speedJitter = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      phases[i] = i / count;
      laneAngles[i] = ((i * 2.3999632) % (Math.PI * 2)); // golden angle distribution!
      radFracs[i] = 0.25 + 0.75 * (((i * 37) % 100) / 100);
      speedJitter[i] = 0.84 + 0.34 * (((i * 53) % 100) / 100);
    }

    const ptPositions = new Float32Array(count * 3);
    const ptColors = new Float32Array(count * 3);
    const ptGeo = new THREE.BufferGeometry();
    ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPositions, 3));
    ptGeo.setAttribute('color', new THREE.BufferAttribute(ptColors, 3));
    const ptMat = new THREE.PointsMaterial({
      size: 0.082,
      map: makeAirWispTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const pointsMesh = new THREE.Points(ptGeo, ptMat);
    pointsMesh.frustumCulled = false;
    pointsMesh.renderOrder = 7;

    const lnPositions = new Float32Array(count * 2 * 3);
    const lnColors = new Float32Array(count * 2 * 3);
    const lnGeo = new THREE.BufferGeometry();
    lnGeo.setAttribute('position', new THREE.BufferAttribute(lnPositions, 3));
    lnGeo.setAttribute('color', new THREE.BufferAttribute(lnColors, 3));
    const lnMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const linesMesh = new THREE.LineSegments(lnGeo, lnMat);
    linesMesh.frustumCulled = false;
    linesMesh.renderOrder = 6;

    const group = new THREE.Group();
    group.name = 'turbo_airflow_group';
    group.add(linesMesh);
    group.add(pointsMesh);
    scene.add(group);

    airflow = {
      group,
      count,
      intakeMouth,
      intakeCollar,
      rotorCenter,
      outletCollar,
      outletTip,
      suctionOrigin,
      exhaustPlumeEnd,
      voluteRadius: ac.voluteRadius || 0.28,
      phases,
      laneAngles,
      radFracs,
      speedJitter,
      ptPositions,
      ptColors,
      ptGeo,
      ptMat,
      lnPositions,
      lnColors,
      lnGeo,
      lnMat,
      tmpHead: new THREE.Vector3(),
      tmpTail: new THREE.Vector3(),
    };
  }

  fanSim = {
    cfg: fcfg,
    rotorNode: rotorRec?.node || null,
    rotorAxis: fcfg.rotorAxis || 'z',
    spinSign: fcfg.spinSign ?? -1,
    rotorAngle: 0,
    maxRpm: fcfg.maxRpm || 7200,
    maxRadPerSec: fcfg.maxRadPerSec || 46.0,
    powered,
    throttle,
    omega: powered ? (0.14 + 0.86 * throttle) * (fcfg.maxRadPerSec || 46.0) : 0,
    coverNode: coverRec?.node || null,
    coverBaseQuat: coverRec ? coverRec.node.quaternion.clone() : null,
    coverOpenDeg: fcfg.coverOpenDeg ?? -76.0,
    coverClosedDeg: fcfg.coverClosedDeg ?? 0.0,
    coverDeg: powered ? (fcfg.coverOpenDeg ?? -76.0) : (fcfg.coverClosedDeg ?? 0.0),
    leverNode: leverRec?.node || null,
    leverBaseQuat: leverRec ? leverRec.node.quaternion.clone() : null,
    leverOnDeg: fcfg.leverOnDeg ?? -24.0,
    leverOffDeg: fcfg.leverOffDeg ?? 22.0,
    leverDeg: powered ? (fcfg.leverOnDeg ?? -24.0) : (fcfg.leverOffDeg ?? 22.0),
    knobNode: knobRec?.node || null,
    knobBaseQuat: knobRec ? knobRec.node.quaternion.clone() : null,
    knobMinDeg: fcfg.knobMinDeg ?? 135.0,
    knobMaxDeg: fcfg.knobMaxDeg ?? -135.0,
    knobDeg: (fcfg.knobMinDeg ?? 135.0) + ((fcfg.knobMaxDeg ?? -135.0) - (fcfg.knobMinDeg ?? 135.0)) * throttle,
    syncLight: Boolean(fcfg.syncLight),
    airflow,
    tmpQuat: new THREE.Quaternion(),
    xAxis: new THREE.Vector3(1, 0, 0),
    zAxis: new THREE.Vector3(0, 0, 1),
  };

  if (els.sliderFan) {
    els.sliderFan.value = String(Math.round(throttle * 100));
  }
  applyFanTransforms();
  updateFanHUD();
  if (fanSim.syncLight) {
    applyLightState(powered ? 1 : 0);
  }
  if (fanSim.airflow) {
    updateAirflowGeometry(0.016);
  }

  if (!HIDE_UI && els.ctrlFan) {
    els.ctrlFan.classList.remove('hidden');
  }
  if (els.btnFanPower) {
    els.btnFanPower.addEventListener('click', () => {
      setFanPowered(!fanSim.powered);
    });
  }
  if (els.sliderFan) {
    els.sliderFan.addEventListener('input', () => {
      const t = parseInt(els.sliderFan.value, 10) / 100;
      if (t > 0.01 && !fanSim.powered) {
        setFanPowered(true);
      }
      setFanThrottle(t);
    });
  }
}

function setFanPowered(on) {
  if (!fanSim) return;
  fanSim.powered = Boolean(on);
  if (fanSim.syncLight) {
    applyLightState(fanSim.powered ? 1 : 0);
  }
  updateFanHUD();
}

function setFanThrottle(t) {
  if (!fanSim) return;
  fanSim.throttle = Math.max(0, Math.min(1, t));
  if (els.sliderFan && document.activeElement !== els.sliderFan) {
    els.sliderFan.value = String(Math.round(fanSim.throttle * 100));
  }
  updateFanHUD();
}

function updateFanHUD() {
  if (!fanSim) return;
  if (els.btnFanPower) {
    els.btnFanPower.textContent = fanSim.powered ? '⏻ ON' : '⏻ OFF';
    els.btnFanPower.classList.toggle('active', fanSim.powered);
  }
  if (els.fanVal) {
    const rpm = Math.round((fanSim.omega / fanSim.maxRadPerSec) * fanSim.maxRpm);
    if (!fanSim.powered && rpm < 60) {
      els.fanVal.textContent = 'OFF';
    } else {
      els.fanVal.textContent = `${rpm} RPM`;
    }
  }
}

function applyFanTransforms() {
  if (!fanSim) return;
  if (fanSim.rotorNode) {
    fanSim.rotorNode.rotation[fanSim.rotorAxis] = fanSim.rotorAngle;
  }
  if (fanSim.coverNode && fanSim.coverBaseQuat) {
    fanSim.tmpQuat.setFromAxisAngle(fanSim.xAxis, THREE.MathUtils.degToRad(fanSim.coverDeg));
    fanSim.coverNode.quaternion.copy(fanSim.coverBaseQuat).multiply(fanSim.tmpQuat);
  }
  if (fanSim.leverNode && fanSim.leverBaseQuat) {
    fanSim.tmpQuat.setFromAxisAngle(fanSim.xAxis, THREE.MathUtils.degToRad(fanSim.leverDeg));
    fanSim.leverNode.quaternion.copy(fanSim.leverBaseQuat).multiply(fanSim.tmpQuat);
  }
  if (fanSim.knobNode && fanSim.knobBaseQuat) {
    fanSim.tmpQuat.setFromAxisAngle(fanSim.zAxis, THREE.MathUtils.degToRad(fanSim.knobDeg));
    fanSim.knobNode.quaternion.copy(fanSim.knobBaseQuat).multiply(fanSim.tmpQuat);
  }
}

function updateAirflowGeometry(dt) {
  if (!fanSim || !fanSim.airflow) return;
  const af = fanSim.airflow;
  const speedNorm = Math.min(1.0, fanSim.omega / fanSim.maxRadPerSec);
  const visibleFactor = speedNorm * Math.max(0.0, 1.0 - currentSlider * 18.0);

  if (visibleFactor < 0.015) {
    af.group.visible = false;
    return;
  }
  af.group.visible = true;
  af.ptMat.opacity = 0.22 + 0.60 * visibleFactor;
  af.lnMat.opacity = 0.16 + 0.46 * visibleFactor;

  const flowRate = 0.18 + 0.92 * speedNorm; // cycles per second along entire turbo path
  const tailDu = 0.022 + 0.036 * speedNorm;
  const n = af.count;

  for (let i = 0; i < n; i++) {
    let u = (af.phases[i] + dt * flowRate * af.speedJitter[i]) % 1.0;
    af.phases[i] = u;

    const ang = af.laneAngles[i];
    const rf = af.radFracs[i];
    evalAirflowPos(af, u, ang, rf, af.tmpHead);
    const uTail = Math.max(0.0, u - tailDu);
    evalAirflowPos(af, uTail, ang, rf, af.tmpTail);

    // Smooth fade-in at suction start, bright inside/exhaust, fade-out at top plume
    const fadeIn = Math.min(1.0, u / 0.12);
    const fadeOut = Math.min(1.0, (1.0 - u) / 0.16);
    const alpha = fadeIn * fadeOut;

    // Color progression: warm smoky-white solder fume at intake -> crisp aerodynamic cyan-white through impeller & exhaust!
    const cool = Math.min(1.0, Math.max(0.0, (u - 0.28) / 0.36));
    const rCol = (0.94 - 0.34 * cool) * alpha;
    const gCol = (0.94 - 0.06 * cool) * alpha;
    const bCol = (0.96 + 0.04 * cool) * alpha;

    const pi = i * 3;
    af.ptPositions[pi + 0] = af.tmpHead.x;
    af.ptPositions[pi + 1] = af.tmpHead.y;
    af.ptPositions[pi + 2] = af.tmpHead.z;
    af.ptColors[pi + 0] = rCol;
    af.ptColors[pi + 1] = gCol;
    af.ptColors[pi + 2] = bCol;

    const li = i * 6;
    af.lnPositions[li + 0] = af.tmpTail.x;
    af.lnPositions[li + 1] = af.tmpTail.y;
    af.lnPositions[li + 2] = af.tmpTail.z;
    af.lnPositions[li + 3] = af.tmpHead.x;
    af.lnPositions[li + 4] = af.tmpHead.y;
    af.lnPositions[li + 5] = af.tmpHead.z;
    // Tail dimmer than head for directional flow feel!
    af.lnColors[li + 0] = rCol * 0.22;
    af.lnColors[li + 1] = gCol * 0.22;
    af.lnColors[li + 2] = bCol * 0.22;
    af.lnColors[li + 3] = rCol * 0.92;
    af.lnColors[li + 4] = gCol * 0.92;
    af.lnColors[li + 5] = bCol * 0.92;
  }

  af.ptGeo.attributes.position.needsUpdate = true;
  af.ptGeo.attributes.color.needsUpdate = true;
  af.lnGeo.attributes.position.needsUpdate = true;
  af.lnGeo.attributes.color.needsUpdate = true;
}

function stepFanSim(dt) {
  if (!fanSim) return;
  const targetOmega = fanSim.powered
    ? (fanSim.throttle > 0.02 ? (0.12 + 0.88 * fanSim.throttle) * fanSim.maxRadPerSec : 0.0)
    : 0.0;
  // Realistic brushless inertia: faster spool-up, smooth FDB bearing coast-down
  const tau = targetOmega > fanSim.omega ? 0.45 : 0.95;
  fanSim.omega += (targetOmega - fanSim.omega) * Math.min(1.0, dt / tau);
  if (!fanSim.powered && fanSim.omega < 0.05) fanSim.omega = 0.0;

  fanSim.rotorAngle += fanSim.spinSign * fanSim.omega * dt;

  // Smooth aircraft safety cover, toggle lever & LEGO potentiometer knob animations
  const targetCover = fanSim.powered ? fanSim.coverOpenDeg : fanSim.coverClosedDeg;
  const targetLever = fanSim.powered ? fanSim.leverOnDeg : fanSim.leverOffDeg;
  const targetKnob = fanSim.knobMinDeg + (fanSim.knobMaxDeg - fanSim.knobMinDeg) * fanSim.throttle;
  const kAnim = Math.min(1.0, dt * 11.0);
  fanSim.coverDeg += (targetCover - fanSim.coverDeg) * kAnim;
  fanSim.leverDeg += (targetLever - fanSim.leverDeg) * kAnim;
  fanSim.knobDeg += (targetKnob - fanSim.knobDeg) * kAnim;

  applyFanTransforms();
  updateAirflowGeometry(dt);
  updateFanHUD();
}

// ── Multi-Lamp 6-Variant Switcher + Live 120-LED WS2815 Simulator (v2.6) ──
function hslToRgb01(h, s, l) {
  h = ((h % 1) + 1) % 1;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let tt = ((t % 1) + 1) % 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3)];
}

function registerLoadedSubtree(rootObj) {
  const partsCfg = config.parts || {};
  const accentHex = config.accent || '#ffffff';
  const keepOpaque = new Set((config.xrayKeepOpaque) || []);
  rootObj.traverse((obj) => {
    if (obj.name && partsCfg[obj.name]) {
      const meta = partsCfg[obj.name];
      const rec = {
        node: obj,
        basePos: obj.position.clone(),
        explodeVec: new THREE.Vector3(...(meta.explode || [0, 0, 0])),
        key: obj.name,
        meta,
      };
      partNodes.push(rec);
      obj.position.copy(rec.basePos).addScaledVector(rec.explodeVec, currentSlider);
    }
    if (obj.isMesh) {
      let cur = obj;
      let ownerKey = null;
      while (cur && cur !== rootObj) {
        if (cur.name && partsCfg[cur.name]) { ownerKey = cur.name; break; }
        cur = cur.parent;
      }
      obj.material = obj.material.clone();
      const origMat = obj.material;
      if (origMat.transparent && origMat.opacity < 0.88) {
        origMat.depthWrite = false;
        origMat.envMapIntensity = 1.5;
        obj.renderOrder = 3;
      }
      const xrayMat = new THREE.MeshPhysicalMaterial({
        color: origMat.color ? origMat.color.clone().lerp(new THREE.Color(accentHex), 0.35) : new THREE.Color(accentHex),
        transparent: true,
        opacity: 0.16,
        roughness: 0.25,
        metalness: 0.1,
        side: THREE.FrontSide,
        depthTest: true,
        depthWrite: false,
      });
      const edgesGeo = new THREE.EdgesGeometry(obj.geometry, 32);
      const edgesMat = new THREE.LineBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.42,
      });
      const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat);
      edgeLines.visible = xrayActive && !keepOpaque.has(ownerKey);
      obj.add(edgeLines);

      if (xrayActive && !keepOpaque.has(ownerKey)) {
        obj.material = xrayMat;
        obj.renderOrder = 10;
      }
      meshRecords.push({ mesh: obj, origMat, xrayMat, edgeLines, partKey: ownerKey, clippable: false });
    }
  });
}

function initLampSetSim(lcfg) {
  const variants = lcfg.variants || [];
  const effects = lcfg.effects || [];
  const ledCount = lcfg.ledCount || 120;
  const pStart = new THREE.Vector3(...(lcfg.ledStart || [0, -1.35, 0.004]));
  const pEnd = new THREE.Vector3(...(lcfg.ledEnd || [0, 0.86, 0.004]));
  const ledSz = lcfg.ledSize || [0.0056, 0.0056, 0.002];

  // Group variant 1 nodes already inside modelRoot into a toggleable THREE.Group
  const variantGroups = new Array(variants.length).fill(null);
  const v0 = variants[0];
  if (v0) {
    const g0 = new THREE.Group();
    g0.name = 'lamp_variant_0';
    scene.add(g0);
    const v0Set = new Set(v0.nodes || []);
    for (const p of partNodes) {
      if (v0Set.has(p.key)) {
        g0.add(p.node);
      }
    }
    variantGroups[0] = g0;
  }

  // Build 120 individual 3D SMD 5050 LED emitter meshes (InstancedMesh)
  const ledGeo = new THREE.BoxGeometry(ledSz[0], ledSz[1], ledSz[2]);
  const ledMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const ledInstanced = new THREE.InstancedMesh(ledGeo, ledMat, ledCount);
  ledInstanced.name = 'ws2815_120_leds';
  const dummy = new THREE.Object3D();
  const cInit = new THREE.Color(1, 1, 1);
  for (let i = 0; i < ledCount; i++) {
    const u = ledCount > 1 ? i / (ledCount - 1) : 0;
    dummy.position.lerpVectors(pStart, pEnd, u);
    dummy.updateMatrix();
    ledInstanced.setMatrixAt(i, dummy.matrix);
    ledInstanced.setColorAt(i, cInit);
  }
  ledInstanced.instanceMatrix.needsUpdate = true;
  if (ledInstanced.instanceColor) ledInstanced.instanceColor.needsUpdate = true;
  scene.add(ledInstanced);

  // Build 1x120 RGBA DataTexture driving the opal polycarbonate diffuser emissiveMap!
  const texData = new Uint8Array(ledCount * 4);
  const stripTex = new THREE.DataTexture(texData, 1, ledCount, THREE.RGBAFormat);
  stripTex.colorSpace = THREE.SRGBColorSpace;
  stripTex.magFilter = THREE.LinearFilter;
  stripTex.minFilter = THREE.LinearFilter;
  stripTex.needsUpdate = true;

  const diffRecs = meshRecords.filter((r) => r.partKey === lcfg.diffuserPartName);
  for (const dr of diffRecs) {
    dr.origMat.emissive = new THREE.Color(0xffffff);
    dr.origMat.emissiveMap = stripTex;
    dr.origMat.emissiveIntensity = 1.65;
    dr.origMat.needsUpdate = true;
  }

  // Subtle volumetric wall-wash sprites along the 2m bar + 3 dynamic PointLights!
  const wallGlowGroup = new THREE.Group();
  wallGlowGroup.name = 'ws2815_wall_glow';
  const glowTex = makeGaussianGlowTexture('#ffffff');
  const wallSprites = [];
  const nSprites = 16;
  for (let i = 0; i < nSprites; i++) {
    const u = i / (nSprites - 1);
    const pos = new THREE.Vector3().lerpVectors(pStart, pEnd, u);
    pos.z += 0.012;
    const sm = new THREE.SpriteMaterial({
      map: glowTex,
      color: new THREE.Color(1, 1, 1),
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(sm);
    sp.position.copy(pos);
    sp.scale.set(0.46, 0.34, 1);
    sp.renderOrder = 4;
    wallGlowGroup.add(sp);
    wallSprites.push({ sprite: sp, mat: sm, ledIdx: Math.round(u * (ledCount - 1)) });
  }
  scene.add(wallGlowGroup);

  const barLights = [];
  for (const frac of [0.18, 0.50, 0.82]) {
    const pos = new THREE.Vector3().lerpVectors(pStart, pEnd, frac);
    pos.z += 0.14;
    const pl = new THREE.PointLight(0xffffff, 1.25, 2.2, 1.8);
    pl.position.copy(pos);
    scene.add(pl);
    barLights.push({ light: pl, ledIdx: Math.round(frac * (ledCount - 1)) });
  }

  // Locate MOSFET status LED material (GPIO32 power_supply1 with 500ms keep_on_time!)
  const mosfetLedRecs = meshRecords.filter(
    (r) => r.partKey === lcfg.mosfetPartName && r.origMat && r.origMat.name === lcfg.mosfetLedMat
  );

  // Per-LED sparkle state for Twinkle effect
  const twinklePhase = new Float32Array(ledCount);
  const twinkleSpeed = new Float32Array(ledCount);
  for (let i = 0; i < ledCount; i++) {
    twinklePhase[i] = ((i * 73.17) % (Math.PI * 2));
    twinkleSpeed[i] = 1.6 + ((i * 29) % 100) / 38.0;
  }

  lampSetSim = {
    cfg: lcfg,
    variants,
    effects,
    variantGroups,
    loadingVariant: false,
    activeVariant: lcfg.defaultVariant || 0,
    activeEffect: lcfg.defaultEffect || 0,
    powered: lcfg.defaultPowered !== false,
    mosfetKeepOnSec: (lcfg.mosfetKeepOnMs ?? 500) / 1000,
    offTimerSec: 0,
    animTime: 0,
    ledCount,
    ledInstanced,
    texData,
    stripTex,
    diffRecs,
    wallGlowGroup,
    wallSprites,
    barLights,
    mosfetLedRecs,
    twinklePhase,
    twinkleSpeed,
    tmpColor: new THREE.Color(),
    camMode: 'full',
    camLerp: null,
    shellOpen: false,
    shellProgress: 0, // 0 = closed & screwed in, 1 = screws unscrewed + colored shells lifted & hidden
    shellTarget: 0,
    shellAnimDur: 2.15,
  };

  // Build 6-lamp switcher buttons in top bar
  if (els.lampsetButtons) {
    els.lampsetButtons.innerHTML = '';
    variants.forEach((v, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lampset-btn' + (idx === lampSetSim.activeVariant ? ' active' : '');
      btn.dataset.variant = String(idx);
      btn.textContent = v.shortLabel || `L${idx + 1}`;
      btn.title = v.fullTitle || `Lampadario ${idx + 1}`;
      btn.addEventListener('click', () => selectLampVariant(idx));
      els.lampsetButtons.appendChild(btn);
    });
  }

  // Build 5 ESPHome effect buttons in bottom dock
  if (els.ledstripEffects) {
    els.ledstripEffects.innerHTML = '';
    effects.forEach((ef, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'effect-btn' + (idx === lampSetSim.activeEffect ? ' active' : '');
      btn.dataset.effect = String(idx);
      btn.textContent = ef.label;
      btn.title = ef.desc || ef.label;
      btn.addEventListener('click', () => {
        if (!lampSetSim.powered) setLampStripPowered(true);
        lampSetSim.activeEffect = idx;
        updateLampSetHUD();
      });
      els.ledstripEffects.appendChild(btn);
    });
  }

  if (els.btnLedPower) {
    els.btnLedPower.addEventListener('click', () => setLampStripPowered(!lampSetSim.powered));
  }
  if (els.btnLampsetShell) {
    els.btnLampsetShell.addEventListener('click', () => setLampShellOpen(!lampSetSim.shellOpen));
  }
  if (els.btnLampsetCam) {
    els.btnLampsetCam.addEventListener('click', () => {
      const next = lampSetSim.camMode === 'full' ? 'head' : 'full';
      setLampCamPreset(next, true);
    });
  }

  if (!HIDE_UI) {
    els.root.classList.add('has-lampset-bar');
    if (els.hudLampsetBar) els.hudLampsetBar.classList.remove('hidden');
    if (els.ctrlLedstrip) els.ctrlLedstrip.classList.remove('hidden');
  }
  updateLampSetHUD();
  updateLampLeds(0);
}

function setLampCamPreset(mode, animateMove = true) {
  if (!lampSetSim) return;
  lampSetSim.camMode = mode;
  const preset = mode === 'inspect'
    ? (lampSetSim.cfg.camInspect || lampSetSim.cfg.camHead)
    : (mode === 'head' ? lampSetSim.cfg.camHead : lampSetSim.cfg.camFull);
  if (!preset) return;
  if (animateMove) {
    lampSetSim.camLerp = {
      t: 0,
      dur: 0.72,
      p0: camera.position.clone(),
      p1: new THREE.Vector3(...preset.position),
      t0: controls.target.clone(),
      t1: new THREE.Vector3(...preset.target),
    };
  } else {
    lampSetSim.camLerp = null;
    camera.position.set(...preset.position);
    controls.target.set(...preset.target);
    controls.update();
  }
  updateLampSetHUD();
}

function setLampShellOpen(open) {
  if (!lampSetSim) return;
  lampSetSim.shellOpen = Boolean(open);
  lampSetSim.shellTarget = lampSetSim.shellOpen ? 1.0 : 0.0;
  // Reset explode cleanly to 0% so everything inside the black wall frame is shown in true assembled position!
  if (lampSetSim.shellOpen && (targetSlider > 0.01 || currentSlider > 0.01)) {
    targetSlider = 0;
    currentSlider = 0;
    applyExplode(0);
    els.sliderExplode.value = '0';
    els.explodeVal.textContent = '0%';
    els.btnExplode.classList.remove('active');
    els.btnExplode.textContent = 'ESPLODI';
  }
  // Smoothly zoom in onto the top screws & internal electronics when opening the shell!
  if (lampSetSim.shellOpen) {
    setLampCamPreset('inspect', true);
  }
  updateLampSetHUD();
}

function setNodeOpacityAndVis(partKey, opacity, visible) {
  for (const r of meshRecords) {
    if (r.partKey !== partKey) continue;
    r.mesh.visible = visible;
    if (!xrayActive) {
      if (opacity < 0.995) {
        r.origMat.transparent = true;
        r.origMat.opacity = opacity;
        r.origMat.depthWrite = opacity > 0.55;
      } else {
        r.origMat.transparent = false;
        r.origMat.opacity = 1.0;
        r.origMat.depthWrite = true;
      }
      r.origMat.needsUpdate = true;
    }
  }
}

function applyLampShellAnim(u) {
  if (!lampSetSim) return;
  const v = lampSetSim.variants[lampSetSim.activeVariant];
  if (!v) return;
  const screwSet = new Set(v.screwNodes || []);
  const shellSet = new Set(v.shellNodes || []);

  // Phase 1 [0.00 .. 0.42]: Top M3 screws unscrew (6 full counterclockwise turns) & lift out straight up (+Y)
  const p1Raw = Math.max(0, Math.min(1, u / 0.42));
  const p1 = p1Raw < 0.5 ? 2 * p1Raw * p1Raw : 1 - Math.pow(-2 * p1Raw + 2, 2) / 2;
  const screwLiftExtra = Math.max(0, Math.min(1, (u - 0.42) / 0.25));
  const screwOp = 1.0 - Math.max(0, Math.min(1, (u - 0.45) / 0.22));
  const screwVis = screwOp > 0.02;

  // Phase 2 [0.36 .. 1.00]: Colored brick shell glides cleanly forward (+Z) & upward (+Y) and fades out
  const p2Raw = Math.max(0, Math.min(1, (u - 0.36) / 0.64));
  const p2 = p2Raw < 0.5 ? 4 * p2Raw * p2Raw * p2Raw : 1 - Math.pow(-2 * p2Raw + 2, 3) / 2;
  const shellOp = 1.0 - Math.max(0, Math.min(1, (u - 0.58) / 0.38));
  const shellVis = shellOp > 0.02;

  for (const p of partNodes) {
    if (screwSet.has(p.key)) {
      p.node.position.set(
        p.basePos.x,
        p.basePos.y + p1 * 0.088 + screwLiftExtra * 0.06,
        p.basePos.z
      );
      // Unscrew counterclockwise (6 full revolutions!) around the screw's local vertical axis!
      p.node.rotation.y = p1 * Math.PI * 2 * 6.0;
      setNodeOpacityAndVis(p.key, screwOp, screwVis);
    } else if (shellSet.has(p.key)) {
      p.node.position.set(
        p.basePos.x,
        p.basePos.y + p2 * 0.14,
        p.basePos.z + p2 * 0.38
      );
      setNodeOpacityAndVis(p.key, shellOp, shellVis);
    }
  }
}

function setLampStripPowered(on) {
  if (!lampSetSim) return;
  lampSetSim.powered = Boolean(on);
  if (!lampSetSim.powered) {
    lampSetSim.offTimerSec = 0; // triggers 500ms MOSFET keep_on_time countdown!
  }
  updateLampSetHUD();
}

function selectLampVariant(idx) {
  if (!lampSetSim) return Promise.resolve();
  const variants = lampSetSim.variants;
  if (idx < 0 || idx >= variants.length) return Promise.resolve();

  const applyActive = () => {
    lampSetSim.activeVariant = idx;
    lampSetSim.variantGroups.forEach((grp, i) => {
      if (grp) grp.visible = (i === idx);
    });
    updateLampSetHUD();
    if (lampSetSim.shellProgress > 0.001) {
      applyLampShellAnim(lampSetSim.shellProgress);
    } else {
      applyExplode(currentSlider);
    }
    els.partBox.classList.add('hidden');
  };

  if (lampSetSim.variantGroups[idx]) {
    applyActive();
    return Promise.resolve();
  }

  const vcfg = variants[idx];
  if (!vcfg || !vcfg.file) {
    applyActive();
    return Promise.resolve();
  }

  const btn = els.lampsetButtons?.querySelector(`[data-variant="${idx}"]`);
  if (btn) btn.classList.add('loading');

  return new Promise((resolve) => {
    const loader = new GLTFLoader();
    const assetVer = config.version || 1;
    loader.load(
      `${BASE_PATH}/${vcfg.file}?v=${assetVer}`,
      (gltf) => {
        const grp = new THREE.Group();
        grp.name = `lamp_variant_${idx}`;
        while (gltf.scene.children.length > 0) {
          grp.add(gltf.scene.children[0]);
        }
        scene.add(grp);
        registerLoadedSubtree(grp);
        lampSetSim.variantGroups[idx] = grp;
        if (btn) btn.classList.remove('loading');
        applyActive();
        resolve();
      },
      undefined,
      (err) => {
        console.error('Variant load failed:', vcfg.file, err);
        if (btn) btn.classList.remove('loading');
        resolve();
      }
    );
  });
}

function updateLampSetHUD() {
  if (!lampSetSim) return;
  const v = lampSetSim.variants[lampSetSim.activeVariant];
  if (v && els.hudName) {
    els.hudName.textContent = v.fullTitle || v.shortLabel;
  }
  if (els.lampsetButtons) {
    els.lampsetButtons.querySelectorAll('.lampset-btn').forEach((b) => {
      b.classList.toggle('active', parseInt(b.dataset.variant, 10) === lampSetSim.activeVariant);
    });
  }
  if (els.ledstripEffects) {
    els.ledstripEffects.querySelectorAll('.effect-btn').forEach((b) => {
      b.classList.toggle('active', lampSetSim.powered && parseInt(b.dataset.effect, 10) === lampSetSim.activeEffect);
    });
  }
  if (els.btnLedPower) {
    els.btnLedPower.textContent = lampSetSim.powered ? '⏻ ON' : '⏻ OFF';
    els.btnLedPower.classList.toggle('active', lampSetSim.powered);
  }
  if (els.btnLampsetShell) {
    els.btnLampsetShell.textContent = lampSetSim.shellOpen ? '🔒 CHIUDI SCOCCA' : '🔓 APRI SCOCCA';
    els.btnLampsetShell.classList.toggle('active', lampSetSim.shellOpen);
  }
  if (els.btnLampsetCam) {
    const isClose = lampSetSim.camMode === 'head' || lampSetSim.camMode === 'inspect';
    els.btnLampsetCam.textContent = isClose ? '↕ INTERO 2M' : '🔍 TESTA';
    els.btnLampsetCam.classList.toggle('active', isClose);
  }
}

function evalLedPixel(effectId, i, n, t) {
  const u = i / (n - 1); // 0 = bottom, 1 = top
  if (effectId === 'scala') {
    // Architectural staircase sweep: warm amber-white wave chasing upward with crisp cyan-white crest
    const head = (t * 0.42) % 1.35;
    const dist = head - u;
    if (dist >= 0 && dist < 0.72) {
      const env = Math.sin((dist / 0.72) * Math.PI);
      const crest = Math.exp(-Math.pow((dist - 0.04) / 0.055, 2));
      return [
        Math.min(1, 0.20 + 0.80 * env + 0.30 * crest),
        Math.min(1, 0.14 + 0.64 * env + 0.42 * crest),
        Math.min(1, 0.06 + 0.30 * env + 0.75 * crest),
      ];
    }
    return [0.16, 0.11, 0.05];
  }
  if (effectId === 'scan_mio') {
    // Exact ESPHome 'Scan Effect With MIO': move_interval 50ms, scan_width: 2 bouncing along 120 LEDs!
    const stepsPerSec = 20.0; // 1 / 0.05s
    const cycle = (t * stepsPerSec) % (2 * (n - 1));
    const pos = cycle < (n - 1) ? cycle : (2 * (n - 1) - cycle);
    const d = Math.abs(i - pos);
    if (d <= 2.2) return [1.0, 0.14, 0.08];
    if (d <= 7.5) {
      const f = Math.exp(-(d - 2.0) * 0.55);
      return [0.95 * f, 0.16 * f, 0.06 * f];
    }
    return [0.04, 0.02, 0.03];
  }
  if (effectId === 'rainbow') {
    return hslToRgb01(u * 1.15 - t * 0.24, 0.95, 0.54);
  }
  if (effectId === 'twinkle') {
    const s = 0.5 + 0.5 * Math.sin(t * lampSetSim.twinkleSpeed[i] + lampSetSim.twinklePhase[i]);
    const spark = Math.pow(s, 7.0);
    const [rr, gg, bb] = hslToRgb01((i * 0.07 + t * 0.05) % 1, 0.75, 0.58);
    return [0.06 + rr * spark, 0.06 + gg * spark, 0.09 + bb * spark];
  }
  // 'emergenza': 100% pure white staircase safety mode (HLK-LD2420 local fallback when not api.connected!)
  return [1.0, 0.97, 0.92];
}

function updateLampLeds(dt) {
  if (!lampSetSim) return;
  lampSetSim.animTime += dt;
  const eff = lampSetSim.effects[lampSetSim.activeEffect]?.id || 'scala';
  const n = lampSetSim.ledCount;
  const td = lampSetSim.texData;
  const col = lampSetSim.tmpColor;

  let rSum = 0, gSum = 0, bSum = 0;
  for (let i = 0; i < n; i++) {
    let r = 0, g = 0, b = 0;
    if (lampSetSim.powered) {
      [r, g, b] = evalLedPixel(eff, i, n, lampSetSim.animTime);
    }
    col.setRGB(r, g, b);
    lampSetSim.ledInstanced.setColorAt(i, col);
    const ti = i * 4;
    td[ti + 0] = Math.round(r * 255);
    td[ti + 1] = Math.round(g * 255);
    td[ti + 2] = Math.round(b * 255);
    td[ti + 3] = 255;
    rSum += r; gSum += g; bSum += b;
  }
  if (lampSetSim.ledInstanced.instanceColor) {
    lampSetSim.ledInstanced.instanceColor.needsUpdate = true;
  }
  lampSetSim.stripTex.needsUpdate = true;

  for (const dr of lampSetSim.diffRecs) {
    dr.origMat.emissiveIntensity = lampSetSim.powered ? 1.75 : 0.0;
  }

  // Update volumetric wall-wash sprites and 3 PointLights from sampled LED pixels
  const showGlow = lampSetSim.powered && currentSlider < 0.15;
  lampSetSim.wallGlowGroup.visible = showGlow;
  for (const ws of lampSetSim.wallSprites) {
    const ti = ws.ledIdx * 4;
    const r = td[ti] / 255, g = td[ti + 1] / 255, b = td[ti + 2] / 255;
    ws.mat.color.setRGB(r, g, b);
    ws.mat.opacity = showGlow ? (0.12 + 0.24 * Math.max(r, g, b)) : 0.0;
  }
  for (const bl of lampSetSim.barLights) {
    const ti = bl.ledIdx * 4;
    const r = td[ti] / 255, g = td[ti + 1] / 255, b = td[ti + 2] / 255;
    bl.light.color.setRGB(r, g, b);
    bl.light.intensity = lampSetSim.powered ? (0.35 + 1.35 * Math.max(r, g, b)) : 0.0;
  }

  // MOSFET GPIO32 power_supply1 indicator LED (stays ON for 500ms keep_on_time after power off!)
  if (!lampSetSim.powered) {
    lampSetSim.offTimerSec = Math.min(10.0, lampSetSim.offTimerSec + dt);
  }
  const mosfetEnergized = lampSetSim.powered || (lampSetSim.offTimerSec < lampSetSim.mosfetKeepOnSec);
  for (const mr of lampSetSim.mosfetLedRecs) {
    if (mosfetEnergized) {
      mr.origMat.emissive.setRGB(0.10, 1.0, 0.35);
      mr.origMat.emissiveIntensity = 3.2;
    } else {
      mr.origMat.emissive.setHex(0x000000);
      mr.origMat.emissiveIntensity = 0.0;
    }
    mr.origMat.needsUpdate = true;
  }
}

function stepLampSetSim(dt) {
  if (!lampSetSim) return;
  updateLampLeds(dt);
  if (Math.abs(lampSetSim.shellProgress - lampSetSim.shellTarget) > 0.0005) {
    const step = dt / lampSetSim.shellAnimDur;
    if (lampSetSim.shellTarget > lampSetSim.shellProgress) {
      lampSetSim.shellProgress = Math.min(lampSetSim.shellTarget, lampSetSim.shellProgress + step);
    } else {
      lampSetSim.shellProgress = Math.max(lampSetSim.shellTarget, lampSetSim.shellProgress - step);
    }
    applyLampShellAnim(lampSetSim.shellProgress);
  }
  if (lampSetSim.camLerp) {
    const cl = lampSetSim.camLerp;
    cl.t += dt;
    const u = Math.min(1.0, cl.t / cl.dur);
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    camera.position.lerpVectors(cl.p0, cl.p1, e);
    controls.target.lerpVectors(cl.t0, cl.t1, e);
    if (u >= 1.0) lampSetSim.camLerp = null;
  }
}

// Expose debug hook for automated studio captures
window.__COPERLEO_VIEWER__ = {
  async setLampVariant(idx) {
    await selectLampVariant(idx);
    renderer.render(scene, camera);
  },
  setView(camPos, target, sliderVal = 0, lightVal = 1, xray = false, tiltDeg = null, hoistDrop = null, fanState = null, lampState = null) {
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
    if (tiltRig && tiltDeg !== null) {
      tiltRig.playing = false;
      tiltRig.angleDeg = tiltDeg;
      tiltRig.targetAngleDeg = tiltDeg;
      applyTiltAngle();
      updateTiltHUD();
    }
    if (hoistRig && hoistDrop !== null) {
      hoistRig.animating = false;
      hoistRig.drop = hoistDrop;
      hoistRig.targetDrop = hoistDrop;
      applyHoistDrop(hoistDrop, false);
      updateHoistHUD();
    }
    if (fanSim && fanState !== null) {
      fanSim.powered = Boolean(fanState.powered ?? true);
      fanSim.throttle = typeof fanState.throttle === 'number' ? fanState.throttle : 0.78;
      fanSim.omega = fanSim.powered ? (0.12 + 0.88 * fanSim.throttle) * fanSim.maxRadPerSec : 0;
      fanSim.coverDeg = fanSim.powered ? fanSim.coverOpenDeg : fanSim.coverClosedDeg;
      fanSim.leverDeg = fanSim.powered ? fanSim.leverOnDeg : fanSim.leverOffDeg;
      fanSim.knobDeg = fanSim.knobMinDeg + (fanSim.knobMaxDeg - fanSim.knobMinDeg) * fanSim.throttle;
      if (fanSim.syncLight) applyLightState(fanSim.powered ? 1 : 0);
      applyFanTransforms();
      updateAirflowGeometry(fanState.dt ?? 0.25);
      updateFanHUD();
    }
    if (lampSetSim && lampState !== null) {
      if (typeof lampState.powered === 'boolean') lampSetSim.powered = lampState.powered;
      if (typeof lampState.effectIdx === 'number') lampSetSim.activeEffect = lampState.effectIdx;
      if (typeof lampState.animTime === 'number') lampSetSim.animTime = lampState.animTime;
      if (typeof lampState.shellProgress === 'number') {
        lampSetSim.shellOpen = lampState.shellProgress > 0.5;
        lampSetSim.shellTarget = lampState.shellProgress;
        lampSetSim.shellProgress = lampState.shellProgress;
        applyLampShellAnim(lampSetSim.shellProgress);
      }
      updateLampSetHUD();
      updateLampLeds(0);
    }
    renderer.render(scene, camera);
  },
};

initCover();
