import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test, { type TestContext } from 'node:test';
import { createProject } from '../src/core/model';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { attachRouteComponent } from '../scripts/lib/route-component-fixture';
import { validateProject } from '../src/core/validate';
import { prepareResourceAssetProject } from '../src/desktop/resource-asset-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { saveProject } from '../src/desktop/project-store';
import { TemplateLibrary } from '../src/desktop/template-library';
import { readTemplateForAudioRepair, replaceTemplateMusic, takeTemplateMusic, updateTemplateRouteDefinitions } from '../scripts/lib/template-audio-repair';

async function createTestDirectory(context: TestContext, prefix: string) {
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), prefix));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function fixture() {
  const project = createProject('保留模板名称');
  project.assets.push({ id: 'title_music', name: '标题音乐', kind: 'audio', path: 'assets/title.wav' });
  project.ui.components.push(
    { id: 'title_owner', page: 'main', kind: 'panel', text: '', objectRoot: true, x: 0, y: 0, width: 0, height: 0 },
    { id: 'title_audio', page: 'main', kind: 'panel', text: '', objectId: 'title_owner', x: 0, y: 0, width: 1, height: 1 },
  );
  project.schemaVersion = 32;
  const raw = structuredClone(project);
  Object.assign(raw.ui.components.at(-1)!, { pageAudio: { version: 1, assetId: 'title_music', loop: true, volume: 1, fadeIn: .3, fadeOut: 0, onClose: 'keep' } });
  return raw;
}

test('显式模板更新保留剧情和素材，标题音乐接事件图及常驻源', () => {
  const project = fixture(), before = structuredClone(project), replacements = takeTemplateMusic(project);
  const result = replaceTemplateMusic(project, replacements);
  assert.deepEqual(result.project.nodes, before.nodes); assert.deepEqual(result.project.assets, before.assets);
  assert.equal(result.project.schemaVersion, 48);
  assert.ok(result.project.blueprints.some(graph => graph.uiPageId === 'ui:main' && graph.nodes.some(node => node.type === 'playMusic' && node.properties.assetId === 'title_music')));
  assert.equal(result.project.ui.customPages.flatMap(page => page.components).filter(component => component.audioSource?.background).length, 1);
  assert.deepEqual(result.removed, ['title_audio', 'title_owner']);
  assert.deepEqual(validateProject(result.project).filter(issue => issue.severity === 'error'), []);
});

test('旧声明式组件显式更新版本，保留接线和实际按钮功能', () => {
  const project = fixture(); takeTemplateMusic(project);
  const owner = project.ui.components.find(component => component.id === 'title_owner')!;
  project.ui.components.push({ id: 'start_button', page: 'main', kind: 'button', text: '', objectId: owner.id, x: 0, y: 0, width: 1, height: 1 });
  attachRouteComponent(project, owner, [{ targetId: 'start_button', kind: 'action', action: 'start' }]);
  const graph = project.blueprints.at(-1)!;
  delete graph.componentDefinition!.fields;
  const expected = structuredClone(project);
  Object.assign(graph.componentDefinition!, { version: 1 }); delete owner.scriptBehaviors![0].version;
  const result = updateTemplateRouteDefinitions([project]);
  assert.deepEqual(result.definitions, [graph.id]); assert.deepEqual(project, expected);
  assert.equal(resolveUiControllerProject(project).project.ui.components.find(component => component.id === 'start_button')?.action, 'start');
});

test('新背景源沿用旧组件标识，保留素材来源记录而拒绝真实调用引用', () => {
  const project = fixture();
  project.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ id: 'local.source', name: '原素材', version: '1.0.0', author: '作者', license: '本机', resourceIds: ['title_audio'] }] };
  const result = replaceTemplateMusic(project, takeTemplateMusic(project));
  assert.equal(result.project.ui.customPages.flatMap(page => page.components).find(component => component.audioSource?.background)?.id, 'title_audio');
  assert.deepEqual(result.project.extensions, project.extensions);
  const owner = project.ui.components.find(component => component.id === 'title_owner')!;
  attachRouteComponent(project, owner, [{ targetId: 'title_audio', kind: 'text', binding: 'title' }]);
  assert.throws(() => replaceTemplateMusic(project, result.removed.filter(id => id === 'title_audio').map(id => ({ id, owner: owner.id, music: result.music }))), /仍被其他资源引用/);
});

