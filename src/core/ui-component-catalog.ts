import type { BlueprintNode, Project, UiComponent } from './model';
import type { ProjectFormatVersion } from './project-format';
import { playerPreferenceOptions } from './preferences';
import { silentUiSounds } from './ui-button-behavior-state';
import { uiButtonEvents, uiClickEventDescription, type UiButtonEvent } from './ui-button-events';
import { uiImageEvents, type UiImageEvent } from './ui-image';
import { uiVideoEvents, type UiVideoEvent } from './ui-video';
import { uiSpineEvents, type UiSpineEvent } from './ui-spine';

export interface UiComponentEventDefinition {
  id: string;
  label: string;
  description?: string;
  type: Extract<BlueprintNode['type'], 'eventClick' | 'eventButton' | 'eventValueChanged' | 'eventTextCommitted' | 'eventImage' | 'eventVideo' | 'eventSpine'>;
  trigger?: UiButtonEvent | UiImageEvent | UiVideoEvent | UiSpineEvent;
}

interface DefaultContext { project: Project; page: UiComponent['page']; peers: readonly UiComponent[] }
export interface UiComponentDefinition {
  name: string;
  version: 1;
  minimumProjectFormat: ProjectFormatVersion;
  requiredPage?: UiComponent['page'];
  parameterOutsideSettings?: boolean;
  singleton: boolean;
  nativePlaceholder: boolean;
  palette: 'ordinary' | 'system' | 'settings';
  asset?: 'image' | 'video' | 'spine';
  interactionSounds: boolean;
  preview: 'interactive' | 'representative';
  runtime: true;
  events: readonly UiComponentEventDefinition[];
  defaults: (context: DefaultContext) => Partial<UiComponent>;
}

const define = (name: string, fields: Partial<Omit<UiComponentDefinition, 'name'>> = {}): UiComponentDefinition => ({
  name, version: 1, minimumProjectFormat: 1, singleton: false, nativePlaceholder: false, palette: 'ordinary',
  interactionSounds: false, preview: 'interactive', runtime: true, events: [], defaults: () => ({}), ...fields,
});
const host = (name: string, page: UiComponent['page'], fields: Partial<UiComponentDefinition> = {}) => define(name, {
  requiredPage: page, singleton: true, nativePlaceholder: true, palette: 'system', preview: 'representative',
  defaults: () => ({ text: name, width: .7, height: .28 }), ...fields,
});
const mediaEvents = (family: 'image' | 'video' | 'spine', type: UiComponentEventDefinition['type'], names: Record<string, string>): UiComponentEventDefinition[] => Object.entries(names).map(([trigger, label]) => ({ id: family + ':' + trigger, label, type, trigger: trigger as UiComponentEventDefinition['trigger'] }));

export const uiComponentCatalog = {
  text: define('文字', { defaults: () => ({ text: '新的文字' }) }),
  button: define('按钮', { interactionSounds: true, events: [
    { id: 'click', label: '点击时', type: 'eventClick', description: uiClickEventDescription },
    ...Object.entries(uiButtonEvents).map(([trigger, event]): UiComponentEventDefinition => ({ id: 'button:' + trigger, label: event.name, description: event.description, type: 'eventButton', trigger: trigger as UiButtonEvent })),
  ], defaults: ({ page }) => ({ text: page === 'main' ? '开始游戏' : page === 'custom' ? '完成' : '返回', action: page === 'main' ? 'start' : 'return', style: { textColor: '#f5f7f7' } }) }),
  image: define('图像', { asset: 'image', events: mediaEvents('image', 'eventImage', uiImageEvents), defaults: () => ({ width: .3, height: .3 }) }),
  panel: define('布局容器', { defaults: () => ({ x: .2, y: .2, width: .6, height: .6 }) }),
  progress: define('进度条', { defaults: ({ project }) => ({ text: '进度条', x: .3, y: .5, width: .4, height: .035, value: .5, style: { background: '#283133', selectedBackground: project.ui.accent } }) }),
  spine: define('骨骼动画', { asset: 'spine', events: mediaEvents('spine', 'eventSpine', uiSpineEvents), defaults: ({ project }) => {
    const asset = project.assets.find(item => item.kind === 'spine');
    return { x: .2, y: .1, width: .6, height: .6, text: '骨骼动画', assetId: asset?.id, spine: { animation: asset?.spine?.animations[0]?.name, autoplay: true, loop: true, fit: 'contain' } };
  } }),
  video: define('循环视频', { asset: 'video', events: mediaEvents('video', 'eventVideo', uiVideoEvents), defaults: ({ project }) => ({ x: 0, y: 0, width: 1, height: 1, assetId: project.assets.find(asset => asset.kind === 'video')?.id }) }),
  choiceList: host('选项列表', 'choice', { nativePlaceholder: false, defaults: () => ({ x: .2, y: .3, width: .6, height: .4 }) }),
  saveSlots: host('存档槽', 'save', { nativePlaceholder: false, defaults: () => ({ x: .035, y: .21, width: .93, height: .72 }) }),
  preference: define('设置滑条', { palette: 'settings', parameterOutsideSettings: true, defaults: ({ peers }) => ({ x: .08, y: Math.min(.8, .25 + peers.filter(component => component.kind === 'preference').length * .1), width: .6, height: .1, preference: 'musicVolume' }) }),
  preferenceChoice: define('设置下拉菜单', { palette: 'settings', parameterOutsideSettings: true, defaults: () => ({ x: .3, y: .3, width: .25, height: .06, preference: 'windowSize', selector: { options: playerPreferenceOptions('windowSize') } }) }),
  pauseMenu: host('暂停菜单', 'pause'),
  historyList: host('历史列表', 'history', { interactionSounds: true }),
  galleryGrid: host('画廊网格', 'gallery'),
  musicTrackList: host('音乐列表', 'musicRoom', { interactionSounds: true }),
  voiceCollection: host('语音收藏列表', 'voiceCollection', { interactionSounds: true }),
  chapterList: host('章节列表', 'chapterSelect', { interactionSounds: true }),
  chapterTitle: host('章节标题', 'chapterTitle'),
  messageBox: host('确认对话框', 'messageBox', { nativePlaceholder: false, singleton: false }),
  staffRoll: host('制作人员名单', 'staff'),
  keyboard: host('虚拟键盘', 'keyboard'),
  flowchart: host('玩家剧情图', 'flowchart', { interactionSounds: true }),
  gameOver: host('游戏结束', 'gameOver'),
} satisfies Record<UiComponent['kind'], UiComponentDefinition>;

