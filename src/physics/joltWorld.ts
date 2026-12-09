import initJolt from 'jolt-physics/wasm-compat';
import type JoltNS from 'jolt-physics';
import * as THREE from 'three';

type JoltModule = typeof JoltNS;

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface BodyTransform {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface CollisionEvent {
  id1: number;
  id2: number;
  speed: number;
  x: number;
  y: number;
  z: number;
}

export type BodyMotionKind = 'static' | 'dynamic' | 'kinematic';

export interface BodyHandle {
  key: number;
  bodyId: JoltNS.BodyID;
  dynamic: boolean;
  baseRestitution: number;
}

const LAYER_NON_MOVING = 0;
const LAYER_MOVING = 1;
const NUM_OBJECT_LAYERS = 2;
const NUM_BP_LAYERS = 2;

const tempQuat = new THREE.Quaternion();
const tempEuler = new THREE.Euler();

function makeJoltQuat(Jolt: JoltModule, rotX: number, rotY: number, rotZ: number): JoltNS.Quat {
  tempEuler.set(rotX, rotY, rotZ, 'XYZ');
  tempQuat.setFromEuler(tempEuler);
  return new Jolt.Quat(tempQuat.x, tempQuat.y, tempQuat.z, tempQuat.w);
}

export class JoltWorld {
  private readonly Jolt: JoltModule;
  private readonly joltInterface: JoltNS.JoltInterface;
  private readonly physicsSystem: JoltNS.PhysicsSystem;
  private readonly bodyInterface: JoltNS.BodyInterface;
  private readonly contactListener: JoltNS.ContactListenerJS;
  private readonly handles = new Map<number, BodyHandle>();
  private readonly pendingContacts: CollisionEvent[] = [];
  private restitutionScale = 1.0;

  private constructor(Jolt: JoltModule) {
    this.Jolt = Jolt;

    const objectFilter = new Jolt.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

    const bpNonMoving = new Jolt.BroadPhaseLayer(0);
    const bpMoving = new Jolt.BroadPhaseLayer(1);
    const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(
      NUM_OBJECT_LAYERS,
      NUM_BP_LAYERS
    );
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
    Jolt.destroy(bpNonMoving);
    Jolt.destroy(bpMoving);

    const bpFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
      bpInterface,
      NUM_BP_LAYERS,
      objectFilter,
      NUM_OBJECT_LAYERS
    );

    const settings = new Jolt.JoltSettings();
    settings.mMaxBodies = 1024;
    settings.mMaxBodyPairs = 2048;
    settings.mMaxContactConstraints = 2048;
    settings.mObjectLayerPairFilter = objectFilter;
    settings.mBroadPhaseLayerInterface = bpInterface;
    settings.mObjectVsBroadPhaseLayerFilter = bpFilter;

    this.joltInterface = new Jolt.JoltInterface(settings);
    Jolt.destroy(settings);

    this.physicsSystem = this.joltInterface.GetPhysicsSystem();
    this.bodyInterface = this.physicsSystem.GetBodyInterface();

    const gravity = new Jolt.Vec3(0, -14, 0);
    this.physicsSystem.SetGravity(gravity);
    Jolt.destroy(gravity);

    const contactListener = new Jolt.ContactListenerJS();
    contactListener.OnContactValidate = () => {
      return Jolt.ValidateResult_AcceptAllContactsForThisBodyPair;
    };

    contactListener.OnContactAdded = (body1Ptr, body2Ptr, manifoldPtr) => {
      const b1 = Jolt.wrapPointer(body1Ptr, Jolt.Body);
      const b2 = Jolt.wrapPointer(body2Ptr, Jolt.Body);
      const manifold = Jolt.wrapPointer(manifoldPtr, Jolt.ContactManifold);

      const id1 = b1.GetID().GetIndexAndSequenceNumber();
      const id2 = b2.GetID().GetIndexAndSequenceNumber();

      const v1 = b1.GetLinearVelocity();
      const v1x = v1.GetX();
      const v1y = v1.GetY();
      const v1z = v1.GetZ();
      const v2 = b2.GetLinearVelocity();
      const dvx = v1x - v2.GetX();
      const dvy = v1y - v2.GetY();
      const dvz = v1z - v2.GetZ();
      const speed = Math.hypot(dvx, dvy, dvz);

      let x: number;
      let y: number;
      let z: number;

      if (manifold.mRelativeContactPointsOn1.size() > 0) {
        const pt = manifold.GetWorldSpaceContactPointOn1(0);
        x = pt.GetX();
        y = pt.GetY();
        z = pt.GetZ();
      } else {
        const p1 = b1.GetPosition();
        const p1x = p1.GetX();
        const p1y = p1.GetY();
        const p1z = p1.GetZ();
        const p2 = b2.GetPosition();
        x = (p1x + p2.GetX()) * 0.5;
        y = (p1y + p2.GetY()) * 0.5;
        z = (p1z + p2.GetZ()) * 0.5;
      }

      this.pendingContacts.push({ id1, id2, speed, x, y, z });
    };

    contactListener.OnContactPersisted = () => {};
    contactListener.OnContactRemoved = () => {};

    this.contactListener = contactListener;
    this.physicsSystem.SetContactListener(contactListener);
  }

  static async create(): Promise<JoltWorld> {
    const Jolt = await initJolt();
    return new JoltWorld(Jolt);
  }

  step(dt: number): CollisionEvent[] {
    this.pendingContacts.length = 0;
    const clampedDt = Math.min(dt, 1 / 30);
    this.joltInterface.Step(clampedDt, clampedDt > 1 / 55 ? 2 : 1);
    return this.pendingContacts.splice(0, this.pendingContacts.length);
  }

  setGravity(y: number): void {
    const g = new this.Jolt.Vec3(0, y, 0);
    this.physicsSystem.SetGravity(g);
    this.Jolt.destroy(g);
    this.wakeAllDynamic();
  }

  setGlobalRestitutionScale(scale: number): void {
    this.restitutionScale = Math.max(0.25, Math.min(1.2, scale));
    for (const handle of this.handles.values()) {
      if (handle.dynamic) {
        const effective = Math.max(
          0.15,
          Math.min(0.99, handle.baseRestitution * this.restitutionScale)
        );
        this.bodyInterface.SetRestitution(handle.bodyId, effective);
      }
    }
  }

  setGlobalRestitutionOverride(restitution: number): void {
    const clamped = Math.max(0.2, Math.min(0.99, restitution));
    this.restitutionScale = clamped / 0.85;
    for (const handle of this.handles.values()) {
      if (handle.dynamic) {
        const scaled = Math.max(
          0.2,
          Math.min(0.99, clamped * (handle.baseRestitution / 0.88))
        );
        this.bodyInterface.SetRestitution(handle.bodyId, scaled);
      }
    }
  }

  wakeAllDynamic(): void {
    for (const handle of this.handles.values()) {
      if (handle.dynamic) {
        this.bodyInterface.ActivateBody(handle.bodyId);
      }
    }
  }

  createSphereBody(
    radius: number,
    pos: Vec3Tuple,
    restitution: number,
    mass: number,
    dynamic: boolean
  ): BodyHandle {
    const shape = new this.Jolt.SphereShape(radius);
    return this.createBodyFromShape(shape, pos, 0, 0, 0, restitution, mass, dynamic);
  }

  createBoxBody(
    halfExtents: readonly [number, number, number],
    pos: Vec3Tuple,
    rotZ: number,
    restitution: number,
    mass: number,
    dynamic: boolean,
    rotX = 0,
    rotY = 0
  ): BodyHandle {
    const he = new this.Jolt.Vec3(halfExtents[0], halfExtents[1], halfExtents[2]);
    const shape = new this.Jolt.BoxShape(he, 0.03);
    this.Jolt.destroy(he);
    return this.createBodyFromShape(
      shape,
      pos,
      rotX,
      rotY,
      rotZ,
      restitution,
      mass,
      dynamic ? 'dynamic' : 'static'
    );
  }

  createKinematicBoxBody(
    halfExtents: readonly [number, number, number],
    pos: Vec3Tuple,
    rotZ: number,
    restitution: number,
    rotX = 0,
    rotY = 0
  ): BodyHandle {
    const he = new this.Jolt.Vec3(halfExtents[0], halfExtents[1], halfExtents[2]);
    const shape = new this.Jolt.BoxShape(he, 0.03);
    this.Jolt.destroy(he);
    return this.createBodyFromShape(
      shape,
      pos,
      rotX,
      rotY,
      rotZ,
      restitution,
      0,
      'kinematic'
    );
  }

  createCylinderBody(
    halfHeight: number,
    radius: number,
    pos: Vec3Tuple,
    rotX: number,
    rotZ: number,
    restitution: number,
    mass: number,
    dynamic: boolean
  ): BodyHandle {
    const convexRadius = Math.min(0.04, halfHeight * 0.25, radius * 0.25);
    const shape = new this.Jolt.CylinderShape(halfHeight, radius, convexRadius);
    return this.createBodyFromShape(
      shape,
      pos,
      rotX,
      0,
      rotZ,
      restitution,
      mass,
      dynamic ? 'dynamic' : 'static'
    );
  }

  private createBodyFromShape(
    shape: JoltNS.Shape,
    pos: Vec3Tuple,
    rotX: number,
    rotY: number,
    rotZ: number,
    restitution: number,
    mass: number,
    motionInput: boolean | BodyMotionKind
  ): BodyHandle {
    const { Jolt } = this;
    const motionKind: BodyMotionKind =
      typeof motionInput === 'boolean' ? (motionInput ? 'dynamic' : 'static') : motionInput;
    const dynamic = motionKind === 'dynamic';
    const kinematic = motionKind === 'kinematic';

    const jPos = new Jolt.RVec3(pos.x, pos.y, pos.z);
    const jRot = makeJoltQuat(Jolt, rotX, rotY, rotZ);

    const motionType = dynamic
      ? Jolt.EMotionType_Dynamic
      : kinematic
        ? Jolt.EMotionType_Kinematic
        : Jolt.EMotionType_Static;
    const layer = dynamic || kinematic ? LAYER_MOVING : LAYER_NON_MOVING;

    const creation = new Jolt.BodyCreationSettings(
      shape,
      jPos,
      jRot,
      motionType,
      layer
    );
    Jolt.destroy(jPos);
    Jolt.destroy(jRot);

    const effectiveRestitution = dynamic
      ? Math.max(0.2, Math.min(0.99, restitution * this.restitutionScale))
      : restitution;

    creation.mRestitution = effectiveRestitution;
    creation.mFriction = dynamic ? 0.22 : 0.25;
    creation.mLinearDamping = dynamic ? 0.03 : 0;
    creation.mAngularDamping = dynamic ? 0.05 : 0;
    if (kinematic) {
      creation.mAllowSleeping = false;
    }

    if (dynamic && mass > 0) {
      creation.mOverrideMassProperties =
        Jolt.EOverrideMassProperties_CalculateInertia;
      creation.mMassPropertiesOverride.mMass = mass;
    }

    const body = this.bodyInterface.CreateBody(creation);
    Jolt.destroy(creation);

    const rawId = body.GetID();
    const key = rawId.GetIndexAndSequenceNumber();
    const storedId = new Jolt.BodyID(key);

    this.bodyInterface.AddBody(
      storedId,
      dynamic || kinematic ? Jolt.EActivation_Activate : Jolt.EActivation_DontActivate
    );

    const handle: BodyHandle = {
      key,
      bodyId: storedId,
      dynamic,
      baseRestitution: restitution,
    };
    this.handles.set(key, handle);
    return handle;
  }

  getBodyTransform(handle: BodyHandle): BodyTransform {
    const pos = this.bodyInterface.GetPosition(handle.bodyId);
    const x = pos.GetX();
    const y = pos.GetY();
    const z = pos.GetZ();
    const rot = this.bodyInterface.GetRotation(handle.bodyId);
    return {
      x,
      y,
      z,
      qx: rot.GetX(),
      qy: rot.GetY(),
      qz: rot.GetZ(),
      qw: rot.GetW(),
    };
  }

  getLinearVelocity(handle: BodyHandle): Vec3Tuple {
    const v = this.bodyInterface.GetLinearVelocity(handle.bodyId);
    return { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
  }

  setStaticTransform(
    handle: BodyHandle,
    pos: Vec3Tuple,
    rotX: number,
    rotZ: number
  ): void {
    const { Jolt } = this;
    const jPos = new Jolt.RVec3(pos.x, pos.y, pos.z);
    const jRot = makeJoltQuat(Jolt, rotX, 0, rotZ);
    this.bodyInterface.SetPositionAndRotation(
      handle.bodyId,
      jPos,
      jRot,
      Jolt.EActivation_DontActivate
    );
    Jolt.destroy(jPos);
    Jolt.destroy(jRot);
    this.wakeAllDynamic();
  }

  moveKinematic(
    handle: BodyHandle,
    pos: Vec3Tuple,
    rotX: number,
    rotZ: number,
    dt: number
  ): void {
    const { Jolt } = this;
    const jPos = new Jolt.RVec3(pos.x, pos.y, pos.z);
    const jRot = makeJoltQuat(Jolt, rotX, 0, rotZ);
    this.bodyInterface.MoveKinematic(handle.bodyId, jPos, jRot, dt);
    Jolt.destroy(jPos);
    Jolt.destroy(jRot);
  }

  applyGrabSpring(handle: BodyHandle, targetPos: Vec3Tuple): void {
    if (!handle.dynamic) return;
    const cur = this.bodyInterface.GetPosition(handle.bodyId);
    const dx = targetPos.x - cur.GetX();
    const dy = targetPos.y - cur.GetY();
    const dz = targetPos.z - cur.GetZ();

    const stiffness = 14.5;
    let vx = dx * stiffness;
    let vy = dy * stiffness;
    let vz = dz * stiffness;

    const speed = Math.hypot(vx, vy, vz);
    const maxSpeed = 26;
    if (speed > maxSpeed) {
      const s = maxSpeed / speed;
      vx *= s;
      vy *= s;
      vz *= s;
    }

    const v = new this.Jolt.Vec3(vx, vy, vz);
    this.bodyInterface.ActivateBody(handle.bodyId);
    this.bodyInterface.SetLinearVelocity(handle.bodyId, v);
    this.Jolt.destroy(v);
  }

  applyImpulse(handle: BodyHandle, vx: number, vy: number, vz: number): void {
    if (!handle.dynamic) return;
    const imp = new this.Jolt.Vec3(vx, vy, vz);
    this.bodyInterface.ActivateBody(handle.bodyId);
    this.bodyInterface.AddImpulse(handle.bodyId, imp);
    this.Jolt.destroy(imp);
  }

  removeBody(handle: BodyHandle): void {
    if (!this.handles.has(handle.key)) return;
    this.handles.delete(handle.key);
    this.bodyInterface.RemoveBody(handle.bodyId);
    this.bodyInterface.DestroyBody(handle.bodyId);
    this.Jolt.destroy(handle.bodyId);
  }

  dispose(): void {
    for (const handle of Array.from(this.handles.values())) {
      this.removeBody(handle);
    }
    this.Jolt.destroy(this.contactListener);
    this.Jolt.destroy(this.joltInterface);
  }
}
