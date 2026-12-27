import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, newNode, projectSchema } from '../src/core/model';
import { saveGamePreset } from '../src/core/game-presets';
import { bindGameCall, createStoryNode, gameCallTargets } from '../src/core/story-node-creation';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

function projectWithGames() {
  const project = createProject();
  project.ui.customPages.push({ id: 'book', name: '手册', modal: true, components: [] });
  saveGamePreset(project, { pageId: 'book', name: '手册预设', id: 'shared' });
  project.minigames.push({ id: 'shared', name: '手册定义', mode: 'blueprint', blueprintId: 'graph', uiPageId: 'book' });
  return project;
}

test('空作品只提供通用节点，普通自定义页不会产生玩法调用目标', () => {
  const project = createProject(), scene = project.scenes[0].id;
  assert.deepEqual(gameCallTargets(project), []);
  project.ui.customPages.push({ id: 'manual', name: '手册', modal: true, components: [] });
  assert.deepEqual(gameCallTargets(project), []);
  assert.equal(createStoryNode(project, scene, 'interaction').kind, 'interaction');
  const standalone = createStoryNode(project, scene, 'chapterTitle');
  assert.ok(standalone.kind === 'passage');
  assert.equal(standalone.lines[0].silent, true);
  assert.equal(standalone.lines[0].text, '');
  assert.throws(() => createStoryNode(project, scene, { template: 'preset', id: 'manual' }), /不存在/);
  assert.equal(project.nodes.length, 3);
});

test('预设和已有定义即使同编号也各自绑定，切换保留名称和出口，清除旧接线', () => {
  const project = projectWithGames(), [preset, custom] = gameCallTargets(project);
  assert.equal(preset.template, 'preset');
  assert.equal(custom.template, 'custom');
  const node = createStoryNode(project, project.scenes[0].id, preset);
  assert.ok(node.kind === 'minigame');
  assert.equal(node.name, '手册预设');
  assert.equal(node.presetId, 'shared');
  assert.equal(node.minigameId, undefined);
  Object.assign(node, { name: '作者命名', success: 'finished', failure: 'retry', cancel: 'back', presetInputs: { count: 3 }, presetOutputs: { value: 'score' } });
  const original = structuredClone(node);
  bindGameCall(project, node, preset);
  assert.deepEqual(node, original);
  assert.throws(() => bindGameCall(project, node, { ...custom, id: 'missing' }), /不存在/);
  assert.deepEqual(node, original);
  bindGameCall(project, node, custom);
  assert.equal(node.minigameId, 'shared');
  assert.equal(node.template, 'custom');
  assert.equal(node.title, '手册定义');
  assert.equal(node.name, '作者命名');
  assert.deepEqual([node.success, node.failure, node.cancel], ['finished', 'retry', 'back']);
  assert.deepEqual([node.presetId, node.presetInputs, node.presetOutputs], [undefined, undefined, undefined]);
  bindGameCall(project, node, preset);
  assert.equal(node.minigameId, undefined);
  assert.equal(node.presetId, 'shared');
  assert.equal(node.name, '作者命名');
});

test('替换已保存的独立玩法可以一次撤销，重新加载不带回旧玩法配置', () => {
  const project = projectWithGames();
  const legacy = newNode('minigame', project.scenes[0].id);
  assert.ok(legacy.kind === 'minigame');
  Object.assign(legacy, { template: 'timedClicks', name: '守夜', timeLimit: 55, targetClicks: 19, prompt: '点亮灯', success: project.nodes[2].id });
  project.nodes.push(legacy);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('更换玩法', draft => {
    const call = draft.nodes.find(item => item.id === legacy.id);
    assert.ok(call?.kind === 'minigame');
    bindGameCall(draft, call, { template: 'preset', id: 'shared' });
  }, { separate: true });
  const edited = history.project;
  history.undo();
  assert.deepEqual(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.deepEqual(history.project, edited);
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(edited))).nodes.find(item => item.id === legacy.id);
  assert.ok(restored?.kind === 'minigame');
  assert.equal(restored.template, 'preset');
  assert.equal(restored.presetId, 'shared');
  assert.equal(restored.name, '守夜');
  assert.equal(restored.success, legacy.success);
  assert.equal(restored.prompt, '');
  assert.equal(restored.timeLimit, 10);
  assert.equal(restored.targetClicks, 5);
});
