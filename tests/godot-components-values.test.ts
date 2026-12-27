import assert from 'node:assert/strict';
import test from 'node:test';
import { addGodotComponentLists, godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { blueprintPin } from '../src/core/blueprint';
import { componentRuntimeKey, componentRuntimeLease, createComponentRuntimeSnapshot, mountComponentRuntime } from '../src/core/component-v2-state';
import { projectSchema, type Project } from '../src/core/model';
import { createRuntimeComponentExecutor } from '../src/core/runtime-component-transaction';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = godotComponentsFixture();
  addGodotComponentLists(project);
  const sender = project.blueprints.find(graph => graph.id === 'parcel_sender')!;
  const first = project.gameRuntime!.objects.find(object => object.id === 'post_a')!.components[0].behavior!;
  return { project, sender, first };
}

function errors(project: Project) {
  return compileGodotStory(project, {}, 'invalid-component-values').diagnostics.map(issue => issue.message).join(' ');
}

test('常驻与在场清单共用程序，保留每个挂载的值、列表约束、状态项类型和双向消息声明', () => {
  const project = projectSchema.parse(fixture().project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const original = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'component-values');
  assert.deepEqual(diagnostics, []);
  const host = book.componentHost!;
  const owner = (id: string) => host.instances.find(item => item.id === id)!;
  const first = owner('parcel_a'), second = owner('parcel_b'), scene = owner('scene_parcel');
  assert.deepEqual([first.inputs.rows, second.inputs.rows, scene.inputs.rows], [[1, 2], [10], [3]]);
  assert.deepEqual(first.inputs.empty_rows, []);
  assert.equal(first.inputRules.rows.maxItems, 3);
  assert.equal(first.inputRules.rows.min, 0);
  assert.equal(first.inputRules.empty_rows.maxItems, 0);
  assert.deepEqual(scene.itemTypes, { rows: 'number', poses: 'uiTransform' });
  assert.deepEqual(first.fields['counters:1'], { id: 'list_starts', type: 'number', access: 'readWrite' });
  assert.deepEqual(first.emits, { 'parcel.rows': 'list', 'parcel.host': 'component' });
  assert.deepEqual(owner('scene_box').receives, first.emits);
  assert.equal(owner('parcel_box').sources.incoming.key, 'message');
  assert.equal(owner('scene_box').sources.incoming.key, 'value');
  assert.equal(scene.graphId, first.graphId);
  assert.notEqual(first.inputs.poses, second.inputs.poses);
  assert.notEqual(first.state.poses, scene.state.poses);
  assert.ok(Array.isArray(first.inputs.poses) && Array.isArray(first.state.poses));
  first.inputs.poses.pop();
  first.state.poses.pop();
  assert.deepEqual(second.inputs.poses, [{ x: .25, opacity: .5 }]);
  assert.deepEqual(scene.state.poses, [{ x: 0 }]);
  assert.deepEqual(project, original);
});

test('同一份收发蓝图经过编辑器事务，列表、发送对象、事件引脚及可选字段回落与实机夹具一致', () => {
  const { project } = fixture();
  const executor = createRuntimeComponentExecutor(project);
  assert.deepEqual(executor.problems, []);
  let snapshot = createComponentRuntimeSnapshot();
  function attach(mountId: string) {
    const mount = executor.mounts.find(item => item.id === mountId)!;
    const identity = { pageId: 'runtime', pageToken: 1, hostId: mount.hostId, mountId };
    snapshot = mountComponentRuntime(snapshot, identity, mount.binding.graph.id, mount.state);
    return componentRuntimeLease(snapshot, identity)!;
  }
  const sender = attach('parcel_b'), listener = attach('parcel_box');
  const getVariable = (id: string) => project.variables.find(item => item.id === id)?.initial;
  const sent = executor.execute({ snapshot, lease: sender, eventId: 'show', getVariable });
  assert.deepEqual(sent.variables, { list_starts: 1 });
  assert.deepEqual(sent.snapshot.messages.map(item => [item.name, item.payload, item.sender?.hostId]), [
    ['parcel.rows', [10], 'post_b'], ['parcel.host', 'post_b', 'post_b'],
  ]);
  const received = executor.execute({ snapshot: sent.snapshot, lease: listener, eventId: 'rows', getVariable,
    payload: { messageName: 'parcel.rows', message: [10], source: 'post_b' } });
  const finished = executor.execute({ snapshot: received.snapshot, lease: listener, eventId: 'host', getVariable,
    payload: { messageName: 'parcel.host', message: 'post_b', source: 'post_b' } });
  assert.deepEqual(finished.snapshot.instances[componentRuntimeKey(listener)].state,
    { rows: [10], direct: [10], fallback: [9], source: 'post_b', reference: 'post_b' });
  assert.throws(() => executor.execute({ snapshot, lease: listener, eventId: 'rows', getVariable,
    payload: { messageName: 'parcel.rows', message: [1, '错误项'] } }), /来件.*第 2 项/);
});

