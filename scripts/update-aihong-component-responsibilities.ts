import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { assetFiles, projectSchema, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { moveRoutesToComponents } from '../src/core/ui-local-component-routes';
import { isDialogueDisplayDefinition } from '../src/core/ui-dialogue-display';
import { uiBehaviorIsRouteOnly } from '../src/core/ui-behavior-definition';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { saveProject } from '../src/desktop/project-store';
import { readProjectDiskRevision } from '../src/desktop/project-disk-revision';
import { plainDirectory, readPlain, serialized, sha256 } from './lib/game-template-files';

const root = path.resolve('artifacts/component-responsibilities-2026-12-05');
const targetDirectory = path.join(process.env.APPDATA!, 'visual-novel-studio/templates/aihong@current');
const targetFile = path.join(targetDirectory, 'project.vns.json');
const candidateDirectory = path.join(root, 'candidate');
const rollbackDirectory = path.join(root, 'rollback-aihong');
const mode = process.argv[2];
assert.ok(['--prepare', '--adopt'].includes(mode) && process.argv.length === 3);

async function media(directory: string, project: Project) {
  const files: Record<string, string> = {}, assets: Record<string, string[]> = {};
  for (const asset of project.assets) {
    assert.ok(asset.kind !== 'script' && !asset.externalPath && !asset.externalFiles);
    assets[asset.id] = [];
    for (const file of assetFiles(asset)) {
      files[file] ??= sha256(await readPlain(directory, file));
      assets[asset.id].push(files[file]);
    }
  }
  return { files, assets };
}

await plainDirectory(targetDirectory);
const source = await readPublishedProjectSource(targetFile);
const original = projectSchema.parse(source.value);
const sourceRevision = await readProjectDiskRevision(targetFile);
assert.ok(sourceRevision);
assert.equal(sourceRevision.sha256, sha256(source.bytes));
const assertNoRecovery = async () => {
  const recovery = await fs.lstat(targetFile + '.autosave').catch(error => { if (error.code === 'ENOENT') return; throw error; });
  assert.equal(recovery, undefined, '当前模板存在恢复稿，先核对，不能覆盖。');
};
const unchanged = async () => { assert.ok(await source.unchanged(), '当前模板已被其他操作修改。'); await assertNoRecovery(); };
await unchanged();
const beforeMedia = await media(targetDirectory, original);

if (mode === '--prepare') {
  const project = structuredClone(original), changes: { owner: string; graph: string; routes: number }[] = [];
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const mounts = project.ui.components.flatMap(owner => (owner.scriptBehaviors ?? []).flatMap(behavior => {
    const graph = graphs.get(behavior.graphId);
    return graph && uiBehaviorIsRouteOnly(graph) && !isDialogueDisplayDefinition(graph) ? [{ owner: owner.id, graph: graph.id, behavior: behavior.id, page: owner.page }] : [];
  }));
  assert.ok(mounts.length > 0, '没有可整理的旧挂载。');
  for (const mount of mounts) changes.push({ owner: mount.owner, graph: mount.graph, routes: moveRoutesToComponents(project, 'ui:' + mount.page, mount.owner, mount.behavior) });
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(project.nodes, original.nodes); assert.deepEqual(project.scriptText, original.scriptText);
  assert.deepEqual(project.blueprints, original.blueprints); assert.deepEqual(project.assets, original.assets);
  await fs.mkdir(candidateDirectory);
  const candidate = await saveProject(path.join(candidateDirectory, 'project.vns.json'), project, targetDirectory, unchanged, null);
  const candidateMedia = await media(candidateDirectory, candidate.project);
  assert.deepEqual(candidateMedia.assets, beforeMedia.assets);
  await unchanged();
  await fs.writeFile(path.join(root, 'candidate-project.json'), serialized(candidate.project), { flag: 'wx' });
  await fs.writeFile(path.join(root, 'candidate-report.json'), serialized({ sourceFile: targetFile, sourceSha256: sourceRevision.sha256, sourceRevision,
    candidate: candidate.path, candidateSha256: candidate.diskRevision!.sha256, format: candidate.project.schemaVersion, changes, sourceMedia: beforeMedia, media: candidateMedia,
    diagnostics: validateProject(candidate.project) }), { flag: 'wx' });
  console.log(serialized({ format: candidate.project.schemaVersion, changes, mediaFiles: Object.keys(candidateMedia.files).length }));
} else {
  const reviewed = JSON.parse(await fs.readFile(path.join(root, 'candidate-report.json'), 'utf8'));
  const accepted = JSON.parse(await fs.readFile(path.join(root, 'validation/accepted.json'), 'utf8'));
  assert.equal(accepted.status, 'passed'); assert.equal(accepted.candidateSha256, reviewed.candidateSha256);
  assert.ok(accepted.desktopReport && accepted.runtimeReports?.length && accepted.visualReview);
  assert.equal(sourceRevision.sha256, reviewed.sourceSha256, '采用前模板已改变。');
  assert.deepEqual(beforeMedia, reviewed.sourceMedia);
  const candidate = await readPublishedProjectSource(path.join(candidateDirectory, 'project.vns.json'));
  assert.equal(sha256(candidate.bytes), reviewed.candidateSha256);
  const project = projectSchema.parse(candidate.value);
  assert.deepEqual(await media(candidateDirectory, project), reviewed.media);
  const guard = async () => { await unchanged(); assert.ok(await candidate.unchanged()); assert.deepEqual(await media(targetDirectory, original), beforeMedia); };
  await fs.mkdir(rollbackDirectory);
  const rollback = await saveProject(path.join(rollbackDirectory, 'project.vns.json'), original, targetDirectory, guard, null);
  assert.deepEqual((await media(rollbackDirectory, rollback.project)).assets, beforeMedia.assets);
  await guard();
  const adopted = await saveProject(targetFile, project, candidateDirectory, guard, sourceRevision);
  assert.deepEqual(adopted.project, project, '采用内容必须与实机验收候选一致。');
  assert.deepEqual((await media(targetDirectory, adopted.project)).assets, reviewed.media.assets);
  await fs.writeFile(path.join(root, 'adopted.json'), serialized({ at: new Date().toISOString(), path: adopted.path, sha256: adopted.diskRevision!.sha256,
    previousSha256: sourceRevision.sha256, rollback: rollback.path, rollbackSha256: rollback.diskRevision!.sha256,
    candidateSha256: reviewed.candidateSha256, changes: reviewed.changes, mediaFiles: Object.keys(reviewed.media.files).length }), { flag: 'wx' });
  console.log(serialized({ adopted: adopted.path, rollback: rollback.path, sha256: adopted.diskRevision!.sha256 }));
}
