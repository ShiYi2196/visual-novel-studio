import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { assetFiles, type Project } from '../src/core/model';
import { legacyTemplateUiCount, type ProjectTemplateInfo } from '../src/core/project-templates';
import { withStoredTextFormat } from '../src/core/project-format';
import { migrateLegacyUiProject } from '../src/core/ui-project-migration';
import { assetSourcePath, parseProject } from '../src/desktop/project-store';
import { TemplateLibrary } from '../src/desktop/template-library';
import { compileProject } from '../src/runtime/compiler';

const args = process.argv.slice(2), apply = args.includes('--apply');
const value = (name: string) => {
  const index = args.indexOf(name);
  assert.ok(index >= 0 && args[index + 1] && !args[index + 1].startsWith('--'), `缺少 ${name}`);
  return args[index + 1];
};
const templateRoot = path.resolve(value('--template-root')), id = value('--template-id') as ProjectTemplateInfo['id'];
const output = path.resolve(value('--output')), workspace = await fs.realpath('.');
assert.ok(output.startsWith(workspace + path.sep), '报告必须位于工作区内。');
await fs.mkdir(output, { recursive: true });
assert.equal(await fs.realpath(output), output, '报告目录不能是外部链接。');
const library = new TemplateLibrary(templateRoot, path.join(workspace, 'resources', 'templates'));
const plan = await library.previewUpgrade(id), { project: original } = plan;
const file = path.join(templateRoot, id === 'aihong' ? 'aihong' : id.startsWith('builtin:') ? 'builtin-' + id.slice(8) : id.slice(5), 'project.vns.json');
assert.deepEqual(library.identify(file), { id });
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const bytes = await fs.readFile(file), before = hash(bytes);
assert.equal(before, plan.revision);
await fs.writeFile(path.join(output, 'original-project.json'), bytes, { flag: 'wx' });
const migrated = migrateLegacyUiProject(original, { scope: 'all', includePageMedia: true, skipUnsupported: false });
assert.equal(legacyTemplateUiCount(migrated.project), 0);
const errors = (project: Project) => compileProject(project).diagnostics.filter(item => item.severity === 'error');
assert.deepEqual(errors(migrated.project), errors(original), '升级产生新的编译错误。');
for (const key of ['id', 'name', 'version', 'width', 'height', 'assets', 'characters', 'variables', 'nodes', 'chapters', 'scenes', 'entryId'] as const) {
  assert.deepEqual(migrated.project[key], original[key], key);
}
const media = [];
for (const asset of original.assets) for (const relative of assetFiles(asset)) {
  const source = assetSourcePath(path.dirname(file), asset, relative);
  const digest = await fs.readFile(source).then(hash).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  media.push({ source, digest });
}
let after = before, backup: string | undefined;
if (apply) {
  await library.upgrade(id, plan.revision);
  backup = file + '.before-ui-objects-' + before + '.json';
  assert.deepEqual(await fs.readFile(backup), bytes);
  const savedBytes = await fs.readFile(file), saved = parseProject(JSON.parse(savedBytes.toString('utf8'))).project;
  assert.equal(legacyTemplateUiCount(saved), 0);
  assert.deepEqual(saved, parseProject(JSON.parse(JSON.stringify(withStoredTextFormat(parseProject(migrated.project).project)))).project);
  for (const item of media) {
    const digest = await fs.readFile(item.source).then(hash).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    assert.equal(digest, item.digest, item.source);
  }
  after = hash(savedBytes);
} else assert.equal(hash(await fs.readFile(file)), before);
const report = { success: true, applied: apply, file, before, after, backup, summary: plan.summary,
  oldControls: [plan.summary.legacyCount, legacyTemplateUiCount(migrated.project)],
  schemaVersion: [original.schemaVersion, migrated.project.schemaVersion], compilerErrors: errors(migrated.project),
  mediaCount: media.length, mediaUnchanged: true, existingMissingMedia: media.filter(item => item.digest === null).map(item => item.source),
  storyAndIdentityUnchanged: true, templateId: id };
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
