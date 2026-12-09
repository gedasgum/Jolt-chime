import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SynthEngine } from '../audio/synthEngine';
import { CatalogItem, ToolMode, VoiceType, getCatalogItem } from '../core/catalog';
import {
  CollisionCooldownTracker,
  ScaleId,
  noteForIndex,
  panFromWorldX,
  velocityToGain,
} from '../core/music';
import { BodyHandle, JoltWorld } from '../physics/joltWorld';
import { RippleSystem } from './rippleSystem';
import {
  CoursePreset,
  CoursePresetId,
  StageObstacleSpec,
  getCoursePreset,
} from './stageBuilder';

interface DynamicEntity {
  id: number;
  kind: 'toy';
  handle: BodyHandle;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  voice: VoiceType;
  noteIndex: number;
  color: string;
  flash: number;
}

interface ObstacleEntity {
  id: number;
  kind: 'obstacle';
  name: string;
  handle: BodyHandle;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  voice: VoiceType;
  noteIndex: number;
  color: string;
  baseEmissive: number;
  flash: number;
  bounceBoost: number;
  isTrampoline: boolean;
  editable: boolean;
  rotX: number;
  rotZ: number;
}

type SceneEntity = DynamicEntity | ObstacleEntity;

export interface HudCallbacks {
  onToyCountChange: (count: number) => void;
  onNotePlayed: (label: string, color: string) => void;
  onSelectedObstacleChange: (selection: { id: number; name: string } | null) => void;
}

const MAX_ACTIVE_TOYS = 60;
const SPAWN_STREAM_INTERVAL_MS = 155;
const AUTO_RAIN_INTERVAL_MS = 460;

export class WorldController {
  private readonly container: HTMLElement;
  private readonly synth: SynthEngine;
  private readonly jolt: JoltWorld;
  private readonly callbacks: HudCallbacks;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly ripples: RippleSystem;
  private readonly resizeObserver: ResizeObserver;

  private readonly entitiesByBodyKey = new Map<number, SceneEntity>();
  private readonly entitiesById = new Map<number, SceneEntity>();
  private readonly toyQueue: DynamicEntity[] = [];
  private readonly interactiveMeshes: THREE.Mesh[] = [];
  private readonly cooldowns = new CollisionCooldownTracker();

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly playPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly planeHit = new THREE.Vector3();

  private nextEntityId = 1;
  private nextObstacleNoteCursor = 0;

  private currentCourseId: CoursePresetId = 'chime-cascade';
  private pendingStarterTimers: number[] = [];

  private toolMode: ToolMode = 'spawn';
  private selectedItem: CatalogItem = getCatalogItem('bouncy-ball');
  private scaleId: ScaleId = 'pentatonic';
  private autoRain = false;
  private autoRainAccumMs = 0;

  private ghostMesh: THREE.Mesh | null = null;
  private ghostRotZ = 0;
  private selectionRing: THREE.Mesh;
  private tetherLine: THREE.Line;
  private tetherGeom: THREE.BufferGeometry;

  private pointerDown = false;
  private activePointerId: number | null = null;
  private spawnStreamAccumMs = 0;
  private grabbedToy: DynamicEntity | null = null;
  private grabTarget = new THREE.Vector3();
  private selectedObstacle: ObstacleEntity | null = null;
  private draggingObstacle: ObstacleEntity | null = null;
  private dragOffset = new THREE.Vector3();

  private rafId = 0;
  private lastFrameMs = 0;
  private accumulator = 0;
  private disposed = false;

  private readonly sharedSphereGeo = new THREE.SphereGeometry(1, 24, 18);
  private readonly sharedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly sharedCylGeo = new THREE.CylinderGeometry(1, 1, 1, 28);

