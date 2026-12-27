import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { parseAihongExtensionArguments } from '../scripts/create-aihong-extensions';
import { createAihongExtensions } from '../scripts/lib/aihong-extension-export';
import { aihongCompatibilityAssetIds, createAihongCompatibilityProject, planAihongExtensions } from '../scripts/lib/aihong-extension-packages';
import { buildExtension, shareablePages } from '../src/core/extension-authoring';
import { isExtensionMediaPath, packageContents } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { extensionThemeSlots, readThemeSetting } from '../src/core/extension-theme';
import { assetFiles, createProject, type Asset, type Project } from '../src/core/model';
import { isTimelineResource, projectGraphs, setProjectGraphs } from '../src/core/project-resources';
import { dialogueIndicatorSetting } from '../src/core/ui-page-media';
import { configureSampleBackgroundMusic, samplePageAudio } from '../scripts/lib/sample-audio-source';
import { historyTemplateAssets } from '../src/core/template-history';
import { templateFlowFontId } from '../src/core/template-style-data';
import { templateVoiceCollectionComponents } from '../src/core/template-voice-collection';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { TemplateLibrary } from '../src/desktop/template-library';
import { autosaveProject, containedPath, parseProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { resourceAssetStorageVersion } from '../src/desktop/resource-asset-store';
import { control, expectCandidate, graphOf, loadProjectFile, objectControls, objectPageProject, sha256 } from './helpers/extension-packages';

const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jqkAAAAASUVORK5CYII=', 'base64');
const fontBytes = Buffer.alloc(16);
fontBytes.writeUInt32BE(0x00010000);

function sourceProject(): Project {
  const project = objectPageProject([
    control('title_art', 'main', 'image', { assetId: 'frame' }),
    control('start_button', 'main', 'button', { text: '开始' }),
    control('title_logic', 'main', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'action', targetId: 'start_button', action: 'start' }] } }),
    control('body', 'say', 'text', { binding: 'dialogue' }),
    control('choices', 'choice', 'choiceList'),
  ]);
  project.name = '本机源工程';
  project.assets = [
    { id: 'frame', name: '页面框', kind: 'image', path: 'assets/frame.png', sourcePath: 'D:/private/frame.png' },
    { id: 'arrow', name: '继续图标', kind: 'image', path: 'assets/arrow.png' },
    { id: 'menu_music', name: '标题曲', kind: 'audio', path: 'assets/menu.ogg' },
    { id: 'chapter_sound', name: '章节音效', kind: 'audio', path: 'assets/chapter.ogg' },
    { id: 'font', name: '字体', kind: 'font', path: 'assets/font.ttf' },
    { id: 'portrait', name: '示例立绘', kind: 'image', path: 'assets/portrait.png' },
  ];
  Object.assign(project.ui, { continueIndicatorId: 'arrow', continueIndicatorWidth: 42, dialogueHeight: .394, dialogueOpacity: 1,
    flowStyles: [{ id: 'source_frame', name: '源节点外观', style: { fontAssetId: 'font', fontSize: 32 }, skin: { idle: 'frame', fit: 'stretch' } }] });
  project.characters = [{ id: 'sample_actor', name: '示例角色', color: '#ffffff', expressions: [{ id: 'sample_expression', name: '平静', assetId: 'portrait' }] }];
  project.variables = [{ id: 'sample_progress', name: '示例剧情进度', type: 'number', initial: 4, persistent: true }];
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '这句示例剧情必须留在源工程。';
  graphOf(project, 'shared', '共用等待', [{ id: 'shared_entry', type: 'event' }, { id: 'shared_wait', type: 'delay', properties: { seconds: .1 } }], [['shared_entry', 'exec', 'shared_wait', 'exec_in']]);
  graphOf(project, 'chapter', '章节进入演出', [{ id: 'chapter_entry', type: 'event' }, { id: 'chapter_call', type: 'callFunction', properties: { graphId: 'chapter_timeline' } }], [['chapter_entry', 'exec', 'chapter_call', 'exec_in']], { kind: 'effect' });
  const timeline = graphOf(project, 'chapter_timeline', '章节时间轴', [
    { id: 'timeline_entry', type: 'event' }, { id: 'timeline_call', type: 'callFunction', properties: { graphId: 'shared' } }, { id: 'timeline_sound', type: 'playSound', properties: { assetId: 'chapter_sound' } },
  ], [['timeline_entry', 'exec', 'timeline_call', 'exec_in'], ['timeline_call', 'exec_out', 'timeline_sound', 'exec_in']], { kind: 'effect' });
  timeline.timelineComponent = true;
  graphOf(project, 'sample_logic', '示例剧情辅助', [{ id: 'sample_entry', type: 'event' }, { id: 'sample_value', type: 'getVariable', properties: { scope: 'project', variableId: 'sample_progress' } }]);
  const events = graphOf(project, 'main_events', '标题页事件', [
    { id: 'main_click', type: 'eventClick', properties: { componentId: 'start_button' } }, { id: 'main_call', type: 'callFunction', properties: { graphId: 'shared' } },
  ], [['main_click', 'exec', 'main_call', 'exec_in']], { kind: 'ui' });
  events.uiPageId = 'ui:main'; events.uiInstanceId = 'base';
  configureSampleBackgroundMusic(project, 'ui:main', 'menu_music', .3);
  return project;
}

