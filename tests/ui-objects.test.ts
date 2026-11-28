import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { extraPreferenceSlot, preferenceSliderSlot, replacesPreferenceSlider } from '../src/core/preferences';
import { assertUnlocked, templatePage } from '../src/core/ui-component-templates';
import { resolveUiHierarchy, uiPaintOrder } from '../src/core/ui-hierarchy';
import { removeUiObject } from '../src/core/ui-hierarchy-edit';
import { uiObjectComponentCount } from '../src/core/ui-object-projection';
import { addUiObjectComponent, convertUiControlToObject, insertUiObject, moveUiObjectComponent, removeUiObjectComponent, uiObjectComponentOptions, uiObjectMembers, uiObjectRemovalProblem, uiObjectRoot, uiObjectsRemovalProblem } from '../src/core/ui-objects';

const main = 'ui:main';
const settings = 'ui:preferences';

function panel(id: string, patch: Partial<UiComponent> = {}): UiComponent {
  return { id, page: 'main', kind: 'panel', text: '', x: .1, y: .1, width: .7, height: .6, ...patch };
}

function reopen(project: Project): Project {
  return projectSchema.parse(JSON.parse(JSON.stringify(project)));
}

test('object component totals include installed page controllers and scripts but not their routes', () => {
  const owner = panel('owner', { objectRoot: true });
  assert.equal(uiObjectComponentCount(owner, 0), 0);
  owner.controller = { version: 1, routes: [{ kind: 'action', targetId: 'start', action: 'start' }] };
  assert.equal(uiObjectComponentCount(owner, 0), 1);
  owner.scriptBehaviors = [{ id: 'script', graphId: 'graph', event: 'click', inputs: {} }];
  assert.equal(uiObjectComponentCount(owner, 2), 4);
});

test('object authoring opts into format 13 without migrating existing legacy controls', () => {
  const project = createProject(), legacy = panel('legacy_panel', { text: '旧面板' });
  project.ui.components.push(legacy);
  const old = reopen(project);
  assert.equal(old.schemaVersion, 1);
  assert.equal(uiObjectRoot(old.ui.components, legacy.id), undefined);
  assert.deepEqual(old.ui.components[0], legacy);

  const root = insertUiObject(project, main, undefined, { name: '组合', x: .2, width: .4 });
  const text = addUiObjectComponent(project, main, root.id, 'text', { id: legacy.id, page: 'musicRoom', kind: 'button', text: '标题', x: .76, parentId: 'elsewhere', layout: { version: 1, scaleX: 2 } });
  assert.notEqual(text.id, legacy.id);
  assert.deepEqual([text.page, text.kind, text.objectId], ['main', 'text', root.id]);
  assert.deepEqual([text.x, text.y, text.width, text.height], [0, 0, 1, 1]);
  assert.equal(text.layout, undefined);
  assert.equal(text.parentId, undefined);
  const saved = reopen(project);
  assert.equal(saved.schemaVersion, 13);
  assert.equal(uiObjectRoot(saved.ui.components, text.id)?.name, '组合');
  assert.deepEqual(uiObjectMembers(saved.ui.components, root.id).map(component => component.id), [text.id]);
  assert.throws(() => reopen({ ...project, schemaVersion: 12 }), /工程格式 13/);
});

test('members allow repeated visual kinds and title bindings but reject a second input or page singleton', () => {
  const project = createProject(), root = insertUiObject(project, main);
  const title = addUiObjectComponent(project, main, root.id, 'text', { binding: 'title' });
  const otherTitle = addUiObjectComponent(project, main, root.id, 'text', { binding: 'title' });
  addUiObjectComponent(project, main, root.id, 'image');
  addUiObjectComponent(project, main, root.id, 'button');
  addUiObjectComponent(project, main, root.id, 'progress');
  assert.notEqual(otherTitle.id, title.id);
  assert.equal(uiObjectMembers(project.ui.components, root.id).length, 5);
  const child = insertUiObject(project, main, 'button', { parentId: root.id });
  assert.equal(uiObjectMembers(project.ui.components, child.id)[0].kind, 'button');
  assert.match(uiObjectComponentOptions(project, main, root.id).find(item => item.kind === 'button')?.problem ?? '', /只能有一个接收输入/);
  const before = structuredClone(project);
  assert.throws(() => addUiObjectComponent(project, main, root.id, 'button'), /只能有一个接收输入/);
  assert.deepEqual(project, before);

  const choices = insertUiObject(project, 'ui:choice', 'choiceList');
  const separate = insertUiObject(project, 'ui:choice');
  assert.equal(uiObjectMembers(project.ui.components, choices.id)[0].kind, 'choiceList');
  assert.throws(() => addUiObjectComponent(project, 'ui:choice', separate.id, 'choiceList'), /页面已存在/);
  reopen(project);
});

