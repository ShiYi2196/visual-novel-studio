import { pasteBlueprintFragment, type BlueprintFragment } from './blueprint-clipboard';
import { reviewBlueprintAnimationPresets } from './blueprint-clipboard-animation-presets';
import { reviewBlueprintComponentReferences } from './blueprint-clipboard-component-references';
import { reviewBlueprintInteraction } from './blueprint-clipboard-interaction';
import { blueprintFragmentWarnings } from './blueprint-clipboard-references';
import { blueprintStatePageId, blueprintStateScopes, blueprintStateVariables, type BlueprintStateScope } from './blueprint-state';
import { parameterSuits } from './game-data';
import { variableAssetKind, type BlueprintGraph, type BlueprintNode, type BlueprintVariable, type Project, type Variable } from './model';
import { creatorWorkflowProjectFormat, requireProjectFormat, uiAnimationPresetProjectFormat, uiInteractionProjectFormat, usesCreatorWorkflow } from './project-format';
import { uiPages } from './ui-pages';

type TargetVariable = { value: string; id: string; label: string; pageId?: string; type: string; source?: Variable['source'] };
export type BlueprintVariableMappingGroup = {
  key: string; id: string; name: string; scope?: BlueprintStateScope; pageId?: string;
  typeLabel: string; readCount: number; writeCount: number; nodeIds: string[];
  options: TargetVariable[]; currentLabel: string; problem?: string; accessProblem?: string; needsReview: boolean;
};

const typeLabels: Record<string, string> = { number: '数值', boolean: '开关', string: '文字', 'asset:image': '图片素材', 'asset:audio': '音频素材', 'asset:video': '视频素材' };
const address = (id: string, pageId?: string) => pageId === undefined ? id : JSON.stringify([pageId, id]);

function targetCatalog(project: Project, graph: BlueprintGraph, scope: BlueprintStateScope) {
  const byAddress = new Map<string, TargetVariable | null>(), byType = new Map<string, TargetVariable[]>();
  const add = (variable: Variable | BlueprintVariable, page?: { id: string; name: string }) => {
    const value = address(variable.id, page?.id);
    const type = variable.type === 'asset' ? 'asset:' + variableAssetKind(variable) : variable.type;
    const name = variable.name === variable.id ? variable.id : `${variable.name} (${variable.id})`;
    byAddress.set(value, byAddress.has(value) ? null : { value, id: variable.id, type, pageId: page?.id,
      source: 'source' in variable ? variable.source : undefined, label: page ? `${page.name} (${page.id}) · ${name}` : name });
  };
  if (scope === 'page') {
    for (const page of uiPages(project)) if (!page.disabled) for (const variable of blueprintStateVariables(project, graph, scope, page.id)) add(variable, page);
  } else for (const variable of blueprintStateVariables(project, graph, scope)) add(variable);
  for (const option of byAddress.values()) if (option) {
    const options = byType.get(option.type);
    if (options) options.push(option); else byType.set(option.type, [option]);
  }
  return { byAddress, byType };
}

