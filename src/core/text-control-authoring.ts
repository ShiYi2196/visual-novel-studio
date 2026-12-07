import type { Project, Variable } from './model';
import type { TextAssistance, TextCompletion } from './text-completion';
import type { TextEdit } from './text-document';
import { scanTextComments, textCommentAt } from './text-comments';

const reference = (variable: Variable) => `${variable.name}【${variable.id}】`;
const encoded = (value: string | number | boolean) => typeof value === 'boolean' ? value ? '是' : '否' : typeof value === 'string' ? JSON.stringify(value) : String(value);

export function storyControlSnippet(kind: '条件' | '分支' | 'if' | 'switch', indent = ''): Pick<TextCompletion, 'insertText' | 'caretOffset'> {
  const body = kind === '条件' ? '@条件：\n@满足：{\n  \n}\n@不满足：{\n  \n}'
    : kind === '分支' ? '@分支： {\n  @情况："值" {\n    \n  }\n  @其他：{\n    \n  }\n}'
      : kind === 'if' ? 'if () {\n  \n} else {\n  \n}'
        : 'switch () {\n  case "值": {\n    \n  }\n  default: {\n    \n  }\n}';
  return { insertText: body.replaceAll('\n', '\n' + indent), caretOffset: kind === 'if' ? 4 : kind === 'switch' ? 8 : 4 };
}

function selectedVariable(project: Project, source: string) {
  const value = source.trim().replace(/^!+\s*/, '').replace(/^\(+\s*/, '').trim();
  const identity = value.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
  const matches = project.variables.filter(variable => identity ? variable.id === identity : variable.name === value || variable.id === value);
  return matches.length === 1 ? matches[0] : undefined;
}

function parameterItems(project: Project, trailing = ' '): TextCompletion[] {
  return project.variables.map(variable => ({ id: `condition-variable:${variable.id}`, label: variable.name,
    detail: variable.type === 'number' ? '数值参数' : variable.type === 'boolean' ? '开关参数' : variable.type === 'asset' ? '素材参数' : '文字参数',
    insertText: reference(variable) + trailing, kind: '参数', aliases: [variable.id], openParameters: true }));
}

function valuesFor(project: Project, variable: Variable | undefined): TextCompletion[] {
  if (!variable) return [];
  if (variable.type === 'asset') return [{ id: 'condition-value:none', label: '无', detail: '未指定素材', insertText: '无', kind: '值' },
    ...project.assets.filter(asset => asset.kind === variable.assetKind).map(asset => ({ id: `condition-value:${asset.id}`, label: asset.name, detail: '素材', insertText: JSON.stringify(`${asset.name}【${asset.id}】`), kind: '值' }))];
  const values = variable.type === 'boolean' ? [true, false] : variable.type === 'number' ? [...new Set([variable.initial, 0, 1])]
    : [...new Set([...(variable.setting?.options ?? []), variable.initial])];
  return values.map(value => ({ id: `condition-value:${typeof value}:${value}`, label: encoded(value), detail: '比较值', insertText: encoded(value), kind: '值' }));
}

function expressionTail(source: string): number {
  let quote = '', escaped = false, referenceDepth = 0, start = 0;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quote) { if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; }
    else if (character === '"' || character === "'") quote = character;
    else if (character === '【') referenceDepth++;
    else if (character === '】') referenceDepth--;
    else if (!referenceDepth && (source.slice(index, index + 2) === '&&' || source.slice(index, index + 2) === '||')) { start = index + 2; index++; }
  }
  return start;
}

function expressionEnded(source: string, parenthesized: boolean): boolean {
  let quote = '', escaped = false, depth = 0;
  for (const character of source) {
    if (quote) { if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; }
    else if (character === '"' || character === "'") quote = character;
    else if (character === '(' || character === '（') depth++;
    else if (character === ')' || character === '）') { if (parenthesized && depth === 0) return true; depth--; }
    else if (character === '{') return true;
  }
  return false;
}

