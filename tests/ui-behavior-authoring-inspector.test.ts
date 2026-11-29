import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { createBlueprintGraph } from '../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createProject, type BlueprintGraph, type Project, type UiComponent } from '../src/core/model';
import { componentV2ProjectFormat } from '../src/core/project-format';
import { buildUiObjectInventory } from '../src/core/ui-object-inventory';
import { uiControllerRouteKey } from '../src/core/ui-controller-routes';
import { componentBlueprintPins } from '../src/core/component-v2-blueprint';
import type { UiBehaviorDefinitionV2 } from '../src/core/behavior-script-schema';
import { uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly } from '../src/core/ui-behavior-definition';
import { addUiScriptBehavior, createUiBehaviorResource, reconnectUiBehavior, setUiBehaviorPinRoute, uiBehaviorInputTargets, uiBehaviorPageContext, uiBehaviorRouteChoices, uiScriptBehaviorOptions, upgradeUiBehaviorDefinitionToV2 } from '../src/renderer/ui-behavior-authoring';
import { filterUiComponentMenuOptions, uiComponentDefinitionOptions } from '../src/renderer/ui-component-menu-options';

type Renderer = typeof import('../src/renderer/UiBehaviorDefinitionFields') & typeof import('../src/renderer/UiScriptBehaviors') & typeof import('../src/renderer/UiInspector') & typeof import('../src/renderer/BlueprintInterface') & typeof import('../src/renderer/UiLegacyComponentCard');
let rendering: Promise<Renderer> | undefined;
function renderer() {
  return rendering ??= build({
    stdin: { contents: "export { UiBehaviorDefinitionFields } from './UiBehaviorDefinitionFields'; export { UiScriptBehaviors } from './UiScriptBehaviors'; export { ThemeInspector } from './UiInspector'; export { BlueprintInterfaceMembers } from './BlueprintInterface'; export { UiLegacyComponentCard } from './UiLegacyComponentCard';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty' }, logLevel: 'silent',
  }).then(result => {
    const module = { exports: {} as Renderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

const readonly = (): never => { throw new Error('查看时不应写工程。'); };
const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, x: 0, y: 0, width: 1, height: 1, text: '', page: 'say', kind: 'panel', ...patch });
const targetPin = (id: string, name: string) => ({ id, name, direction: 'input' as const, dataType: 'component' as const, required: false });
const v2Definition = (graph: BlueprintGraph): UiBehaviorDefinitionV2 => {
  const definition = graph.componentDefinition;
  if (definition?.version !== 2) throw new Error('Expected a second-version component definition.');
  return definition;
};
const select = (html: string, label: string) => { const match = html.match(new RegExp(`<select[^>]*aria-label="${label}"[^>]*>[\\s\\S]*?</select>`)); assert.ok(match, label); return match[0]; };

function fixture() {
  const project = createProject('组件制作与实例');
  project.blueprints = [];
  const owner = component('presentation', { objectRoot: true, name: '对话逻辑' }), visuals = component('visuals', { objectRoot: true, name: '画面' });
  const first = component('first', { kind: 'text', objectId: visuals.id, name: '正文', text: '原文一' }), second = { ...first, id: 'second', text: '原文二' };
  const button = component('button', { kind: 'button', objectId: owner.id, skin: { hideText: true }, name: '向前' });
  const slider = component('name_input', { kind: 'preferenceChoice', objectId: visuals.id, parameterId: 'player_name', name: '姓名输入' });
  project.variables = [{ id: 'player_name', name: '主角名字', type: 'string', initial: '', persistent: false }];
  const peers = project.ui.components = [owner, visuals, first, second, button, slider];
  const blueprintId = createUiBehaviorResource(project, 'blueprint'), scriptId = createUiBehaviorResource(project, 'script');
  const blueprint = project.blueprints.find(graph => graph.id === blueprintId)!, script = project.blueprints.find(graph => graph.id === scriptId)!;
  const blueprintDefinition = v2Definition(blueprint), scriptDefinition = v2Definition(script);
  blueprint.name = '对白呈现'; blueprint.exposedInputs = [targetPin('target', '正文目标')]; blueprintDefinition.targets = { target: 'text' };
  blueprintDefinition.fields = { target: { type: 'component', targetKind: 'text' } };
  script.name = '更新页签'; script.script!.source = 'function render(target: component, content: string): void { setText(target, content); }';
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(script.script!.source, { version: 2 })));
  scriptDefinition.events = [{ id: 'show', event: 'show', scriptFunction: 'render' }];
  scriptDefinition.fields = { target: { type: 'component', targetKind: 'text' }, content: { type: 'string', defaultValue: '' } };
  const plain = createBlueprintGraph('function', '独立计算函数'), native = createBlueprintGraph('function', '原生入口');
  native.native = { packageId: 'sample', entryId: 'entry' } as NonNullable<BlueprintGraph['native']>;
  project.blueprints.push(plain, native);
  return { project, owner, visuals, peers, first, second, button, slider, blueprint, script, plain, native };
}

async function inspect(project: Project, host: UiComponent) {
  const { UiScriptBehaviors } = await renderer();
  return renderToStaticMarkup(createElement(UiScriptBehaviors, { project, component: host, peers: project.ui.components, pageId: 'ui:say', commit: readonly, onOpenGraph: readonly }));
}

test('only declared resources can be added; duplicate instances and graph resource names stay independent', async () => {
  const { project, owner, peers, blueprint, script, plain, native } = fixture();
  assert.equal(project.schemaVersion, componentV2ProjectFormat);
  assert.deepEqual([blueprint.componentDefinition?.version, script.componentDefinition?.version], [2, 2]);
  assert.equal(uiBehaviorDefinitionProblem(blueprint), undefined);
  assert.equal(uiBehaviorDefinitionProblem(script), undefined);
  const entry = blueprint.nodes.find(node => node.type === 'event')!;
  assert.deepEqual(entry.pins, componentBlueprintPins(project, blueprint, entry));
  assert.deepEqual(uiScriptBehaviorOptions(project, owner, peers).map(item => item.id), [blueprint.id, script.id]);
  for (const graph of [plain, native]) assert.throws(() => addUiScriptBehavior(project, 'ui:say', owner.id, graph.id));
  const one = addUiScriptBehavior(project, 'ui:say', owner.id, script.id), two = addUiScriptBehavior(project, 'ui:say', owner.id, script.id);
  assert.notEqual(one, two);
  assert.deepEqual(owner.scriptBehaviors?.map(item => [item.definition, item.event, item.inputs]), [[true, 'show', {}], [true, 'show', {}]]);
  const before = structuredClone(project), { ThemeInspector } = await renderer();
  const html = renderToStaticMarkup(createElement(ThemeInspector, { project, id: owner.id, commit: readonly, assetUrl: () => undefined, selectUi: readonly }));
  for (const name of [blueprint.name, script.name]) assert.ok(html.includes(`aria-label="添加自定义组件：${name}"`));
  for (const name of [plain.name, native.name]) assert.ok(!html.includes(`aria-label="添加自定义组件：${name}"`));
  assert.match(html, /新建并挂载组件（蓝图实现）/); assert.match(html, /新建并挂载组件（脚本实现）/);
  assert.match(html, /更新页签 #1/); assert.match(html, /更新页签 #2/); assert.deepEqual(project, before);
  const inventory = () => buildUiObjectInventory(project, 'ui:say', peers).get(owner.id)!;
  assert.match(inventory().summary, /更新页签 ×2/);
  owner.scriptBehaviors![1].name = '右侧提示'; script.name = '显示页签';
  assert.match(inventory().summary, /右侧提示（显示页签）/); assert.ok(inventory().searchText.includes(script.id)); assert.doesNotMatch(inventory().searchText, /更新页签/);
  assert.equal(inventory().entries.find(item => item.id === two)?.type, '脚本实现');
});

test('upgrading a valid v1 blueprint component synchronizes its v2 event pins', () => {
  const project = createProject('旧组件升级'), graph = createBlueprintGraph('function', '旧版蓝图组件');
  graph.id = 'legacy_blueprint_component'; graph.componentDefinition = { version: 1 };
  project.blueprints.push(graph);
  upgradeUiBehaviorDefinitionToV2(project, graph.id);
  const entry = graph.nodes.find(node => node.type === 'event')!;
  assert.equal(graph.componentDefinition?.version, 2);
  assert.equal(uiBehaviorDefinitionProblem(graph), undefined);
  assert.deepEqual(entry.pins, componentBlueprintPins(project, graph, entry));
});

test('同名组件通过安装后的资源标识分组；说明、实现方式、包名及旧控件的菜单均可用', async () => {
  const { project, owner, blueprint, script } = fixture();
  const localId = blueprint.id, installedId = script.id;
  blueprint.name = script.name = '同名组件'; blueprint.description = '只用于作品内演出。'; script.description = '叠层背包专用：切换物品格子的高亮。';
  project.extensions = { formatVersion: 2, adoptions: [], installed: [{ id: 'studio.items', name: '格子工具', version: '1.0.0', bindings: {}, idMap: { [localId]: installedId },
    manifest: { id: 'studio.items', name: '格子工具', version: '1.0.0', format: 'vns-extension', formatVersion: 2, author: '示例', license: 'MIT', description: '', bindings: [], dependencies: [], project: '1'.repeat(64), files: [], provides: [{ kind: 'component', id: localId, name: script.name }] },
    resources: [{ kind: 'blueprint', id: localId, projectId: installedId, name: script.name, baseline: structuredClone(script), baselineVersion: '1.0.0' }] }] };
  const options = uiComponentDefinitionOptions(project.extensions, [blueprint, script]);
  assert.deepEqual(options.map(item => [item.id, item.group]), [[localId, 'local'], [installedId, 'extension']]);
  assert.deepEqual(filterUiComponentMenuOptions(options, '').map(item => item.name), ['内置组件', '我的组件', '扩展里的组件']);
  for (const query of ['背包 高亮', '格子工具 脚本实现', 'studio.items 同名', '扩展里的组件']) {
    assert.deepEqual(filterUiComponentMenuOptions(options, query).flatMap(group => group.options.map(item => item.id)), [installedId], query);
  }
  assert.deepEqual(filterUiComponentMenuOptions(options, '我的组件 蓝图实现').flatMap(group => group.options.map(item => item.id)), [localId]);
  assert.deepEqual(filterUiComponentMenuOptions(options, '找不到的来源'), []);
  const flat = component('flat_control', { kind: 'button' }); project.ui.components.push(flat);
  const { ThemeInspector } = await renderer(), before = structuredClone(project);
  for (const selected of [owner, flat]) {
    const html = renderToStaticMarkup(createElement(ThemeInspector, { project, id: selected.id, commit: readonly, assetUrl: () => undefined, selectUi: readonly }));
    assert.equal((html.match(/class="[^"]*ui-component-add-menu[^"]*"/g) ?? []).length, 1);
    for (const [group, id, description] of [['local', localId, blueprint.description], ['extension', installedId, script.description]] as const) {
      const section = html.match(new RegExp(`<section[^>]*data-ui-add-group="${group}"[^>]*>([\\s\\S]*?)</section>`))?.[1];
      assert.ok(section?.includes(`data-ui-add-option="definition:${id}"`) && section.includes(description));
    }
  }
  assert.deepEqual(project, before);
  delete project.extensions;
  assert.equal(uiComponentDefinitionOptions(project.extensions, [script])[0].group, 'local');
});

test('a creator can define a dialogue route and capability without an official template or a page-specific target on the definition', async () => {
  const { project, blueprint, owner, peers, first, second } = fixture();
  const available = uiBehaviorRouteChoices(project, 'ui:say');
  assert.ok(available.some(item => item.key === 'text:dialogue')); assert.ok(available.some(item => item.key === 'stageDisplay')); assert.ok(!available.some(item => item.key === 'stage'));
  const original = structuredClone(blueprint);
  assert.throws(() => setUiBehaviorPinRoute(project, blueprint, 'target', 'ui:main', 'text:dialogue'));
  assert.deepEqual(blueprint, original);
  setUiBehaviorPinRoute(project, blueprint, 'target', 'ui:say', 'text:dialogue');
  blueprint.nodes = []; blueprint.links = [];
  v2Definition(blueprint).events = [];
  assert.equal(uiBehaviorIsRouteOnly(blueprint), true);
  assert.deepEqual(blueprint.componentDefinition?.routes, { target: { kind: 'text', binding: 'dialogue' } });
  const context = uiBehaviorPageContext(project, peers, 'ui:say');
  assert.deepEqual(uiBehaviorInputTargets(blueprint, 'target', context).map(item => item.component.id), [first.id, second.id]);
  addUiScriptBehavior(project, 'ui:say', owner.id, blueprint.id);
  const instance = owner.scriptBehaviors![0]; assert.deepEqual(instance.inputs, {});
  instance.name = '右栏正文'; instance.inputs.target = { source: 'component', componentId: second.id };
  const before = structuredClone(project), { UiBehaviorDefinitionFields, BlueprintInterfaceMembers, ThemeInspector } = await renderer();
  const definition = renderToStaticMarkup(createElement(UiBehaviorDefinitionFields, { project, graph: blueprint, commit: readonly }));
  const inputs = renderToStaticMarkup(createElement(BlueprintInterfaceMembers, { project, graph: blueprint, direction: 'input', onChange: readonly }));
  assert.ok(select(definition, '正文目标的页面功能').includes('value="text:dialogue" selected')); assert.ok(select(definition, '正文目标的目标类型').includes('value="text" selected'));
  assert.doesNotMatch(inputs, /aria-label="正文目标的默认值"/);
  const fields = await inspect(project, owner); assert.match(fields, /页面联动/); assert.match(fields, /页面功能：当前对白/);
  assert.doesNotMatch(fields, /aria-label="(?:触发事件|事件来源)"/);
  const targets = select(fields, '正文目标 引用'); assert.ok(targets.includes('画面 / 正文（文字） #1')); assert.ok(targets.includes('value="second" selected')); assert.ok(targets.includes('画面 / 正文（文字） #2'));
  const receiver = renderToStaticMarkup(createElement(ThemeInspector, { project, id: second.id, commit: readonly, assetUrl: () => undefined, selectUi: readonly }));
  assert.match(receiver, /data-ui-object-root="true"[^>]*data-ui-focused-member="second"/);
  assert.match(receiver, /data-ui-object-components="visuals"/);
  assert.match(receiver, /data-ui-object-component="second"[^>]*data-ui-member-focused="true"/);
  assert.match(receiver, /「当前对白」由右栏正文驱动/); assert.doesNotMatch(receiver, /aria-label="文字来源"/);
  assert.equal(receiver.match(/aria-label="文字"/g)?.length, 1);
  assert.deepEqual(project, before);
  setUiBehaviorPinRoute(project, blueprint, 'target', 'ui:say', ''); assert.equal(blueprint.componentDefinition?.routes, undefined);
  assert.deepEqual(instance.inputs.target, { source: 'component', componentId: second.id });
});

test('custom page port choices use stable field IDs and never become portable by accidentally matching a same-named page', () => {
  const { project, blueprint } = fixture();
  const [one, two] = ['profile_one', 'profile_two'];
  project.ui.customPages = [one, two].map(id => ({ id, name: '人物页', modal: false, components: [] }));
  project.ui.pageInterfaces = {};
  for (const id of [one, two]) project.ui.pageInterfaces[id] = { version: 1, inputs: [{ id: 'caption', name: '资料', direction: 'input', dataType: 'string', required: false }], outputs: [] };
  const route = { kind: 'pageInput' as const, pageId: two, parameterId: 'caption', property: 'text' as const }, key = uiControllerRouteKey(route);
  assert.throws(() => setUiBehaviorPinRoute(project, blueprint, 'target', one, key));
  setUiBehaviorPinRoute(project, blueprint, 'target', two, key);
  assert.deepEqual(blueprint.componentDefinition?.routes?.target, route);
});

test('v1 show uses the host; other events retain their same-page source and payload selectors', async () => {
  const { project, owner, visuals, peers, first, second, script, slider, button } = fixture();
  script.componentDefinition = { version: 1 };
  script.script!.version = 1;
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(script.script!.source)));
  assert.equal(uiBehaviorDefinitionProblem(script), undefined);
  addUiScriptBehavior(project, 'ui:say', owner.id, script.id);
  const instance = owner.scriptBehaviors![0], current = () => uiBehaviorPageContext(project, peers, 'ui:say');
  assert.equal(current().eventSource(owner, instance)?.id, button.id);
  let html = await inspect(project, owner), picker = select(html, '事件来源');
  assert.ok(picker.includes('value="button"')); assert.ok(!picker.includes('value="first"')); assert.ok(!picker.includes('value="name_input"'));
  instance.event = 'textCommitted'; instance.sourceId = visuals.id;
  assert.equal(current().eventSource(owner, instance)?.id, slider.id);
  html = await inspect(project, owner); picker = select(html, '事件来源');
  assert.ok(picker.includes('value="visuals" selected')); assert.ok(picker.includes('value="name_input"')); assert.ok(!picker.includes('value="button"'));
  assert.ok(select(html, 'content 来源').includes('本次值')); assert.ok(!select(html, 'content 来源').includes('上次值'));
  instance.event = 'valueChanged'; assert.ok(select(await inspect(project, owner), 'content 来源').includes('上次值'));
  instance.event = 'show'; assert.equal(current().eventSource(owner, instance)?.id, owner.id);
  html = await inspect(project, owner); assert.doesNotMatch(html, /aria-label="事件来源"/); assert.match(html, /其他事件的来源已保留/); assert.equal(instance.sourceId, visuals.id);
  const ctx = current(), writable = new Set(uiBehaviorInputTargets(script, 'target', ctx, ctx.textTargets()).map(item => item.component.id));
  assert.ok(writable.has(first.id) && writable.has(second.id)); assert.ok(!writable.has(button.id) && !writable.has(owner.id));
  peers.push(component('second_input', { kind: 'button', objectId: visuals.id }));
  instance.event = 'textCommitted'; assert.equal(current().eventSource(owner, instance), undefined);
  assert.ok(select(await inspect(project, owner), '事件来源').includes('原来源不适用或缺失'));
});

