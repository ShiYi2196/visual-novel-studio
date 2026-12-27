import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, blueprintPinsCompatible, blueprintTypesCompatible, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { prepareBlueprintInsertion } from '../src/core/blueprint-insertion';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { blueprintDataWireChoices } from '../src/core/blueprint-wire-choices';
import { assertBlueprintWireInsertIntact, blueprintWireInsertProblem, blueprintWireInsertTarget, insertBlueprintNodeOnWire } from '../src/core/blueprint-wire-insert';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { blueprintPinTypes } from '../src/core/blueprints/pin-contracts';
import { dataWireDefinitions, valueNodeDefinition, valueNodeDefinitions } from '../src/core/blueprints/value-registry';
import { blueprintPinSchema, createProject, projectSchema, type BlueprintNode } from '../src/core/model';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';

function fixture(value: number | boolean | string) {
  const project = createProject('数据线插入'), graph = createBlueprintGraph('function', '计算结果');
  const type: 'number' | 'boolean' | 'string' = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string';
  const literal = blueprintNodeDefaults('literal'), write = blueprintNodeDefaults('setVariable');
  project.blueprints.push(graph);
  project.variables.push({ id: 'answer', name: '运算结果', type, initial: value, persistent: false });
  literal.pins[0].dataType = type;
  literal.properties.value = value;
  write.properties.variableId = 'answer';
  graph.nodes.push(literal, write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', write.id, 'value'), undefined);
  const target = blueprintWireInsertTarget(graph, graph.links[1]);
  return { project, graph, type, literal, write, target } as const;
}

test('保存格式、画布和编译器共用引脚类型，执行、界面对象、剧情位置的方向限制不放宽', () => {
  assert.deepEqual(blueprintPinSchema.shape.dataType.options, blueprintPinTypes);
  for (const from of blueprintPinTypes) for (const to of blueprintPinTypes) {
    const source = blueprintPin('value', '值', 'output', from), target = blueprintPin('input', '输入', 'input', to);
    assert.equal(blueprintPinsCompatible(source, target), blueprintTypesCompatible(from, to));
    assert.equal(blueprintPinsCompatible(target, source), false);
    if (from === 'exec' || to === 'exec') assert.equal(blueprintTypesCompatible(from, to), from === to);
    if (to === 'story' || to === 'uiObject') assert.equal(blueprintTypesCompatible(from, to), from === to);
    if (from === 'uiObject') assert.equal(blueprintTypesCompatible(from, to), to === 'component' || to === 'uiObject');
  }
});

test('计算节点定义只读，新实例的引脚、属性及动态输入互不污染', () => {
  assert.ok(Object.isFrozen(valueNodeDefinitions));
  for (const definition of valueNodeDefinitions) {
    assert.ok(Object.isFrozen(definition) && Object.isFrozen(definition.pins) && Object.isFrozen(definition.propertyDefaults));
    const first = blueprintNodeDefaults(definition.storedType), second = blueprintNodeDefaults(definition.storedType);
    assert.deepEqual([...first.pins], definition.pins);
    first.pins[0].name = '已修改'; first.properties.test = true;
    assert.deepEqual(second.pins, definition.pins); assert.deepEqual(second.properties, definition.propertyDefaults);
    assert.notEqual(second.pins[0].name, '已修改'); assert.equal(second.properties.test, undefined);
  }
  assert.equal(valueNodeDefinition('constructor'), undefined);
  assert.equal(valueNodeDefinition('random'), undefined);
});

test('菜单只列能接回同类型的纯计算，每个选项都能直接插入并通过普通蓝图校验', () => {
  for (const value of [2.5, false, '甲']) {
    const { type } = fixture(value);
    const choices = blueprintDataWireChoices(type, type);
    assert.deepEqual(new Set(choices.map(choice => choice.type)), new Set(dataWireDefinitions(type, type).map(item => item.storedType)));
    assert.equal(new Set(choices.map(item => item.id)).size, choices.length);
    for (const choice of choices) {
      const { graph, project, target } = fixture(value), before = structuredClone(project);
      const source = blueprintNodeDefaults(choice.type);
      Object.assign(source.properties, choice.properties);
      const original = structuredClone(source);
      const { node } = insertBlueprintNodeOnWire(project, graph, target, source);
      assert.deepEqual(source, original);
      synchronizeBlueprintSignatures(project, before);
      assertBlueprintWireInsertIntact(before.blueprints[0], graph, target.link, node.id);
      assert.equal(graph.links[1].toPinId, valueNodeDefinition(node.type)?.wireInput);
      assert.deepEqual(validateBlueprints(project).filter(issue => issue.severity === 'error'), [], choice.id);
      assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).blueprints, project.blueprints);
      assert.equal(project.schemaVersion, before.schemaVersion);
    }
  }
  for (const type of ['asset', 'component', 'uiObject', 'stageObject', 'story', 'any', 'exec', 'list'] as const) assert.deepEqual(blueprintDataWireChoices(type, type), []);
  assert.deepEqual(blueprintDataWireChoices('number', 'string'), []);
  assert.deepEqual(blueprintDataWireChoices('number', 'any'), blueprintDataWireChoices('number', 'number'));
});

