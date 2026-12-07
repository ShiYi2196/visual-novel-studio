import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema, type Project } from '../src/core/model';
import { readProjectDiskRevision } from '../src/desktop/project-disk-revision';
import { saveProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { renameAihongTemplatePresetNames } from './lib/aihong-ui-preset-names';
import { plainDirectory, projectFiles, readPlain, serialized, sha256 } from './lib/game-template-files';

const evidence = path.resolve('artifacts/editable-dialog-contracts-2026-12-06/aihong-names');
const targetDirectory = path.join(process.env.APPDATA!, 'visual-novel-studio/templates/aihong@current');
const targetFile = path.join(targetDirectory, 'project.vns.json');
const candidateDirectory = path.join(evidence, 'candidate-aihong-names');
const rollbackDirectory = path.join(evidence, 'rollback-aihong-names');
const mode = process.argv[2];
assert.ok(['--prepare', '--adopt'].includes(mode) && process.argv.length === 3, '使用 --prepare 生成候选；主方验收后使用 --adopt。');

async function media(directory: string, project: Project) {
  const hashes: Record<string, string> = {};
  for (const relative of projectFiles(project)) hashes[relative] = sha256(await readPlain(directory, relative));
  return hashes;
}

await plainDirectory(targetDirectory);
await plainDirectory(evidence);
const source = await readPublishedProjectSource(targetFile);
const original = projectSchema.parse(source.value);
const revision = await readProjectDiskRevision(targetFile);
assert.ok(revision && revision.sha256 === sha256(source.bytes), '本机模板在读取期间改变。');
const unchanged = async () => {
  assert.ok(await source.unchanged(), '本机模板已改变，请重新准备候选。');
  const recovery = await fs.lstat(targetFile + '.autosave').catch(error => { if (error.code === 'ENOENT') return; throw error; });
  assert.equal(recovery, undefined, '本机模板有自动恢复稿，需先核对并保存，不能覆盖。');
};
await unchanged();
const beforeMedia = await media(targetDirectory, original);
const proposed = renameAihongTemplatePresetNames(original);
projectSchema.parse(proposed.project);

if (mode === '--prepare') {
  assert.ok(proposed.changes.length, '没有符合来源身份和原名称的待改名项。');
  await fs.mkdir(candidateDirectory);
  const candidate = await saveProject(path.join(candidateDirectory, 'project.vns.json'), proposed.project, targetDirectory, unchanged, null);
  assert.deepEqual(candidate.project, proposed.project, '保存候选只能改变名称及对应文字引用。');
  assert.equal(candidate.compatibilityNotice, undefined);
  assert.deepEqual(await media(candidateDirectory, candidate.project), beforeMedia, '候选必须保留全部素材路径和字节。');
  await unchanged();
  await fs.writeFile(path.join(evidence, 'candidate-report.json'), serialized({ kind: 'aihong-ui-preset-names', status: 'awaiting-acceptance', source: targetFile,
    sourceSha256: revision.sha256, candidate: candidate.path, candidateSha256: candidate.diskRevision!.sha256, changes: proposed.changes,
    skipped: proposed.skipped, sourceProjectSha256: sha256(serialized(original)), candidateProjectSha256: sha256(serialized(candidate.project)), media: beforeMedia }), { flag: 'wx' });
  console.log(serialized({ candidate: candidate.path, changes: proposed.changes, skipped: proposed.skipped, mediaFiles: Object.keys(beforeMedia).length }));
} else {
  const reviewedBytes = await readPlain(evidence, 'candidate-report.json');
  const reviewed = JSON.parse(reviewedBytes.toString('utf8'));
  const accepted = JSON.parse((await readPlain(evidence, 'accepted.json')).toString('utf8'));
  assert.equal(reviewed.kind, 'aihong-ui-preset-names');
  assert.equal(reviewed.source, targetFile);
  assert.equal(reviewed.candidate, path.join(candidateDirectory, 'project.vns.json'));
  assert.equal(accepted.status, 'passed');
  assert.equal(accepted.candidateReportSha256, sha256(reviewedBytes));
  assert.equal(accepted.candidateSha256, reviewed.candidateSha256);
  for (const key of ['typecheck', 'unit', 'build', 'desktop', 'visualReview']) {
    const proof = accepted.evidence?.[key];
    assert.ok(proof && typeof proof.file === 'string' && typeof proof.sha256 === 'string', `缺少主方验收证据：${key}`);
    assert.equal(sha256(await readPlain(path.dirname(evidence), proof.file)), proof.sha256, `验收证据已改变：${key}`);
  }
  assert.equal(revision.sha256, reviewed.sourceSha256, '验收后本机模板已改变。');
  assert.equal(sha256(serialized(original)), reviewed.sourceProjectSha256);
  assert.deepEqual(beforeMedia, reviewed.media);
  const candidate = await readPublishedProjectSource(path.join(candidateDirectory, 'project.vns.json'));
  assert.equal(sha256(candidate.bytes), reviewed.candidateSha256);
  const project = projectSchema.parse(candidate.value);
  assert.equal(sha256(serialized(project)), reviewed.candidateProjectSha256);
  assert.deepEqual(project, proposed.project, '候选含有改名范围之外的变化。');
  assert.deepEqual(proposed.changes, reviewed.changes);
  assert.deepEqual(proposed.skipped, reviewed.skipped);
  assert.deepEqual(await media(candidateDirectory, project), beforeMedia);
  const guard = async () => {
    await unchanged();
    assert.ok(await candidate.unchanged(), '候选已改变。');
    assert.deepEqual(await media(targetDirectory, original), beforeMedia);
    assert.deepEqual(await media(candidateDirectory, project), beforeMedia);
  };
  await fs.mkdir(rollbackDirectory);
  const rollback = await saveProject(path.join(rollbackDirectory, 'project.vns.json'), original, targetDirectory, guard, null);
  assert.deepEqual(rollback.project, original);
  assert.equal(rollback.compatibilityNotice, undefined);
  assert.deepEqual(await media(rollbackDirectory, rollback.project), beforeMedia);
  await guard();
  const adopted = await saveProject(targetFile, project, candidateDirectory, guard, revision);
  assert.deepEqual(adopted.project, project);
  assert.equal(adopted.compatibilityNotice, undefined);
  assert.deepEqual(await media(targetDirectory, adopted.project), beforeMedia);
  await fs.writeFile(path.join(evidence, 'adopted.json'), serialized({ at: new Date().toISOString(), path: adopted.path, sha256: adopted.diskRevision!.sha256,
    previousSha256: revision.sha256, rollback: rollback.path, rollbackSha256: rollback.diskRevision!.sha256,
    candidateSha256: reviewed.candidateSha256, changes: reviewed.changes, skipped: reviewed.skipped, mediaFiles: Object.keys(beforeMedia).length }), { flag: 'wx' });
  console.log(serialized({ adopted: adopted.path, rollback: rollback.path, sha256: adopted.diskRevision!.sha256 }));
}
