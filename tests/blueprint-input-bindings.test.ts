import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { blueprintCapabilitySummary } from '../src/core/blueprint-capabilities';
import { blueprintInputBindingProblem, setBlueprintInputSource } from '../src/core/blueprint-input-bindings';
import { createBlueprintInputReader } from '../src/core/blueprint-input-reader';
import { applyBlueprintInterfaceChange, inspectBlueprintInterfaceChange } from '../src/core/blueprint-interface';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { gameFlowDiagnostics } from '../src/core/game-flow';
import { addGameFlowStep, createGameFlowStep } from '../src/core/game-flow-graph';
import { gameFlowStepSchema } from '../src/core/game-flow-schema';
import { actionSchema, createProject, projectSchema, type Project, type StageAction } from '../src/core/model';
import { gameParametersId, moveParameter } from '../src/core/parameter-sets';
import { changeParameterKind, parameterReplacements, parameterUsages, removeParameter } from '../src/core/parameter-usages';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { pageAndBindingFormat, projectContentVersionProblem, withAuthorWorkflowFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { currentScriptText } from '../src/core/script-text';
import { expandStageActions } from '../src/core/stage-action-expansion';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function firstPassage(project: Project) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  return passage;
}

function fixture() {
  const project = createProject('传入参数 · 计算奖励');
  const graph = createBlueprintGraph('function', '结算');
  graph.exposedInputs = [blueprintPin('current', '当前金币', 'input', 'number', 50), blueprintPin('extra', '额外奖励', 'input', 'number', 5)];
  graph.exposedOutputs = [blueprintPin('total', '合计', 'output', 'number', -1)];
  const amount = createBlueprintInputReader(graph.exposedInputs[0]);
  const extra = createBlueprintInputReader(graph.exposedInputs[1]);
  const addition = blueprintNodeDefaults('math');
  addition.properties.operation = 'add';
  const write = blueprintNodeDefaults('setOutput');
  write.properties.outputId = 'total';
  write.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  graph.nodes.push(amount, extra, addition, write);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, amount.id, 'value', addition.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(graph, extra.id, 'value', addition.id, 'b'), undefined);
  assert.equal(connectBlueprintPins(graph, addition.id, 'result', write.id, 'value'), undefined);
  project.blueprints.push(graph);
  project.variables.push(
    { id: 'coins', name: '金币', type: 'number', initial: 0, persistent: false },
    { id: 'points', name: '积分', type: 'number', initial: 9, persistent: true },
    { id: 'volume', name: '声音', type: 'number', initial: 1, persistent: true, parameterSetId: gameParametersId },
    { id: 'enabled', name: '活动中', type: 'boolean', initial: false, persistent: false },
    { id: 'label', name: '备注', type: 'string', initial: '', persistent: false },
  );
  const passage = firstPassage(project), line = passage.lines[0];
  const call: Extract<StageAction, { kind: 'blueprint' }> = { kind: 'blueprint', blueprintId: graph.id, inputs: { extra: 2 } };
  line.actions = [call];
  line.text = '奖励已结算。';
  return { project, graph, passage, line, call };
}

test('首次绑定才升级工程格式 56，替换固定值只影响一个输入，拒绝无效选择不改原件', () => {
  const { project, graph, call } = fixture();
  project.schemaVersion = 55;
  call.inputs!.current = 42;
  call.inputBindings = {};
  call.outputs = { total: 'coins' };
  assert.equal(pageAndBindingFormat(project), 55);
  const before = structuredClone(project);
  for (const source of ['volume', 'enabled', 'missing']) assert.throws(() => setBlueprintInputSource(project, call, 'current', source));
  assert.throws(() => setBlueprintInputSource(project, call, 'gone', 'coins'), /没有输入/);
  assert.deepEqual(project, before);
  setBlueprintInputSource(project, call, 'current', 'coins');
  assert.deepEqual(call, { kind: 'blueprint', blueprintId: graph.id, inputs: { extra: 2 }, inputBindings: { current: 'coins' }, outputs: { total: 'coins' } });
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(saved.schemaVersion, 56);
  assert.equal(pageAndBindingFormat(saved), 56);
  const old = { ...saved, schemaVersion: 55 as const };
  assert.match(projectContentVersionProblem(old)!, /故事参数.*56/);
  assert.equal(withAuthorWorkflowFormat(old).schemaVersion, 56);
  setBlueprintInputSource(project, call, 'current');
  assert.ok(!Object.hasOwn(call, 'inputBindings'));
  assert.deepEqual(call.inputs, { extra: 2 });
  assert.equal(project.schemaVersion, 56);
  const tooMany = Object.fromEntries(Array.from({ length: 129 }, (_item, index) => ['input_' + index, 'coins']));
  assert.equal(actionSchema.safeParse({ ...call, inputBindings: tooMany }).success, false);
  assert.equal(gameFlowStepSchema.safeParse({ kind: 'blueprint', id: 'intro', graphId: graph.id, inputBindings: tooMany }).success, false);
});

