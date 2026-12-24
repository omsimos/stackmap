import { Download } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { canEncode, download, exportFileName, exportPng, exportRaster, exportSvg, exportVideo, videoExtension, videoType } from './export';
import { flowOf } from '../motion/flowOf';
import { popIn } from '../motion/motion';
import { PANEL_CLASS, PANEL_STYLE } from './ui';
import { useExplore } from '../explore/ExploreContext';
import { useScene, useSceneContent } from '../canvas/ViewportContext';
import { standalonePage } from '../standalone';

/** idle → busy → done | error; opening the menu again returns to idle (the button is disabled while busy). */
type Status = { kind: 'idle' | 'busy' | 'done' | 'error'; text: string };
const IDLE: Status = { kind: 'idle', text: '' };

/** `job` does the export and says what it did; `busy` is the button's label meanwhile. */
type Item = { label: string; hint: string; job: () => Promise<string>; busy?: string };

export function ExportMenu() {
  const { draft, state, graph, emphasis } = useExplore();
  const content = useSceneContent();
  const scene = useScene();
  // What this browser can write, checked once.
  const [formats] = useState(() => ({ jpeg: canEncode('image/jpeg'), webp: canEncode('image/webp'), video: videoType() }));
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // Opened from the keyboard (ArrowDown, or Enter/Space: a click with detail 0) the menu appears at once.
  const byKey = useRef(false);
  const toggle = (keyboard: boolean) => {
    byKey.current = keyboard;
    // The last export's message makes way for the menu, which would otherwise open on top of an error.
    if (!open) setStatus(IDLE);
    else button.current?.focus();
    setOpen(!open);
  };
  // The menu is right-aligned under the button: grow it from the button's centre.
  useLayoutEffect(() => {
    if (!open || byKey.current) return;
    const motion = popIn(menu.current, `${menu.current!.offsetWidth - button.current!.offsetWidth / 2}px 0`);
    return () => motion.cancel();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener('pointerdown', onDown);
    return () => removeEventListener('pointerdown', onDown);
  }, [open]);

  const run = async ({ job, busy = 'Exporting…' }: Item) => {
    setOpen(false);
    setStatus({ kind: 'busy', text: busy });
    try {
      setStatus({ kind: 'done', text: await job() });
    } catch (e) {
      setStatus({ kind: 'error', text: `Export failed: ${(e as Error).message}` });
    }
  };
  // The chosen item is gone and the button was disabled meanwhile, so focus is nowhere, unless the user has moved on.
  useEffect(() => {
    if ((status.kind === 'done' || status.kind === 'error') && document.activeElement === document.body) button.current?.focus();
  }, [status]);
  // A diagram past the canvas limit is exported smaller; say so rather than pretend it's 2×.
  const scaled = (asked: number, got: number) => (got < asked ? ` at ${got.toFixed(2)}× (browser canvas limit)` : '');
  const png = (scale: 1 | 2) => async () => {
    const { blob, scale: got } = await exportPng(content, scale);
    download(blob, exportFileName(draft.title, scale === 2 ? '2x.png' : 'png'));
    return `Saved PNG ${scale}×${scaled(scale, got)}`;
  };
  const raster = (label: string, type: 'image/jpeg' | 'image/webp', ext: string): Item => ({
    label,
    hint: '2×',
    job: async () => {
      const { blob, scale } = await exportRaster(content, type);
      download(blob, exportFileName(draft.title, ext));
      return `Saved ${label}${scaled(2, scale)}`;
    },
  });
  const items: Item[] = [
    { label: 'PNG', hint: '1×', job: png(1) },
    { label: 'PNG', hint: '2×', job: png(2) },
    {
      label: 'Copy PNG',
      hint: '2×',
      job: async () => {
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('clipboard not available here');
        const image = exportPng(content, 2);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.then((p) => p.blob) })]);
        return `Copied PNG${scaled(2, (await image).scale)}`;
      },
    },
  ];
  if (formats.jpeg) items.push(raster('JPEG', 'image/jpeg', 'jpg'));
  if (formats.webp) items.push(raster('WebP', 'image/webp', 'webp'));
  items.push({
    label: 'SVG',
    hint: 'snapshot',
    job: async () => {
      download(await exportSvg(content), exportFileName(draft.title, 'svg'));
      return 'Saved SVG';
    },
  });
  if (standalonePage !== undefined)
    items.push({
      label: 'HTML',
      hint: 'offline',
      job: async () => {
        download(new Blob([standalonePage!], { type: 'text/html' }), exportFileName(draft.title, 'html'));
        return 'Saved HTML';
      },
    });
  const { video } = formats;
  if (video)
    items.push({
      label: 'Video',
      hint: `flow · ${videoExtension(video)}`,
      busy: 'Recording…',
      job: async () => {
        const css = getComputedStyle(document.documentElement);
        const colorOf = (tint: string) => css.getPropertyValue(`--sm-${tint}-accent`).trim() || css.getPropertyValue('--sm-edge').trim();
        // The video plays the same flow as the canvas: a route, a selection's connections, or everything shown.
        const flow = flowOf(scene, graph, state, emphasis);
        if (!flow.pulses.length) throw new Error('nothing to play: no connections are shown');
        download(await exportVideo(content, flow, colorOf, video, state.speed), exportFileName(draft.title, videoExtension(video)));
        return 'Saved video';
      },
    });

  return (
    // A press here while the menu is open would move focus out of it (Safari: to nothing) and close it before the click lands.
    <div ref={root} className="relative ml-1" onMouseDown={(e) => open && e.preventDefault()}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={status.kind === 'busy'}
        onClick={(e) => toggle(e.detail === 0)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            toggle(true);
          }
        }}
        className="sm-press flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-primary-fg disabled:opacity-60 @max-md:px-2.5"
      >
        <Download size={16} strokeWidth={2} aria-hidden="true" />
        {/* Phone width: the icon alone keeps the toolbar to one row. */}
        <span className="@max-md:sr-only">{status.kind === 'busy' ? status.text : 'Export'}</span>
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Export"
          // Tab (or any focus move) out of the menu closes it.
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
          }}
          className={`${PANEL_CLASS} absolute top-full right-0 z-20 mt-2 w-[200px] p-1.5`}
          style={PANEL_STYLE}
          onKeyDown={(e) => {
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
            const i = items.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
            else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
            else if (e.key === 'Home') items[0]?.focus();
            else if (e.key === 'End') items.at(-1)?.focus();
            else if (e.key === 'Escape') {
              setOpen(false);
              button.current?.focus();
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {items.map((item, i) => (
            <button
              key={`${item.label}${item.hint}`}
              type="button"
              role="menuitem"
              autoFocus={i === 0}
              onClick={() => run(item)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] text-fg hover:bg-page focus:bg-page focus:outline-none"
            >
              {item.label}
              <span className="text-[12px] text-fg-muted">{item.hint}</span>
            </button>
          ))}
        </div>
      )}
      <span role="status" className="sr-only">
        {status.text}
      </span>
      {status.kind === 'error' && (
        <p className="absolute top-full right-0 mt-2 w-max max-w-[260px] rounded-lg bg-panel px-3 py-2 text-[12px] text-fg" style={PANEL_STYLE}>
          {status.text}
        </p>
      )}
    </div>
  );
}