function withCompatibility(project: Project): Project {
  const fonts = new Set([templateFlowFontId, historyTemplateAssets[0], ...templateVoiceCollectionComponents.flatMap(component => component.style?.fontAssetId ? [component.style.fontAssetId] : [])]);
  for (const id of aihongCompatibilityAssetIds) if (!project.assets.some(asset => asset.id === id)) project.assets.push({ id, name: id, kind: fonts.has(id) ? 'font' : 'image', path: `assets/${id}.${fonts.has(id) ? 'ttf' : 'png'}`, sourcePath: 'D:/private/original' });
  return project;
}

async function workspace(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'vns-aihong-extension-'));
  context.after(async () => {
    const actual = await fs.realpath(directory), realParent = await fs.realpath(parent);
    assert.equal(path.dirname(actual), realParent);
    await fs.rm(actual, { recursive: true, force: true });
  });
  return directory;
}

async function writeSource(parent: string, project = sourceProject(), skip: string[] = []) {
  const root = path.join(parent, 'source');
  await fs.mkdir(root);
  for (const asset of project.assets) if (!skip.includes(asset.id)) for (const file of assetFiles(asset)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    const bytes = asset.kind === 'font' ? fontBytes : asset.kind === 'audio' ? Buffer.from('OggS本机测试') : imageBytes;
    await fs.writeFile(path.join(root, file), bytes);
  }
  const file = path.join(root, PROJECT_FILENAME), bytes = Buffer.from(JSON.stringify(project, null, 2) + '\n');
  await fs.writeFile(file, bytes);
  return { root, file, bytes, project };
}

const publishedCaption = '正式发布标题';

async function writePageAssetSource(directory: string) {
  const project = sourceProject();
  project.resourceSettings!.syncFolders = false;
  project.ui.components.push(...objectControls(control('shipping_caption', 'main', 'text', { text: publishedCaption })));
  const source = await writeSource(directory, project), saved = await saveProject(source.file, project);
  const index = await fs.readFile(source.file), manifest = JSON.parse(index.toString('utf8'));
  assert.equal(manifest.pageBlueprintStorageVersion, resourceAssetStorageVersion);
  const entry = manifest.pageBlueprints.pages.find((page: { id: string }) => page.id === 'ui:main');
  assert.ok(entry && typeof entry.file === 'string');
  return { source, saved: saved.project, index, mainFile: containedPath(source.root, entry.file) };
}

test('本机制包必须明确给出源工程和新输出目录，不猜内置资源目录', () => {
  assert.throws(() => parseAihongExtensionArguments([]), /--source 和 --output/);
  assert.throws(() => parseAihongExtensionArguments(['--source', 'source']), /--source 和 --output/);
  assert.throws(() => parseAihongExtensionArguments(['--source', '--output', 'out']), /填写 --source/);
  assert.throws(() => parseAihongExtensionArguments(['--source', 'source', '--output', 'out', '--output', 'other']), /不能重复/);
  assert.throws(() => parseAihongExtensionArguments(['--source', 'source', '--output', 'out', '--bundle']), /不认识的参数/);
  assert.throws(() => parseAihongExtensionArguments(['--bundle-structure']), /不认识的参数/);
  assert.throws(() => parseAihongExtensionArguments(['--source', 'source', '--output', 'out', '--version', 'latest']), /三段数字/);
  assert.deepEqual(parseAihongExtensionArguments(['--source', 'ordinary/project.vns.json', '--output', 'local-output', '--compatibility']), { source: 'ordinary/project.vns.json', output: 'local-output', compatibility: true });
  assert.deepEqual(parseAihongExtensionArguments(['--source', 'ordinary/project.vns.json', '--output', 'local-output', '--interface-only']), { source: 'ordinary/project.vns.json', output: 'local-output', interfaceOnly: true });
  assert.equal(parseAihongExtensionArguments(['--help']), undefined);
});

