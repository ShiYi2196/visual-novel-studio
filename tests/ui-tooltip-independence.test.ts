import { validateProject } from '../src/core/validate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, effectiveUiComponents, projectSchema, type Project } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject, removeUiObjectComponent, uiObjectMembers } from '../src/core/ui-objects';
import { restoreHiddenUiObject } from '../src/core/ui-page-media-transfer';
import { setUiButtonBehavior, uiButtonBehaviorInstalled } from '../src/core/ui-button-behaviors';
import { uiButtonTooltipDefault, uiButtonTooltipFollowsText } from '../src/core/ui-button-behavior-state';
import { readUiDesignProperty, resetUiDesignProperty } from '../src/core/ui-design-properties';
import { uiPropertyDefault, uiPropertyDefaults, uiPropertyApplies } from '../src/core/ui-properties';
import { createUiParameterBinding } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { resolveDialogueUi } from '../src/core/dialogue-ui-preview';
import { uiTooltip } from '../src/core/ui';

const main = 'ui:main';

function fixture(kind: 'button' | 'imageButton' = 'button') {
  const project = createProject('文字与提示独立');
  const owner = insertUiObjectRecipe(project, main, kind, { text: '按钮文字', action: undefined });
  const members = uiObjectMembers(project.ui.components, owner.id);
  const button = members.find(item => item.kind === 'button');
  const title = members.find(item => item.kind === 'text');
  assert.ok(button && title);
  return { project, owner, button, title };
}

function current(project: Project, id: string) {
  const member = effectiveUiComponents(project.ui).find(component => component.id === id);
  assert.ok(member);
  return member;
}

const saved = (project: Project) => projectSchema.parse(JSON.parse(JSON.stringify(project)));

function previewButton(project: Project, id: string) {
  const preview = previewUiLogic(project, effectiveUiComponents(project.ui), main);
  assert.equal(preview.incomplete, false);
  const row = preview.components.find(row => row.component.id === id);
  assert.ok(row);
  return row.component;
}

for (const kind of ['button', 'imageButton'] as const) {
  test(`${kind} 的标题移除和重新添加保持点击成员的空提示及蓝图可写性`, () => {
    const { project, owner, button, title } = fixture(kind), before = structuredClone(project);
    const removed = mutateProject(project, draft => removeUiObjectComponent(draft, main, title.id));
    const click = current(removed, button.id);
    assert.deepEqual(click, button);
    assert.equal(click.text, '');
    assert.equal(click.tooltip, undefined);
    assert.equal(uiButtonBehaviorInstalled(click, 'tooltip'), uiButtonBehaviorInstalled(button, 'tooltip'));
    assert.equal(uiTooltip(click), '');
    assert.equal(uiPropertyApplies(click, 'tooltip', removed), true);
    assert.equal(uiPropertyDefault(removed, click, 'tooltip'), '');
    assert.equal(uiTooltip(previewButton(removed, button.id)), '');
    assert.equal(readUiDesignProperty(removed, click, 'tooltip').value, '');
    assert.deepEqual(project, before);
    assert.equal(uiTooltip(current(saved(removed), button.id)), '');

    const restored = mutateProject(removed, draft => {
      addUiObjectComponent(draft, main, owner.id, 'text', { text: title.text });
    });
    const members = uiObjectMembers(restored.ui.components, owner.id);
    assert.equal(members.find(item => item.kind === 'text')?.text, title.text);
    assert.deepEqual(current(restored, button.id), button);
    assert.equal(uiTooltip(current(saved(restored), button.id)), '');
    assert.ok(!uiObjectMembers(removed.ui.components, owner.id).some(item => item.kind === 'text'));
  });
}