export function blueprintVariableMappingGroups(project: Project, graph: BlueprintGraph, fragment: BlueprintFragment): BlueprintVariableMappingGroup[] {
  const foreign = fragment.source.projectId !== project.id;
  const groups = new Map<string, { id: string; scope?: BlueprintStateScope; pageId?: string; dynamic: boolean; nodes: BlueprintNode[] }>();
  const wiredPages = new Map(fragment.links.filter(link => link.toPinId === 'pageId').map(link => [link.toNodeId, [link.fromNodeId, link.fromPinId]]));
  for (const node of fragment.nodes) {
    if (node.type !== 'getVariable' && node.type !== 'setVariable') continue;
    const { variableId: id, scope: stored, pageId: storedPage } = node.properties;
    if (typeof id !== 'string' || !id) continue;
    const legacy = stored === undefined && !foreign ? project.variables.find(variable => variable.id === id) : undefined;
    const scope = typeof stored === 'string' && Object.hasOwn(blueprintStateScopes, stored) ? stored as BlueprintStateScope : legacy ? legacy.persistent ? 'player' : 'project' : undefined;
    const pageId = scope === 'page' ? (typeof storedPage === 'string' && storedPage || fragment.source.pageId) : undefined;
    const wire = scope === 'page' ? wiredPages.get(node.id) : undefined;
    const key = JSON.stringify([scope, scope === 'call' ? fragment.source.graphId : pageId, id, wire]);
    const group = groups.get(key);
    if (group) group.nodes.push(node); else groups.set(key, { id, scope, pageId, dynamic: !!wire, nodes: [node] });
  }

  const catalogs = new Map<BlueprintStateScope, ReturnType<typeof targetCatalog>>();
  return Array.from(groups, ([key, { id, scope, pageId, dynamic, nodes }]) => {
    if (scope && !catalogs.has(scope)) catalogs.set(scope, targetCatalog(project, graph, scope));
    const catalog = scope && catalogs.get(scope);
    const types = new Set(nodes.map(node => {
      const pin = node.pins.find(pin => pin.id === 'value' && pin.direction === (node.type === 'getVariable' ? 'output' : 'input'));
      return pin?.dataType === 'asset' ? 'asset:' + (fragment.version !== 1 ? fragment.assetVariableKinds?.[node.id] ?? '' : '') : pin?.dataType ?? '';
    }));
    const type = types.size === 1 ? [...types][0] : '';
    const problem = !scope ? '来源未写明变量作用域，请重新复制片段或逐项指定。'
      : dynamic ? '所属页面由连线决定，不能统一替换。'
        : scope === 'page' && !pageId ? '来源未写明所属页面，不能统一替换。'
          : types.size !== 1 ? '这些节点的值类型不一致，不能统一替换。'
            : type === 'asset:' ? '片段未记录素材种类，请让发送方重新复制。'
              : !Object.hasOwn(typeLabels, type) ? '节点未记录可核对的值类型，不能统一替换。' : undefined;
    const currentAddresses = new Set(nodes.map(node => address(id, scope === 'page' ? blueprintStatePageId(graph, node) : undefined)));
    const current = catalog?.byAddress.get([...currentAddresses][0]);
    const readCount = nodes.filter(node => node.type === 'getVariable').length, writeCount = nodes.length - readCount;
    const access = writeCount ? 'write' : 'read';
    const accessProblem = current && !parameterSuits(current, access) ? `「${current.label}」${writeCount ? '是只读游戏数据，不能写入。' : '仅供列表行内的控件读取，不能在蓝图中读取。'}` : undefined;
    const currentLabel = dynamic || !scope || currentAddresses.size !== 1 ? '目标需逐项核对' : current === null ? '目标中标识重复'
      : !current ? '目标中没有可用的同标识变量' : current.type !== type && !problem ? `类型不符：${current.label}` : `目标：${current.label}`;
    const name = nodes.map(node => fragment.referenceNames?.[node.id + ':variable']).find(Boolean) ?? id;
    return { key, id, name, scope, pageId, readCount, writeCount, nodeIds: nodes.map(node => node.id),
      typeLabel: Object.hasOwn(typeLabels, type) ? typeLabels[type] : type === 'asset:' ? '素材' : '类型待核对', currentLabel, problem, accessProblem,
      options: problem ? [] : catalog?.byType.get(type)?.filter(target => parameterSuits(target, access)) ?? [],
      needsReview: foreign || !scope || !current || !!accessProblem || current.type !== type || currentAddresses.size !== 1 || scope === 'call' && fragment.source.graphId !== graph.id ||
        scope === 'page' && nodes.some(node => blueprintStatePageId(graph, node) !== pageId) };
  });
}

