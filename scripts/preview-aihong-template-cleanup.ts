import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { MAX_PROJECT_BYTES, assertProjectSize } from '../src/desktop/project-disk-revision';
import { aihongImageAliases, organizeAihongTemplate } from './lib/aihong-template-cleanup';
import { addAihongVoiceSettings } from './lib/aihong-voice-settings-layout';
import { migrateAihongCollection } from './lib/aihong-collection-layout';
import { plainDirectory, readPlain, serialized, sha256 } from './lib/game-template-files';

const [sourceFile, evidenceDir, extra] = process.argv.slice(2);
assert.ok(sourceFile && evidenceDir && !extra && path.isAbsolute(sourceFile) && path.isAbsolute(evidenceDir),
  '用法：preview-aihong-template-cleanup.ts <哀鸿模板 project.vns.json 绝对路径> <独立预览目录绝对路径>');
const source = path.resolve(sourceFile), directory = path.dirname(source), output = path.resolve(evidenceDir);
assert.equal(path.basename(source), 'project.vns.json');
const evidenceRoot = path.resolve('artifacts/list-components-and-templates-2026-12-02');
const relative = path.relative(evidenceRoot, output);
assert.ok(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep), '预览目录须位于本轮独立证据根内。');
for (const first of [directory, output]) {
  const other = path.relative(first, first === directory ? output : directory);
  assert.ok(path.isAbsolute(other) || other === '..' || other.startsWith('..' + path.sep), '源模板与预览目录不能重叠。');
}
await plainDirectory(directory);
await plainDirectory(path.dirname(output));
const original = await readPublishedProjectSource(source, file => readPlain(directory, path.basename(file), MAX_PROJECT_BYTES));
const before = projectSchema.parse(original.value);
assert.ok(before.ui.components.some(component => component.id === 'ai_title_background_owner' && component.objectRoot) &&
  before.ui.components.some(component => component.id === 'ai_settings_heading_voice_volume_owner'), '源文件须是已对象化的哀鸿模板。');

const candidateAssets = new Set<string>(aihongImageAliases.flat());
const fingerprints = new Map<string, string>();
for (const asset of before.assets) if (candidateAssets.has(asset.id) && asset.kind === 'image' && /^assets[/\\].+\.png$/iu.test(asset.path) && !asset.externalPath && !asset.externalFiles) {
  fingerprints.set(asset.path, sha256(await readPlain(directory, asset.path)));
}
const { project, summary } = organizeAihongTemplate(before, fingerprints);
const addedVoiceParts = addAihongVoiceSettings(project);
const collectionParts = { gallery: migrateAihongCollection(project, 'gallery'), music: migrateAihongCollection(project, 'music') };
const resolution = project.ui.components.find(component => component.id === 'ai_settings_resolution' && component.page === 'preferences');
assert.ok(resolution?.selector, '缺少哀鸿窗口分辨率选项。');
const resolutionOptions = { itemTextColor: '#ffffff', itemFontSize: 18 };
Object.assign(resolution.selector, resolutionOptions);
const ready = projectSchema.parse(project);
const priorErrors = validateProject(before).filter(issue => issue.severity === 'error');
const errors = validateProject(ready).filter(issue => issue.severity === 'error');
assert.ok(errors.every(error => priorErrors.some(prior => JSON.stringify(prior) === JSON.stringify(error))), `整理后出现新的工程错误：${JSON.stringify(errors)}`);
assert.ok(await original.unchanged(), '源模板在整理期间已变化，请重新生成预览。');
const contents = serialized(ready);
assertProjectSize(Buffer.byteLength(contents));
await fs.mkdir(output);
await fs.writeFile(path.join(output, 'candidate.vns.json'), contents, { flag: 'wx' });
await fs.writeFile(path.join(output, 'changes.json'), serialized({
  source, sourceSha256: sha256(original.bytes), candidateSha256: sha256(contents), summary, addedVoiceParts, collectionParts, resolutionOptions, errors,
}), { flag: 'wx' });
console.log(path.join(output, 'changes.json'));
