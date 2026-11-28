import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { ensureUiClickEvent } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { formatUiText, uiTextFormatSchema, type UiTextFormat } from '../src/core/ui-text-format';
import { setUiPropertyControl, uiPropertyControlCandidates, uiPropertyControlInitial, uiPropertyControlSourceProblem } from '../src/core/ui-property-control';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { createUiTextFormatRuntime } from '../src/runtime/ui-text-format-runtime';
import { createUiPropertyControlRuntime } from '../src/runtime/ui-property-control-runtime';
import { createUiPropertyControlFixture } from '../scripts/lib/ui-property-control-fixture';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { parameterUsages, removeParameter } from '../src/core/parameter-usages';

test('display formatting handles numeric boundaries, boolean captions and explicit empty replacements', () => {
  assert.equal(formatUiText(.425, { version: 1, number: 'percent', decimals: 0 }), '42%');
  assert.equal(formatUiText(.42, { version: 1, number: 'percent', decimals: 1, trimZeros: false }), '42.0%');
  assert.equal(formatUiText(-1.25, { version: 1, decimals: 1 }), '-1.3');
  assert.equal(formatUiText(-0.001, { version: 1, decimals: 2 }), '0');
  assert.equal(formatUiText(1.25, { version: 1, decimals: 1, prefix: '伤害 ', suffix: ' 点' }), '伤害 1.3 点');
  assert.equal(formatUiText(0, { version: 1, zeroText: '静音', prefix: '音量 ', suffix: '%' }), '静音');
  assert.equal(formatUiText(false, { version: 1, zeroText: '零', falseText: '未解锁' }), '未解锁');
  assert.equal(formatUiText(true), '开启');
  assert.equal(formatUiText('', { version: 1, emptyText: '暂无' }), '暂无');
  assert.equal(formatUiText(undefined, { version: 1, emptyText: '缺少数据' }), '缺少数据');
  assert.equal(formatUiText(NaN, { version: 1, emptyText: '缺少数据' }), '缺少数据');
  assert.equal(formatUiText(Infinity), '');
  assert.ok(!formatUiText(Number.MAX_VALUE, { version: 1, number: 'percent' }).includes('Infinity'));
  assert.ok(!uiTextFormatSchema.safeParse({ version: 2 }).success);
  assert.ok(!uiTextFormatSchema.safeParse({ version: 1, decimals: 13 }).success);
});

test('generated formatter matches JavaScript for finite numbers and type distinctions', () => {
  const formats: UiTextFormat[] = [{ version: 1 }, { version: 1, decimals: 0 }, { version: 1, decimals: 12, trimZeros: false }, { version: 1, number: 'percent', decimals: 1 }, { version: 1, zeroText: '零', trueText: '是', falseText: '否', prefix: '[', suffix: ']', emptyText: '空' }];
  const values = [0, -0, .42, .425, 1.25, -1.25, 1.005, 2.675, -0.0001, Number.MIN_VALUE, Number.MAX_VALUE, 9007199254740991, true, false, '', '人物😀'];
  const cases = formats.flatMap(format => values.map(value => ({ value, format })));
  const runtime = createUiTextFormatRuntime().split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const source = `import json\n` + runtime + `\ncases = json.loads(${JSON.stringify(JSON.stringify(cases))})\nprint(json.dumps([vn_ui_format_text(case["value"], case["format"]) for case in cases]))\nassert vn_ui_format_text(float("nan"), {"emptyText":"missing"}) == "missing"\n`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(JSON.parse(result.stdout), cases.map(({ value, format }) => formatUiText(value, format)));
});

