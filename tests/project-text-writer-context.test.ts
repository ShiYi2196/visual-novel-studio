import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type PassageNode, type Project } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { applyTextScript, createProjectTextWriter, projectToText } from '../src/core/text-script';

function fixture(): Project {
  const project = createProject('写入上下文');
  const sceneId = project.scenes[0].id;
  project.characters = [{ id: 'context_actor', name: '小雨', color: '#72bba6', expressions: [] }];
  project.assets = [
    { id: 'context_voice', name: '雨声', kind: 'audio', path: 'assets/rain.ogg' },
    { id: 'context_font', name: '正文字体', kind: 'font', path: 'assets/font.ttf' },
  ];
  project.nodes = [
    { kind: 'passage', id: 'context_wait', name: '等待', sceneId, x: 0, y: 0, next: 'context_edit', lines: [
      { id: 'context_wait_line', speakerId: 'context_actor', voiceId: 'context_voice', text: '雨停了。', actions: [{ kind: 'pause', seconds: .25 }, { kind: 'sound', assetId: 'context_voice' }], textSpans: [{ start: 0, end: 1, style: { fontAssetId: 'context_font', bold: true } }], textPauses: [{ at: 1, seconds: .2 }] },
    ] },
    { kind: 'passage', id: 'context_edit', name: '编辑中的段落', sceneId, x: 400, y: 0, next: 'context_complex', lines: [
      { id: 'context_edit_line', text: '继续向前。', actions: [] },
    ] },
    { kind: 'passage', id: 'context_complex', name: '复杂演出', sceneId, x: 800, y: 0, next: 'context_end', lines: [
      { id: 'context_complex_line', text: '雨声还在。', actions: [{ kind: 'audioClip', instanceId: 'context_audio', name: '雨声剪辑', assetId: 'context_voice', duration: 2, offset: .1, volume: .5, fadeIn: .1, fadeOut: .2, bus: 'sound', wait: false }] },
    ] },
    { kind: 'end', id: 'context_end', name: '结束', sceneId, x: 1200, y: 0 },
  ];
  project.entryId = 'context_wait';
  project.scriptText = { format: 'vns-text-1', content: '' };
  return project;
}

function passage(project: Project, id: string): PassageNode {
  const found = project.nodes.find(node => node.id === id);
  assert.ok(found?.kind === 'passage');
  return found;
}

function observeText(node: PassageNode) {
  let reads = 0;
  const line = node.lines[0], text = line.text;
  Object.defineProperty(line, 'text', { enumerable: true, configurable: false, get() { reads++; return text; } });
  return { reset() { reads = 0; }, count() { return reads; } };
}

function editOtherPassage(project: Project) {
  return mutateProject(project, draft => { passage(draft, 'context_edit').lines[0].text += ' 新台词。'; });
}

test('unchanged passages with commands and complex performances reuse their text while edited prose stays current', () => {
  const original = fixture(), write = createProjectTextWriter();
  const waiting = observeText(passage(original, 'context_wait')), complex = observeText(passage(original, 'context_complex'));
  assert.equal(write(original), projectToText(original));
  const next = editOtherPassage(original), expected = projectToText(next);
  waiting.reset(); complex.reset();
  assert.equal(write(next), expected);
  assert.equal(waiting.count(), 0);
  assert.equal(complex.count(), 0);
  assert.match(expected, /@等待：0.25/);
  assert.match(expected, /@演出实例：复杂演出 第1行/);
  assert.match(expected, /旁白：继续向前。 新台词。/);
  const parsed = applyTextScript(next, expected);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  for (const id of ['context_wait', 'context_complex']) {
    const before = passage(next, id).lines[0], after = passage(parsed.project, id).lines.find(line => line.id === before.id);
    assert.ok(after);
    assert.equal(after.text, before.text);
    assert.equal(after.speakerId, before.speakerId);
    assert.equal(after.voiceId, before.voiceId);
    assert.deepEqual(after.actions, before.actions);
    assert.deepEqual(after.textSpans, before.textSpans);
    assert.deepEqual(after.textPauses, before.textPauses);
  }
});

test('replacing only the synchronized script wrapper reuses the complete text without rebuilding headings', () => {
  const original = fixture(), write = createProjectTextWriter();
  let headingReads = 0;
  const first = passage(original, 'context_wait'), name = first.name;
  Object.defineProperty(first, 'name', { enumerable: true, get() { headingReads++; return name; } });
  const expected = write(original);
  assert.ok(headingReads > 0);
  headingReads = 0;
  const synchronized = { ...original, scriptText: { ...original.scriptText!, content: expected } };
  assert.equal(write(synchronized), expected);
  assert.equal(write(original), expected);
  assert.equal(headingReads, 0);
});

test('collecting the transient pre-synchronization project root does not invalidate retained branch caches', context => {
  const transient = fixture(), write = createProjectTextWriter();
  const waiting = observeText(passage(transient, 'context_wait'));
  let collected = false;
  const deref = WeakRef.prototype.deref;
  context.mock.method(WeakRef.prototype, 'deref', function (this: WeakRef<object>) {
    const value = deref.call(this);
    return collected && value === transient ? undefined : value;
  });
  const content = write(transient);
  const accepted = { ...transient, scriptText: { ...transient.scriptText!, content } };
  const next = editOtherPassage(accepted), expected = projectToText(next);
  collected = true; waiting.reset();
  assert.equal(write(next), expected);
  assert.equal(waiting.count(), 0);
});

test('resource changes and a command-shadowing blueprint invalidate cached action bodies', () => {
  const original = fixture(), write = createProjectTextWriter();
  assert.equal(write(original), projectToText(original));
  const renamed = mutateProject(original, draft => {
    draft.assets[0].name = '窗外雨声';
    draft.assets[1].name = '新正文字体';
    draft.characters[0].name = '新的发言人';
  });
  const renamedText = write(renamed);
  assert.equal(renamedText, projectToText(renamed));
  assert.match(renamedText, /@音效：窗外雨声/);
  assert.match(renamedText, /@配音：窗外雨声【context_voice】/);
  assert.match(renamedText, /新正文字体/);
  assert.match(renamedText, /新的发言人：/);
  const shadowing = mutateProject(renamed, draft => { draft.blueprints.push(createBlueprintGraph('function', '等待')); });
  const shadowingText = write(shadowing);
  assert.equal(shadowingText, projectToText(shadowing));
  assert.match(shadowingText, /@演出实例：等待 第1行/);
  assert.doesNotMatch(shadowingText, /@等待：0.25/);
  assert.equal(write(original), projectToText(original));
});

test('a changed performance invalidates its body and reordering still refreshes snapshot line labels', () => {
  const original = fixture(), write = createProjectTextWriter();
  assert.equal(write(original), projectToText(original));
  const changed = mutateProject(original, draft => {
    const waiting = passage(draft, 'context_wait').lines[0].actions[0];
    assert.equal(waiting.kind, 'pause');
    if (waiting.kind === 'pause') waiting.seconds = .8;
    passage(draft, 'context_complex').lines.unshift({ id: 'context_added_line', text: '演出前新插入的台词。', actions: [] });
  });
  const changedText = write(changed);
  assert.equal(changedText, projectToText(changed));
  assert.match(changedText, /@等待：0.8/);
  assert.match(changedText, /@演出实例：复杂演出 第2行/);
  assert.equal(write(original), projectToText(original));
});
