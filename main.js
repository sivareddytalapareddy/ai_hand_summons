// =============================================================
// STARK_OS v1.2.1 - CORE CONTROL & REFINEMENT CORE
// AI Summons Objects Into My Hand
// =============================================================

// HTML elements
let webcamElement;
let threeCanvas;
let hudCanvas;
let hudCtx;
let segCanvas;
let segCtx;
let cameraTracker;
let handsTracker;
let selfieSegmentation;

// Three.js Core Variables
let scene, camera, renderer;
let activeHologramGroup = null; 
let hologramPivot = null;       
let particleSystem = null;     
let gridHelper = null;         
let lightAmbient, lightPoint, lightDir;

// System control states (Upgrade 1)
let starkOSRunning = false;
let summonedClass = 'earth';
let activeDetection = null;
let lastInferenceTime = 0;
let frameCount = 0;
let lastFpsTime = 0;
let fps = 0;
let wsConnection = null;
let inferenceMode = 'backend'; 
let showLandmarks = false; // Default false in Content Mode (Upgrade 3 & 11)
let hudMode = 'content';   // 'content', 'interview', or 'developer'

// Dual Hand Tracking & State Telemetry
let isHandDetected = false;
let handsData = {
  left: { detected: false, landmarks: null, gesture: 'NONE', smoothedPos: new THREE.Vector3(), smoothedNormal: new THREE.Vector3(0,1,0), smoothedUp: new THREE.Vector3(0,0,1), smoothedPalmWidth: 0.15, isPinching: false, pinchStartVal: 0 },
  right: { detected: false, landmarks: null, gesture: 'NONE', smoothedPos: new THREE.Vector3(), smoothedNormal: new THREE.Vector3(0,1,0), smoothedUp: new THREE.Vector3(0,0,1), smoothedPalmWidth: 0.15, isPinching: false, pinchStartVal: 0 }
};

// Refined EMA Coefficients for lock stability (Upgrade 7)
const EMA_POS_ALPHA = 0.18;   // Smooth translation
const EMA_ROT_ALPHA = 0.15;   // Smooth rotation
const EMA_WIDTH_ALPHA = 0.20; // Smooth dynamic scaling
let isFirstFrame = true;

// Interactive states
let objectGrabbed = false;
let grabOffset = new THREE.Vector3(0, 1.2, 0);
let targetGrabPos = new THREE.Vector3();
let scaleModeActive = false;
let initialTwoHandDist = 1.0;
let initialHoloScale = 1.0;
let hologramYawOffset = 0;
let hologramPitchOffset = 0;

// Virtual Environment & Background replacement
let activeBackground = 'none';
let backgroundImages = {};

// Screen Recording System
let mediaRecorder = null;
let recordedChunks = [];
let recordingActive = false;
let recordStartTime = 0;
let recordTimerInterval = null;
let screenshotsCount = 0;

// Auto Demo System State
let autoDemoActive = false;
let autoDemoTimer = null;

// Stark OS profiles caching
let objectProfiles = {};

// -------------------------------------------------------------
// SESSION CONTROL SYSTEM (UPGRADE 1)
// -------------------------------------------------------------
function startStarkOS() {
  if (starkOSRunning) return;
  
  // Hide startup landing page, show workspace
  document.getElementById('startup-overlay').classList.add('hidden');
  document.getElementById('hud-main-workspace').classList.remove('hidden');
  
  starkOSRunning = true;
  isFirstFrame = true;
  
  // Initialize tracking
  initWebcamAndTracking();
  initWebSocket();
  
  triggerHUDNotification("STARK OS ONLINE");
}

function stopStarkOS() {
  if (!starkOSRunning) return;
  
  starkOSRunning = false;
  
  // Show startup landing overlay, hide workspace
  document.getElementById('startup-overlay').classList.remove('hidden');
  document.getElementById('hud-main-workspace').classList.add('hidden');
  
  // Stop recording if active
  if (recordingActive) {
    toggleRecording();
  }
  
  // Stop camera tracks
  if (webcamElement && webcamElement.srcObject) {
    webcamElement.srcObject.getTracks().forEach(track => track.stop());
    webcamElement.srcObject = null;
  }
  
  // Stop camera helpers
  if (cameraTracker) {
    cameraTracker.stop();
  }
  
  // Close WebSockets
  if (wsConnection) {
    wsConnection.close();
    wsConnection = null;
  }
  
  // Clear Active Hologram meshes
  if (activeHologramGroup) {
    activeHologramGroup.clear();
  }
  
  // Clear canvases
  hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  segCtx.clearRect(0, 0, segCanvas.width, segCanvas.height);
  
  triggerHUDNotification("STARK OS OFFLINE");
}

// -------------------------------------------------------------
// INITIALIZATION LIFE CYCLE
// -------------------------------------------------------------
window.addEventListener('load', () => {
  initUI();
  initThree();
  loadProfiles();
  preloadBackgrounds();
  
  // Start the main render loop
  animate();
  
  // Start in default Content Mode styling (landmarks hidden)
  setHUDMode('content');
});

function initUI() {
  webcamElement = document.getElementById('webcam');
  threeCanvas = document.getElementById('three-canvas');
  hudCanvas = document.getElementById('hud-canvas');
  hudCtx = hudCanvas.getContext('2d');
  
  segCanvas = document.getElementById('segmentation-canvas');
  segCtx = segCanvas.getContext('2d');
  
  resizeCanvases();
  window.addEventListener('resize', resizeCanvases);
  
  const fileInput = document.getElementById('custom-file-input');
  fileInput.addEventListener('change', handleCustomModelUpload);
  
  const savedKey = localStorage.getItem('gemini_api_key');
  if (savedKey) {
    document.getElementById('gemini-api-key').value = savedKey;
  }
}

function resizeCanvases() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  
  if (renderer) {
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  
  hudCanvas.width = width;
  hudCanvas.height = height;
  segCanvas.width = width;
  segCanvas.height = height;
}

function preloadBackgrounds() {
  const envs = ['stark_lab', 'command_center', 'space_station', 'cyberpunk', 'ai_lab', 'drone_center'];
  envs.forEach(env => {
    const img = new Image();
    img.src = `backgrounds/${env}.jpg`;
    backgroundImages[env] = img;
  });
}

function loadProfiles() {
  fetch('/api/profiles')
    .then(res => res.json())
    .then(data => {
      objectProfiles = data;
      displayObjectFacts(summonedClass, objectProfiles[summonedClass]);
    })
    .catch(err => {
      console.warn("Failed to load profiles.json, falling back to local profiles database: ", err);
      objectProfiles = LOCAL_FACTS;
    });
}