test('missing definitions and removed inputs retain the actual stored values, aliases and sources until explicitly repaired', async () => {
  const { project, owner, peers, first, script, blueprint, plain } = fixture();
  addUiScriptBehavior(project, 'ui:say', owner.id, script.id);
  const instance = owner.scriptBehaviors![0]; instance.name = '我的实例'; instance.sourceId = 'old_button'; instance.graphId = plain.id;
  instance.inputs.target = { source: 'component', componentId: first.id }; instance.inputs.removed = { source: 'parameter', parameterId: 'old_variable' };
  const before = structuredClone(project), html = await inspect(project, owner), row = buildUiObjectInventory(project, 'ui:say', peers).get(owner.id)!;
  assert.match(row.summary, /我的实例（缺失的组件定义）/); assert.ok(row.detail.includes(plain.id)); assert.doesNotMatch(row.summary, /独立计算函数/);
  assert.match(html, /定义缺失/); assert.match(html, /保留的原字段/); assert.match(html, /作品变量：old_variable/); assert.match(html, /其他事件的来源已保留：old_button/); assert.doesNotMatch(html, /清除旧字段/);
  assert.deepEqual(project, before);
  assert.throws(() => reconnectUiBehavior(project, instance, plain.id)); assert.deepEqual(project, before);
  reconnectUiBehavior(project, instance, blueprint.id);
  assert.deepEqual(instance, { ...before.ui.components[0].scriptBehaviors![0], graphId: blueprint.id });
  assert.match(await inspect(project, owner), /清除旧字段：removed/);
  blueprint.componentDefinition!.targets!.removed = 'button'; blueprint.componentDefinition!.routes = { removed: { kind: 'text', binding: 'dialogue' } };
  const { UiBehaviorDefinitionFields } = await renderer();
  assert.match(renderToStaticMarkup(createElement(UiBehaviorDefinitionFields, { project, graph: blueprint, commit: readonly })), /清除失效的字段配置：removed/);
  assert.match(select(await inspect(project, owner), '组件定义'), /定义待修复/);
});

