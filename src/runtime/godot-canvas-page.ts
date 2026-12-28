import type { Project, UiComponent } from '../core/model';
import { canvasCollections, supportsCanvasPage, type GodotCanvasPageRequest } from '../core/godot-canvas';
import { dataTableProblems, referencedDataTables } from '../core/data-table';
import { linePlaybackPlan, linePreviewSnapshot } from '../core/line-preview';
import { applyUiRectChanges } from '../core/ui-arrange';
import { uiAnimationProperties } from '../core/ui-animation';
import { applyUiPropertySnapshot, uiProperties } from '../core/ui-properties';
import { confirmationMessageInputId } from '../core/ui-confirmation';
import { resolveUiDesignControllerPage } from '../core/ui-design-page-preview';
import { uiSubtreeIds } from '../core/ui-hierarchy';
import { uiPageComponents } from '../core/ui-logic';
import { managedListDesign } from '../core/ui-managed-list';
import { confirmationMessageReceiver } from '../core/ui-native-confirmation';
import { uiPage, type UiPageDescriptor } from '../core/ui-pages';
import { uiPreviewStoryLine, uiPreviewStorySample } from '../core/ui-preview-game-data';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { uiTablePage } from '../core/ui-table-repeat';
import { uiPageInputValues, uiPageInterface, uiPageParameterDefault } from '../core/ui-page-interface';
import { resolveUiPageOpening } from '../core/ui-page-opening';
import { canvasCollection, sampleRecords } from './godot-canvas-lists';
import { canvasSystemWidgets } from './godot-canvas-system';
import { projectDataTables } from './godot-data-tables';
import { godotHudProjection } from './godot-hud';
import { projectGodotPage, type GodotUiAction } from './godot-ui-page';
import { prepareRepeatRow, repeatRowProjection } from './godot-ui-repeat';
import type { GodotMediaRequest } from './godot-visuals';

const actions = new Set<GodotUiAction>(['return', 'close']);
type Preview = NonNullable<GodotCanvasPageRequest['preview']>;

/** 姿势与试色是设计器的短期覆盖值。先改局部属性，再由游戏的布局解析父级变换、裁切与透明度。 */
function previewComponents(components: UiComponent[], { motion, colors, tooltipId }: Preview) {
  if (!motion?.poses.length && !colors?.length && !tooltipId) return components;
  const poses = new Map(motion?.poses.map(pose => [pose.componentId, pose.values]));
  const swatches = new Map(colors?.map(color => [color.id, color]));
  return components.map(item => {
    const pose = poses.get(item.id), color = swatches.get(item.id);
    const tooltip = tooltipId === item.id && item.binding === 'tooltip';
    if (!pose && !color && !tooltip) return item;
    const copy = { ...item, style: item.style && { ...item.style }, layout: item.layout && { ...item.layout } };
    if (item.propertyControls) copy.propertyControls = { ...item.propertyControls };
    if (pose) for (const property of uiAnimationProperties) {
      const value = pose[property];
      if (value === undefined) continue;
      delete copy.propertyControls?.[property];
      applyUiPropertySnapshot(copy, property, value);
    }
    if (color && uiProperties[color.property].color) {
      if (item.slider) copy.slider = { ...item.slider };
      if (item.imageEffects) copy.imageEffects = { ...item.imageEffects };
      applyUiPropertySnapshot(copy, color.property, color.value);
    }
    if (tooltip) applyUiPropertySnapshot(copy, 'text', '按钮悬停提示');
    return copy;
  });
}

function withChanges(source: Project, page: UiPageDescriptor, changes: GodotCanvasPageRequest['changes']) {
  if (!changes.length) return source;
  const ui = { ...source.ui };
  const copy = <T extends { components: UiComponent[] }>(item: T) => ({ ...item, components: item.components.map(part => ({ ...part })) });
  if (!page.template) ui.customPages = ui.customPages.map(item => item.id === page.id ? copy(item) : item);
  else if (ui.activeInstanceId) ui.instances = ui.instances?.map(item => item.id === ui.activeInstanceId ? copy(item) : item);
  else ui.components = copy(ui).components;
  const project = { ...source, ui };
  applyUiRectChanges(project, { page: page.kind, ownerId: page.template ? ui.activeInstanceId : page.id }, changes);
  return project;
}