export function mapBlueprintFragmentVariables(project: Project, graph: BlueprintGraph, fragment: BlueprintFragment, choices: ReadonlyMap<string, string>, groups = blueprintVariableMappingGroups(project, graph, fragment)): BlueprintFragment {
  if (!choices.size) return fragment;
  const byKey = new Map(groups.map(group => [group.key, group])), targets = new Map<string, { scope: BlueprintStateScope; target: TargetVariable }>();
  for (const [key, value] of choices) {
    const group = byKey.get(key), target = group?.options.find(option => option.value === value);
    if (!group?.scope || !target) throw new Error(`「${group?.name ?? '变量'}」的映射目标已失效或不兼容，请重新选择。`);
    for (const nodeId of group.nodeIds) targets.set(nodeId, { scope: group.scope, target });
  }
  return { ...fragment, nodes: fragment.nodes.map(node => {
    const match = targets.get(node.id);
    if (!match) return node;
    const { scope, target } = match;
    const properties = { ...node.properties, scope, variableId: target.id, ...(target.pageId ? { pageId: target.pageId } : {}) };
    const pins = target.pageId ? node.pins.map(pin => pin.id === 'pageId' && pin.direction === 'input' ? { ...pin, defaultValue: target.pageId } : pin) : node.pins;
    return { ...node, properties, pins };
  }) };
}

export type BlueprintPasteApproval = { choices: ReadonlyMap<string, string>; reviewKey: string };

export function reviewBlueprintFragmentPaste(project: Project, graph: BlueprintGraph, fragment: BlueprintFragment, choices: ReadonlyMap<string, string>, groups = blueprintVariableMappingGroups(project, graph, fragment)) {
  const animation = reviewBlueprintAnimationPresets(project, mapBlueprintFragmentVariables(project, graph, fragment, choices, groups));
  const interaction = reviewBlueprintInteraction(project, graph, animation.fragment, animation.aliases, animation.additions);
  const mapped = interaction.fragment;
  const grouped = new Set(groups.flatMap(group => group.nodeIds));
  const mappedPages = new Set(groups.filter(group => group.scope === 'page' && choices.has(group.key)).flatMap(group => group.nodeIds));
  const componentReview = reviewBlueprintComponentReferences(project, graph, mapped);
  const warnings = [...blueprintFragmentWarnings(project, graph, mapped, { grouped, mappedPages }, componentReview), ...animation.warnings, ...interaction.warnings, ...animation.conflicts, ...interaction.conflicts];
  for (const group of groups) if (group.accessProblem && !choices.has(group.key)) warnings.push(`变量「${group.name}」保留原引用：${group.accessProblem}`);
  const reviewKey = JSON.stringify([warnings, groups.map(group => [group.key, group.currentLabel, group.needsReview, group.problem,
    choices.get(group.key), choices.has(group.key) ? group.options.find(option => option.value === choices.get(group.key))?.label : null]), componentReview.references, animation.placements, interaction.placements]);
  return { fragment: mapped, animationPresets: animation.additions, clickPlans: interaction.additions, groups, warnings, conflicts: [...componentReview.conflicts, ...animation.conflicts, ...interaction.conflicts], needsReview: !!warnings.length || groups.some(group => group.needsReview), reviewKey };
}

export function pasteReviewedBlueprintFragment(project: Project, graph: BlueprintGraph, review: ReturnType<typeof reviewBlueprintFragmentPaste>, position: { x: number; y: number }) {
  if (review.conflicts.length) throw new Error(review.conflicts[0]);
  const additions = structuredClone(review.animationPresets);
  const plans = structuredClone(review.clickPlans);
  const inserted = pasteBlueprintFragment(graph, review.fragment, position);
  if (additions.length) (project.ui.animationPresets ??= []).push(...additions);
  if (plans.length) (project.ui.clickPlans ??= []).push(...plans);
  if (review.fragment.version === 6) requireProjectFormat(project, uiAnimationPresetProjectFormat);
  if (review.fragment.version === 7) requireProjectFormat(project, uiInteractionProjectFormat);
  if (project.schemaVersion < creatorWorkflowProjectFormat && usesCreatorWorkflow({ ui: { animationPresets: additions }, blueprints: [graph] })) requireProjectFormat(project, creatorWorkflowProjectFormat);
  return inserted;
}
