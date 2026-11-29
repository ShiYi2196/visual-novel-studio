import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { planExtension } from '../src/core/extensions';
import { createProject, effectiveUiComponents, projectSchema, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { dialogueIndicatorSetting, pageAudioSetting, pageSoundSetting, uiTitleBackgroundSlot } from '../src/core/ui-page-media';
import { bundledUiObjectId, inspectLegacyUiMigration, migrateLegacyUiProject } from '../src/core/ui-project-migration';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { expectCandidate, packageSource, pageProject, sayControls, sayPage } from './helpers/extension-packages';

function control(id: string, kind: UiComponent['kind'], data: Partial<UiComponent> = {}): UiComponent {
  return { id, kind, page: 'main', x: .12, y: .16, width: .4, height: .15, text: '', ...data };
}

function oldWork() {
  const project = createProject('港口来信');
  project.assets = [
    ...['harbor', 'stamp', 'stamp_hover', 'stamp_pressed', 'stamp_selected', 'stamp_disabled', 'continue_mark'].map(id => ({ id, name: id, kind: 'image' as const, path: `assets/${id}.png` })),
    ...['theme', 'rollover', 'press'].map(id => ({ id, name: id, kind: 'audio' as const, path: `assets/${id}.ogg` })),
  ];
  project.variables.push({ id: 'unsealed', name: '已拆封', type: 'boolean', initial: true, persistent: false }, { id: 'caption', name: '菜单文字', type: 'string', initial: '启程', persistent: false });
  const condition = { kind: 'compare', variableId: 'unsealed', operator: 'eq', value: true } as const;
  const callback = createBlueprintGraph('function', '按钮声音回调');
  const events = createBlueprintGraph('ui', '标题按钮事件');
  events.uiPageId = 'ui:main'; events.uiInstanceId = 'base';
  const click = blueprintNodeDefaults('eventClick'), write = blueprintNodeDefaults('setUiProperty');
  click.properties.componentId = 'enter_game';
  Object.assign(write.properties, { componentId: 'enter_game', property: 'text', value: '已登船' });
  write.pins.find(pin => pin.id === 'componentId')!.defaultValue = 'enter_game';
  Object.assign(write.pins.find(pin => pin.id === 'value')!, { dataType: 'string', defaultValue: '已登船' });
  events.nodes = [click, write];
  assert.equal(connectBlueprintPins(events, click.id, 'exec', write.id, 'exec_in'), undefined);
  project.blueprints.push(callback, events);
  project.ui.components = [control('menu_frame', 'panel', { layer: -3, layout: { version: 1, rotation: 3 } }),
    control('enter_game', 'button', { name: '主菜单入口', text: '启程', action: 'start', parentId: 'menu_frame', childLayer: 'foreground',
      assetId: 'stamp', style: { opacity: .86, fontSize: 32, background: '#294557' },
      skin: { hover: 'stamp_hover', pressed: 'stamp_pressed', selected: 'stamp_selected', disabled: 'stamp_disabled', fit: 'contain' },
      events: { onClick: callback.id }, hoverSoundId: null, clickSoundId: 'press', enabledWhen: condition, selectedWhen: condition, visibleWhen: condition,
      propertyControls: { text: { mode: 'follow', parameterId: 'caption' } } }),
    control('speaker_text', 'text', { page: 'say', binding: 'speaker' }), control('line_text', 'text', { page: 'say', binding: 'dialogue' }),
    ...Array.from({ length: 106 }, (_, index) => control(`label_${index}`, 'text', { text: `港口 ${index}`, page: 'history' })),
  ];
  project.ui.customPages = [{ id: 'address_book', name: '通讯录', modal: false, components: [control('letter', 'image', { page: 'custom', assetId: 'stamp' })] }];
  project.ui.animations = [{ id: 'arrive', name: '菜单滑入', pageId: 'ui:main', duration: 1, tracks: [{ id: 'slide', componentId: 'enter_game', property: 'x', keys: [{ id: 'start_slide', time: 0, easing: 'linear', value: .12 }] }] }];
  Object.assign(project.ui, { menuBackgroundId: 'harbor', menuMusicId: 'theme', menuMusicFade: .7, continueIndicatorId: 'continue_mark', continueIndicatorWidth: 26, hoverSoundId: 'rollover', clickSoundId: 'press' });
  return project;
}

function allComponents(project: Project) { return [...project.ui.components, ...project.ui.customPages.flatMap(page => page.components)]; }
const media = { includePageMedia: true };

test('预览只读、按页准确计数；每次迁移的计划和确定性结果一致', () => {
  const project = oldWork(), before = structuredClone(project);
  const plan = inspectLegacyUiMigration(project, media);
  assert.deepEqual(project, before);
  assert.deepEqual([plan.legacyCount, plan.buttonSplitCount, plan.controlCount, plan.remappedAnimations, plan.remappedBlueprints, plan.canApply], [111, 1, 110, 1, 1, true]);
  assert.deepEqual(plan.skipped, []);
  assert.deepEqual(Object.fromEntries(plan.pages.map(page => [page.pageId, page.legacyCount])), { 'ui:main': 2, 'ui:say': 2, 'ui:history': 106, address_book: 1 });
  assert.deepEqual(plan.legacyMediaItems.map(item => item.kind).sort(), ['audio', 'background', 'indicator', 'sound']);
  const result = migrateLegacyUiProject(project, media);
  assert.deepEqual(result.summary, plan); assert.deepEqual(migrateLegacyUiProject(project, media), result); assert.deepEqual(project, before);
});

test('只迁移当前页：页面之外的控件、全局媒体和事件引用保持原样', () => {
  const project = oldWork();
  const result = migrateLegacyUiProject(project, { ...media, scope: { pageId: 'ui:say' } });
  assert.equal(result.summary.legacyCount, 2);
  assert.deepEqual(result.summary.legacyMediaItems.map(item => item.kind), ['indicator']);
  assert.deepEqual(result.project.ui.components.filter(component => component.page !== 'say'), project.ui.components.filter(component => component.page !== 'say'));
  assert.deepEqual(result.project.ui.customPages, project.ui.customPages); assert.deepEqual(result.project.blueprints, project.blueprints);
  assert.equal(result.project.ui.menuMusicId, project.ui.menuMusicId); assert.equal(result.project.ui.menuBackgroundId, project.ui.menuBackgroundId);
  assert.deepEqual(result.project.ui.animations, project.ui.animations);
  const custom = migrateLegacyUiProject(project, { scope: { pageId: 'address_book' } });
  assert.deepEqual(custom.project.ui.components, project.ui.components); assert.equal(custom.summary.legacyCount, 1);
  assert.ok(custom.project.ui.customPages[0].components.find(component => component.id === 'letter')?.objectId);
});

test('整个作品拆分图文、层级、状态和接线；工程解析、静态诊断及编译无错误，再次迁移不产生修改', () => {
  const source = oldWork(), { project } = migrateLegacyUiProject(source, media);
  const all = allComponents(project), original = source.ui.components.find(component => component.id === 'enter_game')!;
  const primary = all.find(component => component.id === original.id)!, owner = all.find(component => component.id === primary.objectId)!;
  const members = all.filter(component => component.objectId === owner.id), image = members.find(component => component.kind === 'image')!, text = members.find(component => component.kind === 'text')!;
  assert.ok(all.every(component => component.objectRoot || component.objectId)); assert.ok(all.every(component => component.kind !== 'text' || !component.binding));
  assert.equal(new Set(all.map(component => component.id)).size, all.length);
  assert.deepEqual(project.assets, source.assets); assert.equal(owner.parentId, all.find(component => component.id === 'menu_frame')!.objectId);
  const resolvedAction = resolveUiControllerPage(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main').components.find(component => component.id === primary.id)?.action;
  assert.deepEqual([owner.visibleWhen, primary.enabledWhen, primary.selectedWhen, resolvedAction, primary.events, primary.hoverSoundId, primary.clickSoundId],
    [original.visibleWhen, original.enabledWhen, original.selectedWhen, original.action, original.events, null, 'press']);
  assert.deepEqual([owner.style?.opacity, text.text, text.style?.fontSize, text.propertyControls, image.assetId, image.style?.imageFit], [.86, '启程', 32, original.propertyControls, 'stamp', 'contain']);
  assert.deepEqual(image.skin, { hover: 'stamp_hover', pressed: 'stamp_pressed', selected: 'stamp_selected', disabled: 'stamp_disabled' });
  assert.equal(project.ui.animations![0].tracks[0].componentId, owner.id);
  const [click, write] = project.blueprints.find(graph => graph.uiPageId === 'ui:main')!.nodes;
  assert.equal(click.properties.componentId, primary.id); assert.equal(write.properties.componentId, text.id); assert.equal(write.pins.find(pin => pin.id === 'componentId')!.defaultValue, text.id);
  const say = resolveUiControllerPage(project, all.filter(component => component.page === 'say'), 'ui:say');
  assert.deepEqual(say.problems, []); assert.deepEqual(say.components.filter(component => component.binding).map(component => component.binding), ['speaker', 'dialogue']);
  assert.deepEqual(dialogueIndicatorSetting(project), { version: 1, targetId: 'line_text', assetId: 'continue_mark', width: 26 });
  assert.deepEqual(pageAudioSetting(project, 'ui:main')!.setting, pageAudioSetting(source, 'ui:main')!.setting);
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), pageSoundSetting(source, 'ui:main')); assert.deepEqual(pageSoundSetting(project, 'address_book'), pageSoundSetting(source, 'address_book'));
  const background = all.find(component => component.nativeSlot === uiTitleBackgroundSlot)!;
  const frame = all.find(component => component.id === background.objectId)!;
  assert.deepEqual([frame.name, frame.x, frame.y, frame.width, frame.height, background.assetId], ['标题背景', 0, 0, 1, 1, 'harbor']); assert.ok(frame.layer! < -3);
  for (const field of ['menuMusicId', 'menuMusicFade', 'continueIndicatorId', 'continueIndicatorWidth', 'menuBackgroundId']) assert.ok(!Object.hasOwn(project.ui, field));
  assert.equal(project.schemaVersion, 21);
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(compileProject(parsed).diagnostics.filter(issue => issue.severity === 'error'), []);
  const again = migrateLegacyUiProject(project, media); assert.equal(again.summary.legacyCount, 0); assert.equal(again.summary.canApply, false); assert.deepEqual(again.project, project);
});

