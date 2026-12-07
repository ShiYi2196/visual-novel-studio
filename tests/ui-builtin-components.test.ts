import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { createBlueprintGraph } from '../src/core/blueprint';
import { uiComponentCatalog, uiComponentKinds } from '../src/core/ui-component-catalog';
import { uiComponentContract } from '../src/core/ui-component-registry';
import {
  createUiBuiltinMount, uiBuiltinAcceptsHost, uiBuiltinAdapter, uiBuiltinAdapters, uiBuiltinComponentDescriptions,
  uiBuiltinCornerBadge, uiBuiltinDescription, uiBuiltinFieldProblem, uiBuiltinPrefabPublicField, uiBuiltinPrefabPublicFields,
  uiBuiltinReferenceFields, uiCornerBadgeForHost, uiBuiltinRenderRoute,
} from '../src/core/ui-builtin-components';
import { insertUiObject, addUiObjectComponent } from '../src/core/ui-objects';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, restoreUiPrefabField, setUiPrefabExposedField, setUiPrefabInstanceField, uiPrefabOverrides, updateUiPrefabFromInstance, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { requireProjectFormat } from '../src/core/project-format';
import { createScreens } from '../src/runtime/screens';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
type UiVisual = Pick<typeof import('../src/renderer/UiComponentVisual'), 'UiComponentContent'>;
let visualRenderer: Promise<UiVisual> | undefined;

function component(id: string, kind: UiComponent['kind'], page: UiComponent['page'] = 'main'): UiComponent {
  return { id, kind, page, text: `${id} 内容`, x: .1, y: .1, width: .3, height: .12 };
}

