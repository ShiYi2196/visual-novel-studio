import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type StoryLine } from '../src/core/model';
import { createPassageTextDraft, editPassageText, passageTextRowAt, passageTextWithSpeaker, type PassageTextDraft } from '../src/core/story-passage-text';

const project = createProject('段落卡');
project.characters.push(
  { id: 'river', name: '阿河', color: '#abcdef', expressions: [] },
  { id: 'same_first', name: '小林', color: '#abcdef', expressions: [] },
  { id: 'same_second', name: '小林', color: '#fedcba', expressions: [] },
  { id: 'colon', name: '代号：零', color: '#ffffff', expressions: [] },
  { id: 'bracket', name: '名字【literal】', color: '#ffffff', expressions: [] },
  { id: 'narration', name: '旁白', color: '#ffffff', expressions: [] },
);
const dialogue = (id: string, text: string, extra: Partial<StoryLine> = {}): StoryLine => ({ id, text, actions: [], ...extra });
const performance = (id: string): StoryLine => dialogue(id, '', { silent: true, playback: { clickSkip: false }, actions: [{ kind: 'shake', direction: 'vertical' }] });
const arrange = (lines: readonly StoryLine[]) => lines.map(line => line.id);

function replace(lines: readonly StoryLine[], draft: PassageTextDraft, start: number, end: number, text: string, inputType?: string, moveToken?: string) {
  const source = draft.text.slice(0, start) + text + draft.text.slice(end);
  return editPassageText(project, lines, draft, source, { start, end, inputType, moveToken });
}

test('inserting an identical line cannot borrow the IDs or voice of either existing duplicate', () => {
  const first = dialogue('line_first', '重复。', { voiceId: 'voice_first' });
  const second = dialogue('line_second', '重复。', { voiceId: 'voice_second' });
  const tail = dialogue('line_tail', '末句。');
  const lines = [first, second, tail];
  const draft = createPassageTextDraft(project, lines);
  const start = draft.rows[1].start;
  const inserted = replace(lines, draft, start, start, `${draft.rows[1].raw}\n`, 'insertFromPaste');
  assert.equal(inserted.structural, true);
  assert.equal(inserted.lines.length, 4);
  assert.strictEqual(inserted.lines[0], first);
  assert.notEqual(inserted.lines[1].id, first.id);
  assert.notEqual(inserted.lines[1].id, second.id);
  assert.equal(inserted.lines[1].voiceId, undefined);
  assert.strictEqual(inserted.lines[2], second);
  assert.strictEqual(inserted.lines[3], tail);

  const deleted = replace(inserted.lines, inserted.draft, inserted.draft.rows[0].start, inserted.draft.rows[1].start, '', 'deleteContentForward');
  assert.deepEqual(arrange(deleted.lines), [inserted.lines[1].id, second.id, tail.id]);
  assert.strictEqual(deleted.lines[1], second);
});

test('correct duplicate is retained on backward and forward deletion at an identical boundary', () => {
  const first = dialogue('line_first', '哈哈', { voiceId: 'voice_first' });
  const second = dialogue('line_second', '哈哈', { voiceId: 'voice_second' });
  const lines = [first, second];
  const draft = createPassageTextDraft(project, lines);
  const end = draft.rows[1].start;
  const backward = editPassageText(project, lines, draft, draft.rows[1].raw, { start: end, end, inputType: 'deleteWordBackward' });
  const forward = editPassageText(project, lines, draft, draft.rows[0].raw, { start: 0, end: 0, inputType: 'deleteWordForward' });
  assert.deepEqual(backward.lines, [second]);
  assert.deepEqual(forward.lines, [second]);
});

test('whole-selection reorder maps original line content and preserves line metadata', () => {
  const first = dialogue('line_first', '去渡口。', { speakerId: 'river', actions: [{ kind: 'shake', direction: 'horizontal' }], voiceId: 'voice_first', textPresentation: { speed: 'instant' } });
  const second = dialogue('line_second', '回旧屋。', { voiceId: 'voice_second' });
  const tail = dialogue('line_tail', '我等你。', { textPauses: [{ at: 1, seconds: 0.5 }] });
  const lines = [first, second, tail];
  const draft = createPassageTextDraft(project, lines);
  const next = replace(lines, draft, 0, draft.text.length, [draft.rows[2].raw, draft.rows[0].raw, draft.rows[1].raw].join('\n'), 'insertFromPaste');
  assert.deepEqual(arrange(next.lines), [tail.id, first.id, second.id]);
  assert.strictEqual(next.lines[0], tail);
  assert.strictEqual(next.lines[1], first);
  assert.strictEqual(next.lines[2], second);
});

