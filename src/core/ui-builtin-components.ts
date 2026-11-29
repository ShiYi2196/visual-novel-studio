import type { Asset, Project, UiComponent } from './model';
import { componentFieldValueProblem, componentReferenceValueProblem } from './component-v2-contract';
import type { ComponentField, ComponentValue, BuiltinComponent } from './component-v2-schema';
import { uiComponentCatalog, type UiComponentEventDefinition } from './ui-component-catalog';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';
import type { ProjectFormatVersion } from './project-format';
import { uiMountedBuiltinDescriptions, uiBuiltinAllowedPages, uiBuiltinCornerBadge, type UiBuiltinComponentDescription, type UiBuiltinFieldDescription, type UiBuiltinRenderRoute } from './ui-builtin-description';

export { uiAttachableBuiltinDescriptions, uiBuiltinCornerBadge } from './ui-builtin-description';
export type { UiBuiltinComponentDescription, UiBuiltinFieldDescription, UiBuiltinPage, UiBuiltinRenderRoute } from './ui-builtin-description';

type UiBuiltinAdapterDescription = UiBuiltinComponentDescription & {
  editor: { route: UiBuiltinRenderRoute };
  player: { route: UiBuiltinRenderRoute };
};

const descriptions: Record<UiComponent['kind'], string> = {
  text: '在页面上显示文字或通过页面接口更新内容。', button: '接收玩家点击、悬停和键盘输入。', image: '显示图片、纯色或交互状态皮肤。',
  video: '播放本地视频素材，并报告播放器状态。', spine: '播放已导入的骨骼动画素材。', panel: '组织对象层级、布局和纯逻辑挂载。', progress: '显示可由蓝图更新的数值进度。',
  choiceList: '显示当前剧情节点提供的选项。', saveSlots: '显示可保存或读取的游戏存档。', preference: '调整指定玩家设置或作品变量。',
  preferenceChoice: '通过下拉选项调整玩家设置或作品变量。', pauseMenu: '显示游戏暂停菜单区域。', historyList: '显示游戏内对白历史。', galleryGrid: '显示可解锁图鉴内容。',
  musicTrackList: '显示可播放的音乐条目。', voiceCollection: '显示已解锁的语音条目。', chapterList: '显示可进入的章节。', chapterTitle: '显示剧情章节标题。',
  messageBox: '显示系统或作者定义的确认内容。', staffRoll: '显示制作人员名单。', keyboard: '为文字输入提供虚拟键盘。', flowchart: '显示玩家剧情进度图。', gameOver: '显示游戏结束后的操作。',
};
const renderRoutes: Record<UiComponent['kind'], UiBuiltinRenderRoute> = {
  text: 'text', button: 'button', image: 'image', video: 'video', spine: 'spine', panel: 'container', progress: 'progress',
  choiceList: 'collection', saveSlots: 'collection', preference: 'input', preferenceChoice: 'input', pauseMenu: 'collection', historyList: 'collection',
  galleryGrid: 'collection', musicTrackList: 'collection', voiceCollection: 'collection', chapterList: 'collection', chapterTitle: 'context',
  messageBox: 'context', staffRoll: 'collection', keyboard: 'context', flowchart: 'collection', gameOver: 'context',
};

function componentAssetKind(resource: Asset['kind'] | undefined): ComponentField['assetKind'] {
  switch (resource) {
    case 'image':
    case 'audio':
    case 'video':
    case 'font':
    case 'spine':
      return resource;
    default:
      return undefined;
  }
}

export function uiBuiltinPropertyField(property: UiProperty): UiBuiltinFieldDescription {
  const definition = uiProperties[property];
  const type: ComponentField['type'] = definition.resource ? 'asset' : definition.color ? 'color' : definition.options ? 'enum' : definition.type;
  return {
    type, name: definition.name, description: definition.description, defaultValue: definition.initial,
    ...(definition.min !== undefined ? { min: definition.min } : {}), ...(definition.max !== undefined ? { max: definition.max } : {}),
    ...(definition.options ? { options: Object.entries(definition.options).map(([value, label]) => ({ value, label })) } : {}),
    ...(componentAssetKind(definition.resource) ? { assetKind: componentAssetKind(definition.resource) } : {}), property,
    ...(definition.path.length ? { path: definition.path.join('.') } : {}), writable: definition.writable,
    prefabPublic: definition.writable && definition.path.length > 0,
  };
}

