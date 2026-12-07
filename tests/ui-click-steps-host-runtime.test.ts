import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createProject, type UiClickPlan, type UiPageParameter, type UiValueStack } from '../src/core/model';
import { createUiActionModule } from '../src/core/ui-action-module';
import { type SystemConfirmationRoute } from '../src/core/ui-confirmation';
import { prepareSystemConfirmation } from '../src/core/ui-confirmation-validation';
import { createBehaviorScriptRuntime } from '../src/runtime/behavior-script-runtime';
import { createBlueprintAsyncProgram } from '../src/runtime/blueprint-async-program';
import { blueprintAsyncRuntime } from '../src/runtime/blueprint-async-runtime';
import { blueprintInvocationRuntime } from '../src/runtime/blueprint-invocation-runtime';
import { componentV2Defaults, createComponentV2Runtime } from '../src/runtime/component-v2-runtime';
import { pythonLiteral } from '../src/runtime/literals';
import { createUiClickStepsRuntime } from '../src/runtime/ui-click-steps-runtime';
import { createUiConfirmationRuntime } from '../src/runtime/ui-confirmation-runtime';
import { createUiPageInterfaceRuntime } from '../src/runtime/ui-page-interface-runtime';
import { uiPageRuntime } from '../src/runtime/ui-page-runtime';
import { createUiValueStackRuntime } from '../src/runtime/ui-value-stack-runtime';

const numeric = (value: number): UiValueStack => ({ version: 1, type: 'number', base: { kind: 'literal', value } });
const answer: UiValueStack = { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'ask', outputId: 'price' } };
const shop: UiClickPlan = { version: 1, id: 'shop', name: '商店', reusable: true, steps: [
  { id: 'before', kind: 'setVariable', variableId: 'started', value: numeric(1) },
  { id: 'ask', kind: 'dialog', pageId: 'ticket', inputs: { quantity: numeric(3) }, branches: [
    { value: 'buy', steps: [{ id: 'pay', kind: 'setVariable', variableId: 'paid', value: answer }] },
    { value: 'later', steps: [{ id: 'postpone', kind: 'setVariable', variableId: 'postponed', value: numeric(1) }] },
    { value: 'dismiss', steps: [{ id: 'cancel', kind: 'stop' }] },
  ] },
], outputs: [{ id: 'final', name: '价格', type: 'number', value: answer }] };

function fixture() {
  const project = createProject('交互宿主');
  project.ui.clickPlans = [shop];
  project.ui.customPages = [{ id: 'ticket', name: '选择票种', modal: true, opening: { presentation: 'overlay', input: 'block', wait: true }, components: [] }];
  project.ui.pageInterfaces = { ticket: { version: 1, inputs: [{ id: 'quantity', name: '张数', dataType: 'number', direction: 'input', required: true }], outputs: [{ id: 'price', name: '价格', dataType: 'number', direction: 'output', required: false, defaultValue: 4 }], dialogActions: [
    { id: 'buy', label: '买票', role: 'accept' }, { id: 'later', label: '稍后再看' }, { id: 'dismiss', label: '取消', role: 'cancel' },
  ] } };
  return project;
}

function declarations(text: string) {
  let enabled = false;
  return text.split('\n').flatMap(line => {
    if (line.startsWith('default ')) return [line.slice(8)];
    if (line === 'init python:') { enabled = true; return []; }
    if (line && !line.startsWith(' ')) enabled = false;
    return enabled ? [line.slice(4)] : [];
  }).join('\n');
}