test('cut and paste within one edit session moves the original line once', () => {
  const first = dialogue('line_first', '前台。', { voiceId: 'voice_first' });
  const second = dialogue('line_second', '后台。', { actions: [{ kind: 'shake', direction: 'vertical' }] });
  const tail = dialogue('line_tail', '灯灭。');
  const lines = [first, second, tail];
  const draft = createPassageTextDraft(project, lines);
  const clipboard = `${draft.rows[0].raw}\n`;
  const cut = replace(lines, draft, 0, clipboard.length, '', 'deleteByCut', 'move_first');
  assert.deepEqual(cut.lines, [second, tail]);
  const unrelated = replace(cut.lines, cut.draft, 0, 0, clipboard, 'insertFromPaste');
  assert.notEqual(unrelated.lines[0].id, first.id);
  assert.equal(unrelated.lines[0].voiceId, undefined);
  const paste = replace(cut.lines, cut.draft, cut.draft.rows[1].start, cut.draft.rows[1].start, clipboard, 'insertFromPaste', 'move_first');
  assert.deepEqual(paste.lines, [second, first, tail]);
  assert.strictEqual(paste.lines[1], first);
  const duplicate = replace(paste.lines, paste.draft, 0, 0, clipboard, 'insertFromPaste', 'move_first');
  assert.notEqual(duplicate.lines[0].id, first.id);
  assert.equal(duplicate.lines[0].voiceId, undefined);
  assert.strictEqual(duplicate.lines[2], first);
});

test('edit moves Unicode text effects while retaining inline references and untouched stage settings', () => {
  const original = dialogue('line_first', '🙂早好，{{玩家【player_name】}}：〔花〕', {
    speakerId: 'river', actions: [{ kind: 'shake', direction: 'horizontal' }], voiceId: 'voice_first',
    playback: { onComplete: 'next' }, textPresentation: { speed: 'duration', duration: 4 },
    textSpans: [{ start: 1, end: 3, style: { bold: true } }], textPauses: [{ at: 2, seconds: 0.5 }],
  });
  const draft = createPassageTextDraft(project, [original]);
  const start = draft.text.indexOf('早');
  const next = replace([original], draft, start, start, '清晨', 'insertText');
  assert.equal(next.structural, false);
  assert.deepEqual(next.lines[0], { ...original, text: '🙂清晨早好，{{玩家【player_name】}}：〔花〕',
    textSpans: [{ start: 3, end: 5, style: { bold: true } }], textPauses: [{ at: 4, seconds: 0.5 }] });
  assert.equal(original.text, '🙂早好，{{玩家【player_name】}}：〔花〕');
});

test('plain line breaks add a fresh line, retaining the old ID with surviving words', () => {
  const original = dialogue('line_first', '原来的话', { speakerId: 'river', voiceId: 'voice_first' });
  const draft = createPassageTextDraft(project, [original]);
  const start = draft.text.indexOf('原');
  const split = replace([original], draft, start, start, '\n', 'insertLineBreak');
  assert.equal(split.lines.length, 2);
  assert.equal(split.lines[0].text, '');
  assert.notEqual(split.lines[0].id, original.id);
  assert.equal(split.lines[1].id, original.id);
  assert.equal(split.lines[1].voiceId, original.voiceId);
  assert.equal(split.lines[1].text, original.text);

  const append = replace([original], draft, draft.text.length, draft.text.length, '\n', 'insertLineBreak');
  assert.strictEqual(append.lines[0], original);
  assert.equal(append.lines.length, 1);
  assert.equal(passageTextRowAt(append.draft.rows, append.draft.text.length), 1);
  const typed = replace(append.lines, append.draft, append.draft.text.length, append.draft.text.length, '第二句。', 'insertText');
  assert.strictEqual(typed.lines[0], original);
  assert.equal(typed.lines[1].text, '第二句。');
});

