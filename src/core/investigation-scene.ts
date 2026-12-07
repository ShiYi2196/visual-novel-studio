import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins } from './blueprint';
import { availableBlueprintName } from './blueprint-names';
import { saveGamePreset, type GamePreset } from './game-presets';
import { investigationSceneDraftSchema, investigationSceneOutputIds, type InvestigationPoint, type InvestigationScene, type InvestigationSceneDraft } from './investigation-scene-schema';
import { makeId, uiComponentLimit, type BlueprintGraph, type BlueprintNode, type CustomUiPage, type Project, type UiComponent, type UiPageInterface } from './model';
import { cloneData, projectReadSnapshot } from './project-mutation';
import { projectIdentities, projectReferences, referenceContext, rewriteReferences, gamePresetShape } from './project-references';
import { uiObjectsRemovalProblem } from './ui-objects';
import { duplicateUiPageBlueprint } from './ui-page-blueprint-copy';
import { defaultConfirmationPageId } from './ui-confirmation';
import { uiPageOpeningPresets } from './ui-page-opening';

export { investigationSceneOutputIds, maxInvestigationPoints, type InvestigationPoint, type InvestigationSceneDraft } from './investigation-scene-schema';

type Rect = Pick<InvestigationPoint, 'x' | 'y' | 'width' | 'height'>;
type Bindings = InvestigationScene['bindings'];
type PointBinding = Bindings['points'][number];
type SceneTarget = { page: CustomUiPage; graph: BlueprintGraph; bindings: Bindings };
type SceneIds = { presetId?: string; pageId?: string; graphId?: string };

const { clue: cluePort, pointId: pointPort } = investigationSceneOutputIds;
const fullRect: Rect = { x: 0, y: 0, width: 1, height: 1 };
const clear = '#00000000';
const panel = '#172E2DEA';
const paper = '#F4F0DF';

export function makeInvestigationPoint(index = 0, patch: Partial<InvestigationPoint> = {}): InvestigationPoint {
  return { id: makeId('point'), name: `互动点 ${index + 1}`, x: .10 + index % 3 * .28, y: .36 + Math.floor(index / 3) % 3 * .15,
    width: .23, height: .105, display: 'label', content: '', result: '', interaction: 'inspect', ...patch };
}

export function makeInvestigationSceneDraft(name = '互动场景'): InvestigationSceneDraft {
  return { name, title: name, description: '选择场景中的物件进行互动。', points: [
    makeInvestigationPoint(0, { name: '桌上的便签', content: '便签记着一个陌生的地址。', result: '陌生的地址' }),
    makeInvestigationPoint(1, { name: '旧钥匙', content: '钥匙柄上刻着一个编号。', result: '钥匙编号' }),
  ] };
}

function outputContract(): UiPageInterface {
  return { version: 1, inputs: [], outputs: [
    { id: cluePort, name: '返回内容', direction: 'output', dataType: 'string', required: false, defaultValue: '' },
    { id: pointPort, name: '互动点编号', direction: 'output', dataType: 'string', required: false, defaultValue: '' },
  ] };
}

function sceneConflict(message: string): never {
  throw new Error(`互动场景已在界面设计器中修改：${message}。请在界面或事件图中继续编辑。`);
}

function boundComponent(page: CustomUiPage, id: string, kind: UiComponent['kind'], objectId?: string): UiComponent {
  const found = page.components.find(component => component.id === id);
  if (!found || found.kind !== kind || found.objectId !== objectId || kind === 'panel' && !found.objectRoot) sceneConflict('场景组件不存在，或已移动到其他对象');
  return found;
}

function boundNode(graph: BlueprintGraph, id: string, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}): BlueprintNode {
  const found = graph.nodes.find(node => node.id === id);
  if (!found || found.type !== type || Object.entries(properties).some(([key, value]) => found.properties[key] !== value)) sceneConflict('互动点的事件或属性目标已更换');
  return found;
}

