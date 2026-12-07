import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { editableDialogFixture, editableDialogIds as ids } from '../scripts/lib/editable-dialog-fixture';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { blueprintAsyncRuntime } from '../src/runtime/blueprint-async-runtime';
import { blueprintInvocationRuntime } from '../src/runtime/blueprint-invocation-runtime';
import { blueprintTaskRuntime } from '../src/runtime/blueprint-task-runtime';
import { compileProject } from '../src/runtime/compiler';
import { pythonLiteral as py } from '../src/runtime/literals';
import { createUiBlueprintContinuationRuntime, uiBlueprintContinuationPlan } from '../src/runtime/ui-blueprint-continuation';

function fixture() {
  const setup = editableDialogFixture(), { project, graph, add, link, chain } = setup;
  const worker = graph('persist_worker', '带类型结果的等待模块');
  worker.exposedOutputs = [{ id: 'receipt', name: '回执', direction: 'output', dataType: 'string', required: false, defaultValue: '未处理' }];
  const request = add(worker, 'openDataDialog', { pageId: ids.dialog, arg_prompt: '调用内请求', arg_amount: 12 });
  const branch = add(worker, 'branch'), accepted = add(worker, 'setOutput', { outputId: 'receipt' }), declined = add(worker, 'setOutput', { outputId: 'receipt', value: '未放行' });
  chain(worker, worker.nodes[0], request, branch); link(worker, request, 'out_accepted', branch, 'condition');
  link(worker, branch, 'true', accepted); link(worker, branch, 'false', declined); link(worker, request, 'out_receipt', accepted, 'value');
  const caller = graph('persist_click', '保存点击调用'); caller.uiPageId = ids.hub;
  const event = add(caller, 'eventClick', { componentId: ids.open }), sequence = add(caller, 'sequence');
  const before = add(caller, 'setVariable', { variableId: 'dialog_guarded', value: 1 }), call = add(caller, 'callFunction', { graphId: worker.id });
  const receive = add(caller, 'setVariable', { variableId: 'dialog_receipt' }), after = add(caller, 'setVariable', { variableId: 'dialog_returns', value: 1 });
  chain(caller, event, sequence); link(caller, sequence, 'then_0', before); chain(caller, before, call, receive);
  link(caller, call, 'out_receipt', receive, 'value'); link(caller, sequence, 'then_1', after);
  synchronizeBlueprintSignatures(project);
  return { ...setup, caller, worker, event, request, sequence, after };
}

const dedent = (source: string) => source.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
const pythonBlock = (source: string) => dedent(source.split('init python:\n')[1].split('\nlabel ')[0]);
function generatedBlock(source: string, marker: string) {
  const position = source.indexOf(marker); assert.notEqual(position, -1, marker);
  const start = source.lastIndexOf('init python:\n', position) + 'init python:\n'.length;
  const remaining = source.slice(start), end = remaining.search(/\n\S/);
  return dedent(end < 0 ? remaining : remaining.slice(0, end));
}
function pythonFunction(source: string, name: string) {
  const start = source.indexOf('    def ' + name + '('); assert.notEqual(start, -1, name);
  const remaining = source.slice(start), end = remaining.slice(1).search(/\n(?:    (?:def|class) |\S)/);
  return dedent(end < 0 ? remaining : remaining.slice(0, end + 1));
}

