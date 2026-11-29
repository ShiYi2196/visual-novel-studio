import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { confirmationMessageParameter, defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { createScreens } from '../src/runtime/screens';
import { createUiConfirmationRuntime } from '../src/runtime/ui-confirmation-runtime';

function fixture() {
  const project = createProject('确认框宿主');
  const layout = (pageId: string, prefix: string) => buildUiConfirmationLayout({ pageId, makeId: role => prefix + role, colors: project.ui });
  const original = layout(defaultConfirmationPageId, 'base_'), custom = layout('ticket', 'ticket_');
  project.ui.components = original.components;
  const decorative: UiComponent = { kind: 'panel', objectRoot: true, id: 'stamp', page: 'custom', parentId: 'ticket_no', text: '', x: .2, y: .2, width: .5, height: .5 };
  custom.components.push(decorative);
  custom.components.find(component => component.id === custom.windowRootId)!.controller!.routes.push({ kind: 'pageInput', pageId: 'ticket', parameterId: 'cancel_text', property: 'text', targetId: 'ticket_no_text' });
  project.ui.customPages = [{ id: 'ticket', name: '购票确认', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components: custom.components,
    dialogMotion: { preset: 'scale', duration: .4, windowId: custom.windowRootId } }];
  project.ui.pageInterfaces = { ticket: { version: 1, inputs: [confirmationMessageParameter(), { id: 'cancel_text', direction: 'input', dataType: 'string', name: '取消按钮文字', required: false, defaultValue: '取消' }], outputs: [] } };
  return project;
}

function screen(source: string, name: string) {
  const start = source.indexOf(`\nscreen ${name}(`);
  assert.notEqual(start, -1, name);
  return source.slice(start + 1).split(/\n(?=screen |style |init |default )/)[0];
}

test('自定义确认与原生三参共享顶层；单按钮隐藏的是对象和全部子级，不是点击或文字成员', () => {
  const source = createScreens(fixture()), host = screen(source, 'confirm');
  assert.match(host, /screen confirm\(message, yes_action, no_action, page_id="ui:messageBox", inputs=None\):/);
  assert.match(host, /modal True\n    zorder 200/);
  assert.match(host, /add VnUiConfirmationBackdrop\(_vn_confirm\["token"\]/);
  assert.ok(!host.includes('key "mouseup_1"'));
  assert.match(host, /use vn_components_messageBox\(message, yes_action, no_action\)/);
  assert.match(host, /use vn_custom_page_body_ticket\(_vn_session=_vn_confirm, _vn_interactive=_vn_accepts\)/);
  for (const [prefix, pageId] of [['vn_components_messageBox_component_base_', 'ui:messageBox'], ['vn_components_custom_ticket_component_ticket_', 'ticket']]) {
    const object = screen(source, prefix + 'no');
    assert.ok(object.includes(`vn_ui_confirmation_button_visible("${pageId}", False, `));
    assert.ok(!screen(source, prefix + 'no_click').includes('vn_ui_confirmation_button_visible'));
    assert.ok(!screen(source, prefix + 'no_text').includes('vn_ui_confirmation_button_visible'));
    assert.ok(!screen(source, prefix + 'no_image').includes('vn_ui_confirmation_button_visible'));
    assert.ok(screen(source, prefix + 'text').includes('use vn_confirmation_text('));
  }
  assert.ok(screen(source, 'vn_components_custom_ticket_component_ticket_no').includes('stamp'));
  assert.match(screen(source, 'vn_components_custom_ticket_component_ticket_no_click'), /VnUiPanelAnswer\("ticket", False\)/);
  assert.match(screen(source, 'vn_components_custom_ticket_component_ticket_window'), /vn_ui_confirmation_transform/);
  assert.match(source, /label vn_confirm_prompt\(message, page_id="ui:messageBox", inputs=None\)/);
});

function runPython(cases: string) {
  const project = projectUiControllersForPlayback(fixture());
  const generated = createUiConfirmationRuntime(project, project.ui.components).split('init 1 python:')[0].slice('init python:\n'.length);
  const declarations = generated.split('\n').map(line => line.slice(4)).join('\n');
  const source = `
from types import SimpleNamespace as NS
class Action: pass
class DictEquality: pass
class Displayable:
    def __init__(self, **properties): pass
class IgnoreEvent(Exception): pass
class Quit: pass
class MainMenu: pass
class FileSave: pass
class FileDelete: pass
class FileLoad: pass
class Function:
    def __init__(self, callback): self.callable = callback
def vn_reset_preferences(): pass
def vn_ui_literal(text): return str(text).replace('{','{{')
def _(text): return 'translated:' + text
hits, pending_calls, staged, ended, focus = [], [], [], [], []
owner, other = object(), object()
clock = [100.0]
context = [owner]
current = [None]
alive, epochs = {}, {}
def vn_ui_component_bind_task(task, identity):
    return dict(task, leases=dict(task.get('leases', {}), **{identity: epochs.get(identity, 0)}))
def vn_bp_task_create(page): return dict(page=page)
def vn_bp_task_alive(task): return not task or all(epochs.get(identity, 0) == epoch and alive.get(identity, True) for identity, epoch in task.get('leases', {}).items())
def vn_ui_component_active(identity): return alive.get(identity, True)
def vn_ui_component_visual(identity): return vn_ui_component_active(identity)
def vn_ui_component_available(identity): return vn_ui_component_active(identity)
def vn_ui_focus_snapshot(): return 'original'
def vn_ui_restore_focus(value): focus.append(value)
def vn_ui_cancel_pointer(): pass
def vn_ui_page_audio_end(page, token): pass
def vn_bp_prune_task_resources(): pass
def vn_ui_interface_end(record, completion):
    assert record['key'] == completion['instanceKey'] and vn_ui_interface_records.pop(record['key']) is record
    ended.append(completion)
def vn_ui_interface_definition(page, confirmation=False): return {'outputs': {'confirmed': {'type':'boolean'}}}
def vn_ui_interface_inputs(page, values, **kwargs):
    assert kwargs == dict(system=True, confirmation=True)
    if page == 'ticket': raise ValueError('缺少页面输入：价格；系统打开需要接口默认值。')
def vn_ui_interface_request_close(page, result, reason, outputs, force, *, record):
    key = ('native', page, current[0]['token'])
    assert record['key'] == key and vn_ui_interface_records[key] is record
    assert record['task'] is vn_bp_task and vn_bp_task['native'] is current[0]
    staged.append((page, result, reason, dict(outputs), force))
    return dict(page=page, instanceKey=key, result=result, reason=reason, outputs=dict(outputs, confirmed=False))
def vn_ui_interface_blur_for_close(record): pass
def vn_ui_native_page_alive(session): return not session.get('closed')
def run(action): return action() if action else None
def yesno(message, yes, no, **kwargs): pending_calls.append((message, yes, no, kwargs))
def hide(name, layer): current[0] = None
def new_context(*args, **kwargs): return answer.pop(0)()
config = NS(confirm_screen=True, screen_height=720, screen_width=1280)
preferences, store = NS(transitions=True), NS()
layout = NS(yesno_screen=yesno, QUIT='quit?', MAIN_MENU='menu?', OVERWRITE_SAVE='save?', DELETE_SAVE='delete?', LOADING='load?')
renpy = NS(context=lambda: context[0], Displayable=Displayable, IgnoreEvent=IgnoreEvent, Render=lambda width,height:(width,height), display=NS(core=NS(get_time=lambda: clock[0]), behavior=NS(map_event=lambda event,name:event == name)), has_screen=lambda name: True, is_selected=lambda action: False, is_sensitive=lambda action: action is not None,
    invoke_in_new_context=new_context, run=run, restart_interaction=lambda:None, hide_screen=hide)
vn_bp_task = None
vn_ui_native_page_sessions, vn_ui_interface_records = {}, {}
${declarations}
def vn_ui_confirmation_current(page=None):
    session = current[0]
    return session if session and not session.get('closed') and (page is None or page == session['page']) else None
def session(yes, no, page='ticket', parent=None):
    token = max(vn_ui_native_page_sessions, default=0) + 1
    key = ('native', page, token)
    item = dict(page=page, token=token, owner=owner, layer='screens', yes=yes, no=no, started=clock[0], motion=vn_ui_confirmation_pages[page], parentTask=parent)
    current[0] = vn_ui_native_page_sessions[token] = item
    vn_ui_interface_records[key] = dict(key=key, task=dict(page=page, pageToken=token, native=item))
    return item
${cases}
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 12_000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr + result.stdout);
}

test('关闭给出一致的 confirmed 与输出，仅在拥有者上下文且退场完成后执行一次原生回调', () => runPython(`
item = session(lambda: hits.append('yes'), lambda: hits.append('no'))
lower_key = ('page', 'ticket', item['token'])
lower = dict(key=lower_key, task=dict(page='ticket', pageToken=item['token']), outputs=dict(remember=False))
vn_ui_interface_records[lower_key] = lower
clock[0] += .4
context[0] = other
vn_ui_confirmation_request_close(item, '确定', 'completed', {'confirmed':False, 'remember':True})
assert not vn_ui_confirmation_interactive(item) and not hits
vn_ui_confirmation_request_close(item, '取消', 'cancelled')
assert len(staged) == 1 and staged[0][3] == {'confirmed':True, 'remember':True}
clock[0] += .2
context[0] = owner
vn_ui_confirmation_poll(item)
assert not hits and not ended
clock[0] += .3
context[0] = other
vn_ui_confirmation_poll(item)
assert not hits
context[0] = owner
vn_ui_confirmation_poll(item)
vn_ui_confirmation_poll(item)
assert hits == ['yes'] and len(ended) == 1
assert ended[0]['confirmed'] is True and ended[0]['outputs'] == {'confirmed':True, 'remember':True}
assert ended[0]['instanceKey'] == ('native', 'ticket', item['token'])
assert list(vn_ui_interface_records) == [lower_key] and vn_ui_interface_records[lower_key] is lower and lower['outputs'] == {'remember':False}
item = session(VnUiConfirmationReturn(), VnUiConfirmationReturn(), parent=vn_ui_component_bind_task({}, 'source'))
vn_ui_confirmation_request_close(item, '确定', 'completed')
epochs['source'] = 1
orphaned = vn_ui_confirmation_poll(item)
assert orphaned['reason'] == 'parentClosed' and not orphaned['confirmed'] and hits == ['yes']
`));

test('询问前绑定来源代次；取消、来源停用再启用、过期控制器都不会执行受保护的原动作', () => runPython(`
original = lambda: hits.append('original')
guard = VnUiGuardedAction('button', 'ui:say', 'ticket', {}, original)
def reenable():
    alive['button'] = False
    epochs['button'] = 1
    alive['button'] = True
    return {'confirmed':True}
answer = [reenable, lambda:{'confirmed':False}, lambda:{'confirmed':True}]
guard(); assert not hits and not focus
guard(); assert not hits and focus == ['original']
guard(); assert hits == ['original'] and focus == ['original', 'original']
def replace_owner():
    epochs['owner'] = 1
    return {'confirmed':True}
answer = [replace_owner]
VnUiGuardedAction('button', 'ui:say', 'ticket', {}, original, route_owner='owner')()
assert hits == ['original']
routed = VnUiRoutedAction('owner', lambda: hits.append('routed'), lambda: hits.append('local'))
routed(); alive['owner'] = False; routed(); assert hits[-2:] == ['routed','local']
`));

test('遮罩只按当前事件坐标判断变换后的窗口；框内未消费点击、键盘和重复退场均不取消', () => runPython(`
renpy.get_mouse_pos = lambda: (_ for _ in ()).throw(AssertionError('不能读取另一个时刻的硬件鼠标位置'))
row = dict(visible=True, width=200, height=100, inverse=(0,-1,1,0,-200,500), renderMatrix=(0,1,-1,0,500,200))
def vn_ui_layout_row(identity): return row
def vn_ui_matrix_point(matrix, point):
    horizontal, vertical = point
    return (matrix[0]*horizontal+matrix[2]*vertical+matrix[4], matrix[1]*horizontal+matrix[3]*vertical+matrix[5])
item = session(lambda:hits.append('yes'), lambda:hits.append('no'))
clock[0] += 1
backdrop = VnUiConfirmationBackdrop(item['token'], 720, 288)
assert backdrop.render(1280,720,0,0) == (1280,720)
assert backdrop.event('mouseup_1',450,300,0) is None and not staged
assert backdrop.event('mouseup_3',700,100,0) is None and not staged
try:
    backdrop.event('mouseup_1',700,100,0)
    raise AssertionError('取消已处理后必须消费事件')
except IgnoreEvent: pass
assert len(staged) == 1 and staged[0][2] == 'cancelled' and not hits
assert backdrop.event('mouseup_1',700,100,0) is None and len(staged) == 1
clock[0] += .5
vn_ui_confirmation_poll(item)
assert hits == ['no']
item = session(lambda:None, lambda:None)
item['motion'] = dict(item['motion'], preset='slide')
assert vn_ui_confirmation_pointer_in_window(item,450,354,720,288)
assert not vn_ui_confirmation_pointer_in_window(item,450,200,720,288)
item['motion'] = dict(item['motion'], window=None, preset='none')
renpy.get_displayable = lambda screen,identity: None
assert vn_ui_confirmation_pointer_in_window(item,640,360,720,288)
assert not vn_ui_confirmation_pointer_in_window(item,100,100,720,288)
`));

test('没有取消动作或已关联的取消文案留空时隐藏整个取消对象，不影响确定、遮罩和其他控件', () => runPython(`
caption = ['取消']
active = [True]
def vn_ui_get(identity, prop):
    assert identity == 'ticket_no_text' and prop == 'text'
    return caption[0]
def vn_ui_route_active(identity, kind, prop): return active[0]
item = session(lambda:None, None)
assert not vn_ui_confirmation_button_visible('ticket', False, 'ticket_no_click')
assert vn_ui_confirmation_button_visible('ticket', True, 'ticket_yes_click')
item['no'] = lambda:None
assert vn_ui_confirmation_button_visible('ticket', False, 'ticket_no_click')
caption[0] = '  '
assert not vn_ui_confirmation_button_visible('ticket', False, 'ticket_no_click')
assert vn_ui_confirmation_button_visible('ticket', True, 'ticket_yes_click')
active[0] = False
assert vn_ui_confirmation_button_visible('ticket', False, 'ticket_no_click')
current[0] = None
assert vn_ui_confirmation_button_visible('ticket', False, 'ticket_no_click')
`));

test('确认宿主只在真实显示时建立实例；重复绘制复用同一份输入、token 和原回调', () => runPython(`
native_screen = NS(screen_name=('confirm',), layer='screens', scope={})
current_screen = [None]
renpy.current_screen = lambda:native_screen
renpy.get_screen = lambda name:current_screen[0]
renpy.game = NS(after_rollback=False)
vn_ui_native_page_serial, vn_flow_active_step = 0, None
origin = {'page':'ui:say', 'pageToken':3}
vn_ui_native_open_request = {'owner':owner, 'parentTask':origin}
def vn_ui_native_page_screen(item): return native_screen
def vn_ui_interface_prepare(page, supplied, system, task, confirmation):
    key = ('native', page, task['pageToken'])
    assert key not in vn_ui_interface_records and confirmation
    return vn_ui_interface_records.setdefault(key, dict(key=key, task=task, inputs=supplied, system=system))
yes, no = lambda:True, lambda:False
assert vn_ui_confirmation_prepare('预测', yes, no, 'ticket', None) is None
assert vn_ui_native_page_serial == 0 and not vn_ui_interface_records
current_screen[0] = native_screen
item = vn_ui_confirmation_prepare('原文', yes, no, 'ticket', {'message':'输入覆盖', 'cancel_text':''})
assert item['parentTask'] is origin and item['message'] == '输入覆盖' and item['literal']
assert vn_ui_confirmation_prepare('重绘', None, None, 'ticket', {}) is item
assert item['yes'] is yes and item['no'] is no and list(vn_ui_interface_records) == [('native', 'ticket', 1)]
native_screen.scope.clear(); renpy.game.after_rollback = True
assert vn_ui_confirmation_prepare('还原', None, None, 'ticket', None) is item
assert native_screen.scope['_vn_native_page_tokens'] == {'ticket':1} and vn_ui_native_page_serial == 1
`));

test('仅六个对应的系统动作走路由，错误必填默认值明确报错；旧三参和原生安全确认仍传给 SDK', () => runPython(`
for key, message, action in [('quit',layout.QUIT,Quit()),('mainMenu',layout.MAIN_MENU,MainMenu()),('overwriteSave',layout.OVERWRITE_SAVE,FileSave()),('deleteSave',layout.DELETE_SAVE,FileDelete()),('loadSave',layout.LOADING,FileLoad()),('resetPreferences','恢复全部初始设置吗？',Function(vn_reset_preferences))]:
    assert vn_ui_system_confirmation_key(message, action) == key
assert vn_ui_system_confirmation_key(layout.QUIT, FileDelete()) is None
assert vn_ui_system_confirmation_key('恢复全部初始设置吗？', Function(lambda:None)) is None
yes = lambda: hits.append('yes')
vn_ui_routed_yesno_screen('安全提示 [token]', yes, None)
assert pending_calls == [('安全提示 [token]', yes, None, {})]
vn_ui_confirmation_options['routes'] = {'quit': {'pageId':'ticket'}, 'deleteSave': {'enabled':False}}
try: vn_ui_routed_yesno_screen(layout.QUIT, Quit())
except ValueError as error: assert '系统打开需要接口默认值' in str(error)
else: raise AssertionError('missing required input was silently ignored')
assert len(pending_calls) == 1
assert vn_ui_confirmation_display('A[B]{C}', True) == 'A[[B]{{C}'
assert vn_ui_confirmation_display('A[B]{C}') == 'translated:A[B]{C}'
`));
