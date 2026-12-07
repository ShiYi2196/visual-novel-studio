import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { createProject, type UiComponent } from '../src/core/model';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { confirmationMessageParameter, defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { createUiEventGraph } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { previewConfirmationParts } from '../src/core/ui-preview-confirmation';
import { createScreens } from '../src/runtime/screens';
import { createUiConfirmationRuntime } from '../src/runtime/ui-confirmation-runtime';
import { uiPageRuntime } from '../src/runtime/ui-page-runtime';

function fixture() {
  const project = createProject('确认框宿主');
  const layout = (pageId: string, prefix: string) => buildUiConfirmationLayout({ pageId, makeId: role => prefix + role, colors: project.ui });
  const original = layout(defaultConfirmationPageId, 'base_'), custom = layout('ticket', 'ticket_');
  project.ui.components = original.components;
  const decorative: UiComponent = { kind: 'panel', objectRoot: true, id: 'stamp', page: 'custom', parentId: 'ticket_no', text: '', x: .2, y: .2, width: .5, height: .5 };
  const group: UiComponent = { kind: 'panel', objectRoot: true, id: 'ticket_group', page: 'custom', text: '', x: 0, y: 0, width: 1, height: 1 };
  for (const part of custom.components) if ([custom.maskRootId, custom.windowRootId].includes(part.id)) part.parentId = group.id;
  custom.components.push(decorative, group);
  custom.components.find(component => component.id === 'ticket_no_text')!.propertyControls = {
    text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: 'ticket', parameterId: 'cancel_text' }, modifiers: [] } },
  };
  project.ui.customPages = [{ id: 'ticket', name: '购票确认', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components: custom.components, cancellation: { escape: true, backdrop: true },
    dialogMotion: { preset: 'scale', duration: .4, windowId: custom.windowRootId } }];
  project.ui.pageInterfaces = { ticket: { version: 1, inputs: [confirmationMessageParameter(), { id: 'cancel_text', direction: 'input', dataType: 'string', name: '取消按钮文字', required: false, defaultValue: '取消' }], outputs: [] } };
  return project;
}

function screen(source: string, name: string) {
  const start = source.indexOf(`\nscreen ${name}(`);
  assert.notEqual(start, -1, name);
  return source.slice(start + 1).split(/\n(?=screen |style |init |default )/)[0];
}

test('预演区分全屏分组和真实遮罩；单按钮、输入穿透和过期实例不触发通用取消', () => {
  const project = fixture();
  const page = project.ui.customPages[0];
  const projection = projectUiControllersForPlayback(project);
  const parts = previewConfirmationParts(projection, projection.ui.customPages[0].components, page.id);
  assert.equal(parts.windowId, 'ticket_window');
  assert.equal(parts.backdropAction, false);
  assert.ok(parts.backdropContentIds.includes('ticket_window') && parts.backdropContentIds.includes('ticket_no_click'));
  assert.ok(!parts.backdropContentIds.includes('ticket_group') && !parts.backdropContentIds.includes('ticket_mask'));

  const preview = (events: UiPreviewEvent[] = [], confirmationCanCancel?: boolean) => previewUiLogic(project, page.components, page.id, {}, events, { pageInputs: { message: '确认吗？' }, confirmationCanCancel });
  const instance = preview().layers[0].instance;
  const backdrop = { kind: 'confirmBackdrop', requestId: instance } as const;
  assert.equal(preview().layers[0].backdropCancel, true);
  assert.equal(preview([{ ...backdrop, requestId: instance + 1 }]).closed, false);
  assert.equal(preview([backdrop]).closed, true);
  assert.equal(preview([{ kind: 'key', key: 'K_ESCAPE' }]).closed, true);
  assert.equal(preview([{ kind: 'cancelPage', pageId: page.id }]).closed, true);
  assert.equal(preview([backdrop, { kind: 'key', key: 'K_ESCAPE' }, { kind: 'confirm', requestId: instance, value: false }], false).closed, false);

  page.opening = { ...page.opening, input: 'none' };
  assert.equal(preview().layers[0].backdropCancel, false);
  assert.equal(preview([backdrop]).closed, false);
  page.opening = { ...page.opening, input: 'controls' };
  assert.equal(preview([backdrop]).closed, false);
  page.opening = { ...page.opening, presentation: 'page', input: 'block', closeOnEscape: false };
  assert.equal(preview([{ kind: 'key', key: 'K_ESCAPE' }]).closed, false);
  page.opening = { ...page.opening, presentation: 'overlay' };
  page.components.push({ id: 'ticket_mask_click', page: 'custom', kind: 'button', objectId: 'ticket_mask', text: '', x: 0, y: 0, width: 1, height: 1, action: 'confirmNo' });
  assert.equal(preview().layers[0].backdropCancel, false);
  assert.equal(preview([backdrop]).closed, false);
});

