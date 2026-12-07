import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { createProject, projectSchema } from '../src/core/model';
import { officialBaseResources, copyOfficialBaseResource } from '../src/core/official-base-resources';
import { planResourceShare, mergeResourceShare } from '../src/core/resource-share';
import { projectContent } from '../src/core/content-browser';
import { contentWindowRequestSchema, assertContentWindowRevision, checkedContentWindowEdit } from '../src/core/content-window';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';
import { desktopInvokeRoles } from '../src/desktop/desktop-ipc-policy';
import { synchronizeRouteNodes, uiComponentRouteNodeProblems } from '../src/core/ui-behavior-route-data';

test('所有公开官方资源可独立复制，依赖完整重映射，分享保留来源版本和用户修改', async () => {
  const { source } = await readOfficialBasePackage(path.resolve('resources'));
  const original = structuredClone(source);
  const base = createProject('旧作品'), before = structuredClone(base);
  base.contentBrowser = { folders: [{ id: 'local', name: '自定义官方资源' }], assignments: {}, favorites: [] };
  for (const item of officialBaseResources(source)) {
    const copied = copyOfficialBaseResource(base, source, item.key, 'local');
    assert.equal(copied.keys.length, 1, item.key);
    assert.notEqual(copied.keys[0], item.key);
    assert.equal(projectSchema.safeParse(copied.project).success, true, item.key);
    assert.deepEqual(copied.project.nodes, before.nodes);
    assert.deepEqual(copied.project.ui.components, before.ui.components);
    assert.equal(copied.project.extensions?.installed.length, 0);
    assert.equal(copied.project.contentBrowser?.assignments[copied.keys[0]], 'local');
    const root = projectContent(copied.project).find(entry => entry.key === copied.keys[0]);
    assert.ok(root, item.key);
    assert.ok(!root.readOnly);
    const rootId = copied.keys[0].slice(copied.keys[0].indexOf(':') + 1);
    const graph = copied.project.blueprints.find(graph => graph.id === rootId);
    if (graph) graph.description = '作者自定义实现说明';
    const shared = planResourceShare(copied.project, copied.keys);
    assert.deepEqual(shared.problems, [], item.key);
    assert.ok(shared.data);
    assert.ok(shared.data.origins?.some(item => item.origin.id === 'studio.base' && item.origin.version === '1.1.0'));
    const another = mergeResourceShare(createProject('朋友的作品'), shared.data);
    assert.notEqual(another.keys[0], copied.keys[0]);
    if (graph) assert.equal(another.project.blueprints.find(entry => entry.name === graph.name)?.description, '作者自定义实现说明');
    const again = copyOfficialBaseResource(copied.project, source, item.key);
    assert.notEqual(again.keys[0], copied.keys[0]);
    assert.ok(projectContent(again.project).some(entry => entry.key === copied.keys[0]));
  }
  assert.deepEqual(source, original);
  assert.deepEqual(base.nodes, before.nodes);
  assert.equal(base.blueprints.length, before.blueprints.length);
});

test('官方复制拒绝伪造版本、非公开键和消失目录，原工程保持不变', async () => {
  const { source } = await readOfficialBasePackage(path.resolve('resources'));
  const project = createProject(), original = structuredClone(project), key = officialBaseResources(source)[0].key;
  assert.throws(() => copyOfficialBaseResource(project, { ...source, manifest: { ...source.manifest, version: '2.0.0' } }, key), /版本/);
  assert.throws(() => copyOfficialBaseResource(project, source, 'component:private'), /公开/);
  assert.throws(() => copyOfficialBaseResource(project, source, key, 'removed'), /文件夹/);
  assert.deepEqual(project, original);
});

test('页面功能节点的JSON引用与契约同步重映射，不把固定binding当作品引用，也不忽略未知字段', async () => {
  const { source } = await readOfficialBasePackage(path.resolve('resources'));
  const graph = source.project.blueprints.find(item => item.id === 'studio_dialogue_display')!;
  source.project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 7, persistent: false });
  graph.componentDefinition!.routes = { body: { kind: 'display', parameterId: 'score', property: 'text' } };
  synchronizeRouteNodes(graph, () => ({ width: 200, height: 100 }));
  const plan = planResourceShare(source.project, ['blueprint:' + graph.id]);
  assert.deepEqual(plan.problems, []); assert.ok(plan.data);
  const copied = mergeResourceShare(createProject(), plan.data).project;
  const definition = copied.blueprints[0];
  assert.notEqual(copied.variables[0].id, 'score');
  const route = JSON.parse(String(definition.nodes.find(item => item.type === 'uiComponentRoute')!.properties.route));
  assert.equal(route.parameterId, copied.variables[0].id);
  assert.deepEqual(definition.componentDefinition!.routes!.body, route);
  assert.deepEqual(uiComponentRouteNodeProblems(definition), []);
  const node = graph.nodes.find(item => item.type === 'uiComponentRoute')!;
  node.properties.route = JSON.stringify({ ...JSON.parse(String(node.properties.route)), undocumented: 'score' });
  assert.ok(planResourceShare(source.project, ['blueprint:' + graph.id]).problems.some(message => message.includes('无法安全重映射')));
});

test('副窗官方复制只接受资源键，不接受任意包源、路径、补丁；固定读取能力只授予主窗与资源窗', () => {
  const packet = (operation: unknown) => contentWindowRequestSchema.parse({ session: 'project', revision: 3, operation });
  assert.equal(packet({ kind: 'copyOfficialResource', key: 'component:dialogue', destinationFolderId: 'local' }).operation.kind, 'copyOfficialResource');
  for (const extra of [{ source: {} }, { packageId: 'foreign' }, { file: 'C:/elsewhere' }, { patches: [] }]) assert.throws(() => packet({ kind: 'copyOfficialResource', key: 'component:dialogue', ...extra }));
  assert.throws(() => assertContentWindowRevision({ session: 'project', revision: 4 }, { session: 'project', revision: 3 }));
  assert.throws(() => checkedContentWindowEdit(createProject(), [{ op: 'replace', path: ['extensions'], value: { installed: [] } }]));
  assert.deepEqual(desktopInvokeRoles['studio:official-base-source'], ['editor', 'content']);
  assert.deepEqual(desktopInvokeRoles['studio:official-base-directory'], ['editor', 'content']);
});
