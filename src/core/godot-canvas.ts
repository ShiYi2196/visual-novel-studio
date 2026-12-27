import type { Project, UiButtonState, UiComponent } from './model';
import type { UiRectChange } from './ui-arrange';
import { uiPlayerLayerSupported } from './ui-player-capabilities';

/** 设计器与主进程共用普通页面的准入条件。 */
export function supportsCanvasPage(components: readonly UiComponent[]) {
  return components.every(item => !item.stageDisplay && !item.repeat && !item.tableRepeat && item.kind !== 'video' && item.kind !== 'spine'
    && (item.objectRoot || item.audioSource || uiPlayerLayerSupported(item.kind, 'gamePage')));
}

export interface GodotCanvasStamp {
  sessionId: string;
  pageId: string;
  revision: number;
}

export interface GodotCanvasRequest extends GodotCanvasStamp {
  /** 拖动期间沿用上一次提交的工程，只传临时变换。 */
  project?: Project;
  changes: readonly UiRectChange[];
  states: Record<string, UiButtonState>;
}

export interface GodotCanvasFrame extends GodotCanvasStamp {
  width: number;
  height: number;
  pixels: Uint8Array;
  processId: number;
  updated: number;
  mounted: boolean;
}
