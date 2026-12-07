import { effectiveCharacter, type Project } from './model';

export interface ShowExpressionOption {
  value: string;
  label: string;
}

export type ShowExpressionFieldModel =
  | {
      kind: 'select';
      value: string;
      missing: boolean;
      legacyName: boolean;
      extraOption?: ShowExpressionOption;
      options: ShowExpressionOption[];
    }
  | {
      kind: 'input';
      value: string;
      displayValue: string;
      resolvedId?: string;
      suggestions: string[];
    };

const generatedExpressionId = /^(?:ai_)?expr(?:ession)?_[a-z0-9_-]{6,}$/i;

function missingExpressionLabel(project: Project, characterId: string, expressionId: string) {
  for (const candidate of project.characters) {
    if (candidate.id === characterId) continue;
    const other = effectiveCharacter(project, candidate.id)?.expressions.find(item => item.id === expressionId);
    if (other) return `缺失表情（属于${candidate.name}：${other.name}）`;
  }
  return generatedExpressionId.test(expressionId) ? '缺失表情（原引用已失效）' : `缺失表情：${expressionId}`;
}

export function resolveShowExpressionField(
  project: Project,
  characterId: string,
  speakerId: string | undefined,
  expressionId: string,
): ShowExpressionFieldModel {
  const targetCharacterId = characterId || speakerId || '';
  const character = targetCharacterId ? effectiveCharacter(project, targetCharacterId) : undefined;
  if (character || characterId) {
    const expressions = character?.expressions ?? [];
    const options = expressions.map(item => ({ value: item.id, label: item.name }));
    const byId = expressionId ? expressions.find(item => item.id === expressionId) : undefined;
    const byName = expressionId && !byId ? expressions.find(item => item.name === expressionId) : undefined;
    const missing = !!expressionId && !byId && !byName;
    const extraOption = byName
      ? { value: expressionId, label: `${byName.name}（名称引用）` }
      : missing
        ? { value: expressionId, label: missingExpressionLabel(project, targetCharacterId, expressionId) }
        : undefined;
    return { kind: 'select', value: expressionId, missing, legacyName: !!byName, extraOption, options };
  }
  const suggestions: string[] = [];
  const seen = new Set<string>();
  let matchedById: { id: string; name: string } | undefined;
  let exactNameMatch = false;
  for (const candidate of project.characters) {
    const resolved = effectiveCharacter(project, candidate.id);
    for (const item of resolved?.expressions ?? []) {
      if (item.name && !seen.has(item.name)) { seen.add(item.name); suggestions.push(item.name); }
      if (expressionId && item.name === expressionId) exactNameMatch = true;
      if (expressionId && item.id === expressionId && !matchedById) matchedById = item;
    }
  }
  const displayValue = !exactNameMatch && matchedById ? matchedById.name : expressionId;
  return {
    kind: 'input',
    value: expressionId,
    displayValue,
    resolvedId: !exactNameMatch && matchedById ? matchedById.id : undefined,
    suggestions,
  };
}
