import type { BlueprintGraph, BlueprintNode, Project } from '../model';
import { nodeHasActorMotion, nodeUsesUniversalMotion } from '../actor-motion-format';
import { usesExtendedMusicNode } from '../music-tracks';
import { uiInteractionNodeTypes } from '../ui-interaction-stack-schema';

export type ProjectBranchKey =
  | 'ui' | 'blueprints' | 'timelinePresets' | 'variables' | 'nodes' | 'scenes' | 'characters'
  | 'effects' | 'minigames' | 'gameFlow' | 'extensions' | 'gamePresets' | 'dataTables' | 'editorPages'
  | 'gameRuntime' | 'storyObjects' | 'scenePrefabs' | 'scriptText' | 'exportSettings' | 'chapters' | 'textPresets';

export type ProjectFeatureId =
  | 'blueprint.ir.v1'
  | 'blueprint.sugar.v1'
  | 'runtime.pixi2d.v1'
  | 'blueprint.fragment.v8'
  | 'blueprint.music-motion.v1'
  | 'blueprint.ui-transform.v1'
  | 'blueprint.asset-variables.v1'
  | 'blueprint.component-references.v1'
  | 'blueprint.animation-presets.v1'
  | 'blueprint.interaction.v1';

export const KNOWN_PROJECT_FEATURES = Object.freeze([
  'blueprint.ir.v1', 'blueprint.sugar.v1', 'runtime.pixi2d.v1', 'blueprint.fragment.v8',
  'blueprint.music-motion.v1', 'blueprint.ui-transform.v1', 'blueprint.asset-variables.v1',
  'blueprint.component-references.v1', 'blueprint.animation-presets.v1', 'blueprint.interaction.v1',
] as const satisfies readonly ProjectFeatureId[]);

export interface ProjectFeatureDescriptor {
  readonly id: ProjectFeatureId;
  readonly description: string;
  readonly legacyFormat: number;
  readonly branches: readonly ProjectBranchKey[];
  readonly detects: (project: Project) => boolean;
  readonly message: string;
  readonly zodPathKeywords?: readonly string[];
}

export interface ProjectFormatRule<Content extends object, Format extends number> {
  readonly id: string;
  readonly format: Format;
  readonly branches: readonly ProjectBranchKey[];
  readonly workflowOnly?: boolean;
  readonly includeInWorkflow?: boolean;
  readonly detects: (project: Content, before?: Content) => boolean;
  readonly message: string;
}

export interface ZodFormatIssueRule {
  readonly id: string;
  readonly keywords?: readonly string[];
  readonly matches?: (path: readonly PropertyKey[], issue: { readonly code: string; readonly message: string }) => boolean;
  readonly message: (path: readonly PropertyKey[], issue: { readonly code: string; readonly message: string }) => string;
}

const componentNodeTypes = new Set<string>([
  'getComponentState', 'setComponentState', 'getComponentEventValue', 'sendComponentMessage',
  'eventComponentMessage', 'getComponentVariable', 'setComponentVariable', 'uiComponentRoute',
]);
const interactionNodeTypes = new Set<string>(uiInteractionNodeTypes);

function collectProjectGraphs(project: Partial<Pick<Project, 'blueprints' | 'timelinePresets' | 'ui' | 'extensions'>>): BlueprintGraph[] {
  const graphs: BlueprintGraph[] = [...(project.blueprints ?? []), ...(project.timelinePresets ?? [])];
  for (const prefab of project.ui?.prefabs ?? []) graphs.push(...prefab.graphs);
  for (const instance of project.ui?.prefabInstances ?? []) graphs.push(...instance.baseline.graphs);
  for (const installed of project.extensions?.installed ?? []) {
    for (const resource of installed.resources) {
      if (resource.kind === 'blueprint') graphs.push(resource.baseline);
      else if (resource.kind === 'prefab') graphs.push(...resource.baseline.graphs);
      else if (resource.kind === 'page') {
        if (resource.baseline.logic?.graphs) graphs.push(...resource.baseline.logic.graphs);
        if (resource.local?.logic?.graphs) graphs.push(...resource.local.logic.graphs);
      } else if (resource.kind === 'gamePage') {
        if (resource.baseline.logic?.graphs) graphs.push(...resource.baseline.logic.graphs);
      }
    }
  }
  for (const adoption of project.extensions?.adoptions ?? []) {
    if (adoption.previous.logic?.graphs) graphs.push(...adoption.previous.logic.graphs);
    if (adoption.previous.effective?.logic?.graphs) graphs.push(...adoption.previous.effective.logic.graphs);
  }
  return graphs;
}

