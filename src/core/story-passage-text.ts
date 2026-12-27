import { makeId, type Project, type StoryLine } from './model';
import { textEdit, type TextEdit } from './text-document';
import { setLineText } from './text-spans';

type Speakers = Pick<Project, 'characters'>;

export interface PassageTextRow { raw: string; start: number; end: number; lineId?: string }
export interface PassageTextNotice { row: number; speaker: string; reason: 'unknown' | 'ambiguous' }
type PassageTextCut = { token: string; text: string; rows: { offset: number; raw: string; line: StoryLine }[] };
export interface PassageTextDraft { text: string; rows: PassageTextRow[]; notices: PassageTextNotice[]; cut?: PassageTextCut }
export interface PassageTextSelection { start: number; end: number; inputType?: string; moveToken?: string }

type SpeakerField = { label: string; id?: string; bodyStart: number; quoted?: boolean };
type ParsedRow = { text: string; speakerId?: string; notice?: Omit<PassageTextNotice, 'row'> };

const narration = /^(?:旁白|叙述|narrator)$/i;
const stableReference = /^(.*?)【([a-z][a-z0-9_]{0,63})】$/u;
const escapeWords = (text: string) => text.replace(/[\\\r\n]/g, character => character === '\n' ? '\\n' : character === '\r' ? '\\r' : '\\\\');
const unescapeWords = (text: string) => text.replace(/\\([\\rn])/g, (_match, character: string) => character === 'n' ? '\n' : character === 'r' ? '\r' : '\\');

function speakerField(raw: string): SpeakerField | undefined {
  const quoted = raw.match(/^\s*("(?:[^"\\]|\\.)*")\s*(?:【([a-z][a-z0-9_]{0,63})】)?\s*[:：]/u);
  if (quoted) {
    try { return { label: JSON.parse(quoted[1]), id: quoted[2], bodyStart: quoted[0].length, quoted: true }; }
    catch { return; }
  }
  const separator = raw.search(/[:：]/u);
  if (separator < 0) return;
  const label = raw.slice(0, separator).trim();
  const reference = label.match(stableReference);
  return { label: reference?.[1] ?? label, id: reference?.[2], bodyStart: separator + 1 };
}

export const passageTextBodyStart = (raw: string) => speakerField(raw)?.bodyStart ?? 0;

export function passageSpeakerPrefix(raw: string) {
  const field = speakerField(raw);
  if (field) return { ...field, narration: !field.id && !field.quoted && (!field.label || narration.test(field.label)) };
}

export function passageSpeakerName(project: Speakers, speakerId?: string) {
  return project.characters.find(character => character.id === speakerId)?.name ?? (speakerId ? '未找到角色' : '旁白');
}

