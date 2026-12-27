import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { projectForExport } from '../src/core/export-assets';
import { retainExtensionOrigins, shippedExtensionOrigins } from '../src/core/extension-provenance';
import type { ExtensionOrigin } from '../src/core/extension-state';
import { extensionThemeIds } from '../src/core/extension-theme';
import { parseExtensionManifest, planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { sampleCredits } from '../src/desktop/godot-release';
import { adopt, expectCandidate, install, pageProject, restore, sayControls, sha256 } from './helpers/extension-packages';

const alpha: ExtensionMetadata = { id: 'author.export-alpha', name: '导出来源甲', version: '1.0.0', author: '甲作者', license: '甲许可' };
const beta: ExtensionMetadata = { id: 'author.export-beta', name: '导出来源乙', version: '1.0.0', author: '乙作者', license: '乙许可' };
const gamma: ExtensionMetadata = { id: 'author.export-gamma', name: '导出来源丙', version: '1.0.0', author: '丙作者', license: '丙许可' };
const saveSelection: ExtensionSelection = { pages: ['save'], blueprints: [] };
const saySelection: ExtensionSelection = { pages: ['say'], blueprints: [] };
const opacitySelection: ExtensionSelection = { pages: [], blueprints: [], themes: ['dialogueOpacity'] };

function originOf(metadata: ExtensionMetadata): ExtensionOrigin {
  const { id, name, version, author, license } = metadata;
  return { id, name, version, author, license };
}

function builtSource(project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata): ExtensionSource {
  const built = buildExtension(project, selection, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project);
  assert.ok(built.manifest);
  const serialized = JSON.stringify(built.project);
  return { manifest: parseExtensionManifest({ ...built.manifest, project: sha256(serialized) }), project: projectSchema.parse(JSON.parse(serialized)) };
}

function nativeWork(): Project {
  const project = createProject('原生页导出作品');
  project.ui.pageInterfaces = { 'ui:save': { version: 1, inputs: [{ id: 'heading', name: '提示', direction: 'input', dataType: 'string', required: false, defaultValue: '存档' }], outputs: [] } };
  return project;
}

function opacityWork(value: number): Project {
  const project = createProject('数值主题导出作品');
  project.ui.dialogueOpacity = value;
  return project;
}

function detach(project: Project, packageId: string): Project {
  return expectCandidate(planExtension(project, { kind: 'detach', packageId }));
}

function expectCredits(project: Project, expected: ExtensionOrigin[]) {
  const text = sampleCredits(project);
  const names = text.split('\n').filter(line => line.startsWith('来源包：')).map(line => line.slice('来源包：'.length)).sort();
  assert.deepEqual(names, expected.map(origin => origin.id).sort());
  for (const origin of expected) {
    assert.ok(text.includes(`## ${origin.name} ${origin.version}\n\n来源包：${origin.id}\n作者：${origin.author}\n许可：${origin.license}`), text);
  }
  const ordered = (origins: ExtensionOrigin[]) => origins.map(origin => [origin.id, origin.version, origin.name, origin.author, origin.license]).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  assert.deepEqual(ordered(shippedExtensionOrigins(project)), ordered(expected));
}

test('SAMPLE-CREDITS保留零控件原生页与纯数值主题的包作者并只列一次', () => {
  const author = nativeWork();
  author.ui.dialogueOpacity = .42;
  const source = builtSource(author, { pages: ['save'], blueprints: [], themes: ['dialogueOpacity'] }, alpha);
  assert.deepEqual(source.project.ui.components, []);
  assert.deepEqual(source.project.assets, []);
  assert.ok(source.project.extensions?.credits?.every(item => item.resourceIds.length === 0));
  expectCredits(source.project, [originOf(alpha)]);
});

test('SAMPLE-CREDITS只在零控件原生页实际采用时列来源，恢复或停用后不列', () => {
  const source = builtSource(nativeWork(), saveSelection, alpha), installed = expectCandidate(install(nativeWork(), source));
  expectCredits(installed, []);
  const active = adopt(installed, alpha.id, 'page_save');
  expectCredits(active, [originOf(alpha)]);
  expectCredits(restore(active, alpha.id, 'page_save'), []);
  const disabled = structuredClone(active);
  disabled.ui.disabledPages = ['save'];
  expectCredits(disabled, []);
});

test('SAMPLE-CREDITS采用乙页压住甲原稿，解除关联后的采用前方案仍署甲', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha), second = builtSource(nativeWork(), saveSelection, beta);
  const original = detach(adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save'), alpha.id);
  const active = adopt(expectCandidate(install(original, second)), beta.id, 'page_save');
  expectCredits(active, [originOf(beta)]);
  expectCredits(restore(active, beta.id, 'page_save'), [originOf(alpha)]);
  const existing = new Set(active.ui.instances?.map(item => item.id)), kept = detach(active, beta.id);
  const before = kept.ui.instances?.find(item => !existing.has(item.id) && item.name.startsWith('采用前'));
  assert.ok(before);
  expectCredits(kept, [originOf(beta)]);
  expectCredits({ ...kept, ui: { ...kept.ui, activeInstanceId: before.id } }, [originOf(alpha)]);
});

