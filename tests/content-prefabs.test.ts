import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiPrefab } from '../src/core/model';
import { contentState, createContentFolder, moveContent, projectContent, removeContentSelection, renameContent } from '../src/core/content-browser';
import { contentPackageCatalog, queryContentPackages } from '../src/core/content-packages';

function prefab(): UiPrefab {
  return {
    version: 1, id: 'shared', name: '设置行', revision: 1, rootId: 'source_root',
    components: [{ id: 'source_root', kind: 'image', page: 'preferences', text: '', assetId: 'picture', x: 0, y: 0, width: .8, height: .1 }],
    graphs: [], animations: [], bindings: [], exposed: [],
  };
}

test('资源浏览器按种类分开同编号素材和预制体，重命名不会修改实例标题', () => {
  const project = createProject();
  project.assets.push({ id: 'shared', name: '同编号素材', kind: 'image', path: 'assets/shared.png' });
  project.ui.prefabs = [prefab()];
  project.ui.components.push({ id: 'placed', kind: 'text', page: 'preferences', text: '音乐', x: 0, y: 0, width: .8, height: .1 });
  const item = projectContent(project).find(entry => entry.key === 'prefab:shared');
  assert.ok(item);
  assert.equal(item.kind, 'prefab');
  renameContent(project, item, '通用设置行');
  assert.equal(project.ui.prefabs[0].name, '通用设置行');
  assert.equal(project.assets.at(-1)?.name, '同编号素材');
  assert.equal(project.ui.components.at(-1)?.text, '音乐');
});

test('有实例的预制体删除保持原子性，解除关联后可连同仅被自身使用的素材删除', () => {
  const project = createProject(), definition = prefab();
  project.ui.prefabs = [definition];
  project.assets.push({ id: 'picture', name: '设置行底图', kind: 'image', path: 'assets/picture.png' });
  project.ui.prefabInstances = [{ id: 'instance', prefabId: definition.id, rootId: 'placed_root', pageId: 'ui:preferences', ids: { source_root: 'placed_root' }, bindings: {}, baseline: structuredClone(definition) }];
  const folder = createContentFolder(project, '组合资源')!;
  moveContent(project, ['prefab:shared', 'asset:picture'], folder);
  contentState(project).favorites = ['prefab:shared', 'asset:picture'];
  const before = structuredClone(project);
  assert.throws(() => removeContentSelection(project, ['folder:' + folder]), /仍被.*设置行/);
  assert.deepEqual(project, before);
  project.ui.prefabInstances = [];
  assert.throws(() => removeContentSelection(project, ['asset:picture']), /仍被.*设置行底图/);
  assert.equal(removeContentSelection(project, ['folder:' + folder]), 2);
  assert.deepEqual(project.ui.prefabs, []);
  assert.equal(project.assets.some(asset => asset.id === 'picture'), false);
  assert.deepEqual(project.contentBrowser?.favorites, []);
  assert.deepEqual(project.contentBrowser?.assignments, {});
});

test('预制体实例不会阻止删除同编号的无关素材，素材引用也不会阻止删除无实例的预制体', () => {
  const project = createProject(), definition = prefab();
  project.ui.prefabs = [definition];
  project.assets.push({ id: definition.id, name: '未使用的同编号素材', kind: 'image', path: 'assets/unrelated.png' });
  project.ui.prefabInstances = [{ id: 'instance', prefabId: definition.id, rootId: 'placed_root', pageId: 'ui:preferences', ids: { source_root: 'placed_root' }, bindings: {}, baseline: structuredClone(definition) }];
  assert.equal(removeContentSelection(project, ['asset:shared']), 1);
  assert.equal(project.ui.prefabs[0].id, 'shared');
  assert.equal(project.ui.prefabInstances.length, 1);
  project.ui.prefabInstances = [];
  project.assets.push({ id: definition.id, name: '正在使用的同编号素材', kind: 'image', path: 'assets/used.png' });
  project.ui.components.push({ id: 'image_control', kind: 'image', page: 'main', text: '', assetId: definition.id, x: 0, y: 0, width: 1, height: 1 });
  assert.equal(removeContentSelection(project, ['prefab:shared']), 1);
  assert.ok(project.assets.some(asset => asset.id === 'shared'));
  assert.throws(() => removeContentSelection(project, ['asset:shared']), /仍被/);
});

test('安装的预制体进入包分区，主动归档与解除包关联保持正确归属', () => {
  const project = createProject(), definition = prefab();
  project.ui.prefabs = [definition];
  project.assets.push({ id: definition.id, name: '作品自己的同编号素材', kind: 'image', path: 'assets/local.png' });
  project.extensions = { formatVersion: 2, adoptions: [], installed: [{
    id: 'sample.prefabs', name: '可复用设置行', version: '1.0.0', bindings: {}, idMap: {},
    manifest: { format: 'vns-extension', formatVersion: 2, id: 'sample.prefabs', name: '可复用设置行', version: '1.0.0', author: '测试作者', license: '仅用于测试', description: '', dependencies: [], bindings: [], provides: [{ kind: 'prefab', id: definition.id, name: definition.name }], project: '0'.repeat(64), files: [] },
    resources: [{ kind: 'prefab', id: definition.id, projectId: definition.id, name: definition.name, baselineVersion: '1.0.0', baseline: structuredClone(definition) }],
  }] };
  const catalog = contentPackageCatalog(project);
  assert.deepEqual(catalog.packages[0].items.map(item => item.key), ['prefab:shared']);
  assert.equal(catalog.projectItems.some(item => item.key === 'prefab:shared'), false);
  assert.equal(catalog.projectItems.some(item => item.key === 'asset:shared'), true);
  const query = queryContentPackages(project, projectContent(project), { source: 'packages', packageId: 'sample.prefabs', packageFolderId: catalog.packages[0].locations.get('prefab:shared'), scope: 'folder', query: '', kinds: ['prefab'] });
  assert.deepEqual(query.visible.map(item => item.key), ['prefab:shared']);
  const folder = createContentFolder(project, '常用控件')!;
  moveContent(project, ['prefab:shared'], folder);
  assert.equal(contentPackageCatalog(project).projectItems.some(item => item.key === 'prefab:shared'), true);
  assert.equal(contentPackageCatalog(project).packages[0].items[0].key, 'prefab:shared');
  project.extensions.installed = [];
  assert.equal(contentPackageCatalog(project).sources.size, 0);
  assert.equal(contentPackageCatalog(project).projectItems.some(item => item.key === 'prefab:shared'), true);
});