test('旧按钮的停用、隐藏与对应属性关联归属对象根；独立的交互禁用留在点击组件', () => {
  const project = createProject('旧按钮开关');
  project.variables.push({ id: 'button_active', name: '启用入口', type: 'boolean', initial: false, persistent: false },
    { id: 'button_visible', name: '显示入口', type: 'boolean', initial: true, persistent: false });
  const enabledWhen = { kind: 'compare', variableId: 'button_visible', operator: 'eq', value: true } as const;
  const original = control('entrance', 'button', { text: '启程', action: 'start', active: false, visible: false, disabled: true, enabledWhen,
    propertyControls: { active: { mode: 'follow', parameterId: 'button_active' }, visible: { mode: 'follow', parameterId: 'button_visible' } } });
  project.ui.components.push(original);
  const result = migrateLegacyUiProject(project);
  assert.deepEqual(result.summary.skipped, []);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(result.project)));
  const interaction = reopened.ui.components.find(component => component.id === original.id)!;
  const root = reopened.ui.components.find(component => component.id === interaction.objectId)!;
  assert.equal(root.objectRoot, true);
  assert.deepEqual([root.active, root.visible, root.propertyControls], [false, false, original.propertyControls]);
  assert.deepEqual([root.disabled, root.enabledWhen, interaction.disabled, interaction.enabledWhen], [undefined, undefined, true, enabledWhen]);
  const members = reopened.ui.components.filter(component => component.objectId === root.id);
  assert.deepEqual(members.map(component => component.kind).sort(), ['button', 'image', 'text']);
  assert.ok(members.every(component => component.active === undefined && component.visible === undefined && !component.propertyControls?.active && !component.propertyControls?.visible));
});