function describeUiBuiltinAdapter(kind: UiComponent['kind']): UiBuiltinAdapterDescription {
  const entry = uiComponentCatalog[kind];
  let fields: Readonly<Record<string, UiBuiltinFieldDescription>> | undefined;
  return {
    type: `ui.${kind}`, version: 1, name: entry.name, description: descriptions[kind],
    get fields() {
      fields ??= Object.fromEntries((Object.keys(uiProperties) as UiProperty[]).filter(property => uiPropertyApplies({ id: 'builtin', page: entry.requiredPage ?? 'custom', kind, text: '', x: 0, y: 0, width: 1, height: 1 }, property)).map(property => [property, uiBuiltinPropertyField(property)]));
      return fields;
    },
    events: entry.events, allowedPages: entry.requiredPage ? [entry.requiredPage] : uiBuiltinAllowedPages,
    minimumProjectFormat: entry.minimumProjectFormat,
    editor: { route: renderRoutes[kind] }, player: { route: renderRoutes[kind] },
  };
}

export const uiBuiltinAdapters = {
  text: describeUiBuiltinAdapter('text'),
  button: describeUiBuiltinAdapter('button'),
  image: describeUiBuiltinAdapter('image'),
  panel: describeUiBuiltinAdapter('panel'),
  progress: describeUiBuiltinAdapter('progress'),
  spine: describeUiBuiltinAdapter('spine'),
  video: describeUiBuiltinAdapter('video'),
  choiceList: describeUiBuiltinAdapter('choiceList'),
  saveSlots: describeUiBuiltinAdapter('saveSlots'),
  preference: describeUiBuiltinAdapter('preference'),
  preferenceChoice: describeUiBuiltinAdapter('preferenceChoice'),
  pauseMenu: describeUiBuiltinAdapter('pauseMenu'),
  historyList: describeUiBuiltinAdapter('historyList'),
  galleryGrid: describeUiBuiltinAdapter('galleryGrid'),
  musicTrackList: describeUiBuiltinAdapter('musicTrackList'),
  voiceCollection: describeUiBuiltinAdapter('voiceCollection'),
  chapterList: describeUiBuiltinAdapter('chapterList'),
  chapterTitle: describeUiBuiltinAdapter('chapterTitle'),
  messageBox: describeUiBuiltinAdapter('messageBox'),
  staffRoll: describeUiBuiltinAdapter('staffRoll'),
  keyboard: describeUiBuiltinAdapter('keyboard'),
  flowchart: describeUiBuiltinAdapter('flowchart'),
  gameOver: describeUiBuiltinAdapter('gameOver'),
} satisfies Readonly<Record<UiComponent['kind'], UiBuiltinAdapterDescription>>;

export const uiBuiltinComponentDescriptions: ReadonlyMap<string, UiBuiltinComponentDescription> = new Map([
  ...Object.values(uiBuiltinAdapters).map(description => [description.type, description] as const),
  ...uiMountedBuiltinDescriptions.map(description => [description.type, description] as const),
]);
export function uiBuiltinDescription(type: string): UiBuiltinComponentDescription | undefined {
  return uiBuiltinComponentDescriptions.get(type);
}

export function uiBuiltinAdapter(kind: UiComponent['kind']): UiBuiltinAdapterDescription {
  return uiBuiltinAdapters[kind];
}

export function uiBuiltinRenderRoute(kind: UiComponent['kind'], target: 'editor' | 'player'): UiBuiltinRenderRoute {
  return uiBuiltinAdapters[kind][target].route;
}

export function uiBuiltinDefaultFields(description: UiBuiltinComponentDescription): Record<string, ComponentValue> {
  return Object.fromEntries(Object.entries(description.fields).flatMap(([id, field]) => field.defaultValue === undefined ? [] : [[id, structuredClone(field.defaultValue)]])) as Record<string, ComponentValue>;
}

export function createUiBuiltinMount(description: UiBuiltinComponentDescription, id: string) {
  return { id, builtin: { type: description.type, version: description.version, fields: uiBuiltinDefaultFields(description) }, graphId: '', event: 'show' as const, inputs: {} };
}

export function uiBuiltinAcceptsHost(description: UiBuiltinComponentDescription, owner: UiComponent): boolean {
  return description.attachable === true && description.allowedPages.includes(owner.page)
    && (!description.allowedHostKinds || description.allowedHostKinds.includes(owner.kind))
    && !owner.objectRoot && !owner.stageDisplay && !owner.pageAudio && !owner.pageSound && !owner.dialogueIndicator;
}