export const uiComponentKinds = Object.keys(uiComponentCatalog) as UiComponent['kind'][];
export const uiNativePageKinds = Object.fromEntries(uiComponentKinds.flatMap(kind => {
  const entry = uiComponentCatalog[kind];
  return entry.nativePlaceholder && entry.requiredPage ? [[entry.requiredPage, kind]] : [];
})) as Partial<Record<UiComponent['page'], UiComponent['kind']>>;
export const uiSingletonKinds: ReadonlySet<UiComponent['kind']> = new Set(uiComponentKinds.filter(kind => uiComponentCatalog[kind].singleton));

export function uiPaletteKinds(page: UiComponent['page']): UiComponent['kind'][] {
  return uiComponentKinds.filter(kind => {
    const entry = uiComponentCatalog[kind];
    return kind !== 'panel' && (entry.palette === 'ordinary' || entry.palette === 'system' && entry.requiredPage === page && kind !== 'messageBox');
  });
}

export function createUiComponent(project: Project, page: UiComponent['page'], kind: UiComponent['kind'], id: string, peers: readonly UiComponent[] = [], patch: Partial<UiComponent> = {}): UiComponent {
  const entry = uiComponentCatalog[kind];
  const component: UiComponent = { id, page, kind, text: '', x: .4, y: .4, width: .2, height: .08, ...(entry.interactionSounds ? silentUiSounds : {}), ...entry.defaults({ project, page, peers }), ...patch };
  if (kind === 'button' && !component.style?.textColor) component.style = { ...component.style, textColor: '#f5f7f7' };
  return component;
}

export const uiContentBindings = {
  title: { name: '作品名称', page: 'main' }, speaker: { name: '当前说话人', page: 'say' }, dialogue: { name: '当前对白', page: 'say' },
  tooltip: { name: '按钮悬停提示' }, confirmation: { name: '确认提示', page: 'messageBox' },
  minigameTitle: { name: '小游戏标题', page: 'custom' }, minigamePrompt: { name: '小游戏提示', page: 'custom' }, minigameStatus: { name: '小游戏状态', page: 'custom' },
} satisfies Record<NonNullable<UiComponent['binding']>, { name: string; page?: UiComponent['page'] }>;

export interface UiAttachedPartDefinition {
  name: string;
  componentKind: UiComponent['kind'];
  minimumProjectFormat: 2 | 12;
  description: string;
  keywords: string;
  input: boolean;
}
export const uiAttachedPartCatalog = {
  title: { name: '文字', componentKind: 'text', minimumProjectFormat: 2, description: '显示固定文字，或接收页面控制器、蓝图写入的文字。', keywords: '标题 文字 文本 字体 图片已含文字', input: false },
  icon: { name: '图像', componentKind: 'image', minimumProjectFormat: 2, description: '显示图片或纯色，可设置边框、圆角及交互状态。', keywords: '图像 图标 素材 图片 底图 底板 色块', input: false },
  button: { name: '交互', componentKind: 'button', minimumProjectFormat: 2, description: '添加点击、悬停和按下事件。', keywords: '交互 点击 按钮 蓝图', input: true },
  slider: { name: '音量滑条', componentKind: 'preference', minimumProjectFormat: 2, description: '控制玩家的音乐、音效等音量。', keywords: '滑条 来源 音量', input: true },
  progress: { name: '进度条', componentKind: 'progress', minimumProjectFormat: 12, description: '显示进度，可关联数值或由蓝图调整。', keywords: '进度 数值 填充 百分比', input: false },
  video: { name: '视频', componentKind: 'video', minimumProjectFormat: 12, description: '播放视频，可设置循环和加载封面。', keywords: '视频 影片 循环 封面', input: false },
  spine: { name: '骨骼动画', componentKind: 'spine', minimumProjectFormat: 12, description: '播放已导入的骨骼素材及动画。', keywords: '骨骼 动画 spine 皮肤', input: false },
  parameterControl: { name: '变量输入', componentKind: 'preference', minimumProjectFormat: 12, description: '按所选变量显示滑条、开关、文字输入或选项组。', keywords: '变量 参数 输入 开关 滑条 选项组', input: true },
} satisfies Record<NonNullable<UiComponent['templatePart']>, UiAttachedPartDefinition>;
export type UiPartKind = keyof typeof uiAttachedPartCatalog;
export const uiPartKinds = Object.keys(uiAttachedPartCatalog) as UiPartKind[];
export const uiPartNames = Object.fromEntries(uiPartKinds.map(kind => [kind, uiAttachedPartCatalog[kind].name])) as Record<UiPartKind, string>;
export const uiPartComponentKinds = Object.fromEntries(uiPartKinds.map(kind => [kind, uiAttachedPartCatalog[kind].componentKind])) as Record<UiPartKind, UiComponent['kind']>;
