import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { addGameDataParameter } from '../src/core/game-data';
import { createProject, type UiComponent } from '../src/core/model';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPropertyDefaults } from '../src/core/ui-properties';
import { uiRepeatExtent, uiRepeatParts, uiRepeatProblem } from '../src/core/ui-repeat';
import { uiRepeatPreviewRows, uiRepeatRecordCanActivate, type UiRepeatPreviewRecord } from '../src/core/ui-repeat-preview';
import { createUiComponentStateRuntime } from '../src/runtime/ui-component-state-runtime';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';
import { createUiRepeatRuntime, uiRepeatSpec } from '../src/runtime/ui-repeat-runtime';

const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'choice', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...patch });
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-7 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
const records: UiRepeatPreviewRecord[] = [
  { key: 'long', values: { choiceText: '需要多行显示的一条选项' }, enabled: true },
  { key: 'short', values: { choiceText: '短选项', choiceSelected: true }, enabled: true, selected: true },
];

function fixture(nested = false) {
  const project = createProject('重复对象组件');
  project.width = 1000;
  project.height = 500;
  project.ui.instances = [];
  project.ui.customPages = [];
  const textParameter = addGameDataParameter(project, 'choiceText');
  const area = component('area', { objectRoot: true, x: .1, y: .1, width: .8, height: .8 });
  const row = component('row', { objectRoot: true, parentId: area.id, height: .25, repeat: { source: 'choices', gap: 6 }, layout: nested ? undefined : { version: 1, paddingTop: 10, paddingBottom: 10 } });
  const host = nested ? component('box', { objectRoot: true, parentId: row.id, x: .1, y: .1, width: .8, height: .6, layout: { version: 1, paddingTop: 10, paddingBottom: 10 } }) : row;
  const button = component('button', { kind: 'button', objectId: host.id, recordAction: 'activate', skin: { hideText: true } });
  const picture = component('picture', { kind: 'image', objectId: host.id, assetId: 'idle', skin: { selected: 'selected' } });
  const words = component('words', { kind: 'text', objectId: host.id, propertyControls: { text: { mode: 'follow', parameterId: textParameter } } });
  const child = component('child', { objectRoot: true, parentId: host.id, y: .25, width: .2, height: .25 });
  const components = [area, row, ...(nested ? [host] : []), button, picture, words, child];
  project.ui.components = components;
  return { project, components, area, row, host, button, picture, words, child };
}

test('a direct repeated-object attachment grows the object and keeps every component in the same rectangle', () => {
  const { project, components, row, button } = fixture(), before = structuredClone(project);
  assert.equal(uiRepeatProblem(components, row), undefined);
  assert.equal(uiRepeatExtent(components, row, project), 1);
  const spec = uiRepeatSpec(project, components, row);
  assert.deepEqual(spec.growChain, ['row']);
  assert.deepEqual(spec.children, ['button', 'child']);
  const plan = uiRepeatPreviewRows(project, components, row, records, {}, 800, 800, 100, part => part.text === records[0].values.choiceText ? 180 : 60);
  assert.equal(plan.rows.length, 2);
  near(plan.rows[0].height, 180);
  near(plan.rows[1].height, 100);
  near(plan.rows[1].top, 186);
  near(plan.height, 286);
  for (const item of plan.rows) {
    const geometry = item.components.find(part => part.component.id === row.id)!.geometry!;
    assert.equal(new Set(item.components.map(part => part.component.id)).size, spec.parts.length);
    assert.equal(item.components.filter(part => !part.component.parentId).length, 1);
    for (const id of ['button', 'picture', 'words']) {
      const part = item.components.find(part => part.component.id === id)!;
      near(part.geometry!.height, geometry.height);
      near(part.geometry!.width, geometry.width);
      assert.deepEqual(part.geometry!.matrix, geometry.matrix);
      assert.equal(part.state, item.record.selected ? 'selected' : 'idle');
    }
    const child = item.components.find(part => part.component.id === 'child')!;
    near(child.geometry!.height, 20);
    near(child.geometry!.localMatrix[5], 30);
    assert.equal(item.components.find(part => part.component.id === 'words')!.component.text, item.record.values.choiceText);
  }
  assert.equal(uiRepeatRecordCanActivate(project, components, button.id, records[0], {}), true);
  assert.equal(uiRepeatRecordCanActivate(project, components, button.id, { ...records[0], enabled: false }, {}), false);
  assert.deepEqual(project, before);
});

test('a nested object grows around its text without adding component heights or changing child sizes', () => {
  const { project, components, row, host } = fixture(true), before = structuredClone(components);
  const spec = uiRepeatSpec(project, components, row);
  assert.deepEqual(spec.growChain, [host.id]);
  assert.deepEqual(spec.children, [host.id]);
  near(spec.extent, .7);
  const plan = uiRepeatPreviewRows(project, components, row, records.slice(0, 1), {}, 800, 800, 100, () => 150);
  near(plan.rows[0].height, 190);
  for (const id of [host.id, 'button', 'picture', 'words']) near(plan.rows[0].components.find(part => part.component.id === id)!.geometry!.height, 150);
  const child = plan.rows[0].components.find(part => part.component.id === 'child')!.geometry!;
  near(child.height, 10);
  near(child.localMatrix[5], 20);
  assert.deepEqual(uiRepeatParts(components, row).map(part => part.id), spec.parts);
  assert.equal(components.find(part => part.id === 'words')!.parentId, undefined);
  assert.deepEqual(components, before);
});