function stageSample(project: Project, display: UiComponent, selection: Preview['stage']) {
  const selected = selection && project.nodes.find(node => node.id === selection?.nodeId);
  if (!selected || selected.kind !== 'passage' || !selected.lines.some(line => line.id === selection?.lineId)) {
    const first = uiPreviewStoryLine(project);
    const passage = project.nodes.find(node => node.kind === 'passage' && node.lines.length);
    selection = first ? { nodeId: first.nodeId, lineId: first.line.id }
      : passage?.kind === 'passage' ? { nodeId: passage.id, lineId: passage.lines[0].id } : undefined;
  }
  if (!selection) return;
  const snapshot = linePreviewSnapshot(project, selection);
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  return { id: display.id, fit: display.stageDisplay!.fit, targetId: selection.nodeId, lineId: selection.lineId,
    time: Math.max(plan.until, plan.dialogueAt) / 1000 };
}

export function compileCanvasPage(source: Project, { pageId, changes, preview = {} }: Pick<GodotCanvasPageRequest, 'pageId' | 'changes' | 'preview'>) {
  const descriptor = uiPage(source, pageId);
  if (!descriptor) throw new Error('此页面需要使用设计画布。');
  const project = withChanges(source, descriptor, changes);
  const page = project.ui.customPages.find(item => item.id === pageId);
  const hud = project.gameRuntime?.pageId === pageId;
  // 系统页保留设计器的原生底图、菜单和参考层，Godot 只绘制作者的对象。
  const opening = resolveUiPageOpening(project, pageId, hud || descriptor.template ? { presentation: 'overlay' } : undefined);
  const ports = uiPageInterface(project, pageId)?.inputs ?? [];
  const messageId = preview.message !== undefined && !hud ? confirmationMessageInputId(project, pageId) : undefined;
  const supplied = Object.fromEntries(ports.map(port => [port.id, port.id === messageId && port.dataType === 'string'
    ? preview.message! : uiPageParameterDefault(port)]));
  const inputs = uiPageInputValues(project, pageId, supplied);
  if (messageId && !Object.hasOwn(inputs, messageId)) inputs[messageId] = preview.message!;
  const variables = Object.fromEntries(project.variables.map(item => [item.id, item.initial]));
  const pageDefaults = Object.fromEntries((project.ui.pageVariables?.[pageId] ?? []).map(item => [item.id, item.initial]));
  const media = new Map<string, 'font' | 'image' | 'video'>();
  const requireMedia: GodotMediaRequest = (id, kind) => {
    if (kind !== 'audio') media.set(id, kind);
  };
  const authored = previewComponents(uiPageComponents(project, pageId), preview);
  const controller = resolveUiDesignControllerPage(project, authored, pageId);
  if (!supportsCanvasPage(controller.components, pageId)) throw new Error('此页面需要使用设计画布。');
  const managed = managedListDesign(project, authored, preview.managed);
  if (controller.problems.length) throw new Error(controller.problems[0].message);
  const tablePage = page && uiTablePage(project, page, controller.components);
  if (tablePage?.problems.length) throw new Error(tablePage.problems[0].message);
  const used = new Set(tablePage && [...tablePage.templates.values()].map(template => template.table.id));
  const tables = referencedDataTables(project.dataTables, used);
  const errors = dataTableProblems({ assets: project.assets, dataTables: tables });
  if (errors.length) throw new Error(errors[0].message);
  const dataTables = projectDataTables(tables, requireMedia);
  const mode = descriptor.kind === 'save' ? preview.saveMode ?? 'save' : undefined;
  const omitted = mode && uiSubtreeIds(controller.components, controller.components.filter(item => item.saveMode && item.saveMode !== mode).map(item => item.id));
  const story = uiPreviewStorySample(project);
  const display = controller.components.find(isUiStageDisplayActive);
  const samples = controller.components.filter(item => !omitted || !omitted.has(item.id)).map(item => {
    if (item === display) return { ...item, stageDisplay: undefined };
    const sample = managed.get(item.id);
    if (sample) {
      const copy = { ...item, visible: sample.visible && item.visible !== false };
      if (sample.text !== undefined) copy.text = sample.text;
      if (sample.image !== undefined) copy.assetId = sample.image ?? undefined;
      if (sample.scrollY !== undefined) copy.layout = { ...copy.layout, version: 1, scrollY: sample.scrollY };
      return copy;
    }
    const text = item.binding === 'confirmation' ? preview.message : item.binding === 'speaker' ? story.speaker ?? ''
      : item.binding === 'dialogue' ? story.dialogue : undefined;
    return text === undefined ? item : { ...item, binding: undefined, text };
  });
  const widgets = canvasSystemWidgets(project, samples, inputs, preview.editingFlowId);
  const { components } = widgets;
  let projection = { ...controller, components };
  if (hud) projection = godotHudProjection(project, projection);
  const rows = components.filter(item => item.repeat).map(row => {
    const split = repeatRowProjection(projection, row);
    projection = split.page;
    return { row, parts: split.parts };
  });
  const view = projectGodotPage(project, pageId, hud ? 'hud' : 'gamePage', requireMedia, [], variables, undefined, projection,
    { inputs, messageId, pageDefaults, forceLayout: true, designControls: true });
  const indices = new Map(view.rows.map((item, index) => [item.component.id, index]));
  const templates = new Set(rows.map(({ row }) => row.id));
  const layers = view.layers(view.rows.filter(({ component }) => !templates.has(component.id) && !canvasCollections.has(component.kind)), actions);
  const { controls, flows } = widgets.compile(layers, requireMedia);
  if (preview.message !== undefined) {
    const messages = new Set(controller.components.filter(item =>
      confirmationMessageReceiver(item, pageId, project.ui.pageInterfaces?.[pageId])).map(item => item.id));
    for (const layer of layers) if (messages.has(layer.id)) layer.fitCaption = true;
  }
  const collections = view.rows.flatMap((item, index) => {
    if (item.component.objectRoot || !canvasCollections.has(item.component.kind)) return [];
    const position = view.placement(item);
    if (!position) return [];
    const list = canvasCollection(project, view, item.component, position, variables, preview, requireMedia);
    return [{ ...list, beforeId: layers.find(layer => indices.get(layer.id)! > index)?.id }];
  });
  const repeats = rows.flatMap(({ row, parts }) => {
    const area = view.rows.find(item => item.component.id === row.parentId);
    const position = area && view.placement(area);
    const index = indices.get(row.id);
    if (!position || !area || index === undefined || !view.rows[index].visible) return [];
    const repeat = prepareRepeatRow(project, pageId, row, components, parts, view, requireMedia);
    const records = sampleRecords(project, row, variables, preview);
    for (const record of records) if (record.thumbnailAssetId) requireMedia(record.thumbnailAssetId, 'image');
    return [{ list: { ...position, id: area.component.id, style: { opacity: area.component.style?.opacity ?? 1 }, repeat },
      records, beforeId: layers.find(layer => indices.get(layer.id)! > index)?.id }];
  });
  const stage = display && layers.some(layer => layer.id === display.id) ? stageSample(source, display, preview.stage) : undefined;
  const { background, textColor, accent, fontSize, dialogueHeight, dialogueOpacity, fontAssetId } = view.theme;
  if (fontAssetId) requireMedia(fontAssetId, 'font');
  const backgroundId = opening.presentation === 'overlay' ? undefined : page?.backgroundId;
  if (backgroundId) requireMedia(backgroundId, 'image');
  return {
    media, layers, layout: view.layout,
    scene: {
      name: project.name, width: project.width, height: project.height, variables, preferences: project.playerDefaults, dataTables,
      ui: { background, textColor, accent, fontSize, dialogueHeight, dialogueOpacity, fontAssetId },
      page: { pageId, inputs, pageDefaults, opening, background: backgroundId, backgroundColor: page?.background, repeats, collections, stage, controls, flows },
    },
  };
}

