import type { VoiceType } from './catalog';
import { SCALES, type ScaleId } from './music';
import type { StageObstacleSpec } from '../scene/stageBuilder';

export const CUSTOM_COURSES_STORAGE_KEY = 'jolt-chime:custom-courses:v1';
export const DRAFT_STAGE_STORAGE_KEY = 'jolt-chime:draft-stage:v1';

export interface DraftStageV1 {
  version: 1;
  courseId: string;
  activeCourseSelectValue: string;
  bounce: number;
  snapshot: SavedCourseV1;
}

const VALID_KINDS = new Set<StageObstacleSpec['kind']>([
  'ramp',
  'peg',
  'bumper',
  'trampoline',
  'spinner',
]);

const VALID_VOICES = new Set<VoiceType>(['bell', 'chime', 'marimba', 'bass', 'sparkle']);

export interface SavedCourseV1 {
  version: 1;
  name: string;
  scale: ScaleId;
  gravity: number;
  hasSolidFloor: boolean;
  obstacles: StageObstacleSpec[];
}

function assertFinite(val: unknown, label: string): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Invalid numeric field: ${label}`);
  }
  return val;
}

function sanitizeObstacle(raw: unknown, idx: number): StageObstacleSpec {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid obstacle at index ${idx}`);
  }
  const o = raw as Record<string, unknown>;
  const kind = o.kind as StageObstacleSpec['kind'];
  if (!VALID_KINDS.has(kind)) {
    throw new Error(`Unsupported obstacle kind at index ${idx}`);
  }

  const voice = o.voice as VoiceType;
  if (!VALID_VOICES.has(voice)) {
    throw new Error(`Unsupported obstacle voice at index ${idx}`);
  }

  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 48) : kind;
  const color =
    typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : '#6366F1';

  const spec: StageObstacleSpec = {
    kind,
    name,
    x: Math.max(-8.5, Math.min(8.5, assertFinite(o.x, `obstacles[${idx}].x`))),
    y: Math.max(-4.5, Math.min(9.0, assertFinite(o.y, `obstacles[${idx}].y`))),
    z: Math.max(-1.0, Math.min(1.0, typeof o.z === 'number' && Number.isFinite(o.z) ? o.z : 0)),
    rotX: assertFinite(o.rotX, `obstacles[${idx}].rotX`),
    rotZ: assertFinite(o.rotZ, `obstacles[${idx}].rotZ`),
    restitution: Math.max(0.1, Math.min(1.0, assertFinite(o.restitution, `obstacles[${idx}].restitution`))),
    bounceBoost: Math.max(0, Math.min(20, typeof o.bounceBoost === 'number' && Number.isFinite(o.bounceBoost) ? o.bounceBoost : 0)),
    voice,
    noteIndex: Math.trunc(assertFinite(o.noteIndex, `obstacles[${idx}].noteIndex`)),
    color,
    editable: true,
  };

  if (Array.isArray(o.halfExtents) && o.halfExtents.length === 3) {
    spec.halfExtents = [
      Math.max(0.05, Math.min(5, assertFinite(o.halfExtents[0], `obstacles[${idx}].halfExtents[0]`))),
      Math.max(0.05, Math.min(5, assertFinite(o.halfExtents[1], `obstacles[${idx}].halfExtents[1]`))),
      Math.max(0.05, Math.min(5, assertFinite(o.halfExtents[2], `obstacles[${idx}].halfExtents[2]`))),
    ];
  }
  if (typeof o.radius === 'number' && Number.isFinite(o.radius)) {
    spec.radius = Math.max(0.1, Math.min(4, o.radius));
  }
  if (typeof o.height === 'number' && Number.isFinite(o.height)) {
    spec.height = Math.max(0.08, Math.min(4, o.height));
  }
  if (typeof o.spinSpeed === 'number' && Number.isFinite(o.spinSpeed)) {
    spec.spinSpeed = Math.max(-10, Math.min(10, o.spinSpeed));
  }

  return spec;
}

export function serializeCourse(course: SavedCourseV1): string {
  return JSON.stringify(course, null, 2);
}

export function parseSavedCourse(raw: string): SavedCourseV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Course JSON could not be parsed');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Course payload must be an object');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error('Unsupported course version');
  }

  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 40) : '';
  if (!name) {
    throw new Error('Course name is required');
  }

  const scale = obj.scale as ScaleId;
  if (!scale || !(scale in SCALES)) {
    throw new Error('Unsupported scale in saved course');
  }

  const gravity = Math.max(-25, Math.min(0, assertFinite(obj.gravity, 'gravity')));
  const hasSolidFloor = Boolean(obj.hasSolidFloor);

  if (!Array.isArray(obj.obstacles)) {
    throw new Error('Course obstacles must be an array');
  }
  if (obj.obstacles.length > 80) {
    throw new Error('Course exceeds maximum of 80 obstacles');
  }

  return {
    version: 1,
    name,
    scale,
    gravity,
    hasSolidFloor,
    obstacles: obj.obstacles.map((item, idx) => sanitizeObstacle(item, idx)),
  };
}

