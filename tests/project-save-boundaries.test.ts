import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createProject } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { assertProjectSize, inspectProjectDisk, MAX_PROJECT_BYTES, ProjectSaveConflictError, readProjectDiskRevision, sameProjectDiskRevision } from '../src/desktop/project-disk-revision';
import { continueProjectAtLocation, discardOwnedFallbackRecovery, discardProjectRecovery, loadRelocatedProject, projectRecoveryFile, recoverProjectAtLocation, recoverySnapshotFromSession, sameRecoverySnapshot, writeProjectRecoveryAtLocation } from '../src/desktop/project-location';
import { autosaveProject, loadProject, parseProject, prepareProjectRecovery, RecoveryLocationChangedError, saveProject, serializeProjectForSave, serializeProjectRecovery } from '../src/desktop/project-store';
import { RecentProjects } from '../src/desktop/recent-projects';

const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

async function fixture(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/code-review-fixes-2026-11-29/unit-temp', 'save-boundaries');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  context.after(async () => {
    const actual = await fs.realpath(directory);
    assert.equal(actual, path.join(await fs.realpath(parent), path.basename(directory)));
    await fs.rm(actual, { recursive: true, force: true });
  });
  return directory;
}

test('最终素材路径把中文工程推过 32 MiB 时，另存不拷贝素材、不轮换备份或清除草稿', async context => {
  const directory = await fixture(context), source = path.join(directory, 'source'), target = path.join(directory, 'target');
  const file = path.join(target, 'project.vns.json');
  await fs.mkdir(source);
  await fs.mkdir(target);
  await fs.writeFile(path.join(source, 'photo.png'), 'fixture');
  const primary = '保留的主文件', previous = '保留的旧备份', auto = '保留的自动恢复稿';
  for (const [destination, bytes] of [[file, primary], [file + '.previous', previous], [file + '.autosave', auto]]) await fs.writeFile(destination, bytes);
  const work = createProject('UTF-8 边界');
  work.assets.push({ id: 'photo', path: 'photo.png', name: '大树剪影'.repeat(12), kind: 'image', category: 'scene' });
  work.scriptText = { format: 'vns-text-1', content: '', standaloneSyntax: 'module-names', performanceSyntax: 'explicit', playbackSyntax: 'inline' };
  const project = parseProject(work).project;
  ensureAssetAssignments(project);
  const remaining = MAX_PROJECT_BYTES - Buffer.byteLength(serializeProjectForSave(project));
  project.scriptText!.content = '章'.repeat(Math.floor(remaining / 3)) + 'a'.repeat(remaining % 3);
  const beforeLayout = serializeProjectForSave(project);
  assert.equal(Buffer.byteLength(beforeLayout), MAX_PROJECT_BYTES);
  assert.ok(beforeLayout.length < MAX_PROJECT_BYTES);
  assert.doesNotThrow(() => assertProjectSize(MAX_PROJECT_BYTES));
  assert.throws(() => assertProjectSize(MAX_PROJECT_BYTES + 1), /32 MiB/);
  await assert.rejects(saveProject(file, project, source), /32 MiB/);
  assert.deepEqual(await fs.readdir(target), ['project.vns.json', 'project.vns.json.autosave', 'project.vns.json.previous']);
  assert.equal(await fs.readFile(file, 'utf8'), primary);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), previous);
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), auto);
  assert.deepEqual(await fs.readdir(source), ['photo.png']);
});

