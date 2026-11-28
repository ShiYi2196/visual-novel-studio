import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { addUiPart, removeUiPart, uiPartOptions } from '../src/core/ui-component-parts';
import { insertUiTemplate } from '../src/core/ui-component-templates';
import { setUiButtonBehavior, uiButtonBehaviorInstalled } from '../src/core/ui-button-behaviors';
import { uiButtonTooltipDefault, uiButtonTooltipFollowsText } from '../src/core/ui-button-behavior-state';
import { readUiDesignProperty, resetUiDesignProperty } from '../src/core/ui-design-properties';
import { uiPropertyDefault, uiPropertyDefaults, uiPropertyApplies } from '../src/core/ui-properties';
import { createUiParameterBinding } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { resolveDialogueUi } from '../src/core/dialogue-ui-preview';
import { uiTooltip } from '../src/core/ui';
import { compileProject } from '../src/runtime/compiler';

const main = 'ui:main';
function fixture(template = false) {
  const project = createProject('文字与提示独立');
  project.ui.components = [];
  const button: UiComponent = template ? insertUiTemplate(project, main, 'imageButton') : {
    id: 'independent_button', kind: 'button', page: 'main', text: '按钮文字',
    x: .1, y: .1, width: .3, height: .1,
  };
  if (!template) project.ui.components.push(button);
  return { project, button };
}
function current(project: Project, id: string) {
  const button = effectiveUiComponents(project.ui).find(component => component.id === id);
  assert.ok(button);
  return button;
}
const saved = (project: Project) => projectSchema.parse(JSON.parse(JSON.stringify(project)));
function previewButton(project: Project, id: string) {
  const preview = previewUiLogic(project, effectiveUiComponents(project.ui), main);
  assert.equal(preview.incomplete, false);
  const row = preview.components.find(row => row.component.id === id);
  assert.ok(row);
  return row.component;
}

for (const template of [false, true]) {
  test(`${template ? 'template' : 'ordinary'} button title removal and restoration do not attach or populate a tooltip`, () => {
    const { project, button } = fixture(template), before = structuredClone(project);
    const removed = mutateProject(project, draft => removeUiPart(draft, main, button.id, 'title'));
    const hidden = current(removed, button.id);
    assert.equal(hidden.skin?.hideText, true);
    assert.equal(hidden.text, button.text, '原文字保留给恢复操作');
    assert.equal(hidden.buttonBehaviors?.tooltipFromText, false);
    assert.equal(hidden.buttonBehaviors?.tooltip, undefined, '空默认提示不等于禁用蓝图属性');
    assert.equal(uiButtonBehaviorInstalled(hidden, 'tooltip'), false);
    assert.equal(uiTooltip(hidden), '');
    assert.equal(uiPropertyApplies(hidden, 'tooltip', removed), true);
    assert.equal(uiPropertyDefault(removed, hidden, 'tooltip'), '');
    assert.equal(uiTooltip(previewButton(removed, button.id)), '');
    assert.equal(readUiDesignProperty(removed, hidden, 'tooltip').source, '默认值');
    assert.deepEqual(project, before, '撤销前快照不能被文字移除或兼容元数据改写');
    assert.equal(uiTooltip(current(saved(removed), button.id)), '');

    const restored = mutateProject(removed, draft => addUiPart(draft, main, button.id, 'title'));
    assert.notEqual(current(restored, button.id).skin?.hideText, true);
    assert.equal(current(restored, button.id).text, button.text);
    assert.equal(uiButtonBehaviorInstalled(current(restored, button.id), 'tooltip'), false);
    assert.equal(uiTooltip(current(saved(restored), button.id)), '');
    assert.equal(current(removed, button.id).skin?.hideText, true, '恢复操作不能覆盖撤销所需的隐藏快照');
  });
}

test('existing explicit and controlled tooltips retain their values and parameter authority across title edits', () => {
  for (const controlled of [false, true]) {
    const { project, button } = fixture();
    button.tooltip = '原有独立提示';
    if (controlled) {
      project.variables.push({ id: 'tip_source', name: '提示参数', type: 'string', initial: '参数提示', persistent: false });
      button.propertyControls = { tooltip: { mode: 'follow', parameterId: 'tip_source' } };
    }
    removeUiPart(project, main, button.id, 'title');
    const hidden = current(project, button.id);
    assert.equal(uiButtonBehaviorInstalled(hidden, 'tooltip'), true);
    assert.equal(uiTooltip(hidden), '原有独立提示');
    assert.equal(uiTooltip(previewButton(project, button.id)), controlled ? '参数提示' : '原有独立提示');
    addUiPart(project, main, button.id, 'title');
    const restored = current(saved(project), button.id);
    assert.equal(restored.tooltip, '原有独立提示');
    assert.equal(uiTooltip(restored), '原有独立提示');
    if (controlled) assert.deepEqual(restored.propertyControls?.tooltip, { mode: 'follow', parameterId: 'tip_source' });
    resetUiDesignProperty(restored, 'tooltip');
    assert.equal(uiButtonTooltipDefault(restored), '', '恢复提示默认值也不能新用已保留的标题');
  }
});

