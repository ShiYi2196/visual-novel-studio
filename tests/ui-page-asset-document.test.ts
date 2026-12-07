import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createAuthoringProject, createProject, effectiveUiComponents, effectiveUiTheme, projectSchema, type BlueprintGraph, type UiComponent, type UiPrefab } from '../src/core/model';
import { textCommandAction } from '../src/core/text-script';
import { builtinUiPages } from '../src/core/ui-page-catalog';
import { joinUiPageDocuments, splitUiPageDocuments, type SplitUiPageDocuments } from '../src/core/ui-page-asset-document';

const control = (id: string, page: UiComponent['page'], overrides: Partial<UiComponent> = {}): UiComponent => ({ id, page, kind: 'button', text: id, x: 0, y: 0, width: .3, height: .1, ...overrides });
const eventGraph = (id: string, uiPageId?: string, uiInstanceId?: string): BlueprintGraph => ({ ...createBlueprintGraph('ui', id), id, ...(uiPageId && { uiPageId }), ...(uiInstanceId && { uiInstanceId }) });
const idsOf = (values?: readonly { id: string }[]) => values?.map(value => value.id);
const document = (split: SplitUiPageDocuments, id: string) => split.pages.find(page => page.pageId === id)!;
const json = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value));

function fixture() {
  const project = createProject(); project.schemaVersion = 26;
  const main = control('title', 'main'), say = control('speech', 'say');
  project.ui.components = [main, say, control('first', 'main'), control('second', 'say')];
  project.ui.pages = { say: { layout: 'native', stageViewport: null, appearance: { fontSize: 32 } }, main: {}, custom: {} };
  project.ui.instances = [
    { id: 'child', name: '子', baseUiId: 'parent', components: [control('new_title', 'main'), control('new_speech', 'say')], hiddenComponentIds: ['speech', 'old_unknown', 'title', 'first', 'speech'], pages: {} },
    { id: 'parent', name: '父', blueprintId: 'scheme_show', parameters: { fontSize: 41 }, components: [{ ...main, text: '父方案按钮' }], pages: { say: { appearance: { textColor: '#ffffff' } } } },
    { id: 'sibling', name: '另一套', components: [], hiddenComponentIds: [] },
  ];
  project.ui.activeInstanceId = 'child'; project.ui.disabledPages = ['gallery'];
  project.ui.customPages = [{ id: 'page_z', name: '同名', components: [control('z_button', 'custom')], modal: false }, { id: 'page_a', name: '同名', components: [], modal: true }];
  project.ui.pageInterfaces = { page_a: { version: 1, inputs: [], outputs: [] }, orphan_port: { version: 99, inputs: [], outputs: [], recovery: '保留诊断' }, 'ui:say': { version: 1, inputs: [], outputs: [] } };
  project.ui.pageVariables = { 'ui:say': [], page_z: [{ id: 'coins', name: '余额', type: 'number', initial: 6 }], deleted_page: [] };
  project.ui.animations = [['say_clip', 'ui:say'], ['page_clip', 'page_z'], ['orphan_clip', 'missing'], ['title_clip', 'ui:main'], ['other_say', 'ui:say']]
    .map(([id, pageId]) => ({ id, name: id, pageId, duration: 1, tracks: [], ...(id === 'other_say' && { uiInstanceId: 'parent' }) }));
  const root = control('original', 'main', { kind: 'panel', objectRoot: true, text: '' });
  const prefab: UiPrefab = { id: 'prefab', name: '共用预制体', version: 1, revision: 1, rootId: root.id, components: [root], graphs: [], animations: [], bindings: [], exposed: [] };
  project.ui.prefabs = [prefab];
  project.ui.prefabInstances = [{ id: 'mount', pageId: 'ui:say', uiInstanceId: 'parent', prefabId: prefab.id, rootId: 'speech', ids: { original: 'speech' }, bindings: {}, baseline: structuredClone(prefab) }];
  return project;
}

