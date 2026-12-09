import type { Frame } from 'tui';
import { describe, expect, it } from 'vitest';
import { barCells, bigDigits } from '../../src/view/pixels';
import { createTraffic, IDLE_MS, type Lane } from '../../src/view/traffic';

/** Steps `traffic` through `ms` of frames 16 ms apart, collecting where packets land and whether it asked for more. */
function run(traffic: ReturnType<typeof createTraffic>, from: number, ms: number) {
  const landed: string[] = [];
  let animating = false;
  let packets = 0;
  for (let time = from; time < from + ms; time += 16) {
    animating = false;
    const frame = { time, delta: 16, animate: () => void (animating = true) } as unknown as Frame;
    const step = traffic.update(frame);
    landed.push(...step.arrivals.map((a) => `${a.from}>${a.node}`));
    packets = step.packets.length;
  }
  return { landed, animating, packets };
}

const lane: Lane = { id: 'ab', from: 'a', to: 'b', length: 30, kind: 'sync' };

describe('traffic', () => {
  it('lands packets on the edge’s target', () => {
    const traffic = createTraffic(true);
    traffic.route([lane]);
    const { landed, packets, animating } = run(traffic, 0, 3000);
    expect(landed.length).toBeGreaterThan(2);
    expect(new Set(landed)).toEqual(new Set(['a>b']));
    expect(packets).toBeGreaterThan(0);
    expect(animating).toBe(true);
  });

  it('starts no packet once idle, lands the rest and stops asking for frames until woken', () => {
    const traffic = createTraffic(true);
    traffic.route([lane, { ...lane, id: 'slow', kind: 'async', length: 60 }]);
    const idle = run(traffic, 0, IDLE_MS + 8000);
    expect(idle.packets).toBe(0);
    expect(idle.animating).toBe(false);
    traffic.wake();
    expect(run(traffic, IDLE_MS + 8000, 500).packets).toBeGreaterThan(0);
  });

  it('drops packets on edges no longer routed', () => {
    const traffic = createTraffic(true);
    traffic.route([lane]);
    run(traffic, 0, 500);
    traffic.route([]);
    const { packets, animating } = run(traffic, 500, 32);
    expect(packets).toBe(0);
    expect(animating).toBe(false);
  });

  it('runs nothing without motion', () => {
    const traffic = createTraffic(false);
    traffic.route([lane]);
    expect(run(traffic, 0, 1000)).toEqual({ landed: [], animating: false, packets: 0 });
  });
});

describe('pixels', () => {
  it('draws digits three cells wide with a gap between them', () => {
    expect(bigDigits(10)).toEqual(['▄█  █▀█', ' █  █ █', '▀▀▀ ▀▀▀']);
    expect(bigDigits(7)).toEqual(['▀▀█', ' ▄▀', ' ▀ ']);
  });

  it('fills a bar to the eighth of a cell', () => {
    expect(barCells(0.5, 9)).toEqual({ full: 4, partial: '▌' });
    expect(barCells(1, 9)).toEqual({ full: 9, partial: '' });
    expect(barCells(0, 9)).toEqual({ full: 0, partial: '' });
  });
});
