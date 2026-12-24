import { fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { DispatchProvider } from '../explore/ExploreContext';
import { laidOut } from './diagram.arbitrary';
import { toScene } from './scene';
import { SceneLayers } from './SceneLayers';
import type { Camera } from './useZoom';
import { CameraProvider } from './ViewportContext';

const calm = { active: false, nodes: new Map(), edges: new Map() };

it('clicking anywhere on a card selects it, except on its link, which only opens; either way the canvas behind hears nothing', () =>
  fc.assert(
    fc.property(laidOut(['architecture', 'dataflow']), fc.nat(50), (d, i) => {
      const dispatch = vi.fn();
      const behind = vi.fn();
      const { container, unmount } = render(
        <DispatchProvider value={dispatch}>
          <CameraProvider value={{} as Camera}>
            <div onClick={behind}>
              <SceneLayers scene={toScene(d)} emphasis={calm} selected={null} />
            </div>
          </CameraProvider>
        </DispatchProvider>,
      );
      const inside = [...container.querySelectorAll('.sm-card, .sm-card *')];
      for (const el of [inside[i % inside.length]!, ...container.querySelectorAll('.sm-card a, .sm-card a *')]) {
        dispatch.mockClear();
        fireEvent.click(el);
        const id = el.closest('.sm-card')!.getAttribute('data-card-id');
        expect(dispatch.mock.calls).toEqual(el.closest('a') ? [] : [[{ type: 'select', id }]]);
      }
      expect(behind).not.toHaveBeenCalled();
      unmount();
    }),
    { numRuns: 120 },
  ));