function sceneTarget(project: Project, preset: GamePreset): SceneTarget {
  const bindings = preset.scene?.bindings;
  if (!bindings) throw new Error('这个玩法预设没有场景交互编辑结构。');
  const page = project.ui.customPages.find(item => item.id === preset.pageId);
  const graph = project.blueprints.find(item => item.id === bindings.graphId);
  if (!page || !graph || graph.kind !== 'ui' || graph.uiPageId !== page.id || graph.uiInstanceId) sceneConflict('场景页或专属事件图已不存在');
  const componentIds = [bindings.backgroundId, bindings.backgroundImageId, bindings.titleId, bindings.descriptionId, bindings.detailId, bindings.completeId, bindings.cancelId,
    ...bindings.points.flatMap(point => [point.objectId, point.imageId, point.textId, point.buttonId])];
  const nodeIds = bindings.points.flatMap(point => [point.eventId, point.detailNodeId, point.clueNodeId, point.pointNodeId, point.operationsNodeId, point.closeNodeId, point.waitingNodeId].filter(Boolean));
  if (new Set(componentIds).size !== componentIds.length || new Set(nodeIds).size !== nodeIds.length) sceneConflict('多个场景字段绑定了同一组件或事件');
  return { page, graph, bindings };
}

function requireEditableObject(component: UiComponent): void {
  const controls = Object.keys(component.propertyControls ?? {});
  if (component.editor?.locked || component.parentId || component.transformInput || component.active === false || component.visible === false || component.visibleWhen
    || controls.some(key => ['x', 'y', 'width', 'height', 'visible', 'layoutRotation', 'scaleX', 'scaleY'].includes(key))
    || component.layout && Object.keys(component.layout).length) sceneConflict('互动区被锁定或使用了自定义定位、可见性或变换');
}

function requireStaticMember(component: UiComponent, properties: string[]): void {
  if (component.editor?.locked || component.active === false || component.visibleWhen || properties.some(key => component.propertyControls?.[key])) sceneConflict('场景字段已由别的参数或布局控制');
}

function pointChain(graph: BlueprintGraph, binding: PointBinding): BlueprintNode[] {
  const pageId = graph.uiPageId!;
  const chain = [boundNode(graph, binding.eventId, 'eventClick', { componentId: binding.buttonId })];
  if (binding.waitingNodeId) {
    if (!binding.closeNodeId) sceneConflict('阅读确认没有接到完成互动');
    chain.push(boundNode(graph, binding.waitingNodeId, 'confirmMessage', { pageId: defaultConfirmationPageId }));
  }
  chain.push(boundNode(graph, binding.detailNodeId, 'setUiProperty', { property: 'text' }),
    boundNode(graph, binding.clueNodeId, 'setPageOutput', { pageId, parameterId: cluePort }),
    boundNode(graph, binding.pointNodeId, 'setPageOutput', { pageId, parameterId: pointPort, value: binding.id }));
  if (binding.operationsNodeId) chain.push(boundNode(graph, binding.operationsNodeId, 'runClickPlan'));
  if (binding.closeNodeId) chain.push(boundNode(graph, binding.closeNodeId, 'closeUiPage', { pageId, reason: 'completed' }));
  return chain;
}

const chainOutput = (node: BlueprintNode) => node.type === 'eventClick' ? 'exec' : node.type === 'confirmMessage' ? 'yes' : 'exec_out';
const waitsForReading = (point: InvestigationPoint) => point.interaction === 'complete' && !!point.content.trim();

function chainLinks(graph: BlueprintGraph, chain: readonly BlueprintNode[]): Set<string> {
  const expected = new Set<string>();
  for (let index = 0; index + 1 < chain.length; index++) {
    const from = chain[index], to = chain[index + 1];
    const matches = graph.links.filter(link => link.fromNodeId === from.id && link.fromPinId === chainOutput(from) && link.toNodeId === to.id && link.toPinId === 'exec_in');
    if (matches.length !== 1) sceneConflict('互动点的执行顺序已改变');
    expected.add(matches[0].id);
  }
  const nodes = new Set(chain.map(node => node.id));
  const last = chain.at(-1)!;
  if (graph.links.some(link => nodes.has(link.toNodeId) && !expected.has(link.id)
    && chain.find(node => node.id === link.toNodeId)?.pins.find(pin => pin.id === link.toPinId)?.dataType === 'exec'
    || nodes.has(link.fromNodeId) && !expected.has(link.id) && link.fromNodeId !== last.id
    && chain.find(node => node.id === link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId)?.dataType === 'exec'
    && !(link.fromNodeId === bindingOperation(chain)?.id && link.fromPinId === 'aborted'))) sceneConflict('互动点的基础执行顺序已改变');
  return expected;
}