function switchVariable(project: Project, source: string): Variable | undefined {
  const masked = scanTextComments(source).masked, openings = new Map<number, Variable | undefined>();
  for (const opener of masked.matchAll(/^\s*(?:[@／/]\s*(?:分支|匹配|switch)\s*[:：]\s*(.*?)\s*\{|switch\s*[(（](.*?)[)）]\s*\{)/gm)) openings.set(opener.index + opener[0].lastIndexOf('{'), selectedVariable(project, opener[1] ?? opener[2]));
  const stack: { variable?: Variable; switching: boolean }[] = [];
  let quote = '', escaped = false;
  for (let index = 0; index < masked.length; index++) {
    const character = masked[index];
    if (quote) { if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; }
    else if (character === '"' || character === "'") quote = character;
    else if (character === '{') stack.push({ variable: openings.get(index), switching: openings.has(index) });
    else if (character === '}') stack.pop();
  }
  for (let index = stack.length - 1; index >= 0; index--) if (stack[index].switching) return stack[index].variable;
}

export function storyControlAssistance(project: Project, source: string, offset: number): TextAssistance | undefined {
  const lineStart = offset === 0 ? 0 : source.lastIndexOf('\n', offset - 1) + 1;
  const lineEnd = source.indexOf('\n', offset), line = source.slice(lineStart, lineEnd < 0 ? undefined : lineEnd), column = offset - lineStart;
  const head = line.match(/^(\s*[@／/]\s*(条件|分支|匹配|switch)\s*[:：])/)
    ?? line.match(/^(\s*(?:(?:}\s*)?else\s+)?(if|switch)\s*[(（])/);
  if (head && column >= head[1].length) {
    const expression = line.slice(head[1].length, column);
    if (expressionEnded(expression, /[(（]$/.test(head[1]))) return;
    const start = lineStart + head[1].length;
    const switching = ['分支', '匹配', 'switch'].includes(head[2]);
    const tail = switching ? 0 : expressionTail(expression), leaf = expression.slice(tail);
    const comparison = leaf.match(/^\s*(.+?【[a-z][a-z0-9_]{0,63}】|.+?)\s*(>=|<=|==|!=|>|<|=)\s*(.*)$/);
    if (comparison) {
      const query = comparison[3], variable = selectedVariable(project, comparison[1]);
      return { start: offset - query.length, end: offset, query, items: valuesFor(project, variable) };
    }
    const variable = selectedVariable(project, leaf);
    if (!switching && variable && /\s$/.test(leaf)) {
      const operators = variable.type === 'number' ? ['==', '!=', '>=', '<=', '>', '<'] : ['==', '!='];
      const names: Record<string, string> = { '==': '等于', '!=': '不等于', '>=': '大于或等于', '<=': '小于或等于', '>': '大于', '<': '小于' };
      return { start: offset, end: offset, query: '', items: operators.map(operator => ({ id: `condition-operator:${operator}`, label: operator, detail: names[operator], insertText: operator + ' ', kind: '比较', openParameters: true })) };
    }
    const prefix = leaf.match(/^\s*[!(]*\s*/)?.[0].length ?? 0;
    return { start: start + tail + prefix, end: offset, query: leaf.slice(prefix).trim(), items: parameterItems(project, switching ? '' : ' ') };
  }
  const branch = line.match(/^(\s*(?:[@／/]\s*情况\s*[:：]\s*|case\s+))/);
  if (branch && column >= branch[1].length) {
    const query = line.slice(branch[1].length, column);
    if (/[{}]/.test(query) || /:\s*$/.test(query)) return;
    const variable = switchVariable(project, source.slice(0, lineStart));
    return { start: lineStart + branch[1].length, end: offset, query, items: valuesFor(project, variable) };
  }
}

export function storyBlockEnter(source: string, start: number, end: number): { edit: TextEdit; caret: number } | undefined {
  if (start !== end || textCommentAt(source, start)) return;
  const lineStart = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1, before = source.slice(lineStart, start);
  const indent = before.match(/^\s*/)?.[0] ?? '';
  const masked = scanTextComments(before).masked;
  const opening = /\{\s*$/.test(before) && /^\s*(?:[@／/]\s*(?:条件|满足|不满足|分支|匹配|switch|情况|其他)(?=[:：\s])|(?:\}\s*)?(?:if|else|switch|case|default)\b)/u.test(masked);
  if (!opening && !indent) return;
  const after = source.slice(start), closing = opening && /^\s*}/.test(after);
  const text = '\n' + indent + (opening ? '  ' : '') + (closing ? '\n' + indent : '');
  return { edit: { start, end, text }, caret: start + 1 + indent.length + (opening ? 2 : 0) };
}