// -------------------------------------------------------------
// THREE.JS HOLOGRAPHIC RENDERING SCENE
// -------------------------------------------------------------
function initThree() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  
  scene = new THREE.Scene();
  
  camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
  camera.position.set(0, 0, 18);
  
  renderer = new THREE.WebGLRenderer({
    canvas: threeCanvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  
  lightAmbient = new THREE.AmbientLight(0x0f3b5c, 1.4);
  scene.add(lightAmbient);
  
  lightPoint = new THREE.PointLight(0x00e5ff, 5, 40);
  lightPoint.position.set(0, 5, 5);
  scene.add(lightPoint);
  
  lightDir = new THREE.DirectionalLight(0xffffff, 1.2);
  lightDir.position.set(5, 10, 7);
  scene.add(lightDir);
  
  hologramPivot = new THREE.Group();
  scene.add(hologramPivot);
  
  gridHelper = new THREE.GridHelper(8, 20, 0x00e5ff, 0x005577);
  gridHelper.position.y = -2;
  gridHelper.material.opacity = 0.25;
  gridHelper.material.transparent = true;
  hologramPivot.add(gridHelper);
  
  // Build particle emitter with reduced count (Upgrade 4)
  buildParticleEmitter();
  summonObject('earth');
}

// Throttled Particle System (Reduced by 80% to prevent clutter - Upgrade 4)
function buildParticleEmitter() {
  const particleCount = 45; // Subtle energy effects
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(particleCount * 3);
  const velocities = [];
  
  for (let i = 0; i < particleCount; i++) {
    // Spatial layout
    const theta = Math.random() * Math.PI * 2;
    const r = Math.random() * 1.8;
    positions[i * 3] = r * Math.cos(theta);
    positions[i * 3 + 1] = (Math.random() - 0.5) * 2.0;
    positions[i * 3 + 2] = r * Math.sin(theta);
    
    velocities.push({
      x: (Math.random() - 0.5) * 0.01,
      y: Math.random() * 0.04 + 0.015,
      z: (Math.random() - 0.5) * 0.01
    });
  }
  
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
  grad.addColorStop(0, 'rgba(0, 229, 255, 0.9)');
  grad.addColorStop(1, 'rgba(0, 229, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 16);
  const texture = new THREE.CanvasTexture(canvas);
  
  const material = new THREE.PointsMaterial({
    color: 0x00e5ff,
    size: 0.28,
    transparent: true,
    opacity: 0.7,
    map: texture,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  
  particleSystem = new THREE.Points(geometry, material);
  particleSystem.userData = { velocities: velocities };
  hologramPivot.add(particleSystem);
}

function updateParticles() {
  if (!particleSystem) return;
  const positions = particleSystem.geometry.attributes.position.array;
  const velocities = particleSystem.userData.velocities;
  const count = velocities.length;
  
  // Custom per-object particle dynamics (Upgrade 4)
  if (summonedClass === 'earth' || summonedClass === 'planet') {
    // Form a slow spinning equatorial ring
    const radius = summonedClass === 'earth' ? 2.0 : 2.8;
    for (let i = 0; i < count; i++) {
      const angle = (performance.now() * 0.001 * 0.4) + (i * (Math.PI * 2 / count));
      positions[i * 3] = radius * Math.cos(angle);
      positions[i * 3 + 1] = Math.sin(performance.now() * 0.002 + i) * 0.15;
      positions[i * 3 + 2] = radius * Math.sin(angle);
    }
  } else if (summonedClass === 'sword') {
    // Rise vertically along blade hilt
    for (let i = 0; i < count; i++) {
      positions[i * 3 + 1] += 0.035;
      if (positions[i * 3 + 1] > 2.0) {
        positions[i * 3 + 1] = -0.5;
        positions[i * 3] = (Math.random() - 0.5) * 0.15;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 0.15;
      }
    }
  } else {
    // Default gentle drift
    for (let i = 0; i < count; i++) {
      positions[i * 3] += velocities[i].x;
      positions[i * 3 + 1] += velocities[i].y;
      positions[i * 3 + 2] += velocities[i].z;
      
      if (positions[i * 3 + 1] > 1.8) {
        positions[i * 3 + 1] = -1.8;
        positions[i * 3] = (Math.random() - 0.5) * 1.5;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 1.5;
      }
    }
  }
  
  particleSystem.geometry.attributes.position.needsUpdate = true;
}

// -------------------------------------------------------------
// DYNAMIC REALISTIC HOLOGRAM ENGINE BUILDERS (UPGRADE 5)
// -------------------------------------------------------------
function summonObject(type) {
  summonedClass = type;
  
  // Sync buttons active state
  document.querySelectorAll('.summon-btn').forEach(btn => {
    btn.classList.remove('active');
  });
  
  // Support renamed AI Assistant button hook
  const activeBtn = document.getElementById(`btn-${type}`);
  if (activeBtn) activeBtn.classList.add('active');
  
  if (activeHologramGroup) {
    hologramPivot.remove(activeHologramGroup);
    disposeHierarchy(activeHologramGroup);
  }
  
  activeHologramGroup = new THREE.Group();
  hologramPivot.add(activeHologramGroup);
  activeHologramGroup.position.copy(grabOffset);
  
  triggerSpawnAnimation();
  updateKnowledgeHUD(type);
  
  // Custom Object Factory
  switch (type) {
    case 'earth':
      buildHoloEarth();
      break;
    case 'sword':
      buildHoloSword();
      break;
    case 'car':
      buildHoloCar();
      break;
    case 'drone':
      buildHoloDrone();
      break;
    case 'ai_assistant': // Renamed from robot (Upgrade 5)
      buildHoloAIAssistant();
      break;
    case 'cube':
      buildHoloCube();
      break;
    case 'planet':
      buildHoloPlanet();
      break;
  }
}

// Earth Hologram (Real Continents + Atmosphere + Rotating Clouds)
function buildHoloEarth() {
  const earthGroup = new THREE.Group();
  const geom = new THREE.SphereGeometry(1.5, 64, 64);
  
  // Canvas continent texture generator
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  
  ctx.fillStyle = '#061322';
  ctx.fillRect(0, 0, 1024, 512);
  ctx.fillStyle = '#00ffa6';
  ctx.shadowColor = '#00ffa6';
  ctx.shadowBlur = 8;
  
  // North America
  ctx.fillRect(150, 100, 200, 140);
  // South America
  ctx.fillRect(280, 240, 120, 200);
  // Africa
  ctx.fillRect(450, 220, 150, 180);
  // Eurasia
  ctx.fillRect(420, 80, 380, 150);
  // Australia
  ctx.fillRect(780, 300, 100, 90);
  
  const texture = new THREE.CanvasTexture(canvas);
  
  const mat = new THREE.MeshPhongMaterial({
    map: texture,
    emissive: 0x004455,
    specular: 0x00e5ff,
    shininess: 40,
    transparent: true,
    opacity: 0.8
  });
  
  const surface = new THREE.Mesh(geom, mat);
  earthGroup.add(surface);
  
  // Cloud Layer
  const cloudGeom = new THREE.SphereGeometry(1.53, 32, 32);
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = 512;
  cloudCanvas.height = 256;
  const cCtx = cloudCanvas.getContext('2d');
  cCtx.fillStyle = 'rgba(0,0,0,0)';
  cCtx.fillRect(0,0,512,256);
  
  cCtx.fillStyle = 'rgba(255,255,255,0.7)';
  for (let i = 0; i < 25; i++) {
    cCtx.beginPath();
    cCtx.arc(Math.random()*512, Math.random()*256, Math.random()*40 + 20, 0, Math.PI*2);
    cCtx.fill();
  }
  
  const cloudTexture = new THREE.CanvasTexture(cloudCanvas);
  const cloudMat = new THREE.MeshBasicMaterial({
    map: cloudTexture,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending
  });
  const clouds = new THREE.Mesh(cloudGeom, cloudMat);
  earthGroup.add(clouds);
  
  // Atmosphere Glow
  const atmosGeom = new THREE.SphereGeometry(1.72, 32, 32);
  const atmosMat = new THREE.MeshBasicMaterial({
    color: 0x00e5ff,
    transparent: true,
    opacity: 0.12,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide
  });
  const atmosphere = new THREE.Mesh(atmosGeom, atmosMat);
  earthGroup.add(atmosphere);
  
  activeHologramGroup.add(earthGroup);
  
  activeHologramGroup.userData = {
    animate: (time) => {
      surface.rotation.y = time * 0.12;
      clouds.rotation.y = time * 0.18;
    }
  };
}

// Realistic Plasma Sword
function buildHoloSword() {
  const swordGroup = new THREE.Group();
  
  const hiltGeom = new THREE.CylinderGeometry(0.12, 0.12, 1.0, 16);
  const hiltMat = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.9, roughness: 0.1 });
  const hilt = new THREE.Mesh(hiltGeom, hiltMat);
  hilt.position.y = -1.0;
  swordGroup.add(hilt);
  
  const guardGeom = new THREE.BoxGeometry(0.9, 0.12, 0.3);
  const guardMat = new THREE.MeshStandardMaterial({ color: 0x00e5ff, metalness: 0.8 });
  const guard = new THREE.Mesh(guardGeom, guardMat);
  guard.position.y = -0.5;
  swordGroup.add(guard);
  
  const bladeGeom = new THREE.CylinderGeometry(0.01, 0.08, 2.5, 12);
  const bladeMat = new THREE.MeshBasicMaterial({
    color: 0x00ffa6,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending
  });
  const blade = new THREE.Mesh(bladeGeom, bladeMat);
  blade.position.y = 0.75;
  swordGroup.add(blade);
  
  const coreGeom = new THREE.CylinderGeometry(0.005, 0.04, 2.48, 12);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
  const core = new THREE.Mesh(coreGeom, coreMat);
  core.position.y = 0.75;
  swordGroup.add(core);
  
  activeHologramGroup.add(swordGroup);
  swordGroup.rotation.z = Math.PI / 6;
  
  activeHologramGroup.userData = {
    animate: (time) => {
      swordGroup.position.y = Math.sin(time * 2.5) * 0.1;
      bladeMat.opacity = 0.65 + Math.sin(time * 20) * 0.12;
    }
  };
}

// Hover Car Hologram
function buildHoloCar() {
  const carGroup = new THREE.Group();
  
  const bodyGeom = new THREE.BoxGeometry(2.3, 0.48, 1.2);
  const bodyMat = new THREE.MeshPhongMaterial({
    color: 0x0b131c,
    emissive: 0x003355,
    wireframe: true,
    transparent: true,
    opacity: 0.7
  });
  const body = new THREE.Mesh(bodyGeom, bodyMat);
  carGroup.add(body);
  
  const domeGeom = new THREE.SphereGeometry(0.5, 16, 16, 0, Math.PI*2, 0, Math.PI/2);
  const domeMat = new THREE.MeshPhongMaterial({ color: 0xff007f, transparent: true, opacity: 0.45 });
  const dome = new THREE.Mesh(domeGeom, domeMat);
  dome.position.set(0.1, 0.24, 0);
  dome.scale.set(1.5, 1.0, 1.25);
  carGroup.add(dome);
  
  const padGeom = new THREE.CylinderGeometry(0.25, 0.25, 0.08, 12);
  const padMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.6 });
  const padPositions = [
    [-0.9, -0.28, -0.6], [0.9, -0.28, -0.6],
    [-0.9, -0.28, 0.6], [0.9, -0.28, 0.6]
  ];
  padPositions.forEach(pos => {
    const pad = new THREE.Mesh(padGeom, padMat);
    boxPivotOffset(pad, pos);
    carGroup.add(pad);
  });
  
  activeHologramGroup.add(carGroup);
  
  activeHologramGroup.userData = {
    animate: (time) => {
      carGroup.position.y = Math.sin(time * 1.8) * 0.12;
      carGroup.rotation.z = Math.sin(time * 1.0) * 0.06;
      padMat.opacity = 0.5 + Math.sin(time * 12) * 0.25;
    }
  };
}

function boxPivotOffset(mesh, pos) {
  mesh.position.set(pos[0], pos[1], pos[2]);
}

