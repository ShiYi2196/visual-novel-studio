import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintEarlyReturnFixture } from '../scripts/lib/blueprint-early-return';
import { addTrialShareGraph } from '../scripts/lib/blueprint-trial-share';
import { addTrialRounds } from '../scripts/lib/blueprint-trial-rounds';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createBlueprintTrialExample } from '../src/core/blueprint-examples';
import { blueprintResourceEditedProject } from '../src/core/blueprint-resource-edit';
import { BlueprintTraceRecorder } from '../src/core/blueprint-trace';
import { blueprintTrialEligibility, prepareBlueprintTrial } from '../src/core/blueprint-trial-contract';
import { runBlueprintTrial, tryBlueprintTrial } from '../src/core/blueprint-trial';
import { createProject, projectSchema } from '../src/core/model';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { addProjectGraphs, isReusableBlueprint } from '../src/core/project-resources';
import { runGodotBlueprintLine } from './fixtures/godot-blueprint-line';

test('空工程的达标判断示例直接可试算，默认值、边界与连线读数来自普通蓝图', () => {
  const project = createProject('开箱试算');
  const original = structuredClone(project);
  const example = createBlueprintTrialExample(project);
  assert.deepEqual(project, original);
  assert.ok(isReusableBlueprint(example));
  assert.equal(example.kind, 'function');
  const saved = projectSchema.parse(blueprintResourceEditedProject(project, draft => addProjectGraphs(draft, example)));
  const [graph] = saved.blueprints;
  const [current, target] = graph.exposedInputs, [passed] = graph.exposedOutputs;
  assert.deepEqual(graph.exposedInputs.map(pin => [pin.name, pin.dataType, pin.defaultValue]), [['当前积分', 'number', 49], ['达标分数', 'number', 50]]);
  assert.deepEqual([passed.name, passed.dataType, passed.defaultValue], ['是否达标', 'boolean', false]);
  assert.equal(graph.nodes.find(node => node.type === 'setOutput')?.pins.find(pin => pin.id === 'value')?.dataType, 'boolean');
  assert.equal(graph.links.length, 4);
  assert.deepEqual(saved.variables, project.variables);
  assert.deepEqual(saved.nodes, project.nodes);
  assert.deepEqual(saved.ui, project.ui);
  for (const [points, limit, expected] of [[49, 50, false], [50, 50, true], [51, 50, true], [50, 51, false]] as const) {
    const inputs = points === 49 ? {} : { [current.id]: points, [target.id]: limit };
    const result = runBlueprintTrial(prepareBlueprintTrial(saved, graph.id, inputs));
    assert.deepEqual(result.outputs, { [passed.id]: expected });
    assert.deepEqual(result.writtenOutputs, [passed.id]);
    assert.deepEqual(result.steps.flatMap(step => step.readings?.map(reading => reading.value) ?? []), [points, limit, expected]);
    assert.deepEqual(result.writes, []);
  }
  assert.deepEqual(project, original);
});

test('重复添加试算示例避开已有调用名，其他流程能按稳定引脚调用并获得布尔输出', () => {
  const project = createProject('试算复用');
  const caller = createBlueprintGraph('function', '关卡结算');
  caller.callName = '达标判断';
  project.blueprints.push(caller);
  const first = createBlueprintTrialExample(project);
  project.blueprints.push(first);
  const second = createBlueprintTrialExample(project);
  project.blueprints.push(second);
  assert.deepEqual([first.name, second.name], ['达标判断 2', '达标判断 3']);
  assert.notEqual(first.id, second.id);
  assert.ok(first.nodes.every(node => !second.nodes.some(other => other.id === node.id)));
  const call = blueprintNodeDefaults('callFunction'), output = blueprintNodeDefaults('setOutput');
  caller.exposedOutputs.push(blueprintPin('passed', '通过', 'output', 'boolean', false));
  call.properties.graphId = second.id;
  call.properties[`arg_${second.exposedInputs[0].id}`] = 50;
  output.properties.outputId = 'passed';
  caller.nodes.push(call, output);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(caller, call.id, 'exec_out', output.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(caller, call.id, `out_${second.exposedOutputs[0].id}`, output.id, 'value'), undefined);
  const calculate = () => runBlueprintTrial(prepareBlueprintTrial(project, caller.id, {})).outputs.passed;
  assert.equal(calculate(), true);
  second.nodes.find(node => node.type === 'compare')!.properties.operator = 'gt';
  assert.equal(calculate(), false);
});

