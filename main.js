// =============================================================
// STARK_OS v2.0 — PLANET MANIPULATION SYSTEM
// Cinematic Gesture-Controlled Planetary Experience
// =============================================================

// ── Canvas / DOM ────────────────────────────────────────────
let webcamElement, threeCanvas, hudCanvas, hudCtx, segCanvas, segCtx;

// ── Three.js Core ────────────────────────────────────────────
let scene, camera, renderer, composer;
let hologramPivot = null;
let activePlanetGroup = null;
let occlusionGroup = null;

// ── Particle System ──────────────────────────────────────────
let planetParticles = null;   // Main orbit/burst/gather particles
let handParticles = null;     // Particles emitting from hand

// ── MediaPipe Trackers ───────────────────────────────────────
let cameraTracker = null;
let handsTracker = null;
let faceTracker = null;
let selfieSegmentation = null;
let faceBoundingBox = null;

// ── System State ─────────────────────────────────────────────
let starkOSRunning = false;
let isHandDetected = false;
let isFirstFrame = true;

// ── Planet Library ────────────────────────────────────────────
const PLANET_LIST = [
  { key: 'earth',   emoji: '🌍', name: 'EARTH' },
  { key: 'mars',    emoji: '🔴', name: 'MARS' },
  { key: 'saturn',  emoji: '🪐', name: 'SATURN' },
  { key: 'moon',    emoji: '🌕', name: 'MOON' },
  { key: 'neptune', emoji: '🟦', name: 'NEPTUNE' },
  { key: 'sun',     emoji: '☀️', name: 'SUN' },
];
let currentPlanetIndex = 0;
let activePlanetKey = 'earth';

// ── Gesture State ─────────────────────────────────────────────
let handsData = {
  left:  { detected: false, landmarks: null, gesture: 'NONE',
           smoothedPos: new THREE.Vector3(), smoothedNormal: new THREE.Vector3(0,1,0),
           smoothedUp: new THREE.Vector3(0,1,0), smoothedPalmWidth: 0.15 },
  right: { detected: false, landmarks: null, gesture: 'NONE',
           smoothedPos: new THREE.Vector3(), smoothedNormal: new THREE.Vector3(0,1,0),
           smoothedUp: new THREE.Vector3(0,1,0), smoothedPalmWidth: 0.15 }
};

// EMA smoothing coefficients
const EMA_POS   = 0.12;
const EMA_ROT   = 0.08;
const EMA_WIDTH = 0.08;

// ── Planet Interaction State ──────────────────────────────────
let planetExists = false;
let persistentScale = 1.0;          // Never resets
let planetYaw = 0;
let planetPitch = 0;
let planetAnchorOffset = new THREE.Vector3(0, 1.4, 0);

// Scale gesture
let scaleModeActive = false;
let scaleInitialDist = 1.0;
let scaleInitialVal = 1.0;

// Rotation gesture (index point)
let prevIndexPos = null;
let indexRotActive = false;

// Swipe
let lastSwipeTime = 0;
const SWIPE_COOLDOWN = 1200;

// Burst/Reform state
let particleMode = 'orbit';  // 'orbit' | 'burst' | 'gather' | 'hand_emit'
let burstActive = false;
let gatherActive = false;
let dualFistDebounce = false;
let dualPalmDebounce = false;
let gestureDebounceTimers = {};

// Dual pinch spawn
let dualPinchHeld = false;
let dualPinchStartTime = 0;
const DUAL_PINCH_SPAWN_HOLD = 400; // ms hold before spawn

// ── Recording State ───────────────────────────────────────────
let mediaRecorder = null;
let recordedChunks = [];
let recordingActive = false;
let recordStartTime = 0;
let recordTimerInterval = null;

// ── HUD ───────────────────────────────────────────────────────
let hudPulseAlpha = 0;
let isScreenshotFlashActive = false;
let currentCrop = { x: 0, y: 0, w: 1, h: 1 };
let targetCrop  = { x: 0, y: 0, w: 1, h: 1 };

// ── Hint System ───────────────────────────────────────────────
let hintTimeout = null;
let hintFadeTimeout = null;
const HINTS = [
  'PINCH BOTH HANDS TO SUMMON',
  'SPREAD HANDS APART TO SCALE',
  'POINT INDEX TO ROTATE',
  'SWIPE OPEN PALM TO CHANGE PLANET',
  'BOTH FISTS TO BURST · BOTH PALMS TO REFORM',
];
let hintIndex = 0;

// =============================================================
// SESSION CONTROL
// =============================================================
function startStarkOS() {
  if (starkOSRunning) return;
  starkOSRunning = true;
  isFirstFrame = true;

  document.getElementById('startup-overlay').classList.add('hidden');
  document.getElementById('experience-ui').classList.remove('hidden');

  initWebcamAndTracking();
  cycleHint();
}

// =============================================================
// INITIALIZATION
// =============================================================
window.addEventListener('load', () => {
  initUI();
  initThree();
  animate();
});

function initUI() {
  webcamElement = document.getElementById('webcam');
  threeCanvas   = document.getElementById('three-canvas');
  hudCanvas     = document.getElementById('hud-canvas');
  hudCtx        = hudCanvas.getContext('2d');
  segCanvas     = document.getElementById('segmentation-canvas');
  segCtx        = segCanvas.getContext('2d');

  resizeCanvases();
  window.addEventListener('resize', resizeCanvases);
  updatePlanetLabel();
}

function resizeCanvases() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  hudCanvas.width  = w;
  hudCanvas.height = h;
  segCanvas.width  = w;
  segCanvas.height = h;
  if (renderer) {
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (composer) composer.setSize(w, h);
  }
}

// =============================================================
// THREE.JS SCENE
// =============================================================
function initThree() {
  const w = window.innerWidth, h = window.innerHeight;

  scene  = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 1000);
  camera.position.set(0, 0, 18);

  renderer = new THREE.WebGLRenderer({ canvas: threeCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(w, h);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  // Fully transparent clear so camera canvas shows through
  renderer.setClearColor(0x000000, 0);

  // Bloom post-processing
  // The EffectComposer creates an opaque internal RenderTarget by default
  // which makes the canvas solid black, hiding the camera feed.
  // Fix: pass an alpha-enabled RenderTarget to the composer.
  try {
    const renderPass = new THREE.RenderPass(scene, camera);
    const bloomPass  = new THREE.UnrealBloomPass(new THREE.Vector2(w, h), 1.2, 0.4, 0.7);
    bloomPass.threshold = 0.1;
    bloomPass.strength  = 1.2;
    bloomPass.radius    = 0.7;

    // Alpha-preserving render target
    const composerRT = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      alpha: true
    });
    composer = new THREE.EffectComposer(renderer, composerRT);
    composer.setSize(w, h);
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
  } catch(e) {
    console.warn('Bloom unavailable, using direct render:', e);
    composer = null;
  }

  // Lighting
  scene.add(new THREE.AmbientLight(0x0a1428, 3.0));
  const sunLight = new THREE.DirectionalLight(0xffffff, 3.0);
  sunLight.position.set(8, 12, 8);
  scene.add(sunLight);
  const fillLight = new THREE.PointLight(0x002244, 4, 50);
  fillLight.position.set(-6, 0, 6);
  scene.add(fillLight);

  // Hologram pivot
  hologramPivot = new THREE.Group();
  scene.add(hologramPivot);

  // Occlusion cylinders for hand depth
  occlusionGroup = new THREE.Group();
  const occMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
  for (let i = 0; i < 21; i++) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.5, 8), occMat);
    m.rotation.x = Math.PI / 2;
    occlusionGroup.add(m);
  }
  scene.add(occlusionGroup);

  // Background starfield
  initStarfield();

  // Build particle system
  buildParticleSystem();

  // Load default planet
  spawnPlanet('earth', false);
}

// =============================================================
// PLANET BUILDERS
// =============================================================
function spawnPlanet(key, animate = true) {
  activePlanetKey = key;

  if (activePlanetGroup) {
    hologramPivot.remove(activePlanetGroup);
    disposeHierarchy(activePlanetGroup);
    activePlanetGroup = null;
  }

  activePlanetGroup = new THREE.Group();
  hologramPivot.add(activePlanetGroup);
  activePlanetGroup.position.copy(planetAnchorOffset);

  switch (key) {
    case 'earth':   buildEarth();   break;
    case 'mars':    buildMars();    break;
    case 'saturn':  buildSaturn();  break;
    case 'moon':    buildMoon();    break;
    case 'neptune': buildNeptune(); break;
    case 'sun':     buildSun();     break;
  }

  planetExists = true;
  updatePlanetLabel();

  if (animate) triggerSpawnAnim();
  else { hologramPivot.visible = true; }

  setParticleMode('orbit');
}

