import { actorInstanceLabel, actorKey, nextActorInstanceId } from './actor-instance';
import { assetCategories } from './asset-library';
import { defaultShowCharacter, resolveShowTarget } from './character-presets';
import { commandSignature } from './command-parameters';
import { linePreviewSnapshot, type PreviewSelection } from './line-preview';
import { createMediaVisual } from './media-command';
import { effectiveCharacter, makeId, type Project, type StageAction } from './model';
import { firstMusicTrack, validMusicTrack } from './music-tracks';
import { sameProjectValue } from './project-history';
import { argumentText, bindArguments } from './text-arguments';
import { actionText, applyTextScript, textCommandAction, textReference, type TextParseResult, type TextSourceLocation } from './text-script';
import { visibleTextLine, type TextDocument } from './text-document';
import { dialogueMarkupDeclarationRows } from './text-spans';

export type StoryAssetUse =
  | { kind: 'background' | 'overlay' | 'voice' | 'sound' }
  | { kind: 'music'; track?: number }
  | { kind: 'portrait'; characterId: string; expressionId: string; actorId?: string };

export type StoryAssetOption = { label: string; use: StoryAssetUse };
export function storyAssetLine(project: Project, { nodeId, lineId }: PreviewSelection) {
  const node = project.nodes.find(node => node.id === nodeId);
  const line = node?.kind === 'passage' ? node.lines.find(line => line.id === lineId) : undefined;
  return line && !line.silent ? line : undefined;
}

export function storyAssetTextRows(parsed: TextParseResult, document: TextDocument) {
  const rows = new Map<number, TextSourceLocation>();
  for (const location of parsed.sourceMap) {
    if (location.reference || location.actionCount !== undefined || document.projection[location.sourceLine - 1]?.hidden !== false) continue;
    rows.set(visibleTextLine(document, location.sourceLine), location);
  }
  return rows;
}

export function storyAssetOptions(project: Project, selection: PreviewSelection, assetId: string): StoryAssetOption[] {
  const line = storyAssetLine(project, selection);
  const asset = project.assets.find(item => item.id === assetId);
  if (!line || !asset) return [];
  const category = assetCategories(project).get(assetId);
  if (asset.kind === 'audio') {
    const options: StoryAssetOption[] = [
      { label: line.voiceId && line.voiceId !== assetId ? '替换本句配音' : '设为本句配音', use: { kind: 'voice' } },
      { label: '添加音效', use: { kind: 'sound' } },
      { label: '播放背景音乐', use: { kind: 'music' } },
    ];
    const preferred = category === 'voice' ? 'voice' : category === 'bgm' ? 'music' : 'sound';
    return options.sort((left, right) => Number(right.use.kind === preferred) - Number(left.use.kind === preferred));
  }
  if (asset.kind !== 'image') return [];
  const portraits = project.characters.flatMap(({ id: characterId, name }) =>
    (effectiveCharacter(project, characterId)?.expressions ?? []).filter(expression => expression.assetId === assetId)
      .map(expression => ({ characterId, name, expression })));
  const actors = portraits.length ? linePreviewSnapshot(project, selection).after.actors : undefined;
  const replacements: StoryAssetOption[] = [], shows: StoryAssetOption[] = [];
  const characters = [...portraits].sort((left, right) => Number(right.characterId === line.speakerId) - Number(left.characterId === line.speakerId));
  for (const { characterId, name, expression } of characters) {
    for (const [actorId, actor] of actors ?? []) {
      if (actor.characterId !== characterId) continue;
      replacements.push({ label: `替换在场立绘 · ${name} · ${actorInstanceLabel(actor.instanceId)} → ${expression.name}`, use: { kind: 'portrait', characterId, expressionId: expression.id, actorId } });
    }
    shows.push({ label: `显示立绘 · ${name} · ${expression.name}`, use: { kind: 'portrait', characterId, expressionId: expression.id } });
  }
  const background: StoryAssetOption = { label: line.actions.some(isSharedPerformance) ? '设为本句背景（可覆盖共享演出的背景）' : line.actions.some(action => action.kind === 'background') ? '替换本句背景' : '设为背景', use: { kind: 'background' } };
  const overlay: StoryAssetOption = { label: '添加覆盖图片（仅本句）', use: { kind: 'overlay' } };
  if (category === 'scene') return [background, ...replacements, ...shows, overlay];
  if (portraits.length) return [...replacements, ...shows, overlay, background];
  return [overlay, background];
}