const bindingOperation = (chain: readonly BlueprintNode[]) => chain.find(node => node.type === 'runClickPlan');

function readPoint(target: SceneTarget, binding: PointBinding): InvestigationPoint {
  const { page, graph, bindings } = target;
  const root = boundComponent(page, binding.objectId, 'panel');
  const image = boundComponent(page, binding.imageId, 'image', root.id);
  const text = boundComponent(page, binding.textId, 'text', root.id);
  const button = boundComponent(page, binding.buttonId, 'button', root.id);
  requireEditableObject(root);
  requireStaticMember(image, ['image', 'visible']);
  requireStaticMember(text, ['text', 'visible']);
  requireStaticMember(button, ['visible', 'enabled']);
  if (button.visible === false || button.disabled || button.enabledWhen || button.region?.mode === 'custom') sceneConflict('互动点的点击区域或可用状态由界面单独控制');
  const chain = pointChain(graph, binding);
  chainLinks(graph, chain);
  const description = chain.find(node => node.id === binding.detailNodeId)!;
  const clue = chain.find(node => node.id === binding.clueNodeId)!.properties.value;
  const content = binding.waitingNodeId ? chain[1].properties.message : description.properties.value;
  if (description.properties.componentId !== bindings.detailId || typeof content !== 'string' || typeof clue !== 'string') sceneConflict('互动文字或线索改用了自定义值');
  const display = image.visible !== false && image.imageMode === 'image' ? 'image' : text.visible !== false ? 'label' : 'hidden';
  return { id: binding.id, name: (display === 'label' ? text.text : root.name) || root.name || '互动点', x: root.x, y: root.y, width: root.width, height: root.height,
    display, ...(image.assetId && { assetId: image.assetId }), content, result: clue,
    interaction: binding.closeNodeId ? 'complete' : 'inspect' };
}

export function readInvestigationScene(project: Project, preset: GamePreset): InvestigationSceneDraft {
  const target = sceneTarget(project, preset), { page, bindings } = target;
  boundComponent(page, bindings.backgroundId, 'panel');
  const image = boundComponent(page, bindings.backgroundImageId, 'image', bindings.backgroundId);
  const title = page.components.find(component => component.id === bindings.titleId);
  const description = page.components.find(component => component.id === bindings.descriptionId);
  if (title?.kind !== 'text' || description?.kind !== 'text') sceneConflict('标题或说明组件已不存在');
  requireStaticMember(image, ['image', 'visible']);
  requireStaticMember(title, ['text']);
  requireStaticMember(description, ['text']);
  const value = { name: preset.name, title: title.text, description: description.text, ...(image.assetId && { backgroundAssetId: image.assetId }),
    points: bindings.points.map(point => readPoint(target, point)) };
  const parsed = investigationSceneDraftSchema.safeParse(value);
  if (!parsed.success) sceneConflict('现场文字或互动区超出了编辑器能表示的范围');
  return parsed.data;
}

function object(page: CustomUiPage, name: string, rect: Rect, layer: number): UiComponent {
  const { x, y, width, height } = rect;
  const root: UiComponent = { id: makeId('ui_object'), page: 'custom', kind: 'panel', text: '', objectRoot: true, name, layer, x, y, width, height };
  page.components.push(root);
  return root;
}

function member(page: CustomUiPage, root: UiComponent, kind: UiComponent['kind'], name: string, patch: Partial<UiComponent> = {}): UiComponent {
  const result: UiComponent = { id: makeId('ui'), page: 'custom', kind, text: '', objectId: root.id, name, ...fullRect, ...patch };
  page.components.push(result);
  return result;
}