test('变量引用列表逐项检查授权，事件、裸常量和页面对象不能代替有效引用', () => {
  const { project, first, sender } = fixture();
  first.inputs.counters = { source: 'list', itemType: 'variable', values: ['list_starts'], access: 'read' };
  assert.match(errors(project), /甲信使.*计数参数.*权限/);
  first.inputs.counters = { source: 'list', itemType: 'variable', values: ['list_spare'], access: 'readWrite' };
  assert.match(errors(project), /甲信使.*未获得.*权限/);
  first.inputs.counters = { source: 'message' };
  assert.match(errors(project), /甲信使.*明确授权/);
  first.inputs.counters = { source: 'constant', value: ['list_starts'] };
  assert.match(errors(project), /甲信使.*显式选择目标/);
  sender.componentDefinition!.fields!.counters = { type: 'list', itemType: 'component' };
  assert.match(errors(project), /常驻组件不能保存页面对象引用/);
  assert.match(errors(project), /在场组件不能保存页面对象引用/);
});

test('素材引用列表保留稳定标识和素材类型，逐项拒绝无效目标', () => {
  const { project, first, sender } = fixture();
  project.assets.push({ id: 'stamp', name: '邮票', kind: 'image', path: 'assets/stamp.png' },
    { id: 'bell', name: '门铃', kind: 'audio', path: 'assets/bell.ogg' });
  sender.exposedInputs.push(blueprintPin('icons', '图标', 'input', 'list'));
  sender.componentDefinition!.fields!.icons = { type: 'list', itemType: 'asset', assetKind: 'image' };
  first.inputs.icons = { source: 'list', itemType: 'asset', values: ['stamp'] };
  const { book, diagnostics } = compileGodotStory(project, {}, 'component-icons');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.componentHost!.references.assets?.stamp, 'image');
  assert.deepEqual(book.componentHost!.instances.find(owner => owner.id === first.id)!.inputs.icons, ['stamp']);
  for (const invalid of ['missing', 'bell']) {
    first.inputs.icons = { source: 'list', itemType: 'asset', values: ['stamp', invalid] };
    assert.match(errors(project), /甲信使.*图标.*素材不存在或类型不匹配/);
  }
});

test('非法列表初值、数量、数值范围和组件引用载荷在生成播放器数据时定位到挂载', () => {
  const { project, first, sender } = fixture();
  first.inputs.rows = { source: 'list', itemType: 'number', values: [1, 2, 3, 4] };
  assert.match(errors(project), /甲信使.*清单.*最多 3 项/);
  first.inputs.rows = { source: 'constant', value: [1, -1] };
  assert.match(errors(project), /甲信使.*清单.*第 2 项.*不能小于 0/);
  delete first.inputs.rows;
  const state = sender.componentDefinition!.state![0];
  state.initial = [false];
  assert.match(errors(project), /甲信使.*本次清单.*第 1 项/);
  state.initial = [];
  const send = sender.nodes.find(node => node.type === 'sendComponentMessage' && node.properties.message === 'parcel.host')!;
  sender.links = sender.links.filter(link => link.toNodeId !== send.id || link.toPinId !== 'value');
  send.properties.value = '无效 引用';
  assert.match(errors(project), /甲信使.*parcel[.]host.*固定载荷/);
});
