import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, type UiComponent, type UiValueStack } from '../src/core/model';
import { uiPropertyDefaults, uiProperties } from '../src/core/ui-properties';
import { evaluateUiValueStack, type UiValueSourceContext } from '../src/core/ui-value-source';
import { pythonLiteral } from '../src/runtime/literals';
import { createUiControllerPagePortRuntime } from '../src/runtime/ui-controller-page-port-runtime';
import { createUiControlRuntime } from '../src/runtime/ui-control-runtime';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';
import { createPreferencesRuntime } from '../src/runtime/preferences-runtime';
import { uiPropertyBatchRuntime } from '../src/runtime/ui-property-batch-runtime';
import { createUiPropertyControlRuntime } from '../src/runtime/ui-property-control-runtime';
import { createUiRepeatRuntime, uiRepeatSpec } from '../src/runtime/ui-repeat-runtime';
import { createUiRuntime } from '../src/runtime/ui-runtime';

const literal = (value: Extract<UiValueStack['base'], { kind: 'literal' }>['value']): UiValueStack['base'] & { kind: 'literal' } => ({ kind: 'literal', value });
const stack = (type: UiValueStack['type'], base: UiValueStack['base'], modifiers?: UiValueStack['modifiers']): UiValueStack => ({ version: 1, type, base, ...(modifiers ? { modifiers } : {}) });
const variable = (variableId: string): UiValueStack['base'] & { kind: 'variable' } => ({ kind: 'variable', variableId });

function fixture() {
  const project = createProject('同模板动态属性');
  project.width = 1000; project.height = 500;
  project.ui.instances = [];
  project.ui.activeInstanceId = undefined;
  project.ui.components = [];
  project.ui.confirmation = undefined;
  project.ui.animationPresets = undefined;
  project.variables = [
    { id: 'amount', name: '数值', initial: .2, type: 'number', persistent: false },
    { id: 'word', name: '名称', initial: '海岸', type: 'string', persistent: false },
    { id: 'gate', name: '开关', initial: false, type: 'boolean', persistent: false },
  ];
  const control: UiComponent = { id: 'card', kind: 'panel', page: 'custom', objectRoot: true, text: '', x: .1, y: .2, width: .4, height: .3, style: { opacity: .15 },
    propertyControls: {
      x: { mode: 'follow', stack: stack('number', { kind: 'pageInput', pageId: 'popup', parameterId: 'offset' }, [{ id: 'plus', kind: 'number', operation: 'add', value: .1 }]) },
      opacity: { mode: 'follow', stack: stack('number', { kind: 'select', condition: { kind: 'pageInput', pageId: 'popup', parameterId: 'use_amount' }, whenTrue: variable('amount'), whenFalse: literal(.1) }, [{ id: 'plus', kind: 'number', operation: 'add', value: .2 }]) },
    },
  };
  const caption: UiComponent = { id: 'caption', page: 'custom', kind: 'text', parentId: 'card', text: '设计文字', x: 0, y: 0, width: .9, height: .5,
    propertyControls: { text: { mode: 'follow', stack: stack('string', { kind: 'template', parts: ['标题：', variable('word'), '／', { kind: 'pageState', pageId: 'popup', variableId: 'score' }] }) } },
  };
  project.ui.customPages = [{ id: 'popup', name: '弹窗', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components: [control, caption] }];
  project.ui.pageInterfaces = { popup: { version: 1, inputs: [
    { id: 'offset', name: '偏移', direction: 'input', dataType: 'number', required: false, defaultValue: 0 },
    { id: 'use_amount', name: '采用数值', direction: 'input', dataType: 'boolean', required: false, defaultValue: false },
  ], outputs: [] } };
  project.ui.pageVariables = { popup: [{ id: 'score', name: '分数', type: 'number', initial: 1 }] };
  return { project, control, caption };
}

const dedent = (source: string) => source.split('\n').map(line => line.replace(/^    /, '')).join('\n');