test('磁盘字节与文件身份任一改变时拒绝普通保存；只覆盖明确确认过的版本', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json');
  const original = await saveProject(file, createProject('甲册'));
  const opened = await loadProject(file);
  assert.ok(opened.diskRevision);
  const bytes = await fs.readFile(file, 'utf8'), stat = await fs.stat(file);
  assert.equal(opened.diskRevision.sha256, sha256(bytes));
  assert.ok(sameProjectDiskRevision(opened.diskRevision, original.diskRevision));
  const previous = '更早的备份';
  await fs.writeFile(file + '.previous', previous);
  await autosaveProject(file, { ...original.project, name: '未更新的恢复副本' });
  const recovery = await fs.readFile(file + '.autosave', 'utf8');
  const { recoveryStamp } = await loadProject(file);
  assert.ok(recoveryStamp);
  const changed = bytes.replace('甲册', '乙册');
  assert.equal(Buffer.byteLength(changed), Buffer.byteLength(bytes));
  await fs.writeFile(file, changed);
  await fs.utimes(file, stat.atime, stat.mtime);
  const next = { ...original.project, name: '丙册' };
  await assert.rejects(saveProject(file, next, undefined, undefined, opened.diskRevision), ProjectSaveConflictError);
  const inspected = await inspectProjectDisk(file);
  assert.equal(inspected.value?.name, '乙册');
  assert.equal(inspected.revision?.sha256, sha256(changed));
  await fs.writeFile(file, bytes);
  await assert.rejects(saveProject(file, next, undefined, undefined, inspected.revision), ProjectSaveConflictError);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), previous);
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), recovery);
  const current = await readProjectDiskRevision(file);
  const saved = await saveProject(file, next, undefined, undefined, current, recoveryStamp);
  assert.equal((await loadProject(file)).project.name, '丙册');
  assert.ok(sameProjectDiskRevision(saved.diskRevision, await readProjectDiskRevision(file)));
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), bytes);
  await assert.rejects(fs.access(file + '.autosave'), { code: 'ENOENT' });
});

test('另存最后一次检查后出现目标工程，取消重试不改动该工程、备份或恢复稿', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json');
  const expected = serializeProjectForSave(createProject('并发创建的作品'));
  const previous = '更早的备份', recovery = '磁盘上的恢复稿';
  await fs.writeFile(file + '.previous', previous);
  await fs.writeFile(file + '.autosave', recovery);
  const link = fs.link.bind(fs), rename = fs.rename.bind(fs);
  const createCompetingProject = async (destination: Parameters<typeof fs.link>[1]) => {
    if (destination === file) await fs.writeFile(file, expected, { flag: 'wx' });
  };
  context.mock.method(fs, 'link', async (...args: Parameters<typeof fs.link>) => {
    await createCompetingProject(args[1]);
    return link(...args);
  });
  context.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
    await createCompetingProject(args[1]);
    return rename(...args);
  });
  await assert.rejects(saveProject(file, createProject('另存的作品'), undefined, undefined, null),
    (error: unknown) => error instanceof ProjectSaveConflictError && error.actual?.sha256 === sha256(expected));
  assert.equal(await fs.readFile(file, 'utf8'), expected);
  assert.equal(await fs.readFile(file + '.previous', 'utf8'), previous);
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), recovery);
  assert.equal((await fs.readdir(directory)).some(name => /\.(tmp|bak)$/.test(name)), false);
});

test('无名草稿首次发布发生并发争用时保留先写者，不改主工程', async context => {
  const directory = await fixture(context), draft = path.join(directory, 'draft.vns.json');
  const local = createProject('未命名的甲工程'), competing = createProject('未命名的乙工程');
  const primary = serializeProjectForSave(competing);
  await fs.writeFile(draft, primary);
  const target = draft + '.autosave';
  const foreignDraft = serializeProjectRecovery(prepareProjectRecovery(competing)).contents;
  const link = fs.link.bind(fs), rename = fs.rename.bind(fs);
  const addCompetingDraft = async (destination: Parameters<typeof fs.link>[1]) => {
    if (destination === target) await fs.writeFile(target, foreignDraft, { flag: 'wx' });
  };
  context.mock.method(fs, 'link', async (...args: Parameters<typeof fs.link>) => {
    await addCompetingDraft(args[1]);
    return link(...args);
  });
  context.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
    await addCompetingDraft(args[1]);
    return rename(...args);
  });
  await assert.rejects(writeProjectRecoveryAtLocation(null, prepareProjectRecovery(local), directory, { project: local }), RecoveryLocationChangedError);
  assert.equal(await fs.readFile(draft, 'utf8'), primary);
  assert.equal(await fs.readFile(target, 'utf8'), foreignDraft);
  assert.deepEqual((await fs.readdir(directory)).sort(), ['draft.vns.json', 'draft.vns.json.autosave']);
});

