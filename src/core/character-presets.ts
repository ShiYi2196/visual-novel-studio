import { effectiveCharacter, type CharacterDisplayPreset, type CharacterFramingPreset, type Project, type StageAction } from './model';
import { defaultPortraitFraming, portraitGeometry, portraitPlacement } from './portrait';

export const defaultDisplayPreset = 'default';
export function defaultShowCharacter(overrides: Partial<Extract<StageAction, { kind: 'show' }>> = {}): Extract<StageAction, { kind: 'show' }> {
  return { kind: 'show', characterId: '', expressionId: '', presetId: 'default', lifetime: 'line', x: .5, y: 1, scale: 1, layer: 10, transition: 'dissolve', ...overrides };
}
export const builtinDisplayPresets: readonly CharacterDisplayPreset[] = [
  { id: 'left', name: '左', x: .25, y: 1, scale: 1, useDefaultFraming: true },
  { id: 'center', name: '中', x: .5, y: 1, scale: 1, useDefaultFraming: true },
  { id: 'right', name: '右', x: .75, y: 1, scale: 1, useDefaultFraming: true },
];

/** Built-in slots also exist in older projects; authored overrides and inheritance stay live. */
export function characterDisplayPresets(project: Project, characterId: string): CharacterDisplayPreset[] {
  const character = effectiveCharacter(project, characterId);
  return [...new Map([...builtinDisplayPresets, ...(character?.displayPresets ?? [])].map(preset => [preset.id, preset])).values()];
}

export function characterDisplayPreset(project: Project, characterId: string, reference = defaultDisplayPreset) {
  const id = reference === defaultDisplayPreset || reference === '角色默认' || reference === '默认'
    ? effectiveCharacter(project, characterId)?.defaultDisplayPresetId ?? 'center' : reference;
  return characterDisplayPresets(project, characterId).find(preset => preset.id === id || preset.name === id);
}

export function characterFramingPresets(project: Project, characterId: string): CharacterFramingPreset[] {
  const character = effectiveCharacter(project, characterId), old = character?.portraitFraming;
  const builtins = [{ id: 'half', name: '半身', top: defaultPortraitFraming.top, bottom: defaultPortraitFraming.top + (1 - defaultPortraitFraming.top) / defaultPortraitFraming.visibleFraction }, { id: 'full', name: '全身', top: .06, bottom: 1 }];
  if (old) builtins.push({ id: 'original', name: '原构图', top: old.top, bottom: old.top + (1 - old.top) / old.visibleFraction });
  return [...new Map([...builtins, ...(character?.framingPresets ?? [])].map(item => [item.id, item])).values()];
}

export function characterFramingPreset(project: Project, characterId: string, reference = defaultDisplayPreset) {
  const character = effectiveCharacter(project, characterId);
  const key = ['default', '默认', '角色默认'].includes(reference) ? character?.defaultFramingId ?? (character?.portraitFraming ? 'original' : 'half') : reference;
  const frames = characterFramingPresets(project, characterId);
  return frames.find(item => item.id === key) ?? frames.find(item => item.name === key);
}

export function hasAuthoredDefaultFraming(character?: ReturnType<typeof effectiveCharacter>) {
  return !!(character?.defaultFramingId || character?.framingPresets?.some(frame => frame.id === (character.portraitFraming ? 'original' : 'half')));
}

export function displayPresetPlacement(project: Project, characterId: string, expressionId: string, reference = defaultDisplayPreset, framingId?: string) {
  const preset = characterDisplayPreset(project, characterId, reference);
  if (!preset) throw new Error(`角色站位预设不存在：${reference}`);
  const character = effectiveCharacter(project, characterId);
  if (framingId || (hasAuthoredDefaultFraming(character) && preset.useDefaultFraming && preset.scale === 1)) {
    const framing = characterFramingPreset(project, characterId, framingId);
    if (!framing) throw new Error(`立绘构图不存在：${framingId}`);
    const expression = character?.expressions.find(item => item.id === expressionId || item.name === expressionId) ?? character?.expressions.find(item => item.id === character.defaultExpressionId) ?? character?.expressions[0];
    const image = portraitGeometry(project.assets.find(asset => asset.id === expression?.assetId), project.width, project.height);
    const scale = project.height * (framing.bottom - framing.top) / image.bounds.height;
    return { x: preset.x + (image.width / 2 - image.bounds.x - image.bounds.width / 2) * scale / project.width,
      y: framing.top + (preset.y - 1) + (image.height - image.bounds.y) * scale / project.height, scale };
  }
  return preset.useDefaultFraming ? portraitPlacement(project, characterId, expressionId, preset.x, preset.y, preset.scale)
    : { x: preset.x, y: preset.y, scale: preset.scale };
}

/** Missing presetId means legacy/manual geometry, never an implicit new default. */
export function resolveShowAction(project: Project, action: Extract<StageAction, { kind: 'show' }>) {
  return (action.presetId || action.framingId) && characterDisplayPreset(project, action.characterId, action.presetId)
    ? { ...action, ...displayPresetPlacement(project, action.characterId, action.expressionId, action.presetId, action.framingId) } : action;
}

/** Empty character and expression remain dynamic in saved authoring data. */
export function resolveShowTarget(project: Project, action: Extract<StageAction, { kind: 'show' }>, speakerId?: string) {
  const character = effectiveCharacter(project, action.characterId || speakerId || '');
  if (!character?.expressions.length) return undefined;
  const expression = action.expressionId
    ? character.expressions.find(item => item.id === action.expressionId || item.name === action.expressionId)
    : character.expressions.find(item => item.id === character.defaultExpressionId) ?? character.expressions[0];
  return expression ? { ...action, ...(!action.characterId ? { lifetime: action.lifetime ?? 'line' as const } : {}), characterId: character.id, expressionId: expression.id } : undefined;
}

export function detachDisplayPreset(project: Project, action: Extract<StageAction, { kind: 'show' }>, speakerId?: string) {
  const { x, y, scale } = resolveShowAction(project, resolveShowTarget(project, action, speakerId) ?? action);
  const { presetId: _preset, framingId: _framing, ...manual } = action;
  return { ...manual, x, y, scale };
}

export function displayPresetLabel(project: Project, characterId: string, reference?: string) {
  if (!reference) return '手动位置';
  const name = characterDisplayPreset(project, characterId, reference)?.name ?? '缺失预设';
  return reference === defaultDisplayPreset ? `角色默认（${name}）` : name;
}
