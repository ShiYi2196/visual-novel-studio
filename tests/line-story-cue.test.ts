import assert from 'node:assert/strict';
import test from 'node:test';
import { initialPreviewStage, linePlaybackPlan, linePreviewSnapshot } from '../src/core/line-preview';
import { createLineStoryCue, lineStoryCueProblem, sampleLineStoryCues } from '../src/core/line-story-cue';
import { newNode, projectSchema, type LineCueAction } from '../src/core/model';
import { previewRoute } from '../src/core/preview-route';
import { projectReferences } from '../src/core/project-references';
import { textCommandAction } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';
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

test('保存后保留本句转入和写参的结构化引用，后续选项可达', () => {
  const { project } = lineStoryFixture(), saved = projectSchema.parse(project);
  const refs = projectReferences(saved).filter(ref => ref.path.includes('cues'));
  assert.ok(refs.some(ref => ref.kind === 'node' && ref.id === 'check' && ref.role === 'use'));
  assert.ok(refs.some(ref => ref.kind === 'variable' && ref.id === 'score' && ref.writes));
  const issues = validateProject(saved);
  assert.ok(!issues.some(issue => issue.code === 'unreachable-node' && issue.nodeId === 'pick'));
  assert.deepEqual(issues.filter(issue => issue.severity === 'error'), []);
});

test('Godot 保留同刻指令顺序及转入目标，错放的剧情指令定位到原句', () => {
  const { project } = lineStoryFixture(), saved = projectSchema.parse(project);
  const choice = saved.nodes.find(node => node.kind === 'choice')!;
  choice.choices = choice.choices.filter(option => option.id === 'accept');
  const { book, diagnostics } = compileGodotStory(saved, {}, 'story-cues');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.nodes.check?.kind, 'condition');
  assert.equal(book.nodes.pick?.kind, 'choice');
  assert.equal(book.nodes.archive?.kind, 'passage');
  const arrival = book.nodes.arrival;
  assert.ok(arrival && 'lines' in arrival && arrival.lines);
  const performance = arrival.lines[0].actions[0];
  assert.ok(performance && 'cues' in performance && performance.kind === 'linePerformance');
  assert.deepEqual(performance.cues.map(cue => cue.at), [0, .025, .05, .05, .05, .12]);
  assert.deepEqual(performance.cues.slice(2, 5).map(cue => cue.action), [
    storyCue({ operation: 'set', variableId: 'score', mode: 'subtract', value: 2 }),
    storyCue({ operation: 'route', targetId: 'check' }),
    storyCue({ operation: 'set', variableId: 'score', mode: 'set', value: 98 }),
  ]);
  const passage = saved.nodes.find(node => node.kind === 'passage')!;
  const stray: LineCueAction = storyCue({ operation: 'route', targetId: 'pick' }); passage.lines[0].actions.push(stray);
  assert.ok(validateProject(saved).some(issue => issue.message.includes('只能放在本句演出')));
  const invalid = compileGodotStory(saved, {}, 'misplaced-cue');
  assert.ok(invalid.diagnostics.some(issue => issue.severity === 'error' && issue.nodeId === 'arrival'
    && issue.lineId === 'departing' && issue.message.includes('剧情指令只能放在本句演出')));
});