test('模板、旧部件和重复行连同父子关系原样保留，不阻塞独立控件', () => {
  const project = createProject();
  project.ui.components = [control('container', 'panel'), control('template_button', 'button', { template: { kind: 'imageButton' }, parentId: 'container' }),
    control('template_title', 'text', { templatePart: 'title', parentId: 'template_button' }), control('rows', 'panel', { repeat: { source: 'history' } }), control('row_title', 'text', { parentId: 'rows' }), control('free', 'image', { parentId: 'container' })];
  const click = blueprintNodeDefaults('eventClick'); click.properties.componentId = 'template_button';
  const graph = createBlueprintGraph('ui', '模板点击'); graph.nodes = [click]; project.blueprints.push(graph);
  const before = structuredClone(project), result = migrateLegacyUiProject(project);
  assert.deepEqual(project, before); assert.equal(result.summary.skipped.length, 5); assert.equal(result.summary.controlCount, 1);
  assert.match(result.summary.skipped.find(item => item.componentId === 'template_title')!.reason, /模板/);
  for (const component of project.ui.components.slice(0, -1)) assert.deepEqual(result.project.ui.components.find(item => item.id === component.id), component);
  const freeOwner = result.project.ui.components.find(component => component.id === 'free')!.objectId;
  assert.equal(result.project.ui.components.find(component => component.id === freeOwner)!.parentId, 'container');
  assert.deepEqual(result.project.blueprints, project.blueprints); assert.throws(() => migrateLegacyUiProject(project, { skipUnsupported: false }), /未迁移作品/);
  assert.equal(inspectLegacyUiMigration(result.project).canApply, false);
});