function run(cases: string, project = fixture(), extra: string[] = []) {
  const sources = [createUiPageInterfaceRuntime(project), createUiConfirmationRuntime(project, []), createUiClickStepsRuntime(project), 'init python:\n' + createUiValueStackRuntime(project), 'init python:\n' + uiPageRuntime, ...extra];
  const program = `
from types import SimpleNamespace as NS
import json
class Action: pass
class DictEquality: pass
class FileLoad: pass
class Displayable: pass
class NoRollback: pass
class FullRestartException(Exception): pass
context = NS()
owner = NS(info=context)
screens, hits, writes, warnings = {}, [], [], []
drawing = [None]
clock = [0.0]
def show(name, *args, **kwargs):
    tag = kwargs.get('_tag', name)
    screens[tag] = NS(tag=tag, layer='screens', screen_name=(name,), scope={}, args=args, kwargs=kwargs)
def hide(name, layer='screens'): screens.pop(name, None)
def get(name, layer=None, tag_only=False): return screens.get(name)
def no_op(*args, **kwargs): pass
def run_action(action): return action() if action else None
store = NS()
config = NS(after_load_callbacks=[], all_character_callbacks=[], start_interact_callbacks=[], interact_callbacks=[], always_shown_screens=[], confirm_screen=True, linear_saves_page_size=None, file_pages_per_folder=100, file_slotname_callback=None)
renpy = NS(Displayable=Displayable, store=store, game=NS(contexts=[owner], after_rollback=False, FullRestartException=FullRestartException), context=lambda:context, current_screen=lambda:drawing[0], has_screen=lambda name:True, show_screen=show, get_screen=get, hide_screen=hide, restart_interaction=no_op, retain_after_load=no_op, run=run_action, is_sensitive=lambda action:action is not None, display=NS(core=NS(get_time=lambda:clock[0])), log=warnings.append, notify=warnings.append, translation=NS(translate_string=lambda text:text))
layout, preferences, persistent = NS(yesno_screen=no_op), NS(transitions=False), NS(_file_folder=0)
vn_ui_native_page_serial, vn_ui_native_page_sessions, vn_ui_native_page_screens, vn_flow_active_step = 0, {}, {}, None
vn_bp_task = None
vn_ui_component_visual = lambda identity, accessor=None: True
vn_ui_get = lambda identity, property, fallback=None: fallback
vn_custom_pages, vn_ui_open_pages = {'ticket':{}}, {}
def vn_ui_native_page_alive(session): return not session.get('closed') and session['token'] in vn_ui_native_page_sessions
def vn_ui_native_page_screen(session): return screens.get(session.get('dialogTicket', 'confirm'))
def vn_bp_task_alive(task): return not task or not task.get('invalid') and not (task.get('native') or {}).get('closed')
vn_ui_component_bind_task = lambda task, identity:dict(task, buttonId=identity) if identity else task
vn_ui_cancel_pointer = vn_ui_page_audio_end = vn_bp_prune_task_resources = no_op
def vn_parameter_set(name, value, feedback): writes.append((name,value))
${sources.map(declarations).join('\n')}
def clicked(token=7):
    task = dict(page='ui:say', pageToken=token, native=None, minigame=None, flow=None)
    key = vn_ui_interface_key(task)
    vn_ui_interface_records[key] = dict(key=key, task=task, page='ui:say')
    return task
def enter(ticket):
    screen = screens[ticket]
    drawing[0] = screen
    args = screen.kwargs
    result = vn_ui_confirmation_prepare(args['message'],args['yes_action'],args['no_action'],args['page_id'],args['inputs'])
    drawing[0] = None
    return result
def decide(ticket, name, outputs=None):
    session = enter(ticket)
    task = vn_ui_interface_records[('native', session['page'], session['token'])]['task']
    return vn_ui_dialog_finish(session['page'], name, outputs, task)
${cases}
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: program, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr + result.stdout);
}

test('数据弹窗不注入 message、回调或布尔结果；同一模板的两个请求有独立结果', () => run(`
source = clicked()
first = vn_ui_dialog_begin('ticket', {'quantity':2}, source)
second = vn_ui_dialog_begin('ticket', {'quantity':8}, source)
assert first != second and screens[first].kwargs['yes_action'] is None and screens[second].kwargs['no_action'] is None
one, two = enter(first), enter(second)
record = vn_ui_interface_records[('native','ticket',one['token'])]
assert record['inputs'] == {'quantity':2} and record['outputs'] == {'price':4}
assert one['token'] != two['token'] and json.loads(json.dumps(vn_ui_dialog_requests))[first]['lease']['key'] == ['page','ui:say',7]
decide(second, 'later', {'price':23})
assert vn_ui_dialog_result(second, True) == dict(actionId='later',reason='completed',outputs={'price':23})
assert vn_ui_dialog_result(first) is None and 'confirmed' not in store.vn_ui_last_page_completion['outputs']
decide(first, 'dismiss', {'price':99})
assert vn_ui_dialog_result(first, True) == dict(actionId='dismiss',reason='cancelled',outputs={'price':4})
assert not vn_ui_dialog_requests and not screens
`));

test('等待跨重建只执行一次，分支读取类型化结果；同实例重入和原页面销毁中止', () => run(`
source = clicked()
execution = vn_ui_click_plan_begin('shop', task=source, component_id='button')
assert writes == [('started',1)] and vn_ui_click_plan_result(execution) is None, (writes, warnings)
duplicate = vn_ui_click_plan_begin('shop', task=source, component_id='button')
assert vn_ui_click_plan_result(duplicate, True)['reason'] == 'busy' and len(writes)==1
ticket = vn_ui_click_runs[execution]['wait']['handle']
vn_ui_click_runs = json.loads(json.dumps(vn_ui_click_runs))
vn_ui_dialog_requests = json.loads(json.dumps(vn_ui_dialog_requests))
decide(ticket, 'buy', {'price':12})
vn_ui_click_tick(); vn_ui_click_tick()
assert vn_ui_click_plan_result(execution, True) == dict(status='completed',reason='completed',outputs={'final':12}), warnings
assert writes == [('started',1),('paid',12)]
execution = vn_ui_click_plan_begin('shop', task=source, component_id='button')
ticket = vn_ui_click_runs[execution]['wait']['handle']; session=enter(ticket)
del vn_ui_interface_records[vn_ui_interface_key(source)]
clicked(8)
vn_ui_click_tick(); vn_ui_confirmation_poll(session)
assert vn_ui_click_plan_result(execution, True)['reason'] == 'ownerClosed' and ticket not in screens
assert all(pair != ('paid',4) for pair in writes)
`));

test('多层顺序等待帧可序列化恢复，取消终止外层', () => {
  const project = fixture(), nested = structuredClone(shop);
  nested.outputs = [];
  nested.steps = [{ id: 'outer', kind: 'sequence', steps: [{ id: 'inner', kind: 'sequence', steps: nested.steps }, { id: 'tail', kind: 'setVariable', variableId: 'tail', value: numeric(1) }] }];
  project.ui.clickPlans = [nested];
  run(`
source = clicked()
execution = vn_ui_click_plan_begin('shop', task=source, component_id='button')
assert len(vn_ui_click_runs[execution]['frames'][-1]['blocks']) == 2
ticket = vn_ui_click_runs[execution]['wait']['handle']
vn_ui_click_runs = json.loads(json.dumps(vn_ui_click_runs))
vn_ui_dialog_requests = json.loads(json.dumps(vn_ui_dialog_requests))
decide(ticket, 'buy', {'price':12})
vn_ui_click_tick(); vn_ui_click_tick()
assert vn_ui_click_plan_result(execution, True)['status'] == 'completed', warnings
assert writes == [('started',1),('paid',12),('tail',1)], writes
execution = vn_ui_click_plan_begin('shop', task=source, component_id='button')
ticket = vn_ui_click_runs[execution]['wait']['handle']
decide(ticket, 'dismiss'); vn_ui_click_tick()
assert vn_ui_click_plan_result(execution, True)['status'] == 'aborted'
assert writes.count(('tail',1)) == 1
`, project);
});

test('关闭否决清除原提议；另一个结果可再次请求，正常关闭只交付一次', () => run(`
source = clicked(); ticket = vn_ui_dialog_begin('ticket', {'quantity':3}, source)
item = enter(ticket); key = ('native','ticket',item['token'])
vn_ui_lifecycle_handlers['ticket']['closeRequested'] = [dict(graphId='logic',nodeId='check')]
def vn_run_blueprint(graph, entry, event_values, page_id, lifecycle_context):
    global vn_ui_lifecycle_context
    vn_ui_lifecycle_context = lifecycle_context
    try:
        hits.append(event_values[entry]['actionId'])
        if len(hits) == 1: assert vn_ui_prevent_page_close(page_id)
    finally: vn_ui_lifecycle_context = None
decide(ticket,'later',{'price':72})
assert hits == ['later'] and vn_ui_dialog_result(ticket) is None
assert not vn_ui_interface_records[key].get('dialogProposed') and not vn_ui_interface_records[key].get('closing')
decide(ticket,'buy',{'price':16})
vn_ui_confirmation_request_close(item,'重复','cancelled')
assert hits == ['later','buy'] and vn_ui_dialog_result(ticket, True) == dict(actionId='buy',reason='completed',outputs={'price':16})
assert vn_ui_dialog_result(ticket)['reason'] == 'navigated'
`));

test('系统路由读取实际存档槽和玩家偏好条件；无效条件不放行并且不打开弹窗', () => run(`
vn_ui_native_current_menu = lambda:None
vn_ui_lifecycle_focus_key = lambda:None
FileCurrentPage = lambda:'2'
FileLoadable = lambda name,page,slot:True
FileTime = lambda name,format,empty,page,slot:'2026-11-29 10:21'
FileSaveName = lambda name,empty,page,slot:'存档标题'
class Save:
    name, page, slot = '4', '2', False
    def __call__(self): hits.append('saved')
yes = Save()
ctx = vn_ui_system_slot_context('overwriteSave', '是否覆盖？', yes)
assert ctx == dict(operation='overwriteSave',message='是否覆盖？',slot='2-4',slotName='4',slotPage='2',slotIndex=4,slotOccupied=True,slotTime='2026-11-29 10:21',slotTitle='存档标题')
route = dict(pageId='ticket', acceptActionId='buy', inputs={'quantity':dict(version=1,type='number',base=dict(kind='system',field='slotIndex'))})
vn_ui_system_dialog('overwriteSave', dict(route, when=dict(version=1,type='boolean',base=dict(kind='literal',value=False))), '是否覆盖？',yes,None)
assert hits == ['saved'] and not screens
vn_ui_system_dialog('quit', dict(route, when=dict(version=1,type='boolean',base=dict(kind='system',field='slotOccupied'))), '退出？',yes,None)
assert hits == ['saved'] and not screens and warnings
vn_ui_system_dialog('overwriteSave',route,'是否覆盖？',yes,lambda:hits.append('no'))
ticket = next(iter(vn_ui_dialog_requests)); assert vn_ui_dialog_requests[ticket]['inputs']=={'quantity':4}
decide(ticket,'later'); vn_ui_system_complete(ticket,'buy',yes,lambda:hits.append('no')); vn_ui_system_complete(ticket,'buy',yes,lambda:hits.append('no'))
assert hits == ['saved','no']
`));

test('原生系统提示只自动填写文字端口，数值默认、显式零值和必填诊断与编辑器相同', () => {
  const project = fixture();
  const port = (dataType: UiPageParameter['dataType'], defaultValue?: UiPageParameter['defaultValue']): UiPageParameter => ({ id: 'message', name: '本页信息', dataType, direction: 'input', required: true, defaultValue });
  for (const [id, parameter] of [['fee', port('number', 7)], ['required_fee', port('number')], ['caption', port('string')]] as const) {
    project.ui.customPages.push({ ...project.ui.customPages[0], id });
    project.ui.pageInterfaces![id] = { version: 1, inputs: [parameter], outputs: [], dialogActions: project.ui.pageInterfaces!.ticket.dialogActions };
  }
  const routes: SystemConfirmationRoute[] = [
    { pageId: 'fee' }, { pageId: 'fee', message: '  作者提示  ', inputs: { message: numeric(0) } }, { pageId: 'required_fee' },
    { pageId: 'caption' }, { pageId: 'caption', message: '  作者提示  ' }, { pageId: 'caption', inputs: { message: { version: 1, type: 'string', base: { kind: 'literal', value: '' } } } },
  ];
  const prepared = routes.map(route => {
    project.ui.confirmation = { routes: { quit: route } };
    return prepareSystemConfirmation(project, 'quit', '是否退出？');
  });
  assert.deepEqual(prepared.map(result => result.kind === 'prompt' ? result.inputs.message : result.kind), [7, 0, 'blocked', '是否退出？', '  作者提示  ', '']);
  run(`
vn_ui_native_current_menu = vn_ui_lifecycle_focus_key = lambda:None
vn_ui_system_confirmation_key = lambda message,yes:'quit'
for route, expected in zip(${pythonLiteral(routes)}, ${pythonLiteral(prepared)}):
    vn_ui_confirmation_options['routes'] = {'quit':route}
    before = len(warnings)
    vn_ui_routed_yesno_screen('是否退出？',lambda:hits.append('allowed'))
    if expected['kind'] == 'blocked':
        assert not vn_ui_dialog_requests and not screens and not hits and any('缺少' in item for item in warnings[before:]), (screens, warnings)
        continue
    handle, = vn_ui_dialog_requests
    assert vn_ui_dialog_requests[handle]['inputs'] == expected['inputs'], (route, warnings)
    payload = expected['inputs']['message']
    caption = payload if isinstance(payload,str) else expected['message']
    assert screens[handle].kwargs['message'] == caption and enter(handle)['message'] == caption
    decide(handle,'dismiss'); vn_ui_system_complete(handle,'buy',None,None)
    assert not hits and not screens and not vn_ui_dialog_requests
handle = vn_ui_dialog_begin('fee', {})
assert screens[handle].kwargs['message'] == '' and enter(handle)['message'] == '' and vn_ui_dialog_requests[handle]['inputs'] == {'message':7}
`, project);
});

test('原生回退字典和跨文件私有入口下，蓝图与脚本动作模块依次放行后才打开弹窗', () => {
  const project = fixture(), blueprint = createUiActionModule(project, 'blueprint'), script = createUiActionModule(project, 'script');
  project.ui.clickPlans = [{ version: 1, id: 'admission', name: '登记', steps: [
    { id: 'first', kind: 'module', graphId: blueprint }, { id: 'second', kind: 'module', graphId: script },
    { id: 'offer', kind: 'dialog', pageId: 'ticket', inputs: { quantity: numeric(3) } },
  ] }];
  const program = createBlueprintAsyncProgram(project, (_graph, node, pin) => node.type === 'setOutput' && pin === 'value' ? pythonLiteral(node.properties.value) : undefined);
  run(`
import builtins
class StoreDictType(type):
    def __instancecheck__(cls, value): return isinstance(value, builtins.dict)
class StoreDict(builtins.dict, metaclass=StoreDictType):
    def __init__(self, *args, **kwargs): super().__init__(*args, **kwargs)
dict = StoreDict
blueprint, script = ${pythonLiteral(blueprint)}, ${pythonLiteral(script)}
definition = vn_bp_async_graphs[script]
compiled_entry = '_m1_story__script'
vn_bp_async_steps[(script, compiled_entry)] = vn_bp_async_steps.pop((script, definition['entry']))
definition['entry'] = compiled_entry
vn_ui_overrides, vn_ui_animations, vn_ui_parameter_readers, vn_ui_property_controls = {}, {}, {}, {}
vn_ui_animation_tick = vn_parameter_get = vn_parameter_commit_values = vn_parameter_flush_animations = vn_ui_property_changes_applied = no_op
vn_ui_property_groups_prepare = lambda groups, parameters: ((parameters, {}, []), {}, [], [])
handle = vn_ui_click_plan_begin('admission', task=clicked(), component_id='counter')
for graph, port in [(blueprint, 'allow'), (script, 'result')]:
    run = vn_ui_click_runs[handle]
    assert run.get('wait', {}).get('graph') == graph and not screens, (run, warnings)
    child = run['wait']['handle']; task = vn_bp_async_tasks[child]['task']
    assert task['componentEvent'] == {'self':'counter', 'source':'counter'} and task['componentEventId'] == 'click' and task['componentParent']['buttonId'] == 'counter'
    for attempt in range(4): vn_bp_async_step(child, 0.0)
    result = vn_bp_async_result(child, graph)
    assert (result['status'],result['outputs']) == ('completed',{port:True}), result
    vn_ui_click_tick(handle)
ticket, = screens
assert vn_ui_dialog_requests[ticket]['inputs'] == {'quantity':3}
decide(ticket, 'buy'); vn_ui_click_tick(handle)
assert vn_ui_click_plan_result(handle, True)['status'] == 'completed' and not vn_component_instances and not warnings
`, project, [blueprintInvocationRuntime, blueprintAsyncRuntime, componentV2Defaults, createComponentV2Runtime(project), createBehaviorScriptRuntime(project), program]);
});

test('脚本动作模块在原页和返回契约有效时才原子提交，合法 false 保留写入但中止后续', () => {
  const project = fixture(), graphId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(candidate => candidate.id === graphId)!;
  if (!graph.script || graph.componentDefinition?.version !== 2) assert.fail('需要第二版脚本组件');
  project.variables.push({ id: 'native_points', name: '积分', type: 'number', initial: 10, persistent: false });
  graph.script.source = 'function on_click(score: string): boolean { setState("count", getStateNumber("count") + 1); setVariable("score", getVariableNumber("score") + 1); emitMessage("counted", 1); return false; }';
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(graph.script.source, { version: 2 })));
  delete graph.exposedOutputs[0].defaultValue;
  delete graph.exposedInputs[0].defaultValue;
  graph.exposedInputs[0].required = true;
  graph.componentDefinition.fields = { score: { type: 'variable', variableType: 'number', access: 'readWrite' } };
  graph.componentDefinition.state = [{ id: 'count', name: '次数', type: 'number', initial: 0 }];
  graph.componentDefinition.messages = [{ name: 'counted', payloadType: 'number' }];
  graph.componentDefinition.capabilities = { variables: [{ fieldId: 'score', access: 'readWrite' }], emits: ['counted'] };
  project.ui.clickPlans = [{ version: 1, id: 'check', name: '检查', steps: [{ id: 'module', kind: 'module', graphId, inputs: { score: { version: 1, type: 'variable', base: { kind: 'literal', value: 'native_points' } } } }] }];
  run(`
graph = ${pythonLiteral(graphId)}
source = clicked(); host, mount, invocation, child = 'button', '@vn_click/check/1', 'check', 'task:1'
options = dict(score='native_points')
initial = vn_component_mount(source, host, mount, graph)
record = vn_component_put(initial['key'], dict(initial, clickInvocation=invocation, timers={}))
wait = dict(kind='module', graph=graph, handle=child)
vn_ui_click_runs[invocation] = dict(version=1, owner=vn_ui_interaction_context_id(), lease=vn_ui_interaction_lease(source), moduleRecords=[list(record['key'])], wait=wait)
vn_bp_task = dict(source, componentParent=source, componentGraph=graph, componentFunction='on_click', componentInstance=(host,mount), componentLease=vn_component_lease(record), componentInputs=options, **{'async':child})
vn_bp_async_tasks = {child:{'steps':0}}
def vn_bp_async_put(handle, item): vn_bp_async_tasks[handle] = item
store.vn_var_native_points = 10
vn_parameter_info = {'native_points':{'persistent':False}}
vn_parameter_get = lambda name:getattr(store,'vn_var_'+name)
vn_parameter_commit_values = vn_parameter_flush_animations = vn_ui_property_changes_applied = no_op
vn_ui_parameter_readers, vn_ui_property_controls, vn_ui_overrides, vn_ui_animations = {}, {}, {}, {}
def prepare(groups, parameters): return (dict(parameters), {}, []), {}, [], []
vn_ui_property_groups_prepare = prepare
def resources(): return store.vn_var_native_points, vn_component_instances[record['key']]['state']['count'], [item['payload'] for item in vn_component_messages]
def call(): return vn_component_script_execute(graph, options)
assert call() is False and resources() == (11, 1, [1])
vn_bp_async_result = lambda handle,graph:dict(status='completed',outputs={'result':False})
try: vn_ui_click_wait_result(wait)
except VnUiClickStop as error: assert str(error) == 'moduleStopped'
else: assert False, 'false 不得放行'
evaluate = vn_script_v2_evaluate
def expect_abort(message):
    before = resources()
    try: call()
    except Exception as error: assert message in str(error), str(error)
    else: assert False, message
    assert resources() == before
for malformed in ({}, {'value':0}, {'value':'false'}):
    def vn_script_v2_evaluate(*args): return dict(journal=evaluate(*args)['journal'], **malformed)
    expect_abort('缺失或类型不符')
vn_script_v2_evaluate = evaluate
ports = vn_bp_async_graphs[graph]['outputs']
ports['extra'] = dict(type='number', name='额外结果', required=True)
expect_abort('额外结果'); del ports['extra']
def expire_during_preparation(groups, parameters):
    del vn_ui_interface_records[vn_ui_interface_key(source)]; clicked(8)
    return prepare(groups, parameters)
vn_ui_property_groups_prepare = expire_during_preparation
expect_abort('原按钮所在页面已关闭')
vn_component_put(record['key'], dict(vn_component_instances[record['key']], clickInvocation=None))
expect_abort('不能用作常驻组件')
vn_script_bindings = {'ui:say': {'click:button':[dict(version=2, graphId=graph)]}}
assert vn_component_page_bindings('ui:say') == []
assert vn_component_dispatch_binding(source, dict(graphId=graph)) is None and resources() == (11, 1, [1])
`, project, [componentV2Defaults, createComponentV2Runtime(project), createBehaviorScriptRuntime(project), createBlueprintAsyncProgram(project, () => undefined)]);
});