test('旧会话的写入、自动清理与放弃修改均不能覆盖或删除替换作品的恢复稿', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json'), profile = path.join(directory, 'profile');
  const opened = await saveProject(file, createProject('作品甲'));
  const draft = { ...opened.project, ui: { ...opened.project.ui, fontSize: 48 } };
  const prepared = prepareProjectRecovery(draft, { projectDirty: true });
  const aligned = await writeProjectRecoveryAtLocation(file, prepared, profile, opened);
  assert.ok(aligned.recoveryStamp);
  assert.equal(aligned.recoveryStamp.file, file + '.autosave');
  const scope = { ...opened, recoveryStamp: aligned.recoveryStamp };
  const replacement = createProject('作品乙');
  await fs.writeFile(file, serializeProjectForSave(replacement));
  await fs.writeFile(file + '.autosave', JSON.stringify({ savedAt: Date.now() + 60000, project: replacement }));
  const foreignPrimary = await fs.readFile(file), foreignDraft = await fs.readFile(file + '.autosave');
  const replacementRevision = await readProjectDiskRevision(file);
  const isolated = await writeProjectRecoveryAtLocation(file, prepared, profile, scope);
  const fallback = projectRecoveryFile(profile, file, opened.project.id);
  assert.equal(isolated.recoveryStamp?.file, fallback + '.autosave');
  assert.equal(isolated.locationMissing, false);
  const recovered = await recoverProjectAtLocation(file, profile, opened.project.id);
  assert.equal(recovered.project.id, opened.project.id);
  assert.equal(recovered.project.ui.fontSize, 48);
  assert.equal(recovered.recoveredProjectDirty, true);
  await discardProjectRecovery(file, profile, { ...scope, recoveryStamp: isolated.recoveryStamp });
  await assert.rejects(fs.access(fallback + '.autosave'), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(file), foreignPrimary);
  assert.deepEqual(await fs.readFile(file + '.autosave'), foreignDraft);
  await assert.rejects(recoverProjectAtLocation(file, profile, opened.project.id));
  const overwritten = await saveProject(file, opened.project, undefined, undefined, replacementRevision, aligned.recoveryStamp);
  assert.match(overwritten.compatibilityNotice ?? '', /外部或未核对的自动恢复稿/);
  assert.deepEqual(await fs.readFile(file + '.autosave'), foreignDraft);
});

test('成功保存只能清理已核对的私有回退稿，最近项目能找到按作品区分的草稿', async context => {
  const directory = await fixture(context), profile = path.join(directory, 'profile');
  const file = path.join(directory, 'project', 'project.vns.json');
  const opened = await saveProject(file, createProject('已移动工程'));
  await fs.unlink(file);
  const isolated = await writeProjectRecoveryAtLocation(file, prepareProjectRecovery(opened.project), profile, opened);
  assert.ok(isolated.recoveryStamp);
  const scope = { ...opened, recoveryStamp: isolated.recoveryStamp };
  const recent = new RecentProjects(path.join(profile, 'workspace.json'));
  await recent.remember(file, opened.project.name, opened.project.id);
  assert.equal((await recent.list())[0].recoveryAvailable, true);
  assert.equal((await recoverProjectAtLocation(file, profile, opened.project.id)).project.id, opened.project.id);
  const other = createProject('不同作品');
  const foreign = await autosaveProject(projectRecoveryFile(profile, file, other.id), other);
  assert.ok(foreign.savedAt);
  await saveProject(file, opened.project, undefined, undefined, null, scope.recoveryStamp);
  await discardOwnedFallbackRecovery(file, profile, scope);
  assert.equal((await recent.list())[0].recoveryAvailable, false);
  assert.ok(await fs.stat(projectRecoveryFile(profile, file, other.id) + '.autosave'));
});

test('同作品但损坏的恢复封套不会获得归属令牌，也不会被普通保存删除', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json');
  const { project } = await saveProject(file, createProject('有效主工程'));
  const damaged = JSON.stringify({ savedAt: Date.now() + 60000, project, projectDirty: 'invalid' });
  await fs.writeFile(file + '.autosave', damaged);
  const opened = await loadProject(file);
  assert.equal(opened.recoveryStamp, undefined);
  assert.equal(opened.recovered, false);
  const saved = await saveProject(file, { ...project, name: '正常保存' }, undefined, undefined, opened.diskRevision, opened.recoveryStamp);
  assert.match(saved.compatibilityNotice ?? '', /外部或未核对的自动恢复稿/);
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), damaged);
});