export type CanvasPage = ReturnType<typeof compileCanvasPage>;

/** 只有挂载时决定的属性变化才需要重新建树。普通变换、文字、外观走稳定 ID。 */
export function canvasPageUpdate(next: CanvasPage, previous?: CanvasPage) {
  const shape = ({ scene, layers, layout }: CanvasPage) => JSON.stringify([scene, scene.page.repeats.length || scene.page.collections.length ? layout : undefined, layers.map(item => {
    // 重复行的运行实例使用带行号的 ID，模板变更时需重新展开。
    if (item.tableRepeat) return item;
    const { frame, text, value, style, button, ...layer } = item;
    // 滑条标题、百分比和下拉箭头按挂载尺寸生成，平移仍走增量布局。
    if (scene.page.controls[item.id]) return [layer, frame.layoutId, frame.width, frame.height, style];
    return [layer, frame.layoutId, style.fontAssetId, button?.hideText, layer.kind === 'video' && style.imageFit];
  })]);
  if (!previous || shape(previous) !== shape(next)) {
    return { scene: next.scene, layout: next.layout, layers: next.layers };
  }
  const layers = next.layers.filter((item, index) => JSON.stringify(item) !== JSON.stringify(previous.layers[index]));
  const layout = JSON.stringify(previous.layout) === JSON.stringify(next.layout) ? undefined : next.layout;
  return { layout, layers };
}
