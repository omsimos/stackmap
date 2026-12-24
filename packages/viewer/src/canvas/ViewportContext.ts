import { createContext, useContext } from 'react';
import type { Rect } from '@stackmap/core';
import type { Scene } from './scene';
import type { Camera, ViewportApi } from './useZoom';

function canvasContext<T>(hook: string) {
  const Context = createContext<T | null>(null);
  const useValue = (): T => {
    const value = useContext(Context);
    if (!value) throw new Error(`${hook} must be used inside DiagramCanvas`);
    return value;
  };
  return [Context.Provider, useValue] as const;
}

export const [ViewportProvider, useViewport] = canvasContext<ViewportApi>('useViewport');
// Separate from the viewport, which changes every pan/zoom frame: cards only need the (stable) camera.
export const [CameraProvider, useCamera] = canvasContext<Camera>('useCamera');
// Everything the diagram draws (cards, frames, edge routes), for exports; as stable as the scene.
export const [ContentProvider, useSceneContent] = canvasContext<Rect>('useSceneContent');
// The scene itself, for exports that need more than the frame (the video's flow animation).
export const [SceneProvider, useScene] = canvasContext<Scene>('useScene');
