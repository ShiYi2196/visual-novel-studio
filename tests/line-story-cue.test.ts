import assert from 'node:assert/strict';
import test from 'node:test';
import { initialPreviewStage, linePlaybackPlan, linePreviewSnapshot } from '../src/core/line-preview';
import { createLineStoryCue, lineStoryCueProblem, sampleLineStoryCues } from '../src/core/line-story-cue';
import { newNode, projectSchema, type LineCueAction } from '../src/core/model';
import { previewRoute } from '../src/core/preview-route';
import { projectReferences } from '../src/core/project-references';
import { textCommandAction } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { lineStoryFixture, storyCue } from './fixtures/line-story-cue';

test('本句转入可选实际选择、条件和玩法，不把结构命令当舞台指令', () => {
  const { project } = lineStoryFixture();
  for (const kind of ['choice', 'condition', 'interaction', 'minigame'] as const) {
    const target = newNode(kind, project.scenes[0].id); project.nodes.push(target);
    assert.equal(lineStoryCueProblem(project, storyCue({ operation: 'route', targetId: target.id })), undefined);
  }
  assert.equal(createLineStoryCue(project, 'route')?.command.operation, 'route');
  assert.match(String(lineStoryCueProblem(project, storyCue({ operation: 'route', targetId: 'absent' }))), /不存在/);
  assert.ok(!textCommandAction(project, '@选择：去哪里？')); assert.ok(!textCommandAction(project, '@跳转：档案'));
});

test('写参遵循只读、布尔、数值加减和素材类型规则', () => {
  const { project } = lineStoryFixture();
  project.variables.push({ id: 'flag', name: '开关', type: 'boolean', initial: false, persistent: false }, { id: 'picture', name: '图片', type: 'asset', assetKind: 'image', initial: '', persistent: false });
  assert.match(String(lineStoryCueProblem(project, storyCue({ operation: 'set', variableId: 'flag', mode: 'add', value: true }))), /不是数值/);
  assert.match(String(lineStoryCueProblem(project, storyCue({ operation: 'set', variableId: 'score', mode: 'set', value: '7' }))), /类型不匹配/);
  assert.match(String(lineStoryCueProblem(project, storyCue({ operation: 'set', variableId: 'picture', mode: 'set', value: 'missing' }))), /素材不存在/);
  const variable = project.variables[0]; variable.source = 'dialogue';
  assert.match(String(lineStoryCueProblem(project, storyCue({ operation: 'set', variableId: variable.id, mode: 'set', value: 4 }))), /只读/);
  assert.notEqual(createLineStoryCue(project, 'set')?.command.operation, undefined);
});

test('转入截断旧句，编辑回拖不写工程，不推断玩家选择时长', () => {
  const { project, sheet } = lineStoryFixture(), before = JSON.stringify(project);
  const initial = Object.freeze({ score: 10 });
  const plan = linePlaybackPlan(initialPreviewStage(), [sheet], project);
  assert.equal(plan.until, 50); assert.equal(plan.steps.filter(step => step.action.kind === 'storyCue').length, 4);
  assert.deepEqual(sampleLineStoryCues(project, plan.steps, 5000, initial), { variables: { score: 7 }, targetId: 'check', routeAt: 50 });
  assert.deepEqual(sampleLineStoryCues(project, plan.steps, 0, initial), { variables: { score: 5 }, targetId: undefined, routeAt: undefined });
  assert.deepEqual(previewRoute(project, 'archive')?.nodes.map(node => node.id), ['arrival', 'check', 'pick', 'archive']);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'archive', lineId: 'result' }).context.variables.score, 7);
  assert.equal(JSON.stringify(project), before); assert.equal(initial.score, 10);
});

test('保存可重开，真实节点及写参有结构化引用，错放指令拒绝编译', () => {
  const { project } = lineStoryFixture(), saved = projectSchema.parse(project);
  const refs = projectReferences(saved).filter(ref => ref.path.includes('cues'));
  assert.ok(refs.some(ref => ref.kind === 'node' && ref.id === 'check' && ref.role === 'use'));
  assert.ok(refs.some(ref => ref.kind === 'variable' && ref.id === 'score' && ref.writes));
  assert.ok(!validateProject(saved).some(issue => issue.code === 'unreachable-node' && issue.nodeId === 'pick'));
  const build = compileProject(saved); assert.ok(!build.diagnostics.some(issue => issue.severity === 'error'), JSON.stringify(build.diagnostics));
  assert.match(Object.values(build.files).join('\n'), /vn_line_story_leave\(\)\s*\n\s*jump vn_node_check/);
  const passage = saved.nodes.find(node => node.kind === 'passage')!;
  const stray: LineCueAction = storyCue({ operation: 'route', targetId: 'pick' }); passage.lines[0].actions.push(stray);
  assert.ok(validateProject(saved).some(issue => issue.message.includes('只能放在本句演出')));
});