test('自定义确认与原生三参共享顶层；单按钮隐藏的是对象和全部子级，不是点击或文字成员', () => {
  const source = createScreens(fixture()), host = screen(source, 'confirm');
  assert.match(host, /screen confirm\(message, yes_action, no_action, page_id="ui:messageBox", inputs=None\):/);
  assert.match(host, /modal True\n    zorder 200/);
  assert.match(host, /add VnUiConfirmationBackdrop\(_vn_confirm\["token"\]/);
  assert.match(host, /if _vn_accepts and no_action is not None and vn_ui_confirmation_cancel_enabled\(_vn_confirm, "escape"\):\n            key "game_menu" action no_action\n            key "mouseup_3" action no_action/);
  assert.match(screen(source, 'vn_custom_page_body_ticket'), /key "mouseup_3" action Function\(vn_ui_cancel_page, "ticket", _vn_session\["token"\], "escape"\)/);
  assert.ok(!host.includes('key "mouseup_1"'));
  assert.match(host, /use vn_components_messageBox\(message, yes_action, no_action\)/);
  assert.match(host, /use vn_custom_page_body_ticket\(_vn_session=_vn_confirm, _vn_interactive=_vn_accepts, _vn_host="messageBox"\)/);
  for (const [prefix, pageId] of [['vn_components_messageBox_component_base_', 'ui:messageBox'], ['vn_components_custom_ticket_component_ticket_', 'ticket']]) {
    const object = screen(source, prefix + 'no');
    assert.ok(object.includes(`vn_ui_confirmation_button_visible("${pageId}", False, `));
    assert.ok(!screen(source, prefix + 'no_click').includes('vn_ui_confirmation_button_visible'));
    assert.ok(!screen(source, prefix + 'no_text').includes('vn_ui_confirmation_button_visible'));
    assert.ok(!screen(source, prefix + 'no_image').includes('vn_ui_confirmation_button_visible'));
    assert.ok(screen(source, prefix + 'text').includes('use vn_confirmation_text('));
  }
  assert.ok(screen(source, 'vn_components_custom_ticket_component_ticket_no').includes('stamp'));
  assert.match(screen(source, 'vn_components_custom_ticket_component_ticket_no_click'), /VnUiContextAction\("ticket", "confirmNo", _vn_context\)/);
  assert.match(screen(source, 'vn_components_custom_ticket_component_ticket_window'), /vn_ui_confirmation_transform/);
  assert.match(source, /label vn_confirm_prompt\(message, page_id="ui:messageBox", inputs=None\)/);
});

function runPython(cases: string) {
  const project = projectUiControllersForPlayback(fixture());
  const generated = createUiConfirmationRuntime(project, project.ui.components).split('init 1 python:')[0].slice('init python:\n'.length);
  const declarations = generated.split('\n').map(line => line.slice(4)).join('\n');
  const pages = uiPageRuntime.split('\n').map(line => line.slice(4)).join('\n');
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
config = NS(confirm_screen=True, screen_height=720, screen_width=1280, after_load_callbacks=[])
preferences, store = NS(transitions=True), NS()
layout = NS(yesno_screen=yesno, QUIT='quit?', MAIN_MENU='menu?', OVERWRITE_SAVE='save?', DELETE_SAVE='delete?', LOADING='load?')
renpy = NS(context=lambda: context[0], Displayable=Displayable, IgnoreEvent=IgnoreEvent, Render=lambda width,height:(width,height), display=NS(core=NS(get_time=lambda: clock[0]), behavior=NS(map_event=lambda event,name:event == name)), has_screen=lambda name: True, is_selected=lambda action: False, is_sensitive=lambda action: action is not None,
    invoke_in_new_context=new_context, run=run, restart_interaction=lambda:None, hide_screen=hide)
vn_bp_task = None
vn_ui_native_page_sessions, vn_ui_interface_records = {}, {}
${declarations}
${pages}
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

test('全屏组内独立窗口保护当前事件坐标；框内未消费点击、键盘和重复退场均不取消', () => runPython(`
renpy.get_mouse_pos = lambda: (_ for _ in ()).throw(AssertionError('不能读取另一个时刻的硬件鼠标位置'))
row = dict(visible=True, width=200, height=100, inverse=(0,-1,1,0,-200,500), renderMatrix=(0,1,-1,0,500,200))
def vn_ui_layout_row(identity): return row
def vn_ui_matrix_point(matrix, point):
    horizontal, vertical = point
    return (matrix[0]*horizontal+matrix[2]*vertical+matrix[4], matrix[1]*horizontal+matrix[3]*vertical+matrix[5])
item = session(lambda:hits.append('yes'), lambda:hits.append('no'))
assert vn_ui_confirmation_cancel_enabled(item, 'backdrop') and vn_ui_confirmation_cancel_enabled(item, 'escape')
assert item['motion']['backdropActions'] == [] and 'ticket_window' in item['motion']['backdropContent']
assert 'ticket_group' not in item['motion']['backdropContent'] and 'ticket_mask' not in item['motion']['backdropContent']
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
renpy.get_displayable = lambda screen,identity: None
fallback = session(lambda:None, lambda:None, page='ui:messageBox')
fallback['motion'] = dict(fallback['motion'], window=None, preset='none')
assert vn_ui_confirmation_pointer_in_window(fallback,640,360,720,288)
assert not vn_ui_confirmation_pointer_in_window(fallback,100,100,720,288)
`));

test('无取消动作或遮罩自有动作时，不执行通用遮罩取消', () => runPython(`
item = session(lambda:None, None)
assert not vn_ui_confirmation_cancel_enabled(item, 'escape') and not vn_ui_confirmation_cancel_enabled(item, 'backdrop')
assert VnUiConfirmationBackdrop(item['token'], 720, 288).event('mouseup_1', 8, 8, 0) is None
item['no'] = lambda:hits.append('no')
vn_ui_confirmation_pages['ticket']['backdropActions'] = ['authored_mask_button']
assert vn_ui_confirmation_cancel_enabled(item, 'escape') and not vn_ui_confirmation_cancel_enabled(item, 'backdrop')
assert VnUiConfirmationBackdrop(item['token'], 720, 288).event('mouseup_1', 8, 8, 0) is None
assert not hits and not staged
`));

test('没有动画预设时同模板两层遮罩仍按各自的动态属性测量命中区域', () => runPython(`
vn_ui_layout_pages = {'ticket': ('ticket_window',)}
vn_ui_value_stack_screen_get = lambda page, session: lambda identity, prop: (page, session['token'])
vn_ui_layout_resolve = lambda identities, get: get(identities[0], 'x')
assert vn_ui_backdrop_rows('ticket', {'token': 17}) == ('ticket', 17)
assert vn_ui_backdrop_rows('ticket', {'token': 18}) == ('ticket', 18)
vn_ui_preset_screen_get = lambda page, session: lambda identity, prop: ('animated', session['token'])
assert vn_ui_backdrop_rows('ticket', {'token': 17}) == ('animated', 17)
`));

test('普通弹窗仅在阻断底层输入时启用通用遮罩；过期 token 和退场锁不会再次请求关闭', () => runPython(`
opening = dict(presentation='overlay', input='block', closeOnEscape=False)
item = dict(token=41, opening=opening, modal=True)
vn_ui_page_sessions, vn_ui_page_order, vn_ui_open_pages = {'ticket':item}, ['ticket'], {'ticket':'waiting'}
vn_ui_layout_pages = {'ticket':['ticket_group', 'ticket_window']}
vn_ui_native_current_menu = lambda:None
vn_game_flow_transition_page_held = lambda page:False
vn_flow_active_step = None
vn_ui_layout_resolve = lambda *args: {'ticket_window':{'visible':True, 'inverse':(1,0,0,1,-400,-200), 'width':220, 'height':145}}
vn_ui_matrix_point = lambda matrix, point:(point[0]+matrix[4], point[1]+matrix[5])
vn_ui_preset_close_events = True
vn_ui_preset_close_blocked = lambda key:bool(staged)
def vn_ui_close_page(page, result, reason, *, page_task):
    assert page_task['pageToken'] == 41
    staged.append((page,result,reason))
assert vn_ui_page_cancel_target() == 'ticket' and vn_ui_overlay_backdrop_enabled('ticket', item)
backdrop = VnUiOverlayBackdrop('ticket', 41)
assert backdrop.event('mouseup_1', 430, 240, 0) is None and not staged
assert VnUiOverlayBackdrop('ticket', 40).event('mouseup_1', 8, 8, 0) is None and not staged
vn_ui_cancel_page('ticket', 40, 'escape')
for input_mode in ('none', 'controls'):
    opening['input'] = input_mode
    assert not vn_ui_overlay_backdrop_enabled('ticket', item)
    assert backdrop.event('mouseup_1', 8, 8, 0) is None and not staged
opening['input'] = 'block'
opening['presentation'] = 'page'
assert vn_ui_page_cancel_target() is None and not vn_ui_overlay_backdrop_enabled('ticket', item)
opening['presentation'] = 'overlay'
try:
    backdrop.event('mouseup_1', 8, 8, 0)
    raise AssertionError('通用遮罩应消费点击')
except IgnoreEvent: pass
assert staged == [('ticket','取消','cancelled')]
assert backdrop.event('mouseup_1', 8, 8, 0) is None and vn_ui_page_cancel_target() is None
vn_ui_cancel_page('ticket', 41, 'escape')
assert len(staged) == 1
`));

test('普通阻断叠加页阻止未处理的 ESC 和右键穿透到全局菜单，作者绑定先于兜底', () => {
  const project = fixture();
  const graph = createUiEventGraph(project, 'ticket', '自定义快捷键');
  for (const key of ['K_ESCAPE', 'mouseup_3']) {
    const event = blueprintNodeDefaults('eventKey');
    event.properties = { pageId: 'ticket', key }; graph.nodes.push(event);
  }
  const body = screen(createScreens(project), 'vn_custom_page_body_ticket');
  const guard = body.match(/^    if (.+):\n        key "game_menu" action NullAction\(\)\n        key "mouseup_3" action NullAction\(\)/m);
  assert.ok(guard && guard.index !== undefined);
  const controls = body.indexOf('    vn_ui_input_gate');
  assert.ok(controls > guard.index);
  for (const key of ['K_ESCAPE', 'mouseup_3']) assert.ok(body.indexOf(`key "${key}" action If(_vn_interactive, Function(vn_run_blueprint`) > controls);
  assert.doesNotMatch(body, /key "(?:game_menu|mouseup_3)" action Function\(vn_ui_cancel_page/);
  runPython(`
def captures(_vn_session): return bool(${guard[1]})
def session_for(presentation, mode): return dict(opening=dict(presentation=presentation, input=mode), modal=mode == 'block')
item = session_for('overlay', 'block')
vn_custom_pages = {'ticket':{}, 'cover':{}}
vn_ui_page_sessions, vn_ui_page_order, vn_ui_open_pages = {'ticket':item}, ['ticket'], {'ticket':'shown'}
vn_ui_native_current_menu = lambda:None
vn_game_flow_transition_page_held = lambda page:False
assert captures(item) and not captures(None) and not captures(dict(item, confirmation=True))
assert not any(captures(session_for('overlay', mode)) for mode in ('none','controls'))
assert not captures(session_for('page', 'block'))
vn_ui_preset_close_events = True
vn_ui_preset_close_blocked = lambda key:True
assert not vn_ui_page_interactive('ticket') and captures(item)
vn_ui_page_sessions['cover'] = session_for('overlay', 'block')
vn_ui_open_pages['cover'] = 'shown'
vn_ui_page_order.append('cover')
assert not captures(item)
`);
});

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