test('基础与派生共用新编号；遮蔽整棵对象树，不覆盖派生音乐或背景', () => {
  const project = oldWork(), button = project.ui.components[1];
  project.ui.instances = [{ id: 'night', name: '夜航', components: [{ ...button, text: '夜航' }], parameters: { menuMusicId: 'press', menuBackgroundId: 'stamp' } },
    { id: 'quiet', baseUiId: 'night', name: '隐藏入口', hiddenComponentIds: [button.id], components: [] }];
  const result = migrateLegacyUiProject(project, media), owner = result.project.ui.components.find(component => component.id === button.id)!.objectId;
  assert.ok(owner); assert.equal(result.project.ui.instances![0].components.find(component => component.id === button.id)!.objectId, owner);
  assert.equal(result.project.ui.instances![0].components.find(component => component.kind === 'text')!.text, '夜航');
  assert.deepEqual(result.project.ui.instances![1].hiddenComponentIds, [owner]);
  assert.ok(!effectiveUiComponents({ ...result.project.ui, activeInstanceId: 'quiet' }).some(component => component.id === owner || component.objectId === owner));
  assert.equal(result.project.ui.menuBackgroundId, 'harbor'); assert.equal(result.project.ui.menuMusicId, 'theme');
  assert.ok(!result.summary.legacyMediaItems.some(item => item.kind === 'audio' || item.kind === 'background'));
});

test('预制体定义、实例基准、公开字段和本地覆盖同步拆分', () => {
  const project = createProject(), source = control('label', 'text', { text: '默认文字' });
  const prefab: UiPrefab = { id: 'caption_prefab', name: '标签', version: 1, revision: 1, rootId: source.id, components: [source], graphs: [], animations: [], bindings: [],
    exposed: [{ id: 'position', name: '位置', componentId: source.id, path: 'x' }, { id: 'caption', name: '文字', componentId: source.id, path: 'text' }] };
  project.ui.components = [{ ...source, id: 'placed', text: '本地改稿' }]; project.ui.prefabs = [prefab];
  project.ui.prefabInstances = [{ id: 'placement', prefabId: prefab.id, rootId: 'placed', ids: { label: 'placed' }, pageId: 'ui:main', bindings: {}, baseline: structuredClone(prefab) }];
  const { project: migrated, summary } = migrateLegacyUiProject(project);
  assert.deepEqual(summary.skipped, []);
  const definition = migrated.ui.prefabs![0], instance = migrated.ui.prefabInstances![0];
  assert.deepEqual(instance.baseline, definition); assert.equal(instance.ids[definition.rootId], instance.rootId);
  assert.deepEqual(definition.exposed.map(field => field.componentId), [definition.rootId, 'label']);
  assert.equal(migrated.ui.components.find(component => component.id === 'placed')!.text, '本地改稿'); projectSchema.parse(migrated);
  const library = createProject(); library.ui.prefabs = [prefab];
  assert.equal(inspectLegacyUiMigration(library, { scope: { pageId: 'ui:main' } }).canApply, false);
  const converted = migrateLegacyUiProject(library);
  assert.equal(converted.summary.legacyCount, 1); assert.deepEqual(converted.project.ui.prefabs![0], definition);
  assert.equal(inspectLegacyUiMigration(converted.project).canApply, false);
});

