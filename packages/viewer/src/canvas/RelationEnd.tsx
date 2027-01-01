import { RELATION_SYMBOL, type RelationEnd } from '@stackmap/core';
import { COLORS, edgeStroke, type EdgeColor } from './ArrowMarker';

/** A relation's end symbol in crow's foot notation, drawn towards a card whose side is at x = REACH. */
const { length: REACH, half: HALF } = RELATION_SYMBOL;
const BAR = REACH - 8;
const FOOT = REACH - 11;
const RADIUS = 3.5;

const MARKS: Record<RelationEnd, { stroke: string; ring?: number }> = {
  one: { stroke: `M${BAR},0 V${2 * HALF}` },
  'zero-or-one': { stroke: `M${BAR},0 V${2 * HALF}`, ring: BAR - RADIUS },
  'zero-or-many': { stroke: `M${REACH},0 L${FOOT},${HALF} L${REACH},${2 * HALF}`, ring: FOOT - RADIUS },
};
export const RELATION_ENDS = Object.keys(MARKS) as RelationEnd[];

function Mark({ end, color }: { end: RelationEnd; color: EdgeColor }) {
  const { stroke, ring } = MARKS[end];
  const line = { stroke: edgeStroke(color), strokeWidth: 1.25 };
  return (
    <>
      <path d={stroke} fill="none" style={{ ...line, strokeLinecap: 'round', strokeLinejoin: 'round' }} />
      {ring !== undefined && <circle cx={ring} cy={HALF} r={RADIUS} style={{ ...line, fill: 'var(--sm-stage)' }} />}
    </>
  );
}

export const relationMarkerId = (scope: string, end: RelationEnd, color: EdgeColor) => `sm-${end}${scope}${color ? `-${color}` : ''}`;

export function RelationMarkerDefs({ scope }: { scope: string }) {
  return (
    <defs>
      {COLORS.flatMap((color) =>
        RELATION_ENDS.map((end) => (
          <marker
            key={relationMarkerId(scope, end, color)}
            id={relationMarkerId(scope, end, color)}
            viewBox={`-1 -1 ${REACH + 2} ${2 * HALF + 2}`}
            markerUnits="userSpaceOnUse"
            markerWidth={REACH + 2}
            markerHeight={2 * HALF + 2}
            refX={REACH}
            refY={HALF}
            orient="auto-start-reverse"
          >
            <Mark end={end} color={color} />
          </marker>
        )),
      )}
    </defs>
  );
}

/** The symbol on a stub of its line, for a legend. */
export function RelationGlyph({ end }: { end: RelationEnd }) {
  return (
    <svg aria-hidden="true" width={REACH + 8} height={2 * HALF + 2} viewBox={`-7 -1 ${REACH + 8} ${2 * HALF + 2}`} className="shrink-0">
      <path d={`M-6,${HALF} H${REACH}`} style={{ stroke: edgeStroke(null), strokeWidth: 1.25 }} />
      <Mark end={end} color={null} />
    </svg>
  );
}