test('按钮入口的整条调用路线先审计，确认与剧情节点复用已有执行器，真正前台节点保留原路径', () => {
  const setup = fixture(), { project, caller, worker, event, add, graph, chain, link } = setup;
  const safe = uiBlueprintContinuationPlan(project);
  assert.equal(safe.entries[caller.id][event.id], event.id);
  assert.equal(safe.entries[setup.binaryGraph.id][''], setup.binaryGraph.nodes[0].id);
  const mixed = graph('persist_mixed', '确认后等待数据再进入剧情'), confirm = add(mixed, 'confirmMessage', { pageId: ids.dialog, message: '先确认' });
  const call = add(mixed, 'callFunction', { graphId: worker.id }), story = add(mixed, 'playStory', { nodeId: project.nodes.find(node => node.kind === 'passage')!.id, mode: 'call' });
  chain(mixed, mixed.nodes[0], confirm); link(mixed, confirm, 'yes', call); chain(mixed, call, story);
  assert.equal(uiBlueprintContinuationPlan(project).entries[mixed.id][''], mixed.nodes[0].id);
  const newGame = graph('persist_new_game', '等待后开始新游戏'), ask = add(newGame, 'callFunction', { graphId: worker.id }), start = add(newGame, 'startGame');
  chain(newGame, newGame.nodes[0], ask, start);
  assert.ok(uiBlueprintContinuationPlan(project).entries[newGame.id]);
  add(caller, 'showUiPage', { pageId: ids.hub });
  assert.equal(uiBlueprintContinuationPlan(project).entries[caller.id][event.id], event.id);
  const unsupported = add(caller, 'showUiPage', { pageId: ids.hub }); chain(caller, setup.after, unsupported);
  const boundary = uiBlueprintContinuationPlan(project);
  assert.equal(boundary.entries[caller.id], undefined);
  assert.match(boundary.boundaries[caller.id][event.id], /原生前台调用.*调用栈不能随存档恢复/);
  assert.equal(createUiBlueprintContinuationRuntime(uiBlueprintContinuationPlan(createProject('无等待工程'))), '');
});

test('编译仅在已验证按钮入口进入保存续执行，保留原生和前台调度及原实例实参', () => {
  const { project } = fixture(), compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const source = Object.values(compiled.files).join('\n'), dispatch = pythonFunction(source, 'vn_run_blueprint');
  assert.ok(dispatch.indexOf('vn_ui_blueprint_start(') < dispatch.indexOf('renpy.call_in_new_context('));
  assert.ok(dispatch.includes('page_task = vn_ui_blueprint_bound_task(page_id)'));
  assert.ok(dispatch.includes('running_events.update(vn_ui_blueprint_running())'));
  assert.ok(source.includes('data_dialog=not data.get("confirmation", False)'));
  assert.ok(source.includes('vn_ui_dialog_begin(page, inputs, vn_bp_task, command[1], confirmation=True)'));
});

