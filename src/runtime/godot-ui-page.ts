import type { Diagnostic, Project, UiButtonState, UiComponent, UiSkin, VariableValue } from '../core/model';
import type { UiPixelRect } from '../core/ui-layout';
import { uiCaptionInset, uiComponentFontSize, uiPageBackgroundOpacity, uiSkinAsset, uiTextColor, uiTooltip } from '../core/ui';
import { projectGraphs } from '../core/project-resources';
import { uiBehaviorIsRouteOnly } from '../core/ui-behavior-definition';
import { resolveUiHierarchy, type UiHierarchyRow } from '../core/ui-hierarchy';
import { uiImageAsset, uiImagePaintsFill, uiImagePaintsPicture } from '../core/ui-image';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageControllerProjection, uiPageShowGraphIds } from '../core/ui-logic';
import { uiSpineEvents } from '../core/ui-spine';
import { uiVideoEvents } from '../core/ui-video';
import { uiButtonForegroundMember, uiHierarchyDepthLimit, uiObjectStateSources } from '../core/ui-object-projection';
import { uiCornerBadgeForHost, uiCornerBadgeStyle } from '../core/ui-builtin-components';
import type { BuiltinUiPage } from '../core/ui-page-catalog';
import { uiPageTheme } from '../core/ui-page-settings';
import { uiPage } from '../core/ui-pages';
import { uiTablePage } from '../core/ui-table-repeat';
import { uiPlaybackComponent, uiPlaybackLocations, uiPlayerLayerSupported, uiSupportsPlayback, type UiPlayerSurface } from '../core/ui-player-capabilities';
import { uiClickSound, uiHoverSound } from '../core/ui-sound';
import { godotUiAudioSources, type GodotUiAudioScope } from './godot-ui-audio';
import { godotLayoutFields, godotUiBindings, godotUiImageSources, godotUiVideoSources, type GodotUiBindings, type GodotUiScope, type GodotUiValue } from './godot-ui-bindings';
import { compileGodotLayout, visibleFrame, type Frame } from './godot-ui-frame';
import { godotButtonAction, godotButtonShortcut, type GodotButtonAction, type GodotUiAction, type GodotUiHandlers } from './godot-ui-button';
import type { GodotMediaRequest } from './godot-visuals';
import type { GodotNewGame } from './godot-new-game';
import { prepareGodotPanel } from './godot-panel';

type OpacitySource = { player: true } | { parameterId: string; factor: number; initial?: number } | { source: GodotUiValue };
export type { GodotUiAction } from './godot-ui-button';
export function godotPanelBackground(project: Project, pageId: string, role: BuiltinUiPage, requireMedia: GodotMediaRequest) {
  const theme = uiPageTheme(project, pageId);
  const builtin = pageId.startsWith('ui:');
  const settings = builtin ? theme.pages?.[role] : project.ui.customPages.find(item => item.id === pageId);
  const backgroundOpacity = builtin ? uiPageBackgroundOpacity(theme, role) : 1;
  const backgroundId = backgroundOpacity > 0 ? settings?.backgroundId : undefined;
  if (backgroundId) requireMedia(backgroundId, 'image');
  return { background: settings?.background ?? theme.background, backgroundId, backgroundOpacity };
}

