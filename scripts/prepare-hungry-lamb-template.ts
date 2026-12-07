import assert from 'node:assert/strict';
import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { createExtensionDevelopmentProject } from '../src/core/extension-development';
import { extensionCoverFile } from '../src/core/extension-cover';
import { makeId } from '../src/core/model';
import { withStoredTextFormat } from '../src/core/project-format';
import { extensionManifestFile, mediaContentProblem, readExtensionFolder } from '../src/desktop/extension-library';
import { containedPath, PROJECT_FILENAME, publishProjectFile } from '../src/desktop/project-store';
import { currentTemplateSuffix } from '../src/desktop/template-library';
import { missing, plainDirectory, projectFiles, readPlain, serialized, sha256, templateOptions } from './lib/game-template-files';

const { source, templates, version } = templateOptions();
const folder = 'builtin-hungry-lamb' + (version === '1.1.3' ? currentTemplateSuffix : ''), target = containedPath(templates, folder);
await plainDirectory(source);
const identity = (info: Stats) => `${info.dev}:${info.ino}`;
const stamp = (info: Stats) => `${identity(info)}:${info.size}:${info.ctimeMs}`;
const parentIdentity = identity(await plainDirectory(templates));
if (await fs.lstat(target).then(() => true, error => { if (missing(error)) return false; throw error; })) throw new Error(`本机饿殍模板已存在，不会覆盖：${target}`);
const sourceManifestSha256 = sha256(await readPlain(source, extensionManifestFile, 2 * 1024 * 1024));
const original = await readExtensionFolder(source);
const { manifest } = original;
assert.equal(manifest.id, 'local.hungry-lamb-interface');
assert.equal(manifest.version, version);
const { project, files } = createExtensionDevelopmentProject(original, makeId('project'));
project.name = '饿殍模板';
assert.notEqual(original.project.id, project.id);
assert.ok(project.extensions?.credits?.some(credit => credit.id === manifest.id && credit.version === manifest.version && credit.license === manifest.license));
const paths = projectFiles(project);
const cover = extensionCoverFile(manifest);
const outputPaths = new Set(files.values());
assert.ok(paths.every(relative => outputPaths.has(relative)));
const projectText = serialized(withStoredTextFormat(project));
assert.ok(Buffer.byteLength(projectText) <= 32 * 1024 * 1024);
const ownedDirectories = new Map<string, string>(), ownedFiles = new Map<string, string>();
async function verifyParent(directory: string) {
  assert.equal(identity(await plainDirectory(templates)), parentIdentity, '模板根目录已更换。');
  for (let current = directory; current !== templates; current = path.dirname(current)) {
    assert.ok(current === target || current.startsWith(target + path.sep));
    assert.equal(identity(await plainDirectory(current)), ownedDirectories.get(current), '模板子目录已更换。');
  }
}
async function createDirectory(directory: string) {
  await verifyParent(path.dirname(directory));
  await fs.mkdir(directory);
  ownedDirectories.set(directory, identity(await plainDirectory(directory)));
}
async function writeNew(relative: string, bytes: Buffer | string) {
  const output = containedPath(target, relative);
  let parent = target;
  for (const segment of relative.split('/').slice(0, -1)) {
    parent = path.join(parent, segment);
    if (!ownedDirectories.has(parent)) await createDirectory(parent);
  }
  await verifyParent(parent);
  const handle = await fs.open(output, 'wx');
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { try { ownedFiles.set(output, stamp(await handle.stat())); } finally { await handle.close(); } }
  assert.equal(sha256(await readPlain(target, relative)), sha256(bytes), `写入后字节不符：${relative}`);
}
try {
  await createDirectory(target);
  const physical = new Map<string, string>();
  const media = [];
  let size = 0;
  for (const entry of manifest.files) {
    const bytes = await readPlain(source, entry.path, Math.min(256 * 1024 * 1024, 2 * 1024 ** 3 - size));
    assert.equal(sha256(bytes), entry.sha256, `源文件不符合扩展清单：${entry.path}`);
    assert.equal(mediaContentProblem(entry.path, bytes), undefined, `素材内容与文件类型不符：${entry.path}`);
    const mapped = files.get(entry.path)!;
    const relative = version === '1.1.3' && entry.path === cover?.path && !paths.includes(mapped) ? entry.path : mapped;
    if (!physical.has(relative)) { await writeNew(relative, bytes); physical.set(relative, entry.sha256); }
    else assert.equal(physical.get(relative), entry.sha256);
    media.push({ source: entry.path, target: relative, sha256: entry.sha256, bytes: bytes.length });
    size += bytes.length;
  }
  assert.equal(sha256(await readPlain(source, PROJECT_FILENAME, 32 * 1024 * 1024)), manifest.project);
  assert.equal(sha256(await readPlain(source, extensionManifestFile, 2 * 1024 * 1024)), sourceManifestSha256);
  await writeNew('metadata.json', serialized({ templateId: 'builtin:hungry-lamb', projectId: project.id, source: { id: manifest.id, version: manifest.version, author: manifest.author, license: manifest.license, projectSha256: manifest.project, manifestSha256: sourceManifestSha256 }, media }));
  await publishProjectFile(path.join(target, PROJECT_FILENAME), projectText, () => verifyParent(target), true);
  console.log(serialized({ template: target, projectId: project.id, sourceManifestSha256, sourceProjectSha256: manifest.project, projectSha256: sha256(projectText), assets: project.assets.length, components: project.ui.components.length, media: media.length, bytes: size }));
} catch (cause) {
  for (const [file, expected] of [...ownedFiles].reverse()) {
    await verifyParent(path.dirname(file));
    const current = await fs.lstat(file);
    assert.ok(current.isFile() && !current.isSymbolicLink() && stamp(current) === expected, `现场已改变，停止清理：${file}`);
    await fs.unlink(file);
  }
  for (const [directory, expected] of [...ownedDirectories].reverse()) {
    await verifyParent(path.dirname(directory));
    assert.equal(identity(await plainDirectory(directory)), expected, `现场已改变，停止清理：${directory}`);
    await fs.rmdir(directory);
  }
  throw cause;
}
