import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

type FleetAssetMode = 'truck' | 'container' | 'pallet';
type CameraPreset = 'quarter' | 'side' | 'overhead' | 'rear';

interface AssetMeta {
  title: string;
  capacity: string;
  dimensions: string;
  bestFor: string;
}

const ASSET_METADATA: Record<FleetAssetMode, AssetMeta> = {
  truck: {
    title: 'Nuru Box Freight Truck',
    capacity: 'Up to 7.5 Tons',
    dimensions: '6.2m × 2.4m × 2.5m Cargo Bay',
    bestFor: 'Nairobi–Mombasa, Nakuru & Eldoret scheduled linehaul',
  },
  container: {
    title: '40ft High-Cube ISO Container',
    capacity: 'Up to 28.6 Tons (67.7 m³)',
    dimensions: '12.19m × 2.44m × 2.89m External',
    bestFor: 'China / Dubai sea consolidation & Mombasa port clearance',
  },
  pallet: {
    title: 'Export Euro-Pallet Crate Load',
    capacity: 'Up to 1,500 KG per pallet',
    dimensions: '1.2m × 0.8m × 1.55m Strapped Stack',
    bestFor: 'Air freight JKIA, fragile procurement & retail distribution',
  },
};

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  quarter: { pos: [6.8, 3.8, 7.2], target: [0, 1.15, 0] },
  side: { pos: [0.1, 2.1, 9.0], target: [0, 1.1, 0] },
  overhead: { pos: [0.1, 9.6, 2.2], target: [0, 0.9, 0] },
  rear: { pos: [-7.4, 2.5, 2.4], target: [0, 1.1, 0] },
};

function createLiveryTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0B2A4A';
    ctx.fillRect(0, 0, 512, 256);

    ctx.fillStyle = '#FFB400';
    ctx.fillRect(0, 188, 512, 26);

    ctx.fillStyle = '#3479f6';
    ctx.fillRect(0, 214, 512, 12);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px Arial, sans-serif';
    ctx.fillText('NURU PRIME', 38, 102);

    ctx.fillStyle = '#c9d8eb';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText('LOGISTICS & SOURCING', 38, 140);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createWoodCrateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#c99b66';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#9c713f';
    ctx.lineWidth = 4;
    for (let y = 0; y < 256; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    ctx.strokeRect(4, 4, 248, 248);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBayFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0d1f38';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(95, 145, 214, 0.16)';
    ctx.lineWidth = 2;
    const step = 64;
    for (let i = 0; i <= 512; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 124);
    grad.addColorStop(0, 'rgba(3, 8, 16, 0.72)');
    grad.addColorStop(0.55, 'rgba(3, 8, 16, 0.34)');
    grad.addColorStop(1, 'rgba(3, 8, 16, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(canvas);
}

interface AssetBuildResult {
  group: THREE.Group;
  onInspectProgress: (t: number) => void;
}

function buildTruckAsset(liveryTex: THREE.CanvasTexture): AssetBuildResult {
  const group = new THREE.Group();

  const chassisMat = new THREE.MeshStandardMaterial({ color: '#1b2638', roughness: 0.65, metalness: 0.45 });
  const cabMat = new THREE.MeshStandardMaterial({ color: '#eef3fa', roughness: 0.32, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#183654', roughness: 0.08, metalness: 0.75 });
  const boxMat = new THREE.MeshStandardMaterial({ map: liveryTex, roughness: 0.42, metalness: 0.15 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#FFB400', roughness: 0.35, metalness: 0.3 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#191d24', roughness: 0.88, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#c4cfdd', roughness: 0.28, metalness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#dce4ef', roughness: 0.48, metalness: 0.18 });
  const crateMat = new THREE.MeshStandardMaterial({ color: '#d4a36a', roughness: 0.78, metalness: 0.04 });

  // Steel chassis frame
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.22, 1.85), chassisMat);
  chassis.position.set(-0.1, 0.56, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  group.add(chassis);

  // Bevelled aerodynamic cab via ExtrudeGeometry
  const cabShape = new THREE.Shape();
  cabShape.moveTo(-0.7, 0);
  cabShape.lineTo(0.85, 0);
  cabShape.lineTo(0.85, 0.85);
  cabShape.lineTo(0.45, 1.55);
  cabShape.lineTo(-0.7, 1.55);
  cabShape.closePath();

  const cabGeo = new THREE.ExtrudeGeometry(cabShape, {
    depth: 1.78,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  cabGeo.center();
  const cab = new THREE.Mesh(cabGeo, cabMat);
  cab.position.set(2.02, 1.46, 0);
  cab.castShadow = true;
  cab.receiveShadow = true;
  group.add(cab);

  // Windshield & bumper
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.62, 1.56), glassMat);
  windshield.position.set(2.68, 1.76, 0);
  windshield.rotation.z = -0.35;
  group.add(windshield);

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.24, 1.94), trimMat);
  bumper.position.set(2.85, 0.62, 0);
  bumper.castShadow = true;
  group.add(bumper);

  // Main cargo container body
  const cargoBox = new THREE.Mesh(new THREE.BoxGeometry(3.85, 1.95, 2.04), [
    roofMat,
    roofMat,
    roofMat,
    chassisMat,
    boxMat,
    boxMat,
  ]);
  cargoBox.position.set(-0.92, 1.68, 0);
  cargoBox.castShadow = true;
  cargoBox.receiveShadow = true;
  group.add(cargoBox);

  // Roof fairing + rear door assembly
  const fairing = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.34, 1.72), trimMat);
  fairing.position.set(1.52, 2.42, 0);
  fairing.castShadow = true;
  group.add(fairing);

  const rearLeftDoor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.78, 0.94), roofMat);
  rearLeftDoor.position.set(-2.86, 1.66, -0.49);
  rearLeftDoor.castShadow = true;
  group.add(rearLeftDoor);

  const rearRightDoor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.78, 0.94), roofMat);
  rearRightDoor.position.set(-2.86, 1.66, 0.49);
  rearRightDoor.castShadow = true;
  group.add(rearRightDoor);

  // Internal cargo crate peeking when inspected
  const innerCrate = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.1), crateMat);
  innerCrate.position.set(-2.0, 1.25, 0);
  innerCrate.castShadow = true;
  group.add(innerCrate);

  // 4 detailed wheels (tire + alloy rim)
  const wheelCoords: [number, number][] = [
    [1.92, 0.98],
    [1.92, -0.98],
    [-1.72, 0.98],
    [-1.72, -0.98],
  ];
  const tireGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 24);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.32, 16);
  for (const [wx, wz] of wheelCoords) {
    const wheelGroup = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.rotation.x = Math.PI / 2;
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.rotation.x = Math.PI / 2;
    wheelGroup.add(tire, rim);
    wheelGroup.position.set(wx, 0.45, wz);
    group.add(wheelGroup);
  }

  return {
    group,
    onInspectProgress: (t) => {
      rearLeftDoor.position.set(-2.86 - t * 0.48, 1.66, -0.49 - t * 0.45);
      rearLeftDoor.rotation.y = -t * 1.45;
      rearRightDoor.position.set(-2.86 - t * 0.48, 1.66, 0.49 + t * 0.45);
      rearRightDoor.rotation.y = t * 1.45;
      innerCrate.position.x = -2.0 - t * 1.25;
    },
  };
}

