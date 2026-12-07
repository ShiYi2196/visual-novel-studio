import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assetFiles, projectSchema } from '../src/core/model';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { ExtensionLibraryLocation } from '../src/desktop/extension-library-location';
import { MAX_PROJECT_BYTES } from '../src/desktop/project-disk-revision';
import { publishProjectFile } from '../src/desktop/project-store';
import { missing, plainDirectory, readPlain, serialized, sha256 } from './lib/game-template-files';

const [action, input, approvedHash, extra] = process.argv.slice(2);
assert.ok((action === '--aihong' || action === '--hungry-lamb') && input && !extra && path.isAbsolute(input) && /^[a-f0-9]{64}$/.test(approvedHash ?? ''),
  '用法：publish-reviewed-list-templates.ts --aihong|--hungry-lamb <已验收候选目录绝对路径> <审核过的候选工程或清单 SHA-256>');
const evidence = path.resolve('artifacts/list-components-and-templates-2026-12-02');
const directory = path.resolve(input);
assert.equal(path.relative(evidence, path.dirname(directory)), '', '候选目录须位于本轮证据根内。');
await plainDirectory(directory);
const userData = path.resolve(process.env.APPDATA!, 'visual-novel-studio');
await plainDirectory(userData);
const readReport = () => readPlain(directory, 'changes.json', 2 * 1024 * 1024).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown);

async function publishAihong() {
  const { source, sourceSha256, candidateSha256 } = z.object({ source: z.string(), sourceSha256: z.hash('sha256'), candidateSha256: z.hash('sha256') }).parse(await readReport());
  const templateDir = path.join(userData, 'templates', 'aihong');
  const sourceFile = path.join(templateDir, 'project.vns.json');
  assert.equal(path.relative(sourceFile, source), '', '只允许更新当前本机哀鸿模板。');
  await plainDirectory(templateDir);
  assert.equal(candidateSha256, approvedHash);
  const candidateBytes = await readPlain(directory, 'candidate.vns.json', MAX_PROJECT_BYTES);
  assert.equal(sha256(candidateBytes), approvedHash);
  const sourceBytes = await readPlain(templateDir, 'project.vns.json', MAX_PROJECT_BYTES);
  assert.equal(sha256(sourceBytes), sourceSha256, '哀鸿模板已更改，请重新生成差异并验收。');
  const before = projectSchema.parse(JSON.parse(sourceBytes.toString('utf8'))), after = projectSchema.parse(JSON.parse(candidateBytes.toString('utf8')));
  const allowed = new Set(['schemaVersion', 'assets', 'contentBrowser', 'blueprints', 'ui']);
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) if (!allowed.has(field)) assert.deepEqual(after[field as keyof typeof after], before[field as keyof typeof before], `模板的${field}超出整理范围。`);
  assert.ok(after.assets.every(asset => before.assets.some(old => old.id === asset.id && serialized(assetFiles(old)) === serialized(assetFiles(asset)))), '存在未经原模板验证的新素材路径。');
  const guard = async () => {
    await plainDirectory(templateDir);
    const autosave = await fs.lstat(sourceFile + '.autosave').then(() => true, error => { if (missing(error)) return false; throw error; });
    assert.equal(autosave, false, '模板有恢复稿，请打开并完成恢复后重新核对。');
    assert.deepEqual(await readPlain(templateDir, 'project.vns.json', MAX_PROJECT_BYTES), sourceBytes, '模板在发布前发生变化。');
  };
  await guard();
  const backupName = `project.vns.json.before-list-components-${sourceSha256}.json`;
  const backup = path.join(templateDir, backupName);
  await fs.writeFile(backup, sourceBytes, { flag: 'wx' }).catch(async error => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    assert.deepEqual(await readPlain(templateDir, backupName, MAX_PROJECT_BYTES), sourceBytes);
  });
  const disk = await publishProjectFile(sourceFile, candidateBytes.toString('utf8'), guard);
  assert.equal(disk.sha256, approvedHash);
  assert.equal(sha256(await readPlain(templateDir, 'project.vns.json', MAX_PROJECT_BYTES)), approvedHash);
  return { source: sourceFile, backup, before: sourceSha256, published: disk.sha256 };
}

async function registerHungryLamb() {
  const report = z.object({ candidateDir: z.string(), candidateManifestSha256: z.hash('sha256'), candidateProjectSha256: z.hash('sha256') }).parse(await readReport());
  const packageDir = path.join(directory, 'local.hungry-lamb-interface-1.1.3');
  assert.equal(path.relative(packageDir, report.candidateDir), '');
  await plainDirectory(packageDir);
  assert.equal(report.candidateManifestSha256, approvedHash);
  assert.equal(sha256(await readPlain(packageDir, extensionManifestFile, 2 * 1024 * 1024)), approvedHash);
  const { manifest } = await readExtensionFolder(packageDir);
  assert.equal(manifest.id, 'local.hungry-lamb-interface');
  assert.equal(manifest.version, '1.1.3');
  assert.equal(manifest.project, report.candidateProjectSha256);
  const location = new ExtensionLibraryLocation(path.join(userData, 'extension-library.json'), path.join(userData, 'extensions'), path.resolve('resources/extensions'));
  await location.initialize();
  const registered = await location.withLibraryWrite(async () => {
    assert.equal(sha256(await readPlain(packageDir, extensionManifestFile, 2 * 1024 * 1024)), approvedHash);
    return location.library.add(path.join(packageDir, extensionManifestFile));
  });
  assert.deepEqual(registered, manifest);
  return { id: registered.id, version: registered.version, projectSha256: registered.project, library: location.library.root };
}

const result = await (action === '--aihong' ? publishAihong() : registerHungryLamb());
await fs.writeFile(path.join(directory, 'published.json'), serialized(result), { flag: 'wx' });
console.log(serialized(result));
