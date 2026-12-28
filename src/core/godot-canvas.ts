import type { Project, UiButtonState, UiComponent } from './model';
import type { UiRectChange } from './ui-arrange';
import type { UiMotionPoseOverride } from './ui-animation-page-sampler';
import type { UiProperty } from './ui-properties';
import type { ManagedDesignSelection } from './ui-managed-list';
import { uiPlayerLayerSupported } from './ui-player-capabilities';

export const canvasCollections = new Set<UiComponent['kind']>([
  'choiceList', 'saveSlots', 'galleryGrid', 'historyList', 'musicTrackList', 'voiceCollection', 'chapterList',
]);

/** 设计器与主进程按页面实际使用的组件、系统内容决定是否提供取帧。 */
export function supportsCanvasPage(components: readonly UiComponent[], pageId?: string) {
  const hasSample = components.some(item => item.repeat || item.stageDisplay || canvasCollections.has(item.kind)
    || item.scriptBehaviors?.some(behavior => behavior.builtin?.list));
  if (pageId?.startsWith('ui:') && !hasSample && !(pageId === 'ui:messageBox' && components.length)) return false;
  return components.every(item => item.objectRoot || item.audioSource || canvasCollections.has(item.kind) || uiPlayerLayerSupported(item.kind, 'gamePage'));
}

interface CanvasRevision {
  sessionId: string;
  revision: number;
}

export interface GodotCanvasPageStamp extends CanvasRevision {
  kind?: 'page';
  pageId: string;
}

export interface GodotCanvasStoryStamp extends CanvasRevision {
  kind: 'story';
  targetId: string;
  lineId?: string;
  /** 从目标句或演出起点计时，单位为秒。 */
  time: number;
}

export type GodotCanvasStamp = GodotCanvasPageStamp | GodotCanvasStoryStamp;

export interface GodotCanvasPageRequest extends GodotCanvasPageStamp {
  /** 拖动期间沿用上一次提交的工程，只传临时变换。 */
  project?: Project;
  changes: readonly UiRectChange[];
  states: Record<string, UiButtonState>;
  preview?: {
    saveMode?: 'save' | 'load';
    filled?: boolean;
    message?: string;
    managed?: ManagedDesignSelection;
    /** 仅用于当前帧，撤回草稿时直接还原工程中的样式。 */
    colors?: readonly { id: string; property: UiProperty; value: string }[];
    tooltipId?: string;
    editingFlowId?: string;
    motion?: { time: number; poses: readonly UiMotionPoseOverride[] };
    stage?: { nodeId: string; lineId: string };
  };
}

/** 指针拖动只改变当前帧。场景实体使用作品像素，其他坐标相对于所属画布，旋转用度。 */
export type GodotStoryDraft = { x: number; y: number } & (
  | { kind: 'actor'; id: string; scale?: number }
  | { kind: 'scene'; id: string; children: string[]; rotation: number; scale: number }
  | { kind: 'visual'; rootId: string; instanceId: string; rotation: number; scaleX: number; scaleY: number }
  | { kind: 'emission'; rootId: string; instanceId: string; width: number; height: number }
  | { kind: 'text'; width: number }
);

export interface GodotCanvasStoryRequest extends GodotCanvasStoryStamp {
  project?: Project;
  /** 仅供互动预览。未指定时沿剧情路线，空字符串为无参考演出。 */
  referenceId?: string;
  draft?: GodotStoryDraft;
  /** 目标作者行中要执行的指令数。 */
  actionCount?: number;
  routeChoices: Record<string, string>;
  /** 静止定位时显示完整对白。 */
  completed?: boolean;
  /** 关联转场在目标演出内的开始时间，单位为秒。 */
  transitionAt?: number;
  visibility?: {
    background?: boolean;
    actors?: boolean;
    visualObjects?: boolean;
    hud?: boolean;
    interface?: boolean;
    /** 互动舞台由编辑器绘制热区，仍保留游戏中的提示面板。 */
    interactionHints?: boolean;
    /** 编辑器的 actorKey，包含同一角色的实例编号或旧实例名。 */
    hiddenActors?: readonly string[];
    /** 演出对象的 instanceId。 */
    hiddenVisualObjects?: readonly string[];
  };
}

export type GodotCanvasRequest = GodotCanvasPageRequest | GodotCanvasStoryRequest;

interface CanvasFrameData {
  width: number;
  height: number;
  pixels: Uint8Array;
  processId: number;
  updated: number;
  mounted: boolean;
  animated?: boolean;
}

export type GodotCanvasPageFrame = GodotCanvasPageStamp & CanvasFrameData;
export type GodotCanvasStoryFrame = GodotCanvasStoryStamp & CanvasFrameData;
export type GodotCanvasFrame = GodotCanvasPageFrame | GodotCanvasStoryFrame;
