import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { presenterInstance, skins, templates } from '../scripts/lib/bundled-components-fixture';
import { extensionFixtureDirectory, retiredExtensionFixturesRoot } from '../scripts/lib/retired-extension-fixtures';
import { retiredTemplateFixtures, retiredTemplateFixturesRoot, templateFixtureDirectory } from '../scripts/lib/retired-template-fixtures';
import { extensionCoverFile, extensionCoverPath } from '../src/core/extension-cover';
import { packageContents, type PackageResource } from '../src/core/extension-package';
import type { ExtensionPageContent } from '../src/core/extension-state';
import type { ExtensionSource, InstalledExtension } from '../src/core/extensions';
import { gamePresetProblem } from '../src/core/game-presets';
import { assetFiles, createProject, effectiveUiComponents, type BlueprintGraph, type Project, type UiComponent } from '../src/core/model';
import { collectReferences, graphShape, projectIdentities, referenceContext } from '../src/core/project-references';
import { projectGraphs } from '../src/core/project-resources';
import { uiBehaviorDefinitionProblem } from '../src/core/ui-behavior-definition';
import { uiBuiltinFieldProblem } from '../src/core/ui-builtin-components';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiPageComponents } from '../src/core/ui-logic';
import { uiPrefabProblems } from '../src/core/ui-prefab';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { loadProject, parseProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { retiredBundledTemplateIds, TemplateLibrary } from '../src/desktop/template-library';
import { compileProject } from '../src/runtime/compiler';
import { adopt, control, expectCandidate, install, sha256 } from './helpers/extension-packages';

const root = fileURLToPath(new URL('..', import.meta.url)), resources = path.join(root, 'resources');
const bundledEditions = [
  ['studio.base', '1.0.0', true],
  ['studio.base', '1.1.0', true],
  ['studio.tide-archive', '1.0.0'],
  ['studio.tide-archive', '1.1.0', true],
  ['studio.tide-archive', '1.2.0', true],
  ['studio.tide-archive', '1.3.0', true],
] as const;
const retiredEditions = [
  ['studio.attribute-check', '2.0.0'],
  ['studio.martial-growth', '1.1.1'],
  ['studio.martial-growth', '1.1.2', true],
  ['studio.neutral', '1.0.2'],
  ['studio.neutral', '1.0.3', true],
  ['studio.wayfarer', '2.0.1'],
  ['studio.wayfarer-kit', '1.0.1'],
  ['studio.wayfarer-kit', '1.0.2', true],
] as const;
const editions = [...bundledEditions, ...retiredEditions] as const;
const folderName = ([id, version, versioned]: typeof editions[number]) => versioned ? `${id}-${version}` : id;
const packageFolder = (edition: typeof editions[number]) => extensionFixtureDirectory(root, folderName(edition));
const updateMarker = '矩阵更新标记';
type PageSource = Extract<PackageResource, { kind: 'page' }>;
type PagePlacement = Pick<ExtensionPageContent, 'components' | 'prefabInstances'>;

async function scratch(context: TestContext) {
  const configured = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  await fs.mkdir(configured, { recursive: true });
  const parent = await fs.realpath(configured), dir = await fs.mkdtemp(path.join(parent, 'vns-bundled-component-matrix-'));
  context.after(async () => {
    const actual = await fs.realpath(dir);
    assert.equal(path.relative(dir, actual), '');
    assert.equal(path.dirname(actual), parent);
    await fs.rm(actual, { recursive: true });
  });
  return dir;
}

async function templateDocument(id: typeof templates[number]) {
  const file = path.join(templateFixtureDirectory(root, id), PROJECT_FILENAME);
  const bytes = await fs.readFile(file);
  return { file, bytes, project: parseProject(JSON.parse(bytes.toString('utf8'))).project };
}

function definitions(project: Project, graphs: readonly BlueprintGraph[]) {
  const context = referenceContext(projectIdentities(project), project.variables);
  for (const graph of graphs) {
    if (!graph.componentDefinition) continue;
    assert.equal(uiBehaviorDefinitionProblem(graph), undefined, graph.name);
    assert.deepEqual(collectReferences(graph, graphShape, context).filter(reference => reference.kind === 'component'), [], graph.name);
  }
}

function assertPageTargets(components: readonly UiComponent[], graphs: readonly BlueprintGraph[], label: string) {
  const targets = new Set(components.map(component => component.id));
  const knownGraphs = new Map(graphs.map(graph => [graph.id, graph]));
  assert.equal(targets.size, components.length, label);
  for (const owner of components) {
    for (const route of owner.controller?.routes ?? []) assert.ok(targets.has(route.targetId), `${label}/${owner.id}: ${route.targetId}`);
    for (const behavior of owner.scriptBehaviors ?? []) {
      if (behavior.builtin) { assert.equal(behavior.graphId, '', `${label}/${behavior.id}`); continue; }
      const graph = knownGraphs.get(behavior.graphId);
      assert.ok(graph, `${label}/${owner.id}: ${behavior.graphId}`);
      if (behavior.definition) assert.ok(graph.componentDefinition, graph.id);
      if (behavior.sourceId) assert.ok(targets.has(behavior.sourceId), `${label}/${behavior.id}: ${behavior.sourceId}`);
      for (const [key, input] of Object.entries(behavior.inputs)) if (input.source === 'component') {
        assert.ok(targets.has(input.componentId), `${label}/${behavior.id}/${key}: ${input.componentId}`);
      }
    }
  }
}

function inspectUi(project: Project) {
  const graphs = projectGraphs(project);
  const inspectBuiltins = (components: readonly UiComponent[]) => {
    for (const owner of components) for (const behavior of owner.scriptBehaviors ?? []) if (behavior.builtin) {
      assert.equal(uiBuiltinFieldProblem(project, owner, behavior.builtin, components), undefined, `${owner.id}/${behavior.id}`);
    }
  };
  definitions(project, graphs);
  for (const scheme of [undefined, ...(project.ui.instances ?? []).map(item => item.id)]) {
    const ui = { ...project.ui, activeInstanceId: scheme }, effective = effectiveUiComponents(ui);
    for (const page of new Set(effective.map(component => component.page))) {
      const parts = effective.filter(component => component.page === page), label = `${scheme ?? 'base'}/ui:${page}`;
      inspectBuiltins(parts);
      assertPageTargets(parts, graphs, label);
      assert.deepEqual(resolveUiControllerPage({ ...project, ui }, parts, `ui:${page}`).problems, [], label);
    }
  }
  for (const page of project.ui.customPages) {
    inspectBuiltins(page.components);
    assertPageTargets(page.components, graphs, page.id);
    assert.deepEqual(resolveUiControllerPage(project, page.components, page.id).problems, [], page.id);
  }
  for (const prefab of [...(project.ui.prefabs ?? []), ...(project.ui.prefabInstances ?? []).map(item => item.baseline)]) {
    inspectBuiltins(prefab.components);
    assert.deepEqual(uiPrefabProblems(project, prefab), [], prefab.id);
    definitions(project, prefab.graphs);
    assertPageTargets(prefab.components, [...graphs, ...prefab.graphs], prefab.id);
  }
  for (const instance of project.ui.prefabInstances ?? []) {
    const ui = { ...project.ui, activeInstanceId: instance.uiInstanceId === 'base' ? undefined : instance.uiInstanceId };
    const page = uiPageComponents({ ...project, ui }, instance.pageId);
    assert.equal(instance.ids[instance.baseline.rootId], instance.rootId, instance.id);
    for (const part of instance.baseline.components) assert.ok(page.some(live => live.id === instance.ids[part.id]), `${instance.id}/${part.id}`);
  }
}

function compiled(project: Project) {
  const result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(item => item.severity === 'error'), [], project.name);
  assert.ok(result.files['game/story.rpy'] && result.files['game/screens.rpy'], project.name);
  return result;
}