  constructor(
    container: HTMLElement,
    jolt: JoltWorld,
    synth: SynthEngine,
    callbacks: HudCallbacks
  ) {
    this.container = container;
    this.jolt = jolt;
    this.synth = synth;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#090D16', 0.022);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 120);
    this.camera.position.set(0, 2.2, 20.5);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    // Enable shadowMap BEFORE setting castShadow / receiveShadow on lights and meshes
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1.0, 0);
    this.controls.minDistance = 10;
    this.controls.maxDistance = 36;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };

    this.setupLighting();
    this.setupStudioFloor();
    this.ripples = new RippleSystem(this.scene);

    const ringGeo = new THREE.RingGeometry(0.95, 1.12, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#22C55E',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    this.tetherGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const tetherMat = new THREE.LineBasicMaterial({
      color: '#22C55E',
      transparent: true,
      opacity: 0.92,
    });
    this.tetherLine = new THREE.Line(this.tetherGeom, tetherMat);
    this.tetherLine.visible = false;
    this.scene.add(this.tetherLine);

    this.buildCourseStage(this.currentCourseId);
    this.bindEvents();

    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(1, entry.contentRect.width);
      const h = Math.max(1, entry.contentRect.height);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });
    this.resizeObserver.observe(this.container);

    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight('#C7D2FE', '#090D16', 0.65);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFFFF', 1.9);
    keyLight.position.set(7, 15, 12);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 42;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -10;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const violetRim = new THREE.PointLight('#7C3AED', 28, 30, 1.6);
    violetRim.position.set(-9, 5, -5);
    this.scene.add(violetRim);

    const greenRim = new THREE.PointLight('#22C55E', 18, 28, 1.6);
    greenRim.position.set(8, -2, 6);
    this.scene.add(greenRim);
  }

  private setupStudioFloor(): void {
    const floorGeo = new THREE.PlaneGeometry(48, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#0B1120',
      roughness: 0.9,
      metalness: 0.15,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -5.4;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(36, 36, '#312E81', '#1E293B');
    grid.position.y = -5.38;
    this.scene.add(grid);
  }

  private buildCourseStage(courseId: CoursePresetId): void {
    const preset = getCoursePreset(courseId);
    for (const spec of preset.obstacles) {
      this.createStageObstacle(spec);
    }
  }

  private createStageObstacle(spec: StageObstacleSpec): ObstacleEntity {
    const id = this.nextEntityId++;
    const isRail = spec.kind === 'rail';
    const isGlassPlane = spec.name.includes('Containment');
    const isStudioFloor = spec.name === 'Studio Floor';

    let handle: BodyHandle;
    let mesh: THREE.Mesh;

    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(spec.color),
      emissive: new THREE.Color(spec.color),
      emissiveIntensity: isStudioFloor ? 0.1 : isRail ? 0.02 : 0.18,
      roughness: isRail ? 0.45 : 0.24,
      metalness: isRail ? 0.2 : 0.55,
      transparent: isRail,
      opacity: isGlassPlane ? 0.04 : isStudioFloor ? 0.22 : isRail ? 0.34 : 1,
      depthWrite: !isGlassPlane,
    });

    if (spec.kind === 'ramp' || spec.kind === 'rail') {
      const he = spec.halfExtents ?? [1.8, 0.12, 0.75];
      handle = this.jolt.createBoxBody(
        he,
        { x: spec.x, y: spec.y, z: spec.z },
        spec.rotZ,
        spec.restitution,
        0,
        false,
        spec.rotX
      );
      mesh = new THREE.Mesh(this.sharedBoxGeo, material);
      mesh.scale.set(he[0] * 2, he[1] * 2, he[2] * 2);
      mesh.rotation.set(spec.rotX, 0, spec.rotZ);
    } else {
      const radius = spec.radius ?? 0.65;
      const height = spec.height ?? 0.75;
      handle = this.jolt.createCylinderBody(
        height * 0.5,
        radius,
        { x: spec.x, y: spec.y, z: spec.z },
        spec.rotX,
        spec.rotZ,
        spec.restitution,
        0,
        false
      );
      mesh = new THREE.Mesh(this.sharedCylGeo, material);
      mesh.scale.set(radius, height, radius);
      mesh.rotation.set(spec.rotX, 0, spec.rotZ);
    }

    mesh.position.set(spec.x, spec.y, spec.z);
    if (!isRail) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    } else if (isStudioFloor) {
      mesh.receiveShadow = true;
    }
    mesh.userData.entityId = id;
    this.scene.add(mesh);

    const entity: ObstacleEntity = {
      id,
      kind: 'obstacle',
      name: spec.name,
      handle,
      mesh,
      material,
      voice: spec.voice,
      noteIndex: spec.noteIndex,
      color: spec.color,
      baseEmissive: isStudioFloor ? 0.1 : isRail ? 0.02 : 0.18,
      flash: 0,
      bounceBoost: spec.bounceBoost,
      isTrampoline: spec.kind === 'trampoline',
      editable: spec.editable,
      rotX: spec.rotX,
      rotZ: spec.rotZ,
    };

    this.entitiesByBodyKey.set(handle.key, entity);
    this.entitiesById.set(id, entity);
    if (spec.editable) {
      this.interactiveMeshes.push(mesh);
    }
    return entity;
  }

  setToolMode(mode: ToolMode): void {
    this.toolMode = mode;
    if (mode === 'spawn') {
      this.grabbedToy = null;
      this.draggingObstacle = null;
      this.tetherLine.visible = false;
      this.selectObstacle(null);
    }
    this.rebuildGhostMesh();
    this.updateCursor();
  }

  setSelectedItem(itemId: string): void {
    this.selectedItem = getCatalogItem(itemId);
    this.ghostRotZ = this.selectedItem.defaultRotationZ ?? 0;
    this.rebuildGhostMesh();
    this.updateCursor();
  }

  setScale(scaleId: ScaleId): void {
    this.scaleId = scaleId;
  }

  setGravity(y: number): void {
    this.jolt.setGravity(y);
  }

  setBounce(restitution: number): void {
    this.jolt.setGlobalRestitutionOverride(restitution);
  }

  setAutoRain(enabled: boolean): void {
    this.autoRain = enabled;
    this.autoRainAccumMs = AUTO_RAIN_INTERVAL_MS * 0.8;
  }

  setReducedMotion(reduced: boolean): void {
    this.ripples.setReducedMotion(reduced);
  }

  clearToys(): void {
    while (this.toyQueue.length > 0) {
      const oldest = this.toyQueue.shift();
      if (oldest) this.removeEntity(oldest);
    }
    this.grabbedToy = null;
    this.tetherLine.visible = false;
    this.callbacks.onToyCountChange(0);
  }

  getCurrentCourseId(): CoursePresetId {
    return this.currentCourseId;
  }

  loadCourse(courseId: CoursePresetId): CoursePreset {
    this.clearPendingStarterDrops();
    this.currentCourseId = courseId;
    this.clearToys();
    for (const entity of Array.from(this.entitiesById.values())) {
      if (entity.kind === 'obstacle') {
        this.removeEntity(entity);
      }
    }
    this.selectObstacle(null);
    this.cooldowns.clear();

    const preset = getCoursePreset(courseId);
    this.scaleId = preset.defaultScale;
    this.jolt.setGravity(preset.defaultGravity);
    this.buildCourseStage(courseId);
    this.dropStarterToys(preset);
    return preset;
  }

  resetStage(): void {
    this.clearPendingStarterDrops();
    this.clearToys();
    for (const entity of Array.from(this.entitiesById.values())) {
      if (entity.kind === 'obstacle') {
        this.removeEntity(entity);
      }
    }
    this.selectObstacle(null);
    this.cooldowns.clear();
    const preset = getCoursePreset(this.currentCourseId);
    this.buildCourseStage(this.currentCourseId);
    this.dropStarterToys(preset);
  }

  private clearPendingStarterDrops(): void {
    for (const timer of this.pendingStarterTimers) {
      window.clearTimeout(timer);
    }
    this.pendingStarterTimers.length = 0;
  }

  private dropStarterToys(preset: CoursePreset): void {
    const toyItem =
      this.selectedItem.category === 'toy'
        ? this.selectedItem
        : getCatalogItem('bouncy-ball');
    preset.starterDrops.forEach((pt, idx) => {
      if (idx === 0) {
        this.spawnToy(toyItem, pt.x, pt.y);
        return;
      }
      const timer = window.setTimeout(() => {
        if (!this.disposed) {
          this.spawnToy(toyItem, pt.x, pt.y);
        }
      }, idx * 200);
      this.pendingStarterTimers.push(timer);
    });
  }

  rotateSelected(deltaRad = Math.PI / 12): void {
    if (this.toolMode === 'spawn' && this.selectedItem.category === 'obstacle') {
      this.ghostRotZ += deltaRad;
      if (this.ghostMesh) {
        this.ghostMesh.rotation.z = this.ghostRotZ;
      }
      return;
    }

    if (this.selectedObstacle) {
      this.selectedObstacle.rotZ += deltaRad;
      const p = this.selectedObstacle.mesh.position;
      this.jolt.setStaticTransform(
        this.selectedObstacle.handle,
        { x: p.x, y: p.y, z: p.z },
        this.selectedObstacle.rotX,
        this.selectedObstacle.rotZ
      );
      this.selectedObstacle.mesh.rotation.set(
        this.selectedObstacle.rotX,
        0,
        this.selectedObstacle.rotZ
      );
    }
  }

  deleteSelectedObstacle(): void {
    if (!this.selectedObstacle) return;
    const target = this.selectedObstacle;
    this.selectObstacle(null);
    this.removeEntity(target);
  }

  dropQuickToy(): void {
    const toyItem =
      this.selectedItem.category === 'toy'
        ? this.selectedItem
        : getCatalogItem('bouncy-ball');
    const x = (Math.random() - 0.5) * 9.5;
    this.spawnToy(toyItem, x, 8.2);
  }

  private rebuildGhostMesh(): void {
    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      (this.ghostMesh.material as THREE.Material).dispose();
      this.ghostMesh = null;
    }

    if (this.toolMode !== 'spawn' || this.selectedItem.category !== 'obstacle') {
      return;
    }

    const item = this.selectedItem;
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(item.color),
      transparent: true,
      opacity: 0.42,
      wireframe: false,
      depthWrite: false,
    });

    let mesh: THREE.Mesh;
    if (item.shape === 'box') {
      const he = item.halfExtents ?? [1.8, 0.12, 0.75];
      mesh = new THREE.Mesh(this.sharedBoxGeo, mat);
      mesh.scale.set(he[0] * 2, he[1] * 2, he[2] * 2);
      mesh.rotation.z = this.ghostRotZ;
    } else if (item.shape === 'cylinder') {
      const r = item.radius ?? 0.65;
      const h = item.height ?? 0.75;
      mesh = new THREE.Mesh(this.sharedCylGeo, mat);
      mesh.scale.set(r, h, r);
      mesh.rotation.set(Math.PI / 2, 0, this.ghostRotZ);
    } else {
      const r = item.radius ?? 1.1;
      const h = item.height ?? 0.24;
      mesh = new THREE.Mesh(this.sharedCylGeo, mat);
      mesh.scale.set(r, h, r);
      mesh.rotation.z = this.ghostRotZ;
    }

    mesh.visible = false;
    this.scene.add(mesh);
    this.ghostMesh = mesh;
  }

  private spawnAtPoint(x: number, y: number): void {
    if (this.selectedItem.category === 'toy') {
      this.spawnToy(this.selectedItem, x, y);
      return;
    }

    this.placeObstacleFromCatalog(this.selectedItem, x, y, this.ghostRotZ);
  }

  private spawnToy(item: CatalogItem, x: number, y: number): void {
    const count = item.spawnCount ?? 1;
    const clampedX = Math.max(-7.8, Math.min(7.8, x));
    const clampedY = Math.max(-4.0, Math.min(10.5, y));

    for (let i = 0; i < count; i += 1) {
      if (this.toyQueue.length >= MAX_ACTIVE_TOYS) {
        const oldest = this.toyQueue.shift();
        if (oldest) this.removeEntity(oldest);
      }

      const jitterX = count > 1 ? (Math.random() - 0.5) * 0.9 : (Math.random() - 0.5) * 0.12;
      const jitterY = count > 1 ? (Math.random() - 0.5) * 0.7 : 0;
      const jitterZ = (Math.random() - 0.5) * 0.24;

      const pos = {
        x: clampedX + jitterX,
        y: clampedY + jitterY,
        z: jitterZ,
      };

      const id = this.nextEntityId++;
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(item.color),
        emissive: new THREE.Color(item.color),
        emissiveIntensity: 0.22,
        roughness: item.id === 'heavy-brass' ? 0.22 : 0.3,
        metalness: item.id === 'heavy-brass' ? 0.78 : 0.28,
      });

      let handle: BodyHandle;
      let mesh: THREE.Mesh;

      if (item.shape === 'box') {
        const he = item.halfExtent ?? 0.36;
        handle = this.jolt.createBoxBody(
          [he, he, he],
          pos,
          Math.random() * 0.4,
          item.restitution,
          item.mass,
          true
        );
        mesh = new THREE.Mesh(this.sharedBoxGeo, material);
        mesh.scale.setScalar(he * 2);
      } else {
        const r = item.radius ?? 0.42;
        handle = this.jolt.createSphereBody(r, pos, item.restitution, item.mass, true);
        mesh = new THREE.Mesh(this.sharedSphereGeo, material);
        mesh.scale.setScalar(r);
      }

      mesh.position.set(pos.x, pos.y, pos.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.entityId = id;
      this.scene.add(mesh);

      const entity: DynamicEntity = {
        id,
        kind: 'toy',
        handle,
        mesh,
        material,
        voice: item.voice,
        noteIndex: Math.floor(Math.random() * 12),
        color: item.color,
        flash: 0,
      };

      this.entitiesByBodyKey.set(handle.key, entity);
      this.entitiesById.set(id, entity);
      this.toyQueue.push(entity);
      this.interactiveMeshes.push(mesh);
    }

    this.callbacks.onToyCountChange(this.toyQueue.length);
  }

  private placeObstacleFromCatalog(
    item: CatalogItem,
    x: number,
    y: number,
    rotZ: number
  ): void {
    const noteIndex = (this.nextObstacleNoteCursor * 2) % 13;
    this.nextObstacleNoteCursor += 1;

    const kind: StageObstacleSpec['kind'] =
      item.id === 'spring-bumper'
        ? 'bumper'
        : item.id === 'trampoline-pad'
          ? 'trampoline'
          : 'ramp';

    const spec: StageObstacleSpec = {
      kind,
      name: item.name,
      x: Math.max(-7.8, Math.min(7.8, x)),
      y: Math.max(-4.2, Math.min(8.5, y)),
      z: 0,
      rotX: item.id === 'spring-bumper' ? Math.PI / 2 : 0,
      rotZ,
      halfExtents: item.halfExtents,
      radius: item.radius,
      height: item.height,
      restitution: item.restitution,
      bounceBoost: item.bounceBoost ?? 0,
      voice: item.voice,
      noteIndex,
      color: item.color,
      editable: true,
    };

    const placed = this.createStageObstacle(spec);
    placed.flash = 1;
    const note = noteForIndex(this.scaleId, noteIndex);
    this.synth.triggerNote({
      freq: note.freq,
      voice: item.voice,
      gain: 0.45,
      pan: panFromWorldX(spec.x),
    });
    this.ripples.spawn(spec.x, spec.y, 0.2, item.color, 0.9);
    this.callbacks.onNotePlayed(note.label, item.color);
  }

  private removeEntity(entity: SceneEntity): void {
    this.entitiesByBodyKey.delete(entity.handle.key);
    this.entitiesById.delete(entity.id);

    const meshIdx = this.interactiveMeshes.indexOf(entity.mesh);
    if (meshIdx !== -1) {
      this.interactiveMeshes.splice(meshIdx, 1);
    }

    if (entity.kind === 'toy') {
      const qIdx = this.toyQueue.indexOf(entity);
      if (qIdx !== -1) this.toyQueue.splice(qIdx, 1);
      if (this.grabbedToy?.id === entity.id) {
        this.grabbedToy = null;
        this.tetherLine.visible = false;
      }
      this.callbacks.onToyCountChange(this.toyQueue.length);
    } else if (this.selectedObstacle?.id === entity.id) {
      this.selectObstacle(null);
    }

    this.scene.remove(entity.mesh);
    entity.material.dispose();
    this.jolt.removeBody(entity.handle);
  }

  private selectObstacle(obstacle: ObstacleEntity | null): void {
    this.selectedObstacle = obstacle;
    if (obstacle) {
      this.selectionRing.visible = true;
      this.selectionRing.position.set(
        obstacle.mesh.position.x,
        obstacle.mesh.position.y,
        obstacle.mesh.position.z + 0.95
      );
      this.callbacks.onSelectedObstacleChange({ id: obstacle.id, name: obstacle.name });
    } else {
      this.selectionRing.visible = false;
      this.callbacks.onSelectedObstacleChange(null);
    }
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      void this.synth.unlock();
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.activePointerId !== null) return;

      this.activePointerId = e.pointerId;
      dom.setPointerCapture(e.pointerId);
      this.pointerDown = true;

      this.updatePointerRay(e);

      if (this.toolMode === 'spawn') {
        if (this.raycaster.ray.intersectPlane(this.playPlane, this.planeHit)) {
          this.spawnAtPoint(this.planeHit.x, this.planeHit.y);
          this.spawnStreamAccumMs = 0;
        }
        return;
      }

      // Select / Grab mode: raycast interactive meshes first
      const hits = this.raycaster.intersectObjects(this.interactiveMeshes, false);
      if (hits.length === 0) {
        this.selectObstacle(null);
        return;
      }

      const hitEntityId = hits[0].object.userData.entityId as number | undefined;
      const entity = hitEntityId ? this.entitiesById.get(hitEntityId) : undefined;
      if (!entity) return;

      if (entity.kind === 'toy') {
        this.selectObstacle(null);
        this.grabbedToy = entity;
        if (this.raycaster.ray.intersectPlane(this.playPlane, this.planeHit)) {
          this.grabTarget.copy(this.planeHit);
        } else {
          this.grabTarget.copy(entity.mesh.position);
        }
        this.tetherLine.visible = true;
      } else if (entity.editable) {
        this.selectObstacle(entity);
        this.draggingObstacle = entity;
        if (this.raycaster.ray.intersectPlane(this.playPlane, this.planeHit)) {
          this.dragOffset.copy(entity.mesh.position).sub(this.planeHit);
        } else {
          this.dragOffset.set(0, 0, 0);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      this.updatePointerRay(e);

      if (this.toolMode === 'spawn' && this.ghostMesh) {
        if (this.raycaster.ray.intersectPlane(this.playPlane, this.planeHit)) {
          this.ghostMesh.visible = true;
          this.ghostMesh.position.set(
            Math.max(-7.8, Math.min(7.8, this.planeHit.x)),
            Math.max(-4.2, Math.min(8.5, this.planeHit.y)),
            0
          );
        }
      }

      if (!this.pointerDown || e.pointerId !== this.activePointerId) return;

      if (this.toolMode === 'select') {
        if (!this.raycaster.ray.intersectPlane(this.playPlane, this.planeHit)) return;

        if (this.grabbedToy) {
          this.grabTarget.set(
            Math.max(-8.4, Math.min(8.4, this.planeHit.x)),
            Math.max(-4.8, Math.min(10.5, this.planeHit.y)),
            0
          );
        } else if (this.draggingObstacle) {
          const nx = Math.max(-7.8, Math.min(7.8, this.planeHit.x + this.dragOffset.x));
          const ny = Math.max(-4.2, Math.min(8.5, this.planeHit.y + this.dragOffset.y));
          this.jolt.setStaticTransform(
            this.draggingObstacle.handle,
            { x: nx, y: ny, z: 0 },
            this.draggingObstacle.rotX,
            this.draggingObstacle.rotZ
          );
          this.draggingObstacle.mesh.position.set(nx, ny, 0);
          this.selectionRing.position.set(nx, ny, 0.95);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      this.pointerDown = false;
      this.activePointerId = null;
      this.grabbedToy = null;
      this.draggingObstacle = null;
      this.tetherLine.visible = false;
      if (dom.hasPointerCapture(e.pointerId)) {
        dom.releasePointerCapture(e.pointerId);
      }
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private updatePointerRay(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
  }

  private updateCursor(): void {
    this.renderer.domElement.style.cursor =
      this.toolMode === 'select' ? 'grab' : 'crosshair';
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const frameDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    const elapsedMs = nowMs - this.lastFrameMs;
    this.lastFrameMs = nowMs;

    if (
      this.pointerDown &&
      this.toolMode === 'spawn' &&
      this.selectedItem.category === 'toy'
    ) {
      this.spawnStreamAccumMs += elapsedMs;
      if (this.spawnStreamAccumMs >= SPAWN_STREAM_INTERVAL_MS) {
        this.spawnStreamAccumMs = 0;
        if (this.raycaster.ray.intersectPlane(this.playPlane, this.planeHit)) {
          this.spawnToy(this.selectedItem, this.planeHit.x, this.planeHit.y);
        }
      }
    }

    if (this.autoRain) {
      this.autoRainAccumMs += elapsedMs;
      if (this.autoRainAccumMs >= AUTO_RAIN_INTERVAL_MS) {
        this.autoRainAccumMs = 0;
        this.dropQuickToy();
      }
    }

    if (this.grabbedToy) {
      this.jolt.applyGrabSpring(this.grabbedToy.handle, {
        x: this.grabTarget.x,
        y: this.grabTarget.y,
        z: this.grabTarget.z,
      });
    }

    // Step Jolt Physics at fixed 60 Hz
    const fixedStep = 1 / 60;
    this.accumulator += frameDt;
    let substeps = 0;
    while (this.accumulator >= fixedStep && substeps < 3) {
      const events = this.jolt.step(fixedStep);
      this.processCollisions(events, nowMs);
      this.accumulator -= fixedStep;
      substeps += 1;
    }

    // Sync dynamic Three.js meshes from Jolt transforms & clean up out-of-bounds toys
    for (let i = this.toyQueue.length - 1; i >= 0; i -= 1) {
      const toy = this.toyQueue[i];
      const t = this.jolt.getBodyTransform(toy.handle);
      if (t.y < -8.0 || Math.abs(t.x) > 22) {
        this.removeEntity(toy);
        continue;
      }
      toy.mesh.position.set(t.x, t.y, t.z);
      toy.mesh.quaternion.set(t.qx, t.qy, t.qz, t.qw);

      if (toy.flash > 0) {
        toy.flash = Math.max(0, toy.flash - frameDt * 3.5);
        toy.material.emissiveIntensity = 0.22 + toy.flash * 1.1;
      }
    }

    // Decay hit-flash on obstacles
    for (const entity of this.entitiesById.values()) {
      if (entity.kind === 'obstacle' && entity.flash > 0) {
        entity.flash = Math.max(0, entity.flash - frameDt * 3.6);
        entity.material.emissiveIntensity = entity.baseEmissive + entity.flash * 1.35;
      }
    }

    if (this.grabbedToy && this.tetherLine.visible) {
      const posAttr = this.tetherGeom.getAttribute('position') as THREE.BufferAttribute;
      const p = this.grabbedToy.mesh.position;
      posAttr.setXYZ(0, p.x, p.y, p.z);
      posAttr.setXYZ(1, this.grabTarget.x, this.grabTarget.y, this.grabTarget.z);
      posAttr.needsUpdate = true;
    }

    this.ripples.update(frameDt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private processCollisions(
    events: { id1: number; id2: number; speed: number; x: number; y: number; z: number }[],
    nowMs: number
  ): void {
    for (const ev of events) {
      const e1 = this.entitiesByBodyKey.get(ev.id1);
      const e2 = this.entitiesByBodyKey.get(ev.id2);
      if (!e1 || !e2) continue;

      // Apply booster impulses (spring bumpers / trampolines) outside OnContactAdded
      this.maybeApplyObstacleBoost(e1, e2, ev);
      this.maybeApplyObstacleBoost(e2, e1, ev);

      if (!this.cooldowns.shouldTrigger(ev.id1, ev.id2, ev.speed, nowMs, 45)) {
        continue;
      }

      const gain = velocityToGain(ev.speed);
      if (gain <= 0) continue;

      const primary = e1.kind === 'obstacle' ? e1 : e2.kind === 'obstacle' ? e2 : e1;
      const toy = e1.kind === 'toy' ? e1 : e2.kind === 'toy' ? e2 : null;

      // Suppress loud audio on invisible front/back containment planes
      if (
        primary.kind === 'obstacle' &&
        !primary.editable &&
        primary.name !== 'Studio Floor' &&
        gain < 0.25
      ) {
        continue;
      }

      const note = noteForIndex(this.scaleId, primary.noteIndex);
      const voice =
        primary.kind === 'obstacle' && primary.editable
          ? primary.voice
          : (toy?.voice ?? primary.voice);

      this.synth.triggerNote({
        freq: note.freq,
        voice,
        gain,
        pan: panFromWorldX(ev.x),
      });

      primary.flash = Math.min(1, 0.4 + gain * 0.7);
      if (toy) {
        toy.flash = Math.min(1, 0.35 + gain * 0.65);
      }

      const rippleColor = primary.kind === 'obstacle' && primary.editable
        ? primary.color
        : (toy?.color ?? primary.color);
      this.ripples.spawn(ev.x, ev.y, ev.z, rippleColor, gain);
      this.callbacks.onNotePlayed(note.label, rippleColor);
    }
  }

  private maybeApplyObstacleBoost(
    obstacle: SceneEntity,
    other: SceneEntity,
    ev: { x: number; y: number; z: number }
  ): void {
    if (obstacle.kind !== 'obstacle' || other.kind !== 'toy' || obstacle.bounceBoost <= 0) {
      return;
    }

    if (obstacle.isTrampoline) {
      this.jolt.applyImpulse(other.handle, (Math.random() - 0.5) * 1.4, obstacle.bounceBoost, 0);
      return;
    }

    const op = obstacle.mesh.position;
    let dx = ev.x - op.x;
    let dy = ev.y - op.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    this.jolt.applyImpulse(
      other.handle,
      dx * obstacle.bounceBoost,
      Math.max(1.2, dy * obstacle.bounceBoost),
      0
    );
  }

  dispose(): void {
    this.disposed = true;
    this.clearPendingStarterDrops();
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.ripples.dispose();

    for (const entity of Array.from(this.entitiesById.values())) {
      this.removeEntity(entity);
    }

    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      (this.ghostMesh.material as THREE.Material).dispose();
    }

    this.scene.remove(this.selectionRing);
    this.selectionRing.geometry.dispose();
    (this.selectionRing.material as THREE.Material).dispose();

    this.scene.remove(this.tetherLine);
    this.tetherGeom.dispose();
    (this.tetherLine.material as THREE.Material).dispose();

    this.sharedSphereGeo.dispose();
    this.sharedBoxGeo.dispose();
    this.sharedCylGeo.dispose();

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