// Realistic AI Drone
function buildHoloDrone() {
  const droneGroup = new THREE.Group();
  
  const bodyGeom = new THREE.BoxGeometry(0.75, 0.28, 0.75);
  const bodyMat = new THREE.MeshPhongMaterial({ color: 0x00e5ff, wireframe: true });
  const body = new THREE.Mesh(bodyGeom, bodyMat);
  droneGroup.add(body);
  
  const cam = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 16), new THREE.MeshBasicMaterial({ color: 0xff007f }));
  cam.position.y = -0.22;
  droneGroup.add(cam);
  
  const armGeom = new THREE.CylinderGeometry(0.06, 0.06, 2.1, 8);
  const armMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.9 });
  
  const arm1 = new THREE.Mesh(armGeom, armMat);
  arm1.rotation.z = Math.PI / 2;
  arm1.rotation.y = Math.PI / 4;
  droneGroup.add(arm1);
  
  const arm2 = new THREE.Mesh(armGeom, armMat);
  arm2.rotation.z = Math.PI / 2;
  arm2.rotation.y = -Math.PI / 4;
  droneGroup.add(arm2);
  
  const props = [];
  const leds = [];
  const rotorPositions = [
    [-0.75, 0.15, -0.75], [0.75, 0.15, -0.75],
    [-0.75, 0.15, 0.75], [0.75, 0.15, 0.75]
  ];
  
  const motorGeom = new THREE.CylinderGeometry(0.12, 0.12, 0.32, 12);
  const motorMat = new THREE.MeshBasicMaterial({ color: 0x005577, transparent: true, opacity: 0.7 });
  const propGeom = new THREE.BoxGeometry(1.0, 0.02, 0.08);
  const propMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 });
  
  const ledGeom = new THREE.SphereGeometry(0.07, 8, 8);
  
  rotorPositions.forEach((pos, idx) => {
    const motor = new THREE.Mesh(motorGeom, motorMat);
    motor.position.set(pos[0], pos[1], pos[2]);
    droneGroup.add(motor);
    
    const prop = new THREE.Mesh(propGeom, propMat);
    prop.position.set(pos[0], pos[1] + 0.18, pos[2]);
    droneGroup.add(prop);
    props.push(prop);
    
    const ledColor = idx % 2 === 0 ? 0x00ff66 : 0xff007f;
    const ledMat = new THREE.MeshBasicMaterial({ color: ledColor });
    const led = new THREE.Mesh(ledGeom, ledMat);
    led.position.set(pos[0], pos[1] - 0.22, pos[2]);
    droneGroup.add(led);
    leds.push({ mesh: led, color: ledColor });
  });
  
  activeHologramGroup.add(droneGroup);
  
  activeHologramGroup.userData = {
    animate: (time) => {
      droneGroup.position.y = Math.sin(time * 3.2) * 0.1;
      props.forEach(prop => { prop.rotation.y += 0.65; });
      leds.forEach((led, idx) => {
        led.mesh.visible = Math.sin(time * 12 + idx * Math.PI) > 0;
      });
    }
  };
}

// Renamed AI Assistant (Visor Glow + Floating animations) (Upgrade 5)
function buildHoloAIAssistant() {
  const assistantGroup = new THREE.Group();
  
  const headGeom = new THREE.SphereGeometry(0.7, 32, 32);
  const headMat = new THREE.MeshPhongMaterial({
    color: 0x07111a,
    emissive: 0x031521,
    wireframe: true,
    transparent: true,
    opacity: 0.8
  });
  const head = new THREE.Mesh(headGeom, headMat);
  head.position.y = 0.45;
  assistantGroup.add(head);
  
  const visorGeom = new THREE.BoxGeometry(0.78, 0.15, 0.45);
  const visorMat = new THREE.MeshBasicMaterial({ color: 0x00ffa6, transparent: true, opacity: 0.95 });
  const visor = new THREE.Mesh(visorGeom, visorMat);
  visor.position.set(0, 0.45, 0.42);
  assistantGroup.add(visor);
  
  const bodyGeom = new THREE.SphereGeometry(0.48, 16, 16);
  const body = new THREE.Mesh(bodyGeom, headMat);
  body.position.y = -0.32;
  assistantGroup.add(body);
  
  const neckGeom = new THREE.TorusGeometry(0.55, 0.05, 8, 32);
  const neckMat = new THREE.MeshBasicMaterial({ color: 0xff007f, transparent: true, opacity: 0.5 });
  const neck = new THREE.Mesh(neckGeom, neckMat);
  neck.rotation.x = Math.PI / 2;
  neck.position.y = 0.05;
  assistantGroup.add(neck);
  
  activeHologramGroup.add(assistantGroup);
  
  activeHologramGroup.userData = {
    animate: (time) => {
      assistantGroup.position.y = Math.sin(time * 2.0) * 0.12;
      head.rotation.y = Math.sin(time * 1.2) * 0.25;
      body.rotation.y = -time * 0.35;
      visorMat.opacity = 0.7 + Math.sin(time * 8) * 0.28;
    }
  };
}

// Volumetric Matrix Hypercube
function buildHoloCube() {
  const cubeGroup = new THREE.Group();
  
  const outerGeom = new THREE.BoxGeometry(2.0, 2.0, 2.0);
  const outerMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, wireframe: true, transparent: true, opacity: 0.5 });
  const outerCube = new THREE.Mesh(outerGeom, outerMat);
  cubeGroup.add(outerCube);
  
  const innerGeom = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  const innerMat = new THREE.MeshPhongMaterial({ color: 0xff007f, emissive: 0x330018, transparent: true, opacity: 0.4 });
  const innerCube = new THREE.Mesh(innerGeom, innerMat);
  cubeGroup.add(innerCube);
  
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  cubeGroup.add(core);
  
  activeHologramGroup.add(cubeGroup);
  
  activeHologramGroup.userData = {
    animate: (time) => {
      outerCube.rotation.x = time * 0.3;
      outerCube.rotation.y = time * 0.2;
      innerCube.rotation.x = -time * 0.5;
      innerCube.rotation.y = -time * 0.4;
    }
  };
}

// Premium Saturn Planet
function buildHoloPlanet() {
  const planetGroup = new THREE.Group();
  
  const sphereGeom = new THREE.SphereGeometry(1.2, 32, 32);
  const sphereMat = new THREE.MeshPhongMaterial({
    color: 0x0e2542,
    emissive: 0x011326,
    wireframe: true,
    transparent: true,
    opacity: 0.8
  });
  const planet = new THREE.Mesh(sphereGeom, sphereMat);
  planetGroup.add(planet);
  
  const ringGeom = new THREE.RingGeometry(1.6, 2.5, 64);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff007f,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.3,
    wireframe: true
  });
  const rings = new THREE.Mesh(ringGeom, ringMat);
  rings.rotation.x = Math.PI / 2.3;
  planetGroup.add(rings);
  
  activeHologramGroup.add(planetGroup);
  planetGroup.rotation.z = Math.PI / 12;
  
  activeHologramGroup.userData = {
    animate: (time) => {
      planet.rotation.y = time * 0.12;
      rings.rotation.z = -time * 0.03;
    }
  };
}

// Helper to dispose Three.js geometries/materials
function disposeHierarchy(obj) {
  obj.traverse(child => {
    if (child.isMesh || child.isPoints) {
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach(m => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
  });
}

// -------------------------------------------------------------
// WEBCAM & MEDIAPIPE MULTI-HAND TRACKING
// -------------------------------------------------------------
function initWebcamAndTracking() {
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: true
    })
    .then(stream => {
      webcamElement.srcObject = stream;
      webcamElement.onloadedmetadata = () => {
        webcamElement.play();
        startMediaPipeHands();
        startSelfieSegmentation();
      };
    })
    .catch(err => {
      console.error("Camera acquisition failed: ", err);
      // Fallback mock simulation
      isHandDetected = true;
      handsData.left.detected = true;
      document.getElementById('tracking-status').querySelector('.telemetry-value').innerText = "MOCK ACTIVE";
    });
  }
}

function startMediaPipeHands() {
  const hands = new Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
  });
  
  hands.setOptions({
    maxNumHands: 2,
    modelComplexity: 1,
    minDetectionConfidence: 0.65,
    minTrackingConfidence: 0.65
  });
  
  hands.onResults(onHandResults);
  
  let isProcessingFrame = false;
  
  const cameraHelper = new Camera(webcamElement, {
    onFrame: async () => {
      if (!starkOSRunning) return; // Teardown check
      if (isProcessingFrame) return; // Skip frame if CPU is busy (prevents event loop starvation)
      
      isProcessingFrame = true;
      try {
        if (selfieSegmentation && activeBackground !== 'none') {
          await selfieSegmentation.send({ image: webcamElement });
        } else {
          drawRawCameraBackground();
        }
        await hands.send({ image: webcamElement });
      } catch (err) {
        console.error("MediaPipe frame processing error: ", err);
      } finally {
        isProcessingFrame = false;
      }
    },
    width: 640,
    height: 480
  });
  cameraHelper.start();
  
  handsTracker = hands;
  cameraTracker = cameraHelper;
}

