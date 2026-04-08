import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import Stats from 'stats.js';

// ─── Galaxy generation ────────────────────────────────────────────────────────

const GALAXY_RADIUS  = 14;
const ARMS           = 5;
const ARM_SPIN       = 1.8;
const SCATTER        = 0.28;
const SCATTER_POWER  = 3;

function buildGeometry(count: number): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const colors    = new Float32Array(count * 3);

  const cInner = new THREE.Color('#ff8040');
  const cOuter  = new THREE.Color('#2050e8');
  const tmp     = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;

    const r           = Math.sqrt(Math.random()) * GALAXY_RADIUS;
    const branchAngle = ((i % ARMS) / ARMS) * Math.PI * 2;
    const spinAngle   = r * ARM_SPIN;

    const scatter = (v: number) =>
      Math.pow(Math.random(), SCATTER_POWER) *
      (Math.random() < 0.5 ? 1 : -1) *
      SCATTER * v;

    positions[i3]     = Math.cos(branchAngle + spinAngle) * r + scatter(r);
    positions[i3 + 1] = scatter(r) * 0.25;
    positions[i3 + 2] = Math.sin(branchAngle + spinAngle) * r + scatter(r);

    tmp.lerpColors(cInner, cOuter, r / GALAXY_RADIUS);
    colors[i3]     = tmp.r;
    colors[i3 + 1] = tmp.g;
    colors[i3 + 2] = tmp.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(colors,    3));
  return geo;
}

// ─── DOM helpers ──────────────────────────────────────────────────────────────

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function fmt(n: number): string {
  return n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
    : `${(n / 1_000).toFixed(0)}K`;
}

function showOverlay(msg: string) {
  el('loading-text').textContent = msg;
  el('loading-overlay').classList.remove('hidden');
}

