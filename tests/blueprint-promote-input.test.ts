import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintInputSources, promoteBlueprintInput } from '../src/core/blueprint-promote-input';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { createProject, maxBlueprintInputs, projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { textCommandAction } from '../src/core/text-script';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

function source(project: Project, graph: BlueprintGraph, node: BlueprintNode, pinId: string) {
  const choice = blueprintInputSources(project, graph, node).find(item => item.pinId === pinId);
  assert.ok(choice, `${node.type}.${pinId}`);
  return choice;
}

function fixture(kind: 'function' | 'macro' = 'function') {
  const project = createProject('蓝图输入复用'), graph = createBlueprintGraph(kind, '计算总值');
  const addition = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  project.variables.push({ id: 'total', name: '合计', type: 'number', initial: -1, persistent: false });
  write.properties.variableId = 'total';
  addition.properties.a = 3; addition.properties.b = 7;
  graph.nodes.push(addition, write);
  project.blueprints = [graph];
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, addition.id, 'result', write.id, 'value'), undefined);
  const choice = source(project, graph, addition, 'b');
  return { project, graph, addition, write, choice };
}

test('公开加数后直接调用、剧本传零和编译执行都保留真实值，断线后回到原值', () => {
  const { project, graph, addition, choice } = fixture();
  const previous = structuredClone(graph.links), version = project.schemaVersion;
  const { pin, reader } = promoteBlueprintInput(project, choice, ' 加数 ');
  assert.deepEqual(pin, blueprintPin(pin.id, '加数', 'input', 'number', 7));
  assert.equal(project.schemaVersion, version);
  assert.deepEqual(graph.links.slice(0, -1), previous);
  assert.equal(graph.links.at(-1)?.fromNodeId, reader.id);
  assert.equal(graph.links.at(-1)?.toPinId, 'b');
  assert.equal(addition.properties.b, 7);
  assert.deepEqual(blueprintInputSources(project, graph, addition).map(item => item.pinId), ['a']);
  assert.deepEqual(validateBlueprints(project).filter(issue => issue.severity === 'error'), []);
  const parsed = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const override = textCommandAction(parsed, '@计算总值：加数=0', true);
  assert.deepEqual(override, { kind: 'blueprint', blueprintId: graph.id, inputs: { [pin.id]: 0 } });
  for (const [input, expected] of [[undefined, 10], [0, 3], [-5, -2]] as const) {
    const inputs = input === undefined ? {} : { [pin.id]: input };
    const context = previewActionContext(parsed);
    expandPreviewActions(parsed, [{ kind: 'blueprint', blueprintId: graph.id, inputs }], context);
    assert.equal(context.incomplete, false); assert.equal(context.variables.total, expected);
    for (const profile of ['preview-flow', 'godot-flow'] as const) {
      const program = lowerBlueprintGraph(parsed, parsed.blueprints[0], { profile });
      assert.deepEqual(program.diagnostics, []);
      const written: unknown[] = [];
      const result = createBlueprintIrVm(program, { writeState(scope, key, value) { written.push([scope, key, value]); } }).start(graph.id, inputs);
      assert.equal(result.status, 'completed', result.error?.message);
      assert.deepEqual(written, [['project', 'total', expected]]);
    }
  }
  graph.links.pop();
  const context = previewActionContext(project);
  expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id, inputs: { [pin.id]: 0 } }], context);
  assert.equal(context.variables.total, 10);
});

test('用户节点的调用参数和原有连线一起同步，上层可继续公开，撤销重做保持标识', () => {
  const { project, graph, choice } = fixture('macro');
  graph.exposedInputs = [blueprintPin('count', '次数', 'input', 'number', 9)];
  const caller = createBlueprintGraph('function', '上层流程'), call = blueprintNodeDefaults('callMacro'), fixed = blueprintNodeDefaults('literal');
  fixed.properties.value = 5; fixed.pins[0].dataType = 'number';
  call.properties = { graphId: graph.id, arg_count: 0 };
  caller.nodes.push(call, fixed); project.blueprints.push(caller);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(caller, fixed.id, 'value', call.id, 'arg_count'), undefined);
  let permit = false;
  const history = new ProjectEditHistory(project, { allow: () => permit, reset() {} }, () => {});
  const promote = () => history.commitUi('公开输入', (draft, before) => {
    const result = promoteBlueprintInput(draft, choice, '加数');
    assert.equal(result.callCount, 1);
    synchronizeBlueprintSignatures(draft, before);
  }, { separate: true });
  assert.equal(promote(), false); assert.equal(history.canUndo, false); assert.equal(history.project, project);
  permit = true; promote();
  const first = history.project, [inner, outer] = first.blueprints;
  assert.deepEqual(outer.links, caller.links);
  assert.deepEqual(outer.nodes[1].properties, call.properties);
  assert.deepEqual(outer.nodes[1].pins, callablePins(inner));
  const secondChoice = source(first, outer, outer.nodes[1], 'arg_' + inner.exposedInputs[1].id);
  assert.equal(secondChoice.value, 7);
  history.commitUi('公开上层输入', draft => { promoteBlueprintInput(draft, secondChoice, '上层加数'); }, { separate: true });
  const second = history.project;
  const context = previewActionContext(second);
  expandPreviewActions(second, [{ kind: 'blueprint', blueprintId: outer.id, inputs: { [second.blueprints[1].exposedInputs[0].id]: 4 } }], context);
  assert.equal(context.variables.total, 7);
  history.undo(); assert.deepEqual(history.project, first);
  history.undo(); assert.deepEqual(history.project, project); assert.equal(history.canUndo, false);
  history.redo(); history.redo(); assert.deepEqual(history.project, second);
});

