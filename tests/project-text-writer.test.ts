import assert from 'node:assert/strict';
import { produce } from 'immer';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type PassageNode, type Project } from '../src/core/model';
import { applyTextScript, createProjectTextWriter, projectToText } from '../src/core/text-script';

function fixture(): Project {
  const project = createProject('写入器等价性');
  project.characters = [
    { id: 'writer_actor', name: '小雨', color: '#72bba6', expressions: [] },
    { id: 'writer_other', name: '同行者', color: '#dba776', expressions: [] },
  ];
  project.assets = [
    { id: 'writer_voice', name: '配音', kind: 'audio', path: 'assets/voice.ogg' },
    { id: 'writer_font', name: '正文字体', kind: 'font', path: 'assets/font.ttf' },
    { id: 'writer_background', name: '校门', kind: 'image', path: 'assets/background.png' },
  ];
  project.textPresets = [{ id: 'writer_text_preset', name: '柔和文字', style: { entrance: 'fade' } }];
  const graph = createBlueprintGraph('function', '同行演出');
  graph.id = 'writer_blueprint';
  project.blueprints = [graph];
  project.effects = [{ id: 'writer_effect', name: '轻微震动', commands: ['震动：横向'] }];
  const sceneId = project.scenes[0].id;
  project.nodes = [
    { kind: 'passage', id: 'writer_first', name: '相遇', sceneId, x: 0, y: 0, next: 'writer_second', lines: [
      { id: 'writer_line_first', text: '第一句。\n\n 包含〖符号〗与 emoji 🌿。 ', speakerId: 'writer_actor', voiceId: 'writer_voice', actions: [], textPresentation: { fontAssetId: 'writer_font', presetId: 'writer_text_preset', speed: 'instant', typeSoundId: 'writer_voice' }, textSpans: [{ start: 0, end: 2, style: { fontAssetId: 'writer_font', bold: true, color: '#ff5533' } }], textPauses: [{ at: 2, seconds: .3 }] },
      { id: 'writer_line_narrator', text: '', actions: [] },
    ] },
    { kind: 'passage', id: 'writer_second', name: '交谈', sceneId, x: 400, y: 0, next: 'writer_action', textHeading: false, lines: [
      { id: 'writer_line_second', text: '同行者的回答。', speakerId: 'writer_other', actions: [], playback: { clickSkip: false, transition: { mode: 'color', outDuration: .2, hold: .1, inDuration: .2, color: '#000000' } } },
    ] },
    { kind: 'passage', id: 'writer_action', name: '复杂演出', sceneId, x: 800, y: 0, next: 'writer_silent', lines: [
      { id: 'writer_line_action', text: '演出中的对白。', speakerId: 'writer_actor', actions: [
        { kind: 'background', assetId: 'writer_background', transition: 'dissolve' },
        { kind: 'blueprint', blueprintId: graph.id },
        { kind: 'audioClip', instanceId: 'writer_audio', name: '配音剪辑', assetId: 'writer_voice', duration: 2, offset: .2, volume: .6, fadeIn: .1, fadeOut: .1, bus: 'voice', wait: false },
      ] },
    ] },
    { kind: 'passage', id: 'writer_silent', name: '独立片段', sceneId, x: 1200, y: 0, next: 'writer_empty', lines: [
      { id: 'writer_line_silent', text: '', silent: true, actions: [], playback: { clickSkip: true, onComplete: 'next' } },
    ] },
    { kind: 'passage', id: 'writer_empty', name: '空段落', sceneId, x: 1600, y: 0, next: 'writer_end', lines: [] },
    { kind: 'end', id: 'writer_end', name: '结束', sceneId, x: 2000, y: 0 },
  ];
  project.entryId = 'writer_first';
  project.scriptText = { format: 'vns-text-1', content: '已有文本稿' };
  return project;
}

function passage(project: Project, id = 'writer_first'): PassageNode {
  const node = project.nodes.find(item => item.id === id);
  assert.ok(node?.kind === 'passage');
  return node;
}

function expectEquivalent(write: ReturnType<typeof createProjectTextWriter>, project: Project) {
  const expected = projectToText(project);
  assert.equal(write(project), expected);
  assert.equal(write(project), expected);
  return expected;
}

test('immutable writer is byte-equivalent for ordinary, marked, silent, empty and complex passages', () => {
  const project = produce(fixture(), () => {}), write = createProjectTextWriter();
  const text = expectEquivalent(write, project);
  assert.match(text, /@演出实例：复杂演出/);
  assert.match(text, /@独立演出：独立片段/);
  assert.match(text, /@局部文字语法：带引号/);
  const changed = produce(project, draft => {
    passage(draft).lines[0].text = '编辑后的台词与\n第二行。';
    passage(draft, 'writer_second').lines.push({ id: 'writer_added', text: '插入的对白。', actions: [], speakerId: 'writer_actor' });
    draft.scriptText!.content = '更新的文本稿';
  });
  const changedText = expectEquivalent(write, changed);
  assert.notEqual(changedText, text);
  expectEquivalent(write, project);
  expectEquivalent(write, changed);
});

test('immutable writer refreshes body references after asset, character, preset, blueprint and effect renames', () => {
  const original = produce(fixture(), () => {}), write = createProjectTextWriter();
  expectEquivalent(write, original);
  const edits: ((draft: Project) => void)[] = [
    draft => { draft.assets[0].name = '新配音名称'; },
    draft => { draft.assets[1].name = '字体，含符号'; },
    draft => { draft.assets[2].name = '图书室'; },
    draft => { draft.characters[0].name = '新的发言人'; },
    draft => { draft.textPresets![0].name = '新的文字预设'; },
    draft => { draft.blueprints[0].name = '新的演出名称'; },
    draft => { draft.effects[0].name = '新的效果定义'; },
  ];
  let current = original;
  for (const edit of edits) {
    current = produce(current, edit);
    expectEquivalent(write, current);
  }
  expectEquivalent(write, original);
  expectEquivalent(write, current);
});