test('保留长编号发布时的散列结果，避开已占用编号；空项目不升格式', () => {
  const longId = 'a'.repeat(64), suffix = '_owner_' + createHash('sha256').update(`${longId}:owner:0`).digest('hex').slice(0, 12);
  const first = bundledUiObjectId(longId, 'owner'); assert.equal(first, longId.slice(0, 64 - suffix.length) + suffix);
  const second = bundledUiObjectId(longId, 'owner', new Set([first])); assert.notEqual(second, first); assert.match(second, /^[a-z][a-z0-9_]{0,63}$/);
  assert.match(bundledUiObjectId('旧编号', 'owner'), /^[a-z][a-z0-9_]{0,63}$/);
  const empty = createProject(), result = migrateLegacyUiProject(empty, media);
  assert.equal(result.summary.canApply, false); assert.equal(result.project.schemaVersion, 1); assert.notEqual(result.project, empty); assert.deepEqual(result.project, empty);
});

test('演出区域改接布局对象；已有文字接线不会被迁移重复添加', () => {
  const project = createProject();
  project.ui.components = [control('stage', 'panel', { page: 'say' }), control('body', 'text', { page: 'say', binding: 'dialogue' }),
    control('existing_logic', 'panel', { page: 'say', objectRoot: true, controller: { version: 1, routes: [{ kind: 'text', targetId: 'body', binding: 'dialogue' }] } })];
  project.ui.pages = { say: { stageViewport: { objectId: 'stage', x: 0, y: 0, width: 1, height: 1, fit: 'contain' } } };
  const result = migrateLegacyUiProject(project), components = result.project.ui.components;
  assert.equal(result.summary.skipped.length, 0);
  assert.equal(result.project.ui.pages!.say!.stageViewport!.objectId, components.find(component => component.id === 'stage')!.objectId);
  assert.equal(components.flatMap(component => component.controller?.routes ?? []).filter(route => route.kind === 'text').length, 1);
  const resolved = resolveUiControllerPage(result.project, components, 'ui:say');
  assert.deepEqual(resolved.problems, []); assert.equal(resolved.components.find(component => component.id === 'body')!.binding, 'dialogue');
});

test('不改写跨组件的原子操作，也不阻塞没有被引用的其他控件', () => {
  const project = createProject(); project.ui.components = [control('atomic', 'button', { text: '保持' }), control('independent', 'panel')];
  const graph = createBlueprintGraph('ui', '一起更新文字和位置'), node = blueprintNodeDefaults('setUiProperty');
  node.properties.componentId = 'atomic'; node.properties.propertyBatchVersion = 1;
  node.properties.propertyWrites = JSON.stringify([{ id: 'value', property: 'x', writeMode: 'override' }, { id: 'value_caption', property: 'text', writeMode: 'override' }]);
  graph.nodes.push(node); project.blueprints.push(graph);
  const result = migrateLegacyUiProject(project);
  assert.match(result.summary.skipped[0].reason, /原子/); assert.deepEqual(result.project.blueprints, project.blueprints);
  assert.equal(result.project.ui.components.find(component => component.id === 'atomic')!.objectId, undefined);
  assert.ok(result.project.ui.components.find(component => component.id === 'independent')!.objectId);
});

function literalComponentTarget(id: string) {
  const literal = blueprintNodeDefaults('literal');
  literal.properties.value = id;
  literal.pins[0].dataType = 'component';
  return literal;
}

test('直接连接的固定组件目标不是动态地址；保留所有连线并一次改写到布局对象', () => {
  const project = createProject();
  project.ui.components = [control('title_animation', 'image'), control('other', 'button')];
  const graph = createBlueprintGraph('ui', '切换标题动画'); graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  const literal = literalComponentTarget('title_animation'), read = blueprintNodeDefaults('getUiProperty'), write = blueprintNodeDefaults('setUiProperty');
  graph.nodes.push(literal, read, write); project.blueprints.push(graph);
  for (const node of [read, write]) assert.equal(connectBlueprintPins(graph, literal.id, 'value', node.id, 'componentId'), undefined);
  const before = structuredClone(project), result = migrateLegacyUiProject(project, { skipUnsupported: false });
  assert.deepEqual(project, before);
  assert.deepEqual(result.summary.skipped, []); assert.equal(result.summary.remappedBlueprints, 1);
  const migrated = result.project.blueprints[0];
  assert.deepEqual(migrated.links, graph.links);
  assert.deepEqual(migrated.nodes.filter(node => node.id !== literal.id), graph.nodes.filter(node => node.id !== literal.id));
  assert.equal(migrated.nodes.find(node => node.id === literal.id)!.properties.value, result.project.ui.components.find(component => component.id === 'title_animation')!.objectId);
});

