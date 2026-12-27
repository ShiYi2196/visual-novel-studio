import { actorInstanceNumber } from './actor-instance-identity';
import { actorTransitionDefaults } from './actor-transitions';
import { characterDefaultExpression } from './character-legacy';
import { builtinDisplayPresets, characterDisplayPreset, characterFramingPreset, defaultDisplayPreset, defaultShowCharacter, resolveShowTarget } from './character-presets';
import type { PreviewSelection } from './line-preview';
import { effectiveCharacter, makeId, type Project, type StageAction, type StoryLine } from './model';
import { storyAssetLine } from './story-asset-drop';

type Portrait = Extract<StageAction, { kind: 'show' }>;
const complexPortrait = '这句的角色或演出设置较复杂，请在对白上方的演出指令中调整立绘。';
const missingExpression = '这句指定的角色表情已失效，请在「显示角色」中重新选择表情。';
const missingImage = '没有可用的立绘图片，请先导入图片或检查角色的默认表情。';

function selectedLine(project: Project, selection: PreviewSelection) {
  const line = storyAssetLine(project, selection);
  if (!line) throw new Error('找不到这句对白，请重新选择要编辑的台词。');
  return line;
}

function isComposite(action: StageAction) {
  return action.kind === 'blueprint' || action.kind === 'effect' || action.kind === 'characterFeature' || action.kind === 'linePerformance';
}

function affectsPortrait(action: StageAction) {
  return isComposite(action) || action.kind === 'show' || action.kind === 'hide' || action.kind === 'animate' || action.kind === 'playActorMotion';
}

function insertBeforeDialogue(line: StoryLine, action: StageAction) {
  const start = line.actions.findIndex(item => item.kind === 'startDialogue');
  line.actions.splice(start < 0 ? line.actions.length : start, 0, action);
}

function requireSpeaker(project: Project, speakerId: string) {
  const speaker = effectiveCharacter(project, speakerId);
  if (!speaker) throw new Error('找不到这位角色，请重新选择说话人。');
  return speaker;
}

function assignSpeaker(project: Project, line: StoryLine, speakerId?: string) {
  if (speakerId) line.speakerId = speakerId;
  else delete line.speakerId;
  for (const action of line.actions) {
    if (action.kind === 'show' && !action.characterId && action.expressionId && !resolveShowTarget(project, action, speakerId)) {
      action.expressionId = '';
    }
  }
}

export function setCreatorSpeaker(project: Project, selection: PreviewSelection, speakerId?: string): void {
  const line = selectedLine(project, selection);
  if (speakerId) requireSpeaker(project, speakerId);
  assignSpeaker(project, line, speakerId);
}

function portraitSlot(line: StoryLine): { portrait?: Portrait; problem?: string } {
  const blocked = { problem: complexPortrait };
  if (line.silent) return blocked;
  let portrait: Portrait | undefined;
  let started = false;
  for (const action of line.actions) {
    if (action.kind === 'startDialogue') started = true;
    if (action.kind === 'background' && (portrait || started)) return blocked;
    if (!affectsPortrait(action)) continue;
    if (started || portrait || action.kind !== 'show') return blocked;
    if (actorInstanceNumber(action.instanceId) !== 1 || action.moveOffsets || action.afterOffsets || action.actorMotion || action.actorExitMotion) return blocked;
    portrait = action;
  }
  return { portrait };
}

export function creatorPortrait(line: StoryLine): Portrait | undefined {
  const { portrait } = portraitSlot(line);
  if (line.speakerId && (!portrait?.characterId || portrait.characterId === line.speakerId)) return portrait;
}

function existingPortrait(line: StoryLine, speakerId: string) {
  const { portrait, problem } = portraitSlot(line);
  if (problem || (portrait?.characterId && portrait.characterId !== speakerId)) throw new Error(complexPortrait);
  return portrait;
}

function hasImage(project: Project, assetId?: string) {
  return !!assetId && project.assets.some(asset => asset.id === assetId && asset.kind === 'image');
}

