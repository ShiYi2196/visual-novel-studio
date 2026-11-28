import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledUiObjectId, migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, projectSchema, uiPrefabInternalIds, type BlueprintNode, type UiComponent, type UiPrefab } from '../src/core/model';
import { uiButtonBehaviorInstalled, uiButtonTooltipDefault } from '../src/core/ui-button-behavior-state';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiPaintOrder } from '../src/core/ui-hierarchy';

function control(id: string, kind: UiComponent['kind'], data: Partial<UiComponent> = {}): UiComponent {
  return { id, kind, page: 'main', x: .2, y: .1, width: .6, height: .25, text: '', ...data };
}

function targets(components: UiComponent[], id: string) {
  const primary = components.find(component => component.id === id)!;
  const owner = components.find(component => component.id === primary.objectId)!;
  const members = components.filter(component => component.objectId === owner.id);
  return { primary, owner, members, find: (kind: UiComponent['kind']) => members.find(member => member.kind === kind)! };
}

function propertyNode(type: BlueprintNode['type'], receiver: string, property: string) {
  const node = blueprintNodeDefaults(type);
  Object.assign(node.properties, { componentId: receiver, property });
  node.pins.find(pin => pin.id === 'componentId')!.defaultValue = receiver;
  return node;
}

test('published buttons separate authored visuals, titles, state images and click behavior without changing the source', () => {
  const project = createProject(), follow = { mode: 'follow' as const, parameterId: 'caption_variable' };
  const button = control('begin', 'button', { name: '开始游戏对象', text: '开始', action: 'start', width: .8,
    style: { background: '#334455', hoverBackground: '#667788', textColor: '#eeddcc', fontSize: 36, opacity: .75, radius: 5 },
    skin: { hover: 'hover_picture', pressed: 'pressed_picture', fit: 'contain' }, propertyControls: { x: follow, background: follow, text: follow },
    layout: { version: 1, rotation: 4 }, editor: { listOrder: 8, locked: true }, shortcut: 'K_s', clickSoundId: null });
  project.ui.components = [button, control('badge', 'image', { parentId: button.id, childLayer: 'foreground' })];
  const before = structuredClone(project), migrated = migrateBundledUiObjects(project), parts = targets(migrated.ui.components, button.id);
  assert.deepEqual(project, before);
  assert.deepEqual(migrateBundledUiObjects(project), migrated);
  assert.deepEqual(migrateBundledUiObjects(migrated), migrated);
  assert.deepEqual(parts.members.map(item => item.kind), ['image', 'text', 'button']);
  assert.deepEqual(parts.owner, { id: parts.owner.id, page: 'main', kind: 'panel', name: button.name, text: '', objectRoot: true, x: .2, y: .1, width: .8, height: .25,
    layout: button.layout, editor: button.editor, style: { opacity: .75 }, propertyControls: { x: follow } });
  assert.deepEqual(parts.find('text').propertyControls, { text: follow });
  assert.deepEqual(parts.find('image').propertyControls, { background: follow });
  assert.deepEqual(parts.find('text').style, { textColor: '#eeddcc', fontSize: 36, align: 'center', textBox: 'caption' });
  assert.equal(parts.find('text').text, '开始');
  assert.equal(parts.find('image').style?.background, '#334455');
  assert.equal(parts.find('image').style?.hoverBackground, '#00000000');
  assert.equal(parts.find('image').style?.radius, 5);
  assert.deepEqual(parts.find('image').skin, { hover: 'hover_picture', pressed: 'pressed_picture' });
  assert.equal(parts.find('image').style?.imageFit, 'contain');
  assert.deepEqual([parts.primary.text, parts.primary.skin?.hideText, parts.primary.shortcut, parts.primary.clickSoundId, Object.hasOwn(parts.primary, 'hoverSoundId')], ['', true, 'K_s', null, false]);
  assert.equal(uiButtonBehaviorInstalled(parts.primary, 'tooltip'), uiButtonBehaviorInstalled(button, 'tooltip'));
  assert.equal(resolveUiControllerPage(migrated, migrated.ui.components, 'ui:main').components.find(component => component.id === button.id)!.action, 'start');
  assert.equal(targets(migrated.ui.components, 'badge').owner.parentId, parts.owner.id);
  const order = uiPaintOrder(migrated.ui.components).map(item => item.id);
  assert.ok(order.indexOf(parts.find('image').id) < order.indexOf(parts.find('text').id));
  assert.ok(order.indexOf(parts.find('text').id) < order.indexOf('badge'));
  assert.ok(parts.members.every(member => !member.layout && !member.parentId && member.x === 0 && member.y === 0 && member.width === 1 && member.height === 1));
  assert.ok(projectSchema.safeParse(migrated).success);
});