function buildContainerAsset(liveryTex: THREE.CanvasTexture): AssetBuildResult {
  const group = new THREE.Group();

  const shellMat = new THREE.MeshStandardMaterial({ color: '#0B2A4A', roughness: 0.48, metalness: 0.55 });
  const ribMat = new THREE.MeshStandardMaterial({ color: '#143c66', roughness: 0.52, metalness: 0.5 });
  const cornerMat = new THREE.MeshStandardMaterial({ color: '#FFB400', roughness: 0.38, metalness: 0.65 });
  const panelMat = new THREE.MeshStandardMaterial({ map: liveryTex, roughness: 0.4, metalness: 0.2 });
  const lockRodMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.25, metalness: 0.9 });
  const palletMat = new THREE.MeshStandardMaterial({ color: '#c89b66', roughness: 0.8, metalness: 0.05 });

  // Main 40ft container shell (resting cleanly on corner blocks at y=0)
  const mainBody = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.15, 2.08), shellMat);
  mainBody.position.set(0, 1.15, 0);
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  group.add(mainBody);

  // Side branding plaques
  const frontPlaque = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.45, 0.04), panelMat);
  frontPlaque.position.set(0.2, 1.18, 1.06);
  group.add(frontPlaque);

  const backPlaque = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.45, 0.04), panelMat);
  backPlaque.position.set(0.2, 1.18, -1.06);
  group.add(backPlaque);

  // Corrugation ribs on ends
  const ribGeo = new THREE.BoxGeometry(0.12, 2.0, 2.14);
  for (let i = -2.35; i <= 2.35; i += 0.47) {
    const rib = new THREE.Mesh(ribGeo, ribMat);
    rib.position.set(i, 1.15, 0);
    rib.castShadow = true;
    group.add(rib);
  }

  // 8 ISO Corner Castings (bottom 4 sit at y = 0.08 -> min.y = 0)
  const cornerGeo = new THREE.BoxGeometry(0.22, 0.16, 0.22);
  const cornerX = [-2.74, 2.74];
  const cornerY = [0.08, 2.22];
  const cornerZ = [-0.98, 0.98];
  for (const cx of cornerX) {
    for (const cy of cornerY) {
      for (const cz of cornerZ) {
        const block = new THREE.Mesh(cornerGeo, cornerMat);
        block.position.set(cx, cy, cz);
        block.castShadow = true;
        group.add(block);
      }
    }
  }

  // Twin swing doors on -X end
  const doorLeft = new THREE.Group();
  const doorLeftMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.98, 0.98), ribMat);
  const rodLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.86, 10), lockRodMat);
  rodLeft.position.set(-0.05, 0, 0.26);
  doorLeft.add(doorLeftMesh, rodLeft);
  doorLeft.position.set(-2.82, 1.15, -0.5);
  group.add(doorLeft);

  const doorRight = new THREE.Group();
  const doorRightMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.98, 0.98), ribMat);
  const rodRight = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.86, 10), lockRodMat);
  rodRight.position.set(-0.05, 0, -0.26);
  doorRight.add(doorRightMesh, rodRight);
  doorRight.position.set(-2.82, 1.15, 0.5);
  group.add(doorRight);

  // Cargo load peeking on inspect
  const palletLoad = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 1.3), palletMat);
  palletLoad.position.set(-1.95, 0.72, 0);
  palletLoad.castShadow = true;
  group.add(palletLoad);

  return {
    group,
    onInspectProgress: (t) => {
      doorLeft.position.set(-2.82 - t * 0.45, 1.15, -0.5 - t * 0.42);
      doorLeft.rotation.y = -t * 1.48;
      doorRight.position.set(-2.82 - t * 0.45, 1.15, 0.5 + t * 0.42);
      doorRight.rotation.y = t * 1.48;
      palletLoad.position.x = -1.95 - t * 1.5;
    },
  };
}

