import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, type UiComponent } from '../src/core/model';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../src/core/ui-builtin-components';
import { ensureUiClickPlan } from '../src/core/ui-click-steps-authoring';
import { uiEventObjectDirectory } from '../src/core/ui-event-objects';
import { buildUiObjectInventory, uiInventoryMatches, uiInventorySearchTerms, uiObjectControllerName, type UiObjectInventory } from '../src/core/ui-object-inventory';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';

function component(id: string, properties: Partial<UiComponent> = {}): UiComponent {
  return { id, page: 'say', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...properties };
}

const matches = (entry: UiObjectInventory, text: string) => uiInventoryMatches(entry, uiInventorySearchTerms(text));

test('层级的主名称属于对象，副行只列真实成员，保留重名数量、实例名称与类型', () => {
  const project = createProject('对象清单');
  const owner = component('owner', { objectRoot: true, name: '人物资料' });
  const text = component('first', { objectId: owner.id, kind: 'text', text: '正文不是组件名称' });
  const child = component('child', { objectRoot: true, parentId: owner.id, name: '资料子对象' });
  const components = [owner, text, { ...text, id: 'second' }, component('image', { kind: 'image', objectId: owner.id, name: '人物立绘' }),
    component('stage', { objectId: owner.id, stageDisplay: { version: 1, fit: 'cover' } }), component('click', { objectId: owner.id, kind: 'button', text: '' }),
    child, component('childtext', { objectId: child.id, kind: 'text', name: '子对象的副标题' }), component('other', { objectId: owner.id, page: 'main', name: '其他页内容' })];
  const before = structuredClone(components);
  const result = buildUiObjectInventory(project, 'ui:say', components), row = result.get(owner.id)!;
  assert.equal(row.name, '人物资料');
  assert.equal(row.summary, '文字 ×2 · 人物立绘（图像） · 演出显示 · 点击交互');
  assert.deepEqual(row.entries.map(entry => entry.id), ['first', 'second', 'image', 'stage', 'click']);
  assert.doesNotMatch(row.detail, /正文不是组件名称|子对象的副标题|其他页内容|面板/);
  assert.equal(matches(row, 'SECOND  立绘'), true);
  assert.equal(matches(row, '点击 按钮'), true);
  assert.equal(matches(row, '子对象的副标题'), false);
  assert.equal(matches(result.get(child.id)!, '子对象的副标题'), true);
  assert.equal(result.has('stage'), false);
  assert.deepEqual(components, before);
});

test('层级按内置组件描述显示名称，不把空蓝图编号显示为缺失的脚本', () => {
  const owner = component('badge_owner', { objectRoot: true });
  const image = component('badge_image', { kind: 'image', objectId: owner.id, scriptBehaviors: [createUiBuiltinMount(uiBuiltinCornerBadge, 'badge')] });
  const row = buildUiObjectInventory(createProject(), 'ui:say', [owner, image]).get(owner.id)!;
  assert.equal(row.summary, '图像 · 图标角标');
  assert.equal(matches(row, '图标角标 内置组件'), true);
  assert.equal(matches(row, '缺失的组件定义'), false);
  assert.deepEqual(row.entries.map(entry => [entry.id, entry.kind, entry.hostId]), [[image.id, 'component', owner.id], ['badge', 'component', image.id]]);
});