function textObject(page: CustomUiPage, name: string, rect: Rect, fontSize: number): UiComponent {
  const root = object(page, name, rect, 200);
  return member(page, root, 'text', name, { style: { textColor: paper, fontSize } });
}

function node(project: Project, graph: BlueprintGraph, type: BlueprintNode['type'], x: number, y: number, properties: BlueprintNode['properties']): BlueprintNode {
  const result = blueprintNodeDefaults(type);
  Object.assign(result, { x, y, properties: { ...result.properties, ...properties } });
  graph.nodes.push(result);
  synchronizeBlueprintNodeValuePins(project, graph, result);
  return result;
}

function wire(graph: BlueprintGraph, from: BlueprintNode, to: BlueprintNode): void {
  const issue = connectBlueprintPins(graph, from.id, chainOutput(from), to.id, 'exec_in');
  if (issue) throw new Error(issue);
}

function footer(project: Project, page: CustomUiPage, graph: BlueprintGraph, cancel: boolean): UiComponent {
  const name = cancel ? '取消互动' : '完成互动';
  const root = object(page, name, { x: cancel ? .64 : .80, y: .86, width: .14, height: .065 }, 201);
  member(page, root, 'image', '按钮图像', { imageMode: 'color', style: { background: panel, hoverBackground: '#3A6359', pressedBackground: '#263E37' } });
  member(page, root, 'text', '按钮文字', { text: name, style: { textColor: paper, fontSize: 22, align: 'center', textBox: 'caption' } });
  const button = member(page, root, 'button', '点击交互', { skin: { hideText: true },
    style: { background: clear, hoverBackground: clear, pressedBackground: clear, selectedBackground: clear, disabledBackground: clear } });
  const position = cancel ? 230 : 0;
  const click = node(project, graph, 'eventClick', 0, position, { componentId: button.id });
  const close = node(project, graph, 'closeUiPage', 340, position, { pageId: page.id, reason: cancel ? 'cancelled' : 'completed' });
  wire(graph, click, close);
  return button;
}

function createScene(project: Project, name: string, ids?: SceneIds): SceneTarget {
  if (project.ui.customPages.length >= 64 || project.blueprints.length >= 256) throw new Error('自定义页面或蓝图数量已达上限。');
  const page: CustomUiPage = { id: ids?.pageId ?? makeId('page'), name, modal: true, opening: { ...uiPageOpeningPresets.page.value }, components: [], background: '#172321' };
  const graph: BlueprintGraph = { id: ids?.graphId ?? makeId('graph'), kind: 'ui', uiPageId: page.id,
    name: availableBlueprintName(project, name.slice(0, 100) + ' · 场景交互'), nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
  if (project.ui.customPages.some(item => item.id === page.id) || [...project.blueprints, ...project.timelinePresets ?? []].some(item => item.id === graph.id)) throw new Error('互动场景页面或事件图编号已存在。');
  project.ui.customPages.push(page);
  project.blueprints.push(graph);
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces, [page.id]: outputContract() };
  const background = object(page, '现场底图', fullRect, -100);
  const backgroundImage = member(page, background, 'image', '底图', { imageMode: 'image', visible: false, style: { imageFit: 'stretch' } });
  const header = object(page, '场景抬头衬底', { x: .045, y: .04, width: .91, height: .22 }, 199);
  member(page, header, 'image', '抬头衬底', { imageMode: 'color', style: { background: panel } });
  const title = textObject(page, '现场标题', { x: .065, y: .065, width: .87, height: .09 }, 40);
  const description = textObject(page, '场景说明', { x: .065, y: .165, width: .87, height: .08 }, 24);
  const detailRoot = object(page, '互动内容提示', { x: .06, y: .75, width: .88, height: .10 }, 200);
  const detail = member(page, detailRoot, 'text', '互动内容', { style: { textColor: paper, fontSize: 26, outlineWidth: 2, outlineColor: '#101D1B' } });
  const complete = footer(project, page, graph, false), cancel = footer(project, page, graph, true);
  return { page, graph, bindings: { graphId: graph.id, backgroundId: background.id, backgroundImageId: backgroundImage.id, titleId: title.id,
    descriptionId: description.id, detailId: detail.id, completeId: complete.id, cancelId: cancel.id, points: [] } };
}

