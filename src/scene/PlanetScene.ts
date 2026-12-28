import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  createAtmosphereGlowMaterial,
  createPlanetShaderMaterial,
  createRingParticlesMaterial,
  createRingShaderMaterial,
  createSpaceBackdropMaterial,
  createSunRayMaterial,
} from './shaders';
import {
  createParticleSpriteTexture,
  createPlanetHazeTexture,
  createPlanetTexture,
  createRingTexture,
  createSunGlowTexture,
  sampleRingDensity,
} from './textures';
import {
  CAMERA_PRESETS,
  type CameraPresetId,
  PLANET_OBLATENESS,
  PLANET_RADIUS,
  RING_INNER_RADIUS,
  RING_OUTER_RADIUS,
  type SceneControlState,
} from './types';

// Pre-allocated scratch helpers (zero GC inside animation loop)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

// Deterministic PRNG for starfield and ring debris
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export class PlanetScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;

  private sunDir: THREE.Vector3;
  private planetGroup: THREE.Group;
  private planetCoreMesh!: THREE.Mesh;
  private planetHazeMesh!: THREE.Mesh;
  private ringPivot: THREE.Group;
  private ringSpinGroup: THREE.Group;
  private shepherdMoonGroup: THREE.Group;

  private planetMat!: THREE.ShaderMaterial;
  private ringMainMat!: THREE.ShaderMaterial;
  private ringDustMat!: THREE.ShaderMaterial;
  private ringParticlesMat!: THREE.ShaderMaterial;
  private starsMat!: THREE.PointsMaterial;

  private state: SceneControlState;
  private currentTiltRad: number;
  private precessionAngle = 0;
  private simTime = 0;
  private lastTimestamp = 0;
  private frameId = 0;
  private disposed = false;

  // Smooth camera transition state
  private cameraTransitionActive = false;
  private desiredCamPos = new THREE.Vector3();
  private desiredCamTarget = new THREE.Vector3();

  private disposables: Array<{ dispose: () => void }> = [];
  private resizeObserver: ResizeObserver;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  private moonletData: Array<{
    radius: number;
    angle: number;
    speed: number;
    yOffset: number;
    scale: THREE.Vector3;
    rotX: number;
    rotY: number;
    rotSpeed: number;
  }> = [];
  private moonletInstanced!: THREE.InstancedMesh;

  private shepherdMoons: Array<{
    mesh: THREE.Mesh;
    radius: number;
    angle: number;
    speed: number;
    yOffset: number;
  }> = [];

  constructor(container: HTMLElement, initialState: SceneControlState) {
    this.container = container;
    this.state = { ...initialState };
    this.currentTiltRad = THREE.MathUtils.degToRad(initialState.ringTiltDeg);
    this.isSoftwareGl = detectSoftwareWebGL();

    // Warm upper-right sun direction closely mirroring the attached image lighting
    this.sunDir = new THREE.Vector3(0.84, 0.44, 0.30).normalize();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.setClearColor('#030305', 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#030305');

    // Subtle procedural studio reflection environment so icy boulders & shepherd moons gleam naturally
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = envTarget.texture;
    this.disposables.push(envTarget);
    pmremGenerator.dispose();

    // Wide cinematic perspective camera showcasing the giant planet and sweeping 45° rings
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 600);
    const heroPreset = CAMERA_PRESETS[0];
    this.camera.position.set(...heroPreset.position);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(...heroPreset.target);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.055;
    this.controls.minDistance = 12.5;
    this.controls.maxDistance = 135;
    this.controls.enablePan = false;
    this.controls.addEventListener('start', () => {
      this.cameraTransitionActive = false;
    });
    this.controls.update();

    // Balanced warm/cool lighting rig for lit 3D meshes (moonlets, shepherd moons)
    const keyLight = new THREE.DirectionalLight(0xffead2, 2.8);
    keyLight.position.copy(this.sunDir).multiplyScalar(80);
    this.scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0x8c8784, 0x261f1a, 0.48);
    this.scene.add(hemiLight);

    // Root assemblies
    this.planetGroup = new THREE.Group();
    // Subtle natural tilt on the banded gas giant sphere (~12°) for dramatic contrast against the 45° rings
    this.planetGroup.rotation.z = THREE.MathUtils.degToRad(12);
    this.planetGroup.rotation.x = THREE.MathUtils.degToRad(4);
    this.scene.add(this.planetGroup);

    this.ringPivot = new THREE.Group();
    // Slight X pitch so the 45°-tilted rings reveal their full sweeping elliptical volume toward the camera
    this.ringPivot.rotation.x = THREE.MathUtils.degToRad(14);
    this.ringPivot.rotation.z = this.currentTiltRad;
    this.scene.add(this.ringPivot);

    this.ringSpinGroup = new THREE.Group();
    this.ringPivot.add(this.ringSpinGroup);

    this.shepherdMoonGroup = new THREE.Group();
    this.ringPivot.add(this.shepherdMoonGroup);

    const anisotropy = this.renderer.capabilities.getMaxAnisotropy();

    // Build all procedural assets & scene layers
    this.buildStarfield();
    this.buildSolarSourceAndRays();
    const { ringMap, spriteTex } = this.buildPlanetAndRings(anisotropy, pixelRatio);
    this.buildRingParticles(spriteTex, pixelRatio);
    this.buildMoonlets();
    this.buildShepherdMoons();

    // Ensure initial ring inverse matrix is accurate before the first render
    this.ringPivot.updateMatrixWorld(true);
    this.planetMat.uniforms.uRingInvMatrix.value.copy(this.ringPivot.matrixWorld).invert();
    this.disposables.push(ringMap, spriteTex);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Resize handling
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // WebGL context loss safety
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
    };
    this.onContextRestoredBound = () => {
      this.lastTimestamp = performance.now();
      this.startLoop();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.lastTimestamp = performance.now();
    this.startLoop();
  }

  private buildSpaceBackdrop(): void {
    const domeGeo = new THREE.SphereGeometry(280, 48, 32);
    const domeMat = createSpaceBackdropMaterial(this.sunDir);
    const dome = new THREE.Mesh(domeGeo, domeMat);
    this.scene.add(dome);
    this.disposables.push(domeGeo, domeMat);
  }

  private buildStarfield(): void {
    const rand = mulberry32(4242);
    const count = 5200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      // Uniform distribution across a vast celestial sphere
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      const dist = 155 + rand() * 110;

      positions[i * 3] = dist * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = dist * Math.cos(phi);
      positions[i * 3 + 2] = dist * Math.sin(phi) * Math.sin(theta);

      // Dim natural pinpoint starlight temperatures (soft ivory, faint white, cool pale blue)
      const temp = rand();
      const brightness = 0.14 + Math.pow(rand(), 3.2) * 0.48;
      if (temp < 0.35) {
        _color.setRGB(brightness, brightness * 0.94, brightness * 0.86);
      } else if (temp < 0.78) {
        _color.setRGB(brightness * 0.95, brightness * 0.95, brightness);
      } else {
        _color.setRGB(brightness * 0.82, brightness * 0.89, brightness);
      }
      colors[i * 3] = _color.r;
      colors[i * 3 + 1] = _color.g;
      colors[i * 3 + 2] = _color.b;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.starsMat = new THREE.PointsMaterial({
      size: 1.35,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const stars = new THREE.Points(starGeo, this.starsMat);
    this.scene.add(stars);
    this.disposables.push(starGeo, this.starsMat);
  }

  private buildSolarSourceAndRays(): void {
    const sunGlowTex = createSunGlowTexture();
    const sunSpriteMat = new THREE.SpriteMaterial({
      map: sunGlowTex,
      color: 0xf6e6ce,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sunSprite = new THREE.Sprite(sunSpriteMat);
    sunSprite.position.set(42, 26, -34);
    sunSprite.scale.set(78, 78, 1);
    this.scene.add(sunSprite);
    this.disposables.push(sunGlowTex, sunSpriteMat);

    // Subtle soft radiating light shafts descending from the upper-right sky
    const rayConfigs = [
      { pos: [21, 20, -14], scale: [18, 42], rotZ: -0.62, opacity: 0.055 },
      { pos: [14, 21, -18], scale: [12, 36], rotZ: -0.52, opacity: 0.042 },
      { pos: [27, 15, -16], scale: [15, 38], rotZ: -0.78, opacity: 0.045 },
      { pos: [19, 17, -10], scale: [9, 32], rotZ: -0.68, opacity: 0.036 },
    ];

    const rayGeo = new THREE.PlaneGeometry(1, 1);
    this.disposables.push(rayGeo);

    for (const cfg of rayConfigs) {
      const mat = createSunRayMaterial(cfg.opacity);
      const mesh = new THREE.Mesh(rayGeo, mat);
      mesh.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      mesh.scale.set(cfg.scale[0], cfg.scale[1], 1);
      mesh.rotation.z = cfg.rotZ;
      mesh.renderOrder = 1;
      this.scene.add(mesh);
      this.disposables.push(mat);
    }
  }

  private buildPlanetAndRings(
    anisotropy: number,
    _pixelRatio: number,
  ): { ringMap: THREE.CanvasTexture; spriteTex: THREE.CanvasTexture } {
    const planetMap = createPlanetTexture(anisotropy);
    const hazeMap = createPlanetHazeTexture(anisotropy);
    const ringMap = createRingTexture(anisotropy);
    const spriteTex = createParticleSpriteTexture();

    // 1. Core gas giant oblate spheroid
    const coreGeo = new THREE.SphereGeometry(PLANET_RADIUS, 112, 84);
    this.planetMat = createPlanetShaderMaterial(
      planetMap,
      ringMap,
      this.sunDir,
      RING_INNER_RADIUS,
      RING_OUTER_RADIUS,
      PLANET_OBLATENESS,
    );
    this.planetCoreMesh = new THREE.Mesh(coreGeo, this.planetMat);
    this.planetCoreMesh.scale.set(1, PLANET_OBLATENESS, 1);
    this.planetGroup.add(this.planetCoreMesh);

    // 2. Subtle counter-drifting upper atmospheric cirrus haze layer
    const hazeGeo = new THREE.SphereGeometry(PLANET_RADIUS * 1.007, 72, 54);
    const hazeMat = new THREE.MeshStandardMaterial({
      map: hazeMap,
      transparent: true,
      opacity: 0.24,
      roughness: 0.92,
      metalness: 0.0,
      depthWrite: false,
    });
    this.planetHazeMesh = new THREE.Mesh(hazeGeo, hazeMat);
    this.planetHazeMesh.scale.set(1, PLANET_OBLATENESS, 1);
    this.planetGroup.add(this.planetHazeMesh);

    // 3. Soft outer Fresnel limb glow halo
    const atmoGeo = new THREE.SphereGeometry(PLANET_RADIUS * 1.055, 72, 54);
    const atmoMat = createAtmosphereGlowMaterial(this.sunDir);
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    atmoMesh.scale.set(1, PLANET_OBLATENESS, 1);
    this.planetGroup.add(atmoMesh);

    // 4. Primary sweeping ring disk lying flat on local XZ plane inside the 45° ringPivot
    const ringGeo = new THREE.RingGeometry(RING_INNER_RADIUS, RING_OUTER_RADIUS, 220, 48);
    ringGeo.rotateX(-Math.PI / 2);

    this.ringMainMat = createRingShaderMaterial(
      ringMap,
      this.sunDir,
      PLANET_RADIUS,
      PLANET_OBLATENESS,
      RING_INNER_RADIUS,
      RING_OUTER_RADIUS,
      0.96,
    );
    const mainRing = new THREE.Mesh(ringGeo, this.ringMainMat);
    mainRing.renderOrder = 2;
    this.ringSpinGroup.add(mainRing);

    // 5. Delicate offset upper & lower translucent dust sheets for rich volumetric depth when viewed edge-on
    const dustGeo = new THREE.RingGeometry(
      RING_INNER_RADIUS * 1.03,
      RING_OUTER_RADIUS * 0.99,
      160,
      12,
    );
    dustGeo.rotateX(-Math.PI / 2);
    this.ringDustMat = createRingShaderMaterial(
      ringMap,
      this.sunDir,
      PLANET_RADIUS,
      PLANET_OBLATENESS,
      RING_INNER_RADIUS,
      RING_OUTER_RADIUS,
      0.22,
    );

    const upperDust = new THREE.Mesh(dustGeo, this.ringDustMat);
    upperDust.position.y = 0.085;
    upperDust.renderOrder = 3;
    this.ringSpinGroup.add(upperDust);

    const lowerDust = new THREE.Mesh(dustGeo, this.ringDustMat);
    lowerDust.position.y = -0.085;
    lowerDust.renderOrder = 3;
    this.ringSpinGroup.add(lowerDust);

    this.disposables.push(
      planetMap,
      hazeMap,
      coreGeo,
      this.planetMat,
      hazeGeo,
      hazeMat,
      atmoGeo,
      atmoMat,
      ringGeo,
      this.ringMainMat,
      dustGeo,
      this.ringDustMat,
    );

    return { ringMap, spriteTex };
  }

  private buildRingParticles(spriteTex: THREE.CanvasTexture, pixelRatio: number): void {
    const rand = mulberry32(9001);
    const count = 16000;

    const positions = new Float32Array(count * 3); // placeholder (animated on GPU via polar attributes)
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const radii = new Float32Array(count);
    const heights = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const cAmber = new THREE.Color('#c99d6e');
    const cCream = new THREE.Color('#dfd0bc');
    const cIvory = new THREE.Color('#f7efe3');
    const cTaupe = new THREE.Color('#9e8570');

    let placed = 0;
    let guard = 0;
    while (placed < count && guard < count * 8) {
      guard++;
      const rNorm = rand();
      const density = sampleRingDensity(rNorm);
      if (rand() > density) continue;

      const r = THREE.MathUtils.lerp(RING_INNER_RADIUS + 0.1, RING_OUTER_RADIUS - 0.15, rNorm);
      const angle = rand() * Math.PI * 2;
      // Slightly thicker vertical scatter near inner hazy dust & outer F-ring
      const thickness = rNorm < 0.2 ? 0.26 : rNorm > 0.85 ? 0.24 : 0.14;
      const y = (rand() - 0.5) * 2 * thickness * (0.4 + 0.6 * rand());

      // Keplerian-like differential angular speed: inner particles orbit faster than outer particles
      const baseSpeed = 0.24 * Math.pow(RING_INNER_RADIUS / r, 1.35);

      radii[placed] = r;
      phases[placed] = angle;
      speeds[placed] = baseSpeed * (0.94 + rand() * 0.12);
      heights[placed] = y;
      sizes[placed] = rand() < 0.04 ? 1.45 + rand() * 1.4 : 0.45 + Math.pow(rand(), 1.8) * 0.95;

      // Color blend matching the exact amber-to-ivory ring gradient
      if (rNorm < 0.35) {
        _color.copy(cAmber).lerp(cTaupe, rand() * 0.35);
      } else if (rNorm < 0.52) {
        _color.copy(cTaupe).lerp(cCream, rand() * 0.6);
      } else {
        _color.copy(cCream).lerp(cIvory, 0.35 + rand() * 0.65);
      }
      colors[placed * 3] = _color.r;
      colors[placed * 3 + 1] = _color.g;
      colors[placed * 3 + 2] = _color.b;

      positions[placed * 3] = Math.cos(angle) * r;
      positions[placed * 3 + 1] = y;
      positions[placed * 3 + 2] = Math.sin(angle) * r;

      placed++;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geo.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    this.ringParticlesMat = createRingParticlesMaterial(
      spriteTex,
      this.sunDir,
      PLANET_RADIUS,
      PLANET_OBLATENESS,
      pixelRatio,
    );
    const points = new THREE.Points(geo, this.ringParticlesMat);
    points.frustumCulled = false;
    points.renderOrder = 4;
    this.ringPivot.add(points);

    this.disposables.push(geo, this.ringParticlesMat);
  }

  private buildMoonlets(): void {
    const rand = mulberry32(5512);
    const count = 300;

    // Sculpted irregular icy boulder geometry
    const boulderGeo = new THREE.DodecahedronGeometry(0.11, 0);
    const pos = boulderGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const jitter = 0.78 + rand() * 0.44;
      pos.setXYZ(i, vx * jitter, vy * (0.72 + rand() * 0.35), vz * jitter);
    }
    boulderGeo.computeVertexNormals();

    const boulderMat = new THREE.MeshStandardMaterial({
      color: 0xe6d9c7,
      roughness: 0.72,
      metalness: 0.08,
    });

    this.moonletInstanced = new THREE.InstancedMesh(boulderGeo, boulderMat, count);
    this.moonletInstanced.frustumCulled = false;

    for (let i = 0; i < count; i++) {
      let rNorm = rand();
      let attempts = 0;
      while (rand() > sampleRingDensity(rNorm) + 0.12 && attempts < 10) {
        rNorm = rand();
        attempts++;
      }
      const radius = THREE.MathUtils.lerp(RING_INNER_RADIUS + 0.4, RING_OUTER_RADIUS - 0.3, rNorm);
      const angle = rand() * Math.PI * 2;
      const speed = 0.24 * Math.pow(RING_INNER_RADIUS / radius, 1.35);
      const yOffset = (rand() - 0.5) * 0.42;
      const s = 0.45 + Math.pow(rand(), 2.2) * 1.9;
      const scale = new THREE.Vector3(
        s * (0.8 + rand() * 0.45),
        s * (0.65 + rand() * 0.4),
        s * (0.8 + rand() * 0.45),
      );
      const rotX = rand() * Math.PI;
      const rotY = rand() * Math.PI;
      const rotSpeed = (rand() - 0.5) * 0.8;

      this.moonletData.push({ radius, angle, speed, yOffset, scale, rotX, rotY, rotSpeed });

      _dummy.position.set(Math.cos(angle) * radius, yOffset, Math.sin(angle) * radius);
      _dummy.rotation.set(rotX, rotY, 0);
      _dummy.scale.copy(scale);
      _dummy.updateMatrix();
      this.moonletInstanced.setMatrixAt(i, _dummy.matrix);

      // Subtle warm-ivory to dusty taupe tint variation
      const tint = 0.65 + rand() * 0.35;
      _color.setRGB(tint, tint * 0.94, tint * 0.87);
      this.moonletInstanced.setColorAt(i, _color);
    }

    this.moonletInstanced.instanceMatrix.needsUpdate = true;
    if (this.moonletInstanced.instanceColor) {
      this.moonletInstanced.instanceColor.needsUpdate = true;
    }
    this.moonletInstanced.computeBoundingSphere();

    this.ringPivot.add(this.moonletInstanced);
    this.disposables.push(boulderGeo, boulderMat);
  }

  private buildShepherdMoons(): void {
    const moonGeo = new THREE.SphereGeometry(1, 32, 24);
    const configs = [
      { radius: RING_OUTER_RADIUS + 1.35, size: 0.42, angle: 0.72, speed: 0.082, yOffset: 0.14, color: 0xcabca8 },
      { radius: RING_INNER_RADIUS + (RING_OUTER_RADIUS - RING_INNER_RADIUS) * 0.48, size: 0.24, angle: 2.85, speed: 0.148, yOffset: -0.05, color: 0xb2a292 },
    ];
    this.disposables.push(moonGeo);

    for (const cfg of configs) {
      const mat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: 0.84,
        metalness: 0.04,
      });
      const mesh = new THREE.Mesh(moonGeo, mat);
      mesh.scale.setScalar(cfg.size);
      mesh.position.set(
        Math.cos(cfg.angle) * cfg.radius,
        cfg.yOffset,
        Math.sin(cfg.angle) * cfg.radius,
      );
      this.shepherdMoonGroup.add(mesh);
      this.shepherdMoons.push({
        mesh,
        radius: cfg.radius,
        angle: cfg.angle,
        speed: cfg.speed,
        yOffset: cfg.yOffset,
      });
      this.disposables.push(mat);
    }
  }

  public updateState(next: SceneControlState): void {
    this.state = { ...next };
  }

  public setCameraPreset(presetId: CameraPresetId): void {
    const preset = CAMERA_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    this.desiredCamPos.set(...preset.position);
    this.desiredCamTarget.set(...preset.target);
    this.cameraTransitionActive = true;
  }

  public resetView(): void {
    this.setCameraPreset('hero');
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private scheduleAfterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTimestamp) / 1000));
      this.lastTimestamp = now;

      // Smoothly damp ring tilt toward target angle (default 45°)
      const targetTiltRad = THREE.MathUtils.degToRad(this.state.ringTiltDeg);
      this.currentTiltRad = THREE.MathUtils.damp(this.currentTiltRad, targetTiltRad, 6.0, dt);

      if (this.state.isPlaying) {
        const scaledDt = dt * this.state.spinSpeed;
        this.simTime += scaledDt;

        // Gentle gas giant axial spin
        this.planetCoreMesh.rotation.y += scaledDt * 0.042;
        this.planetHazeMesh.rotation.y += scaledDt * 0.058;

        // Main continuous ring rotation around its tilted axis
        this.ringSpinGroup.rotation.y += scaledDt * 0.14;

        // Optional slow precession rotating the ring plane around the sphere
        if (this.state.precessionEnabled) {
          this.precessionAngle += scaledDt * 0.24;
        }
      }

      // Apply 45°-based tilt + subtle optional precession
      this.ringPivot.rotation.z = this.currentTiltRad;
      this.ringPivot.rotation.y = this.precessionAngle;
      this.ringPivot.updateMatrixWorld(true);

      // Update live analytical ring shadow inverse matrix on the planet shader
      this.planetMat.uniforms.uRingInvMatrix.value.copy(this.ringPivot.matrixWorld).invert();

      // Advance GPU shader clocks for Keplerian particles & ring micro-swirls
      this.ringMainMat.uniforms.uTime.value = this.simTime;
      this.ringDustMat.uniforms.uTime.value = this.simTime;
      this.ringParticlesMat.uniforms.uTime.value = this.simTime;

      // Update instanced icy boulders orbiting smoothly inside the 45°-tilted plane
      for (let i = 0; i < this.moonletData.length; i++) {
        const m = this.moonletData[i];
        const angle = m.angle + this.simTime * m.speed;
        _dummy.position.set(
          Math.cos(angle) * m.radius,
          m.yOffset,
          Math.sin(angle) * m.radius,
        );
        _dummy.rotation.set(
          m.rotX + this.simTime * m.rotSpeed,
          m.rotY + this.simTime * m.rotSpeed * 0.7,
          0,
        );
        _dummy.scale.copy(m.scale);
        _dummy.updateMatrix();
        this.moonletInstanced.setMatrixAt(i, _dummy.matrix);
      }
      this.moonletInstanced.instanceMatrix.needsUpdate = true;

      // Update tiny shepherd moons
      for (const sm of this.shepherdMoons) {
        const a = sm.angle + this.simTime * sm.speed;
        sm.mesh.position.set(Math.cos(a) * sm.radius, sm.yOffset, Math.sin(a) * sm.radius);
        sm.mesh.rotation.y += dt * 0.25;
      }

      // Smooth damped camera preset transitions
      if (this.cameraTransitionActive) {
        this.camera.position.x = THREE.MathUtils.damp(
          this.camera.position.x,
          this.desiredCamPos.x,
          4.2,
          dt,
        );
        this.camera.position.y = THREE.MathUtils.damp(
          this.camera.position.y,
          this.desiredCamPos.y,
          4.2,
          dt,
        );
        this.camera.position.z = THREE.MathUtils.damp(
          this.camera.position.z,
          this.desiredCamPos.z,
          4.2,
          dt,
        );
        this.controls.target.x = THREE.MathUtils.damp(
          this.controls.target.x,
          this.desiredCamTarget.x,
          4.8,
          dt,
        );
        this.controls.target.y = THREE.MathUtils.damp(
          this.controls.target.y,
          this.desiredCamTarget.y,
          4.8,
          dt,
        );
        this.controls.target.z = THREE.MathUtils.damp(
          this.controls.target.z,
          this.desiredCamTarget.z,
          4.8,
          dt,
        );

        _vec3A.copy(this.camera.position).sub(this.desiredCamPos);
        _vec3B.copy(this.controls.target).sub(this.desiredCamTarget);
        if (_vec3A.lengthSq() < 0.01 && _vec3B.lengthSq() < 0.01) {
          this.camera.position.copy(this.desiredCamPos);
          this.controls.target.copy(this.desiredCamTarget);
          this.cameraTransitionActive = false;
        }
      }

      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.scheduleAfterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private stopLoop(): void {
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver.disconnect();
    this.controls.dispose();

    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);

    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
