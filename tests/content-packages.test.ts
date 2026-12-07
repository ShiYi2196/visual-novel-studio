import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { contentState, createContentFolder, moveContent, projectContent, removeContentSelection, renameContent } from '../src/core/content-browser';
import { packageGraphKey } from '../src/core/content-package-page-graphs';
import { contentPackageCatalog, contentResourceDestination, packageFolderTrail, packageItemFolders, queryContentPackages } from '../src/core/content-packages';
import { queryContent } from '../src/core/content-query';
import { extensionMediaPath } from '../src/core/extension-package';
import type { InstalledExtension, ManagedExtensionResource } from '../src/core/extension-state';
import { createProject, type Project } from '../src/core/model';
import { uiBehaviorProjectFormat } from '../src/core/project-format';
import { createUiEventGraph } from '../src/core/ui-logic';
import { adopt, control, expectCandidate, install, packageSource, pageProject, sayPage } from './helpers/extension-packages';

function installed(id: string, name: string, resources: ManagedExtensionResource[]): InstalledExtension {
  return {
    id, name, version: '1.0.0', bindings: {}, idMap: {}, resources,
    manifest: {
      format: 'vns-extension', formatVersion: 2, id, name, version: '1.0.0', author: '测试作者', license: '允许测试', description: '', dependencies: [], bindings: [],
      provides: [{ kind: 'page', id: 'dialogue', name: '对话页', slot: 'say' }], project: '0'.repeat(64), files: [],
    },
  };
}

function fixture(): Project {
  const project = createProject('资源分区');
  const packageAsset = { id: 'shared', name: '纸页素材', kind: 'image' as const, path: 'assets/paper.png', externalPath: 'C:\\packages\\paper\\paper.png' };
  project.assets = [packageAsset, { id: 'local', name: '作品插图', kind: 'image', path: 'assets/local.png' }];
  const graph = createBlueprintGraph('function', '展开蓝图'); graph.id = 'shared';
  const pageEvent = createBlueprintGraph('function', '纸页事件'); pageEvent.id = 'page_event';
  const missingEvent = createBlueprintGraph('function', '尚未采用的事件'); missingEvent.id = 'missing_event';
  const localGraph = createBlueprintGraph('function', '作品蓝图'); localGraph.id = 'local_graph';
  const timeline = createBlueprintGraph('effect', '纸页演出'); timeline.id = 'preset'; timeline.timelineComponent = true;
  project.blueprints = [graph, pageEvent, localGraph]; project.timelinePresets = [timeline];
  const common = { baselineVersion: '1.0.0' };
  project.extensions = { formatVersion: 2, adoptions: [], installed: [
    installed('kit.media', '纸页界面', [
      { ...common, kind: 'asset', id: 'paper', name: '纸页素材', projectId: 'shared', baseline: structuredClone(packageAsset) },
      { ...common, kind: 'page', id: 'dialogue', name: '对话页', projectId: 'local_graph', slot: 'say',
        baseline: { components: [], settings: {}, logic: { graphs: [missingEvent], variables: [], animations: [] } },
        local: { components: [], settings: {}, logic: { graphs: [pageEvent], variables: [], animations: [] } } },
      { ...common, kind: 'theme', id: 'height', name: '对白高度', projectId: 'preset', slot: 'dialogueHeight', baseline: { value: .4 } },
      { ...common, kind: 'flowStyle', id: 'frame', name: '纸页边框', projectId: 'shared', baseline: { id: 'shared', name: '纸页边框' } },
    ]),
    installed('kit.logic', '展开逻辑', [
      { ...common, kind: 'blueprint', id: 'expand', name: graph.name, projectId: graph.id, baseline: structuredClone(graph) },
      { ...common, kind: 'blueprint', id: 'performance', name: timeline.name, projectId: timeline.id, baseline: structuredClone(timeline) },
    ]),
  ] };
  return project;
}