test('实体只存一处；系统页的原始方案覆盖、隐藏标识、接口、状态与预制体实例按稳定页面归集', () => {
  const project = fixture(), original = structuredClone(project), split = splitUiPageDocuments(project);
  const title = document(split, 'ui:main'), dialogue = document(split, 'ui:say'), custom = document(split, 'page_z');
  assert.deepEqual(idsOf(title.base?.components), ['title', 'first']); assert.deepEqual(idsOf(dialogue.base?.components), ['speech', 'second']);
  assert.deepEqual(title.base?.settings, {}); assert.deepEqual(dialogue.base?.settings, project.ui.pages?.say);
  assert.deepEqual(idsOf(title.schemes?.find(scheme => scheme.schemeId === 'parent')?.components), ['title']);
  assert.deepEqual(dialogue.schemes?.find(scheme => scheme.schemeId === 'child')?.hiddenComponentIds, ['speech', 'speech']);
  assert.deepEqual(title.schemes?.find(scheme => scheme.schemeId === 'child')?.hiddenComponentIds, ['title', 'first']);
  assert.deepEqual(dialogue.pageVariables, []); assert.deepEqual(custom.custom, project.ui.customPages[0]);
  assert.deepEqual(dialogue.pageInterface, project.ui.pageInterfaces?.['ui:say']); assert.deepEqual(custom.pageVariables, project.ui.pageVariables?.page_z);
  assert.deepEqual(idsOf(dialogue.animations), ['say_clip', 'other_say']); assert.deepEqual(idsOf(dialogue.prefabInstances), ['mount']);
  assert.deepEqual(split.project.ui.components, []); assert.deepEqual(split.project.ui.customPages, []);
  assert.deepEqual(split.project.ui.instances![0].hiddenComponentIds, ['old_unknown']); assert.deepEqual(split.project.ui.instances![1].parameters, { fontSize: 41 });
  assert.deepEqual(split.project.ui.pages, { custom: {} }); assert.deepEqual(split.project.ui.prefabs, project.ui.prefabs);
  assert.deepEqual(split.project.ui.pageVariables, { deleted_page: [] }); assert.deepEqual(Object.keys(split.project.ui.pageInterfaces!), ['orphan_port']);
  assert.deepEqual(idsOf(split.project.ui.animations), ['orphan_clip']); assert.deepEqual(split.project.ui.disabledPages, ['gallery']);
  assert.deepEqual(project, original); assert.equal(split.order.pageIds.length, Object.keys(builtinUiPages).length + 2);

  const onDisk = json(split); onDisk.pages.reverse(); const joined = joinUiPageDocuments(onDisk);
  assert.deepEqual(joined, json(original)); assert.equal(JSON.stringify(joined), JSON.stringify(original));
  assert.deepEqual(idsOf(joined.ui.customPages), ['page_z', 'page_a']);
  for (const instance of [undefined, 'child', 'parent', 'sibling']) {
    const before = { ...original.ui, activeInstanceId: instance }, after = { ...joined.ui, activeInstanceId: instance };
    assert.deepEqual(effectiveUiComponents(after), effectiveUiComponents(before)); assert.deepEqual(effectiveUiTheme(after).pages, effectiveUiTheme(before).pages);
  }
});

test('空白预制体工程完整往返；改一个页面的名称或控件不改变其地址和其他页文档', () => {
  const project = createAuthoringProject('空白模板的内存副本');
  const split = splitUiPageDocuments(project), joined = joinUiPageDocuments(json(split));
  assert.deepEqual(json(projectSchema.parse(joined)), json(projectSchema.parse(project)));
  const original = fixture(), before = splitUiPageDocuments(original);
  original.ui.customPages[0].name = '作者新名称'; original.ui.customPages[0].components[0].text = '新文案';
  const after = splitUiPageDocuments(original);
  assert.equal(document(after, 'page_z').custom?.name, '作者新名称');
  assert.deepEqual(after.order, before.order); assert.deepEqual(after.pages.filter(page => page.pageId !== 'page_z'), before.pages.filter(page => page.pageId !== 'page_z'));
});

test('缺省、显式 undefined、空对象和空数组不互换；缺失地址的历史数据不造出虚假页', () => {
  const project = createProject(); delete project.timelinePresets;
  project.ui.pages = undefined; project.ui.instances = [{ id: 'one', name: '空方案', components: [], hiddenComponentIds: undefined }];
  project.ui.pageVariables = {}; project.ui.animations = []; project.ui.clickPlans = undefined;
  const split = splitUiPageDocuments(project), joined = joinUiPageDocuments(split);
  assert.deepEqual(joined, project); assert.equal(Object.hasOwn(joined.ui, 'pages'), true); assert.equal(Object.hasOwn(joined, 'timelinePresets'), false);
  assert.deepEqual(joinUiPageDocuments(json(split)), json(project));
  assert.deepEqual(document(split, 'ui:say'), { pageId: 'ui:say' });
  const legacy = fixture(); legacy.ui.components.push(control('unplaced', 'custom'));
  const legacySplit = splitUiPageDocuments(legacy); assert.deepEqual(idsOf(legacySplit.project.ui.components), ['unplaced']);
  assert.equal(legacySplit.pages.some(doc => doc.pageId === 'orphan_port' || doc.pageId === 'ui:custom'), false);
  assert.deepEqual(joinUiPageDocuments(legacySplit), legacy);
});

