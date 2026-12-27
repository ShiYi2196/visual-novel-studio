import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, performanceFromText } from '../src/core/blueprint-authoring';
import { inspectBlueprintInterfaceChange } from '../src/core/blueprint-interface';
import { setStoryBlueprintOutput } from '../src/core/blueprint-results';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { actionSchema, createProject, projectSchema, type Project, type StageAction } from '../src/core/model';
import { gameParametersId, moveParameter } from '../src/core/parameter-sets';
import { changeParameterKind, parameterReplacements, parameterUsages, removeParameter, renameParameter } from '../src/core/parameter-usages';
import { performanceWorkspaceDraft } from '../src/core/performance-workspace';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { pageAndBindingFormat, projectContentVersionProblem, withAuthorWorkflowFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { addProjectGraphs } from '../src/core/project-resources';
import { applyQuickPerformancePlan, planQuickPerformance } from '../src/core/quick-performance';
import { currentScriptText } from '../src/core/script-text';
import { expandStageActions } from '../src/core/stage-action-expansion';
import { applyTextScript, linePerformanceText, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function passageOf(project: Project) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  return passage;
}

function fixture() {
  const project = createProject('剧情接收结果');
  const passage = passageOf(project), line = passage.lines[0];
  const graph = createBlueprintGraph('function', '计算奖励');
  graph.id = 'award';
  graph.exposedOutputs = [
    blueprintPin('coins', '金币', 'output', 'number', 0), blueprintPin('bonus', '额外金币', 'output', 'number'),
    blueprintPin('gift', '获得奖励', 'output', 'boolean', false), blueprintPin('note', '称号', 'output', 'string', ''),
  ];
  addProjectGraphs(project, graph);
  project.variables.push(
    { id: 'money', name: '持有金币', type: 'number', initial: 10, persistent: false },
    { id: 'score', name: '积分', type: 'number', initial: 12, persistent: true },
    { id: 'wallet', name: '钱包', type: 'number', initial: 5, persistent: false },
    { id: 'earned', name: '已领奖', type: 'boolean', initial: true, persistent: false },
    { id: 'tag', name: '本局称号', type: 'string', initial: '新人', persistent: false },
  );
  const action: Extract<StageAction, { kind: 'blueprint' }> = { kind: 'blueprint', blueprintId: graph.id };
  line.text = '结算完毕。';
  line.actions = [action];
  const target = () => ({ nodeId: passage.id, lineId: line.id, index: 0, expected: structuredClone(action), graphId: graph.id,
    outputId: 'coins', expectedType: 'number' as const, previousId: action.outputs?.coins });
  const rows = () => linePerformanceText(project, passage, line);
  const compile = () => compileGodotStory(project, { entryId: passage.id }, randomUUID());
  return { project, passage, line, graph, action, target, rows, compile };
}

test('本句接收首次绑定要求格式 55，解除不删除参数，旧选择不能写到另一条指令', () => {
  const { project, action, target } = fixture();
  project.schemaVersion = 54;
  action.outputs = {};
  assert.ok(pageAndBindingFormat(project) < 55);
  const initial = target();
  const updated = mutateProject(project, draft => { setStoryBlueprintOutput(draft, initial, '__create__'); });
  assert.equal(project.variables.length + 1, updated.variables.length);
  assert.equal(updated.schemaVersion, 55);
  const variable = updated.variables.at(-1)!;
  assert.equal(variable.type, 'number');
  assert.equal(variable.persistent, false);
  assert.deepEqual(passageOf(updated).lines[0].actions, [{ ...action, outputs: { coins: variable.id } }]);
  setStoryBlueprintOutput(project, initial, 'money');
  const snapshot = structuredClone(project);
  assert.throws(() => setStoryBlueprintOutput(project, initial, '__create__'), /已变化/);
  assert.deepEqual(project, snapshot);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(pageAndBindingFormat(saved), 55);
  const outdated = { ...saved, schemaVersion: 54 as const };
  assert.match(projectContentVersionProblem(outdated)!, /剧情演出.*55/);
  assert.equal(withAuthorWorkflowFormat(outdated).schemaVersion, 55);
  setStoryBlueprintOutput(project, target(), undefined);
  assert.equal(Object.hasOwn(action, 'outputs'), false);
  assert.equal(project.schemaVersion, 55);
  assert.ok(project.variables.some(item => item.id === 'money'));
});

test('同一蓝图在台词和独立演出分别接收，预演按调用写入零、关和空串，未赋值保留原值', () => {
  const { project, passage, line, action, graph, compile } = fixture();
  action.outputs = { coins: 'money', bonus: 'score', gift: 'earned', note: 'tag' };
  const second = { ...action, outputs: { coins: 'wallet' } };
  passage.lines.push({ ...line, id: 'next', text: '', silent: true, actions: [second] });
  const context = previewActionContext(project);
  const expected = { ...context.variables, money: 0, earned: false, tag: '' };
  expandPreviewActions(project, line.actions, context);
  assert.equal(context.incomplete, false);
  assert.deepEqual(context.variables, expected);
  expandPreviewActions(project, [second], context);
  assert.deepEqual(context.variables, { ...expected, wallet: 0 });
  const { book, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.programs[graph.id].outputDefaults, { coins: 0, gift: false, note: '' });
  const calls = book.nodes[passage.id]!.lines!.flatMap(item => item.actions);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [action, second]);
  assert.ok(calls[0] && 'outputs' in calls[0]);
  assert.notEqual(calls[0].outputs, action.outputs);
  assert.deepEqual(blueprintUsages(project, graph.id).map(use => use.outputs), [action.outputs, second.outputs]);
});