test('固定值原地变成读取节点，保留折叠、坐标、所有出线及分支使用的值', () => {
  const { project, graph, addition } = fixture();
  const fixed = blueprintNodeDefaults('literal');
  Object.assign(fixed, { x: -430, y: 580, collapsed: true });
  fixed.pins[0].dataType = 'number'; fixed.properties.value = 4;
  graph.nodes.push(fixed);
  for (const pinId of ['a', 'b']) assert.equal(connectBlueprintPins(graph, fixed.id, 'value', addition.id, pinId), undefined);
  const links = structuredClone(graph.links), count = graph.nodes.length;
  const choice = source(project, graph, fixed, 'value');
  assert.equal(choice.outgoing?.length, 2);
  const { reader, pin } = promoteBlueprintInput(project, choice, '基础值');
  assert.equal(graph.nodes.length, count); assert.deepEqual(graph.links, links);
  assert.equal(graph.nodes.at(-1), reader);
  assert.deepEqual([reader.id, reader.type, reader.x, reader.y, reader.collapsed], [fixed.id, 'getInput', -430, 580, true]);
  assert.deepEqual(reader.properties, { inputId: pin.id });
  for (const [value, total] of [[undefined, 8], [3, 6]] as const) {
    const context = previewActionContext(project);
    expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id, inputs: value === undefined ? undefined : { [pin.id]: value } }], context);
    assert.equal(context.variables.total, total);
  }
});

test('固定的 0、否、空文字、循环起点和渐隐时长都按节点实际值公开，避让已测量的卡片', () => {
  const { project, graph } = fixture();
  const select = blueprintNodeDefaults('select'), loop = blueprintNodeDefaults('forLoop'), stage = blueprintNodeDefaults('showBackground');
  select.properties.true_value = ''; select.properties.false_value = 0;
  loop.properties.firstIndex = -4; stage.properties.transition = 'fade';
  graph.nodes.push(select, loop, stage);
  const obstacle = graph.nodes[0]; obstacle.x = select.x - 420; obstacle.y = select.y;
  const measured = new Map([[obstacle.id, { width: 310, height: 420 }]]);
  for (const [node, pinId, value] of [[select, 'condition', false], [select, 'true_value', ''], [select, 'false_value', 0], [loop, 'first_index', -4], [stage, 'duration', 1]] as const) {
    const { pin, reader } = promoteBlueprintInput(project, source(project, graph, node, pinId), pinId, measured);
    assert.equal(pin.defaultValue, value); assert.equal(pin.dataType, typeof value);
    assert.equal(reader.pins[0].dataType, typeof value);
    assert.ok(reader.x < node.x && reader.y >= obstacle.y + 420);
  }
  assert.equal(new Set(graph.nodes.filter(item => item.type === 'getInput').map(item => item.y)).size, 5);
});

test('发生改值、换图、改线、改类型或重复标识后拒绝旧操作，不能覆盖新连接', () => {
  for (const change of [
    ({ project }) => { project.id = 'other'; },
    ({ graph }) => { graph.kind = 'macro'; },
    ({ addition }) => { addition.properties.b = 8; },
    ({ addition }) => { addition.pins[1].dataType = 'any'; },
    ({ graph, addition }) => { graph.nodes.push(structuredClone(addition)); },
    ({ graph, addition }) => {
      const fixed = blueprintNodeDefaults('literal'); fixed.properties.value = 9; fixed.pins[0].dataType = 'number'; graph.nodes.push(fixed);
      assert.equal(connectBlueprintPins(graph, fixed.id, 'value', addition.id, 'b'), undefined);
    },
  ] as ((state: ReturnType<typeof fixture>) => void)[]) {
    const state = fixture(); change(state);
    const before = structuredClone(state.project);
    assert.throws(() => promoteBlueprintInput(state.project, state.choice, '加数'), /变化|重复/);
    assert.deepEqual(state.project, before);
  }
});

test('重名、剧本分隔符和接口容量超限时不写入，普通输入拒绝组件、执行、素材和对象身份', () => {
  const { project, graph, addition, choice } = fixture();
  graph.exposedInputs.push(blueprintPin('count', '原值', 'input', 'number', 0));
  for (const name of [' ', ' 原值 ', 'COUNT', '原，值', '名称=值', '长'.repeat(121)]) {
    const before = structuredClone(project);
    assert.throws(() => promoteBlueprintInput(project, choice, name));
    assert.deepEqual(project, before);
  }
  for (const node of [graph.nodes[0], blueprintNodeDefaults('getVariable'), blueprintNodeDefaults('getUiObject'), blueprintNodeDefaults('getStageObject')]) {
    assert.deepEqual(blueprintInputSources(project, graph, node), []);
  }
  const fixed = blueprintNodeDefaults('literal'); fixed.properties.value = 'id';
  for (const type of ['asset', 'component', 'stageObject', 'story', 'uiObject', 'character'] as const) {
    fixed.pins[0].dataType = type; assert.deepEqual(blueprintInputSources(project, graph, fixed), []);
  }
  for (const other of [{ ...graph, kind: 'ui' as const }, { ...graph, uiPageId: 'main' }, { ...graph, timelineComponent: true }, { ...graph, visualComposition: true }]) {
    assert.deepEqual(blueprintInputSources(project, other, addition), []);
  }
  graph.exposedInputs = Array.from({ length: maxBlueprintInputs }, (_, index) => blueprintPin(`input_${index}`, `参数${index}`, 'input', 'boolean', false));
  const before = structuredClone(project);
  assert.throws(() => promoteBlueprintInput(project, choice, '加数'), /最多/);
  assert.deepEqual(project, before);
});