test('同一映射混有空键时保留内存顺序，JSON 仍遵循原工程缺省语义，真正缺失的正文必须拒绝', () => {
  const project = fixture();
  project.ui.pages = { history: undefined, say: {}, custom: {}, main: undefined, choice: { layout: 'custom' }, gallery: undefined };
  project.ui.instances![0].pages = { main: undefined, say: {}, choice: undefined };
  Object.assign(project.ui.pageInterfaces!, { page_z: undefined }); Object.assign(project.ui.pageVariables!, { page_a: undefined });
  project.blueprints = [eventGraph('local', 'ui:say')];
  const split = splitUiPageDocuments(project), memory = joinUiPageDocuments(split);
  assert.deepEqual(memory, project); assert.deepEqual(Object.keys(memory.ui.pages!), Object.keys(project.ui.pages));
  assert.deepEqual(Object.keys(memory.ui.instances![0].pages!), Object.keys(project.ui.instances![0].pages!));
  const disk = json(split); disk.pages.reverse();
  const joined = joinUiPageDocuments(disk); assert.deepEqual(joined, json(project)); assert.equal(JSON.stringify(joined), JSON.stringify(project));
  delete document(disk, 'ui:say').base!.settings;
  assert.throws(() => joinUiPageDocuments(disk), /页面设置键索引与正文不一致/);
});

function calls(caller: BlueprintGraph, callee: BlueprintGraph) {
  const node = blueprintNodeDefaults('callFunction'); node.properties.graphId = callee.id; caller.nodes.push(node);
}

test('页面专属与库保持原槽位：含跨方案、旧入口、共享引用、普通调用、剧情指令、循环调用', () => {
  const project = fixture(), [first, second] = project.ui.customPages;
  const local = eventGraph('local', first.id), legacy = eventGraph('legacy'), child = eventGraph('child_logic'), shared = eventGraph('shared', first.id);
  const scheme = eventGraph('scheme_show', 'ui:main', 'parent'), titled = eventGraph('title_graph', 'ui:main', 'parent');
  const publicFunction = createBlueprintGraph('function', '公共函数'), retained = eventGraph('retained'), text = eventGraph('command', first.id), unowned = eventGraph('unowned');
  const oldCallback = createBlueprintGraph('function', '老版本按钮回调'); first.components[0].events = { beforeClick: oldCallback.id };
  project.blueprints = [local, publicFunction, titled, legacy, shared, scheme, child, retained, text, unowned, oldCallback];
  calls(legacy, child); calls(child, legacy); calls(local, shared); calls(publicFunction, retained); calls(local, retained);
  first.onShowBlueprintId = legacy.id; second.onShowBlueprintId = shared.id; project.ui.instances![1].blueprintId = scheme.id;
  project.scriptText = { format: 'vns-text-1', content: `@通用蓝图：${text.name}` };
  const oldTimelineSlot = eventGraph('old_slot', first.id), reusable = eventGraph('reusable'); reusable.timeline = { tracks: [], clips: [] };
  project.timelinePresets = [reusable, oldTimelineSlot];
  const split = splitUiPageDocuments(project);
  assert.deepEqual(idsOf(document(split, first.id).blueprints), ['local', 'legacy', 'child_logic', oldCallback.id]);
  assert.deepEqual(idsOf(document(split, first.id).timelinePresets), [oldTimelineSlot.id]);
  assert.deepEqual(idsOf(document(split, 'ui:main').blueprints), ['title_graph']);
  assert.deepEqual(idsOf(split.project.blueprints), [publicFunction.id, shared.id, scheme.id, retained.id, text.id, unowned.id]);
  assert.deepEqual(idsOf(split.project.timelinePresets), [reusable.id]); assert.deepEqual(joinUiPageDocuments(json(split)), json(project));
});