test('image-only buttons preserve state art and implicit hover descriptions, not an extra visible caption', () => {
  const project = createProject();
  const source = control('picture_only', 'button', { text: '退出', skin: { idle: 'idle_picture', pressed: 'pressed_picture', hideText: true } });
  project.ui.components = [source, control('tooltip', 'text', { page: 'say', text: '提示', binding: 'tooltip', skin: { idle: 'tooltip_frame' } })];
  project.ui.customPages = [{ id: 'info_page', name: '资料', modal: false, components: [control('info_picture', 'image', { page: 'custom' })] }];
  const result = migrateBundledUiObjects(project), parts = targets(result.ui.components, source.id);
  assert.deepEqual(parts.members.map(component => component.kind), ['image', 'button']);
  assert.equal(uiButtonTooltipDefault(parts.primary), uiButtonTooltipDefault(source));
  assert.equal(parts.find('image').assetId, 'idle_picture');
  assert.equal(parts.find('image').skin?.pressed, 'pressed_picture');
  assert.deepEqual(targets(result.ui.components, 'tooltip').members.map(component => component.kind), ['text']);
  assert.equal(targets(result.ui.components, 'tooltip').primary.skin?.idle, 'tooltip_frame');
  assert.ok(targets(result.ui.customPages[0].components, 'info_picture').owner.objectRoot);
});

test('scheme overrides share identities and hidden objects remove their members and child subtrees', () => {
  const project = createProject(), button = control('entry', 'button', { text: '白天', style: { background: '#445566' } });
  project.ui.components = [button, control('hint', 'text', { parentId: button.id })];
  project.ui.instances = [{ id: 'night', name: '夜晚', components: [{ ...button, text: '夜晚', x: .3, skin: { idle: 'night_picture' } }] },
    { id: 'no_entry', name: '隐藏', baseUiId: 'night', components: [], hiddenComponentIds: [button.id] }];
  const result = migrateBundledUiObjects(project), base = targets(result.ui.components, button.id), variant = targets(effectiveUiComponents({ ...result.ui, activeInstanceId: 'night' }), button.id);
  assert.deepEqual(base.members.map(member => member.id), variant.members.map(member => member.id));
  assert.deepEqual([base.owner.id, base.find('text').text, variant.find('text').text, variant.find('image').assetId, variant.owner.x], [variant.owner.id, '白天', '夜晚', 'night_picture', .3]);
  assert.deepEqual(result.ui.instances![1].hiddenComponentIds, [base.owner.id]);
  assert.deepEqual(effectiveUiComponents({ ...result.ui, activeInstanceId: 'no_entry' }), []);
});

test('authored property and animation targets are redirected by capability, event identity stays stable', () => {
  const project = createProject();
  project.ui.components = [control('actor', 'button', { text: '角色', skin: { idle: 'portrait' } })];
  const graph = createBlueprintGraph('function', '属性');
  graph.nodes = [propertyNode('getUiDefault', 'actor', 'width'), propertyNode('setUiProperty', 'actor', 'text'), propertyNode('resetUiProperty', 'actor', 'background'),
    propertyNode('getUiProperty', 'actor', 'idleImage'), propertyNode('getUiProperty', 'actor', 'pressed')];
  project.blueprints.push(graph);
  project.ui.animations = [{ id: 'move', name: '移入', pageId: 'ui:main', duration: 1, tracks: [{ id: 'offset', componentId: 'actor', property: 'x', keys: [{ id: 'point', time: 0, value: .4, easing: 'linear' }] }] }];
  const result = migrateBundledUiObjects(project), parts = targets(result.ui.components, 'actor');
  const nodes = result.blueprints.find(item => item.id === graph.id)!.nodes;
  const wanted = [parts.owner.id, parts.find('text').id, parts.find('image').id, parts.find('image').id, parts.primary.id];
  assert.deepEqual(nodes.map(node => node.properties.componentId), wanted);
  assert.deepEqual(nodes.map(node => node.pins.find(pin => pin.id === 'componentId')?.defaultValue), wanted);
  assert.deepEqual(nodes.map(node => node.properties.property), ['width', 'text', 'background', 'image', 'pressed']);
  assert.deepEqual(result.ui.animations![0].tracks[0], { ...project.ui.animations[0].tracks[0], componentId: parts.owner.id });
});

