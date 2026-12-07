import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createProject } from '../src/core/model';
import { autosaveAtLocation, discardProjectRecovery, writeProjectRecoveryAtLocation } from '../src/desktop/project-location';
import { autosaveProject, loadProject, prepareProjectRecovery, RecoveryLocationChangedError, saveProject } from '../src/desktop/project-store';
import { draftWorkspaceDirectory, draftWorkspaceFile, ensureDraftWorkspaceParent, latestDraftWorkspace, projectWorkingDirectory } from '../src/desktop/project-working-directory';
import { TemplateLibrary } from '../src/desktop/template-library';

async function fixture(context: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-optional-save-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('未保存的多份草稿按工程身份恢复，移除持有的恢复稿后可打开上一份', async context => {
  const profile = await fixture(context);
  const legacy = createProject('旧版草稿'), first = createProject('第一份草稿'), second = createProject('第二份草稿');
  await autosaveAtLocation(null, legacy, profile);
  await fs.utimes(path.join(profile, 'draft.vns.json.autosave'), new Date(1000), new Date(1000));
  const firstLease = await writeProjectRecoveryAtLocation(null, prepareProjectRecovery(first), profile, { project: first }, true);
  await fs.utimes(draftWorkspaceFile(profile, first.id) + '.autosave', new Date(2000), new Date(2000));
  const secondLease = await writeProjectRecoveryAtLocation(null, prepareProjectRecovery(second), profile, { project: second }, true);
  const selected = await latestDraftWorkspace(profile);
  assert.equal(selected?.projectId, second.id);
  assert.equal((await loadProject(selected!.file, selected!.projectId, selected!.recovery)).project.id, second.id);
  assert.notEqual(draftWorkspaceDirectory(profile, first.id), draftWorkspaceDirectory(profile, second.id));
  assert.equal(projectWorkingDirectory(profile, { path: null, project: first }, first), draftWorkspaceDirectory(profile, first.id));
  assert.equal(projectWorkingDirectory(profile, { path: null, project: first }, second), undefined);
  await assert.rejects(writeProjectRecoveryAtLocation(null, prepareProjectRecovery(second), profile, { project: second, recoveryStamp: firstLease.recoveryStamp }, true), RecoveryLocationChangedError);
  await discardProjectRecovery(null, profile, { project: first, recoveryStamp: secondLease.recoveryStamp });
  assert.equal((await latestDraftWorkspace(profile))?.projectId, second.id);
  await discardProjectRecovery(null, profile, { project: second, recoveryStamp: secondLease.recoveryStamp });
  assert.equal((await latestDraftWorkspace(profile))?.projectId, first.id);
  assert.equal((await loadProject(path.join(profile, 'draft.vns.json'))).project.id, legacy.id);
});

test('从模板新建草稿只读取模板的保存版本，首次明确保存时写工程与素材', async context => {
  const root = await fixture(context);
  const library = new TemplateLibrary(path.join(root, 'templates'), path.join(root, 'bundled'));
  const template = await library.create('素材来源模板');
  const media = path.join(root, 'source.ogg');
  await fs.writeFile(media, 'template audio');
  template.project.assets.push({ id: 'source_audio', name: '配乐', kind: 'audio', path: 'assets/source.ogg', externalPath: media });
  const savedTemplate = await saveProject(template.path!, template.project);
  const original = await fs.readFile(template.path!);
  await autosaveProject(template.path!, { ...savedTemplate.project, version: '9.0.0' });
  const profile = path.join(root, 'profile'), draftId = createProject('模板草稿').id;
  const draftDirectory = draftWorkspaceDirectory(profile, draftId);
  await ensureDraftWorkspaceParent(profile);
  const draft = await library.createDraftProject('模板草稿', template.template!.id, draftDirectory, draftId);
  assert.equal(draft.path, null);
  assert.equal(draft.project.id, draftId);
  assert.equal(draft.project.version, savedTemplate.project.version);
  assert.equal(draft.project.assets[0].externalPath, undefined);
  assert.equal(await fs.readFile(path.join(draftDirectory, draft.project.assets[0].path), 'utf8'), 'template audio');
  await assert.rejects(fs.access(path.join(draftDirectory, 'project.vns.json')), { code: 'ENOENT' });
  const file = path.join(root, 'my-project', 'project.vns.json');
  const saved = await saveProject(file, draft.project, draftDirectory, undefined, null);
  assert.equal((await loadProject(file)).project.id, draftId);
  assert.equal(await fs.readFile(path.join(path.dirname(file), saved.project.assets[0].path), 'utf8'), 'template audio');
  assert.deepEqual(await fs.readFile(template.path!), original);
});