test('界面和演出各自带全依赖，示例辅助蓝图、角色和剧情不进入扩展', () => {
  const project = sourceProject(), before = structuredClone(project), plans = planAihongExtensions(project);
  assert.deepEqual(plans.map(plan => plan.kind), ['interface', 'performance']);
  assert.deepEqual(plans[0].selection, { pages: ['main', 'say', 'choice'], blueprints: [], themes: [...extensionThemeSlots], flowStyles: ['source_frame'] });
  assert.deepEqual(plans[1].selection, { pages: [], blueprints: ['chapter', 'chapter_timeline'] });
  const hashes = Object.fromEntries(project.assets.flatMap(assetFiles).map(file => [file, sha256(file)]));
  for (const plan of plans) {
    const built = buildExtension(project, plan.selection, plan.metadata, hashes);
    assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
    assert.deepEqual(built.manifest.dependencies, []);
    assert.deepEqual(built.project.characters, []); assert.deepEqual(built.project.variables, []);
    assert.ok(projectGraphs(built.project).some(graph => graph.id === 'shared'));
    assert.equal(projectGraphs(built.project).some(graph => graph.id === 'sample_logic'), false);
    assert.equal(built.project.assets.some(asset => asset.id === 'portrait'), false);
    assert.equal(JSON.stringify(built.project).includes('这句示例剧情'), false);
    assert.deepEqual(packageContents({ project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } }).problems, []);
  }
  assert.ok(plans[0].draft.contents!.resources.some(resource => resource.kind === 'page' && resource.slot === 'main' && resource.content.logic?.graphs.some(graph => graph.id === 'main_events')));
  assert.deepEqual(project, before);
});

test('兼容来源是只保留历史素材 ID 的普通最小工程，不包含作品剧情和扩展身份', () => {
  const source = withCompatibility(sourceProject()), before = structuredClone(source), project = createAihongCompatibilityProject(source);
  assert.deepEqual(project.assets.map(asset => asset.id), aihongCompatibilityAssetIds);
  assert.deepEqual([project.characters.length, project.variables.length, projectGraphs(project).length], [0, 0, 0]);
  assert.deepEqual(project.nodes.map(node => node.kind), ['start', 'end']);
  assert.equal(project.extensions, undefined); assert.equal(project.scriptText, undefined);
  assert.equal(project.ui.components.length, 0);
  assert.ok(project.assets.every(asset => !asset.sourcePath && !asset.externalPath && !asset.externalFiles));
  assert.deepEqual(parseProject(project).project.assets, project.assets);
  assert.deepEqual(source, before);
  assert.throws(() => createAihongCompatibilityProject(sourceProject()), /缺少旧工程兼容素材/);
  source.assets.find(asset => asset.id === templateFlowFontId)!.externalPath = 'D:/outside/font.ttf';
  assert.throws(() => createAihongCompatibilityProject(source), /工程外的文件/);
});

test('没有可用来源、缺少演出、主题不完整或已有输出时都不留下产物', async context => {
  const directory = await workspace(context), output = path.join(directory, 'out');
  await assert.rejects(createAihongExtensions({ source: path.join(directory, 'missing'), output }), /源工程不存在/);
  assert.deepEqual(await fs.readdir(directory), []);
  const source = await writeSource(directory);
  await fs.mkdir(output); await fs.writeFile(path.join(output, 'keep.txt'), '原有内容');
  await assert.rejects(createAihongExtensions({ source: source.root, output }), /输出目录已存在.*不会覆盖/);
  assert.equal(await fs.readFile(path.join(output, 'keep.txt'), 'utf8'), '原有内容');
  const without = structuredClone(source.project);
  setProjectGraphs(without, projectGraphs(without).filter(graph => graph.kind !== 'effect' && !isTimelineResource(graph)));
  assert.throws(() => planAihongExtensions(without), /没有可复用的演出/);
  delete without.ui.continueIndicatorId;
  assert.throws(() => planAihongExtensions({ ...source.project, ui: without.ui }), /对白继续图标/);
  await assert.rejects(createAihongExtensions({ source: source.file, output: path.join(source.root, 'out') }), /不能位于源工程内/);
  assert.deepEqual(await fs.readdir(directory), ['out', 'source']);
  assert.deepEqual(await fs.readFile(source.file), source.bytes);
});