function keys(items: ReturnType<typeof projectContent>) { return items.map(item => item.key).sort(); }
const unadoptedKey = packageGraphKey('kit.media', 'missing_event');

test('组件定位按实际资源键寻找项目目录，不依赖名称并处理无效文件夹和缺失资源', () => {
  const project = fixture();
  project.contentBrowser = { folders: [{ id: 'logic', name: '我的组件' }], assignments: { 'blueprint:local_graph': 'logic' }, favorites: [] };
  const before = structuredClone(project);
  assert.deepEqual(contentResourceDestination(project, contentPackageCatalog(project), 'blueprint:local_graph'), { key: 'blueprint:local_graph', source: 'project', folderId: 'logic' });
  assert.equal(contentResourceDestination(project, contentPackageCatalog(project), 'blueprint:missing_event'), undefined);
  assert.deepEqual(project, before);
  project.contentBrowser.folders = [];
  assert.equal(contentResourceDestination(project, contentPackageCatalog(project), 'blueprint:local_graph')?.folderId, '');
});

test('定位扩展实际定义而非同名资源，归档副本不会抹掉安装来源', () => {
  const project = fixture();
  project.blueprints.find(graph => graph.id === 'local_graph')!.name = '展开蓝图';
  project.contentBrowser = { folders: [{ id: 'logic', name: '本项目' }], assignments: { 'blueprint:shared': 'logic' }, favorites: [] };
  const before = structuredClone(project), catalog = contentPackageCatalog(project);
  assert.deepEqual(contentResourceDestination(project, catalog, 'blueprint:shared'), { key: 'blueprint:shared', source: 'packages', packageId: 'kit.logic', folderId: JSON.stringify(['蓝图']) });
  assert.equal(contentResourceDestination(project, catalog, 'blueprint:local_graph')?.source, 'project');
  assert.equal(contentResourceDestination(project, catalog, unadoptedKey)?.packageId, 'kit.media');
  assert.deepEqual(project, before);
});

test('安装来源按资源种类匹配，页面事件属于原包，主题和外观不假装资源文件', () => {
  const project = fixture(), before = structuredClone(project), catalog = contentPackageCatalog(project);
  assert.deepEqual(keys(catalog.packages[0].items), ['asset:shared', 'blueprint:page_event', unadoptedKey]);
  assert.deepEqual(keys(catalog.packages[1].items), ['blueprint:shared', 'timeline:preset']);
  assert.equal(catalog.sources.get('asset:shared')?.[0].id, 'kit.media');
  assert.equal(catalog.sources.get('blueprint:shared')?.[0].id, 'kit.logic');
  assert.equal(catalog.sources.has('blueprint:local_graph'), false);
  assert.equal(catalog.sources.has('blueprint:missing_event'), false);
  assert.equal(catalog.packages[0].pages, 1);
  assert.equal(catalog.packages[0].themes, 1);
  assert.equal(catalog.packages[0].flowStyles, 1);
  assert.deepEqual(project, before);
});