function buildEarth() {
  const TL = new THREE.TextureLoader();
  // Local textures — no CORS issues
  const earthTex = TL.load('assets/earth-blue-marble.jpg');
  const bumpTex  = TL.load('assets/earth-topology.png');
  const waterTex = TL.load('assets/earth-water.png');

  const surf = new THREE.Mesh(
    new THREE.SphereGeometry(1.2, 64, 64),
    new THREE.MeshStandardMaterial({ map: earthTex, bumpMap: bumpTex, bumpScale: 0.06,
      roughnessMap: waterTex, roughness: 0.75, metalness: 0.05 })
  );
  activePlanetGroup.add(surf);

  // Cloud layer — try local first, gracefully skip if missing
  const cloudTex = TL.load('assets/earth-clouds.png',
    undefined, undefined,
    () => console.info('Cloud texture unavailable — skipping clouds layer')
  );
  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(1.225, 64, 64),
    new THREE.MeshStandardMaterial({ map: cloudTex, transparent: true, opacity: 0.65,
      blending: THREE.AdditiveBlending, depthWrite: false })
  );
  activePlanetGroup.add(clouds);

  // Atmosphere glow
  const atmos = buildAtmosphere(1.38, 0x1a88ff, 0.18);
  activePlanetGroup.add(atmos);

  // Energy ring
  const ring = buildEnergyRing(1.7, 0x00aaff);
  activePlanetGroup.add(ring);

  activePlanetGroup.userData.animate = (t) => {
    surf.rotation.y   = t * 0.12;
    clouds.rotation.y = t * 0.15;
    ring.rotation.z   = t * 0.3;
    ring.rotation.x   = Math.PI / 2 + Math.sin(t * 0.5) * 0.1;
    const s = 1 + Math.sin(t * 1.5) * 0.015;
    atmos.scale.set(s, s, s);
  };
}

function buildMars() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Mars base
  const grad = ctx.createLinearGradient(0, 0, 1024, 512);
  grad.addColorStop(0, '#8B2500');
  grad.addColorStop(0.3, '#c1440e');
  grad.addColorStop(0.6, '#b7410e');
  grad.addColorStop(1, '#6e1a00');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Craters and dust
  for (let i = 0; i < 3000; i++) {
    const r = Math.random();
    ctx.beginPath();
    ctx.fillStyle = r > 0.5
      ? `rgba(0,0,0,${Math.random() * 0.2})`
      : `rgba(255,120,60,${Math.random() * 0.12})`;
    const x = Math.random() * 1024, y = Math.random() * 512;
    const rad = Math.random() * 14;
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Polar caps
  ctx.fillStyle = 'rgba(240,230,220,0.85)';
  ctx.fillRect(0, 0, 1024, 18);
  ctx.fillRect(0, 494, 1024, 18);

  const marsTex = new THREE.CanvasTexture(canvas);

  const surf = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 64, 64),
    new THREE.MeshStandardMaterial({ map: marsTex, bumpMap: marsTex, bumpScale: 0.05,
      roughness: 0.9, metalness: 0.02 })
  );
  activePlanetGroup.add(surf);

  const atmos = buildAtmosphere(1.28, 0xff4400, 0.16);
  activePlanetGroup.add(atmos);

  const ring = buildEnergyRing(1.65, 0xff5522);
  activePlanetGroup.add(ring);

  activePlanetGroup.userData.animate = (t) => {
    surf.rotation.y = t * 0.1;
    ring.rotation.z = -t * 0.25;
    const s = 1 + Math.sin(t * 1.2) * 0.012;
    atmos.scale.set(s, s, s);
  };
}

function buildSaturn() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Saturn bands
  const bands = [
    '#e8c87a','#d4a843','#e8d090','#c9963c',
    '#f0d870','#c4893a','#e2c060','#dab55a'
  ];
  const bh = 256 / bands.length;
  bands.forEach((c, i) => {
    const g = ctx.createLinearGradient(0, i * bh, 0, (i+1)*bh);
    g.addColorStop(0, c);
    g.addColorStop(0.5, shadeColor(c, 15));
    g.addColorStop(1, c);
    ctx.fillStyle = g;
    ctx.fillRect(0, i * bh, 512, bh);
  });

  // Storm spots
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    ctx.ellipse(Math.random()*512, Math.random()*256, 20+Math.random()*30, 8+Math.random()*10, 0, 0, Math.PI*2);
    ctx.fillStyle = `rgba(180,130,40,${0.3+Math.random()*0.3})`;
    ctx.fill();
  }

  const saturnTex = new THREE.CanvasTexture(canvas);

  const surf = new THREE.Mesh(
    new THREE.SphereGeometry(1.1, 64, 64),
    new THREE.MeshStandardMaterial({ map: saturnTex, roughness: 0.7, metalness: 0.0 })
  );
  activePlanetGroup.add(surf);

  // Ring system
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = 512; ringCanvas.height = 8;
  const rCtx = ringCanvas.getContext('2d');
  const ringGrad = rCtx.createLinearGradient(0, 0, 512, 0);
  ringGrad.addColorStop(0, 'rgba(230,200,140,0)');
  ringGrad.addColorStop(0.1, 'rgba(230,200,140,0.5)');
  ringGrad.addColorStop(0.3, 'rgba(200,170,100,0.8)');
  ringGrad.addColorStop(0.5, 'rgba(240,220,160,0.6)');
  ringGrad.addColorStop(0.7, 'rgba(200,160,80,0.7)');
  ringGrad.addColorStop(0.9, 'rgba(220,190,120,0.4)');
  ringGrad.addColorStop(1, 'rgba(230,200,140,0)');
  rCtx.fillStyle = ringGrad;
  rCtx.fillRect(0, 0, 512, 8);
  const ringTex = new THREE.CanvasTexture(ringCanvas);

  const rings = new THREE.Mesh(
    new THREE.RingGeometry(1.5, 2.8, 128),
    new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, opacity: 0.85,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  rings.rotation.x = Math.PI / 2.2;
  activePlanetGroup.add(rings);

  const atmos = buildAtmosphere(1.2, 0xffcc55, 0.12);
  activePlanetGroup.add(atmos);

  activePlanetGroup.userData.animate = (t) => {
    surf.rotation.y   = t * 0.08;
    rings.rotation.z  = t * 0.04;
    const s = 1 + Math.sin(t * 0.8) * 0.01;
    atmos.scale.set(s, s, s);
  };
}

