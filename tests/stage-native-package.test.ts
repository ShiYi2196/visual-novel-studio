import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension, shareablePages, type ExtensionMetadata } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { extensionResourceModified, parseExtensionManifest } from '../src/core/extensions';
import { createProject, effectiveUiTheme, projectSchema, type Project, type StageViewport } from '../src/core/model';
import { hasStageViewport, setStageViewport, stageViewport } from '../src/core/stage-viewport';
import { adopt, control, expectCandidate, install, packageSource, pageProject, restore, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const region: StageViewport = { x: .1, y: .2, width: .6, height: .5, fit: 'contain' };
const metadata: ExtensionMetadata = { id: 'author.native-stage', name: '原生对白演出区域', version: '1.0.0', author: '作者', license: '允许使用' };
const selection = { pages: ['say' as const], blueprints: [] };

function nativeWork(viewport: StageViewport = region): Project {
  const project = createProject();
  project.ui.components = [];
  setStageViewport(project, viewport);
  return project;
}

function builtSource(project: Project, version = '1.0.0') {
  const built = buildExtension(project, selection, { ...metadata, version }, {});
  assert.deepEqual(built.problems, []);
  const serialized = JSON.stringify(built.project);
  return { manifest: parseExtensionManifest({ ...built.manifest!, project: sha256(serialized) }), project: projectSchema.parse(JSON.parse(serialized)) };
}

test('制作扩展只额外列出配置了演出区域的空白对话页', () => {
  const project = nativeWork();
  assert.deepEqual(shareablePages(project), [{ slot: 'say', name: '对话页', controls: 0, stageViewport: true, native: true }]);
  assert.equal(project.ui.pages!.say!.layout, undefined);
  project.ui.disabledPages = ['say'];
  assert.deepEqual(shareablePages(project), []);
  delete project.ui.disabledPages;
  setStageViewport(project, null);
  assert.deepEqual(shareablePages(project), []);
  project.ui.pages = { say: { layout: 'custom' }, main: { layout: 'custom' } };
  assert.deepEqual(shareablePages(project), []);
  setStageViewport(project, region);
  assert.deepEqual(shareablePages(project), [{ slot: 'say', name: '对话页', controls: 0, stageViewport: true }]);
  project.ui.pages!.say!.layout = 'native';
  project.ui.components = sayControls();
  assert.deepEqual(shareablePages(project), []);
  assert.match(draftExtension(project, selection, metadata).problems.join(), /原生布局/);
});

test('原生对白演出区域打包再读取保留原生布局，安装到原生作品后采用和恢复', () => {
  const author = nativeWork(), authorBefore = structuredClone(author);
  const draft = draftExtension(author, selection, metadata);
  assert.deepEqual(draft.problems, []);
  assert.deepEqual(draft.contents!.resources.map(resource => resource.kind), ['page']);
  const source = builtSource(author);
  assert.deepEqual(author, authorBefore);
  assert.deepEqual(source.project.ui.pages!.say, { stageViewport: region, layout: 'native' });
  assert.deepEqual(source.project.ui.components, []);
  assert.deepEqual(source.manifest.files, []);
  assert.deepEqual(packageContents(source).problems, []);
  let target = createProject();
  const before = structuredClone(target.ui);
  target = expectCandidate(install(target, source));
  assert.deepEqual(target.ui, before);
  target = adopt(target, metadata.id, 'page_say');
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'native');
  assert.deepEqual(stageViewport(target), region);
  assert.equal(extensionResourceModified(target, metadata.id, 'page_say'), false);
  target = restore(target, metadata.id, 'page_say');
  assert.deepEqual(target.ui, before);
});