test('循环中的调用详情保留每次实际输入和未接线的返回值，跨调试包区分写入与默认', () => {
  const project = createProject('逐次查看');
  const caller = createBlueprintGraph('function', '逐次达标'), example = createBlueprintTrialExample(project);
  const loop = blueprintNodeDefaults('forLoop'), call = blueprintNodeDefaults('callFunction');
  const [score, target] = example.exposedInputs, [passed] = example.exposedOutputs;
  example.exposedOutputs.push(blueprintPin('fallback', '保底分', 'output', 'number', 0));
  loop.properties = { firstIndex: 1, lastIndex: 100 };
  call.properties.graphId = example.id;
  caller.nodes.push(loop, call);
  project.blueprints.push(caller, example);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', loop.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(caller, loop.id, 'loop_body', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(caller, loop.id, 'index', call.id, `arg_${score.id}`), undefined);
  const result = runBlueprintTrial(prepareBlueprintTrial(project, caller.id, {}));
  assert.deepEqual(result.outputs, {});
  const rounds = result.steps.filter(step => step.nodeId === call.id);
  assert.equal(rounds.length, 100);
  rounds.forEach((step, index) => {
    assert.deepEqual(step.readings?.map(reading => reading.value), [index + 1]);
    assert.deepEqual(step.call, {
      graphId: example.id,
      inputs: { [score.id]: { value: index + 1 }, [target.id]: { value: 50 } },
      outputs: { [passed.id]: { value: index + 1 >= 50 }, fallback: { value: 0 } },
      writtenOutputs: [passed.id],
    });
  });
});

test('达标示例逐轮运算，预览与 Godot 编译的蓝图按画布试算的返回值写入本次调用', () => {
  const project = createProject('达标分数');
  const { rounds, check, call } = addTrialRounds(project, true);
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines = [{ id: 'check_score', text: '本轮结算', actions: [{ kind: 'blueprint', blueprintId: rounds.id }] }];
  const trial = runBlueprintTrial(prepareBlueprintTrial(project, rounds.id, {}));
  const values = trial.steps.filter(step => step.nodeId === call.id).map(step => step.call?.outputs?.[check.exposedOutputs[0].id].value);
  assert.deepEqual(values, [false, true, true]);
  const preview = previewActionContext(project);
  preview.trace = new BlueprintTraceRecorder();
  expandPreviewActions(project, passage.lines[0].actions, preview);
  assert.equal(preview.incomplete, false);
  const compiled = runGodotBlueprintLine(project, passage.id, 'check_score', rounds.id);
  for (const entries of [preview.trace.snapshot().entries, compiled.entries]) {
    const writes = entries.filter(entry => entry.graphId === rounds.id && entry.kind === 'write');
    assert.deepEqual(writes.map(entry => [entry.scope, entry.variableId, entry.value]), values.map(value => ['call', 'trial_round_passed', value]));
  }
  assert.equal(Object.hasOwn(preview.variables, 'trial_round_passed'), false);
  assert.equal(Object.hasOwn(compiled.variables, 'trial_round_passed'), false);
});

test('提前返回沿用默认输出，长文字仅在调用详情里截断，空文字保留', () => {
  const project = createProject('参数边界');
  const caller = createBlueprintGraph('function', '读取标题'), child = createBlueprintGraph('macro', '标题');
  const call = blueprintNodeDefaults('callMacro'), exit = blueprintNodeDefaults('return');
  const title = '灯'.repeat(4100);
  call.properties = { graphId: child.id, arg_title: title };
  caller.nodes.push(call);
  child.nodes.push(exit);
  child.exposedInputs.push(blueprintPin('title', '输入标题', 'input', 'string', ''));
  child.exposedOutputs.push(blueprintPin('result', '最终标题', 'output', 'string', ''));
  project.blueprints.push(caller, child);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, child.nodes[0].id, 'exec', exit.id, 'exec_in'), undefined);
  const result = runBlueprintTrial(prepareBlueprintTrial(project, caller.id, {}));
  assert.deepEqual(result.steps.find(step => step.nodeId === call.id)?.call, {
    graphId: child.id, inputs: { title: { value: title.slice(0, 4000), truncated: true } },
    outputs: { result: { value: '' } }, writtenOutputs: [],
  });
  assert.equal(call.properties.arg_title, title);
});

