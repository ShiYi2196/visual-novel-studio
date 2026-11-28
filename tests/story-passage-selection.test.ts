import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type StoryLine } from '../src/core/model';
import { createPassageTextDraft, passageTextRowAt } from '../src/core/story-passage-text';
import { relocatePassageTextSelection } from '../src/core/story-passage-selection';

const project = createProject('段落撤销选区');
const line = (id: string, text: string): StoryLine => ({ id, text, actions: [] });

test('undo and redo retain the real second line instead of moving the caret to the last line', () => {
  const lines = [line('first', '前文。'), line('second', '原来的第二句比较长。'), ...Array.from({ length: 6 }, (_, index) => line(`tail_${index}`, '后续。'))];
  const restored = createPassageTextDraft(project, lines);
  const changed = createPassageTextDraft(project, lines.map(item => item.id === 'second' ? { ...item, text: '临时替换。' } : item));
  const caret = { start: changed.rows[1].end, end: changed.rows[1].end, direction: 'none' as const };
  const undone = relocatePassageTextSelection(changed, restored, caret);
  assert.equal(undone.start, restored.rows[1].start + changed.rows[1].raw.length);
  assert.equal(restored.rows[passageTextRowAt(restored.rows, undone.start)].lineId, 'second');
  assert.deepEqual(relocatePassageTextSelection(restored, changed, undone), caret);
});

test('each end of a backward multiline selection follows its own ID when preceding text grows', () => {
  const lines = [line('first', '前文。'), line('second', '🙂重复。'), line('third', '🙂重复。'), line('last', '末句。')];
  const before = createPassageTextDraft(project, lines);
  const after = createPassageTextDraft(project, [line('inserted', '插入。'), { ...lines[0], text: '前面的内容变长。' }, ...lines.slice(1)]);
  const selection = { start: before.rows[1].start + 5, end: before.rows[2].start + 6, direction: 'backward' as const };
  assert.deepEqual(relocatePassageTextSelection(before, after, selection), {
    start: after.rows[2].start + 5, end: after.rows[3].start + 6, direction: 'backward',
  });
});

test('shortening a selected line clamps to its own end without spilling into following rows', () => {
  const lines = [line('first', '前文。'), line('second', '这里有很长一段话。'), line('third', '后文。')];
  const before = createPassageTextDraft(project, lines);
  const after = createPassageTextDraft(project, [lines[0], { ...lines[1], text: '' }, lines[2]]);
  const selection = { start: before.rows[1].start + 5, end: before.rows[1].end, direction: 'forward' as const };
  assert.deepEqual(relocatePassageTextSelection(before, after, selection), { start: after.rows[1].end, end: after.rows[1].end, direction: 'forward' });
});

test('reordering selection endpoints preserves anchor and focus identities', () => {
  const lines = [line('first', '重复。'), line('second', '重复。'), line('third', '末句。')];
  const before = createPassageTextDraft(project, lines);
  const after = createPassageTextDraft(project, [lines[1], lines[0], lines[2]]);
  const selection = { start: before.rows[0].start + 3, end: before.rows[1].start + 4, direction: 'backward' as const };
  assert.deepEqual(relocatePassageTextSelection(before, after, selection), { start: after.rows[0].start + 4, end: after.rows[1].start + 3, direction: 'forward' });
});

test('removed lines fall back beside surviving neighbors and an emptied passage stays at zero', () => {
  const lines = [line('first', '前文。'), line('removed', '要删除。'), line('following', '后文。'), line('last', '末句。')];
  const before = createPassageTextDraft(project, lines);
  const after = createPassageTextDraft(project, [lines[0], ...lines.slice(2)]);
  const selection = { start: before.rows[1].start + 4, end: before.rows[1].end, direction: 'none' as const };
  assert.deepEqual(relocatePassageTextSelection(before, after, selection), { start: after.rows[1].start, end: after.rows[1].start, direction: 'none' });
  assert.deepEqual(relocatePassageTextSelection(before, createPassageTextDraft(project, []), selection), { start: 0, end: 0, direction: 'none' });
});