test('同一蓝图连续调用读取上一次结果，允许同参数读写，入参不反写到调用原件', () => {
  const { project, passage, line, call } = fixture();
  setBlueprintInputSource(project, call, 'current', 'coins');
  call.outputs = { total: 'coins' };
  const again = { ...call, inputBindings: { current: 'coins', extra: 'coins' }, inputs: undefined, outputs: { total: 'points' } };
  line.actions.push(again);
  const initial = structuredClone(line.actions);
  const context = previewActionContext(project);
  expandPreviewActions(project, line.actions, context);
  assert.equal(context.incomplete, false);
  assert.equal(context.variables.coins, 2);
  assert.equal(context.variables.points, 4);
  context.variables.coins = 12;
  expandPreviewActions(project, line.actions, context);
  assert.equal(context.variables.coins, 14);
  assert.equal(context.variables.points, 28);
  assert.deepEqual(line.actions, initial);
  const { book, diagnostics } = compileGodotStory(project, { entryId: passage.id }, 'repeat');
  assert.deepEqual(diagnostics, []);
  const calls = book.nodes[passage.id]!.lines![0].actions;
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), JSON.parse(JSON.stringify(initial)));
  assert.ok(calls[0] && 'inputBindings' in calls[0]);
  assert.notEqual(calls[0].inputBindings, call.inputBindings);
});

test('开场绑定覆盖缺省和必填值，保留普通固定参数，跳过未到达的坏节点', () => {
  const { project, graph } = fixture();
  delete graph.exposedInputs[0].defaultValue;
  graph.exposedInputs[0].required = true;
  const step = addGameFlowStep(project, 'beforeNewGame', { id: 'award', kind: 'blueprint', graphId: graph.id, inputs: { extra: 0 } });
  assert.ok(step.kind === 'blueprint');
  setBlueprintInputSource(project, step, 'current', 'points');
  step.outputs = { total: 'points' };
  assert.equal(pageAndBindingFormat(project), 56);
  assert.deepEqual(gameFlowDiagnostics(project), []);
  const result = compileGodotStory(project, { flowStart: 'newGame' }, 'startup');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.book.startup?.beforeNewGame, [{ id: step.id, kind: 'blueprint', blueprintId: graph.id, inputs: { extra: 0 }, inputBindings: { current: 'points' }, outputs: step.outputs, allowSkip: false }]);
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'blueprint', graphId: graph.id, inputBindings: { current: 'enabled' } });
  createGameFlowStep(project, { id: 'unused', kind: 'blueprint', graphId: graph.id, inputBindings: { gone: 'coins' } });
  const bad = compileGodotStory(project, { flowStart: 'launch' }, 'intro');
  assert.deepEqual(bad.diagnostics.map(issue => issue.gameFlow), [{ phase: 'beforeTitle', stepId: 'intro' }]);
  assert.match(bad.diagnostics[0].message, /类型不同/);
  assert.deepEqual(compileGodotStory(project, { flowStart: 'newGame' }, 'direct').diagnostics, []);
});

