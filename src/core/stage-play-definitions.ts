import { createBlueprintGraph } from './blueprint';
import { blueprintNodeCapabilities } from './blueprint-capability-types';
import { blueprintMinigameHosts } from './blueprint-minigame-hosts';
import { availableBlueprintName } from './blueprint-names';
import { makeId, type BlueprintGraph, type CustomUiPage, type MinigameDefinition, type Project, type UiClickPlan } from './model';
import { sameProjectValue } from './project-history';
import { collectReferences, customPageShape, graphShape, uiClickPlanShape, type ReferenceShape } from './project-references';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { stageObjectId } from './stage-object-schema';
import { uiClickPlanRows } from './ui-click-plan-structure';
import { uiPageControllerProjection, uiPageGraphs } from './ui-logic';
import { componentName } from './ui-names';

export function stagePlayCreationProblem(project: Project, pageId: string): string | undefined {
  if (!project.ui.customPages.some(page => page.id === pageId)) return '此页面已不存在。';
  if (project.gameRuntime?.pageId === pageId) return '常驻画布不能用作小游戏页面。';
  if (project.minigames.length >= 128) return '小游戏定义数量已达到上限。';
  if (projectGraphs(project).length >= 256) return '蓝图数量已达到上限。';
}

export function createStagePlayDefinition(project: Project, pageId: string): string {
  const problem = stagePlayCreationProblem(project, pageId);
  if (problem) throw new Error(problem);
  const names = new Set(project.minigames.map(game => game.name));
  let name = '舞台交互试点';
  for (let suffix = 2; names.has(name); suffix++) name = `舞台交互试点 ${suffix}`;
  const id = makeId('minigame');
  const graph = createBlueprintGraph('minigame', availableBlueprintName(project, '舞台互动逻辑'));
  addProjectGraphs(project, graph);
  project.minigames.push({ id, name, mode: 'blueprint', blueprintId: graph.id, uiPageId: pageId, stageObjects: [] });
  return id;
}

function stageObjectRemovalProblem(project: Project, game: MinigameDefinition, remaining: MinigameDefinition[]) {
  if (!game.stageObjects?.length) return;
  const targets = new Set(game.stageObjects.map(mount => stageObjectId(mount.target)));
  for (const graph of projectGraphs(project)) {
    const uses = new Set<string>();
    const check = (value: unknown) => {
      if (typeof value === 'string' && targets.has(value)) uses.add(value);
    };
    for (const node of graph.nodes) {
      if (node.type === 'getStageObject') check(node.properties.stageObjectId);
      for (const pin of node.pins) if (pin.dataType === 'stageObject') {
        check(pin.defaultValue);
        check(node.properties[pin.id]);
      }
    }
    if (!uses.size) continue;
    const hosts = blueprintMinigameHosts(project, graph);
    if (hosts.length && !hosts.some(host => host.id === game.id)) continue;
    const kept = hosts.filter(host => host.id !== game.id);
    for (const host of kept.length ? kept : remaining) {
      for (const mount of host.stageObjects ?? []) uses.delete(stageObjectId(mount.target));
    }
    if (uses.size) return `蓝图「${graph.name}」仍引用此玩法提供的舞台对象。请先调整蓝图中的对象引用。`;
  }
}

function pageSessionProblem(project: Project, page: CustomUiPage) {
  const components = uiPageControllerProjection(project, page.id).components;
  const bound = components.find(component => component.action?.startsWith('minigame') || component.binding?.startsWith('minigame'));
  if (bound) return `本页「${componentName(bound)}」仍使用小游戏动作或数据。请先调整该组件。`;

  const graphs = projectGraphs(project);
  const graphById = new Map(graphs.map(graph => [graph.id, graph]));
  const plans = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const pending = new Set<BlueprintGraph | UiClickPlan>(uiPageGraphs(project, page.id, graphs));
  const addReferences = (source: CustomUiPage | BlueprintGraph | UiClickPlan, shape: ReferenceShape) => {
    for (const reference of collectReferences(source, shape)) {
      if (reference.role !== 'use') continue;
      const target = reference.kind === 'graph' ? graphById.get(reference.id) : reference.kind === 'uiClickPlan' ? plans.get(reference.id) : undefined;
      if (target) pending.add(target);
    }
  };
  addReferences(page, customPageShape);
  for (const resource of pending) {
    if ('nodes' in resource) {
      if (resource.requiredCapabilities?.includes('minigame') || resource.nodes.some(node => blueprintNodeCapabilities(node).includes('minigame'))) {
        return `本页调用的蓝图「${resource.name}」需要小游戏会话。请先调整蓝图或页面调用。`;
      }
      addReferences(resource, graphShape);
    } else {
      for (const step of uiClickPlanRows(resource)) {
        if (step.kind === 'builtin' && step.action.startsWith('minigame')) return `本页点击步骤「${resource.name}」仍使用小游戏结算动作。请先调整点击步骤。`;
      }
      addReferences(resource, uiClickPlanShape);
    }
  }
}

export function stagePlayRemovalProblem(project: Project, expected: MinigameDefinition): string | undefined {
  const matches = project.minigames.filter(game => game.id === expected.id);
  if (matches.length > 1) return '玩法定义标识重复，请先修正重复标识。';
  const game = matches[0];
  if (!game || !sameProjectValue(game, expected)) return '玩法定义已更改或移除，请重新选择。';
  const page = project.ui.customPages.find(item => item.id === game.uiPageId);
  if (!page) return '此页面已不存在。';
  const story = project.nodes.find(node => node.kind === 'minigame' && node.minigameId === game.id);
  if (story) return `剧情节点「${story.name}」正在使用此定义。请先更换或解除该节点的引用。`;
  const extension = project.extensions?.installed.find(record => Object.values(record.idMap).includes(game.id) || record.resources.some(resource => resource.projectId === game.id))
    ?? project.extensions?.credits?.find(credit => credit.resourceIds.includes(game.id));
  if (extension) return `扩展「${extension.name}」仍关联此定义。请先检查扩展关联。`;
  const remaining = project.minigames.filter(item => item.id !== game.id);
  const problem = stageObjectRemovalProblem(project, game, remaining);
  if (problem) return problem;
  if (!remaining.some(item => item.uiPageId === page.id)) return pageSessionProblem(project, page);
}

export function removeStagePlayDefinition(project: Project, expected: MinigameDefinition) {
  const problem = stagePlayRemovalProblem(project, expected);
  if (problem) throw new Error(problem);
  const index = project.minigames.findIndex(game => game.id === expected.id);
  project.minigames.splice(index, 1);
}