function buildMoon() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 1024, 512);
  bg.addColorStop(0, '#b8b0a0');
  bg.addColorStop(0.5, '#ccc4b4');
  bg.addColorStop(1, '#a09888');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 512);

  // Craters
  for (let i = 0; i < 500; i++) {
    const x = Math.random() * 1024, y = Math.random() * 512;
    const r = 4 + Math.random() * 30;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(80,72,64,${0.15 + Math.random() * 0.25})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - r * 0.2, y - r * 0.2, r * 0.85, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(200,195,185,${0.08 + Math.random() * 0.12})`;
    ctx.fill();
  }

  const moonTex = new THREE.CanvasTexture(canvas);
  const bumpTex = moonTex; // Use same as bump

  const surf = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 64, 64),
    new THREE.MeshStandardMaterial({ map: moonTex, bumpMap: bumpTex, bumpScale: 0.04,
      roughness: 0.95, metalness: 0.0 })
  );
  activePlanetGroup.add(surf);

  const glow = buildAtmosphere(1.25, 0xaaaaaa, 0.08);
  activePlanetGroup.add(glow);

  const ring = buildEnergyRing(1.6, 0xaaaaaa);
  activePlanetGroup.add(ring);

  activePlanetGroup.userData.animate = (t) => {
    surf.rotation.y = t * 0.06;
    ring.rotation.z = t * 0.2;
  };
}

function buildNeptune() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#0a1a6e');
  bg.addColorStop(0.3, '#1030aa');
  bg.addColorStop(0.5, '#0a2090');
  bg.addColorStop(0.7, '#082070');
  bg.addColorStop(1, '#041050');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 256);

  // Storm bands
  for (let i = 0; i < 8; i++) {
    const y = (i / 8) * 256;
    ctx.beginPath();
    ctx.fillStyle = `rgba(20,60,180,${0.3 + Math.random() * 0.3})`;
    ctx.fillRect(0, y, 512, 12 + Math.random() * 16);
  }

  // Great Dark Spot
  ctx.beginPath();
  ctx.ellipse(200, 130, 50, 30, -0.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(2, 8, 50, 0.7)';
  ctx.fill();

  const neptuneTex = new THREE.CanvasTexture(canvas);

  const surf = new THREE.Mesh(
    new THREE.SphereGeometry(1.18, 64, 64),
    new THREE.MeshStandardMaterial({ map: neptuneTex, roughness: 0.6, metalness: 0.0 })
  );
  activePlanetGroup.add(surf);

  const atmos = buildAtmosphere(1.3, 0x2244ff, 0.22);
  activePlanetGroup.add(atmos);

  const ring = buildEnergyRing(1.7, 0x2266ff);
  activePlanetGroup.add(ring);

  activePlanetGroup.userData.animate = (t) => {
    surf.rotation.y = t * 0.18;
    ring.rotation.z = -t * 0.4;
    const s = 1 + Math.sin(t * 2.0) * 0.02;
    atmos.scale.set(s, s, s);
  };
}

function buildSun() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createRadialGradient(256, 128, 0, 256, 128, 256);
  bg.addColorStop(0, '#fff7a0');
  bg.addColorStop(0.3, '#ffcc00');
  bg.addColorStop(0.6, '#ff8800');
  bg.addColorStop(0.85, '#ff4400');
  bg.addColorStop(1, '#cc1100');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 256);

  // Granulation noise
  for (let i = 0; i < 5000; i++) {
    const x = Math.random() * 512, y = Math.random() * 256;
    const r = 2 + Math.random() * 8;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,200,0,${0.08 + Math.random() * 0.15})`;
    ctx.fill();
  }

  const sunTex = new THREE.CanvasTexture(canvas);

  const surf = new THREE.Mesh(
    new THREE.SphereGeometry(1.2, 64, 64),
    new THREE.MeshStandardMaterial({ map: sunTex, emissiveMap: sunTex,
      emissive: new THREE.Color(0xff6600), emissiveIntensity: 0.8,
      roughness: 1.0, metalness: 0.0 })
  );
  activePlanetGroup.add(surf);

  // Corona layers
  const corona1 = buildAtmosphere(1.4, 0xff8800, 0.25);
  const corona2 = buildAtmosphere(1.65, 0xff4400, 0.12);
  const corona3 = buildAtmosphere(1.95, 0xff2200, 0.06);
  activePlanetGroup.add(corona1);
  activePlanetGroup.add(corona2);
  activePlanetGroup.add(corona3);

  activePlanetGroup.userData.animate = (t) => {
    surf.rotation.y = t * 0.05;
    const s1 = 1 + Math.sin(t * 1.2) * 0.03;
    const s2 = 1 + Math.sin(t * 0.7 + 1) * 0.05;
    const s3 = 1 + Math.sin(t * 0.5 + 2) * 0.07;
    corona1.scale.set(s1,s1,s1);
    corona2.scale.set(s2,s2,s2);
    corona3.scale.set(s3,s3,s3);
  };
}

// ── Planet helpers ────────────────────────────────────────────
function buildAtmosphere(radius, color, opacity) {
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 64, 64), mat);
  return mesh;
}

function buildEnergyRing(radius, color) {
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 0.04, 64), mat);
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

function shadeColor(hex, pct) {
  const num = parseInt(hex.replace('#',''), 16);
  const r = Math.min(255, (num >> 16) + pct);
  const g = Math.min(255, ((num >> 8) & 0xff) + pct);
  const b = Math.min(255, (num & 0xff) + pct);
  return `rgb(${r},${g},${b})`;
}

function disposeHierarchy(obj) {
  obj.traverse(child => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
      else child.material.dispose();
    }
  });
}

// =============================================================
// PARTICLE SYSTEM (Planet Energy)
// =============================================================
const PARTICLE_COUNT = 600;

function buildParticleSystem() {
  // Create sprite texture
  const spriteCanvas = document.createElement('canvas');
  spriteCanvas.width = spriteCanvas.height = 32;
  const sCtx = spriteCanvas.getContext('2d');
  const grad = sCtx.createRadialGradient(16,16,0, 16,16,16);
  grad.addColorStop(0, 'rgba(120,220,255,1)');
  grad.addColorStop(0.4, 'rgba(60,180,255,0.7)');
  grad.addColorStop(1, 'rgba(0,100,255,0)');
  sCtx.fillStyle = grad;
  sCtx.fillRect(0,0,32,32);
  const spriteTex = new THREE.CanvasTexture(spriteCanvas);

  const geom = new THREE.BufferGeometry();
  const positions = new Float32Array(PARTICLE_COUNT * 3);
  const orbitData = []; // { theta, phi, radius, speed, phase }

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi   = Math.acos(2 * Math.random() - 1);
    const r     = 1.4 + Math.random() * 0.8;
    orbitData.push({ theta, phi, radius: r, speed: 0.3 + Math.random() * 0.7, phase: Math.random() * Math.PI * 2 });
    positions[i*3]   = Math.sin(phi) * Math.cos(theta) * r;
    positions[i*3+1] = Math.cos(phi) * r;
    positions[i*3+2] = Math.sin(phi) * Math.sin(theta) * r;
  }

  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    size: 0.06,
    map: spriteTex,
    transparent: true,
    opacity: 0.7,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true
  });

  planetParticles = new THREE.Points(geom, mat);
  planetParticles.userData = { orbitData, velocities: new Array(PARTICLE_COUNT).fill(null).map(() => new THREE.Vector3()), burstOrigins: [] };
  planetParticles.visible = false;
  scene.add(planetParticles);
}

function setParticleMode(mode) {
  particleMode = mode;
  if (!planetParticles) return;

  if (mode === 'orbit') {
    planetParticles.visible = planetExists;
    planetParticles.material.opacity = 0.6;
  } else if (mode === 'burst') {
    planetParticles.visible = true;
    // Give each particle an outward velocity
    const pos = planetParticles.geometry.attributes.position.array;
    const pivotPos = hologramPivot.position;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const wx = pos[i*3];
      const wy = pos[i*3+1];
      const wz = pos[i*3+2];
      const len = Math.sqrt(wx*wx + wy*wy + wz*wz) || 1;
      const speed = 0.08 + Math.random() * 0.15;
      planetParticles.userData.velocities[i].set(
        (wx/len) * speed,
        (wy/len) * speed + (Math.random() - 0.5) * 0.05,
        (wz/len) * speed
      );
    }
  } else if (mode === 'gather') {
    planetParticles.visible = true;
    // Particles converge back toward center
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      planetParticles.userData.velocities[i].set(0,0,0);
    }
  } else if (mode === 'hand_emit') {
    planetParticles.visible = true;
  }
}