test('常驻专页按关联根合并可视和逻辑挂载，停用仍计数，解除关联不留残项', () => {
  const project = createProject(), pageId = 'persistent_canvas';
  const host = component('sound', { page: 'custom', objectRoot: true, name: '声音' });
  const empty = component('empty', { page: 'custom', objectRoot: true });
  const child = component('child', { page: 'custom', objectRoot: true, parentId: host.id });
  const peers = [host, component('art', { page: 'custom', kind: 'image', objectId: host.id }), empty, child];
  project.ui.customPages = [{ id: pageId, name: '常驻', modal: false, components: peers }];
  const counter = createBlueprintGraph('function', '计时定义');
  counter.script = { version: 2, language: 'vns-ts', source: '' }; counter.componentDefinition = { version: 2 };
  project.blueprints = [counter];
  const behavior = (id: string) => ({ id, graphId: counter.id, name: '计时器', event: 'show' as const, inputs: {}, definition: true as const, version: 2 as const });
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻', pageId, objects: [
    { id: 'system_sound', name: '声音', uiObjectId: host.id, enabled: false, components: [
      { id: 'audio', builtin: { type: 'audioSettings', version: 1, fields: {} } },
      { id: 'first', behavior: behavior('first') }, { id: 'second', behavior: behavior('second'), enabled: false },
    ] }, { id: 'unlinked', name: '未关联', components: [{ id: 'unlinked_mount', behavior: behavior('unlinked_mount') }] },
    { id: 'invalid_nested', name: '错误关联', uiObjectId: child.id, components: [{ id: 'nested_mount', behavior: behavior('nested_mount') }] },
  ] };
  const read = (page = pageId) => buildUiObjectInventory(project, page, peers);
  const original = structuredClone(project), row = read().get(host.id)!;
  assert.equal(row.summary, '图像 · 音频设置 · 计时器 ×2');
  assert.deepEqual(row.entries.filter(entry => entry.kind === 'component').map(entry => entry.id), ['art']);
  assert.deepEqual(row.entries.filter(entry => entry.kind === 'runtimeComponent').map(entry => [entry.id, entry.hostId, entry.definitionId]), [
    ['audio', host.id, undefined], ['first', host.id, counter.id], ['second', host.id, counter.id],
  ]);
  assert.ok(matches(row, '常驻组件 audioSettings 计时定义 脚本实现'));
  assert.equal(read('other_page').get(host.id)?.summary, '图像');
  assert.equal(read().get(child.id)?.summary, '未添加组件');
  assert.equal(read().get(empty.id)?.summary, '未添加组件');
  assert.deepEqual(project, original);
  const owner = project.gameRuntime.objects[0];
  owner.components.pop(); delete owner.components[1].behavior!.name;
  counter.name = '退出监听';
  assert.equal(read().get(host.id)?.summary, '图像 · 音频设置 · 退出监听');
  delete owner.uiObjectId;
  assert.equal(read().get(host.id)?.summary, '图像');
  assert.equal(matches(read().get(host.id)!, '退出监听'), false);
});

test('页面接线与组件实例按真实资源命名，缺失定义保留可定位身份', () => {
  const project = createProject(), pageId = 'profile';
  project.ui.customPages = [{ id: pageId, name: '人物面板', modal: true, components: [] }];
  const script = createBlueprintGraph('function', '刷新好感度'), other = createBlueprintGraph('function', '不是行为脚本');
  script.script = { version: 2, language: 'vns-ts', source: '' }; script.componentDefinition = { version: 2 };
  project.blueprints = [script, other];
  const behavior = { id: 'onshow', event: 'show' as const, graphId: script.id, definition: true as const, version: 2 as const, inputs: {} };
  const owner = component('logic', { page: 'custom', objectRoot: true, name: '资料逻辑', controller: { version: 1, routes: [], openSlots: [{ kind: 'stageDisplay' }] }, scriptBehaviors: [behavior] });
  const member = component('value', { page: 'custom', objectId: owner.id, kind: 'progress', scriptBehaviors: [{ ...behavior, id: 'missing', graphId: other.id }] });
  const row = buildUiObjectInventory(project, pageId, [owner, member]).get(owner.id)!;
  assert.equal(uiObjectControllerName(project, pageId), '人物面板控制器');
  assert.equal(row.entries.find(entry => entry.kind === 'controller')?.name, '人物面板控制器');
  assert.deepEqual(row.entries.filter(entry => entry.kind === 'customComponent').map(entry => entry.hostId), [member.id, owner.id]);
  assert.equal(matches(row, '刷新好感度 页面控制器 自定义组件'), true);
  assert.ok(matches(row, `缺失的组件定义 ${other.id}`));
  assert.equal(matches(row, '演出显示'), false);
  assert.equal(matches(row, other.name), false);
  project.ui.customPages[0].name = '人物详情'; script.name = '更新资料';
  const updated = buildUiObjectInventory(project, pageId, [owner, member]).get(owner.id)!;
  assert.equal(matches(updated, '人物详情控制器 更新资料'), true);
  assert.equal(matches(updated, '刷新好感度'), false);
  script.name = '进度条';
  const collision = buildUiObjectInventory(project, pageId, [owner, member]).get(owner.id)!;
  assert.match(collision.summary, /进度条（脚本实现）/);
  assert.doesNotMatch(collision.summary, /进度条 ×2/);
});