test('页面事件图未采用时可只读预览，采用后切换成同一来源的实际可编辑图', () => {
  const author = pageProject([control('note', 'say', 'text', { binding: 'dialogue' })]);
  createUiEventGraph(author, 'ui:say', '对话页');
  const source = packageSource('kit.events', '1.0.0', author, [sayPage()]);
  const installedProject = expectCandidate(install(createProject('作品'), source));
  const resource = installedProject.extensions!.installed[0].resources.find(entry => entry.kind === 'page');
  assert.ok(resource?.kind === 'page');
  const graphId = resource.baseline.logic?.graphs[0]?.id;
  assert.ok(graphId);
  const key = 'blueprint:' + graphId;
  assert.equal(projectContent(installedProject).some(item => item.key === key), false);
  const previewKey = packageGraphKey(source.manifest.id, graphId);
  const installedCatalog = contentPackageCatalog(installedProject);
  assert.deepEqual(keys(installedCatalog.packages[0].items), [previewKey]);
  const previewItem = projectContent(installedProject).find(item => item.key === previewKey)!;
  assert.equal(previewItem.readOnly, true);
  assert.deepEqual(installedCatalog.graphPreviews.get(previewKey)?.graph, resource.baseline.logic?.graphs[0]);
  assert.equal(installedCatalog.projectItems.some(item => item.key === previewKey), false);
  const before = structuredClone(installedProject);
  renameContent(installedProject, previewItem, '不允许改名');
  assert.equal(removeContentSelection(installedProject, [previewKey]), 0);
  assert.equal(moveContent(installedProject, [previewKey]), 0);
  assert.deepEqual(installedProject, before);
  const adoptedProject = adopt(installedProject, source.manifest.id, resource.id);
  const items = projectContent(adoptedProject), catalog = contentPackageCatalog(adoptedProject, items);
  const item = catalog.packages[0].items.find(entry => entry.key === key);
  assert.equal(items.some(entry => entry.key === key), false);
  assert.ok(item);
  assert.match(item.detail, /^界面事件/);
  assert.equal(item.readOnly, undefined);
  assert.equal(item.pageOwned, true);
  assert.deepEqual(keys(catalog.packages[0].items), [key]);
  assert.equal(catalog.projectItems.some(entry => entry.key === key), false);
  assert.equal(catalog.graphPreviews.size, 0);
  assert.deepEqual(keys(queryContentPackages(adoptedProject, items, { kinds: ['blueprint'], query: '', scope: 'folder', source: 'packages', packageId: source.manifest.id, packageFolderId: catalog.packages[0].locations.get(key), catalog }).visible), [key]);
  const search = { kinds: ['blueprint'] as const, query: item.name, catalog };
  assert.equal(queryContentPackages(adoptedProject, items, { ...search, kinds: [...search.kinds], scope: 'folder', source: 'packages' }).matching.some(entry => entry.key === key), true);
  assert.equal(queryContentPackages(adoptedProject, items, { ...search, kinds: [...search.kinds], scope: 'all', source: 'project' }).visible.some(entry => entry.key === key), false);
});

test('项目资源默认隐藏包内容，扩展包根目录展示分类而非平铺，保留全局匹配数量', () => {
  const project = fixture(), items = projectContent(project);
  const options = { kinds: ['image', 'blueprint', 'timeline'] as const, query: '', scope: 'folder' as const };
  const local = queryContentPackages(project, items, { ...options, kinds: [...options.kinds], source: 'project' });
  assert.deepEqual(keys(local.visible), ['asset:local', 'blueprint:local_graph']);
  assert.equal(local.matching.length, 7);
  const allPackages = queryContentPackages(project, items, { ...options, kinds: [...options.kinds], source: 'packages' });
  assert.deepEqual(keys(allPackages.visible), []);
  assert.deepEqual(allPackages.childFolders, []);
  const media = queryContentPackages(project, items, { ...options, kinds: [...options.kinds], source: 'packages', packageId: 'kit.media' });
  assert.deepEqual(keys(media.visible), []);
  assert.deepEqual(media.childFolders.map(folder => folder.name).sort(), ['图片', '蓝图'].sort());
  assert.deepEqual(queryContentPackages(project, items, { ...options, kinds: [...options.kinds], source: 'packages', packageId: 'missing' }).visible, []);
});

