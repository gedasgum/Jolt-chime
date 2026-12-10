import * as THREE from 'three';
import { SynthEngine } from '../audio/synthEngine';
import { CatalogItem, ToolMode, VoiceType, getCatalogItem } from '../core/catalog';
import type { SavedCourseV1 } from '../core/courseStorage';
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
  createContainmentRails,
  createStudioFloorSpec,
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
  specKind: StageObstacleSpec['kind'];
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
  restitution: number;
  halfExtents?: readonly [number, number, number];
  radius?: number;
  height?: number;
  spinSpeed: number;
  isTrampoline: boolean;
  editable: boolean;
  rotX: number;
  rotZ: number;
}

type SceneEntity = DynamicEntity | ObstacleEntity;

export interface ObstacleSelectionInfo {
  id: number;
  name: string;
  noteLabel: string;
  noteColor: string;
  isSpinner: boolean;
  canRotate: boolean;
}

export interface HudCallbacks {
  onToyCountChange: (count: number) => void;
  onNotePlayed: (label: string, color: string) => void;
  onSelectedObstacleChange: (selection: ObstacleSelectionInfo | null) => void;
  onStageMutated?: () => void;
  onBeforeStageMutate?: (label: string) => void;
  onObstacleDragCommitted?: (preDragSnapshot: SavedCourseV1, label: string) => void;
}

const MAX_ACTIVE_TOYS = 60;
const SPAWN_STREAM_INTERVAL_MS = 155;
const AUTO_RAIN_INTERVAL_MS = 460;
const BASE_VIEW_HEIGHT = 17.4;
const MIN_VIEW_WIDTH = 21.6;
const CAMERA_BASE_X = 0;
const CAMERA_BASE_Y = 1.2;
const CAMERA_Z = 24;

