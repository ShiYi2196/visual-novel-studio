import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { advanceComponentRuntimeTimers, closeComponentRuntimePage, componentRuntimeKey, componentRuntimeLease, componentRuntimeLeaseAlive, createComponentRuntimeSnapshot, enqueueComponentRuntimeMessage, finishComponentRuntimeTimer, mountComponentRuntime, nextComponentRuntimeTimer, setComponentRuntimeActive, setComponentRuntimeState, shiftComponentRuntimeMessage, type ComponentRuntimeIdentity } from '../src/core/component-v2-state';
import { componentV2StateRuntime } from '../src/runtime/component-v2-runtime';

const identity: ComponentRuntimeIdentity = { pageId: 'inventory', pageToken: 1, hostId: 'left', mountId: 'countdown' };

test('component state snapshots isolate mounts and restore their timers without replaying elapsed wall time', () => {
  const second = { ...identity, hostId: 'right' };
  let state = mountComponentRuntime(createComponentRuntimeSnapshot(), identity, 'countdown', { remaining: 8 }, { tick: 1 });
  state = mountComponentRuntime(state, second, 'countdown', { remaining: 15 }, { tick: 2 });
  const saved = state, lease = componentRuntimeLease(state, identity)!;
  state = setComponentRuntimeState(state, lease, { remaining: 7 }, (_name, value) => typeof value === 'number');
  const tick = advanceComponentRuntimeTimers(state, 1, () => true);
  assert.equal(tick.deliveries.length, 1);
  assert.equal(tick.deliveries[0].identity.hostId, 'left');
  assert.equal(saved.instances[componentRuntimeKey(identity)].state.remaining, 8);
  assert.equal(saved.instances[componentRuntimeKey(second)].state.remaining, 15);
  assert.equal(saved.instances[componentRuntimeKey(identity)].timers.tick.elapsed, 0);
  assert.equal(nextComponentRuntimeTimer(structuredClone(saved), () => true), 1);
  const closed = closeComponentRuntimePage(tick.snapshot, 'inventory', 1);
  assert.equal(componentRuntimeLeaseAlive(closed, lease), false);
  const reopened = mountComponentRuntime(closed, { ...identity, pageToken: 2 }, 'countdown', { remaining: 8 }, { tick: 1 });
  assert.equal(componentRuntimeLeaseAlive(reopened, lease), false);
  assert.equal(Object.values(reopened.instances)[0].state.remaining, 8);
});

test('component timer suspension distinguishes page presentation, object activity and a running callback', () => {
  let state = mountComponentRuntime(createComponentRuntimeSnapshot(), identity, 'counter', { remaining: 5 }, { tick: 1 });
  state = advanceComponentRuntimeTimers(state, .6, () => true).snapshot;
  const paused = advanceComponentRuntimeTimers(state, 20, () => false);
  assert.deepEqual(paused.snapshot, state);
  const tick = advanceComponentRuntimeTimers(state, .4, () => true), lease = componentRuntimeLease(state, identity)!;
  assert.equal(tick.deliveries.length, 1);
  const busy = advanceComponentRuntimeTimers(tick.snapshot, 3, () => true);
  assert.equal(busy.deliveries.length, 0);
  state = finishComponentRuntimeTimer(busy.snapshot, lease, 'tick');
  assert.equal(nextComponentRuntimeTimer(state, () => true), 1);
  state = setComponentRuntimeActive(state, identity, false);
  assert.equal(componentRuntimeLeaseAlive(state, lease), false);
  const reactivated = setComponentRuntimeActive(state, identity, true);
  assert.equal(componentRuntimeLeaseAlive(reactivated, lease), false);
  assert.equal(reactivated.instances[componentRuntimeKey(identity)].state.remaining, 5);
});