test('deleting a line break keeps the first identity; clearing words alone keeps the line', () => {
  const first = dialogue('line_first', '上句。', { voiceId: 'voice_first' });
  const second = dialogue('line_second', '下句。', { voiceId: 'voice_second' });
  const draft = createPassageTextDraft(project, [first, second]);
  const after = draft.text.replace('\n', '');
  const cursor = draft.rows[1].start;
  const joined = editPassageText(project, [first, second], draft, after, { start: cursor, end: cursor, inputType: 'deleteContentBackward' });
  assert.deepEqual(joined.lines, [{ ...first, text: '上句。旁白：下句。' }]);
  const emptied = replace([first, second], draft, draft.rows[0].raw.indexOf('上'), draft.rows[0].end, '');
  assert.deepEqual(emptied.lines, [{ ...first, text: '' }, second]);
});

test('blank and silent performance lines cannot be dropped as a side effect of editing words', () => {
  const lead = performance('line_lead');
  const middle = performance('line_middle');
  const tail = performance('line_tail');
  const first = dialogue('line_first', '第一句');
  const last = dialogue('line_last', '最后一句');
  const blank = dialogue('line_blank', '', { actions: [{ kind: 'shake', direction: 'horizontal' }] });
  const lines = [lead, first, blank, middle, last, tail];
  const draft = createPassageTextDraft(project, lines);
  assert.equal(draft.text, '旁白：第一句\n旁白：\n旁白：最后一句');
  const inserted = replace(lines, draft, draft.rows[2].start, draft.rows[2].start, '旁白：新增一句\n');
  assert.deepEqual(arrange(inserted.lines), [lead.id, first.id, blank.id, inserted.draft.rows[2].lineId, middle.id, last.id, tail.id]);
  for (const line of [lead, blank, middle, tail]) assert.strictEqual(inserted.lines.find(item => item.id === line.id), line);
  const clear = replace(lines, draft, 0, draft.text.length, '');
  assert.deepEqual(clear.lines, [lead, middle, tail]);
});

test('same-name speakers retain their identity and never auto-create or guess a new character', () => {
  const original = dialogue('line_first', '是我。', { speakerId: 'same_second', voiceId: 'voice_first' });
  const draft = createPassageTextDraft(project, [original]);
  assert.equal(draft.text, '小林【same_second】：是我。');
  const simple = replace([original], draft, 0, draft.text.length, '小林：是我。');
  assert.strictEqual(simple.lines[0], original);
  const pasted = replace(simple.lines, simple.draft, simple.draft.text.length, simple.draft.text.length, '\n小林：后来呢？\n陌生人：你好：世界');
  assert.deepEqual(pasted.draft.notices, [{ row: 1, speaker: '小林', reason: 'ambiguous' }, { row: 2, speaker: '陌生人', reason: 'unknown' }]);
  assert.deepEqual(pasted.lines.slice(1).map(line => [line.speakerId, line.text]), [[undefined, '小林：后来呢？'], [undefined, '陌生人：你好：世界']]);
  const selected = passageTextWithSpeaker(project, pasted.draft, 1, 'same_first');
  const changed = editPassageText(project, pasted.lines, pasted.draft, selected);
  assert.equal(changed.lines[1].id, pasted.lines[1].id);
  assert.equal(changed.lines[1].speakerId, 'same_first');
  assert.equal(changed.lines[1].text, '后来呢？');
  assert.equal(project.characters.some(character => character.name === '陌生人'), false);
});

test('quotes, multiline text, and literal escapes round trip independently of speaker syntax', () => {
  const first = dialogue('line_first', '  句首：原样\r\n下一行 \\n \\r \\c。  ', { speakerId: 'colon' });
  const second = dialogue('line_second', '名字里的括号和变量【id】原样。', { speakerId: 'bracket' });
  const third = dialogue('line_third', '*不同于旁白*', { speakerId: 'narration' });
  const lines = [first, second, third];
  const draft = createPassageTextDraft(project, lines);
  assert.equal(draft.rows.length, 3);
  assert.match(draft.rows[0].raw, /^"代号：零"：  /);
  assert.match(draft.rows[1].raw, /^"名字【literal】"：/);
  const next = replace(lines, draft, draft.text.length, draft.text.length, '\r\n旁白：末句。');
  for (const [index, line] of lines.entries()) assert.strictEqual(next.lines[index], line);
  assert.equal(next.lines[3].text, '末句。');
  assert.equal(next.draft.rows.length, 4);
});