test('自制对白页采用原生演出区域整页替换控件，升级后恢复原控件和区域', () => {
  const source = builtSource(nativeWork());
  let target = pageProject([...sayControls(), control('title', 'main', 'text', { text: '作品标题' })]);
  setStageViewport(target, { ...region, x: .3 });
  const before = structuredClone(target.ui);
  target = adopt(expectCandidate(install(target, source)), metadata.id, 'page_say');
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'native');
  assert.equal(target.ui.components.some(component => component.page === 'say'), false);
  assert.equal(target.ui.components.find(component => component.id === 'title')!.text, '作品标题');
  assert.deepEqual(stageViewport(target), region);
  const next = { ...region, fit: 'cover' as const, width: .7 };
  target = expectCandidate(install(target, builtSource(nativeWork(next), '2.0.0')));
  assert.deepEqual(stageViewport(target), next);
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'native');
  assert.equal(extensionResourceModified(target, metadata.id, 'page_say'), false);
  target = restore(target, metadata.id, 'page_say');
  assert.deepEqual(target.ui, before);
});

test('原生对白演出区域本地编辑在更新、恢复和再次采用后仍保存', () => {
  const source = builtSource(nativeWork());
  let target = adopt(expectCandidate(install(createProject(), source)), metadata.id, 'page_say');
  const edited = { ...region, height: .3 };
  setStageViewport(target, edited);
  target = expectCandidate(install(target, builtSource(nativeWork({ ...region, height: .8 }), '2.0.0')));
  assert.deepEqual(stageViewport(target), edited);
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'native');
  target = restore(target, metadata.id, 'page_say');
  assert.equal(hasStageViewport(target), false);
  target = adopt(target, metadata.id, 'page_say');
  assert.deepEqual(stageViewport(target), edited);
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'native');
});

test('当前派生方案的原生对白区域随整页打包，采用后恢复继承关系', () => {
  const author = nativeWork();
  author.ui.instances = [{ id: 'child', name: '派生界面', components: [] }];
  author.ui.activeInstanceId = 'child';
  assert.equal(shareablePages(author)[0].native, true);
  const source = builtSource(author);
  assert.equal(source.manifest.provides[0].kind === 'page' && source.manifest.provides[0].scheme, undefined);
  assert.deepEqual(source.project.ui.pages!.say!.stageViewport, region);
  let target = nativeWork({ ...region, x: .4 });
  target.ui.pages!.say!.layout = 'native';
  target.ui.instances = [{ id: 'recipient', name: '作品方案', components: [] }];
  target.ui.activeInstanceId = 'recipient';
  const before = structuredClone(target.ui);
  target = adopt(expectCandidate(install(target, source)), metadata.id, 'page_say');
  assert.deepEqual(stageViewport(target), region);
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'native');
  target = restore(target, metadata.id, 'page_say');
  assert.deepEqual(target.ui, before);
});

test('没有区域的旧自制页面包继续可用，原生空白页面包仍拒绝', () => {
  const oldCustom = packageSource('sample.old-stage-page', '1.0.0', pageProject(sayControls()), [sayPage()]);
  assert.deepEqual(packageContents(oldCustom).problems, []);
  let target = nativeWork();
  const before = structuredClone(target.ui);
  target = adopt(expectCandidate(install(target, oldCustom)), oldCustom.manifest.id, 'say_page');
  assert.equal(effectiveUiTheme(target.ui).pages!.say!.layout, 'custom');
  assert.equal(hasStageViewport(target), false);
  assert.equal(extensionResourceModified(target, oldCustom.manifest.id, 'say_page'), false);
  assert.deepEqual(visiblePage(target, 'base', 'say').settings, { layout: 'custom' });
  target = restore(target, oldCustom.manifest.id, 'say_page');
  assert.deepEqual(target.ui, before);
  for (const page of ['say', 'main'] as const) {
    const blank = createProject();
    blank.ui.components = [];
    blank.ui.pages = { [page]: { layout: 'native' } };
    const oldNative = packageSource(`sample.old-native-${page}`, '1.0.0', blank, [{ kind: 'page', id: 'native_page', name: '原生空白页', slot: page }]);
    assert.match(packageContents(oldNative).problems.join(), /原生布局/);
    assert.match(packageContents(oldNative).problems.join(), /没有控件/);
    assert.equal(install(createProject(), oldNative).canApply, false);
  }
  const fullscreenOnly = nativeWork();
  setStageViewport(fullscreenOnly, null);
  assert.match(draftExtension(fullscreenOnly, selection, metadata).problems.join(), /没有控件/);
});