test('text bindings preserve authored values and opt in to format 12 without altering old string links', () => {
  const project = createProject('显示绑定');
  const component: UiComponent = { id: 'readout', kind: 'text', page: 'main', text: '原文', x: 0, y: 0, width: .4, height: .1 };
  project.ui.components.push(component);
  project.variables.push({ id: 'amount', name: '数值', type: 'number', initial: 12.5, persistent: false }, { id: 'flag', name: '状态', type: 'boolean', initial: false, persistent: false }, { id: 'title', name: '标题', type: 'string', initial: '原参数', persistent: false });
  setUiPropertyControl(project, component.id, 'ui:main', 'text', { mode: 'follow', parameterId: 'title' });
  assert.equal(project.schemaVersion, 1);
  assert.equal(uiPropertyControlDesignSnapshot(project, component).component.text, '原参数');
  assert.deepEqual(uiPropertyControlCandidates(project, component, 'text').map(variable => variable.id), ['amount', 'flag', 'title']);
  setUiPropertyControl(project, component.id, 'ui:main', 'text', { mode: 'follow', parameterId: 'amount', format: { version: 1, decimals: 1, suffix: ' 点' } });
  assert.equal(project.schemaVersion, 12);
  assert.equal(uiPropertyControlDesignSnapshot(project, component).component.text, '12.5 点');
  assert.equal(uiPropertyControlSnapshot(project, component, { amount: 8 }).component.text, '8 点');
  assert.equal(component.text, '原文');
  assert.equal(project.variables[0].initial, 12.5);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).ui.components[0].propertyControls, component.propertyControls);
  assert.match(uiPropertyControlSourceProblem(project, component, 'text', { mode: 'sync', parameterId: 'amount' })!, /类型/);
  assert.match(uiPropertyControlSourceProblem(project, component, 'text', { mode: 'sync', parameterId: 'title', format: { version: 1 } })!, /单向/);
  setUiPropertyControl(project, component.id, 'ui:main', 'text');
  assert.equal(component.text, '原文');
});

test('copying and parameter replacement preserve display formatting and broken links remain repairable', () => {
  const project = createProject('显示绑定引用');
  project.variables = [{ id: 'amount', name: '数量', type: 'number', initial: 2, persistent: false }, { id: 'replacement', name: '替代数量', type: 'number', initial: 8, persistent: false }];
  const component: UiComponent = { id: 'amount_text', kind: 'text', page: 'main', text: '原文', x: 0, y: 0, width: .4, height: .1 };
  project.ui.components.push(component);
  setUiPropertyControl(project, component.id, 'ui:main', 'text', { mode: 'follow', parameterId: 'amount', format: { version: 1, decimals: 0, suffix: ' 次' } });
  const clipboard = captureUiSelection(project, 'ui:main', [component.id]);
  pasteUiSelection(project, clipboard, 'ui:main');
  assert.equal(project.ui.components.length, 2);
  assert.deepEqual(project.ui.components[1].propertyControls, component.propertyControls);
  assert.equal(parameterUsages(project, 'amount').length, 2);
  removeParameter(project, 'amount', 'replacement');
  assert.ok(project.ui.components.every(item => item.propertyControls?.text.parameterId === 'replacement'));
  assert.ok(project.ui.components.every(item => uiPropertyControlDesignSnapshot(project, item).component.text === '8 次'));
  removeParameter(project, 'replacement');
  assert.match(uiPropertyControlSourceProblem(project, component, 'text', component.propertyControls!.text)!, /已删除/);
  assert.equal(uiPropertyControlDesignSnapshot(project, component).component.text, '原文');
});

