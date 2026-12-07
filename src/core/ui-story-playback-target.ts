import { declaredUiComponents, type BlueprintGraph, type PassageNode, type Project } from './model';
import { isTimelineResource, projectGraphs } from './project-resources';
import { uiClickPlanRows } from './ui-click-plan-structure';
import { projectReferences } from './project-references';
import { sceneInteractionProjectFormat } from './project-format';
import { resolveStoryEntry, storyEntryTarget } from './story-entry';
import type { StoryEntryTarget } from './new-game-schema';

export type UiStoryPlaybackMode = 'call' | 'jump';

export function uiStoryDialoguePageAvailable(project: Project, pageId: unknown): pageId is string {
  return typeof pageId === 'string' && (pageId === 'ui:say' ? !project.ui.disabledPages?.includes('say')
    : pageId !== project.gameRuntime?.pageId && project.ui.customPages.some(page => page.id === pageId));
}

export function uiStoryPlaybackTarget(project: Project, nodeId: unknown) {
  return typeof nodeId === 'string' && nodeId ? project.nodes.find((node): node is PassageNode => node.id === nodeId && node.kind === 'passage') : undefined;
}

export function uiStoryPlaybackProblems(project: Project, settings: { nodeId?: unknown; target?: unknown; dialoguePageId?: unknown; mode?: unknown; targetKind?: unknown; chapterId?: unknown; sceneId?: unknown; entry?: StoryEntryTarget }, wired = false) {
  const problems: { field: 'nodeId' | 'dialoguePageId' | 'mode'; message: string }[] = [];
  const entry = settings.entry ?? storyEntryTarget(settings);
  if (!wired && !settings.target) {
    const issue = entry ? resolveStoryEntry(project, entry).problem : settings.targetKind !== undefined || !uiStoryPlaybackTarget(project, settings.nodeId) ? '请选择有效的章节、小章节或剧情段落。' : undefined;
    if (issue) problems.push({ field: 'nodeId', message: issue });
  }
  if (settings.dialoguePageId !== undefined && !uiStoryDialoguePageAvailable(project, settings.dialoguePageId)) {
    problems.push({ field: 'dialoguePageId', message: '指定的对白页面不存在、已停用或不是可播放剧情的页面。' });
  }
  if (settings.mode !== 'call' && settings.mode !== 'jump') problems.push({ field: 'mode', message: '请选择播放后返回或直接跳转。' });
  return problems;
}

function playbackOwners(project: Project, nodeIds: ReadonlySet<string>) {
  const result = new Map<string, Set<string>>();
  const add = (id: unknown, owner: string) => {
    if (typeof id !== 'string' || !nodeIds.has(id)) return;
    const owners = result.get(id);
    if (owners) owners.add(owner); else result.set(id, new Set([owner]));
  };
  const scanGraph = (graph: BlueprintGraph, owner: string) => {
    for (const node of graph.nodes) if (node.type === 'playStory' || node.type === 'startGame') {
      const target = storyEntryTarget(node.properties);
      add(target ? resolveStoryEntry(project, target).node?.id : node.properties.nodeId, owner);
    }
  };
  for (const plan of project.ui.clickPlans ?? []) {
    for (const step of uiClickPlanRows(plan)) {
      if (step.kind === 'playStory') add(step.entry ? resolveStoryEntry(project, step.entry).node?.id : step.nodeId, `点击操作「${plan.name}」`);
      if (step.kind === 'builtin' && step.newGame?.target) add(resolveStoryEntry(project, step.newGame.target).node?.id, `点击操作「${plan.name}」的新游戏入口`);
    }
  }
  for (const component of declaredUiComponents(project)) if (component.newGame?.target) add(resolveStoryEntry(project, component.newGame.target).node?.id, `按钮「${component.name ?? component.text ?? component.id}」的新游戏入口`);
  for (const graph of projectGraphs(project)) scanGraph(graph, `${isTimelineResource(graph) ? '时间轴预设' : '蓝图'}「${graph.name}」`);
  for (const prefab of project.ui.prefabs ?? []) {
    for (const graph of prefab.graphs) scanGraph(graph, `界面预制体「${prefab.name}」的蓝图「${graph.name}」`);
  }
  if (project.schemaVersion >= sceneInteractionProjectFormat) for (const found of projectReferences(project)) {
    if (found.role !== 'use') continue;
    if (found.storyTarget && (found.kind === 'chapter' || found.kind === 'scene')) {
      add(resolveStoryEntry(project, { kind: found.kind, id: found.id }).node?.id, '剧情目录入口');
      continue;
    }
    if (!found.storyTarget || !nodeIds.has(found.id)) continue;
    const [group, index, section] = found.path;
    const label = group === 'gamePresets' && typeof index === 'number' ? `玩法预设「${project.gamePresets?.[index]?.name}」`
      : group === 'ui' && index === 'pageInterfaces' && typeof section === 'string' ? `页面「${project.ui.customPages.find(page => page.id === section)?.name ?? section}」的接口`
        : group === 'ui' && index === 'clickPlans' && typeof section === 'number' ? `点击操作「${project.ui.clickPlans?.[section]?.name}」`
          : '其他剧情位置参数';
    add(found.id, label);
  }
  return result;
}

export function uiStoryPlaybackUses(project: Project, nodeId: string): string[] {
  return [...(playbackOwners(project, new Set([nodeId])).get(nodeId) ?? [])];
}

export function uiStoryPlaybackEntryIds(project: Project): string[] {
  return [...playbackOwners(project, new Set(project.nodes.map(node => node.id))).keys()];
}

export function uiStoryPlaybackDeletionProblem(project: Project, nodeIds: ReadonlySet<string>, section?: '章节' | '小章节'): string | undefined {
  if (!nodeIds.size) return;
  const uses = playbackOwners(project, nodeIds);
  if (!uses.size) return;
  const node = project.nodes.find(item => uses.has(item.id));
  if (!node) return;
  const owners = [...uses.get(node.id)!];
  const subject = section ? `不能删除${section}：段落「${node.name}」` : `不能删除段落「${node.name}」：`;
  return `${subject}仍被${owners.slice(0, 3).join('、')}${owners.length > 3 ? '等' : ''}引用。请先移除进入剧情操作或更换目标。`;
}