test('试算沿真实蓝图虚拟机执行分支、计数循环、提前返回和公开输出，不修改工程', () => {
  const { graph, cases, output, remember, exit, tail, loop, branch } = createBlueprintEarlyReturnFixture();
  const project = createProject('蓝图试算'); project.blueprints = [graph];
  const before = structuredClone(project);
  assert.equal(blueprintTrialEligibility(project, graph.id).problem, undefined);
  for (const { inputs, expected, visits, returned } of cases) {
    const result = runBlueprintTrial(prepareBlueprintTrial(project, graph.id, inputs));
    assert.equal(result.outputs[output.pin.id], expected);
    assert.deepEqual(result.writtenOutputs, [output.pin.id]);
    assert.deepEqual(result.steps.filter(step => step.nodeId === remember.id).map(step => step.assignment?.value), visits);
    assert.deepEqual(result.steps.filter(step => step.nodeId === branch.id).map(step => step.pinName), visits.map(value => value === inputs.target ? '满足' : '不满足'));
    assert.deepEqual(result.steps.filter(step => step.nodeId === branch.id).map(step => step.readings?.map(reading => reading.value)),
      visits.map(value => [value, inputs.target, value === inputs.target]));
    assert.deepEqual(result.steps.filter(step => step.nodeId === remember.id).map(step => step.readings?.map(reading => reading.value)), visits.map(value => [value]));
    assert.deepEqual(result.steps.filter(step => step.nodeId === loop.id && !!step.readings).map(step => step.readings?.map(reading => reading.value)), [[inputs.count]]);
    assert.deepEqual(result.steps.filter(step => step.nodeId === loop.id).map(step => step.pinName), [...visits.map(() => '每次执行'), ...returned ? [] : ['全部完成']]);
    assert.equal(result.steps.filter(step => step.nodeId === exit.id).length, Number(returned));
    assert.equal(result.steps.some(step => step.nodeId === tail.id), !returned);
  }
  assert.deepEqual(project, before);
});

test('作品变量按初始值隔离，试算只返回临时写入，不持久化', () => {
  const project = createProject('隔离变量'), graph = createBlueprintGraph('function', '临时加分');
  project.blueprints = [graph];
  project.variables.push({ id: 'trial_points', name: '积分', type: 'number', initial: 4, persistent: false });
  const write = blueprintNodeDefaults('setVariable');
  write.properties = { scope: 'project', variableId: 'trial_points', value: 9 };
  graph.nodes.push(write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  const before = structuredClone(project);
  const result = runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}));
  assert.deepEqual(result.writes, [{ scope: 'project', variableId: 'trial_points', initial: 4, value: 9 }]);
  assert.deepEqual(runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}, { trial_points: 9 })).writes, []);
  assert.deepEqual(runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}, { trial_points: 0 })).writes,
    [{ scope: 'project', variableId: 'trial_points', initial: 0, value: 9 }]);
  assert.throws(() => prepareBlueprintTrial(project, graph.id, {}, { trial_points: '9' }), /积分.*起始值/);
  assert.equal(project.variables[0].initial, 4);
  assert.deepEqual(project, before);
});

