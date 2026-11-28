import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, uiComponentLimit, type Condition, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { materializeMainButton, nativeMainButtons } from '../src/core/ui-native-main';
import { setUiFlowTarget, uiPageFlowEvents } from '../src/core/ui-page-flow';
import { pageConnectionButtons, uiPageUsages } from '../src/core/ui-page-usages';
import { createBlueprintGraph } from '../src/core/blueprint';

const pageId = 'ui:main';
const slot = 'main:start';
const route: Parameters<typeof setUiFlowTarget>[3] = { kind: 'page', pageId: 'ui:preferences' };
const valueCondition = (value: number): Condition => ({ kind: 'compare', variableId: 'progress', operator: 'gte', value });

test('materializing a native exit gives the wire an interaction identity, not the identity of its artwork', () => {
  const project = createProject(), before = structuredClone(project);
  const preview = nativeMainButtons(project).find(button => button.nativeSlot === slot)!;
  const event = uiPageFlowEvents(project, pageId).find(item => item.nativeSlot === slot)!;
  assert.equal(event.componentId, undefined);
  assert.deepEqual(project, before);
  const next = mutateProject(project, draft => setUiFlowTarget(draft, pageId, event.id, route));
  assert.deepEqual(project, before);
  const components = next.ui.components;
  assert.ok(!components.some(component => component.id === preview.id));
  const button = components.find(component => component.nativeSlot === slot)!;
  assert.equal(button.kind, 'button');
  const owner = components.find(component => component.id === button.objectId)!;
  assert.ok(owner.objectRoot);
  for (const position of ['x', 'y', 'width', 'height'] as const) assert.equal(owner[position], preview[position]);
  assert.ok(components.some(component => component.objectId === owner.id && component.kind === 'text' && component.text === preview.text));
  assert.ok(components.some(component => component.objectId === owner.id && component.kind === 'image'));
  assert.equal(components.filter(component => component.nativeSlot === slot).length, 1);
  assert.equal(button.action, 'blueprint');
  assert.equal(uiPageFlowEvents(next, pageId).find(item => item.id === event.id)?.componentId, button.id);
  assert.equal(nativeMainButtons(next).some(item => item.nativeSlot === slot), false);
  owner.name = '进入作品';
  assert.equal(uiPageFlowEvents(next, pageId).find(item => item.id === event.id)?.name, owner.name);
  assert.match(pageConnectionButtons(next).find(item => item.component.id === button.id)!.label, /进入作品 \//);
  const beforeSecond = components.map(component => component.id);
  setUiFlowTarget(next, pageId, event.id, { kind: 'system', action: 'quit' });
  assert.deepEqual(next.ui.components.map(component => component.id), beforeSecond);
  assert.equal(uiPageFlowEvents(next, pageId).find(item => item.id === event.id)?.componentId, button.id);
});

test('flow and usage retain parent availability and explicit wire names while still targeting the attached component', () => {
  const project = createProject(), receiver = materializeMainButton(project, slot);
  const components = project.ui.components, owner = components.find(component => component.id === receiver.objectId)!;
  owner.visibleWhen = valueCondition(1); receiver.visibleWhen = valueCondition(2);
  owner.enabledWhen = valueCondition(3); receiver.action = 'preferences';
  const before = structuredClone(project);
  const event = uiPageFlowEvents(project, pageId).find(item => item.componentId === receiver.id)!;
  assert.deepEqual(event.visibleWhen, { kind: 'all', conditions: [receiver.visibleWhen, owner.visibleWhen] });
  assert.deepEqual(event.enabledWhen, owner.enabledWhen);
  assert.deepEqual(project, before);
  owner.disabled = true;
  assert.ok(!uiPageFlowEvents(project, pageId).some(item => item.id === event.id));
  receiver.flowEvent = { name: '单独的流程出口', visible: true };
  const published = uiPageFlowEvents(project, pageId).find(item => item.id === event.id)!;
  assert.equal(published.name, '单独的流程出口'); assert.equal(published.disabled, true);
  assert.ok(uiPageUsages(project, 'ui:preferences').some(use => use.componentId === receiver.id && use.inactive));
});

test('capacity or a failed call cannot leave a native slot, partial hierarchy, graph or format upgrade behind', () => {
  const capacity = createProject();
  capacity.ui.components = Array.from({ length: uiComponentLimit - 1 }, (_, index): UiComponent => ({ id: 'filler_' + index, kind: 'panel', page: 'save', x: 0, y: 0, width: .1, height: .1, text: '' }));
  const before = structuredClone(capacity);
  assert.throws(() => materializeMainButton(capacity, slot), /需要|上限|剩余|数量/);
  assert.deepEqual(capacity, before);

  const project = createProject();
  project.blueprints = Array.from({ length: 256 }, (_, index) => createBlueprintGraph('function', '占位' + index));
  const saturated = structuredClone(project);
  assert.throws(() => setUiFlowTarget(project, pageId, 'button:' + slot, route), /蓝图数量/);
  assert.deepEqual(project, saturated);
});

test('a derived skin may customize a default exit independently, without a duplicate in its descendants', () => {
  const project = createProject();
  project.ui.instances = [{ id: 'derived', name: '派生皮肤', components: [] }];
  project.ui.activeInstanceId = 'derived';
  setUiFlowTarget(project, pageId, 'button:' + slot, route);
  assert.equal(project.ui.components.length, 0);
  assert.ok(project.ui.instances[0].components.some(component => component.nativeSlot === slot && component.objectId));
  delete project.ui.activeInstanceId;
  const before = structuredClone(project);
  assert.throws(() => setUiFlowTarget(project, pageId, 'button:' + slot, route), /派生皮肤/);
  assert.deepEqual(project, before);
});