test('numeric and player-setting text update immediately in logic preview without timers', () => {
  const fixture = createUiPropertyControlFixture();
  const text = fixture.page.components.find(component => component.id === 'pc_text_follow')!;
  text.propertyControls = { text: { mode: 'follow', parameterId: 'pc_number', format: { version: 1, decimals: 0, suffix: ' 点' } } };
  const soundText: UiComponent = { id: 'sound_text', kind: 'text', page: 'custom', text: '原音量', x: .1, y: .1, width: .4, height: .1,
    propertyControls: { text: { mode: 'follow', preference: 'soundVolume', format: { version: 1, number: 'percent', decimals: 0, zeroText: '静音' } } } };
  const slider: UiComponent = { id: 'sound_slider', kind: 'preference', page: 'custom', text: '', x: .1, y: .2, width: .4, height: .1, preference: 'soundVolume' };
  fixture.page.components.push(soundText, slider);
  const result = previewUiLogic(fixture.project, fixture.page.components, fixture.page.id, {}, [{ kind: 'parameter', id: 'pc_number', value: 47 }, { kind: 'control', componentId: slider.id, value: .42 }], { timed: true });
  assert.equal(result.incomplete, false);
  assert.equal(result.components.find(item => item.component.id === text.id)?.component.text, '47 点');
  assert.equal(result.components.find(item => item.component.id === soundText.id)?.component.text, '42%');
  const muted = previewUiLogic(fixture.project, fixture.page.components, fixture.page.id, {}, [{ kind: 'control', componentId: slider.id, value: 0 }], { timed: true });
  assert.equal(muted.components.find(item => item.component.id === soundText.id)?.component.text, '静音');
  assert.equal(soundText.text, '原音量');
});

test('formatted text is read only and preference sources are explicit, typed and character checked', () => {
  const fixture = createUiPropertyControlFixture();
  const text = fixture.page.components.find(component => component.id === 'pc_text_follow')!;
  text.propertyControls = { text: { mode: 'follow', parameterId: 'pc_number', format: { version: 1 } } };
  assert.match(uiPropertyControlSourceProblem(fixture.project, text, 'text', { mode: 'follow', preference: 'characterVolume' })!, /角色/);
  assert.match(uiPropertyControlSourceProblem(fixture.project, text, 'text', { mode: 'sync', preference: 'soundVolume' })!, /单向/);
  assert.match(uiPropertyControlSourceProblem(fixture.project, text, 'opacity', { mode: 'follow', preference: 'soundVolume' })!, /文字/);
  assert.match(uiPropertyControlSourceProblem(fixture.project, text, 'text', { mode: 'follow', parameterId: 'pc_number', preference: 'soundVolume' })!, /一个/);
  const button: UiComponent = { id: 'write_text', kind: 'button', page: 'custom', text: '写显示', x: 0, y: 0, width: .2, height: .1 };
  fixture.page.components.push(button);
  const start = ensureUiClickEvent(fixture.project, fixture.graph, button.id, fixture.page.id), setter = blueprintNodeDefaults('setUiProperty');
  setter.properties = { componentId: text.id, property: 'text', value: '不应写入' }; fixture.graph.nodes.push(setter);
  connectBlueprintPins(fixture.graph, start.id, 'exec', setter.id, 'exec_in');
  const result = previewUiLogic(fixture.project, fixture.page.components, fixture.page.id, {}, [{ kind: 'click', componentId: button.id }], { timed: true });
  assert.equal(result.incomplete, true);
  assert.equal(result.variables.pc_number, 30);
  assert.equal(result.components.find(item => item.component.id === text.id)?.component.text, '30');
  const runtime = createUiPropertyControlRuntime(fixture.project);
  assert.ok(runtime.includes('vn_ui_format_text'));
  assert.ok(runtime.includes('previous = vn_ui_property_control_source_value(control)'));
});

