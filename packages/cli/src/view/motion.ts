import { createSpring, createTransition, easeInOut, type Frame } from 'tui';

/** Critically damped: a glide that overshot would show the camera past the clamped edge. */
const GLIDE = { stiffness: 220, damping: 30 } as const;
const SWEEP_MS = 700;
/** How many diagonals the sweep's lit band spans. */
export const SWEEP_BAND = 6;
/** A lit stretch of `PULSE.length` cells runs along a focused edge every `PULSE.gap` cells, one cell a step. */
/** It runs for `runsMs` after the last key or click, then rests, so an idle view costs no CPU. */
export const PULSE = { length: 2, gap: 7, stepMs: 70, runsMs: 8000 } as const;

export interface Point { x: number; y: number }

/** Where the map is drawn from: it glides to a new target, or jumps when the user moves it by hand. */
export interface Lens {
  glide(to: Point): void;
  jump(to: Point): void;
  /** The cell drawn at the map's top left in this frame. */
  update(frame: Frame): Point;
}

export function createLens(motion: boolean): Lens {
  const x = createSpring(0, GLIDE);
  const y = createSpring(0, GLIDE);
  const jump = (to: Point) => {
    x.set(to.x);
    y.set(to.y);
  };
  return {
    glide: (to) => {
      if (!motion) return jump(to);
      x.to(to.x);
      y.to(to.y);
    },
    jump,
    update: (frame) => ({ x: Math.round(x.update(frame)), y: Math.round(y.update(frame)) }),
  };
}

/** How many cells the pulse has moved by `time`; 0 without motion. */
export const pulseStep = (motion: boolean, time: number) => (motion ? Math.floor(time / PULSE.stepMs) : 0);

/** Whether cell `i` of a route is lit at `step`: the pulse runs from the edge's source to its target. */
export const lit = (i: number, step: number) => (((i - step) % PULSE.gap) + PULSE.gap) % PULSE.gap < PULSE.length;

/** A diagonal band of light that draws the map in once, when it first opens. */
export interface Sweep {
  /** Where the band starts along `x + 2y`: cells past it are not drawn yet. Null once it has crossed `extent`. */
  update(frame: Frame, extent: number): number | null;
}

export function createSweep(motion: boolean): Sweep {
  const progress = createTransition(motion ? 0 : 1, { duration: SWEEP_MS, easing: easeInOut });
  progress.to(1);
  return {
    update: (frame, extent) => {
      const at = progress.update(frame);
      return at >= 1 ? null : Math.round(at * (extent + SWEEP_BAND)) - SWEEP_BAND;
    },
  };
}