export interface GodotUiLayer {
  tableRepeat?: { tableId: string; stride: number; fieldId?: string; list?: {
    ownerId: string; pageSize: number; filterFieldId?: string; bounds: UiPixelRect;
  } };
  tableControl?: UiComponent['tableControl'];
  id: string;
  kind: 'image' | 'panel' | 'text' | 'button' | 'progress' | 'spine' | 'video' | 'preference' | 'preferenceChoice' | 'staffRoll';
  frame: Frame;
  style: NonNullable<UiComponent['style']> & { fontSize: number; textColor: string };
  binding?: UiComponent['binding'];
  bindings?: GodotUiBindings;
  gates?: GodotUiValue[];
  opacity: OpacitySource[];
  text?: string;
  value?: number;
  prompt?: boolean;
  fitCaption?: boolean;
  thumbnail?: boolean;
  inset?: { x: number; y: number };
  assetId?: string;
  posterId?: string;
  loop?: boolean;
  videoEvents?: ReturnType<GodotUiHandlers['videoTriggers']>;
  spineEvents?: ReturnType<GodotUiHandlers['spineTriggers']>;
  borders?: UiSkin['borders'];
  brightness?: UiSkin['brightness'];
  states?: Partial<Record<UiButtonState, string>>;
  owner?: string;
  videoFallbackId?: string;
  actionOwner?: string;
  badge?: { mountId: string; assetId?: string; label: string; top: boolean; right: boolean; ratio: number; style: typeof uiCornerBadgeStyle; after?: string };
  button?: GodotButtonAction & { disabled: boolean; tooltip: string; shortcut?: string; hideText?: boolean; hoverSoundId?: string; clickSoundId?: string };
  spine?: UiComponent['spine'];
  spineIndex?: number;
  spineVariants?: { name: string; index: number }[];
}

export function godotUiSkin(skin: UiSkin | undefined, requireMedia: GodotMediaRequest, bindings: GodotUiBindings) {
  const states: Partial<Record<UiButtonState, string>> = {};
  const dynamicFallback = bindings.image || bindings.idleImage || bindings.hoverImage;
  for (const state of ['idle', 'hover', 'pressed', 'selected', 'disabled'] as const) {
    const image = dynamicFallback ? skin?.[state] : uiSkinAsset(skin, state);
    if (image) states[state] = image;
  }
  for (const image of new Set(Object.values(states))) if (image) requireMedia(image, 'image');
  return states;
}

function pageEventFields(project: Project, pageId: string, events: GodotUiHandlers | undefined, warn: (reason: string) => void, hud = false) {
  const declarations = events && !hud ? project.ui.pageVariables?.[pageId] : undefined;
  const pageDefaults = declarations?.length ? Object.fromEntries(declarations.map(variable => [variable.id, variable.initial])) : undefined;
  const properties = events?.properties(pageId);
  function fields(audio?: GodotUiAudioScope) {
    const controls = properties?.fields();
    const audioSources = audio && godotUiAudioSources(project, pageId, audio, controls?.audioControls, properties?.included);
    return { pageId, ...(!hud && { pageDefaults }), ...controls, ...(audioSources && { audioSources }),
      ...(!hud && events?.pageTriggers(pageId, warn)) };
  }
  function onShow() {
    const graphs = projectGraphs(project);
    const roots = uiPageShowGraphIds(project, pageId).filter(id => {
      const graph = graphs.find(item => item.id === id)!;
      return graph.script || graph.native || graph.nodes.some(node => node.type === 'event' && graph.links.some(link => link.fromNodeId === node.id));
    });
    if (!roots.length) return;
    if (!events) { warn('的页面显示蓝图暂不执行'); return; }
    try {
      const entries = events.bind(pageId, roots.map(graphId => ({ graphId })));
      return entries.length ? entries : undefined;
    }
    catch (error) { warn(`的显示事件已停用，${error instanceof Error ? error.message : String(error)}`); }
  }
  return { pageDefaults, fields, onShow, properties };
}

export function godotDefaultPageEvents(project: Project, pageId: string, events: GodotUiHandlers, warnings: Diagnostic[],
  requireMedia: GodotMediaRequest, values: Readonly<Record<string, VariableValue>>) {
  const page = uiPage(project, pageId);
  if (!page?.template || page.disabled) return;
  const { components } = uiPageControllerProjection(project, pageId);
  const audioOnly = components.some(item => item.audioSource) && components.every(item => item.audioSource || item.objectRoot);
  if (!audioOnly && uiPageTheme(project, pageId).pages?.[page.kind]?.layout === 'custom') return;
  const warn = (component: UiComponent | undefined, reason: string) => {
    const target = component ? '控件「' + (component.name || component.id) + '」' : '';
    if (warnings.length < 100) warnings.push({ severity: 'warning', code: `preview.godot.${page.kind}`,
      message: `页面「${page.name}」${target}${reason}。`, ui: { page: page.kind, componentId: component?.id } });
  };
  const runtime = pageEventFields(project, pageId, events, reason => warn(undefined, reason));
  const { compile } = godotUiBindings(project, pageId, values, warn, { pageDefaults: runtime.pageDefaults });
  const fields = runtime.fields({ components, requireMedia, warn,
    bindings: component => component.audioSource || component.propertyControls?.active ? compile(component) : undefined });
  const onShow = runtime.onShow();
  if (fields.timers || fields.keys || fields.audioSources || onShow) return { ...fields, onShow };
}