test('图文按钮列出实际成员和点击步骤，图标子对象单独索引', () => {
  const project = createProject('按钮清单'), pageId = 'ui:main';
  const owner = insertUiObjectRecipe(project, pageId, 'imageButton', { name: '主页入口', text: '继续旅程' });
  const click = project.ui.components.find(item => item.objectId === owner.id && item.kind === 'button');
  const icon = project.ui.components.find(item => item.objectRoot && item.parentId === owner.id);
  assert.ok(click && icon);
  ensureUiClickPlan(project, pageId, click.id, 'empty');
  const before = structuredClone(project), directory = uiEventObjectDirectory(project.ui.components);
  const inventory = buildUiObjectInventory(project, pageId, directory);
  assert.deepEqual(inventory, buildUiObjectInventory(project, pageId, project.ui.components));
  assert.deepEqual([...inventory.keys()], [owner.id, icon.id]);
  const row = inventory.get(owner.id)!;
  assert.equal(row.summary, '图像 · 文字 · 点击交互 · 点击步骤');
  assert.deepEqual(row.entries.map(entry => [entry.name, entry.hostId]), [
    ['图像', owner.id], ['文字', owner.id], ['点击交互', owner.id], ['点击步骤', click.id],
  ]);
  assert.ok(matches(row, `主页入口 ${click.id} 点击步骤`));
  assert.equal(matches(row, '图标'), false);
  assert.equal(inventory.get(icon.id)?.summary, '图标（图像）');
  assert.deepEqual(project, before);
});

test('忽略独立控件和错误挂载，按钮文字、皮肤及图片关联不会生成额外组件', () => {
  const root = component('owner', { objectRoot: true });
  const components = [
    component('flat', { kind: 'button', name: '独立入口', text: '按钮标题', skin: { hover: 'glow' } }),
    component('caption', { kind: 'text', parentId: root.id, name: '游离标题' }),
    component('icon', { kind: 'image', objectId: 'flat', name: '游离图标' }),
    component('click', { kind: 'button', objectId: root.id, text: '进入', skin: { hover: 'glow' }, propertyControls: { idleImage: { parameterId: 'picture', mode: 'follow' } } }),
    component('nested', { kind: 'text', objectId: 'click', name: '间接挂载' }),
    component('foreign', { kind: 'image', objectId: root.id, page: 'main' }),
    root,
  ];
  const before = structuredClone(components);
  const inventory = buildUiObjectInventory(createProject(), 'ui:say', components);
  assert.deepEqual([...inventory.keys()], [root.id]);
  const row = inventory.get(root.id)!;
  assert.equal(row.summary, '点击交互');
  assert.deepEqual(row.entries.map(entry => [entry.id, entry.kind, entry.hostId]), [['click', 'component', root.id]]);
  assert.doesNotMatch(row.searchText, /独立入口|游离|间接挂载|foreign|文字|图像|图片/);
  assert.deepEqual(components, before);
});

test('输入类型源于变量和玩家设置合同，保留自定义名称与类型检索词；未接和已损坏的来源不同', () => {
  const project = createProject();
  project.variables = [
    { id: 'amount', name: '数量', type: 'number', initial: 1, persistent: false },
    { id: 'flag', name: '是否允许', type: 'boolean', initial: true, persistent: false },
    { id: 'alias', name: '玩家名字', type: 'string', initial: '', persistent: false },
    { id: 'option', name: '选择方式', type: 'string', initial: '手动', persistent: false, setting: { options: ['自动', '手动'] } },
  ];
  const entries: [string, Partial<UiComponent>, string][] = [
    ['amount', { kind: 'preferenceChoice', parameterId: 'amount', name: '数量输入' }, '数量输入（滑条）'],
    ['flag', { kind: 'preference', parameterId: 'flag' }, '开关'],
    ['alias', { kind: 'preference', parameterId: 'alias' }, '文字输入框'],
    ['option', { kind: 'preferenceChoice', parameterId: 'option', name: '模式' }, '模式（选项组）'],
    ['size', { kind: 'preferenceChoice', preference: 'windowSize' }, '下拉菜单'],
    ['volume', { kind: 'preference', preference: 'musicVolume' }, '滑条'],
    ['waiting', { kind: 'preference' }, '待连接输入'],
    ['choices', { kind: 'preferenceChoice' }, '待连接选项'],
    ['stale', { kind: 'preference', parameterId: 'removed' }, '设置控件 · 绑定失效'],
  ];
  const components = entries.flatMap(([id, props]) => [component(id + '_object', { objectRoot: true, page: 'preferences' }), component(id, { ...props, objectId: id + '_object', page: 'preferences' })]);
  const inventory = buildUiObjectInventory(project, 'ui:preferences', components);
  for (const [id, , expected] of entries) assert.equal(inventory.get(id + '_object')?.summary, expected, id);
  assert.equal(matches(inventory.get('flag_object')!, '设置滑条 开关'), true);
  assert.equal(matches(inventory.get('option_object')!, '设置下拉菜单 选项组'), true);
  assert.equal(matches(inventory.get('waiting_object')!, '未连接 变量输入'), true);
  assert.equal(matches(inventory.get('choices_object')!, '绑定失效'), false);
});

