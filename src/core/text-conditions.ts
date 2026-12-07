import { conditionSchema, variableValueType, type Condition, type Project } from './model';
import { parameterAssetFromText, parameterAssetText, parameterTypeName } from './parameter-sets';
import { argumentValue } from './text-arguments';
import { parameterConditionPattern } from './parameter-references';

const operators = { '==': 'eq', '=': 'eq', '!=': 'ne', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' } as const;
export function parseTextCondition(project: Project, source: string): Condition {
  if (source.trim().startsWith('{')) return conditionSchema.parse(JSON.parse(source));
  let expression = source.trim();
  const splits: { offset: number; operator: '&&' | '||' }[] = [];
  let level = 0, quote = '', escaped = false, outerEnd = -1;
  for (let offset = 0; offset < expression.length; offset++) {
    const character = expression[offset];
    if (quote) { if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(' || character === '（') level++;
    else if (character === ')' || character === '）') { if (--level === 0) outerEnd = offset; if (level < 0) throw new Error('条件括号不匹配。'); }
    else if (!level && (expression.slice(offset, offset + 2) === '&&' || expression.slice(offset, offset + 2) === '||')) { splits.push({ offset, operator: expression.slice(offset, offset + 2) as '&&' | '||' }); offset++; }
  }
  if (level) throw new Error('条件括号尚未闭合。');
  const separator = splits.find(item => item.operator === '||') ?? splits.find(item => item.operator === '&&');
  if (separator) return { kind: separator.operator === '||' ? 'any' : 'all', conditions: [parseTextCondition(project, expression.slice(0, separator.offset)), parseTextCondition(project, expression.slice(separator.offset + 2))] };
  if (/^[(（]/.test(expression) && outerEnd === expression.length - 1) return parseTextCondition(project, expression.slice(1, -1));
  if (expression.startsWith('!') && !expression.startsWith('!=')) return { kind: 'not', condition: parseTextCondition(project, expression.slice(1)) };
  if (!expression.match(parameterConditionPattern)) {
    const identity = expression.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
    const options = project.variables.filter(variable => identity ? variable.id === identity : variable.name === expression || variable.id === expression);
    if (options.length === 1 && options[0].type === 'boolean') expression += ' == 是';
  }
  const match = expression.match(parameterConditionPattern);
  if (!match) throw new Error('条件格式为：章节进度 < 2');
  const reference = match[1].trim();
  const id = reference.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
  const variables = project.variables.filter(variable => id ? variable.id === id : reference === variable.id || reference === variable.name);
  if (variables.length !== 1) throw new Error(`条件参数不存在或名称有歧义：${reference}`);
  let value = argumentValue(match[3]);
  if (variables[0].type === 'asset') {
    const assetId = parameterAssetFromText(project, variables[0], match[3]);
    if (assetId === undefined) throw new Error(`未找到${parameterTypeName(variables[0])}素材：${match[3].trim()}`);
    value = assetId;
  }
  if (typeof value !== variableValueType(variables[0])) throw new Error(`条件值与参数“${variables[0].name}”类型不匹配。`);
  if (!['eq', 'ne'].includes(operators[match[2] as keyof typeof operators]) && variables[0].type !== 'number') throw new Error('大于和小于只能用于数值参数。');
  return { kind: 'compare', variableId: variables[0].id, operator: operators[match[2] as keyof typeof operators], value };
}

export function textCondition(project: Project, condition: Condition): string {
  if (condition.kind !== 'compare') return JSON.stringify(condition);
  const variable = project.variables.find(variable => variable.id === condition.variableId);
  const operator = { eq: '==', ne: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' }[condition.operator];
  return `${variable ? variable.name + '【' + variable.id + '】' : condition.variableId} ${operator} ${variable?.type === 'asset' ? JSON.stringify(parameterAssetText(project, variable, condition.value)) : typeof condition.value === 'string' ? JSON.stringify(condition.value) : typeof condition.value === 'boolean' ? condition.value ? '是' : '否' : condition.value}`;
}

export function textControlCondition(project: Project, condition: Condition): string {
  if (condition.kind === 'not') return `!(${textControlCondition(project, condition.condition)})`;
  if ((condition.kind === 'all' || condition.kind === 'any') && condition.conditions.length === 2) return condition.conditions.map(item => `(${textControlCondition(project, item)})`).join(condition.kind === 'all' ? ' && ' : ' || ');
  return textCondition(project, condition);
}
