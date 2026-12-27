import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { applyBlueprintInterfaceChange, inspectBlueprintInterfaceChange } from '../src/core/blueprint-interface';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { gameFlowDiagnostics } from '../src/core/game-flow';
import { addGameFlowStep, createGameFlowStep, flowStepNodeId } from '../src/core/game-flow-graph';
import { gameFlowStepSchema } from '../src/core/game-flow-schema';
import { createProject, projectSchema } from '../src/core/model';
import { gameParametersId, moveParameter, storyParametersId } from '../src/core/parameter-sets';
import { changeParameterKind, parameterReplacements, parameterUsages, removeParameter } from '../src/core/parameter-usages';
import { pageAndBindingFormat, projectContentVersionProblem, startupBlueprintOutputsProjectFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { addProjectGraphs } from '../src/core/project-resources';
import { setStartupBlueprintOutput, blueprintOutputProblem, storyResultParameters } from '../src/core/blueprint-results';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createProject('开局参数');
  const graph = createBlueprintGraph('function', '计算初始资源');
  graph.exposedInputs = [blueprintPin('level', '等级', 'input', 'number', 1)];
  graph.exposedOutputs = [
    blueprintPin('coins', '开局金币', 'output', 'number', 0), blueprintPin('bonus', '附赠', 'output', 'number'),
    blueprintPin('gift', '奖励', 'output', 'boolean', false), blueprintPin('note', '称号', 'output', 'string', ''),
  ];
  addProjectGraphs(project, graph);
  project.variables.push(
    { id: 'money', name: '开局金币', type: 'number', initial: 10, persistent: false },
    { id: 'best', name: '最高奖励', type: 'number', initial: 11, persistent: true, parameterSetId: storyParametersId },
    { id: 'reward', name: '首次奖励', type: 'boolean', initial: true, persistent: false },
    { id: 'name_tag', name: '本局称号', type: 'string', initial: '新人', persistent: false },
  );
  const step = addGameFlowStep(project, 'beforeNewGame', { id: 'compute', kind: 'blueprint', graphId: graph.id, inputs: { level: 3 } });
  assert.ok(step.kind === 'blueprint');
  const target = { nodeId: flowStepNodeId(step.id), graphId: graph.id, outputId: 'coins', expectedType: 'number' } as const;
  return { project, graph, target, step };
}

test('开场结果只在首次绑定时要求格式 54，取消接收保留参数和工程版本', () => {
  const { project, step, target } = fixture();
  assert.ok(pageAndBindingFormat(project) < startupBlueprintOutputsProjectFormat);
  step.outputs = {};
  assert.ok(pageAndBindingFormat(project) < startupBlueprintOutputsProjectFormat);
  setStartupBlueprintOutput(project, target, 'money');
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(saved.schemaVersion, 54);
  assert.equal(pageAndBindingFormat(saved), 54);
  const outdated = { ...saved, schemaVersion: 53 as const };
  assert.match(projectContentVersionProblem(outdated)!, /开场流程.*54/);
  assert.equal(withAuthorWorkflowFormat(outdated).schemaVersion, 54);
  assert.deepEqual(saved.gameFlow!.beforeNewGame[0], step);
  setStartupBlueprintOutput(project, { ...target, previousId: 'money' }, undefined);
  assert.ok(!Object.hasOwn(step, 'outputs'));
  assert.equal(project.schemaVersion, 54);
  assert.ok(project.variables.some(item => item.id === 'money'));
  assert.equal(gameFlowStepSchema.safeParse({ ...step, outputs: { '错误标识': 'money' } }).success, false);
});

test('新建同名本局参数时避让已有名称，一次事务不污染原工程，陈旧选择不产生孤立参数', () => {
  const { project, target, step } = fixture();
  const next = mutateProject(project, draft => { setStartupBlueprintOutput(draft, target, '__create__'); });
  assert.equal(step.outputs, undefined);
  assert.equal(next.variables.length, project.variables.length + 1);
  const variable = next.variables.at(-1)!;
  assert.deepEqual(variable, { id: variable.id, name: '开局金币 2', type: 'number', initial: 0, persistent: false, parameterSetId: storyParametersId, resetWithSettings: false, setting: undefined });
  assert.deepEqual(next.gameFlow!.beforeNewGame[0], { ...step, outputs: { coins: variable.id } });
  const snapshot = structuredClone(next);
  assert.throws(() => setStartupBlueprintOutput(next, target, '__create__'), /已变化/);
  assert.deepEqual(next, snapshot);
  assert.throws(() => setStartupBlueprintOutput(project, { ...target, expectedType: 'string' }, '__create__'), /已变化/);
  assert.throws(() => setStartupBlueprintOutput(project, { ...target, graphId: 'removed' }, '__create__'), /已变化/);
  assert.equal(next.variables.length, project.variables.length + 1);
});