test('immutable writer preserves speaker disambiguation through duplicate names, IDs and array reorder', () => {
  const original = produce(fixture(), () => {}), write = createProjectTextWriter();
  expectEquivalent(write, original);
  const duplicated = produce(original, draft => { draft.characters[1].name = draft.characters[0].name; });
  assert.match(expectEquivalent(write, duplicated), /小雨【writer_actor】：/);
  const reordered = produce(duplicated, draft => { draft.characters.reverse(); });
  expectEquivalent(write, reordered);
  const colliding = produce(reordered, draft => { draft.characters[0].name = 'writer_actor'; });
  expectEquivalent(write, colliding);
  const punctuation = produce(colliding, draft => { draft.characters[1].name = '旁白：带引号"'; });
  expectEquivalent(write, punctuation);
  expectEquivalent(write, original);
});

test('immutable writer never retains headings, following targets or standalone names across topology edits', () => {
  const original = produce(fixture(), () => {}), write = createProjectTextWriter();
  expectEquivalent(write, original);
  const changed = produce(original, draft => {
    passage(draft, 'writer_second').name = '交谈改名';
    passage(draft, 'writer_second').textHeading = true;
    passage(draft, 'writer_silent').name = '独立片段改名';
    passage(draft).flowchart = { visible: false, name: '相遇显示名' };
    passage(draft).transitions = { next: { mode: 'dissolve', duration: .7 } };
  });
  const text = expectEquivalent(write, changed);
  assert.match(text, /@剧本跳转：交谈改名【writer_second】/);
  assert.match(text, /@独立演出：独立片段改名/);
  const reordered = produce(changed, draft => { [draft.nodes[0], draft.nodes[1]] = [draft.nodes[1], draft.nodes[0]]; });
  expectEquivalent(write, reordered);
  const deleted = produce(reordered, draft => { draft.nodes = draft.nodes.filter(node => node.id !== 'writer_second'); passage(draft).next = 'writer_action'; });
  expectEquivalent(write, deleted);
  const moved = produce(deleted, draft => { passage(draft).x += 1; });
  expectEquivalent(write, moved);
  expectEquivalent(write, original);
});

test('immutable writer refreshes complex performance snapshot references after line reorder and history undo', () => {
  const original = produce(fixture(), () => {}), write = createProjectTextWriter();
  expectEquivalent(write, original);
  const changed = produce(original, draft => {
    passage(draft, 'writer_action').lines.unshift({ id: 'writer_before_action', text: '插入在演出前。', actions: [] });
    passage(draft, 'writer_action').lines[1].actions.push({ kind: 'pause', seconds: .6 });
    passage(draft, 'writer_silent').lines.push({ id: 'writer_after_silent', text: '独立段落变成普通段落。', actions: [] });
  });
  assert.match(expectEquivalent(write, changed), /@演出实例：复杂演出 第2行/);
  expectEquivalent(write, original);
  expectEquivalent(write, changed);
});

test('immutable writer skips unchanged passage prose while the default writer reads mutable data every time', () => {
  const original = fixture();
  let reads = 0;
  const line = passage(original).lines[0], words = line.text;
  Object.defineProperty(line, 'text', { enumerable: true, configurable: false, get() { reads++; return words; } });
  const write = createProjectTextWriter(), expected = projectToText(original);
  assert.equal(write(original), expected);
  assert.ok(reads > 0);
  const other = passage(original, 'writer_second');
  const changed = { ...original, nodes: original.nodes.map(node => node === other ? { ...other, lines: other.lines.map(current => ({ ...current, text: '只编辑另一段。' })) } : node) };
  reads = 0;
  const actual = write(changed);
  assert.equal(reads, 0, '编辑另一段时无需重新读取保留段落的正文');
  assert.equal(actual, projectToText(changed));
  assert.ok(reads > 0);
  const mutable = fixture(), before = projectToText(mutable);
  passage(mutable).lines[0].text = '原地改动也立即可见。';
  mutable.assets[0].name = '原地更名配音';
  const after = projectToText(mutable);
  assert.notEqual(after, before);
  const parsed = applyTextScript(mutable, after);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  const parsedLine = passage(parsed.project).lines.find(current => current.id === 'writer_line_first');
  assert.ok(parsedLine);
  assert.equal(parsedLine.text, '原地改动也立即可见。');
  assert.equal(parsedLine.voiceId, 'writer_voice');
  assert.deepEqual(parsedLine.textSpans, passage(mutable).lines[0].textSpans);
  assert.deepEqual(parsedLine.textPauses, passage(mutable).lines[0].textPauses);
  assert.match(after, /原地更名配音【writer_voice】/);
});

test('separate immutable writers and switching projects never reuse another project body', () => {
  const original = produce(fixture(), () => {}), first = createProjectTextWriter(), second = createProjectTextWriter();
  expectEquivalent(first, original);
  const alternate = produce(original, draft => { draft.id = 'another_writer_project'; draft.characters[0].name = '另一个工程的角色'; });
  expectEquivalent(first, alternate);
  expectEquivalent(second, alternate);
  expectEquivalent(first, original);
  expectEquivalent(second, original);
});
