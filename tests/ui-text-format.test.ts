import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiComponent, type UiPropertyControl } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { ensureUiClickEvent } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { formatUiText, uiTextFormatSchema } from '../src/core/ui-text-format';
import { setUiPropertyControl, uiPropertyControlCandidates, uiPropertyControlInitial, uiPropertyControlRequiresFormat12, uiPropertyControlSourceProblem } from '../src/core/ui-property-control';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { createUiPropertyControlFixture } from '../scripts/lib/ui-property-control-fixture';
import { migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { parameterUsages, removeParameter } from '../src/core/parameter-usages';

function addText(project: Project, id: string, control?: UiPropertyControl) {
  const root = insertUiObject(project, 'ui:main', undefined, { x: 0, y: 0, width: .4, height: .1 });
  const text: UiComponent = { id, objectId: root.id, kind: 'text', page: 'main', text: '原文', x: 0, y: 0, width: 1, height: 1 };
  if (control) text.propertyControls = { text: control };
  project.ui.components.push(text);
  return text;
}

function textFixture() {
  const source = createUiPropertyControlFixture();
  const project = migrateBundledUiObjects(source.project);
  const page = project.ui.customPages.find(item => item.id === source.page.id)!;
  const graph = project.blueprints.find(item => item.id === source.graph.id)!;
  const text = page.components.find(item => item.id === 'pc_text_follow')!;
  return { project, page, graph, text };
}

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

test('text bindings preserve authored values and require format 12 only for formatted or numeric text within format 13 objects', () => {
  const project = createProject('显示绑定');
  const component = addText(project, 'readout');
  project.variables.push({ id: 'amount', name: '数值', type: 'number', initial: 12.5, persistent: false }, { id: 'flag', name: '状态', type: 'boolean', initial: false, persistent: false }, { id: 'title', name: '标题', type: 'string', initial: '原参数', persistent: false });
  setUiPropertyControl(project, component.id, 'ui:main', 'text', { mode: 'follow', parameterId: 'title' });
  assert.equal(uiPropertyControlRequiresFormat12(project, 'text', component.propertyControls!.text), false);
  assert.equal(project.schemaVersion, 13);
  assert.equal(uiPropertyControlDesignSnapshot(project, component).component.text, '原参数');
  assert.deepEqual(uiPropertyControlCandidates(project, component, 'text').map(variable => variable.id), ['amount', 'flag', 'title']);
  setUiPropertyControl(project, component.id, 'ui:main', 'text', { mode: 'follow', parameterId: 'amount', format: { version: 1, decimals: 1, suffix: ' 点' } });
  assert.equal(uiPropertyControlRequiresFormat12(project, 'text', component.propertyControls!.text), true);
  assert.equal(project.schemaVersion, 13);
  assert.equal(uiPropertyControlDesignSnapshot(project, component).component.text, '12.5 点');
  assert.equal(uiPropertyControlSnapshot(project, component, { amount: 8 }).component.text, '8 点');
  assert.equal(component.text, '原文');
  assert.equal(project.variables[0].initial, 12.5);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project))).ui.components.find(item => item.id === component.id)!;
  assert.equal(saved.objectId, component.objectId);
  assert.deepEqual(saved.propertyControls, component.propertyControls);
  assert.match(uiPropertyControlSourceProblem(project, component, 'text', { mode: 'sync', parameterId: 'amount' })!, /类型/);
  assert.match(uiPropertyControlSourceProblem(project, component, 'text', { mode: 'sync', parameterId: 'title', format: { version: 1 } })!, /单向/);
  setUiPropertyControl(project, component.id, 'ui:main', 'text');
  assert.equal(component.text, '原文');
});

test('copying and parameter replacement preserve display formatting and broken links remain repairable', () => {
  const project = createProject('显示绑定引用');
  project.variables = [{ id: 'amount', name: '数量', type: 'number', initial: 2, persistent: false }, { id: 'replacement', name: '替代数量', type: 'number', initial: 8, persistent: false }];
  const component = addText(project, 'amount_text');
  setUiPropertyControl(project, component.id, 'ui:main', 'text', { mode: 'follow', parameterId: 'amount', format: { version: 1, decimals: 0, suffix: ' 次' } });
  const clipboard = captureUiSelection(project, 'ui:main', [component.id]);
  assert.deepEqual(clipboard.roots, [component.objectId]);
  const [copyId] = pasteUiSelection(project, clipboard, 'ui:main');
  assert.notEqual(copyId, component.objectId);
  assert.equal(project.ui.components.length, 4);
  const copy = project.ui.components.find(item => item.objectId === copyId && item.kind === 'text')!;
  assert.notEqual(copy.id, component.id);
  assert.deepEqual(copy.propertyControls, component.propertyControls);
  assert.equal(parameterUsages(project, 'amount').length, 2);
  removeParameter(project, 'amount', 'replacement');
  for (const item of [component, copy]) {
    assert.equal(item.propertyControls?.text.parameterId, 'replacement');
    assert.equal(uiPropertyControlDesignSnapshot(project, item).component.text, '8 次');
  }
  removeParameter(project, 'replacement');
  assert.match(uiPropertyControlSourceProblem(project, component, 'text', component.propertyControls!.text)!, /已删除/);
  assert.equal(uiPropertyControlDesignSnapshot(project, component).component.text, '原文');
});