test('限定方案的旧监听辨认祖先、子方案和兄弟的同 ID 控件，隐藏记录留在各自页面', () => {
  const project = fixture(), [child, parent, sibling] = project.ui.instances!;
  project.ui.components.push(control('variant_target', 'main'));
  parent.components.push(control('variant_target', 'say')); sibling.components.push(control('variant_target', 'save'));
  child.hiddenComponentIds!.push('variant_target'); sibling.hiddenComponentIds!.push('variant_target');
  const listener = (id: string, scope?: string) => {
    const graph = eventGraph(id), node = blueprintNodeDefaults('eventClick');
    node.properties = { componentId: 'variant_target', ...(scope && { uiInstanceId: scope }) }; graph.nodes.push(node); return graph;
  };
  project.blueprints = [listener('base_only', 'base'), listener('parent_only', parent.id), listener('all_schemes'), listener('sibling_only', sibling.id), listener('removed_scheme', 'gone')];
  const split = splitUiPageDocuments(project);
  assert.deepEqual(idsOf(document(split, 'ui:main').blueprints), ['base_only']); assert.deepEqual(idsOf(document(split, 'ui:say').blueprints), ['parent_only']);
  assert.deepEqual(idsOf(document(split, 'ui:save').blueprints), ['sibling_only']); assert.deepEqual(idsOf(split.project.blueprints), ['all_schemes', 'removed_scheme']);
  assert.ok(document(split, 'ui:say').schemes?.find(value => value.schemeId === child.id)?.hiddenComponentIds?.includes('variant_target'));
  assert.deepEqual(document(split, 'ui:save').schemes?.find(value => value.schemeId === sibling.id)?.hiddenComponentIds, ['variant_target']);
  assert.deepEqual(joinUiPageDocuments(json(split)), json(project));
});

test('旧函数跨页监听、保存动作和动作模块声明的函数保持共享，脚本里的普通字串不是调用', () => {
  const project = fixture(), [first, second] = project.ui.customPages;
  const callback = createBlueprintGraph('function', '旧回调'), child = eventGraph('child_action', first.id), action = blueprintNodeDefaults('savedAction');
  const event = blueprintNodeDefaults('eventClick'); event.properties.componentId = 'other_button'; callback.nodes.push(event);
  first.components[0].events = { onClick: callback.id }; second.components.push(control('other_button', 'custom'));
  action.properties.action = JSON.stringify({ kind: 'blueprint', blueprintId: child.id, inputs: {} }); callback.nodes.push(action);
  const module = createBlueprintGraph('function', '按钮动作模块'), invoked = eventGraph('invoked', first.id), textOnly = eventGraph('not_a_call', first.id);
  module.componentDefinition = { version: 2, capabilities: { functions: [invoked.id] } }; module.actionModule = { version: 1 };
  module.script = { language: 'vns-ts', version: 2, source: `function invoke(): void { const label = "${textOnly.id}"; callBlueprint("${invoked.id}"); }` };
  project.blueprints = [callback, child, module, invoked, textOnly];
  const split = splitUiPageDocuments(project);
  assert.deepEqual(idsOf(split.project.blueprints), [callback.id, child.id, module.id, invoked.id]); assert.deepEqual(idsOf(document(split, first.id).blueprints), [textOnly.id]);
  assert.deepEqual(joinUiPageDocuments(json(split)), json(project));
});

test('五万行正文不参与名字猜测；剧本、效果和文字节点的有效旧指令保留共享归属，稳定标识优先', () => {
  const project = fixture(), named = (id: string, name: string, callName?: string) => ({ ...eventGraph(id, 'ui:say'), name, ...(callName && { callName }) });
  const alias = named('alias', '具名演出', 'ＦＬＡＳＨ'), effect = named('effect_call', '切换 画面'), node = named('node_call', '另一个具名动作');
  const nested = named('nested', '内嵌调用'), byId = named('explicit', '改名前旧称'), scene = named('scene_direct', '章节演出资产');
  const onlyText = named('plain', '不应调用'), other = named('other', '也不应调用'), shared = createBlueprintGraph('function', '公共场景动作');
  const command = blueprintNodeDefaults('sceneAction'); command.properties.command = `通用蓝图：${node.name}`; shared.nodes.push(command);
  project.blueprints = [alias, effect, node, nested, byId, scene, onlyText, other, shared];
  project.effects = [{ id: 'old_effect', name: '旧效果', commands: [`blueprint ${effect.name}`] }];
  const expectedTarget = (command: string) => { const action = textCommandAction(project, command); return action?.kind === 'blueprint' ? action.blueprintId : undefined; };
  assert.equal(expectedTarget('@BLUEPRINT: flash'), alias.id); assert.equal(expectedTarget(project.effects[0].commands[0]), effect.id); assert.equal(expectedTarget(command.properties.command), node.id);
  project.scriptText = { format: 'vns-text-1', content: [
    '@BLUEPRINT: flash', (`旁白：${onlyText.name}【${onlyText.id}】\n`).repeat(50_000), `// @通用蓝图：${onlyText.name}`,
    `blueprint ${onlyText.name}`, `@独立演出：段落【${other.id}】`, `@蓝图：${onlyText.name}【unknown】`,
    '@效果定义：旧指令容器', `动作：动作：blueprint ${nested.name}`, '@效果结束', `@场景蓝图：${scene.id}`,
    `@蓝图：${other.name}【${byId.id}】，文案=${'长'.repeat(100_000)}`,
  ].join('\r\n') };
  const split = splitUiPageDocuments(project);
  assert.deepEqual(idsOf(document(split, 'ui:say').blueprints), [onlyText.id, other.id]);
  assert.deepEqual(idsOf(split.project.blueprints), [alias.id, effect.id, node.id, nested.id, byId.id, scene.id, shared.id]);
  assert.deepEqual(joinUiPageDocuments(json(split)), json(project));
});

