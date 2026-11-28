import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { uiButtonBehaviorInstalled, uiButtonBehaviorProblem, setUiButtonBehavior } from '../src/core/ui-button-behaviors';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { insertUiTemplate } from '../src/core/ui-component-templates';
import { addUiPart } from '../src/core/ui-component-parts';
import { previewUiLogic, uiPreviewKeys } from '../src/core/ui-logic-preview';
import { uiPropertyApplies, uiPropertyDefaults } from '../src/core/ui-properties';
import { uiClickSound, uiHoverSound } from '../src/core/ui-sound';
import { uiTooltip } from '../src/core/ui';

function fixture() {
  const project = createProject('可装卸按钮');
  project.assets.push(...['page_sound', 'local_sound'].map(id => ({ id, kind: 'audio' as const, name: id, path: `assets/${id}.ogg` })));
  project.ui.clickSoundId = project.ui.hoverSoundId = 'page_sound';
  const button: UiComponent = { id: 'modular', text: '菜单按钮', page: 'main', kind: 'button', x: .1, y: .1, width: .3, height: .1, action: 'setPlayerPreference', preference: 'musicVolume', preferenceValue: .3 };
  project.ui.components = [button];
  return { project, button };
}

test('old buttons preserve inherited feedback, hidden captions, shortcuts and blueprint capabilities without migrating', () => {
  const { project, button } = fixture();
  assert.equal(uiButtonBehaviorInstalled(button, 'sound'), true);
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), false);
  assert.equal(uiButtonBehaviorInstalled(button, 'shortcut'), false);
  assert.equal(uiPropertyApplies(button, 'tooltip'), true);
  button.skin = { hideText: true }; button.shortcut = 'K_q';
  assert.equal(uiButtonBehaviorInstalled(button, 'tooltip'), true);
  assert.equal(uiButtonBehaviorInstalled(button, 'shortcut'), true);
  assert.equal(uiTooltip(button), '菜单按钮(Q)');
  assert.equal(uiClickSound(project, button), 'page_sound');
  assert.equal(project.schemaVersion, 1);
  assert.equal(projectSchema.parse(project).ui.components[0].buttonBehaviors, undefined);
});

test('muting does not erase either trigger; reopening and enabling restores exactly the authored choices', () => {
  const { project, button } = fixture();
  button.clickSoundId = 'local_sound'; button.hoverSoundId = null;
  const before = structuredClone(project);
  setUiButtonBehavior(project, button, 'sound', false);
  assert.equal(project.schemaVersion, 2);
  assert.equal(button.clickSoundId, 'local_sound'); assert.equal(button.hoverSoundId, null);
  assert.equal(uiClickSound(project, button), undefined); assert.equal(uiHoverSound(project, button), undefined);
  assert.equal(uiPropertyApplies(button, 'clickSound'), false);
  assert.equal(Object.hasOwn(uiPropertyDefaults(project, [button])[button.id], 'hoverSound'), false);
  const click = () => previewUiLogic(project, [button], 'ui:main', {}, [{ kind: 'click', componentId: button.id }]);
  assert.equal(click().clickFeedback.at(-1)?.assetId, '');
  assert.equal(click().preferences.musicVolume, .3, 'the rest of the click is still accepted');
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(uiHoverSound(reopened, reopened.ui.components[0]), undefined);
  const restored = reopened.ui.components[0];
  setUiButtonBehavior(reopened, restored, 'sound', true);
  assert.equal(uiClickSound(reopened, restored), 'local_sound');
  assert.equal(uiHoverSound(reopened, restored), undefined);
  assert.equal(uiPropertyApplies(restored, 'hoverSound'), true);
  assert.equal(uiClickSound(project, button), undefined);
  assert.equal(before.ui.components[0].hoverSoundId, null);
});

test('added click components start silent on a sounding page, and can opt in to a single inherited trigger', () => {
  const { project, button: legacy } = fixture();
  const id = insertUiTemplate(project, 'ui:main', 'imageButton').id;
  project.ui.components.push({ id: 'container', kind: 'panel', page: 'main', text: '', x: 0, y: 0, width: 1, height: 1 });
  const childId = addUiPart(project, 'ui:main', 'container', 'button').id;
  for (const buttonId of [id, childId]) {
    const button = project.ui.components.find(item => item.id === buttonId)!;
    assert.equal(uiButtonBehaviorInstalled(button, 'sound'), true);
    assert.equal(uiHoverSound(project, button), undefined); assert.equal(uiClickSound(project, button), undefined);
    delete button.clickSoundId;
    assert.equal(uiClickSound(project, button), 'page_sound'); assert.equal(uiHoverSound(project, button), undefined);
  }
  assert.equal(uiHoverSound(project, legacy), 'page_sound');
});

test('removed tooltip cannot fall back to hidden text; removing a shortcut releases its key to the lower button', () => {
  const { project, button } = fixture();
  const lower: UiComponent = { ...button, id: 'lower', shortcut: 'K_q', layer: 1, preferenceValue: .7 };
  Object.assign(button, { layer: 2, skin: { hideText: true }, shortcut: 'K_q' });
  project.ui.components.push(lower);
  const key = () => previewUiLogic(project, project.ui.components, 'ui:main', {}, [{ kind: 'key', key: 'K_q' }]).preferences.musicVolume;
  assert.equal(key(), .3);
  setUiButtonBehavior(project, button, 'tooltip', false);
  assert.equal(uiTooltip(button), ''); assert.equal(key(), .3);
  assert.equal(Object.hasOwn(uiPropertyDefaults(project, [button])[button.id], 'tooltip'), false);
  setUiButtonBehavior(project, button, 'shortcut', false);
  assert.equal(key(), .7); assert.deepEqual(uiPreviewKeys(project, 'ui:main', [button]), []);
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
  assert.equal(uiClickSound(project, button), 'page_sound'); assert.equal(project.schemaVersion, 1);
  target.properties.value = 'another';
  assert.equal(uiButtonBehaviorProblem(project, button, 'sound', false), undefined);
});

test('pasting a copied plain button retains its removed capabilities and upgrades an older draft exactly on the paste', () => {
  const { project, button } = fixture(), older = structuredClone(project);
  setUiButtonBehavior(project, button, 'sound', false);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 1 }).success, false);
  const [copy] = pasteUiSelection(older, captureUiSelection(project, 'ui:main', [button.id]), 'ui:main');
  assert.equal(older.schemaVersion, 2);
  assert.equal(uiClickSound(older, older.ui.components.find(item => item.id === copy)!), undefined);
  assert.equal(uiClickSound(older, older.ui.components[0]), 'page_sound');
});
