import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RuntimeEvent } from '../src/core/bridge';
import { createProject, type StoryNode } from '../src/core/model';
import { gameParametersId } from '../src/core/parameter-sets';
import { previewRunOptions } from '../src/core/preview-origin';
import { createPreviewVariableWatch, observePreviewVariables, previewChangeLimit, togglePreviewVariable } from '../src/core/preview-variable-watch';
import { PlaySession } from '../src/renderer/PlaySession';
import { PreviewInteractionReport } from '../src/renderer/PreviewInteractionReport';
import { PreviewVariableWatch } from '../src/renderer/PreviewVariableWatch';

function fixture() {
  const project = createProject();
  project.variables = [
    { id: 'score', name: '好感', type: 'number', initial: 3, persistent: false },
    { id: 'letter', name: '已读字条', type: 'boolean', initial: true, persistent: false },
    { id: 'clue', name: '线索', type: 'string', initial: '车票', persistent: false },
    { id: 'music', name: '音量', type: 'number', initial: 5, persistent: true, parameterSetId: gameParametersId },
    { id: 'actor', name: '说话人', type: 'string', initial: '', persistent: false, source: 'speaker' },
  ];
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const position = (variables: RuntimeEvent['variables']): RuntimeEvent => ({
    kind: 'position', sessionId: 'current', engine: 'godot', message: '', nodeId: passage.id, lineId: passage.lines[0].id, variables,
  });
  const watch = createPreviewVariableWatch(project, { variables: { score: 0, letter: false, clue: '' } });
  return { project, watch, position };
}

test('观察采用本次试玩起点，正确保留零、关闭和空文本，设置及只读数据不进入历史', () => {
  const { project, watch, position } = fixture();
  assert.equal(observePreviewVariables(watch, project, position({ score: 0, letter: false, clue: '', actor: '王生', music: 3 })), watch);
  const first = observePreviewVariables(watch, project, position({ score: 5, letter: true, clue: '字条' }));
  assert.deepEqual(first.changes.map(change => [change.variable.id, change.before, change.after]), [['clue', '', '字条'], ['letter', false, true], ['score', 0, 5]]);
  assert.equal(first.changes[0].location?.label, '第一段 · 第 1 行');
  assert.equal(watch.previous.size, 0);
  assert.equal(observePreviewVariables(first, project, position({ score: 5 })), first);
  const back = observePreviewVariables(first, project, position({ score: 0, letter: false, clue: '' }));
  assert.deepEqual(back.changes.slice(0, 3).map(change => [change.before, change.after]), [['字条', ''], [true, false], [5, 0]]);
});

test('不把缺报、非有限值、继承字段和类型错误当成还原，位置失效时不定位到段首', () => {
  const { project, watch, position } = fixture();
  const first = observePreviewVariables(watch, project, position({ score: 5 }));
  for (const missing of [undefined, {}, { score: false }, { score: NaN }, { score: Infinity }, { unknown: 10 }, Object.create({ score: 9 })]) {
    assert.equal(observePreviewVariables(first, project, position(missing)), first);
  }
  const result = observePreviewVariables(first, project, { ...position({ score: 6 }), lineId: 'removed' });
  assert.equal(result.changes[0].before, 5);
  assert.equal(result.changes[0].location, undefined);
  assert.equal(observePreviewVariables(first, project, { ...position({ score: 6 }), kind: 'log' }), first);
});

test('记录有容量上限，长文本的中间部分仍以完整值参与下一次比较', () => {
  const { project, watch, position } = fixture();
  let current = watch;
  for (let count = 1; count <= previewChangeLimit + 10; count++) current = observePreviewVariables(current, project, position({ score: count }));
  assert.equal(current.changes.length, previewChangeLimit);
  assert.equal(current.changes.at(-1)?.number, 11);
  const clue = '线'.repeat(240);
  const first = observePreviewVariables(current, project, position({ clue }));
  assert.ok(String(first.changes[0].after).length <= 160);
  assert.equal(observePreviewVariables(first, project, position({ clue })), first);
  const second = observePreviewVariables(first, project, position({ clue: clue.slice(0, 120) + '不同' + clue.slice(120) }));
  assert.equal(second.changes[0].number, first.changes[0].number + 1);
});