function startSelfieSegmentation() {
  const segmentation = new SelfieSegmentation({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`
  });
  segmentation.setOptions({ modelSelection: 1 });
  segmentation.onResults(onSelfieSegmentationResults);
  selfieSegmentation = segmentation;
}

function onSelfieSegmentationResults(results) {
  if (activeBackground === 'none' || !starkOSRunning) return;
  
  const width = segCanvas.width;
  const height = segCanvas.height;
  
  segCtx.clearRect(0, 0, width, height);
  
  const bgImg = backgroundImages[activeBackground];
  if (bgImg && bgImg.complete) {
    segCtx.drawImage(bgImg, 0, 0, width, height);
  } else {
    segCtx.fillStyle = '#0b131c';
    segCtx.fillRect(0, 0, width, height);
  }
  
  segCtx.globalCompositeOperation = 'destination-out';
  segCtx.save();
  segCtx.translate(width, 0);
  segCtx.scale(-1, 1);
  segCtx.drawImage(results.segmentationMask, 0, 0, width, height);
  segCtx.restore();
  
  segCtx.globalCompositeOperation = 'destination-over';
  segCtx.save();
  segCtx.translate(width, 0);
  segCtx.scale(-1, 1);
  segCtx.drawImage(results.image, 0, 0, width, height);
  segCtx.restore();
  
  segCtx.globalCompositeOperation = 'source-over';
}

function drawRawCameraBackground() {
  if (!starkOSRunning) return;
  const width = segCanvas.width;
  const height = segCanvas.height;
  segCtx.clearRect(0, 0, width, height);
  segCtx.save();
  segCtx.translate(width, 0);
  segCtx.scale(-1, 1);
  segCtx.drawImage(webcamElement, 0, 0, width, height);
  segCtx.restore();
}

function changeEnvironment(val) {
  activeBackground = val;
}

// -------------------------------------------------------------
// DUAL HAND COORDINATE TRANSFORMS & GESTURES
// -------------------------------------------------------------
function onHandResults(results) {
  if (!starkOSRunning) return;
  
  const trackingStatus = document.getElementById('tracking-status');
  const trackingVal = trackingStatus.querySelector('.telemetry-value');
  const trackingDot = trackingStatus.querySelector('.status-dot');
  
  handsData.left.detected = false;
  handsData.right.detected = false;
  
  const dualStatusHUD = document.getElementById('diag-dual-status');
  
  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    isHandDetected = true;
    trackingVal.innerText = "LOCKED";
    trackingDot.className = "status-dot online";
    
    // Classify which hand is left/right
    for (let i = 0; i < results.multiHandLandmarks.length; i++) {
      const landmarks = results.multiHandLandmarks[i];
      const handedness = results.multiHandedness[i].label; 
      
      const userHandedness = handedness === 'Left' ? 'right' : 'left';
      const hand = handsData[userHandedness];
      hand.detected = true;
      hand.landmarks = landmarks;
      
      // Classify gesture using our updated gesture engine
      hand.gesture = StarkOSGestureEngine.classifyHand(landmarks);
    }
    
    if (handsData.left.detected && handsData.right.detected) {
      dualStatusHUD.innerText = "ACTIVE // DUAL_MODE";
      dualStatusHUD.className = "diag-value green-txt";
    } else {
      dualStatusHUD.innerText = "INACTIVE";
      dualStatusHUD.className = "diag-value font-red";
    }
    
    processStarkOSHandTransforms();
    
  } else {
    isHandDetected = false;
    trackingVal.innerText = "SEARCHING...";
    trackingDot.className = "status-dot warning";
    
    dualStatusHUD.innerText = "INACTIVE";
    dualStatusHUD.className = "diag-value font-red";
    
    activeDetection = null;
    document.getElementById('scanner-hud').classList.add('hidden');
    hologramPivot.visible = false;
    
    // Show Move Hand Into Frame alert when hand is missing (Upgrade 2)
    document.getElementById('focus-warning').classList.remove('hidden');
  }
  
  document.getElementById('diag-gesture-left').innerText = handsData.left.detected ? handsData.left.gesture : 'NONE';
  document.getElementById('diag-gesture-right').innerText = handsData.right.detected ? handsData.right.gesture : 'NONE';
}

function processStarkOSHandTransforms() {
  hologramPivot.visible = true;
  
  let anchorHand = null;
  let controlHand = null;
  
  if (handsData.left.detected) {
    anchorHand = handsData.left;
    controlHand = handsData.right;
  } else if (handsData.right.detected) {
    anchorHand = handsData.right;
    controlHand = null;
  }
  
  if (!anchorHand) return;
  
  const landmarks = anchorHand.landmarks;
  const wrist = landmarks[0];
  const indexBase = landmarks[5];
  const middleBase = landmarks[9];
  const pinkyBase = landmarks[17];
  
  // 1. DYNAMIC FOCUS ZONE CHECKING (Upgrade 2)
  // Check if hand falls within the center zone (12% margins from borders)
  const rawCenter = new THREE.Vector3(
    (wrist.x + indexBase.x + middleBase.x + pinkyBase.x) / 4.0,
    (wrist.y + indexBase.y + middleBase.y + pinkyBase.y) / 4.0,
    (wrist.z + indexBase.z + middleBase.z + pinkyBase.z) / 4.0
  );
  
  const outOfFocus = rawCenter.x < 0.12 || rawCenter.x > 0.88 || rawCenter.y < 0.12 || rawCenter.y > 0.88;
  const focusWarning = document.getElementById('focus-warning');
  
  if (outOfFocus) {
    focusWarning.classList.remove('hidden');
    document.getElementById('diag-confidence').innerText = "LOW (OUT OF FOCUS)";
    document.getElementById('diag-confidence').className = "diag-value font-red";
    document.getElementById('scan-tracking-status').innerText = "UNSTABLE";
    document.getElementById('scan-tracking-status').className = "scan-val font-red";
  } else {
    focusWarning.classList.add('hidden');
    document.getElementById('diag-confidence').innerText = "TRACKING OPTIMAL";
    document.getElementById('diag-confidence').className = "diag-value green-txt";
    document.getElementById('scan-tracking-status').innerText = "LOCKED";
    document.getElementById('scan-tracking-status').className = "scan-val pulse-green";
  }
  
  // Normalized screen coords
  const ndcX = (1.0 - rawCenter.x) * 2.0 - 1.0;
  const ndcY = -rawCenter.y * 2.0 + 1.0;
  
  const handDist = Math.sqrt(
    Math.pow(indexBase.x - wrist.x, 2) + 
    Math.pow(indexBase.y - wrist.y, 2)
  );
  const targetZDistance = Math.max(8, Math.min(22, 1.8 / handDist));
  
  const vector = new THREE.Vector3(ndcX, ndcY, 0.5);
  vector.unproject(camera);
  const dir = vector.sub(camera.position).normalize();
  const targetPalmPos = camera.position.clone().add(dir.multiplyScalar(targetZDistance));
  
  // Orthonormal normal rotations
  const vUp = new THREE.Vector3(
    middleBase.x - wrist.x,
    middleBase.y - wrist.y,
    middleBase.z - wrist.z
  ).normalize();
  const vSide = new THREE.Vector3(
    pinkyBase.x - indexBase.x,
    pinkyBase.y - indexBase.y,
    pinkyBase.z - indexBase.z
  ).normalize();
  const targetPalmNormal = new THREE.Vector3().crossVectors(vUp, vSide).normalize();
  
  // dynamic palm width
  const rawPalmWidth = Math.sqrt(Math.pow(indexBase.x - pinkyBase.x, 2) + Math.pow(indexBase.y - pinkyBase.y, 2));
  
  // Coordinate Smoothing with adjusted EMA constants for stable tracking (Upgrade 7)
  if (isFirstFrame) {
    anchorHand.smoothedPos.copy(targetPalmPos);
    anchorHand.smoothedNormal.copy(targetPalmNormal);
    anchorHand.smoothedUp.copy(vUp);
    anchorHand.smoothedPalmWidth = rawPalmWidth;
    isFirstFrame = false;
  } else {
    anchorHand.smoothedPos.lerp(targetPalmPos, EMA_POS_ALPHA);
    anchorHand.smoothedNormal.lerp(targetPalmNormal, EMA_ROT_ALPHA).normalize();
    anchorHand.smoothedUp.lerp(vUp, EMA_ROT_ALPHA).normalize();
    anchorHand.smoothedPalmWidth = EMA_WIDTH_ALPHA * rawPalmWidth + (1 - EMA_WIDTH_ALPHA) * anchorHand.smoothedPalmWidth;
  }
  
  hologramPivot.position.copy(anchorHand.smoothedPos);
  
  const m = new THREE.Matrix4();
  const zAxis = anchorHand.smoothedNormal.clone();
  const yAxis = anchorHand.smoothedUp.clone();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
  yAxis.crossVectors(zAxis, xAxis).normalize();
  m.makeBasis(xAxis, yAxis, zAxis);
  
  hologramPivot.rotation.setFromRotationMatrix(m);
  hologramPivot.rotation.y += hologramYawOffset;
  hologramPivot.rotation.x += hologramPitchOffset;
  
  let currentScale = Math.max(0.5, Math.min(2.5, anchorHand.smoothedPalmWidth * 11.5));
  
  processPinchEvents(anchorHand, controlHand);
  
  // Two hand transforms
  if (handsData.left.detected && handsData.right.detected) {
    if (handsData.left.gesture === 'PINCH' && handsData.right.gesture === 'PINCH') {
      if (!scaleModeActive) {
        scaleModeActive = true;
        initialTwoHandDist = getTwoHandDist();
        initialHoloScale = currentScale;
        
        document.getElementById('scanner-hud').classList.remove('hidden');
        document.getElementById('scan-target').innerText = "SCALING OBJECT";
        document.getElementById('scan-confidence').innerText = "CALIBRATING";
      } else {
        const curDist = getTwoHandDist();
        const distRatio = curDist / (initialTwoHandDist || 1.0);
        currentScale = initialHoloScale * distRatio;
        
        document.getElementById('scan-confidence').innerText = `${(distRatio * 100).toFixed(0)}%`;
      }
    } else {
      scaleModeActive = false;
    }
    
    // Rotate object based on hand-to-hand rotation offsets
    const leftPos = handsData.left.smoothedPos;
    const rightPos = handsData.right.smoothedPos;
    const angleRad = Math.atan2(rightPos.y - leftPos.y, rightPos.x - leftPos.x);
    if (Math.abs(angleRad) > 0.05) {
      hologramYawOffset = angleRad * 1.5;
    }
  } else {
    scaleModeActive = false;
  }
  
  hologramPivot.scale.set(currentScale, currentScale, currentScale);
  
  document.getElementById('diag-scale').innerText = `${currentScale.toFixed(2)}x`;
  document.getElementById('diag-rotation').innerText = `${(hologramPivot.rotation.y * (180/Math.PI)).toFixed(0)}°`;
  
  routeGestureIntents(anchorHand);
  
  if (showLandmarks) {
    if (handsData.left.detected) drawHandSkeleton(handsData.left.landmarks);
    if (handsData.right.detected) drawHandSkeleton(handsData.right.landmarks);
  }
}

function getTwoHandDist() {
  return handsData.left.smoothedPos.distanceTo(handsData.right.smoothedPos);
}

let prevPinchState = false;
function processPinchEvents(anchorHand, controlHand) {
  const activeHand = controlHand || anchorHand;
  const isPinching = activeHand.gesture === 'PINCH';
  
  if (isPinching && !prevPinchState) {
    onPinchStart(activeHand);
  } else if (isPinching && prevPinchState) {
    onPinchHold(activeHand);
  } else if (!isPinching && prevPinchState) {
    onPinchRelease(activeHand);
  }
  
  prevPinchState = isPinching;
}

function onPinchStart(hand) {
  objectGrabbed = true;
  hudPulseAlpha = 0.5;
}

function onPinchHold(hand) {
  const tip = hand.landmarks[8];
  
  const ndcX = (1.0 - tip.x) * 2.0 - 1.0;
  const ndcY = -tip.y * 2.0 + 1.0;
  
  const vector = new THREE.Vector3(ndcX, ndcY, 0.5);
  vector.unproject(camera);
  const dir = vector.sub(camera.position).normalize();
  
  const targetDist = hologramPivot.position.distanceTo(camera.position);
  targetGrabPos = camera.position.clone().add(dir.multiplyScalar(targetDist));
  
  const relativeGrabTarget = targetGrabPos.clone().sub(hologramPivot.position);
  // Grab offset LERPing for physics-like feel (Upgrade 7)
  grabOffset.lerp(relativeGrabTarget, 0.15); 
  
  if (activeHologramGroup) {
    activeHologramGroup.position.copy(grabOffset);
  }
}

function onPinchRelease(hand) {
  objectGrabbed = false;
  const glideInterval = setInterval(() => {
    if (objectGrabbed) {
      clearInterval(glideInterval);
      return;
    }
    grabOffset.lerp(new THREE.Vector3(0, 1.2, 0), 0.12);
    if (activeHologramGroup) {
      activeHologramGroup.position.copy(grabOffset);
    }
    if (grabOffset.distanceTo(new THREE.Vector3(0, 1.2, 0)) < 0.05) {
      grabOffset.set(0, 1.2, 0);
      if (activeHologramGroup) activeHologramGroup.position.copy(grabOffset);
      clearInterval(glideInterval);
    }
  }, 16);
}

// -------------------------------------------------------------
// REFINED SIMPLIFIED GESTURE ACTIONS ENGINE (UPGRADE 6)
// -------------------------------------------------------------
let lastGestureCycleTime = 0;
let gestureCooldown = 1200; // Swipe cooldown (1.2s - Upgrade 6)

function routeGestureIntents(anchorHand) {
  const time = performance.now();
  const gesture = anchorHand.gesture;
  
  // 1. FIST -> Destroy hologram
  if (gesture === 'FIST') {
    if (activeHologramGroup && activeHologramGroup.children.length > 0) {
      hologramPivot.remove(activeHologramGroup);
      disposeHierarchy(activeHologramGroup);
      activeHologramGroup = new THREE.Group();
      hologramPivot.add(activeHologramGroup);
      
      displayObjectFacts('none', {
        title: "OBJECT DELETED",
        description: "Summon system offline. Hold Open Palm in front of lens to spawn target object.",
        use_case: "Hologram destroyed by user fist gesture.",
        fact: "OS standing by. Swipe left/right to change selection."
      });
      triggerHUDNotification("OBJECT DELETED");
    }
  }
  
  // 2. OPEN PALM -> Spawn hologram
  if (gesture === 'OPEN_PALM') {
    if (activeHologramGroup && activeHologramGroup.children.length === 0) {
      summonObject(summonedClass);
    }
  }
  
  // 3. SWIPE RIGHT -> Cycle next object (Upgrade 6)
  if (gesture === 'SWIPE_RIGHT') {
    if (time - lastGestureCycleTime > gestureCooldown) {
      const classes = ['earth', 'drone', 'ai_assistant', 'planet', 'sword', 'car', 'cube'];
      let idx = classes.indexOf(summonedClass);
      idx = (idx + 1) % classes.length;
      summonObject(classes[idx]);
      lastGestureCycleTime = time;
      triggerHUDNotification("NEXT TARGET");
    }
  }
  
  // 4. SWIPE LEFT -> Cycle previous object (Upgrade 6)
  if (gesture === 'SWIPE_LEFT') {
    if (time - lastGestureCycleTime > gestureCooldown) {
      const classes = ['earth', 'drone', 'ai_assistant', 'planet', 'sword', 'car', 'cube'];
      let idx = classes.indexOf(summonedClass);
      idx = (idx - 1 + classes.length) % classes.length;
      summonObject(classes[idx]);
      lastGestureCycleTime = time;
      triggerHUDNotification("PREV TARGET");
    }
  }
  
  // Thumbs up + Open Palm screenshot gesture (Upgrade 10)
  if (handsData.left.detected && handsData.right.detected) {
    const lG = handsData.left.gesture;
    const rG = handsData.right.gesture;
    if ((lG === 'OPEN_PALM' && rG === 'THUMBS_UP') || (lG === 'THUMBS_UP' && rG === 'OPEN_PALM')) {
      if (time - lastScreenshotGestureTime > 2000) {
        triggerScreenshot();
        lastScreenshotGestureTime = time;
      }
    }
  }
}

let lastScreenshotGestureTime = 0;

// Draw skeleton lines
function drawHandSkeleton(landmarks) {
  const width = hudCanvas.width;
  const height = hudCanvas.height;
  
  hudCtx.strokeStyle = CONNECTION_COLOR;
  hudCtx.lineWidth = 2.5;
  
  const connections = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [9, 10], [10, 11], [11, 12],
    [13, 14], [14, 15], [15, 16],
    [0, 17], [17, 18], [18, 19], [19, 20],
    [5, 9], [9, 13], [13, 17]
  ];
  
  connections.forEach(conn => {
    const pt1 = landmarks[conn[0]];
    const pt2 = landmarks[conn[1]];
    
    hudCtx.beginPath();
    hudCtx.moveTo((1.0 - pt1.x) * width, pt1.y * height);
    hudCtx.lineTo((1.0 - pt2.x) * width, pt2.y * height);
    hudCtx.stroke();
  });
  
  // In Interview Mode or Developer Mode, draw hand dots (Upgrade 3 & 12)
  if (hudMode === 'interview' || hudMode === 'developer') {
    hudCtx.fillStyle = LANDMARK_COLOR;
    for (let i = 0; i < landmarks.length; i++) {
      const pt = landmarks[i];
      hudCtx.beginPath();
      hudCtx.arc((1.0 - pt.x) * width, pt.y * height, 5, 0, Math.PI * 2);
      hudCtx.fill();
      
      if ([4, 8, 12, 16, 20].includes(i)) {
        hudCtx.strokeStyle = 'rgba(255, 0, 127, 0.8)';
        hudCtx.lineWidth = 1.5;
        hudCtx.beginPath();
        hudCtx.arc((1.0 - pt.x) * width, pt.y * height, 10, 0, Math.PI * 2);
        hudCtx.stroke();
      }
    }
  }
}

// -------------------------------------------------------------
// WEBSOCKET & YOLO PIPELINE
// -------------------------------------------------------------
function initWebSocket() {
  const wsStatus = document.getElementById('connection-status');
  const wsVal = wsStatus.querySelector('.telemetry-value');
  const wsDot = wsStatus.querySelector('.status-dot');
  
  wsConnection = new WebSocket('ws://localhost:8000/ws');
  
  wsConnection.onopen = () => {
    wsVal.innerText = "CONNECTED";
    wsDot.className = "status-dot online";
    transmitVideoFrame();
  };
  
  wsConnection.onclose = () => {
    wsVal.innerText = "DISCONNECTED";
    wsDot.className = "status-dot offline";
    if (starkOSRunning) {
      setTimeout(initWebSocket, 5000);
    }
  };
  
  wsConnection.onerror = (err) => {
    console.error(err);
  };
  
  wsConnection.onmessage = (event) => {
    const response = JSON.parse(event.data);
    if (response.detections) {
      processDetections(response.detections);
    }
  };
}

function transmitVideoFrame() {
  if (!starkOSRunning || !wsConnection || wsConnection.readyState !== WebSocket.OPEN) return;
  
  if (isHandDetected && activeHologramGroup) {
    const sendCanvas = document.createElement('canvas');
    sendCanvas.width = 640;
    sendCanvas.height = 480;
    const sCtx = sendCanvas.getContext('2d');
    
    sCtx.drawImage(segCanvas, 0, 0, 640, 480);
    sCtx.drawImage(threeCanvas, 0, 0, 640, 480);
    
    const base64Img = sendCanvas.toDataURL('image/jpeg', 0.65);
    
    const payload = {
      image: base64Img,
      hand_detected: isHandDetected,
      summoned_class: summonedClass
    };
    
    const startTime = performance.now();
    wsConnection.send(JSON.stringify(payload));
    wsConnection.userData = { startTime: startTime };
  }
  
  setTimeout(transmitVideoFrame, 80);
}

function processDetections(detections) {
  if (!starkOSRunning) return;
  
  if (wsConnection.userData && wsConnection.userData.startTime) {
    const lat = Math.round(performance.now() - wsConnection.userData.startTime);
    document.getElementById('latency-value').innerText = `${lat} ms`;
  }
  
  let matchClass = '';
  switch (summonedClass) {
    case 'car': matchClass = 'car'; break;
    case 'earth':
    case 'planet': matchClass = 'sports ball'; break;
    case 'drone': matchClass = 'aeroplane'; break;
    case 'sword': matchClass = 'knife'; break;
  }
  
  let targetDet = null;
  if (matchClass !== '') {
    const matches = detections.filter(d => d.class === matchClass);
    if (matches.length > 0) {
      targetDet = matches.reduce((prev, current) => (prev.confidence > current.confidence) ? prev : current);
    }
  }
  
  if (!targetDet && detections.length > 0) {
    targetDet = detections.reduce((prev, current) => (prev.confidence > current.confidence) ? prev : current);
  }
  
  if (targetDet) {
    let mappedLabel = targetDet.class.toUpperCase();
    if (targetDet.class === 'sports ball') {
      mappedLabel = summonedClass === 'earth' ? 'HOLOGRAPHIC EARTH' : 'PLANET SATURN';
    } else if (targetDet.class === 'aeroplane') {
      mappedLabel = 'AI DRONE';
    } else if (targetDet.class === 'knife' || targetDet.class === 'scissors') {
      mappedLabel = 'PLASMA SWORD';
    } else if (targetDet.class === 'car') {
      mappedLabel = 'HOVER CAR';
    } else if (targetDet.class === 'person' || targetDet.class === 'teddy bear') {
      mappedLabel = 'AI ASSISTANT'; // Renamed (Upgrade 5)
    }
    
    activeDetection = {
      box: targetDet.box,
      confidence: targetDet.confidence,
      class: mappedLabel
    };
    
    updateScannerHUD(mappedLabel, targetDet.confidence);
  } else {
    simulateYOLODetection();
  }
}

function drawHUDOverlay() {
  const width = hudCanvas.width;
  const height = hudCanvas.height;
  
  if (isHandDetected && activeHologramGroup) {
    // Only show HUD targeting overlays in Content Mode / Interview Mode (Upgrade 3)
    drawHoloTargetLock();
    
    let box = null;
    let label = summonedClass.toUpperCase();
    let conf = 0.98;
    
    if (inferenceMode === 'backend' && activeDetection) {
      const b = activeDetection.box;
      const x1 = (b[0] / 640.0) * width;
      const y1 = (b[1] / 480.0) * height;
      const w = ((b[2] - b[0]) / 640.0) * width;
      const h = ((b[3] - b[1]) / 480.0) * height;
      box = { x: x1, y: y1, w: w, h: h };
      label = activeDetection.class;
      conf = activeDetection.confidence;
    } else {
      box = calculateProjectedBoundingBox();
    }
    
    if (box) {
      hudCtx.strokeStyle = 'rgba(255, 0, 127, 0.8)';
      hudCtx.lineWidth = 2;
      hudCtx.shadowColor = 'rgba(255, 0, 127, 0.5)';
      hudCtx.shadowBlur = 10;
      
      const len = Math.min(box.w, box.h) * 0.2;
      
      // Top Left
      hudCtx.beginPath();
      hudCtx.moveTo(box.x, box.y + len);
      hudCtx.lineTo(box.x, box.y);
      hudCtx.lineTo(box.x + len, box.y);
      hudCtx.stroke();
      
      // Top Right
      hudCtx.beginPath();
      hudCtx.moveTo(box.x + box.w - len, box.y);
      hudCtx.lineTo(box.x + box.w, box.y);
      hudCtx.lineTo(box.x + box.w, box.y + len);
      hudCtx.stroke();
      
      // Bottom Left
      hudCtx.beginPath();
      hudCtx.moveTo(box.x, box.y + box.h - len);
      hudCtx.lineTo(box.x, box.y + box.h);
      hudCtx.lineTo(box.x + len, box.y + box.h);
      hudCtx.stroke();
      
      // Bottom Right
      hudCtx.beginPath();
      hudCtx.moveTo(box.x + box.w - len, box.y + box.h);
      hudCtx.lineTo(box.x + box.w, box.y + box.h);
      hudCtx.lineTo(box.x + box.w, box.y + box.h - len);
      hudCtx.stroke();
      
      hudCtx.fillStyle = 'rgba(255, 0, 127, 0.05)';
      hudCtx.fillRect(box.x, box.y, box.w, box.h);
      
      hudCtx.fillStyle = 'rgba(255, 0, 127, 0.85)';
      hudCtx.fillRect(box.x, box.y - 20, Math.max(160, box.w * 0.55), 20);
      
      hudCtx.shadowBlur = 0;
      hudCtx.fillStyle = '#ffffff';
      hudCtx.font = `bold 10px Orbitron`;
      hudCtx.fillText(`TARGET LOCKED: ${label} [${(conf * 100).toFixed(1)}%]`, box.x + 8, box.y - 6);
      
      const scannerHUD = document.getElementById('scanner-hud');
      scannerHUD.style.left = `${box.x + box.w + 15}px`;
      scannerHUD.style.top = `${box.y}px`;
    }
  }
}

function drawHoloTargetLock() {
  const width = hudCanvas.width;
  const height = hudCanvas.height;
  
  const tempV = hologramPivot.position.clone();
  tempV.project(camera);
  
  const x = (tempV.x * 0.5 + 0.5) * width;
  const y = (-(tempV.y * 0.5) + 0.5) * height;
  
  hudCtx.strokeStyle = 'rgba(0, 229, 255, 0.5)';
  hudCtx.lineWidth = 1.0;
  hudCtx.beginPath();
  hudCtx.arc(x, y, 20, 0, Math.PI * 2);
  hudCtx.stroke();
  
  hudCtx.beginPath();
  hudCtx.arc(x, y, 4, 0, Math.PI * 2);
  hudCtx.fillStyle = 'rgba(0, 229, 255, 0.8)';
  hudCtx.fill();
  
  hudCtx.beginPath();
  hudCtx.moveTo(x - 30, y); hudCtx.lineTo(x - 10, y);
  hudCtx.moveTo(x + 10, y); hudCtx.lineTo(x + 30, y);
  hudCtx.moveTo(x, y - 30); hudCtx.lineTo(x, y - 10);
  hudCtx.moveTo(x, y + 10); hudCtx.lineTo(x, y + 30);
  hudCtx.stroke();
}

function calculateProjectedBoundingBox() {
  const width = hudCanvas.width;
  const height = hudCanvas.height;
  const pos = activeHologramGroup.getWorldPosition(new THREE.Vector3());
  const screenPos = pos.clone().project(camera);
  const x = (screenPos.x * 0.5 + 0.5) * width;
  const y = (-(screenPos.y * 0.5) + 0.5) * height;
  const scale = hologramPivot.scale.x;
  const distance = camera.position.distanceTo(pos);
  const baseSize = 250;
  const size = (baseSize * scale) / distance;
  
  return { x: x - size / 2.0, y: y - size / 2.0 - 20, w: size, h: size };
}

function simulateYOLODetection() {
  activeDetection = null;
  let customLabel = summonedClass.toUpperCase();
  if (summonedClass === 'earth') customLabel = 'HOLOGRAPHIC EARTH';
  if (summonedClass === 'planet') customLabel = 'PLANET SATURN';
  if (summonedClass === 'drone') customLabel = 'AI DRONE';
  if (summonedClass === 'ai_assistant') customLabel = 'AI ASSISTANT';
  if (summonedClass === 'sword') customLabel = 'PLASMA SWORD';
  if (summonedClass === 'car') customLabel = 'HOVER CAR';
  if (summonedClass === 'cube') customLabel = 'HYPERCUBE';
  
  updateScannerHUD(customLabel, 0.95 + Math.random() * 0.04);
}

function updateScannerHUD(targetClass, confidence) {
  const scannerHUD = document.getElementById('scanner-hud');
  scannerHUD.classList.remove('hidden');
  document.getElementById('scan-target').innerText = targetClass;
  document.getElementById('scan-confidence').innerText = `${(confidence * 100).toFixed(1)}%`;
}

// -------------------------------------------------------------
// HUD MODE CONTROLLER (UPGRADE 3 & 12)
// -------------------------------------------------------------
function setHUDMode(mode) {
  hudMode = mode;
  
  // Sync buttons styles in footer
  document.querySelectorAll('.hud-footer .footer-btn').forEach(btn => {
    btn.classList.remove('active');
  });
  
  const activeBtn = document.getElementById(`btn-mode-${mode}`);
  if (activeBtn) activeBtn.classList.add('active');
  
  const diagPanel = document.getElementById('diagnostics-panel');
  const leftSidebar = document.getElementById('left-sidebar');
  const rightPanels = document.getElementById('right-panels');
  const scannerHUD = document.getElementById('scanner-hud');
  
  if (mode === 'content') {
    // CONTENT MODE: Hide landmarks, skeleton overlays, diagnostics lists (Upgrade 3 & 11)
    showLandmarks = false;
    diagPanel.classList.add('hidden');
    leftSidebar.classList.remove('hidden');
    rightPanels.classList.remove('hidden');
  } else if (mode === 'interview') {
    // INTERVIEW MODE: Show landmarks, skeletons, diagnostics telemetry (Upgrade 12)
    showLandmarks = true;
    diagPanel.classList.remove('hidden');
    leftSidebar.classList.remove('hidden');
    rightPanels.classList.remove('hidden');
  } else if (mode === 'developer') {
    // DEV MODE: Show full diagnostics, skeletons, and YOLO locks
    showLandmarks = true;
    diagPanel.classList.remove('hidden');
    leftSidebar.classList.remove('hidden');
    rightPanels.classList.remove('hidden');
  }
}

// -------------------------------------------------------------
// AI KNOWLEDGE DATABASE
// -------------------------------------------------------------
function updateKnowledgeHUD(type) {
  // Support renamed AI Assistant key
  const profileKey = type === 'ai_assistant' ? 'ai_assistant' : type;
  
  const api_key = localStorage.getItem('gemini_api_key');
  
  fetch('/api/facts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ object_name: profileKey, api_key: api_key })
  })
  .then(res => res.json())
  .then(data => {
    const profile = objectProfiles[profileKey] || data;
    displayObjectFacts(profileKey, profile);
  })
  .catch(err => {
    const profile = objectProfiles[profileKey] || LOCAL_FACTS[profileKey];
    displayObjectFacts(profileKey, profile);
  });
}

function displayObjectFacts(type, data) {
  if (!data) return;
  
  const titleElem = document.getElementById('obj-title');
  titleElem.innerText = data.title || `HOLOGRAPHIC ${type.toUpperCase()}`;
  
  const attrs = data.attributes || {};
  const keys = Object.keys(attrs);
  
  for (let i = 1; i <= 4; i++) {
    const cell = document.getElementById(`spec-${i}`);
    if (cell) {
      const key = keys[i - 1];
      if (key) {
        cell.previousElementSibling.innerText = key;
        cell.innerText = attrs[key];
        cell.parentElement.style.display = 'flex';
      } else {
        cell.parentElement.style.display = 'none';
      }
    }
  }
  
  typewriteText('obj-description', data.description || '');
  typewriteText('obj-use-case', data.use_case || '');
  typewriteText('obj-fact', data.fact || '');
}

function typewriteText(elementId, text) {
  const elem = document.getElementById(elementId);
  if (!elem) return;
  elem.innerText = '';
  let index = 0;
  function type() {
    if (index < text.length) {
      elem.innerText += text.charAt(index);
      index++;
      setTimeout(type, 10);
    }
  }
  type();
}

function saveApiKey() {
  const key = document.getElementById('gemini-api-key').value.trim();
  if (key) {
    localStorage.setItem('gemini_api_key', key);
    alert("Gemini Developer API Key saved.");
  } else {
    localStorage.removeItem('gemini_api_key');
    alert("API Key cleared.");
  }
}

function toggleBackendMode() {
  const btn = document.getElementById('btn-toggle-backend');
  if (inferenceMode === 'backend') {
    inferenceMode = 'simulated';
    btn.innerHTML = '<span>SWITCH INFERENCE: CLIENT (SIM)</span>';
    btn.classList.add('action-btn');
    document.getElementById('latency-value').innerText = '-- ms';
  } else {
    inferenceMode = 'backend';
    btn.innerHTML = '<span>SWITCH INFERENCE: BACKEND</span>';
    btn.classList.remove('action-btn');
  }
}

function toggleLandmarks() {
  const btn = document.getElementById('btn-toggle-landmarks');
  showLandmarks = !showLandmarks;
  btn.innerHTML = showLandmarks ? '<span>HIDE LANDMARKS</span>' : '<span>SHOW LANDMARKS</span>';
}

// -------------------------------------------------------------
// SCREENSHOT ENGINE
// -------------------------------------------------------------
function triggerScreenshot() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  
  const snapCanvas = document.createElement('canvas');
  snapCanvas.width = width;
  snapCanvas.height = height;
  const sCtx = snapCanvas.getContext('2d');
  
  sCtx.drawImage(segCanvas, 0, 0, width, height);
  sCtx.drawImage(threeCanvas, 0, 0, width, height);
  sCtx.drawImage(hudCanvas, 0, 0, width, height);
  
  const imgData = snapCanvas.toDataURL('image/png');
  
  const flash = document.getElementById('flash-overlay');
  flash.style.opacity = '1';
  setTimeout(() => { flash.style.opacity = '0'; }, 300);
  
  const link = document.createElement('a');
  link.download = `stark_os_screenshot_${Date.now()}.png`;
  link.href = imgData;
  link.click();
  
  fetch('/api/save_screenshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: imgData,
      filename: `screenshot_${Date.now()}.png`
    })
  })
  .then(res => res.json())
  .then(res => {
    screenshotsCount++;
    document.getElementById('diag-screenshots-count').innerText = `${screenshotsCount} SAVED`;
    triggerHUDNotification("SCREENSHOT SAVED");
  })
  .catch(err => {
    console.error("Failed to upload screenshot: ", err);
  });
}

function triggerHUDNotification(text) {
  hudPulseAlpha = 1.0;
  const note = document.createElement('div');
  note.className = 'scanner-panel';
  note.style.position = 'absolute';
  note.style.top = '100px';
  note.style.left = 'calc(50% - 140px)';
  note.style.zIndex = '15';
  note.style.border = '1px solid #00ff66';
  note.style.boxShadow = '0 0 15px rgba(0, 255, 102, 0.4)';
  note.innerHTML = `<div class="scanner-header" style="color:#00ff66;">SYSTEM NOTIFICATION</div>
                    <div style="font-size:11px;text-align:center;font-weight:bold;color:#fff;">${text}</div>`;
  document.body.appendChild(note);
  setTimeout(() => { note.remove(); }, 2000);
}

// -------------------------------------------------------------
// SCREEN RECORDING SYSTEM
// -------------------------------------------------------------
function toggleRecording() {
  const btn = document.getElementById('btn-record');
  const txt = document.getElementById('record-btn-text');
  const statsHUD = document.getElementById('record-stats-hud');
  
  if (!recordingActive) {
    recordedChunks = [];
    
    const width = window.innerWidth;
    const height = window.innerHeight;
    const captureCanvas = document.createElement('canvas');
    captureCanvas.width = 1280; 
    captureCanvas.height = 720;
    const cCtx = captureCanvas.getContext('2d');
    
    const canvasStream = captureCanvas.captureStream(30); 
    
    const drawCaptureInterval = setInterval(() => {
      if (!recordingActive) {
        clearInterval(drawCaptureInterval);
        return;
      }
      cCtx.clearRect(0,0,1280,720);
      cCtx.drawImage(segCanvas, 0, 0, 1280, 720);
      cCtx.drawImage(threeCanvas, 0, 0, 1280, 720);
      cCtx.drawImage(hudCanvas, 0, 0, 1280, 720);
    }, 33);
    
    let options = { mimeType: 'video/webm;codecs=vp8' };
    try {
      mediaRecorder = new MediaRecorder(canvasStream, options);
    } catch (e) {
      mediaRecorder = new MediaRecorder(canvasStream);
    }
    
    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };
    
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      const sizeMB = (blob.size / (1024 * 1024)).toFixed(2);
      document.getElementById('rec-size').innerText = `${sizeMB} MB`;
      
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stark_os_reel_${Date.now()}.webm`;
      a.click();
      
      const formData = new FormData();
      formData.append('file', blob, `video_${Date.now()}.webm`);
      formData.append('object_name', summonedClass);
      formData.append('scale', hologramPivot.scale.x.toString());
      formData.append('rotation', hologramPivot.rotation.y.toString());
      formData.append('background', activeBackground);
      
      fetch('/api/save_recording', {
        method: 'POST',
        body: formData
      })
      .then(res => res.json())
      .then(res => {
        triggerHUDNotification("EXPORT PACKAGE GENERATED");
      })
      .catch(err => {
        console.error("Failed to save recording package: ", err);
      });
    };
    
    mediaRecorder.start();
    recordingActive = true;
    
    btn.classList.add('recording');
    txt.innerText = "STOP RECORDING";
    statsHUD.classList.remove('hidden');
    
    recordStartTime = performance.now();
    recordTimerInterval = setInterval(() => {
      const elapsed = Math.round((performance.now() - recordStartTime) / 1000);
      const min = Math.floor(elapsed / 60).toString().padStart(2, '0');
      const sec = (elapsed % 60).toString().padStart(2, '0');
      document.getElementById('rec-duration').innerText = `${min}:${sec}`;
    }, 1000);
    
  } else {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }
    recordingActive = false;
    
    btn.classList.remove('recording');
    txt.innerText = "START RECORDING";
    clearInterval(recordTimerInterval);
  }
}

