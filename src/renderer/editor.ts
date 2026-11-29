import { linePreviewSnapshot } from '../core/line-preview';
import { currentScriptText } from '../core/script-text';
import { resolveShowAction } from '../core/character-presets';
import { useCallback, useRef, useState } from "react";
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
import { shareProjectBranches, singleProjectChange } from "../core/project-history";
import { mutateProject } from '../core/project-mutation';
import { relocateProjectAssets, type AssetRelocation } from '../core/asset-relocation';
import { pruneStoryGroups } from '../core/story-groups';
import { requireProjectFormat, withAuthorWorkflowFormat } from '../core/project-format';
import type { ExtensionEditGuard, ExtensionEditOptions } from '../core/extension-edit-guard';
import { useExtensionEditGuard } from './useExtensionEditGuard';
import type { ProjectDiskRevision, ProjectSession } from '../core/bridge';
import { relocatedSavePoint, type ProjectSavePoint } from './project-save-point';

type HistoryScope = 'export';
export type CommitOptions = { separate?: boolean; scope?: HistoryScope } & ExtensionEditOptions;
type HistoryEntry = { project: Project; scope?: HistoryScope };
export type Commit = (label: string, edit: (project: Project) => void, options?: CommitOptions) => Project | false | void;
export type EditUiComponent = (change: (component: UiComponent, draft: Project) => void, options?: { separate?: boolean }) => void;
export type EditorView = "script" | "text" | "storyFlow" | "blueprint" | "ui" | "flowchart";
export type LibraryKind = "scenes" | "assets" | "characters" | "variables";
export const nodeNames: Record<StoryNode["kind"], string> = {
  start: "流程起点",
  passage: "剧情段落",
  choice: "玩家选择",
  condition: "条件分支",
  set: "修改状态",
  jump: "跳转",
  call: "调用段落",
  return: "返回",
  end: "返回标题界面",
  chapterTitle: "独立演出",
  interaction: "点击互动",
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
  animate: "角色动画",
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
  .filter(([kind]) => kind !== 'characterFeature');

export function useProjectHistory(initial?: Project, permissionGuard?: ExtensionEditGuard) {
  const extensionEditGuard = useExtensionEditGuard(permissionGuard);
  const [project, setProject] = useState<Project>(
    () => initial ?? createAuthoringProject(),
  );
  const [revision, setRevision] = useState(0);
  const [savePoint, setSavePoint] = useState<ProjectSavePoint>({ project });
  const past = useRef<HistoryEntry[]>([]);
  const future = useRef<HistoryEntry[]>([]);
  const current = useRef(project);
  const lastEdit = useRef<{ label: string; time: number; field?: string; scope?: HistoryScope }>({ label: "", time: 0 });
  const accept = useCallback((label: string, prepared: Project, options?: CommitOptions) => {
    const next = withAuthorWorkflowFormat(shareProjectBranches(current.current, prepared), current.current);
    if (next === current.current) return current.current;
    if (!options?.bypassExtensionEditGuard && !extensionEditGuard.allow(current.current, next)) return false;
    const now = Date.now();
    // Typing into one field is one undo step; a quick edit of another field
    // with the same label is not. Multi-field commits (drags) keep merging.
    const field = singleProjectChange(current.current, next);
    if (options?.separate || lastEdit.current.label !== label || lastEdit.current.scope !== options?.scope || lastEdit.current.field !== field || now - lastEdit.current.time > 700) {
      past.current.push({ project: current.current, scope: options?.scope });
      if (past.current.length > 100) past.current.shift();
    }
    lastEdit.current = { label: options?.separate ? '' : label, time: now, field, scope: options?.scope };
    future.current = [];
    current.current = next;
    setProject(next);
    setRevision((r) => r + 1);
    return next;
  }, [extensionEditGuard]);
  const commit = useCallback((label: string, edit: (draft: Project, before: Project) => void, options?: CommitOptions) => {
    return accept(label, mutateProject(current.current, edit), options);
  }, [accept]);
  const commitPrepared = useCallback((label: string, prepare: (before: Project) => Project | undefined, options?: CommitOptions) => {
    const prepared = prepare(current.current);
    return prepared ? accept(label, prepared, options) : current.current;
  }, [accept]);
  // Text editing only changes scriptText. Avoid cloning and recursively
  // comparing the complete project for every keystroke in a long script.
  const commitText = useCallback((label: string, content: string) => {
    const before = current.current;
    if (before.scriptText?.content === content) return before;
    const next: Project = {
      ...before,
      scriptText: currentScriptText(content, before.scriptText?.sourceName),
    };
    const now = Date.now();
    if (lastEdit.current.label !== label || lastEdit.current.scope || now - lastEdit.current.time > 700) {
      past.current.push({ project: before });
      if (past.current.length > 100) past.current.shift();
    }
    lastEdit.current = { label, time: now };
    future.current = [];
    current.current = next;
    setProject(next);
    setRevision((revision) => revision + 1);
    return next;
  }, []);
  const step = useCallback((from: HistoryEntry[], to: HistoryEntry[], scope?: HistoryScope) => {
    const entry = from.at(-1);
    // A dialog may traverse its own consecutive edits, never skip over another workspace's change.
    if (!entry || (scope && entry.scope !== scope)) return;
    from.pop(); to.push({ project: current.current, scope: entry.scope });
    current.current = entry.project;
    lastEdit.current = { label: "", time: 0 };
    setProject(entry.project);
    setRevision((r) => r + 1);
  }, []);
  const undo = useCallback((scope?: HistoryScope) => step(past.current, future.current, scope), [step]);
  const redo = useCallback((scope?: HistoryScope) => step(future.current, past.current, scope), [step]);
  const reset = useCallback((next: Project, saved = true, disk?: ProjectDiskRevision | null) => {
    extensionEditGuard.reset();
    current.current = next;
    past.current = [];
    future.current = [];
    lastEdit.current = { label: "", time: 0 };
    setProject(next);
    setRevision(0);
    setSavePoint({ project: saved ? next : null, sha256: disk?.sha256 });
  }, [extensionEditGuard]);
  return {
    project,
    extensionEditGuard,
    getProject: () => current.current,
    commit,
    commitPrepared,
    commitText,
    undo,
    redo,
    reset,
    revision,
    dirty: project !== savePoint.project,
    isDirty: () => current.current !== savePoint.project,
    checkpoint: () => { lastEdit.current = { label: "", time: 0 }; },
    markSaved: (snapshot: Project, disk?: ProjectDiskRevision | null) => setSavePoint({ project: snapshot, sha256: disk?.sha256 }),
    acceptRelocation: (submitted: Project, session: ProjectSession) => setSavePoint(previous => relocatedSavePoint(previous, submitted, session)),
    acceptAssetRelocations: (snapshot: Project, relocations: AssetRelocation[] = [], minimumFormat?: Project['schemaVersion']) => {
      const cache = new Map<Project, Project>();
      const remap = (value: Project) => {
        const cached = cache.get(value);
        if (cached) return cached;
        let next = relocateProjectAssets(value, relocations);
        if (minimumFormat !== undefined && next.schemaVersion < minimumFormat) { next = { ...next }; requireProjectFormat(next, minimumFormat); }
        cache.set(value, next);
        return next;
      };
      const remapEntry = (entry: HistoryEntry) => ({ ...entry, project: remap(entry.project) });
      past.current = past.current.map(remapEntry); future.current = future.current.map(remapEntry);
      current.current = remap(current.current); setProject(current.current);
      return remap(snapshot);
    },
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}

export function removeNodes(project: Project, ids: string[]) {
  const removed = new Set(ids);
  project.nodes = project.nodes
    .filter((n) => !removed.has(n.id))
    .map((node) => {
      let next = node;
      for (const edge of targets(node)) {
        if (edge.target && removed.has(edge.target)) next = connectNode(next, edge.port);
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