export function listSavedCourses(storage: Pick<Storage, 'getItem'>): SavedCourseV1[] {
  try {
    const raw = storage.getItem(CUSTOM_COURSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: SavedCourseV1[] = [];
    for (const entry of parsed) {
      try {
        valid.push(parseSavedCourse(JSON.stringify(entry)));
      } catch {
        // Skip malformed entry
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveCourseToStorage(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  course: SavedCourseV1,
): SavedCourseV1[] {
  const normalized = parseSavedCourse(serializeCourse(course));
  const existing = listSavedCourses(storage).filter(
    (c) => c.name.toLowerCase() !== normalized.name.toLowerCase(),
  );
  const next = [normalized, ...existing].slice(0, 25);
  storage.setItem(CUSTOM_COURSES_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function deleteSavedCourse(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  name: string,
): SavedCourseV1[] {
  const target = name.trim().toLowerCase();
  const next = listSavedCourses(storage).filter((c) => c.name.toLowerCase() !== target);
  storage.setItem(CUSTOM_COURSES_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export const COURSE_CODE_PREFIX = 'JC1-';

interface CompactObstacle {
  k: StageObstacleSpec['kind'];
  n: string;
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  he?: readonly [number, number, number];
  r?: number;
  h?: number;
  rs: number;
  bb: number;
  ss?: number;
  vo: VoiceType;
  ni: number;
  c: string;
}

interface CompactCourseV1 {
  v: 1;
  n: string;
  s: ScaleId;
  g: number;
  f: 0 | 1;
  o: CompactObstacle[];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(encoded: string): Uint8Array {
  if (!encoded || !/^[A-Za-z0-9\-_]+$/.test(encoded)) {
    throw new Error('Invalid course code characters');
  }
  const padded =
    encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeCourseCode(course: SavedCourseV1): string {
  const normalized = parseSavedCourse(serializeCourse(course));
  const compact: CompactCourseV1 = {
    v: 1,
    n: normalized.name,
    s: normalized.scale,
    g: normalized.gravity,
    f: normalized.hasSolidFloor ? 1 : 0,
    o: normalized.obstacles.map((obs) => {
      const entry: CompactObstacle = {
        k: obs.kind,
        n: obs.name,
        x: obs.x,
        y: obs.y,
        z: obs.z,
        rx: obs.rotX,
        rz: obs.rotZ,
        rs: obs.restitution,
        bb: obs.bounceBoost,
        vo: obs.voice,
        ni: obs.noteIndex,
        c: obs.color,
      };
      if (obs.halfExtents !== undefined) entry.he = obs.halfExtents;
      if (obs.radius !== undefined) entry.r = obs.radius;
      if (obs.height !== undefined) entry.h = obs.height;
      if (obs.spinSpeed !== undefined) entry.ss = obs.spinSpeed;
      return entry;
    }),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(compact));
  return `${COURSE_CODE_PREFIX}${bytesToBase64Url(bytes)}`;
}

export function decodeCourseCode(raw: string): SavedCourseV1 {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Paste a course code first');
  }
  if (trimmed.startsWith('{')) {
    return parseSavedCourse(trimmed);
  }
  const compact = trimmed.replace(/\s+/g, '');
  if (!compact.startsWith(COURSE_CODE_PREFIX)) {
    throw new Error(`Course code must start with ${COURSE_CODE_PREFIX}`);
  }
  const encoded = compact.slice(COURSE_CODE_PREFIX.length);
  let rawCompact: unknown;
  try {
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    rawCompact = JSON.parse(json);
  } catch {
    throw new Error('Invalid course code');
  }
  if (!rawCompact || typeof rawCompact !== 'object') {
    throw new Error('Invalid course code payload');
  }
  const p = rawCompact as Record<string, unknown>;
  if (p.v !== 1 || !Array.isArray(p.o)) {
    throw new Error('Unsupported course code version');
  }
  const expanded = {
    version: 1,
    name: p.n,
    scale: p.s,
    gravity: p.g,
    hasSolidFloor: Boolean(p.f),
    obstacles: p.o.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const c = item as Record<string, unknown>;
      return {
        kind: c.k,
        name: c.n,
        x: c.x,
        y: c.y,
        z: c.z,
        rotX: c.rx,
        rotZ: c.rz,
        halfExtents: c.he,
        radius: c.r,
        height: c.h,
        restitution: c.rs,
        bounceBoost: c.bb,
        spinSpeed: c.ss,
        voice: c.vo,
        noteIndex: c.ni,
        color: c.c,
        editable: true,
      };
    }),
  };
  return parseSavedCourse(JSON.stringify(expanded));
}

export function saveDraftToStorage(
  storage: Pick<Storage, 'setItem'>,
  draft: DraftStageV1,
): boolean {
  try {
    storage.setItem(DRAFT_STAGE_STORAGE_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function loadDraftFromStorage(storage: Pick<Storage, 'getItem'>): DraftStageV1 | null {
  try {
    const raw = storage.getItem(DRAFT_STAGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
      return null;
    }
    const snapshot = parseSavedCourse(JSON.stringify(parsed.snapshot));
    const rawBounce = typeof parsed.bounce === 'number' && Number.isFinite(parsed.bounce)
      ? parsed.bounce
      : 0.85;
    const bounce = Math.round(Math.max(0.3, Math.min(0.98, rawBounce)) * 100) / 100;
    const courseId =
      typeof parsed.courseId === 'string' && parsed.courseId.trim()
        ? parsed.courseId
        : 'chime-cascade';
    const activeCourseSelectValue =
      typeof parsed.activeCourseSelectValue === 'string' && parsed.activeCourseSelectValue.trim()
        ? parsed.activeCourseSelectValue
        : courseId;

    return {
      version: 1,
      courseId,
      activeCourseSelectValue,
      bounce,
      snapshot,
    };
  } catch {
    return null;
  }
}

export function clearDraftFromStorage(storage: Pick<Storage, 'removeItem'>): void {
  try {
    storage.removeItem(DRAFT_STAGE_STORAGE_KEY);
  } catch {
    // Ignore restricted storage errors
  }
}
