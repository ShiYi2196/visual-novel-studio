import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintMeasuredNodeSize } from '../src/core/blueprint-node-layout';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { assertBlueprintWireInsertIntact, blueprintWireInsertProblem, insertBlueprintNodeOnWire, prepareBlueprintWireStep } from '../src/core/blueprint-wire-insert';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { projectReadSnapshot } from '../src/core/project-mutation';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

function fixture() {
  const project = createProject('执行线插入'), graph = createBlueprintGraph('function', '有分支和汇合的流程');
  project.blueprints.push(graph);
  const branch = { ...blueprintNodeDefaults('branch'), x: 0, y: 0 };
  const delay = { ...blueprintNodeDefaults('delay'), x: 870, y: 0 };
  const seconds = { ...blueprintNodeDefaults('literal'), x: 400, y: 460 };
  seconds.properties.value = 3; seconds.pins[0].dataType = 'number';
  const finish = { ...blueprintNodeDefaults('return'), x: 1240, y: 0 };
  Object.assign(graph.nodes[0], { x: -360, y: 0 });
  graph.nodes.push(branch, delay, seconds, finish);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', branch.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'true', delay.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'false', delay.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, seconds.id, 'value', delay.id, 'seconds'), undefined);
  assert.equal(connectBlueprintPins(graph, delay.id, 'exec_out', finish.id, 'exec_in'), undefined);
  synchronizeBlueprintSignatures(project);
  const target = { graphId: graph.id, link: { ...graph.links[1] } };
  return { project, graph, branch, delay, seconds, finish, target };
}

test('只拆指定的分支线，原出口、汇合入口、旁路、数据依赖和其他节点原样保留', () => {
  const { project, graph, target } = fixture(), before = structuredClone(project), original = before.blueprints[0];
  const source = blueprintNodeDefaults('delay'), pending = structuredClone(source);
  assert.equal(blueprintWireInsertProblem(graph, target), undefined);
  assert.equal(prepareBlueprintWireStep(project, graph, source).problem, undefined);
  assert.deepEqual(project, before);
  const { node } = insertBlueprintNodeOnWire(project, graph, target, source);
  assert.deepEqual(source, pending); assert.notEqual(node, source);
  assert.deepEqual(graph.nodes, [...original.nodes, node]);
  assert.deepEqual(graph.links, [original.links[0], { ...target.link, toNodeId: node.id, toPinId: 'exec_in' },
    { ...target.link, id: graph.links[2].id, fromNodeId: node.id, fromPinId: 'exec_out' }, ...original.links.slice(2)]);
  assert.equal(new Set(graph.links.map(link => link.id)).size, original.links.length + 1);
  synchronizeBlueprintSignatures(project, before);
  assertBlueprintWireInsertIntact(original, graph, target.link, node.id);
  assert.deepEqual(validateBlueprints(project).filter(problem => problem.severity === 'error'), []);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).blueprints, project.blueprints);
});

test('事件出口和控制器的非默认执行入口按原引脚接回，不猜 exec_in', () => {
  const { graph, project } = fixture(), gate = blueprintNodeDefaults('gate');
  graph.nodes.push(gate);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', gate.id, 'reset'), undefined);
  const link = { ...graph.links.at(-1)! };
  const { node } = insertBlueprintNodeOnWire(project, graph, { graphId: graph.id, link }, blueprintNodeDefaults('delay'));
  assert.deepEqual(graph.links.at(-2), { ...link, toNodeId: node.id, toPinId: 'exec_in' });
  assert.deepEqual(graph.links.at(-1), { ...link, id: graph.links.at(-1)!.id, fromNodeId: node.id, fromPinId: 'exec_out' });
});

test('菜单预检和提交都拒绝纯数据、事件、终止、分支、循环、多入口与失效调用，预检不写冻结图', () => {
  const { graph, project, target } = fixture(), before = structuredClone(project);
  Object.freeze(graph);
  const types: BlueprintNode['type'][] = ['literal', 'comment', 'event', 'eventClick', 'return', 'startGame', 'playStory', 'branch', 'sequence', 'forLoop', 'gate', 'doOnce', 'waitTask', 'throttle', 'confirmMessage', 'callFunction'];
  const multiple = blueprintNodeDefaults('delay'), ambiguous = blueprintNodeDefaults('delay');
  multiple.pins.push(blueprintPin('another', '另一入口', 'input'));
  ambiguous.pins.push(blueprintPin('exec_out', '重名', 'output', 'string'));
  for (const source of [...types.map(type => blueprintNodeDefaults(type)), multiple, ambiguous]) {
    const snapshot = structuredClone(source);
    assert.ok(prepareBlueprintWireStep(project, graph, source).problem, source.type);
    assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, source), /执行入口|可调用/);
    assert.deepEqual(source, snapshot); assert.deepEqual(project, before);
  }
});