function createPoint(project: Project, target: SceneTarget, point: InvestigationPoint): PointBinding {
  const { page, graph, bindings } = target;
  const root = object(page, point.name, point, 0);
  const image = member(page, root, 'image', '互动点图像', { imageMode: 'color', style: { background: '#285649E8', imageFit: 'contain' } });
  const text = member(page, root, 'text', '互动点文字', { style: { textColor: paper, fontSize: 24, align: 'center' } });
  const button = member(page, root, 'button', '点击交互', { skin: { hideText: true }, buttonBehaviors: { sound: false },
    style: { background: clear, hoverBackground: clear, pressedBackground: clear, selectedBackground: clear, disabledBackground: clear } });
  const y = Math.max(230, ...graph.nodes.map(item => item.y)) + 240;
  const event = node(project, graph, 'eventClick', 0, y, { componentId: button.id });
  const detail = node(project, graph, 'setUiProperty', 340, y, { componentId: bindings.detailId, property: 'text', value: '' });
  const clue = node(project, graph, 'setPageOutput', 680, y, { pageId: page.id, parameterId: cluePort, value: '' });
  const selection = node(project, graph, 'setPageOutput', 1020, y, { pageId: page.id, parameterId: pointPort, value: point.id });
  wire(graph, event, detail); wire(graph, detail, clue); wire(graph, clue, selection);
  return { id: point.id, objectId: root.id, imageId: image.id, textId: text.id, buttonId: button.id, eventId: event.id,
    detailNodeId: detail.id, clueNodeId: clue.id, pointNodeId: selection.id };
}

function applyPoint(project: Project, target: SceneTarget, point: InvestigationPoint, binding: PointBinding): PointBinding {
  const { page, graph } = target;
  const root = boundComponent(page, binding.objectId, 'panel');
  const image = boundComponent(page, binding.imageId, 'image', root.id);
  const text = boundComponent(page, binding.textId, 'text', root.id);
  const { x, y, width, height } = point;
  Object.assign(root, { x, y, width, height, name: point.name });
  image.imageMode = point.display === 'image' ? 'image' : 'color';
  image.visible = point.display !== 'hidden';
  if (point.assetId) image.assetId = point.assetId; else delete image.assetId;
  text.visible = point.display === 'label';
  text.text = point.name;
  const chain = pointChain(graph, binding), event = chain[0];
  const detail = chain.find(item => item.id === binding.detailNodeId)!;
  const tail = chain.find(item => item.id === (binding.operationsNodeId ?? binding.pointNodeId))!;
  chain.find(item => item.id === binding.clueNodeId)!.properties.value = point.result;
  const reading = waitsForReading(point);
  detail.properties.value = reading ? '' : point.content;
  const updated = { ...binding };
  if (point.interaction === 'complete' && !binding.closeNodeId) {
    if (graph.links.some(link => link.fromNodeId === tail.id && link.fromPinId === 'exec_out')) sceneConflict('该互动点已有后续事件，请在事件图中设置结束行为');
    const close = node(project, graph, 'closeUiPage', tail.x + 340, tail.y, { pageId: page.id, reason: 'completed' });
    wire(graph, tail, close);
    updated.closeNodeId = close.id;
  } else if (point.interaction === 'inspect' && binding.closeNodeId) {
    if (graph.links.some(link => link.fromNodeId === binding.closeNodeId)) sceneConflict('结束互动后还有自定义事件，请先在事件图中调整');
    graph.nodes = graph.nodes.filter(item => item.id !== binding.closeNodeId);
    graph.links = graph.links.filter(link => link.toNodeId !== binding.closeNodeId);
    delete updated.closeNodeId;
  }
  if (reading) {
    const waiting = binding.waitingNodeId ? chain[1] : node(project, graph, 'confirmMessage', event.x + 170, event.y + 125, { pageId: defaultConfirmationPageId });
    waiting.properties.message = point.content;
    if (!binding.waitingNodeId) {
      wire(graph, event, waiting);
      wire(graph, waiting, detail);
      updated.waitingNodeId = waiting.id;
    }
  } else if (binding.waitingNodeId) {
    graph.nodes = graph.nodes.filter(item => item.id !== binding.waitingNodeId);
    graph.links = graph.links.filter(link => link.fromNodeId !== binding.waitingNodeId && link.toNodeId !== binding.waitingNodeId);
    wire(graph, event, detail);
    delete updated.waitingNodeId;
  }
  return updated;
}

