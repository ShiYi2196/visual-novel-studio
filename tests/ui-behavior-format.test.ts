import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { extensionManifestSchema, type ManagedExtensionResource } from '../src/core/extension-state';
import { createProject, projectSchema, uiPrefabInternalIds, type BlueprintGraph, type Project, type UiPrefab } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { latestProjectFormat, pageAndBindingFormat, uiBehaviorProjectFormat } from '../src/core/project-format';
import { setUiBehaviorDefinition } from '../src/core/ui-behavior-definition';
import { mergeUiDraft, uiDraftChanged } from '../src/core/ui-draft';
import { writeProjectRecoveryAtLocation } from '../src/desktop/project-location';
import { autosaveProject, loadProject, parseProject, prepareProjectRecovery, saveProject, UnsupportedProjectFormatError } from '../src/desktop/project-store';
import { control } from './helpers/extension-packages';

function behaviorGraph(): BlueprintGraph {
  return { id: 'caption_graph', name: '更新标题', kind: 'function', nodes: [], links: [], exposedInputs: [], exposedOutputs: [],
    componentDefinition: { version: 1, targets: { caption: 'text' }, routes: { caption: { kind: 'text', binding: 'title' } } } };
}

function legacyBehavior(): UiScriptBehavior {
  return { id: 'caption_behavior', graphId: 'caption_graph', event: 'click', inputs: { caption: { source: 'constant', value: '新标题' } } };
}

function behaviorFields(): Pick<UiScriptBehavior, 'definition' | 'name' | 'sourceId'> {
  return { definition: true, name: '更新本页标题', sourceId: 'caption_trigger' };
}

function behaviorOwner(fields = behaviorFields(), page: 'main' | 'say' = 'main') {
  return control('caption_owner', page, 'panel', { objectRoot: true, scriptBehaviors: [{ ...legacyBehavior(), ...fields }] });
}

function behaviorPrefab(): UiPrefab {
  const root = behaviorOwner();
  return { version: 1, id: 'caption_prefab', revision: 1, name: '标题预制体', rootId: root.id,
    components: [root, control('caption_trigger', 'main', 'button', { parentId: root.id })], graphs: [behaviorGraph()], animations: [], bindings: [], exposed: [] };
}

function extensionSnapshot(project: Project, location: 'page-baseline' | 'page-local' | 'page-restore' | 'page-effective' | 'graph' | 'prefab') {
  const original = { settings: { layout: 'custom' as const }, components: [] };
  const withBehavior = { ...original, components: [behaviorOwner(behaviorFields(), 'say')] };
  const common = { id: 'caption', name: '标题逻辑', baselineVersion: '1.0.0' };
  const graph = behaviorGraph(), prefab = behaviorPrefab();
  const resource: ManagedExtensionResource = location === 'graph' ? { ...common, projectId: graph.id, kind: 'blueprint', baseline: graph }
    : location === 'prefab' ? { ...common, projectId: prefab.id, kind: 'prefab', baseline: prefab }
    : { ...common, projectId: 'caption_page', kind: 'page', slot: 'say', baseline: location === 'page-baseline' ? withBehavior : original,
      ...(location === 'page-local' ? { local: withBehavior } : {}) };
  const { id, name, kind } = resource;
  const manifest = extensionManifestSchema.parse({ format: 'vns-extension', formatVersion: 2, id: 'format.behavior', name: '标题扩展', version: '1.0.0',
    author: '测试', license: '允许使用', description: '', dependencies: [], bindings: [], project: 'a'.repeat(64), files: [],
    provides: [kind === 'page' ? { id, kind, name, slot: 'say' } : { id, kind, name }] });
  project.extensions = {
    formatVersion: 2, installed: [{ id: manifest.id, name: manifest.name, version: manifest.version, manifest,
      bindings: {}, idMap: { [id]: resource.projectId }, resources: [resource] }],
    adoptions: location === 'page-restore' || location === 'page-effective' ? [{ packageId: manifest.id, resourceId: id, schemeId: 'base', slot: 'say', previous: {
      components: location === 'page-restore' ? withBehavior.components : [], positions: location === 'page-restore' ? [0] : [], maskedIds: [],
      ...(location === 'page-effective' ? { effective: withBehavior } : {}),
    } }] : [],
  };
}

async function fixture(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'ui-behavior-format-'));
  context.after(async () => {
    const actual = await fs.realpath(directory);
    assert.equal(path.dirname(actual), await fs.realpath(parent));
    assert.ok(path.basename(actual).startsWith('ui-behavior-format-'));
    await fs.rm(actual, { recursive: true, force: true });
  });
  return path.join(directory, 'project.vns.json');
}

const behaviorStorageFields = ({ blueprints, ui, extensions }: Project) => JSON.parse(JSON.stringify({ blueprints, ui, extensions }));
const format18 = /工程格式 18/;

