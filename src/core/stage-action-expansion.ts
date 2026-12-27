import { characterFeatureActions, effectiveCharacter, type Project, type StageAction } from './model';
import { expandObjectEvent } from './object-event-actions';
import { hasBoundBlueprintInputs } from './blueprint-input-bindings';

const maxEffectDepth = 16;
const maxExpandedActions = 1024;
const maxEffectExpansions = 1024;

export function expandStageActions(project: Project, actions: readonly StageAction[], runtimeName = '当前运行时', onObjectEvent?: (call: StageAction, index: number) => void): { actions: StageAction[]; problems: string[] } {
  const problems: string[] = [], output: StageAction[] = [];
  const effects = new Map(project.effects.map(item => [item.id, item]));
  let expansions = 0;
  const expand = (items: readonly StageAction[], seen: Set<string>, depth: number): void => {
    for (const [index, action] of items.entries()) {
      if (problems.length) return;
      if (action.kind !== 'effect' && action.kind !== 'characterFeature') {
        if (depth && hasBoundBlueprintInputs(action)) {
          problems.push('请在本句主指令中绑定蓝图输入。'); return;
        }
        if (depth && action.kind === 'blueprint' && Object.keys(action.outputs ?? {}).length) {
          problems.push('请在本句主指令中接收蓝图结果。'); return;
        }
        const steps = expandObjectEvent(action);
        if (output.length + steps.length > maxExpandedActions) { problems.push(`工程效果展开超过 ${maxExpandedActions} 步预算。`); return; }
        if (depth === 0 && steps[1]) onObjectEvent?.(steps[1], index);
        output.push(...steps); continue;
      }
      if (++expansions > maxEffectExpansions) { problems.push(`工程效果与角色能力展开次数超过 ${maxEffectExpansions} 次预算。`); return; }
      if (depth >= maxEffectDepth) { problems.push(`工程效果与角色能力嵌套深度超过 ${maxEffectDepth} 层预算。`); return; }
      let key: string, name: string, nested: readonly StageAction[];
      if (action.kind === 'characterFeature') {
        const feature = effectiveCharacter(project, action.characterId)?.features?.find(item => item.id === action.featureId);
        if (!feature) { problems.push(`角色能力不存在：${action.characterId}/${action.featureId}`); return; }
        key = 'feature:' + action.characterId + ':' + action.featureId; name = feature.name;
        nested = characterFeatureActions(project, action.characterId, action.featureId);
      } else {
        const effect = effects.get(action.effectId);
        if (!effect) { problems.push(`工程效果不存在：${action.effectId}`); return; }
        if (effect.commands.some(command => command.trim().length > 0)) {
          problems.push(`${runtimeName} 暂不支持包含原始文本命令的工程效果「${effect.name}」，请改用结构化动作。`); return;
        }
        key = 'effect:' + effect.id; name = effect.name; nested = effect.actions ?? [];
      }
      if (seen.has(key)) { problems.push(`工程效果或角色能力存在循环引用：${name}`); return; }
      seen.add(key);
      try { expand(nested, seen, depth + 1); } finally { seen.delete(key); }
    }
  };
  expand(actions, new Set(), 0);
  return { actions: output, problems };
}
