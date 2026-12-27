import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, newNode } from '../src/core/model';
import { defaultPreviewEngine, isPreviewEngine, previewModes } from '../src/core/preview-engines';
import { gamePreviewOrigin, previewRunOptions } from '../src/core/preview-origin';
import { canStartStoryOnly, PlaySession, previewLineStart } from '../src/renderer/PlaySession';
import { PreviewModeSelect } from '../src/renderer/PreviewControls';
import { PreviewToolbar } from '../src/renderer/PreviewToolbar';
import { parsePreviewPreferences } from '../src/renderer/usePreviewPreferences';

test('Godot 提供编辑器内和独立窗口两种显示方式，正确选中本机偏好', () => {
  assert.equal(defaultPreviewEngine, 'godot');
  assert.equal(isPreviewEngine('godot'), true);
  assert.equal(isPreviewEngine('renpy'), false);
  assert.deepEqual(previewModes, ['embedded', 'window']);
  for (const preferred of previewModes) {
    const modes = renderToStaticMarkup(createElement(PreviewModeSelect, { label: '试玩方式', preferred, onChange: () => {} }));
    assert.doesNotMatch(modes, /disabled/);
    assert.equal(modes.match(/<option /g)?.length, 2);
    assert.match(modes, /编辑器内试玩/);
    assert.match(modes, /独立游戏窗口/);
    const selected = modes.match(/<option [^>]*selected[^>]*>/)?.[0];
    assert.ok(selected?.includes(`value="${preferred}"`));
  }
});

test('顶栏直接提供从本句和试玩互动，未选本段有效行时禁用', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const interaction = newNode('interaction', passage.sceneId);
  project.nodes.push(interaction);
  passage.next = interaction.id;
  const state = new PlaySession(project).read();
  const unused = async () => assert.fail('渲染不应启动试玩');
  const toolbar = (nodeId: string, lineId?: string) => {
    const play = { state, active: false, start: unused, pause: unused, restart: unused, resume: unused, stop: unused };
    return renderToStaticMarkup(createElement(PreviewToolbar, { play, project, busy: '', nodeId, lineId }));
  };
  assert.match(toolbar(passage.id), /<button [^>]*disabled[^>]*>从本句<\/button>/);
  assert.match(toolbar(passage.id, 'removed'), /<button [^>]*disabled[^>]*>从本句<\/button>/);
  const enabled = toolbar(passage.id, passage.lines[0].id);
  assert.match(enabled, /第 1 行[^>]*>从本句<\/button>/);
  assert.doesNotMatch(enabled, /disabled|<select/);
  const shortcut = toolbar(interaction.id);
  assert.match(shortcut, /试玩互动/);
  assert.doesNotMatch(shortcut, /从本句|disabled|<select/);
});

test('按工程还原本机偏好，忽略已删除的节点、类型错误的状态和临时起点', () => {
  const project = createProject();
  project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 1, persistent: false });
  const values = parsePreviewPreferences(project, JSON.stringify({
    engine: 'godot', mode: 'embedded', entryId: project.entryId, lineId: 'temporary', flowStart: 'title',
    variables: { score: 0, removed: true }, blueprintDebug: false,
    blueprintBreakpoints: [null, {}, { graphId: 'graph', nodeId: 'node', extra: true }],
  }));
  assert.deepEqual(values, {
    engine: 'godot', mode: 'embedded', entryId: project.entryId, variables: { score: 0 },
    blueprintDebug: false, blueprintBreakpoints: [{ graphId: 'graph', nodeId: 'node' }],
  });
  assert.equal(previewRunOptions(values).mode, 'embedded');
  assert.equal(previewRunOptions({ ...values, mode: 'window' }).mode, 'window');
  const defaults = parsePreviewPreferences(project, null);
  assert.equal(defaults.engine, 'godot');
  assert.equal(defaults.mode, 'embedded');
  assert.deepEqual(previewRunOptions({}), previewRunOptions({ engine: 'godot', mode: 'embedded' }));
  assert.deepEqual(parsePreviewPreferences(project, '{'), defaults);
  assert.deepEqual(parsePreviewPreferences(project, JSON.stringify({ engine: 'unknown', mode: 'bad', entryId: 'missing', variables: { score: '3' } })), defaults);
});

