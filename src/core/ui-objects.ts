import { blueprintUiPropertyDefinition } from './blueprint-ui-property-batch';
import { effectiveUiComponents, effectiveUiTheme, inheritanceReaches, makeId, uiComponentLimit, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from './model';
import { extraPreferenceSlot, playerPreferenceOptions } from './preferences';
import { managedUiListFormat, pageAndBindingFormat, requireProjectFormat, uiCaptionProjectFormat, uiControllerProjectFormat, uiPageMediaProjectFormat, uiStageDisplayProjectFormat } from './project-format';
import { uiDialogueIndicatorSchema } from './ui-page-media-schema';
import { audioSourceSchema } from './audio-source-schema';
import { isUiPageMedia, uiPageMediaFields, uiPageMediaNames, type UiPageMediaKind } from './ui-page-media';
import { uiPageMediaPlacementProblems } from './ui-page-media-transfer';
import { cloneData } from './project-mutation';
import { projectReferences, type ReferencePath } from './project-references';
import { projectGraphs } from './project-resources';
import { createUiComponent, uiComponentCatalog, uiComponentKinds } from './ui-component-catalog';
import { uiComponentPageProblems } from './ui-component-page';
import { assertUnlocked, editTarget, templatePage, type TemplatePage } from './ui-component-templates';
import { uiHierarchyDepthLimit, uiAncestors, uiPaintOrder, uiSubtreeIds } from './ui-hierarchy';
import { uiLayoutObservationProperties, uiLayoutProblem, uiLayoutPropertyFields } from './ui-layout';
import { componentName, uiStageDisplayName } from './ui-names';
import { uiObjectComponentHasInput } from './ui-object-projection';
import { uiRepeatPartKinds, uiRepeatRow } from './ui-repeat';
import { uiStageDisplaySchema, type UiStageDisplay } from './ui-stage-display';

type ComponentKind = UiComponent['kind'];
export interface UiObjectComponentOption { kind: ComponentKind; name: string; problem?: string }

const sharedRect = { x: 0, y: 0, width: 1, height: 1 };
const emptyRect = { x: .4, y: .4, width: .2, height: .15 };
const objectProperties = new Set(['x', 'y', 'width', 'height', 'layer', ...Object.keys(uiLayoutPropertyFields), ...uiLayoutObservationProperties.filter(property => !property.startsWith('screen'))]);
const transparent = '#00000000';

export function uiObjectRoot(components: readonly UiComponent[], id: string): UiComponent | undefined {
  const component = components.find(item => item.id === id);
  if (component?.objectRoot) return component;
  return component?.objectId ? components.find(item => item.id === component.objectId && item.objectRoot && item.page === component.page) : undefined;
}

export function uiObjectMembers(components: readonly UiComponent[], rootId: string): UiComponent[] {
  const root = uiObjectRoot(components, rootId);
  if (!root) return [];
  const members = new Map(components.filter(component => component.objectId === root.id && component.page === root.page).map(component => [component.id, component]));
  return uiPaintOrder(components).flatMap(component => {
    const member = members.get(component.id);
    return member ? [member] : [];
  });
}

function requirePage(project: Project, pageId: string): TemplatePage {
  const page = templatePage(project, pageId);
  if (!page) throw new Error('此页面或界面方案已不存在，请重新选择。');
  return page;
}

function roomProblem(page: TemplatePage, needed: number): string | undefined {
  if (page.local.length + needed > uiComponentLimit) return '当前页面或方案的控件数量已达到上限。';
}

function affectedSchemes(project: Project) {
  const active = project.ui.activeInstanceId;
  const instances = project.ui.instances ?? [];
  return instances.filter(instance => !active || inheritanceReaches(instances, instance.id, active, item => item.baseUiId));
}

function uiIncludingHidden(project: Project) {
  return { ...project.ui, instances: project.ui.instances?.map(instance => ({ ...instance, hiddenComponentIds: undefined })) };
}

function depthProblem(components: readonly UiComponent[], id: string | undefined, additional: number): string | undefined {
  if (id && uiAncestors(components, id).length + 1 + additional > uiHierarchyDepthLimit) return `子对象层级不能超过 ${uiHierarchyDepthLimit} 层。`;
}

function attachedInputProblem(components: readonly UiComponent[], root: UiComponent, kind: ComponentKind): string | undefined {
  if (uiObjectComponentHasInput({ ...root, kind, objectRoot: undefined }) && components.some(component => component.objectId === root.id && uiObjectComponentHasInput(component))) {
    return '同一对象只能有一个接收输入的组件。需要多个输入区域时，请使用子对象。';
  }
}

function writableParameter(project: Project, id?: string) {
  return project.variables.some(variable => (!id || variable.id === id) && !variable.source && (variable.type === 'boolean' || variable.type === 'number' || variable.type === 'string'));
}

function primaryDialogueProblem(components: readonly UiComponent[], binding?: UiComponent['binding']): string | undefined {
  if ((binding === 'speaker' || binding === 'dialogue') && components.some(component => component.binding === binding)) {
    return '此页已有同类的对白系统主文字。其他文字可改为跟随相同的游戏数据。';
  }
}

function componentProblem(project: Project, page: TemplatePage, kind: ComponentKind, root?: UiComponent, patch: Partial<UiComponent> = {}, _forOptions = false, unboundReceiver = false): string | undefined {
  if (kind === 'panel' && !patch.audioSource && !patch.stageDisplay && !isUiPageMedia(patch)) return '底板组件已移除；请添加图像组件，或创建空对象管理子对象。';
  const definition = uiComponentCatalog[kind];
  if (definition.singleton && page.components.some(component => component.kind === kind)) return `此页面已存在“${definition.name}”。`;
  const dialogueProblem = primaryDialogueProblem(page.components, patch.binding);
  if (dialogueProblem) return dialogueProblem;
  const inputProblem = root && attachedInputProblem(page.components, root, kind);
  if (inputProblem) return inputProblem;
  const hierarchyProblem = root && depthProblem(page.components, root.id, 1);
  if (hierarchyProblem) return hierarchyProblem;
  if (patch.stageDisplay && (!root || root.kind !== 'panel' || kind !== 'panel')) return '请在空对象上添加演出显示组件。';
  if (patch.stageDisplay && root && uiRepeatRow(page.components, root)) return '演出显示不能添加到按数据重复的记录行中。';
  if (patch.audioSource && (!root || kind !== 'panel' || uiRepeatRow(page.components, root))) return '音频播放需要挂在普通对象上，不能放在重复行内。';
  if (isUiPageMedia(patch)) {
    if (!root || kind !== 'panel') return '请先创建空对象，再添加页面媒体组件。';
    if (uiRepeatRow(page.components, root)) return '页面媒体组件不能添加到按数据重复的记录行中。';
    if (Object.values(uiPageMediaFields).some(field => patch[field] && page.components.some(component => component[field]))) return '此页已有同类的页面媒体组件，请直接编辑已有组件。';
  }
  if (root && uiRepeatRow(page.components, root) && !uiRepeatPartKinds.has(kind)) return '按数据重复的每一行仅支持面板、文字、图片、进度条和记录操作按钮。';
  if (patch.repeat) return '按数据重复需要独立的定位面板，不能安装为同对象的组件。';
  if (root && Object.keys(patch.propertyControls ?? {}).some(property => objectProperties.has(property))) return '同一对象上的组件共用对象的布局；请把位置或层级关联设在所属对象上。';
  if (!unboundReceiver && (kind === 'preference' || kind === 'preferenceChoice')) {
    if (patch.parameterId && !writableParameter(project, patch.parameterId)) return '请选择有效且可写的数值、开关或文字参数。';
  }
  return roomProblem(page, root ? 1 : 2);
}

function assertSchemeComponentCompatibility(project: Project, page: TemplatePage, kind: ComponentKind, binding?: UiComponent['binding'], root?: UiComponent) {
  if (page.page === 'custom') return;
  if (!uiComponentCatalog[kind].singleton && binding !== 'speaker' && binding !== 'dialogue' && !root) return;
  const theme = uiIncludingHidden(project);
  for (const scheme of affectedSchemes(project)) {
    const components = effectiveUiComponents({ ...theme, activeInstanceId: scheme.id }).filter(component => component.page === page.page);
    if (uiComponentCatalog[kind].singleton && components.some(component => component.kind === kind)) {
      throw new Error(`方案“${scheme.name}”已存在“${uiComponentCatalog[kind].name}”。`);
    }
    const dialogueProblem = primaryDialogueProblem(components, binding);
    if (dialogueProblem) throw new Error(`方案“${scheme.name}”：${dialogueProblem}`);
    if (root && uiObjectRoot(components, root.id)) {
      const problem = attachedInputProblem(components, root, kind) ?? depthProblem(components, root.id, 1);
      if (problem) throw new Error(`方案“${scheme.name}”：${problem}`);
    }
  }
}

export function uiObjectComponentOptions(project: Project, pageId: string, rootId: string): UiObjectComponentOption[] {
  const page = templatePage(project, pageId);
  const root = page && uiObjectRoot(page.components, rootId);
  if (!page || !root) return [];
  let blocked: string | undefined;
  try { assertUnlocked(page, root); }
  catch (error) { blocked = error instanceof Error ? error.message : String(error); }
  return uiComponentKinds.filter(kind => kind !== 'panel').map(kind => ({ kind, name: uiComponentCatalog[kind].name, problem: blocked ?? componentProblem(project, page, kind, root, {}, true) }));
}

function makeMember(source: UiComponent, objectId: string): UiComponent {
  const member = { ...cloneData(source), ...sharedRect, objectId };
  delete member.objectRoot;
  delete member.parentId;
  delete member.layout;
  delete member.template;
  delete member.templatePart;
  delete member.templateFontSize;
  delete member.repeat;
  for (const key of Object.keys(member) as (keyof UiComponent)[]) if (member[key] === undefined) delete member[key];
  return member;
}

function makeRoot(page: UiComponent['page'], source?: Partial<UiComponent>, name = '空对象'): UiComponent {
  return {
    id: makeId('ui_object'), page, kind: 'panel', objectRoot: true, text: '', name: (source?.name || name).slice(0, 120),
    x: source?.x ?? emptyRect.x, y: source?.y ?? emptyRect.y, width: source?.width ?? emptyRect.width, height: source?.height ?? emptyRect.height,
    ...(source?.parentId ? { parentId: source.parentId } : {}),
    ...(source?.layout ? { layout: cloneData(source.layout) } : {}),
    ...(source?.childLayer !== undefined ? { childLayer: source.childLayer } : {}),
    ...(source?.inheritState !== undefined ? { inheritState: source.inheritState } : {}),
    ...(source?.layer !== undefined ? { layer: source.layer } : {}),
    ...(source?.editor ? { editor: cloneData(source.editor) } : {}),
    ...(source?.saveMode ? { saveMode: source.saveMode } : {}),
    ...(source?.visibleWhen ? { visibleWhen: cloneData(source.visibleWhen) } : {}),
  };
}

function memberDefaults(project: Project, page: TemplatePage, kind: ComponentKind, patch: Partial<UiComponent>, attached: boolean): UiComponent {
  const bareButton: Partial<UiComponent> = attached && kind === 'button' ? {
    action: undefined, text: '', skin: { hideText: true }, style: { background: transparent, hoverBackground: transparent, pressedBackground: transparent, selectedBackground: transparent, disabledBackground: transparent },
  } : {};
  const id = makeId('ui');
  const component = createUiComponent(project, page.page, kind, id, page.components, {
    ...bareButton, ...(attached && kind === 'preference' ? { nativeSlot: extraPreferenceSlot } : {}), ...patch, id, page: page.page, kind,
  });
  if ((kind === 'preference' || kind === 'preferenceChoice') && component.parameterId) {
    delete component.preference;
    delete component.preferenceValue;
    delete component.preferenceCharacterId;
    if (!patch.selector) delete component.selector;
  } else if (kind === 'preferenceChoice' && patch.preference && !patch.selector) {
    component.selector = { options: playerPreferenceOptions(patch.preference, project) };
  }
  const problem = uiComponentPageProblems(component)[0];
  if (problem) throw new Error(problem.message);
  return component;
}

function assertPlacement(page: TemplatePage, root: UiComponent, hasMember: boolean) {
  if (!root.parentId) return;
  const parent = page.components.find(component => component.id === root.parentId);
  if (!parent || parent.objectId) throw new Error('父级必须是当前页面里的对象，不能是对象上的组件。');
  assertUnlocked(page, parent);
  const problem = depthProblem(page.components, parent.id, hasMember ? 2 : 1);
  if (problem) throw new Error(problem);
}

export function insertUiObject(project: Project, pageId: string, kind?: ComponentKind, patch: Partial<UiComponent> = {}): UiComponent {
  const page = requirePage(project, pageId);
  if (patch.stageDisplay) throw new Error('请先创建空对象，再为它添加演出显示组件。');
  if (isUiPageMedia(patch)) throw new Error('请先创建空对象，再为它添加页面媒体组件。');
  const problem = kind ? componentProblem(project, page, kind, undefined, patch) : roomProblem(page, 1);
  if (problem) throw new Error(problem);
  if (kind) assertSchemeComponentCompatibility(project, page, kind, patch.binding);
  const source = kind ? memberDefaults(project, page, kind, patch, false) : undefined;
  const root = makeRoot(page.page, source ?? patch, source ? componentName(source) : undefined);
  assertPlacement(page, root, !!source);
  const member = source && makeMember(source, root.id);
  const controls = Object.entries((source ?? patch).propertyControls ?? {});
  const rootControls = controls.filter(([property]) => objectProperties.has(property) || property === 'visible');
  if (rootControls.length) root.propertyControls = cloneData(Object.fromEntries(rootControls));
  if (member) {
    const memberControls = controls.filter(([property]) => !objectProperties.has(property) && property !== 'visible');
    if (memberControls.length) member.propertyControls = cloneData(Object.fromEntries(memberControls)); else delete member.propertyControls;
    delete member.layer;
    delete member.childLayer;
    delete member.editor;
    delete member.visibleWhen;
    page.local.push(root, member);
  } else page.local.push(root);
  requireProjectFormat(project, member?.imageMode ? managedUiListFormat : member?.style?.textBox ? uiCaptionProjectFormat : 13);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return root;
}

export function addUiObjectComponent(project: Project, pageId: string, rootId: string, kind: ComponentKind, patch: Partial<UiComponent> = {}): UiComponent {
  const page = requirePage(project, pageId), root = uiObjectRoot(page.components, rootId);
  if (!root) throw new Error('请选择当前页面的界面对象。');
  assertUnlocked(page, root);
  const problem = componentProblem(project, page, kind, root, patch);
  if (problem) throw new Error(problem);
  assertSchemeComponentCompatibility(project, page, kind, patch.binding, root);
  if (patch.stageDisplay) {
    patch = { ...patch, stageDisplay: uiStageDisplaySchema.parse(patch.stageDisplay) };
    if (page.page !== 'custom') for (const scheme of affectedSchemes(project)) {
      const components = effectiveUiComponents({ ...uiIncludingHidden(project), activeInstanceId: scheme.id }).filter(component => component.page === page.page);
      const owner = uiObjectRoot(components, root.id);
      if (owner && uiRepeatRow(components, owner)) throw new Error(`方案“${scheme.name}”中的此对象位于按数据重复的记录行中。`);
    }
  }
  if (patch.audioSource) patch = { ...patch, audioSource: audioSourceSchema.parse(patch.audioSource) };
  if (patch.dialogueIndicator) patch = { ...patch, dialogueIndicator: uiDialogueIndicatorSchema.parse(patch.dialogueIndicator) };
  const member = makeMember(memberDefaults(project, page, kind, patch, true), root.id);
  if (isUiPageMedia(member)) {
    const mediaProblems = uiPageMediaPlacementProblems(project, pageId, [member], undefined, true);
    if (mediaProblems.length) throw new Error(`不能添加页面媒体组件：${mediaProblems.join('；')}`);
  }
  page.local.push(member);
  requireProjectFormat(project, member.imageMode ? managedUiListFormat : isUiPageMedia(member) ? uiPageMediaProjectFormat : member.style?.textBox ? uiCaptionProjectFormat : member.stageDisplay ? uiStageDisplayProjectFormat : 13);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return member;
}

const stageDisplayDefaults = { version: 1, fit: 'contain' } satisfies UiStageDisplay;

export function addUiObjectPageMedia(project: Project, pageId: string, rootId: string, type: UiPageMediaKind): UiComponent {
  const field = uiPageMediaFields[type];
  return addUiObjectComponent(project, pageId, rootId, 'panel', {
    name: uiPageMediaNames[field], text: '', style: { background: transparent, borderWidth: 0 },
    [field]: { version: 1 as const },
  });
}

export function uiObjectStageDisplayProblem(project: Project, pageId: string, rootId: string): string | undefined {
  const page = templatePage(project, pageId), root = page && uiObjectRoot(page.components, rootId);
  if (!page || !root) return '请选择当前页面的空对象。';
  try { assertUnlocked(page, root); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
  return componentProblem(project, page, 'panel', root, { stageDisplay: stageDisplayDefaults });
}

export function addUiObjectStageDisplay(project: Project, pageId: string, rootId: string): UiComponent {
  const component = addUiObjectComponent(project, pageId, rootId, 'panel', { name: uiStageDisplayName, text: '', stageDisplay: { ...stageDisplayDefaults, source: 'story' }, style: { background: transparent, borderWidth: 0 } });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return component;
}

export function setUiObjectStageDisplayFit(project: Project, pageId: string, componentId: string, fit: UiStageDisplay['fit']): void {
  const page = requirePage(project, pageId), component = page.components.find(item => item.id === componentId);
  if (!component?.stageDisplay || component.kind !== 'panel' || !component.objectId || !uiObjectRoot(page.components, component.id)) throw new Error('此演出显示组件已不存在，请重新选择。');
  const value = uiStageDisplaySchema.parse({ ...component.stageDisplay, fit });
  if (value.fit === component.stageDisplay.fit) return;
  editTarget(project, page, component).stageDisplay = value;
  requireProjectFormat(project, uiStageDisplayProjectFormat);
}

type InputReceiverKind = 'preference' | 'preferenceChoice';

export function uiObjectInputReceiverProblem(project: Project, pageId: string, rootId: string, kind: InputReceiverKind): string | undefined {
  const page = templatePage(project, pageId), root = page && uiObjectRoot(page.components, rootId);
  if (!page || !root) return '请选择当前页面的界面对象。';
  try {
    assertUnlocked(page, root);
    const problem = componentProblem(project, page, kind, root, {}, false, true);
    if (problem) return problem;
    assertSchemeComponentCompatibility(project, page, kind, undefined, root);
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function addUiObjectInputReceiver(project: Project, pageId: string, rootId: string, kind: InputReceiverKind): UiComponent {
  const problem = uiObjectInputReceiverProblem(project, pageId, rootId, kind);
  if (problem) throw new Error(problem);
  const page = requirePage(project, pageId), root = uiObjectRoot(page.components, rootId)!;
  const member = makeMember(createUiComponent(project, page.page, kind, makeId('ui'), page.components), root.id);
  delete member.preference;
  delete member.selector;
  page.local.push(member);
  requireProjectFormat(project, uiControllerProjectFormat);
  return member;
}

export function moveUiObjectComponent(project: Project, pageId: string, componentId: string, direction: -1 | 1): boolean {
  const page = requirePage(project, pageId), component = page.components.find(item => item.id === componentId);
  if (!component?.objectId) throw new Error('请选择当前对象上的组件。');
  assertUnlocked(page, component);
  if (component.kind === 'button' || isUiPageMedia(component)) return false;
  const group = uiObjectMembers(page.components, component.objectId).filter(member => member.kind !== 'button' && !isUiPageMedia(member) && (member.childLayer === 'background') === (component.childLayer === 'background'));
  const index = group.findIndex(member => member.id === componentId), other = index + direction;
  if (index < 0 || other < 0 || other >= group.length) return false;
  [group[index], group[other]] = [group[other], group[index]];
  const local = new Map(page.local.map(member => [member.id, member]));
  const changes = group.flatMap((member, layer) => member.layer === layer ? [] : [{ member, local: local.get(member.id), layer }]);
  const problem = roomProblem(page, changes.filter(change => !change.local).length);
  if (problem) throw new Error(problem);
  for (const change of changes) assertUnlocked(page, change.member);
  for (const change of changes) {
    if (change.local) change.local.layer = change.layer;
    else page.local.push({ ...cloneData(change.member), layer: change.layer });
  }
  return true;
}

function componentAt(project: Project, path: ReferencePath): UiComponent | undefined {
  if (path[0] !== 'ui') return;
  if (path[1] === 'components' && typeof path[2] === 'number') return project.ui.components[path[2]];
  if (path[3] !== 'components' || typeof path[2] !== 'number' || typeof path[4] !== 'number') return;
  if (path[1] === 'instances') return project.ui.instances?.[path[2]]?.components[path[4]];
  if (path[1] === 'customPages') return project.ui.customPages[path[2]]?.components[path[4]];
}

function graphAt(project: Project, path: ReferencePath): { graph: BlueprintGraph; nodeIndex?: number } | undefined {
  const [area, slot, field, index] = path;
  if (typeof slot === 'number' && (area === 'blueprints' || area === 'timelinePresets')) {
    const graph = project[area]?.[slot];
    if (graph) return { graph, nodeIndex: field === 'nodes' && typeof index === 'number' ? index : undefined };
  }
  const nodeField = path.lastIndexOf('nodes');
  const nodeIndex = path[nodeField + 1];
  if (nodeField > 0 && typeof nodeIndex === 'number') {
    const graph = referenceRecord(project, path.slice(0, nodeField));
    if (graph && Array.isArray(graph.nodes) && Array.isArray(graph.links)) return { graph: graph as unknown as BlueprintGraph, nodeIndex };
  }
}

function referenceRecord(project: Project, path: ReferencePath): Record<string, unknown> | undefined {
  let current: unknown = project;
  for (const key of path) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) return;
    current = (current as Record<string, unknown>)[key];
  }
  return current && typeof current === 'object' ? current as Record<string, unknown> : undefined;
}

function referenceName(project: Project, path: ReferencePath): string {
  if ((path[0] === 'ui' || path[0] === 'extensions') && path.at(-2) === 'stageViewport') return '演出区域';
  if (path.at(-2) === 'dialogMotion') return '确认框的进出场动效';
  const component = componentAt(project, path);
  if (component) return `${path.includes('controller') ? '页面控制器' : '组件'}“${componentName(component)}”`;
  const graph = graphAt(project, path);
  if (graph) return `蓝图“${graph.graph.name}”${graph.nodeIndex === undefined ? '的接口' : `的“${graph.graph.nodes[graph.nodeIndex]?.name ?? ''}”`}`;
  if (path[0] === 'ui' && path[1] === 'animations' && typeof path[2] === 'number') return `界面动画“${project.ui.animations?.[path[2]]?.name ?? ''}”`;
  if (path[0] === 'ui' && path[1] === 'pageInterfaces') return '页面接口';
  if (path[0] === 'ui' && (path[1] === 'prefabs' || path[1] === 'prefabInstances')) return '预制体记录';
  if (path[0] === 'extensions') return '扩展保存的页面或预制体记录';
  if (path[0] === 'gameFlow') return '游戏流程';
  return `工程数据“${path.join('.')}”`;
}

function prefabOwns(project: Project, id: string): boolean {
  return project.ui.prefabInstances?.some(instance => instance.baseline.components.some(component => instance.ids[component.id] === id)) ?? false;
}

export function uiObjectsRemovalProblem(project: Project, ids: readonly string[]): string | undefined {
  const selected = new Set(ids);
  const affected = new Set<UiComponent>();
  const scoped = new Map<string, UiComponent>();
  function collect(components: readonly UiComponent[], roots: readonly string[]) {
    if (!roots.length) return;
    const subtree = uiSubtreeIds(components, roots);
    for (const component of components) if (subtree.has(component.id)) {
      affected.add(component);
      scoped.set(component.id, component);
    }
  }
  for (const page of project.ui.customPages) collect(page.components, page.components.filter(component => selected.has(component.id)).map(component => component.id));
  const standard = effectiveUiComponents(project.ui);
  const standardRoots = standard.filter(component => selected.has(component.id)).map(component => component.id);
  collect(standard, standardRoots);
  if (standardRoots.length) {
    const theme = uiIncludingHidden(project);
    if (project.ui.activeInstanceId) collect(effectiveUiComponents({ ...theme, activeInstanceId: project.ui.activeInstanceId }), standardRoots);
    for (const scheme of affectedSchemes(project)) {
      if (scheme.id === project.ui.activeInstanceId) continue;
      collect(effectiveUiComponents({ ...theme, activeInstanceId: scheme.id }), standardRoots);
    }
  }
  const protectsObjects = [...affected].some(component => component.objectRoot || component.objectId);
  if (!scoped.size || !protectsObjects && project.schemaVersion < uiControllerProjectFormat) return;
  if (protectsObjects && standardRoots.length) for (const instanceId of [project.ui.activeInstanceId, ...affectedSchemes(project).map(instance => instance.id)]) {
    const theme = { ...project.ui, activeInstanceId: instanceId };
    const targetId = effectiveUiTheme(theme).pages?.say?.stageViewport?.objectId;
    const target = targetId && scoped.get(targetId);
    if (target) {
      const name = project.ui.instances?.find(instance => instance.id === instanceId)?.name ?? '基础界面';
      return `方案“${name}”的演出区域仍引用“${componentName(target)}”。请先在对话页的页面设置中更换目标或解除引用，再删除。`;
    }
  }
  const owned = protectsObjects && [...scoped.values()].find(component => prefabOwns(project, component.id));
  if (owned) return `“${componentName(owned)}”属于关联的预制体实例，请先解除关联。`;
  for (const found of projectReferences(project)) {
    if (found.kind !== 'component' || found.role !== 'use') continue;
    const referenced = scoped.get(found.id);
    if (!referenced) continue;
    const { path } = found;
    if (!protectsObjects && !path.includes('controller') && !path.includes('confirmBeforeClick')) continue;
    if (path[0] === 'contentBrowser' || path[0] === 'extensions' && path[1] === 'credits' || path[0] === 'ui' && path[1] === 'instances' && path[3] === 'hiddenComponentIds') continue;
    const owner = componentAt(project, path);
    if (owner && affected.has(owner)) continue;
    return `${referenceName(project, path)}仍引用“${componentName(referenced)}”。请先更换或清除引用，再删除。`;
  }
}

export function uiObjectRemovalProblem(project: Project, id: string): string | undefined {
  return uiObjectsRemovalProblem(project, [id]);
}

export function removeUiObjectComponent(project: Project, pageId: string, componentId: string): void {
  const page = requirePage(project, pageId), component = page.components.find(item => item.id === componentId);
  const root = uiObjectRoot(page.components, componentId);
  if (!component?.objectId || !root) throw new Error('请选择当前对象上的组件。');
  assertUnlocked(page, component);
  const problem = uiObjectRemovalProblem(project, componentId);
  if (problem) throw new Error(problem);
  const instance = page.page === 'custom' ? undefined : project.ui.instances?.find(item => item.id === project.ui.activeInstanceId);
  const inherited = instance && templatePage({ ...project, ui: { ...project.ui, activeInstanceId: instance.baseUiId } }, pageId)?.components.some(item => item.id === componentId);
  if (instance && inherited) {
    instance.hiddenComponentIds = [...new Set([...(instance.hiddenComponentIds ?? []), componentId])];
    return;
  }
  if (page.page !== 'custom' && project.ui.instances?.some(item => item !== instance && item.components.some(member => member.id === componentId))) {
    throw new Error('其他界面方案仍有对此组件的覆盖。请先恢复相关覆盖，再删除。');
  }
  const index = page.local.findIndex(item => item.id === componentId);
  if (index < 0) throw new Error('此组件已不在当前页面中。');
  page.local.splice(index, 1);
  if (page.page !== 'custom') for (const scheme of project.ui.instances ?? []) {
    if (scheme.hiddenComponentIds?.includes(componentId)) scheme.hiddenComponentIds = scheme.hiddenComponentIds.filter(id => id !== componentId);
  }
}