export function uiBuiltinFieldProblem(project: Project, owner: UiComponent, mount: BuiltinComponent, pageComponents: readonly UiComponent[] = []): string | undefined {
  const description = uiBuiltinDescription(mount.type);
  if (!description) return `找不到内置组件描述“${mount.type}”。`;
  if (mount.version !== description.version) return `内置组件“${description.name}”需要版本 ${description.version}。`;
  if (!description.allowedPages.includes(owner.page)) return `内置组件“${description.name}”不支持此页面。`;
  if (!uiBuiltinAcceptsHost(description, owner)) return `内置组件“${description.name}”不支持此挂载对象。`;
  if ((owner.scriptBehaviors?.filter(behavior => behavior.builtin?.type === mount.type).length ?? 0) > 1) return `同一个挂载对象只能添加一个“${description.name}”。`;
  for (const key of Object.keys(mount.fields)) if (!Object.hasOwn(description.fields, key)) return `字段“${key}”不在内置组件“${description.name}”的描述中。`;
  if (description.editor.route === 'buttonSteps' && (typeof mount.fields.plan !== 'string' || !mount.fields.plan.trim())) return '点击步骤需要指定步骤方案。';
  for (const [id, field] of Object.entries(description.fields)) {
    const value = mount.fields[id] ?? field.defaultValue;
    if (value === undefined) continue;
    if (field.type === 'asset' && value === '') continue;
    const typeProblem = componentFieldValueProblem(field, value);
    if (typeProblem) return `字段“${field.name}”：${typeProblem}`;
    if (typeof value === 'string' && field.maxLength !== undefined && value.length > field.maxLength) return `字段“${field.name}”最多填写 ${field.maxLength} 个字符。`;
    const referenceProblem = componentReferenceValueProblem(project, pageComponents, field, value, owner);
    if (referenceProblem) return `字段“${field.name}”：${referenceProblem}`;
  }
}

export const uiCornerBadgeStyle = { background: '#d94d5c', color: '#ffffff', labelRatio: .34, minimumFontSize: 8, paddingX: 4, paddingY: 2, gap: 3 } as const;

export function uiCornerBadgeForHost(project: Project, owner: UiComponent, target: 'editor' | 'player') {
  const attachment = owner.scriptBehaviors?.find(behavior => behavior.builtin && uiBuiltinDescription(behavior.builtin.type)?.[target].route === 'cornerBadge');
  const mount = attachment?.builtin;
  if (!attachment || !mount || attachment.enabled === false || uiBuiltinFieldProblem(project, owner, mount)) return;
  const fields = { ...uiBuiltinDefaultFields(uiBuiltinCornerBadge), ...mount.fields };
  const asset = project.assets.find(asset => asset.id === fields.asset && asset.kind === 'image');
  const label = typeof fields.label === 'string' ? fields.label.replace(/\s+/g, ' ').trim() : '';
  if (!asset && !label) return;
  const position = String(fields.position);
  return { mountId: attachment.id, asset, label, ratio: Number(fields.scale), top: position.startsWith('top'), right: position.endsWith('Right') };
}

export { uiBuiltinReferenceFields } from './ui-builtin-references';

export function uiBuiltinPrefabPublicFields(component: UiComponent) {
  return (component.scriptBehaviors ?? []).flatMap(behavior => {
    const builtin = behavior.builtin, description = builtin && uiBuiltinDescription(builtin.type);
    if (!builtin || !description || builtin.version !== description.version || !uiBuiltinAcceptsHost(description, component)) return [];
    return Object.entries(description.fields).flatMap(([fieldId, field]) => {
      const path = `scriptBehaviors.${description.type}.fields.${fieldId.replaceAll('_', 'U')}`;
      return uiBuiltinPrefabPublicField(component, path) ? [{ fieldId, path, name: `${description.name} · ${field.name}`, field, value: builtin.fields[fieldId] ?? field.defaultValue }] : [];
    });
  });
}

export function uiBuiltinPrefabPublicField(component: UiComponent | undefined, path: string) {
  const match = /^scriptBehaviors\.([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*)\.fields\.([a-z][a-z0-9U]*)$/.exec(path);
  if (!component || !match) return;
  const [, type, encodedField] = match, fieldId = encodedField.replaceAll('U', '_');
  const description = uiBuiltinDescription(type);
  if (!description || !uiBuiltinAcceptsHost(description, component) || !Object.hasOwn(description.fields, fieldId)) return;
  const field = description.fields[fieldId];
  if (!field.prefabPublic || !field.writable || field.type === 'list' || field.type === 'uiTransform') return;
  const matches = component.scriptBehaviors?.filter(item => item.builtin?.type === type) ?? [];
  const behavior = matches[0], builtin = behavior?.builtin;
  if (matches.length !== 1 || !builtin || builtin.version !== description.version) return;
  return { behavior, builtin, description, fieldId, field, value: builtin.fields[fieldId] ?? field.defaultValue };
}
