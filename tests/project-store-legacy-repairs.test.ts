import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProject, type Asset, type Project } from '../src/core/model';
import { historyTemplateAssets, legacyTemplateHistory } from '../src/core/template-history';
import { templateFlowFontId } from '../src/core/template-repairs';
import { legacyTemplateSources } from '../src/desktop/legacy-template-compatibility';
import { loadRelocatedProject, recoverProjectAtLocation } from '../src/desktop/project-location';
import { autosaveProject, loadProject, saveProject } from '../src/desktop/project-store';

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-legacy-repair-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('vns-legacy-repair-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, file: path.join(root, 'project.vns.json') };
}

function legacyProject() {
  const project = createProject('旧历史页作品');
  project.resourceSettings!.syncFolders = false;
  project.ui.components.push({
    id: 'ai_history_items', page: 'history', kind: 'historyList', text: '',
    x: .086479187, y: 50 / 1080, width: .804145813, height: .796481493,
    style: { fontSize: 30 },
    list: { historyLayout: 'columns', historyNameWidth: 165, gapX: 22, gapY: 18 },
  });
  return project;
}

function legacyFlowProject() {
  const project = createProject('旧流程图作品');
  project.resourceSettings!.syncFolders = false;
  project.ui.components.push({
    id: 'ai_flowchart_items', page: 'flowchart', kind: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1,
    skin: { idle: 'ai_ui_37adb4cb2b67d83f', disabled: 'ai_ui_ae60f933b9c28da3', fit: 'stretch', hideText: false },
    style: { fontSize: 28, textColor: '#242a26' }, list: { layout: 'flow', showProgress: true, lockUnread: true },
  });
  return project;
}

async function writeSource(directory: string, ids: readonly string[]) {
  const project = createProject('旧素材兼容来源');
  project.resourceSettings!.syncFolders = false;
  project.assets = ids.map<Asset>(id => {
    const kind = id === templateFlowFontId || id === historyTemplateAssets[0] ? 'font' : 'image';
    return { id, name: id, kind, path: `assets/compatibility/${id}.${kind === 'font' ? 'ttf' : 'png'}` };
  });
  for (const asset of project.assets) {
    const destination = path.join(directory, asset.path);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, 'compatibility:' + asset.id);
  }
  return (await saveProject(path.join(directory, 'project.vns.json'), project)).project;
}

