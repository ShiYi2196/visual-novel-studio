import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { createUiAuthorActivityReader, uiOffersDisplayState } from '../src/core/ui-author-state';
import { applyUiMultiEdit, planUiMultiEdit, readUiMultiSelection, type UiMultiEdit, type UiMultiEditScope } from '../src/core/ui-multi-edit';

function component(id: string, fields: Partial<UiComponent> = {}): UiComponent {
  return { id, name: id, page: 'main', kind: 'text', text: '', x: 0, y: 0, width: .5, height: .2, ...fields };
}

function fixture() {
  const project = createProject('启用与显示'); project.schemaVersion = 21;
  const parent = component('parent', { kind: 'panel', objectRoot: true });
  const face = component('face', { kind: 'image', objectId: parent.id });
  const click = component('click', { kind: 'button', objectId: parent.id, action: 'start', disabled: true,
    enabledWhen: { kind: 'compare', variableId: 'flag', operator: 'eq', value: true } });
  const child = component('child', { kind: 'panel', objectRoot: true, parentId: parent.id });
  const text = component('text', { objectId: child.id });
  project.ui.components = [parent, face, click, child, text];
  project.variables = [{ id: 'flag', name: '通行许可', type: 'boolean', initial: false, persistent: false }];
  const scope: UiMultiEditScope = { projectId: project.id, page: 'main' };
  return { project, scope, parent, face, click, child, text };
}

const set = (property: 'active' | 'visible', value: boolean): UiMultiEdit => ({ property, value, mode: 'set' });

test('runtime visibility edits do not suspend objects, materialize true defaults or rewrite authored conditions', () => {
  const { project, scope, click, face } = fixture();
  click.visibleWhen = { kind: 'compare', variableId: 'flag', operator: 'eq', value: true };
  const ids = [click.id, face.id], before = structuredClone(project);
  const unchanged = mutateProject(project, draft => { assert.deepEqual(applyUiMultiEdit(draft, scope, ids, [set('visible', true), set('active', true)]), []); });
  assert.equal(unchanged, project); assert.equal(project.schemaVersion, 21);
  const hidden = mutateProject(project, draft => { applyUiMultiEdit(draft, scope, ids, [set('visible', false)]); });
  assert.equal(hidden.schemaVersion, 22);
  for (const id of ids) {
    const target = hidden.ui.components.find(item => item.id === id)!;
    assert.equal(target.visible, false); assert.equal(Object.hasOwn(target, 'active'), false);
  }
  const restored = mutateProject(hidden, draft => { applyUiMultiEdit(draft, scope, ids, [set('visible', true)]); });
  assert.deepEqual(restored.ui.components, before.ui.components);
  assert.deepEqual(project, before);
});

test('mixed state updates only changed inherited objects; members and descendant state remain independent', () => {
  const { project, scope, parent, child, text, face } = fixture();
  parent.active = false; child.active = true; face.visible = false;
  project.ui.instances = [{ id: 'derived', name: '当前方案', components: [] }];
  project.ui.activeInstanceId = scope.ownerId = 'derived';
  const ids = [parent.id, child.id], before = structuredClone(project);
  const read = readUiMultiSelection(project, scope, ids);
  assert.equal(read.stateFields.find(field => field.property === 'active')?.mixed, true);
  assert.equal(read.stateFields.find(field => field.property === 'visible')?.value, true);
  assert.deepEqual(planUiMultiEdit(project, scope, ids, [set('active', true)]).inheritedIds, [parent.id]);
  const next = mutateProject(project, draft => { applyUiMultiEdit(draft, scope, ids, [set('active', true)]); });
  assert.deepEqual(next.ui.instances?.[0].components.map(item => item.id), [parent.id]);
  assert.equal(Object.hasOwn(next.ui.instances![0].components[0], 'active'), false);
  assert.equal(next.ui.components, project.ui.components); assert.equal(text.active, undefined); assert.equal(face.visible, false);
  assert.deepEqual(project, before);
});

test('follow, sync or ancestor locks reject the entire edit without writing either state or its source', () => {
  for (const mode of ['sync', 'follow', 'locked'] as const) {
    const { project, scope, parent, click, face } = fixture();
    if (mode === 'locked') parent.editor = { locked: true };
    else face.propertyControls = { active: { mode, parameterId: 'flag' } };
    const ids = [click.id, face.id], before = structuredClone(project);
    const field = readUiMultiSelection(project, scope, ids).stateFields.find(field => field.property === 'active')!;
    assert.ok(field.problems.length);
    if (mode !== 'locked') { assert.equal(field.targets[1].value, false); assert.match(field.targets[1].source, /通行许可/); }
    assert.throws(() => applyUiMultiEdit(project, scope, ids, [set('visible', false), set('active', false)]), /锁定|关联/);
    assert.deepEqual(project, before);
  }
});