function placementProblem(project: Project, characterId: string, portrait: Portrait) {
  if (!portrait.presetId && !portrait.framingId) return;
  const preset = characterDisplayPreset(project, characterId, portrait.presetId);
  if (!preset) return '找不到角色站位预设，请在「显示角色」中检查站位。';
  if ((portrait.framingId || preset.useDefaultFraming) && !characterFramingPreset(project, characterId, portrait.framingId)) {
    return '找不到立绘构图，请在「显示角色」中检查构图。';
  }
}

function firstPortraitSpeaker(project: Project, line: StoryLine, portrait?: Portrait) {
  if (!line.speakerId || portrait?.expressionId || (portrait?.characterId && portrait.characterId !== line.speakerId)) return;
  const speaker = project.characters.find(item => item.id === line.speakerId);
  if (!speaker || speaker.expressions.length || speaker.defaultExpressionId || speaker.baseCharacterId) return;
  if (speaker.blueprintId || speaker.defaultActorMotions?.enter || speaker.defaultActorMotions?.exit || speaker.nonSpeakerAppearance?.mode === 'expression') return;
  if (project.characters.some(item => item.baseCharacterId === speaker.id)) return;
  if (!placementProblem(project, speaker.id, portrait ?? defaultShowCharacter())) return speaker;
}

export function creatorActor(project: Project, line: StoryLine) {
  const { portrait, problem } = portraitSlot(line);
  if (problem) return { kind: 'blocked' as const, problem };
  const speaker = firstPortraitSpeaker(project, line, portrait);
  if (speaker) return { kind: 'first' as const, character: speaker, portrait };
  const characterId = portrait?.characterId || line.speakerId;
  if (!portrait || !characterId) return { kind: 'empty' as const };
  const character = effectiveCharacter(project, characterId);
  const target = resolveShowTarget(project, portrait, line.speakerId);
  const expression = character?.expressions.find(item => item.id === target?.expressionId);
  if (!character || !expression) return { kind: 'blocked' as const, problem: missingExpression };
  if (!hasImage(project, expression.assetId)) return { kind: 'blocked' as const, problem: missingImage };
  const placement = placementProblem(project, characterId, portrait);
  if (placement) return { kind: 'blocked' as const, problem: placement };
  return { kind: 'show' as const, portrait, character, expression };
}

function editableActor(project: Project, selection: PreviewSelection) {
  const line = selectedLine(project, selection);
  const actor = creatorActor(project, line);
  if (actor.kind === 'blocked') throw new Error(actor.problem);
  if (actor.kind !== 'show') throw new Error('请先为这句对白显示角色立绘。');
  return { ...actor, line };
}

export function showCreatorSpeaker(project: Project, selection: PreviewSelection, characterId: string): void {
  const line = selectedLine(project, selection);
  const speaker = requireSpeaker(project, characterId);
  const portrait = existingPortrait(line, characterId);
  const show = portrait ?? defaultShowCharacter();
  const target = resolveShowTarget(project, show, characterId);
  if (show.characterId && !target) throw new Error(missingExpression);
  const expression = target ? speaker.expressions.find(item => item.id === target.expressionId) : characterDefaultExpression(project, characterId).expression;
  if (!hasImage(project, expression?.assetId)) throw new Error(missingImage);
  const problem = placementProblem(project, characterId, show);
  if (problem) throw new Error(problem);
  if (!portrait) insertBeforeDialogue(line, show);
  assignSpeaker(project, line, characterId);
}

function firstExpression(assetId: string) {
  return { id: makeId('expression'), name: '默认', assetId };
}

export function addCreatorFirstExpression(project: Project, selection: PreviewSelection, speakerId: string, assetId: string): void {
  const line = selectedLine(project, selection);
  if (!speakerId || line.speakerId !== speakerId) throw new Error('说话人已改变，请重新选择立绘。');
  const actor = creatorActor(project, line);
  if (actor.kind === 'blocked') throw new Error(actor.problem);
  if (actor.kind !== 'first') throw new Error('只能为没有立绘、未使用继承或组合演出的当前说话人添加首张立绘。');
  if (!hasImage(project, assetId)) throw new Error(missingImage);
  const expression = firstExpression(assetId);
  actor.character.expressions.push(expression);
  actor.character.defaultExpressionId = expression.id;
  if (!actor.portrait) insertBeforeDialogue(line, defaultShowCharacter());
}