function removedPointPlans(project: Project, graph: BlueprintGraph, removedNodes: ReadonlySet<string>) {
  const references = projectReferences(project), graphIndex = project.blueprints.findIndex(item => item.id === graph.id);
  return new Set(graph.nodes.flatMap(node => {
    if (!removedNodes.has(node.id) || node.type !== 'runClickPlan') return [];
    const plan = project.ui.clickPlans?.find(item => item.id === node.properties.planId && !item.reusable);
    if (!plan || references.some(found => found.role === 'use' && found.kind === 'uiClickPlan' && found.id === plan.id
      && !(found.path[0] === 'blueprints' && found.path[1] === graphIndex && found.path[2] === 'nodes' && removedNodes.has(graph.nodes[Number(found.path[3])]?.id)))) return [];
    return [plan.id];
  }));
}

function removalSafety(project: Project, preset: GamePreset, target: SceneTarget, removed: readonly PointBinding[], closing: readonly string[]): void {
  const { page, graph } = target;
  const componentIds = new Set(removed.flatMap(point => [point.objectId, point.imageId, point.textId, point.buttonId]));
  const nodeIds = new Set([...removed.flatMap(point => pointChain(graph, point).map(node => node.id)), ...closing]);
  if (!componentIds.size && !nodeIds.size) return;
  if (graph.links.some(link => nodeIds.has(link.fromNodeId) && !nodeIds.has(link.toNodeId)
    && !target.bindings.points.some(point => closing.includes(point.waitingNodeId ?? '') && link.fromNodeId === point.waitingNodeId && link.fromPinId === 'yes' && link.toNodeId === point.detailNodeId && link.toPinId === 'exec_in'))) throw new Error('互动点仍连接自定义后续事件，请先在事件图中解除连线。');
  const graphIndex = project.blueprints.findIndex(item => item.id === graph.id);
  const pageIndex = project.ui.customPages.findIndex(item => item.id === page.id);
  const presetIndex = project.gamePresets?.findIndex(item => item.id === preset.id);
  const pointNodes = new Set(graph.nodes.flatMap((item, index) => nodeIds.has(item.id) ? [index] : []));
  const plans = removedPointPlans(project, graph, nodeIds);
  if (page.components.some(component => !componentIds.has(component.id) && (component.parentId && componentIds.has(component.parentId) || component.objectId && componentIds.has(component.objectId)))) {
    throw new Error('该互动点还有作者添加的对象或组件，请先在界面设计器中移走再删除。');
  }
  for (const component of page.components.filter(item => componentIds.has(item.id))) {
    if (component.editor?.locked || component.controller || component.scriptBehaviors?.length || component.propertyControls && Object.keys(component.propertyControls).length
      || component.events || component.blueprintId || component.action || component.confirmBeforeClick) {
      throw new Error(`「${component.name ?? component.id}」仍含作者设置，请在界面设计器中处理后再删除。`);
    }
  }
  for (const found of projectReferences(project)) {
    if (found.role !== 'use' || !(found.kind === 'component' && componentIds.has(found.id) || found.kind === 'graphNode' && nodeIds.has(found.id) && (!found.owner || found.owner.id === graph.id))) continue;
    const { path } = found;
    if (path[0] === 'gamePresets' && path[1] === presetIndex && path[2] === 'scene') continue;
    if (path[0] === 'ui' && path[1] === 'clickPlans' && plans.has(project.ui.clickPlans?.[Number(path[2])]?.id ?? '')) continue;
    if (path[0] === 'blueprints' && path[1] === graphIndex && (path[2] === 'nodes' && pointNodes.has(Number(path[3])) || path[2] === 'links')) continue;
    if (path[0] === 'ui' && path[1] === 'customPages' && path[2] === pageIndex && path[3] === 'components'
      && componentIds.has(page.components[Number(path[4])]?.id) && path[5] === 'objectId') continue;
    throw new Error(`互动点仍被其他对象、事件或资源引用（${found.id}），请先解除引用。`);
  }
  const candidate: Project = { ...project, ui: { ...project.ui, clickPlans: project.ui.clickPlans?.filter(plan => !plans.has(plan.id)) }, gamePresets: project.gamePresets?.filter(item => item.id !== preset.id),
    blueprints: project.blueprints.map(item => item.id === graph.id ? { ...item, nodes: item.nodes.filter(node => !nodeIds.has(node.id)),
      links: item.links.filter(link => !nodeIds.has(link.toNodeId) && !nodeIds.has(link.fromNodeId)) } : item) };
  const problem = uiObjectsRemovalProblem(candidate, [...componentIds]);
  if (problem) throw new Error(problem);
}