const hasNode = (project: Project, predicate: (node: BlueprintNode) => boolean) =>
  collectProjectGraphs(project).some(graph => graph.nodes.some(predicate));

const descriptors: readonly ProjectFeatureDescriptor[] = [
  { id: 'blueprint.ir.v1', description: 'Blueprint IR v1 中间表示', legacyFormat: 49, branches: ['blueprints', 'timelinePresets'], detects: () => false, message: '此工程使用 Blueprint IR v1，需要支持该特征的编辑器。', zodPathKeywords: ['irVersion'] },
  { id: 'blueprint.sugar.v1', description: '蓝图编辑语法糖', legacyFormat: 49, branches: ['blueprints', 'timelinePresets'], detects: project => hasNode(project, node => ['reroute', 'commentBox', 'bypass', 'pinSplit'].includes(node.type)), message: '此工程使用蓝图编辑语法糖，需要支持该特征的编辑器。' },
  { id: 'runtime.pixi2d.v1', description: 'PixiJS 2D 运行时', legacyFormat: 49, branches: ['gameRuntime'], detects: () => false, message: '此工程使用 PixiJS 2D 运行时，需要支持该特征的编辑器。' },
  { id: 'blueprint.fragment.v8', description: '蓝图片段 v8 信封', legacyFormat: 49, branches: ['blueprints', 'timelinePresets'], detects: () => false, message: '此工程包含蓝图片段 v8 特征，需要支持该特征的编辑器。' },
  { id: 'blueprint.music-motion.v1', description: '蓝图音乐与角色动作', legacyFormat: 19, branches: ['blueprints', 'timelinePresets', 'characters'], detects: project => hasNode(project, node => usesExtendedMusicNode(node) || nodeHasActorMotion(node) || nodeUsesUniversalMotion(node)), message: '此工程使用蓝图音乐或角色动作特征，需要支持该特征的编辑器。' },
  { id: 'blueprint.ui-transform.v1', description: '蓝图界面变换', legacyFormat: 22, branches: ['blueprints', 'timelinePresets', 'ui'], detects: project => hasNode(project, node => node.type === 'makeUiTransform' || node.pins.some(pin => pin.dataType === 'uiTransform')), message: '此工程使用蓝图界面变换特征，需要支持该特征的编辑器。' },
  { id: 'blueprint.asset-variables.v1', description: '蓝图素材变量', legacyFormat: 12, branches: ['blueprints', 'timelinePresets', 'variables'], detects: project => hasNode(project, node => (node.type === 'getVariable' || node.type === 'setVariable') && node.pins.some(pin => pin.id === 'value' && pin.dataType === 'asset')), message: '此工程使用蓝图素材变量特征，需要支持该特征的编辑器。' },
  { id: 'blueprint.component-references.v1', description: '蓝图组件引用', legacyFormat: 26, branches: ['blueprints', 'timelinePresets', 'ui'], detects: project => hasNode(project, node => componentNodeTypes.has(node.type)), message: '此工程使用蓝图组件引用特征，需要支持该特征的编辑器。' },
  { id: 'blueprint.animation-presets.v1', description: '蓝图界面动画预设', legacyFormat: 24, branches: ['blueprints', 'timelinePresets', 'ui'], detects: project => hasNode(project, node => node.type === 'playUiAnimationPreset'), message: '此工程使用蓝图动画预设特征，需要支持该特征的编辑器。' },
  { id: 'blueprint.interaction.v1', description: '蓝图点击交互契约', legacyFormat: 25, branches: ['blueprints', 'timelinePresets', 'ui'], detects: project => hasNode(project, node => interactionNodeTypes.has(node.type) || node.type === 'confirmMessage'), message: '此工程使用蓝图交互特征，需要支持该特征的编辑器。' },
];