test('missing optional template repair assets do not block opening a legacy project', async t => {
  const { root, file } = await fixture(t), project = legacyProject();
  assert.equal(legacyTemplateHistory(project).length, 1);
  await saveProject(file, project);
  const original = await fs.readFile(file, 'utf8');
  const loaded = await loadProject(file, path.join(root, 'missing-template'));
  assert.equal(loaded.project.name, project.name);
  assert.match(loaded.compatibilityNotice!, /缺少旧模板历史页修复素材/);
  assert.match(loaded.compatibilityNotice!, /补齐原文件或选择兼容资源/);
  assert.equal(loaded.project.extensions, undefined);
  assert.equal(loaded.project.schemaVersion, project.schemaVersion);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('a legacy project reports all unavailable repair groups even without a source argument', async t => {
  const { file } = await fixture(t), project = legacyProject();
  project.ui.components.push(...legacyFlowProject().ui.components,
    { id: 'ai_gallery_items', page: 'gallery', kind: 'galleryGrid', text: '', x: 0, y: 0, width: 1, height: 1 },
    { id: 'ai_musicroom_items', page: 'musicRoom', kind: 'musicTrackList', text: '', x: 0, y: 0, width: 1, height: 1 });
  project.ui.disabledPages = ['chapterSelect', 'voiceCollection', 'voiceSettings', 'staff', 'keyboard', 'gameOver'];
  const saved = await saveProject(file, project), original = await fs.readFile(file, 'utf8');
  const loaded = await loadProject(file);
  for (const group of ['文字', '历史页', '语音页']) assert.ok(loaded.compatibilityNotice?.includes(`旧模板${group}修复素材`));
  assert.equal(loaded.project.id, saved.project.id);
  assert.deepEqual(loaded.project.assets, []);
  assert.equal(loaded.project.extensions, undefined);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('multiple ordinary project sources can supply missing legacy assets without installing a package', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source'), invalid = path.join(root, 'invalid');
  const ids = [templateFlowFontId, ...historyTemplateAssets], sourceProject = await writeSource(source, ids);
  await fs.mkdir(invalid);
  await fs.writeFile(path.join(invalid, 'project.vns.json'), '{invalid');
  const project = legacyProject();
  project.ui.components.push(...legacyFlowProject().ui.components);
  await saveProject(file, project);
  const original = await fs.readFile(file, 'utf8'), sourceOriginal = await fs.readFile(path.join(source, 'project.vns.json'), 'utf8');
  const loaded = await loadProject(file, [path.join(root, 'absent'), invalid, source]);
  assert.equal(loaded.compatibilityNotice, undefined);
  assert.deepEqual(new Set(loaded.project.assets.map(asset => asset.id)), new Set(ids));
  assert.equal(loaded.project.ui.components.find(component => component.id === 'ai_history_items')?.style?.fontAssetId, historyTemplateAssets[0]);
  assert.equal(loaded.project.ui.components.find(component => component.id === 'ai_flowchart_items')?.style?.fontAssetId, templateFlowFontId);
  for (const asset of sourceProject.assets) assert.equal(await fs.readFile(path.join(root, asset.path), 'utf8'), 'compatibility:' + asset.id);
  assert.equal(loaded.project.extensions, undefined);
  assert.equal(loaded.project.schemaVersion, project.schemaVersion);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  assert.equal(await fs.readFile(path.join(source, 'project.vns.json'), 'utf8'), sourceOriginal);
});

test('missing source files prevent every write in that repair group', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source');
  const sourceProject = await writeSource(source, historyTemplateAssets);
  await fs.unlink(path.join(source, sourceProject.assets.at(-1)!.path));
  await saveProject(file, legacyProject());
  const loaded = await loadProject(file, source);
  assert.match(loaded.compatibilityNotice!, /旧模板历史页修复素材/);
  assert.deepEqual(loaded.project.assets, []);
  for (const asset of sourceProject.assets) await assert.rejects(fs.access(path.join(root, asset.path)), { code: 'ENOENT' });
});

test('a conflicting destination skips the complete repair group and preserves authored files', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source');
  const sourceProject = await writeSource(source, historyTemplateAssets), conflict = sourceProject.assets.at(-1)!;
  await saveProject(file, legacyProject());
  await fs.mkdir(path.dirname(path.join(root, conflict.path)), { recursive: true });
  await fs.writeFile(path.join(root, conflict.path), 'authored artwork');
  const original = await fs.readFile(file, 'utf8'), loaded = await loadProject(file, source);
  assert.match(loaded.compatibilityNotice!, /目标路径已被其他文件使用/);
  assert.deepEqual(loaded.project.assets, []);
  assert.equal(await fs.readFile(path.join(root, conflict.path), 'utf8'), 'authored artwork');
  for (const asset of sourceProject.assets.slice(0, -1)) await assert.rejects(fs.access(path.join(root, asset.path)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('recorded missing files are reported without copying over local artwork or replacing asset records', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source');
  const sourceProject = await writeSource(source, historyTemplateAssets), project = legacyProject();
  project.assets = structuredClone(sourceProject.assets);
  const missing = project.assets.at(-1)!;
  for (const asset of project.assets.slice(0, -1)) {
    await fs.mkdir(path.dirname(path.join(root, asset.path)), { recursive: true });
    await fs.writeFile(path.join(root, asset.path), 'authored:' + asset.id);
  }
  const saved = await saveProject(file, project), original = await fs.readFile(file, 'utf8');
  const loaded = await loadProject(file, source);
  assert.match(loaded.compatibilityNotice!, /素材文件缺失或不可读/);
  assert.ok(loaded.compatibilityNotice?.includes(missing.path));
  assert.deepEqual(loaded.project.assets, saved.project.assets);
  assert.deepEqual(loaded.project.nodes, saved.project.nodes);
  for (const asset of project.assets.slice(0, -1)) assert.equal(await fs.readFile(path.join(root, asset.path), 'utf8'), 'authored:' + asset.id);
  await assert.rejects(fs.access(path.join(root, missing.path)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('authored replacements do not match a historical template merely by their component identifier', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source'), project = legacyProject();
  await writeSource(source, historyTemplateAssets);
  project.ui.components[0].list!.gapX = 20;
  const saved = await saveProject(file, project), loaded = await loadProject(file, source);
  assert.equal(loaded.compatibilityNotice, undefined);
  assert.deepEqual(loaded.project.ui.components, saved.project.ui.components);
  assert.deepEqual(loaded.project.assets, []);
});

test('compatibility assets remain present in recovered UI drafts while authored changes win', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source');
  await writeSource(source, [templateFlowFontId]);
  const saved = await saveProject(file, legacyFlowProject()), draft: Project = structuredClone(saved.project);
  draft.ui.components[0].x = .31;
  draft.ui.components[0].style!.shadowOpacity = 0;
  await autosaveProject(file, saved.project, true, { uiDraft: draft, projectDirty: false });
  await fs.utimes(file, new Date(0), new Date(0));
  const original = await fs.readFile(file, 'utf8'), loaded = await loadProject(file, source);
  assert.equal(loaded.project.ui.components[0].style?.fontAssetId, templateFlowFontId);
  assert.equal(loaded.uiDraft?.ui.components[0].style?.fontAssetId, templateFlowFontId);
  assert.equal(loaded.uiDraft?.ui.components[0].x, .31);
  assert.equal(loaded.uiDraft?.ui.components[0].style?.shadowOpacity, 0);
  assert.ok(loaded.uiDraft?.assets.some(asset => asset.id === templateFlowFontId));
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('relocation and explicit recovery accept the same optional compatibility sources', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source');
  await writeSource(source, [templateFlowFontId]);
  const saved = await saveProject(file, legacyFlowProject());
  const relocated = await loadRelocatedProject(file, saved.project.id, [source]);
  assert.equal(relocated.project.ui.components[0].style?.fontAssetId, templateFlowFontId);
  await autosaveProject(file, saved.project);
  await fs.utimes(file, new Date(0), new Date(0));
  const recovered = await recoverProjectAtLocation(file, path.join(root, 'profile'), [source]);
  assert.equal(recovered.project.id, saved.project.id);
  assert.equal(recovered.project.ui.components[0].style?.fontAssetId, templateFlowFontId);
  assert.equal(recovered.project.extensions, undefined);
});

test('relocation checks project identity before copying any compatibility files', async t => {
  const { root, file } = await fixture(t), source = path.join(root, 'source');
  const sourceProject = await writeSource(source, [templateFlowFontId]);
  await saveProject(file, legacyFlowProject());
  const original = await fs.readFile(file, 'utf8');
  await assert.rejects(loadRelocatedProject(file, createProject('另一作品').id, [source]), /另一个工程/);
  for (const asset of sourceProject.assets) await assert.rejects(fs.access(path.join(root, asset.path)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('legacy compatibility source discovery gives local choices priority over shipped copies', () => {
  const contentRoot = path.resolve('content'), templateRoot = path.resolve('profile', 'templates');
  assert.deepEqual(legacyTemplateSources(contentRoot, templateRoot), [
    path.resolve('profile', 'compatibility', 'aihong'), path.resolve('profile', 'templates', 'aihong'),
    path.resolve('content', 'compatibility', 'aihong'), path.resolve('content', 'templates', 'aihong'),
  ]);
});