test('连线身份、方向或端点改变，同一执行出口多线、重复标识、环路及不可编辑图均拒绝且不改图', () => {
  const cases: Array<(data: ReturnType<typeof fixture>) => void> = [
    ({ target }) => { target.graphId = 'other'; },
    ({ graph }) => { graph.links.splice(1, 1); },
    ({ graph, finish }) => { graph.links[1].toNodeId = finish.id; },
    ({ branch }) => { branch.pins = branch.pins.filter(pin => pin.id !== 'true'); },
    ({ branch }) => { branch.pins.find(pin => pin.id === 'true')!.direction = 'input'; },
    ({ delay }) => { delay.pins.push(blueprintPin('exec_in', '重复', 'input')); },
    ({ graph, delay }) => { graph.nodes.push(structuredClone(delay)); },
    ({ graph }) => { graph.links.push({ ...graph.links[1] }); },
    ({ graph, finish }) => { graph.links.push({ ...graph.links[1], id: 'extra_wire', toNodeId: finish.id }); },
    ({ graph, branch }) => { graph.links[4].toNodeId = branch.id; },
    ({ graph }) => { graph.native = { packageId: 'author.package', entryId: 'entry' }; },
    ({ graph }) => { graph.script = { version: 1, language: 'vns-ts', source: '' }; },
    ({ graph }) => { graph.timeline = { tracks: [], clips: [] }; },
  ];
  for (const change of cases) {
    const data = fixture(); change(data);
    const { project, graph, target } = data, before = structuredClone(project);
    assert.ok(blueprintWireInsertProblem(graph, target));
    assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, blueprintNodeDefaults('delay')));
    assert.deepEqual(project, before);
  }
});

test('新节点标识冲突、节点或连线已满时不先拆线，净增加一条线恰好到上限可提交', () => {
  const { project, graph, target, delay } = fixture(), before = structuredClone(project);
  assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, delay), /标识冲突/);
  assert.deepEqual(project, before);
  const sequence = blueprintNodeDefaults('sequence'); sequence.pins = [sequence.pins[0]]; graph.nodes.push(sequence);
  while (graph.links.length < 2047) {
    const index = graph.links.length, pin = blueprintPin('then_' + index, '步骤', 'output');
    sequence.pins.push(pin);
    graph.links.push({ ...target.link, id: 'extra_' + index, fromNodeId: sequence.id, fromPinId: pin.id });
  }
  insertBlueprintNodeOnWire(project, graph, target, blueprintNodeDefaults('delay'));
  assert.equal(graph.links.length, 2048);
  const current = { graphId: graph.id, link: { ...graph.links[1] } };
  const full = structuredClone(project);
  assert.throws(() => insertBlueprintNodeOnWire(project, graph, current, blueprintNodeDefaults('delay')), /2048/);
  assert.deepEqual(project, full);
  graph.links.pop();
  while (graph.nodes.length < 512) graph.nodes.push(blueprintNodeDefaults('comment'));
  const limit = structuredClone(project);
  assert.throws(() => insertBlueprintNodeOnWire(project, graph, current, blueprintNodeDefaults('delay')), /512/);
  assert.deepEqual(project, limit);
});

function call(graph: BlueprintGraph) {
  const node = blueprintNodeDefaults('callFunction'); node.properties.graphId = graph.id; node.pins = callablePins(graph); return node;
}

test('显式模块调用复用接口与权限校验，拒绝间接递归、未授权组件调用及页面环境缺失的能力', () => {
  const { project, graph, target } = fixture(), called = createBlueprintGraph('function', '后续动作');
  called.exposedInputs.push(blueprintPin('text', '文字', 'input', 'string', '开始'));
  project.blueprints.push(called);
  const source = call(called);
  assert.equal(prepareBlueprintWireStep(project, graph, source, 'ui').problem, undefined);
  graph.componentDefinition = { version: 2 };
  assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, source), /已声明能力/);
  delete graph.componentDefinition;
  const recursive = call(graph); called.nodes.push(recursive);
  assert.equal(connectBlueprintPins(called, called.nodes[0].id, 'exec', recursive.id, 'exec_in'), undefined);
  assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, source), /循环/);
  const dialogue = blueprintNodeDefaults('startDialogue');
  called.nodes[1] = dialogue; called.links[0].toNodeId = dialogue.id;
  const before = structuredClone(project);
  for (const step of [dialogue, source]) {
    assert.match(prepareBlueprintWireStep(project, graph, step, 'ui').problem!, /当前台词/);
    assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, step, 'ui'), /当前台词/);
    assert.deepEqual(project, before);
  }
  const inserted = insertBlueprintNodeOnWire(project, graph, target, source, 'story');
  assert.deepEqual(inserted.node.pins, callablePins(called)); assert.equal(inserted.node.properties.graphId, called.id);
});