function updateParticles(time) {
  if (!planetParticles) return;
  const pos = planetParticles.geometry.attributes.position.array;
  const { orbitData, velocities } = planetParticles.userData;

  // Get pivot world pos for gather target
  const pivotPos = new THREE.Vector3();
  if (hologramPivot) hologramPivot.getWorldPosition(pivotPos);

  if (particleMode === 'orbit') {
    const planetScale = hologramPivot ? hologramPivot.scale.x : 1;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const d = orbitData[i];
      d.theta += d.speed * 0.008;
      const r = (d.radius * planetScale) * 1.15;
      const phi = d.phi + Math.sin(time * 0.3 + d.phase) * 0.15;
      pos[i*3]   = Math.sin(phi) * Math.cos(d.theta) * r + pivotPos.x;
      pos[i*3+1] = Math.cos(phi) * r + pivotPos.y;
      pos[i*3+2] = Math.sin(phi) * Math.sin(d.theta) * r + pivotPos.z;
    }
    planetParticles.material.opacity = 0.55;

  } else if (particleMode === 'burst') {
    let allFar = true;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      pos[i*3]   += velocities[i].x;
      pos[i*3+1] += velocities[i].y;
      pos[i*3+2] += velocities[i].z;
      velocities[i].y -= 0.001; // slight gravity
      const dx = pos[i*3] - pivotPos.x;
      const dy = pos[i*3+1] - pivotPos.y;
      const dz = pos[i*3+2] - pivotPos.z;
      if (Math.sqrt(dx*dx+dy*dy+dz*dz) < 8) allFar = false;
    }
    planetParticles.material.opacity = Math.max(0.1, planetParticles.material.opacity - 0.003);

  } else if (particleMode === 'gather') {
    let allClose = true;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const dx = pivotPos.x - pos[i*3];
      const dy = pivotPos.y - pos[i*3+1];
      const dz = pivotPos.z - pos[i*3+2];
      const dist = Math.sqrt(dx*dx+dy*dy+dz*dz);
      if (dist > 0.15) {
        allClose = false;
        const speed = 0.06;
        pos[i*3]   += (dx/dist) * speed;
        pos[i*3+1] += (dy/dist) * speed;
        pos[i*3+2] += (dz/dist) * speed;
      } else {
        const d = orbitData[i];
        d.theta += d.speed * 0.008;
        const r = d.radius * 1.2;
        pos[i*3]   = Math.sin(d.phi)*Math.cos(d.theta)*r + pivotPos.x;
        pos[i*3+1] = Math.cos(d.phi)*r + pivotPos.y;
        pos[i*3+2] = Math.sin(d.phi)*Math.sin(d.theta)*r + pivotPos.z;
      }
    }
    planetParticles.material.opacity = Math.min(0.6, planetParticles.material.opacity + 0.02);
    if (allClose) {
      setParticleMode('orbit');
    }
  } else if (particleMode === 'hand_emit') {
    // Particles stream from anchor hand toward planet
    const handPos = hologramPivot.position.clone();
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const d = orbitData[i];
      d.theta += d.speed * 0.012;
      const gather = Math.min(1, (time % 3) / 3);
      const rx = (Math.random()-0.5) * 2;
      const ry = (Math.random()-0.5) * 2;
      const rz = (Math.random()-0.5) * 2;
      pos[i*3]   = handPos.x + rx * (1 - gather) * 1.0 + Math.sin(d.phi)*Math.cos(d.theta)*d.radius*gather;
      pos[i*3+1] = handPos.y + ry * (1 - gather) * 1.0 + Math.cos(d.phi)*d.radius*gather;
      pos[i*3+2] = handPos.z + rz * (1 - gather) * 1.0 + Math.sin(d.phi)*Math.sin(d.theta)*d.radius*gather;
    }
    planetParticles.material.opacity = 0.5 + Math.sin(time * 3) * 0.1;
  }

  planetParticles.geometry.attributes.position.needsUpdate = true;
}

// =============================================================
// WEBCAM & MEDIAPIPE
// =============================================================
// Always show raw camera feed (face + background both visible)
// so it looks like the reference image.
function initWebcamAndTracking() {
  navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: 'user' }, audio: true })
    .then(stream => {
      webcamElement.srcObject = stream;
      webcamElement.onloadedmetadata = () => {
        webcamElement.play();
        startMediaPipeHands();   // hands = skeleton + gesture control
        startFaceDetection();    // face = lock box HUD
      };
    })
    .catch(err => {
      console.error('Camera error:', err);
      // Fallback: no camera — still show planet
      isHandDetected = true;
      hologramPivot.position.set(0, -0.5, 0);
      hologramPivot.visible = true;
    });
}

// Selfie segmentation — only used when AR Showcase mode is active
function startSelfieSegmentation() {
  if (typeof SelfieSegmentation === 'undefined') {
    console.warn('SelfieSegmentation not available');
    return;
  }
  if (selfieSegmentation) return; // already running
  const seg = new SelfieSegmentation({
    locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${f}`
  });
  seg.setOptions({ modelSelection: 1, selfieMode: true });
  seg.onResults(onSegmentationResults);
  selfieSegmentation = seg;
  segCanvas.classList.add('seg-active');
}

function stopSelfieSegmentation() {
  selfieSegmentation = null;
  segCanvas.classList.remove('seg-active');
}

function onSegmentationResults(results) {
  if (!starkOSRunning) return;
  const w = segCanvas.width, h = segCanvas.height;
  segCtx.clearRect(0, 0, w, h);
  segCtx.save();
  segCtx.filter = 'blur(5px)';
  segCtx.drawImage(results.segmentationMask, 0, 0, w, h);
  segCtx.filter = 'none';
  segCtx.globalCompositeOperation = 'source-in';
  segCtx.drawImage(results.image, 0, 0, w, h);
  segCtx.restore();
  segCtx.globalCompositeOperation = 'source-over';
}

function startMediaPipeHands() {
  const hands = new Hands({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}` });
  hands.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.65, minTrackingConfidence: 0.6 });
  hands.onResults(onHandResults);

  let processing = false;
  const camHelper = new Camera(webcamElement, {
    onFrame: async () => {
      if (!starkOSRunning || processing) return;
      processing = true;
      try {
        // If showcase mode uses segmentation, run that; otherwise raw feed
        if (selfieSegmentation) {
          await selfieSegmentation.send({ image: webcamElement });
        } else {
          drawRawCameraFeed();
        }
        await hands.send({ image: webcamElement });
        if (faceTracker) await faceTracker.send({ image: webcamElement });
      } catch(e) {
        console.error('MP frame error:', e);
      } finally { processing = false; }
    },
    width: 1280, height: 720
  });
  camHelper.start();
  cameraTracker = camHelper;
  handsTracker = hands;
}

// Face confidence counter (cinematic — rises while face is locked)
let faceConfidence = 0;
let faceConfidenceTarget = 0;

