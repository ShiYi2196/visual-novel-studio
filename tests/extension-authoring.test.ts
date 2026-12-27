import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { buildExtension, draftExtension, shareableBlueprints, shareableComponents, shareablePages, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { developmentSettingsFromSource } from '../src/core/extension-development';
import { packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { planExtension } from '../src/core/extensions';
import { assetFiles, createProject, type Project, type UiComponent } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { validateProject } from '../src/core/validate';
import { componentBlueprintPins } from '../src/core/component-v2-blueprint';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder } from '../src/desktop/extension-library';
import { saveProject } from '../src/desktop/project-store';
import { adopt, bundledSource, control, expectCandidate, graphOf, install, loadProjectFile, numberOutput, objectControls, objectPageProject, restore, sha256 } from './helpers/extension-packages';

const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jqkAAAAASUVORK5CYII=', 'base64');
const metadata: ExtensionMetadata = { id: 'author.sample-pages', name: '我的界面', version: '1.2.0', author: '作者', license: '可自由使用', description: '示例' };
const hashes = { 'assets/界面/frame.png': sha256('frame'), 'assets/glow.png': sha256('glow') };

/** An author's work in progress: a story, a cast, parameters, and a dialogue page with a framed button. */
function work(): Project {
  const project = objectPageProject([
    control('frame_view', 'say', 'image', { name: '边框', assetId: 'frame' }),
    control('body', 'say', 'text', { name: '对白', binding: 'dialogue', y: 0.7 }),
    control('badge', 'say', 'text', { name: '胆识徽记', text: '胆识', visibleWhen: { kind: 'compare', variableId: 'courage', operator: 'gte', value: 3 } }),
    control('go', 'say', 'button', { name: '提示', text: '提示', action: 'blueprint', blueprintId: 'hint', skin: { idle: 'frame', hover: 'glow' } }),
    control('title', 'main', 'text', { name: '标题', binding: 'title' }),
  ]);
  project.name = '我的长篇';
  project.assets = [
    { id: 'frame', name: '边框', kind: 'image', category: 'ui', path: 'assets/界面/frame.png', sourcePath: 'D:/我的素材/frame.png' },
    { id: 'glow', name: '高亮', kind: 'image', path: 'assets/glow.png', externalPath: 'D:/我的素材/glow.png' },
    { id: 'portrait', name: '立绘', kind: 'image', category: 'portrait', path: 'assets/portrait.png' },
  ];
  project.characters = [{ id: 'hero', name: '主角', color: '#ffffff', expressions: [{ id: 'calm', name: '平静', assetId: 'portrait' }] }];
  project.variables = [
    { id: 'courage', name: '胆识', type: 'number', initial: 2, persistent: false },
    { id: 'unused', name: '没用到', type: 'number', initial: 0, persistent: false },
    { id: 'cleared', name: '通关次数', type: 'number', initial: 0, persistent: true },
  ];
  graphOf(project, 'hint', '给出提示', [{ id: 'hint_start', type: 'event' }, { id: 'hint_read', type: 'getVariable', properties: { scope: 'project', variableId: 'courage' } },
    { id: 'hint_out', type: 'setOutput', properties: { outputId: 'level' } }], [['hint_start', 'exec', 'hint_out', 'exec_in'], ['hint_read', 'value', 'hint_out', 'value']], { exposedOutputs: [numberOutput('level', '等级')] });
  graphOf(project, 'private', '剧情专用', [{ id: 'private_start', type: 'event' }, { id: 'private_show', type: 'showCharacter', properties: { characterId: 'hero' } }]);
  graphOf(project, 'menu_logic', '菜单逻辑', [{ id: 'menu_start', type: 'event' }], [], { kind: 'ui' });
  return project;
}
const selection: ExtensionSelection = { pages: ['say'], blueprints: [] };
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
/** A page as the player sees it, with the identities that differ between projects left out. */
const shown = (controls: UiComponent[]) => controls.map(({ id: _id, objectId, assetId, blueprintId, skin, ...rest }) => ({
  ...rest, owner: objectId && controls.findIndex(item => item.id === objectId && item.objectRoot),
  image: !!assetId, calls: !!blueprintId, skinned: Object.keys(skin ?? {}),
}));

test('an author is offered the pages they laid out and the blueprints that are theirs to share', () => {
  const project = work();
  assert.deepEqual(shareablePages(project), [{ slot: 'main', name: '标题页', controls: 2 }, { slot: 'say', name: '对话页', controls: 8 }]);
  assert.deepEqual(shareableBlueprints(project).map(graph => graph.name), ['给出提示', '剧情专用']);
  project.ui.disabledPages = ['main'];
  assert.deepEqual(shareablePages(project).map(page => page.slot), ['say']);
  const withCheck = expectCandidate(install(project, bundledSource('studio.attribute-check')));
  assert.deepEqual(shareableBlueprints(withCheck).map(graph => graph.name), ['给出提示', '剧情专用', '属性检定']);
});

test('component definitions have an independent authoring and manifest category while old manifests remain readable', () => {
  const project = work();
  const component = graphOf(project, 'corner_badge', '角标组件', [{ id: 'corner_start', type: 'event' }]);
  component.componentDefinition = { version: 2, targets: {}, events: [{ id: 'show', event: 'show', entryNodeId: 'corner_start' }] };
  component.nodes[0].pins = componentBlueprintPins(project, component, component.nodes[0])!;
  assert.deepEqual(shareableComponents(project), [{ id: 'corner_badge', name: '角标组件', implementation: 'blueprint', actionModule: false }]);
  assert.deepEqual(shareableBlueprints(project).map(graph => graph.id), ['hint', 'private']);

  const componentSelection: ExtensionSelection = { pages: [], blueprints: [], components: ['corner_badge'] };
  const built = buildExtension(project, componentSelection, metadata, hashes);
  assert.deepEqual(built.problems, []);
  assert.deepEqual(built.manifest?.provides, [{ kind: 'component', id: 'corner_badge', name: '角标组件' }]);
  const generated = { manifest: { ...built.manifest!, project: sha256('package') }, project: built.project! };
  assert.deepEqual(packageContents(generated).problems, []);

  const legacy = { ...generated, manifest: { ...generated.manifest, provides: [{ kind: 'blueprint' as const, id: 'corner_badge', name: '角标组件' }] } };
  const legacyContents = packageContents(legacy);
  assert.deepEqual(legacyContents.problems, []);
  const legacyComponent = legacyContents.resources.find(resource => resource.id === 'corner_badge');
  assert.ok(legacyComponent?.kind === 'blueprint' && legacyComponent.graph.componentDefinition);
  assert.deepEqual(developmentSettingsFromSource(legacy)?.selection.components, ['corner_badge']);
  assert.deepEqual(developmentSettingsFromSource(legacy)?.selection.blueprints, []);
  assert.equal(legacy.manifest.provides[0].kind, 'blueprint');
});

test('a package made from a work holds the chosen page, what it uses, and nothing else of the work', () => {
  const project = work(), draft = draftExtension(project, selection, metadata);
  assert.deepEqual(draft.problems, []);
  assert.deepEqual(draft.contents!.resources.map(resource => `${resource.kind}:${resource.name}`), ['page:对话页', 'asset:边框', 'asset:高亮', 'blueprint:给出提示']);
  assert.deepEqual(draft.manifest!.bindings, [{ id: 'courage', name: '胆识', type: 'number', access: 'read' }]);

  const built = buildExtension(project, selection, metadata, hashes);
  assert.deepEqual(built.problems, []);
  const packaged = built.project!, manifest = built.manifest!;
  assert.deepEqual(manifest.provides, [{ kind: 'page', id: 'page_say', name: '对话页', slot: 'say' }]);
  assert.deepEqual(manifest.files, [{ path: `assets/${sha256('frame')}.png`, sha256: sha256('frame') }, { path: `assets/${sha256('glow')}.png`, sha256: sha256('glow') }].sort((a, b) => a.path.localeCompare(b.path)));
  assert.deepEqual(built.files!.map(file => [file.asset.id, file.source, file.path]), [['frame', 'assets/界面/frame.png', `assets/${sha256('frame')}.png`], ['glow', 'assets/glow.png', `assets/${sha256('glow')}.png`]]);
  assert.equal(packaged.name, '我的界面');
  assert.deepEqual(packaged.assets.map(asset => asset.id), ['frame', 'glow']);
  assert.deepEqual(packaged.assets[0], { id: 'frame', name: '边框', kind: 'image', category: 'ui', path: `assets/${sha256('frame')}.png` });
  assert.deepEqual(projectGraphs(packaged).map(graph => graph.id), ['hint']);
  assert.deepEqual(packaged.variables, [{ id: 'courage', name: '胆识', type: 'number', initial: 2, persistent: false }]);
  assert.deepEqual(packaged.characters, []);
  assert.deepEqual(packaged.ui.components.map(component => component.id), ['owner_frame_view', 'frame_view', 'owner_body', 'body', 'owner_badge', 'badge', 'owner_go', 'go']);
  assert.deepEqual([packaged.width, packaged.height], [project.width, project.height]);
  // Nothing that identifies the author's machine or the rest of their work leaves with it.
  const text = JSON.stringify([packaged, manifest]);
  for (const secret of ['D:/', '我的素材', '我的长篇', '主角', 'portrait', '剧情专用', '通关次数', '没用到', 'title']) assert.equal(text.includes(secret), false, secret);
  assert.deepEqual(errors(packaged), []);
  // The same work always gives the same package.
  assert.deepEqual(buildExtension(work(), selection, metadata, hashes), built);
  assert.deepEqual(packageContents({ manifest: { ...manifest, project: sha256('x') }, project: packaged }).problems, []);
  assert.match(buildExtension(project, selection, metadata, {}).problems.join(), /没有读到素材“边框”的文件/);
});

test('a page made into a package looks the same in the work that adopts it', () => {
  const project = work(), built = buildExtension(project, selection, metadata, hashes);
  const source = { manifest: { ...built.manifest!, project: sha256('x') }, project: built.project! };
  const target = createProject('别人的作品');
  target.variables = [{ id: 'nerve', name: '胆量', type: 'number', initial: 5, persistent: false }];
  assert.match(install(target, source).problems.join(), /请为“胆识”选择/);
  const adopted = adopt(expectCandidate(install(target, source, { bindings: { courage: 'nerve' } })), metadata.id, 'page_say');
  assert.deepEqual(shown(visiblePage(adopted, 'base', 'say').components), shown(visiblePage(project, 'base', 'say').components).map(item =>
    item.name === '胆识徽记' ? { ...item, visibleWhen: { kind: 'compare', variableId: 'nerve', operator: 'gte', value: 3 } } : item));
  assert.deepEqual(visiblePage(adopted, 'base', 'say').settings, visiblePage(project, 'base', 'say').settings);
  assert.equal(projectGraphs(adopted).find(graph => graph.name === '给出提示')!.nodes.find(node => node.type === 'getVariable')!.properties.variableId, 'nerve');
  assert.deepEqual(adopted.variables, target.variables);
  assert.deepEqual(errors(adopted), []);
});

test('a page takes with it the look its own work gave it, and otherwise follows the work that adopts it', () => {
  const plain = objectPageProject([control('body', 'say', 'text', { binding: 'dialogue' }), control('title', 'main', 'text', { binding: 'title' })]);
  const pages = (project: Project) => buildExtension(project, { pages: ['say', 'main'], blueprints: [] }, metadata, { 'assets/kai.ttf': sha256('kai'), 'assets/tick.ogg': sha256('tick') }).project!.ui.pages;
  assert.deepEqual(pages(plain), { say: { layout: 'custom' }, main: { layout: 'custom' } });

  const themed = structuredClone(plain);
  themed.assets = [{ id: 'kai', name: '楷体', kind: 'font', path: 'assets/kai.ttf' }, { id: 'tick', name: '滴答', kind: 'audio', path: 'assets/tick.ogg' }];
  Object.assign(themed.ui, { accent: '#aa3322', textColor: '#221100', fontSize: 40, background: '#fff8e8', fontAssetId: 'kai', clickSoundId: 'tick' });
  themed.ui.pages!.main = { layout: 'custom', appearance: { fontSize: 52, hoverSoundId: '' } };
  assert.deepEqual(pages(themed), {
    say: { layout: 'custom', appearance: { accent: '#aa3322', textColor: '#221100', fontSize: 40, fontAssetId: 'kai', clickSoundId: 'tick' } },
    main: { layout: 'custom', background: '#fff8e8', appearance: { accent: '#aa3322', textColor: '#221100', fontSize: 52, fontAssetId: 'kai', hoverSoundId: '', clickSoundId: 'tick' } },
  });
  const built = buildExtension(themed, { pages: ['say', 'main'], blueprints: [] }, metadata, { 'assets/kai.ttf': sha256('kai'), 'assets/tick.ogg': sha256('tick') });
  assert.deepEqual(built.project!.assets.map(asset => asset.name), ['楷体', '滴答']);
  const adopted = adopt(expectCandidate(install(createProject(), { manifest: { ...built.manifest!, project: sha256('x') }, project: built.project! })), metadata.id, 'page_say');
  assert.equal(adopted.ui.pages!.say!.appearance!.fontAssetId, adopted.assets.find(asset => asset.name === '楷体')!.id);
  assert.equal(adopted.ui.fontAssetId, undefined, 'the adopting work keeps its own theme');
});

test('a page is taken as the current interface scheme shows it', () => {
  const project = work();
  project.ui.instances = [{ id: 'night', name: '夜间', hiddenComponentIds: ['owner_badge', 'owner_go'],
    components: objectControls(control('moon', 'say', 'text', { name: '月相', text: '朔' })) }];
  project.ui.activeInstanceId = 'night';
  const built = buildExtension(project, selection, metadata, hashes);
  assert.deepEqual(built.problems, []);
  assert.deepEqual(built.project!.ui.components.map(component => component.name), [undefined, '边框', undefined, '对白', undefined, '月相']);
  assert.equal(built.project!.ui.instances, undefined);
  assert.deepEqual(built.manifest!.provides, [{ kind: 'page', id: 'page_say', name: '对话页', slot: 'say' }]);
  assert.deepEqual(built.manifest!.bindings, [], 'the hidden badge no longer reads the parameter');
  assert.deepEqual(projectGraphs(built.project!), []);
});

test('what cannot be shared whole is refused with the reason, before anything is written', () => {
  const refused = (change: (project: Project) => void, chosen = selection) => { const project = work(); change(project); return draftExtension(project, chosen, metadata).problems.join('\n'); };
  assert.match(refused(project => { project.ui.pages!.say = { layout: 'native' }; }), /原生布局/);
  // Events written into a blueprint of the work, before pages had graphs of their own, cannot follow the page.
  assert.match(refused(project => { graphOf(project, 'listen', '点击提示时', [{ id: 'listen_click', type: 'eventClick', properties: { componentId: 'go' } }], [], { kind: 'ui' }); }), /事件写在蓝图“点击提示时”里.*这一页的事件图/);
  assert.match(refused(() => undefined, { pages: [], blueprints: ['private'] }), /不能携带角色/);
  assert.equal(refused(() => undefined, { pages: [], blueprints: [] }), '请至少选择一项要分享的内容。');
  assert.match(draftExtension(work(), selection, { ...metadata, id: 'Bad Id' }).problems.join(), /扩展编号格式无效/);
  assert.match(draftExtension(work(), selection, { ...metadata, version: '1.0' }).problems.join(), /三段数字/);
  const withCheck = expectCandidate(install(work(), bundledSource('studio.attribute-check')));
  const check = projectGraphs(withCheck).find(graph => graph.name === '属性检定')!;
  withCheck.ui.components.find(component => component.id === 'go')!.blueprintId = check.id;
  const shared = draftExtension(withCheck, selection, metadata);
  assert.deepEqual(shared.problems, []);
  assert.deepEqual(shared.contents!.resources.find(resource => resource.id === check.id)?.sources?.map(origin => origin.id), ['studio.attribute-check']);
});

const templateFile = new URL('../resources/templates/aihong/project.vns.json', import.meta.url);
test('a whole interface made in the editor becomes one package, is adopted page by page and can be given back', { skip: !existsSync(templateFile) && '内置模板已不在编辑器内。' }, () => {
  // The largest interface there is to try: every page of the bundled template, with the blueprints its story calls.
  const template = loadProjectFile(templateFile);
  const pages = shareablePages(template), graphs = shareableBlueprints(template);
  assert.ok(pages.length >= 12 && graphs.length >= 8);
  const about = { ...metadata, id: 'sample.whole-interface' };
  const files = Object.fromEntries(template.assets.flatMap(assetFiles).map(file => [file.replaceAll('\\', '/'), sha256(file)]));
  const built = buildExtension(template, { pages: pages.map(page => page.slot), blueprints: graphs.map(graph => graph.id) }, about, files);
  assert.deepEqual(built.problems, []);
  const offered = built.manifest!.provides.filter(item => item.kind === 'page');
  const providedBlueprints = built.manifest!.provides.filter(item => item.kind === 'blueprint');
  const packageGraphs = projectGraphs(built.project!);
  assert.deepEqual(providedBlueprints.map(item => item.id).sort(), graphs.map(graph => graph.id).sort(), 'the manifest lists every selected standalone blueprint');
  assert.ok(providedBlueprints.every(item => packageGraphs.some(graph => graph.id === item.id)), 'every provided blueprint exists in the built package');
  assert.equal(offered.length, pages.length);
  assert.ok(built.project!.assets.length > 100 && built.project!.assets.length < template.assets.length, 'only what the pages and blueprints use comes along');
  assert.deepEqual([built.project!.nodes.length, built.project!.characters.length], [3, 0], 'the story stays behind');

  const empty = createProject('别人的作品');
  const originalGraphs = structuredClone(projectGraphs(empty));
  empty.variables = [{ id: 'mine', name: '我的参数', type: 'number', initial: 0, persistent: false }];
  const source = { manifest: { ...built.manifest!, project: sha256('x') }, project: built.project! };
  let work = expectCandidate(install(empty, source, { bindings: Object.fromEntries(built.manifest!.bindings.map(binding => [binding.id, 'mine'])) }));
  for (const page of offered) work = adopt(work, about.id, page.id);
  assert.deepEqual(errors(work), []);
  // Each page is the template's page exactly, once the identities the work gave its copies are read back.
  const given = new Map(Object.entries(work.extensions!.installed[0].idMap).map(([key, id]) => [id, key.slice(key.lastIndexOf('/') + 1)]));
  const plain = (value: unknown, names?: Map<string, string>) => JSON.parse(JSON.stringify(value), (_key, item) => typeof item === 'string' ? names?.get(item) ?? item : item);
  for (const page of offered) if (page.kind === 'page') {
    assert.deepEqual(plain(visiblePage(work, 'base', page.slot).components, given), plain(visiblePage(template, template.ui.activeInstanceId ?? 'base', page.slot).components), page.name);
  }
  assert.ok(work.assets.every(asset => assetFiles(asset).every(file => file.startsWith('vns-extension-media/'))));
  const installed = work.extensions!.installed.find(item => item.id === about.id)!;
  const importedGraphIds = packageGraphs.map(sourceGraph => {
    const pageId = offered.find(item => item.kind === 'page' && `ui:${item.slot}` === sourceGraph.uiPageId)?.id;
    const mapKey = pageId ? `${pageId}/graph/${sourceGraph.id}` : sourceGraph.id;
    const targetId = installed.idMap[mapKey];
    assert.ok(targetId, `package graph ${sourceGraph.id} has an installed identity mapping at ${mapKey}`);
    const live = projectGraphs(work).find(graph => graph.id === targetId);
    assert.ok(live, `package graph ${sourceGraph.id} is present in the adopting work`);
    const resourceRecord = installed.resources.find(resource => pageId
      ? resource.kind === 'page' && resource.id === pageId
      : resource.kind === 'blueprint' && resource.id === sourceGraph.id && resource.projectId === targetId);
    const recorded = resourceRecord?.kind === 'page'
      ? resourceRecord.baseline.logic?.graphs.find(graph => graph.id === targetId)
      : resourceRecord?.kind === 'blueprint' ? resourceRecord.baseline : undefined;
    assert.ok(recorded, `package graph ${sourceGraph.id} is preserved in its installed resource record`);
    assert.deepEqual(live.nodes.map(node => [node.type, node.name]), sourceGraph.nodes.map(node => [node.type, node.name]), sourceGraph.name);
    const withoutScheme = (graph: NonNullable<typeof live>) => {
      const copy = structuredClone(graph);
      copy.name = '';
      delete copy.uiInstanceId;
      for (const node of copy.nodes) delete node.properties.uiInstanceId;
      return copy;
    };
    assert.deepEqual(withoutScheme(live), withoutScheme(recorded), `${sourceGraph.name} matches its installed graph record, including pins, node properties, and links`);
    return targetId;
  });
  const originalGraphIds = originalGraphs.map(graph => graph.id);
  for (const original of originalGraphs) assert.deepEqual(projectGraphs(work).find(graph => graph.id === original.id), original, `the adopting work keeps its original graph ${original.name}`);
  assert.equal(new Set(importedGraphIds).size, packageGraphs.length, 'every packaged graph has a distinct installed identity');
  assert.deepEqual(projectGraphs(work).map(graph => graph.id).sort(), [...originalGraphIds, ...importedGraphIds].sort(), 'the installed graph set matches the original work plus every graph in the built package');

  for (const page of offered) work = restore(work, about.id, page.id);
  const removed = expectCandidate(planExtension(work, { kind: 'remove', packageId: about.id }));
  assert.deepEqual({ ...removed, schemaVersion: empty.schemaVersion }, empty, 'nothing of the package is left in the work');
});

async function folder(t: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ? path.join(process.env.VNS_TEST_TEMP_ROOT, 'extension-authoring-unit') : 'artifacts/extension-authoring-unit');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  t.after(async () => {
    const actual = await fs.realpath(directory);
    assert.ok(actual.startsWith(await fs.realpath(parent) + path.sep));
    await fs.rm(actual, { recursive: true, force: true });
  });
  return directory;
}