test('两包和兼容工程作为交付物一起完成，能从现有扩展库导入并分别添加', async context => {
  const directory = await workspace(context), source = await writeSource(directory, withCompatibility(sourceProject())), output = path.join(directory, 'output');
  const result = await createAihongExtensions({ source: source.root, output, compatibility: true, version: '1.2.0' });
  assert.equal(result.directory, await fs.realpath(output));
  assert.deepEqual(result.packages.map(item => path.basename(item.directory)), ['local.aihong-interface-1.2.0', 'local.aihong-performance-1.2.0']);
  assert.deepEqual((await fs.readdir(output)).sort(), ['compatibility', 'local.aihong-interface-1.2.0', 'local.aihong-performance-1.2.0']);
  assert.ok(result.compatibilityDirectory);
  const compatibility = parseProject((await readPublishedProjectSource(path.join(result.compatibilityDirectory, PROJECT_FILENAME))).value).project;
  assert.deepEqual(compatibility.assets.map(asset => asset.id), aihongCompatibilityAssetIds);
  for (const asset of compatibility.assets) for (const file of assetFiles(asset)) assert.ok((await fs.stat(path.join(result.compatibilityDirectory, file))).isFile());
  assert.equal(existsSync(path.join(result.compatibilityDirectory, 'extension.vns.json')), false);
  const library = new ExtensionLibrary(path.join(directory, 'isolated-library'), path.join(directory, 'no-bundled'));
  for (const item of result.packages) {
    const sourcePackage = await readExtensionFolder(item.directory);
    if (item.kind === 'interface') {
      assert.ok(sourcePackage.manifest.provides.filter(resource => ['page', 'theme', 'flowStyle', 'prefab', 'animationPreset'].includes(resource.kind)).every(resource => resource.name.startsWith('哀鸿')));
      assert.ok(sourcePackage.project.ui.flowStyles?.every(style => style.name.startsWith('哀鸿')));
      assert.ok(sourcePackage.project.ui.components.length > 0 && sourcePackage.project.ui.components.every(component => component.objectRoot || component.objectId));
      assert.ok(sourcePackage.project.ui.components.some(component => component.objectRoot && component.controller));
    }
    assert.deepEqual(await library.add(path.join(item.directory, 'extension.vns.json')), sourcePackage.manifest);
    const target = createProject('接收作品'), beforeNodes = structuredClone(target.nodes);
    const candidate = expectCandidate(planExtension(target, { kind: 'install', packageId: item.manifest.id }, await library.source(item.manifest.id, item.manifest.version)));
    assert.deepEqual(candidate.nodes, beforeNodes);
    assert.deepEqual(candidate.characters, []); assert.deepEqual(candidate.variables, []);
    if (item.kind === 'performance') assert.deepEqual(candidate.ui, target.ui);
    const targetRoot = path.join(directory, item.kind);
    await fs.mkdir(targetRoot);
    const media = new Set(candidate.assets.flatMap(assetFiles).filter(isExtensionMediaPath));
    await library.prepare(item.manifest, targetRoot, media);
    await verifyProjectExtensionMedia(targetRoot, media);
  }
  assert.deepEqual(await fs.readFile(source.file), source.bytes);
  assert.equal((await fs.readdir(directory)).some(name => name.startsWith('.vns-aihong-extensions-')), false);
});