test('prefab definition, baseline and placed overrides keep complete and unambiguous ID mappings', () => {
  const project = createProject(), source = control('caption', 'text', { text: '默认内容' });
  const prefab: UiPrefab = { id: 'title_prefab', name: '标题', version: 1, revision: 1, rootId: source.id,
    components: [source], graphs: [], animations: [], bindings: [], exposed: [{ id: 'label', name: '内容', componentId: source.id, path: 'text' }, { id: 'placement', name: '位置', componentId: source.id, path: 'x' }] };
  project.ui.components = [{ ...source, id: 'placed_caption', text: '本实例覆写' }];
  project.ui.prefabs = [prefab]; project.ui.prefabInstances = [{ id: 'placed', prefabId: prefab.id, pageId: 'ui:main', rootId: 'placed_caption', ids: { caption: 'placed_caption' }, baseline: structuredClone(prefab), bindings: {} }];
  const result = migrateBundledUiObjects(project), instance = result.ui.prefabInstances![0], converted = result.ui.prefabs![0], placed = targets(result.ui.components, 'placed_caption');
  assert.deepEqual(converted, instance.baseline);
  assert.equal(converted.revision, 2);
  assert.equal(instance.ids[converted.rootId], placed.owner.id);
  assert.equal(instance.ids.caption, placed.primary.id);
  assert.deepEqual(converted.exposed.map(field => field.componentId), [source.id, converted.rootId]);
  assert.deepEqual(Object.keys(instance.ids).sort(), uiPrefabInternalIds(converted).sort());
  assert.equal(placed.primary.text, '本实例覆写');
  assert.equal(converted.components.find(item => item.id === source.id)?.text, '默认内容');
  assert.ok(projectSchema.safeParse(result).success);
  assert.deepEqual(migrateBundledUiObjects(result), result);
});

test('collision-safe identities have fixed size and impossible cross-component atomic writes stop publication', () => {
  const long = 'a'.repeat(64), first = bundledUiObjectId(long, 'owner'), second = bundledUiObjectId(long, 'owner', new Set([first]));
  assert.equal(first.length, 64); assert.match(second, /^[a-z][a-z0-9_]{0,63}$/); assert.notEqual(first, second);
  const project = createProject(); project.ui.components = [control('button', 'button'), control('button_owner', 'image')];
  const converted = migrateBundledUiObjects(project);
  assert.notEqual(targets(converted.ui.components, 'button').owner.id, 'button_owner');
  const graph = createBlueprintGraph('function', '联动');
  const node = propertyNode('setUiProperty', 'button', 'width');
  node.properties.propertyBatchVersion = 1;
  node.properties.propertyWrites = JSON.stringify(['x', 'text'].map((property, index) => ({ id: index ? 'value_label' : 'value', property, writeMode: 'override' })));
  graph.nodes = [node]; project.blueprints = [graph];
  const before = structuredClone(project);
  assert.throws(() => migrateBundledUiObjects(project), /联动.*原子操作/);
  assert.deepEqual(project, before);
});

test('one skinned prefab override preserves optional member identity without changing what other instances draw', () => {
  const project = createProject(), original = control('button_part', 'button', { text: '普通标题' });
  const prefab: UiPrefab = { id: 'button_prefab', name: '操作', version: 1, revision: 1, rootId: original.id, components: [original], graphs: [], animations: [], bindings: [], exposed: [] };
  project.ui.prefabs = [prefab];
  project.ui.components = [{ ...original, id: 'plain' }, { ...original, id: 'skinned', text: '图按钮提示', skin: { idle: 'icon', hideText: true } }];
  project.ui.prefabInstances = project.ui.components.map(component => ({ id: `${component.id}_instance`, prefabId: prefab.id, pageId: 'ui:main', rootId: component.id,
    ids: { button_part: component.id }, baseline: structuredClone(prefab), bindings: {} }));
  const migrated = migrateBundledUiObjects(project), plain = targets(migrated.ui.components, 'plain'), skinned = targets(migrated.ui.components, 'skinned');
  assert.equal(plain.find('image').assetId, undefined);
  assert.equal(plain.find('text').style?.opacity, undefined);
  assert.equal(skinned.find('image').assetId, 'icon');
  assert.equal(skinned.find('text').style?.opacity, 0);
  assert.equal(skinned.primary.tooltip, '图按钮提示');
  for (const instance of migrated.ui.prefabInstances!) {
    assert.deepEqual(instance.baseline, migrated.ui.prefabs![0]);
    assert.deepEqual(Object.keys(instance.ids).sort(), uiPrefabInternalIds(instance.baseline).sort());
  }
  assert.ok(projectSchema.safeParse(migrated).success);
});