export function deepFreezeCatalog<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreezeCatalog(child);
  }
  return value;
}

export const PROJECT_FEATURE_DESCRIPTORS = deepFreezeCatalog(descriptors);

const knownSet = new Set<string>(KNOWN_PROJECT_FEATURES);
export function isKnownProjectFeature(id: unknown): id is ProjectFeatureId { return typeof id === 'string' && knownSet.has(id); }
export function unknownProjectFeatures(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && !isKnownProjectFeature(item));
}
export function detectProjectFeatures(project: Project): ProjectFeatureId[] {
  return PROJECT_FEATURE_DESCRIPTORS.filter(descriptor => descriptor.detects(project)).map(descriptor => descriptor.id);
}
export function projectFeatureVersionProblem(project: Project & { requiredFeatures?: readonly string[] }): string | undefined {
  const declared = project.requiredFeatures ?? [];
  const unknown = unknownProjectFeatures(declared);
  if (unknown.length) return `工程声明了未知能力“${unknown[0]}”，请使用支持该能力的编辑器。`;
  const detected = new Set(detectProjectFeatures(project));
  const missing = declared.find(feature => !detected.has(feature as ProjectFeatureId));
  return missing ? `工程声明的能力“${missing}”与工程内容不匹配。` : undefined;
}

export function hasDirtyProjectBranch<Content extends object>(
  project: Content,
  before: Content | undefined,
  branches: readonly ProjectBranchKey[],
): boolean {
  if (!before) return true;
  if (project === before) return false;
  if (!branches.length) return true;
  const current = project as Record<string, unknown>;
  const previous = before as Record<string, unknown>;
  return branches.some(branch => current[branch] !== previous[branch]);
}

export function evaluateProjectFormatRules<Content extends object, Format extends number>(
  rules: readonly ProjectFormatRule<Content, Format>[],
  project: Content,
  fallback: Format,
  options?: { readonly before?: Content; readonly currentFormat?: Format; readonly workflowOnly?: boolean },
): Format {
  const before = options?.before;
  const floor = options?.currentFormat;
  const workflowOnly = options?.workflowOnly === true;
  for (const rule of rules) {
    if (workflowOnly && !rule.includeInWorkflow) continue;
    if (floor !== undefined && floor >= rule.format) continue;
    if (before !== undefined && !hasDirtyProjectBranch(project, before, rule.branches)) continue;
    if (rule.detects(project, before)) return rule.format;
  }
  return floor !== undefined ? floor : fallback;
}

export function projectFormatRuleMessage<Content extends object, Format extends number>(
  rules: readonly ProjectFormatRule<Content, Format>[],
  format: Format,
): string | undefined {
  return rules.find(rule => rule.format === format)?.message;
}

export function matchZodFormatIssue(
  rules: readonly ZodFormatIssueRule[],
  issue: { readonly path: readonly PropertyKey[]; readonly code: string; readonly message: string },
): string | undefined {
  for (const rule of rules) {
    if (rule.matches) {
      if (rule.matches(issue.path, issue)) return rule.message(issue.path, issue);
      continue;
    }
    if (rule.keywords?.some(keyword => issue.path.some(segment => String(segment) === keyword))) {
      return rule.message(issue.path, issue);
    }
  }
  return undefined;
}
