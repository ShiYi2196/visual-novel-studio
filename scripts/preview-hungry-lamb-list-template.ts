import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { extensionCoverFile } from '../src/core/extension-cover';
import { validateProject } from '../src/core/validate';
import { exportExtension } from '../src/desktop/extension-export';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { hungryLambSelection } from './lib/hungry-lamb-interface';
import { hungryLambAssetLayout } from './lib/hungry-lamb-package-layout';
import { addHungryLambVoiceSettings } from './lib/hungry-lamb-voice-settings-layout';
import { plainDirectory, readPlain, serialized, sha256 } from './lib/game-template-files';

const [output, extra] = process.argv.slice(2);
const evidence = path.resolve('artifacts/list-components-and-templates-2026-12-02');
assert.ok(output && !extra && path.isAbsolute(output) && path.relative(evidence, path.dirname(output)) === '', '用法：preview-hungry-lamb-list-template.ts <本轮证据根下新的独立目录绝对路径>');
const sourceDir = path.resolve('../本机扩展/local.hungry-lamb-interface-1.1.2');
await plainDirectory(sourceDir);
await plainDirectory(evidence);
const sourceManifest = await readPlain(sourceDir, extensionManifestFile, 2 * 1024 * 1024);
const source = await readExtensionFolder(sourceDir);
assert.equal(source.manifest.id, 'local.hungry-lamb-interface');
assert.equal(source.manifest.version, '1.1.2');
const candidate = structuredClone(source.project);
const added = addHungryLambVoiceSettings(candidate);
assert.ok(added.length);
const resolution = candidate.ui.components.find(component => component.id === 'hl_settings_resolution' && component.page === 'preferences');
assert.ok(resolution?.selector && resolution.style?.textColor === '#202020', '缺少饿殍原版窗口分辨率样式。');
const resolutionOptions = { itemTextColor: '#ffffff', itemFontSize: 18 };
Object.assign(resolution.selector, resolutionOptions);
const errors = validateProject(candidate).filter(issue => issue.severity === 'error');
assert.deepEqual(errors, []);
const selection = hungryLambSelection(source.project);
selection.pages.push('voiceSettings');
const { id, name, author, license } = source.manifest;
const description = source.manifest.description.replace('11 张可编辑页面', '12 张可编辑页面') + ' 角色音量页采用原作双列布局，复用可编辑的角色音量列表。';
const metadata = { id, name, author, license, description, version: '1.1.3' };
const coverEntry = extensionCoverFile(source.manifest);
const cover = coverEntry && await readPlain(sourceDir, coverEntry.path, 2 * 1024 * 1024);
if (cover && coverEntry) assert.equal(sha256(cover), coverEntry.sha256);
const readSourceManifest = () => readPlain(sourceDir, extensionManifestFile, 2 * 1024 * 1024);
const unchanged = async () => {
  assert.deepEqual(await readSourceManifest(), sourceManifest);
  assert.equal(sha256(await readPlain(sourceDir, 'project.vns.json', 32 * 1024 * 1024)), source.manifest.project);
};
await fs.mkdir(output);
const candidateDir = await exportExtension(candidate, sourceDir, output, selection, metadata, cover, {
  ...hungryLambAssetLayout(candidate), sourceFileDigests: new Map(source.manifest.files.map(file => [file.path, file.sha256])), beforePublish: unchanged,
});
const result = await readExtensionFolder(candidateDir);
assert.equal(result.manifest.version, metadata.version);
assert.equal(result.project.ui.components.filter(component => component.page === 'voiceSettings').length, added.length);
const exportedSelector = result.project.ui.components.find(component => component.id === resolution.id)?.selector;
assert.equal(exportedSelector?.itemTextColor, resolutionOptions.itemTextColor);
assert.equal(exportedSelector?.itemFontSize, resolutionOptions.itemFontSize);
const manifestDigest = sha256(await readPlain(candidateDir, extensionManifestFile, 2 * 1024 * 1024));
await unchanged();
await fs.writeFile(path.join(output, 'changes.json'), serialized({
  sourceDir, sourceProjectSha256: source.manifest.project, sourceManifestSha256: sha256(sourceManifest),
  candidateDir, candidateVersion: metadata.version, candidateProjectSha256: result.manifest.project, candidateManifestSha256: manifestDigest,
  pages: result.manifest.provides.filter(item => item.kind === 'page').map(item => item.id), addedVoiceParts: added, resolutionOptions, verifiedMediaEntries: result.manifest.files.length,
}), { flag: 'wx' });
console.log(path.join(output, 'changes.json'));