function speakerPrefix(project: Speakers, speakerId?: string) {
  const name = passageSpeakerName(project, speakerId);
  if (!speakerId) return name;
  const label = !name || name !== name.trim() || /[:："\\\r\n]/u.test(name) || stableReference.test(name) || narration.test(name) ? JSON.stringify(name) : name;
  const disambiguate = !project.characters.some(character => character.id === speakerId) || project.characters.filter(character => character.name === name).length !== 1;
  return disambiguate ? `${label}【${speakerId}】` : label;
}

function readRow(project: Speakers, raw: string, previous?: StoryLine): ParsedRow {
  const field = passageSpeakerPrefix(raw);
  if (!field) return { text: unescapeWords(raw) };
  const { label, id, bodyStart } = field;
  const words = unescapeWords(raw.slice(bodyStart));
  if (field.narration) return { text: words };
  if (id) {
    if (project.characters.some(character => character.id === id) || previous?.speakerId === id) return { speakerId: id, text: words };
  } else {
    const matches = project.characters.filter(character => character.name === label);
    if (matches.length === 1) return { speakerId: matches[0].id, text: words };
    if (matches.length > 1) {
      if (matches.some(character => character.id === previous?.speakerId)) return { speakerId: previous?.speakerId, text: words };
      return { text: unescapeWords(raw), notice: { speaker: label, reason: 'ambiguous' } };
    }
  }
  return { text: unescapeWords(raw), notice: { speaker: label, reason: 'unknown' } };
}

function toRows(text: string): PassageTextRow[] {
  let offset = 0;
  return text.split('\n').map(raw => {
    const row = { raw, start: offset, end: offset + raw.length };
    offset = row.end + 1;
    return row;
  });
}

export function createPassageTextDraft(project: Speakers, lines: readonly StoryLine[]): PassageTextDraft {
  const visible = lines.filter(line => !line.silent);
  const text = visible.map(line => `${speakerPrefix(project, line.speakerId)}：${escapeWords(line.text)}`).join('\n');
  return { text, rows: toRows(text).map((row, index) => ({ ...row, lineId: visible[index]?.id })), notices: [] };
}

export function passageTextRowAt(rows: readonly PassageTextRow[], offset: number): number {
  let low = 0, high = rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rows[middle].start <= offset) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

export function passageTextWithSpeaker(project: Speakers, draft: PassageTextDraft, index: number, speakerId?: string) {
  const row = draft.rows[index];
  if (!row) return draft.text;
  const field = speakerField(row.raw);
  const replacement = `${speakerPrefix(project, speakerId)}：${row.raw.slice(field?.bodyStart ?? 0)}`;
  return draft.text.slice(0, row.start) + replacement + draft.text.slice(row.end);
}

function passageInputEdit(before: string, after: string, selection?: PassageTextSelection): TextEdit {
  if (!selection) return textEdit(before, after);
  let { start, end } = selection;
  const removed = before.length - after.length;
  if (start === end && removed > 0) {
    if (selection.inputType?.endsWith('Backward')) start = Math.max(0, start - removed);
    if (selection.inputType?.endsWith('Forward')) end = Math.min(before.length, end + removed);
  }
  const insertedEnd = end + after.length - before.length;
  if (insertedEnd >= start && before.slice(0, start) === after.slice(0, start) && before.slice(end) === after.slice(insertedEnd)) {
    return { start, end, text: after.slice(start, insertedEnd) };
  }
  return textEdit(before, after, selection);
}

function anchoredRows(before: PassageTextDraft, rows: PassageTextRow[], edit: TextEdit) {
  const original = before.rows;
  const matched = new Set<string>();
  const delta = edit.text.length - (edit.end - edit.start);
  const targetByStart = new Map(rows.map(row => [row.start, row]));
  const bind = (source?: PassageTextRow, target?: PassageTextRow) => {
    if (!source?.lineId || matched.has(source.lineId) || !target || target.lineId || !target.raw.trim()) return;
    target.lineId = source.lineId;
    matched.add(source.lineId);
  };

  for (const row of original) {
    const prefix = row.end <= edit.start ? targetByStart.get(row.start) : undefined;
    const suffix = row.start >= edit.end ? targetByStart.get(row.start + delta) : undefined;
    if (prefix?.raw === row.raw) bind(row, prefix);
    if (suffix?.raw === row.raw) bind(row, suffix);
  }

  const left = original[passageTextRowAt(original, edit.start)];
  const right = original[passageTextRowAt(original, edit.end)];
  const leftTarget = rows[passageTextRowAt(rows, edit.start)];
  const rightTarget = rows[passageTextRowAt(rows, edit.start + edit.text.length)];
  if (left === right && leftTarget === rightTarget) bind(left, leftTarget);

  const remaining = new Map<string, { rows: PassageTextRow[]; offset: number }>();
  for (const row of original) if (row.lineId && !matched.has(row.lineId)) {
    const block = remaining.get(row.raw);
    if (block) block.rows.push(row);
    else remaining.set(row.raw, { rows: [row], offset: 0 });
  }
  for (const row of rows) if (!row.lineId) {
    const block = remaining.get(row.raw);
    if (block && block.offset < block.rows.length) bind(block.rows[block.offset++], row);
  }

  if (left === right && leftTarget !== rightTarget) {
    const fieldEnd = speakerField(left.raw)?.bodyStart ?? 0;
    const retainsWords = edit.start > left.start + fieldEnd;
    if (retainsWords || edit.end >= left.end) bind(left, leftTarget);
    bind(left, rightTarget);
    bind(left, leftTarget);
  } else {
    if (edit.start > left.start) bind(left, leftTarget);
    if (edit.end < right.end) bind(right, rightTarget);
  }
}

function keepPerformances(original: readonly StoryLine[], visible: StoryLine[]): StoryLine[] {
  if (!original.some(line => line.silent)) return visible;
  const positions = new Map(visible.map((line, index) => [line.id, index]));
  const nextVisible: (number | undefined)[] = [];
  let next: number | undefined;
  let lastDialogue = -1;
  for (let index = original.length - 1; index >= 0; index--) {
    const line = original[index];
    nextVisible[index] = next;
    if (!line.silent) {
      next = positions.get(line.id) ?? next;
      if (lastDialogue < 0) lastDialogue = index;
    }
  }
  const slots: StoryLine[][] = [];
  let previous: number | undefined, slot = 0, hadDialogue = false;
  original.forEach((line, index) => {
    if (line.silent) {
      const target = !hadDialogue ? 0 : index > lastDialogue ? visible.length : nextVisible[index] ?? (previous === undefined ? 0 : previous + 1);
      slot = Math.max(slot, target);
      (slots[slot] ??= []).push(line);
    } else {
      hadDialogue = true;
      previous = positions.get(line.id) ?? previous;
    }
  });
  return [...visible.flatMap((line, index) => [...(slots[index] ?? []), line]), ...(slots[visible.length] ?? [])];
}

export function editPassageText(project: Speakers, lines: readonly StoryLine[], draft: PassageTextDraft, source: string, selection?: PassageTextSelection): { draft: PassageTextDraft; lines: readonly StoryLine[]; structural: boolean } {
  const text = source.replace(/\r\n?/g, '\n');
  if (text === draft.text) return { draft, lines, structural: false };
  const rows = toRows(text);
  const edit = passageInputEdit(draft.text, text, selection);
  anchoredRows(draft, rows, edit);
  const oldLines = new Map(lines.map(line => [line.id, line]));
  const oldRows = new Map(draft.rows.flatMap((row, index) => row.lineId ? [[row.lineId, { row, index }] as const] : []));
  const oldNotices = new Map(draft.notices.map(notice => [notice.row, notice]));
  let cut = draft.cut;
  if (selection?.inputType === 'insertFromPaste' && cut && cut.token === selection.moveToken && cut.text === edit.text) {
    const newRows = new Map(rows.map(row => [row.start, row]));
    for (const { offset, raw, line } of cut.rows) {
      const row = newRows.get(edit.start + offset);
      if (row?.raw === raw && !row.lineId && !oldLines.has(line.id)) { row.lineId = line.id; oldLines.set(line.id, line); }
    }
    cut = undefined;
  }
  const notices: PassageTextNotice[] = [];
  const visible: StoryLine[] = [];
  rows.forEach((row, index) => {
    if (!row.raw.trim()) return;
    const previous = row.lineId ? oldLines.get(row.lineId) : undefined;
    const old = row.lineId ? oldRows.get(row.lineId) : undefined;
    if (previous && old?.row.raw === row.raw) {
      const notice = oldNotices.get(old.index);
      if (notice) notices.push({ ...notice, row: index });
      visible.push(previous);
      return;
    }
    const { text: words, speakerId, notice } = readRow(project, row.raw, previous);
    if (notice) notices.push({ ...notice, row: index });
    if (previous) {
      if (previous.text === words && previous.speakerId === speakerId) visible.push(previous);
      else {
        const updated = { ...previous };
        if (speakerId) updated.speakerId = speakerId;
        else delete updated.speakerId;
        if (updated.text !== words) setLineText(updated, words);
        visible.push(updated);
      }
    } else {
      row.lineId = makeId('line');
      visible.push({ id: row.lineId, ...(speakerId ? { speakerId } : {}), text: words, actions: [] });
    }
  });
  if (selection?.inputType === 'deleteByCut' && selection.moveToken && !edit.text) {
    const kept = new Set(visible.map(line => line.id));
    cut = { token: selection.moveToken, text: draft.text.slice(edit.start, edit.end), rows: draft.rows.flatMap(row => {
      const line = row.lineId ? oldLines.get(row.lineId) : undefined;
      return line && !kept.has(line.id) && row.start >= edit.start && row.end <= edit.end ? [{ raw: row.raw, offset: row.start - edit.start, line }] : [];
    }) };
  }
  const result = keepPerformances(lines, visible);
  const structural = result.length !== lines.length || result.some((line, index) => line.id !== lines[index]?.id);
  return { draft: { text, rows, notices, cut }, lines: !structural && result.every((line, index) => line === lines[index]) ? lines : result, structural };
}
