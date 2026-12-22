import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contentRect, stageSize } from './diagram.arbitrary';
import { CHROME_INSET, fitTransform, LABEL_MIN_ZOOM, MAX_ZOOM, MIN_ZOOM, NARROW_STAGE, openingTransform, viewportRect, type Size, type Transform } from './viewport';

const EPS = 1e-6;
const inset = CHROME_INSET;
const band = (s: Size) => s.height - inset.top - inset.bottom;
const transform: fc.Arbitrary<Transform> = fc.record({
  x: fc.integer({ min: -5000, max: 5000 }),
  y: fc.integer({ min: -5000, max: 5000 }),
  k: fc.double({ min: MIN_ZOOM, max: MAX_ZOOM, noNaN: true }),
});

/** A diagram and a stage; often one as tall as the space between the chrome bands at `zoom`, give or take a little. */
const framing = (zoom: number) =>
  fc.tuple(contentRect, stageSize, fc.option(fc.integer({ min: -20, max: 60 }))).map(([content, stage, spare]) => ({ stage, content: spare === null ? content : { ...content, height: (band(stage) - spare) / zoom } }));

describe('fitting', () => {
  it('a diagram that fits at a usable zoom lies on stage, centred across it and clear of the chrome bands', () =>
    fc.assert(
      fc.property(framing(MIN_ZOOM), ({ content, stage }) => {
        const t = fitTransform(content, stage, { inset });
        const width = content.width * t.k;
        const height = content.height * t.k;
        const left = content.x * t.k + t.x;
        const top = content.y * t.k + t.y;
        if (width <= stage.width) expect(left).toBeCloseTo((stage.width - width) / 2, 6);
        if (height <= band(stage)) {
          expect(top).toBeGreaterThanOrEqual(inset.top - EPS);
          expect(top + height).toBeLessThanOrEqual(stage.height - inset.bottom + EPS);
        }
        // Only the zoom floor can leave something off stage.
        if (t.k > MIN_ZOOM) expect(width <= stage.width + EPS && height <= band(stage) + EPS).toBe(true);
      }),
      { numRuns: 300 },
    ));

  it('a diagram too big for the stage opens where it is read from, on whichever axis overflows', () =>
    fc.assert(
      fc.property(contentRect, stageSize, fc.constantFrom(MIN_ZOOM, LABEL_MIN_ZOOM, 1), (content, stage, minZoom) => {
        const t = fitTransform(content, stage, { inset, minZoom });
        const left = content.x * t.k + t.x;
        const top = content.y * t.k + t.y;
        if (content.width * t.k > stage.width) {
          expect(left).toBeGreaterThan(0);
          expect(left).toBeLessThan(stage.width / 4);
        }
        if (content.height * t.k > band(stage)) expect(top).toBeCloseTo(inset.top, 6);
      }),
    ));

  it('the zoom stays in range, and a bigger stage never shows the same diagram smaller', () =>
    fc.assert(
      fc.property(contentRect, stageSize, fc.nat(800), fc.nat(800), (content, stage, wider, taller) => {
        const small = fitTransform(content, stage, { inset }).k;
        const big = fitTransform(content, { width: stage.width + wider, height: stage.height + taller }, { inset }).k;
        expect(small).toBeGreaterThanOrEqual(MIN_ZOOM);
        expect(big).toBeLessThanOrEqual(MAX_ZOOM);
        expect(big).toBeGreaterThanOrEqual(small);
      }),
      { numRuns: 300 },
    ));

  it('nothing to fit, or nowhere to fit it, is the plain camera rather than a broken one', () =>
    fc.assert(
      fc.property(contentRect, stageSize, fc.constantFrom('width' as const, 'height' as const), fc.boolean(), fc.integer({ min: -50, max: 0 }), (content, stage, side, ofStage, none) => {
        const t = ofStage ? fitTransform(content, { ...stage, [side]: none }, { inset }) : fitTransform({ ...content, [side]: none }, stage, { inset });
        expect(t).toEqual({ x: 0, y: 0, k: 1 });
      }),
    ));
});

describe('the opening camera', () => {
  it('a phone-width stage opens with labels readable, starting where the diagram starts', () =>
    fc.assert(
      fc.property(framing(LABEL_MIN_ZOOM), ({ content, stage: size }) => {
        const stage = { ...size, width: Math.min(size.width, NARROW_STAGE - 1) };
        const t = openingTransform(content, stage, inset);
        expect(t.k).toBeGreaterThanOrEqual(LABEL_MIN_ZOOM);
        const start = { x: content.x * t.k + t.x, y: content.y * t.k + t.y };
        expect(start.x).toBeGreaterThanOrEqual(0);
        expect(start.x).toBeLessThan(stage.width);
        expect(start.y).toBeGreaterThanOrEqual(inset.top - EPS);
        expect(start.y).toBeLessThan(stage.height);
      }),
    ));

  it('any wider stage opens exactly as Fit frames it', () =>
    fc.assert(
      fc.property(contentRect, stageSize, (content, size) => {
        const stage = { ...size, width: Math.max(size.width, NARROW_STAGE) };
        expect(openingTransform(content, stage, inset)).toEqual(fitTransform(content, stage, { inset }));
      }),
    ));
});

it('the visible part of the diagram maps back onto exactly the stage', () =>
  fc.assert(
    fc.property(transform, stageSize, (t, stage) => {
      const v = viewportRect(t, stage);
      expect(v.x * t.k + t.x).toBeCloseTo(0, 6);
      expect(v.y * t.k + t.y).toBeCloseTo(0, 6);
      expect(v.width * t.k).toBeCloseTo(stage.width, 6);
      expect(v.height * t.k).toBeCloseTo(stage.height, 6);
    }),
  ));