test('关注按参数 ID 置顶，只读数据和设置仍分组，缺报不显示起始值冒充当前值', () => {
  const { project, watch, position } = fixture();
  for (const id of ['missing', 'actor', 'music']) assert.equal(togglePreviewVariable(watch, id), watch);
  const pinned = togglePreviewVariable(watch, 'letter');
  const html = renderToStaticMarkup(createElement(PreviewVariableWatch, {
    project, watch: pinned, position: position({ letter: false, clue: '' }), onToggle: () => {}, onLocate: () => {},
  }));
  assert.ok(html.indexOf('取消关注「已读字条」') < html.indexOf('关注「好感」'));
  assert.match(html, /空文本/);
  assert.match(html, /未上报/);
  assert.match(html, /只读游戏数据 · 1/);
  assert.match(html, /游戏设置 · 1/);
  assert.equal(togglePreviewVariable(pinned, 'letter').pinned.size, 0);
});

test('只有本轮已接入的试玩可以写历史，返回编辑和停止失败可恢复，重新运行清空', () => {
  const { project, position } = fixture();
  const session = new PlaySession(project);
  const options = previewRunOptions({ engine: 'godot', variables: { score: 0 } });
  const revision = session.begin(project, project, options);
  assert.equal(session.receive(position({ score: 4 })), false);
  session.receive({ kind: 'preview', sessionId: 'current', engine: 'godot', phase: 'compiling', message: '' });
  session.receive({ kind: 'preview', sessionId: 'current', engine: 'godot', phase: 'running', message: '' });
  session.toggleVariable(revision, 'score');
  session.receive(position({ score: 4 }));
  const current = session.read().variableWatch;
  assert.equal(current.changes.length, 1);
  assert.equal(current.pinned.has('score'), true);
  assert.equal(session.receive({ ...position({ score: 6 }), sessionId: 'old' }), false);
  assert.equal(session.receive({ ...position({ score: 6 }), mode: 'window' }), false);
  assert.equal(session.read().variableWatch, current);
  session.show(false);
  session.show(true);
  const stopped = session.beginStop();
  assert.equal(session.read().variableWatch.changes.length, 0);
  session.restoreAfterStopFailure(stopped);
  assert.equal(session.read().variableWatch, current);
  session.begin(project, project, options);
  session.toggleVariable(revision, 'score');
  assert.equal(session.read().variableWatch.pinned.size, 0);
  assert.equal(session.read().variableWatch.changes.length, 0);
});

test('互动诊断保留与或非组合和当前值，只有游戏上报受阻的区域才显示条件', () => {
  const { project, position } = fixture();
  const interaction: Extract<StoryNode, { kind: 'interaction' }> = {
    kind: 'interaction', id: 'inspect', sceneId: project.scenes[0].id, name: '调查', x: 0, y: 0, prompt: '查看', timeoutSeconds: 0, showHints: false,
    hotspots: [{ id: 'note', name: '字条', x: 0, y: 0, width: .5, height: .5, condition: { kind: 'all', conditions: [
      { kind: 'compare', variableId: 'score', operator: 'gte', value: 9 },
      { kind: 'any', conditions: [
        { kind: 'not', condition: { kind: 'compare', variableId: 'letter', operator: 'eq', value: false } },
        { kind: 'compare', variableId: 'clue', operator: 'ne', value: '' },
      ] },
    ] } }],
  };
  const render = (status: 'condition' | 'available', nodeId = interaction.id) => renderToStaticMarkup(createElement(PreviewInteractionReport, {
    project, interaction, position: { ...position({ score: 0, letter: false }), nodeId, hotspots: [{ id: 'note', status }] },
  }));
  assert.match(render('condition'), /好感大于或等于9，并且.*不满足.*或者.*当前值 好感 0，已读字条 关闭，线索 未上报/);
  assert.doesNotMatch(render('available'), /条件未满足|当前值/);
  assert.equal(render('condition', 'old'), '');
});