test('按页保存的来源仅使用已发布界面，忽略恢复稿，扩展仍是自包含单文件', async context => {
  const directory = await workspace(context), { source, saved, index, mainFile } = await writePageAssetSource(directory);
  const recoveryCaption = '最近恢复标题', draft = structuredClone(saved);
  draft.ui.components.find(part => part.id === 'shipping_caption')!.text = recoveryCaption;
  await autosaveProject(source.file, draft);
  const sidecar = await fs.readFile(source.file + '.autosave'), pageBytes = await fs.readFile(mainFile);
  const result = await createAihongExtensions({ source: source.root, output: path.join(directory, 'output'), interfaceOnly: true });
  const folder = result.packages[0].directory, raw = JSON.parse(await fs.readFile(path.join(folder, PROJECT_FILENAME), 'utf8'));
  assert.equal(Object.hasOwn(raw, 'pageBlueprints'), false);
  await assert.rejects(fs.stat(path.join(folder, '界面蓝图')), { code: 'ENOENT' });
  const exported = parseProject(raw).project;
  assert.ok(exported.ui.components.some(part => part.page === 'main' && part.text === publishedCaption));
  assert.equal(exported.ui.components.some(part => part.text === recoveryCaption), false);
  assert.deepEqual((await readExtensionFolder(folder)).project, exported);
  assert.deepEqual(await fs.readFile(source.file), index); assert.deepEqual(await fs.readFile(mainFile), pageBytes);
  assert.deepEqual(await fs.readFile(source.file + '.previous'), source.bytes); assert.deepEqual(await fs.readFile(source.file + '.autosave'), sidecar);
});

test('主索引不变但制包期间页面被等长改写时，拒绝发布且不回退至可用的旧备份', async context => {
  const directory = await workspace(context), { source, index, mainFile } = await writePageAssetSource(directory);
  const original = await fs.readFile(mainFile, 'utf8'), modified = original.replace(publishedCaption, '磁盘变动标题');
  assert.notEqual(modified, original); assert.equal(Buffer.byteLength(modified), Buffer.byteLength(original));
  const rename = fs.rename; let changed = false;
  context.mock.method(fs, 'rename', async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
    const result = await rename(from, to);
    if (!changed && path.basename(String(to)).startsWith('local.aihong-interface-')) { changed = true; await fs.writeFile(mainFile, modified); }
    return result;
  });
  await assert.rejects(createAihongExtensions({ source: source.file, output: path.join(directory, 'output'), interfaceOnly: true }), /制作期间源工程发生变化.*ui:main/);
  assert.ok(changed); assert.deepEqual(await fs.readdir(directory), ['source']);
  assert.deepEqual(await fs.readFile(source.file), index); assert.equal(await fs.readFile(mainFile, 'utf8'), modified);
  assert.deepEqual(await fs.readFile(source.file + '.previous'), source.bytes);
});

test('第二个包缺失素材时，第一个完整包也不在输出位置留下半成品', async context => {
  const directory = await workspace(context), source = await writeSource(directory, sourceProject(), ['chapter_sound']);
  await assert.rejects(createAihongExtensions({ source: source.file, output: path.join(directory, 'output') }), /chapter\.ogg|ENOENT/);
  assert.deepEqual(await fs.readdir(directory), ['source']);
  assert.deepEqual(await fs.readFile(source.file), source.bytes);
});

test('发布第二个目录失败时回收本次输出，已有其他目录保持原样', async context => {
  const directory = await workspace(context), source = await writeSource(directory), output = path.join(await fs.realpath(directory), 'output'), originalRename = fs.rename;
  await fs.mkdir(path.join(directory, 'unrelated')); await fs.writeFile(path.join(directory, 'unrelated', 'keep.txt'), '留存');
  context.mock.method(fs, 'rename', async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
    if (path.dirname(String(to)) === output && path.basename(String(to)).startsWith('local.aihong-performance-')) throw new Error('模拟第二个输出目录发布失败');
    return originalRename(from, to);
  });
  await assert.rejects(createAihongExtensions({ source: source.file, output }), /第二个输出目录发布失败/);
  assert.deepEqual((await fs.readdir(directory)).sort(), ['source', 'unrelated']);
  assert.equal(await fs.readFile(path.join(directory, 'unrelated', 'keep.txt'), 'utf8'), '留存');
  assert.deepEqual(await fs.readFile(source.file), source.bytes);
});