test('numeric and player-setting text update immediately in logic preview without timers', () => {
  const { text, project, page } = textFixture();
  text.propertyControls = { text: { mode: 'follow', parameterId: 'pc_number', format: { version: 1, decimals: 0, suffix: ' 点' } } };
  const label = insertUiObject(project, page.id, undefined, { x: .1, y: .1, width: .4, height: .1 });
  const soundText = addUiObjectComponent(project, page.id, label.id, 'text', { text: '原音量',
    propertyControls: { text: { mode: 'follow', preference: 'soundVolume', format: { version: 1, number: 'percent', decimals: 0, zeroText: '静音' } } } });
  const volume = insertUiObject(project, page.id, undefined, { x: .1, y: .2, width: .4, height: .1 });
  const slider = addUiObjectComponent(project, page.id, volume.id, 'preference', { preference: 'soundVolume' });
  const result = previewUiLogic(project, page.components, page.id, {}, [{ kind: 'parameter', id: 'pc_number', value: 47 }, { kind: 'control', componentId: slider.id, value: .42 }], { timed: true });
  assert.equal(result.incomplete, false);
  assert.equal(result.components.find(item => item.component.id === text.id)?.component.text, '47 点');
  assert.equal(result.components.find(item => item.component.id === soundText.id)?.component.text, '42%');
  const muted = previewUiLogic(project, page.components, page.id, {}, [{ kind: 'control', componentId: slider.id, value: 0 }], { timed: true });
  assert.equal(muted.components.find(item => item.component.id === soundText.id)?.component.text, '静音');
  assert.equal(soundText.text, '原音量');
});

test('formatted text is read only and preference sources are explicit, typed and character checked', () => {
  const { text, project, page, graph } = textFixture();
  text.propertyControls = { text: { mode: 'follow', parameterId: 'pc_number', format: { version: 1 } } };
  assert.match(uiPropertyControlSourceProblem(project, text, 'text', { mode: 'follow', preference: 'characterVolume' })!, /角色/);
  assert.match(uiPropertyControlSourceProblem(project, text, 'text', { mode: 'sync', preference: 'soundVolume' })!, /单向/);
  assert.match(uiPropertyControlSourceProblem(project, text, 'opacity', { mode: 'follow', preference: 'soundVolume' })!, /文字/);
  assert.match(uiPropertyControlSourceProblem(project, text, 'text', { mode: 'follow', parameterId: 'pc_number', preference: 'soundVolume' })!, /一个/);
  const writer = insertUiObject(project, page.id, undefined, { x: 0, y: 0, width: .2, height: .1 });
  const button = addUiObjectComponent(project, page.id, writer.id, 'button', { name: '写显示' });
  const start = ensureUiClickEvent(project, graph, button.id, page.id), setter = blueprintNodeDefaults('setUiProperty');
  setter.properties = { componentId: text.id, property: 'text', value: '不应写入' }; graph.nodes.push(setter);
  assert.equal(connectBlueprintPins(graph, start.id, 'exec', setter.id, 'exec_in'), undefined);
  const result = previewUiLogic(project, page.components, page.id, {}, [{ kind: 'click', componentId: button.id }], { timed: true });
  assert.equal(result.incomplete, true);
  assert.equal(result.variables.pc_number, 30);
  assert.equal(result.components.find(item => item.component.id === text.id)?.component.text, '30');
});

test('character volume display uses the authored player default and the selected character current value', () => {
  const { text, project, page } = textFixture();
  const character = { id: 'voice_character', name: '音量角色', color: '#ffffff', expressions: [] };
  project.characters.push(character);
  project.playerDefaults = { ...project.playerDefaults, characterVolume: .35 };
  const source = { mode: 'follow' as const, preference: 'characterVolume' as const, preferenceCharacterId: character.id, format: { version: 1 as const, number: 'percent' as const, decimals: 0 } };
  text.propertyControls = { text: source };
  assert.equal(uiPropertyControlInitial(project, source), .35);
  assert.equal(uiPropertyControlDesignSnapshot(project, text).component.text, '35%');
  const volume = insertUiObject(project, page.id, undefined, { x: .1, y: .2, width: .4, height: .1 });
  const slider = addUiObjectComponent(project, page.id, volume.id, 'preference', { preference: 'characterVolume', preferenceCharacterId: character.id });
  const result = previewUiLogic(project, page.components, page.id, {}, [{ kind: 'control', componentId: slider.id, value: .66 }], { timed: true });
  assert.equal(result.incomplete, false);
  assert.equal(result.components.find(item => item.component.id === text.id)?.component.text, '66%');
});