function hideOverlay() {
  const o = el('loading-overlay');
  o.classList.add('hidden');
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const container = el<HTMLDivElement>('canvas-container');

  // ── Scene ──
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x030308);

  // ── Camera ──
  const camera = new THREE.PerspectiveCamera(
    60, window.innerWidth / window.innerHeight, 0.1, 300,
  );
  camera.position.set(0, 10, 24);
  camera.lookAt(0, 0, 0);

  // ── Initial geometry & material ──
  showOverlay('Generating 1 000 000 points…');
  await new Promise(r => requestAnimationFrame(r));

  let currentCount = 1_000_000;
  let geometry     = buildGeometry(currentCount);

  // Single shared material — works identically with both renderers.
  // No custom shaders; all properties (size, sizeAttenuation, vertexColors)
  // are standard Three.js and handled by each renderer's built-in pipeline.
  const material = new THREE.PointsMaterial({
    size           : 0.025,
    sizeAttenuation: true,
    vertexColors   : true,
    depthWrite     : false,
    blending       : THREE.AdditiveBlending,
  });

  let points = new THREE.Points(geometry, material);
  scene.add(points);

  // ── WebGL renderer ──
  const webglCanvas = document.createElement('canvas');
  container.appendChild(webglCanvas);

  const webglRenderer = new THREE.WebGLRenderer({
    canvas          : webglCanvas,
    antialias       : false,
    powerPreference : 'high-performance',
  });
  webglRenderer.setSize(window.innerWidth, window.innerHeight);
  webglRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  // ── WebGPU renderer ──
  let webgpuRenderer : WebGPURenderer | null = null;
  let webgpuCanvas   : HTMLCanvasElement | null = null;
  let webgpuReady    = false;

  // ── Orbit controls ──
  let controls = new OrbitControls(camera, webglCanvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance   = 2;
  controls.maxDistance   = 80;

  // ── Stats ──
  const stats  = new Stats();
  stats.showPanel(0); // click panel to cycle FPS → MS → MB
  const statsWrap = document.createElement('div');
  statsWrap.id    = 'stats-container';
  statsWrap.appendChild(stats.dom);
  document.body.appendChild(statsWrap);

  // ── State ──
  type Mode = 'webgl' | 'webgpu';
  let currentMode   : Mode = 'webgl';
  let activeRenderer: THREE.WebGLRenderer | WebGPURenderer = webglRenderer;
  let transitioning = false;

  // ─────────────────────────────────────────────────────────────────────────
  // Background WebGPU initialisation
  // ─────────────────────────────────────────────────────────────────────────
  setStatus('checking', 'Detecting WebGPU…');

  (async () => {
    if (!('gpu' in navigator)) {
      setStatus('unavailable', 'WebGPU not supported');
      disableToggle('WebGPU not supported in this browser');
      return;
    }

    try {
      webgpuCanvas = document.createElement('canvas');
      webgpuCanvas.style.display = 'none';
      container.appendChild(webgpuCanvas);

      webgpuRenderer = new WebGPURenderer({
        canvas          : webgpuCanvas,
        antialias       : false,
        powerPreference : 'high-performance',
      } as ConstructorParameters<typeof WebGPURenderer>[0]);

      webgpuRenderer.setSize(window.innerWidth, window.innerHeight);
      webgpuRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

      await webgpuRenderer.init();
      webgpuReady = true;
      setStatus('available', 'WebGPU available ✓');
    } catch (err) {
      console.warn('[WebGPU] init failed:', err);
      webgpuCanvas?.remove();
      webgpuCanvas   = null;
      webgpuRenderer = null;
      setStatus('unavailable', 'WebGPU unavailable');
      disableToggle('WebGPU initialisation failed');
    }
  })();

  // ─── UI helpers ──────────────────────────────────────────────────────────

  function setStatus(state: 'checking' | 'available' | 'unavailable', msg: string) {
    el('webgpu-status').className = `status-badge status-badge--${state}`;
    el('status-text').textContent  = msg;
  }

  function refreshRendererBadge() {
    const b = el('renderer-badge');
    b.className   = `renderer-badge renderer-badge--${currentMode}`;
    b.textContent = currentMode === 'webgpu' ? 'WebGPU' : 'WebGL';
  }

  function refreshToggleBtn() {
    const btn = el<HTMLButtonElement>('toggle-btn');
    el('btn-label').textContent = currentMode === 'webgpu'
      ? 'Switch to WebGL'
      : 'Switch to WebGPU';
    btn.classList.toggle('mode-webgpu', currentMode === 'webgpu');
  }

  function disableToggle(reason: string) {
    const btn     = el<HTMLButtonElement>('toggle-btn');
    btn.disabled  = true;
    btn.title     = reason;
  }

  function reattachControls(canvas: HTMLCanvasElement) {
    controls.dispose();
    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance   = 2;
    controls.maxDistance   = 80;
  }

  function updatePointCountDisplay(n: number) {
    el('point-count-display').textContent = n.toLocaleString('en-US').replace(/,/g, ' ');
  }

  function setActivePreset(n: number) {
    document.querySelectorAll<HTMLButtonElement>('.btn-preset').forEach(b => {
      b.classList.toggle('btn-preset--active', Number(b.dataset.count) === n);
    });
  }

  // ─── Renderer switching ──────────────────────────────────────────────────

  async function switchToWebGPU() {
    if (!webgpuReady || !webgpuRenderer || !webgpuCanvas) return;
    webglCanvas.style.display  = 'none';
    webgpuCanvas.style.display = 'block';
    reattachControls(webgpuCanvas);
    activeRenderer = webgpuRenderer;
    currentMode    = 'webgpu';
    refreshRendererBadge();
    refreshToggleBtn();
  }

  function switchToWebGL() {
    if (webgpuCanvas) webgpuCanvas.style.display = 'none';
    webglCanvas.style.display = 'block';
    reattachControls(webglCanvas);
    activeRenderer = webglRenderer;
    currentMode    = 'webgl';
    refreshRendererBadge();
    refreshToggleBtn();
  }

  // ─── Toggle button ───────────────────────────────────────────────────────

  el('toggle-btn').addEventListener('click', async () => {
    if (transitioning) return;
    transitioning = true;

    const btn  = el<HTMLButtonElement>('toggle-btn');
    btn.disabled = true;
    el('btn-label').textContent = 'Switching…';

    if (currentMode === 'webgl') {
      await switchToWebGPU();
    } else {
      switchToWebGL();
    }

    btn.disabled  = false;
    transitioning = false;
  });

  // ─── Point count presets ─────────────────────────────────────────────────

  async function rebuildGeometry(count: number) {
    // Disable UI while rebuilding
    document.querySelectorAll<HTMLButtonElement>('.btn-preset').forEach(b => b.disabled = true);
    el<HTMLButtonElement>('toggle-btn').disabled = true;

    showOverlay(`Generating ${fmt(count)} points…`);

    // Yield so the overlay renders before the blocking JS loop
    await new Promise(r => setTimeout(r, 30));

    const newGeo = buildGeometry(count);

    // Remove the old Points object entirely so both renderers' RenderObject
    // caches are fully invalidated — more reliable than swapping .geometry.
    scene.remove(points);
    geometry.dispose();
    geometry = newGeo;
    points   = new THREE.Points(geometry, material);
    scene.add(points);

    currentCount = count;

    updatePointCountDisplay(count);
    setActivePreset(count);

    hideOverlay();

    document.querySelectorAll<HTMLButtonElement>('.btn-preset').forEach(b => b.disabled = false);
    el<HTMLButtonElement>('toggle-btn').disabled = false;
  }

  document.querySelectorAll<HTMLButtonElement>('.btn-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const count = Number(btn.dataset.count);
      if (count === currentCount) return;
      rebuildGeometry(count);
    });
  });

  // ─── Resize ──────────────────────────────────────────────────────────────

  window.addEventListener('resize', () => {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    webglRenderer.setSize(w, h);
    webgpuRenderer?.setSize(w, h);
  });

  // ─── Hide initial loading overlay ─────────────────────────────────────────

  hideOverlay();
  updatePointCountDisplay(currentCount);

  // ─── Render loop ──────────────────────────────────────────────────────────

  const clock          = new THREE.Clock();
  const renderedPtsEl  = el('rendered-pts');
  let   frameCount     = 0;

  function tick() {
    requestAnimationFrame(tick);
    stats.begin();

    points.rotation.y = clock.getElapsedTime() * 0.04;
    controls.update();
    activeRenderer.render(scene, camera);

    // Update "Points (drawn)" from renderer.info every 10 frames
    if (++frameCount % 10 === 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pts = (activeRenderer as any).info?.render?.points as number | undefined;
      renderedPtsEl.textContent = pts != null
        ? pts.toLocaleString('en-US').replace(/,/g, ' ')
        : '—';
    }

    stats.end();
  }

  tick();
}

main().catch(err => {
  console.error('[main]', err);
  el('loading-text').textContent = `Error: ${(err as Error).message}`;
});