test('转换拒绝旧执行图且不部分修改，当前内置组件不受影响', () => {
  const legacy = { id: 'old_script', componentDefinition: { version: 1, targets: {}, routes: {}, state: [] } };
  const builtin = { scriptBehaviors: [{ id: 'builtin', graphId: '', event: 'show', inputs: {}, builtin: { version: 1, type: 'ui.characterVolumeList', fields: {} } }] };
  const before = structuredClone([legacy, builtin]);
  assert.throws(() => updateTemplateRouteDefinitions([legacy, builtin]), /未核对/);
  assert.deepEqual([legacy, builtin], before);
  assert.deepEqual(updateTemplateRouteDefinitions([builtin]), { definitions: [], mounts: [] });
  assert.deepEqual(builtin, before[1]);
});

test('共享标题对象保留其他成员，不把布局一起删掉', () => {
  const project = fixture();
  project.ui.components.push({ id: 'caption', page: 'main', kind: 'text', text: '保留文字', objectId: 'title_owner', x: 0, y: 0, width: 1, height: 1 });
  const result = replaceTemplateMusic(project, takeTemplateMusic(project));
  assert.deepEqual(result.removed, ['title_audio']);
  assert.equal(result.project.ui.components.find(component => component.id === 'caption')?.text, '保留文字');
});

test('未核对的多音源或非标题页面明确拒绝，不猜测迁移', () => {
  const project = fixture(); project.ui.components.at(-1)!.page = 'say';
  assert.throws(() => takeTemplateMusic(project), /标题音乐/);
  const original = fixture(), replacements = takeTemplateMusic(original);
  assert.throws(() => replaceTemplateMusic(original, [...replacements, ...replacements]), /优先级/);
});

test('分文件旧模板保留目录名称，离线更新后可正常打开与新建作品', async context => {
  const root = await createTestDirectory(context, 'template-audio-repair-');
  const directory = path.join(root, 'templates', 'aihong@current');
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(directory, 'assets/title.wav'), 'fixture audio');
  const project = fixture(), prepared = prepareResourceAssetProject(project);
  await fs.writeFile(path.join(directory, 'project.vns.json'), prepared.contents);
  for (const item of prepared.files) {
    const file = path.join(directory, item.entry.file); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, item.bytes);
  }
  const library = new TemplateLibrary(path.join(root, 'templates'), path.join(root, 'none'));
  const before = await library.list();
  assert.equal(before[0].name, project.name); assert.equal(before[0].available, false);
  assert.match(before[0].description, /模板需要更新/); assert.doesNotMatch(before[0].description, /缺失或损坏/);
  await assert.rejects(library.open('aihong'), /页面音乐已退役/);
  const repaired = await readTemplateForAudioRepair(directory);
  await saveProject(path.join(directory, 'project.vns.json'), repaired.project);
  const reopened = await library.open('aihong'); assert.equal(reopened.project.schemaVersion, 48);
  const created = await library.createProject('独立新作', 'aihong', path.join(root, 'projects'));
  assert.notEqual(created.project.id, reopened.project.id);
  assert.deepEqual(created.project.nodes, project.nodes);
  assert.equal((await library.list())[0].available, true);
  assert.deepEqual((await readPublishedProjectSource(created.path!)).value, created.project);
});

test('模板资源校验失败仍保留可读主文件名称和真实原因', async context => {
  const root = await createTestDirectory(context, 'template-name-');
  const directory = path.join(root, 'templates', 'aihong@current');
  await saveProject(path.join(directory, 'project.vns.json'), createProject('我的已保存模板'));
  const raw = JSON.parse(await fs.readFile(path.join(directory, 'project.vns.json'), 'utf8'));
  await fs.appendFile(path.join(directory, raw.pageBlueprints.pages[0].file), 'tampered');
  const library = new TemplateLibrary(path.join(root, 'templates'), path.join(root, 'none'));
  const listing = await library.list();
  assert.equal(listing[0].name, '我的已保存模板'); assert.equal(listing[0].available, false);
  assert.match(listing[0].description, /无法核对/);
  await assert.rejects(library.open('aihong'));
});