test('仅接收类型相同的可写故事参数，排除设置、游戏数据和素材，允许解除失效接收', () => {
  const { project, graph, target, step } = fixture();
  project.variables.push(
    { id: 'bgm', name: '音乐音量', type: 'number', initial: 1, persistent: true, parameterSetId: gameParametersId },
    { id: 'caption', name: '当前台词', type: 'string', initial: '', persistent: false, source: 'dialogue' },
    { id: 'icon', name: '图标', type: 'asset', initial: '', persistent: false, assetKind: 'image' },
  );
  graph.exposedOutputs.push(blueprintPin('portrait', '头像', 'output', 'asset'));
  assert.ok(storyResultParameters(project).every(item => !['caption', 'icon', 'bgm'].includes(item.id)));
  const invalid: Record<string, string>[] = [{ coins: 'missing' }, { coins: 'bgm' }, { coins: 'reward' }, { note: 'caption' }, { portrait: 'icon' }, { coins: 'money', bonus: 'money' }];
  for (const outputs of invalid) {
    assert.ok(blueprintOutputProblem(project, graph, outputs));
  }
  assert.throws(() => setStartupBlueprintOutput(project, target, 'reward'), /类型不同/);
  assert.equal(step.outputs, undefined);
  step.outputs = { deleted: 'missing', bonus: 'money' };
  assert.throws(() => setStartupBlueprintOutput(project, target, 'money'), /同一个/);
  setStartupBlueprintOutput(project, { ...target, outputId: 'deleted', expectedType: undefined, previousId: 'missing' }, undefined);
  assert.deepEqual(step.outputs, { bonus: 'money' });
});

test('结果引用按蓝图限定作用域，变量重映射沿用写入标记，使用中的输出可改名但不能移除或改类型', () => {
  const { project, graph, target, step } = fixture();
  const other = createBlueprintGraph('function', '另一个开局');
  other.exposedOutputs = structuredClone(graph.exposedOutputs);
  addProjectGraphs(project, other);
  setStartupBlueprintOutput(project, target, 'money');
  const output = { kind: 'graphOutput', owner: { kind: 'graph', id: graph.id }, id: 'coins' } as const;
  assert.deepEqual(scopedReferenceUses(project, output).map(item => item.path), [['gameFlow', 'beforeNewGame', 0, 'outputs', 'coins']]);
  assert.equal(scopedReferenceUses(project, { kind: 'variable', id: 'money' })[0].writes, true);
  const remapped = rewriteScopedProjectIdentity(rewriteScopedProjectIdentity(project, output, 'gold'), { kind: 'variable', id: 'money' }, 'wallet');
  assert.deepEqual(remapped.gameFlow!.beforeNewGame[0], { ...step, outputs: { gold: 'wallet' } });
  const remove = { kind: 'remove', direction: 'output', pinId: 'coins' } as const;
  assert.doesNotThrow(() => inspectBlueprintInterfaceChange(project, other.id, remove));
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, remove), /新游戏前.*开局金币.*解除接收/);
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, { ...remove, kind: 'update', patch: { dataType: 'boolean', defaultValue: false } }), /解除接收/);
  applyBlueprintInterfaceChange(project, graph.id, { ...remove, kind: 'update', patch: { name: '起始现金' } });
  assert.deepEqual(blueprintUsages(project, graph.id)[0].outputs, { coins: 'money' });
  setStartupBlueprintOutput(project, { ...target, previousId: 'money' }, undefined);
  assert.doesNotThrow(() => inspectBlueprintInterfaceChange(project, graph.id, remove));
});

