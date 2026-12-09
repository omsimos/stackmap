import type { Frame } from 'tui';
import type { EdgeKind } from '@stackmap/core';

/** Cells a second, and cells between packets: few enough that most edges carry one at a time, a queue's slower. */
const FLOW: Record<EdgeKind, { speed: number; gap: number }> = {
  sync: { speed: 7, gap: 48 },
  async: { speed: 4, gap: 60 },
  return: { speed: 5, gap: 60 },
};
/** No packet starts this long after the last key or click; those in flight still land, then the view rests. */
export const IDLE_MS = 15000;
/** A frame after a long rest moves packets no further than this, so they never leap. */
const MAX_STEP_MS = 50;

/** An edge packets run along, from cell 0 of its route to cell `length - 1`. */
export interface Lane { id: string; from: string; to: string; length: number; kind: EdgeKind }
export interface Packet { lane: Lane; at: number }
export interface Arrival { node: string; from: string }

export interface Traffic {
  /** Runs packets on `lanes` only, already spread along them so the map is busy at once. */
  route(lanes: Lane[]): void;
  /** Starts packets again after the view went idle. */
  wake(): void;
  /** Moves every packet on and returns those still in flight, and where any landed this frame. */
  update(frame: Frame): { packets: Packet[]; arrivals: Arrival[] };
}

export function createTraffic(motion: boolean): Traffic {
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const jitter = () => 0.7 + 0.6 * random();
  let lanes: Lane[] = [];
  let packets: Packet[] = [];
  /** frame time each lane starts its next packet */
  const next = new Map<string, number>();
  let woken = true;
  let wokeAt = 0;
  let routed = false;

  function seedLanes(time: number) {
    packets = packets.filter((p) => lanes.includes(p.lane));
    next.clear();
    for (const lane of lanes) {
      const { speed, gap } = FLOW[lane.kind];
      const offset = random() * gap;
      for (let at = 1 + offset; at < lane.length - 1; at += gap * jitter()) packets.push({ lane, at });
      next.set(lane.id, time + (offset / speed) * 1000);
    }
  }

  return {
    route(to) {
      lanes = to;
      routed = false;
    },
    wake() {
      woken = true;
    },
    update(frame) {
      if (!motion) return { packets: [], arrivals: [] };
      const time = frame.time;
      if (!routed) {
        seedLanes(time);
        routed = true;
      }
      if (woken) {
        wokeAt = time;
        woken = false;
        for (const [id, at] of next) next.set(id, Math.max(at, time));
      }
      const step = Math.min(frame.delta, MAX_STEP_MS) / 1000;
      const arrivals: Arrival[] = [];
      packets = packets.filter((p) => {
        p.at += FLOW[p.lane.kind].speed * step;
        if (p.at < p.lane.length - 1) return true;
        arrivals.push({ node: p.lane.to, from: p.lane.from });
        return false;
      });
      const spawning = time - wokeAt < IDLE_MS;
      if (spawning) {
        for (const lane of lanes) {
          const { speed, gap } = FLOW[lane.kind];
          let due = next.get(lane.id) ?? time;
          for (; due <= time; due += ((gap * jitter()) / speed) * 1000) packets.push({ lane, at: 1 + ((time - due) / 1000) * speed });
          next.set(lane.id, due);
        }
      }
      if (packets.length || (spawning && lanes.length)) frame.animate();
      return { packets, arrivals };
    },
  };
}