test('adding input in the base checks derived schemes even when the object is hidden there', () => {
  const project = createProject(), root = insertUiObject(project, main);
  project.ui.instances = [{ id: 'derived', name: '紧凑布局', components: [], hiddenComponentIds: [root.id] }];
  project.ui.instances[0].components.push(panel('compact_button', { kind: 'button', objectId: root.id, x: 0, y: 0, width: 1, height: 1 }));
  const before = structuredClone(project);
  assert.throws(() => addUiObjectComponent(project, main, root.id, 'button'), /紧凑布局.*一个接收输入/);
  assert.deepEqual(project, before);
});

test('native slot intent and a writable project binding stay on each input component', () => {
  const project = createProject();
  project.variables.push({ id: 'volume', name: '音量上限', type: 'number', initial: .5, persistent: false });
  const root = insertUiObject(project, settings, 'preference', { preference: 'soundVolume', nativeSlot: preferenceSliderSlot('soundVolume') });
  const slider = uiObjectMembers(project.ui.components, root.id)[0];
  assert.equal(root.nativeSlot, undefined);
  assert.ok(replacesPreferenceSlider(slider, 'soundVolume'));
  const otherRoot = insertUiObject(project, settings);
  const added = addUiObjectComponent(project, settings, otherRoot.id, 'preference', { preference: 'soundVolume' });
  assert.equal(added.nativeSlot, extraPreferenceSlot);
  assert.equal(replacesPreferenceSlider(added, 'soundVolume'), false);
  const ordinary = insertUiObject(project, main);
  assert.throws(() => addUiObjectComponent(project, main, ordinary.id, 'preference'), /选择.*参数/);
  const bound = addUiObjectComponent(project, main, ordinary.id, 'preference', { parameterId: 'volume', controlRange: { min: 0, max: 1, step: .1 } });
  assert.equal(bound.parameterId, 'volume');
  assert.equal(bound.preference, undefined);
  assert.deepEqual(reopen(project).ui.components.find(component => component.id === bound.id)?.controlRange, bound.controlRange);
});

test('conversion keeps legacy identities, world geometry, visibility, draw order, and inherited opacity', () => {
  const project = createProject();
  const source = panel('legacy_container', { name: '旧容器', style: { background: '#132226', opacity: .6, playerOpacity: true },
    layout: { version: 1, flow: 'vertical', paddingLeft: 12, gap: 7, clip: true, rotation: 4 }, visibleWhen: { kind: 'all', conditions: [] } });
  const back = panel('under', { parentId: source.id, childLayer: 'background' });
  const caption = panel('caption', { parentId: source.id, kind: 'text', text: '继续', style: { opacity: .8 } });
  const neighbor = panel('later');
  project.ui.components.push(source, back, caption, neighbor);
  project.ui.instances = [{ id: 'hidden', name: '无容器', components: [], hiddenComponentIds: [source.id] }];
  const oldRows = resolveUiHierarchy(project.ui.components, { viewport: project, playerOpacity: .5 });
  const root = convertUiControlToObject(project, main, source.id), saved = reopen(project);
  const member = saved.ui.components.find(component => component.id === source.id)!;
  assert.equal(convertUiControlToObject(project, main, member.id).id, root.id);
  assert.equal(member.objectId, root.id);
  assert.equal(member.style?.background, '#132226');
  assert.equal(member.style?.opacity, undefined);
  assert.equal(member.style?.playerOpacity, undefined);
  assert.deepEqual(root.style, { opacity: .6, playerOpacity: true });
  assert.deepEqual(root.visibleWhen, source.visibleWhen);
  assert.equal(saved.ui.components.find(component => component.id === caption.id)?.parentId, root.id);
  assert.deepEqual(saved.ui.instances?.[0].hiddenComponentIds, [root.id]);
  assert.deepEqual(effectiveUiComponents({ ...saved.ui, activeInstanceId: 'hidden' }).map(component => component.id), [neighbor.id]);
  const newRows = resolveUiHierarchy(saved.ui.components, { viewport: saved, playerOpacity: .5 }).filter(row => row.component.id !== root.id);
  assert.deepEqual(newRows.map(row => row.component.id), oldRows.map(row => row.component.id));
  for (const [index, row] of newRows.entries()) {
    const old = oldRows[index];
    assert.deepEqual(row.geometry?.matrix, old.geometry?.matrix);
    assert.equal(row.component.style?.opacity, old.component.style?.opacity);
    assert.equal(row.visible, old.visible);
  }
  assert.equal(resolveUiHierarchy(saved.ui.components, { visible: component => component.id !== root.id }).find(row => row.component.id === caption.id)?.visible, false);
});

