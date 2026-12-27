import type { BlueprintNode, Project, UiComponent } from './model';
import type { UiBuiltinRenderRoute } from './ui-builtin-description';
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
  description: string;
  route: UiBuiltinRenderRoute;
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

type ComponentOptions = Partial<Omit<UiComponentDefinition, 'name' | 'description' | 'route'>>;
const define = (name: string, description: string, route: UiBuiltinRenderRoute, fields: ComponentOptions = {}): UiComponentDefinition => ({
  name, description, route, version: 1, minimumProjectFormat: 1, singleton: false, nativePlaceholder: false, palette: 'ordinary',
  interactionSounds: false, preview: 'interactive', runtime: true, events: [], defaults: () => ({}), ...fields,
});
const host = (name: string, description: string, route: 'context' | 'collection', page: UiComponent['page'], fields: ComponentOptions = {}) => define(name, description, route, {
  requiredPage: page, singleton: true, nativePlaceholder: true, palette: 'system', preview: 'representative',
  defaults: () => ({ text: name, width: .7, height: .28 }), ...fields,
});
const mediaEvents = (family: 'image' | 'video' | 'spine', type: UiComponentEventDefinition['type'], names: Record<string, string>): UiComponentEventDefinition[] => Object.entries(names).map(([trigger, label]) => ({ id: family + ':' + trigger, label, type, trigger: trigger as UiComponentEventDefinition['trigger'] }));

export const uiComponentCatalog = {
  text: define('文字', '在页面上显示文字或通过页面接口更新内容。', 'text', { defaults: () => ({ text: '新的文字' }) }),
  button: define('按钮', '接收玩家点击、悬停和键盘输入。', 'button', { interactionSounds: true, events: [
    { id: 'click', label: '点击时', type: 'eventClick', description: uiClickEventDescription },
    ...Object.entries(uiButtonEvents).map(([trigger, event]): UiComponentEventDefinition => ({ id: 'button:' + trigger, label: event.name, description: event.description, type: 'eventButton', trigger: trigger as UiButtonEvent })),
  ], defaults: ({ page }) => ({ text: page === 'main' ? '开始游戏' : page === 'custom' ? '完成' : '返回', action: page === 'main' ? 'start' : 'return', style: { textColor: '#f5f7f7' } }) }),
  image: define('图像', '显示图片、纯色或交互状态皮肤。', 'image', { asset: 'image', events: mediaEvents('image', 'eventImage', uiImageEvents), defaults: () => ({ width: .3, height: .3, imageMode: 'image' }) }),
  panel: define('布局容器', '组织对象层级、布局和纯逻辑挂载。', 'container', { defaults: () => ({ x: .2, y: .2, width: .6, height: .6 }) }),
  progress: define('进度条', '显示可由蓝图更新的数值进度。', 'progress', { defaults: ({ project }) => ({ text: '进度条', x: .3, y: .5, width: .4, height: .035, value: .5, style: { background: '#283133', selectedBackground: project.ui.accent } }) }),
  spine: define('骨骼动画', '播放已导入的骨骼动画素材。', 'spine', { asset: 'spine', events: mediaEvents('spine', 'eventSpine', uiSpineEvents), defaults: ({ project }) => {
    const asset = project.assets.find(item => item.kind === 'spine');
    return { x: .2, y: .1, width: .6, height: .6, text: '骨骼动画', assetId: asset?.id, spine: { animation: asset?.spine?.animations[0]?.name, autoplay: true, loop: true, fit: 'contain' } };
  } }),
  video: define('循环视频', '播放本地视频素材，并报告播放器状态。', 'video', { asset: 'video', events: mediaEvents('video', 'eventVideo', uiVideoEvents), defaults: ({ project }) => ({ x: 0, y: 0, width: 1, height: 1, assetId: project.assets.find(asset => asset.kind === 'video')?.id }) }),
  choiceList: host('选项列表', '显示当前剧情节点提供的选项。', 'collection', 'choice', { nativePlaceholder: false, defaults: () => ({ x: .2, y: .3, width: .6, height: .4 }) }),
  saveSlots: host('存档槽', '显示可保存或读取的游戏存档。', 'collection', 'save', { nativePlaceholder: false, defaults: () => ({ x: .035, y: .21, width: .93, height: .72 }) }),
  preference: define('设置滑条', '调整指定玩家设置或作品变量。', 'input', { palette: 'settings', parameterOutsideSettings: true, defaults: ({ peers }) => ({ x: .08, y: Math.min(.8, .25 + peers.filter(component => component.kind === 'preference').length * .1), width: .6, height: .1, preference: 'musicVolume' }) }),
  preferenceChoice: define('设置下拉菜单', '通过下拉选项调整玩家设置或作品变量。', 'input', { palette: 'settings', parameterOutsideSettings: true, defaults: () => ({ x: .3, y: .3, width: .25, height: .06, preference: 'windowSize', selector: { options: playerPreferenceOptions('windowSize') } }) }),
  pauseMenu: host('暂停菜单', '显示游戏暂停菜单区域。', 'collection', 'pause'),
  historyList: host('历史列表', '显示游戏内对白历史。', 'collection', 'history', { interactionSounds: true }),
  galleryGrid: host('画廊网格', '显示可解锁图鉴内容。', 'collection', 'gallery'),
  musicTrackList: host('音乐列表', '显示可播放的音乐条目。', 'collection', 'musicRoom', { interactionSounds: true }),
  voiceCollection: host('语音收藏列表', '显示已解锁的语音条目。', 'collection', 'voiceCollection', { interactionSounds: true }),
  chapterList: host('章节列表', '显示可进入的章节。', 'collection', 'chapterSelect', { interactionSounds: true }),
  chapterTitle: host('章节标题', '显示剧情章节标题。', 'context', 'chapterTitle'),
  messageBox: host('确认对话框', '显示系统或作者定义的确认内容。', 'context', 'messageBox', { nativePlaceholder: false, singleton: false }),
  staffRoll: host('制作人员名单', '显示制作人员名单。', 'collection', 'staff'),
  keyboard: host('虚拟键盘', '为文字输入提供虚拟键盘。', 'context', 'keyboard'),
  flowchart: host('玩家剧情图', '显示玩家剧情进度图。', 'collection', 'flowchart', { interactionSounds: true }),
  gameOver: host('游戏结束', '显示游戏结束后的操作。', 'context', 'gameOver'),
} satisfies Record<UiComponent['kind'], UiComponentDefinition>;

export const uiComponentKinds = Object.keys(uiComponentCatalog) as UiComponent['kind'][];
export const uiNativePageKinds = Object.fromEntries(uiComponentKinds.flatMap(kind => {
  const entry = uiComponentCatalog[kind];
  return entry.nativePlaceholder && entry.requiredPage ? [[entry.requiredPage, kind]] : [];
})) as Partial<Record<UiComponent['page'], UiComponent['kind']>>;
export const uiSingletonKinds: ReadonlySet<UiComponent['kind']> = new Set(uiComponentKinds.filter(kind => uiComponentCatalog[kind].singleton));

export function uiPaletteKinds(_page: UiComponent['page']): UiComponent['kind'][] {
  return uiComponentKinds.filter(kind => {
    const entry = uiComponentCatalog[kind];
    return kind !== 'panel' && (entry.palette === 'ordinary' || entry.palette === 'system' && kind !== 'messageBox');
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