test('controller and suspended instance routes protect both page-input and variable-driven visibility', () => {
  const { project, scope, parent, face, click } = fixture();
  project.ui.pageInterfaces = { 'ui:main': { version: 1, inputs: [{ id: 'show_face', name: '显示图像', dataType: 'boolean', direction: 'input', defaultValue: false, required: false }], outputs: [] } };
  parent.controller = { version: 1, routes: [{ kind: 'pageInput', property: 'visible', parameterId: 'show_face', pageId: 'ui:main', targetId: face.id }] };
  const graph = createBlueprintGraph('function', '提示显示'); graph.nodes = []; graph.links = [];
  graph.exposedInputs = [blueprintPin('target', '显示对象', 'input', 'component')];
  graph.componentDefinition = { version: 2, routes: { target: { kind: 'display', parameterId: 'flag', property: 'visible' } } };
  project.blueprints.push(graph);
  parent.scriptBehaviors = [{ version: 2 as const, id: 'instance', enabled: false, graphId: graph.id, definition: true, event: 'show', inputs: { target: { source: 'component', componentId: click.id } } }];
  const ids = [face.id, click.id], before = structuredClone(project);
  const field = readUiMultiSelection(project, scope, ids).stateFields.find(field => field.property === 'visible')!;
  assert.deepEqual(field.problems.map(problem => problem.id), ids);
  assert.equal(field.targets[0].value, false); assert.match(field.targets[0].source, /页面控制器.*显示图像/);
  assert.equal(field.targets[1].value, true); assert.match(field.targets[1].source, /自定义组件.*通行许可.*已暂停/);
  assert.throws(() => applyUiMultiEdit(project, scope, ids, [set('active', false), set('visible', true)]), /显示状态已连接/);
  assert.deepEqual(project, before);
});

test('audio-only and logic-only subtrees have no visibility control; their activity remains editable', () => {
  const { project, scope } = fixture();
  const logic = component('logic', { kind: 'panel', objectRoot: true, controller: { version: 1, routes: [] } });
  const audioRoot = component('audio_root', { kind: 'panel', objectRoot: true, parentId: logic.id });
  const audio = component('sound', { kind: 'panel', objectId: audioRoot.id, audioSource: { version: 1, mixer: 'sound', autoplay: false, loop: false, volume: 1, fadeIn: 0, fadeOut: 0 } });
  project.ui.components = [logic, audioRoot, audio];
  const offers = uiOffersDisplayState(project, project.ui.components);
  assert.deepEqual(project.ui.components.map(offers), [false, false, false]);
  const selection = readUiMultiSelection(project, scope, [logic.id, audioRoot.id]);
  assert.deepEqual(selection.stateFields.map(field => field.property), ['active']);
  assert.equal(selection.fields.some(field => field.property === 'opacity'), false);
  assert.deepEqual(applyUiMultiEdit(project, scope, [logic.id, audio.id], [set('active', false)]), [logic.id, audio.id]);
  project.ui.components.push(component('picture', { kind: 'image', objectId: audioRoot.id }));
  const visual = uiOffersDisplayState(project, project.ui.components);
  assert.equal(visual(logic), true); assert.equal(visual(audioRoot), true); assert.equal(visual(audio), false);
});

test('the activity reader resolves each shared ancestor once and does not confuse hidden or non-interactable with inactive', () => {
  const { project, parent, face, click, child, text } = fixture();
  let reads = 0;
  Object.defineProperty(parent, 'active', { configurable: true, get() { reads++; return false; } });
  const read = createUiAuthorActivityReader(project, project.ui.components);
  for (const target of [text, click, child, face, text]) assert.match(read(target)!, /上级对象「parent」已停用/);
  assert.equal(read(parent), '已停用'); assert.equal(reads, 1);
  delete parent.active; parent.visible = false; parent.editor = { hidden: true };
  child.propertyControls = { active: { mode: 'follow', parameterId: 'flag' } };
  const next = createUiAuthorActivityReader(project, project.ui.components);
  assert.equal(next(click), undefined); assert.equal(next(parent), undefined);
  assert.match(next(text)!, /上级对象「child」已停用/); assert.match(next(child)!, /通行许可/);
});