test('运行写入覆盖默认值，预演只提交一批结果，拒绝写入时不退化成逐项修改', () => {
  const { project, graph, action } = fixture();
  const writer = blueprintNodeDefaults('setOutput');
  writer.properties = { outputId: 'coins', value: 42 };
  writer.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  graph.nodes.push(writer);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', writer.id, 'exec_in'), undefined);
  action.outputs = { coins: 'money', gift: 'earned', bonus: 'score' };
  const context = previewActionContext(project);
  const previous = { ...context.variables };
  const batches: unknown[] = [];
  context.setParameters = changes => { batches.push(changes); return false; };
  context.setParameter = () => assert.fail('不可逐项写入');
  expandPreviewActions(project, [action], context);
  assert.deepEqual(batches, [{ money: 42, earned: false }]);
  assert.equal(context.incomplete, true);
  assert.deepEqual(context.variables, previous);
});

test('失效输出、类型冲突和重复目标都定位到本句，编译与预演均不部分写回', () => {
  const { project, passage, line, action, compile, target } = fixture();
  assert.throws(() => setStoryBlueprintOutput(project, target(), 'earned'), /类型不同/);
  for (const invalid of [{ gone: 'score' }, { bonus: 'missing' }, { bonus: 'money' }, { gift: 'score' }] as Record<string, string>[]) {
    action.outputs = { coins: 'money', ...invalid };
    const atLine = (issue: { nodeId?: string; lineId?: string }) => issue.nodeId === passage.id && issue.lineId === line.id;
    assert.ok(validateProject(project).some(atLine));
    assert.ok(compile().diagnostics.some(atLine));
    const context = previewActionContext(project);
    expandPreviewActions(project, [action], context);
    assert.ok(context.incomplete);
    assert.equal(context.variables.money, 10);
  }
  action.outputs = { gone: 'money' };
  setStoryBlueprintOutput(project, { ...target(), outputId: 'gone', expectedType: undefined, previousId: 'money' }, undefined);
  assert.equal(action.outputs, undefined);
});

