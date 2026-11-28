import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const params = new URLSearchParams(window.location.search);
const PROJECT_SLUG = (params.get('project') || 'lampadario-lego').replace(/[^a-zA-Z0-9_-]/g, '');
const AUTOLOAD = params.get('autoload') === '1';
const INIT_EXPLODE = Math.max(0, Math.min(1, parseFloat(params.get('explode') || '0') || 0));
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
  btnExplode: document.getElementById('btn-explode-toggle'),
  sliderExplode: document.getElementById('slider-explode'),
  explodeVal: document.getElementById('explode-val'),
  ctrlRelay: document.getElementById('ctrl-relay'),
  partBox: document.getElementById('part-inspector'),
  partName: document.getElementById('part-name'),
  partDesc: document.getElementById('part-desc'),
  partClose: document.getElementById('part-close'),
  watermark: document.getElementById('watermark'),
};

let config = null;
let started = false;

// Three.js state
let renderer, scene, camera, controls, modelRoot, studioGrid;
let animId = null;
let targetExplode = INIT_EXPLODE;
let currentExplode = INIT_EXPLODE;
let xrayActive = false;
let autoSpin = false;
let lightState = 3; // 0=OFF, 1=L1, 2=L2, 3=L1+L2

const partNodes = [];   // { node, basePos, explodeVec, key, meta }
const meshRecords = []; // { mesh, origMat, xrayMat, edgeLines, partKey }
const lightRig = [];    // { cfg, pointLight, haloSprite, bulbMat, basePos, explodeVec }

function makeGlowTexture(hexColor = '#ffe49e') {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size/2, size/2, 2, size/2, size/2, size/2);
  g.addColorStop(0.0, 'rgba(255, 250, 224, 0.95)');
  g.addColorStop(0.28, 'rgba(255, 222, 145, 0.55)');
  g.addColorStop(0.62, 'rgba(255, 194, 95, 0.16)');
  g.addColorStop(1.0, 'rgba(255, 180, 80, 0.0)');
  ctx.fillStyle = g;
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

  const assetVer = config.version || 1;
  if (config.accent) {
    document.documentElement.style.setProperty('--accent', config.accent);
  }
  document.title = `${config.title} — Coperleo 3D Viewer`;
  els.coverTitle.textContent = config.title || PROJECT_SLUG;
  els.coverSub.textContent = config.subtitle || '';
  els.hudName.textContent = (config.title || PROJECT_SLUG).toUpperCase();
  if (config.copyright) {
    els.watermark.textContent = config.copyright;
  }
  if (config.poster) {
    els.poster.src = `${BASE_PATH}/${config.poster}?v=${assetVer}`;
  } else {
    els.poster.classList.add('hidden');
  }

  if (INIT_LIGHT !== null && !Number.isNaN(INIT_LIGHT)) {
    lightState = Math.max(0, Math.min(3, INIT_LIGHT));
  } else if (typeof config.defaultLightState === 'number') {
    lightState = config.defaultLightState;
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
    preserveDrawingBuffer: HIDE_UI, // enables clean programmatic captures when ?clean=1
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  els.canvasWrap.appendChild(renderer.domElement);

  scene = new THREE.Scene();

  // Studio PBR reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.65;
  pmrem.dispose();

  // Balanced three-point studio lighting (leaves room for warm LED bulbs to shine!)
  const hemi = new THREE.HemisphereLight(0xdce8ff, 0x1a1e28, 0.55);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(2.4, 3.2, 3.5);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x8ec8ff, 0.65);
  rim.position.set(-3.0, 1.2, -2.6);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0xffe8d0, 0.38);
  fill.position.set(-1.5, -2.0, 2.2);
  scene.add(fill);

  // Subtle technical studio grid below model (lowers & fades automatically during explode!)
  studioGrid = new THREE.GridHelper(4.8, 24, 0x252c36, 0x141820);
  studioGrid.position.y = -0.92;
  studioGrid.material.transparent = true;
  studioGrid.material.opacity = 0.42;
  scene.add(studioGrid);

  const camCfg = config.camera || {};
  camera = new THREE.PerspectiveCamera(camCfg.fov || 36, w / h, 0.05, 50);
  const cp = (PARAM_CAM && PARAM_CAM.length === 3) ? PARAM_CAM : (camCfg.position || [-0.42, -0.48, 2.58]);
  camera.position.set(cp[0], cp[1], cp[2]);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.minDistance = 0.7;
  controls.maxDistance = 6.5;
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

      // Collect semantic nodes & prepare independent X-Ray materials + CAD edge lines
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
          // Clone material so each mesh is fully independent (prevents X-Ray / bulb interference)
          obj.material = obj.material.clone();
          const origMat = obj.material;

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

          // Crisp technical edges visible in X-Ray mode
          const edgesGeo = new THREE.EdgesGeometry(obj.geometry, 32);
          const edgesMat = new THREE.LineBasicMaterial({
            color: accentHex,
            transparent: true,
            opacity: 0.42,
          });
          const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat);
          edgeLines.visible = false;
          obj.add(edgeLines);

          // Find owning semantic part key
          let cur = obj;
          let ownerKey = null;
          while (cur && cur !== modelRoot) {
            if (cur.name && partsCfg[cur.name]) { ownerKey = cur.name; break; }
            cur = cur.parent;
          }

          meshRecords.push({ mesh: obj, origMat, xrayMat, edgeLines, partKey: ownerKey });
        }
      });

      // Setup interactive 3-position Relay Lights if configured
      if (Array.isArray(config.lights) && config.lights.length > 0) {
        const glowTex = makeGlowTexture();
        config.lights.forEach((lcfg) => {
          const basePos = new THREE.Vector3(...lcfg.position);
          const explodeVec = new THREE.Vector3(...(lcfg.explode || [0, 0, 0]));

          const pt = new THREE.PointLight(new THREE.Color(lcfg.color || '#ffdf9e'), 0, lcfg.distance || 2.6, 1.8);
          pt.position.copy(basePos);
          scene.add(pt);

          const spriteMat = new THREE.SpriteMaterial({
            map: glowTex,
            color: new THREE.Color(lcfg.color || '#ffdf9e'),
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const halo = new THREE.Sprite(spriteMat);
          halo.position.copy(basePos);
          halo.scale.set(0.46, 0.46, 1);
          scene.add(halo);

          // Find bulb glass mesh material
          let bulbMat = null;
          const rec = meshRecords.find((r) => r.partKey === lcfg.mesh || r.mesh.name === lcfg.mesh);
          if (rec) bulbMat = rec.origMat;

          lightRig.push({ cfg: lcfg, pointLight: pt, haloSprite: halo, bulbMat, basePos, explodeVec });
        });

        if (!HIDE_UI) {
          els.ctrlRelay.classList.remove('hidden');
        }
        applyLightState(lightState);
      }

      // Apply initial explode if requested via URL
      applyExplode(currentExplode);
      els.sliderExplode.value = String(Math.round(currentExplode * 100));
      els.explodeVal.textContent = `${Math.round(currentExplode * 100)}%`;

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
    l.haloSprite.position.copy(pos);
  }
  if (studioGrid) {
    studioGrid.position.y = -0.92 - t * 0.72;
    studioGrid.material.opacity = 0.42 * (1.0 - t * 0.65);
  }
}