test('untouched old hidden captions stay compatible and restoring their title preserves a long caption fallback without copying or truncation', () => {
  const { project, button } = fixture();
  button.skin = { hideText: true };
  button.text = '原有长提示'.repeat(70);
  const before = structuredClone(project);
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), true);
  assert.equal(uiButtonTooltipFollowsText(button), true);
  assert.equal(uiTooltip(button), button.text);
  assert.equal(uiPropertyDefault(project, button, 'tooltip'), button.text);
  assert.equal(uiTooltip(current(saved(project), button.id)), button.text);
  assert.deepEqual(project, before, '读取、保存兼容旧项目不能自动迁移');
  assert.equal(project.schemaVersion, 1);

  addUiPart(project, main, button.id, 'title');
  const restored = current(project, button.id);
  assert.equal(restored.buttonBehaviors?.tooltipFromText, true);
  assert.notEqual(restored.skin?.hideText, true);
  assert.equal(restored.tooltip, undefined, '无需把长标题写进长度受限的独立提示字段');
  assert.equal(uiTooltip(restored), button.text);
  assert.equal(uiTooltip(previewButton(project, button.id)), button.text);
  assert.equal(readUiDesignProperty(project, restored, 'tooltip').source, '沿用按钮文字');
  assert.equal(uiTooltip(current(saved(project), button.id)), button.text);
  removeUiPart(project, main, button.id, 'title');
  assert.equal(uiTooltip(current(project, button.id)), button.text);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 1 }).success, false);
});

test('an explicitly removed tooltip stays removed across title edits; reattachment sets its own default source', () => {
  const { project, button } = fixture();
  button.tooltip = '删除前提示';
  setUiButtonBehavior(project, button, 'tooltip', false);
  removeUiPart(project, main, button.id, 'title');
  let target = current(project, button.id);
  assert.equal(uiTooltip(target), '');
  assert.equal(uiButtonBehaviorInstalled(target, 'tooltip'), false);
  assert.equal(Object.hasOwn(uiPropertyDefaults(project, [target])[target.id], 'tooltip'), false);
  setUiButtonBehavior(project, target, 'tooltip', true);
  assert.equal(target.buttonBehaviors?.tooltipFromText, true);
  assert.equal(uiTooltip(target), button.text);
  addUiPart(project, main, button.id, 'title');
  target = current(project, button.id);
  assert.equal(uiTooltip(target), button.text, '提示安装后恢复文字不会连带移除提示');
  setUiButtonBehavior(project, target, 'tooltip', false);
  assert.equal(target.buttonBehaviors?.tooltipFromText, undefined);
  setUiButtonBehavior(project, target, 'tooltip', true);
  assert.equal(target.buttonBehaviors?.tooltipFromText, false);
  removeUiPart(project, main, button.id, 'title');
  target = current(saved(project), button.id);
  assert.equal(uiButtonBehaviorInstalled(target, 'tooltip'), true);
  assert.equal(uiTooltip(target), '', '显示文字时新安装的空提示不会因后续隐藏而填充');
});

test('removing and restoring the click capability of a captionless image button does not revive its saved caption as a tooltip', () => {
  const { project, button } = fixture(true);
  removeUiPart(project, main, button.id, 'title');
  removeUiPart(project, main, button.id, 'button');
  assert.equal(current(project, button.id).kind, 'panel');
  assert.equal(current(project, button.id).skin?.hideText, true);
  assert.equal(current(project, button.id).buttonBehaviors, undefined);
  addUiPart(project, main, button.id, 'button');
  const restored = current(saved(project), button.id);
  assert.equal(restored.kind, 'button');
  assert.equal(restored.skin?.hideText, true);
  assert.equal(restored.text, button.text);
  assert.equal(uiPartOptions(project, main, button.id).find(part => part.kind === 'title')?.component, undefined);
  assert.equal(uiButtonBehaviorInstalled(restored, 'tooltip'), false);
  assert.equal(uiTooltip(restored), '');
});

