import { evaluateBehaviorScriptTransaction, type ScriptHost, type ScriptValue } from './behavior-script';
import { componentInitialState } from './component-v2-contract';
import { componentScriptCapabilities, prepareComponentScriptJournal } from './component-v2-execution';
import { componentRuntimeKey, componentRuntimeLease, mountComponentRuntime, type ComponentRuntimeIdentity, type ComponentRuntimeSnapshot } from './component-v2-state';
import type { BlueprintGraph, Project, UiComponent } from './model';
import { resolveUiActionModuleInputs, uiActionModuleProblem, uiActionModuleResult, uiActionModuleScriptProgram } from './ui-action-module';

export interface UiActionModuleScriptHost extends Pick<ScriptHost, 'get' | 'getVariable' | 'callBlueprint' | 'step'> {
  identity: ComponentRuntimeIdentity;
  isAlive: () => boolean;
}

export function prepareUiActionModuleScript(project: Project, graph: BlueprintGraph, supplied: Readonly<Record<string, unknown>>, peers: readonly UiComponent[], button: UiComponent, snapshot: ComponentRuntimeSnapshot, host: UiActionModuleScriptHost) {
  const { identity, isAlive } = host, key = componentRuntimeKey(identity);
  if (identity.hostId !== button.id || !isAlive() || Object.hasOwn(snapshot.instances, key)) throw new Error('原按钮所在页面已关闭或动作调用标识已失效。');
  const issue = uiActionModuleProblem(graph);
  if (issue) throw new Error(issue);
  const inputs = resolveUiActionModuleInputs(project, graph, supplied, peers, button);
  const program = uiActionModuleScriptProgram(graph), capabilities = componentScriptCapabilities(project, graph, inputs);
  const mounted = mountComponentRuntime(snapshot, identity, graph.id, componentInitialState(graph));
  const lease = componentRuntimeLease(mounted, identity)!;
  const execution = evaluateBehaviorScriptTransaction(program, inputs, {
    instance: key, capabilities,
    get: host.get, getVariable: host.getVariable, callBlueprint: host.callBlueprint,
    getState: id => mounted.instances[key].state[id] as ScriptValue | undefined,
    step: () => isAlive() && (!host.step || host.step()),
  });
  const result = uiActionModuleResult(graph, program.output === 'void' ? {} : { [graph.exposedOutputs[0].id]: execution.value });
  const prepared = prepareComponentScriptJournal(project, graph, inputs, mounted, lease, execution.journal);
  if (!isAlive()) throw new Error('原按钮所在页面已关闭，动作写入已取消。');
  const instances = { ...prepared.snapshot.instances };
  delete instances[key];
  const writableVariables = new Set(Object.values(capabilities.variables ?? {}).filter(variable => variable.access === 'readWrite').map(variable => variable.id));
  return { ...result, ...prepared, snapshot: { ...prepared.snapshot, instances }, writableVariables };
}