function pythonFunctions(source: string, names: string[]): string {
  const lines = source.split('\n');
  return names.map(name => {
    const start = lines.findIndex(line => line.startsWith(`    def ${name}(`));
    assert.notEqual(start, -1, name);
    let end = start + 1;
    while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
    return dedent(lines.slice(start, end).join('\n'));
  }).join('\n');
}

function runPython(source: string) {
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

const runtimeContext = `
from types import SimpleNamespace as NS
import json
normal, confirm = ("page", "popup", 17), ("native", "popup", 18)
normal_task = dict(page="popup", pageToken=17)
confirm_task = dict(page="popup", pageToken=18, native=dict(token=18))
vn_bp_task = None
screen = None
reports = []
renpy = NS(current_screen=lambda: screen, get_screen=lambda name: None, log=reports.append)
vn_ui_native_page_screens = {}
vn_ui_page_sessions = {"popup": {"token": 17}}
vn_ui_lifecycle_context = None
vn_ui_interface_recovery = {}
vn_ui_interfaces = {"popup": {"inputs": {"offset": {"type": "number"}, "use_amount": {"type": "boolean"}}}}
vn_ui_confirmation_interfaces = vn_ui_interfaces
vn_ui_interface_records = {
    normal: dict(version=1, task=normal_task, inputs=dict(offset=.2, use_amount=False)),
    confirm: dict(version=1, confirmation=True, task=confirm_task, inputs=dict(offset=.5, use_amount=True)),
}
vn_ui_state_definitions = {"popup": {"score": {"type": "number", "initial": 1}}}
vn_ui_state_records = {normal: {"values": {"score": 2}}, confirm: {"values": {"score": 9}}}
vn_parameter_info = {"amount": {"type": "number"}, "word": {"type": "string"}, "gate": {"type": "boolean"}}
values = dict(amount=.2, word="海岸", gate=False)
vn_parameter_get = lambda identity: values[identity]
vn_preference_info = {"musicVolume": {"type": "number"}}
vn_preference_get = lambda key, character=None: .35
vn_bp_task_create = lambda page, create_native=False: confirm_task if page == "popup" else None
vn_bp_task_alive = lambda task: task.get("pageToken") in (17, 18)
vn_ui_interface_key = lambda task: ("native" if task.get("native") else "page", task["page"], task["pageToken"])
vn_ui_route_active = lambda *args: True
def vn_game_row(record): vn_game_row.record = record
`;

test('生成的 Python 和 TS 对类型、惰性选择及无效数据一致', () => {
  const { project } = fixture();
  const assetScene = project.scenes[0].id;
  const context: UiValueSourceContext = {
    page: { id: 'popup', instance: 17, inputs: { offset: .2, use_amount: false }, variables: { score: 2 } },
    design: .25, stepOutputs: { dialog: { actionId: 'yes', amount: .25, output: { x: .1 } } },
    planInputs: { color: '#ff000080', absent: null }, system: { slotOccupied: false, slotIndex: 3, message: '' },
    row: { historyDialogue: '海边', historyHasSpeaker: false }, preferences: { musicVolume: .35 },
  };
  const samples: UiValueStack[] = [
    stack('number', { kind: 'design' }, [{ id: 'add', kind: 'number', operation: 'add', value: .25 }, { id: 'disabled', kind: 'number', operation: 'multiply', value: 10, enabled: false }, { id: 'divide', kind: 'number', operation: 'divide', value: 2 }, { id: 'clamp', kind: 'clamp', min: .3, max: .7 }]),
    stack('number', { kind: 'select', condition: variable('gate'), whenTrue: { kind: 'stepOutput', stepId: 'missing', outputId: 'amount' }, whenFalse: { kind: 'stepOutput', stepId: 'dialog', outputId: 'amount' } }),
    stack('string', { kind: 'template', parts: [{ kind: 'pageInput', pageId: 'popup', parameterId: 'offset' }, '、', { kind: 'pageState', pageId: 'popup', variableId: 'score' }, '、', { kind: 'row', field: 'historyDialogue' }, '、', { kind: 'row', field: 'historyHasSpeaker' }] }, [{ id: 'suffix', kind: 'affix', suffix: '。' }]),
    stack('string', { kind: 'preference', key: 'musicVolume' }, [{ id: 'percent', kind: 'format', format: { version: 1, decimals: 1, number: 'percent', trimZeros: false, prefix: '音量：' } }]),
    stack('color', { kind: 'planInput', inputId: 'color' }, [{ id: 'color', kind: 'color', color: '#00ff00', amount: .5 }, { id: 'alpha', kind: 'opacity', factor: .5 }]),
    stack('uiTransform', { kind: 'stepOutput', stepId: 'dialog', outputId: 'output' }, [{ id: 'offset', kind: 'transform', operation: 'offset', value: { x: .2, y: -.5 } }, { id: 'scale', kind: 'transform', operation: 'scale', value: { x: 2, scaleX: -1 } }, { id: 'override', kind: 'transform', operation: 'override', value: { opacity: 0 } }]),
    stack('boolean', { kind: 'system', field: 'slotOccupied' }),
    stack('number', { kind: 'system', field: 'slotIndex' }),
    stack('string', { kind: 'system', field: 'message' }),
    stack('scene', { kind: 'resource', resource: 'scene', id: assetScene }),
    { ...stack('list', literal([{ x: .4 }, { scaleX: -2 }])), itemType: 'uiTransform' },
    stack('number', literal(1e308), [{ id: 'overflow', kind: 'number', operation: 'multiply', value: 2 }]),
    stack('number', { kind: 'planInput', inputId: 'absent' }),
    stack('number', { kind: 'stepOutput', stepId: 'dialog', outputId: 'actionId' }),
    stack('number', literal(2), [{ id: 'zero', kind: 'number', operation: 'divide', value: 0 }]),
    stack('boolean', { kind: 'row', field: 'choiceEnabled' }),
    stack('number', { kind: 'pageInput', pageId: 'foreign', parameterId: 'offset' }),
    stack('uiTransform', literal({ opacity: 1 }), [{ id: 'outside', kind: 'transform', operation: 'offset', value: { opacity: 1 } }]),
  ];
  const ts = samples.map(value => { try { return [true, evaluateUiValueStack(project, value, context)]; } catch { return [false]; } });
  const python = runPython(`${runtimeContext}
${dedent(createUiControllerPagePortRuntime([]))}
${dedent(createUiPropertyControlRuntime(project))}
context = dict(owner=normal, design=.25, row=${pythonLiteral(context.row)}, step_outputs=${pythonLiteral(context.stepOutputs)}, plan_inputs=${pythonLiteral(context.planInputs)}, system=${pythonLiteral(context.system)})
result = []
for stack in ${pythonLiteral(samples)}:
    try: result.append([True, vn_ui_value_stack(stack, context)])
    except VnUiValueStackError: result.append([False])
print(json.dumps(result, ensure_ascii=True, allow_nan=False))
`);
  assert.deepEqual(JSON.parse(python), ts);
  assert.equal(ts.filter(result => result[0]).length, 11);
});

test('绘制和候选布局固定真实实例，批次无效时不改任何一层', () => {
  const { project, control, caption } = fixture();
  const projectRuntime = createUiRuntime(project);
  runPython(`${runtimeContext}
vn_ui_defaults = ${pythonLiteral(uiPropertyDefaults(project, [control, caption]))}
vn_ui_allowed_properties = {identity: frozenset(props) for identity, props in vn_ui_defaults.items()}
vn_ui_property_info = ${pythonLiteral(uiProperties)}
vn_ui_property_types = {name: info["type"] for name, info in vn_ui_property_info.items()}
vn_ui_parents = {"caption": "card"}
vn_ui_component_pages = {"card": "popup", "caption": "popup"}
vn_ui_component_visual = lambda identity, get=None: True
vn_ui_controls = {}
vn_ui_control_value_properties = set()
vn_ui_conditions = {"card": {}, "caption": {}}
vn_ui_condition_definitions = {}
vn_ui_inherited_sounds = set()
vn_ui_overrides = {}
vn_ui_property_fallbacks = {}
vn_ui_asset_bindings = {}
vn_ui_text_bindings = {}
vn_ui_video_states = {}
vn_ui_open_pages = {"popup": "waiting"}
vn_ui_spine_validate_change = lambda *args: None
${dedent(createUiControllerPagePortRuntime([]))}
${dedent(createUiPropertyControlRuntime(project))}
${dedent(createUiLayoutRuntime(project))}
${dedent(uiPropertyBatchRuntime)}
${pythonFunctions(projectRuntime, ['vn_ui_get'])}
base = vn_ui_value_stack_screen_get("popup", {"token": 17})
modal = vn_ui_value_stack_screen_get("popup", {"token": 18, "confirmation": True})
assert base("caption", "text") == "标题：海岸／2"
assert modal("caption", "text") == "标题：海岸／9"
vn_ui_interface_records[confirm]["dataDialog"] = True
vn_ui_confirmation_interfaces = {}
assert modal("caption", "text") == "标题：海岸／9"
assert round(vn_ui_layout_row("card", base)["bounds"][0]) == 300
assert round(vn_ui_layout_row("card", modal)["bounds"][0]) == 600
assert round(base("card", "screenX")) == 300
assert round(modal("card", "screenX")) == 600
assert not vn_ui_property_user_writable("card", "x")
assert abs(vn_ui_property_batch_getter({"amount": .5}, {}, confirm)("card", "opacity") - .7) < 1e-9
assert ("caption", "text", "标题：海岸／2", "标题：岛屿／2") in vn_ui_property_validate_changes({"word": "岛屿"})
try: vn_ui_property_validate_changes({"amount": .9})
except Exception as error: assert "不透明度" in str(error)
else: raise AssertionError("must validate the confirmation instance as well as the ordinary overlay")
assert values["amount"] == .2 and not vn_ui_overrides
vn_ui_interface_records[confirm]["inputs"]["offset"] = "表面不是数字"
assert modal("card", "x") == .1
assert modal("card", "x") == .1
assert len(reports) == 1 and "属性来源" in reports[0]
assert round(vn_ui_layout_row("card", base)["bounds"][0]) == 300
screen = NS(screen_name=("vn_blueprint_pages",), scope={})
vn_bp_task = confirm_task
assert vn_ui_value_stack_screen_get("popup")("caption", "text") == "标题：海岸／2"
`);
});

test('仅显式依赖当前行的列表不共享记录布局', () => {
  const { project } = fixture();
  const area: UiComponent = { id: 'area', kind: 'panel', page: 'history', text: '', x: 0, y: 0, width: .8, height: .8 };
  const row: UiComponent = { id: 'row', kind: 'panel', page: 'history', parentId: 'area', text: '', x: .1, y: 0, width: .9, height: .1, repeat: { source: 'history' } };
  const child: UiComponent = { id: 'record_label', kind: 'text', page: 'history', parentId: 'row', text: '', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(area, row, child);
  const components = [area, row, child];
  assert.equal(uiRepeatSpec(project, components, row).valueRows, undefined);
  child.propertyControls = { visible: { mode: 'follow', stack: stack('boolean', { kind: 'row', field: 'historyHasSpeaker' }) } };
  assert.equal(uiRepeatSpec(project, components, row).valueRows, true);
});

test('仅整卡来源读取列表行时，记录各自求布局且不读取另一列表的行', () => {
  const { project } = fixture();
  project.ui.customPages = [];
  const area: UiComponent = { id: 'area', kind: 'panel', page: 'history', text: '', x: 0, y: 0, width: 1, height: .8 };
  const row: UiComponent = { id: 'row', kind: 'panel', page: 'history', parentId: area.id, text: '', x: 0, y: 0, width: 1, height: .1, repeat: { source: 'history' } };
  const part: UiComponent = { id: 'part', kind: 'panel', page: 'history', parentId: row.id, objectRoot: true, text: '', x: 0, y: 0, width: .1, height: .5,
    transformInput: { stack: stack('uiTransform', { kind: 'select', condition: { kind: 'row', field: 'historyHasSpeaker' }, whenTrue: literal({ x: .25 }), whenFalse: literal({ x: .5 }) }) } };
  const components = [area, row, part];
  project.ui.components = components;
  const repeat = createUiRepeatRuntime(project), runtime = createUiRuntime(project);
  const spec = uiRepeatSpec(project, components, row);
  const start = runtime.indexOf('    vn_ui_transform_inputs ='), end = runtime.indexOf('    vn_ui_disabled_pages =', start);
  assert.equal(spec.valueRows, true);
  assert.ok(start >= 0 && end > start);
  runPython(`${runtimeContext}
${dedent(createUiPropertyControlRuntime(project))}
${dedent(runtime.slice(start, end))}
${pythonFunctions(runtime, ['vn_ui_transform_property'])}
${pythonFunctions(repeat, ['vn_ui_repeat_records', 'vn_ui_repeat_row'])}
spec = ${pythonLiteral(spec)}
vn_game_list = lambda *args: [dict(historyHasSpeaker=True), dict(historyHasSpeaker=False)]
vn_ui_repeat_resolve = lambda run: vn_ui_transform_property('part', 'x', False)
vn_ui_repeat_fit = lambda run, base, natural: base
run = dict(spec=spec, get=lambda *args: None)
records = vn_ui_repeat_records(run)
assert [vn_ui_repeat_row(run, record) for key, record in records] == [.25, .5]
vn_game_row(dict(historyHasSpeaker=True, _vn_value_root='unrelated_row'))
assert vn_ui_transform_property('part', 'x', False) is None and not reports
`);
});

test('数值控件用绘制时的租约解析范围、修改及派发，不接管同模板的另一个实例', () => {
  const { project } = fixture();
  const slider: UiComponent = { id: 'slider', page: 'custom', kind: 'preference', parameterId: 'amount', text: '', x: .1, y: .2, width: .4, height: .3, controlRange: { min: 0, max: 2, step: .1 },
    propertyControls: { maximum: { mode: 'follow', stack: stack('number', { kind: 'pageInput', pageId: 'popup', parameterId: 'offset' }) } },
  };
  project.ui.customPages[0].components.push(slider);
  runPython(`${runtimeContext}
Action, DictEquality = type('Action', (), {}), type('DictEquality', (), {})
renpy.restart_interaction = lambda: None
ui = NS(adjustment=lambda **kwargs: kwargs)
vn_ui_defaults = ${pythonLiteral(uiPropertyDefaults(project, [slider]))}
vn_ui_allowed_properties = {identity: frozenset(props) for identity, props in vn_ui_defaults.items()}
vn_ui_property_info = ${pythonLiteral(uiProperties)}
vn_ui_layout_fields = set()
vn_ui_overrides = {}
vn_ui_component_pages = {"slider": "popup"}
vn_ui_interface_records[normal]["inputs"]["offset"] = .8
vn_ui_interface_records[confirm]["inputs"]["offset"] = 1.6
vn_script_input_pages = {"slider": "popup"}
vn_ui_component_bind_task = lambda task, *args: dict(task, componentLeases=(("slider", 0),))
vn_ui_component_task_alive = lambda task, get=None: task["componentLeases"] == (("slider", 0),) and get is not None
def vn_bp_page_event_task(page, source):
    return dict(source) if source.get("page") == page and vn_bp_task_alive(source) else None
active_owner = normal
def vn_ui_component_available(identity, rows, get): return get.keywords.get("owner") == active_owner
def vn_ui_get(identity, prop, fallback=None, raw_layout=False, owner=None):
    assert prop == "readOnly"
    return False
def vn_parameter_set(identity, value, refresh=True): values[identity] = value
vn_preference_equal = lambda left, right: left == right
vn_ui_focus_snapshot = lambda: None
events = []
def vn_script_emit(identity, event, payload, page, page_task=None): events.append((vn_ui_interface_key(page_task), identity, event, payload))
${dedent(createUiControllerPagePortRuntime([]))}
${dedent(createUiPropertyControlRuntime(project))}
${dedent(createUiControlRuntime(project, {}))}
screen = NS(screen_name=("vn_blueprint_pages",), scope={})
underlying_key = vn_ui_control_event_key("slider")
screen = NS(screen_name=("confirm",), scope={"_vn_native_page_tokens": {"popup":18}})
modal_key = vn_ui_control_event_key("slider")
assert vn_ui_control_key_owner(underlying_key) == normal
assert vn_ui_control_key_owner(modal_key) == confirm
assert vn_ui_control_bar_adjustment("slider", None, screen_available=True, page_key=underlying_key)["value"] == .25
assert vn_ui_control_bar_adjustment("slider", None, screen_available=True, page_key=modal_key)["value"] == .125
active_owner = confirm
vn_ui_control_bar_changed("slider", .5, page_key=underlying_key)
assert not events and values["amount"] == .2
vn_ui_control_bar_changed("slider", .5, page_key=modal_key)
assert events == [(confirm, "slider", "valueChanged", {"value": .8, "previous": .2})]
vn_ui_interface_records[confirm]["closeRequest"] = {"id": 4}
vn_ui_control_bar_changed("slider", .25, page_key=modal_key)
assert len(events) == 1 and values["amount"] == .8
del vn_ui_interface_records[confirm]
active_owner = normal
vn_ui_control_bar_changed("slider", .5, page_key=modal_key)
assert len(events) == 1 and values["amount"] == .8
vn_ui_control_bar_changed("slider", .5, page_key=underlying_key)
assert events[1] == (normal, "slider", "valueChanged", {"value": .4, "previous": .8})
assert vn_bp_task is None
`);
});

test('单个玩家设置写入先校验依赖它的修改器，校验失败不提交', () => {
  const { project, control } = fixture();
  control.propertyControls!.opacity = { mode: 'follow', stack: stack('number', { kind: 'preference', key: 'musicVolume' }, [{ id: 'bump', kind: 'number', operation: 'add', value: .4 }]) };
  runPython(`${runtimeContext}
vn_ui_defaults = ${pythonLiteral(uiPropertyDefaults(project, [control]))}
vn_ui_allowed_properties = {identity: frozenset(props) for identity, props in vn_ui_defaults.items()}
vn_ui_property_info = ${pythonLiteral(uiProperties)}
vn_ui_layout_fields = set()
vn_ui_overrides = {}
vn_ui_component_pages = {"card": "popup"}
vn_ui_controls, vn_ui_control_value_properties = {}, set()
vn_ui_video_states = {}
vn_ui_spine_validate_change = lambda *args: None
vn_ui_get = lambda *args: None
renpy.restart_interaction = lambda: None
writes, effects = [], []
vn_preference_validate = lambda key, value, character: (key, value, character, True)
def vn_preference_commit(prepared):
    writes.append(prepared)
    return True
${dedent(createUiControllerPagePortRuntime([]))}
${dedent(createUiPropertyControlRuntime(project))}
${pythonFunctions(createPreferencesRuntime(project), ['vn_preference_set'])}
vn_ui_property_changes_applied = effects.extend
try: vn_preference_set('musicVolume', .9)
except Exception as error: assert '不透明度' in str(error)
else: raise AssertionError('must reject the value before setting a preference')
assert not writes and not effects
vn_preference_set('musicVolume', .5)
assert len(writes) == 1 and effects == [('card','opacity',.75,.9)]
`);
});

test('重复行绘制和原生选项点击使用当前记录，读档回退不保留旧行快照', () => {
  const { project } = fixture();
  const area: UiComponent = { id: 'choice_area', kind: 'panel', page: 'choice', text: '', x: 0, y: 0, width: 1, height: .8 };
  const row: UiComponent = { id: 'choice_row', kind: 'panel', page: 'choice', parentId: area.id, text: '', x: 0, y: 0, width: 1, height: .1, repeat: { source: 'choices' } };
  const button: UiComponent = { id: 'choice_button', kind: 'button', page: 'choice', parentId: row.id, text: '', x: 0, y: 0, width: 1, height: 1, recordAction: 'activate',
    propertyControls: { enabled: { mode: 'follow', stack: stack('boolean', { kind: 'row', field: 'choiceSelected' }) } } };
  project.ui.components.push(area, row, button);
  const declarations = createUiRepeatRuntime(project).split('\ninit python:\n')[1];
  assert.ok(declarations);
  const spec = uiRepeatSpec(project, [area, row, button], row);
  assert.equal(spec.valueRows, true);
  runPython(`${runtimeContext}
config = NS(after_load_callbacks=[], start_interact_callbacks=[])
renpy.game = NS(after_rollback=False)
python_dict, VnUiImageSurface, Action = dict, object, object
${dedent(createUiControllerPagePortRuntime([]))}
${dedent(createUiPropertyControlRuntime(project))}
${dedent(declarations)}
page, root, button = "ui:choice", "choice_row", "choice_button"
choice_owner = ("native", page, 17)
choice_task = dict(page=page, pageToken=17, native=dict(token=17))
vn_ui_interface_records[choice_owner] = dict(version=1, task=choice_task)
vn_ui_component_pages = {button: page}
vn_ui_defaults = {button: {"enabled": False}}
vn_ui_allowed_properties = {button: {"enabled"}}
vn_ui_property_info = ${pythonLiteral(uiProperties)}
vn_ui_controls, vn_ui_layout_fields = {}, {}
vn_ui_control_value_properties = set()
choice_session = dict(token=17)
clicks = []
def select(key): clicks.append((key, vn_ui_value_stack_current_row(root)["choiceText"]))
items = [NS(key="one", action=lambda: select("one")), NS(key="two", action=lambda: select("two"))]
selected = {"one": True, "two": False}
def vn_game_list(source, items):
    return [dict(_source=source, _token=17, _key=item.key, choiceText=item.key, choiceEnabled=True, choiceSelected=selected[item.key]) for item in items]
vn_game_choice_key = lambda item: item.key
vn_ui_native_page_scope = lambda *args, **kwargs: choice_session
vn_ui_native_page_alive = lambda item: item is choice_session
vn_ui_native_page_displayable = lambda page: NS(scope=dict(items=items))
renpy.display = NS(behavior=NS(run=lambda action: action()))
def vn_ui_get(identity, prop, fallback=None, raw_layout=False, owner=None):
    assert owner == choice_owner
    return vn_ui_property_control_read(identity, prop, owner=owner, strict=False)
vn_ui_component_available = lambda identity, rows, get: get(identity, "enabled")
vn_ui_play_click = lambda identity, get: None
spec = ${pythonLiteral(spec)}
run = dict(spec=spec, items=items, bases={}, layouts={}, get=vn_ui_value_stack_screen_get(page, {"token":17,"confirmation":True}))
vn_ui_repeat_resolve = lambda run: {button: {"visible": True, "enabled": run["get"](button,"enabled")}}
vn_ui_repeat_fit = lambda run, base, natural: base
records = vn_ui_repeat_records(run)
assert [vn_ui_repeat_row(run, record)[button]["enabled"] for key, record in records] == [True, False]
vn_game_row(None)
actions = [VnUiRecordAction(button, record) for key, record in records]
assert [action.get_sensitive() for action in actions] == [True, False]
actions[0](); actions[1]()
assert clicks == [("one","one")] and vn_ui_value_stack_current_row() is None
selected.update(one=False, two=True)
assert [action.get_sensitive() for action in actions] == [False, True]
actions[0](); actions[1]()
assert clicks == [("one","one"),("two","two")] and vn_ui_value_stack_current_row() is None
vn_ui_value_stack_capture_rows(choice_owner, root, (dict(record, _action=object()) for key, record in records))
assert len(vn_ui_value_stack_rows(root, choice_owner)) == 2
assert all("_action" not in record and record["_vn_value_root"] == root for record in vn_ui_value_stack_rows(root, choice_owner))
assert vn_ui_value_stack_rows(root, normal) == ()
config.after_load_callbacks[0]()
assert vn_ui_value_stack_rows(root, choice_owner) == ()
vn_ui_value_stack_capture_rows(choice_owner, root, (record for key, record in records))
renpy.game.after_rollback = True
config.start_interact_callbacks[0]()
assert vn_ui_value_stack_rows(root, choice_owner) == ()
choice_session["token"] = 18
assert not any(action.get_sensitive() for action in actions)
`);
});
