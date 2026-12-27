import assert from 'node:assert/strict';
import test from 'node:test';
import { godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { componentRuntimeKey } from '../src/core/component-v2-state';
import { projectSchema, type Project, type VariableValue } from '../src/core/model';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { nativeMainButtons } from '../src/core/ui-native-main';
import { validateProject } from '../src/core/validate';

function preview(project: Project, events: UiPreviewEvent[] = [], values: Record<string, VariableValue> = {}) {
  const result = previewUiLogic(project, [], 'ui:main', values, events, { timed: true, trace: true });
  const stops = result.trace?.entries.filter(entry => entry.kind === 'stop').map(entry => entry.reason);
  assert.equal(result.incomplete, false, stops?.join('\n'));
  assert.deepEqual(result.componentRuntime.messages, []);
  return result;
}

function instance(result: ReturnType<typeof preview>, hostId: string, mountId: string) {
  const identity = { pageId: '@game_runtime', pageToken: 0, hostId, mountId };
  const record = result.componentRuntime.instances[componentRuntimeKey(identity)];
  assert.ok(record, `缺少常驻实例 ${hostId}/${mountId}`);
  assert.deepEqual(record.identity, identity);
  return record;
}

function assertCounter(result: ReturnType<typeof preview>, suffix: 'a' | 'b', base: number, count: number, timerSeconds: number) {
  const record = instance(result, `host_${suffix}`, `counter_${suffix}`);
  assert.equal(record.graphId, 'runtime_counter');
  assert.deepEqual(record.state, { base, count, elapsed: count * .5 });
  assert.deepEqual(record.timers, { tick: { count, elapsed: timerSeconds, interval: .5, running: false } });
  assert.equal(result.variables[`value_${suffix}`], base + count);
  assert.equal(result.variables[`exits_${suffix}`], 0);
  return record;
}

test('常驻蓝图夹具通过工程校验，两个挂载依次启动并向独立实例投递数值消息', () => {
  const project = godotComponentsFixture();
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project), []);
  assert.equal(project.nodes.find(node => node.kind === 'passage')?.lines.length, 3);
  const result = preview(project);
  assert.equal(Object.keys(result.componentRuntime.instances).length, 3);
  assert.equal(assertCounter(result, 'a', 10, 0, 0).active, true);
  assert.equal(assertCounter(result, 'b', 20, 0, 0).active, true);
  assert.equal(result.variables.active_b, true);
  const listener = instance(result, 'host_listener', 'listener');
  assert.equal(listener.graphId, 'runtime_listener');
  assert.deepEqual(listener.state, {});
  assert.deepEqual(listener.timers, {});
  assert.equal(result.componentRuntime.messageSerial, 2);
  assert.equal(result.variables.message_sum, 30);
  assert.equal(result.variables.message_last, 20);
  const events = result.trace?.entries.filter(entry => entry.kind === 'event' && entry.pageId === '@game_runtime');
  assert.deepEqual(events?.map(entry => [entry.componentId, entry.nodeId]), [
    ['host_a', 'counter_show'], ['host_b', 'counter_show'],
    ['host_listener', 'listener_message'], ['host_listener', 'listener_message'],
  ]);
});

test('半秒边界触发定时事件，跨多周期推进时私有状态保留最近一次触发的秒数', () => {
  const project = godotComponentsFixture();
  const early = preview(project, [{ kind: 'advance', seconds: .25 }]);
  assertCounter(early, 'a', 10, 0, .25);
  assertCounter(early, 'b', 20, 0, .25);
  const first = preview(project, [{ kind: 'advance', seconds: .5 }]);
  assertCounter(first, 'a', 10, 1, .5);
  assertCounter(first, 'b', 20, 1, .5);
  const later = preview(project, [{ kind: 'advance', seconds: 1.25 }]);
  assertCounter(later, 'a', 10, 2, 1.25);
  assertCounter(later, 'b', 20, 2, 1.25);
  assert.equal(later.componentRuntime.messageSerial, 2);
});

test('画布根初始停用时乙保留初始状态，只有甲发送启动消息并计时', () => {
  const result = preview(godotComponentsFixture(), [{ kind: 'advance', seconds: .5 }], { active_b: false });
  assertCounter(result, 'a', 10, 1, .5);
  assert.equal(assertCounter(result, 'b', 0, 0, 0).active, false);
  assert.equal(result.componentRuntime.messageSerial, 1);
  assert.equal(result.variables.message_sum, 10);
  assert.equal(result.variables.message_last, 10);
});

test('停用乙保留半个周期，重新启用后从原进度继续且只启动一次', () => {
  const project = godotComponentsFixture();
  const pause: UiPreviewEvent[] = [
    { kind: 'advance', seconds: .75 },
    { kind: 'parameter', id: 'active_b', value: false },
    { kind: 'advance', seconds: 1 },
  ];
  const paused = preview(project, pause);
  assert.equal(assertCounter(paused, 'a', 10, 3, 1.75).epoch, 1);
  const inactive = assertCounter(paused, 'b', 20, 1, .75);
  assert.equal(inactive.active, false);
  assert.equal(inactive.epoch, 2);
  const resumed = preview(project, [...pause, { kind: 'parameter', id: 'active_b', value: true }, { kind: 'advance', seconds: .25 }]);
  assert.equal(assertCounter(resumed, 'a', 10, 4, 2).epoch, 1);
  const active = assertCounter(resumed, 'b', 20, 2, 1);
  assert.equal(active.active, true);
  assert.equal(active.epoch, 3);
  assert.equal(resumed.componentRuntime.messageSerial, 2);
  assert.equal(resumed.variables.message_sum, 30);
  assert.equal(resumed.variables.message_last, 20);
});

function quitAfter(events: UiPreviewEvent[]) {
  const project = godotComponentsFixture();
  const quit = nativeMainButtons(project).find(button => button.action === 'quit');
  assert.ok(quit);
  const request: UiPreviewEvent[] = [...events, { kind: 'click', componentId: quit.id }];
  const pending = preview(project, request);
  const confirmation = pending.layers.find(layer => layer.mode === 'confirm');
  assert.ok(confirmation);
  const closed = preview(project, [
    ...request,
    { kind: 'confirm', requestId: confirmation.instance, value: true },
    { kind: 'advance', seconds: .5 },
  ]);
  assert.equal(closed.closed, true);
  assert.deepEqual(closed.componentRuntime.instances, {});
  assert.equal(closed.componentRuntime.messageSerial, 2);
  return { pending, closed };
}

test('确认退出后各执行一次 hide，清零各自参数并释放所有常驻实例', () => {
  const { pending, closed } = quitAfter([{ kind: 'advance', seconds: 1 }]);
  assertCounter(pending, 'a', 10, 2, 1);
  assertCounter(pending, 'b', 20, 2, 1);
  assert.deepEqual(closed.variables, {
    value_a: 0, value_b: 0, exits_a: 1, exits_b: 1, message_sum: 30, message_last: 20, active_b: true,
  });
});

test('乙停用时退出只触发甲的 hide，乙的实例随常驻宿主一起释放', () => {
  const { pending, closed } = quitAfter([
    { kind: 'advance', seconds: .5 },
    { kind: 'parameter', id: 'active_b', value: false },
    { kind: 'advance', seconds: .5 },
  ]);
  assertCounter(pending, 'a', 10, 2, 1);
  assert.equal(assertCounter(pending, 'b', 20, 1, .5).active, false);
  assert.deepEqual(closed.variables, {
    value_a: 0, value_b: 21, exits_a: 1, exits_b: 0, message_sum: 30, message_last: 20, active_b: false,
  });
});