test('hidden records and hidden attached text use the same repeated-object visibility', () => {
  const { project, components, row, host, words } = fixture();
  const enabled = addGameDataParameter(project, 'choiceEnabled');
  host.propertyControls = { visible: { mode: 'follow', parameterId: enabled } };
  const rows = [{ ...records[0], values: { ...records[0].values, choiceEnabled: false } }, { ...records[1], values: { ...records[1].values, choiceEnabled: true } }];
  const visible = uiRepeatPreviewRows(project, components, row, rows, {}, 800, 800, 100, () => 180);
  assert.equal(visible.rows.length, 1);
  assert.equal(visible.rows[0].record.key, 'short');
  delete host.propertyControls;
  words.propertyControls!.visible = { mode: 'follow', parameterId: enabled };
  const hidden = uiRepeatPreviewRows(project, components, row, rows.slice(0, 1), {}, 800, 800, 100, () => assert.fail('hidden text must not request a measurement'));
  near(hidden.rows[0].height, 100);
  assert.equal(hidden.rows[0].components.find(part => part.component.id === words.id)!.visible, false);
});

test('legacy repeated panels retain their original growth chain and extent', () => {
  const { project, components, row } = fixture(true);
  for (const part of components) delete part.objectRoot;
  const legacy = components.filter(part => !part.objectId || part.id === 'words');
  const words = legacy.find(part => part.id === 'words')!;
  delete words.objectId;
  words.parentId = 'box';
  const spec = uiRepeatSpec(project, legacy, row);
  assert.deepEqual(spec.growChain, ['words', 'box']);
  assert.deepEqual(spec.children, ['box']);
  near(spec.extent, .7);
});

test('page preview requests state images through a private object projection', () => {
  const { project, components, row, button, picture, words } = fixture();
  delete row.repeat;
  delete button.recordAction;
  delete words.propertyControls;
  picture.skin = { hover: 'hover', pressed: 'pressed', disabled: 'disabled' };
  for (const part of components) part.page = 'custom';
  project.ui.components = [];
  project.ui.customPages = [{ id: 'object_page', name: '对象页面', modal: true, components }];
  project.assets.push(...['idle', 'hover', 'pressed', 'disabled'].map(id => ({ id, name: id, kind: 'image' as const, path: `${id}.png` })));
  const before = structuredClone(project), sample = (events: UiPreviewEvent[] = []) => previewUiLogic(project, components, 'object_page', {}, events);
  const initial = sample(), hovered = sample([{ kind: 'button', componentId: button.id, trigger: 'hover' }]);
  const pressed = sample([{ kind: 'button', componentId: button.id, trigger: 'press' }]);
  assert.equal(initial.imageRequests[picture.id].assetId, 'idle');
  assert.equal(hovered.imageRequests[picture.id].assetId, 'hover');
  assert.equal(pressed.imageRequests[picture.id].assetId, 'pressed');
  assert.equal(pressed.components.find(part => part.component.id === picture.id)!.state, 'pressed');
  assert.equal(pressed.components.find(part => part.component.id === picture.id)!.component.parentId, button.id);
  assert.equal(pressed.components.find(part => part.component.id === 'child')!.state, 'idle');
  assert.equal(pressed.incomplete, false);
  assert.deepEqual(project, before);
  button.disabled = true;
  assert.equal(sample().imageRequests[picture.id].assetId, 'disabled');
});

test('generated Python repeat fitting matches object preview without attachment geometry reads', () => {
  for (const nested of [false, true]) {
    const { project, components, row } = fixture(nested), natural = nested ? 150 : 180;
    const runtime = createUiRepeatRuntime(project), layout = createUiLayoutRuntime(project);
    const resolve = runtime.slice(runtime.indexOf('    def vn_ui_repeat_resolve('), runtime.indexOf('    def vn_ui_repeat_text_height('));
    const fit = runtime.slice(runtime.indexOf('    def vn_ui_repeat_fit('), runtime.indexOf('    def vn_ui_repeat_row('));
    const source = [createUiComponentStateRuntime(project), layout, resolve, fit].map(part => part.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n')).join('\n');
    const defaults = uiPropertyDefaults(project, components), spec = uiRepeatSpec(project, components, row);
    const code = `import json
${source}
values = json.loads(${JSON.stringify(JSON.stringify(defaults))})
vn_ui_allowed_properties = {identity: frozenset(fields) for identity, fields in values.items()}
def vn_ui_get(identity, prop, fallback=None, raw_layout=False):
    return values[identity][prop]
run = dict(spec=json.loads(${JSON.stringify(JSON.stringify(spec))}), x=0, row_width=800, row_height=100)
base = vn_ui_repeat_resolve(run)
rows = vn_ui_repeat_fit(run, base, ${natural})
assert all(part["visible"] for part in rows.values())
for field in ("active", "visible"):
    values["area"][field] = False
    assert not any(part["visible"] for part in vn_ui_repeat_resolve(run).values()), field
    values["area"][field] = True
print(json.dumps({identity: dict(width=part["width"], height=part["height"], matrix=part["matrix"]) for identity, part in rows.items()}))
`;
    const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
    const result = spawnSync(executable, ['-I', '-B', '-'], { input: code, encoding: 'utf8', windowsHide: true, timeout: 15000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const actual = JSON.parse(result.stdout) as Record<string, { width: number; height: number; matrix: number[] }>;
    const plan = uiRepeatPreviewRows(project, components, row, records.slice(0, 1), {}, 800, 800, 100, () => natural);
    assert.deepEqual(Object.keys(actual).sort(), spec.parts.slice().sort());
    for (const part of plan.rows[0].components) {
      const geometry = part.geometry!, found = actual[part.component.id];
      near(found.width, geometry.width);
      near(found.height, geometry.height);
      found.matrix.forEach((value, index) => near(value, geometry.matrix[index]));
    }
  }
});