test('character volume display uses the authored player default and the selected character current value', () => {
  const fixture = createUiPropertyControlFixture();
  const character = { id: 'voice_character', name: '音量角色', color: '#ffffff', expressions: [] };
  fixture.project.characters.push(character);
  fixture.project.playerDefaults = { ...fixture.project.playerDefaults, characterVolume: .35 };
  const text = fixture.page.components.find(component => component.id === 'pc_text_follow')!;
  const source = { mode: 'follow' as const, preference: 'characterVolume' as const, preferenceCharacterId: character.id, format: { version: 1 as const, number: 'percent' as const, decimals: 0 } };
  text.propertyControls = { text: source };
  assert.equal(uiPropertyControlInitial(fixture.project, source), .35);
  assert.equal(uiPropertyControlDesignSnapshot(fixture.project, text).component.text, '35%');
  const slider: UiComponent = { id: 'character_slider', kind: 'preference', page: 'custom', text: '', x: .1, y: .2, width: .4, height: .1, preference: 'characterVolume', preferenceCharacterId: character.id };
  fixture.page.components.push(slider);
  const result = previewUiLogic(fixture.project, fixture.page.components, fixture.page.id, {}, [{ kind: 'control', componentId: slider.id, value: .66 }], { timed: true });
  assert.equal(result.incomplete, false);
  assert.equal(result.components.find(item => item.component.id === text.id)?.component.text, '66%');
});

test('generated property readers format candidate writes, current settings and read-only boundaries', () => {
  const project = createProject('原生显示绑定');
  project.variables = [{ id: 'amount', name: '数量', type: 'number', initial: 12.5, persistent: false }, { id: 'flag', name: '开启', type: 'boolean', initial: false, persistent: false }];
  const text = (id: string, control: NonNullable<UiComponent['propertyControls']>[string]): UiComponent => ({ id, kind: 'text', page: 'main', text: '原文', x: 0, y: 0, width: .4, height: .1, propertyControls: { text: control } });
  project.ui.components = [text('amount_text', { mode: 'follow', parameterId: 'amount', format: { version: 1, decimals: 1, suffix: ' 点' } }), text('flag_text', { mode: 'follow', parameterId: 'flag', format: { version: 1, trueText: '解锁', falseText: '未解锁' } }), text('volume_text', { mode: 'follow', preference: 'soundVolume', format: { version: 1, number: 'percent', decimals: 0, zeroText: '静音' } })];
  const runtime = createUiPropertyControlRuntime(project).split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const source = `
vn_parameter_info = {"amount": {"type": "number"}, "flag": {"type": "boolean"}}
parameter_values = {"amount": 12.5, "flag": False}
vn_parameter_get = lambda key: parameter_values[key]
vn_preference_info = {"soundVolume": {"type": "number"}}
preference_values = {"soundVolume": 0.42}
vn_preference_get = lambda key, character=None: preference_values[key]
vn_ui_controls = {}
vn_ui_controller_page_inputs = {}
vn_ui_control_value_properties = frozenset()
vn_ui_property_info = {"text": {"type": "string", "name": "文字", "writable": True}}
vn_ui_allowed_properties = {key: ("text",) for key in ("amount_text", "flag_text", "volume_text")}
vn_ui_layout_fields = frozenset()
${runtime}
assert None not in vn_ui_parameter_readers
assert vn_ui_property_control_read("amount_text", "text") == "12.5 点"
assert vn_ui_property_control_read("amount_text", "text", parameter_values={"amount": 19.25}) == "19.3 点"
assert parameter_values["amount"] == 12.5
assert vn_ui_property_control_read("flag_text", "text") == "未解锁"
parameter_values["flag"] = True
assert vn_ui_property_control_read("flag_text", "text") == "解锁"
assert vn_ui_property_control_read("volume_text", "text") == "42%"
preference_values["soundVolume"] = 0
assert vn_ui_property_control_read("volume_text", "text") == "静音"
assert not vn_ui_property_user_writable("volume_text", "text")
vn_ui_property_info["text"]["max"] = 5
vn_ui_component_pages = {"amount_text": "ui:main"}
vn_ui_property_page_active = lambda page: True
vn_ui_spine_validate_change = lambda *values: None
assert vn_ui_property_validate_changes({"amount": 1}) == [("amount_text", "text", "12.5 点", "1 点")]
del vn_ui_property_info["text"]["max"]
try:
    vn_ui_property_prepare((("volume_text", "text", "20%"),))
except Exception as error:
    assert "单向跟随" in str(error)
else:
    raise AssertionError("follow text accepted a direct write")
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
