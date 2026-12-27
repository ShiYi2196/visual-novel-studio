import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPageParts } from '../scripts/lib/default-page-parts';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { connectPageToButton, connectPageToStory, createCustomUiPage, createPageCall, type UiPageCallOptions } from '../src/core/game-flow';
import { createAuthoringProject, projectSchema, uiPageInterfaceVersion, type UiPageInterface } from '../src/core/model';
import { createPageReceivers, newPageReceiver, pageCallVariableMatches, storyPageChoices } from '../src/core/page-call-blueprint';
import { storyParametersId } from '../src/core/parameter-sets';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { blueprintPageOpening, uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { validateProject } from '../src/core/validate';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createAuthoringProject('渡口');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '已到渡口。';
  const page = createCustomUiPage(project, '买票');
  const definition: UiPageInterface = {
    version: uiPageInterfaceVersion,
    inputs: [
      { id: 'count', name: '同行人数', direction: 'input', dataType: 'number', required: true },
      { id: 'place', name: '到站', direction: 'input', dataType: 'string', required: false, defaultValue: '北岸' },
      { id: 'round_trip', name: '往返', direction: 'input', dataType: 'boolean', required: false, defaultValue: true },
    ],
    outputs: [
      { id: 'fare', name: '船费', direction: 'output', dataType: 'number', required: false, defaultValue: 11 },
      { id: 'hint', name: '提示', direction: 'output', dataType: 'string', required: false, defaultValue: '提示默认' },
      { id: 'used', name: '已使用', direction: 'output', dataType: 'boolean', required: false, defaultValue: true },
    ],
  };
  (project.ui.pageInterfaces ??= {})[page.id] = definition;
  project.variables.push(
    { id: 'count', name: '本次人数', type: 'number', initial: 2, persistent: false },
    { id: 'fare', name: '船费', type: 'number', initial: 9, persistent: false },
    { id: 'hint', name: '上次提示', type: 'string', initial: '原提示', persistent: false },
    { id: 'used', name: '是否使用', type: 'boolean', initial: true, persistent: false },
    { id: 'receipt', name: '上次操作', type: 'string', initial: '未买票', persistent: false },
  );
  const close = project.blueprints.find(graph => graph.uiPageId === page.id)!.nodes.find(node => node.type === 'closeUiPage')!;
  Object.assign(close.properties, { result: '已买票', out_fare: 0, out_used: false, out_hint: '' });
  synchronizeBlueprintSignatures(project);
  const options: UiPageCallOptions = {
    inputVariables: { count: 'count' }, inputs: { place: '', round_trip: false },
    outputVariables: { fare: 'fare', used: 'used', hint: 'hint' }, resultVariableId: 'receipt',
  };
  return { project, page, passage, definition, options };
}

test('剧本快捷列表只提供普通页面，新建页面与接入后的蓝图首次查看无需修复', () => {
  const project = createAuthoringProject('脚本插入');
  assert.deepEqual(storyPageChoices(project), []);
  const page = createCustomUiPage(project, '普通页面');
  const game = createCustomUiPage(project, '玩法专用页面');
  const system = createCustomUiPage(project, '标题呈现');
  project.gamePresets = [{ id: 'sample', name: '预设', pageId: game.id }];
  project.ui.systemPageDefaults = { main: system.id };
  assert.deepEqual(storyPageChoices(project).map(item => item.id), [page.id]);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  connectPageToStory(project, page.id, passage.id);
  const before = structuredClone(project);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(project.blueprints, before.blueprints);
});

test('剧情入口保留固定值和公开返回口，实时输入无需调用方重复传参，两个运行时可编译', () => {
  const { project, page, passage, options } = fixture();
  const graph = connectPageToStory(project, page.id, passage.id, passage.lines[0].id, undefined, undefined, options);
  assert.deepEqual(graph.exposedInputs.map(pin => [pin.id, pin.defaultValue]), [['place', ''], ['round_trip', false]]);
  assert.deepEqual(graph.exposedOutputs.map(pin => pin.id), ['result', 'reason', 'fare', 'hint', 'used']);
  const read = graph.nodes.find(node => node.type === 'getVariable')!;
  const open = graph.nodes.find(node => node.type === 'showUiPage')!;
  assert.equal(read.properties.variableId, 'count');
  assert.ok(graph.links.some(link => link.fromNodeId === read.id && link.toNodeId === open.id && link.toPinId === 'arg_count'));
  assert.equal(open.properties.arg_count, undefined);
  assert.equal(graph.nodes.filter(node => node.type === 'setVariable').length, 4);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics } = compileGodotStory(saved, {}, 'ticket');
  assert.deepEqual(diagnostics, []);
  assert.ok(book.programs[graph.id].blocks.some(block => block.statements.some(step => step.kind === 'suspend' && step.suspendKind === 'page')));
  assert.ok(Object.values(book.pageCalls ?? {}).some(call => call.variants.some(item => item.page.pageId === page.id)));
  page.opening = { ...uiPageOpeningPresets.hud.value };
  assert.equal(blueprintPageOpening(project, page.id, open).wait, true);
  assert.equal(blueprintPageOpening(project, page.id, open).lifetime, 'owner');
});