const placements: [string, (project: Project) => void][] = [
  ['仅蓝图定义', project => { project.blueprints = [behaviorGraph()]; }],
  ['仅找不到定义的实例标记', project => { project.ui.components = [behaviorOwner({ definition: true })]; }],
  ['仅找不到定义的实例名', project => { project.ui.components = [behaviorOwner({ name: '保留作者名称' })]; }],
  ['仅找不到定义的触发来源', project => { project.ui.components = [behaviorOwner({ sourceId: 'caption_trigger' })]; }],
  ['仅预制体定义', project => { project.ui.prefabs = [behaviorPrefab()]; }],
  ['仅预制体实例还原基准', project => {
    const baseline = behaviorPrefab();
    project.ui.prefabInstances = [{ id: 'caption_instance', rootId: 'placed_caption_owner', pageId: 'ui:main', prefabId: baseline.id,
      baseline, bindings: {}, ids: Object.fromEntries(uiPrefabInternalIds(baseline).map(id => [id, `placed_${id}`])) }];
  }],
  ['仅扩展页基准', project => extensionSnapshot(project, 'page-baseline')],
  ['仅扩展页本地副本', project => extensionSnapshot(project, 'page-local')],
  ['仅扩展页还原记录', project => extensionSnapshot(project, 'page-restore')],
  ['仅扩展页还原有效快照', project => extensionSnapshot(project, 'page-effective')],
  ['仅扩展蓝图基准', project => extensionSnapshot(project, 'graph')],
  ['仅扩展预制体基准', project => extensionSnapshot(project, 'prefab')],
];

for (const [label, place] of placements) test(`${label}要求格式 18，保存和独立草稿恢复保留记录`, async context => {
  const file = await fixture(context);
  const base = (await saveProject(file, { ...createProject(), schemaVersion: 17 })).project;
  const candidate = structuredClone(base);
  place(candidate);
  const expected = behaviorStorageFields(candidate), primary = await fs.readFile(file);
  assert.equal(pageAndBindingFormat(candidate), 18);
  for (const schema of [projectSchema, projectDraftSchema]) {
    const parsed = schema.safeParse(candidate);
    assert.ok(!parsed.success && parsed.error.issues.some(issue => issue.path.join('.') === 'schemaVersion' && format18.test(issue.message)));
  }
  await assert.rejects(saveProject(file, candidate), { name: 'UnsupportedProjectFormatError', message: format18 });
  await assert.rejects(autosaveProject(file, base, true, { uiDraft: candidate }), format18);
  assert.deepEqual(await fs.readFile(file), primary);
  candidate.schemaVersion = uiBehaviorProjectFormat;
  await fs.utimes(file, new Date(0), new Date(0));
  await autosaveProject(file, base, true, { uiDraft: candidate, projectDirty: false });
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.recoveredProjectDirty, false);
  assert.equal(recovered.project.schemaVersion, 17);
  assert.equal(recovered.uiDraft?.schemaVersion, 18);
  assert.deepEqual(behaviorStorageFields(recovered.uiDraft!), expected);
  assert.deepEqual(await fs.readFile(file), primary);
  await saveProject(file, recovered.uiDraft!);
  const reopened = await loadProject(file);
  assert.equal(reopened.project.schemaVersion, 18);
  assert.deepEqual(behaviorStorageFields(reopened.project), expected);
  assert.equal(reopened.recovered, false);
  assert.equal(reopened.uiDraft, undefined);
});

test('未启用的扩展页、改稿、恢复记录和预制体基准仍保护已接线的组件定义', () => {
  for (const location of ['page-baseline', 'page-local', 'page-restore', 'page-effective', 'prefab'] as const) {
    const project = createProject();
    const graph = behaviorGraph(); graph.componentDefinition = { version: 1 };
    project.blueprints = [graph]; extensionSnapshot(project, location);
    const before = structuredClone(project);
    assert.throws(() => setUiBehaviorDefinition(project, graph.id, false), /仍有挂载实例/, location);
    assert.deepEqual(project, before);
    delete project.extensions;
    setUiBehaviorDefinition(project, graph.id, false);
    assert.equal(graph.componentDefinition, undefined);
  }
});

for (const version of [11, 13, 17] as const) test(`已有格式 ${version} 无需升级，不改变旧行为记录或原文件`, async context => {
  const file = await fixture(context), project = createProject();
  project.schemaVersion = version;
  const { componentDefinition: _componentDefinition, ...graph } = behaviorGraph();
  graph.script = { language: 'vns-ts', version: 1, source: 'function update(caption: string): void {}' };
  project.blueprints = [graph];
  const button = control('caption_trigger', 'main', 'button', { action: 'start', scriptBehaviors: [legacyBehavior()] });
  project.ui.components = [button];
  if (version >= 13) {
    project.ui.components.unshift(control('caption_owner', 'main', 'panel', { objectRoot: true }));
    Object.assign(button, { objectId: 'caption_owner', x: 0, y: 0, width: 1, height: 1 });
  }
  if (version >= 17) project.ui.components.push(control('caption_label', 'main', 'text', { style: { textBox: 'caption' } }));
  assert.equal(pageAndBindingFormat(project), version);
  const raw = JSON.stringify(project);
  await fs.writeFile(file, raw);
  const reopened = await loadProject(file);
  assert.equal(reopened.project.schemaVersion, version);
  assert.equal(reopened.recovered, false);
  assert.deepEqual(behaviorStorageFields(reopened.project), behaviorStorageFields(project));
  assert.deepEqual(reopened.project.ui.components.find(component => component.id === button.id)?.scriptBehaviors, [legacyBehavior()]);
  assert.equal(await fs.readFile(file, 'utf8'), raw);
  await assert.rejects(fs.access(file + '.before-migration'), { code: 'ENOENT' });
});

