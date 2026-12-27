import assert from 'node:assert/strict';
import test from 'node:test';
import { godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { componentDefinitionV2 } from '../src/core/component-v2-contract';
import { addGameRuntimeObject } from '../src/core/game-runtime';
import { createProject } from '../src/core/model';
import { createPreviewComponentReader, previewComponentFieldLimit, previewComponentLimit, previewComponentTextLimit, type PreviewComponentInstance } from '../src/core/preview-component-watch';
import { previewRunOptions } from '../src/core/preview-origin';
import { PlaySession } from '../src/renderer/PlaySession';

function fixture() {
  const project = godotComponentsFixture();
  const host = project.gameRuntime!.objects[0], mount = host.components[0].behavior!;
  const item: PreviewComponentInstance = { hostId: host.id, mountId: mount.id, graphId: mount.graphId, active: true,
    state: { base: 10, count: 1, elapsed: .5 }, timers: { tick: 1 } };
  return { project, item, read: createPreviewComponentReader(project) };
}

test('按本次挂载、状态声明和计时入口核对，空快照清空上次实例', () => {
  const { read, item } = fixture();
  const packet = { total: 1, instances: [item] };
  const result = read(packet);
  assert.deepEqual(result.componentWatch, packet);
  item.state.count = 2;
  assert.equal(result.componentWatch!.instances[0].state.count, 1);
  const empty = { total: 0, instances: [] };
  assert.deepEqual(read(empty), { componentWatch: empty });
  assert.deepEqual(createPreviewComponentReader(createProject('旧作品'))(empty), {});
  assert.deepEqual(read(undefined), {});
  for (const invalid of [
    { hostId: 'host_b' }, { mountId: 'counter_b' }, { graphId: 'runtime_listener' }, { active: 1 },
    { state: { base: true } }, { state: { missing: 8 } }, { state: { elapsed: NaN } }, { timers: { other: 0 } },
    { timers: { tick: -1 } }, { timers: { tick: 1.5 } }, { timers: { tick: Number.MAX_SAFE_INTEGER + 1 } }, { epoch: 1 },
  ]) assert.deepEqual(read({ total: 1, instances: [{ ...item, ...invalid }] }), {});
  assert.deepEqual(read({ total: 2, instances: [item, item] }), {});
  assert.deepEqual(read({ total: 2, instances: [item] }), {});
  assert.deepEqual(read({ total: 99, instances: [] }), {});
});

test('Godot 切回标题时保留实例，错误快照不抹掉新位置或参数', () => {
  const { project, read, item } = fixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const session = new PlaySession(project);
  session.begin(project, project, previewRunOptions({ flowStart: 'title' }));
  const header = { sessionId: 'godot-watch', engine: 'godot', mode: 'embedded', message: '' } as const;
  assert.ok(session.receive({ ...header, kind: 'preview', phase: 'compiling' }));
  assert.ok(session.receive({ ...header, kind: 'preview', phase: 'running', firstFramePending: false }));
  const componentWatch = { total: 1, instances: [item] };
  const position = { ...header, kind: 'position', nodeId: passage.id, lineId: passage.lines[0].id, variables: { value_a: 11 } } as const;
  assert.ok(session.receive({ ...position, ...read(componentWatch) }));
  assert.deepEqual(session.read().position?.componentWatch, componentWatch);
  assert.ok(session.receive({ ...header, kind: 'preview', reading: {
    menu: 'title', mode: '', canAuto: false, canSkip: false, canSave: false, canLoad: true, canBack: false, clean: false, reviewing: false,
  } }));
  assert.deepEqual(session.read().position?.componentWatch, componentWatch);
  const next = { ...position, lineId: passage.lines[1].id, variables: { value_a: 12 } };
  assert.ok(session.receive({ ...next, ...read({ ...componentWatch, total: 10000 }) }));
  assert.deepEqual(session.read().position, next);
});

test('组件观察保留停用和截断标记，按字符数及已声明的字段数限制状态', () => {
  const { project, item } = fixture();
  const definition = componentDefinitionV2(project.blueprints.find(graph => graph.id === item.graphId));
  assert.ok(definition?.state);
  const fields = Array.from({ length: previewComponentFieldLimit }, (_, index) => `label_${index}`);
  for (const id of fields) definition.state.push({ id, name: id, type: 'string', initial: '' });
  const read = createPreviewComponentReader(project);
  const text = '灯'.repeat(previewComponentTextLimit - 1) + '🌙';
  const state = Object.fromEntries(fields.map(id => [id, text]));
  const sample = { ...item, active: false, clipped: true, state };
  const packet = { total: 1, instances: [sample] };
  assert.deepEqual(read(packet), { componentWatch: packet });
  for (const invalid of [{ ...state, base: 0 }, { ...state, label_0: text + '灯' }, { ...state, label_0: [text] }]) {
    assert.deepEqual(read({ total: 1, instances: [{ ...sample, state: invalid }] }), {});
  }
});

test('组件实例超过上限时保留总数，样本数必须等于上限', () => {
  const { project, item } = fixture();
  const template = project.gameRuntime!.objects[0].components[0];
  const total = previewComponentLimit + 1;
  const instances = Array.from({ length: total }, (_, index) => {
    const host = addGameRuntimeObject(project, `钟塔 ${index}`, () => `clock_${index}`);
    const mountId = `counter_${index}`;
    host.components.push({ ...template, id: mountId, behavior: { ...template.behavior!, id: mountId } });
    return { ...item, hostId: host.id, mountId };
  });
  const read = createPreviewComponentReader(project);
  const packet = { total, instances: instances.slice(0, previewComponentLimit) };
  assert.deepEqual(read(packet), { componentWatch: packet });
  assert.deepEqual(read({ total, instances }), {});
  assert.deepEqual(read({ total, instances: instances.slice(0, previewComponentLimit - 1) }), {});
});