export class WorldController {
  private readonly container: HTMLElement;
  private readonly synth: SynthEngine;
  private readonly jolt: JoltWorld;
  private readonly callbacks: HudCallbacks;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly ripples: RippleSystem;
  private readonly resizeObserver: ResizeObserver;
  private readonly cabinetDisposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    textures: THREE.Texture[];
  } = { geometries: [], materials: [], textures: [] };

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
  private customCourseActive: SavedCourseV1 | null = null;
  private pendingStarterTimers: number[] = [];

  private toolMode: ToolMode = 'spawn';
  private selectedItem: CatalogItem = getCatalogItem('bouncy-ball');
  private scaleId: ScaleId = 'pentatonic';
  private currentGravity = -14;
  private notesEnabled = true;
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
  private dragPreSnapshot: SavedCourseV1 | null = null;
  private dragMoved = false;
  private stageInsets = { left: 0, top: 0, bottom: 0 };
  private lastViewportWidth = 1;
  private lastViewportHeight = 1;
  private parallaxTargetX = 0;
  private parallaxTargetY = 0;
  private reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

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
    this.scene.fog = null;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.OrthographicCamera(-10, 10, 8.7, -8.7, 0.1, 80);
    this.camera.position.set(CAMERA_BASE_X, CAMERA_BASE_Y, CAMERA_Z);
    this.camera.lookAt(CAMERA_BASE_X, CAMERA_BASE_Y, 0);
    this.updateCameraFrustum(width, height);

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

    this.setupLighting();
    this.setupAcousticCabinet();
    this.ripples = new RippleSystem(this.scene);

    const ringGeo = new THREE.RingGeometry(0.95, 1.12, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#F5F2EB',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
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
      color: '#F5F2EB',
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
      this.updateCameraFrustum(w, h);
      this.renderer.setSize(w, h);
    });
    this.resizeObserver.observe(this.container);

    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private updateCameraFrustum(width: number, height: number): void {
    this.lastViewportWidth = Math.max(1, width);
    this.lastViewportHeight = Math.max(1, height);
    const aspect = this.lastViewportWidth / this.lastViewportHeight;
    const minViewWidth = aspect < 0.85 ? 19.2 : MIN_VIEW_WIDTH;
    let halfH = BASE_VIEW_HEIGHT / 2;
    let halfW = halfH * aspect;
    if (halfW * 2 < minViewWidth) {
      halfW = minViewWidth / 2;
      halfH = halfW / aspect;
    }
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.applyStageViewOffset();
  }

  setStageInsetLeft(px: number): void {
    this.stageInsets.left = Math.max(0, px);
    this.applyStageViewOffset();
  }

  setStageInsets(insets: { left: number; top: number; bottom: number }): void {
    this.stageInsets = {
      left: Math.max(0, insets.left),
      top: Math.max(0, insets.top),
      bottom: Math.max(0, insets.bottom),
    };
    this.applyStageViewOffset();
  }

  private applyStageViewOffset(): void {
    const offsetX =
      this.stageInsets.left > 0 &&
      this.lastViewportWidth > this.stageInsets.left + 240
        ? -Math.round(this.stageInsets.left / 2)
        : 0;
    const netY = this.stageInsets.top - this.stageInsets.bottom;
    const offsetY = Math.abs(netY) > 6 ? -Math.round(netY / 2) : 0;

    if (offsetX !== 0 || offsetY !== 0) {
      this.camera.setViewOffset(
        this.lastViewportWidth,
        this.lastViewportHeight,
        offsetX,
        offsetY,
        this.lastViewportWidth,
        this.lastViewportHeight
      );
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight('#FFF8EC', '#3A322A', 1.35);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFF5E4', 1.15);
    keyLight.position.set(-4, 9, 18);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.radius = 5;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -11;
    keyLight.shadow.camera.right = 11;
    keyLight.shadow.camera.top = 10;
    keyLight.shadow.camera.bottom = -8;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#E5A952', 0.42);
    rimLight.position.set(7, -4, 12);
    this.scene.add(rimLight);
  }

  private createPegboardTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#332C25';
      ctx.fillRect(0, 0, 512, 512);
      const step = 32;
      for (let y = step / 2; y < 512; y += step) {
        for (let x = step / 2; x < 512; x += step) {
          ctx.beginPath();
          ctx.arc(x, y, 4.9, 0, Math.PI * 2);
          ctx.strokeStyle = '#4E4439';
          ctx.lineWidth = 1.3;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(x, y, 4.0, 0, Math.PI * 2);
          ctx.fillStyle = '#171310';
          ctx.fill();
        }
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(6, 5);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.cabinetDisposables.textures.push(texture);
    return texture;
  }

  private setupAcousticCabinet(): void {
    const pegboardTex = this.createPegboardTexture();
    const backGeo = new THREE.BoxGeometry(18.2, 14.0, 0.36);
    const backMat = new THREE.MeshStandardMaterial({
      map: pegboardTex,
      roughness: 0.88,
      metalness: 0.08,
    });
    const backboard = new THREE.Mesh(backGeo, backMat);
    backboard.position.set(0, 1.25, -1.28);
    backboard.receiveShadow = true;
    this.scene.add(backboard);
    this.cabinetDisposables.geometries.push(backGeo);
    this.cabinetDisposables.materials.push(backMat);

    const frameMat = new THREE.MeshStandardMaterial({
      color: '#2B2520',
      roughness: 0.48,
      metalness: 0.28,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#4A4035',
      roughness: 0.4,
      metalness: 0.36,
    });
    this.cabinetDisposables.materials.push(frameMat, accentMat);

    const frameBars: { pos: [number, number, number]; size: [number, number, number]; accent?: boolean }[] = [
      // Left & Right anodized outer walls
      { pos: [-9.15, 1.25, -0.18], size: [0.45, 14.3, 2.3] },
      { pos: [9.15, 1.25, -0.18], size: [0.45, 14.3, 2.3] },
      // Top & Bottom cabinet frame rails
      { pos: [0, 8.2, -0.18], size: [18.75, 0.42, 2.3] },
      { pos: [0, -5.65, -0.18], size: [18.75, 0.46, 2.3] },
      // Subtle inner trim lip
      { pos: [0, 7.98, 0.94], size: [18.0, 0.08, 0.08], accent: true },
      { pos: [0, -5.42, 0.94], size: [18.0, 0.08, 0.08], accent: true },
    ];

    for (const bar of frameBars) {
      const geo = new THREE.BoxGeometry(bar.size[0], bar.size[1], bar.size[2]);
      const mesh = new THREE.Mesh(geo, bar.accent ? accentMat : frameMat);
      mesh.position.set(bar.pos[0], bar.pos[1], bar.pos[2]);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.cabinetDisposables.geometries.push(geo);
    }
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
      color: new THREE.Color(isStudioFloor ? '#443C34' : spec.color),
      emissive: new THREE.Color(spec.color),
      emissiveIntensity: isStudioFloor ? 0.14 : isRail ? 0.02 : 0.16,
      roughness: isRail ? 0.42 : 0.34,
      metalness: isRail ? 0.25 : 0.22,
      transparent: isRail && !isStudioFloor,
      opacity: isStudioFloor ? 0.92 : isGlassPlane ? 0.04 : 0.34,
      depthWrite: !isGlassPlane,
    });

    if (spec.kind === 'ramp' || spec.kind === 'rail' || spec.kind === 'spinner') {
      const he = spec.halfExtents ?? [1.8, 0.12, 0.75];
      handle =
        spec.kind === 'spinner'
          ? this.jolt.createKinematicBoxBody(
              he,
              { x: spec.x, y: spec.y, z: spec.z },
              spec.rotZ,
              spec.restitution,
              spec.rotX
            )
          : this.jolt.createBoxBody(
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
    } else {
      // Physical framed cabinet represents containment rails cleanly
      mesh.visible = false;
    }
    mesh.userData.entityId = id;
    this.scene.add(mesh);

    const entity: ObstacleEntity = {
      id,
      kind: 'obstacle',
      specKind: spec.kind,
      name: spec.name,
      handle,
      mesh,
      material,
      voice: spec.voice,
      noteIndex: spec.noteIndex,
      color: spec.color,
      baseEmissive: isStudioFloor ? 0.14 : isRail ? 0.02 : 0.16,
      flash: 0,
      bounceBoost: spec.bounceBoost,
      restitution: spec.restitution,
      halfExtents: spec.halfExtents,
      radius: spec.radius,
      height: spec.height,
      spinSpeed: spec.spinSpeed ?? 0,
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
    if (this.selectedObstacle) {
      this.selectObstacle(this.selectedObstacle);
    }
  }

  setNotesEnabled(enabled: boolean): void {
    this.notesEnabled = enabled;
    this.synth.setMuted(!enabled);
  }

  isNotesEnabled(): boolean {
    return this.notesEnabled;
  }

  setGravity(y: number): void {
    this.currentGravity = y;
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
    this.reducedMotion = reduced;
    this.ripples.setReducedMotion(reduced);
    if (reduced) {
      this.parallaxTargetX = 0;
      this.parallaxTargetY = 0;
    }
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

  getCurrentCourseName(): string {
    return this.customCourseActive
      ? this.customCourseActive.name
      : getCoursePreset(this.currentCourseId).name;
  }

  getCurrentCourseDefaultGravity(): number {
    return this.customCourseActive
      ? this.customCourseActive.gravity
      : getCoursePreset(this.currentCourseId).defaultGravity;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  restoreCourseSnapshot(
    snapshot: SavedCourseV1,
    courseId: CoursePresetId,
    isCustom: boolean
  ): void {
    this.clearPendingStarterDrops();
    this.currentCourseId = courseId;
    this.customCourseActive = isCustom ? snapshot : null;
    this.clearToys();
    for (const entity of Array.from(this.entitiesById.values())) {
      if (entity.kind === 'obstacle') {
        this.removeEntity(entity);
      }
    }
    this.selectObstacle(null);
    this.cooldowns.clear();

    this.scaleId = snapshot.scale;
    this.currentGravity = snapshot.gravity;
    this.jolt.setGravity(snapshot.gravity);

    for (const rail of createContainmentRails(false)) {
      this.createStageObstacle(rail);
    }
    if (snapshot.hasSolidFloor) {
      this.createStageObstacle(createStudioFloorSpec());
    }
    for (const spec of snapshot.obstacles) {
      this.createStageObstacle(spec);
    }
  }

  loadCourse(courseId: CoursePresetId): CoursePreset {
    this.clearPendingStarterDrops();
    this.customCourseActive = null;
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
    this.currentGravity = preset.defaultGravity;
    this.jolt.setGravity(preset.defaultGravity);
    this.buildCourseStage(courseId);
    this.dropStarterToys(preset);
    return preset;
  }

  exportCurrentCourse(name: string): SavedCourseV1 {
    const obstacles: StageObstacleSpec[] = [];
    let hasSolidFloor = false;

    for (const entity of this.entitiesById.values()) {
      if (entity.kind !== 'obstacle') continue;
      if (entity.name === 'Studio Floor') {
        hasSolidFloor = true;
        continue;
      }
      if (!entity.editable) continue;

      const pos = entity.mesh.position;
      const spec: StageObstacleSpec = {
        kind: entity.specKind,
        name: entity.name,
        x: Math.round(pos.x * 1000) / 1000,
        y: Math.round(pos.y * 1000) / 1000,
        z: Math.round(pos.z * 1000) / 1000,
        rotX: Math.round(entity.rotX * 10000) / 10000,
        rotZ: Math.round(entity.rotZ * 10000) / 10000,
        restitution: entity.restitution,
        bounceBoost: entity.bounceBoost,
        voice: entity.voice,
        noteIndex: entity.noteIndex,
        color: entity.color,
        editable: true,
      };
      if (entity.halfExtents) spec.halfExtents = [...entity.halfExtents];
      if (entity.radius !== undefined) spec.radius = entity.radius;
      if (entity.height !== undefined) spec.height = entity.height;
      if (entity.spinSpeed !== 0) spec.spinSpeed = entity.spinSpeed;
      obstacles.push(spec);
    }

    return {
      version: 1,
      name: name.trim().slice(0, 40) || 'Custom Course',
      scale: this.scaleId,
      gravity: this.currentGravity,
      hasSolidFloor,
      obstacles,
    };
  }

  loadCustomCourse(saved: SavedCourseV1): void {
    this.clearPendingStarterDrops();
    this.customCourseActive = saved;
    this.clearToys();
    for (const entity of Array.from(this.entitiesById.values())) {
      if (entity.kind === 'obstacle') {
        this.removeEntity(entity);
      }
    }
    this.selectObstacle(null);
    this.cooldowns.clear();

    this.scaleId = saved.scale;
    this.currentGravity = saved.gravity;
    this.jolt.setGravity(saved.gravity);

    for (const rail of createContainmentRails(false)) {
      this.createStageObstacle(rail);
    }
    if (saved.hasSolidFloor) {
      this.createStageObstacle(createStudioFloorSpec());
    }
    for (const spec of saved.obstacles) {
      this.createStageObstacle(spec);
    }

    this.dropStarterToys({
      id: 'empty-floor',
      name: saved.name,
      tagline: 'Custom course',
      defaultScale: saved.scale,
      defaultGravity: saved.gravity,
      starterDrops: [
        { x: -1.6, y: 7.2 },
        { x: 1.6, y: 7.2 },
      ],
      obstacles: [],
    });
  }

  resetStage(): void {
    if (this.customCourseActive) {
      this.loadCustomCourse(this.customCourseActive);
      return;
    }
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
      if (this.selectedObstacle.spinSpeed !== 0) {
        this.callbacks.onBeforeStageMutate?.(`Flipped ${this.selectedObstacle.name}`);
        this.selectedObstacle.spinSpeed *= -1;
        this.selectObstacle(this.selectedObstacle);
        this.callbacks.onStageMutated?.();
        return;
      }
      if (this.selectedObstacle.specKind === 'bumper' || this.selectedObstacle.specKind === 'peg') {
        return;
      }
      this.callbacks.onBeforeStageMutate?.(`Rotated ${this.selectedObstacle.name}`);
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
      this.callbacks.onStageMutated?.();
    }
  }

  shiftSelectedObstaclePitch(delta: number): void {
    if (!this.selectedObstacle) return;
    this.callbacks.onBeforeStageMutate?.(`Tuned ${this.selectedObstacle.name}`);
    this.selectedObstacle.noteIndex += delta;
    const note = noteForIndex(this.scaleId, this.selectedObstacle.noteIndex);
    this.selectedObstacle.flash = 1;
    const p = this.selectedObstacle.mesh.position;
    this.ripples.spawn(p.x, p.y, p.z + 0.15, this.selectedObstacle.color, 0.85);
    if (this.notesEnabled && this.synth.isReady() && !this.synth.isMuted()) {
      this.synth.triggerNote({
        freq: note.freq,
        voice: this.selectedObstacle.voice,
        gain: 0.45,
        pan: panFromWorldX(p.x),
      });
      this.callbacks.onNotePlayed(note.label, this.selectedObstacle.color);
    }
    this.selectObstacle(this.selectedObstacle);
    this.callbacks.onStageMutated?.();
  }

  deleteSelectedObstacle(): string | null {
    if (!this.selectedObstacle) return null;
    const target = this.selectedObstacle;
    const deletedName = target.name;
    this.selectObstacle(null);
    this.removeEntity(target);
    this.callbacks.onStageMutated?.();
    return deletedName;
  }

  deselectObstacle(): void {
    this.selectObstacle(null);
  }

  cycleSelectedObstacle(direction: 1 | -1 = 1): boolean {
    const editables = Array.from(this.entitiesById.values())
      .filter((e): e is ObstacleEntity => e.kind === 'obstacle' && e.editable)
      .sort((a, b) => a.mesh.position.x - b.mesh.position.x || b.mesh.position.y - a.mesh.position.y);
    if (editables.length === 0) return false;

    if (!this.selectedObstacle) {
      this.selectObstacle(direction > 0 ? editables[0] : editables[editables.length - 1]);
      return true;
    }

    const idx = editables.findIndex((e) => e.id === this.selectedObstacle?.id);
    const nextIdx =
      idx === -1 ? 0 : (idx + direction + editables.length) % editables.length;
    this.selectObstacle(editables[nextIdx]);
    return true;
  }

  nudgeSelectedObstacle(dx: number, dy: number): boolean {
    if (!this.selectedObstacle) return false;
    this.callbacks.onBeforeStageMutate?.(`Moved ${this.selectedObstacle.name}`);
    const nx = Math.max(-7.8, Math.min(7.8, this.selectedObstacle.mesh.position.x + dx));
    const ny = Math.max(-4.2, Math.min(8.5, this.selectedObstacle.mesh.position.y + dy));
    this.jolt.setStaticTransform(
      this.selectedObstacle.handle,
      { x: nx, y: ny, z: 0 },
      this.selectedObstacle.rotX,
      this.selectedObstacle.rotZ
    );
    this.selectedObstacle.mesh.position.set(nx, ny, 0);
    this.selectionRing.position.set(nx, ny, 0.95);
    this.callbacks.onStageMutated?.();
    return true;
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
    if (item.shape === 'box' || item.shape === 'spinner') {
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
        emissiveIntensity: 0.2,
        roughness: item.id === 'heavy-brass' ? 0.22 : 0.34,
        metalness: item.id === 'heavy-brass' ? 0.78 : 0.22,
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
          : item.id === 'spinner-paddle'
            ? 'spinner'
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
      spinSpeed: item.spinSpeed,
      voice: item.voice,
      noteIndex,
      color: item.color,
      editable: true,
    };

    this.callbacks.onBeforeStageMutate?.(`Placed ${item.name}`);
    const placed = this.createStageObstacle(spec);
    placed.flash = 1;
    this.callbacks.onStageMutated?.();
    this.ripples.spawn(spec.x, spec.y, 0.2, item.color, 0.9);
    if (this.notesEnabled && this.synth.isReady() && !this.synth.isMuted()) {
      const note = noteForIndex(this.scaleId, noteIndex);
      this.synth.triggerNote({
        freq: note.freq,
        voice: item.voice,
        gain: 0.45,
        pan: panFromWorldX(spec.x),
      });
      this.callbacks.onNotePlayed(note.label, item.color);
    }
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
      const indicatorScale = obstacle.halfExtents
        ? Math.max(1.05, Math.min(2.1, obstacle.halfExtents[0] * 0.65))
        : Math.max(0.85, (obstacle.radius ?? 0.65) * 1.35);
      this.selectionRing.scale.setScalar(indicatorScale);
      this.selectionRing.visible = true;
      this.selectionRing.position.set(
        obstacle.mesh.position.x,
        obstacle.mesh.position.y,
        obstacle.mesh.position.z + 0.95
      );
      const note = noteForIndex(this.scaleId, obstacle.noteIndex);
      this.callbacks.onSelectedObstacleChange({
        id: obstacle.id,
        name: obstacle.name,
        noteLabel: note.label,
        noteColor: obstacle.color,
        isSpinner: obstacle.spinSpeed !== 0,
        canRotate: obstacle.specKind !== 'bumper' && obstacle.specKind !== 'peg',
      });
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
        this.dragPreSnapshot = this.exportCurrentCourse(this.getCurrentCourseName());
        this.dragMoved = false;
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
          this.dragMoved = true;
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
      if (this.draggingObstacle && this.dragMoved && this.dragPreSnapshot) {
        this.callbacks.onObstacleDragCommitted?.(
          this.dragPreSnapshot,
          `Moved ${this.draggingObstacle.name}`
        );
        this.callbacks.onStageMutated?.();
      }
      this.dragPreSnapshot = null;
      this.dragMoved = false;
      this.pointerDown = false;
      this.activePointerId = null;
      this.grabbedToy = null;
      this.draggingObstacle = null;
      this.tetherLine.visible = false;
      if (dom.hasPointerCapture(e.pointerId)) {
        dom.releasePointerCapture(e.pointerId);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.08 : 0.08;
      this.camera.zoom = Math.max(0.82, Math.min(1.45, this.camera.zoom + delta));
      this.camera.updateProjectionMatrix();
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private updatePointerRay(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    if (!this.reducedMotion) {
      this.parallaxTargetX = this.pointerNdc.x * 0.45;
      this.parallaxTargetY = this.pointerNdc.y * 0.28;
    }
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
      for (const entity of this.entitiesById.values()) {
        if (
          entity.kind === 'obstacle' &&
          entity.spinSpeed !== 0 &&
          this.draggingObstacle?.id !== entity.id
        ) {
          entity.rotZ += entity.spinSpeed * fixedStep;
          const p = entity.mesh.position;
          this.jolt.moveKinematic(
            entity.handle,
            { x: p.x, y: p.y, z: p.z },
            entity.rotX,
            entity.rotZ,
            fixedStep
          );
          entity.mesh.rotation.set(entity.rotX, 0, entity.rotZ);
        }
      }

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

    const targetCamX = CAMERA_BASE_X + (this.reducedMotion ? 0 : this.parallaxTargetX);
    const targetCamY = CAMERA_BASE_Y + (this.reducedMotion ? 0 : this.parallaxTargetY);
    const lerpAlpha = Math.min(1, frameDt * 7);
    this.camera.position.x += (targetCamX - this.camera.position.x) * lerpAlpha;
    this.camera.position.y += (targetCamY - this.camera.position.y) * lerpAlpha;
    this.camera.lookAt(CAMERA_BASE_X, CAMERA_BASE_Y, 0);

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

      const rippleColor = primary.kind === 'obstacle' && primary.editable
        ? primary.color
        : (toy?.color ?? primary.color);
      this.ripples.spawn(ev.x, ev.y, ev.z, rippleColor, gain);

      if (this.notesEnabled && this.synth.isReady() && !this.synth.isMuted()) {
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
        this.callbacks.onNotePlayed(note.label, rippleColor);
      }

      primary.flash = Math.min(1, 0.4 + gain * 0.7);
      if (toy) {
        toy.flash = Math.min(1, 0.35 + gain * 0.65);
      }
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
    this.ripples.dispose();

    for (const geo of this.cabinetDisposables.geometries) {
      geo.dispose();
    }
    for (const mat of this.cabinetDisposables.materials) {
      mat.dispose();
    }
    for (const tex of this.cabinetDisposables.textures) {
      tex.dispose();
    }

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