const musicTrack = (action: Extract<StageAction, { kind: 'music' | 'stopMusic' }>) => action.track ?? firstMusicTrack;
const lastActionIndex = (actions: StageAction[], match: (action: StageAction) => boolean) => actions.reduce((last, action, index) => match(action) ? index : last, -1);
function isSharedPerformance(action: StageAction) {
  return action.kind === 'blueprint' || action.kind === 'effect' || action.kind === 'characterFeature';
}
type AssetEdit = { voiceId: string } | { index: number; replace: boolean; action: StageAction };

function storyAssetEdit(project: Project, selection: PreviewSelection, assetId: string, use: StoryAssetUse, canReplace: (index: number) => boolean): AssetEdit | undefined {
  const line = storyAssetLine(project, selection);
  const asset = project.assets.find(item => item.id === assetId);
  if (!line) throw new Error('目标台词已改变，请重新拖入。');
  if (!asset || asset.kind !== (use.kind === 'voice' || use.kind === 'sound' || use.kind === 'music' ? 'audio' : 'image')) {
    throw new Error('本作品中找不到适用素材，请重新拖入。');
  }
  const { actions } = line;
  const insert = (action: StageAction, index = actions.length): AssetEdit => ({ index, replace: false, action });
  const replace = (index: number, action: StageAction): AssetEdit => ({ index, replace: true, action });
  switch (use.kind) {
    case 'voice':
      return line.voiceId === assetId ? undefined : { voiceId: assetId };
    case 'sound':
      return insert({ kind: 'sound', assetId });
    case 'music': {
      const track = use.track ?? firstMusicTrack;
      if (!validMusicTrack(track)) throw new Error('背景音乐轨道需要填写从 1 开始的整数。');
      const index = lastActionIndex(actions, action => (action.kind === 'music' || action.kind === 'stopMusic') && musicTrack(action) === track
        || isSharedPerformance(action));
      const previous = actions[index];
      if (previous?.kind === 'music') {
        if (previous.assetId === assetId) return;
        if (canReplace(index)) return replace(index, { ...previous, assetId });
        return insert({ ...previous, assetId });
      }
      return insert({ kind: 'music', assetId, loop: true, fade: 0, ...(track === firstMusicTrack ? {} : { track }) });
    }
    case 'background': {
      const index = lastActionIndex(actions, action => action.kind === 'background' || isSharedPerformance(action));
      const previous = actions[index];
      if (previous?.kind === 'background') {
        if (previous.assetId === assetId) return;
        if (canReplace(index)) return replace(index, { ...previous, assetId });
        return insert({ ...previous, assetId }, index + 1);
      }
      return insert({ kind: 'background', assetId, transition: 'dissolve' }, index + 1);
    }
    case 'overlay':
      return insert(createMediaVisual('image', assetId, { instanceId: makeId('image'), lifetime: 'line' }));
    case 'portrait': {
      const { characterId, expressionId, actorId } = use;
      if (!effectiveCharacter(project, characterId)?.expressions.some(expression => expression.id === expressionId && expression.assetId === assetId)) {
        throw new Error('素材不再是所选角色的表情，请重新拖入。');
      }
      const snapshot = linePreviewSnapshot(project, selection);
      if (!actorId) {
        return insert(defaultShowCharacter({ characterId, expressionId, instanceId: nextActorInstanceId(project, characterId, snapshot.after.actors.values()) }));
      }
      const actor = snapshot.after.actors.get(actorId);
      if (!actor || actor.characterId !== characterId) throw new Error('要替换的角色已不在场，请重新拖入。');
      if (actor.expressionId === expressionId) return;
      const source = snapshot.actions[lastActionIndex(snapshot.actions, action => action.kind === 'show' && actorKey(action) === actorId)];
      const origin = source && snapshot.context.actionOrigins?.get(source);
      const authored = origin?.direct && !origin.sceneId && origin.nodeId === selection.nodeId && origin.lineId === selection.lineId ? actions[origin.actionIndex] : undefined;
      const resolved = authored?.kind === 'show' && resolveShowTarget(project, authored, line.speakerId);
      if (authored?.kind === 'show' && resolved && actorKey(resolved) === actorId && canReplace(origin!.actionIndex)) return replace(origin!.actionIndex, { ...authored, expressionId });
      return insert(defaultShowCharacter({ characterId, expressionId, instanceId: actor.instanceId, lifetime: actor.lifetime, presetId: actor.presetId, framingId: actor.framingId,
        ...(actor.presetId ? {} : { x: actor.x, y: actor.y, scale: actor.scale }), ...(actor.rotation ? { rotation: actor.rotation } : {}), layer: actor.layer }));
    }
  }
}