// -------------------------------------------------------------
// AUTOMATED DEMO MODE SEQUENCE
// -------------------------------------------------------------
function triggerAutoDemoMode() {
  if (autoDemoActive) {
    clearInterval(autoDemoTimer);
    autoDemoActive = false;
    document.getElementById('btn-auto-demo').classList.remove('recording');
    triggerHUDNotification("DEMO MODE HALTED");
    return;
  }
  
  autoDemoActive = true;
  document.getElementById('btn-auto-demo').classList.add('recording');
  triggerHUDNotification("DEMO MODE BOOTED");
  
  summonObject('earth');
  
  let step = 0;
  autoDemoTimer = setInterval(() => {
    if (!autoDemoActive) {
      clearInterval(autoDemoTimer);
      return;
    }
    
    step++;
    if (step === 1) {
      hologramPivot.scale.set(1.8, 1.8, 1.8);
      setTimeout(() => { triggerScreenshot(); }, 1000);
    } else if (step === 2) {
      summonObject('drone');
    } else if (step === 3) {
      hologramPivot.scale.set(1.5, 1.5, 1.5);
      setTimeout(() => { triggerScreenshot(); }, 1000);
    } else if (step === 4) {
      summonObject('ai_assistant'); // Renamed key (Upgrade 5)
    } else if (step === 5) {
      setTimeout(() => { triggerScreenshot(); }, 1000);
    } else if (step === 6) {
      summonObject('earth');
      autoDemoActive = false;
      document.getElementById('btn-auto-demo').classList.remove('recording');
      triggerHUDNotification("DEMO COMPLETED");
      clearInterval(autoDemoTimer);
    }
  }, 4000); 
}

