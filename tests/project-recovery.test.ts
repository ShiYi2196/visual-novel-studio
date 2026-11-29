import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, projectSchema } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { validateProject } from '../src/core/validate';
import { exportSettings } from '../src/core/export-settings';
import { iconScaleFormat, requireProjectFormat } from '../src/core/project-format';
import { applyUiDraft } from '../src/core/ui-draft';
import { setStageViewport } from '../src/core/stage-viewport';
import { adopt, expectCandidate, install, packageSource, pageProject, sayControls, sayPage } from './helpers/extension-packages';
import { insertUiTemplate } from '../src/core/ui-component-templates';
import { createUiPrefab } from '../src/core/ui-prefab';
import { applyProjectEdit, finalizeProjectEdits } from '../src/core/ai-project-edit';
import { autosaveProject, loadProject, saveProject, WriteQueue, UnsupportedProjectFormatError } from '../src/desktop/project-store';
import { autosaveAtLocation, discardProjectRecovery, projectRecoveryFile, recoverProjectAtLocation } from '../src/desktop/project-location';

async function fixture(t: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ? path.join(process.env.VNS_TEST_TEMP_ROOT, 'recovery-unit') : 'artifacts/recovery-unit'); await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  t.after(async () => {
    const actual = await fs.realpath(directory);
    assert.ok(actual.startsWith(await fs.realpath(parent) + path.sep));
    await fs.rm(actual, { recursive: true, force: true });
  });
  const file = path.join(directory, 'project.vns.json');
  const saved = await saveProject(file, createProject('恢复验证'));
  await fs.utimes(file, new Date(0), new Date(0));
  return { directory, file, project: saved.project };
}
test('UI-only recovery preserves a clean base and an unfinished draft without writing the primary file', async t => {
  const { project, file } = await fixture(t), bytes = await fs.readFile(file, 'utf8');
  const uiDraft = structuredClone(project);
  uiDraft.ui.components.push({ id: 'unfinished', kind: 'button', page: 'main', text: '继续编辑', action: 'blueprint', x: .1, y: .1, width: .2, height: .1 });
  assert.equal(projectSchema.safeParse(uiDraft).success, false); assert.equal(projectDraftSchema.safeParse(uiDraft).success, true);
  await autosaveProject(file, project, true, { projectDirty: false, uiDraft });
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true); assert.equal(recovered.recoveredProjectDirty, false);
  assert.deepEqual(recovered.project, project); assert.deepEqual(recovered.uiDraft, uiDraft);
  await assert.rejects(saveProject(file, uiDraft)); assert.equal(await fs.readFile(file, 'utf8'), bytes);
  uiDraft.ui.components.at(-1)!.action = 'start';
  await saveProject(file, applyUiDraft(recovered.project, { base: recovered.project, value: uiDraft }), undefined, undefined, recovered.diskRevision, recovered.recoveryStamp);
  const reopened = await loadProject(file); assert.equal(reopened.recovered, false); assert.equal(reopened.uiDraft, undefined);
  assert.equal(reopened.project.ui.components.at(-1)?.text, '继续编辑');
});
test('mixed recovery keeps project edits and UI edits separate, including concurrent resources', async t => {
  const { project, file } = await fixture(t);
  project.name = '主工程的新名称'; project.assets.push({ id: 'external', name: '外部图', kind: 'image', path: 'assets/source.jpg', externalPath: path.join(path.dirname(file), 'outside.jpg') });
  const uiDraft = structuredClone(project); uiDraft.ui.fontSize = 51;
  await autosaveProject(file, project, true, { projectDirty: true, uiDraft });
  const result = await loadProject(file);
  assert.equal(result.recoveredProjectDirty, true); assert.equal(result.project.name, project.name);
  assert.equal(result.project.ui.fontSize, project.ui.fontSize); assert.equal(result.uiDraft?.ui.fontSize, 51);
  assert.equal(result.project.assets.at(-1)?.id, 'external'); assert.equal(result.uiDraft?.assets.at(-1)?.id, 'external');
});
test('旧工程关窗自动保存能恢复格式22的确认框和启停草稿，主文件与有效恢复副本不被低版本覆盖', async context => {
  const { project, file } = await fixture(context), primary = await fs.readFile(file);
  const value = structuredClone(project);
  value.ui.components.push({ id: 'confirm_owner', page: 'main', kind: 'panel', objectRoot: true, active: false, visible: false,
    text: '', x: .1, y: .1, width: .4, height: .1, controller: { version: 1, enabled: false, routes: [] } },
  { id: 'confirm_click', objectId: 'confirm_owner', kind: 'button', page: 'main', text: '', x: 0, y: 0, width: 1, height: 1,
    action: 'quit', disabled: false, confirmBeforeClick: { inputs: { message: '退出？' } },
    scriptBehaviors: [{ id: 'confirm_behavior', graphId: 'event_graph', event: 'click', enabled: false, inputs: {} }] });
  const prepared = applyUiDraft(project, { base: project, value });
  assert.equal(value.schemaVersion, 1); assert.equal(prepared.schemaVersion, 22);
  await autosaveProject(file, project, true, { uiDraft: prepared, projectDirty: false });
  const restored = await loadProject(file);
  assert.equal(restored.recovered, true); assert.equal(restored.recoveredProjectDirty, false);
  assert.equal(restored.project.schemaVersion, 1); assert.equal(restored.uiDraft?.schemaVersion, 22);
  assert.deepEqual(restored.uiDraft?.ui.components, value.ui.components);
  const recovery = await fs.readFile(file + '.autosave');
  await assert.rejects(autosaveProject(file, project, true, { uiDraft: value }), /格式 22/);
  assert.deepEqual(await fs.readFile(file), primary); assert.deepEqual(await fs.readFile(file + '.autosave'), recovery);
  await saveProject(file, prepared, undefined, undefined, restored.diskRevision, restored.recoveryStamp);
  const reopened = await loadProject(file);
  assert.equal(reopened.recovered, false); assert.equal(reopened.project.schemaVersion, 22);
  assert.deepEqual(reopened.project.ui.components, value.ui.components);
});
test('invalid or foreign UI recovery never partially replaces a valid primary project', async t => {
  const { project, file } = await fixture(t);
  for (const uiDraft of [{ ...project, id: 'other' }, { ...project, ui: { ...project.ui, fontSize: 'large' } }]) {
    await fs.writeFile(file + '.autosave', JSON.stringify({ savedAt: Date.now(), project: { ...project, name: '不应采用' }, uiDraft }));
    const result = await loadProject(file); assert.equal(result.recovered, false); assert.equal(result.project.name, project.name); assert.equal(result.uiDraft, undefined);
  }
});
test('a newer UI draft is not silently discarded in favor of the older primary file', async t => {
  const { project, file } = await fixture(t), primary = await fs.readFile(file, 'utf8');
  const uiDraft = { ...project, blueprints: [{ id: 'future', nodes: [{ id: 'future_node', type: 'futureUiBinding' }] }] };
  const recovery = JSON.stringify({ savedAt: Date.now(), project, uiDraft, projectDirty: false });
  await fs.writeFile(file + '.autosave', recovery);
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  assert.equal(await fs.readFile(file, 'utf8'), primary);
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), recovery);
});
test('draft prefab recovery accepts a prepared snapshot only and preserves files on rejection', async t => {
  const { project, file } = await fixture(t), previousFile = file + '.previous', recoveryFile = file + '.autosave';
  await saveProject(file, project);
  await fs.utimes(file, new Date(0), new Date(0));
  const primary = await fs.readFile(file), previous = await fs.readFile(previousFile);
  const value = structuredClone(project);
  value.ui.components.push({ id: 'recovery_text', page: 'main', kind: 'text', text: '保留预制体', x: 0, y: 0, width: .2, height: .1 });
  createUiPrefab(value, 'ui:main', ['recovery_text'], '恢复验证卡片');
  value.schemaVersion = project.schemaVersion;
  const prepared = applyUiDraft(project, { base: project, value });
  await autosaveProject(file, project, true, { projectDirty: false, uiDraft: prepared });
  const recovered = await loadProject(file);
  assert.equal(recovered.project.schemaVersion, 1);
  assert.equal(recovered.uiDraft?.schemaVersion, 11);
  assert.equal(recovered.uiDraft?.ui.prefabs?.[0].name, '恢复验证卡片');
  const goodRecovery = await fs.readFile(recoveryFile);
  for (const invalid of [value, { ...prepared, schemaVersion: 99 as typeof prepared.schemaVersion }, {
    ...prepared, ui: { ...prepared.ui, prefabs: prepared.ui.prefabs!.map(prefab => ({ ...prefab, rootId: 'missing' })) },
  }]) {
    await assert.rejects(autosaveProject(file, project, true, { uiDraft: invalid }));
    await assert.rejects(saveProject(file, invalid), UnsupportedProjectFormatError);
    assert.deepEqual(await fs.readFile(recoveryFile), goodRecovery);
    const incompatibleRecovery = JSON.stringify({ savedAt: Date.now(), project, uiDraft: invalid, projectDirty: false });
    await fs.writeFile(recoveryFile, incompatibleRecovery);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.equal(await fs.readFile(recoveryFile, 'utf8'), incompatibleRecovery);
    assert.deepEqual(await fs.readFile(file), primary);
    assert.deepEqual(await fs.readFile(previousFile), previous);
    await fs.writeFile(recoveryFile, goodRecovery);
  }
  const confirmed = await loadProject(file);
  await saveProject(file, applyUiDraft(recovered.project, { base: recovered.project, value: recovered.uiDraft! }), undefined, undefined, confirmed.diskRevision, confirmed.recoveryStamp);
  const reopened = await loadProject(file);
  assert.equal(reopened.recovered, false);
  assert.equal(reopened.project.schemaVersion, 11);
  assert.equal(reopened.project.ui.prefabs?.[0].name, '恢复验证卡片');
});
test('template instances survive UI-only recovery, AI edits, save as and reopen, including optional extension data', async t => {
  const { project, file, directory } = await fixture(t), original = await fs.readFile(file, 'utf8');
  assert.equal(project.schemaVersion, 1);
  const uiDraft = structuredClone(project);
  const root = insertUiTemplate(uiDraft, 'ui:preferences', 'volumeRow');
  assert.equal(uiDraft.schemaVersion, 2);
  Object.assign(root.template!, { labelOptions: { outline: false } });
  uiDraft.ui.componentTemplates = { volumeRow: { fontSize: 24, futureSpacing: 0 } };
  await autosaveProject(file, project, true, { projectDirty: false, uiDraft });
  const recovered = await loadProject(file);
  assert.equal(recovered.recoveredProjectDirty, false);
  assert.equal(recovered.project.schemaVersion, 1);
  assert.deepEqual(recovered.uiDraft, uiDraft);
  const updated = structuredClone(recovered.uiDraft!);
  applyProjectEdit(updated, { kind: 'editProject', path: ['name'], action: 'set', value: 'AI 改过的名称' });
  const finalized = finalizeProjectEdits(updated, recovered.uiDraft);
  const target = path.join(directory, 'copy', 'project.vns.json');
  await saveProject(target, finalized, directory);
  const reopened = await loadProject(target);
  assert.equal(reopened.project.schemaVersion, 2);
  assert.equal(reopened.project.name, updated.name);
  assert.deepEqual(reopened.project.ui, uiDraft.ui);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  const wrongVersion = { ...finalized, schemaVersion: 1 as const };
  assert.equal(projectDraftSchema.safeParse(wrongVersion).success, false);
  await assert.rejects(saveProject(file, wrongVersion), UnsupportedProjectFormatError);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('legacy format cannot write or recover extended icon scales in either half of an autosave', async t => {
  const { project, file } = await fixture(t), previous = file + '.previous', auto = file + '.autosave';
  await saveProject(file, project);
  await fs.utimes(file, new Date(0), new Date(0));
  const primary = await fs.readFile(file), backup = await fs.readFile(previous);
  await autosaveProject(file, project);
  const recovery = await fs.readFile(auto);
  for (const version of [1, 2] as const) for (const platform of ['windows', 'android'] as const) {
    const candidate = { ...project, schemaVersion: version, exportSettings: exportSettings(project) };
    candidate.exportSettings[platform].iconScale = platform === 'windows' ? 2 : .1;
    requireProjectFormat(candidate, iconScaleFormat(candidate.exportSettings));
    assert.equal(candidate.schemaVersion, version);
    candidate.exportSettings[platform].iconScale = platform === 'windows' ? 20 : .01;
    for (const schema of [projectSchema, projectDraftSchema]) {
      const result = schema.safeParse(candidate);
      assert.ok(!result.success && result.error.issues.some(issue => issue.path[0] === 'schemaVersion'));
    }
    await assert.rejects(saveProject(file, candidate), UnsupportedProjectFormatError);
    await assert.rejects(autosaveProject(file, candidate), UnsupportedProjectFormatError);
    await assert.rejects(autosaveProject(file, project, true, { uiDraft: candidate }), /工程格式 3/);
    assert.deepEqual(await fs.readFile(auto), recovery);
    assert.deepEqual(await fs.readFile(file), primary);
    assert.deepEqual(await fs.readFile(previous), backup);
    requireProjectFormat(candidate, iconScaleFormat(candidate.exportSettings));
    assert.equal(candidate.schemaVersion, 3);
    assert.ok(projectSchema.safeParse(candidate).success);
    assert.ok(projectDraftSchema.safeParse(candidate).success);
    candidate.exportSettings[platform].iconScale = 1;
    requireProjectFormat(candidate, iconScaleFormat(candidate.exportSettings));
    assert.equal(candidate.schemaVersion, 3);
  }
  const wrong = { ...project, exportSettings: exportSettings(project) };
  wrong.exportSettings.android.iconScale = 12;
  await fs.writeFile(auto, JSON.stringify({ project, uiDraft: wrong, savedAt: Date.now() }));
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  await fs.writeFile(file, JSON.stringify(wrong));
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  assert.deepEqual(await fs.readFile(previous), backup);
});
test('演出区域的独立草稿按需升级；错误版本、非法页和未来字段不会被旧备份覆盖', async t => {
  const { project, file } = await fixture(t);
  const uiDraft = structuredClone(project), region = { x: -.15, y: .15, width: .7, height: .6, fit: 'cover' as const };
  setStageViewport(uiDraft, undefined);
  assert.deepEqual(uiDraft, project);
  setStageViewport(uiDraft, region);
  assert.equal(uiDraft.schemaVersion, 5);
  await autosaveProject(file, project, true, { uiDraft, projectDirty: false });
  const recovered = await loadProject(file);
  assert.equal(recovered.project.schemaVersion, 1);
  assert.deepEqual(recovered.uiDraft, uiDraft);
  await saveProject(file, applyUiDraft(project, { base: project, value: uiDraft }), undefined, undefined, recovered.diskRevision, recovered.recoveryStamp);
  assert.deepEqual((await loadProject(file)).project.ui.pages?.say?.stageViewport, region);
  const backup = await fs.readFile(file + '.previous');
  for (const invalid of [{ ...uiDraft, schemaVersion: 4 }, { ...uiDraft, schemaVersion: 99 },
    { ...uiDraft, ui: { ...uiDraft.ui, pages: { main: { stageViewport: region } } } },
    { ...uiDraft, ui: { ...uiDraft.ui, pages: { say: { stageViewport: { ...region, futureCrop: true } } } } }]) {
    const bytes = JSON.stringify(invalid);
    await fs.writeFile(file, bytes);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.equal(await fs.readFile(file, 'utf8'), bytes);
    assert.deepEqual(await fs.readFile(file + '.previous'), backup);
  }
});

test('仅扩展基准、本地页、还原记录或未选中的方案持有区域，也必须保存为格式 5', async t => {
  const { project, file } = await fixture(t), source = packageSource('format.viewport', '1.0.0', pageProject(sayControls()), [sayPage()]);
  const installed = expectCandidate(install(project, source));
  assert.equal(installed.schemaVersion, 4);
  const claimed = adopt(installed, source.manifest.id, 'say_page');
  for (const location of ['baseline', 'local', 'settings', 'effective', 'inactive']) {
    const candidate = structuredClone(claimed), state = candidate.extensions!;
    const resource = state.installed[0].resources.find(item => item.kind === 'page')!;
    assert.ok(resource.kind === 'page');
    const previous = state.adoptions[0].previous;
    if (location === 'baseline') resource.baseline.settings.stageViewport = null;
    if (location === 'local') resource.local = { ...resource.baseline, settings: { stageViewport: null } };
    if (location === 'settings') previous.settings = { stageViewport: null };
    if (location === 'effective') previous.effective = { components: [], settings: { stageViewport: null } };
    if (location === 'inactive') candidate.ui.instances = [{ id: 'unused', name: '备用方案', components: [], pages: { say: { stageViewport: null } } }];
    for (const schema of [projectSchema, projectDraftSchema]) assert.equal(schema.safeParse(candidate).success, false, location);
    await assert.rejects(saveProject(file, candidate), /工程格式 5/);
    await assert.rejects(autosaveProject(file, project, true, { uiDraft: candidate }), /工程格式 5/);
    requireProjectFormat(candidate, 5);
    const saved = await saveProject(file, candidate);
    assert.deepEqual((await loadProject(file)).project, saved.project);
  }
});

test('只给扩展保存的页面接口启用格式 6；正式工程和草稿都拒绝低版本并保持备份', async t => {
  const { project, file } = await fixture(t);
  const definition = { version: 1, inputs: [{ id: 'prompt', name: '询问内容', dataType: 'string' as const, direction: 'input' as const, required: false, defaultValue: '继续吗？' }], outputs: [] };
  const ordinary = structuredClone(project);
  ordinary.ui.pageInterfaces = { 'ui:say': definition };
  assert.equal(projectSchema.parse(ordinary).schemaVersion, 1);
  const source = packageSource('format.page', '1.0.0', pageProject(sayControls()), [sayPage()]);
  const installed = expectCandidate(install(project, source));
  const claimed = adopt(installed, source.manifest.id, 'say_page');
  assert.equal(claimed.schemaVersion, 4);
  for (const location of ['baseline', 'local', 'effective']) {
    const candidate = structuredClone(claimed), record = candidate.extensions!.installed[0].resources.find(item => item.kind === 'page')!;
    assert.ok(record.kind === 'page');
    const page = location === 'baseline' ? record.baseline : location === 'local' ? (record.local = structuredClone(record.baseline)) : (candidate.extensions!.adoptions[0].previous.effective = structuredClone(record.baseline));
    page.pageInterface = definition;
    requireProjectFormat(candidate, 6);
    const saved = await saveProject(file, candidate);
    assert.deepEqual((await loadProject(file)).project, saved.project);
    const main = await fs.readFile(file), backup = await fs.readFile(file + '.previous');
    candidate.schemaVersion = 5;
    await assert.rejects(saveProject(file, candidate), /工程格式 6/);
    await assert.rejects(autosaveProject(file, project, true, { uiDraft: candidate }), /工程格式 6/);
    assert.deepEqual(await fs.readFile(file), main);
    assert.deepEqual(await fs.readFile(file + '.previous'), backup);
  }
});

test('未知的扩展接口版本、字段或恢复快照都不触发旧备份回退', async t => {
  const { project, file } = await fixture(t), author = pageProject(sayControls());
  const port = { id: 'prompt', name: '提示', direction: 'input' as const, dataType: 'string' as const, required: false };
  const valid = { version: 1, inputs: [port], outputs: [] };
  author.ui.pageInterfaces = { 'ui:say': valid };
  const installed = expectCandidate(install(project, packageSource('format.newer', '1.0.0', author, [sayPage()])));
  await saveProject(file, installed);
  const backup = await fs.readFile(file + '.previous');
  for (const unknown of [{ ...valid, version: 2 }, { ...valid, futureSignal: [] }, { ...valid, inputs: [{ ...port, futureScope: 'player' }] }, { ...valid, recovery: '旧接口' }]) {
    const candidate = structuredClone(installed), record = candidate.extensions!.installed[0].resources.find(item => item.kind === 'page')!;
    record.baseline.pageInterface = unknown;
    const bytes = JSON.stringify(candidate);
    await fs.writeFile(file, bytes);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.equal(await fs.readFile(file, 'utf8'), bytes);
    assert.deepEqual(await fs.readFile(file + '.previous'), backup);
  }
});

function musicExtension() {
  const author = createProject('音乐作者');
  author.assets.push({ id: 'song', name: '片头曲', kind: 'audio', path: 'assets/opening.ogg' });
  author.ui.menuMusicId = 'song'; author.ui.menuMusicFade = 0;
  return packageSource('format.theme', '1.0.0', author, [{ kind: 'theme', slot: 'menuMusic', name: '标题音乐', id: 'theme_menu_music' }]);
}

test('原有基础主题不升级，安装、采用后的主题基准和空还原记录按格式 7 无损读写', async t => {
  const { project, file } = await fixture(t), source = musicExtension(), ordinary = structuredClone(source.project);
  ordinary.ui.continueIndicatorId = 'marker'; ordinary.ui.continueIndicatorWidth = 40;
  ordinary.assets.push({ id: 'marker', kind: 'image', name: '继续', path: 'assets/marker.png' });
  for (const schema of [projectSchema, projectDraftSchema]) assert.equal(schema.parse(ordinary).schemaVersion, 1);
  const installed = expectCandidate(install(project, source)), active = adopt(installed, source.manifest.id, 'theme_menu_music');
  const music = active.extensions!.installed[0].resources.find(resource => resource.kind === 'theme')!;
  assert.deepEqual(music.previous, {});
  assert.equal(music.baseline.value, 0);
  for (const candidate of [installed, active]) {
    assert.equal(candidate.schemaVersion, 7);
    const saved = await saveProject(file, candidate);
    assert.deepEqual((await loadProject(file)).project.extensions, saved.project.extensions);
    const oldVersion = { ...candidate, schemaVersion: 6 as const }, main = await fs.readFile(file), backup = await fs.readFile(file + '.previous');
    await assert.rejects(saveProject(file, oldVersion), /工程格式 7/);
    await assert.rejects(autosaveProject(file, candidate, true, { uiDraft: oldVersion }), /工程格式 7/);
    assert.deepEqual(await fs.readFile(file), main); assert.deepEqual(await fs.readFile(file + '.previous'), backup);
  }
  const primary = await fs.readFile(file), backup = await fs.readFile(file + '.previous');
  const draft = structuredClone(active), draftMusic = draft.extensions!.installed[0].resources.find(resource => resource.kind === 'theme')!;
  draftMusic.local = { assetId: draftMusic.baseline.assetId, value: 1.5 };
  await fs.utimes(file, new Date(0), new Date(0));
  await autosaveProject(file, active, true, { uiDraft: draft, projectDirty: false });
  assert.deepEqual((await loadProject(file)).uiDraft?.extensions, draft.extensions);
  const recovery = JSON.stringify({ savedAt: Date.now() + 60_000, project: active, uiDraft: { ...active, schemaVersion: 6 }, projectDirty: false });
  await fs.writeFile(file + '.autosave', recovery);
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  assert.deepEqual(await fs.readFile(file), primary); assert.deepEqual(await fs.readFile(file + '.previous'), backup); assert.equal(await fs.readFile(file + '.autosave', 'utf8'), recovery);
  await saveProject(file, active);
  const lastBackup = await fs.readFile(file + '.previous');
  assert.deepEqual(lastBackup, primary);
  for (const location of ['baseline', 'local', 'previous'] as const) {
    const invalid = structuredClone(active), record = invalid.extensions!.installed[0].resources.find(resource => resource.kind === 'theme')!;
    record[location] = Object.assign({ ...record.baseline }, { futureFallback: '不要丢弃' });
    const bytes = JSON.stringify(invalid);
    await fs.writeFile(file, bytes);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.equal(await fs.readFile(file, 'utf8'), bytes); assert.deepEqual(await fs.readFile(file + '.previous'), lastBackup);
  }
});

test('工程检查区分扩展主题基准、本地修改及采用前备份的缺失或错类素材', () => {
  const work = createProject(), source = musicExtension();
  work.assets.push({ id: 'old_song', kind: 'audio', name: '原曲', path: 'assets/old.ogg' }, { id: 'cover', kind: 'image', name: '封面图', path: 'assets/cover.png' });
  work.ui.menuMusicId = 'old_song';
  const active = adopt(expectCandidate(install(work, source)), source.manifest.id, 'theme_menu_music');
  const resource = active.extensions!.installed[0].resources.find(resource => resource.kind === 'theme')!;
  assert.deepEqual(validateProject(active).filter(issue => issue.severity === 'error'), []);
  resource.baseline.assetId = 'missing_theme'; resource.local = { assetId: 'cover' };
  active.assets = active.assets.filter(asset => asset.id !== 'old_song');
  const issues = validateProject(active).filter(issue => issue.severity === 'error').map(issue => issue.message);
  for (const pattern of [/标题音乐.*基准.*音频.*missing_theme.*不在/, /标题音乐.*本地修改.*音频.*封面图.*类型不符/, /标题音乐.*采用前备份.*音频.*old_song.*不在/]) assert.ok(issues.some(message => pattern.test(message)), issues.join('\n'));
});

test('对白外观与节点预设扩展按格式8保存和恢复，普通外观仍保持原工程格式', async t => {
  const { project, file } = await fixture(t), author = createProject('外观作者');
  author.ui.dialogueHeight = .4; author.ui.dialogueOpacity = 0;
  author.ui.flowStyles = [{ id: 'paper', name: '纸页', style: { fontSize: 32, captionParts: [{ fontSize: 20, gap: 0 }] } }];
  for (const schema of [projectSchema, projectDraftSchema]) assert.equal(schema.parse(author).schemaVersion, 1);
  const source = packageSource('format.appearance', '1.0.0', author, [
    { kind: 'theme', slot: 'dialogueHeight', id: 'height', name: '对白框高度' },
    { kind: 'theme', slot: 'dialogueOpacity', id: 'opacity', name: '对白框不透明度' },
    { kind: 'flowStyle', id: 'paper', name: '纸页' },
  ]);
  const installed = expectCandidate(install(project, source)), active = adopt(adopt(installed, source.manifest.id, 'height'), source.manifest.id, 'opacity');
  for (const candidate of [installed, active]) {
    assert.equal(candidate.schemaVersion, 8);
    const saved = await saveProject(file, candidate), reopened = await loadProject(file);
    assert.deepEqual(reopened.project.extensions, saved.project.extensions); assert.deepEqual(reopened.project.ui.flowStyles, saved.project.ui.flowStyles);
    assert.equal(reopened.project.ui.dialogueOpacity, candidate.ui.dialogueOpacity);
    const oldVersion = { ...candidate, schemaVersion: 7 as const }, primary = await fs.readFile(file), backup = await fs.readFile(file + '.previous');
    await assert.rejects(saveProject(file, oldVersion), /工程格式 8/);
    await assert.rejects(autosaveProject(file, candidate, true, { uiDraft: oldVersion }), /工程格式 8/);
    assert.deepEqual(await fs.readFile(file), primary); assert.deepEqual(await fs.readFile(file + '.previous'), backup);
  }
  const draft = structuredClone(active); draft.ui.dialogueOpacity = .3; draft.ui.flowStyles![0].style!.fontSize = 44;
  await fs.utimes(file, new Date(0), new Date(0));
  await autosaveProject(file, active, true, { uiDraft: draft, projectDirty: false });
  const recovered = await loadProject(file);
  assert.equal(recovered.uiDraft?.schemaVersion, 8); assert.deepEqual(recovered.uiDraft?.extensions, draft.extensions); assert.deepEqual(recovered.uiDraft?.ui, draft.ui);
  const primary = await fs.readFile(file), backup = await fs.readFile(file + '.previous');
  const recovery = JSON.stringify({ savedAt: Date.now() + 60_000, project: active, uiDraft: { ...draft, schemaVersion: 7 }, projectDirty: false });
  await fs.writeFile(file + '.autosave', recovery);
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  assert.deepEqual(await fs.readFile(file), primary); assert.deepEqual(await fs.readFile(file + '.previous'), backup); assert.equal(await fs.readFile(file + '.autosave', 'utf8'), recovery);
  await saveProject(file, active);
  const lastBackup = await fs.readFile(file + '.previous'), invalid = structuredClone(active);
  const resource = invalid.extensions!.installed[0].resources.find(item => item.kind === 'flowStyle')!;
  resource.baseline.style = Object.assign({ ...resource.baseline.style }, { futureAppearance: true });
  const bytes = JSON.stringify(invalid); await fs.writeFile(file, bytes);
  await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
  assert.equal(await fs.readFile(file, 'utf8'), bytes); assert.deepEqual(await fs.readFile(file + '.previous'), lastBackup);
});

test('a newer unsupported template recovery takes precedence over an older usable copy at the moved path', async t => {
  const { project, file, directory } = await fixture(t), data = path.join(directory, 'profile');
  const draft = structuredClone(project);
  const root = insertUiTemplate(draft, 'ui:preferences', 'volumeRow');
  const future = JSON.parse(JSON.stringify(draft));
  future.ui.components.find((item: { id: string }) => item.id === root.id).template.kind = 'futureLayout';
  const fallback = projectRecoveryFile(data, file), autosave = JSON.stringify({ project, uiDraft: future, savedAt: Date.now() + 60000 });
  await fs.mkdir(path.dirname(fallback), { recursive: true });
  await fs.writeFile(fallback + '.autosave', autosave);
  await assert.rejects(recoverProjectAtLocation(file, data), UnsupportedProjectFormatError);
  assert.equal(await fs.readFile(fallback + '.autosave', 'utf8'), autosave);
});

test('browser recovery keeps an extended-scale draft and refuses to replace incorrectly labeled local data', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), stored = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value),
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage'); });
  const { browserBridge } = await import('../src/renderer/browserBridge');
  const base = createProject(), updated = { ...base, exportSettings: exportSettings(base) };
  updated.exportSettings.windows.iconScale = 12;
  requireProjectFormat(updated, iconScaleFormat(updated.exportSettings));
  await browserBridge.autosave(base, { uiDraft: updated, projectDirty: false });
  const [key, bytes] = [...stored.entries()][0], restored = await browserBridge.getInitial();
  assert.equal(restored.project.schemaVersion, 1); assert.equal(restored.uiDraft?.schemaVersion, 3);
  assert.equal(restored.uiDraft?.exportSettings?.windows.iconScale, 12);
  const mislabeled = { ...updated, schemaVersion: 2 as const };
  await assert.rejects(browserBridge.save(mislabeled), /工程格式 3/);
  await assert.rejects(browserBridge.autosave(base, { uiDraft: mislabeled }), /工程格式 3/);
  assert.equal(stored.get(key), bytes);
  const broken = JSON.stringify({ project: base, uiDraft: mislabeled });
  stored.set(key, broken);
  await assert.rejects(browserBridge.getInitial(), UnsupportedProjectFormatError);
  assert.equal(stored.get(key), broken);
});
test('discard follows an in-flight write and leaves no resurrected recovery, while other projects remain', async t => {
  const { project, file, directory } = await fixture(t), data = path.join(directory, 'profile');
  const queue = new WriteQueue(); let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pending = queue.run(async () => { await gate; return autosaveProject(file, { ...project, name: '稍晚写入的旧副本' }); });
  const clear = queue.run(() => discardProjectRecovery(file, data));
  await autosaveAtLocation(null, createProject('另一草稿'), data);
  release(); await pending; await clear;
  await assert.rejects(fs.access(file + '.autosave'));
  assert.equal((await loadProject(file)).project.name, project.name);
  await fs.access(path.join(data, 'draft.vns.json.autosave'));
});
test('missing-folder recovery includes UI draft and cannot recreate the moved project folder', async t => {
  const { project, file, directory } = await fixture(t), missing = path.join(directory, 'moved', 'project.vns.json'), data = path.join(directory, 'profile');
  const uiDraft = structuredClone(project); uiDraft.ui.fontSize = 53;
  assert.equal((await autosaveAtLocation(missing, project, data, { projectDirty: false, uiDraft })).locationMissing, true);
  await assert.rejects(fs.access(path.dirname(missing)));
  const recovered = await recoverProjectAtLocation(missing, data); assert.equal(recovered.uiDraft?.ui.fontSize, 53);
  await discardProjectRecovery(missing, data); await assert.rejects(recoverProjectAtLocation(missing, data)); await fs.access(file);
});