test('外部操作不在单独试算中执行，输入错误会在运行前拒绝', () => {
  const { graph } = createBlueprintEarlyReturnFixture();
  const project = createProject('输入隔离'); project.blueprints = [graph];
  assert.throws(() => prepareBlueprintTrial(project, graph.id, { count: 4, target: '2' }), /输入「查找值」/);
  const external = createBlueprintGraph('macro', '剧情蓝图'), call = blueprintNodeDefaults('callMacro');
  call.properties.graphId = external.id;
  graph.nodes.push(call); project.blueprints.push(external);
  for (const kind of ['showCharacter', 'random', 'playStory', 'showUiPage', 'waitTask'] as const) {
    external.nodes[1] = blueprintNodeDefaults(kind);
    const eligibility = blueprintTrialEligibility(project, graph.id);
    assert.ok(eligibility.problem);
    assert.match(eligibility.problem, /不执行「剧情蓝图」/);
    assert.deepEqual(eligibility.location, { graphId: external.id, nodeId: external.nodes[1].id });
    assert.throws(() => prepareBlueprintTrial(project, graph.id, {}), /不执行/);
  }
  external.nodes[1] = blueprintNodeDefaults('getVariable');
  external.nodes[1].properties.scope = 'page';
  assert.throws(() => prepareBlueprintTrial(project, graph.id, {}), /页面变量/);
});

test('递归调用不允许绕过隔离试算边界', () => {
  const project = createProject('禁止递归'), graph = createBlueprintGraph('function', '自我调用');
  graph.nodes.push(blueprintNodeDefaults('callFunction'));
  graph.nodes[1].properties.graphId = graph.id;
  project.blueprints = [graph];
  assert.match(blueprintTrialEligibility(project, graph.id).problem ?? '', /递归调用/);
});

test('试算只转交用到的蓝图和变量，嵌套用户节点按临时本机参数累加并跨等待返回', () => {
  const project = createProject('试算子图'), graph = createBlueprintGraph('function', '调用两次'), child = createBlueprintGraph('macro', '累加');
  project.variables.push({ id: 'points', name: '积分', type: 'number', initial: 5, persistent: true },
    { id: 'unused', name: '无关参数', type: 'number', initial: 100, persistent: false });
  project.blueprints = [graph, child, createBlueprintGraph('function', '无关蓝图')];
  project.blueprints[2].nodes.push(blueprintNodeDefaults('playStory'));
  const first = blueprintNodeDefaults('callMacro'), second = blueprintNodeDefaults('callMacro'), finish = blueprintNodeDefaults('setOutput');
  first.properties.graphId = second.properties.graphId = child.id;
  graph.nodes.push(first, second, finish);
  graph.exposedOutputs = [blueprintPin('total', '合计', 'output', 'number', 7), blueprintPin('other', '其他', 'output', 'number', 3)];
  finish.properties.outputId = 'total';
  const read = blueprintNodeDefaults('getVariable'), add = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  read.properties = { scope: 'player', variableId: 'points' };
  write.properties = { ...read.properties };
  add.properties = { operation: 'add', b: 1 };
  const delay = blueprintNodeDefaults('delay'), output = blueprintNodeDefaults('setOutput');
  delay.properties.seconds = 120.25;
  output.properties.outputId = 'other';
  child.exposedOutputs = [blueprintPin('other', '新积分', 'output', 'number', 0)];
  child.nodes.push(read, add, write, delay, output);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(child, child.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, read.id, 'value', add.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(child, add.id, 'result', write.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(child, write.id, 'exec_out', delay.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, delay.id, 'exec_out', output.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, read.id, 'value', output.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', first.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, first.id, 'exec_out', second.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, second.id, 'exec_out', finish.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, second.id, 'out_other', finish.id, 'value'), undefined);
  const before = structuredClone(project);
  const request = prepareBlueprintTrial(project, graph.id, { unknown: 42 });
  assert.deepEqual(request.inputs, {});
  assert.deepEqual(request.blueprints.map(item => item.id).sort(), [graph.id, child.id].sort());
  assert.deepEqual(request.variables.map(item => item.id), ['points']);
  const result = runBlueprintTrial(structuredClone(request));
  assert.deepEqual(result.outputs, { total: 7, other: 3 });
  assert.deepEqual(result.writtenOutputs, ['total']);
  assert.equal(result.waitSeconds, 240.5);
  assert.deepEqual(result.steps.flatMap(step => step.call ? [step.call.outputs?.other.value] : []), [6, 7]);
  assert.deepEqual(result.steps.filter(step => step.nodeId === write.id).map(step => step.readings?.map(reading => reading.value)), [[5, 6], [6, 7]]);
  assert.deepEqual(result.steps.filter(step => step.nodeId === output.id).map(step => step.readings?.map(reading => reading.value)), [[6], [7]]);
  assert.deepEqual(result.steps.filter(step => step.nodeId === finish.id).map(step => step.readings?.map(reading => reading.value)), [[7]]);
  assert.equal(result.steps.some(step => step.nodeId === delay.id && !!step.readings), false);
  assert.deepEqual(result.steps.filter(step => step.nodeId === delay.id).map(step => [step.graphId, step.waitSeconds]), [[child.id, 120.25], [child.id, 120.25]]);
  assert.deepEqual(result.writes, [{ scope: 'player', variableId: 'points', initial: 5, value: 7 }]);
  const adjusted = runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}, { points: 0, unused: -1 }));
  assert.deepEqual(adjusted.outputs, { total: 2, other: 3 });
  assert.deepEqual(adjusted.writes, [{ scope: 'player', variableId: 'points', initial: 0, value: 2 }]);
  assert.deepEqual(runBlueprintTrial(request), result);
  assert.deepEqual(project, before);
});