test('制作期间源工程改变会拒绝发布，不把不同时间的来源拼成一份交付物', async context => {
  const directory = await workspace(context), source = await writeSource(directory), originalRename = fs.rename;
  let changed = false;
  context.mock.method(fs, 'rename', async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
    const result = await originalRename(from, to);
    if (!changed && path.basename(String(to)).startsWith('local.aihong-interface-')) {
      changed = true; await fs.writeFile(source.file, JSON.stringify({ ...source.project, name: '另一次修改' }));
    }
    return result;
  });
  await assert.rejects(createAihongExtensions({ source: source.file, output: path.join(directory, 'output') }), /制作期间源工程发生变化/);
  assert.deepEqual(await fs.readdir(directory), ['source']);
  assert.equal(JSON.parse(await fs.readFile(source.file, 'utf8')).name, '另一次修改');
});

const templateFile = new URL('../resources/templates/aihong/project.vns.json', import.meta.url);
const resourcesRoot = fileURLToPath(new URL('../resources/', import.meta.url));
const structureId = 'studio.aihong-interface-layout';

test('哀鸿结构版不再由扩展库发现，本机哀鸿模板以唯一身份列出', async context => {
  const directory = await workspace(context);
  const library = new ExtensionLibrary(path.join(directory, 'cache'), path.join(resourcesRoot, 'extensions'));
  const templates = new TemplateLibrary(path.join(directory, 'local-templates'), path.join(resourcesRoot, 'templates'));
  assert.deepEqual((await templates.list()).filter(item => /aihong/i.test(item.id)).map(({ id, builtin, available }) => ({ id, builtin, available })), [{ id: 'aihong', builtin: true, available: true }]);
  assert.ok(!(await library.list()).some(item => item.id === structureId));
});

test('制作本机完整版可只输出界面，无章节演出也不会出现半成品', async context => {
  const directory = await workspace(context), project = sourceProject();
  setProjectGraphs(project, projectGraphs(project).filter(graph => graph.kind !== 'effect' && !isTimelineResource(graph)));
  const source = await writeSource(directory, project, ['chapter_sound']);
  const made = await createAihongExtensions({ source: source.file, output: path.join(directory, 'full-interface'), interfaceOnly: true });
  assert.deepEqual(made.packages.map(item => item.manifest.id), ['local.aihong-interface']);
  assert.ok(made.packages[0].manifest.files.length > 0);
  assert.ok(!made.compatibilityDirectory);
  assert.deepEqual(await fs.readFile(source.file), source.bytes);
});

test('本机哀鸿源资料的页面媒体随页迁出，章节自含而不带五张剧情辅助蓝图', { skip: !existsSync(templateFile) && '本机哀鸿源资料未保留。' }, () => {
  const source = loadProjectFile(templateFile), before = structuredClone(source), plans = planAihongExtensions(source);
  assert.deepEqual(plans[0].selection.pages, shareablePages(source).map(page => page.slot));
  assert.deepEqual(plans[0].selection.themes, ['dialogueHeight', 'dialogueOpacity']);
  assert.deepEqual(plans[0].selection.flowStyles, source.ui.flowStyles!.map(style => style.id));
  const hashes = Object.fromEntries(source.assets.flatMap(assetFiles).map(file => [file.replaceAll('\\', '/'), sha256(file)]));
  for (const plan of plans) {
    const built = buildExtension(source, plan.selection, plan.metadata, hashes);
    assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
    assert.deepEqual(built.manifest.dependencies, []);
    assert.equal(built.project.nodes.length, 3); assert.equal(built.project.characters.length, 0);
    assert.equal(built.project.scriptText, undefined);
    for (const graphId of ['ai_bp_banquet', 'ai_bp_memory', 'ai_bp_city', 'ai_bp_end', 'ai_bp_caution']) assert.equal(projectGraphs(built.project).some(graph => graph.id === graphId), false);
    assert.ok(built.project.nodes.every(node => !source.nodes.some(original => original.id === node.id)));
    if (plan.kind === 'interface') {
      for (const slot of extensionThemeSlots) assert.deepEqual(readThemeSetting(built.project.ui, slot), readThemeSetting(source.ui, slot));
      assert.equal(samplePageAudio(built.project)?.assetId, 'ai_presentation_music_main');
      assert.equal(dialogueIndicatorSetting(built.project).assetId, 'ai_ui_a65aecfa7ef99968');
      assert.ok(built.project.ui.components.filter(component => component.page === 'main' && component.kind === 'button').every(component => component.hoverSoundId === null && component.clickSoundId === null));
    } else assert.ok(projectGraphs(built.project).some(graph => graph.timelineComponent || graph.timeline));
  }
  assert.deepEqual(source, before);
});