test('文字装卸保留独立提示和参数控制，预览采样参数值', () => {
  for (const controlled of [false, true]) {
    const { project, owner, button, title } = fixture();
    button.tooltip = '原有独立提示';
    if (controlled) {
      project.variables.push({ id: 'tip_source', name: '提示参数', type: 'string', initial: '参数提示', persistent: false });
      button.propertyControls = { tooltip: { mode: 'follow', parameterId: 'tip_source' } };
    }
    removeUiObjectComponent(project, main, title.id);
    assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), true);
    assert.equal(uiTooltip(button), '原有独立提示');
    assert.equal(uiTooltip(previewButton(project, button.id)), controlled ? '参数提示' : '原有独立提示');
    addUiObjectComponent(project, main, owner.id, 'text', { text: '新标题' });
    const restored = current(saved(project), button.id);
    assert.equal(restored.tooltip, '原有独立提示');
    assert.equal(uiTooltip(restored), '原有独立提示');
    if (controlled) assert.deepEqual(restored.propertyControls?.tooltip, { mode: 'follow', parameterId: 'tip_source' });
    resetUiDesignProperty(restored, 'tooltip');
    assert.equal(uiButtonTooltipDefault(restored), '');
  }
});

test('点击成员自身的长文字可作为提示，独立标题的增删不复制或截断提示', () => {
  const project = createProject(), owner = insertUiObject(project, main);
  const button = addUiObjectComponent(project, main, owner.id, 'button', { text: '原有长提示'.repeat(70) });
  const before = structuredClone(project);
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), true);
  assert.equal(uiButtonTooltipFollowsText(button), true);
  assert.equal(uiPropertyDefault(project, button, 'tooltip'), button.text);
  assert.equal(uiTooltip(current(saved(project), button.id)), button.text);
  assert.deepEqual(project, before);
  const title = addUiObjectComponent(project, main, owner.id, 'text', { text: '另一个标题' });
  assert.equal(button.tooltip, undefined);
  assert.equal(uiTooltip(previewButton(project, button.id)), button.text);
  assert.equal(readUiDesignProperty(project, button, 'tooltip').source, '沿用按钮文字');
  assert.equal(uiTooltip(current(saved(project), button.id)), button.text);
  removeUiObjectComponent(project, main, title.id);
  assert.equal(uiTooltip(current(project, button.id)), button.text);
});

test('显式移除的提示跨标题编辑保持禁用，重新安装时使用点击成员自身的来源', () => {
  const { project, owner, button, title } = fixture();
  button.tooltip = '删除前提示';
  setUiButtonBehavior(project, button, 'tooltip', false);
  removeUiObjectComponent(project, main, title.id);
  assert.equal(uiTooltip(button), '');
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), false);
  assert.equal(Object.hasOwn(uiPropertyDefaults(project, project.ui.components)[button.id], 'tooltip'), false);
  const replacement = addUiObjectComponent(project, main, owner.id, 'text', { text: title.text });
  assert.equal(uiButtonBehaviorInstalled(current(saved(project), button.id), 'tooltip'), false);
  setUiButtonBehavior(project, button, 'tooltip', true);
  assert.equal(button.buttonBehaviors?.tooltipFromText, true);
  assert.equal(uiTooltip(button), '');
  button.text = '交互提示';
  assert.equal(uiTooltip(button), '交互提示');
  removeUiObjectComponent(project, main, replacement.id);
  assert.equal(uiTooltip(current(saved(project), button.id)), '交互提示');
  setUiButtonBehavior(project, button, 'tooltip', false);
  assert.equal(button.buttonBehaviors?.tooltipFromText, undefined);
  assert.equal(uiTooltip(button), '');
});

test('无标题图文按钮更换点击成员时保留图像和空提示', () => {
  const { project, owner, button, title } = fixture('imageButton');
  removeUiObjectComponent(project, main, title.id);
  removeUiObjectComponent(project, main, button.id);
  assert.deepEqual(uiObjectMembers(project.ui.components, owner.id).map(item => item.kind), ['image']);
  const added = addUiObjectComponent(project, main, owner.id, 'button');
  const restored = current(saved(project), added.id);
  assert.notEqual(restored.id, button.id);
  assert.equal(restored.objectId, owner.id);
  assert.equal(restored.skin?.hideText, true);
  assert.equal(restored.text, '');
  assert.equal(uiTooltip(restored), '');
});