test('title edits on inherited buttons keep source metadata inside the edited scheme and survive save and independent undo snapshots', () => {
  for (const pendingEdit of [false, true]) {
    const { project, button } = fixture();
    project.ui.instances = [
      { id: 'parent', name: '父方案', components: [] },
      { id: 'derived', name: '派生方案', baseUiId: 'parent', components: [] },
      { id: 'sibling', name: '旁支方案', baseUiId: 'parent', components: [] },
    ];
    project.ui.activeInstanceId = 'derived';
    const before = structuredClone(project);
    const removed = mutateProject(project, draft => {
      if (pendingEdit) {
        draft.ui.accent = '#112233';
        draft.ui.instances![1].name = '同次编辑方案';
      }
      removeUiPart(draft, main, button.id, 'title');
      const ui = draft.ui;
      removeUiPart(draft, main, button.id, 'title');
      assert.equal(draft.ui, ui, '重复移除不能制造新的编辑快照');
    });
    assert.equal(removed.ui.instances![1].components.length, 1);
    assert.equal(current(removed, button.id).buttonBehaviors?.tooltipFromText, false);
    assert.deepEqual(removed.ui.components, before.ui.components);
    assert.deepEqual(removed.ui.instances![0], before.ui.instances![0]);
    assert.deepEqual(removed.ui.instances![2], before.ui.instances![2]);
    assert.deepEqual(project, before);
    if (pendingEdit) {
      assert.equal(removed.ui.accent, '#112233');
      assert.equal(removed.ui.instances![1].name, '同次编辑方案', '部件事务不能覆盖外层尚未提交的修改');
    }
    assert.equal(uiTooltip(current(saved(removed), button.id)), '');
    const sibling = { ...removed, ui: { ...removed.ui, activeInstanceId: 'sibling' } };
    assert.notEqual(current(sibling, button.id).skin?.hideText, true);
    assert.equal(current(sibling, button.id).buttonBehaviors, undefined);
    const restored = mutateProject(removed, draft => addUiPart(draft, main, button.id, 'title'));
    assert.equal(current(restored, button.id).text, button.text);
    assert.equal(uiTooltip(current(restored, button.id)), '');
    assert.equal(current(removed, button.id).skin?.hideText, true);
  }
});

test('a title edit preserves legacy blueprint tooltip writes and dialogue tooltip snapshots while leaving the authored default empty', () => {
  const { project, button } = fixture();
  project.variables.push({ id: 'tip_source', name: '提示参数', type: 'string', initial: '蓝图提示', persistent: false });
  createUiParameterBinding(project, button.id, 'tooltip', 'tip_source', main);
  const graphs = structuredClone(project.blueprints);
  removeUiPart(project, main, button.id, 'title');
  assert.deepEqual(project.blueprints, graphs);
  assert.equal(uiPropertyDefault(project, current(project, button.id), 'tooltip'), '');
  assert.equal(uiTooltip(previewButton(project, button.id)), '蓝图提示');
  addUiPart(project, main, button.id, 'title');
  assert.equal(uiTooltip(previewButton(project, button.id)), '蓝图提示');

  const target = current(project, button.id);
  target.page = 'say';
  target.propertyControls = { tooltip: { mode: 'follow', parameterId: 'tip_source' } };
  const snapshot = uiPropertyControlSnapshot(project, target, { tip_source: '对白实时提示' });
  assert.equal(resolveDialogueUi(project, [snapshot], { tip_source: '对白实时提示' }, target.id).tooltip, '对白实时提示');
  assert.equal(uiTooltip(target), '');
});

test('compiled buttons use the independent caption fallback and explicit removal still compiles to no tooltip', () => {
  const { project, button } = fixture();
  project.ui.pages = { main: { layout: 'custom' } };
  removeUiPart(project, main, button.id, 'title');
  const hidden = current(project, button.id);
  const legacy: UiComponent = { ...hidden, id: 'legacy_tip', text: '原有悬停提示', skin: { hideText: true }, buttonBehaviors: undefined };
  project.ui.components.push(legacy);
  addUiPart(project, main, legacy.id, 'title');
  const removed: UiComponent = { ...hidden, id: 'removed_tip', text: '不能再次出现', buttonBehaviors: { tooltip: false, tooltipFromText: true } };
  project.ui.components.push(removed);
  const before = structuredClone(project), result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(issue => issue.severity === 'error'), []);
  const screens = result.files['game/screens.rpy'];
  assert.ok(screens.includes(`tooltip vn_ui_get("${hidden.id}", "tooltip", "")`));
  assert.ok(screens.includes('tooltip vn_ui_get("legacy_tip", "tooltip", "原有悬停提示")'));
  const removedScreen = screens.slice(screens.indexOf('screen vn_components_main_component_removed_tip(')).split(/\n(?=screen )/)[0];
  assert.match(removedScreen, /\n\s+tooltip None\n/);
  assert.doesNotMatch(removedScreen, /vn_ui_get\("removed_tip", "tooltip"/);
  assert.equal(uiTooltip(current(saved(project), hidden.id)), '');
  assert.equal(uiTooltip(current(saved(project), legacy.id)), '原有悬停提示');
  assert.deepEqual(project, before, '生成游戏不能把提示兼容值写回工程');
});
