import { CHANGE_LABELS, CHANGE_MARKS, type ChangeStatus } from '@stackmap/core';

export const changeColor = (status: ChangeStatus) => `var(--sm-${status}-accent)`;

/** A status as a sign in its colour: for rows, where the word stands elsewhere or in the accessible text. */
export function ChangeSign({ status }: { status: ChangeStatus }) {
  return (
    <span aria-hidden="true" className="w-3 shrink-0 text-center font-mono text-[12px] leading-4 font-semibold" style={{ color: changeColor(status) }}>
      {CHANGE_MARKS[status]}
    </span>
  );
}

export function ChangePill({ status }: { status: ChangeStatus }) {
  return (
    <span className="inline-flex h-[18px] shrink-0 items-center rounded-full px-2 text-[11px] leading-none font-medium text-stage" style={{ background: changeColor(status) }}>
      {CHANGE_LABELS[status]}
    </span>
  );
}

/** Drawn around a card of either radius: an outline and a pill on its top edge, so colour never says it alone. */
export function CardChange({ status, radius }: { status: ChangeStatus; radius: number }) {
  return (
    <span
      data-change-mark={status}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
      style={{ border: `1.5px ${status === 'removed' ? 'dashed' : 'solid'} ${changeColor(status)}`, borderRadius: radius }}
    >
      <span className="absolute -top-[10px] right-3 flex">
        <ChangePill status={status} />
      </span>
    </span>
  );
}
