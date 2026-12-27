import { linePreviewSnapshot } from '../core/line-preview';
import { resolveShowAction } from '../core/character-presets';
import { useReducer, useState } from 'react';
import {
  connectNode,
  createAuthoringProject,
  effectiveScene,
  makeId,
  targets,
  type Project,
  type UiComponent,
  type StoryNode,
  type StoryLine,
  type StageAction,
} from "../core/model";
import { expandStageAction } from "../core/text-script";
import { pruneStoryGroups } from '../core/story-groups';
import { planStoryNodeRemoval } from '../core/story-modules';
import type { ExtensionEditGuard } from '../core/extension-edit-guard';
import { useExtensionEditGuard } from './useExtensionEditGuard';
import { ProjectEditHistory, type CommitOptions } from './project-edit-history';
export type { CommitOptions } from './project-edit-history';

export type Commit = (label: string, edit: (project: Project) => void, options?: CommitOptions) => Project | false | void;
export type EditUiComponent = (change: (component: UiComponent, draft: Project) => void, options?: { separate?: boolean }) => void;
export type EditorView = "script" | "text" | "storyFlow" | "blueprint" | "ui" | "flowchart";
export type LibraryKind = "scenes" | "assets" | "characters" | "variables" | "editorPages" | "gameRuntime";
export const nodeNames: Record<StoryNode["kind"], string> = {
  start: "流程起点",
  passage: "剧情段落",
  choice: "玩家选择",
  condition: "条件分支",
  set: "修改状态",
  jump: "剧本跳转",
  call: "剧本调用",
  return: "剧本调用返回",
  end: "返回标题界面",
  chapterTitle: "独立演出",
  interaction: "点击互动",
  exploration: "自由探索",
  minigame: "小游戏",
};
export const actionNames: Record<StageAction["kind"], string> = {
  audioClip: "音频片段",
  visual: "演出对象",
  hideVisual: "隐藏对象",
  background: "切换背景",
  show: "显示角色",
  hide: "隐藏角色",
  music: "播放音乐",
  sound: "播放音效",
  unlock: "解锁素材",
  stopMusic: "停止音乐",
  musicVolume: "背景音乐音量",
  pause: "等待",
  hideInterface: "隐藏界面",
  showInterface: "显示界面",
  startDialogue: "开始台词演出",
  lineText: "显示本句台词",
  lineVoice: "播放本句配音",
  storyCue: "剧情指令",
  linePerformance: "本句演出",
  animate: "角色动画",
  playActorMotion: "播放角色动画",
  camera: "镜头",
  shake: "震动",
  effect: "演出效果",
  blueprint: "调用蓝图或时间轴",
  chapter: "章节进入演出",
  characterFeature: "角色功能",
};

// Legacy actions keep their labels and editors for existing scripts, but must
// not reappear in creation menus just because an old project still defines them.
export const authorableActions = (Object.entries(actionNames) as [StageAction['kind'], string][])
  .filter(([kind]) => !['characterFeature', 'lineText', 'lineVoice', 'storyCue', 'linePerformance'].includes(kind));

export function useProjectHistory(initial?: Project, permissionGuard?: ExtensionEditGuard) {
  const extensionEditGuard = useExtensionEditGuard(permissionGuard);
  const [, changed] = useReducer((revision: number) => revision + 1, 0);
  const [history] = useState(() => new ProjectEditHistory(initial ?? createAuthoringProject(), extensionEditGuard, changed));
  history.extensionEditGuard = extensionEditGuard;
  return history;
}

export function removeNodes(project: Project, ids: string[]) {
  const removed = new Set(ids);
  const { problem, successors } = planStoryNodeRemoval(project, removed);
  if (problem) throw new Error(problem);
  project.nodes = project.nodes
    .filter((n) => !removed.has(n.id))
    .map((node) => {
      let next = node;
      for (const edge of targets(node)) {
        if (!edge.target || !removed.has(edge.target)) continue;
        const successor = successors.get(edge.target);
        next = connectNode(next, edge.port, successor?.id, successor?.storyOwnerId);
      }
      return next;
    });
  pruneStoryGroups(project);
}

export function findLine(
  project: Project,
  nodeId?: string,
  lineId?: string,
): StoryLine | undefined {
  const node = project.nodes.find((n) => n.id === nodeId);
  return node?.kind === "passage"
    ? (node.lines.find((l) => l.id === lineId) ?? node.lines[0])
    : undefined;
}

export function addLine(
  project: Project,
  nodeId: string,
  afterId?: string,
): string | undefined {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (node?.kind !== "passage") return;
  const line: StoryLine = { id: makeId("line"), text: "", actions: [] };
  const index = afterId
    ? node.lines.findIndex((l) => l.id === afterId) + 1
    : node.lines.length;
  node.lines.splice(index, 0, line);
  return line.id;
}

export function stageAt(project: Project, nodeId?: string, lineId?: string) {
  const stage = linePreviewSnapshot(project, nodeId && lineId ? { nodeId, lineId } : undefined).after;
  return { backgroundId: stage.backgroundId, characters: stage.actors,
    characterAppearance: new Map([...stage.actors].map(([id, actor]) => [id, { rotation: actor.rotation, opacity: actor.opacity }])), camera: stage.camera };
}

export function formatCondition(
  project: Project,
  condition: import("../core/model").Condition,
): string {
  if (condition.kind === "compare") {
    const operators = {
      eq: "=",
      ne: "≠",
      gt: ">",
      gte: "≥",
      lt: "<",
      lte: "≤",
    };
    const value =
      typeof condition.value === "boolean"
        ? condition.value
          ? "是"
          : "否"
        : String(condition.value);
    return `${project.variables.find((v) => v.id === condition.variableId)?.name ?? "未选择状态"} ${operators[condition.operator]} ${value}`;
  }
  if (condition.kind === "not")
    return `不满足 (${formatCondition(project, condition.condition)})`;
  return condition.conditions.length
    ? condition.conditions
        .map((c) => formatCondition(project, c))
        .join(condition.kind === "all" ? " 且 " : " 或 ")
    : "未设置条件";
}