test('body selections follow the same words when a speaker prefix grows and shrinks', () => {
  const shortProject = { characters: [{ id: 'speaker', name: '甲', color: '#ffffff', expressions: [] }] };
  const longProject = { characters: [{ ...shortProject.characters[0], name: '很长的人物称呼' }] };
  const lines = [{ ...line('spoken', '正文选中部分。'), speakerId: 'speaker' }, line('tail', '末句。')];
  const short = createPassageTextDraft(shortProject, lines), long = createPassageTextDraft(longProject, lines);
  const selection = { start: short.text.indexOf('选中'), end: short.text.indexOf('部分'), direction: 'backward' as const };
  const expanded = relocatePassageTextSelection(short, long, selection);
  assert.deepEqual(expanded, { start: long.text.indexOf('选中'), end: long.text.indexOf('部分'), direction: 'backward' });
  assert.deepEqual(relocatePassageTextSelection(long, short, expanded), selection);
});

test('quoted speaker colons and stable IDs do not shift body selection into a renamed speaker', () => {
  const shortProject = { characters: [{ id: 'speaker', name: '甲', color: '#ffffff', expressions: [] }] };
  const longProject = { characters: [{ ...shortProject.characters[0], name: '代号："陌生人"' }, { ...shortProject.characters[0], id: 'duplicate', name: '代号："陌生人"' }] };
  const lines = [{ ...line('spoken', '正文在这里。'), speakerId: 'speaker' }];
  const before = createPassageTextDraft(shortProject, lines), after = createPassageTextDraft(longProject, lines);
  assert.ok(after.text.includes('【speaker】'));
  const selection = { start: before.text.indexOf('这里'), end: before.text.indexOf('这里'), direction: 'none' as const };
  const restored = relocatePassageTextSelection(before, after, selection);
  assert.deepEqual(restored, { start: after.text.indexOf('这里'), end: after.text.indexOf('这里'), direction: 'none' });
  assert.deepEqual(relocatePassageTextSelection(after, before, restored), selection);
});

test('speaker-prefix selections remain in the prefix when the name becomes shorter', () => {
  const longProject = { characters: [{ id: 'speaker', name: '很长的人物称呼', color: '#ffffff', expressions: [] }] };
  const shortProject = { characters: [{ ...longProject.characters[0], name: '甲' }] };
  const lines = [{ ...line('spoken', '正文不会被选中。'), speakerId: 'speaker' }];
  const before = createPassageTextDraft(longProject, lines), after = createPassageTextDraft(shortProject, lines);
  const selection = { start: 1, end: 5, direction: 'forward' as const };
  const restored = relocatePassageTextSelection(before, after, selection);
  assert.deepEqual(restored, { start: 1, end: after.text.indexOf('正文'), direction: 'forward' });
  assert.ok(restored.end <= after.text.indexOf('正文'));
  const boundary = { start: before.text.indexOf('正文'), end: before.text.indexOf('正文'), direction: 'none' as const };
  assert.deepEqual(relocatePassageTextSelection(before, after, boundary), { start: after.text.indexOf('正文'), end: after.text.indexOf('正文'), direction: 'none' });
});

test('identical visible prose after external replacement restores the original line ID and voice position', () => {
  const first = { ...line('first', '重复。'), voiceId: 'voice_first' }, second = { ...line('second', '重复。'), voiceId: 'voice_second' };
  const before = createPassageTextDraft(project, [first, second]), after = createPassageTextDraft(project, [second, first]);
  assert.equal(before.text, after.text);
  assert.notEqual(before, after);
  const selected = { start: before.rows[0].end, end: before.rows[0].end, direction: 'none' as const };
  const restored = relocatePassageTextSelection(before, after, selected);
  assert.equal(after.rows[passageTextRowAt(after.rows, restored.start)].lineId, first.id);
  assert.deepEqual(restored, { start: after.rows[1].end, end: after.rows[1].end, direction: 'none' });
});
