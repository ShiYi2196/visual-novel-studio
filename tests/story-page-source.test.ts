import assert from 'node:assert/strict';
import test from 'node:test';
import { connectPageToStory, createCustomUiPage, uiPageUsages } from '../src/core/game-flow';
import { createAuthoringProject, type Project } from '../src/core/model';
import { projectReadSnapshot } from '../src/core/project-mutation';
import { currentScriptText } from '../src/core/script-text';
import { synchronizedStageSource } from '../src/core/stage-edit';
import { actionText, prepareStoryForPlayback, projectToText } from '../src/core/text-script';
import { createTextScriptReader } from '../src/core/text-script-cache';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

const cue = '@等待：0.20 // 等铃响';

function fixture(allow = true) {
  const project = createAuthoringProject('渡船');
  const entry = project.nodes.find(node => node.kind === 'passage')!;
  entry.lines = [
    { id: 'first', text: '请出示车票。', actions: [] },
    { id: 'second', text: '请出示车票。', actions: [{ kind: 'pause', seconds: .2 }] },
  ];
  const page = createCustomUiPage(project, '时刻表');
  const script = projectToText(project).replace('@等待：0.2', cue).replaceAll('旁白：', '   旁白：');
  project.scriptText = currentScriptText(('// 请保留原稿\n\n' + script).replaceAll('\n', '\r\n'), '港口.txt');
  const history = new ProjectEditHistory(project, { allow: () => allow, reset() {} }, () => {});
  const read = createTextScriptReader();
  function append(lineId = 'second') {
    return history.commitUi('添加页面使用位置', (draft, before) => {
      connectPageToStory(draft, page.id, entry.id, lineId);
      draft.scriptText!.content = synchronizedStageSource(before, projectReadSnapshot(draft), read);
    }, { separate: true, storyEdit: 'performance' });
  }
  return { project, entry, page, history, append };
}

function playedLines(project: Project) {
  const played = prepareStoryForPlayback(project);
  assert.deepEqual(played.issues.filter(issue => issue.severity === 'error'), []);
  const passage = played.project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  return passage.lines;
}

test('相同台词的入口按所在句序区分，调整顺序后定位仍跟随台词', () => {
  const { project, entry, page } = fixture();
  for (const line of entry.lines) connectPageToStory(project, page.id, entry.id, line.id);
  const locations = () => uiPageUsages(project, page.id).filter(item => item.storyNodeId === entry.id)
    .map(item => [item.lineId, item.label]);
  const first = '剧情 · ' + entry.name + ' · 第 1 句 / 请出示车票。';
  const second = '剧情 · ' + entry.name + ' · 第 2 句 / 请出示车票。';
  assert.deepEqual(locations(), [['first', first], ['second', second]]);
  entry.lines.reverse();
  assert.deepEqual(locations(), [['second', first], ['first', second]]);
});

test('接入同文第二句仅追加调用，保留手写等待、注释、缩进、换行及来源，单步撤销和重做同步原稿', () => {
  const { project, entry, history, append } = fixture();
  const saved = append();
  assert.ok(saved);
  const graph = saved.blueprints.at(-1)!;
  const call = { kind: 'blueprint' as const, blueprintId: graph.id };
  assert.equal(saved.scriptText!.sourceName, '港口.txt');
  assert.equal(saved.scriptText!.content, project.scriptText!.content.replace(cue, cue + '\r\n' + actionText(saved, call)));
  const [first, second] = playedLines(saved);
  assert.deepEqual(first.actions, []);
  assert.equal(second.id, entry.lines[1].id);
  assert.deepEqual(second.actions, [...entry.lines[1].actions, call]);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, saved);
});

test('无原演出的台词可先后接入两次，每次只打开一次且顺序不变', () => {
  const { append, history } = fixture();
  const first = append('first');
  assert.ok(first);
  const second = append('first');
  assert.ok(second);
  const calls = [first, second].map(value => ({ kind: 'blueprint', blueprintId: value.blueprints.at(-1)!.id }));
  assert.notEqual(calls[0].blueprintId, calls[1].blueprintId);
  assert.deepEqual(playedLines(second)[0].actions, calls);
  history.undo();
  assert.deepEqual(playedLines(history.project)[0].actions, [calls[0]]);
});

test('有效草稿和语法错误都不允许覆盖，权限拒绝或目标失效时不新增蓝图和历史', () => {
  for (const replacement of ['另一版台词。', '@尚不存在的功能：无']) {
    const { project, history, append } = fixture();
    project.scriptText!.content = project.scriptText!.content.replace('旁白：请出示车票。', replacement.startsWith('@') ? replacement : '旁白：' + replacement);
    const saved = structuredClone(project);
    assert.throws(() => append(), /尚未同步/);
    assert.deepEqual(history.project, saved);
    assert.equal(history.canUndo, false);
  }
  const { project, history, append } = fixture(false);
  const saved = structuredClone(project);
  assert.throws(() => append('gone'), /台词已变更/);
  assert.equal(append(), false);
  assert.deepEqual(history.project, saved);
  assert.equal(history.canUndo, false);
});