test('仅按有效的同页控制器和返回值判定输入形态，冲突/解绑恢复待接，不改原始组件', () => {
  const project = createProject(), pageId = 'profile';
  project.variables = [{ id: 'flag', name: '开关变量', type: 'boolean', initial: true, persistent: false }];
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [], outputs: [{ id: 'result', name: '玩家名字', direction: 'output', dataType: 'string', required: false }] } };
  const logic = component('logic', { page: 'custom', objectRoot: true, controller: { version: 1, routes: [
    { kind: 'input', parameterId: 'flag', targetId: 'receiver' }, { kind: 'pageOutput', pageId, parameterId: 'result', targetId: 'return_field' },
  ] } });
  const components = [logic, component('flag_host', { page: 'custom', objectRoot: true }), component('receiver', { page: 'custom', kind: 'preference', objectId: 'flag_host', name: '是否公开' }),
    component('result_host', { page: 'custom', objectRoot: true }), component('return_field', { page: 'custom', kind: 'preferenceChoice', objectId: 'result_host' })];
  project.ui.customPages = [{ id: pageId, name: '资料', modal: true, components }];
  const snapshot = structuredClone(project), read = () => buildUiObjectInventory(project, pageId, components);
  assert.equal(read().get('flag_host')?.summary, '是否公开（开关）');
  assert.equal(read().get('result_host')?.summary, '文字输入框');
  assert.deepEqual(project, snapshot);
  components.push(component('second_controller', { page: 'custom', objectRoot: true, controller: { version: 1, routes: [{ kind: 'input', parameterId: 'flag', targetId: 'receiver' }] } }));
  assert.equal(read().get('flag_host')?.summary, '是否公开（待连接输入）');
  logic.controller!.routes.splice(1, 1);
  assert.equal(read().get('result_host')?.summary, '待连接选项');
});

test('派生方案只索引实际生效的挂载实例，长名称和全角搜索可用，解绑后没有残留', () => {
  const project = createProject(), owner = component('card', { objectRoot: true, name: '想法卡片' });
  const base = component('base', { objectId: owner.id, kind: 'image', name: '主界面标记' }), changed = component('title', { objectId: owner.id, kind: 'text', name: '原始标题' });
  project.ui.components = [owner, base, changed];
  const longName = '变体标题'.repeat(16) + 'Twin', extra = component('badge', { objectId: owner.id, kind: 'progress' });
  project.ui.instances = [{ id: 'skin', name: '派生皮肤', hiddenComponentIds: [base.id], components: [{ ...changed, name: longName }, extra] }];
  project.ui.activeInstanceId = 'skin';
  const effective = () => buildUiObjectInventory(project, 'ui:say', effectiveUiComponents(project.ui)).get(owner.id)!;
  const row = effective();
  assert.deepEqual(row.entries.map(entry => entry.id), [changed.id, extra.id]);
  assert.ok(row.summary.includes(longName));
  assert.equal(matches(row, '想法　ＴＷＩＮ 文字'), true);
  assert.equal(matches(row, '主界面标记'), false);
  assert.equal(matches(row, '原始标题'), false);
  project.ui.instances[0].components.pop();
  assert.equal(matches(effective(), '进度条'), false);
});