function installed(project: Project, packageId: string) {
  const record = project.extensions?.installed.find(item => item.id === packageId);
  assert.ok(record, packageId);
  return record;
}

function mapped(record: InstalledExtension, key: string) {
  const target = record.idMap[key];
  assert.ok(target && target !== key, `${record.id}/${key}`);
  return target;
}

function checkPlacedPage(original: PageSource, placed: PagePlacement, record: InstalledExtension) {
  const within = (id: string) => mapped(record, `${original.id}/control/${id}`);
  assert.deepEqual(new Set(placed.components.map(part => part.id)), new Set(original.content.components.map(part => within(part.id))), original.id);
  for (const part of original.content.components) {
    const live = placed.components.find(item => item.id === within(part.id));
    assert.ok(live, part.id);
    assert.notEqual(live.id, part.id);
    assert.equal(live.parentId, part.parentId && within(part.parentId), part.id);
    assert.equal(live.objectId, part.objectId && within(part.objectId), part.id);
    assert.deepEqual(live.controller?.routes.map(route => route.targetId), part.controller?.routes.map(route => within(route.targetId)), part.id);
    for (const behavior of part.scriptBehaviors ?? []) {
      const placedId = mapped(record, `${original.id}/behavior/${behavior.id}`);
      const mounted: NonNullable<UiComponent['scriptBehaviors']>[number] | undefined = live.scriptBehaviors?.find(item => item.id === placedId);
      assert.ok(mounted, placedId);
      assert.equal(mounted.graphId, original.content.logic?.graphs.some(graph => graph.id === behavior.graphId)
        ? mapped(record, `${original.id}/graph/${behavior.graphId}`) : mapped(record, behavior.graphId));
      assert.equal(mounted.sourceId, behavior.sourceId && within(behavior.sourceId), placedId);
      assert.deepEqual(Object.keys(mounted.inputs).sort(), Object.keys(behavior.inputs).sort(), placedId);
      for (const [key, input] of Object.entries(behavior.inputs)) if (input.source === 'component') {
        assert.deepEqual(mounted.inputs[key], { source: 'component', componentId: within(input.componentId) }, `${placedId}/${key}`);
      }
    }
  }
  assert.equal(placed.prefabInstances?.length ?? 0, original.content.prefabInstances?.length ?? 0);
  for (const instance of original.content.prefabInstances ?? []) {
    const placedId = mapped(record, `${original.id}/instance/${instance.id}`);
    const live = placed.prefabInstances?.find(item => item.id === placedId);
    assert.ok(live, placedId);
    assert.equal(live.rootId, within(instance.rootId));
    assert.equal(live.prefabId, mapped(record, instance.prefabId));
    for (const part of instance.baseline.components) {
      const baselinePart = mapped(record, `${instance.prefabId}/part/${part.id}`);
      assert.ok(live.baseline.components.some(item => item.id === baselinePart));
      assert.equal(live.ids[baselinePart], within(instance.ids[part.id]));
    }
  }
}

