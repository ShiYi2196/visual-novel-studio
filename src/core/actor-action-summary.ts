import { actorInstanceLabel, actorInstanceNumber } from './actor-instance';
import { characterDisplayPreset, characterFramingPreset } from './character-presets';
import { effectiveCharacter, type Project, type StageAction } from './model';

export function actorActionSummary(project: Project, action: Extract<StageAction, { kind: 'show' }>, speakerId?: string): string {
  const automatic = !action.characterId;
  const character = effectiveCharacter(project, action.characterId || speakerId || '');
  const parts = [character ? character.name + (automatic ? '（跟随台词）' : '') : automatic ? '跟随台词角色' : '角色已失效'];
  if (action.instanceId && actorInstanceNumber(action.instanceId) !== 1) parts.push(actorInstanceLabel(action.instanceId));
  if (action.expressionId) {
    const expression = character?.expressions.find(item => item.id === action.expressionId || item.name === action.expressionId);
    parts.push('表情：' + (expression?.name ?? (character ? '已失效' : '待确定角色')));
  }
  if (action.presetId || action.framingId) {
    if (action.presetId && action.presetId !== 'default') parts.push('站位：' + (character ? characterDisplayPreset(project, character.id, action.presetId)?.name ?? '已失效' : '待确定角色'));
    if (action.framingId && action.framingId !== 'default') parts.push('构图：' + (character ? characterFramingPreset(project, character.id, action.framingId)?.name ?? '已失效' : '待确定角色'));
  } else parts.push(`位置 ${+(action.x * 100).toFixed(2)}%、${+(action.y * 100).toFixed(2)}% · 缩放 ${+(action.scale * 100).toFixed(2)}%`);
  return parts.join(' · ');
}