test('公开输出归属被调图，保护删除和改型，参数替换排除同次调用已占用的接收者', () => {
  const { project, graph, action, passage, line } = fixture();
  action.outputs = { coins: 'money', bonus: 'score' };
  const output = { kind: 'graphOutput', owner: { kind: 'graph', id: graph.id }, id: 'coins' } as const;
  assert.deepEqual(scopedReferenceUses(project, output).map(item => item.path), [['nodes', project.nodes.indexOf(passage), 'lines', 0, 'actions', 0, 'outputs', 'coins']]);
  assert.equal(scopedReferenceUses(project, { kind: 'variable', id: 'money' })[0].writes, true);
  const remapped = rewriteScopedProjectIdentity(rewriteScopedProjectIdentity(project, output, 'gold'), { kind: 'variable', id: 'money' }, 'purse');
  assert.deepEqual(passageOf(remapped).lines[0].actions[0], { ...action, outputs: { gold: 'purse', bonus: 'score' } });
  const remove = { kind: 'remove', direction: 'output', pinId: 'coins' } as const;
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, remove), /第 1 行.*金币.*解除接收/);
  assert.throws(() => inspectBlueprintInterfaceChange(project, graph.id, { ...remove, kind: 'update', patch: { dataType: 'boolean', defaultValue: false } }), /解除接收/);
  project.scriptText = currentScriptText(projectToText(project));
  assert.deepEqual(parameterUsages(project, 'money').map(use => use.location), [{ kind: 'story', nodeId: passage.id, lineId: line.id, actionIndex: 0 }]);
  const choices = parameterReplacements(project, project.variables.find(item => item.id === 'money')!);
  assert.ok(choices.some(item => item.id === 'wallet'));
  assert.ok(!choices.some(item => item.id === 'score'));
  assert.throws(() => moveParameter(project, 'money', gameParametersId), /接收/);
  assert.throws(() => changeParameterKind(project, 'money', 'boolean'), /接收/);
  for (const invalid of [undefined, 'score']) assert.throws(() => removeParameter(project, 'money', invalid), /解除接收/);
  assert.throws(() => removeParameter(project, 'money', 'earned'), /同类型/);
  const updated = mutateProject(project, draft => removeParameter(draft, 'money', 'wallet'));
  assert.deepEqual(passageOf(updated).lines[0].actions, [{ ...action, outputs: { coins: 'wallet', bonus: 'score' } }]);
  assert.equal(parameterUsages(updated, 'money').length, 0);
  assert.equal(parameterUsages(updated, 'wallet').length, 1);
  assert.match(updated.scriptText!.content, /金币【coins】=钱包【wallet】/);
});

test('文本保留逐次接收目标和稳定标识，手写名称、改名、额外指令不覆盖前一次调用', () => {
  const { project, line, action, rows } = fixture();
  action.outputs = { coins: 'money', gift: 'earned' };
  line.actions.push({ ...action, outputs: { coins: 'score' } });
  const commands = rows();
  assert.equal(commands.length, 4);
  assert.equal(commands[1], '@接收结果：金币【coins】=持有金币【money】，获得奖励【gift】=已领奖【earned】');
  assert.equal(commands[3], '@接收结果：金币【coins】=积分【score】');
  const text = projectToText(project);
  for (const source of [text, text.replace(commands[1], '@接收结果：金币=持有金币，获得奖励=已领奖')]) {
    const parsed = applyTextScript(project, source);
    assert.deepEqual(parsed.issues, []);
    assert.equal(parsed.project.schemaVersion, 55);
    assert.deepEqual(passageOf(parsed.project).lines[0].actions, line.actions);
  }
  project.scriptText = currentScriptText(text);
  renameParameter(project, 'money', '现有货币');
  assert.match(project.scriptText.content, /金币【coins】=现有货币【money】/);
  assert.deepEqual(applyTextScript(project, project.scriptText.content).issues, []);
  for (const replacement of ['金币=不存在', '金币=已领奖', '金币=现有货币，金币=积分', '额外金币=积分，金币=积分']) {
    const invalid = applyTextScript(project, text.replace(commands[1], '@接收结果：' + replacement));
    assert.ok(invalid.issues.some(issue => issue.message.includes('接收结果')), replacement);
  }
  assert.ok(applyTextScript(project, text.replace(commands[0], '')).issues.some(issue => issue.message.includes('紧接')));
});

test('输出和参数名含标点、注释符也能定位与改名，显式空输入在快照中原样保留', () => {
  const { project, action, graph, rows, line } = fixture();
  action.outputs = { coins: 'money' };
  graph.exposedOutputs[0].name = '金币，赠送=数量';
  const variable = project.variables.find(item => item.id === 'money')!;
  variable.name = '持有，金币//余额';
  assert.equal(rows()[1], '@接收结果："金币，赠送=数量"【coins】="持有，金币//余额"【money】');
  project.scriptText = currentScriptText(projectToText(project));
  assert.equal(parameterUsages(project, 'money').length, 1);
  renameParameter(project, 'money', '余额，今日');
  assert.ok(project.scriptText.content.includes('"金币，赠送=数量"【coins】="余额，今日"【money】'));
  const changed = applyTextScript(project, project.scriptText.content);
  assert.deepEqual(changed.issues, []);
  assert.deepEqual(passageOf(changed.project).lines[0].actions, line.actions);
  action.inputs = {};
  const roundtrip = applyTextScript(project, projectToText(project));
  assert.deepEqual(roundtrip.issues, []);
  assert.deepEqual(passageOf(roundtrip.project).lines[0].actions, line.actions);
});

