import { characterDefaultExpression } from './character-legacy';
import { defaultShowCharacter } from './character-presets';
import { makeId, type Character, type PassageNode, type Project, type StoryLine } from './model';
import { isStandaloneNode } from './standalone-performance';
import { passageSpeakerPrefix } from './story-passage-text';

export const dialogueBatchLimit = 200;
export const dialogueBatchSize = 60000;
export type SpeakerAssignment = 'keep' | 'narration' | 'create' | `character:${string}`;
export interface DialogueBatchOptions {
  source: string;
  assignments: ReadonlyMap<string, SpeakerAssignment>;
  showPortraits: boolean;
}
interface SpeakerGroup {
  key: string;
  name: string;
  count: number;
  assignment: SpeakerAssignment;
  canCreate: boolean;
  reason?: string;
}
interface DialogueRow {
  text: string;
  speakerId?: string;
  newSpeaker?: string;
  showPortrait: boolean;
}

function prefix(raw: string) {
  const bracket = raw.match(/^【([^【】]{1,60})】\s*[:：]?\s*/u);
  if (bracket) {
    const name = bracket[1].trim();
    if (!name || /[:：]/u.test(name)) return;
    return { ...passageSpeakerPrefix(`${name}：`)!, bodyStart: bracket[0].length };
  }
  const field = passageSpeakerPrefix(raw);
  if (!field || !field.quoted && !field.id && (/^[@／/#;]|^\d+$|[。！？；，、]|[\/\\]/u.test(field.label) || raw.slice(field.bodyStart).startsWith('//'))) return;
  return field;
}

export function planDialogueBatch(project: Project, options: DialogueBatchOptions) {
  const rows: DialogueRow[] = [];
  const groups = new Map<string, SpeakerGroup>();
  const fail = (problem: string) => ({ problem, rows: [] as DialogueRow[], groups: [] as SpeakerGroup[] });
  if (options.source.length > dialogueBatchSize) return fail(`一次最多粘贴 ${dialogueBatchSize} 个字符，请分批添加。`);
  if (options.source.includes('\0')) return fail('文本里有空字符，请删除后再添加。');
  const lines = options.source.split(/\r\n?|\n/u).filter(line => line.trim());
  if (lines.length > dialogueBatchLimit) return fail(`一次最多添加 ${dialogueBatchLimit} 句，请分批添加。`);
  const characters = new Map(project.characters.map(character => [character.id, character]));
  const byName = new Map<string, string[]>();
  for (const character of project.characters) {
    const ids = byName.get(character.name) ?? [];
    ids.push(character.id);
    byName.set(character.name, ids);
  }
  const portraits = new Map<string, boolean>();
  const hasPortrait = (id: string) => {
    if (!portraits.has(id)) {
      const { expression, missing } = characterDefaultExpression(project, id);
      portraits.set(id, !missing && !!expression && project.assets.some(asset => asset.id === expression.assetId && asset.kind === 'image'));
    }
    return portraits.get(id)!;
  };
  for (const source of lines) {
    const raw = source.trim();
    const field = prefix(raw);
    const body = field && raw.slice(field.bodyStart).trim();
    if (!field || !body || !field.label || field.narration || field.label.length > 60 || /[\r\n\0]/u.test(field.label)) {
      rows.push({ text: field?.narration && field.label && body ? body : source, showPortrait: false });
      continue;
    }
    const key = JSON.stringify([field.label, field.id]);
    let group = groups.get(key);
    if (!group) {
      const matches = byName.get(field.label) ?? [];
      const match = field.id ? characters.get(field.id)?.id : matches.length === 1 ? matches[0] : undefined;
      const canCreate = !field.id && !matches.length && field.label.trim() === field.label && !project.characters.some(character => character.name.trim() === field.label);
      const assignment = options.assignments.get(key) ?? (match ? `character:${match}` : 'keep');
      if (assignment === 'create' && !canCreate || assignment.startsWith('character:') && !characters.has(assignment.slice(10))) return fail('可用角色已变化，请重新打开批量添加。');
      group = { key, name: field.label, count: 0, assignment, canCreate,
        reason: match ? undefined : field.id ? '原角色不存在' : matches.length > 1 ? '有同名角色' : '未匹配' };
      groups.set(key, group);
    }
    group.count++;
    const speakerId = group.assignment.startsWith('character:') ? group.assignment.slice(10) : undefined;
    rows.push({ text: group.assignment === 'keep' ? source : body, speakerId,
      newSpeaker: group.assignment === 'create' ? group.name : undefined,
      showPortrait: options.showPortraits && !!speakerId && hasPortrait(speakerId) });
  }
  return { problem: undefined, rows, groups: Array.from(groups.values()) };
}

export function dialogueInsertionPoint(passage: PassageNode, afterId?: string) {
  const index = afterId === undefined ? passage.lines.length - 1 : passage.lines.findIndex(line => line.id === afterId);
  if (index < 0 && afterId !== undefined) throw new Error('原来的台词已不在这段里，请重新选择插入位置。');
  const line = passage.lines[index];
  const empty = line && !line.text && !line.actions.length && Object.keys(line).every(key => ['id', 'text', 'actions'].includes(key));
  return { index: empty ? index : index + 1, emptyId: empty ? line.id : undefined };
}

export function insertDialogueBatch(project: Project, nodeId: string, afterId: string | undefined, options: DialogueBatchOptions) {
  const passage = project.nodes.find(node => node.id === nodeId);
  if (passage?.kind !== 'passage' || isStandaloneNode(passage)) throw new Error('请在普通剧情段落中添加对白。');
  const { index, emptyId } = dialogueInsertionPoint(passage, afterId);
  const { rows, problem } = planDialogueBatch(project, options);
  if (problem || !rows.length) throw new Error(problem ?? '请先输入至少一句对白。');
  const created = new Map<string, Character>();
  const lines = rows.map((row, position): StoryLine => {
    let speakerId = row.speakerId;
    if (row.newSpeaker) {
      let speaker = created.get(row.newSpeaker);
      if (!speaker) {
        speaker = { id: makeId('character'), name: row.newSpeaker, color: '#287b6d', expressions: [] };
        created.set(row.newSpeaker, speaker);
      }
      speakerId = speaker.id;
    }
    return { id: !position && emptyId ? emptyId : makeId('line'), ...(speakerId ? { speakerId } : {}),
      text: row.text, actions: row.showPortrait ? [defaultShowCharacter()] : [] };
  });
  if (created.size) project.characters.push(...created.values());
  passage.lines.splice(index, emptyId ? 1 : 0, ...lines);
  return lines[0].id;
}