function startFaceDetection() {
  const fd = new FaceDetection({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/face_detection/${f}` });
  fd.setOptions({ model: 'short', minDetectionConfidence: 0.5 });
  fd.onResults(r => {
    if (r.detections && r.detections.length > 0) {
      faceBoundingBox = r.detections[0].boundingBox;
      // Drive confidence toward 100 while face is locked
      faceConfidenceTarget = 72 + Math.round(r.detections[0].score?.[0] * 28 || 24);
    } else {
      faceBoundingBox = null;
      faceConfidenceTarget = 0;
    }
  });
  faceTracker = fd;
}

// Raw mirrored camera feed — full frame with background visible
function drawRawCameraFeed() {
  if (!starkOSRunning) return;
  const w = segCanvas.width, h = segCanvas.height;
  segCtx.clearRect(0, 0, w, h);
  segCtx.save();
  segCtx.translate(w, 0);
  segCtx.scale(-1, 1);
  segCtx.drawImage(webcamElement, 0, 0, w, h);
  segCtx.restore();
}

// =============================================================
// HAND RESULTS & TRANSFORMS
// =============================================================
function onHandResults(results) {
  if (!starkOSRunning) return;

  handsData.left.detected  = false;
  handsData.right.detected = false;

  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    isHandDetected = true;

    for (let i = 0; i < results.multiHandLandmarks.length; i++) {
      const lm  = results.multiHandLandmarks[i];
      const mp  = results.multiHandedness[i].label;  // 'Left' or 'Right' (MediaPipe mirrored)
      const key = mp === 'Left' ? 'right' : 'left';  // flip for user perspective
      handsData[key].detected  = true;
      handsData[key].landmarks = lm;
      handsData[key].gesture   = StarkOSGestureEngine.classifyHand(lm, key);
    }

    document.getElementById('hand-guide').classList.add('hidden');
    hologramPivot.visible = true;
    processHandTransforms();
    processGestures();

  } else {
    isHandDetected = false;
    document.getElementById('hand-guide').classList.remove('hidden');
    if (!planetExists) hologramPivot.visible = false;
  }
}

function processHandTransforms() {
  // Use first detected hand as anchor
  let anchor = handsData.left.detected ? handsData.left : handsData.right.detected ? handsData.right : null;
  if (!anchor) return;

  const lm = anchor.landmarks;
  const wrist = lm[0], ib = lm[5], mb = lm[9], pb = lm[17];

  const rawCX = (wrist.x + ib.x + mb.x + pb.x) / 4;
  const rawCY = (wrist.y + ib.y + mb.y + pb.y) / 4;

  // Project to 3D
  const ndcX = (1.0 - rawCX) * 2 - 1;
  const ndcY = -rawCY * 2 + 1;
  const handDist = Math.sqrt(Math.pow(ib.x - wrist.x, 2) + Math.pow(ib.y - wrist.y, 2));
  const targetZ  = Math.max(8, Math.min(22, 1.8 / (handDist || 0.1)));

  const vec = new THREE.Vector3(ndcX, ndcY, 0.5);
  vec.unproject(camera);
  const dir = vec.sub(camera.position).normalize();
  const targetPos = camera.position.clone().add(dir.multiplyScalar(targetZ));

  // Palm width
  const palmW = Math.sqrt(Math.pow(ib.x-pb.x,2)+Math.pow(ib.y-pb.y,2));

  if (isFirstFrame) {
    anchor.smoothedPos.copy(targetPos);
    anchor.smoothedPalmWidth = palmW;
    isFirstFrame = false;
  } else {
    anchor.smoothedPos.lerp(targetPos, EMA_POS);
    anchor.smoothedPalmWidth = EMA_WIDTH * palmW + (1 - EMA_WIDTH) * anchor.smoothedPalmWidth;
  }

  hologramPivot.position.copy(anchor.smoothedPos);

  // Update occlusion meshes
  if (occlusionGroup && anchor.landmarks) {
    anchor.landmarks.forEach((pt, idx) => {
      if (idx >= 21) return;
      const m = occlusionGroup.children[idx];
      const lx = (1-pt.x)*2-1, ly = -pt.y*2+1;
      const v = new THREE.Vector3(lx, ly, 0.5);
      v.unproject(camera);
      const d2 = v.sub(camera.position).normalize();
      m.position.copy(camera.position.clone().add(d2.multiplyScalar(targetZ - 0.4)));
      m.scale.setScalar(anchor.smoothedPalmWidth * 1.8);
    });
  }

  // Scale (persistent, only from gesture system)
  hologramPivot.scale.setScalar(persistentScale);

  // Clamp scale so planet doesn't cover face
  if (faceBoundingBox) {
    const distToFaceY = Math.abs(rawCY - faceBoundingBox.yCenter);
    if (distToFaceY < 0.2 && persistentScale > 1.5) {
      hologramPivot.scale.setScalar(persistentScale * 0.7);
    }
  }

  // Planet position locked above palm
  if (activePlanetGroup) {
    activePlanetGroup.position.set(0, 1.4, 0);
    activePlanetGroup.rotation.y = planetYaw;
    activePlanetGroup.rotation.x = planetPitch;
  }
}

// =============================================================
// GESTURE ROUTING — 5 GESTURES + REBUILD
// =============================================================
function processGestures() {
  const lG = handsData.left.gesture;
  const rG = handsData.right.gesture;
  const leftDet  = handsData.left.detected;
  const rightDet = handsData.right.detected;
  const now = performance.now();

  // ── GESTURE 5: DUAL FIST → Burst ──────────────────────────
  if (StarkOSGestureEngine.isDualFist(handsData)) {
    if (!dualFistDebounce && planetExists && !burstActive) {
      dualFistDebounce = true;
      triggerBurst();
    }
  } else {
    dualFistDebounce = false;
  }

  // ── GESTURE 6: DUAL OPEN PALM → Reform ────────────────────
  if (StarkOSGestureEngine.isDualOpenPalm(handsData)) {
    if (!dualPalmDebounce && !planetExists && !gatherActive) {
      dualPalmDebounce = true;
      triggerReform();
    }
  } else {
    dualPalmDebounce = false;
  }

  // ── GESTURE 1: DUAL PINCH → Spawn planet ──────────────────
  if (StarkOSGestureEngine.isDualPinch(handsData)) {
    if (!dualPinchHeld) {
      dualPinchHeld = true;
      dualPinchStartTime = now;
      setParticleMode('hand_emit');
      setHint('HOLD TO SUMMON...');
    } else if (!planetExists && !burstActive && !gatherActive) {
      const held = now - dualPinchStartTime;
      if (held > DUAL_PINCH_SPAWN_HOLD) {
        triggerSpawnFromPinch();
      }
    }

    // ── GESTURE 2: DUAL PINCH SPREAD → Scale ──────────────────
    if (planetExists) {
      const dist = handsData.left.smoothedPos.distanceTo(handsData.right.smoothedPos);
      if (!scaleModeActive) {
        scaleModeActive  = true;
        scaleInitialDist = dist || 1;
        scaleInitialVal  = persistentScale;
      } else {
        const ratio = dist / scaleInitialDist;
        persistentScale = Math.max(0.3, Math.min(3.0, scaleInitialVal * ratio));
      }
    }

  } else {
    dualPinchHeld   = false;
    scaleModeActive = false;
    if (particleMode === 'hand_emit' && planetExists) setParticleMode('orbit');
  }

  // ── GESTURE 3: INDEX POINT → Rotate ───────────────────────
  const anchor = handsData.left.detected ? handsData.left : handsData.right;
  const indexGesture = leftDet ? lG : rightDet ? rG : 'NONE';
  if (indexGesture === 'INDEX_POINT' && planetExists && anchor.landmarks) {
    const indexTip = anchor.landmarks[8];
    if (prevIndexPos) {
      const dx = indexTip.x - prevIndexPos.x;
      const dy = indexTip.y - prevIndexPos.y;
      planetYaw   -= dx * 8.0;
      planetPitch += dy * 5.0;
      planetPitch  = Math.max(-Math.PI/2, Math.min(Math.PI/2, planetPitch));
    }
    prevIndexPos = { x: indexTip.x, y: indexTip.y };
    indexRotActive = true;
  } else {
    prevIndexPos   = null;
    indexRotActive = false;
  }

  // ── GESTURE 4: SWIPE → Change planet ──────────────────────
  if (now - lastSwipeTime > SWIPE_COOLDOWN) {
    const swipeGesture = lG === 'SWIPE_LEFT' || rG === 'SWIPE_LEFT' ? 'SWIPE_LEFT'
                       : lG === 'SWIPE_RIGHT' || rG === 'SWIPE_RIGHT' ? 'SWIPE_RIGHT'
                       : null;
    if (swipeGesture) {
      lastSwipeTime = now;
      if (swipeGesture === 'SWIPE_RIGHT') {
        currentPlanetIndex = (currentPlanetIndex + 1) % PLANET_LIST.length;
      } else {
        currentPlanetIndex = (currentPlanetIndex - 1 + PLANET_LIST.length) % PLANET_LIST.length;
      }
      switchPlanetWithTransition(PLANET_LIST[currentPlanetIndex].key);
    }
  }
}

// =============================================================
// PLANET TRANSITIONS
// =============================================================
function triggerSpawnFromPinch() {
  if (planetExists || gatherActive) return;
  setParticleMode('gather');
  gatherActive = true;
  setHint('SUMMONING...');

  setTimeout(() => {
    spawnPlanet(PLANET_LIST[currentPlanetIndex].key, true);
    gatherActive = false;
  }, 900);
}

function switchPlanetWithTransition(key) {
  setHint('SWITCHING PLANET...');

  // Quick dissolve
  if (activePlanetGroup) {
    let opacity = 1;
    const interval = setInterval(() => {
      opacity -= 0.08;
      if (activePlanetGroup) {
        activePlanetGroup.traverse(c => {
          if (c.material) {
            c.material.opacity = Math.max(0, opacity);
            c.material.transparent = true;
          }
        });
      }
      if (opacity <= 0) {
        clearInterval(interval);
        spawnPlanet(key, true);
      }
    }, 16);
  } else {
    spawnPlanet(key, true);
  }
}

function triggerBurst() {
  if (!planetExists) return;
  burstActive = true;
  setHint('💥 BURST');

  setParticleMode('burst');

  // Hide planet
  setTimeout(() => {
    if (activePlanetGroup) {
      activePlanetGroup.traverse(c => {
        if (c.material) { c.material.opacity = 0; c.material.transparent = true; }
      });
    }
    planetExists = false;
    burstActive  = false;
    setHint('BOTH PALMS TO REFORM');
  }, 600);
}

function triggerReform() {
  if (planetExists || gatherActive) return;
  gatherActive = true;
  setHint('✨ REFORMING...');

  setParticleMode('gather');

  setTimeout(() => {
    spawnPlanet(PLANET_LIST[currentPlanetIndex].key, true);
    gatherActive = false;
    setHint('');
  }, 1100);
}

function triggerSpawnAnim() {
  if (!activePlanetGroup) return;
  hudPulseAlpha = 1.0;

  activePlanetGroup.scale.set(0.01, 0.01, 0.01);
  activePlanetGroup.visible = true;

  activePlanetGroup.traverse(c => {
    if (c.isMesh && c.material) {
      c.userData._origOpacity = c.material.opacity;
      c.material.opacity = 0;
      c.material.transparent = true;
    }
  });

  let t = 0;
  const iv = setInterval(() => {
    if (!starkOSRunning || !activePlanetGroup) { clearInterval(iv); return; }
    t += 0.025;
    if (t >= 1) { t = 1; clearInterval(iv); }
    const ease = 1 - Math.pow(2, -10 * t);
    const s = 0.01 + ease * 0.99;
    activePlanetGroup.scale.set(s, s, s);
    activePlanetGroup.traverse(c => {
      if (c.isMesh && c.material && c.userData._origOpacity !== undefined) {
        c.material.opacity = ease * c.userData._origOpacity;
      }
    });
  }, 16);
}

// =============================================================
// HUD DRAWING — Hand Skeleton + Gesture Labels + Glow
// =============================================================

// MediaPipe hand connection map
const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],          // thumb
  [0,5],[5,6],[6,7],[7,8],          // index
  [0,9],[9,10],[10,11],[11,12],     // middle
  [0,13],[13,14],[14,15],[15,16],   // ring
  [0,17],[17,18],[18,19],[19,20],   // pinky
  [5,9],[9,13],[13,17]              // palm knuckles
];

// Gesture → display label + color
const GESTURE_DISPLAY = {
  PINCH:       { label: 'PINCH ✊',      color: '#00e5ff' },
  FIST:        { label: 'FIST 👊',       color: '#ff2060' },
  OPEN_PALM:   { label: 'OPEN PALM 🖐',  color: '#00ff88' },
  INDEX_POINT: { label: 'POINT ☝️',      color: '#ffcc00' },
  SWIPE_LEFT:  { label: 'SWIPE LEFT ←',  color: '#aa88ff' },
  SWIPE_RIGHT: { label: 'SWIPE RIGHT →', color: '#aa88ff' },
  PEACE_SIGN:  { label: 'PEACE ✌️',      color: '#00ffcc' },
  THUMBS_UP:   { label: 'THUMBS UP 👍',  color: '#ffaa00' },
};

function drawHandSkeleton(lm, gesture, color, w, h) {
  // ── Connections (bones) ───────────────────────────────────
  hudCtx.lineWidth = 2.2;
  HAND_CONNECTIONS.forEach(([a, b]) => {
    const ax = (1 - lm[a].x) * w, ay = lm[a].y * h;
    const bx = (1 - lm[b].x) * w, by = lm[b].y * h;
    const grad = hudCtx.createLinearGradient(ax, ay, bx, by);
    grad.addColorStop(0, `${color}cc`);
    grad.addColorStop(1, `${color}66`);
    hudCtx.strokeStyle = grad;
    hudCtx.beginPath();
    hudCtx.moveTo(ax, ay);
    hudCtx.lineTo(bx, by);
    hudCtx.stroke();
  });

  // ── Joint dots ────────────────────────────────────────────
  lm.forEach((pt, i) => {
    const px = (1 - pt.x) * w, py = pt.y * h;
    const isWrist = i === 0;
    const isTip   = [4, 8, 12, 16, 20].includes(i);
    const r = isWrist ? 5 : isTip ? 4 : 2.8;

    // Glow backdrop
    const glow = hudCtx.createRadialGradient(px, py, 0, px, py, r * 3);
    glow.addColorStop(0, `${color}55`);
    glow.addColorStop(1, `${color}00`);
    hudCtx.fillStyle = glow;
    hudCtx.beginPath();
    hudCtx.arc(px, py, r * 3, 0, Math.PI * 2);
    hudCtx.fill();

    // Solid dot
    hudCtx.beginPath();
    hudCtx.arc(px, py, r, 0, Math.PI * 2);
    hudCtx.fillStyle = isWrist ? '#ffffff' : color;
    hudCtx.fill();
  });

  // ── Gesture label near wrist ──────────────────────────────
  const disp = GESTURE_DISPLAY[gesture];
  if (disp) {
    const wristX = (1 - lm[0].x) * w;
    const wristY = lm[0].y * h + 28;
    hudCtx.save();
    hudCtx.font = '700 11px Orbitron, sans-serif';
    hudCtx.textAlign = 'center';
    // Background pill
    const txtW = hudCtx.measureText(disp.label).width;
    hudCtx.fillStyle = 'rgba(2, 5, 8, 0.7)';
    const pill = { x: wristX - txtW/2 - 10, y: wristY - 14, w: txtW + 20, h: 22, r: 11 };
    hudCtx.beginPath();
    hudCtx.roundRect(pill.x, pill.y, pill.w, pill.h, pill.r);
    hudCtx.fill();
    // Label text
    hudCtx.fillStyle = disp.color;
    hudCtx.shadowColor  = disp.color;
    hudCtx.shadowBlur   = 8;
    hudCtx.fillText(disp.label, wristX, wristY);
    hudCtx.restore();
  }
}

function drawHUD(time) {
  const w = hudCanvas.width, h = hudCanvas.height;
  hudCtx.clearRect(0, 0, w, h);

  if (isHandDetected) {
    ['left', 'right'].forEach((side, idx) => {
      const hand = handsData[side];
      if (!hand.detected || !hand.landmarks) return;
      const lm = hand.landmarks;

      // Pick a color per side: left = cyan, right = magenta-pink
      const skeletonColor = side === 'left' ? '#00e5ff' : '#ff5599';

      // ── Palm glow aura ──────────────────────────────────────
      const palm = lm[9];
      const px = (1 - palm.x) * w, py = palm.y * h;
      const glowR = 90 + Math.sin(time * 3 + idx) * 10;
      const aura = hudCtx.createRadialGradient(px, py, 0, px, py, glowR);
      aura.addColorStop(0, `${skeletonColor}28`);
      aura.addColorStop(1, `${skeletonColor}00`);
      hudCtx.fillStyle = aura;
      hudCtx.beginPath();
      hudCtx.arc(px, py, glowR, 0, Math.PI * 2);
      hudCtx.fill();

      // ── Hand skeleton ───────────────────────────────────────
      drawHandSkeleton(lm, hand.gesture, skeletonColor, w, h);

      // ── Pinch beam: line between thumb tip ↔ index tip ─────
      if (hand.gesture === 'PINCH') {
        const t4 = lm[4], t8 = lm[8];
        const x4 = (1 - t4.x) * w, y4 = t4.y * h;
        const x8 = (1 - t8.x) * w, y8 = t8.y * h;
        const pinchGrad = hudCtx.createLinearGradient(x4, y4, x8, y8);
        pinchGrad.addColorStop(0, '#00e5ffdd');
        pinchGrad.addColorStop(0.5, '#ffffff');
        pinchGrad.addColorStop(1, '#00e5ffdd');
        hudCtx.strokeStyle = pinchGrad;
        hudCtx.lineWidth = 3;
        hudCtx.beginPath();
        hudCtx.moveTo(x4, y4);
        hudCtx.lineTo(x8, y8);
        hudCtx.stroke();
        // Spark circle at pinch point
        const mx = (x4 + x8) / 2, my = (y4 + y8) / 2;
        const spark = hudCtx.createRadialGradient(mx, my, 0, mx, my, 18);
        spark.addColorStop(0, `rgba(255,255,255,${0.7 + Math.sin(time*10)*0.2})`);
        spark.addColorStop(1, 'rgba(0,229,255,0)');
        hudCtx.fillStyle = spark;
        hudCtx.beginPath();
        hudCtx.arc(mx, my, 18, 0, Math.PI * 2);
        hudCtx.fill();
      }

      // ── Index point: ray from fingertip ────────────────────
      if (hand.gesture === 'INDEX_POINT') {
        const tip  = lm[8], base = lm[5];
        const tx = (1 - tip.x)  * w, ty  = tip.y  * h;
        const bx = (1 - base.x) * w, by_ = base.y * h;
        const dx = tx - bx, dy = ty - by_;
        const len = Math.sqrt(dx*dx + dy*dy) || 1;
        const ex = tx + (dx/len) * 120, ey = ty + (dy/len) * 120;
        const ray = hudCtx.createLinearGradient(tx, ty, ex, ey);
        ray.addColorStop(0, '#ffcc00cc');
        ray.addColorStop(1, '#ffcc0000');
        hudCtx.strokeStyle = ray;
        hudCtx.lineWidth = 2;
        hudCtx.setLineDash([6, 4]);
        hudCtx.beginPath();
        hudCtx.moveTo(tx, ty);
        hudCtx.lineTo(ex, ey);
        hudCtx.stroke();
        hudCtx.setLineDash([]);
      }
    });
  }

  // ── Face lock box ─────────────────────────────────────
  drawFaceLockBox(time, w, h);

  // ── Spawn pulse border ─────────────────────────────────────
  if (hudPulseAlpha > 0.01) {
    hudCtx.strokeStyle = `rgba(0,229,255,${hudPulseAlpha})`;
    hudCtx.lineWidth = 6;
    hudCtx.strokeRect(30, 30, w - 60, h - 60);
    hudPulseAlpha -= 0.025;
  }
}

// =============================================================
// FACE LOCK BOX
// Pink scanning corner brackets + TARGET LOCKED HUD text
// Matches the reference image exactly
// =============================================================
function drawFaceLockBox(time, w, h) {
  if (!faceBoundingBox) {
    faceConfidence = Math.max(0, faceConfidence - 1.5);
    return;
  }
  // EMA-smooth confidence so it rises cinematically
  faceConfidence += (faceConfidenceTarget - faceConfidence) * 0.04;

  const fb = faceBoundingBox;
  // MediaPipe face coords are non-mirrored; camera feed IS mirrored so flip X
  const cx = (1 - fb.xCenter) * w;
  const cy = fb.yCenter * h;
  const bw = fb.width  * w;
  const bh = fb.height * h;

  const padX = bw * 0.35, padY = bh * 0.45;
  const rx = cx - bw/2 - padX;
  const ry = cy - bh/2 - padY;
  const rw = bw + padX * 2;
  const rh = bh + padY * 2;
  const cs = Math.min(rw, rh) * 0.22;

  const pulse = 0.75 + Math.sin(time * 5) * 0.25;
  const pink  = `rgba(255, 30, 110, ${pulse})`;

  hudCtx.save();
  hudCtx.lineWidth = 2.5;
  hudCtx.strokeStyle = pink;
  hudCtx.lineCap = "square";

  // Four corner brackets
  hudCtx.beginPath();
  hudCtx.moveTo(rx, ry + cs); hudCtx.lineTo(rx, ry); hudCtx.lineTo(rx + cs, ry);
  hudCtx.stroke();
  hudCtx.beginPath();
  hudCtx.moveTo(rx + rw - cs, ry); hudCtx.lineTo(rx + rw, ry); hudCtx.lineTo(rx + rw, ry + cs);
  hudCtx.stroke();
  hudCtx.beginPath();
  hudCtx.moveTo(rx, ry + rh - cs); hudCtx.lineTo(rx, ry + rh); hudCtx.lineTo(rx + cs, ry + rh);
  hudCtx.stroke();
  hudCtx.beginPath();
  hudCtx.moveTo(rx + rw - cs, ry + rh); hudCtx.lineTo(rx + rw, ry + rh); hudCtx.lineTo(rx + rw, ry + rh - cs);
  hudCtx.stroke();

  // Faint dashed full rect
  hudCtx.strokeStyle = "rgba(255, 30, 110, 0.15)";
  hudCtx.lineWidth = 1;
  hudCtx.setLineDash([4, 7]);
  hudCtx.strokeRect(rx, ry, rw, rh);
  hudCtx.setLineDash([]);

  // Animated scan line sweeping down the box
  const scanY = ry + ((time * 0.55) % 1) * rh;
  const sg = hudCtx.createLinearGradient(rx, scanY, rx + rw, scanY);
  sg.addColorStop(0,    "rgba(255,30,110,0)");
  sg.addColorStop(0.35, `rgba(255,80,140,${0.5 * pulse})`);
  sg.addColorStop(0.65, `rgba(255,80,140,${0.5 * pulse})`);
  sg.addColorStop(1,    "rgba(255,30,110,0)");
  hudCtx.strokeStyle = sg;
  hudCtx.lineWidth = 1.5;
  hudCtx.beginPath();
  hudCtx.moveTo(rx, scanY); hudCtx.lineTo(rx + rw, scanY);
  hudCtx.stroke();

  // TARGET LOCKED label
  const planet = PLANET_LIST[currentPlanetIndex];
  const pName  = planet ? planet.name.toUpperCase() : "EARTH";
  const pct    = Math.min(99, Math.round(faceConfidence));
  const label  = `TARGET LOCKED: HOLOGRAPHIC ${pName} (${pct}%)`;

  hudCtx.font = "700 10px Orbitron, monospace";
  hudCtx.textAlign = "left";
  const txtW = hudCtx.measureText(label).width;
  const lblX = rx, lblY = ry - 8;

  hudCtx.fillStyle = `rgba(200, 0, 60, ${0.9 * pulse})`;
  hudCtx.beginPath();
  hudCtx.roundRect(lblX, lblY - 16, txtW + 20, 20, 4);
  hudCtx.fill();

  hudCtx.fillStyle = "#ffffff";
  hudCtx.shadowColor = "#ff1060";
  hudCtx.shadowBlur  = 6;
  hudCtx.fillText(label, lblX + 10, lblY - 1);
  hudCtx.shadowBlur  = 0;

  // Corner dots
  [[rx, ry], [rx+rw, ry], [rx, ry+rh], [rx+rw, ry+rh]].forEach(([px, py]) => {
    hudCtx.beginPath();
    hudCtx.arc(px, py, 4, 0, Math.PI * 2);
    hudCtx.fillStyle = pink;
    hudCtx.fill();
  });

  hudCtx.restore();
}

// =============================================================
// PLANET LABEL
// =============================================================
function updatePlanetLabel() {
  const planet = PLANET_LIST[currentPlanetIndex];
  if (!planet) return;
  document.getElementById('planet-emoji').textContent = planet.emoji;
  document.getElementById('planet-name').textContent  = planet.name;

  const label = document.getElementById('planet-label');
  label.classList.add('hidden');
  setTimeout(() => label.classList.remove('hidden'), 50);
}

// =============================================================
// HINT SYSTEM
// =============================================================
function setHint(text) {
  const el = document.getElementById('gesture-hint-text');
  if (el) el.textContent = text;
  const hint = document.getElementById('gesture-hint');
  if (hint) {
    hint.classList.remove('fading');
    clearTimeout(hintFadeTimeout);
    if (text) {
      hintFadeTimeout = setTimeout(() => hint.classList.add('fading'), 3000);
    }
  }
}

function cycleHint() {
  setHint(HINTS[hintIndex % HINTS.length]);
  hintIndex++;
  hintTimeout = setTimeout(cycleHint, 5000);
}

// =============================================================
// NOTIFICATION TOAST
// =============================================================
function showToast(text) {
  const toast = document.createElement('div');
  toast.className = 'hud-toast';
  toast.textContent = text;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 2200);
}

// =============================================================
// RECORDING
// =============================================================
function toggleRecording() {
  const btn  = document.getElementById('btn-record');
  const lbl  = document.getElementById('record-label');
  const timer = document.getElementById('rec-timer');

  if (!recordingActive) {
    recordedChunks = [];
    const cap = document.createElement('canvas');
    cap.width = 1280; cap.height = 720;
    const cCtx = cap.getContext('2d');

    const stream = cap.captureStream(30);
    const drawInterval = setInterval(() => {
      if (!recordingActive) { clearInterval(drawInterval); return; }
      cCtx.clearRect(0,0,1280,720);
      cCtx.drawImage(segCanvas, 0,0,1280,720);
      cCtx.drawImage(threeCanvas, 0,0,1280,720);
    }, 33);

    let opts = { mimeType: 'video/webm;codecs=vp8' };
    try { mediaRecorder = new MediaRecorder(stream, opts); }
    catch(e) { mediaRecorder = new MediaRecorder(stream); }

    mediaRecorder.ondataavailable = e => { if (e.data && e.data.size > 0) recordedChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = `stark_os_${Date.now()}.webm`; a.click();
      showToast('RECORDING SAVED');
    };

    mediaRecorder.start();
    recordingActive  = true;
    recordStartTime  = performance.now();
    btn.classList.add('active');
    lbl.textContent = 'STOP';
    timer.classList.remove('hidden');

    recordTimerInterval = setInterval(() => {
      const s = Math.round((performance.now() - recordStartTime) / 1000);
      timer.textContent = `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
    }, 1000);

  } else {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    recordingActive = false;
    btn.classList.remove('active');
    lbl.textContent = 'REC';
    timer.classList.add('hidden');
    clearInterval(recordTimerInterval);
  }
}

