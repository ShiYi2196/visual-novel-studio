import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';
import { createProject, projectSchema } from '../src/core/model';
import { uiButtonBehaviorInstalled, uiButtonBehaviorProblem, setUiButtonBehavior } from '../src/core/ui-button-behaviors';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { previewUiLogic, uiPreviewKeys } from '../src/core/ui-logic-preview';
import { uiPropertyApplies, uiPropertyDefaults } from '../src/core/ui-properties';
import { uiClickSound, uiHoverSound } from '../src/core/ui-sound';
import { uiTooltip } from '../src/core/ui';

function fixture(project = createProject('可装卸按钮')) {
  project.assets.push(...['page_sound', 'local_sound'].map(id => ({ id, kind: 'audio' as const, name: id, path: `assets/${id}.ogg` })));
  project.ui.clickSoundId = project.ui.hoverSoundId = 'page_sound';
  const owner = insertUiObject(project, 'ui:main', 'button', { text: '菜单按钮', x: .1, y: .1, width: .3, height: .1,
    action: 'setPlayerPreference', preference: 'musicVolume', preferenceValue: .3 });
  const [button] = uiObjectMembers(project.ui.components, owner.id);
  delete button.clickSoundId;
  delete button.hoverSoundId;
  return { project, owner, button };
}

test('按钮成员沿用页面音效，隐藏文字后保留提示、快捷键和蓝图属性', () => {
  const { project, owner, button } = fixture();
  assert.equal(uiButtonBehaviorInstalled(button, 'sound'), true);
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), false);
  assert.equal(uiButtonBehaviorInstalled(button, 'shortcut'), false);
  assert.equal(uiPropertyApplies(button, 'tooltip'), true);
  button.skin = { hideText: true }; button.shortcut = 'K_q';
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), true);
  assert.equal(uiButtonBehaviorInstalled(button, 'shortcut'), true);
  assert.equal(uiTooltip(button), '菜单按钮(Q)');
  assert.equal(uiClickSound(project, button), 'page_sound');
  assert.equal(project.schemaVersion, 13);
  assert.equal(uiObjectMembers(projectSchema.parse(project).ui.components, owner.id)[0].buttonBehaviors, undefined);
});

test('muting does not erase either trigger; reopening and enabling restores exactly the authored choices', () => {
  const { project, owner, button } = fixture();
  button.clickSoundId = 'local_sound'; button.hoverSoundId = null;
  const before = structuredClone(project);
  setUiButtonBehavior(project, button, 'sound', false);
  assert.equal(project.schemaVersion, 13);
  assert.equal(button.clickSoundId, 'local_sound'); assert.equal(button.hoverSoundId, null);
  assert.equal(uiClickSound(project, button), undefined); assert.equal(uiHoverSound(project, button), undefined);
  assert.equal(uiPropertyApplies(button, 'clickSound'), false);
  assert.equal(Object.hasOwn(uiPropertyDefaults(project, project.ui.components)[button.id], 'hoverSound'), false);
  const click = () => previewUiLogic(project, project.ui.components, 'ui:main', {}, [{ kind: 'click', componentId: button.id }]);
  assert.equal(click().clickFeedback.at(-1)?.assetId, '');
  assert.equal(click().preferences.musicVolume, .3, 'the rest of the click is still accepted');
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const [restored] = uiObjectMembers(reopened.ui.components, owner.id);
  assert.equal(uiHoverSound(reopened, restored), undefined);
  setUiButtonBehavior(reopened, restored, 'sound', true);
  assert.equal(uiClickSound(reopened, restored), 'local_sound');
  assert.equal(uiHoverSound(reopened, restored), undefined);
  assert.equal(uiPropertyApplies(restored, 'hoverSound'), true);
  assert.equal(uiClickSound(project, button), undefined);
  assert.equal(uiObjectMembers(before.ui.components, owner.id)[0].hoverSoundId, null);
});

test('added click components start silent on a sounding page, and can opt in to a single inherited trigger', () => {
  const { project, button: inherited } = fixture();
  const imageButton = insertUiObjectRecipe(project, 'ui:main', 'imageButton');
  const click = uiObjectMembers(project.ui.components, imageButton.id).find(item => item.kind === 'button')!;
  const container = insertUiObject(project, 'ui:main');
  const added = addUiObjectComponent(project, 'ui:main', container.id, 'button');
  for (const button of [click, added]) {
    assert.equal(uiButtonBehaviorInstalled(button, 'sound'), true);
    assert.equal(uiHoverSound(project, button), undefined); assert.equal(uiClickSound(project, button), undefined);
    delete button.clickSoundId;
    assert.equal(uiClickSound(project, button), 'page_sound'); assert.equal(uiHoverSound(project, button), undefined);
  }
  assert.equal(uiHoverSound(project, inherited), 'page_sound');
});