// -------------------------------------------------------------
// CUSTOM MODEL UPLOADER
// -------------------------------------------------------------
function handleCustomModelUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  
  const statusElem = document.getElementById('file-upload-status');
  statusElem.innerText = `Loading: ${file.name}`;
  
  const reader = new FileReader();
  const fileExtension = file.name.split('.').pop().toLowerCase();
  
  if (fileExtension === 'glb' || fileExtension === 'gltf') {
    reader.onload = function(e) {
      const contents = e.target.result;
      const loader = new THREE.GLTFLoader();
      loader.parse(contents, '', (gltf) => {
        setupUploadedModel(gltf.scene, file.name);
      }, (err) => {
        statusElem.innerText = "Error parsing GLTF/GLB";
        console.error(err);
      });
    };
    reader.readAsArrayBuffer(file);
  } else if (fileExtension === 'obj') {
    reader.onload = function(e) {
      const contents = e.target.result;
      const loader = new THREE.OBJLoader();
      const model = loader.parse(contents);
      setupUploadedModel(model, file.name);
    };
    reader.readAsText(file);
  }
}

function setupUploadedModel(object, name) {
  if (activeHologramGroup) {
    hologramPivot.remove(activeHologramGroup);
    disposeHierarchy(activeHologramGroup);
  }
  
  activeHologramGroup = new THREE.Group();
  hologramPivot.add(activeHologramGroup);
  activeHologramGroup.position.copy(grabOffset);
  
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const scale = 2.4 / maxDim;
  object.scale.set(scale, scale, scale);
  
  const center = box.getCenter(new THREE.Vector3());
  object.position.x = -center.x * scale;
  object.position.y = -center.y * scale;
  object.position.z = -center.z * scale;
  
  object.traverse((child) => {
    if (child.isMesh) {
      child.material = new THREE.MeshPhongMaterial({
        color: 0x00e5ff,
        emissive: 0x002233,
        wireframe: true,
        transparent: true,
        opacity: 0.5
      });
    }
  });
  
  activeHologramGroup.add(object);
  activeHologramGroup.userData = {
    animate: (time) => { object.rotation.y = time * 0.25; }
  };
  
  document.getElementById('file-upload-status').innerText = `Loaded: ${name}`;
  
  displayObjectFacts(name.split('.')[0], {
    title: name.split('.')[0].toUpperCase(),
    attributes: { "FORMAT": name.split('.').pop().toUpperCase(), "STATUS": "PARSED" },
    description: "Custom user-loaded 3D polygonal geometry mesh.",
    use_case: "Interactive testing and spatial coordinate integration.",
    fact: "Loaded dynamically in browser using ArrayBuffer parser loaders."
  });
  
  triggerSpawnAnimation();
}