test('试算起始值保留关闭、空文字和空素材，校验素材类型，不把运行时数据当作普通参数', () => {
  const project = createProject('覆盖起始值'), graph = createBlueprintGraph('macro', '检查配置');
  project.blueprints = [graph];
  project.assets.push({ id: 'image', name: '插图', kind: 'image', path: 'assets/test.png' },
    { id: 'music', name: '音乐', kind: 'audio', path: 'assets/test.ogg' });
  project.variables.push({ id: 'enabled', name: '启用', type: 'boolean', initial: true, persistent: true },
    { id: 'title', name: '标题', type: 'string', initial: '默认', persistent: false },
    { id: 'cover', name: '封面', type: 'asset', assetKind: 'image', initial: 'image', persistent: false });
  for (const variable of project.variables) {
    const read = blueprintNodeDefaults('getVariable');
    read.properties = { variableId: variable.id, scope: variable.persistent ? 'player' : 'project' };
    graph.nodes.push(read);
  }
  const before = structuredClone(project);
  const request = prepareBlueprintTrial(project, graph.id, {}, { enabled: false, title: '', cover: '' });
  assert.deepEqual(request.variables.map(variable => variable.initial), [false, '', '']);
  assert.throws(() => prepareBlueprintTrial(project, graph.id, {}, { cover: 'music' }), /封面.*素材/);
  assert.throws(() => prepareBlueprintTrial(project, graph.id, {}, { cover: 'unknown' }), /封面.*素材/);
  assert.deepEqual(project, before);
  project.variables[1].source = 'dialogue';
  assert.throws(() => prepareBlueprintTrial(project, graph.id, {}, { title: '临时值' }), /游戏运行时/);
});

test('零秒等待可续跑，负数等待给出原因，长循环按同一次试算的总预算终止', () => {
  const project = createProject('等待预算'), graph = createBlueprintGraph('macro', '循环等待');
  const loop = blueprintNodeDefaults('forLoop'), delay = blueprintNodeDefaults('delay');
  project.blueprints = [graph]; graph.nodes.push(loop, delay);
  loop.properties.lastIndex = 2; delay.properties.seconds = 0;
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', loop.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, loop.id, 'loop_body', delay.id, 'exec_in'), undefined);
  const run = () => runBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}));
  assert.deepEqual(run().steps.filter(step => step.nodeId === delay.id).map(step => step.waitSeconds), [0, 0, 0]);
  delay.properties.seconds = -1;
  assert.throws(run, /等待时长不能为负数/);
  const negative = tryBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}));
  assert.ok('problem' in negative);
  assert.deepEqual(negative.location, { graphId: graph.id, nodeId: delay.id });
  assert.deepEqual(negative.steps?.filter(step => step.nodeId === delay.id).map(step => step.stopped), [true]);
  assert.deepEqual(negative.readings, []);
  delay.properties.seconds = 1; loop.properties.lastIndex = 4000;
  const exceeded = tryBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}));
  assert.ok('problem' in exceeded);
  assert.match(exceeded.problem, /步骤预算.*循环次数/);
  assert.equal(exceeded.location, undefined);
  assert.ok(exceeded.steps && exceeded.steps.length > 50 && exceeded.steps.length < 10000);
});