export function applyStoryAssetDrop(project: Project, selection: PreviewSelection, assetId: string, use: StoryAssetUse) {
  const edit = storyAssetEdit(project, selection, assetId, use, () => true);
  if (!edit) return;
  const line = storyAssetLine(project, selection)!;
  if ('voiceId' in edit) line.voiceId = edit.voiceId;
  else line.actions.splice(edit.index, edit.replace ? 1 : 0, edit.action);
}

function argumentEdit(row: string, names: readonly string[], index: number, value: (previous: string) => string) {
  const parts = row.match(/^\s*[@／/]\s*([^:：]+?)\s*[:：][ \t]*/) ?? row.match(/^\s*[@／/]\s*([^\s:：]+)[ \t]+(?=\S)/) ?? row.match(/^\s*[@／/]\s*([^\s:：]+)(?=\s*$)/);
  if (!parts) return;
  const signature = commandSignature(parts[1].trim());
  if (!signature || !names.includes(signature.name)) return;
  const argumentStart = parts[0].length;
  const { bindings } = bindArguments(row.slice(argumentStart), signature.parameters, true);
  const token = bindings.find(binding => binding.index === index)?.token;
  if (token && (token.raw || row.slice(argumentStart).trim())) {
    return { start: argumentStart + token.valueStart, end: argumentStart + token.valueStart + token.raw.length, text: value(argumentText(token.raw)) };
  }
  const end = Math.max(argumentStart, row.trimEnd().length);
  return { start: end, end, text: (end > argumentStart ? '，' : /[:：]/.test(parts[0]) ? '' : '：') + signature.parameters[index].name + '=' + value('') };
}