test('动态来源不能用默认值裁剪开场能力分析，运行时可能执行的另一分支也需检查', () => {
  const { project } = fixture();
  const graph = createBlueprintGraph('function', '判断是否显示对白');
  const pin = blueprintPin('say', '播放台词', 'input', 'boolean', false);
  graph.exposedInputs = [pin];
  const read = createBlueprintInputReader(pin), branch = blueprintNodeDefaults('branch'), dialogue = blueprintNodeDefaults('startDialogue');
  graph.nodes.push(read, branch, dialogue);
  project.blueprints.push(graph);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', branch.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', branch.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'true', dialogue.id, 'exec_in'), undefined);
  const inputBindings = { say: 'enabled' };
  assert.ok(!blueprintCapabilitySummary(project, graph).required.includes('dialogue'));
  assert.ok(blueprintCapabilitySummary(project, graph, undefined, inputBindings).required.includes('dialogue'));
  addGameFlowStep(project, 'beforeNewGame', { id: 'choose', kind: 'blueprint', graphId: graph.id, inputBindings });
  assert.ok(gameFlowDiagnostics(project).some(issue => issue.gameFlow?.stepId === 'choose'));
  assert.ok(compileGodotStory(project, { flowStart: 'newGame' }, 'guard').diagnostics.some(issue => issue.gameFlow?.stepId === 'choose'));
});

test('同名输入按所属蓝图限定，绑定后保护接口，参数替换同步到剧情和开场且不混淆读写位置', () => {
  const { project, graph, passage, line, call } = fixture();
  const other = createBlueprintGraph('function', '另一个奖励');
  other.exposedInputs = structuredClone(graph.exposedInputs);
  project.blueprints.push(other);
  setBlueprintInputSource(project, call, 'current', 'coins');
  call.outputs = { total: 'coins' };
  const step = addGameFlowStep(project, 'beforeTitle', { id: 'welcome', kind: 'blueprint', graphId: graph.id, inputBindings: { current: 'coins' } });
  const input = { kind: 'graphInput', id: 'current', owner: { kind: 'graph', id: graph.id } } as const;
  const paths = scopedReferenceUses(project, input).map(item => item.path);
  assert.ok(paths.some(path => path.join('.') === 'gameFlow.beforeTitle.steps.0.inputBindings.current'));
  assert.ok(paths.some(path => path.join('.') === 'nodes.' + project.nodes.indexOf(passage) + '.lines.0.actions.0.inputBindings.current'));
  const references = scopedReferenceUses(project, { kind: 'variable', id: 'coins' });
  assert.equal(references.filter(item => !item.writes).length, 2);
  assert.equal(references.filter(item => item.writes).length, 1);
  const remapped = rewriteScopedProjectIdentity(rewriteScopedProjectIdentity(project, input, 'balance'), { kind: 'variable', id: 'coins' }, 'cash');
  assert.deepEqual(firstPassage(remapped).lines[0].actions[0], { ...call, inputBindings: { balance: 'cash' }, outputs: { total: 'cash' } });
  assert.deepEqual(remapped.gameFlow!.beforeTitle.steps[0], { ...step, inputBindings: { balance: 'cash' } });
  const change = { kind: 'remove', direction: 'input', pinId: 'current' } as const;
  assert.doesNotThrow(() => inspectBlueprintInterfaceChange(project, other.id, change));
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, change), /第 1 行.*当前金币.*解除输入绑定/);
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, { ...change, kind: 'update', patch: { dataType: 'boolean', defaultValue: false } }), /解除输入绑定/);
  applyBlueprintInterfaceChange(project, graph.id, { ...change, kind: 'update', patch: { name: '钱包余额' } });
  assert.deepEqual(blueprintUsages(project, graph.id).map(use => use.linkedInputs), [['current'], ['current']]);
  project.scriptText = currentScriptText(projectToText(project));
  const uses = parameterUsages(project, 'coins');
  assert.equal(uses.length, 3);
  assert.ok(uses.some(use => use.location.kind === 'story' && use.location.lineId === line.id && use.label.includes('传入「钱包余额」')));
  assert.ok(uses.some(use => use.label.includes('接收「合计」')));
  const replaced = mutateProject(project, draft => removeParameter(draft, 'coins', 'points'));
  assert.equal(parameterUsages(replaced, 'coins').length, 0);
  assert.equal(parameterUsages(replaced, 'points').length, 3);
  assert.deepEqual(firstPassage(replaced).lines[0].actions[0], { ...call, inputBindings: { current: 'points' }, outputs: { total: 'points' } });
  assert.deepEqual(replaced.gameFlow!.beforeTitle.steps[0], { ...step, inputBindings: { current: 'points' } });
  assert.deepEqual(applyTextScript(replaced, replaced.scriptText!.content).issues, []);
  setBlueprintInputSource(project, call, 'current');
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, change), /标题前.*钱包余额.*解除输入绑定/);
});