test('主文件或界面草稿使用未来格式或未知组件定义时，加载拒绝回退并保留各份原始字节', async context => {
  const file = await fixture(context), previousFile = `${file}.previous`, autoFile = `${file}.autosave`;
  const base = createProject(), current = { ...base, schemaVersion: 18 as const, blueprints: [behaviorGraph()] };
  await saveProject(file, base);
  await saveProject(file, current);
  await fs.utimes(file, new Date(0), new Date(0));
  await autosaveProject(file, current, true, { uiDraft: current, projectDirty: false });
  const primary = await fs.readFile(file), previous = await fs.readFile(previousFile), auto = await fs.readFile(autoFile);
  const invalidCandidates = [{ ...current, schemaVersion: latestProjectFormat + 1 }, { ...current,
    blueprints: [{ ...behaviorGraph(), componentDefinition: { version: 2 } }] }];
  for (const invalid of invalidCandidates) {
    await assert.rejects(saveProject(file, invalid as Project), UnsupportedProjectFormatError);
    await assert.rejects(autosaveProject(file, invalid as Project), UnsupportedProjectFormatError);
    await assert.rejects(autosaveProject(file, current, true, { uiDraft: invalid as Project }));
    assert.deepEqual(await fs.readFile(file), primary);
    assert.deepEqual(await fs.readFile(previousFile), previous);
    assert.deepEqual(await fs.readFile(autoFile), auto);
    const bytes = JSON.stringify(invalid);
    await fs.writeFile(file, bytes);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.equal(await fs.readFile(file, 'utf8'), bytes);
    assert.deepEqual(await fs.readFile(previousFile), previous);
    assert.deepEqual(await fs.readFile(autoFile), auto);

    await fs.writeFile(file, primary);
    await fs.utimes(file, new Date(0), new Date(0));
    const recovery = JSON.stringify({ savedAt: Date.now(), project: current, uiDraft: invalid, projectDirty: false });
    await fs.writeFile(autoFile, recovery);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.deepEqual(await fs.readFile(file), primary);
    assert.deepEqual(await fs.readFile(previousFile), previous);
    assert.equal(await fs.readFile(autoFile, 'utf8'), recovery);
    await fs.writeFile(autoFile, auto);
  }
});

test('关窗快照合并未落盘的界面草稿和最新工程，并走正式保存而非覆盖恢复草稿', async context => {
  const file = await fixture(context);
  const session = await saveProject(file, { ...createProject(), schemaVersion: 17 });
  const base = session.project;
  const original = await fs.readFile(file), value = structuredClone(base);
  const working = { ...base, name: '关窗前编辑的工程名' };
  value.blueprints.push(behaviorGraph());
  const owner = behaviorOwner();
  value.ui.components.push(owner, control('caption_trigger', 'main', 'button', { parentId: owner.id }));
  const draft = { base, value };
  const merged = mergeUiDraft(working, draft);
  assert.deepEqual(merged.conflicts, []);
  const input = { project: merged.project, dirty: uiDraftChanged(draft) };
  assert.equal(input.dirty, true);
  assert.equal(input.project.schemaVersion, 18);
  assert.equal(base.schemaVersion, 17);
  const recovery = prepareProjectRecovery(base, { uiDraft: input.project, projectDirty: false });
  const { recoveryStamp } = await writeProjectRecoveryAtLocation(file, recovery, path.dirname(file), session);
  assert.ok(session.diskRevision);
  assert.ok(recoveryStamp);
  const closingProject = projectDraftSchema.parse(input.project);
  assert.equal(closingProject.id, base.id);
  await saveProject(file, parseProject(closingProject).project, path.dirname(file), undefined, session.diskRevision, recoveryStamp);
  const reopened = await loadProject(file);
  assert.equal(reopened.project.schemaVersion, 18);
  assert.equal(reopened.project.name, working.name);
  assert.deepEqual(behaviorStorageFields(reopened.project), behaviorStorageFields(value));
  assert.deepEqual(await fs.readFile(file + '.previous'), original);
  await assert.rejects(fs.access(file + '.autosave'), { code: 'ENOENT' });
});
