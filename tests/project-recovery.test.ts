import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { autosaveProject, loadProject, parseProject, saveProject, UnsupportedProjectFormatError } from '../src/desktop/project-store';
import { autosaveAtLocation, recoverProjectAtLocation, projectRecoveryFile } from '../src/desktop/project-location';

async function fixture(context: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-current-recovery-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const project = createProject('当前工程恢复'), file = path.join(directory, 'project', 'project.vns.json');
  const saved = await saveProject(file, project);
  return { directory, project: saved.project, file, saved };
}

test('current project recovery restores one project and keeps a clean undo base without writing the saved document', async context => {
  const { project, file, saved } = await fixture(context), original = await fs.readFile(file);
  const changed = structuredClone(project);
  changed.name = '未保存的剧情和界面'; changed.ui.fontSize = 51;
  await autosaveProject(file, changed, true, { projectDirty: true });
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true); assert.equal(recovered.recoveredProjectDirty, true);
  assert.deepEqual(recovered.project, changed); assert.deepEqual(recovered.recoveryUndo, { project, dirty: false });
  assert.deepEqual(await fs.readFile(file), original);
  await saveProject(file, recovered.project, undefined, undefined, saved.diskRevision, recovered.recoveryStamp);
  const reopened = await loadProject(file);
  assert.equal(reopened.recovered, false); assert.equal(reopened.project.name, changed.name); assert.equal(reopened.project.ui.fontSize, 51);
});

test('retired independent UI recovery is rejected and retained without rewriting either file', async context => {
  const { project, file } = await fixture(context), original = await fs.readFile(file);
  const recovery = JSON.stringify({ savedAt: Date.now() + 60000, project, projectDirty: false, uiDraft: { ...project, name: '退役草稿' } });
  await fs.writeFile(file + '.autosave', recovery);
  await assert.rejects(loadProject(file), /独立界面草稿格式已停用/);
  assert.equal(projectRecoveryOptionsSchema.safeParse({ uiDraft: project }).success, false);
  assert.deepEqual(await fs.readFile(file), original); assert.equal(await fs.readFile(file + '.autosave', 'utf8'), recovery);
});

test('current recovery preserves unfinished field editing but does not accept obsolete component mounts', async context => {
  const { project, file } = await fixture(context);
  const changed = structuredClone(project);
  changed.ui.components.push(
    { id: 'button_owner', kind: 'panel', objectRoot: true, page: 'main', text: '', x: 0, y: 0, width: .2, height: .1 },
    { id: 'unfinished', kind: 'button', objectId: 'button_owner', page: 'main', text: '待接线', action: 'blueprint', x: 0, y: 0, width: 1, height: 1 });
  requireProjectFormat(changed, pageAndBindingFormat(changed));
  assert.equal(projectSchema.safeParse(changed).success, false);
  await autosaveProject(file, changed);
  assert.deepEqual((await loadProject(file)).project.ui.components, changed.ui.components);
  const bytes = await fs.readFile(file + '.autosave');
  changed.ui.components.at(-1)!.scriptBehaviors = [{ id: 'obsolete', graphId: 'old_script', event: 'click', inputs: {} }];
  await assert.rejects(autosaveProject(file, changed));
  assert.deepEqual(await fs.readFile(file + '.autosave'), bytes);
});

test('unsupported formats and component definitions never fall back to an older valid backup', async context => {
  const { project, file } = await fixture(context);
  await saveProject(file, project);
  const previous = await fs.readFile(file + '.previous');
  for (const value of [
    { ...project, schemaVersion: 0 }, { ...project, schemaVersion: 999 },
    { ...project, extensions: { formatVersion: 1, installed: [], adoptions: [] } },
    { ...project, blueprints: [{ id: 'old', name: '旧组件', kind: 'function', nodes: [], links: [], exposedInputs: [], exposedOutputs: [], componentDefinition: { version: 1 } }] },
  ]) {
    const raw = JSON.stringify(value); await fs.writeFile(file, raw);
    await assert.rejects(loadProject(file), UnsupportedProjectFormatError);
    assert.equal(await fs.readFile(file, 'utf8'), raw); assert.deepEqual(await fs.readFile(file + '.previous'), previous);
  }
});

test('opening current data does not rewrite source text or automatically repair generated content', () => {
  const project = createProject('按原文打开');
  project.scriptText = { format: 'vns-text-1', content: '// 保留排版\r\n\r\n旁白：原文\r\n' };
  const original = structuredClone(project), parsed = parseProject(project);
  assert.deepEqual(project, original); assert.equal(parsed.project.scriptText?.content, original.scriptText?.content);
  assert.equal(Object.hasOwn(parsed, 'migrated'), false);
});

test('a changed recovery lease cannot be cleared by an older save', async context => {
  const { project, file, saved } = await fixture(context);
  await autosaveProject(file, { ...project, name: '第一次未保存内容' });
  const first = await loadProject(file);
  await autosaveProject(file, { ...project, name: '更新的未保存内容' });
  const newer = await fs.readFile(file + '.autosave');
  await saveProject(file, first.project, undefined, undefined, saved.diskRevision, first.recoveryStamp);
  assert.deepEqual(await fs.readFile(file + '.autosave'), newer);
});

test('missing-folder recovery keeps the unified project without recreating the missing location', async context => {
  const { project, directory } = await fixture(context), profile = path.join(directory, 'profile');
  const missing = path.join(directory, 'removed-location', 'project.vns.json');
  const changed: Project = { ...project, name: '移动后的恢复内容', ui: { ...project.ui, fontSize: 53 } };
  const result = await autosaveAtLocation(missing, changed, profile, { projectDirty: true });
  assert.equal(result.locationMissing, true);
  await assert.rejects(fs.stat(path.dirname(missing)), { code: 'ENOENT' });
  const recovered = await recoverProjectAtLocation(missing, profile, project.id);
  assert.equal(recovered.project.name, changed.name); assert.equal(recovered.project.ui.fontSize, 53);
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(projectRecoveryFile(profile, missing) + '.autosave', 'utf8')), 'uiDraft'), false);
});
