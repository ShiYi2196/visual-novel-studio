import type { Project } from './model';

const separatorPattern = /->|→|前往/g;
const quotedField = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/;
const leadingField = /^\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')(?=\s*(?:->|→|前往|$))/;
const targetMarker = /【([a-z][a-z0-9_]{0,63})】$/;

export interface ChoiceHints {
  targetNames(id: string): (string | undefined)[];
  matchesOption(label: string, target: string, id?: string): boolean;
  preserveOptionLabels?: boolean;
}

export function projectChoiceHints(project: Project): ChoiceHints {
  let names: Map<string, string> | undefined, options: Map<string, Set<string>> | undefined;
  const targetName = (id: string) => (names ??= new Map([...project.chapters, ...project.scenes, ...project.nodes].map(item => [item.id, item.name]))).get(id);
  const matchesOption = (label: string, target: string, id?: string) => {
    if (!options) {
      options = new Map();
      for (const node of project.nodes) if (node.kind === 'choice') for (const option of node.choices) {
        const targets = options.get(option.text) ?? new Set<string>();
        targets.add(option.target ?? ''); options.set(option.text, targets);
      }
    }
    const targets = options.get(label);
    return !!targets && (id ? targets.has(id) : [...targets].some(key => (key ? targetName(key) : '无') === target));
  };
  return { targetNames: id => [targetName(id)], matchesOption };
}

export function choiceFieldText(value: string): string {
  return value.trim() !== value || /前往|->|→|["'\\\r\n]|\/\/|\/\*/.test(value) ? JSON.stringify(value) : value;
}

export function choiceCommandText(label: string, target: string): string {
  return `@选项：${choiceFieldText(label)} -> ${choiceFieldText(target)}`;
}

export function choiceFields(value: string, hints?: ChoiceHints, previousLabel?: string) {
  const quotedLabelEnd = leadingField.exec(value)?.[0].length;
  const separators: { at: number; targetStart: number; priority: number }[] = [];
  const input = value.trimEnd();
  const fields = (separator?: (typeof separators)[number], ambiguous = false) => ({ label: (separator ? value.slice(0, separator.at) : value).trim(),
    targetStart: separator?.targetStart, target: separator ? input.slice(separator.targetStart) : '', ambiguous });
  for (const token of value.matchAll(separatorPattern)) {
    const symbol = token[0], at = token.index!;
    if (quotedLabelEnd !== undefined && at < quotedLabelEnd) continue;
    let targetStart = at + symbol.length;
    while (targetStart < value.length && /\s/.test(value[targetStart])) targetStart++;
    const spaced = /\s/.test(value[at - 1] ?? '') && targetStart > at + symbol.length;
    const priority = (symbol === '前往' ? 0 : 2) + Number(spaced);
    const separator = { at, targetStart, priority };
    if (quotedLabelEnd !== undefined || (value[targetStart] === '"' || value[targetStart] === "'") && quotedField.test(input.slice(targetStart))) return fields(separator);
    separators.push(separator);
  }
  if (separators.length <= 1) return fields(separators[0]);
  const marker = targetMarker.exec(input), targetStarts = new Set<number>();
  if (marker && hints) for (const name of hints.targetNames(marker[1])) if (name && input.endsWith(name, marker.index)) targetStarts.add(marker.index - name.length);
  let best = -1, chosen = separators[0], ambiguous = false;
  for (const separator of separators) {
    const { label, target } = fields(separator);
    const known = hints?.matchesOption(label, target, marker?.[1]) ?? false;
    const evidence = Number(known && hints?.preserveOptionLabels === true) * 8 + Number(targetStarts.has(separator.targetStart)) * 4 + Number(known) * 2 + Number(label === previousLabel);
    const score = evidence * 4 + separator.priority;
    if (score >= best) { ambiguous = score === best; best = score; chosen = separator; }
  }
  return fields(chosen, ambiguous);
}

export function readChoiceField(raw: string): string {
  if (!quotedField.test(raw)) return raw;
  if (raw.startsWith("'")) return raw.slice(1, -1).replace(/\\(['\\])/g, '$1');
  try { return JSON.parse(raw) as string; } catch { throw new Error('选项中的双引号文字含无效转义，请使用 \\" 或 \\\\。'); }
}
