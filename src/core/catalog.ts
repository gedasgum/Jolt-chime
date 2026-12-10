export type ItemCategory = 'toy' | 'obstacle';
export type VoiceType = 'bell' | 'chime' | 'marimba' | 'bass' | 'sparkle';
export type ShapeKind = 'sphere' | 'box' | 'cylinder' | 'pad' | 'spinner';
export type ToolMode = 'spawn' | 'select';

export interface CatalogItem {
  readonly id: string;
  readonly name: string;
  readonly category: ItemCategory;
  readonly shape: ShapeKind;
  readonly voice: VoiceType;
  readonly tag: string;
  readonly color: string;
  readonly restitution: number;
  readonly mass: number;
  readonly radius?: number;
  readonly halfExtent?: number;
  readonly halfExtents?: readonly [number, number, number];
  readonly height?: number;
  readonly defaultRotationZ?: number;
  readonly bounceBoost?: number;
  readonly spinSpeed?: number;
  readonly spawnCount?: number;
}

export const CATALOG: readonly CatalogItem[] = [
  {
    id: 'bouncy-ball',
    name: 'Bouncy Ball',
    category: 'toy',
    shape: 'sphere',
    voice: 'bell',
    tag: 'Bell · High Bounce',
    color: '#E5A93B',
    restitution: 0.88,
    mass: 1.0,
    radius: 0.42,
    spawnCount: 1,
  },
  {
    id: 'superball',
    name: 'Superball',
    category: 'toy',
    shape: 'sphere',
    voice: 'chime',
    tag: 'Chime · Ultra Bounce',
    color: '#4FA882',
    restitution: 0.98,
    mass: 0.7,
    radius: 0.34,
    spawnCount: 1,
  },
  {
    id: 'heavy-brass',
    name: 'Heavy Brass',
    category: 'toy',
    shape: 'sphere',
    voice: 'bass',
    tag: 'Bass · Heavy Thump',
    color: '#D97706',
    restitution: 0.55,
    mass: 4.5,
    radius: 0.56,
    spawnCount: 1,
  },
  {
    id: 'tumble-cube',
    name: 'Tumble Cube',
    category: 'toy',
    shape: 'box',
    voice: 'marimba',
    tag: 'Marimba · Percussive',
    color: '#5B8DBE',
    restitution: 0.72,
    mass: 1.4,
    halfExtent: 0.36,
    spawnCount: 1,
  },
  {
    id: 'mini-swarm',
    name: 'Mini Swarm',
    category: 'toy',
    shape: 'sphere',
    voice: 'sparkle',
    tag: 'Sparkle · 5x Cluster',
    color: '#D47479',
    restitution: 0.92,
    mass: 0.35,
    radius: 0.22,
    spawnCount: 5,
  },
  {
    id: 'spring-bumper',
    name: 'Spring Bumper',
    category: 'obstacle',
    shape: 'cylinder',
    voice: 'bell',
    tag: 'Bell · Pop Impulse',
    color: '#D96B43',
    restitution: 1.0,
    mass: 0,
    radius: 0.65,
    height: 0.75,
    bounceBoost: 4.5,
  },
  {
    id: 'chime-ramp',
    name: 'Chime Ramp',
    category: 'obstacle',
    shape: 'box',
    voice: 'marimba',
    tag: 'Marimba · Tilted Bar',
    color: '#5B8DBE',
    restitution: 0.84,
    mass: 0,
    halfExtents: [1.8, 0.12, 0.75],
    defaultRotationZ: -0.3,
  },
  {
    id: 'trampoline-pad',
    name: 'Trampoline Pad',
    category: 'obstacle',
    shape: 'pad',
    voice: 'bass',
    tag: 'Bass · High Launch',
    color: '#4FA882',
    restitution: 1.0,
    mass: 0,
    radius: 1.1,
    height: 0.24,
    bounceBoost: 12.5,
  },
  {
    id: 'spinner-paddle',
    name: 'Spinner Paddle',
    category: 'obstacle',
    shape: 'spinner',
    voice: 'chime',
    tag: 'Chime · Auto-Spin',
    color: '#D47479',
    restitution: 0.92,
    mass: 0,
    halfExtents: [1.65, 0.12, 0.72],
    spinSpeed: 2.2,
  },
];

const CATALOG_MAP = new Map<string, CatalogItem>(
  CATALOG.map((item) => [item.id, item])
);

export function getCatalogItem(id: string): CatalogItem {
  const item = CATALOG_MAP.get(id);
  if (!item) {
    throw new Error(`Unknown catalog item id: "${id}"`);
  }
  return item;
}