function activePlacement(project: Project, slot: PageSource['slot']): PagePlacement {
  const pageId = `ui:${slot}`;
  return { components: uiPageComponents(project, pageId), prefabInstances: project.ui.prefabInstances?.filter(instance =>
    instance.pageId === pageId && (instance.uiInstanceId ?? 'base') === (project.ui.activeInstanceId ?? 'base')) };
}

function hostBindings(host: Project, source: ExtensionSource) {
  return Object.fromEntries(source.manifest.bindings.map((binding, index) => {
    const from = source.project.variables.find(variable => variable.id === binding.id);
    assert.ok(from);
    const id = `host_parameter_${index}`;
    host.variables.push({ id, name: `接收参数 ${index}`, type: from.type, assetKind: from.assetKind, initial: from.initial, persistent: false });
    return [binding.id, id];
  }));
}

async function followupEdition(dir: string, source: ExtensionSource, page: PageSource | undefined, files: ReadonlyMap<string, Buffer>) {
  const project = structuredClone(source.project);
  if (page) {
    const part = page.content.components[0];
    assert.ok(part);
    const offered = source.manifest.provides.find(item => item.kind === 'page' && item.id === page.id);
    assert.ok(offered?.kind === 'page');
    const owner = project.ui.instances?.find(item => item.id === offered.scheme && item.components.some(item => item.id === part.id)) ?? project.ui;
    const target = owner.components.find(item => item.id === part.id && item.page === page.slot);
    assert.ok(target);
    target.name = updateMarker;
  } else {
    for (const offered of source.manifest.provides) {
      if (offered.kind !== 'blueprint' && offered.kind !== 'component' && offered.kind !== 'gamePreset') continue;
      const target = (offered.kind === 'gamePreset' ? project.gamePresets : projectGraphs(project))?.find(item => item.id === offered.id);
      assert.ok(target);
      target.description = updateMarker;
    }
  }
  const manifest = { ...source.manifest, version: `${Number(source.manifest.version.split('.')[0]) + 1}.0.0` };
  const text = JSON.stringify(project, null, 2) + '\n';
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, PROJECT_FILENAME), text);
  await fs.writeFile(path.join(dir, extensionManifestFile), JSON.stringify({ ...manifest, project: sha256(text) }));
  for (const [relative, bytes] of files) {
    const file = path.join(dir, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
  return readExtensionFolder(dir);
}

test('兼容矩阵分别覆盖随附模板、玩法库及退役模板和界面样本', async context => {
  const dir = await scratch(context);
  const folders = async (directory: string) => (await fs.readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  assert.deepEqual(await folders(path.join(resources, 'templates')), ['aihong', 'studio-martial-growth']);
  assert.deepEqual(await folders(retiredTemplateFixturesRoot(root)), [...retiredTemplateFixtures].sort());
  assert.deepEqual((await new TemplateLibrary(path.join(dir, 'templates'), path.join(resources, 'templates')).list()).map(item => item.id), ['aihong']);
  assert.deepEqual((await folders(path.join(resources, 'extensions'))).filter(name => name !== 'studio.aihong-interface-layout'), bundledEditions.map(folderName).sort());
  assert.deepEqual(await folders(retiredExtensionFixturesRoot(root)), retiredEditions.map(folderName).sort());
  const library = new ExtensionLibrary(path.join(dir, 'cache'), path.join(resources, 'extensions'));
  const listed = await library.list();
  assert.deepEqual(listed.map(item => `${item.id}@${item.version}`).sort(), bundledEditions.map(([id, version]) => `${id}@${version}`).sort());
  assert.deepEqual(await library.getProblems(), []);
});

for (const id of templates) test(`模板样本 ${id} 的有效页面、组件定义和新建工程可独立保存并编译`, async context => {
  const source = await templateDocument(id), dir = await scratch(context);
  inspectUi(source.project);
  compiled(source.project);
  const library = new TemplateLibrary(path.join(dir, 'library'), path.join(resources, 'templates'));
  if (retiredBundledTemplateIds.has(id)) {
    assert.ok(!(await library.list()).some(entry => entry.id === `builtin:${id}`));
    await fs.cp(templateFixtureDirectory(root, id), path.join(library.root, `builtin-${id}`), { recursive: true, errorOnExist: true, force: false });
    const savedTemplate = (await library.list()).find(entry => entry.id === `builtin:${id}`);
    assert.ok(savedTemplate?.available && savedTemplate.customized && !savedTemplate.builtin);
  }
  const copy = await library.createProject(`矩阵副本 ${id}`, `builtin:${id}`, dir);
  assert.ok(copy.path);
  assert.notEqual(copy.project.id, source.project.id);
  assert.deepEqual(effectiveUiComponents(copy.project.ui).map(part => part.id), effectiveUiComponents(source.project.ui).map(part => part.id));
  const display = copy.project.ui.components.find(part => part.objectRoot);
  assert.ok(display);
  display.name = '副本专属对象名';
  await saveProject(copy.path, copy.project);
  const reopened = (await loadProject(copy.path)).project;
  assert.equal(reopened.ui.components.find(part => part.id === display.id)?.name, display.name);
  assert.notEqual(source.project.ui.components.find(part => part.id === display.id)?.name, display.name);
  inspectUi(reopened);
  compiled(reopened);
  assert.deepEqual(await fs.readFile(source.file), source.bytes);
});

test('中性和行旅使用同一份对白定义，实例分别接到自己的说话人与正文组件', async () => {
  const mounted = await Promise.all(skins.map(async id => {
    const { project } = await templateDocument(id), parts = uiPageComponents(project, 'ui:say');
    const { host, instance, graph } = presenterInstance(project);
    assert.ok(parts.find(part => part.id === host)?.objectRoot);
    const playback = resolveUiControllerPage(project, parts, 'ui:say');
    const targets = ['speaker', 'dialogue'].map(key => {
      const input = instance.inputs[key];
      assert.ok(input?.source === 'component', `${id}/${key}`);
      assert.equal(playback.components.find(part => part.id === input.componentId)?.binding, key);
      assert.ok(playback.behaviorRoutes?.some(route => route.owner.id === host && route.behavior.pinId === key && route.route.targetId === input.componentId));
      return input.componentId;
    });
    return { graph, targets };
  }));
  const [neutral, wayfarer] = mounted;
  assert.deepEqual(neutral.graph, wayfarer.graph);
  assert.ok(neutral.targets.every(id => !wayfarer.targets.includes(id)));
});

for (const edition of editions) test(`${bundledEditions.some(([id]) => id === edition[0]) ? '随附' : '历史'}扩展 ${edition[0]} v${edition[1]} 读取、映射、更新并离线重开`, async context => {
  const dir = await scratch(context), folder = packageFolder(edition);
  const manifestFile = path.join(folder, extensionManifestFile), sourceFile = path.join(folder, PROJECT_FILENAME);
  const manifestBytes = await fs.readFile(manifestFile), sourceBytes = await fs.readFile(sourceFile);
  const source = await readExtensionFolder(folder), original = structuredClone(source);
  const packageId = source.manifest.id;
  assert.equal(packageId, edition[0]);
  assert.equal(source.manifest.version, edition[1]);
  const content = packageContents(source), pages = content.resources.filter((resource): resource is PageSource => resource.kind === 'page');
  assert.deepEqual(content.problems, []);
  const cover = extensionCoverFile(source.manifest);
  const hasCover = packageId === 'studio.tide-archive' || !!edition[2] && packageId !== 'studio.base';
  assert.equal(!!cover, hasCover);
  const mediaFiles = [...new Set(source.project.assets.flatMap(assetFiles))];
  assert.deepEqual(source.manifest.files.map(file => file.path).sort(), [...mediaFiles, ...(cover ? [cover.path] : [])].sort());
  const files = new Map<string, Buffer>();
  for (const declared of source.manifest.files) {
    const bytes = await fs.readFile(path.join(folder, declared.path));
    assert.equal(sha256(bytes), declared.sha256);
    files.set(declared.path, bytes);
  }
  if (cover) assert.ok(!mediaFiles.includes(cover.path), '封面不进入作品资源');
  assert.ok(source.manifest.provides.every(item => content.resources.some(resource => resource.id === item.id && (resource.kind === item.kind || item.kind === 'component' && resource.kind === 'blueprint' && !!resource.graph.componentDefinition))));
  inspectUi(source.project);

  const host = createProject('独立接收工程');
  const bindings = hostBindings(host, source);
  const firstPlan = expectCandidate(install(host, source, { bindings }));
  const firstRecord = installed(firstPlan, packageId), page = pages[0];
  const wired = pages.flatMap(item => item.content.components.flatMap(part => [
    ...(part.controller?.routes ?? []).map(route => [item.id, route.targetId]),
    ...(part.scriptBehaviors ?? []).flatMap(behavior => Object.values(behavior.inputs).flatMap(input => input.source === 'component' ? [[item.id, input.componentId]] : [])),
  ]))[0];
  const occupied = wired ? mapped(firstRecord, `${wired[0]}/control/${wired[1]}`) : 'host_reserved';
  const marker = control(occupied, 'custom', 'text', { text: '与包无关的作者元素' });
  host.ui.customPages.push({ id: 'host_page', name: '接收工程自己的页面', components: [marker], modal: false });
  const hostBefore = structuredClone(host);
  let candidate = expectCandidate(install(host, source, { bindings }));
  const record = installed(candidate, packageId);
  assert.deepEqual(candidate.ui.components, host.ui.components, '安装尚不采用页面');
  assert.ok(!Object.values(record.idMap).includes(occupied), '映射避开接收工程中已占用的编号');
  for (const offered of content.resources) {
    const saved = record.resources.find(item => item.id === offered.id);
    assert.ok(saved && saved.kind === offered.kind, offered.id);
    assert.equal(saved.projectId, mapped(record, offered.id));
    assert.equal(saved.baselineVersion, source.manifest.version);
    if (offered.kind === 'page') {
      assert.ok(saved.kind === 'page');
      checkPlacedPage(offered, saved.baseline, record);
      candidate = adopt(candidate, packageId, offered.id);
      checkPlacedPage(offered, activePlacement(candidate, offered.slot), record);
    } else if (saved.kind === 'prefab') {
      assert.deepEqual(candidate.ui.prefabs?.find(item => item.id === saved.projectId), saved.baseline);
    } else if (saved.kind === 'blueprint') {
      assert.deepEqual(projectGraphs(candidate).find(item => item.id === saved.projectId), saved.baseline);
    }
  }
  inspectUi(candidate);
  const before = structuredClone(candidate);
  const update = await followupEdition(path.join(dir, '模拟更新'), source, page, files);
  const updating = install(candidate, update), upgraded = expectCandidate(updating);
  assert.equal(updating.changed, true);
  const next = installed(upgraded, packageId);
  assert.equal(next.version, update.manifest.version);
  assert.deepEqual(next.idMap, record.idMap);
  assert.deepEqual(candidate, before, '更新预览不改变当前工程');
  assert.equal(install(upgraded, update).changed, false);
  assert.match(install(upgraded, source).problems.join('；'), /降级/);

  const file = path.join(dir, 'host', PROJECT_FILENAME);
  const copiedMedia = new Map<string, Buffer>();
  for (const resource of content.resources) if (resource.kind === 'asset') {
    const placed = next.resources.find(item => item.id === resource.id);
    assert.ok(placed?.kind === 'asset');
    const originalPaths = assetFiles(resource.asset), placedPaths = assetFiles(placed.baseline);
    assert.equal(placedPaths.length, originalPaths.length);
    for (const [index, relative] of placedPaths.entries()) {
      const bytes = files.get(originalPaths[index]);
      assert.ok(bytes, originalPaths[index]);
      const destination = path.resolve(path.dirname(file), relative);
      assert.ok(destination.startsWith(path.dirname(file) + path.sep));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, bytes, { flag: 'wx' });
      copiedMedia.set(relative, bytes);
    }
  }
  const saved = await saveProject(file, upgraded), reopened = (await loadProject(file)).project;
  assert.deepEqual(reopened.extensions, saved.project.extensions);
  assert.deepEqual(reopened.ui.customPages, upgraded.ui.customPages);
  assert.deepEqual(reopened.ui.customPages.filter(item => item.id === 'host_page'), host.ui.customPages);
  assert.deepEqual(reopened.nodes, host.nodes);
  assert.deepEqual(reopened.assets, upgraded.assets);
  assert.deepEqual(reopened.assets.filter(asset => host.assets.some(originalAsset => originalAsset.id === asset.id)), host.assets);
  for (const [relative, bytes] of copiedMedia) assert.deepEqual(await fs.readFile(path.join(path.dirname(file), relative)), bytes, '离线重开保留素材字节');
  const incoming = packageContents(update);
  assert.deepEqual(incoming.problems, []);
  for (const incomingPage of incoming.resources.filter((resource): resource is PageSource => resource.kind === 'page')) {
    const baseline: InstalledExtension['resources'][number] | undefined = installed(reopened, packageId).resources.find(item => item.id === incomingPage.id);
    assert.ok(baseline?.kind === 'page');
    assert.equal(baseline.baselineVersion, update.manifest.version);
    const live = activePlacement(reopened, incomingPage.slot);
    checkPlacedPage(incomingPage, baseline.baseline, next);
    checkPlacedPage(incomingPage, live, next);
    if (page && incomingPage.id === page.id) assert.equal(live.components.find(part => part.id === mapped(next, `${page.id}/control/${page.content.components[0].id}`))?.name, updateMarker);
  }
  inspectUi(reopened);
  const output = compiled(reopened);
  for (const offered of incoming.resources) {
    if (offered.kind !== 'blueprint' || !offered.graph.componentDefinition) continue;
    const graph = projectGraphs(reopened).find(item => item.id === mapped(next, offered.id));
    assert.ok(graph?.componentDefinition, offered.id);
    assert.equal(graph.description, offered.graph.description, offered.id);
    if (!page) assert.equal(graph.description, updateMarker, offered.id);
  }
  if (packageId === 'studio.attribute-check') {
    assert.equal(pages.length, 0);
    assert.deepEqual(source.project.ui.components, []);
    assert.equal(reopened.extensions?.adoptions.length, 0);
    const graph = projectGraphs(reopened).find(item => item.id === mapped(next, 'check'));
    assert.ok(graph);
    assert.equal(graph.description, updateMarker);
    assert.ok(output.files['game/story.rpy'].includes(`label vn_blueprint_${graph.id}(`));
    const exported = await exportExtension(reopened, path.dirname(file), dir, { pages: [], blueprints: [graph.id] },
      { id: 'matrix.attribute-check', name: '检定蓝图转交', version: '1.0.0', author: '矩阵', license: '测试' });
    const handedOff = await readExtensionFolder(exported);
    assert.deepEqual(handedOff.manifest.provides.map(item => [item.kind, item.id]), [['blueprint', graph.id]]);
    assert.deepEqual(packageContents(handedOff).problems, []);
    const receiver = expectCandidate(install(createProject('检定的下一个接收工程'), handedOff));
    const handedOffId = mapped(installed(receiver, handedOff.manifest.id), graph.id);
    assert.ok(compiled(receiver).files['game/story.rpy'].includes(`label vn_blueprint_${handedOffId}(`));
  }
  for (const offered of incoming.resources.filter(item => item.kind === 'gamePreset')) {
    const preset = reopened.gamePresets?.find(item => item.id === mapped(next, offered.id));
    const baseline = next.resources.find(item => item.id === offered.id);
    assert.ok(preset && baseline?.kind === 'gamePreset');
    assert.deepEqual(preset, baseline.baseline);
    assert.equal(preset.pageId, mapped(next, offered.content.pageId));
    assert.equal(preset.description, updateMarker);
    assert.equal(gamePresetProblem(reopened, preset), undefined);
    assert.equal(reopened.extensions?.adoptions.length, 0);
  }
  assert.deepEqual(host, hostBefore);
  assert.deepEqual(source, original);
  assert.deepEqual(await fs.readFile(manifestFile), manifestBytes);
  assert.deepEqual(await fs.readFile(sourceFile), sourceBytes);
  for (const [relative, bytes] of files) assert.deepEqual(await fs.readFile(path.join(folder, relative)), bytes);
});

for (const edition of editions.filter(edition => edition[2] && editions.some(previous => previous[0] === edition[0] && !previous[2]))) test(`随附扩展 ${edition[0]} 从保留版更新到 v${edition[1]}`, async () => {
  const previousEdition = editions.find(candidate => candidate[0] === edition[0] && !candidate[2]);
  assert.ok(previousEdition);
  const previous = await readExtensionFolder(packageFolder(previousEdition));
  const incoming = await readExtensionFolder(packageFolder(edition));
  const host = createProject('更新接收工程');
  const bindings = hostBindings(host, previous);
  const before = expectCandidate(install(host, previous, { bindings }));
  const result = install(before, incoming), updated = expectCandidate(result);
  const record = installed(updated, incoming.manifest.id);
  assert.equal(result.changed, true);
  assert.equal(record.version, edition[1]);
  const previousMap = installed(before, previous.manifest.id).idMap;
  for (const [key, value] of Object.entries(previousMap)) assert.equal(record.idMap[key], value, key);
  if (edition[0] !== 'studio.tide-archive') assert.deepEqual(record.idMap, previousMap);
  else assert.ok(Object.keys(record.idMap).length > Object.keys(previousMap).length);
  assert.match(install(updated, previous).problems.join('；'), /降级/);
});
