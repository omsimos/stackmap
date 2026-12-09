import { beforeAll, describe, expect, it } from 'vitest';
import { node24 } from './node24';

type Minimap = typeof import('../../src/view/minimap');

describe.skipIf(!node24)('minimap fit', () => {
  let m: Minimap;
  beforeAll(async () => {
    m = await import('../../src/view/minimap');
  });

  const rect = { x: 50, y: 10, columns: 24, rows: 6 };

  it('maps its corners and centre back to the map', () => {
    const wide = m.fitMinimap(rect, { width: 240, height: 30 });
    expect(m.minimapCell(wide, rect.x, rect.y + wide.offset.y / 2)).toMatchObject({ x: 0 });
    const centre = m.minimapCell(wide, rect.x + rect.columns / 2, rect.y + rect.rows / 2);
    expect(centre.x).toBeCloseTo(120, -1);
    expect(centre.y).toBeCloseTo(15, -1);
  });

  it('keeps a tall map inside its rows and centres it across', () => {
    const tall = m.fitMinimap(rect, { width: 20, height: 120 });
    expect(tall.offset.y).toBe(0);
    expect(tall.offset.x).toBeGreaterThan(0);
    expect(20 / tall.scale).toBeLessThanOrEqual(rect.columns);
    expect((120 * 2) / tall.scale).toBeLessThanOrEqual(rect.rows * 2 + 1e-9);
  });
});