test('只接通指定数据分支，保留同源旁路、输入默认值、执行线和原连线顺序', () => {
  const { graph, project, literal, target } = fixture(1.6);
  const other = blueprintNodeDefaults('math'); graph.nodes.push(other);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', other.id, 'b'), undefined);
  const before = structuredClone(graph);
  const { node } = insertBlueprintNodeOnWire(project, graph, target, blueprintNodeDefaults('round'));
  const [execution, incoming, outgoing, sibling] = graph.links;
  assert.deepEqual(execution, before.links[0]); assert.deepEqual(sibling, before.links[2]);
  assert.deepEqual(incoming, { ...target.link, toNodeId: node.id, toPinId: 'value' });
  assert.deepEqual(outgoing, { ...target.link, id: outgoing.id, fromNodeId: node.id, fromPinId: 'result' });
  assertBlueprintWireInsertIntact(before, graph, target.link, node.id);
  outgoing.id = incoming.id;
  assert.throws(() => assertBlueprintWireInsertIntact(before, graph, target.link, node.id), /取消/);
});

test('拖出文字和在线插入均接到内容口，保留格式模板可编辑', () => {
  const { graph, project, literal, target } = fixture('序章');
  const source = blueprintNodeDefaults('formatText');
  const prepared = prepareBlueprintInsertion(project, graph, source, { nodeId: literal.id, pinId: 'value', direction: 'output' });
  assert.equal(prepared.destination?.id, 'value');
  const { node } = insertBlueprintNodeOnWire(project, graph, target, source);
  assert.equal(graph.links[1].toPinId, 'value'); assert.equal(graph.links[2].fromPinId, 'text');
  assert.equal(node.pins.find(pin => pin.id === 'format')?.defaultValue, '{value}');
});

test('数值、逻辑与文字插入结果在编辑预演和各编译配置一致', () => {
  const cases = [
    { value: 2.5, choice: 'round', properties: {}, expected: 3 },
    { value: 7, choice: 'math_subtract', properties: { b: 2 }, expected: 5 },
    { value: 8, choice: 'math_divide', properties: {}, expected: 8 },
    { value: 4, choice: 'math_multiply', properties: { b: 3 }, expected: 12 },
    { value: true, choice: 'and', properties: {}, expected: true },
    { value: false, choice: 'not', properties: {}, expected: true },
    { value: '序章', choice: 'formatText', properties: { format: '【{value}】' }, expected: '【序章】' },
  ] as const;
  for (const entry of cases) {
    const { project, graph, target, type } = fixture(entry.value);
    const choice = blueprintDataWireChoices(type, type).find(item => item.id === entry.choice);
    assert.ok(choice);
    const source = blueprintNodeDefaults(choice.type);
    Object.assign(source.properties, choice.properties, entry.properties);
    insertBlueprintNodeOnWire(project, graph, target, source);
    const context = previewActionContext(project);
    expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], context);
    assert.equal(context.incomplete, false); assert.equal(context.variables.answer, entry.expected);
    for (const profile of ['preview-flow', 'godot-flow'] as const) {
      const program = lowerBlueprintGraph(project, graph, { profile });
      assert.deepEqual(program.diagnostics, []);
      const writes: unknown[] = [];
      const result = createBlueprintIrVm(program, { writeState(scope, key, value) { writes.push([scope, key, value]); } }).start(graph.id);
      assert.equal(result.status, 'completed', result.error?.message);
      assert.deepEqual(writes, [['project', 'answer', entry.expected]]);
    }
  }
});

test('来源或目标类型变化、重复输入、循环、未知类型和错误节点均不先拆线', () => {
  const { project, graph, literal, write, target } = fixture(4);
  const reject = (node: BlueprintNode) => {
    const before = structuredClone(graph);
    assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, node));
    assert.deepEqual(graph, before);
  };
  for (const type of ['literal', 'event', 'delay', 'not', 'inRange', 'compare', 'formatText', 'select', 'branch', 'random'] as const) reject(blueprintNodeDefaults(type));
  const broken = blueprintNodeDefaults('round'); broken.pins[0].dataType = 'string'; reject(broken);
  const changed = blueprintNodeDefaults('math'); changed.pins.push({ ...changed.pins[0] }); reject(changed);
  literal.pins[0].dataType = 'any';
  assert.equal(blueprintWireInsertProblem(graph, target), undefined);
  literal.properties.value = '已改为文字'; reject(blueprintNodeDefaults('round'));
  literal.properties.value = 4;
  const input = write.pins.find(pin => pin.id === 'value')!;
  input.dataType = 'any'; reject(blueprintNodeDefaults('math'));
  input.dataType = 'number';
  graph.links.push({ ...target.link, id: 'duplicate_input' }); reject(blueprintNodeDefaults('round'));
  graph.links.pop();
  literal.type = 'select';
  assert.match(blueprintWireInsertProblem(graph, blueprintWireInsertTarget(graph, graph.links[1]))!, /尚未确定/);
  const first = blueprintNodeDefaults('math'), second = blueprintNodeDefaults('math');
  graph.nodes.push(first, second);
  assert.equal(connectBlueprintPins(graph, first.id, 'result', second.id, 'a'), undefined);
  const cycle = blueprintWireInsertTarget(graph, graph.links.at(-1)!);
  graph.links.push({ id: 'back', fromNodeId: second.id, fromPinId: 'result', toNodeId: first.id, toPinId: 'a' });
  assert.match(blueprintWireInsertProblem(graph, cycle)!, /循环/);
  assert.ok(validateBlueprints(project).some(issue => issue.message.includes('数据线互相依赖')));
});
