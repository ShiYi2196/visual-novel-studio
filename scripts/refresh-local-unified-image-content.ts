import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { assetFiles } from '../src/core/model';
import { assetSourcePath, atomicWrite, parseProject } from '../src/desktop/project-store';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { ExtensionLibraryLocation } from '../src/desktop/extension-library-location';
import { compileProject } from '../src/runtime/compiler';
import { exportHungryLambLocal } from './create-hungry-lamb-extension';
import { hungryLambLocal } from './lib/hungry-lamb-interface';
import { refreshUnifiedImageContent } from './lib/unified-image-content';

const workspace = path.resolve('.');
const userData = path.resolve(process.env.APPDATA!, 'visual-novel-studio');
const templateFile = path.join(userData, 'templates/aihong/project.vns.json');
const packageParent = path.resolve(workspace, '../本机扩展');
const sourceFolder = path.join(packageParent, 'local.hungry-lamb-interface-1.1.1');
const packageFolder = path.join(packageParent, `${hungryLambLocal.id}-${hungryLambLocal.version}`);
const output = path.join(workspace, 'artifacts/unified-ui-image-2026-11-28/local-content');
const apply = process.argv.includes('--apply');
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const absent = async (file: string) => fs.lstat(file).then(() => false, error => { if (error.code === 'ENOENT') return true; throw error; });
assert.equal(await fs.realpath(path.dirname(templateFile)), path.dirname(templateFile));
assert.ok(!(await fs.lstat(templateFile)).isSymbolicLink());
assert.ok(await absent(templateFile + '.autosave'), '模板有恢复稿，停止写入。');
const original = await fs.readFile(templateFile), before = hash(original);
const source = JSON.parse(original.toString('utf8'));
const refreshed = structuredClone(source), changed = refreshUnifiedImageContent(refreshed);
const beforeProject = parseProject(source).project, afterProject = parseProject(refreshed).project;
for (const key of Object.keys(beforeProject).filter(key => key !== 'ui')) {
  assert.deepEqual(afterProject[key as keyof typeof afterProject], beforeProject[key as keyof typeof beforeProject], key);
}
const errors = (project: typeof afterProject) => compileProject(project).diagnostics.filter(issue => issue.severity === 'error');
assert.deepEqual(errors(afterProject), errors(beforeProject));
const media = await Promise.all(beforeProject.assets.flatMap(asset => assetFiles(asset).map(async relative => {
  const file = assetSourcePath(path.dirname(templateFile), asset, relative);
  return { file, hash: hash(await fs.readFile(file)) };
})));
const packageSource = await readExtensionFolder(sourceFolder);
const sourceHashes = await Promise.all(['project.vns.json', 'extension.vns.json'].map(async name => ({ name, hash: hash(await fs.readFile(path.join(sourceFolder, name))) })));
await fs.mkdir(output, { recursive: true });
assert.equal(await fs.realpath(output), output);
const backup = templateFile + '.before-unified-image-' + before + '.json';
let after = before;
if (apply && changed.length) {
  if (await absent(backup)) await fs.writeFile(backup, original, { flag: 'wx' });
  else assert.deepEqual(await fs.readFile(backup), original);
  assert.equal(hash(await fs.readFile(templateFile)), before, '模板在预览后已改变。');
  assert.ok(await absent(templateFile + '.autosave'), '模板出现恢复稿，停止写入。');
  await atomicWrite(templateFile, JSON.stringify(refreshed, null, 2) + '\n', false);
  const saved = await fs.readFile(templateFile);
  assert.deepEqual(JSON.parse(saved.toString('utf8')), refreshed);
  for (const item of media) assert.equal(hash(await fs.readFile(item.file)), item.hash, item.file);
  after = hash(saved);
}
let packageReport: unknown = { source: sourceFolder, sourceVersion: packageSource.manifest.version, target: packageFolder, written: false };
if (apply) {
  if (await absent(packageFolder)) await exportHungryLambLocal(sourceFolder, packageParent, hungryLambLocal.version);
  const created = await readExtensionFolder(packageFolder);
  assert.equal(created.manifest.version, hungryLambLocal.version);
  assert.deepEqual(refreshUnifiedImageContent(structuredClone(created.project)), []);
  assert.deepEqual(errors(created.project), []);
  for (const item of sourceHashes) assert.equal(hash(await fs.readFile(path.join(sourceFolder, item.name))), item.hash);
  const library = new ExtensionLibraryLocation(path.join(userData, 'extension-library.json'), path.join(userData, 'extensions'), path.join(workspace, 'resources/extensions'));
  await library.initialize();
  const manifest = await library.withLibraryWrite(() => library.library.add(path.join(packageFolder, 'extension.vns.json')));
  packageReport = { source: sourceFolder, sourceVersion: packageSource.manifest.version, sourceHashes, sourceUnchanged: true,
    target: packageFolder, version: manifest.version, registered: true, library: library.library.root,
    pages: manifest.provides.filter(item => item.kind === 'page').length, mediaFiles: manifest.files.length, compilerErrors: [] };
}
const report = { status: 'passed', applied: apply, template: { file: templateFile, changed, before, after, backup: changed.length && apply ? backup : undefined,
  mediaReferences: media.length, mediaUnchanged: true, storyAndIdentityUnchanged: true, compilerErrors: errors(afterProject) }, package: packageReport };
await fs.writeFile(path.join(output, apply ? 'applied.json' : 'preview.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