test('显式项目目录归档同时展示包资源，取消归档后只在包中出现，身份路径和来源不变', () => {
  const project = fixture(), folder = createContentFolder(project, '素材归档')!, nested = createContentFolder(project, '第一章', folder)!;
  const resources = structuredClone(project.extensions!.installed), asset = structuredClone(project.assets[0]);
  assert.equal(moveContent(project, ['asset:shared', 'blueprint:shared'], nested), 2);
  const items = projectContent(project), catalog = contentPackageCatalog(project, items);
  const options = { kinds: [], query: '', scope: 'folder' as const, catalog };
  assert.deepEqual(keys(queryContentPackages(project, items, { ...options, source: 'project', folderId: nested }).visible), ['asset:shared', 'blueprint:shared']);
  assert.deepEqual(keys(queryContentPackages(project, items, { ...options, source: 'packages', packageId: 'kit.media', packageFolderId: catalog.packages[0].locations.get('asset:shared') }).visible), ['asset:shared']);
  assert.deepEqual(keys(queryContentPackages(project, items, { ...options, source: 'packages', packageId: 'kit.logic', packageFolderId: catalog.packages[1].locations.get('blueprint:shared') }).visible), ['blueprint:shared']);
  assert.deepEqual(project.assets[0], asset);
  assert.deepEqual(project.extensions!.installed, resources);
  moveContent(project, ['asset:shared']);
  const unassigned = contentPackageCatalog(project);
  assert.equal(unassigned.projectItems.some(item => item.key === 'asset:shared'), false);
  assert.equal(unassigned.packages[0].items.some(item => item.key === 'asset:shared'), true);
});

test('全局搜索与收藏跨越两个分区，类型筛选仍可组合，包名搜索可使用统一搜索文本', () => {
  const project = fixture(), items = projectContent(project);
  contentState(project).favorites = ['asset:shared', 'timeline:preset', 'blueprint:local_graph'];
  const all = queryContentPackages(project, items, { kinds: [], query: '纸页', scope: 'all', source: 'packages', packageId: 'kit.logic' });
  assert.deepEqual(keys(all.visible), ['asset:shared', 'blueprint:page_event', unadoptedKey, 'timeline:preset']);
  assert.deepEqual(all.childFolders, []);
  const favorites = queryContentPackages(project, items, { kinds: ['image', 'timeline', 'blueprint'], query: '', scope: 'favorites', source: 'project' });
  assert.deepEqual(keys(favorites.visible), ['asset:shared', 'blueprint:local_graph', 'timeline:preset']);
  const types = queryContentPackages(project, items, { kinds: ['blueprint'], query: '', scope: 'folder', source: 'packages', packageId: 'kit.logic' });
  assert.deepEqual(keys(types.visible), []);
  assert.deepEqual(types.childFolders.map(folder => folder.name), ['蓝图']);
  const catalog = contentPackageCatalog(project, items);
  const searchText = new Map(items.map(item => [item.key, `${item.name} ${catalog.sources.get(item.key)?.map(record => record.name).join(' ') ?? ''}`]));
  const byPackage = queryContentPackages(project, items, { kinds: [], query: '展开逻辑', scope: 'all', source: 'project', searchText, catalog });
  assert.deepEqual(keys(byPackage.visible), ['blueprint:shared', 'timeline:preset']);
});

test('无效项目归档不能使包资源泄漏到项目视图，按目录过滤只保留真正的项目匹配', () => {
  const project = fixture(), root = createContentFolder(project, '归档')!, nested = createContentFolder(project, '图片', root)!;
  contentState(project).assignments['asset:shared'] = 'missing';
  moveContent(project, ['asset:local'], nested);
  const items = projectContent(project), options = { kinds: ['image'] as const, query: '', scope: 'folder' as const, source: 'project' as const };
  const result = queryContentPackages(project, items, { ...options, kinds: [...options.kinds] });
  assert.equal(result.visible.length, 0);
  assert.deepEqual(result.childFolders.map(folder => folder.id), [root]);
  assert.deepEqual(keys(queryContentPackages(project, items, { ...options, kinds: [...options.kinds], folderId: nested }).visible), ['asset:local']);
  assert.equal(contentPackageCatalog(project).projectItems.some(item => item.key === 'asset:shared'), false);
});

