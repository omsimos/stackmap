import { createSpring, createTransition, easeInOut, type Frame } from 'tui';

/** Critically damped: a glide that overshot would show the camera past the clamped edge. */
const GLIDE = { stiffness: 120, damping: 22 } as const;
const SWEEP_MS = 1000;
/** How many diagonals the sweep's lit band spans. */
export const SWEEP_BAND = 6;
/** The ring that spreads from a card when it is selected: `reach` rows out over `ms`. */
export const RIPPLE = { ms: 900, reach: 3 } as const;
/** How long a card's border glows after a packet lands on it. */
export const PING_MS = 800;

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
