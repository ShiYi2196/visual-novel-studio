import { createContext, useCallback, useContext, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { GodotCanvasPageRequest } from '../core/godot-canvas';
import type { UiMotionContentBindings } from './UiMotionComponentContent';

interface DesignerMotionSlots {
  canvas: HTMLDivElement | null;
  inspector: HTMLDivElement | null;
  timeline: HTMLDivElement | null;
  surface: HTMLDivElement | null;
  markPainted(element: HTMLDivElement | null, godotReady?: boolean): void;
  nativeBackgroundOwner?: string;
  monitor: RefObject<HTMLDivElement | null>;
  scale: number;
  bindings: UiMotionContentBindings;
  preview?: GodotCanvasPageRequest['preview'];
}

const Slots = createContext<DesignerMotionSlots | undefined>(undefined);
export const UiDesignerMotionProvider = Slots.Provider;
export const useUiDesignerMotionSlots = () => useContext(Slots);

export function useUiDesignerMotionMounts() {
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [inspector, setInspector] = useState<HTMLDivElement | null>(null);
  const [timeline, setTimeline] = useState<HTMLDivElement | null>(null);
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [painted, setPainted] = useState<HTMLDivElement | null>(null);
  const [godotReady, setGodotReady] = useState(false);
  const markPainted = useCallback((element: HTMLDivElement | null, ready = false) => {
    setPainted(element);
    setGodotReady(ready);
  }, []);
  return { canvas, inspector, timeline, surface, setCanvas, setInspector, setTimeline, setSurface, painted, markPainted, godotReady };
}

export function UiDesignerMotionParts({ canvas, timeline, inspector, tools }: { canvas: ReactNode; timeline: ReactNode; inspector: ReactNode; tools?: ReactNode }) {
  const slots = useUiDesignerMotionSlots();
  if (!slots) return null;
  return <>{slots.canvas && createPortal(canvas, slots.canvas)}{slots.timeline && createPortal(timeline, slots.timeline)}{slots.inspector && createPortal(<>{tools}{inspector}</>, slots.inspector)}</>;
}