test('从通用画布打开事件图也不能插入依赖当前台词的节点', () => {
  const { project, graph, target } = fixture();
  graph.kind = 'ui';
  const before = structuredClone(project), source = blueprintNodeDefaults('startDialogue');
  assert.match(prepareBlueprintWireStep(project, graph, source).problem!, /当前台词/);
  assert.throws(() => insertBlueprintNodeOnWire(project, graph, target, source), /当前台词/);
  assert.deepEqual(project, before);
});

test('按实测宽度在连线中间放置，有遮挡时选就近空位而不移动已有节点', () => {
  for (const blocked of [false, true]) {
    const { project, graph, branch, seconds, delay, target } = fixture();
    const step = blueprintNodeDefaults('delay'), size = blueprintMeasuredNodeSize(step);
    const left = Math.round((branch.x + 320 + delay.x - size.width) / 2);
    if (blocked) Object.assign(seconds, { x: left + size.width - 5, y: 0 });
    const before = structuredClone(graph.nodes);
    const { node } = insertBlueprintNodeOnWire(project, graph, target, step, undefined, new Map([[branch.id, { width: 320 }], [seconds.id, { height: 500 }]]));
    assert.equal(node.x, left); assert.equal(node.y, blocked ? -size.height - 32 : 0);
    assert.deepEqual(graph.nodes.slice(0, -1), before);
  }
});

test('执行线间距不足时优先留出已有数据线的路径，后续插入计算仍在两端之间', () => {
  const { project, graph, branch, delay, seconds, target } = fixture();
  delay.x = 370;
  seconds.x = branch.x; seconds.y = 360;
  const data = { graphId: graph.id, link: { ...graph.links[3] } };
  const { node: step } = insertBlueprintNodeOnWire(project, graph, target, blueprintNodeDefaults('delay'));
  assert.ok(step.y < 0);
  const { node: calculation } = insertBlueprintNodeOnWire(project, graph, data, blueprintNodeDefaults('round'));
  assert.ok(calculation.y > delay.y && calculation.y + blueprintMeasuredNodeSize(calculation).height < seconds.y);
});

function edit(draft: Project, before: Project) {
  const graph = draft.blueprints[0], link = { ...graph.links[1] };
  const { node } = insertBlueprintNodeOnWire(projectReadSnapshot(draft), graph, { graphId: graph.id, link }, blueprintNodeDefaults('delay'));
  synchronizeBlueprintSignatures(draft, before);
  assertBlueprintWireInsertIntact(before.blueprints[0], projectReadSnapshot(draft).blueprints[0], link, node.id);
}

test('两次连续插入各占一个撤销步骤，重做恢复相同标识，宿主权限拒绝不留记录', () => {
  const { project } = fixture();
  let permit = false;
  const history = new ProjectEditHistory(project, { allow: () => permit, reset() {} }, () => {});
  const insert = () => history.commitUi('在执行线上插入蓝图节点', edit, { separate: true });
  assert.equal(insert(), false); assert.equal(history.canUndo, false); assert.equal(history.project, project);
  permit = true;
  insert(); const first = history.project;
  insert(); const second = history.project;
  assert.equal(second.blueprints[0].links.length, project.blueprints[0].links.length + 2);
  history.undo(); assert.deepEqual(history.project, first);
  history.undo(); assert.deepEqual(history.project, project); assert.equal(history.canUndo, false);
  history.redo(); history.redo(); assert.deepEqual(history.project, second);
});

test('接口同步若清掉其他依赖或改写新端点，整笔事务回滚', () => {
  const { project, graph } = fixture(), history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  for (const damage of [(target: BlueprintGraph) => { target.links.splice(4, 1); }, (target: BlueprintGraph) => { target.links[2].toPinId = 'missing'; }]) {
    assert.throws(() => history.commit('插入', draft => {
      const target = draft.blueprints[0], link = graph.links[1];
      const { node } = insertBlueprintNodeOnWire(project, target, { graphId: graph.id, link }, blueprintNodeDefaults('delay'));
      damage(target); assertBlueprintWireInsertIntact(graph, target, link, node.id);
    }), /取消/);
    assert.equal(history.project, project); assert.equal(history.canUndo, false);
  }
});