test('仅作为来源也保护类型和分组，多个输入可共享同一参数，复杂演出快照同步替换', () => {
  const { project, call } = fixture();
  setBlueprintInputSource(project, call, 'current', 'coins');
  setBlueprintInputSource(project, call, 'extra', 'points');
  call.actorTransitions = {};
  const source = projectToText(project);
  assert.match(source, /@演出实例/);
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const choices = parameterReplacements(project, project.variables.find(item => item.id === 'coins')!);
  assert.ok(choices.some(item => item.id === 'points'));
  assert.ok(!choices.some(item => item.id === 'volume'));
  assert.throws(() => moveParameter(project, 'coins', gameParametersId), /解除输入绑定/);
  assert.throws(() => changeParameterKind(project, 'coins', 'string'), /解除输入绑定/);
  assert.throws(() => removeParameter(project, 'coins'), /解除输入绑定/);
  assert.throws(() => removeParameter(project, 'coins', 'volume'), /解除输入绑定/);
  removeParameter(parsed.project, 'coins', 'points');
  const reapplied = applyTextScript(parsed.project, source);
  assert.deepEqual(reapplied.issues, []);
  assert.deepEqual(firstPassage(reapplied.project).lines[0].actions[0], { ...call, inputBindings: { current: 'points', extra: 'points' } });
});

test('输入错误精确到句，动态值不可用时不执行蓝图或写回，嵌套演出不能偷读参数', () => {
  const { project, graph, passage, line, call } = fixture();
  call.outputs = { total: 'points' };
  for (const inputBindings of [{ gone: 'coins' }, { current: 'enabled' }, { current: 'volume' }, { current: 'missing' }, { extra: 'coins' }] as Record<string, string>[]) {
    call.inputBindings = inputBindings;
    const problem = blueprintInputBindingProblem(project, graph, call.inputs, inputBindings);
    assert.ok(problem);
    const atLine = (issue: { nodeId?: string; lineId?: string; message: string }) => issue.nodeId === passage.id && issue.lineId === line.id && issue.message.includes(problem);
    assert.ok(validateProject(project).some(atLine), problem);
    assert.ok(compileGodotStory(project, { entryId: passage.id }, 'invalid').diagnostics.some(atLine), problem);
    const context = previewActionContext(project);
    expandPreviewActions(project, [call], context);
    assert.ok(context.incomplete);
    assert.equal(context.variables.points, 9);
  }
  call.inputBindings = { current: 'coins' };
  for (const value of [NaN, '0', false, undefined]) {
    const context = previewActionContext(project);
    if (value === undefined) delete context.variables.coins;
    else context.variables.coins = value;
    expandPreviewActions(project, [call], context);
    assert.ok(context.incomplete);
    assert.equal(context.variables.points, 9);
  }
  delete call.outputs;
  project.effects.push({ id: 'nested', name: '嵌套演出', commands: [], actions: [call] });
  assert.match(expandStageActions(project, [{ kind: 'effect', effectId: 'nested' }]).problems[0], /主指令/);
  const sheet = { kind: 'linePerformance', id: 'show', name: '时间轴', waitForEnd: true,
    tracks: [{ id: 'track', kind: 'command', name: '演出' }], cues: [{ id: 'cue', trackId: 'track', at: 0, action: call }] };
  assert.equal(actionSchema.safeParse(sheet).success, false);
});

test('Godot 把绑定的镜头缩放编译为运行时字段，不能固化为蓝图默认值', () => {
  const { project, passage, line } = fixture();
  const graph = blueprintFromPerformance(project, [{ kind: 'camera', x: 0, y: 0, zoom: 1, rotation: 0, duration: 1, easing: 'linear', wait: true }], '镜头缩放');
  exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.pinId === 'zoom')!]);
  project.blueprints.push(graph);
  line.actions = [{ kind: 'blueprint', blueprintId: graph.id, inputBindings: { [graph.exposedInputs[0].id]: 'points' } }];
  const { book, diagnostics } = compileGodotStory(project, { entryId: passage.id }, 'camera');
  assert.deepEqual(diagnostics, []);
  const variants = Object.values(book.stageActions).flat();
  assert.equal(variants.length, 1);
  assert.deepEqual(variants[0].runtime, ['zoom']);
  assert.equal(Object.hasOwn(variants[0].values, 'zoom'), false);
});