test('已不存在的素材不会出现虚假列表项，解除关联后不显示包内只读图', () => {
  const project = fixture();
  project.assets = project.assets.filter(asset => asset.id !== 'shared');
  assert.deepEqual(keys(contentPackageCatalog(project).packages[0].items), ['blueprint:page_event', unadoptedKey]);
  project.extensions!.installed = [];
  project.extensions!.credits = [{ id: 'kit.media', name: '纸页界面', version: '1.0.0', author: '测试作者', license: '允许测试', resourceIds: ['shared'] }];
  const catalog = contentPackageCatalog(project);
  assert.equal(catalog.packages.length, 0);
  assert.equal(catalog.sources.size, 0);
  assert.deepEqual(keys(catalog.projectItems), keys(projectContent(project)));
});

test('按清单还原内容寻址素材的原目录，搜索可进入匹配子目录，归档不改变包内位置', () => {
  const project = fixture(), record = project.extensions!.installed[0];
  const asset = record.resources.find(resource => resource.kind === 'asset')!;
  const filename = 'assets/界面/对话/纸张.png', digest = 'b'.repeat(64);
  record.manifest.files = [{ path: filename, sha256: digest }];
  asset.baseline.path = project.assets[0].path = extensionMediaPath(digest, filename);
  const storage = createContentFolder(project, '其他用途')!;
  moveContent(project, ['asset:shared'], storage);
  const items = projectContent(project), catalog = contentPackageCatalog(project, items), entry = catalog.packages[0];
  const target = entry.locations.get('asset:shared');
  const names = (folderId?: string) => packageFolderTrail(entry, folderId).map(folder => folder.name);
  assert.deepEqual(names(target), ['界面', '对话']);
  assert.deepEqual(names(entry.locations.get(unadoptedKey)), ['蓝图', '页面逻辑', '对话页']);
  const search = (packageFolderId?: string) => queryContentPackages(project, items, { kinds: ['image'], query: '纸张.png', scope: 'folder', source: 'packages', packageId: entry.record.id, packageFolderId, catalog });
  const root = search();
  assert.deepEqual(keys(root.visible), []);
  assert.deepEqual(root.childFolders.map(folder => folder.name), ['界面']);
  assert.deepEqual(search(root.childFolders[0].id).childFolders.map(folder => folder.name), ['对话']);
  assert.deepEqual(keys(search(target).visible), ['asset:shared']);
  assert.equal(project.contentBrowser?.assignments['asset:shared'], storage);
  assert.equal(project.assets[0].path, extensionMediaPath(digest, filename));
});

test('用途分类区分组件、文本行为、普通蓝图和演出，保留组件图身份', () => {
  const project = fixture(), record = project.extensions!.installed[1];
  const script = createBlueprintGraph('function', '文本行为'); script.id = 'behavior';
  script.script = { language: 'vns-ts', version: 1, source: '' };
  const component = createBlueprintGraph('function', '角标组件'); component.id = 'component';
  component.componentDefinition = { version: 2, targets: {} };
  project.blueprints.push(script, component);
  record.resources.push({ kind: 'blueprint', id: script.id, projectId: script.id, name: script.name, baseline: structuredClone(script), baselineVersion: '1.0.0' });
  record.resources.push({ kind: 'blueprint', id: component.id, projectId: component.id, name: component.name, baseline: structuredClone(component), baselineVersion: '1.0.0' });
  const items = projectContent(project), entry = contentPackageCatalog(project, items).packages[1];
  const location = (key: string) => packageFolderTrail(entry, entry.locations.get(key)).map(folder => folder.name);
  assert.equal(items.find(item => item.key === 'blueprint:component')?.kind, 'component');
  assert.equal(entry.components, 1);
  assert.deepEqual(location('blueprint:component'), ['组件']);
  assert.deepEqual(location('blueprint:behavior'), ['脚本']);
  assert.deepEqual(location('blueprint:shared'), ['蓝图']);
  assert.deepEqual(location('timeline:preset'), ['演出']);
});