function checkAssets(project: Project, draft: InvestigationSceneDraft): void {
  const images = new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
  if (draft.backgroundAssetId && !images.has(draft.backgroundAssetId)) throw new Error('现场底图不存在或不是图片素材。');
  for (const point of draft.points) {
    if (point.assetId && !images.has(point.assetId) || point.display === 'image' && !point.assetId) throw new Error(`请选择「${point.name}」的有效图片素材。`);
  }
}

function newCandidate(project: Project): Project {
  return { ...project, ui: { ...project.ui, customPages: [...project.ui.customPages] }, blueprints: [...project.blueprints] };
}

function commitCandidate(project: Project, candidate: Project): void {
  project.ui = candidate.ui;
  project.blueprints = candidate.blueprints;
  if (project.timelinePresets !== candidate.timelinePresets) project.timelinePresets = candidate.timelinePresets;
  if (project.extensions !== candidate.extensions) project.extensions = candidate.extensions;
  project.gamePresets = candidate.gamePresets;
  project.schemaVersion = candidate.schemaVersion;
}

export function applyInvestigationScene(project: Project, draft: InvestigationSceneDraft, existingPresetId?: string, ids?: SceneIds): GamePreset {
  const parsed = investigationSceneDraftSchema.safeParse(draft);
  if (!parsed.success) throw new Error(`请检查互动场景中的名称、文字与互动区尺寸。${parsed.error.issues[0]?.message ?? ''}`);
  const value = parsed.data;
  const prior = projectReadSnapshot(project), candidate = newCandidate(prior);
  checkAssets(prior, value);
  const existing = existingPresetId ? prior.gamePresets?.find(preset => preset.id === existingPresetId) : undefined;
  if (existingPresetId && !existing) throw new Error('要编辑的互动场景已不存在。');
  if (existing && prior.extensions?.installed.some(record => record.resources.some(resource => resource.kind === 'gamePreset' && resource.projectId === existing.id))) {
    throw new Error('这是扩展提供的互动场景。请先复制为独立场景，再编辑。');
  }
  if (existing && prior.gamePresets?.some(preset => preset.id !== existing.id && preset.pageId === existing.pageId)) throw new Error('此场景页面仍由另一个玩法预设共用，请先复制为独立场景。');
  let target: SceneTarget;
  if (existing) {
    readInvestigationScene(prior, existing);
    const original = sceneTarget(prior, existing);
    const points = new Map(value.points.map(point => [point.id, point]));
    const removed = original.bindings.points.filter(point => !points.has(point.id));
    const closing = original.bindings.points.flatMap(binding => {
      const point = points.get(binding.id);
      if (!point) return [];
      return [
        ...(binding.closeNodeId && point.interaction === 'inspect' ? [binding.closeNodeId] : []),
        ...(binding.waitingNodeId && !waitsForReading(point) ? [binding.waitingNodeId] : []),
      ];
    });
    removalSafety(prior, existing, original, removed, closing);
    const page = cloneData(original.page), graph = cloneData(original.graph), bindings = cloneData(original.bindings);
    const removedNodes = new Set(removed.flatMap(point => pointChain(graph, point).map(node => node.id)));
    const removedPlans = removedPointPlans(prior, original.graph, removedNodes);
    if (removedPlans.size) candidate.ui.clickPlans = prior.ui.clickPlans?.filter(plan => !removedPlans.has(plan.id));
    const removedComponents = new Set(removed.flatMap(point => [point.objectId, point.imageId, point.textId, point.buttonId]));
    page.components = page.components.filter(component => !removedComponents.has(component.id));
    graph.nodes = graph.nodes.filter(node => !removedNodes.has(node.id));
    graph.links = graph.links.filter(link => !removedNodes.has(link.fromNodeId) && !removedNodes.has(link.toNodeId));
    candidate.ui.customPages = candidate.ui.customPages.map(item => item.id === page.id ? page : item);
    candidate.blueprints = candidate.blueprints.map(item => item.id === graph.id ? graph : item);
    if (page.name === existing.name) page.name = value.name;
    target = { page, graph, bindings };
  } else target = createScene(candidate, value.name, ids);
  const { page, graph, bindings } = target;
  if (page.components.length + value.points.filter(point => !bindings.points.some(binding => binding.id === point.id)).length * 4 > uiComponentLimit) throw new Error('此页组件数量已达上限。');
  const background = boundComponent(page, bindings.backgroundImageId, 'image', bindings.backgroundId);
  if (value.backgroundAssetId) background.assetId = value.backgroundAssetId; else delete background.assetId;
  background.visible = !!value.backgroundAssetId;
  page.components.find(component => component.id === bindings.titleId)!.text = value.title ?? value.name;
  page.components.find(component => component.id === bindings.descriptionId)!.text = value.description;
  const previous = new Map(bindings.points.map(point => [point.id, point]));
  bindings.points = value.points.map(point => applyPoint(candidate, target, point, previous.get(point.id) ?? createPoint(candidate, target, point)));
  if (graph.nodes.length > 512 || graph.links.length > 2048) throw new Error('场景事件图已达节点或连线上限。');
  const presetId = existing?.id ?? ids?.presetId ?? makeId('preset');
  if (!existing && candidate.gamePresets?.some(preset => preset.id === presetId)) throw new Error('互动场景编号已存在。');
  saveGamePreset(candidate, { ...existing, id: presetId, name: value.name, pageId: page.id, scene: { version: existing?.scene?.version ?? 1, kind: 'hotspotScene', bindings } });
  commitCandidate(project, candidate);
  return candidate.gamePresets!.find(preset => preset.id === presetId)!;
}

export function duplicateInvestigationScene(project: Project, sourcePreset: GamePreset | string, name?: string): GamePreset {
  const prior = projectReadSnapshot(project), candidate = newCandidate(prior);
  const source = typeof sourcePreset === 'string' ? prior.gamePresets?.find(preset => preset.id === sourcePreset) : sourcePreset;
  if (!source) throw new Error('要复制的互动场景已不存在。');
  sceneTarget(prior, source);
  const presetId = makeId('preset');
  const context = referenceContext(projectIdentities(prior), prior.variables, prior);
  duplicateUiPageBlueprint(candidate, source.pageId, { name, completeCopy: (draft, page, identity) => {
    const copied = rewriteReferences(source, gamePresetShape, found => identity(found.id), context);
    const preset = { ...copied, id: presetId, name: page.name };
    readInvestigationScene(draft, preset);
    saveGamePreset(draft, preset);
  } });
  commitCandidate(project, candidate);
  return candidate.gamePresets!.find(item => item.id === presetId)!;
}