test('component messages preserve FIFO order and reject overflow or stale senders atomically', () => {
  let state = mountComponentRuntime(createComponentRuntimeSnapshot(), identity, 'counter', { remaining: 1 });
  const lease = componentRuntimeLease(state, identity)!;
  for (let index = 0; index < 256; index++) state = enqueueComponentRuntimeMessage(state, identity.pageId, identity.pageToken, '倒计时:结束', index, lease);
  const before = state;
  assert.throws(() => enqueueComponentRuntimeMessage(state, identity.pageId, identity.pageToken, 'overflow', false, lease), /256/);
  assert.equal(state, before);
  for (let index = 0; index < 256; index++) {
    const shifted = shiftComponentRuntimeMessage(state);
    assert.equal(shifted.message?.payload, index);
    state = shifted.snapshot;
  }
  state = setComponentRuntimeActive(state, identity, false);
  assert.throws(() => enqueueComponentRuntimeMessage(state, identity.pageId, identity.pageToken, 'stale', 0, lease), /停用/);
});

test('component state batch rejects an invalid later field without changing the earlier field or snapshot', () => {
  const state = mountComponentRuntime(createComponentRuntimeSnapshot(), identity, 'counter', { remaining: 5, finished: false });
  const before = structuredClone(state), lease = componentRuntimeLease(state, identity)!;
  assert.throws(() => setComponentRuntimeState(state, lease, { remaining: 0, missing: true }, () => true), /missing/);
  assert.deepEqual(state, before);
});

test('Python component state and timer kernel preserves the same copy-on-write lease and FIFO behavior', () => {
  const runtime = componentV2StateRuntime.replace(/^    /gm, '');
  const input = `
class Renpy:
    def retain_after_load(self): pass
    def restart_interaction(self): pass
renpy = Renpy()
vn_component_instances, vn_component_messages, vn_component_message_serial = {}, [], 0
vn_component_timer_queue = []
vn_component_message_delivery = None
vn_component_definitions = {"counter": {"state": [{"id": "remaining", "type": "number", "initial": 5}], "events": [{"id": "tick", "event": "timer", "intervalSeconds": 1}]}}
def vn_ui_interface_key(task): return ("page", task["page"], task["pageToken"])
def vn_bp_task_alive(task): return task["pageToken"] == 1
${runtime}
task = dict(page="inventory", pageToken=1)
record = vn_component_mount(task, "left", "countdown", "counter")
other = vn_component_mount(task, "right", "countdown", "counter")
saved = vn_component_instances
lease = vn_component_lease(record)
changed = vn_component_state_changes(lease, {"remaining": 4})
vn_component_put(record["key"], changed)
assert saved[record["key"]]["state"]["remaining"] == 5
assert vn_component_instances[other["key"]]["state"]["remaining"] == 5
assert vn_component_advance_timers(record["key"], .6) == []
assert vn_component_advance_timers(record["key"], 20, False) == []
assert vn_component_advance_timers(record["key"], .4) == [dict(eventId="tick", count=1, elapsed=1.0)]
assert vn_component_advance_timers(record["key"], 3) == []
vn_component_finish_timer(lease, "tick")
assert vn_component_instances[record["key"]]["timers"]["tick"]["count"] == 4
messages = vn_component_prepare_messages(task, [dict(name="倒计时:结束", value=index) for index in range(256)], lease)
vn_component_commit_messages(messages)
assert [vn_component_shift_message()["payload"] for index in range(256)] == list(range(256))
vn_component_set_active(record["key"], False)
vn_component_set_active(record["key"], True)
assert not vn_component_lease_alive(lease)
assert vn_component_instances[record["key"]]["state"]["remaining"] == 4
vn_component_instances = saved
assert vn_component_instances[record["key"]]["timers"]["tick"]["elapsed"] == 0
assert vn_component_instances[record["key"]]["state"]["remaining"] == 5
vn_component_close_page(vn_ui_interface_key(task))
assert vn_component_instances == {}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const native = spawnSync(executable, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(native.error);
  assert.equal(native.status, 0, native.stderr || native.stdout);
});
