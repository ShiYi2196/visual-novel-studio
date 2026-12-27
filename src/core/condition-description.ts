import type { Condition, Project } from './model';

export function conditionParameterIds(condition: Condition): string[] {
  return condition.kind === 'compare' ? [condition.variableId] : condition.kind === 'not' ? conditionParameterIds(condition.condition) : [...new Set(condition.conditions.flatMap(conditionParameterIds))];
}

export function conditionDescription(project: Project, condition: Condition): string {
  if (condition.kind === 'compare') {
    const variable = project.variables.find(item => item.id === condition.variableId);
    const value = typeof condition.value === 'boolean' ? condition.value ? '开启' : '关闭' : typeof condition.value === 'string' ? '“' + condition.value + '”' : String(condition.value);
    const comparison = { eq: '等于', ne: '不等于', gt: '大于', gte: '大于或等于', lt: '小于', lte: '小于或等于' }[condition.operator];
    return (variable?.name ?? '已删除参数') + comparison + value;
  }
  if (condition.kind === 'not') return '不满足（' + conditionDescription(project, condition.condition) + '）';
  if (!condition.conditions.length) return condition.kind === 'all' ? '始终满足（没有限制）' : '始终不满足（没有候选条件）';
  return condition.conditions.map(child => child.kind === 'compare' ? conditionDescription(project, child) : '（' + conditionDescription(project, child) + '）').join(condition.kind === 'all' ? '，并且' : '，或者');
}