// -------------------------------------------------------------
// MAIN RENDER LOOP (60 FPS)
// -------------------------------------------------------------
function animate() {
  requestAnimationFrame(animate);
  
  // Skip logic if OS is shut down (Upgrade 1)
  if (!starkOSRunning) return;
  
  const time = performance.now() * 0.001;
  
  frameCount++;
  if (time - lastFpsTime >= 1.0) {
    fps = frameCount;
    frameCount = 0;
    lastFpsTime = time;
    document.getElementById('fps-value').innerText = fps.toString().padStart(2, '0');
  }
  
  hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  
  if (activeHologramGroup && activeHologramGroup.userData && activeHologramGroup.userData.animate) {
    activeHologramGroup.userData.animate(time);
  }
  
  updateParticles();
  
  // Cinematic camera orbiting sweep in Recording Mode
  if (recordingActive || autoDemoActive) {
    camera.position.x = Math.sin(time * 0.4) * 16;
    camera.position.z = Math.cos(time * 0.4) * 16;
    camera.lookAt(new THREE.Vector3(0, 1, 0));
  } else {
    camera.position.set(0, 0, 18);
    camera.lookAt(new THREE.Vector3(0, 0, 0));
  }
  
  if (isHandDetected) {
    drawHUDOverlay();
  }
  
  if (hudPulseAlpha > 0.01) {
    hudCtx.strokeStyle = `rgba(0, 229, 255, ${hudPulseAlpha})`;
    hudCtx.lineWidth = 8 * hudPulseAlpha;
    hudCtx.strokeRect(40, 40, hudCanvas.width - 80, hudCanvas.height - 80);
    hudPulseAlpha -= 0.04;
  }
  
  renderer.render(scene, camera);
}

