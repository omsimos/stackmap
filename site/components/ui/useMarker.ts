import { useLayoutEffect, useRef } from 'react';

/** Slides a marker, drawn beside a row's items, under the one `chosen` selects; `on` is the state that moves it. */
export function useMarker(chosen: string, on: unknown) {
  const marker = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const m = marker.current;
      if (!m) return;
      const item = m.parentElement!.querySelector<HTMLElement>(chosen);
      m.style.opacity = item ? '1' : '0';
      if (!item) return;
      m.style.width = `${item.offsetWidth}px`;
      m.style.translate = `${item.offsetLeft}px 0`;
    };
    place();
    // Placed by measuring, so web fonts and resizes re-place it.
    void document.fonts?.ready.then(place);
    addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, [chosen, on]);
  return marker;
}
