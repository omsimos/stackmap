import { TYPE_LABELS, type NodeType } from '@stackmap/core';
import { TypeIcon } from '@stackmap/viewer/src/icons/TypeIcon';

/** A node type as the card draws it: its fill, border and icon tile. */
export function TypeChip({ type }: { type: NodeType }) {
  return (
    <span
      className="inline-flex h-[26px] items-center gap-2 rounded-[10px] pr-2.5 pl-1 text-xs text-fg"
      style={{ background: `var(--sm-${type}-fill)`, boxShadow: `inset 0 0 0 1px var(--sm-${type}-border)` }}
    >
      <span
        className="grid size-[18px] place-items-center rounded-[7px]"
        style={{ background: `var(--sm-${type}-tile)`, color: `var(--sm-${type}-accent)` }}
      >
        <TypeIcon type={type} size={11} />
      </span>
      {TYPE_LABELS[type]}
    </span>
  );
}