test('旧包内共用组件仍只有一个资源身份，按挂载页面分类', () => {
  const sourceText = 'function update(target: component): void { setText(target, "更新"); }';
  const graph = { ...createBlueprintGraph('function', '更新界面文字'), id: 'update_text', nodes: [],
    script: { language: 'vns-ts' as const, version: 2 as const, source: sourceText },
    ...behaviorScriptPins(compileBehaviorScript(sourceText, { version: 2 })), componentDefinition: { version: 2 as const, targets: { target: 'text' as const } } };
  const author = pageProject([
    control('say_owner', 'say', 'panel', { objectRoot: true, scriptBehaviors: [{ version: 2 as const, id: 'say_behavior', graphId: graph.id, definition: true,
      event: 'click', sourceId: 'say_button', inputs: { target: { source: 'component', componentId: 'say_text' } } }] }),
    control('say_button', 'say', 'button', { parentId: 'say_owner' }),
    control('say_text', 'say', 'text', { parentId: 'say_owner', binding: 'dialogue' }),
    control('main_owner', 'main', 'panel', { objectRoot: true, scriptBehaviors: [{ version: 2 as const, id: 'main_behavior', graphId: graph.id, definition: true,
      event: 'click', sourceId: 'main_button', inputs: { target: { source: 'component', componentId: 'main_text' } } }] }),
    control('main_button', 'main', 'button', { parentId: 'main_owner' }),
    control('main_text', 'main', 'text', { parentId: 'main_owner' }),
  ]);
  author.schemaVersion = 23;
  author.blueprints = [graph];
  const source = packageSource('kit.named', '1.0.0', author, [sayPage('dialogue', '对话页'), { kind: 'page', id: 'title', name: '启动页', slot: 'main' }]);
  const project = expectCandidate(install(createProject('作品'), source)), record = project.extensions!.installed[0];
  const definition = record.resources.find(resource => resource.kind === 'blueprint' && resource.id === graph.id);
  assert.ok(definition?.kind === 'blueprint');
  assert.notEqual(definition.projectId, graph.id);
  assert.ok(record.resources.filter(resource => resource.kind === 'page').every(resource => !resource.baseline.logic?.graphs.length));
  const items = projectContent(project), catalog = contentPackageCatalog(project, items), entry = catalog.packages[0];
  const key = 'blueprint:' + definition.projectId;
  const keyFolders = packageItemFolders(entry, key);
  assert.deepEqual(keyFolders.map(id => packageFolderTrail(entry, id).map(folder => folder.name)).sort(),
    [['组件', '页面逻辑', '对话页'], ['组件', '页面逻辑', '启动页']].sort());
  assert.equal(entry.items.filter(item => item.key === key).length, 1);
  assert.equal(catalog.projectItems.some(item => item.key === key), false);
  assert.equal(catalog.graphPreviews.has(key), false);
  assert.equal(queryContentPackages(project, items, { scope: 'all', source: 'packages', query: '启动页', kinds: ['component'], catalog }).visible.filter(item => item.key === key).length, 1);
  assert.equal(queryContentPackages(project, items, { scope: 'all', source: 'packages', query: '启动页', kinds: ['blueprint'], catalog }).visible.some(item => item.key === key), false);
  for (const packageFolderId of keyFolders) assert.deepEqual(keys(queryContentPackages(project, items, {
    scope: 'folder', source: 'packages', packageId: record.id, packageFolderId, kinds: ['component'], query: '', catalog,
  }).visible), [key]);
});

test('旧作品不需要迁移，项目目录查询维持既有行为', () => {
  const project = createProject('旧作品');
  project.assets = [{ id: 'local', name: '图片', kind: 'image', path: 'assets/local.png' }];
  const folder = createContentFolder(project, '图片')!;
  moveContent(project, ['asset:local'], folder);
  const items = projectContent(project), options = { kinds: [], query: '', scope: 'folder' as const, folderId: folder };
  assert.deepEqual(queryContentPackages(project, items, { ...options, source: 'project' }), queryContent(project, items, options));
  assert.equal(contentPackageCatalog(project).packages.length, 0);
});
