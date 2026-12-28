import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { RoofType } from '@helios/engine';
import type { VisualConfig } from '../lib/api';

/*
 * Interactive 3D Commercial Solar Configurator (Three.js, lazy-loaded).
 * Renders the commercial warehouse/distribution building, procedural dark-silicon
 * monocrystalline PV module textures, tilted solar rows sized dynamically to the
 * quoted panel count, rooftop HVAC units, ground-mounted BESS cabinets, and live
 * solar azimuth shadows driven by the Sun Hour slider.
 */

export interface SolarScene3DHandle {
  snapshot: () => string;
  resetCamera: () => void;
  zoom: (factor: number) => void;
}

interface Props {
  visual: VisualConfig;
  roofType: RoofType;
  panelCount: number;
  storageKwh: number;
}

/** Procedural high-resolution monocrystalline PV panel texture (silicon cells + silver busbars + aluminum frame). */
function createSolarPanelTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  // Anodized silver aluminum outer frame
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, c.width, c.height);

  // Dark backsheet
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(14, 14, c.width - 28, c.height - 28);

  // 6x12 silicon wafer cell grid
  const cols = 6;
  const rows = 12;
  const pad = 20;
  const cw = (c.width - pad * 2) / cols;
  const ch = (c.height - pad * 2) / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = pad + col * cw + 2;
      const y = pad + r * ch + 2;
      const w = cw - 4;
      const h = ch - 4;
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, '#172554');
      grad.addColorStop(0.5, '#1e3a8a');
      grad.addColorStop(1, '#0f1f4b');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);

      // Fine silver busbars
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + w * 0.33, y);
      ctx.lineTo(x + w * 0.33, y + h);
      ctx.moveTo(x + w * 0.66, y);
      ctx.lineTo(x + w * 0.66, y + h);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