test('同作品 ID 不等于私有恢复文件租约：未选中的副本不能被新会话改写或清除', async context => {
  const dir = await fixture(context), profile = path.join(dir, 'profile'), file = path.join(dir, 'work', 'project.vns.json');
  const opened = await saveProject(file, createProject('两个窗口'));
  await fs.unlink(file);
  const prepared = prepareProjectRecovery({ ...opened.project, name: '第一个窗口' });
  const first = await writeProjectRecoveryAtLocation(file, prepared, profile, opened);
  const fallback = first.recoveryStamp!.file, original = await fs.readFile(fallback);
  await assert.rejects(writeProjectRecoveryAtLocation(file, prepareProjectRecovery({ ...opened.project, name: '另一个窗口' }), profile, opened), RecoveryLocationChangedError);
  await discardProjectRecovery(file, profile, opened);
  assert.deepEqual(await fs.readFile(fallback), original);
  const resumed = await recoverProjectAtLocation(file, profile, opened.project.id);
  assert.deepEqual(resumed.recoveryStamp, first.recoveryStamp);
  await discardProjectRecovery(file, profile, resumed);
  await assert.rejects(fs.stat(fallback), { code: 'ENOENT' });
});

test('同一作品的恢复稿被外部更新时也隔离；末次检查可以阻止并发换稿', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json'), profile = path.join(directory, 'profile');
  const opened = await saveProject(file, createProject('同一作品'));
  const prepared = prepareProjectRecovery({ ...opened.project, name: '本编辑窗口的未保存文本' });
  const first = await writeProjectRecoveryAtLocation(file, prepared, profile, opened);
  assert.ok(first.recoveryStamp);
  const scope = { ...opened, recoveryStamp: first.recoveryStamp };
  const external = JSON.stringify({ savedAt: Date.now() + 60000, project: { ...opened.project, name: '另一个窗口更新的未保存内容' } });
  const lstat = fs.lstat.bind(fs);
  let sidecarChecks = 0;
  context.mock.method(fs, 'lstat', async (...args: Parameters<typeof fs.lstat>) => {
    if (args[0] === file + '.autosave' && ++sidecarChecks === 2) await fs.writeFile(file + '.autosave', external);
    return lstat(...args);
  });
  const result = await writeProjectRecoveryAtLocation(file, prepared, profile, scope);
  assert.ok(sidecarChecks >= 2);
  assert.equal(result.recoveryStamp?.file, projectRecoveryFile(profile, file, opened.project.id) + '.autosave');
  await discardProjectRecovery(file, profile, { ...scope, recoveryStamp: result.recoveryStamp });
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), external);
  assert.equal((await loadProject(file)).project.name, '另一个窗口更新的未保存内容');
});

test('提交之前又遇到外部替换时不修改原备份和恢复稿；读损坏主文件的备份记录仍对应真实主文件', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json');
  const original = await saveProject(file, createProject('当前工程'));
  const raw = await fs.readFile(file), previous = file + '.previous', recovery = file + '.autosave';
  await fs.writeFile(previous, raw);
  await fs.writeFile(recovery, '旧恢复原字节');
  let calls = 0;
  const damaged = '外部写入了损坏的文件';
  const beforeCommit = async () => { if (++calls === 2) await fs.writeFile(file, damaged); };
  await assert.rejects(saveProject(file, original.project, undefined, beforeCommit, original.diskRevision), ProjectSaveConflictError);
  assert.equal(await fs.readFile(file, 'utf8'), damaged);
  assert.deepEqual(await fs.readFile(previous), raw);
  assert.equal(await fs.readFile(recovery, 'utf8'), '旧恢复原字节');
  const restored = await loadProject(file);
  assert.equal(restored.recovered, true);
  assert.equal(restored.project.id, original.project.id);
  assert.equal(restored.diskRevision?.sha256, sha256(damaged));
  assert.equal((await fs.readdir(directory)).some(name => /\.(tmp|bak)$/.test(name)), false);
});