test('旧偏好仅迁移一次，保留有效的显示方式、剧情起点、变量和调试设置', () => {
  const project = createProject();
  project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 1, persistent: false });
  const saved = {
    mode: 'window', entryId: project.entryId, variables: { score: 0 },
    blueprintDebug: false, blueprintBreakpoints: [{ graphId: 'graph', nodeId: 'node' }],
  };
  for (const engine of ['renpy', 'engine2d', undefined]) {
    const writes: string[] = [];
    const previous = JSON.stringify({ ...saved, engine, lineId: 'temporary' });
    const restored = parsePreviewPreferences(project, previous, values => writes.push(JSON.stringify(values)));
    assert.deepEqual(restored, { ...saved, engine: 'godot' });
    assert.deepEqual(writes, [JSON.stringify(restored)]);
    assert.equal(previewRunOptions(restored).mode, 'window');
    assert.equal(gamePreviewOrigin(project, restored).kind, 'story');
    assert.deepEqual(parsePreviewPreferences(project, writes[0], () => assert.fail('重复迁移')), restored);
  }
  for (const invalid of [null, '{', 'null', '[]']) {
    parsePreviewPreferences(project, invalid, () => assert.fail('空设置或损坏的设置不应触发回写'));
  }
  const invalid = parsePreviewPreferences(project, JSON.stringify({ ...saved, engine: 'renpy', mode: 'invalid', entryId: 'removed' }));
  assert.equal(invalid.engine, 'godot');
  assert.equal(invalid.mode, 'embedded');
  assert.equal(invalid.entryId, undefined);
});

test('从本句使用同一段落的稳定行 ID，重排后 F5 仍指向原句，删句后不替换为首句', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines.push({ id: 'selected', text: '第二句', actions: [] });
  const line = previewLineStart(project, passage.id, 'selected')!;
  assert.deepEqual(line.start, { entryId: passage.id, lineId: 'selected', variables: {} });
  assert.equal(line.label, `${passage.name} · 第 2 行`);
  assert.equal(previewLineStart(project, project.entryId, 'selected'), undefined);
  assert.equal(previewLineStart(project, passage.id), undefined);
  const settings = parsePreviewPreferences(project, JSON.stringify({ engine: 'godot', entryId: project.entryId }));
  const options = previewRunOptions(settings, line.start);
  passage.lines.reverse();
  const restart = previewRunOptions({ ...settings, blueprintDebug: false }, options);
  assert.equal(restart.lineId, 'selected');
  assert.equal(restart.blueprintDebug, false);
  assert.equal(gamePreviewOrigin(project, restart).storyEntry, `${passage.name} · 第 1 行`);
  assert.equal(settings.entryId, project.entryId);
  assert.equal(previewRunOptions(settings).lineId, undefined);
  passage.lines.shift();
  assert.equal(previewLineStart(project, restart.entryId, restart.lineId), undefined);
});

test('只有启动流程受限时才提供直接试玩剧情的入口', () => {
  const diagnostics = [{ severity: 'error' as const, code: 'preview.godot.startup', message: '标题不受支持' }];
  assert.equal(canStartStoryOnly({}, diagnostics), true);
  assert.equal(canStartStoryOnly({ flowStart: 'title' }, diagnostics), true);
  assert.equal(canStartStoryOnly({ entryId: 'entry' }, diagnostics), false);
  assert.equal(canStartStoryOnly({}, []), false);
  diagnostics.push({ severity: 'error', code: 'preview.godot.story', message: '剧情错误' });
  assert.equal(canStartStoryOnly({}, diagnostics), false);
});
