import { dataTableNodeTypes } from './data-table-schema';
import { referencedDataTables } from './data-table';
import { validBlueprintInput } from './blueprint-input';
import { blueprintStateScope, validBlueprintStateValue } from './blueprint-state';
import { isBlueprintCalculation } from './blueprints/value-registry';
import { isReusableBlueprint, projectGraphs } from './project-resources';
import { variableAssetKind, type BlueprintGraph, type BlueprintValue, type Project, type VariableValue } from './model';

const trialNodes = new Set([...dataTableNodeTypes, 'comment', 'event', 'setOutput', 'setVariable', 'branch', 'switchValue', 'sequence', 'forLoop', 'delay',
  'return', 'callFunction', 'callMacro', 'literal', 'getInput', 'getVariable']);

export interface BlueprintTrialRequest {
  graphId: string;
  blueprints: BlueprintGraph[];
  variables: Project['variables'];
  dataTables?: Project['dataTables'];
  inputs: Record<string, BlueprintValue>;
}

export interface BlueprintTrialLocation { graphId: string; nodeId: string }
export interface BlueprintTrialIssue { problem: string; location?: BlueprintTrialLocation }

type Eligibility = BlueprintTrialIssue | { problem?: undefined; graph: BlueprintGraph; blueprints: BlueprintGraph[]; variables: Project['variables'] };

export function blueprintTrialEligibility(project: Project, graphId: string): Eligibility {
  const available = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const root = available.get(graphId);
  if (!root) return { problem: '蓝图不存在。' };
  const active = new Set<string>(), checked = new Map<string, BlueprintGraph>(), variables = new Set<string>();
  const declarations = new Map(project.variables.map(variable => [variable.id, variable]));
  const visit = (graph: BlueprintGraph): BlueprintTrialIssue | undefined => {
    if (checked.has(graph.id)) return;
    if (!isReusableBlueprint(graph)) return { problem: `「${graph.name}」需要专用的运行环境，请在游戏里试玩。` };
    if (graph.nodes.filter(node => node.type === 'event').length !== 1) return { problem: `请为「${graph.name}」保留一个「事件开始」。` };
    active.add(graph.id);
    const issue = (nodeId: string, problem: string) => ({ problem, location: { graphId: graph.id, nodeId } });
    for (const node of graph.nodes) {
      if (!trialNodes.has(node.type) && !isBlueprintCalculation(node.type)) {
        return issue(node.id, `试算不执行「${graph.name}」里的「${node.name}」，请在游戏里试玩。`);
      }
      if (node.type === 'getVariable' || node.type === 'setVariable' || node.type === 'purchaseItem') {
        const scope = blueprintStateScope(project, node);
        if (scope === 'page') return issue(node.id, `「${graph.name}」里的「${node.name}」需要页面变量，请打开对应页面试玩。`);
        if (scope !== 'call') {
          const variable = declarations.get(String(node.properties.variableId));
          if (!variable || variable.persistent !== (scope === 'player')) return issue(node.id, `请为「${graph.name}」里的「${node.name}」重新选择参数。`);
          if (variable.source) return issue(node.id, `「${variable.name}」由游戏运行时提供，请在游戏里试玩。`);
          variables.add(variable.id);
        }
      }
      if (node.type === 'callFunction' || node.type === 'callMacro') {
        const target = available.get(String(node.properties.graphId ?? ''));
        if (!target) return issue(node.id, `「${graph.name}」里的「${node.name}」缺少调用目标。`);
        if ((node.type === 'callMacro') !== (target.kind === 'macro')) return issue(node.id, `「${target.name}」的用途与调用节点不匹配。`);
        if (active.has(target.id)) return issue(node.id, `「${target.name}」包含递归调用，不能独立试算。`);
        const problem = visit(target);
        if (problem) return problem.location ? problem : issue(node.id, problem.problem);
      }
    }
    active.delete(graph.id);
    checked.set(graph.id, graph);
  };
  const problem = visit(root);
  return problem ?? { graph: root, blueprints: [...checked.values()], variables: project.variables.filter(item => variables.has(item.id)) };
}

export function prepareBlueprintTrial(project: Project, graphId: string, inputs: Readonly<Record<string, BlueprintValue>>,
  startingValues: Readonly<Record<string, VariableValue>> = {}): BlueprintTrialRequest {
  const eligibility = blueprintTrialEligibility(project, graphId);
  if (eligibility.problem !== undefined) throw new Error(eligibility.problem);
  const values = eligibility.graph.exposedInputs.flatMap(pin => {
    const value = Object.hasOwn(inputs, pin.id) ? inputs[pin.id] : pin.defaultValue;
    if (!validBlueprintInput(project, pin, value)) throw new Error(`输入「${pin.name}」不完整或类型无效。`);
    return value === undefined ? [] : [[pin.id, value] as const];
  });
  const variables = eligibility.variables.map(variable => {
    const initial = Object.hasOwn(startingValues, variable.id) ? startingValues[variable.id] : variable.initial;
    if (!validBlueprintStateValue(variable.type, initial)) throw new Error(`「${variable.name}」的试算起始值类型无效。`);
    const kind = variableAssetKind(variable);
    if (kind && initial !== '' && !project.assets.some(asset => asset.id === initial && asset.kind === kind)) {
      throw new Error(`请为「${variable.name}」重新选择匹配的素材。`);
    }
    return { ...variable, initial };
  });
  const tables = eligibility.blueprints.flatMap(graph => graph.nodes.map(node => String(node.properties.tableId ?? '')));
  const dataTables = referencedDataTables(project.dataTables, tables);
  return { graphId, blueprints: eligibility.blueprints, variables, ...(dataTables?.length && { dataTables }), inputs: Object.fromEntries(values) };
}
