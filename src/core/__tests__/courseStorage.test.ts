import { describe, expect, it } from 'vitest';
import {
  COURSE_CODE_PREFIX,
  SavedCourseV1,
  decodeCourseCode,
  deleteSavedCourse,
  encodeCourseCode,
  listSavedCourses,
  parseSavedCourse,
  saveCourseToStorage,
  serializeCourse,
} from '../courseStorage';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('courseStorage', () => {
  it('round-trips a SavedCourseV1 including spinner obstacles', () => {
    const sample: SavedCourseV1 = {
      version: 1,
      name: 'Spin Lab',
      scale: 'lydian',
      gravity: -12,
      hasSolidFloor: true,
      obstacles: [
        {
          kind: 'spinner',
          name: 'Spinner Paddle',
          x: 0,
          y: 2.0,
          z: 0,
          rotX: 0,
          rotZ: 0.4,
          halfExtents: [1.65, 0.12, 0.72],
          restitution: 0.92,
          bounceBoost: 0,
          spinSpeed: 2.2,
          voice: 'chime',
          noteIndex: 7,
          color: '#F43F5E',
          editable: true,
        },
      ],
    };

    const raw = serializeCourse(sample);
    const parsed = parseSavedCourse(raw);
    expect(parsed).toEqual(sample);
  });

  it('rejects malformed JSON, missing name, or invalid obstacle kinds', () => {
    expect(() => parseSavedCourse('{not json')).toThrow(/could not be parsed/i);
    expect(() =>
      parseSavedCourse(
        JSON.stringify({ version: 1, name: '   ', scale: 'pentatonic', gravity: -14, hasSolidFloor: false, obstacles: [] }),
      ),
    ).toThrow(/name is required/i);
    expect(() =>
      parseSavedCourse(
        JSON.stringify({
          version: 1,
          name: 'Bad',
          scale: 'pentatonic',
          gravity: -14,
          hasSolidFloor: false,
          obstacles: [{ kind: 'laser', x: 0, y: 0, rotX: 0, rotZ: 0, restitution: 0.8, voice: 'bell', noteIndex: 1, color: '#ffffff' }],
        }),
      ),
    ).toThrow(/Unsupported obstacle kind/i);
  });

  it('saves, overwrites case-insensitively, and deletes custom courses', () => {
    const storage = createMemoryStorage();
    expect(listSavedCourses(storage)).toEqual([]);

    const c1: SavedCourseV1 = {
      version: 1,
      name: 'My Mix',
      scale: 'pentatonic',
      gravity: -14,
      hasSolidFloor: false,
      obstacles: [],
    };
    saveCourseToStorage(storage, c1);
    expect(listSavedCourses(storage)).toHaveLength(1);

    saveCourseToStorage(storage, { ...c1, name: 'my mix', gravity: -8 });
    const afterOverwrite = listSavedCourses(storage);
    expect(afterOverwrite).toHaveLength(1);
    expect(afterOverwrite[0].gravity).toBe(-8);

    const afterDelete = deleteSavedCourse(storage, 'MY MIX');
    expect(afterDelete).toHaveLength(0);
  });

  it('encodes and decodes URL-safe JC1 course share codes including Unicode and spinners', () => {
    const sample: SavedCourseV1 = {
      version: 1,
      name: 'Café Synth ♪',
      scale: 'hirajoshi',
      gravity: -9.81,
      hasSolidFloor: true,
      obstacles: [
        {
          kind: 'spinner',
          name: 'Spinner Paddle',
          x: 0.75,
          y: 2.5,
          z: 0,
          rotX: 0,
          rotZ: 0.15,
          halfExtents: [0.95, 0.11, 0.48],
          restitution: 0.88,
          bounceBoost: 2.5,
          spinSpeed: -2.2,
          voice: 'sparkle',
          noteIndex: 9,
          color: '#34D399',
          editable: true,
        },
      ],
    };

    const code = encodeCourseCode(sample);
    expect(code.startsWith(COURSE_CODE_PREFIX)).toBe(true);
    expect(code).toMatch(/^JC1-[A-Za-z0-9\-_]+$/);

    const decoded = decodeCourseCode(code);
    expect(decoded).toEqual(sample);

    const wrapped = `  ${code.slice(0, 18)}\n  ${code.slice(18, 42)}\t ${code.slice(42)}  `;
    expect(decodeCourseCode(wrapped)).toEqual(sample);

    expect(decodeCourseCode(serializeCourse(sample))).toEqual(sample);
  });

  it('rejects empty, wrong-prefix, or tampered JC1 course codes', () => {
    expect(() => decodeCourseCode('   ')).toThrow();
    expect(() => decodeCourseCode('BAD-abc123')).toThrow();
    expect(() => decodeCourseCode('JC1-not!valid@base64')).toThrow();
    expect(() => decodeCourseCode('JC1-e30')).toThrow(); // "{}" missing v:1
  });
});