// =============================================================
// SCREENSHOT
// =============================================================
function triggerScreenshot() {
  isScreenshotFlashActive = true;

  // Brief engage of AR Showcase framing for the thumbnail crop
  const wasShowcase = arShowcaseActive;
  if (!wasShowcase) _setShowcaseCrop(true);

  setTimeout(() => {
    const snap = document.createElement('canvas');
    snap.width  = window.innerWidth;
    snap.height = window.innerHeight;
    const sCtx = snap.getContext('2d');
    sCtx.drawImage(segCanvas, 0, 0, snap.width, snap.height);
    sCtx.drawImage(threeCanvas, 0, 0, snap.width, snap.height);

    // Cinematic flash: fast in, slow fade-out
    const flash = document.getElementById('flash-overlay');
    flash.classList.remove('fading-out');
    flash.style.opacity = '1';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        flash.classList.add('fading-out');
        flash.style.opacity = '0';
      });
    });

    const a = document.createElement('a');
    a.href = snap.toDataURL('image/png');
    a.download = `stark_os_${Date.now()}.png`;
    a.click();

    isScreenshotFlashActive = false;
    if (!wasShowcase) _setShowcaseCrop(false);
    showToast('SCREENSHOT SAVED');
  }, 80);
}

// =============================================================
// STARFIELD BACKGROUND
// =============================================================
function initStarfield() {
  const STAR_COUNT = 350;
  const starGeo = new THREE.BufferGeometry();
  const positions = new Float32Array(STAR_COUNT * 3);
  const sizes     = new Float32Array(STAR_COUNT);

  for (let i = 0; i < STAR_COUNT; i++) {
    // Spread stars in a large sphere shell behind the scene
    const theta = Math.random() * Math.PI * 2;
    const phi   = Math.acos(2 * Math.random() - 1);
    const r     = 80 + Math.random() * 60;
    positions[i*3]   = Math.sin(phi) * Math.cos(theta) * r;
    positions[i*3+1] = Math.cos(phi) * r;
    positions[i*3+2] = Math.sin(phi) * Math.sin(theta) * r - 40; // push behind scene
    sizes[i] = 0.3 + Math.random() * 0.9;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

  // Sprite texture for each star
  const sc = document.createElement('canvas');
  sc.width = sc.height = 16;
  const sc2 = sc.getContext('2d');
  const sg = sc2.createRadialGradient(8, 8, 0, 8, 8, 8);
  sg.addColorStop(0, 'rgba(200, 230, 255, 1)');
  sg.addColorStop(0.5, 'rgba(150, 200, 255, 0.5)');
  sg.addColorStop(1, 'rgba(100, 160, 255, 0)');
  sc2.fillStyle = sg;
  sc2.fillRect(0, 0, 16, 16);
  const starTex = new THREE.CanvasTexture(sc);

  const starMat = new THREE.PointsMaterial({
    size: 0.55,
    map: starTex,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true
  });

  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'starfield';
  scene.add(stars);
}

// =============================================================
// AR SHOWCASE MODE
// =============================================================
let arShowcaseActive = false;
let showcaseCropActive = false;
let _showcaseEmaX = 0, _showcaseEmaY = 0, _showcaseEmaW = 1, _showcaseEmaH = 1;
const SHOWCASE_EMA = 0.07;

function toggleARShowcase() {
  arShowcaseActive = !arShowcaseActive;
  const btn   = document.getElementById('btn-ar-showcase');
  const badge = document.getElementById('showcase-active-badge');

  if (arShowcaseActive) {
    btn.classList.add('active');
    badge.classList.add('visible');
    document.body.classList.add('ar-showcase-active');
    showToast('AR SHOWCASE ON');
    _setShowcaseCrop(true);
  } else {
    btn.classList.remove('active');
    badge.classList.remove('visible');
    document.body.classList.remove('ar-showcase-active');
    showToast('AR SHOWCASE OFF');
    _setShowcaseCrop(false);
  }
}

function _setShowcaseCrop(on) {
  showcaseCropActive = on;
  if (!on) {
    // Reset camera view offset and crop
    camera.clearViewOffset();
    targetCrop = { x: 0, y: 0, w: 1, h: 1 };
    currentCrop = { x: 0, y: 0, w: 1, h: 1 };
  }
}

function updateShowcaseFraming() {
  if (!showcaseCropActive) return;

  const W = segCanvas.width;
  const H = segCanvas.height;

  // Gather face and hand bounding points in normalized [0,1] space
  const pts = [];

  // Face
  if (faceBoundingBox) {
    const { xCenter, yCenter, width: bw, height: bh } = faceBoundingBox;
    pts.push({ x: xCenter - bw / 2, y: yCenter - bh / 2 });
    pts.push({ x: xCenter + bw / 2, y: yCenter + bh / 2 });
  }

  // Hands (palm center)
  ['left', 'right'].forEach(side => {
    const h = handsData[side];
    if (!h.detected || !h.landmarks) return;
    const lm = h.landmarks;
    const cx = (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4;
    const cy = (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4;
    pts.push({ x: 1 - cx, y: cy }); // mirror X
  });

  if (pts.length === 0) return;

  let minX = 1, maxX = 0, minY = 1, maxY = 0;
  pts.forEach(p => {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  });

  // Add generous padding so the subject isn't too tight
  const padX = Math.max(0.18, (maxX - minX) * 0.45);
  const padY = Math.max(0.18, (maxY - minY) * 0.45);
  let tx = Math.max(0, minX - padX);
  let ty = Math.max(0, minY - padY);
  let tw = Math.min(1, maxX + padX) - tx;
  let th = Math.min(1, maxY + padY) - ty;

  // Force 16:9 aspect ratio for the crop
  const targetAspect = W / H;
  if (tw / th > targetAspect) {
    const newH = tw / targetAspect;
    ty -= (newH - th) / 2;
    th  = newH;
  } else {
    const newW = th * targetAspect;
    tx -= (newW - tw) / 2;
    tw  = newW;
  }
  tx = Math.max(0, tx); ty = Math.max(0, ty);
  tw = Math.min(1 - tx, tw); th = Math.min(1 - ty, th);

  // EMA smoothing
  const a = SHOWCASE_EMA;
  _showcaseEmaX = _showcaseEmaX * (1 - a) + tx * a;
  _showcaseEmaY = _showcaseEmaY * (1 - a) + ty * a;
  _showcaseEmaW = _showcaseEmaW * (1 - a) + tw * a;
  _showcaseEmaH = _showcaseEmaH * (1 - a) + th * a;

  const cx_ = _showcaseEmaX * W;
  const cy_ = _showcaseEmaY * H;
  const cw_ = _showcaseEmaW * W;
  const ch_ = _showcaseEmaH * H;

  // Apply to Three.js camera
  camera.setViewOffset(W, H, cx_, cy_, cw_, ch_);

  // Redraw segCanvas with the same crop
  const src = segCanvas;
  segCtx.save();
  segCtx.clearRect(0, 0, W, H);
  segCtx.drawImage(
    src,
    cx_, cy_, cw_, ch_,  // source rect
    0, 0, W, H           // fill full canvas
  );
  segCtx.restore();
}

// =============================================================
// MAIN RENDER LOOP
// =============================================================
function animate() {
  requestAnimationFrame(animate);
  if (!starkOSRunning) return;

  const time = performance.now() * 0.001;

  // Gentle starfield drift
  const stars = scene.getObjectByName('starfield');
  if (stars) {
    stars.rotation.y = time * 0.005;
    stars.rotation.x = Math.sin(time * 0.003) * 0.02;
  }

  // Animate planet
  if (activePlanetGroup && activePlanetGroup.userData.animate) {
    activePlanetGroup.userData.animate(time);
  }

  // Update particles
  updateParticles(time);

  // AR Showcase dynamic framing
  if (showcaseCropActive && isHandDetected) updateShowcaseFraming();

  // Draw HUD effects
  drawHUD(time);

  // Render
  // Clear with alpha=0 each frame so the live camera canvas
  // behind the Three.js canvas stays visible as background.
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  if (composer) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}