test('removed tooltip cannot fall back to hidden text; removing a shortcut releases its key to the lower button', () => {
  const { project, owner, button } = fixture();
  insertUiObject(project, 'ui:main', 'button', { action: 'setPlayerPreference', preference: 'musicVolume', preferenceValue: .7, shortcut: 'K_q', layer: 1 });
  owner.layer = 2;
  Object.assign(button, { skin: { hideText: true }, shortcut: 'K_q' });
  const key = () => previewUiLogic(project, project.ui.components, 'ui:main', {}, [{ kind: 'key', key: 'K_q' }]).preferences.musicVolume;
  assert.equal(key(), .3);
  setUiButtonBehavior(project, button, 'tooltip', false);
  assert.equal(uiTooltip(button), ''); assert.equal(key(), .3);
  assert.equal(Object.hasOwn(uiPropertyDefaults(project, project.ui.components)[button.id], 'tooltip'), false);
  setUiButtonBehavior(project, button, 'shortcut', false);
  assert.equal(key(), .7); assert.deepEqual(uiPreviewKeys(project, 'ui:main', [owner, button]), []);
  setUiButtonBehavior(project, button, 'shortcut', true);
  assert.equal(uiButtonBehaviorInstalled(button, 'shortcut'), true); assert.equal(key(), .7);
  setUiButtonBehavior(project, button, 'tooltip', true);
  assert.equal(uiTooltip(button), '菜单按钮');
});

test('a bound property or a literal targeting a batch write blocks removal without damaging either reference', () => {
  const { project, button } = fixture();
  button.tooltip = '信息'; button.propertyControls = { tooltip: { mode: 'follow', parameterId: 'message' } };
  project.variables.push({ id: 'message', type: 'string', name: '提示参数', initial: '', persistent: false });
  assert.throws(() => setUiButtonBehavior(project, button, 'tooltip', false), /提示参数/);
  assert.equal(button.tooltip, '信息');
  const graph = createBlueprintGraph('ui', '更新按钮'), target = blueprintNodeDefaults('literal'), writes = blueprintNodeDefaults('setUiProperty');
  target.properties.value = button.id; target.pins[0].dataType = 'component';
  setBlueprintUiPropertyRows(writes, [{ id: 'value', property: 'text', writeMode: 'override' }, { id: 'value_sound', property: 'clickSound', writeMode: 'override' }]);
  graph.nodes.push(target, writes); project.blueprints.push(graph);
  assert.equal(connectBlueprintPins(graph, target.id, 'value', writes.id, 'componentId'), undefined);
  assert.throws(() => setUiButtonBehavior(project, button, 'sound', false), /更新按钮/);
  assert.equal(uiClickSound(project, button), 'page_sound'); assert.equal(project.schemaVersion, 13);
  target.properties.value = 'another';
  assert.equal(uiButtonBehaviorProblem(project, button, 'sound', false), undefined);
});

test('粘贴按钮对象保留已移除的音效行为，粘贴到空草稿时升级对象格式', () => {
  const empty = createProject();
  const { project, owner, button } = fixture(structuredClone(empty)), original = structuredClone(project);
  setUiButtonBehavior(project, button, 'sound', false);
  const clipboard = captureUiSelection(project, 'ui:main', [button.id]);
  assert.deepEqual(clipboard.roots, [owner.id]);
  const [copy] = pasteUiSelection(original, clipboard, 'ui:main');
  assert.equal(uiClickSound(original, uiObjectMembers(original.ui.components, copy)[0]), undefined);
  assert.equal(uiClickSound(original, uiObjectMembers(original.ui.components, owner.id)[0]), 'page_sound');
  assert.equal(empty.schemaVersion, 1);
  const [pasted] = pasteUiSelection(empty, clipboard, 'ui:main');
  assert.equal(empty.schemaVersion, 13);
  assert.equal(uiObjectMembers(projectSchema.parse(empty).ui.components, pasted)[0].buttonBehaviors?.sound, false);
});
