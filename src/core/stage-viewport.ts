import { blueprintUiPropertyDefinition } from './blueprint-ui-property-batch';
import { effectiveUiComponents, effectiveUiTheme, stageViewportSchema, type BlueprintGraph, type BlueprintNode, type Diagnostic, type Project, type StageViewport, type UiComponent } from './model';
import { requireProjectFormat } from './project-format';
import { projectGraphs } from './project-resources';
import { uiAncestors, uiHierarchyProblems } from './ui-hierarchy';
import { resolveUiLayout, uiLayoutProblem, uiLayoutPropertyFields, uiLayoutValues } from './ui-layout';
import { componentName } from './ui-names';
import { resolveUiControllerPage, uiControllerStageAssignment } from './ui-controller-routes';
import { fullControllerStage } from './ui-controller-project';
import { findUiAnimationPreset } from './ui-animation-presets';

type StageProject = Pick<Project, 'width' | 'height' | 'ui'> & Partial<Pick<Project, 'blueprints' | 'timelinePresets' | 'variables'>>;
export interface StagePixelRect { x: number; y: number; width: number; height: number }
export interface StageViewportMapping {
  viewport: StagePixelRect;
  content: StagePixelRect;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const stageLayoutProperties = new Set(['x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields)]);

function resolveStageViewport(project: StageProject, saved: StageViewport): { viewport: StageViewport; object?: UiComponent; problem?: string } {
  const viewport = { ...saved };
  if (!saved.objectId) return { viewport };
  const components = effectiveUiComponents(project.ui), object = components.find(component => component.id === saved.objectId);
  const fail = (problem: string) => ({ viewport, object, problem });
  if (!object) return fail('演出区域引用的对象已不存在或在当前方案中被隐藏，请重新选择对话页中的空对象。');
  if (object.page !== 'say') return fail('演出区域只能引用当前对话页的空对象，请更换目标。');
  if (!object.objectRoot || object.kind !== 'panel' || object.objectId) return fail('演出区域需要引用空对象，不能引用对象上安装的组件或旧控件。');
  const page = components.filter(component => component.page === 'say');
  const chain = [object, ...uiAncestors(page, object.id)], ids = new Set(chain.map(component => component.id));
  const hierarchy = uiHierarchyProblems(page).find(problem => ids.has(problem.id));
  if (hierarchy) return fail(`演出区域引用的对象层级无效：${hierarchy.message}`);
  for (const component of chain) {
    if (uiLayoutProblem(component)) return fail(`演出区域对象“${componentName(component)}”的布局版本不受支持，请先恢复有效布局。`);
    const layout = uiLayoutValues(component);
    if (Math.abs(layout.rotation % 360) > 1e-8) return fail(`演出区域暂不支持旋转或斜切；请将“${componentName(component)}”的布局旋转设为 0，或解除对象引用。`);
    if (component.repeat) return fail(`演出区域不能引用按数据重复的对象或其子对象；“${componentName(component)}”在游戏中没有唯一的区域。`);
    if (component !== object && layout.scroll !== 'none') return fail(`演出区域暂不跟随滚动；请将“${componentName(component)}”设为不滚动，或把目标移到滚动容器外。`);
  }
  const geometry = resolveUiLayout(page, { width: project.width, height: project.height }).get(object.id);
  if (!geometry || !Number.isFinite(project.width) || !Number.isFinite(project.height) || project.width <= 0 || project.height <= 0) return fail('无法计算演出区域对象的布局，请检查对象层级和作品尺寸。');
  if (Math.abs(geometry.matrix[1]) > 1e-8 || Math.abs(geometry.matrix[2]) > 1e-8) return fail('演出区域暂不支持旋转或斜切，请调整对象及父级的布局，或解除对象引用。');
  const bounds = geometry.bounds;
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return fail('演出区域对象的宽度或高度为零，或布局数值无效；请调整对象及父级尺寸。');
  return { viewport: { ...saved, x: bounds.x / project.width, y: bounds.y / project.height, width: bounds.width / project.width, height: bounds.height / project.height }, object };
}

export function stageController(project: StageProject) {
  const hasRoute = (component: UiComponent) => component.page === 'say' && component.controller?.routes.some(route => route.kind === 'stage');
  const withDefinitions = project.blueprints?.some(graph => Object.values(graph.componentDefinition?.routes ?? {}).some(route => route.kind === 'stage' || route.kind === 'stageDisplay'));
  if (!withDefinitions && !project.ui.components?.some(hasRoute) && !project.ui.instances?.some(instance => instance.components.some(hasRoute))) return;
  const page = effectiveUiComponents(project.ui).filter(component => component.page === 'say');
  if (withDefinitions && project.variables) {
    const { stageObjectId, stageOwner } = resolveUiControllerPage(project as Project, page, 'ui:say');
    if (stageObjectId && stageOwner) return { targetId: stageObjectId, owner: stageOwner };
    return;
  }
  return uiControllerStageAssignment(page, { width: project.width, height: project.height });
}

function savedRegion(project: StageProject) {
  const saved = effectiveUiTheme(project.ui).pages?.say?.stageViewport, assignment = stageController(project);
  return assignment ? { ...(saved ?? fullControllerStage), objectId: assignment.targetId } : saved;
}

export function stageViewport(project: StageProject): StageViewport {
  return resolveStageViewport(project, savedRegion(project) ?? fullControllerStage).viewport;
}

function stageGraphInScope(project: Project, graph: BlueprintGraph): boolean {
  if (graph.uiPageId && graph.uiPageId !== 'ui:say') return false;
  if (!graph.uiInstanceId) return true;
  if (graph.uiInstanceId === 'base') return !project.ui.activeInstanceId;
  const seen = new Set<string>();
  let instanceId = project.ui.activeInstanceId;
  while (instanceId && !seen.has(instanceId)) {
    if (instanceId === graph.uiInstanceId) return true;
    seen.add(instanceId);
    instanceId = project.ui.instances?.find(instance => instance.id === instanceId)?.baseUiId;
  }
  return false;
}

function stageWriteTarget(graph: BlueprintGraph, node: BlueprintNode): string | undefined {
  const link = graph.links.find(link => link.toNodeId === node.id && link.toPinId === 'componentId');
  if (link) {
    const source = graph.nodes.find(source => source.id === link.fromNodeId);
    return source?.type === 'literal' && source.pins.some(pin => pin.id === link.fromPinId && pin.dataType === 'component') && typeof source.properties.value === 'string' ? source.properties.value : undefined;
  }
  const value = node.properties.componentId ?? node.pins.find(pin => pin.id === 'componentId')?.defaultValue;
  return typeof value === 'string' ? value : undefined;
}

export function stageViewportProblems(project: Project): Diagnostic[] {
  const saved = savedRegion(project);
  if (!saved?.objectId) return [];
  const resolved = resolveStageViewport(project, saved);
  const ui = { page: 'say' as const, instanceId: project.ui.activeInstanceId, componentId: resolved.object?.page === 'say' ? resolved.object.id : undefined };
  if (resolved.problem) return [{ severity: 'error', code: 'ui.stageViewport.object', message: resolved.problem, help: '打开对话页的页面设置 → 演出区域，调整目标对象或解除引用。预览暂用已保存的数值区域，修复后才能试玩。', ui }];
  const components = effectiveUiComponents(project.ui).filter(component => component.page === 'say');
  const chain = [resolved.object!, ...uiAncestors(components, saved.objectId)];
  const dependencies = new Map(chain.map(component => [component.id, component]));
  const flowMembers = new Set<string>();
  for (const parent of chain.slice(1)) {
    if (uiLayoutValues(parent).flow === 'absolute') continue;
    for (const component of components) if (component.parentId === parent.id && !component.objectId && component.childLayer !== 'background') {
      dependencies.set(component.id, component);
      flowMembers.add(component.id);
    }
  }
  const result: Diagnostic[] = [];
  const add = (message: string, severity: Diagnostic['severity'] = 'error') => result.push({ severity, code: 'ui.stageViewport.dynamic', message, help: '演出区域只读取静态设计布局。请取消相关布局绑定或动画，或在页面设置里解除引用并保留当前区域。', ui });
  for (const component of dependencies.values()) {
    if (Object.keys(component.propertyControls ?? {}).some(property => stageLayoutProperties.has(property) || property === 'visible' && flowMembers.has(component.id))) add(`演出区域依赖“${componentName(component)}”的布局，但该布局由参数动态控制；舞台暂不支持跟随运行时变形。`);
    if (flowMembers.has(component.id) && (component.visibleWhen || component.repeat)) add(`演出区域所在的排列包含动态显隐或重复对象“${componentName(component)}”，游戏中的位置可能改变；请改用静态布局。`);
  }
  for (const clip of project.ui.animations ?? []) {
    if (clip.pageId !== 'ui:say') continue;
    if (clip.tracks.some(track => dependencies.has(track.componentId) && stageLayoutProperties.has(track.property))) add(`界面动画“${clip.name}”包含演出区域对象或其布局依赖的移动轨道；舞台暂不支持跟随运行时变形。`);
  }
  for (const graph of projectGraphs(project)) {
    if (!stageGraphInScope(project, graph)) continue;
    for (const node of graph.nodes) {
      const properties = node.type === 'setUiProperty' ? (blueprintUiPropertyDefinition(node).rows ?? []).map(row => row.property)
        : node.type === 'playUiAnimationPreset' ? findUiAnimationPreset(project.ui, String(node.properties.presetId ?? ''))?.tracks.map(track => track.property) ?? []
        : node.type === 'animateUiProperty' || node.type === 'resetUiProperty' ? [String(node.properties.property)] : [];
      if (node.type !== 'resetUiComponent' && !properties.some(property => stageLayoutProperties.has(property) || property === 'visible')) continue;
      const targetId = stageWriteTarget(graph, node), target = targetId && dependencies.get(targetId);
      if (target && (node.type === 'resetUiComponent' || properties.some(property => stageLayoutProperties.has(property) || property === 'visible' && flowMembers.has(target.id)))) add(`蓝图“${graph.name}”中的“${node.name}”会改动演出区域依赖的“${componentName(target)}”布局；舞台暂不支持跟随运行时变形。`);
      else if (!targetId && graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'componentId')) add(`蓝图“${graph.name}”中的“${node.name}”动态选择布局目标，无法静态确认是否改动演出区域；对象引用只跟随设计布局，请勿用此节点移动舞台目标及其父级。`, 'warning');
    }
  }
  return result;
}

export function hasStageViewport(project: StageProject): boolean {
  return !!effectiveUiTheme(project.ui).pages?.say?.stageViewport || !!stageController(project);
}

export function setStageViewport(project: Project, viewport: StageViewport | null | undefined): void {
  const owner = project.ui.activeInstanceId ? project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId) : project.ui;
  if (!owner) throw new Error('界面方案已不存在，请重新选择。');
  if (viewport !== undefined) {
    const next = viewport === null ? null : stageViewportSchema.parse(viewport);
    requireProjectFormat(project, next?.objectId ? 13 : 5);
    (owner.pages ??= {}).say ??= {};
    owner.pages.say.stageViewport = next;
    return;
  }
  if (!owner.pages?.say) return;
  delete owner.pages.say.stageViewport;
  if (!Object.keys(owner.pages.say).length) delete owner.pages.say;
  if (!Object.keys(owner.pages).length) delete owner.pages;
}

export function setStageViewportObject(project: Project, objectId?: string): void {
  const current = stageViewport(project);
  if (objectId) {
    const resolved = resolveStageViewport(project, { ...current, objectId });
    if (resolved.problem) throw new Error(resolved.problem);
    setStageViewport(project, resolved.viewport);
    return;
  }
  const { objectId: previousObjectId, ...region } = current;
  if (previousObjectId) setStageViewport(project, region);
}

export function stageViewportMapping(project: StageProject, viewport?: StageViewport): StageViewportMapping {
  const region = stageViewportSchema.parse(viewport ? resolveStageViewport(project, viewport).viewport : stageViewport(project));
  const target = { x: region.x * project.width, y: region.y * project.height, width: region.width * project.width, height: region.height * project.height };
  const scale = region.fit === 'cover' ? Math.max(region.width, region.height) : Math.min(region.width, region.height);
  const width = project.width * scale, height = project.height * scale;
  const offsetX = target.x + (target.width - width) / 2, offsetY = target.y + (target.height - height) / 2;
  return { viewport: target, content: { x: offsetX, y: offsetY, width, height }, scale, offsetX, offsetY };
}
