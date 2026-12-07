import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintNodeShape } from '../src/core/blueprint-node-references';
import { createProject } from '../src/core/model';
import { actionShape, collectReferences, uiClickPlanShape } from '../src/core/project-references';
import { removeStoryModule } from '../src/core/story-modules';
import { addStorySection, deleteStorySection } from '../src/core/story-structure';
import { uiClickPlanSchema } from '../src/core/ui-interaction-stack-schema';
import { uiStoryPlaybackProblems, uiStoryPlaybackTarget, uiStoryPlaybackUses } from '../src/core/ui-story-playback-target';
import { removeNodes } from '../src/renderer/editor';

test('播放剧情接受真实段落和普通自定义页面，不改写默认用途', () => {
  const project = createProject('播放剧情');
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  assert.equal(uiStoryPlaybackTarget(project, passage.id)?.id, passage.id);
  assert.equal(uiStoryPlaybackTarget(project, project.nodes.find(node => node.kind === 'start')!.id), undefined);
  assert.equal(uiStoryPlaybackProblems(project, { nodeId: passage.id, mode: 'call' }).length, 0);
  assert.equal(uiStoryPlaybackProblems(project, { nodeId: 'missing', mode: 'call' })[0]?.field, 'nodeId');
  assert.equal(uiStoryPlaybackProblems(project, { nodeId: passage.id, dialoguePageId: 'ui:preferences', mode: 'call' })[0]?.field, 'dialoguePageId');
  project.ui.customPages.push({ id: 'ordinary_dialogue', name: '自由布局', components: [], modal: false });
  assert.deepEqual(uiStoryPlaybackProblems(project, { nodeId: passage.id, dialoguePageId: 'ordinary_dialogue', mode: 'call' }), []);
  assert.equal(project.ui.systemPageDefaults, undefined);
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻对象', objects: [], pageId: 'ordinary_dialogue' };
  assert.equal(uiStoryPlaybackProblems(project, { nodeId: passage.id, dialoguePageId: 'ordinary_dialogue', mode: 'call' })[0]?.field, 'dialoguePageId');
  delete project.gameRuntime;
  assert.equal(uiStoryPlaybackProblems(project, { nodeId: passage.id, dialoguePageId: 'missing', mode: 'call' })[0]?.field, 'dialoguePageId');
  project.ui.disabledPages = ['say'];
  assert.equal(uiStoryPlaybackProblems(project, { nodeId: passage.id, dialoguePageId: 'ui:say', mode: 'call' })[0]?.field, 'dialoguePageId');
});

test('点击步骤和蓝图都索引段落、自定义对白页，播放方式保留为普通值', () => {
  const fields = { nodeId: 'testimony', dialoguePageId: 'testimony_skin', mode: 'jump' as const };
  const step = { id: 'step_play_story', kind: 'playStory' as const, ...fields };
  const plan = uiClickPlanSchema.parse({ version: 1, id: 'plan_play_story', name: '按钮流程', steps: [step] });
  assert.deepEqual(plan.steps[0], step);
  const node = blueprintNodeDefaults('playStory'); Object.assign(node.properties, fields);
  for (const refs of [collectReferences(plan, uiClickPlanShape), collectReferences(node, blueprintNodeShape({ action: actionShape }))]) {
    assert.deepEqual(refs.filter(ref => ref.role === 'use').map(ref => [ref.kind, ref.id]).sort(), [['customPage', fields.dialoguePageId], ['node', fields.nodeId]]);
  }
});

test('新建进入剧情默认跳转且没有返回出口', () => {
  const node = blueprintNodeDefaults('playStory');
  assert.equal(node.properties.mode, 'jump');
  assert.equal(node.properties.targetKind, 'passage');
  assert.ok(!node.pins.some(pin => pin.id === 'exec_out'));
});

for (const source of ['停用的点击分支', '时间轴预设', '界面预制体'] as const) test(`${source}里的段落引用阻止整批删除，包括删除所属章节`, () => {
  const { project, nodeId, sceneId } = addStorySection(createProject('删除保护'), 'chapter', '回忆');
  const chapterId = project.scenes.find(scene => scene.id === sceneId)!.chapterId;
  const other = project.nodes.find(node => node.kind === 'passage' && node.id !== nodeId && node.id !== project.entryId)!;
  const graph = createBlueprintGraph('function', '播放证词'), play = blueprintNodeDefaults('playStory');
  play.properties.nodeId = nodeId; graph.nodes.push(play);
  const steps = [{ id: 'recall', kind: 'playStory' as const, nodeId, mode: 'call' as const }];
  if (source === '停用的点击分支') {
    project.ui.clickPlans = [{ version: 1, id: 'remember', name: source, steps: [{ id: 'branch', kind: 'condition', enabled: false,
      condition: { version: 1, type: 'boolean', base: { kind: 'literal', value: true } }, branches: [{ value: true, steps }] }] }];
  } else if (source === '时间轴预设') {
    graph.timelineComponent = true; (project.timelinePresets ??= []).push(graph);
  } else {
    (project.ui.prefabs ??= []).push({ version: 1, id: 'evidence_card', name: '证物卡', revision: 1, rootId: 'evidence_button',
      components: [{ id: 'evidence_button', page: 'main', kind: 'button', text: '回忆', x: 0, y: 0, width: 1, height: 1, events: { onClick: graph.id } }],
      graphs: [graph], bindings: [], animations: [], exposed: [] });
  }
  const before = structuredClone(project), expected = new RegExp(source);
  assert.throws(() => removeNodes(project, [other.id, nodeId]), expected);
  assert.throws(() => removeStoryModule(project, nodeId), expected);
  assert.throws(() => deleteStorySection(project, 'scene', sceneId), expected);
  assert.throws(() => deleteStorySection(project, 'chapter', chapterId), expected);
  assert.deepEqual(project, before);

  steps.length = 0; graph.nodes = graph.nodes.filter(node => node !== play);
  assert.deepEqual(uiStoryPlaybackUses(project, nodeId), []);
  assert.ok(!deleteStorySection(project, 'chapter', chapterId).project.nodes.some(node => node.id === nodeId));
  const scriptProject = structuredClone(project);
  assert.ok(removeStoryModule(scriptProject, nodeId));
  assert.ok(!scriptProject.nodes.some(node => node.id === nodeId));
  removeNodes(project, [other.id, nodeId]);
  assert.ok(!project.nodes.some(node => node.id === other.id || node.id === nodeId));
});
