import { describe, expect, it } from 'vitest';
import {
  CollisionCooldownTracker,
  SCALES,
  ScaleId,
  midiToFreq,
  noteForIndex,
  panFromWorldX,
  velocityToGain,
} from '../music';

describe('music helpers', () => {
  it('converts MIDI 69 to 440 Hz', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
    expect(midiToFreq(57)).toBeCloseTo(220, 6);
  });

  it('wraps negative and large indices safely across all scales', () => {
    const scaleIds = Object.keys(SCALES) as ScaleId[];
    for (const scaleId of scaleIds) {
      const len = SCALES[scaleId].length;
      expect(len).toBeGreaterThanOrEqual(12);

      const zero = noteForIndex(scaleId, 0);
      const wrappedPos = noteForIndex(scaleId, len);
      const wrappedNeg = noteForIndex(scaleId, -len);

      expect(wrappedPos.midi).toBe(zero.midi);
      expect(wrappedNeg.midi).toBe(zero.midi);
      expect(noteForIndex(scaleId, -1).midi).toBe(SCALES[scaleId][len - 1]);
    }
  });

  it('clamps stereo pan to [-0.85, 0.85]', () => {
    expect(panFromWorldX(0)).toBe(0);
    expect(panFromWorldX(-5, 10)).toBeCloseTo(-0.5, 5);
    expect(panFromWorldX(-50, 10)).toBe(-0.85);
    expect(panFromWorldX(50, 10)).toBe(0.85);
  });

  it('maps impact speed to gain monotonically and suppresses sub-threshold impacts', () => {
    expect(velocityToGain(0)).toBe(0);
    expect(velocityToGain(0.84)).toBe(0);

    const low = velocityToGain(1.2);
    const mid = velocityToGain(7.0);
    const high = velocityToGain(25.0);

    expect(low).toBeGreaterThan(0);
    expect(mid).toBeGreaterThan(low);
    expect(high).toBeGreaterThanOrEqual(mid);
    expect(high).toBeLessThanOrEqual(1);
  });
});

describe('CollisionCooldownTracker', () => {
  it('throttles rapid repeat hits regardless of body pair order', () => {
    const tracker = new CollisionCooldownTracker();

    expect(tracker.shouldTrigger(10, 20, 4.0, 1000, 45)).toBe(true);
    expect(tracker.shouldTrigger(20, 10, 4.0, 1020, 45)).toBe(false);
    expect(tracker.shouldTrigger(10, 20, 4.0, 1044, 45)).toBe(false);
    expect(tracker.shouldTrigger(20, 10, 4.0, 1045, 45)).toBe(true);
  });

  it('rejects impacts below minimum speed threshold', () => {
    const tracker = new CollisionCooldownTracker();
    expect(tracker.shouldTrigger(1, 2, 0.5, 1000, 45)).toBe(false);
    expect(tracker.shouldTrigger(1, 2, 2.0, 1005, 45)).toBe(true);
  });
});