test('SAMPLE-CREDITS数值主题按采用与恢复换来源，未采用主题不制造署名', () => {
  const first = builtSource(opacityWork(.42), opacitySelection, alpha), second = builtSource(opacityWork(.68), opacitySelection, beta);
  const installed = expectCandidate(install(createProject(), first));
  expectCredits(installed, []);
  const original = detach(adopt(installed, alpha.id, extensionThemeIds.dialogueOpacity), alpha.id);
  expectCredits(original, [originOf(alpha)]);
  const active = adopt(expectCandidate(install(original, second)), beta.id, extensionThemeIds.dialogueOpacity);
  expectCredits(active, [originOf(beta)]);
  expectCredits(restore(active, beta.id, extensionThemeIds.dialogueOpacity), [originOf(alpha)]);
  expectCredits(detach(active, beta.id), [originOf(beta)]);
});

test('SAMPLE-CREDITS同槽无关方案的采用不会替基础原稿署名', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha), second = builtSource(nativeWork(), saveSelection, beta);
  const original = detach(adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save'), alpha.id);
  original.ui.instances = [...(original.ui.instances ?? []), { id: 'other_scheme', name: '另一方案', components: [] }];
  original.ui.activeInstanceId = 'other_scheme';
  const active = adopt(expectCandidate(install(original, second)), beta.id, 'page_save');
  expectCredits(active, [originOf(beta)]);
  expectCredits({ ...active, ui: { ...active.ui, activeInstanceId: undefined } }, [originOf(alpha)]);
});

test('SAMPLE-CREDITS多层转分享列出所有真实作者且不列无关来源', () => {
  const first = builtSource(pageProject(sayControls()), saySelection, alpha);
  const second = builtSource(adopt(expectCandidate(install(createProject(), first)), alpha.id, 'page_say'), saySelection, beta);
  const third = builtSource(second.project, saySelection, gamma);
  const active = adopt(expectCandidate(install(createProject(), third)), gamma.id, 'page_say');
  const unrelated = { ...originOf(alpha), id: 'author.not-shipped', name: '无关内容', author: '不应列出的作者' };
  retainExtensionOrigins(active.extensions!, [unrelated], { resourceIds: ['missing_media'], pages: [{ schemeId: 'unused_scheme', slot: 'save' }] });
  expectCredits(active, [originOf(alpha), originOf(beta), originOf(gamma)]);
  assert.equal(sampleCredits(active).includes(unrelated.author), false);
});

test('SAMPLE-CREDITS旧版本地页保留旧作者与上游许可，接受新版后才改署名', () => {
  const firstWork = pageProject(sayControls('旧版正文'));
  firstWork.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ ...originOf(alpha), resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] }] };
  firstWork.schemaVersion = 9;
  const laterAlpha = { ...alpha, version: '2.0.0', author: '甲新版作者', license: '甲新版许可' }, laterBeta = { ...beta, version: '2.0.0', name: '乙新版', author: '乙新版作者', license: '乙新版许可' };
  const secondWork = pageProject(sayControls('新版正文'));
  secondWork.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ ...originOf(laterAlpha), resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] }] };
  secondWork.schemaVersion = 9;
  const first = builtSource(firstWork, saySelection, beta), second = builtSource(secondWork, saySelection, laterBeta);
  const active = adopt(expectCandidate(install(createProject(), first)), beta.id, 'page_say');
  active.ui.components[0].text = '本地改稿';
  const keeping = expectCandidate(install(active, second));
  expectCredits(keeping, [originOf(alpha), originOf(beta)]);
  assert.equal(sampleCredits(keeping).includes(laterAlpha.author), false);
  expectCredits(expectCandidate(install(keeping, second, { useIncoming: ['page_say'] })), [originOf(laterAlpha), originOf(laterBeta)]);
});

test('SAMPLE-CREDITS同包同版本冲突许可均展示，重复相同来源只展示一次', () => {
  const original = originOf(alpha), conflicting = { ...original, license: '同包另一许可，不能被覆盖' };
  const work = pageProject(sayControls());
  work.extensions = { formatVersion: 2, installed: [], adoptions: [] };
  retainExtensionOrigins(work.extensions, [original, original, conflicting], { resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] });
  work.schemaVersion = 9;
  const source = builtSource(work, saySelection, beta), active = adopt(expectCandidate(install(createProject(), source)), beta.id, 'page_say');
  expectCredits(active, [original, conflicting, originOf(beta)]);
});

test('SAMPLE-CREDITS发行裁剪后的未使用音频不会仅因历史署名被带入', () => {
  const project = createProject('只导出实际素材');
  project.assets = [{ id: 'unused_audio', name: '未使用的音频', kind: 'audio', path: 'assets/unused.ogg' }];
  project.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ ...originOf(alpha), resourceIds: ['unused_audio'] }] };
  project.schemaVersion = 4;
  const exported = projectForExport(project);
  assert.deepEqual(exported.assets, []);
  expectCredits(exported, []);
  assert.deepEqual(project.assets.map(item => item.id), ['unused_audio']);
});