test('a legacy input keeps its parameter, native slot, functional opacity, and literal references after conversion', () => {
  const project = createProject();
  const source = panel('legacy_slider', { kind: 'preference', page: 'preferences', preference: 'musicVolume', nativeSlot: preferenceSliderSlot('musicVolume'), style: { opacity: .7 } });
  project.ui.components = [source];
  const graph = createBlueprintGraph('function', '读滑条');
  const read = blueprintNodeDefaults('getUiProperty');
  read.properties = { property: 'numberValue', componentId: source.id };
  graph.nodes.push(read);
  project.blueprints.push(graph);
  const root = convertUiControlToObject(project, settings, source.id), member = uiObjectMembers(project.ui.components, root.id)[0];
  assert.equal(member.id, source.id);
  assert.equal(member.preference, 'musicVolume');
  assert.ok(replacesPreferenceSlider(member, 'musicVolume'));
  assert.equal(member.style?.opacity, .7);
  assert.equal(root.style?.opacity, undefined);
  assert.equal(graph.nodes[1].properties.componentId, source.id);
  reopen(project);
});

test('conversion rejects layout parameter links, animated geometry, connected targets, and inherited child state before writing', () => {
  function rejects(setup: (project: Project, source: UiComponent) => void, reason: RegExp) {
    const project = createProject(), source = panel('legacy');
    project.ui.components = [source];
    setup(project, source);
    const before = structuredClone(project);
    assert.throws(() => convertUiControlToObject(project, main, source.id), reason);
    assert.deepEqual(project, before);
  }
  rejects((_project, source) => { source.propertyControls = { x: { mode: 'follow', parameterId: 'distance' } }; }, /对象属性已绑定/);
  rejects((project, source) => {
    project.ui.animations = [{ id: 'move', name: '移动', pageId: main, duration: 1, tracks: [{ id: 'track', componentId: source.id, property: 'x', keys: [{ id: 'key', time: 0, value: .1, easing: 'linear' }] }] }];
  }, /界面动画“移动”.*对象属性轨道/);
  rejects((project, source) => {
    const graph = createBlueprintGraph('function', '让控件移动');
    const target = blueprintNodeDefaults('literal'), move = blueprintNodeDefaults('setUiProperty');
    target.pins[0].dataType = 'component';
    target.properties.value = source.id;
    move.properties = { property: 'x', value: .5 };
    graph.nodes.push(target, move);
    assert.equal(connectBlueprintPins(graph, target.id, 'value', move.id, 'componentId'), undefined);
    project.blueprints.push(graph);
  }, /让控件移动.*位置、层级/);
  rejects((project, source) => {
    source.kind = 'button';
    source.skin = { hideText: true };
    project.ui.components.push(panel('label', { parentId: source.id, inheritState: true }));
  }, /交互状态/);
});