export function addCreatorCharacter(project: Project, selection: PreviewSelection, name: string, assetId: string): void {
  const line = selectedLine(project, selection);
  const title = name.trim();
  if (!title) throw new Error('请填写角色名称。');
  if (project.characters.some(character => character.name.trim() === title)) throw new Error(`已有名为“${title}”的角色，请换个名字。`);
  if (!hasImage(project, assetId)) throw new Error(missingImage);
  const characterId = makeId('character');
  const portrait = existingPortrait(line, characterId);
  const problem = portrait && placementProblem(project, characterId, portrait);
  if (problem) throw new Error(problem);
  const expression = firstExpression(assetId);
  project.characters.push({ id: characterId, name: title, color: '#287b6d', defaultExpressionId: expression.id, expressions: [expression] });
  if (!portrait) insertBeforeDialogue(line, defaultShowCharacter());
  assignSpeaker(project, line, characterId);
}

export function setCreatorExpression(project: Project, selection: PreviewSelection, expressionId: string): void {
  const { portrait, character } = editableActor(project, selection);
  const target = resolveShowTarget(project, { ...portrait, expressionId }, character.id);
  if (!target || (expressionId !== '' && target.expressionId !== expressionId)) throw new Error('请选择这位角色已有的表情。');
  const expression = character.expressions.find(item => item.id === target.expressionId);
  if (!hasImage(project, expression?.assetId)) throw new Error(missingImage);
  portrait.expressionId = expressionId;
}

export function setCreatorPosition(project: Project, selection: PreviewSelection, presetId: string): void {
  const { portrait, character } = editableActor(project, selection);
  if (presetId !== defaultDisplayPreset && !builtinDisplayPresets.some(preset => preset.id === presetId)) {
    throw new Error('请选择角色默认站位或左、中、右站位。');
  }
  const problem = placementProblem(project, character.id, { ...portrait, presetId });
  if (problem) throw new Error(problem);
  portrait.presetId = presetId;
}

export function setCreatorLifetime(project: Project, selection: PreviewSelection, lifetime: NonNullable<Portrait['lifetime']>): void {
  const { portrait } = editableActor(project, selection);
  if (lifetime !== 'line' && lifetime !== 'persistent') throw new Error('请选择“仅本句”或“持续显示”。');
  portrait.lifetime = lifetime;
}

export function removeCreatorPortrait(project: Project, selection: PreviewSelection): void {
  const { line, portrait } = editableActor(project, selection);
  const index = line.actions.indexOf(portrait);
  if (index < 0) throw new Error(complexPortrait);
  line.actions.splice(index, 1);
}

export function setCreatorEntrance(project: Project, selection: PreviewSelection, transition: 'none' | 'dissolve' | 'move'): void {
  const { portrait, character } = editableActor(project, selection);
  if (portrait.actorMotion !== false && character.defaultActorMotions?.enter) throw new Error(complexPortrait);
  portrait.actorTransitions = { ...portrait.actorTransitions, enter: actorTransitionDefaults(transition).enter };
}

export function setCreatorCamera(project: Project, selection: PreviewSelection, zoom: number): void {
  const line = selectedLine(project, selection);
  if (![1, 1.15, 1.3].includes(zoom)) throw new Error('请选择 100%、115% 或 130% 的镜头缩放。');
  const cameras = line.actions.filter(action => action.kind === 'camera');
  if (cameras.length > 1 || cameras[0]?.curves || line.actions.some(isComposite)) {
    throw new Error('这句有多个镜头、镜头关键帧或组合演出，请在对白上方的演出指令中调整镜头。');
  }
  if (cameras.length) cameras[0].zoom = zoom;
  else insertBeforeDialogue(line, { kind: 'camera', x: 0, y: 0, zoom, rotation: 0, duration: .5, easing: 'ease', wait: true });
}