test('参数使用位置包含两个接收节点，替换同步两处，不能删除、改类型或移入设置后留下失效接收', () => {
  const { project, graph, step, target } = fixture();
  setStartupBlueprintOutput(project, target, 'money');
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'blueprint', graphId: graph.id, outputs: { coins: 'money', bonus: 'best' } });
  project.variables.push({ id: 'balance', name: '余额', type: 'number', initial: 0, persistent: false },
    { id: 'volume', name: '音量', type: 'number', initial: 1, persistent: true, parameterSetId: gameParametersId });
  const usages = parameterUsages(project, 'money');
  assert.deepEqual(usages.map(usage => usage.location), [
    { kind: 'gameFlow', phase: 'beforeTitle', stepId: 'intro' }, { kind: 'gameFlow', phase: 'beforeNewGame', stepId: step.id },
  ]);
  assert.match(usages[0].label, /标题前流程.*计算初始资源.*开局金币/);
  const choices = parameterReplacements(project, project.variables.find(item => item.id === 'money')!);
  assert.ok(choices.some(item => item.id === 'balance'));
  assert.ok(choices.every(item => !['volume', 'best', 'reward'].includes(item.id)));
  const before = structuredClone(project);
  assert.throws(() => changeParameterKind(project, 'money', 'string'), /解除接收/);
  assert.throws(() => moveParameter(project, 'money', gameParametersId), /解除接收/);
  for (const invalid of [undefined, 'best', 'volume']) assert.throws(() => removeParameter(project, 'money', invalid), /解除接收/);
  assert.deepEqual(project, before);
  const updated = mutateProject(project, draft => removeParameter(draft, 'money', 'balance'));
  assert.equal(parameterUsages(updated, 'money').length, 0);
  assert.equal(parameterUsages(updated, 'balance').length, 2);
  assert.equal(updated.variables.some(item => item.id === 'money'), false);
  assert.deepEqual(step.outputs, { coins: 'money' });
});

test('两条路线独立传参和接收，保留零、否、空文字默认值，无默认值的结果不补零', () => {
  const { project, graph, step, target } = fixture();
  setStartupBlueprintOutput(project, target, 'money');
  step.outputs = { ...step.outputs, gift: 'reward', note: 'name_tag' };
  addGameFlowStep(project, 'beforeTitle', { id: 'award', kind: 'blueprint', graphId: graph.id, inputs: { level: 8 }, outputs: { coins: 'best' } });
  const { book, diagnostics } = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'startup_outputs');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.startup?.beforeTitle, [{ id: 'award', kind: 'blueprint', blueprintId: graph.id, inputs: { level: 8 }, outputs: { coins: 'best' }, allowSkip: false }]);
  assert.deepEqual(book.startup?.beforeNewGame, [{ id: 'compute', kind: 'blueprint', blueprintId: graph.id, inputs: { level: 3 }, outputs: { coins: 'money', gift: 'reward', note: 'name_tag' }, allowSkip: false }]);
  assert.deepEqual(book.programs[graph.id].outputDefaults, { coins: 0, gift: false, note: '' });
});

test('接收错误定位到开场步骤，跳过标题前、直达剧情或未接线的步骤不阻断试玩', () => {
  const { project, graph } = fixture();
  addGameFlowStep(project, 'beforeTitle', { id: 'wrong', kind: 'blueprint', graphId: graph.id, outputs: { coins: 'reward' } });
  createGameFlowStep(project, { id: 'unused', kind: 'blueprint', graphId: graph.id, outputs: { gone: 'missing' } });
  const location = { phase: 'beforeTitle', stepId: 'wrong' };
  assert.deepEqual(gameFlowDiagnostics(project).find(item => item.message.includes('类型不同'))?.gameFlow, location);
  const invalid = compileGodotStory(project, { flowStart: 'launch' }, 'invalid');
  assert.deepEqual(invalid.diagnostics.map(item => item.gameFlow), [location]);
  assert.match(invalid.diagnostics[0].message, /开局金币.*首次奖励/);
  for (const flowStart of ['title', 'newGame'] as const) {
    const preview = compileGodotStory(project, { flowStart }, flowStart);
    assert.deepEqual(preview.diagnostics, []);
    assert.deepEqual(preview.book.startup?.beforeTitle, []);
  }
  const direct = compileGodotStory(project, { entryId: project.entryId }, 'direct');
  assert.deepEqual(direct.diagnostics, []);
  assert.equal(direct.book.startup, undefined);
});