test('按钮每次读取当前参数，完成写入零、空文字和否，取消保留已有值', () => {
  const { project, page, options } = fixture();
  const parent = createCustomUiPage(project, '行程');
  const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
  const launcher = defaultPageParts(parent).closeInput.id;
  const start = click(launcher), finish = click(defaultPageParts(page).closeInput.id);
  connectPageToButton(project, page.id, parent.id, launcher, 'replace', undefined, undefined, undefined, options);
  const before = structuredClone(project);
  const sample = (...events: UiPreviewEvent[]) => {
    const state = previewUiLogic(project, parent.components, parent.id, { count: 4 }, events, { timed: true, trace: true });
    assert.equal(state.exhausted, false);
    assert.equal(state.incomplete, false, JSON.stringify(state.trace?.entries.filter(item => item.kind === 'stop')));
    return state;
  };
  const values = (events: UiPreviewEvent[]) => {
    const { fare, hint, used, receipt } = sample(...events).variables;
    return { fare, hint, used, receipt };
  };
  const pageInputs = (...events: UiPreviewEvent[]) => sample(...events).layers.find(layer => layer.pageId === page.id)?.inputs;
  assert.deepEqual(pageInputs(start), { count: 4, place: '', round_trip: false });
  const cancel: UiPreviewEvent = { kind: 'key', key: 'K_ESCAPE' };
  assert.deepEqual(values([start, cancel]), { fare: 9, hint: '原提示', used: true, receipt: '未买票' });
  const success = { fare: 0, hint: '', used: false, receipt: '已买票' };
  assert.deepEqual(values([start, finish]), success);
  const again: UiPreviewEvent[] = [start, finish, { kind: 'parameter', id: 'count', value: 7 }, start];
  assert.equal(pageInputs(...again)?.count, 7);
  assert.deepEqual(values([...again, cancel]), success);
  assert.deepEqual(project, before);
});

test('拒绝重复、失效、只读、类型错配、未等待及缺少必填输入，失败不写入工程', () => {
  const { project, page, passage, options } = fixture();
  project.variables.push({ id: 'speaker', name: '说话人', type: 'string', initial: '', source: 'speaker', persistent: false });
  const before = structuredClone(project);
  const invalid: [UiPageCallOptions, RegExp][] = [
    [{ inputVariables: {} }, /缺少页面输入/],
    [{ inputs: { count: 3 } }, /只能选择/],
    [{ inputVariables: { count: '' } }, /选择有效/],
    [{ inputVariables: { missing: 'count' } }, /页面输入已变更/],
    [{ inputVariables: { count: 'hint' } }, /同类型/],
    [{ outputVariables: { old: 'fare' } }, /页面结果已变更/],
    [{ outputVariables: { fare: 'missing' } }, /选择有效/],
    [{ outputVariables: { fare: 'used' } }, /同类型/],
    [{ resultVariableId: 'speaker' }, /同类型/],
    [{ resultVariableId: 'hint' }, /多个结果/],
    [{ opening: { wait: false } }, /需要使用覆盖层/],
    [{ opening: { presentation: 'overlay', wait: false } }, /需要等待/],
  ];
  for (const [patch, problem] of invalid) {
    assert.throws(() => connectPageToStory(project, page.id, passage.id, undefined, undefined, undefined, { ...options, ...patch }), problem);
    assert.deepEqual(project, before);
  }
  assert.equal(pageCallVariableMatches({ ...project.variables[0], type: 'asset' }, 'asset'), false);
  assert.equal(pageCallVariableMatches({ ...project.variables[0], type: 'number', persistent: true }, 'number'), true);
});

test('输入输出标识同名或与关闭口同名时，公开口独立，内部线仍指向页面原标识', () => {
  const { project, page, definition } = fixture();
  definition.inputs[0].id = 'result';
  definition.outputs[0].id = 'reason';
  definition.outputs[1].id = 'place';
  const graph = createPageCall(project, page.id, undefined, undefined, { inputs: { result: 0 } });
  const ids = [...graph.exposedInputs, ...graph.exposedOutputs].map(pin => pin.id);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(graph.exposedInputs[0].defaultValue, 0);
  const open = graph.nodes.find(node => node.type === 'showUiPage')!;
  for (const pin of ['result', 'reason', 'out_reason', 'out_place']) assert.ok(graph.links.some(link => link.fromNodeId === open.id && link.fromPinId === pin));
  assert.ok(graph.links.some(link => link.toNodeId === open.id && link.toPinId === 'arg_result'));
  assert.ok(!graph.nodes.some(node => node.type === 'branch' || node.type === 'setVariable'));
});

test('在同一条历史内新建接收参数、入口和剧情调用，失败回滚，撤销与重做还原相同标识', () => {
  const { project, page, passage, options } = fixture();
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const save = (valid: boolean) => history.commitUi('添加页面使用位置', draft => {
    const receivers = createPageReceivers(draft, page.id, { fare: newPageReceiver, used: newPageReceiver }, newPageReceiver);
    connectPageToStory(draft, page.id, passage.id, undefined, undefined, undefined, { ...options, ...receivers, opening: valid ? { wait: true } : { presentation: 'overlay', wait: false } });
  }, { separate: true, storyEdit: 'performance' });
  assert.throws(() => save(false), /需要等待/);
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  const saved = save(true);
  assert.ok(saved);
  const added = saved.variables.slice(project.variables.length);
  assert.deepEqual(added.map(item => [item.name, item.initial]), [['船费 2', 0], ['已使用', false], ['买票关闭文字', '']]);
  assert.ok(added.every(item => !item.persistent && item.parameterSetId === storyParametersId));
  const writers = saved.blueprints.at(-1)!.nodes.filter(node => node.type === 'setVariable');
  assert.deepEqual(new Set(writers.map(node => node.properties.variableId)), new Set(added.map(item => item.id)));
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, saved);
});