function buildPalletAsset(woodTex: THREE.CanvasTexture): AssetBuildResult {
  const group = new THREE.Group();

  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.82, metalness: 0.04 });
  const crateBlueMat = new THREE.MeshStandardMaterial({ color: '#1b477a', roughness: 0.46, metalness: 0.18 });
  const crateGoldMat = new THREE.MeshStandardMaterial({ color: '#e6a300', roughness: 0.42, metalness: 0.22 });
  const strapMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5, metalness: 0.35 });
  const labelMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.65, metalness: 0.02 });

  // Euro pallet base deck + runners resting at y=0
  const runnerGeo = new THREE.BoxGeometry(2.4, 0.18, 0.24);
  for (const rz of [-0.72, 0, 0.72]) {
    const runner = new THREE.Mesh(runnerGeo, woodMat);
    runner.position.set(0, 0.09, rz);
    runner.castShadow = true;
    runner.receiveShadow = true;
    group.add(runner);
  }
  const topDeck = new THREE.Mesh(new THREE.BoxGeometry(2.46, 0.1, 1.76), woodMat);
  topDeck.position.set(0, 0.23, 0);
  topDeck.castShadow = true;
  topDeck.receiveShadow = true;
  group.add(topDeck);

  // Stacked export cartons (animated explode/inspect lifts upper tier)
  const lowerCrateA = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.92, 1.46), woodMat);
  lowerCrateA.position.set(-0.56, 0.74, 0);
  lowerCrateA.castShadow = true;
  group.add(lowerCrateA);

  const lowerCrateB = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.92, 1.46), crateBlueMat);
  lowerCrateB.position.set(0.56, 0.74, 0);
  lowerCrateB.castShadow = true;
  group.add(lowerCrateB);

  const upperCrate = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.78, 1.32), crateGoldMat);
  upperCrate.position.set(0, 1.6, 0);
  upperCrate.castShadow = true;
  group.add(upperCrate);

  // Cargo tension straps
  const strapA = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.82, 1.54), strapMat);
  strapA.position.set(-0.56, 1.15, 0);
  group.add(strapA);

  const strapB = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.82, 1.54), strapMat);
  strapB.position.set(0.56, 1.15, 0);
  group.add(strapB);

  const manifestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.34, 0.03), labelMat);
  manifestPlate.position.set(0, 1.6, 0.68);
  group.add(manifestPlate);

  return {
    group,
    onInspectProgress: (t) => {
      upperCrate.position.y = 1.6 + t * 0.72;
      manifestPlate.position.y = 1.6 + t * 0.72;
      lowerCrateA.position.x = -0.56 - t * 0.26;
      lowerCrateB.position.x = 0.56 + t * 0.26;
      strapA.visible = t < 0.25;
      strapB.visible = t < 0.25;
    },
  };
}