function loadVisual(): Promise<UiVisual> {
  return visualRenderer ??= build({
    stdin: {
      contents: "export { UiComponentContent } from './src/renderer/UiComponentVisual';",
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  }).then(result => {
    const module = { exports: {} as UiVisual };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

function prefabFixture() {
  const project = createProject('内置角标预制体');
  const rootComponent = insertUiObject(project, 'ui:main', undefined, { name: '预制体对象' });
  const image = addUiObjectComponent(project, 'ui:main', rootComponent.id, 'image', { name: '角标宿主' });
  image.scriptBehaviors = [createUiBuiltinMount(uiBuiltinCornerBadge, 'badge_mount')];
  image.scriptBehaviors[0].builtin!.fields.label = '来源默认值';
  requireProjectFormat(project, uiBuiltinCornerBadge.minimumProjectFormat);
  const prefab = createUiPrefab(project, 'ui:main', [rootComponent.id], '角标预制体');
  const sourceImage = prefab.components.find(item => item.kind === 'image')!;
  const path = 'scriptBehaviors.ui.cornerBadge.fields.label';
  setUiPrefabExposedField(project, prefab.id, sourceImage.id, path, '预制体短签');
  return { project, rootComponent, image, prefab, sourceImage, path };
}

test('所有旧内置种类都注册了可消费的描述化适配器', () => {
  const project = createProject('描述适配器');
  assert.deepEqual(Object.keys(uiBuiltinAdapters).sort(), [...uiComponentKinds].sort());
  for (const kind of uiComponentKinds) {
    const legacy = uiComponentCatalog[kind], adapter = uiBuiltinAdapter(kind);
    const owner = component(`adapter_${kind}`, kind, legacy.requiredPage ?? 'custom');
    const contract = uiComponentContract(project, owner);
    assert.equal(adapter.type, `ui.${kind}`);
    assert.equal(uiBuiltinDescription(adapter.type), adapter);
    assert.equal(contract.type, adapter.type);
    assert.equal(contract.description, adapter);
    assert.equal(contract.editorRenderRoute, uiBuiltinRenderRoute(kind, 'editor'));
    assert.equal(contract.playerRenderRoute, uiBuiltinRenderRoute(kind, 'player'));
    assert.equal(contract.minimumProjectFormat, legacy.minimumProjectFormat);
    assert.deepEqual(adapter.events, legacy.events);
    assert.equal(contract.allowedPages.includes(owner.page), true);
    assert.deepEqual(Object.keys(contract.fields).sort(), contract.properties.map(property => property.id).sort());
    for (const property of contract.properties) assert.equal(property.field.name, property.name);
  }
  assert.ok(uiBuiltinComponentDescriptions.has(uiBuiltinCornerBadge.type));
  assert.equal(project.schemaVersion, createProject().schemaVersion);
});

test('角标描述限制宿主、校验素材引用并生成只公开的字段路径', () => {
  const project = createProject('角标描述'), image = component('image_host', 'image'), text = component('text_host', 'text');
  project.assets.push({ id: 'badge_art', name: '角标图标', kind: 'image', path: 'assets/badge.png' });
  const mount = createUiBuiltinMount(uiBuiltinCornerBadge, 'badge');
  mount.builtin.fields.asset = 'badge_art';
  mount.builtin.fields.label = 'NEW';
  image.scriptBehaviors = [mount];
  assert.equal(uiBuiltinAcceptsHost(uiBuiltinCornerBadge, image), true);
  assert.equal(uiBuiltinAcceptsHost(uiBuiltinCornerBadge, text), true);
  assert.equal(uiBuiltinAcceptsHost(uiBuiltinCornerBadge, component('container', 'panel')), false);
  assert.equal(uiBuiltinFieldProblem(project, image, mount.builtin, [image, text]), undefined);
  assert.deepEqual(uiBuiltinReferenceFields(mount.builtin), [{ fieldId: 'asset', type: 'asset', list: false, value: 'badge_art' }]);
  assert.deepEqual(uiBuiltinPrefabPublicFields(image).map(field => field.path), [
    'scriptBehaviors.ui.cornerBadge.fields.asset', 'scriptBehaviors.ui.cornerBadge.fields.label',
    'scriptBehaviors.ui.cornerBadge.fields.position', 'scriptBehaviors.ui.cornerBadge.fields.scale',
  ]);
  assert.equal(uiBuiltinPrefabPublicField(image, 'scriptBehaviors.ui.cornerBadge.fields.label')?.value, 'NEW');

  const missingAsset = structuredClone(mount.builtin);
  missingAsset.fields.asset = 'missing_art';
  assert.match(uiBuiltinFieldProblem(project, image, missingAsset) ?? '', /素材不存在/);
  const unknown = structuredClone(mount.builtin);
  unknown.fields.extra = '不可识别';
  assert.match(uiBuiltinFieldProblem(project, image, unknown) ?? '', /不在内置组件/);
  assert.equal(uiBuiltinPrefabPublicField(image, 'scriptBehaviors.ui.cornerBadge.fields.hidden'), undefined);
});

test('编辑器画布与 Ren’Py 运行时在文字、按钮和图像宿主渲染同一角标', async () => {
  const project = createProject('三种角标宿主');
  project.assets.push({ id: 'badge_art', name: '新物品图标', kind: 'image', path: 'assets/badge.png' });
  const hosts = (['text', 'button', 'image'] as const).map((kind, index) => {
    const host = component(`badge_${kind}`, kind);
    const mount = createUiBuiltinMount(uiBuiltinCornerBadge, `mount_${kind}`);
    mount.builtin.fields = { ...mount.builtin.fields, asset: 'badge_art', label: `NEW${index}`, position: 'bottomLeft', scale: .35 };
    host.scriptBehaviors = [mount];
    project.ui.components.push(host);
    return host;
  });
  const Visual = await loadVisual();
  for (const host of hosts) {
    const badge = uiCornerBadgeForHost(project, host, 'editor');
    assert.ok(badge, host.kind);
    const markup = renderToStaticMarkup(createElement(Visual.UiComponentContent, { project, component: host, assetUrl: id => `/assets/${id}.png`, scale: 1 }));
    assert.ok(markup.includes(`data-ui-builtin-overlay="${badge.mountId}"`), host.kind);
    assert.ok(markup.includes(`src="/assets/badge_art.png"`), host.kind);
    assert.ok(markup.includes(`NEW${hosts.indexOf(host)}`), host.kind);
  }

  const screens = createScreens(project);
  for (const host of hosts) {
    assert.ok(screens.includes(`vn_builtin_mount_${host.kind}`), host.kind);
    assert.ok(screens.includes(`NEW${hosts.indexOf(host)}`), host.kind);
  }
  const image = hosts.find(host => host.kind === 'image')!;
  image.scriptBehaviors![0].enabled = false;
  assert.equal(uiCornerBadgeForHost(project, image, 'player'), undefined);
  assert.ok(!createScreens(project).includes('vn_builtin_mount_image'));
});

test('公开角标字段在模板更新中保留实例覆盖并支持单字段恢复', () => {
  const { project, prefab, sourceImage, path } = prefabFixture();
  const firstRoot = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const secondRoot = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const [writer, local] = project.ui.prefabInstances!.filter(instance => [firstRoot, secondRoot].includes(instance.rootId));
  const componentFor = (instanceId: string) => {
    const instance = project.ui.prefabInstances!.find(item => item.id === instanceId)!;
    return project.ui.components.find(item => item.id === instance.ids[sourceImage.id])!;
  };
  const writerImage = componentFor(writer.id), localImage = componentFor(local.id);
  writerImage.scriptBehaviors![0].builtin!.fields.label = '新版来源值';
  writerImage.scriptBehaviors![0].enabled = false;
  writerImage.scriptBehaviors![0].name = '新到货角标';
  localImage.scriptBehaviors![0].builtin!.fields.label = '本地短签';
  assert.ok(uiPrefabOverrides(project, local.id).some(item => item.componentId === localImage.id && item.path === path));

  updateUiPrefabFromInstance(project, writer.id);
  assert.equal(prefab.components.find(item => item.id === sourceImage.id)?.scriptBehaviors?.[0].builtin?.fields.label, '新版来源值');
  updateUiPrefabInstance(project, local.id);
  assert.equal(uiBuiltinPrefabPublicField(componentFor(local.id), path)?.value, '本地短签');
  assert.equal(componentFor(local.id).scriptBehaviors![0].enabled, false);
  assert.equal(componentFor(local.id).scriptBehaviors![0].name, '新到货角标');
  assert.equal(uiCornerBadgeForHost(project, componentFor(local.id), 'player'), undefined);
  assert.deepEqual(uiPrefabOverrides(project, local.id).filter(item => item.componentId === localImage.id).map(item => item.path), [path]);
  restoreUiPrefabField(project, local.id, localImage.id, path);
  assert.equal(uiBuiltinPrefabPublicField(componentFor(local.id), path)?.value, '新版来源值');

  const field = project.ui.prefabs!.find(item => item.id === prefab.id)!.exposed[0];
  setUiPrefabInstanceField(project, local.id, field.id, '显式设置');
  assert.equal(uiBuiltinPrefabPublicField(componentFor(local.id), path)?.value, '显式设置');
});

test('本地停用和来源更新的角标字段独立合并，保留两方新增挂载的身份和顺序', () => {
  const { project, prefab, sourceImage } = prefabFixture();
  const graph = createBlueprintGraph('function', '同页记录组件'); graph.componentDefinition = { version: 2 }; project.blueprints.push(graph);
  const mount = (id: string) => ({ version: 2 as const, id, graphId: graph.id, definition: true as const, event: 'show' as const, inputs: {} });
  instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const instance = project.ui.prefabInstances![0], sourceHost = prefab.components.find(item => item.id === sourceImage.id)!;
  const host = () => project.ui.components.find(item => item.id === instance.ids[sourceImage.id])!;
  const localBadge = host().scriptBehaviors![0]; localBadge.enabled = false;
  host().scriptBehaviors!.push(mount('instance_added'));
  sourceHost.scriptBehaviors![0].builtin!.fields.position = 'bottomLeft';
  sourceHost.scriptBehaviors!.unshift(mount('source_added')); prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  const [added, badge, local] = host().scriptBehaviors!;
  assert.equal(added.id, project.ui.prefabInstances![0].ids.source_added); assert.notEqual(added.id, 'source_added');
  assert.equal(badge.id, localBadge.id); assert.equal(badge.enabled, false); assert.equal(badge.builtin?.fields.position, 'bottomLeft');
  assert.equal(local.id, 'instance_added');
  const currentSource = project.ui.prefabs![0]; currentSource.components.find(item => item.id === sourceImage.id)!.scriptBehaviors!.shift(); currentSource.revision++;
  updateUiPrefabInstance(project, instance.id);
  assert.deepEqual(host().scriptBehaviors!.map(item => item.id), [badge.id, local.id]);
});

for (const deletion of ['来源', '实例'] as const) test(`${deletion}删除另一方已修改的角标挂载时不推进基准，不吞掉修改`, () => {
  const { project, prefab, sourceImage } = prefabFixture(); prefab.exposed = [];
  instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const instance = project.ui.prefabInstances![0], source = prefab.components.find(item => item.id === sourceImage.id)!;
  const local = project.ui.components.find(item => item.id === instance.ids[sourceImage.id])!;
  const removed = deletion === '来源' ? source : local, modified = deletion === '来源' ? local : source;
  delete removed.scriptBehaviors; modified.scriptBehaviors![0].builtin!.fields.label = '需要保留'; prefab.revision++;
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, instance.id);
  assert.equal(plan.candidate, undefined); assert.match(plan.problems.join('；'), /图标角标.*删除.*修改/);
  assert.throws(() => updateUiPrefabInstance(project, instance.id), /删除.*修改/); assert.deepEqual(project, before);
});

test('实例与来源各自新增同型角标时不擅自合并不同身份', () => {
  const { project, prefab, sourceImage } = prefabFixture(); prefab.exposed = [];
  const source = prefab.components.find(item => item.id === sourceImage.id)!; delete source.scriptBehaviors;
  instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const instance = project.ui.prefabInstances![0], local = project.ui.components.find(item => item.id === instance.ids[sourceImage.id])!;
  source.scriptBehaviors = [createUiBuiltinMount(uiBuiltinCornerBadge, 'source_badge')]; prefab.revision++;
  local.scriptBehaviors = [createUiBuiltinMount(uiBuiltinCornerBadge, 'local_badge')];
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, instance.id);
  assert.equal(plan.candidate, undefined); assert.match(plan.problems.join('；'), /两个“图标角标”/); assert.deepEqual(project, before);
});
