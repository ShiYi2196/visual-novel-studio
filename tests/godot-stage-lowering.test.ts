import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintInputValue, blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import type { BlueprintNode } from '../src/core/model';
import type { LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';

const stageTypes = ['showCharacter', 'hideCharacter', 'camera', 'shake'] as const;

function chain(...types: BlueprintNode['type'][]) {
  const graph = createBlueprintGraph('effect', 'Godot 舞台动作');
  const actions = types.map((type, index) => {
    const previous = graph.nodes.at(-1)!;
    const node = blueprintNodeDefaults(type, index);
    node.id = `source_${index}_${type.toLowerCase()}`;
    graph.nodes.push(node);
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    return node;
  });
  const lower = () => lowerBlueprintGraph({}, graph, { profile: 'godot-flow', includeDebugMetadata: true });
  return { graph, actions, lower };
}

function stageFields(program: LoweredBlueprintGraph, node: BlueprintNode) {
  const block = program.blocks.find(candidate => candidate.id === `block:${node.id}`);
  assert.ok(block);
  const [checkpoint, effect] = block.statements;
  assert.deepEqual(checkpoint, { kind: 'checkpoint', originId: `origin:${node.id}`, execPinId: 'exec_in' });
  assert.ok(effect.kind === 'effect');
  assert.equal(effect.originId, `origin:${node.id}`);
  assert.equal(effect.effectId, 'stageAction');
  assert.equal(Object.hasOwn(effect, 'capabilityScope'), false);
  assert.equal(effect.args.length, 2);
  const [reference, record] = effect.args;
  assert.deepEqual(reference, { kind: 'const', dataType: 'string', value: node.id });
  assert.ok(record.kind === 'makeRecord' && record.schemaId === 'stageActionInputs');
  return record.fields;
}

function rejected(program: LoweredBlueprintGraph, node: BlueprintNode, code: string, pinId?: string) {
  assert.ok(program.diagnostics.some(issue => issue.code === code && issue.nodeId === node.id && issue.pinId === pinId), `${node.type}.${pinId} 应报告 ${code}`);
  assert.deepEqual(program.entries, []);
  assert.deepEqual(program.blocks, []);
}

test('Godot 舞台动作按真实引脚保留类型、属性、默认值、原始检查点和执行后继', () => {
  const { graph, actions, lower } = chain(...stageTypes);
  const [show, hide, camera, shake] = actions;
  show.properties.x = 0;
  show.properties.transition = 'fade';
  show.pins.find(pin => pin.id === 'duration')!.defaultValue = .875;
  hide.properties.characterId = 'hero';
  camera.properties.wait = false;
  shake.pins.find(pin => pin.id === 'amplitude')!.defaultValue = 0;
  for (const node of actions) node.pins.reverse();
  const before = structuredClone(graph);
  const program = lower();
  assert.deepEqual(program.diagnostics, []);
  assert.deepEqual(graph, before);
  for (const [index, node] of actions.entries()) {
    const fields = stageFields(program, node);
    const inputs = node.pins.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec');
    assert.deepEqual(fields, Object.fromEntries(inputs.map(pin => [pin.id, {
      kind: 'const', value: blueprintInputValue(node, pin.id), dataType: pin.dataType, expectedType: pin.dataType,
    }])));
    assert.ok(Object.isFrozen(fields));
    assert.deepEqual(program.originMap.byInstruction[`origin:${node.id}`], {
      authoringNodeId: node.id, authoringNodeType: node.type, enteredExecPinId: 'exec_in', traversedLinkIds: [graph.links[index].id],
    });
    const block = program.blocks.find(candidate => candidate.id === `block:${node.id}`)!;
    const next = actions[index + 1];
    assert.deepEqual(block.statements.slice(2), [{ kind: 'jump', target: next ? `block:${next.id}` : 'ir:end' }]);
  }
});

test('Godot 舞台动作优先使用动态来源，保留接口类型、引脚 ID 和调试数据边', () => {
  const { graph, actions: [show, hide], lower } = chain('showCharacter', 'hideCharacter');
  show.properties.wait = '未使用的占位值';
  const wires = [
    [show, 'x', 'number', .75], [show, 'expressionId', 'string', 'smile'],
    [show, 'wait', 'boolean', false], [show, 'hideOthers', 'boolean', true], [hide, 'characterId', 'character', 'hero'],
  ] as const;
  const sources = wires.map(([node, pinId, dataType, defaultValue]) => {
    const source = blueprintNodeDefaults('getInput');
    const inputId = `arg_${pinId.toLowerCase()}`;
    graph.exposedInputs.push(blueprintPin(inputId, pinId, 'input', dataType, defaultValue));
    source.properties.inputId = inputId;
    source.pins[0].dataType = dataType;
    graph.nodes.push(source);
    assert.equal(connectBlueprintPins(graph, source.id, 'value', node.id, pinId), undefined);
    return { node, pinId, inputId, dataType, source, link: graph.links.at(-1)! };
  });
  const program = lower();
  assert.deepEqual(program.diagnostics, []);
  for (const { node, pinId, inputId, dataType, source, link } of sources) {
    assert.deepEqual(stageFields(program, node)[pinId], {
      kind: 'readArg', inputId, dataType, expectedType: dataType,
      dataOrigin: { sourceGraphId: graph.id, sourceNodeId: source.id, sourcePinId: 'value', nodeId: node.id, pinId },
    });
    assert.deepEqual(program.originMap.byDataEdge[`${node.id}:${pinId}`], [link.id]);
  }
  sources[0].source.pins[0].dataType = 'string';
  rejected(lower(), show, 'typeMismatch', 'x');
});

test('Godot 舞台动作封闭声明拒绝缺失、改型、改向、重复和额外输入或执行引脚', () => {
  for (const type of stageTypes) {
    const { actions: [node], lower } = chain(type);
    if (type === 'hideCharacter') node.properties.characterId = 'hero';
    const original = node.pins;
    for (const pin of original) {
      node.pins = original.filter(item => item !== pin);
      rejected(lower(), node, 'missingPin', pin.id);
      node.pins = original.map(item => item === pin ? { ...item, dataType: 'any' } : item);
      rejected(lower(), node, 'pinContractMismatch', pin.id);
      node.pins = original.map(item => item === pin ? { ...item, direction: item.direction === 'input' ? 'output' : 'input' } : item);
      rejected(lower(), node, 'pinContractMismatch', pin.id);
      node.pins = original.map(item => item === pin ? { ...item, required: true } : item);
      rejected(lower(), node, 'pinContractMismatch', pin.id);
    }
    node.pins = [...original, { ...original[0] }];
    rejected(lower(), node, 'duplicatePin');
    for (const extra of [blueprintPin('extra', '多余参数', 'input', 'number', 0), blueprintPin('extra_exec', '多余出口', 'output')]) {
      node.pins = [...original, extra];
      rejected(lower(), node, 'pinContractMismatch', extra.id);
    }
  }
});

test('Godot 舞台输入缺值或固定值类型不符时不合成默认值或转换类型', () => {
  const { graph, actions: [hide, shake], lower } = chain('hideCharacter', 'shake');
  rejected(lower(), hide, 'missingInput', 'characterId');
  hide.properties.characterId = 'hero';
  const duration = shake.pins.find(pin => pin.id === 'duration')!;
  delete duration.defaultValue;
  rejected(lower(), shake, 'missingInput', 'duration');
  duration.defaultValue = '0.5';
  rejected(lower(), shake, 'typeMismatch', 'duration');
  shake.properties.duration = 0;
  shake.properties.wait = 1;
  rejected(lower(), shake, 'typeMismatch', 'wait');
  const literal = blueprintNodeDefaults('literal');
  literal.pins[0].dataType = 'boolean';
  literal.properties.value = 'false';
  graph.nodes.push(literal);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', shake.id, 'wait'), undefined);
  rejected(lower(), shake, 'typeMismatch', 'wait');
  literal.properties.value = false;
  assert.deepEqual(lower().diagnostics, []);
});

test('godot-flow 单独开放舞台动作和轨道音量，组件事务、预览 和默认 Profile 保持拒绝', () => {
  const { graph, actions } = chain(...stageTypes, 'setMusicVolume');
  actions[1].properties.characterId = 'hero';
  for (const profile of [undefined, 'godot-component-transaction', 'preview-flow', 'preview-component-transaction'] as const) {
    const program = lowerBlueprintGraph({}, graph, { profile });
    for (const node of actions) rejected(program, node, 'unsupportedNode');
  }
  for (const type of ['showChapter', 'startDialogue', 'effect', 'playAudio'] as const) {
    const other = chain(type);
    rejected(other.lower(), other.actions[0], 'unsupportedNode');
  }
});

test('godot-flow 为媒体、保存演出和等待保留顺序、来源和后继', () => {
  const { graph, actions, lower } = chain('showBackground', 'playMusic', 'playSound', 'stopMusic', 'savedAction', 'delay');
  actions[0].properties.assetId = 'background';
  actions[1].properties.assetId = 'music';
  actions[2].properties.assetId = 'sound';
  const program = lower();
  assert.deepEqual(program.diagnostics, []);
  for (const [index, node] of actions.entries()) {
    const block = program.blocks.find(candidate => candidate.id === `block:${node.id}`)!;
    const action = block.statements[1];
    assert.equal(program.originMap.byInstruction[`origin:${node.id}`].authoringNodeId, node.id);
    if (node.type === 'delay') {
      assert.equal(action.kind, 'suspend');
      assert.equal(action.suspendKind, 'time');
      assert.equal(action.resumeTarget, 'ir:end');
      assert.equal(block.statements.at(-1), action);
      continue;
    }
    assert.equal(action.kind, 'effect');
    assert.equal(action.effectId, node.type);
    assert.deepEqual(block.statements.at(-1), { kind: 'jump', target: actions[index + 1] ? `block:${actions[index + 1].id}` : 'ir:end' });
  }
});