export const SolarScene3D = forwardRef<SolarScene3DHandle, Props>(function SolarScene3D(
  { visual, roofType, panelCount, storageKwh },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    sunLight: THREE.DirectionalLight;
    dynamicGroup: THREE.Group;
    panelMat: THREE.MeshStandardMaterial;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    snapshot: () => {
      const s = stateRef.current;
      if (!s) return '';
      s.renderer.render(s.scene, s.camera);
      return s.renderer.domElement.toDataURL('image/png');
    },
    resetCamera: () => {
      const s = stateRef.current;
      if (!s) return;
      s.camera.position.set(38, 28, 42);
      s.controls.target.set(0, 4, 0);
      s.controls.update();
    },
    zoom: (factor: number) => {
      const s = stateRef.current;
      if (!s) return;
      const delta = s.camera.position.clone().sub(s.controls.target);
      const nextLen = THREE.MathUtils.clamp(delta.length() * factor, s.controls.minDistance, s.controls.maxDistance);
      s.camera.position.copy(s.controls.target).add(delta.setLength(nextLen));
      s.controls.update();
    },
  }));

  // Initialize Three.js scene once
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dbeafe');
    scene.fog = new THREE.Fog('#dbeafe', 95, 220);

    const camera = new THREE.PerspectiveCamera(36, 1, 0.5, 400);
    camera.position.set(38, 28, 42);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 4, 0);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 16;
    controls.maxDistance = 120;
    controls.update();

    // Lighting
    const hemi = new THREE.HemisphereLight('#f8fafc', '#94a3b8', 0.85);
    scene.add(hemi);

    const sunLight = new THREE.DirectionalLight('#fffbeb', 2.2);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 180;
    sunLight.shadow.camera.left = -55;
    sunLight.shadow.camera.right = 55;
    sunLight.shadow.camera.top = 55;
    sunLight.shadow.camera.bottom = -55;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    // Site asphalt ground plane
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 320),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.92 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(160, 40, '#94a3b8', '#cbd5e1');
    grid.position.y = 0.02;
    scene.add(grid);

    const panelTex = createSolarPanelTexture(renderer);
    const panelMat = new THREE.MeshStandardMaterial({
      map: panelTex,
      roughness: 0.22,
      metalness: 0.55,
    });

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);

    stateRef.current = { renderer, scene, camera, controls, sunLight, dynamicGroup, panelMat };

    const resize = () => {
      const w = el.clientWidth || 640;
      const h = el.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      panelTex.dispose();
      panelMat.dispose();
      renderer.dispose();
      el.innerHTML = '';
      stateRef.current = null;
    };
  }, []);

  // Update sun angle when sunHour changes
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    // Map hour 7..18 across solar arc East (-X) -> South (+Z) -> West (+X)
    const t = THREE.MathUtils.clamp((visual.sunHour - 6) / 12, 0.05, 0.95);
    const angle = t * Math.PI;
    const radius = 68;
    const x = -Math.cos(angle) * radius;
    const y = Math.max(12, Math.sin(angle) * radius * 0.85);
    const z = 28 + Math.sin(angle) * 18;
    s.sunLight.position.set(x, y, z);
    const warm = 1 - Math.abs(t - 0.5) * 0.45;
    s.sunLight.intensity = 1.6 + warm * 0.9;
  }, [visual.sunHour]);

  // Rebuild commercial building, solar array, HVAC, and BESS cabinets when quote changes
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    const g = s.dynamicGroup;
    while (g.children.length > 0) {
      const child = g.children.pop()!;
      child.traverse(obj => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      });
    }

    const W = visual.roofWidthM;
    const L = visual.roofLengthM;
    const H = visual.building === 'campus' ? 11 : visual.building === 'distribution' ? 9.5 : 8;
    const sb = visual.setbackM;

    // Concrete tilt-up commercial building shell
    const wallMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.82 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5, metalness: 0.3 });
    const roofMat = new THREE.MeshStandardMaterial({
      color: roofType === 'pitched_metal' ? '#cbd5e1' : roofType === 'pitched_tile' ? '#b45309' : '#f1f5f9',
      roughness: roofType === 'pitched_metal' ? 0.45 : 0.85,
      metalness: roofType === 'pitched_metal' ? 0.35 : 0.05,
    });

    const building = new THREE.Mesh(new THREE.BoxGeometry(W, H, L), wallMat);
    building.position.set(0, H / 2, 0);
    building.castShadow = true;
    building.receiveShadow = true;
    g.add(building);

    // Architectural loading dock bays on South (+Z) facade
    const bayCount = Math.max(2, Math.floor(W / 10));
    const doorMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.55, metalness: 0.4 });
    for (let i = 0; i < bayCount; i++) {
      const bx = -W / 2 + ((i + 0.5) / bayCount) * W;
      const door = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.8, 0.2), doorMat);
      door.position.set(bx, 1.9, L / 2 + 0.05);
      g.add(door);
    }

    // Parapet cap & roof membrane
    const roofBaseY = H;
    if (roofType === 'flat_ballast') {
      const membrane = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.12, L - 0.6), roofMat);
      membrane.position.set(0, roofBaseY + 0.06, 0);
      membrane.receiveShadow = true;
      g.add(membrane);

      // Parapet rim
      const paraH = 0.65;
      const rims: [number, number, number, number, number][] = [
        [W, paraH, 0.35, 0, L / 2 - 0.175],
        [W, paraH, 0.35, 0, -L / 2 + 0.175],
        [0.35, paraH, L, W / 2 - 0.175, 0],
        [0.35, paraH, L, -W / 2 + 0.175, 0],
      ];
      for (const [rw, rh, rd, px, pz] of rims) {
        const rim = new THREE.Mesh(new THREE.BoxGeometry(rw, rh, rd), trimMat);
        rim.position.set(px, roofBaseY + rh / 2, pz);
        rim.castShadow = true;
        g.add(rim);
      }
    } else {
      // Low-slope gable commercial roof (12° pitch)
      const pitchRad = THREE.MathUtils.degToRad(12);
      const slopeLen = (L / 2) / Math.cos(pitchRad);
      const ridgeRise = (L / 2) * Math.tan(pitchRad);
      const southSlope = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.18, slopeLen), roofMat);
      southSlope.rotation.x = pitchRad;
      southSlope.position.set(0, roofBaseY + ridgeRise / 2, L / 4);
      southSlope.receiveShadow = true;
      southSlope.castShadow = true;
      g.add(southSlope);

      const northSlope = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.18, slopeLen), roofMat);
      northSlope.rotation.x = -pitchRad;
      northSlope.position.set(0, roofBaseY + ridgeRise / 2, -L / 4);
      northSlope.receiveShadow = true;
      northSlope.castShadow = true;
      g.add(northSlope);
    }

    // Rooftop HVAC RTUs near North edge
    const rtuMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.6, metalness: 0.3 });
    const rtuCount = visual.building === 'distribution' ? 3 : 4;
    const rtuBoxes: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
    for (let i = 0; i < rtuCount; i++) {
      const rx = -W / 2 + sb + ((i + 0.5) / rtuCount) * (W - 2 * sb);
      const rz = -L / 2 + sb + 2.2;
      const rtu = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.4, 1.9), rtuMat);
      rtu.position.set(rx, roofBaseY + 0.85, rz);
      rtu.castShadow = true;
      rtu.receiveShadow = true;
      g.add(rtu);
      rtuBoxes.push({ minX: rx - 1.6, maxX: rx + 1.6, minZ: rz - 1.3, maxZ: rz + 1.3 });
    }

    // Instanced PV Modules for butter-smooth 60 FPS even at 500+ panels!
    const pw = 1.14;
    const pl = 2.25;
    const gapX = 0.14;
    const gapZ = roofType === 'flat_ballast' ? 1.05 : 0.25;
    const tiltRad = THREE.MathUtils.degToRad(roofType === 'flat_ballast' ? 12 : 12);

    const placements: { x: number; y: number; z: number }[] = [];
    const minX = -W / 2 + sb + pw / 2;
    const maxX = W / 2 - sb - pw / 2;
    const minZ = -L / 2 + sb + pl / 2;
    const maxZ = L / 2 - sb - pl / 2;

    const pitchRise = roofType === 'flat_ballast' ? 0 : (L / 2) * Math.tan(THREE.MathUtils.degToRad(12));

    outer: for (let z = maxZ; z >= minZ; z -= pl + gapZ) {
      // On pitched roofs, favor the south half (+Z) first
      if (roofType !== 'flat_ballast' && z < 0.8) continue;
      for (let x = minX; x <= maxX; x += pw + gapX) {
        if (placements.length >= panelCount) break outer;
        const hitsRtu = rtuBoxes.some(b => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
        if (hitsRtu) continue;
        const y =
          roofType === 'flat_ballast'
            ? roofBaseY + 0.42
            : roofBaseY + pitchRise * (1 - Math.abs(z) / (L / 2)) + 0.24;
        placements.push({ x, y, z });
      }
    }

    if (placements.length > 0) {
      const geo = new THREE.BoxGeometry(pw, 0.06, pl);
      const inst = new THREE.InstancedMesh(geo, s.panelMat, placements.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      const dummy = new THREE.Object3D();
      placements.forEach((pt, idx) => {
        dummy.position.set(pt.x, pt.y, pt.z);
        dummy.rotation.set(tiltRad, 0, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      g.add(inst);
    }

    // Ground-level BESS & Inverter Equipment Pad on East (+X) side
    const padX = W / 2 + 4.2;
    const concrete = new THREE.Mesh(
      new THREE.BoxGeometry(5.5, 0.22, Math.min(L - 2, 16)),
      new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.9 }),
    );
    concrete.position.set(padX, 0.11, 0);
    concrete.receiveShadow = true;
    g.add(concrete);

    // Amber commercial inverter skid
    const invBox = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 2.1, 1.8),
      new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.4, metalness: 0.25 }),
    );
    invBox.position.set(padX, 1.25, -4.5);
    invBox.castShadow = true;
    g.add(invBox);

    // Teal BESS LFP Battery Cabinets
    const bessCount = Math.max(0, Math.min(5, Math.ceil(storageKwh / 215)));
    const bessMat = new THREE.MeshStandardMaterial({ color: '#0e7490', roughness: 0.38, metalness: 0.3 });
    for (let i = 0; i < bessCount; i++) {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, 1.4), bessMat);
      cab.position.set(padX, 1.4, -1.6 + i * 2.1);
      cab.castShadow = true;
      cab.receiveShadow = true;
      g.add(cab);
    }
  }, [visual.building, visual.roofWidthM, visual.roofLengthM, visual.setbackM, roofType, panelCount, storageKwh]);

  return <div ref={hostRef} className="h-[390px] w-full overflow-hidden rounded-xl border border-[var(--c-line)]" />;
});
