import assert from 'node:assert/strict';
import test from 'node:test';
import { godotComponentScriptsFixture } from '../scripts/lib/godot-components-script-fixture';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { componentRuntimeKey, componentRuntimeLease, createComponentRuntimeSnapshot, mountComponentRuntime } from '../src/core/component-v2-state';
import { projectSchema, type Project } from '../src/core/model';
import { createRuntimeComponentExecutor } from '../src/core/runtime-component-transaction';
import { addSceneObject } from '../src/core/scene-world';
import { attachStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { createStoryObjectPreview } from '../src/core/story-object-preview';
import { storyObjectDefinitions } from '../src/core/story-objects';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = godotComponentScriptsFixture();
  const ledger = project.blueprints.find(graph => graph.id === 'script_ledger')!;
  const helper = project.blueprints.find(graph => graph.id === 'ledger_double')!;
  const scene = project.storyObjects![0].components[0];
  return { project, ledger, helper, scene };
}

function errors(project: Project) {
  return compileGodotStory(project, {}, 'component-script-invalid').diagnostics.map(issue => issue.message).join(' ');
}

test('从编辑模型挂载同一脚本到常驻与在场对象，只交付已绑定事件的安全语法树和同步函数', () => {
  const project = projectSchema.parse(godotComponentScriptsFixture());
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.ok(storyObjectDefinitions(project).some(graph => graph.id === 'script_ledger'));
  const before = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'component-script');
  assert.deepEqual(diagnostics, []);
  const host = book.componentHost!;
  assert.ok(host.scripts);
  assert.deepEqual(Object.keys(host.scripts), ['script_ledger']);
  const program = host.scripts.script_ledger;
  assert.equal(program.version, 2);
  assert.deepEqual(program.entries, { open: 'arrive', tick: 'pulse', counter: 'receive', rows: 'receive', close: 'depart' });
  assert.deepEqual(Object.keys(program.functions), ['arrive', 'pulse', 'receive', 'depart']);
  assert.deepEqual(program.functions.pulse.inputs, [{ id: 'count', type: 'number' }, { id: 'elapsed', type: 'number' }]);
  assert.equal(program.functions.pulse.output, 'number');
  assert.deepEqual(Object.keys(program.programs), ['ledger_double']);
  assert.equal(program.contracts.ledger_double.outputId, 'total');
  assert.deepEqual(Object.keys(host.programs), ['runtime_counter', 'runtime_listener']);
  assert.deepEqual(Object.keys(book.programs), []);
  assert.doesNotMatch(JSON.stringify(program.functions), /function arrive|未挂载的脚本函数|"source":|"text":/);
  const [home, scene] = host.instances.filter(owner => owner.graphId === 'script_ledger');
  assert.deepEqual([home.id, scene.id], ['ledger_home', 'ledger_scene']);
  assert.equal(home.activeId, 'active_b');
  assert.equal(scene.target?.kind, 'scene');
  assert.notEqual(home.state.history, scene.state.history);
  assert.deepEqual(home.events.map(event => event.entry), ['arrive', 'pulse', 'receive', 'receive', 'depart']);
  assert.deepEqual(home.fields.reader, { id: 'ledger_home_value', type: 'number', access: 'read' });
  assert.deepEqual(scene.fields['logs:1'], { id: 'ledger_scene_exits', type: 'number', access: 'readWrite' });
  assert.equal(scene.sources.amount.key, 'message');
  assert.equal(scene.sources.divisor.parameter, 'ledger_divisor');
  const release = compileGodotStory(project, { flowStart: 'launch', blueprintDebug: false }, 'release');
  assert.deepEqual(release.book.componentHost?.scripts, host.scripts);
  assert.deepEqual(project, before);
});

test('场景和场景布置对象可挂载同一脚本，切场时分别退出且不会重放常驻事件', () => {
  const initial = fixture();
  const sceneId = initial.project.scenes[0].id;
  const entityId = 'ledger_sign';
  const project = addSceneObject(initial.project, sceneId, { id: entityId, name: '账房招牌' });
  const target = { kind: 'scene', sceneId, entityId } as const;
  const { behavior } = attachStoryObjectBlueprint(project, target, initial.ledger.id);
  behavior.inputs = structuredClone(initial.scene.inputs);
  const { book, diagnostics } = compileGodotStory(project, {}, 'component-script-scene-object');
  assert.deepEqual(diagnostics, []);
  const instance = book.componentHost?.instances.find(item => item.id === behavior.id);
  assert.deepEqual(instance?.target, target);
  assert.equal(instance?.scriptVersion, 2);
  const preview = createStoryObjectPreview(project)!;
  const context = { variables: Object.fromEntries(project.variables.map(item => [item.id, item.initial])), incomplete: false };
  preview.scene(context, sceneId);
  preview.scene(context, sceneId);
  assert.equal(context.variables.ledger_scene_starts, 2);
  preview.scene(context, '');
  assert.equal(context.variables.ledger_scene_exits, 2);
  preview.scene(context, sceneId);
  assert.equal(context.variables.ledger_scene_starts, 4);
  assert.equal(context.variables.ledger_home_starts, 1);
  assert.equal(context.incomplete, false);
});

