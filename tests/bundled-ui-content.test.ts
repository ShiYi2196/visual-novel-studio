import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { planBundledUiDocument, planBundledUiFiles } from '../scripts/migrate-bundled-ui-content';
import { bundledUiEditions } from '../scripts/lib/bundled-ui-editions';
import { requireLegacyAihongLayout } from '../scripts/lib/aihong-legacy-layout';
import { extensionManifestSchema } from '../src/core/extension-state';
import { projectSchema, type Project } from '../src/core/model';
import { control, graphOf, pageProject, sha256 } from './helpers/extension-packages';

function sourceProject() {
  const project = pageProject([
    control('caption', 'main', 'text', { name: '作品署名', text: '山路' }),
    control('start_game', 'main', 'button', { name: '开始旅程', text: '出发', action: 'start', skin: { idle: 'frame', fit: 'stretch' } }),
  ]);
  project.assets = [{ id: 'frame', name: '画框', kind: 'image', path: 'assets/frame.png' }];
  const graph = graphOf(project, 'take_action', '响应点击', [{ id: 'press', type: 'eventClick', properties: { componentId: 'start_game' } }], [], { kind: 'ui' });
  graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  project.nodes.find(node => node.kind === 'passage')!.lines[0].text = 'start_game';
  return project;
}

test('一次性升级只写界面及必要引用，保留作者正文、素材和蓝图节点身份，再次计划逐字节不变', () => {
  const source = sourceProject(), input = JSON.stringify(source, null, 2) + '\n', selector = { projectId: source.id };
  const first = planBundledUiDocument(input, selector), raw = JSON.parse(first.projectText) as Project;
  assert.notEqual(first.projectText, input);
  assert.deepEqual(raw.assets, source.assets);
  assert.deepEqual(raw.nodes, source.nodes);
  assert.deepEqual(raw.chapters, source.chapters);
  assert.deepEqual(raw.scenes, source.scenes);
  assert.equal(raw.blueprints[0].id, source.blueprints[0].id);
  assert.equal(raw.blueprints[0].nodes[0].id, source.blueprints[0].nodes[0].id);
  const game = projectSchema.parse(raw), click = game.ui.components.find(component => component.id === game.blueprints[0].nodes[0].properties.componentId);
  assert.ok(click?.kind === 'button' && click.objectId, '事件指向真正的点击组件');
  assert.ok(game.ui.components.some(component => component.kind === 'image' && component.objectId === click.objectId));
  assert.ok(game.ui.components.some(component => component.kind === 'text' && component.objectId === click.objectId));
  assert.deepEqual(planBundledUiDocument(first.projectText, selector), first);
  assert.doesNotThrow(() => requireLegacyAihongLayout(source));
  assert.throws(() => requireLegacyAihongLayout(game), /旧版模板的单项修补脚本/);
  assert.throws(() => planBundledUiDocument(input, { projectId: 'different_project' }), /不是指定的内置模板/);
});

test('随附版本更新保留提供项与工作内的剧情，重新记录接收组件的来源，拒绝错误的原指纹和同版本覆盖', () => {
  const packageId = 'studio.neutral', { previous, version } = bundledUiEditions[packageId];
  const project = pageProject([control('heading', 'main', 'text', { binding: 'title' }), control('go', 'main', 'button', { action: 'start', text: '开始' })]);
  const input = JSON.stringify(project, null, 2) + '\n';
  const source = { format: 'vns-extension', formatVersion: 2, id: packageId, name: '中性测试', version: previous, author: '工坊', license: 'CC0', description: '',
    dependencies: [], provides: [{ kind: 'page', id: 'custom_start_page', name: '原先的资源名', slot: 'main' }], files: [], bindings: [], project: sha256(input) };
  const first = planBundledUiDocument(input, { packageId, manifestText: JSON.stringify(source) });
  const nextManifest = extensionManifestSchema.parse(JSON.parse(first.manifestText!)), upgraded = projectSchema.parse(JSON.parse(first.projectText));
  assert.deepEqual(nextManifest, { ...source, version, project: sha256(first.projectText) });
  const credited = upgraded.extensions?.credits?.find(credit => credit.id === packageId && credit.version === version);
  assert.deepEqual(new Set(credited?.resourceIds), new Set(upgraded.ui.components.map(component => component.id)));
  assert.deepEqual(planBundledUiDocument(first.projectText, { packageId, manifestText: first.manifestText! }), first);
  assert.throws(() => planBundledUiDocument(input + ' ', { packageId, manifestText: JSON.stringify(source) }), /指纹不符/);
  assert.throws(() => planBundledUiDocument(input, { packageId, manifestText: JSON.stringify({ ...source, version }) }), /不能覆盖已发布的同版本包/);
});

test('随附模板和包的磁盘清单已全部升级，纯属性检定包保持原始指纹', async () => {
  const root = new URL('../resources/', import.meta.url);
  assert.deepEqual(await planBundledUiFiles(fileURLToPath(root)), []);
  const manifest = extensionManifestSchema.parse(JSON.parse(await readFile(new URL('extensions/studio.attribute-check/extension.vns.json', root), 'utf8')));
  assert.equal(manifest.version, '2.0.0');
  assert.equal(manifest.project, 'e703cd5a1fc7ea2581da3cb0aef6dd542c07303fa205f071618e3ef3d77c90e7');
  assert.equal(sha256(await readFile(new URL('extensions/studio.attribute-check/project.vns.json', root))), manifest.project);
});
