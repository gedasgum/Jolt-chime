import { describe, expect, it } from 'vitest';
import { CATALOG, getCatalogItem } from '../catalog';

describe('catalog', () => {
  it('defines 5 toys and 4 placeable obstacles with unique ids', () => {
    const toys = CATALOG.filter((item) => item.category === 'toy');
    const obstacles = CATALOG.filter((item) => item.category === 'obstacle');
    const ids = new Set(CATALOG.map((item) => item.id));

    expect(toys).toHaveLength(5);
    expect(obstacles).toHaveLength(4);
    expect(ids.size).toBe(CATALOG.length);

    const spinner = getCatalogItem('spinner-paddle');
    expect(spinner.spinSpeed).toBeGreaterThan(0);
  });

  it('has valid physics bounds on every item', () => {
    for (const item of CATALOG) {
      expect(item.restitution).toBeGreaterThanOrEqual(0);
      expect(item.restitution).toBeLessThanOrEqual(1);
      if (item.category === 'toy') {
        expect(item.mass).toBeGreaterThan(0);
      } else {
        expect(item.mass).toBe(0);
      }
    }
  });

  it('resolves known items and throws on unknown ids', () => {
    const bouncy = getCatalogItem('bouncy-ball');
    expect(bouncy.name).toBe('Bouncy Ball');
    expect(bouncy.voice).toBe('bell');

    expect(() => getCatalogItem('nonexistent-item')).toThrow(/Unknown catalog item id/);
  });
});