test('同一公式分轮记录全部实际连线值，跨调试包和等待后可按步骤回看', () => {
  const project = createProject('逐步检查积分');
  const { graph, loop, divide, round, write, wait, remaining } = addTrialShareGraph(project);
  loop.properties.lastIndex = 80;
  const before = structuredClone(project);
  const request = prepareBlueprintTrial(project, graph.id, { people: 81 });
  const result = structuredClone(runBlueprintTrial(request));
  const writes = result.steps.filter(step => step.nodeId === write.id);
  assert.equal(writes.length, 80);
  assert.equal(result.outputs.share, 120);
  assert.equal(result.waitSeconds, 20);
  assert.equal(result.steps.some(step => step.nodeId === wait.id && step.readings), false);
  for (const [index, step] of writes.entries()) {
    const quantity = 80 - index;
    const observed = step.readings?.map(reading => {
      const link = graph.links.find(item => item.id === reading.linkId);
      assert.ok(link);
      return [link.toNodeId, link.toPinId, reading.value];
    });
    assert.deepEqual(observed, [
      [divide.id, 'a', 120], [remaining.id, 'a', 81], [remaining.id, 'b', index + 1], [divide.id, 'b', quantity],
      [round.id, 'value', 120 / quantity], [write.id, 'value', Math.round(120 / quantity)],
    ]);
  }
  assert.deepEqual(project, before);
});

test('单步读值不混入同一节点上次的值，空文字、关闭和长文字保留显示语义', () => {
  const project = createProject('检查文字'), graph = createBlueprintGraph('function', '文字返回');
  project.blueprints = [graph];
  const choose = blueprintNodeDefaults('select'), text = blueprintNodeDefaults('getInput'), enabled = blueprintNodeDefaults('getInput');
  const write = blueprintNodeDefaults('setOutput');
  graph.exposedInputs.push(blueprintPin('text', '内容', 'input', 'string', ''), blueprintPin('enabled', '开启', 'input', 'boolean', false));
  graph.exposedOutputs.push(blueprintPin('message', '文字', 'output', 'string', ''));
  enabled.properties.inputId = 'enabled'; text.properties.inputId = 'text'; write.properties.outputId = 'message';
  choose.properties.true_value = '已开启';
  graph.nodes.push(choose, text, enabled, write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, enabled.id, 'value', choose.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(graph, text.id, 'value', choose.id, 'false_value'), undefined);
  assert.equal(connectBlueprintPins(graph, choose.id, 'result', write.id, 'value'), undefined);
  const run = (value: string, enabled: boolean) => runBlueprintTrial(prepareBlueprintTrial(project, graph.id, { text: value, enabled }));
  assert.deepEqual(run('', false).steps.at(-1)?.readings?.map(item => item.value), [false, '', '']);
  const long = '行'.repeat(4001), result = run(long, false);
  assert.equal(result.outputs.message, long);
  assert.deepEqual(result.steps.at(-1)?.readings?.map(item => [item.value, !!item.truncated]), [[false, false], [long.slice(0, 4000), true], [long.slice(0, 4000), true]]);
  assert.deepEqual(run(long, true).steps.at(-1)?.readings?.map(item => item.value), [true, '已开启']);
});