test('固定组件值的所有用途必须能共用接收端；冲突时只跳过被引用控件', () => {
  const project = createProject();
  project.ui.components = [control('title_button', 'button', { text: '继续' }), control('other', 'image')];
  const graph = createBlueprintGraph('ui', '修改按钮'); graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  const literal = literalComponentTarget('title_button'), visibility = blueprintNodeDefaults('getUiProperty'), caption = blueprintNodeDefaults('getUiProperty');
  caption.properties.property = 'text'; caption.pins.find(pin => pin.id === 'value')!.dataType = 'string';
  graph.nodes.push(literal, visibility, caption); project.blueprints.push(graph);
  for (const node of [visibility, caption]) assert.equal(connectBlueprintPins(graph, literal.id, 'value', node.id, 'componentId'), undefined);
  const result = migrateLegacyUiProject(project);
  assert.deepEqual(result.summary.skipped.map(item => item.componentId), ['title_button']);
  assert.match(result.summary.skipped[0].reason, /不同的接收端/);
  assert.deepEqual(result.project.blueprints, project.blueprints);
  assert.ok(result.project.ui.components.find(component => component.id === 'other')!.objectId);
});

test('无法证明固定目标的组件连线仍保留原控件与图', () => {
  const project = createProject();
  project.ui.components = [control('first', 'image'), control('second', 'image'), control('settings', 'image', { page: 'preferences' })];
  const graph = createBlueprintGraph('ui', '按条件切换设置'); graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  const select = blueprintNodeDefaults('select'), read = blueprintNodeDefaults('getUiProperty');
  select.pins.find(pin => pin.id === 'result')!.dataType = 'component';
  graph.nodes.push(select, read); project.blueprints.push(graph);
  assert.equal(connectBlueprintPins(graph, select.id, 'result', read.id, 'componentId'), undefined);
  const result = migrateLegacyUiProject(project);
  assert.deepEqual(result.summary.skipped.map(item => item.componentId), ['first', 'second']);
  assert.ok(result.summary.skipped.every(item => item.reason.includes('动态选择')));
  assert.deepEqual(result.project.blueprints, project.blueprints);
  assert.ok(result.project.ui.components.find(component => component.id === 'settings')!.objectId);
});

test('没有对白接收端或已有页面音乐时，旧设置保留且不产生虚假升级', () => {
  const project = createProject(); project.schemaVersion = 20;
  project.assets = [{ id: 'original_music', kind: 'audio', name: '旧标题音乐', path: 'assets/old.ogg' }, { id: 'marker', kind: 'image', name: '原提示', path: 'assets/marker.png' }];
  Object.assign(project.ui, { menuMusicId: 'original_music', menuMusicFade: .9, continueIndicatorId: 'marker', continueIndicatorWidth: 23 });
  project.ui.components = [control('music_holder', 'panel', { objectRoot: true }), control('existing_music', 'panel', { objectId: 'music_holder', x: 0, y: 0, width: 1, height: 1,
    pageAudio: { version: 1, loop: false, volume: .7, fadeIn: .4, fadeOut: .8, onClose: 'stop' } })];
  const result = migrateLegacyUiProject(project, media);
  assert.equal(result.summary.canApply, false); assert.deepEqual(result.summary.legacyMediaItems, []); assert.deepEqual(result.project, project);
});

test('扩展托管页面、采用历史及基准保持不变，只迁移作者自己的页面', () => {
  const source = packageSource('test.legacy-ui', '1.0.0', pageProject(sayControls()), [sayPage()]), packageId = source.manifest.id;
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId }, source));
  const adopted = expectCandidate(planExtension(installed, { kind: 'adopt', packageId, resourceId: 'say_page' }));
  adopted.ui.components.push(control('own_label', 'text', { text: '作者标题' }));
  const original = structuredClone(adopted), result = migrateLegacyUiProject(adopted, media);
  assert.deepEqual(adopted, original); assert.deepEqual(result.project.extensions, original.extensions);
  assert.deepEqual(result.project.ui.components.filter(component => component.page === 'say'), original.ui.components.filter(component => component.page === 'say'));
  assert.ok(result.summary.skipped.some(item => item.pageId === 'ui:say' && item.reason.includes('扩展托管')));
  assert.ok(result.project.ui.components.find(component => component.id === 'own_label')?.objectId);
});
