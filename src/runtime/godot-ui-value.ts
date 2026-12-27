import type { BlueprintValue, Project } from '../core/model';
import { uiPageInterface, uiPageParameterDefault } from '../core/ui-page-interface';
import { evaluateUiValueStack, uiValueSourceDesignContext } from '../core/ui-value-source';
import { checkedUiValue, uiValueResourceType } from '../core/ui-value-source-data';
import type { UiClickPlan } from '../core/ui-interaction-stack-schema';
import { uiValueSourceAtoms, type UiValueAtom, type UiValueSource, type UiValueStack } from '../core/ui-value-stack-schema';

export type ClickOutputs = Record<string, Record<string, BlueprintValue>>;
export type GodotClickValue = { base: UiValueSource; initial: BlueprintValue; valueType: string; modifiers?: UiValueStack['modifiers']; assetIds?: string[] };

export function godotPlanInputs(project: Project, plan: UiClickPlan, supplied: Record<string, GodotClickValue> = {}): Record<string, BlueprintValue> {
  return Object.fromEntries((plan.inputs ?? []).map(port => {
    const argument = supplied[port.id];
    const value = checkedUiValue(project, port.type, argument ? argument.initial : port.defaultValue, port.itemType);
    if (Array.isArray(value)) throw new Error('Godot 点击输入暂不支持列表');
    return [port.id, value];
  }));
}

function runtimeSource(project: Project, pageId: string, source: UiValueSource, inputs?: Record<string, BlueprintValue>): UiValueSource {
  const atom = (item: UiValueAtom): UiValueAtom => {
    if (item.kind === 'pageInput' && item.pageId === pageId) {
      if (inputs && Object.hasOwn(inputs, item.parameterId)) return item;
      const port = uiPageInterface(project, pageId)?.inputs.find(input => input.id === item.parameterId);
      if (port && (!port.required || port.defaultValue !== undefined)) {
        const value = uiPageParameterDefault(port);
        if (uiValueResourceType(port.dataType) && typeof value === 'string' && value) return { kind: 'resource', resource: port.dataType, id: value };
        return { kind: 'literal', value };
      }
    }
    if (item.kind === 'variable' && project.variables.some(variable => variable.id === item.variableId && !variable.source)) return item;
    if (item.kind === 'pageState' && pageId === project.gameRuntime?.pageId) throw new Error('常驻画布请使用作品参数作为点击输入');
    if (item.kind === 'pageState' && item.pageId === pageId && project.ui.pageVariables?.[pageId]?.some(variable => variable.id === item.variableId)) return item;
    if (item.kind === 'content' && ['title', 'tooltip'].includes(item.binding)) return item;
    if (item.kind === 'stepOutput' || item.kind === 'planInput' || item.kind === 'literal' || item.kind === 'preference' || item.kind === 'resource') return item;
    throw new Error('点击输入需要可读取的作品参数、本页变量、本页默认输入、玩家设置、文字、资源或上一步结果');
  };
  if (source.kind === 'template') return { ...source, parts: source.parts.map(part => typeof part === 'string' ? part : atom(part)) };
  if (source.kind === 'select') return { ...source, condition: atom(source.condition), whenTrue: atom(source.whenTrue), whenFalse: atom(source.whenFalse) };
  return atom(source);
}

export function godotUiStackValue(project: Project, pageId: string, stack: UiValueStack, stepOutputs: ClickOutputs = {},
  inputs?: Record<string, BlueprintValue>, planInputs: Record<string, BlueprintValue> = {}): GodotClickValue {
  if (stack.type === 'list') throw new Error('Godot 点击输入暂不支持列表');
  const base = runtimeSource(project, pageId, stack.base, inputs);
  for (const atom of uiValueSourceAtoms(base)) {
    if (atom.kind === 'planInput' && !Object.hasOwn(planInputs, atom.inputId)) throw new Error('点击预设缺少本次调用的输入');
    if (atom.kind === 'stepOutput' && !Object.hasOwn(stepOutputs[atom.stepId] ?? {}, atom.outputId)) throw new Error('点击步骤引用了当前分支不可用的结果');
  }
  const context = uiValueSourceDesignContext(project, { pageId, content: { tooltip: '' } });
  if (inputs && context.page) context.page = { ...context.page, inputs };
  const initial = evaluateUiValueStack(project, { ...stack, base }, { ...context, stepOutputs, planInputs }) as BlueprintValue;
  return { base, initial, valueType: stack.type, modifiers: stack.modifiers?.filter(modifier => modifier.enabled !== false) };
}