test('unmarked legacy script mounts stay in the separate read-only compatibility card', async () => {
  const { project, owner, peers, script, button } = fixture();
  delete script.componentDefinition;
  script.script = { language: 'vns-ts', version: 1, source: 'function render(target: component, content: string): void { setText(target, content); }' };
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(script.script.source)));
  button.scriptBehaviors = [{ id: 'installed_before', event: 'click', graphId: script.id, inputs: { content: { source: 'constant', value: '旧文本' } } }];
  const before = structuredClone(project), fields = await inspect(project, button), { UiLegacyComponentCard } = await renderer();
  assert.equal(fields, '');
  const legacy = renderToStaticMarkup(createElement(UiLegacyComponentCard, { project, component: button, peers, pageId: 'ui:say', commit: readonly }));
  assert.match(legacy, /旧逻辑（只读兼容）/); assert.match(legacy, /旧脚本挂载/); assert.doesNotMatch(legacy, /aria-label="(?:实例名称|事件来源|content 来源)"/);
  assert.ok(!uiScriptBehaviorOptions(project, owner, peers).some(graph => graph.id === script.id)); assert.deepEqual(project, before);
});

test('logic-only objects put mounted behaviors and controllers ahead of collapsed layout; empty objects open layout by default', async () => {
  const { project, peers, owner, first, script, button } = fixture(), { ThemeInspector } = await renderer();
  owner.name = '自制档案更新器'; owner.width = 0; owner.height = 0;
  const instanceId = addUiScriptBehavior(project, 'ui:say', owner.id, script.id);
  const instance = owner.scriptBehaviors![0]; instance.inputs.target = { source: 'component', componentId: first.id };
  const render = () => {
    const before = structuredClone(project);
    const html = renderToStaticMarkup(createElement(ThemeInspector, { project, id: owner.id, commit: readonly, assetUrl: () => undefined, selectUi: readonly,
      pageContext: { pageId: 'ui:say', settings: null, previewScene: { rows: [], snapshots: new Map(), bindings: {} } } }));
    assert.deepEqual(project, before); return html;
  };
  const order = (html: string, ...markers: string[]) => {
    let previous = -1;
    for (const marker of markers) { const offset = html.indexOf(marker); assert.ok(offset > previous, `${marker} missing or out of order`); previous = offset; }
  };
  const group = (id: string) => `data-ui-inspector-group="${id}"`;
  const layout = group('layout'), members = `data-ui-object-components="${owner.id}"`, fields = group(`script-behavior-${instanceId}`);
  const name = 'aria-label="控件显示名称"', add = 'aria-label="为当前对象添加组件"';
  const controller = group(`legacy-component-ui:say-${owner.id}`), target = 'ui-legacy-component-route';
  const switchesHidden = (html: string) => assert.doesNotMatch(html, /<input\b[^>]*aria-label="(?:启用对象|启用更新页签实例|启用页面控制器)"/);
  const layoutOpen = (html: string, expected: boolean) => {
    const tag = html.match(/<details[^>]*data-ui-inspector-group="layout"[^>]*>/)?.[0];
    assert.ok(tag);
    assert.equal(tag.includes(' open=""'), expected);
  };
  const withVisualLayout = (open: boolean) => {
    const html = render();
    order(html, name, 'aria-label="更多设置"', 'aria-label="单独预览对象"', layout, members, add);
    assert.doesNotMatch(html, /aria-label="控件预览"/);
    assert.ok(html.includes(group('visibility')));
    layoutOpen(html, open);
    return html;
  };
  const metadata = group(`script-behavior-settings-${instanceId}`);
  const visual = withVisualLayout(false);
  order(visual, layout, members, fields, 'aria-label="target 引用"', metadata, 'aria-label="实例名称"', add);
  assert.doesNotMatch(visual.match(new RegExp(`<details[^>]*${metadata}[^>]*>`))?.[0] ?? '', /\sopen(?:=|\s|>)/);
  peers.splice(peers.indexOf(button), 1);
  const pure = render(); order(pure, name, members, add, fields, 'aria-label="target 引用"', metadata, 'aria-label="实例名称"', layout);
  assert.doesNotMatch(pure, /data-ui-inspector-group="visibility"|aria-label="(?:游戏中显示|控件预览|单独预览对象)"/); layoutOpen(pure, false);
  switchesHidden(pure);
  instance.enabled = false;
  const paused = render(); switchesHidden(paused); assert.match(paused, /title="已停用"/);
  assert.match(select(paused, 'target 引用'), /value="first" selected/);
  assert.match(select(pure, 'target 引用'), /value="first" selected/); assert.equal(pure.split(fields).length, 2);
  owner.width = .7; owner.height = .3; assert.doesNotMatch(render(), /aria-label="(?:控件预览|单独预览对象)"/);
  delete owner.scriptBehaviors;
  owner.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: first.id }] };
  const control = render(); order(control, name, members, add, controller, target, layout);
  assert.doesNotMatch(control, /data-ui-inspector-group="visibility"|aria-label="(?:游戏中显示|控件预览|单独预览对象)"/); layoutOpen(control, false);
  switchesHidden(control);
  assert.match(control, /旧逻辑（只读兼容）/); assert.match(control, /系统文字 · 对白正文 → 正文/);
  assert.doesNotMatch(control, /aria-label="当前对白目标组件"/);
  assert.equal(owner.controller.routes[0].targetId, first.id);
  peers.push(component('child', { parentId: owner.id, objectRoot: true }));
  order(withVisualLayout(false), layout, controller, target); peers.pop();
  delete owner.controller;
  const member = component('draw', { objectId: owner.id, kind: 'text' }); peers.push(member);
  order(withVisualLayout(false), layout, `data-ui-object-component="${member.id}"`); peers.pop();
  assert.match(withVisualLayout(true), /空对象：点击下方添加/);
});