// Local facts backup
const LOCAL_FACTS = {
  "earth": {
    "title": "HOLOGRAPHIC EARTH",
    "attributes": { "RADIUS": "6,371 KM", "ORBIT": "107,200 KM/H", "DIST": "149M KM", "POP": "8.1 BILLION" },
    "description": "A real-time volumetric model of Earth showing active climate tracking, atmospheric vectors, and tectonic fault mapping.",
    "use_case": "Macro environmental research, logistical flight corridor mapping, and global asset coordination.",
    "fact": "Earth is the only known planetary body with active plate tectonics and liquid surface oceans."
  },
  "sword": {
    "title": "PLASMA SWORD",
    "attributes": { "TEMP": "35,000 K", "POWER": "4.2 GigaW", "LENGTH": "1.1 M", "FIELD": "0.85 T" },
    "description": "A high-frequency tactical plasma blade constrained by a localized toroidal magnetic field emitter.",
    "use_case": "Close-quarters structural breach containment and precision atomic thermal cutting.",
    "fact": "Ionized hydrogen particles are magnetically accelerated through a closed feedback loop inside the hilt."
  },
  "car": {
    "title": "HOVER CAR",
    "attributes": { "SPEED": "340 MPH", "DRIVE": "QUANTUM", "FUEL": "COLD FUSION", "BODY": "AEROGEL" },
    "description": "A streamlined, autonomous urban hover vehicle using quantum-locking magnetic levitation.",
    "use_case": "Intra-city rapid transport networks and executive autonomous air shuttle lanes.",
    "fact": "Quantum locking allows the vehicle to float along pre-defined high-intensity magnetic road lines."
  },
  "drone": {
    "title": "AI DRONE",
    "attributes": { "FLIGHT": "85 MINS", "COMPUTE": "120 TOPS", "CAMERA": "LIDAR", "ENGINE": "JET TURBINE" },
    "description": "A fully autonomous surveillance quadcopter drone fitted with on-board computer vision classification nodes.",
    "use_case": "Precision boundary mapping, agricultural monitoring, and search-and-rescue automation.",
    "fact": "The drone runs a compressed neural net on-board, allowing real-time navigation in GPS-denied environments."
  },
  "ai_assistant": {
    "title": "AI ASSISTANT",
    "attributes": { "MODEL": "SYNTH-V5", "RATE": "4.8 EFLOPS", "AXES": "DYNAMIC", "ALTITUDE": "0.6 M" },
    "description": "A floating mechanical companion module executing Stark OS voice heuristics, memory partitions, and visual diagnostics.",
    "use_case": "Personal lab assistance, automated code compilation tests, and server hardware diagnostics.",
    "fact": "Equipped with micro-thrusters and a gyro-stabilized core to maintain flat hover states during manipulation."
  },
  "cube": {
    "title": "HYPERCUBE",
    "attributes": { "INDEX": "4D TESS", "CAPACITY": "8.4 YB", "CORE": "QUANTUM", "FREQ": "720 GHZ" },
    "description": "A multi-dimensional volumetric data cube mapping high-density neural matrices and quantum encryption keys.",
    "use_case": "Volumetric memory visualizing, quantum key cryptography, and server matrix indexing.",
    "fact": "The model represents a 4-dimensional tesseract rotating through three-dimensional Cartesian space."
  },
  "planet": {
    "title": "PLANET SATURN",
    "attributes": { "RADIUS": "58,232 KM", "MOONS": "146 ACT", "WIDTH": "282,000 KM", "DAY": "10H 33M" },
    "description": "A gaseous planet model displaying Saturn's atmospheric bands, ring dust systems, and orbital satellites.",
    "use_case": "Astrophysics gravity modeling and stellar cartography navigation validation.",
    "fact": "Saturn's rings are not solid, but are composed of billions of individual ice and rock particles."
  }
};
const LANDMARK_COLOR = '#00e5ff';
const CONNECTION_COLOR = 'rgba(0, 229, 255, 0.25)';

// Trigger a cinematic hologram spawn scale animation (Upgrade 13)
function triggerSpawnAnimation() {
  hudPulseAlpha = 1.0;
  
  if (!activeHologramGroup) return;
  
  // Set initial scale to 0.01 for entry transition
  activeHologramGroup.scale.set(0.01, 0.01, 0.01);
  
  let currentAnimScale = 0.01;
  const interval = setInterval(() => {
    if (!starkOSRunning || !activeHologramGroup) {
      clearInterval(interval);
      return;
    }
    
    currentAnimScale += 0.08;
    if (currentAnimScale >= 1.0) {
      currentAnimScale = 1.0;
      activeHologramGroup.scale.set(1.0, 1.0, 1.0);
      clearInterval(interval);
    } else {
      activeHologramGroup.scale.set(currentAnimScale, currentAnimScale, currentAnimScale);
    }
  }, 16);
}