test('按钮私有计划随页面保存，复用计划和跨页公用计划留在工程；间接调用的工作方式不变', () => {
  const project = fixture(), [first, second] = project.ui.customPages;
  const attach = (page: typeof first, id: string) => page.components.push(control('button_' + id + '_' + page.id, 'custom', { scriptBehaviors: [{ id: 'mount_' + id + '_' + page.id, graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: id } } }] }));
  const graph = eventGraph('only_plan_calls'); project.blueprints = [graph];
  project.ui.clickPlans = [{ id: 'local_plan', name: '本页按钮', version: 1, steps: [{ id: 'call', kind: 'blueprint', graphId: graph.id }] },
    { id: 'shared_plan', name: '两页按钮', version: 1, steps: [] }, { id: 'reusable_plan', name: '动作资源', version: 1, reusable: true, steps: [] }];
  attach(first, 'local_plan'); attach(first, 'shared_plan'); attach(second, 'shared_plan'); attach(first, 'reusable_plan');
  const split = splitUiPageDocuments(project);
  assert.deepEqual(idsOf(document(split, first.id).clickPlans), ['local_plan']); assert.deepEqual(idsOf(document(split, first.id).blueprints), [graph.id]);
  assert.deepEqual(idsOf(split.project.ui.clickPlans), ['shared_plan', 'reusable_plan']); assert.deepEqual(joinUiPageDocuments(json(split)), json(project));
});

test('缺页、重复页、无效顺序、错页正文、未知方案和双写都拒绝，且不改输入', () => {
  const split = splitUiPageDocuments(fixture()), bad = (edit: (copy: SplitUiPageDocuments) => void, problem: RegExp) => {
    const copy = structuredClone(split); edit(copy); const before = structuredClone(copy);
    assert.throws(() => joinUiPageDocuments(copy), problem); assert.deepEqual(copy, before);
  };
  bad(copy => { copy.pages.pop(); }, /缺页/);
  bad(copy => { copy.pages.push(copy.pages[0]); }, /重复/);
  bad(copy => { copy.order.pageIds[1] = copy.order.pageIds[0]; }, /重复/);
  bad(copy => { delete copy.order.base!.components; }, /缺少顺序/);
  bad(copy => { copy.order.base!.components![0][1] = Number.MAX_SAFE_INTEGER; }, /数量不匹配/);
  bad(copy => { copy.order.base!.components!.pop(); }, /未列入/);
  bad(copy => { document(copy, 'page_z').custom!.id = 'page_a'; }, /不匹配/);
  bad(copy => { document(copy, 'ui:say').schemes![0].schemeId = 'deleted'; }, /不存在的方案/);
  bad(copy => { document(copy, 'ui:say').base!.components![0].page = 'main'; }, /其他页面的组件/);
  bad(copy => { document(copy, 'ui:say').animations![0].pageId = 'ui:main'; }, /其他页面的动画/);
  bad(copy => { document(copy, 'ui:say').schemes![0].hiddenComponentIds![0] = 'title'; }, /隐藏控件不属于/);
  bad(copy => { copy.project.ui.components.push(document(copy, 'ui:say').base!.components![0]); }, /主文件仍包含/);
  bad(copy => { copy.order.pageIds[0] = '../other'; }, /结构不正确/);
  assert.throws(() => joinUiPageDocuments({}), /结构不正确/);
  const graph = eventGraph('overlap', 'ui:main'), corrupt = splitUiPageDocuments({ ...fixture(), blueprints: [graph] });
  corrupt.project.blueprints.push(structuredClone(graph)); assert.throws(() => joinUiPageDocuments(corrupt), /不同文件/);
});