test('the folder written for a package can be handed to another author, added and adopted', async t => {
  const directory = await folder(t), projectRoot = path.join(directory, 'work'), outside = path.join(directory, 'elsewhere'), out = path.join(directory, 'out');
  const unsaved = work();
  unsaved.assets[1].externalPath = path.join(outside, 'glow.png');
  await Promise.all([fs.mkdir(path.join(projectRoot, 'assets', '界面'), { recursive: true }), fs.mkdir(outside, { recursive: true }), fs.mkdir(out, { recursive: true })]);
  const glow = Buffer.concat([imageBytes, Buffer.from([7])]);
  await fs.writeFile(path.join(projectRoot, 'assets', '界面', 'frame.png'), imageBytes);
  await fs.writeFile(unsaved.assets[1].externalPath, glow);
  // Saving files the work's assets where its resource folders say, as the editor does.
  const project = (await saveProject(path.join(projectRoot, 'project.vns.json'), unsaved)).project;
  const frameFile = path.join(projectRoot, project.assets.find(asset => asset.id === 'frame')!.path);
  assert.deepEqual(await fs.readFile(frameFile), imageBytes);

  const written = await exportExtension(project, projectRoot, out, selection, metadata);
  assert.equal(path.basename(written), 'author.sample-pages-1.2.0');
  const listing = async (root: string, prefix = ''): Promise<string[]> => (await Promise.all((await fs.readdir(path.join(root, prefix), { withFileTypes: true })).map(entry =>
    entry.isDirectory() ? listing(root, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]))).flat().sort();
  assert.deepEqual(await listing(written), [`assets/${sha256(glow)}.png`, `assets/${sha256(imageBytes)}.png`, 'extension.vns.json', 'project.vns.json'].sort());
  assert.deepEqual(await fs.readdir(out), ['author.sample-pages-1.2.0'], 'nothing temporary is left beside it');
  const manifest = JSON.parse(await fs.readFile(path.join(written, 'extension.vns.json'), 'utf8'));
  assert.equal(manifest.project, sha256(await fs.readFile(path.join(written, 'project.vns.json'))));
  const packageText = await fs.readFile(path.join(written, 'project.vns.json'), 'utf8');
  assert.equal(packageText.includes(outside.replaceAll('\\', '\\\\')) || packageText.includes('elsewhere'), false);

  await assert.rejects(exportExtension(project, projectRoot, out, selection, metadata), /已有“author\.sample-pages-1\.2\.0”/);
  await fs.mkdir(path.join(directory, 'second'));
  const again = await exportExtension(project, projectRoot, path.join(directory, 'second'), selection, metadata);
  for (const file of await listing(written)) assert.deepEqual(await fs.readFile(path.join(again, file)), await fs.readFile(path.join(written, file)), file);

  const illustrated = path.join(directory, 'illustrated');
  await fs.mkdir(illustrated);
  await assert.rejects(exportExtension(project, projectRoot, illustrated, selection, metadata, Buffer.from('not a png')), /封面/);
  assert.deepEqual(await fs.readdir(illustrated), []);
  const withCover = await exportExtension(project, projectRoot, illustrated, selection, metadata, imageBytes);
  const withCoverSource = await readExtensionFolder(withCover);
  assert.deepEqual(withCoverSource.manifest.files.find(file => file.path === 'preview/cover.png'), { path: 'preview/cover.png', sha256: sha256(imageBytes) });
  assert.deepEqual(await fs.readFile(path.join(withCover, 'preview/cover.png')), imageBytes);
  assert.deepEqual(withCoverSource.project, (await readExtensionFolder(written)).project);

  const source = await readExtensionFolder(written);
  assert.deepEqual(packageContents(source).problems, []);
  const library = new ExtensionLibrary(path.join(directory, 'library'), path.join(directory, 'none'));
  assert.deepEqual(await library.add(path.join(written, 'extension.vns.json')), source.manifest);
  const target = createProject('别人的作品'), targetRoot = path.join(directory, 'target');
  target.variables = [{ id: 'nerve', name: '胆量', type: 'number', initial: 5, persistent: false }];
  const candidate = expectCandidate(planExtension(target, { kind: 'install', packageId: metadata.id, bindings: { courage: 'nerve' } }, await library.source(metadata.id, metadata.version)));
  await fs.mkdir(targetRoot);
  await library.prepare(source.manifest, targetRoot, new Set(candidate.assets.map(asset => asset.path)));
  assert.deepEqual(await fs.readFile(path.join(targetRoot, candidate.assets.find(asset => asset.name === '高亮')!.path)), glow);
  assert.deepEqual(errors(adopt(candidate, metadata.id, 'page_say')), []);

  // A file that is not what its name says stops the package before the folder appears.
  await fs.writeFile(frameFile, 'not an image');
  await assert.rejects(exportExtension(project, projectRoot, out, selection, { ...metadata, version: '1.3.0' }), /素材“边框”：文件内容与格式不符/);
  assert.deepEqual(await fs.readdir(out), ['author.sample-pages-1.2.0']);
});
