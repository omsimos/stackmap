const flags = ['metaKey', 'ctrlKey', 'altKey', 'repeat'] as const;

/** Every way a key can be held down with others or repeat: few enough to try them all in each run. */
export const HELD = Array.from({ length: 2 ** flags.length }, (_, bits) => Object.fromEntries(flags.map((flag, i) => [flag, !!(bits & (1 << i))])));
export const isHeld = (held: Record<string, boolean>) => Object.values(held).some(Boolean);