export function Fleet3DShowcase({
  onBookFleetMode,
}: {
  onBookFleetMode: (serviceTitle: string, note: string) => void;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [assetMode, setAssetMode] = useState<FleetAssetMode>('truck');
  const [preset, setPreset] = useState<CameraPreset>('quarter');
  const [exploded, setExploded] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  const modeRef = useRef(assetMode);
  const presetTriggerRef = useRef<{ preset: CameraPreset; version: number }>({
    preset: 'quarter',
    version: 0,
  });
  const explodedRef = useRef(exploded);
  const autoRotateRef = useRef(autoRotate);
  const requestRenderRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    modeRef.current = assetMode;
    requestRenderRef.current?.();
  }, [assetMode]);

  useEffect(() => {
    explodedRef.current = exploded;
    requestRenderRef.current?.();
  }, [exploded]);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
    requestRenderRef.current?.();
  }, [autoRotate]);

  const applyCameraPreset = useCallback((nextPreset: CameraPreset) => {
    setPreset(nextPreset);
    presetTriggerRef.current = {
      preset: nextPreset,
      version: presetTriggerRef.current.version + 1,
    };
    requestRenderRef.current?.();
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 360);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });

    const gl = renderer.getContext();
    const rendererInfo = gl.getParameter(gl.RENDERER);
    const isSoftwareGl =
      typeof rendererInfo === 'string' &&
      /SwiftShader|llvmpipe|Software|ANGLE.*Google|Mesa/i.test(rendererInfo);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#071426');
    scene.fog = new THREE.FogExp2('#071426', 0.022);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 80);
    camera.position.set(...CAMERA_PRESETS.quarter.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 4.4;
    controls.maxDistance = 15.5;
    controls.target.set(...CAMERA_PRESETS.quarter.target);
    controls.update();

    // Warm key light + cool ambient sky/ground fill
    const keyLight = new THREE.DirectionalLight('#fff5e4', 2.4);
    keyLight.position.set(7.5, 10.5, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 28;
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight('#8cb8f5', '#0e1f36', 0.85);
    scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight('#4f93f7', 0.9);
    rimLight.position.set(-7, 4.5, -6);
    scene.add(rimLight);

    // Loading bay apron floor + contact shadow disc (layered y offsets to prevent Z-fighting)
    const floorTex = createBayFloorTexture();
    const shadowTex = createContactShadowTexture();
    const liveryTex = createLiveryTexture();
    const woodTex = createWoodCrateTexture();

    const floorGeo = new THREE.CircleGeometry(24, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.85,
      metalness: 0.1,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const bayPadGeo = new THREE.RingGeometry(3.4, 3.55, 64);
    const bayPadMat = new THREE.MeshStandardMaterial({
      color: '#FFB400',
      roughness: 0.45,
      metalness: 0.3,
    });
    const bayPad = new THREE.Mesh(bayPadGeo, bayPadMat);
    bayPad.rotation.x = -Math.PI / 2;
    bayPad.position.y = 0.01;
    scene.add(bayPad);

    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 4.4),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.02;
    scene.add(contactShadow);

    const assets: Record<FleetAssetMode, AssetBuildResult> = {
      truck: buildTruckAsset(liveryTex),
      container: buildContainerAsset(liveryTex),
      pallet: buildPalletAsset(woodTex),
    };

    const stageGroup = new THREE.Group();
    scene.add(stageGroup);
    stageGroup.add(assets.truck.group, assets.container.group, assets.pallet.group);

    let lastAppliedMode: FleetAssetMode | null = null;
    let lastPresetVersion = -1;
    let inspectProgress = 0;
    let targetCamPos = new THREE.Vector3(...CAMERA_PRESETS.quarter.pos);
    let targetLookAt = new THREE.Vector3(...CAMERA_PRESETS.quarter.target);
    let animatingPreset = false;

    const timer = {
      last: performance.now(),
    };
    let rafId = 0;
    let isDisposed = false;
    let renderRequested = false;

    const syncModeVisibility = () => {
      const current = modeRef.current;
      if (lastAppliedMode === current) return;
      lastAppliedMode = current;
      assets.truck.group.visible = current === 'truck';
      assets.container.group.visible = current === 'container';
      assets.pallet.group.visible = current === 'pallet';
    };

    const stopPresetAnimation = () => {
      animatingPreset = false;
    };
    controls.addEventListener('start', stopPresetAnimation);

    const tick = () => {
      rafId = 0;
      renderRequested = false;
      if (isDisposed) return;

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - timer.last) / 1000));
      timer.last = now;

      syncModeVisibility();

      if (presetTriggerRef.current.version !== lastPresetVersion) {
        lastPresetVersion = presetTriggerRef.current.version;
        const cfg = CAMERA_PRESETS[presetTriggerRef.current.preset];
        targetCamPos.set(...cfg.pos);
        targetLookAt.set(...cfg.target);
        animatingPreset = true;
      }

      if (animatingPreset) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamPos.x, 6, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamPos.y, 6, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, targetCamPos.z, 6, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, targetLookAt.x, 6, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, targetLookAt.y, 6, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, targetLookAt.z, 6, dt);

        if (camera.position.distanceTo(targetCamPos) < 0.03) {
          animatingPreset = false;
        }
      }

      const targetInspect = explodedRef.current ? 1 : 0;
      const prevInspect = inspectProgress;
      inspectProgress = THREE.MathUtils.damp(inspectProgress, targetInspect, 7, dt);
      assets[modeRef.current].onInspectProgress(inspectProgress);

      if (autoRotateRef.current && !animatingPreset) {
        stageGroup.rotation.y += dt * 0.14;
      }

      controls.update();
      renderer.render(scene, camera);

      const stillMoving =
        animatingPreset ||
        autoRotateRef.current ||
        Math.abs(inspectProgress - targetInspect) > 0.002;

      if (stillMoving) {
        if (isSoftwareGl) {
          window.setTimeout(() => scheduleRender(), 18);
        } else {
          scheduleRender();
        }
      } else if (Math.abs(inspectProgress - prevInspect) > 0.0005) {
        scheduleRender();
      }
    };

    const scheduleRender = () => {
      if (isDisposed || renderRequested) return;
      renderRequested = true;
      rafId = window.requestAnimationFrame(tick);
    };

    requestRenderRef.current = scheduleRender;
    controls.addEventListener('change', scheduleRender);
    scheduleRender();

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(entry.contentRect.width, 280);
        const nextH = Math.max(entry.contentRect.height, 300);
        camera.aspect = nextW / nextH;
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        scheduleRender();
      }
    });
    resizeObserver.observe(container);

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      scheduleRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    return () => {
      isDisposed = true;
      requestRenderRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', stopPresetAnimation);
      controls.removeEventListener('change', scheduleRender);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) m.dispose();
          } else {
            obj.material.dispose();
          }
        }
      });

      floorTex.dispose();
      shadowTex.dispose();
      liveryTex.dispose();
      woodTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const activeMeta = ASSET_METADATA[assetMode];

  return (
    <section id="fleet-3d">
      <h2>Interactive 3D Cargo &amp; Fleet Inspector</h2>
      <p className="sub">
        Orbit, inspect load access, and compare our road truck, ISO container, and palletized export formats.
      </p>

      <div className="relative rounded-2xl overflow-hidden border border-[#1a3357] bg-[#071426] shadow-xl">
        <div
          ref={mountRef}
          className="w-full h-[460px] md:h-[520px] select-none"
          aria-label="Interactive 3D cargo and logistics vehicle viewport"
        />

        {contextLost && (
          <div className="absolute inset-0 bg-[#071426] text-white flex items-center justify-center p-6 text-center text-sm">
            Restoring 3D hardware view...
          </div>
        )}

        <div className="absolute top-4 left-4 right-4 flex items-start justify-between gap-3 pointer-events-none">
          <div className="bg-[#071426]/92 border border-[#24426b] rounded-xl px-4 py-3 text-white max-w-sm pointer-events-auto">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#FFB400]">
              {activeMeta.capacity}
            </div>
            <div className="text-base font-bold leading-snug mt-0.5">{activeMeta.title}</div>
            <div className="text-xs text-[#c3cee0] mt-1">{activeMeta.dimensions}</div>
            <div className="text-xs text-[#84b6ff] mt-1">{activeMeta.bestFor}</div>
          </div>

          <button
            type="button"
            onClick={() => setControlsCollapsed((prev) => !prev)}
            className="pointer-events-auto px-3.5 py-2 rounded-lg bg-[#071426]/92 border border-[#24426b] text-xs font-bold text-white cursor-pointer hover:border-[#FFB400]"
          >
            {controlsCollapsed ? 'Show Controls' : 'Hide Controls'}
          </button>
        </div>

        {!controlsCollapsed && (
          <div className="absolute bottom-4 left-4 right-4 bg-[#071426]/95 border border-[#24426b] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['truck', 'Cargo Truck'],
                  ['container', '40ft Container'],
                  ['pallet', 'Export Pallet'],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => setAssetMode(modeKey)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    assetMode === modeKey
                      ? 'bg-[#FFB400] text-[#071426]'
                      : 'bg-[#102847] text-[#dbe7f6] hover:bg-[#17365e]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['quarter', '3/4 View'],
                  ['side', 'Side'],
                  ['overhead', 'Overhead'],
                  ['rear', 'Doors'],
                ] as const
              ).map(([presetKey, label]) => (
                <button
                  key={presetKey}
                  type="button"
                  onClick={() => applyCameraPreset(presetKey)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    preset === presetKey
                      ? 'bg-[#3479f6] text-white'
                      : 'bg-[#102847] text-[#c3cee0] hover:bg-[#17365e]'
                  }`}
                >
                  {label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setExploded((p) => !p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  exploded
                    ? 'bg-[#25D366] text-[#071426]'
                    : 'bg-[#102847] text-white border border-[#2a4a78]'
                }`}
              >
                {exploded ? 'Close Load' : 'Inspect Load'}
              </button>

              <button
                type="button"
                onClick={() => setAutoRotate((p) => !p)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#102847] text-[#c3cee0] cursor-pointer hover:text-white"
              >
                {autoRotate ? 'Pause Spin' : 'Spin'}
              </button>

              <button
                type="button"
                onClick={() =>
                  onBookFleetMode(
                    assetMode === 'container' ? 'Import and Export Support' : 'Logistics and Shipping',
                    `Cargo format inquiry: ${activeMeta.title} (${activeMeta.capacity}).`
                  )
                }
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#3479f6] text-white cursor-pointer hover:brightness-110"
              >
                Request Load Quote →
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