test('隐藏继承标题只影响当前方案，恢复后保留点击成员和独立撤销快照', () => {
  for (const pendingEdit of [false, true]) {
    const { project, owner, button, title } = fixture();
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
      removeUiObjectComponent(draft, main, title.id);
    });
    assert.deepEqual(removed.ui.instances![1].hiddenComponentIds, [title.id]);
    assert.deepEqual(removed.ui.instances![1].components, []);
    assert.deepEqual(current(removed, button.id), button);
    assert.deepEqual(removed.ui.components, before.ui.components);
    assert.deepEqual(removed.ui.instances![0], before.ui.instances![0]);
    assert.deepEqual(removed.ui.instances![2], before.ui.instances![2]);
    assert.deepEqual(project, before);
    if (pendingEdit) {
      assert.equal(removed.ui.accent, '#112233');
      assert.equal(removed.ui.instances![1].name, '同次编辑方案');
    }
    assert.equal(uiTooltip(current(saved(removed), button.id)), '');
    const sibling = { ...removed, ui: { ...removed.ui, activeInstanceId: 'sibling' } };
    assert.equal(current(sibling, title.id).text, title.text);
    assert.equal(uiTooltip(current(sibling, button.id)), '');
    const restored = mutateProject(removed, draft => restoreHiddenUiObject(draft, title.id));
    assert.equal(current(restored, title.id).text, title.text);
    assert.equal(uiTooltip(current(restored, button.id)), '');
    assert.ok(!uiObjectMembers(effectiveUiComponents(removed.ui), owner.id).some(item => item.id === title.id));
  }
});

test('标题装卸保留蓝图提示写入，独立对白按钮从快照读取实时提示', () => {
  const { project, owner, button, title } = fixture();
  project.variables.push({ id: 'tip_source', name: '提示参数', type: 'string', initial: '蓝图提示', persistent: false });
  createUiParameterBinding(project, button.id, 'tooltip', 'tip_source', main);
  const graphs = structuredClone(project.blueprints);
  removeUiObjectComponent(project, main, title.id);
  assert.deepEqual(project.blueprints, graphs);
  assert.equal(uiPropertyDefault(project, current(project, button.id), 'tooltip'), '');
  assert.equal(uiTooltip(previewButton(project, button.id)), '蓝图提示');
  addUiObjectComponent(project, main, owner.id, 'text', { text: title.text });
  assert.equal(uiTooltip(previewButton(project, button.id)), '蓝图提示');

  const dialogue = insertUiObject(project, 'ui:say');
  const target = addUiObjectComponent(project, 'ui:say', dialogue.id, 'button', {
    propertyControls: { tooltip: { mode: 'follow', parameterId: 'tip_source' } },
  });
  const values = { tip_source: '对白实时提示' };
  const snapshots = [dialogue, target].map(item => uiPropertyControlSnapshot(project, item, values));
  assert.equal(resolveDialogueUi(project, snapshots, values, target.id).tooltip, '对白实时提示');
  assert.equal(uiTooltip(target), '');
});

test('生成脚本区分空提示、自身文字回退和已移除的提示', () => {
  const { project, button, title } = fixture();
  project.ui.pages = { main: { layout: 'custom' } };
  removeUiObjectComponent(project, main, title.id);
  const fallbackOwner = insertUiObject(project, main);
  const fallback = addUiObjectComponent(project, main, fallbackOwner.id, 'button', { text: '原有悬停提示' });
  addUiObjectComponent(project, main, fallbackOwner.id, 'text', { text: '独立文字' });
  const removedOwner = insertUiObject(project, main);
  const removed = addUiObjectComponent(project, main, removedOwner.id, 'button', { text: '不能再次出现' });
  setUiButtonBehavior(project, removed, 'tooltip', false);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(uiTooltip(current(saved(project), button.id)), '');
  assert.equal(uiTooltip(current(saved(project), fallback.id)), '原有悬停提示');
});
