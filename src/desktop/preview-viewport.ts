import type { BrowserWindow, Screen } from 'electron';
import type { PreviewViewport } from '../core/bridge';

export const hiddenPreviewViewport: PreviewViewport = { x: 0, y: 0, width: 0, height: 0, visible: false };

export function readPreviewHost(window: BrowserWindow, screen: Screen) {
  const handle = window.getNativeWindowHandle();
  const [width, height] = window.getContentSize();
  return {
    parent: handle.length === 8 ? handle.readBigUInt64LE().toString() : String(handle.readUInt32LE()),
    width, height, visible: window.isVisible() && !window.isMinimized(),
    scaleFactor: screen.getDisplayMatching(window.getBounds()).scaleFactor, zoomFactor: window.webContents.getZoomFactor(),
  };
}

export type PreviewHostWindow = ReturnType<typeof readPreviewHost>;

export function checkedPreviewViewport(view: PreviewViewport): PreviewViewport | undefined {
  if (!view || ![view.x, view.y, view.width, view.height].every(Number.isFinite)) return;
  return { x: Math.max(0, view.x), y: Math.max(0, view.y), width: Math.max(0, view.width), height: Math.max(0, view.height), visible: view.visible === true };
}

export function physicalPreviewViewport(view: PreviewViewport, host: PreviewHostWindow, blocked: boolean): PreviewViewport {
  const pixels = (offset: number, limit: number) => Math.round(Math.min(offset * host.zoomFactor, limit) * host.scaleFactor);
  const left = pixels(view.x, host.width), top = pixels(view.y, host.height);
  const width = pixels(view.x + view.width, host.width) - left;
  const height = pixels(view.y + view.height, host.height) - top;
  return { x: left, y: top, width, height, visible: view.visible && !blocked && host.visible && width >= 20 && height >= 20 };
}
