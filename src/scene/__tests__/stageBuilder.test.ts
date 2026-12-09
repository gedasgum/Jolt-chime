import { describe, expect, it } from 'vitest';
import { SCALES } from '../../core/music';
import {
  COURSE_PRESETS,
  CoursePresetId,
  getChimeCascadeLayout,
  getCoursePreset,
} from '../stageBuilder';

describe('stageBuilder presets', () => {
  it('defines 6 distinct preset courses with unique ids', () => {
    expect(COURSE_PRESETS).toHaveLength(6);
    const ids = new Set(COURSE_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(6);
  });

  it('gives every preset valid scale, starter drops, and expected obstacle layout', () => {
    for (const preset of COURSE_PRESETS) {
      expect(SCALES[preset.defaultScale]).toBeDefined();
      expect(preset.starterDrops.length).toBeGreaterThanOrEqual(2);
      const editableCount = preset.obstacles.filter((o) => o.editable).length;
      if (preset.id === 'empty-floor') {
        expect(editableCount).toBe(0);
      } else {
        expect(editableCount).toBeGreaterThanOrEqual(6);
      }
      const railCount = preset.obstacles.filter((o) => !o.editable).length;
      expect(railCount).toBeGreaterThanOrEqual(4);
    }
  });

  it('gives empty-floor a solid Studio Floor flush at y = -5.4', () => {
    const empty = getCoursePreset('empty-floor');
    const floor = empty.obstacles.find((o) => o.name === 'Studio Floor');
    expect(floor).toBeDefined();
    expect(floor!.halfExtents).toBeDefined();
    expect(floor!.y + floor!.halfExtents![1]).toBeCloseTo(-5.4, 6);
  });

  it('resolves presets by id, preserves getChimeCascadeLayout, and throws on invalid id', () => {
    const cascade = getCoursePreset('chime-cascade');
    expect(getChimeCascadeLayout()).toEqual(cascade.obstacles);

    const lowG = getCoursePreset('bumper-arena');
    expect(lowG.defaultGravity).toBe(-4);
    expect(lowG.defaultScale).toBe('hirajoshi');

    expect(() => getCoursePreset('nope' as CoursePresetId)).toThrow(
      /Unknown course preset id/
    );
  });
});