test('快捷演出批量插入两行蓝图指令，每次接收都紧跟自己的调用', () => {
  const { project, action, passage, line } = fixture();
  line.actions = [];
  passage.lines.push({ ...line, id: 'another', text: '继续结算。', actions: [] });
  const source = projectToText(project);
  const parsed = applyTextScript(project, source);
  action.outputs = { coins: 'money' };
  const plan = planQuickPerformance(parsed.project, source, parsed.sourceMap, { kind: 'all' }, { kind: 'custom', action, includeNarration: true });
  assert.equal(plan.targets.length, 2);
  const result = applyQuickPerformancePlan(parsed.project, plan);
  const edited = applyTextScript(parsed.project, result.source);
  assert.deepEqual(edited.issues, []);
  assert.deepEqual(passageOf(edited.project).lines.map(item => item.actions), [[action], [action]]);
});

test('替换复杂演出的接收者后重读同一份文本，失效绑定有提示且不丢原演出', () => {
  const { project, action, line, rows } = fixture();
  action.actorTransitions = {};
  const plain = rows()[0];
  const misplaced = applyTextScript(project, projectToText(project).replace(plain, plain + '\n@接收结果：金币=持有金币'));
  assert.ok(misplaced.issues.some(issue => issue.message.includes('紧接')));
  action.outputs = { coins: 'money' };
  const source = projectToText(project);
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  removeParameter(parsed.project, 'money', 'wallet');
  const replaced = applyTextScript(parsed.project, source);
  assert.deepEqual(replaced.issues, []);
  assert.deepEqual(passageOf(replaced.project).lines[0].actions, [{ ...action, outputs: { coins: 'wallet' } }]);
  project.variables = project.variables.filter(variable => variable.id !== 'money');
  const broken = applyTextScript(project, source);
  assert.ok(broken.issues.some(issue => issue.message.includes('接收结果')));
  assert.deepEqual(passageOf(broken.project).lines[0].actions, line.actions);
});

test('复杂演出快照不丢接收关系，效果、时间轴和封装不能把接收悄悄改成普通调用', () => {
  const { project, action, rows, graph, line, passage } = fixture();
  action.outputs = { coins: 'money' };
  assert.throws(() => performanceFromText(project, rows().join('\n')), /解除接收/);
  assert.throws(() => blueprintFromPerformance(project, [action]), /解除接收/);
  const target = { nodeId: passage.id, lineId: line.id };
  assert.equal(performanceWorkspaceDraft(project, target).target?.graphId, graph.id);
  action.actorTransitions = {};
  assert.match(rows()[0], /^@演出实例/);
  const parsed = applyTextScript(project, projectToText(project));
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(passageOf(parsed.project).lines[0].actions, line.actions);
  assert.throws(() => performanceFromText(project, rows()[0]), /解除接收/);
  line.actions.push({ kind: 'pause', seconds: 1 });
  assert.throws(() => performanceWorkspaceDraft(project, target), /解除接收/);
  assert.equal(line.actions.length, 2);
  project.effects.push({ id: 'saved', name: '效果', commands: [], actions: [action] });
  assert.match(expandStageActions(project, [{ kind: 'effect', effectId: 'saved' }]).problems[0], /主指令/);
  const sheet = { kind: 'linePerformance', id: 'sheet', name: '演出', waitForEnd: false,
    tracks: [{ id: 'track', name: '指令', kind: 'command' }], cues: [{ id: 'cue', trackId: 'track', at: 0, action }] };
  assert.equal(actionSchema.safeParse(sheet).success, false);
  assert.ok(actionSchema.safeParse({ ...sheet, cues: [{ ...sheet.cues[0], action: { ...action, outputs: undefined } }] }).success);
});