function applyLightState(state) {
  lightState = state;
  // Bitmask: bit 0 = L1, bit 1 = L2 -> 0=OFF, 1=L1, 2=L2, 3=L1+L2
  lightRig.forEach((l, idx) => {
    const isOn = Boolean((state >> idx) & 1);
    l.pointLight.intensity = isOn ? (l.cfg.intensity || 2.4) : 0.0;
    l.haloSprite.material.opacity = isOn ? 0.72 : 0.0;
    l.haloSprite.visible = isOn;
    if (l.bulbMat) {
      if (isOn) {
        l.bulbMat.emissive = new THREE.Color(l.cfg.emissive || '#ffcf70');
        l.bulbMat.emissiveIntensity = 1.9;
      } else {
        l.bulbMat.emissive = new THREE.Color(0x000000);
        l.bulbMat.emissiveIntensity = 0.0;
      }
      l.bulbMat.needsUpdate = true;
    }
  });

  document.querySelectorAll('.relay-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.state, 10) === state);
  });
}

function setXray(enabled) {
  xrayActive = enabled;
  els.btnXray.classList.toggle('active', enabled);
  for (const r of meshRecords) {
    const isBulbGlass = lightRig.some((l) => l.cfg.mesh === r.partKey);
    if (isBulbGlass) continue; // Keep light bulbs clearly visible even in X-Ray
    r.mesh.material = enabled ? r.xrayMat : r.origMat;
    r.mesh.material.needsUpdate = true;
    r.mesh.renderOrder = enabled ? 10 : 0;
    r.edgeLines.visible = enabled;
  }
}

function bindControls() {
  els.sliderExplode.addEventListener('input', () => {
    const val = parseInt(els.sliderExplode.value, 10);
    targetExplode = val / 100;
    els.explodeVal.textContent = `${val}%`;
    els.btnExplode.classList.toggle('active', val > 50);
    els.btnExplode.textContent = val > 50 ? 'CHIUDI' : 'ESPLODI';
  });

  els.btnExplode.addEventListener('click', () => {
    const goOpen = targetExplode < 0.5;
    targetExplode = goOpen ? 1.0 : 0.0;
    const pct = goOpen ? 100 : 0;
    els.sliderExplode.value = String(pct);
    els.explodeVal.textContent = `${pct}%`;
    els.btnExplode.classList.toggle('active', goOpen);
    els.btnExplode.textContent = goOpen ? 'CHIUDI' : 'ESPLODI';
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
    targetExplode = 0;
    els.sliderExplode.value = '0';
    els.explodeVal.textContent = '0%';
    els.btnExplode.classList.remove('active');
    els.btnExplode.textContent = 'ESPLODI';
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
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return; // ignore orbit drags

    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(meshRecords.map((r) => r.mesh), false);
    if (hits.length > 0) {
      const hitMesh = hits[0].object;
      const rec = meshRecords.find((r) => r.mesh === hitMesh);
      if (rec && rec.partKey && config.parts?.[rec.partKey]) {
        const meta = config.parts[rec.partKey];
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
  if (Math.abs(currentExplode - targetExplode) > 0.0005) {
    currentExplode += (targetExplode - currentExplode) * 0.12;
    applyExplode(currentExplode);
  }
  controls.update();
  renderer.render(scene, camera);
}

// Expose debug hook for automated studio captures
window.__COPERLEO_VIEWER__ = {
  setView(camPos, target, explodeVal = 0, lightVal = 3, xray = false) {
    if (!camera || !controls) return;
    camera.position.set(camPos[0], camPos[1], camPos[2]);
    controls.target.set(target[0], target[1], target[2]);
    controls.update();
    currentExplode = targetExplode = explodeVal;
    applyExplode(explodeVal);
    applyLightState(lightVal);
    setXray(xray);
    renderer.render(scene, camera);
  },
};

initCover();
