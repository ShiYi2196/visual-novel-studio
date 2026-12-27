import { conditionSchema, type Project, type Variable } from './model';
import { parameterReference } from './parameter-sets';
import { inlineStoryCommands } from './text-control-flow';
import { argumentText, argumentTokens } from './text-arguments';
import { scanTextComments } from './text-comments';

interface ParameterOperand { from: number; to: number; format: 'reference' | 'json' }
export interface ParameterTextReference extends ParameterOperand { variableId: string }
const blueprintBindingRow = /^(\s*[@／/]\s*(?:传入参数|接收结果)\s*[:：]\s*)(.*)$/;

export function blueprintBindingName(value: string): string {
  if (!/^(["']).*\1$/.test(value)) return value;
  try { return argumentText(value); }
  catch { return value; }
}

export function blueprintTextReference(name: string, id: string) {
  const quoted = /[\r\n"'\\，,;；=＝：:\[\]{}]|\/\/|\/\*/.test(name);
  return parameterReference({ id, name: quoted ? JSON.stringify(name) : name });
}

// Prefer the stable identity when a display name itself contains an operator.
export const parameterAssignmentPattern = /^(.+?【[a-z][a-z0-9_]{0,63}】|.+?)\s*(\+=|=|设为|增加)\s*(.+)$/;
export const parameterConditionPattern = /^(.+?【[a-z][a-z0-9_]{0,63}】|.+?)\s*(>=|<=|==|!=|>|<|=)\s*(.+)$/;

/** Find the condition/assignment separator outside JSON and quoted values. */
export function parameterConditionalAssignment(source: string): { condition: string; assignment: string; assignmentFrom: number } | undefined {
  let quote = '', escaped = false, depth = 0;
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (quote) { if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; }
    else if (character === '"' || character === "'") quote = character;
    else if (character === '{' || character === '[' || character === '【') depth++;
    else if (character === '}' || character === ']' || character === '】') depth--;
    else if (!depth && /[，,]/.test(character)) {
      const condition = source.slice(0, i).trimEnd(), assignmentFrom = i + 1 + (source.slice(i + 1).match(/^\s*/)?.[0].length ?? 0);
      const assignment = source.slice(assignmentFrom);
      if ((condition.trimStart().startsWith('{') || parameterConditionPattern.test(condition)) && parameterAssignmentPattern.test(assignment)) return { condition, assignment, assignmentFrom };
    }
  }
}

/** The parser, hidden-ID projection and reference manager share operand ranges.
 * Dialogue, comments, assignment values and quoted JSON text are never refs. */
export function parameterOperandRanges(line: string): ParameterOperand[] {
  const ranges: ParameterOperand[] = inlineStoryCommands(line).flatMap(row => parameterOperandRanges(row.text).map(range => ({ ...range, from: range.from + row.offset, to: range.to + row.offset })));
  const content = line.endsWith('\r') ? line.slice(0, -1) : line;
  const add = (text: string, offset: number) => {
    const value = text.trim();
    if (value) ranges.push({ from: offset + text.indexOf(value), to: offset + text.indexOf(value) + value.length, format: 'reference' });
  };
  const binding = scanTextComments(content).masked.match(blueprintBindingRow);
  if (binding) {
    for (const token of argumentTokens(binding[2], true)) {
      if (token.name && token.raw) add(token.raw, binding[1].length + token.valueStart);
    }
    return ranges;
  }
  const command = content.match(/^(\s*[@／/]\s*(设置|变量|条件|如果|分支|匹配)\s*[:：]\s*)(.*)$/)
    ?? content.match(/^(\s*[@／/]\s*(设置|变量|条件|如果)\s+)(.*)$/)
    ?? content.match(/^(\s*(?:}\s*)?(?:else\s+)?(if|switch)\s*[(（]\s*)(.*)$/);
  if (!command) return ranges;
  let text = command[3], offset = command[1].length;
  const condition = (value: string, start: number) => {
    if (value.trim().startsWith('{')) {
      try {
        conditionSchema.parse(JSON.parse(value));
        const strings = [...value.matchAll(/"(?:\\.|[^"\\])*"/g)];
        strings.forEach((token, index) => {
          const next = strings[index + 1];
          if (JSON.parse(token[0]) === 'variableId' && next && /^\s*:\s*$/.test(value.slice(token.index! + token[0].length, next.index))) {
            ranges.push({ from: start + next.index!, to: start + next.index! + next[0].length, format: 'json' });
          }
        });
      } catch { /* Keep unfinished conditions untouched until the author repairs them. */ }
      return;
    }
    const expression = value.trim(), at = start + value.indexOf(expression);
    if (expression.startsWith('!') && !expression.startsWith('!=')) { condition(expression.slice(1), at + 1); return; }
    let quote = '', escaped = false, level = 0, firstClose = -1;
    for (let index = 0; index < expression.length; index++) {
      const character = expression[index];
      if (quote) { if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; continue; }
      if (character === '"' || character === "'") { quote = character; continue; }
      if (character === '(' || character === '（') level++;
      else if (character === ')' || character === '）') { level--; if (!level && firstClose < 0) firstClose = index; }
      else if (!level && ['&&', '||'].includes(expression.slice(index, index + 2))) { condition(expression.slice(0, index), at); condition(expression.slice(index + 2), at + index + 2); return; }
    }
    if (/^[（(]/.test(expression) && firstClose === expression.length - 1) { condition(expression.slice(1, -1), at + 1); return; }
    const match = expression.match(parameterConditionPattern);
    if (match) add(match[1], at);
    else if (expression) add(expression, at);
  };
  if (['条件', 'if'].includes(command[2])) {
    if (!text.trimStart().startsWith('{')) text = text.replace(/\s*\{\s*.*$/, '').replace(command[2] === 'if' ? /[）)]\s*$/ : /$^/, '');
    condition(text, offset); return ranges;
  }
  if (['分支', '匹配', 'switch'].includes(command[2])) { add(text.replace(/\s*\{\s*.*$/, '').replace(/[）)]\s*$/, ''), offset); return ranges; }
  if (command[2] === '如果' || /^如果\s*/.test(text)) {
    const prefix = text.match(/^如果\s*/)?.[0] ?? '';
    text = text.slice(prefix.length); offset += prefix.length;
    const match = parameterConditionalAssignment(text);
    if (!match) return ranges;
    condition(match.condition, offset);
    offset += match.assignmentFrom; text = match.assignment;
  }
  const assignment = text.match(parameterAssignmentPattern);
  if (assignment) add(assignment[1], offset);
  return ranges;
}

export function parameterTextReferences(project: Project, line: string): ParameterTextReference[] {
  const active = scanTextComments(line).masked;
  const binding = blueprintBindingRow.test(active.trimEnd());
  return parameterOperandRanges(active).flatMap(range => {
    const value = active.slice(range.from, range.to);
    if (range.format === 'json') return [{ ...range, variableId: JSON.parse(value) as string }];
    const name = binding ? blueprintBindingName(value) : value;
    const explicit = name.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
    const named = project.variables.filter(variable => variable.name === name);
    const id = explicit ?? project.variables.find(variable => variable.id === name)?.id ?? (named.length === 1 ? named[0].id : undefined);
    return id ? [{ ...range, variableId: id }] : [];
  });
}

export function rewriteParameterReferences(project: Project, source: string, id: string, replacement: Pick<Variable, 'id' | 'name'>): string {
  let definitionOpen = false;
  const masked = scanTextComments(source).masked.split('\n');
  return source.split('\n').map((line, index) => {
    const active = masked[index];
    if (/^\s*[@／/]?效果定义\s*[:：]/.test(active)) definitionOpen = true;
    if (/^\s*[@／/]?效果结束\s*$/.test(active)) definitionOpen = false;
    if (definitionOpen) return line;
    for (const ref of parameterTextReferences(project, active).filter(ref => ref.variableId === id).sort((first, second) => second.from - first.from)) {
      const text = ref.format === 'json' ? JSON.stringify(replacement.id)
        : blueprintBindingRow.test(active.trimEnd()) ? blueprintTextReference(replacement.name, replacement.id) : parameterReference(replacement);
      line = line.slice(0, ref.from) + text + line.slice(ref.to);
    }
    return line;
  }).join('\n');
}