test('编辑预演事务与实机夹具共用脚本，按事件传参、回读待写值并保留消息快照', () => {
  const project = godotComponentScriptsFixture();
  const executor = createRuntimeComponentExecutor(project);
  assert.deepEqual(executor.problems, []);
  for (const [id, base, last] of [['ledger_home', 6, 2], ['ledger_scene', 14, 4]] as const) {
    const mount = executor.mounts.find(item => item.id === id)!;
    const identity = { hostId: mount.hostId, mountId: id, pageId: mount.scope, pageToken: 1 };
    const snapshot = mountComponentRuntime(createComponentRuntimeSnapshot(), identity, mount.binding.graph.id, mount.state);
    const lease = componentRuntimeLease(snapshot, identity)!;
    const getVariable = (key: string) => project.variables.find(variable => variable.id === key)?.initial;
    const opened = executor.execute({ snapshot, lease, eventId: 'open', getVariable });
    assert.deepEqual(opened.variables, { [id + '_value']: base, [id + '_starts']: 1 });
    assert.deepEqual(opened.snapshot.messages.map(item => [item.name, item.payload]), [['counter.ready', base], ['ledger.rows', [base, last, base]]]);
    const received = executor.execute({ snapshot: opened.snapshot, lease, eventId: 'rows', getVariable,
      payload: { messageName: 'ledger.rows', message: [base, last, base] } });
    const count = executor.execute({ snapshot: received.snapshot, lease, eventId: 'counter', getVariable,
      payload: { messageName: 'counter.ready', message: base } });
    const tick = executor.execute({ snapshot: count.snapshot, lease, eventId: 'tick', getVariable, payload: { count: 2, elapsed: 1 } });
    assert.deepEqual(tick.variables, { [id + '_value']: base + 2 });
    assert.deepEqual(tick.snapshot.instances[componentRuntimeKey(lease)].state, {
      base, count: 2, elapsed: 1, history: [base, last, base, -1], snapshot: [base, last, base], pose: { opacity: .5, x: .25 },
      messages: base, caption: `counter.ready=${base}/true`,
    });
    const closed = executor.execute({ snapshot: tick.snapshot, lease, eventId: 'close', getVariable });
    assert.deepEqual(closed.variables, { [id + '_exits']: 1 });
    assert.throws(() => executor.execute({ snapshot, lease, eventId: 'open', getVariable: key => key === 'ledger_divisor' ? 0 : getVariable(key) }), /除数/);
    assert.deepEqual(snapshot.messages, []);
    assert.deepEqual(snapshot.instances[componentRuntimeKey(lease)].state, mount.state);
  }
});

test('脚本缓存按实例复核变量槽，不能利用同参数的写权限、未绑定列表项或动态引用', () => {
  const { project, ledger, scene } = fixture();
  scene.inputs.logs = { source: 'list', itemType: 'variable', access: 'readWrite', values: ['ledger_scene_starts'] };
  const result = compileGodotStory(project, {}, 'component-script-slot');
  assert.match(result.diagnostics.map(issue => issue.message).join(' '), /在场对象.*depart.*logs:1.*读取权限/);
  assert.deepEqual(result.book.componentHost!.instances.filter(owner => owner.scriptVersion).map(owner => owner.id), ['ledger_home']);
  scene.inputs.logs = { source: 'message' };
  assert.match(errors(project), /在场对象.*明确授权/);
  scene.enabled = false;
  assert.equal(errors(project), '');
  ledger.script!.source = ledger.script!.source.replace('setVariable("current",', 'setVariable("reader",');
  assert.match(errors(project), /常驻账本.*arrive.*第 .* 行.*reader.*写入权限/);
});

test('脚本编译在挂载处拒绝越权操作、错误声明和无法解释的源码', () => {
  const { project, ledger } = fixture();
  const script = ledger.script!;
  const initial = script.source;
  for (const [statement, expected] of [
    ['setVariable("ledger_home_value", 1);', /ledger_home_value.*写入权限/],
    ['setState("base", false);', /实例状态.*base.*number/],
    ['setState("base", getStateNumber("unknown"));', /unknown.*未声明/],
    ['emitMessage("missing");', /missing.*发送能力/],
    ['emitMessage("ledger.rows", 1);', /ledger.rows.*载荷/],
    ['setText(listComponent(rows, 0), "非法目标");', /不能读写页面组件/],
    ['callBlueprint("ledger_double");', /ledger_double.*实参或返回值/],
    ['callBlueprint("runtime_listener");', /先在组件能力中声明/],
    ['unknownFunction();', /不支持调用/],
  ] as const) {
    script.source = initial.replace('let total = 0;', statement + ' let total = 0;');
    const result = compileGodotStory(project, {}, 'component-script-denied');
    assert.match(result.diagnostics.map(issue => issue.message).join(' '), expected);
    assert.deepEqual(result.book.componentHost?.scripts ?? {}, {});
  }
  script.source = initial;
  Object.assign(script, { language: 'unknown' });
  assert.match(errors(project), /第二版受限组件脚本/);
  Object.assign(script, { language: 'vns-ts', version: 1 });
  assert.match(errors(project), /脚本|函数|调用/);
});

test('同步函数不能直接访问作品变量，脚本组件也不能从剧情指令绕过挂载', () => {
  const { project, ledger, helper } = fixture();
  const read = blueprintNodeDefaults('getVariable');
  read.properties.variableId = 'value_a';
  helper.nodes.push(read);
  assert.match(errors(project), /普通作品变量节点/);
  helper.nodes.pop();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: ledger.id });
  assert.match(errors(project), /组件定义|挂载实例/);
});

test('辅助蓝图的语义差异和指定错误的函数入口会在生成运行数据前报告', () => {
  const { project, ledger, helper } = fixture();
  const calculation = helper.nodes.find(node => node.type === 'math')!;
  calculation.properties.operation = 'modulo';
  assert.match(errors(project), /账本数值翻倍.*取余/);
  calculation.properties.operation = 'multiply';
  const format = blueprintNodeDefaults('formatText');
  format.properties.format = '{value}{value}';
  helper.nodes.push(format);
  assert.match(errors(project), /账本数值翻倍.*固定格式/);
  helper.nodes.pop();
  ledger.componentDefinition!.events![1].scriptFunction = 'missing';
  assert.match(errors(project), /tick.*脚本函数不存在/);
});
