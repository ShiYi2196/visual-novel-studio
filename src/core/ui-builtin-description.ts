import type { UiComponent } from './model';
import type { ComponentField } from './component-v2-schema';
import type { UiProperty } from './ui-properties';
import type { ProjectFormatVersion } from './project-format';
import type { UiComponentEventDefinition } from './ui-component-catalog';
import { uiClickStepsBuiltinType } from './ui-interaction-stack-schema';

export type UiBuiltinRenderRoute = 'text' | 'button' | 'image' | 'video' | 'spine' | 'container' | 'progress' | 'input' | 'collection' | 'context';
type UiBuiltinMountRoute = 'cornerBadge' | 'buttonSteps';
export type UiBuiltinPage = UiComponent['page'];

export interface UiBuiltinFieldDescription extends ComponentField {
  name: string;
  property?: UiProperty;
  path?: string;
  writable?: boolean;
  prefabPublic?: boolean;
  maxLength?: number;
}

export interface UiBuiltinComponentDescription {
  type: string;
  version: number;
  name: string;
  description: string;
  fields: Readonly<Record<string, UiBuiltinFieldDescription>>;
  events: readonly UiComponentEventDefinition[];
  allowedPages: readonly UiBuiltinPage[];
  allowedHostKinds?: readonly UiComponent['kind'][];
  attachable?: boolean;
  minimumProjectFormat: ProjectFormatVersion;
  editor: { route: UiBuiltinRenderRoute | UiBuiltinMountRoute };
  player: { route: UiBuiltinRenderRoute | UiBuiltinMountRoute };
}

export const uiBuiltinAllowedPages = ['main', 'say', 'choice', 'save', 'preferences', 'pause', 'voiceSettings', 'history', 'gallery', 'musicRoom', 'voiceCollection', 'chapterSelect', 'chapterTitle', 'messageBox', 'staff', 'keyboard', 'flowchart', 'gameOver', 'custom'] as const satisfies readonly UiBuiltinPage[];

export const uiBuiltinCornerBadge: UiBuiltinComponentDescription = {
  type: 'ui.cornerBadge', version: 1, name: '图标角标', description: '在文字、点击交互或图像的一角叠加小图标与可选短标签。',
  fields: {
    asset: { type: 'asset', name: '角标图片', description: '可留空；选择本作品的图片素材。', defaultValue: '', assetKind: 'image', writable: true, prefabPublic: true },
    label: { type: 'string', name: '短标签', description: '可留空；适合显示 NEW、数量或提示。', defaultValue: '', maxLength: 24, writable: true, prefabPublic: true },
    position: { type: 'enum', name: '角标位置', defaultValue: 'topRight', options: [
      { value: 'topRight', label: '右上' }, { value: 'topLeft', label: '左上' }, { value: 'bottomRight', label: '右下' }, { value: 'bottomLeft', label: '左下' },
    ], writable: true, prefabPublic: true },
    scale: { type: 'number', name: '角标尺寸', defaultValue: .22, min: .04, max: .5, step: .01, description: '相对于宿主较短边的比例。', writable: true, prefabPublic: true },
  },
  events: [], allowedPages: uiBuiltinAllowedPages, allowedHostKinds: ['text', 'button', 'image'], attachable: true, minimumProjectFormat: 23,
  editor: { route: 'cornerBadge' }, player: { route: 'cornerBadge' },
};

export const uiBuiltinClickSteps: UiBuiltinComponentDescription = {
  type: uiClickStepsBuiltinType, version: 1, name: '点击步骤', description: '在按钮功能区按顺序配置点击操作与弹窗结果。',
  fields: { plan: { type: 'string', name: '步骤方案' } },
  events: [], allowedPages: uiBuiltinAllowedPages, allowedHostKinds: ['button'], attachable: true, minimumProjectFormat: 25,
  editor: { route: 'buttonSteps' }, player: { route: 'buttonSteps' },
};

export const uiMountedBuiltinDescriptions: readonly UiBuiltinComponentDescription[] = [uiBuiltinCornerBadge, uiBuiltinClickSteps];
export const uiAttachableBuiltinDescriptions = uiMountedBuiltinDescriptions.filter(description => description.editor.route !== 'buttonSteps');

export function uiAttachedBuiltinDescription(type: string): UiBuiltinComponentDescription | undefined {
  return uiMountedBuiltinDescriptions.find(description => description.type === type);
}