test('主文件已发布后备份轮换受阻，返回实际保存成功状态并保留原字节和恢复稿', async context => {
  const directory = await fixture(context), file = path.join(directory, 'project.vns.json');
  const original = await saveProject(file, createProject('原作品'));
  const bytes = await fs.readFile(file), existingRecovery = '保留的恢复稿';
  await fs.mkdir(file + '.previous');
  await fs.writeFile(path.join(file + '.previous', 'keep.txt'), '旧备份');
  await fs.writeFile(file + '.autosave', existingRecovery);
  const saved = await saveProject(file, { ...original.project, name: '已发布内容' }, undefined, undefined, original.diskRevision);
  assert.equal(saved.recovered, false);
  assert.equal((await loadProject(file)).project.name, '已发布内容');
  assert.ok(sameProjectDiskRevision(saved.diskRevision, await readProjectDiskRevision(file)));
  assert.match(saved.compatibilityNotice ?? '', /工程已保存.*无法轮换旧备份/);
  const backup = (await fs.readdir(directory)).find(name => name.endsWith('.bak'));
  assert.ok(backup && saved.compatibilityNotice?.includes(backup));
  assert.deepEqual(await fs.readFile(path.join(directory, backup)), bytes);
  assert.equal(await fs.readFile(path.join(file + '.previous', 'keep.txt'), 'utf8'), '旧备份');
  assert.equal(await fs.readFile(file + '.autosave', 'utf8'), existingRecovery);
});

test('重新定位比较统一工程和脏状态；接续后的未完成界面可恢复、可撤销且不覆盖主文件', async context => {
  const directory = await fixture(context), original = path.join(directory, 'old', 'project.vns.json'), moved = path.join(directory, 'new', 'project.vns.json');
  const profile = path.join(directory, 'profile');
  const { project } = await saveProject(original, createProject('移动的作品'));
  const draft = structuredClone(project);
  draft.ui.components.push(
    { id: 'button_owner', kind: 'panel', objectRoot: true, page: 'main', text: '', x: .1, y: .1, width: .2, height: .1 },
    { id: 'unfinished', kind: 'button', objectId: 'button_owner', page: 'main', text: '仍在编辑', action: 'blueprint', x: 0, y: 0, width: 1, height: 1 });
  requireProjectFormat(draft, pageAndBindingFormat(draft));
  await fs.rename(path.dirname(original), path.dirname(moved));
  const prepared = prepareProjectRecovery(draft, { projectDirty: true });
  await writeProjectRecoveryAtLocation(original, prepared, profile);
  const recovered = await recoverProjectAtLocation(original, profile, project.id);
  assert.equal(recovered.diskRevision, null);
  const snapshot = recoverySnapshotFromSession(recovered), target = await loadRelocatedProject(moved, project.id);
  const onDisk = recoverySnapshotFromSession(target);
  assert.equal(snapshot.projectDirty, true);
  assert.equal(Object.hasOwn(snapshot, 'uiDraft'), false);
  assert.equal(sameRecoverySnapshot(snapshot, onDisk), false);
  assert.equal(sameRecoverySnapshot({ ...onDisk, projectDirty: true }, onDisk), false);
  assert.equal(sameRecoverySnapshot({ ...onDisk }, onDisk), true);
  const before = await fs.readFile(moved), oldRecovery = await fs.readFile(projectRecoveryFile(profile, original) + '.autosave');
  const continued = await continueProjectAtLocation(target, snapshot);
  assert.equal(continued.recoveredProjectDirty, true);
  assert.equal(continued.project.ui.components.at(-1)?.text, '仍在编辑');
  assert.deepEqual(continued.recoveryUndo, { project: target.project, dirty: false });
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(moved + '.autosave', 'utf8')), 'uiDraft'), false);
  assert.equal(sameRecoverySnapshot(recoverySnapshotFromSession(await loadProject(moved)), snapshot), true);
  assert.deepEqual(await fs.readFile(moved), before);
  assert.deepEqual(await fs.readFile(projectRecoveryFile(profile, original) + '.autosave'), oldRecovery);
  const latestDraft = { ...project, ui: { ...project.ui, fontSize: 47 } };
  await autosaveProject(moved, latestDraft, true, { projectDirty: true });
  const latestRecovery = await fs.readFile(moved + '.autosave');
  await fs.writeFile(moved, Buffer.concat([before, Buffer.from('\n')]));
  await assert.rejects(continueProjectAtLocation(target, snapshot), ProjectSaveConflictError);
  assert.deepEqual(await fs.readFile(moved + '.autosave'), latestRecovery);
});
