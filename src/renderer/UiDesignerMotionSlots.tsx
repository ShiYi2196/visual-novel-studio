import { createContext, useContext, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { UiMotionContentBindings } from './UiMotionComponentContent';

interface DesignerMotionSlots {
  canvas: HTMLDivElement | null;
  inspector: HTMLDivElement | null;
  timeline: HTMLDivElement | null;
  surface: HTMLDivElement | null;
  markPainted(element: HTMLDivElement | null): void;
  nativeBackgroundOwner?: string;
  monitor: RefObject<HTMLDivElement | null>;
  scale: number;
  bindings: UiMotionContentBindings;
}

const Slots = createContext<DesignerMotionSlots | undefined>(undefined);
export const UiDesignerMotionProvider = Slots.Provider;
export const useUiDesignerMotionSlots = () => useContext(Slots);

export function useUiDesignerMotionMounts() {
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [inspector, setInspector] = useState<HTMLDivElement | null>(null);
  const [timeline, setTimeline] = useState<HTMLDivElement | null>(null);
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [painted, markPainted] = useState<HTMLDivElement | null>(null);
  return { canvas, inspector, timeline, surface, setCanvas, setInspector, setTimeline, setSurface, painted, markPainted };
}

export function UiDesignerMotionParts({ canvas, timeline, inspector, tools }: { canvas: ReactNode; timeline: ReactNode; inspector: ReactNode; tools?: ReactNode }) {
  const slots = useUiDesignerMotionSlots();
  if (!slots) return null;
  return <>{slots.canvas && createPortal(canvas, slots.canvas)}{slots.timeline && createPortal(timeline, slots.timeline)}{slots.inspector && createPortal(<>{tools}{inspector}</>, slots.inspector)}</>;
}