test('reference checks reach hidden and derived-only object members without counting internal ownership', () => {
  const project = createProject(), root = insertUiObject(project, main, 'image');
  project.ui.instances = [{ id: 'derived', name: '派生', components: [], hiddenComponentIds: [root.id] }, { id: 'nested', name: '再派生', baseUiId: 'derived', components: [] }];
  const extra = panel('derived_text', { kind: 'text', name: '派生标题', objectId: root.id, x: 0, y: 0, width: 1, height: 1 });
  project.ui.instances[1].components.push(extra);
  const graph = createBlueprintGraph('function', '读取派生标题'), read = blueprintNodeDefaults('getUiProperty');
  read.properties = { property: 'text', componentId: extra.id };
  graph.nodes.push(read);
  project.blueprints.push(graph);
  assert.match(uiObjectRemovalProblem(project, root.id) ?? '', /读取派生标题.*派生标题/);
  const before = structuredClone(project);
  assert.throws(() => removeUiObject(project, root.id), /读取派生标题.*派生标题/);
  assert.deepEqual(project, before);
  project.blueprints = [];
  project.ui.pageInterfaces = { [main]: { version: 1, outputs: [], inputs: [{ id: 'title', name: '标题', direction: 'input', dataType: 'component', defaultValue: extra.id, required: false }] } };
  assert.match(uiObjectRemovalProblem(project, root.id) ?? '', /页面接口.*派生标题/);
  delete project.ui.pageInterfaces;
  assert.equal(uiObjectsRemovalProblem(project, [root.id, extra.id]), undefined);
  removeUiObject(project, root.id);
  const saved = reopen(project);
  assert.deepEqual(saved.ui.components, []);
  assert.deepEqual(saved.ui.instances?.[0].hiddenComponentIds, []);
  assert.deepEqual(saved.ui.instances?.[1].components, []);
});

test('object deletion identifies a stage viewport reference by name', () => {
  const project = createProject(), root = insertUiObject(project, 'ui:say');
  project.ui.pages = { say: { stageViewport: { x: 0, y: 0, width: 1, height: 1, fit: 'contain', objectId: root.id } } };
  assert.match(uiObjectRemovalProblem(project, root.id) ?? '', /演出区域仍引用/);
});

test('component removal rejects live references atomically and the last inherited or local removal keeps the host', () => {
  const project = createProject(), root = insertUiObject(project, main);
  const title = addUiObjectComponent(project, main, root.id, 'text', { name: '标题' });
  project.ui.animations = [{ id: 'glow', name: '淡入', pageId: main, duration: 1, tracks: [{ id: 'track', componentId: title.id, property: 'opacity', keys: [{ id: 'key', time: 0, value: 0, easing: 'linear' }] }] }];
  const before = structuredClone(project);
  assert.throws(() => removeUiObjectComponent(project, main, title.id), /界面动画“淡入”.*标题/);
  assert.deepEqual(project, before);
  delete project.ui.animations;

  project.ui.instances = [{ id: 'layout', name: '派生', components: [] }];
  project.ui.activeInstanceId = 'layout';
  removeUiObjectComponent(project, main, title.id);
  assert.deepEqual(effectiveUiComponents(project.ui).map(component => component.id), [root.id]);
  assert.deepEqual(project.ui.instances[0].hiddenComponentIds, [title.id]);
  assert.equal(uiObjectMembers(project.ui.components, root.id).length, 1);
  delete project.ui.activeInstanceId;
  removeUiObjectComponent(project, main, title.id);
  assert.deepEqual(reopen(project).ui.components, [root]);
  assert.deepEqual(project.ui.instances[0].hiddenComponentIds, []);
});

test('member sorting follows paint order, preserves the button host, and respects object locks and inheritance', () => {
  const project = createProject(), root = insertUiObject(project, main);
  const button = addUiObjectComponent(project, main, root.id, 'button');
  const text = addUiObjectComponent(project, main, root.id, 'text');
  const image = addUiObjectComponent(project, main, root.id, 'image');
  const before = [button.id, text.id, image.id];
  assert.deepEqual(uiObjectMembers(project.ui.components, root.id).map(item => item.id), before);
  assert.equal(moveUiObjectComponent(project, main, button.id, 1), false);
  assert.equal(moveUiObjectComponent(project, main, text.id, -1), false);

  root.editor = { locked: true };
  assert.throws(() => assertUnlocked(templatePage(project, main)!, text), /解锁/);
  assert.throws(() => moveUiObjectComponent(project, main, text.id, 1), /解锁/);
  delete root.editor;
  project.ui.instances = [{ id: 'variant', name: '派生', components: [] }];
  project.ui.activeInstanceId = 'variant';
  assert.equal(moveUiObjectComponent(project, main, text.id, 1), true);
  const saved = reopen(project), effective = effectiveUiComponents(saved.ui);
  assert.deepEqual(uiObjectMembers(saved.ui.components, root.id).map(item => item.id), before);
  assert.deepEqual(uiObjectMembers(effective, root.id).map(item => item.id), [button.id, image.id, text.id]);
  assert.deepEqual(uiPaintOrder(effective).map(item => item.id), [root.id, button.id, image.id, text.id]);
});