test('实际生成执行器保存调用帧、分支与点击尾部，读档后只执行一次并拒绝过期页面', () => {
  const setup = fixture(), { project, caller, event, worker } = setup;
  const compiled = compileProject(project); assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const generated = Object.values(compiled.files).join('\n'), program = generatedBlock(generated, '    vn_bp_async_graphs = ');
  const actionsStart = blueprintTaskRuntime.indexOf('    class VnUiActions'), actionsEnd = blueprintTaskRuntime.indexOf('\n    config.interact_callbacks', actionsStart);
  const source = `from types import SimpleNamespace as NS
import pickle
class Restart(Exception): pass
class Action: pass
class DictEquality: pass
root = NS(vn_interaction_owner="root")
current, owners, epochs = root, {"root": root}, {${py(ids.hub)}: 1}
renpy = NS(retain_after_load=lambda: None, restart_interaction=lambda: None, run=lambda action: action(), context=lambda: current, game=NS(contexts=[NS(info=root)], FullRestartException=Restart), display=NS(core=NS(get_time=lambda: 0)), store=NS(), notify=lambda value: notices.append(value), log=lambda value: notices.append(value))
config = NS(after_load_callbacks=[])
vn_bp_frame, vn_bp_task, vn_bp_frame_serial, vn_ui_lifecycle_context = None, None, 0, None
vn_bp_live_frames, vn_bp_async_tasks, vn_ui_animations, vn_ui_state_records = {}, {}, {}, {}
vn_bp_async_finished_serial, vn_bp_async_serial, vn_bp_async_cursor = 0, 0, 0
vn_bp_temporal_clock, vn_ui_blueprint_callbacks, vn_running_blueprint_events = {"elapsed": 0}, {}, {}
variables, writes, opened, receipts, consumed, notices = {}, [], [], {}, [], []
${pythonBlock(blueprintInvocationRuntime)}
${pythonBlock(blueprintAsyncRuntime)}
${pythonBlock(createUiBlueprintContinuationRuntime(uiBlueprintContinuationPlan(project)))}
${program}
${pythonFunction(generated, 'vn_run_blueprint')}
${dedent(blueprintTaskRuntime.slice(actionsStart, actionsEnd))}
def vn_ui_interaction_context_id(): return current.vn_interaction_owner
def vn_ui_interaction_owner(record): return owners.get(record["owner"])
def vn_ui_interface_key(task): return ("page", task["page"], task["pageToken"])
def vn_bp_task_create(page=None): return dict(page=page, pageToken=epochs[page], native=None, minigame=None, flow=None)
def vn_bp_task_alive(task): return task is None or (task.get("pageToken") == epochs.get(task.get("page")) and (not task.get("async") or vn_bp_async_active(vn_bp_async_tasks.get(task["async"], {}))))
def vn_bp_page_event_task(page, task): return dict(task) if page == task["page"] and vn_bp_task_alive(task) else None
def vn_ui_component_bind_task(task, *args): return task
def vn_ui_component_event_task(task, *args): return task
def vn_ui_waiting_button_callbacks(task): return ()
def vn_bp_number(value, *args): return value
def vn_bp_boolean(value, *args):
    assert isinstance(value, bool)
    return value
def vn_ui_lifecycle_require_operation(*args): pass
def vn_state_valid(definition, value): return True
def vn_component_guard_variable(identity, *args): return identity
def vn_component_guard_function(identity): return identity
def vn_parameter_set(identity, value, *args):
    variables[identity] = value
    writes.append((identity, value))
def vn_ui_animation_tick(*args): pass
def vn_parameter_flush_animations(): pass
def vn_ui_confirmation_target(page): return page
def vn_ui_confirmation_supplied(page, message, inputs): return dict(dict(prompt=message), **inputs)
def vn_ui_dialog_begin(page, inputs, task=None, prompt="", confirmation=False):
    handle = "dialog:" + str(len(opened))
    opened.append(dict(handle=handle, page=page, inputs=inputs, task=task, confirmation=confirmation))
    return handle
def vn_ui_dialog_abandon(handle): receipts.pop(handle, None)
def vn_ui_dialog_result(handle, consume=False):
    result = receipts.get(handle)
    if result is not None and consume:
        consumed.append(handle)
        receipts.pop(handle)
    return result
class Invoke(Action):
    def __init__(self, graph=${py(caller.id)}, event=${py(event.id)}): self.graph, self.event = graph, event
    def __call__(self): return vn_run_blueprint(self.graph, self.event, {"source": "saved-event"}, page_id=${py(ids.hub)}, button_id=${py(ids.open)})
class Mark(Action):
    def __init__(self, name): self.name = name
    def __call__(self):
        assert vn_bp_task["pageToken"] == epochs[${py(ids.hub)}]
        writes.append((self.name, vn_bp_task["pageToken"]))
def step_until_wait(handle):
    for index in range(30):
        if (vn_bp_async_tasks[handle].get("wait") or {}).get("kind") == "interaction": return
        assert vn_bp_async_step(handle, 1), vn_bp_async_tasks[handle]
    raise AssertionError("No interaction reached")
def finish(handle):
    for index in range(30):
        if not vn_bp_async_active(vn_bp_async_tasks[handle]): break
        assert vn_bp_async_step(handle, 2), vn_bp_async_tasks[handle]
    assert vn_bp_async_tasks[handle]["status"] == "completed", vn_bp_async_tasks[handle]
    vn_ui_blueprint_poll()
def snapshot():
    names = ("vn_bp_async_tasks", "vn_bp_live_frames", "vn_bp_frame_serial", "vn_bp_async_serial", "vn_bp_async_finished_serial", "vn_ui_blueprint_callbacks", "variables", "writes", "opened", "receipts", "consumed")
    return pickle.dumps({name: globals()[name] for name in names})
def deliver(handle, accepted=True):
    child = vn_bp_async_tasks[handle]["wait"]["handle"]
    receipts[child] = dict(reason="completed", actionId="accept", outputs=dict(receipt="保存的类型结果", accepted=accepted, confirmed="普通文字"))
    return child
actions = VnUiActions(${py(ids.hub)}, [Invoke(), Mark("second-event"), Mark("primary")], ${py(ids.open)})
assert actions() is None
handle = next(iter(vn_ui_blueprint_callbacks))
assert not writes and vn_ui_blueprint_callbacks[handle]["tails"][0]["actions"][0].name == "second-event"
step_until_wait(handle)
assert writes == [("dialog_guarded", 1)]
record = vn_bp_async_tasks[handle]
assert [frame["graph"] for frame in record["stack"]] == [${py(caller.id)}, ${py(worker.id)}]
assert record["eventValues"] == {"source": "saved-event"}
saved = snapshot()
actions()
assert len(vn_ui_blueprint_callbacks) == 1 and writes == [("dialog_guarded", 1)]
child = deliver(handle)
finish(handle)
assert writes == [("dialog_guarded", 1), ("dialog_receipt", "保存的类型结果"), ("dialog_returns", 1), ("second-event", 1), ("primary", 1)], writes
assert consumed == [child] and not vn_ui_blueprint_callbacks
vn_ui_blueprint_poll()
assert len(writes) == 5
globals().update(pickle.loads(saved))
vn_bp_async_after_load()
assert writes == [("dialog_guarded", 1)] and vn_bp_async_tasks[handle]["wait"]["handle"] == child
deliver(handle, False)
finish(handle)
assert variables["dialog_receipt"] == "未放行" and len(writes) == 5 and consumed == [child]
globals().update(pickle.loads(saved))
epochs[${py(ids.hub)}] = 2
deliver(handle)
vn_bp_async_prune()
vn_ui_blueprint_poll()
assert vn_bp_async_tasks[handle]["status"] == "cancelled" and writes == [("dialog_guarded", 1)] and not vn_ui_blueprint_callbacks
actions()
fresh = next(iter(vn_ui_blueprint_callbacks))
assert fresh != handle and vn_ui_blueprint_callbacks[fresh]["task"]["pageToken"] == 2
step_until_wait(fresh)
waiting = snapshot()
current = NS(vn_interaction_owner="menu")
owners["menu"] = current
assert not vn_bp_async_step(fresh, 3) and snapshot() == waiting
current = root
deliver(fresh)
finish(fresh)
assert writes[-2:] == [("second-event", 2), ("primary", 2)] and not vn_ui_blueprint_callbacks
binary = VnUiActions(${py(ids.hub)}, [Invoke(${py(setup.binaryGraph.id)}, None), Mark("binary-tail")], ${py(ids.open)})
binary()
binary_handle = next(iter(vn_ui_blueprint_callbacks))
step_until_wait(binary_handle)
binary_wait = vn_bp_async_tasks[binary_handle]["wait"]
assert binary_wait["type"] == "confirmation" and opened[-1]["confirmation"] is True
assert opened[-1]["inputs"] == dict(prompt="旧确认调用映射到说明文字", amount=9, slot_text=""), opened[-1]
binary_saved = snapshot()
receipts[binary_wait["handle"]] = dict(reason="completed", actionId="accept", confirmed=True, confirmationOutput="accepted", outputs=dict(accepted=True, receipt="已办理", confirmed="普通文字"))
finish(binary_handle)
assert variables["dialog_binary"] == "yes" and writes[-1] == ("binary-tail", 2)
globals().update(pickle.loads(binary_saved))
receipts[binary_wait["handle"]] = dict(reason="completed", actionId="later", confirmed=False, confirmationOutput="accepted", outputs=dict(accepted=False, receipt="稍后办理", confirmed="普通文字"))
finish(binary_handle)
assert variables["dialog_binary"] == "no" and writes[-1] == ("binary-tail", 2)
assert not notices, notices
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-X', 'utf8', '-'], { input: source, encoding: 'utf8', windowsHide: true });
  const failureLine = Number([...result.stderr.matchAll(/File "<stdin>", line (\d+)/g)].at(-1)?.[1]);
  const context = failureLine ? source.split('\n').slice(Math.max(0, failureLine - 3), failureLine + 2).join('\n') : '';
  assert.equal(result.status, 0, [result.stderr || result.error?.message, context].filter(Boolean).join('\n'));
});
