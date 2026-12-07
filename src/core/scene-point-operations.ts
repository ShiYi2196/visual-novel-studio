import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins } from './blueprint';
import { applyInvestigationScene, makeInvestigationPoint, readInvestigationScene } from './investigation-scene';
import { makeId, type Project } from './model';
import { cloneData, mutateProject, projectReadSnapshot } from './project-mutation';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { uiClickPlanSchema, type UiClickPlan } from './ui-interaction-stack-schema';
import { uiAncestors } from './ui-hierarchy';
import { uiClickPlanUsageCount } from './ui-click-steps-authoring';
import { projectIdentities, referenceContext, rewriteReferences, uiClickPlanShape } from './project-references';

export function scenePointOperations(project: Project, presetId: string, pointId: string) {
  const preset = project.gamePresets?.find(item => item.id === presetId);
  const binding = preset?.scene?.bindings.points.find(item => item.id === pointId);
  const graph = project.blueprints.find(item => item.id === preset?.scene?.bindings.graphId);
  const operation = graph?.nodes.find(item => item.id === binding?.operationsNodeId && item.type === 'runClickPlan');
  const plan = project.ui.clickPlans?.find(item => item.id === operation?.properties.planId);
  const button = project.ui.customPages.find(page => page.id === preset?.pageId)?.components.find(item => item.id === binding?.buttonId);
  return { preset, binding, graph, operation, plan, button };
}

export function editScenePointOperations(project: Project, presetId: string, pointId: string, edit: (plan: UiClickPlan) => void) {
  const before = projectReadSnapshot(project);
  const next = mutateProject(before, draft => {
    const { preset, binding, graph, operation, plan, button } = scenePointOperations(draft, presetId, pointId);
    if (!preset?.scene || !binding || !graph || !button) throw new Error('互动点已不存在。');
    if (draft.extensions?.installed.some(record => record.resources.some(resource => resource.kind === 'gamePreset' && resource.projectId === presetId))) throw new Error('请先复制扩展场景再编辑。');
    const peers = draft.ui.customPages.find(page => page.id === preset.pageId)!.components;
    if (button.editor?.locked || uiAncestors(peers, button.id).some(item => item.editor?.locked)) throw new Error('互动点或所属对象已锁定。');
    readInvestigationScene(draft, preset);
    if (operation && !plan) throw new Error('原点击操作已不存在，请先恢复它。');
    if (plan && (plan.reusable || uiClickPlanUsageCount(draft, plan.id) !== 1)) throw new Error('这些操作已由其他入口共用，请在事件图中编辑或先分离副本。');
    const updated: UiClickPlan = plan ? cloneData(plan) : { version: 1, id: makeId('scene_operations'), name: `${preset.name} · 互动操作`.slice(0, 120), steps: [] };
    edit(updated);
    const checked = uiClickPlanSchema.parse(updated);
    if (!operation) {
      const tail = graph.nodes.find(item => item.id === binding.pointNodeId)!;
      const continuation = graph.links.filter(link => link.fromNodeId === tail.id && link.fromPinId === 'exec_out');
      const call = blueprintNodeDefaults('runClickPlan');
      Object.assign(call, { x: tail.x + 340, y: tail.y + 130, properties: { planId: checked.id } });
      graph.nodes.push(call); binding.operationsNodeId = call.id;
      graph.links = graph.links.filter(link => !continuation.includes(link));
      const problem = connectBlueprintPins(graph, tail.id, 'exec_out', call.id, 'exec_in');
      if (problem) throw new Error(problem);
      graph.links.push(...continuation.map(link => ({ ...link, fromNodeId: call.id })));
    }
    draft.ui.clickPlans = plan ? draft.ui.clickPlans!.map(item => item.id === plan.id ? checked : item) : [...draft.ui.clickPlans ?? [], checked];
    preset.scene.version = 2;
    synchronizeBlueprintNodeValuePins(draft, graph, graph.nodes.find(item => item.id === binding.operationsNodeId)!);
    requireProjectFormat(draft, pageAndBindingFormat(draft));
  });
  for (const key of ['ui', 'blueprints', 'gamePresets', 'schemaVersion'] as const) if (next[key] !== before[key]) Object.assign(project, { [key]: next[key] });
}

export function duplicateScenePoint(project: Project, presetId: string, pointId: string): string {
  const before = projectReadSnapshot(project);
  let copiedId = '';
  const next = mutateProject(before, draft => {
    const source = scenePointOperations(draft, presetId, pointId);
    if (!source.preset || !source.binding || !source.graph) throw new Error('原互动点已不存在。');
    const value = readInvestigationScene(draft, source.preset), original = value.points.find(point => point.id === pointId);
    if (!original) throw new Error('原互动点已不存在。');
    const ownedNodes = new Set([source.binding.eventId, source.binding.detailNodeId, source.binding.clueNodeId, source.binding.pointNodeId, source.binding.waitingNodeId, source.binding.operationsNodeId, source.binding.closeNodeId].filter(Boolean));
    if (source.graph.links.some(link => ownedNodes.has(link.fromNodeId) && !ownedNodes.has(link.toNodeId) || !ownedNodes.has(link.fromNodeId) && ownedNodes.has(link.toNodeId))) throw new Error('此互动点还连接了自定义事件，请在事件图中复制这些连线。');
    const copy = makeInvestigationPoint(value.points.length, { ...original, id: makeId('point'), name: original.name.slice(0, 115) + ' 副本', x: Math.min(1 - original.width, original.x + .025), y: Math.min(1 - original.height, original.y + .025) });
    copiedId = copy.id;
    applyInvestigationScene(draft, { ...value, points: [...value.points, copy] }, presetId);
    if (!source.plan) return;
    const target = scenePointOperations(draft, presetId, copiedId).binding!;
    const mapping = new Map(['objectId', 'imageId', 'textId', 'buttonId'].map(key => [source.binding![key as keyof typeof target], target[key as keyof typeof target]]));
    const copiedPlan = rewriteReferences(source.plan, uiClickPlanShape, found => found.kind === 'component' ? mapping.get(found.id) : undefined, referenceContext(projectIdentities(draft), draft.variables, draft));
    editScenePointOperations(draft, presetId, copiedId, plan => Object.assign(plan, cloneData(copiedPlan), { id: plan.id, name: `${copy.name} · 点击操作`.slice(0, 120) }));
  });
  for (const key of ['ui', 'blueprints', 'gamePresets', 'schemaVersion'] as const) if (next[key] !== before[key]) Object.assign(project, { [key]: next[key] });
  return copiedId;
}
