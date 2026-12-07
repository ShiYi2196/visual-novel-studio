import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { createProject } from '../src/core/model';
import { canOrganizeContent, canRemoveContent, canRenameContent, projectContent } from '../src/core/content-browser';
import { contentPackageCatalog, contentResourceDestination, queryContentPackages } from '../src/core/content-packages';
import { officialBaseBrowserId, officialBaseContentKey, officialBaseSourceKey, withOfficialBaseCatalog } from '../src/core/official-base-catalog';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';

test('内置目录复用资源查询，浏览不修改作品或将原件装入作品', async () => {
  const { source } = await readOfficialBasePackage(path.resolve('resources'));
  const project = createProject('普通作品'), before = structuredClone(project), sourceBefore = structuredClone(source);
  const items = projectContent(project), original = contentPackageCatalog(project, items), catalog = withOfficialBaseCatalog(original, source);
  assert.equal(catalog.packages.length, 1);
  const entry = catalog.packages[0];
  assert.equal(entry.record.id, officialBaseBrowserId);
  assert.equal(entry.items.length, 23);
  assert.deepEqual([...entry.folders.values()].map(folder => folder.name).sort(), ['组件', '预制体'].sort());
  const options = { kinds: [], query: '', scope: 'folder', source: 'packages', packageId: officialBaseBrowserId, catalog } as const;
  const query = (folder?: string, text = '') => queryContentPackages(project, items, { ...options, kinds: [], packageFolderId: folder, query: text });
  assert.equal(query().childFolders.length, 2);
  assert.equal(query(JSON.stringify(['组件'])).visible.length, 3);
  assert.equal(query(JSON.stringify(['预制体'])).visible.length, 20);
  assert.deepEqual(query(JSON.stringify(['组件']), '点击计数').visible.map(item => item.name), ['点击计数']);
  assert.equal(query(JSON.stringify(['预制体']), '点击计数').visible.length, 0);
  assert.deepEqual(catalog.projectItems, original.projectItems);
  assert.deepEqual(project, before); assert.deepEqual(source, sourceBefore);
  assert.equal(original.packages.length, 0);
});

test('内置原件与相同ID的项目资源不混淆，全部搜索可区分来源且原件不可改名删除移动', async () => {
  const { source } = await readOfficialBasePackage(path.resolve('resources'));
  const project = createProject('同名资源');
  project.blueprints.push(structuredClone(source.project.blueprints.find(graph => graph.id === 'studio_countdown')!));
  const items = projectContent(project), catalog = withOfficialBaseCatalog(contentPackageCatalog(project, items), source);
  const result = queryContentPackages(project, items, { kinds: ['component'], query: '倒计时', scope: 'all', source: 'project', catalog });
  assert.equal(result.visible.length, 2);
  const original = result.visible.find(item => item.readOnly)!, local = result.visible.find(item => !item.readOnly)!;
  assert.equal(original.key, officialBaseContentKey(local.key));
  assert.equal(officialBaseSourceKey(original.key), local.key);
  assert.equal(officialBaseSourceKey(local.key), undefined);
  assert.equal(catalog.graphPreviews.get(original.key)?.graph.id, local.id);
  assert.equal(catalog.graphPreviews.has(local.key), false);
  assert.equal(canOrganizeContent(original), false); assert.equal(canRemoveContent(original), false); assert.equal(canRenameContent(original), false);
  assert.equal(canOrganizeContent(local), true); assert.equal(canRemoveContent(local), true);
  assert.equal(catalog.sources.get(original.key)?.[0].id, officialBaseBrowserId);
  assert.equal(catalog.sources.has(local.key), false);
  assert.equal(contentResourceDestination(project, catalog, local.key)?.source, 'project');
  assert.equal(contentResourceDestination(project, catalog, original.key)?.packageId, officialBaseBrowserId);
  const projectOnly = queryContentPackages(project, items, { kinds: [], query: '', scope: 'folder', source: 'project', catalog });
  assert.ok(projectOnly.visible.some(item => item.key === local.key));
  assert.ok(projectOnly.visible.every(item => !officialBaseSourceKey(item.key)));
});

test('未加载内置源时沿用项目目录，不生成假资源或持久化安装记录', () => {
  const project = createProject(), catalog = contentPackageCatalog(project);
  assert.equal(withOfficialBaseCatalog(catalog), catalog);
});
