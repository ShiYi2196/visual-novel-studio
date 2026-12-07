import type { UiComponent } from './model';
import type { ComponentField } from './component-v2-schema';
import type { UiProperty } from './ui-properties';
import type { ProjectFormatVersion } from './project-format';
import type { UiComponentEventDefinition } from './ui-component-catalog';
import { uiClickStepsBuiltinType } from './ui-interaction-stack-schema';
import { managedListNames, managedListTypes, type ManagedListKind } from './ui-managed-list-schema';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { uiScrollbarColors, uiScrollbarStates, uiScrollbarType } from './ui-scrollbar';

export type UiBuiltinRenderRoute = 'text' | 'button' | 'image' | 'video' | 'spine' | 'container' | 'progress' | 'input' | 'collection' | 'context';
type UiBuiltinMountRoute = 'cornerBadge' | 'buttonSteps' | 'scrollbar';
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

export const uiSystemPresenter: UiBuiltinComponentDescription = {
  type: 'systemPresenter', version: 1, name: '系统呈现',
  description: '为自定义页面接入系统数据和操作。可生成配套对象，也可选择同页已有的文字、列表或按钮。',
  fields: { role: { type: 'enum', name: '呈现用途', description: '页面可以有多种呈现用途。选择手动接线时，在「系统呈现接线」中为每个槽位指定目标。', defaultValue: 'say', options: [
    { value: 'main', label: '标题' }, { value: 'say', label: '对白' }, { value: 'choice', label: '选项' }, { value: 'save', label: '存读档' },
    { value: 'preferences', label: '设置' }, { value: 'voiceSettings', label: '角色音量' }, { value: 'pause', label: '暂停菜单' }, { value: 'history', label: '对话历史' },
    { value: 'gallery', label: '画廊' }, { value: 'musicRoom', label: '音乐室' }, { value: 'voiceCollection', label: '语音收藏' }, { value: 'chapterSelect', label: '章节选择（旧用途）' },
    { value: 'chapterTitle', label: '章节标题（旧宿主）' }, { value: 'messageBox', label: '确认对话框' }, { value: 'staff', label: '制作人员' }, { value: 'keyboard', label: '虚拟键盘' },
    { value: 'flowchart', label: '剧情流程图' }, { value: 'gameOver', label: '游戏结束' },
  ].filter(option => !builtinUiPages[option.value as BuiltinUiPage].authoringRetired) } },
  events: [], allowedPages: ['custom'], allowedHostKinds: ['panel'], attachable: true, minimumProjectFormat: 28,
  editor: { route: 'context' }, player: { route: 'context' },
};

const listSummaries = { voice: '管理角色名单，指定行预制体的名称文字、音量滑条和试听按钮。', gallery: '管理图片与差分，使用可编辑的缩略图行和大图查看器。', music: '管理曲目、试听和解锁，使用可编辑的曲目行。' };
const listDescriptions: UiBuiltinComponentDescription[] = (Object.keys(managedListTypes) as ManagedListKind[]).map(kind => ({
  type: managedListTypes[kind], version: 1, name: managedListNames[kind], description: listSummaries[kind], fields: {}, events: [],
  allowedPages: uiBuiltinAllowedPages, allowedHostKinds: ['panel'], attachable: true, minimumProjectFormat: 32, editor: { route: 'collection' }, player: { route: 'collection' },
}));
const scrollbarStateNames = { idle: '普通', hover: '悬停', pressed: '按住', disabled: '禁用' };
export const uiBuiltinScrollbar: UiBuiltinComponentDescription = {
  type: uiScrollbarType, version: 1, name: '滚动条', description: '拖动滚动视口，滑块长度随可见范围自动变化。',
  fields: {
    orientation: { type: 'enum', name: '滚动方向', defaultValue: 'vertical', options: [{ value: 'vertical', label: '竖向' }, { value: 'horizontal', label: '横向' }], writable: true },
    target: { type: 'component', name: '滚动目标', writable: true },
    track_color: { type: 'color', name: '轨道颜色', defaultValue: uiScrollbarColors.track, writable: true, prefabPublic: true },
    track_image: { type: 'asset', name: '轨道图片', assetKind: 'image', writable: true, prefabPublic: true },
    track_thickness: { type: 'number', name: '轨道厚度 px', min: 1, defaultValue: 8, writable: true, prefabPublic: true },
    fit: { type: 'enum', name: '滑块图片缩放', defaultValue: 'stretch', options: [{ value: 'stretch', label: '拉伸' }, { value: 'nineSlice', label: '九宫格' }, { value: 'contain', label: '完整显示' }], writable: true },
    border: { type: 'number', name: '九宫格边距 px', min: 0, defaultValue: 12, visibleWhen: { fieldId: 'fit', equals: 'nineSlice' }, writable: true },
    ...Object.fromEntries(uiScrollbarStates.flatMap(state => [
      [`${state}_color`, { type: 'color', name: `滑块${scrollbarStateNames[state]}颜色`, defaultValue: uiScrollbarColors[state], writable: true, prefabPublic: true }],
      [`${state}_image`, { type: 'asset', name: `滑块${scrollbarStateNames[state]}图片`, assetKind: 'image', writable: true, prefabPublic: true }],
    ])),
  },
  events: [], allowedPages: uiBuiltinAllowedPages, allowedHostKinds: ['panel'], attachable: true, minimumProjectFormat: 34,
  editor: { route: 'scrollbar' }, player: { route: 'scrollbar' },
};
export const uiMountedBuiltinDescriptions: readonly UiBuiltinComponentDescription[] = [uiBuiltinCornerBadge, uiBuiltinClickSteps, uiSystemPresenter, uiBuiltinScrollbar, ...listDescriptions];
export const uiAttachableBuiltinDescriptions = uiMountedBuiltinDescriptions.filter(description => description.editor.route !== 'buttonSteps');

export function uiAttachedBuiltinDescription(type: string): UiBuiltinComponentDescription | undefined {
  return uiMountedBuiltinDescriptions.find(description => description.type === type);
}
