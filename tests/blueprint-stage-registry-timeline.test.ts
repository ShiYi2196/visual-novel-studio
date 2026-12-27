import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { flowStageLiteralProblem } from '../src/core/blueprints/flow-stage-effects';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { createProject, type BlueprintPin } from '../src/core/model';
import { parseProject } from '../src/desktop/project-store';

test('哀鸿正式章节时间轴保留音效 fade，IR 仍只传入连线素材和循环开关', async () => {
  const source = new URL('../resources/templates/aihong/project.vns.json', import.meta.url);
  const { project } = parseProject(JSON.parse(await readFile(source, 'utf8')));
  const graph = project.timelinePresets?.find(item => item.name === '章节进入演出图片版 · 时间轴');
  assert.ok(graph);
  const sound = graph.nodes.find(node => node.type === 'playSound');
  const soundInput = graph.exposedInputs.find(input => input.name === '章节音效');
  assert.ok(sound && soundInput);
  const original = structuredClone(sound);
  assert.deepEqual(sound.pins.find(pin => pin.id === 'fade'), blueprintPin('fade', '淡入秒数', 'input', 'number', .3));
  assert.equal(sound.properties.fade, 0);
  assert.deepEqual(validateBlueprints(project).filter(issue => issue.nodeId === sound.id && issue.severity === 'error'), []);
  const program = lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
  assert.deepEqual(program.diagnostics, []);
  assert.equal(program.irVersion, 1);
  const block = program.blocks.find(item => item.id === `block:${sound.id}`);
  const effect = block?.statements.find(statement => statement.kind === 'effect');
  assert.ok(effect?.kind === 'effect');
  assert.equal(effect.effectId, 'playSound');
  assert.equal(effect.capabilityScope, 'sound');
  assert.equal(effect.args.length, 2);
  const [asset, loop] = effect.args;
  assert.ok(asset.kind === 'readArg' && asset.inputId === soundInput.id && asset.expectedType === 'asset');
  assert.ok(loop.kind === 'const' && loop.value === false && loop.expectedType === 'boolean');
  assert.equal(flowStageLiteralProblem(project, 'playSound', effect.capabilityScope, effect.args), undefined);
  assert.match(flowStageLiteralProblem(project, 'playSound', effect.capabilityScope, [...effect.args, { kind: 'const', dataType: 'number', value: 0 }]) ?? '', /参数数量/);
  assert.deepEqual(sound, original);
  const fresh = blueprintNodeDefaults('playSound');
  assert.ok(!fresh.pins.some(pin => pin.id === 'fade') && !Object.hasOwn(fresh.properties, 'fade'));
});

test('保留音效引脚仍校验方向、类型、必填和重复，其他未声明引脚仍被拒绝', () => {
  const project = createProject('音效保留引脚');
  const graph = createBlueprintGraph('function', '引脚检查');
  project.blueprints = [graph];
  const fade = blueprintPin('fade', '淡入秒数', 'input', 'number', .3);
  const invalid: [BlueprintPin[], RegExp][] = [
    [[{ ...fade, direction: 'output' }], /方向/],
    [[{ ...fade, dataType: 'boolean', defaultValue: false }], /类型/],
    [[{ ...fade, required: true }], /必填/],
    [[fade, { ...fade, id: 'fadeExtra' }], /未声明.*fadeExtra/],
    [[fade, { ...fade }], /重复/],
  ];
  const sound = blueprintNodeDefaults('playSound');
  sound.properties.assetId = 'bell';
  project.assets = [{ id: 'bell', name: '铃声', kind: 'audio', path: 'assets/bell.ogg' }];
  graph.nodes.push(sound);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', sound.id, 'exec_in'), undefined);
  const original = sound.pins;
  for (const [pins, message] of invalid) {
    sound.pins = [...original, ...pins];
    const errors = validateBlueprints(project).filter(issue => issue.nodeId === sound.id && issue.severity === 'error');
    assert.ok(errors.some(issue => message.test(issue.message)));
    const program = lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
    assert.ok(program.diagnostics.some(issue => issue.nodeId === sound.id && message.test(issue.message)));
    assert.deepEqual(program.blocks, []);
  }
  sound.pins = original;
  const background = blueprintNodeDefaults('showBackground');
  project.assets.push({ id: 'garden', name: '花园', kind: 'image', path: 'assets/garden.png' });
  background.properties.assetId = 'garden';
  background.pins.push(fade);
  graph.nodes.push(background);
  assert.equal(connectBlueprintPins(graph, sound.id, 'exec_out', background.id, 'exec_in'), undefined);
  assert.ok(validateBlueprints(project).some(issue => issue.nodeId === background.id && /未声明.*fade/.test(issue.message)));
  const program = lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
  assert.ok(program.diagnostics.some(issue => issue.nodeId === background.id && issue.pinId === 'fade' && issue.code === 'pinContractMismatch'));
});
