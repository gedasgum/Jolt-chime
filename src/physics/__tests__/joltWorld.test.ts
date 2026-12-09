import { describe, expect, it } from 'vitest';
import { getCoursePreset } from '../../scene/stageBuilder';
import { JoltWorld } from '../joltWorld';

describe('JoltWorld', () => {
  it('detects collisions between dynamic sphere and static ramp with nonzero speed', async () => {
    const world = await JoltWorld.create();
    const ramp = world.createBoxBody([2.5, 0.13, 0.85], { x: 0, y: 0, z: 0 }, -0.25, 0.84, 0, false);
    const ball = world.createSphereBody(0.42, { x: 0, y: 2.2, z: 0 }, 0.88, 1.0, true);

    const events = [];
    for (let i = 0; i < 90; i += 1) {
      events.push(...world.step(1 / 60));
    }

    expect(events.length).toBeGreaterThan(0);
    const hit = events.find(
      (e) =>
        (e.id1 === ramp.key && e.id2 === ball.key) ||
        (e.id2 === ramp.key && e.id1 === ball.key)
    );
    expect(hit).toBeDefined();
    expect(hit!.speed).toBeGreaterThan(1.0);

    world.dispose();
  });

  it('keeps balls bouncing on empty-floor without falling through or disappearing', async () => {
    const world = await JoltWorld.create();
    const empty = getCoursePreset('empty-floor');

    for (const obs of empty.obstacles) {
      world.createBoxBody(
        obs.halfExtents ?? [1, 1, 1],
        { x: obs.x, y: obs.y, z: obs.z },
        obs.rotZ,
        obs.restitution,
        0,
        false,
        obs.rotX
      );
    }

    const ball = world.createSphereBody(0.42, { x: 0, y: 4.5, z: 0 }, 0.88, 1.0, true);
    const events = [];
    for (let i = 0; i < 300; i += 1) {
      events.push(...world.step(1 / 60));
    }

    const transform = world.getBodyTransform(ball);
    expect(events.length).toBeGreaterThan(0);
    expect(transform.y).toBeGreaterThan(-5.6);

    world.dispose();
  });

  it('spins kinematic paddle and bats falling dynamic ball laterally', async () => {
    const world = await JoltWorld.create();
    const spinner = world.createKinematicBoxBody([1.65, 0.12, 0.72], { x: 0, y: 0, z: 0 }, 0, 0.92);
    const ball = world.createSphereBody(0.42, { x: 0.9, y: 1.5, z: 0 }, 0.88, 1.0, true);

    const events = [];
    let rotZ = 0;
    const dt = 1 / 60;
    for (let i = 0; i < 60; i += 1) {
      rotZ += 3.2 * dt;
      world.moveKinematic(spinner, { x: 0, y: 0, z: 0 }, 0, rotZ, dt);
      events.push(...world.step(dt));
    }

    const vel = world.getLinearVelocity(ball);
    expect(events.length).toBeGreaterThan(0);
    expect(Math.abs(vel.x)).toBeGreaterThan(0.2);

    world.dispose();
  });
});