function sourceReference(name: string, id: string, suffix = '') {
  const value = textReference(name.replace(/[\r\n]/g, ' '), id) + suffix;
  return /["'\\，,;；=＝:：\[\]{}]/.test(value) ? JSON.stringify(value) : value;
}

export function writeStoryAssetDrop(parsed: TextParseResult, source: string, selection: PreviewSelection, assetId: string, use: StoryAssetUse) {
  if (parsed.issues.some(issue => issue.severity === 'error')) throw new Error('文本有未完成或无效的指令，请先修正；现有草稿没有改动。');
  const line = storyAssetLine(parsed.project, selection);
  if (!line) throw new Error('目标台词已改变，请重新拖入。');
  const locations = parsed.sourceMap.filter(location => !location.reference && location.nodeId === selection.nodeId && location.lineId === selection.lineId);
  const dialogueRow = locations.find(location => location.actionCount === undefined)?.sourceLine;
  if (dialogueRow === undefined) throw new Error('在文本中找不到目标台词，请重新拖入。');
  const rows = source.split(/\r\n|\r|\n/), separators = Array.from(source.matchAll(/\r\n|\r|\n/g));
  const starts = [0, ...separators.map(separator => separator.index! + separator[0].length)];
  const rowAt = dialogueRow - 1;
  const insertBefore = dialogueMarkupDeclarationRows(rows, rowAt).at(-1) ?? rowAt;
  const mappedActions: number[] = [];
  for (const location of locations) {
    if (location.actionCount === undefined || location.playback || location.sourceLine >= dialogueRow) continue;
    while (mappedActions.length < location.actionCount) mappedActions.push(location.sourceLine - 1);
  }
  const name = parsed.project.assets.find(asset => asset.id === assetId)?.name ?? '';
  const reference = sourceReference(name, assetId);
  const usesDirectRow = (index: number) => {
    const row = mappedActions[index];
    return row !== undefined && mappedActions[index - 1] !== row && mappedActions[index + 1] !== row
      && textCommandAction(parsed.project, rows[row])?.kind === line.actions[index]?.kind;
  };
  const planned = storyAssetEdit(parsed.project, selection, assetId, use, usesDirectRow);
  if (!planned) return;
  const insert = (row: number, command: string) => {
    const indent = rows[row].match(/^[\t ]*/)?.[0] ?? '';
    const newline = separators[row - 1]?.[0] ?? separators[row]?.[0] ?? '\n';
    const at = starts[row] + (row === 0 && source.startsWith('\uFEFF') ? 1 : 0);
    return { start: at, end: at, text: indent + command + newline };
  };
  const editRow = (row: number, edit: { start: number; end: number; text: string } | undefined) => {
    if (!edit) throw new Error('无法安全修改原有指令，请直接编辑该行。原稿未改动。');
    return { ...edit, start: starts[row] + edit.start, end: starts[row] + edit.end };
  };
  let edit: ReturnType<typeof insert>;
  const expected = line.actions.slice();
  if ('voiceId' in planned) {
    const ownActions = new Set(mappedActions);
    let voiceRow = -1;
    for (let row = insertBefore - 1; row >= 0; row--) {
      const text = rows[row].trim();
      if (/^[@／/]\s*配音(?:\s*[:：]|\s+)/.test(text)) { voiceRow = row; break; }
      if (!text || text.startsWith('//') || /^[@／/]\s*对白标记\s*[:：]/.test(text)) continue;
      if (!ownActions.has(row) || /^[@／/]\s*演出实例(?:\s*[:：]|\s+)/.test(text)) break;
    }
    edit = voiceRow < 0 ? insert(insertBefore, `@配音：${reference}`) : editRow(voiceRow, argumentEdit(rows[voiceRow], ['配音'], 0, () => reference));
  } else {
    const { index, action, replace } = planned;
    let command: string, appliedIndex = index;
    if (replace) {
      const row = mappedActions[index];
      const change = action.kind === 'background' ? argumentEdit(rows[row], ['背景'], 0, () => reference)
        : action.kind === 'music' ? argumentEdit(rows[row], ['背景音乐'], 0, prior => sourceReference(name, assetId, prior.match(/\s+(?:循环|不循环)$/)?.[0] ?? ''))
          : action.kind === 'show' ? argumentEdit(rows[row], ['显示角色'], 1, () => {
            const expression = effectiveCharacter(parsed.project, use.kind === 'portrait' ? use.characterId : '')?.expressions.find(item => item.id === action.expressionId);
            return sourceReference(expression?.name ?? '', action.expressionId);
          }) : undefined;
      edit = editRow(row, change);
      command = rows[row].slice(0, change!.start) + change!.text + rows[row].slice(change!.end);
    } else {
      while (appliedIndex > 0 && mappedActions[appliedIndex] !== undefined && mappedActions[appliedIndex] === mappedActions[appliedIndex - 1]) appliedIndex++;
      const row = mappedActions[appliedIndex] ?? insertBefore;
      command = actionText(parsed.project, action);
      edit = insert(row, command);
    }
    const roundTrip = textCommandAction(parsed.project, command);
    const matchesAsset = roundTrip?.kind === action.kind && ('assetId' in action ? 'assetId' in roundTrip && roundTrip.assetId === action.assetId : action.kind === 'show' && roundTrip.kind === 'show' && roundTrip.expressionId === action.expressionId);
    if (!matchesAsset || replace && !sameProjectValue(roundTrip, action)) throw new Error('无法将素材安全写成文本指令；原稿未改动。');
    expected.splice(appliedIndex, replace ? 1 : 0, roundTrip!);
  }
  const nextSource = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  const next = applyTextScript(parsed.project, nextSource);
  const nextLine = storyAssetLine(next.project, selection);
  const error = next.issues.find(issue => issue.severity === 'error');
  if (error) throw new Error(`第 ${error.sourceLine} 行：${error.message}；原稿未改动。`);
  if (!nextLine || nextLine.text !== line.text || nextLine.speakerId !== line.speakerId || nextLine.voiceId !== ('voiceId' in planned ? planned.voiceId : line.voiceId)
    || !sameProjectValue(nextLine.actions, expected)) throw new Error('无法确认素材仅写入目标台词；原稿未改动。');
  return { ...next, source: nextSource, mapOffset: (offset: number) => offset < edit.start ? offset
    : offset >= edit.end ? offset + edit.text.length - (edit.end - edit.start) : edit.start + Math.min(offset - edit.start, edit.text.length) };
}