export function projectGodotPage(project: Project, pageId: string, purpose: UiPlayerSurface,
  requireMedia: GodotMediaRequest, warnings: Diagnostic[], values: Readonly<Record<string, VariableValue>> = {}, events?: GodotUiHandlers,
  projection = uiPageControllerProjection(project, pageId), scope: GodotUiScope & {
    designControls?: boolean;
    newGames?: GodotNewGame[];
    recordControls?: ReadonlyMap<string, 'previousPage' | 'nextPage' | 'musicStop' | 'voiceSample' | 'voiceSampleStop'>;
    eventProblem?: (component: UiComponent | undefined, reason: string) => void } = {}) {
  const page = uiPage(project, pageId);
  const theme = uiPageTheme(project, pageId);
  const { components, problems } = projection;
  const settings = purpose === 'preferences' || purpose === 'voiceSettings';
  const customPage = purpose === 'gamePage' && project.ui.customPages.find(item => item.id === pageId);
  const templates = customPage && uiTablePage(project, customPage, components).templates;
  const originals = new Map(components.map(item => [item.id, item]));
  const componentLocation = (component?: UiComponent) => page && ({ page: page.kind, componentId: component?.id,
    ...(!page.template ? { customPageId: pageId } : {}) });
  const warn = (component: UiComponent | undefined, reason: string) => {
    if (!page || warnings.length >= 100) return;
    const target = component ? `控件「${component.name || component.id}」` : '';
    warnings.push({ code: `preview.godot.${purpose === 'narration' ? 'choice' : purpose}`, severity: 'warning',
      message: `页面「${page.name}」${target}${reason.replace(/。+$/, '')}。`,
      ui: componentLocation(component) });
  };
  const eventProblem = scope.eventProblem ?? warn;
  const { pageDefaults, fields: pageFields, onShow, properties } = pageEventFields(project, pageId, events, reason => eventProblem(undefined, reason), purpose === 'hud');
  const { compile, compileCondition } = godotUiBindings(project, pageId, values, warn, { ...scope, pageDefaults: pageDefaults ?? scope.pageDefaults });
  const images = godotUiImageSources(project, values, scope.inputs);
  const videos = godotUiVideoSources(project, values, scope.inputs);
  const imageIds = new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
  const videoIds = new Set(project.assets.filter(asset => asset.kind === 'video').map(asset => asset.id));
  const sources = new Map<string, GodotUiBindings>();
  const visibility = new Map<string, GodotUiValue>();
  const graphs = projectGraphs(project);
  const routes = new Set(graphs.filter(uiBehaviorIsRouteOnly).map(graph => graph.id));
  const listPanel = purpose === 'records' || purpose === 'flowchart';
  const playback = !scope.row && uiSupportsPlayback(purpose) && (purpose !== 'flowchart'
    || components.some(item => item.kind === 'flowchart' && !item.objectRoot && item.list?.layout === 'flow'));
  const fields = () => pageFields(playback ? { components, requireMedia, warn,
    bindings: component => component.audioSource ? compile(component, purpose === 'hud') : sources.get(component.id) } : undefined);
  if (!playback && purpose !== 'narration') for (const component of components) {
    if (component.audioSource) warn(component, scope.row ? '的音源在重复行内无法播放，请移到行外' : '的音源在此页暂不支持播放，请改放到' + uiPlaybackLocations);
  }
  if (purpose !== 'narration' && !playback && components.some(component => uiPlaybackComponent(component.kind))) {
    for (const graph of graphs) {
      if (!uiGraphOnPage(project, graph, pageId)) continue;
      for (const node of graph.nodes) {
        if ((node.type !== 'eventSpine' && node.type !== 'eventVideo') || !uiEventInActiveInstance(project, node) || !graph.links.some(link => link.fromNodeId === node.id)) continue;
        const target = originals.get(String(node.properties.componentId));
        if (target?.kind !== (node.type === 'eventSpine' ? 'spine' : 'video')) continue;
        const failed = node.properties.trigger === 'failed';
        const event = target.kind === 'spine' ? failed ? uiSpineEvents.failed : uiSpineEvents.completed
          : failed ? uiVideoEvents.failed : uiVideoEvents.ended;
        warn(target, '的「' + event + '」仅支持' + uiPlaybackLocations + '，蓝图「' + graph.name + '」的此入口不会执行');
      }
    }
  }
  const layout = components.filter(component => !component.audioSource).map(component => {
    const bindings = compile(component, purpose === 'hud');
    if (purpose === 'hud' && component.visibleWhen) visibility.set(component.id, compileCondition(component, 'visible', component.visibleWhen));
    properties?.bindings(component, bindings);
    sources.set(component.id, bindings);
    if (component.scriptBehaviors?.some(behavior => behavior.enabled !== false && !behavior.builtin && behavior.event !== 'click' && !routes.has(behavior.graphId))) {
      warn(component, '的脚本行为暂不执行');
    }
    if (!bindings.visible && !bindings.active && !bindings.opacity && !bindings.enabled) return component;
    return { ...component, visible: bindings.visible && (component.propertyControls?.visible || !component.visibleWhen) ? true : component.visible,
      active: bindings.active ? true : component.active, disabled: bindings.enabled && (component.propertyControls?.enabled || 'override' in bindings.enabled) ? false : component.disabled,
      style: bindings.opacity ? { ...component.style, opacity: 1 } : component.style };
  });
  const rows = resolveUiHierarchy(layout, { viewport: project });
  const byId = new Map(rows.map(row => [row.component.id, row]));
  const plan = compileGodotLayout(pageId, layout, byId, sources, scope.forceLayout, visibility);
  const inputs = uiObjectStateSources(rows.map(row => row.component));
  const buttonObjects = new Map(components.filter(component => component.kind === 'button').map(component => [component.objectId ?? component.id, component.id]));
  function lineage(row: UiHierarchyRow) {
    const chain = [row];
    let parentId = row.component.parentId;
    while (parentId && chain.length <= uiHierarchyDepthLimit) {
      const parent = byId.get(parentId);
      if (!parent || chain.includes(parent)) break;
      chain.push(parent);
      parentId = parent.component.parentId;
    }
    return chain;
  }

  function placement(row: UiHierarchyRow) {
    const chain = lineage(row);
    // 重复行由 StageGamePage 复制并平移，运行时不再按模板 ID 布局，需保留原始裁剪。
    const repeated = templates && templates.has(row.component.id);
    const frame = visibleFrame(project, row, repeated ? undefined : plan.ids.get(row.component.id));
    if (!frame) return;
    const gates: GodotUiValue[] = [], opacity: OpacitySource[] = [];
    for (const part of chain) {
      const original = originals.get(part.component.id)!;
      const bindings = sources.get(original.id)!;
      if (bindings.visible) gates.push(bindings.visible);
      if (bindings.active) gates.push(bindings.active);
      const condition = visibility.get(original.id);
      if (condition) gates.push(condition);
      const alpha = bindings.opacity;
      if (alpha && 'base' in alpha && !alpha.override && alpha.base.kind === 'variable' && !alpha.modifiers?.length) {
        opacity.push({ parameterId: alpha.base.variableId, factor: 1, initial: Number(alpha.initial) });
      } else if (alpha) opacity.push({ source: alpha });
      if (original.style?.playerOpacity && !(alpha && 'base' in alpha && alpha.base.kind === 'preference' && alpha.base.key === 'dialogueOpacity')) {
        opacity.push({ player: true });
      }
    }
    return { frame, opacity, gates: gates.length ? gates : undefined };
  }

  function sounds(component: UiComponent) {
    const hoverSoundId = uiHoverSound(project, component, pageId), clickSoundId = uiClickSound(project, component, pageId);
    for (const sound of new Set([hoverSoundId, clickSoundId])) if (sound) requireMedia(sound, 'audio');
    return { hoverSoundId, clickSoundId };
  }

  function visualBindings(component: UiComponent) {
    const { active, visible, opacity, ...bindings } = sources.get(component.id)!;
    for (const key of Object.keys(godotLayoutFields) as (keyof typeof godotLayoutFields)[]) delete bindings[key];
    for (const imageId of images(bindings)) {
      if (imageIds.has(imageId)) requireMedia(imageId, 'image');
      else warn(component, `关联的图片「${imageId}」不可用，使用设计图片`);
    }
    for (const videoId of videos(bindings)) {
      if (videoIds.has(videoId)) requireMedia(videoId, 'video', componentLocation(component));
      else warn(component, '关联的视频「' + videoId + '」不可用，使用设计视频');
    }
    return bindings;
  }

  const buttonAction = godotButtonAction(project, pageId, components, eventProblem, requireMedia, events, scope.newGames, purpose === 'ending');

  function listButton(component: UiComponent, actions: ReadonlySet<GodotUiAction>, disabled: boolean): GodotButtonAction {
    if (disabled) return { action: 'unsupported' };
    return prepareGodotPanel(requireMedia, events, collect => {
      const compile = godotButtonAction(project, pageId, components, eventProblem, collect, events);
      const result = compile(component, actions, scope.recordControls?.get(component.id));
      return result.action === 'unsupported' ? undefined : result;
    }) ?? { action: 'unsupported' };
  }

  function layers(selected: UiHierarchyRow[], actions?: ReadonlySet<GodotUiAction>): GodotUiLayer[] {
    const result: GodotUiLayer[] = [];
    for (const row of selected) {
      const { component } = row;
      const { id, kind, style = {}, skin } = component;
      if (!row.visible || component.objectRoot || component.dialogueIndicator) continue;
      const chain = lineage(row);
      const actionOwner = chain.map(item => item.component.kind === 'button' ? item.component.id : buttonObjects.get(item.component.id)).find(id => !!id);
      if (!actions && actionOwner && (kind !== 'button' || purpose === 'narration')) continue;
      if (purpose === 'narration' && (component.binding === 'speaker' || component.binding === 'tooltip' || uiPlaybackComponent(kind))) continue;
      if (chain.slice(1).some(part => part.component.repeat)) continue;
      if (component.stageDisplay?.source === 'story' && (purpose === 'dialogue' || purpose === 'narration') && !component.repeat) {
        const stage = placement(row);
        const frame = stage?.frame;
        if (frame && !frame.layoutId && !stage.gates && !stage.opacity.length && frame.width === project.width && frame.height === project.height
          && frame.clip.width === frame.width && frame.clip.height === frame.height && frame.matrix.every((value, index) => value === [1, 0, 0, 1, 0, 0][index])) continue;
      }
      const setting = (settings || scope.designControls) && (kind === 'preference' || kind === 'preferenceChoice');
      const video = kind === 'video';
      if (!playback && uiPlaybackComponent(kind)) {
        warn(component, '在此页暂不支持播放，请改放到' + uiPlaybackLocations);
        continue;
      }
      if ((!setting && !uiPlayerLayerSupported(kind, purpose)) || component.repeat || component.stageDisplay || (kind === 'button' && !actions)) {
        warn(component, '暂不支持，Godot 将跳过此控件');
        continue;
      }
      const position = placement(row);
      if (!position) continue;
      const original = originals.get(id)!;
      const bindings = visualBindings(component);
      const content = original.propertyControls?.text?.stack?.base;
      const binding = content?.kind === 'content' && content.binding !== 'confirmation' ? content.binding : component.binding;
      if (binding && !['title', 'tooltip'].includes(binding) && !(['dialogue', 'narration'].includes(purpose) && ['dialogue', 'speaker'].includes(binding))) {
        warn(component, '缺少对应的页面内容，Godot 将跳过此控件');
        continue;
      }
      if (binding === 'dialogue' && purpose === 'dialogue') {
        for (const property of ['fontSize', 'textColor', 'align', 'text'] as const) {
          if (bindings[property]) warn(component, `的正文 ${property} 由逐句排版接管，使用台词样式`);
          delete bindings[property];
        }
      }
      const owner = component.inheritState && kind !== 'button' ? inputs.get(id)?.id ?? actionOwner : undefined;
      const text = binding === 'title' ? project.name : component.text;
      const fontAssetId = style.fontAssetId ?? theme.fontAssetId;
      const fontSize = uiComponentFontSize(component, theme, project.width, project.height);
      if (fontAssetId && (setting || kind === 'text' || kind === 'button' && !skin?.hideText)) requireMedia(fontAssetId, 'font');
      const image = kind === 'image';
      const thumbnail = image && component.recordImage === 'thumbnail' && (scope.row === 'saveSlots' || scope.row === 'galleryEntries');
      const videoBinding = video && bindings.video && 'base' in bindings.video ? bindings.video : undefined;
      const requestedVideo = videoBinding && typeof videoBinding.initial === 'string' ? videoBinding.initial : undefined;
      const videoFallbackId = videoBinding && component.assetParameterId && !component.propertyControls?.video ? component.assetId : undefined;
      const videoAssetId = videoBinding ? (requestedVideo && videoIds.has(requestedVideo) ? requestedVideo : videoFallbackId) : component.assetId;
      const assetId = thumbnail ? undefined : image ? uiImageAsset(component) : video ? videoAssetId : kind === 'spine' ? component.assetId : skin?.idle ?? (kind === 'button' ? component.assetId : undefined);
      const hasStates = !uiPlaybackComponent(kind) && !thumbnail && !!(kind === 'button' || owner) && (!image || uiImagePaintsPicture(component));
      const states = hasStates ? godotUiSkin({ ...skin, idle: assetId || undefined }, requireMedia, bindings) : undefined;
      if (!states && assetId && kind !== 'spine' && !video) requireMedia(assetId, 'image');
      const background = image && !uiImagePaintsFill(component) ? undefined : style.background;
      const imageFit = image ? style.imageFit ?? 'contain' : skin?.fit ?? 'stretch';
      const layer: GodotUiLayer = { id, kind: kind as GodotUiLayer['kind'], ...position, binding, text, owner, states, actionOwner,
        ...(videoFallbackId !== undefined && { videoFallbackId }),
        assetId: assetId || undefined, borders: skin?.borders, brightness: skin?.brightness, inset: uiCaptionInset(component),
        bindings: Object.keys(bindings).length ? bindings : undefined,
        style: { ...style, background, imageFit, fontAssetId, fontSize, textColor: uiTextColor(component, theme, 'idle'),
          align: style.align ?? (kind === 'button' ? 'center' : undefined) } };
      const template = templates && templates.get(id);
      if (template) {
        const owner = byId.get(template.owner.id);
        const repeat = template.owner.tableRepeat;
        const height = owner?.geometry?.height ?? template.owner.height * project.height;
        const stride = (repeat?.pageSize && owner?.geometry ? owner.geometry.bounds.height : height) + (repeat?.gap ?? 0);
        layer.tableRepeat = { tableId: template.table.id, stride, fieldId: template.fields.get(id)?.id };
        if (repeat?.pageSize && owner?.geometry) {
          // 同一行的每个组件按对象整体计算可见行数，避免翻页跳过画面外的记录。
          const { bounds, clipPolygons } = owner.geometry;
          const bottom = Math.min(project.height, ...clipPolygons.map(polygon => Math.max(...polygon.map(point => point.y))));
          const extra = stride > 0 ? Math.floor((bottom - bounds.y - bounds.height + 1e-6) / stride) : 0;
          const pageSize = Math.min(repeat.pageSize, 1 + Math.max(0, extra));
          layer.tableRepeat.list = { ownerId: template.owner.id, pageSize, filterFieldId: repeat.filterFieldId, bounds };
        }
      }
      if (customPage && original.tableControl) layer.tableControl = original.tableControl;
      if (thumbnail) layer.thumbnail = true;
      if (video) {
        const source = purpose === 'gamePage' ? undefined : componentLocation(component);
        if (assetId) requireMedia(assetId, 'video', source);
        if (!assetId) {
          warn(component, component.posterId ? '未指定视频素材，仅显示封面' : '未指定视频素材，Godot 将跳过此控件');
          if (!component.posterId) continue;
        }
        if (component.posterId) {
          requireMedia(component.posterId, 'image', source);
          layer.posterId = component.posterId;
        }
        layer.loop = component.loop ?? true;
        if (assetId) layer.videoEvents = events?.videoTriggers(pageId, id, reason => warn(component, reason));
        layer.style.imageFit = style.imageFit === 'contain' || style.imageFit === 'cover' ? style.imageFit : 'stretch';
        if (style.imageFit === 'nineSlice') warn(component, '的视频不支持九宫格缩放，改用拉伸铺满');
      }
      if (kind === 'progress') layer.value = component.value ?? 0;
      if (kind === 'spine') {
        if (!assetId) { warn(component, '未指定骨骼素材，Godot 将跳过此控件'); continue; }
        layer.spine = component.spine;
        layer.spineEvents = events?.spineTriggers(pageId, id, reason => warn(component, reason));
      }
      if (kind === 'button' && actions) {
        const rowAction = scope.row === 'choices' ? 'choiceRow' : 'recordRow';
        const answer = scope.dialogResults?.get(id);
        const recordControl = scope.recordControls?.get(id);
        const action: GodotButtonAction = listPanel && events ? listButton(original, actions, row.state === 'disabled')
          : recordControl && actions.has(recordControl) ? { action: recordControl }
          : answer ? { action: `dialogResult:${answer}` } : scope.row && original.recordAction === 'activate' && actions.has(rowAction)
          ? { action: rowAction } : settings && original.disabled && !original.action && !original.scriptBehaviors?.length
            ? { action: 'unsupported' } : buttonAction(original, actions, layer.tableControl && 'tableControl');
        const shortcut = godotButtonShortcut(original, warn);
        const tooltip = uiTooltip(shortcut ? original : { ...original, shortcut: undefined });
        const unsupported = listPanel && action.action === 'unsupported';
        layer.button = { ...action, shortcut, disabled: row.state === 'disabled' || unsupported,
          tooltip: action.action === rowAction ? tooltip : tooltip || text || component.name || id,
          hideText: skin?.hideText, ...(unsupported ? {} : sounds(original)) };
      }
      if (purpose === 'narration' && binding === 'dialogue') layer.prompt = true;
      const badge = original.scriptBehaviors?.length && uiCornerBadgeForHost(project, original, 'player');
      if (badge) {
        const { asset, ...fields } = badge;
        if (asset) requireMedia(asset.id, 'image');
        layer.badge = { ...fields, assetId: asset?.id, style: uiCornerBadgeStyle };
      }
      result.push(layer);
    }
    for (const [index, layer] of result.entries()) {
      if (!layer.badge || layer.kind !== 'button') continue;
      const host = byId.get(layer.id)!.component;
      for (let next = index + 1; next < result.length && uiButtonForegroundMember(host, byId.get(result[next].id)?.component); next++) {
        layer.badge.after = result[next].id;
      }
    }
    return result;
  }
  function hostedPage<Content extends object>(id: string, actions: ReadonlySet<GodotUiAction>, mount: (component: UiComponent, frame: Frame) => Content) {
    const index = rows.findIndex(row => row.component.id === id);
    const row = rows[index];
    if (!row || row.state === 'disabled') return;
    const position = placement(row);
    if (!position || position.frame.layoutId && !visibleFrame(project, row)) return;
    const { component } = row;
    const slot = { id, kind: component.kind, ...position, style: { opacity: component.style?.opacity ?? 1 },
      ...mount(component, position.frame) };
    return { pageId, layout: plan.layout, width: project.width, height: project.height,
      layers: [...layers(rows.slice(0, index), actions), slot, ...layers(rows.slice(index + 1), actions)] };
  }

  return { components, problems, theme, rows, layout: plan.layout, placement, layers, hostedPage, visualBindings, sounds, warn, onShow, fields };
}
