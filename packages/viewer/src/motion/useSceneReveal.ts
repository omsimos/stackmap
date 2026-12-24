import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Rect } from '@stackmap/core';
import type { Scene } from '../canvas/scene';
import { readLiveConfig, readShown, storeShown } from '../live';
import { flowPosition, revealScene, type RevealTargets } from './motion';

const keysOf = (scene: Scene) =>
  new Set([...scene.frames.map((f) => `f:${f.id}`), ...scene.cards.map((c) => `n:${c.node.id}`), ...scene.edges.map((e) => `e:${e.id}`)]);

/** Everything under `root` that matches `selector`, by what `keyOf` reads from it: one search instead of one per id. */
function elementsBy<T extends HTMLElement | SVGElement>(root: HTMLElement, selector: string, keyOf: (data: DOMStringMap) => string | undefined): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const el of root.querySelectorAll<T>(selector)) {
    const key = keyOf(el.dataset)!;
    const same = found.get(key);
    if (same) same.push(el);
    else found.set(key, [el]);
  }
  return found;
}

/**
 * Plays the intro wave the first time a diagram is on screen; afterwards only what is new animates in. That holds
 * for a new `scene` on the same canvas and across `stackmap serve`'s live reload, which restores the camera
 * (`restored`) and compares against the ids the previous page showed.
 */
export function useSceneReveal(root: RefObject<HTMLElement | null>, scene: Scene, restored: boolean) {
  // `prev` is kept with the scene it was computed for: StrictMode re-runs the effect for the same scene and must
  // diff against the same baseline, not against itself.
  const shown = useRef<{ scene: Scene; ids: Set<string>; prev: Set<string> | null } | null>(null);
  // Layout effect: targets are hidden before the first paint, so nothing flashes in and then out.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ids = keysOf(scene);
    const last = shown.current;
    const prev = last?.scene === scene ? last.prev : (last?.ids ?? (restored ? (readShown() ?? ids) : null));
    shown.current = { scene, ids, prev };
    if (readLiveConfig(document)) storeShown(ids);

    const fresh = (key: string) => !prev?.has(key);
    const frames = elementsBy<HTMLElement>(el, '[data-frame-id]', (d) => d.frameId);
    const cards = elementsBy<HTMLElement>(el, '.sm-card[data-card-id]', (d) => d.cardId);
    const marks = elementsBy<HTMLElement>(el, '[data-handle-of], [data-start-mark]', (d) => d.handleOf ?? d.startMark);
    const paths = elementsBy<SVGPathElement>(el, 'path[data-edge-id]', (d) => d.edgeId);
    const labels = elementsBy<HTMLElement>(el, '[data-edge-label]', (d) => d.edgeLabel);
    // A sequence reads in time: participants arrive together, then messages draw top to bottom.
    const sequence = scene.kind === 'sequence';
    const pos = (r: Rect) => (sequence ? 0 : flowPosition(scene.direction, r));
    const start = (r: Rect) => pos({ ...r, width: 0, height: 0 });
    const centre = new Map(scene.cards.map((c) => [c.node.id, pos(c.rect)]));

    const targets: RevealTargets = { items: [], edges: [] };
    for (const f of scene.frames) {
      const node = fresh(`f:${f.id}`) && frames.get(f.id)?.[0];
      if (node) targets.items.push({ el: node, at: start(f.rect), kind: 'frame' });
    }
    for (const c of scene.cards) {
      if (!fresh(`n:${c.node.id}`)) continue;
      const node = cards.get(c.node.id)?.[0];
      if (node) targets.items.push({ el: node, at: pos(c.rect), kind: 'card' });
      // Route-end dots and a start marker belong to their card: they arrive with it, not before.
      for (const mark of marks.get(c.node.id) ?? []) targets.items.push({ el: mark, at: pos(c.rect), kind: 'card' });
    }
    for (const e of scene.edges) {
      const path = fresh(`e:${e.id}`) && paths.get(e.id)?.[0];
      if (!path) continue;
      const label = labels.get(e.id)?.[0];
      // Dashed and dotted connections fade in: drawing them would show a solid line that snaps to dashes.
      const at = sequence ? e.points[0]!.y : undefined;
      targets.edges.push({ el: path, from: at ?? centre.get(e.from) ?? 0, to: at ?? centre.get(e.to) ?? 0, async: e.kind !== 'sync', label });
    }
    // A sequence's activation bars arrive with the message that opens them: the first to land on them.
    if (sequence) {
      el.querySelectorAll<HTMLElement>('[data-activation]').forEach((bar, i) => {
        const { node, rect } = scene.activations[i]!;
        const opens = scene.edges.find((e) => e.to === node && e.points.at(-1)!.y >= rect.y);
        if (fresh(`n:${node}`)) targets.items.push({ el: bar, at: (opens?.points[0] ?? rect).y, kind: 'bar' });
      });
    }
    const motion = revealScene(targets);
    return () => motion.cancel();
  }, [root, scene, restored]);
}