test('试算失败定位子图最内层公式，保留失败当轮的实际读值与执行路线，排除中间结果', () => {
  const project = createProject('分配积分');
  const { graph, loop, divide, write, wait } = addTrialShareGraph(project);
  const caller = createBlueprintGraph('function', '结算奖励'), call = blueprintNodeDefaults('callMacro');
  call.properties = { graphId: graph.id, arg_people: 3, arg_points: 90 };
  caller.nodes.push(call); project.blueprints.push(caller);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  const before = structuredClone(project);
  const failure = structuredClone(tryBlueprintTrial(prepareBlueprintTrial(project, caller.id, {})));
  assert.ok('problem' in failure);
  assert.match(failure.problem, /除数不能为零/);
  assert.deepEqual(failure.location, { graphId: graph.id, nodeId: divide.id });
  assert.deepEqual(failure.readings?.map(item => [item.name, item.value]), [['第一个数', 90], ['第二个数', 0]]);
  assert.equal(failure.steps?.filter(step => step.nodeId === loop.id).length, 3);
  assert.equal(failure.steps?.filter(step => step.nodeId === wait.id && step.waitSeconds === 0.25).length, 2);
  assert.deepEqual(failure.steps?.filter(step => step.nodeId === write.id).map(step => step.stopped), [undefined, undefined, true]);
  assert.equal(failure.steps?.at(-1)?.nodeId, write.id);
  assert.deepEqual(failure.steps?.at(-1)?.readings?.map(reading => reading.value), [90, 3, 3, 0]);
  const interrupted = failure.steps?.find(step => step.nodeId === call.id && step.graphId === caller.id)?.call;
  assert.deepEqual(interrupted?.inputs, { people: { value: 3 }, points: { value: 90 } });
  assert.equal(interrupted?.outputs, undefined);
  assert.equal('result' in failure, false);
  assert.equal('writes' in failure, false);
  const success = tryBlueprintTrial(prepareBlueprintTrial(project, graph.id, { people: 4, points: 90 }));
  assert.ok('result' in success);
  assert.equal(success.result.outputs.share, 90);
  assert.equal(success.result.waitSeconds, 0.75);
  assert.equal(success.result.steps.some(step => step.stopped), false);
  assert.deepEqual(project, before);
});

test('编译问题和断开的缺失调用在执行前提供定位，损坏的目标不生成虚假路线', () => {
  const project = createProject('试算错误定位');
  const { graph, divide } = addTrialShareGraph(project);
  divide.properties.operation = 'unknown';
  const failure = tryBlueprintTrial(prepareBlueprintTrial(project, graph.id, {}));
  assert.ok('problem' in failure);
  assert.match(failure.problem, /运算符/);
  assert.deepEqual(failure.location, { graphId: graph.id, nodeId: divide.id });
  assert.equal(failure.steps, undefined);
  const missing = blueprintNodeDefaults('callMacro');
  missing.properties.graphId = 'removed';
  graph.nodes.push(missing);
  const eligibility = blueprintTrialEligibility(project, graph.id);
  assert.ok(eligibility.problem);
  assert.match(eligibility.problem, /缺少调用目标/);
  assert.deepEqual(eligibility.location, { graphId: graph.id, nodeId: missing.id });
});

test('未选择的计算分支不会为了错误定位重新求值', () => {
  const project = createProject('按需取值');
  const { graph, divide, round, write } = addTrialShareGraph(project);
  const choose = blueprintNodeDefaults('select');
  choose.properties = { condition: false, false_value: 123 };
  graph.nodes.push(choose);
  assert.equal(connectBlueprintPins(graph, divide.id, 'result', choose.id, 'true_value'), undefined);
  assert.equal(connectBlueprintPins(graph, choose.id, 'result', round.id, 'value'), undefined);
  const success = runBlueprintTrial(prepareBlueprintTrial(project, graph.id, { people: 1 }));
  assert.equal(success.outputs.share, 123);
  assert.deepEqual(success.steps.filter(step => step.nodeId === write.id).map(step => step.readings?.map(reading => reading.value)), [[123, 123], [123, 123], [123, 123]]);
  choose.properties.condition = true;
  const failure = tryBlueprintTrial(prepareBlueprintTrial(project, graph.id, { people: 1 }));
  assert.ok('problem' in failure);
  assert.equal(failure.location?.nodeId, divide.id);
  assert.equal(failure.steps?.at(-1)?.nodeId, write.id);
  assert.deepEqual(failure.readings?.map(item => item.value), [120, 0]);
});
