import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { packageContents, selfContainedPage } from '../src/core/extension-package';
import { managedResourceOrigins, packageResourceOrigins, retainExtensionOrigins, uniqueExtensionOrigins, type ExtensionCreditTargets } from '../src/core/extension-provenance';
import type { ExtensionOrigin, ExtensionPageSlot, InstalledExtension, ManagedExtensionResource } from '../src/core/extension-state';
import { extensionThemeIds, readThemeSetting, type ExtensionThemeSlot } from '../src/core/extension-theme';
import { parseExtensionManifest, planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, effectiveUiComponents, projectSchema, type Project, type UiInstance } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { projectIdentities, projectShape, referenceContext, referenceScopes, rewriteReferences } from '../src/core/project-references';
import { projectGraphs } from '../src/core/project-resources';
import { setStageViewport } from '../src/core/stage-viewport';
import { createUiEventGraph } from '../src/core/ui-logic';
import { parseProject } from '../src/desktop/project-store';
import { adopt, control, expectCandidate, graphOf, install, packageSource, pageProject, restore, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const alpha: ExtensionMetadata = { id: 'author.provenance-alpha', name: '来源甲', version: '1.0.0', author: '甲作者', license: '甲许可' };
const beta: ExtensionMetadata = { id: 'author.provenance-beta', name: '来源乙', version: '1.0.0', author: '乙作者', license: '乙许可' };
const gamma: ExtensionMetadata = { id: 'author.provenance-gamma', name: '来源丙', version: '1.0.0', author: '丙作者', license: '丙许可' };
const saveSelection: ExtensionSelection = { pages: ['save'], blueprints: [] };
const saySelection: ExtensionSelection = { pages: ['say'], blueprints: [] };
const opacitySelection: ExtensionSelection = { pages: [], blueprints: [], themes: ['dialogueOpacity'] };

function originOf(metadata: ExtensionMetadata): ExtensionOrigin {
  const { id, name, version, author, license } = metadata;
  return { id, name, version, author, license };
}

function expectOrigins(actual: readonly ExtensionOrigin[], expected: readonly ExtensionOrigin[]) {
  const ordered = (origins: readonly ExtensionOrigin[]) => origins.map(origin => [origin.id, origin.version, origin.name, origin.author, origin.license])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  assert.deepEqual(ordered(actual), ordered(expected));
}

function builtSource(project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata, hashes: Record<string, string> = {}): ExtensionSource {
  const built = buildExtension(project, selection, metadata, hashes);
  assert.deepEqual(built.problems, []);
  assert.ok(built.project);
  assert.ok(built.manifest);
  const serialized = JSON.stringify(built.project);
  return { manifest: parseExtensionManifest({ ...built.manifest, project: sha256(serialized) }), project: projectSchema.parse(JSON.parse(serialized)) };
}

function nativeWork(): Project {
  const project = createProject('只有接口的原生页');
  project.ui.components = [];
  project.ui.pageInterfaces = { 'ui:save': { version: 1, inputs: [{ id: 'heading', name: '提示', direction: 'input', dataType: 'string', required: false, defaultValue: '存档' }], outputs: [] } };
  return project;
}

function opacityWork(value: number): Project {
  const project = createProject('纯数值主题');
  project.ui.dialogueOpacity = value;
  return project;
}

function recordOf(project: Project, packageId: string): InstalledExtension {
  const record = project.extensions?.installed.find(item => item.id === packageId);
  assert.ok(record, packageId);
  return record;
}

function resourceOf(project: Project, packageId: string, resourceId: string): ManagedExtensionResource {
  const resource = recordOf(project, packageId).resources.find(item => item.id === resourceId);
  assert.ok(resource, resourceId);
  return resource;
}

function pageOrigins(project: Project, slot: ExtensionPageSlot, schemeId = project.ui.activeInstanceId ?? 'base'): ExtensionOrigin[] {
  return packageResourceOrigins(project, { kind: 'page', id: `page_${slot}`, name: slot, slot,
    content: selfContainedPage(project, schemeId === 'base' ? undefined : schemeId, slot) }, schemeId);
}

function themeOrigins(project: Project, slot: ExtensionThemeSlot): ExtensionOrigin[] {
  return packageResourceOrigins(project, { kind: 'theme', id: extensionThemeIds[slot], name: slot, slot, content: readThemeSetting(project.ui, slot) });
}

function creditOrigins(project: Project): ExtensionOrigin[] {
  return uniqueExtensionOrigins(project.extensions?.credits ?? []);
}

function credit(project: Project, origins: ExtensionOrigin[], targets: ExtensionCreditTargets) {
  const state = project.extensions ??= { formatVersion: 2, installed: [], adoptions: [] };
  retainExtensionOrigins(state, origins, targets);
  project.schemaVersion = 9;
}

function detach(project: Project, packageId: string): Project {
  return expectCandidate(planExtension(project, { kind: 'detach', packageId }));
}

function addedScheme(before: Project, after: Project, prefix: string): UiInstance {
  const existing = new Set(before.ui.instances?.map(item => item.id));
  const scheme = after.ui.instances?.find(item => !existing.has(item.id) && item.name.startsWith(prefix));
  assert.ok(scheme, prefix);
  return scheme;
}

function editedNote(project: Project, packageId: string): Project {
  const edited = structuredClone(project);
  const page = resourceOf(edited, packageId, 'page_say');
  assert.equal(page.kind, 'page');
  if (page.kind !== 'page') throw new Error('需要对话页');
  const note = edited.ui.components.find(item => item.id === page.baseline.components[0].id);
  assert.ok(note);
  note.text = '接收方的本地改稿';
  return edited;
}

test('零控件原生页在未采用时不冒充当前页，解除关联后副本独立保留来源', () => {
  const source = builtSource(nativeWork(), saveSelection, alpha);
  const installed = expectCandidate(install(nativeWork(), source));
  expectOrigins(pageOrigins(installed, 'save'), []);
  const kept = detach(installed, alpha.id);
  const copy = addedScheme(installed, kept, '项目副本');
  assert.deepEqual(effectiveUiComponents({ ...kept.ui, activeInstanceId: copy.id }), []);
  expectOrigins(pageOrigins(kept, 'save'), []);
  expectOrigins(pageOrigins(kept, 'save', copy.id), [originOf(alpha)]);
  assert.ok(kept.extensions?.credits?.some(item => item.id === alpha.id && item.resourceIds.length === 0 && item.pages?.some(page => page.schemeId === copy.id && page.slot === 'save')));
});

test('零控件原生页解除关联后仍可分享，包工程同时保留来源作者与本次作者', () => {
  const source = builtSource(nativeWork(), saveSelection, alpha);
  const adopted = adopt(expectCandidate(install(nativeWork(), source)), alpha.id, 'page_save');
  const kept = detach(adopted, alpha.id);
  assert.deepEqual(kept.ui.components, []);
  assert.equal(kept.extensions?.installed.length, 0);
  expectOrigins(pageOrigins(kept, 'save'), [originOf(alpha)]);
  const shared = builtSource(kept, saveSelection, beta);
  expectOrigins(creditOrigins(shared.project), [originOf(alpha), originOf(beta)]);
  assert.ok(shared.project.extensions?.credits?.every(item => item.resourceIds.length === 0 && item.pages?.some(page => page.schemeId === 'base' && page.slot === 'save')));
});

test('同址原生页采用乙时压住甲原稿来源，恢复后甲来源重新出现', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha), second = builtSource(nativeWork(), saveSelection, beta);
  const original = detach(adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save'), alpha.id);
  const installed = expectCandidate(install(original, second));
  const active = adopt(installed, beta.id, 'page_save');
  expectOrigins(pageOrigins(active, 'save'), [originOf(beta)]);
  assert.ok(active.extensions?.credits?.some(item => item.id === alpha.id && item.pages?.some(page => page.schemeId === 'base' && page.slot === 'save')));
  expectOrigins(pageOrigins(restore(active, beta.id, 'page_save'), 'save'), [originOf(alpha)]);
});

test('活动乙页解除关联把甲原稿来源搬到采用前方案，当前页仅保留乙来源', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha), second = builtSource(nativeWork(), saveSelection, beta);
  const original = detach(adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save'), alpha.id);
  const active = adopt(expectCandidate(install(original, second)), beta.id, 'page_save');
  const kept = detach(active, beta.id), before = addedScheme(active, kept, '采用前');
  expectOrigins(pageOrigins(kept, 'save'), [originOf(beta)]);
  expectOrigins(pageOrigins(kept, 'save', before.id), [originOf(alpha)]);
  assert.equal(kept.extensions?.credits?.some(item => item.id === alpha.id && item.pages?.some(page => page.schemeId === 'base' && page.slot === 'save')), false);
  expectOrigins(creditOrigins(builtSource(kept, saveSelection, gamma).project), [originOf(beta), originOf(gamma)]);
  const viewingBefore = { ...kept, ui: { ...kept.ui, activeInstanceId: before.id } };
  expectOrigins(creditOrigins(builtSource(viewingBefore, saveSelection, gamma).project), [originOf(alpha), originOf(gamma)]);
});

test('已删除采用方案的零控件原生页仍分别保留甲原稿和乙副本来源', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha), second = builtSource(nativeWork(), saveSelection, beta);
  const work = nativeWork();
  work.ui.instances = [{ id: 'night_scheme', name: '夜间方案', components: [] }];
  work.ui.activeInstanceId = 'night_scheme';
  const original = detach(adopt(expectCandidate(install(work, first)), alpha.id, 'page_save'), alpha.id);
  const active = adopt(expectCandidate(install(original, second)), beta.id, 'page_save');
  const missing = structuredClone(active);
  missing.ui.instances = missing.ui.instances?.filter(item => item.id !== 'night_scheme');
  delete missing.ui.activeInstanceId;
  const kept = detach(missing, beta.id), before = addedScheme(missing, kept, '采用前'), copy = addedScheme(missing, kept, '项目副本');
  expectOrigins(pageOrigins(kept, 'save', before.id), [originOf(alpha)]);
  expectOrigins(pageOrigins(kept, 'save', copy.id), [originOf(beta)]);
  assert.equal(kept.extensions?.credits?.some(item => item.pages?.some(page => page.schemeId === 'night_scheme')), false);
});

test('无关方案的同槽采用不会遮住基础页原稿来源', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha), second = builtSource(nativeWork(), saveSelection, beta);
  const original = detach(adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save'), alpha.id);
  original.ui.instances = [...(original.ui.instances ?? []), { id: 'other_scheme', name: '另一方案', components: [] }];
  original.ui.activeInstanceId = 'other_scheme';
  const active = adopt(expectCandidate(install(original, second)), beta.id, 'page_save');
  expectOrigins(pageOrigins(active, 'save', 'other_scheme'), [originOf(beta)]);
  expectOrigins(pageOrigins(active, 'save', 'base'), [originOf(alpha)]);
  const viewingBase = { ...active, ui: { ...active.ui, activeInstanceId: undefined } };
  expectOrigins(creditOrigins(builtSource(viewingBase, saveSelection, gamma).project), [originOf(alpha), originOf(gamma)]);
});

test('纯数值主题解除关联后通过主题槽保留来源，未采用内容不占据该槽', () => {
  const source = builtSource(opacityWork(.42), opacitySelection, alpha);
  const installed = expectCandidate(install(createProject(), source));
  const previous = installed.ui.dialogueOpacity;
  const unadopted = detach(installed, alpha.id);
  assert.equal(unadopted.ui.dialogueOpacity, previous);
  assert.equal(unadopted.extensions, undefined);
  const adopted = adopt(installed, alpha.id, extensionThemeIds.dialogueOpacity), kept = detach(adopted, alpha.id);
  assert.equal(kept.ui.dialogueOpacity, .42);
  expectOrigins(themeOrigins(kept, 'dialogueOpacity'), [originOf(alpha)]);
  assert.ok(kept.extensions?.credits?.some(item => item.id === alpha.id && item.resourceIds.length === 0 && item.themes?.includes('dialogueOpacity')));
  expectOrigins(creditOrigins(builtSource(kept, opacitySelection, beta).project), [originOf(alpha), originOf(beta)]);
});

test('数值主题采用乙与恢复保留甲原稿，活动乙解除关联后只有乙占据主题槽', () => {
  const first = builtSource(opacityWork(.42), opacitySelection, alpha), second = builtSource(opacityWork(.68), opacitySelection, beta);
  const original = detach(adopt(expectCandidate(install(createProject(), first)), alpha.id, extensionThemeIds.dialogueOpacity), alpha.id);
  const active = adopt(expectCandidate(install(original, second)), beta.id, extensionThemeIds.dialogueOpacity);
  assert.equal(active.ui.dialogueOpacity, .68);
  expectOrigins(themeOrigins(active, 'dialogueOpacity'), [originOf(beta)]);
  const restored = restore(active, beta.id, extensionThemeIds.dialogueOpacity);
  assert.equal(restored.ui.dialogueOpacity, .42);
  expectOrigins(themeOrigins(restored, 'dialogueOpacity'), [originOf(alpha)]);
  const kept = detach(active, beta.id);
  assert.equal(kept.ui.dialogueOpacity, .68);
  expectOrigins(themeOrigins(kept, 'dialogueOpacity'), [originOf(beta)]);
  assert.equal(kept.extensions?.credits?.some(item => item.id === alpha.id && item.themes?.includes('dialogueOpacity')), false);
});

test('恢复后未采用的主题本地改稿不能通过解除关联丢弃，拒绝操作不改变来源', () => {
  const source = builtSource(opacityWork(.42), opacitySelection, alpha);
  const active = adopt(expectCandidate(install(createProject(), source)), alpha.id, extensionThemeIds.dialogueOpacity);
  active.ui.dialogueOpacity = .77;
  const restored = restore(active, alpha.id, extensionThemeIds.dialogueOpacity), before = structuredClone(restored);
  const refused = planExtension(restored, { kind: 'detach', packageId: alpha.id });
  assert.equal(refused.canApply, false);
  assert.match(refused.problems.join('\n'), /未采用的本地修改/);
  assert.deepEqual(restored, before);
  const theme = resourceOf(restored, alpha.id, extensionThemeIds.dialogueOpacity);
  assert.equal(theme.kind, 'theme');
  if (theme.kind !== 'theme') throw new Error('需要主题资源');
  assert.deepEqual(theme.local, { value: .77 });
});

test('甲到乙到丙多次转分享分别继承页面和数值主题来源，自身来源不重复安装', () => {
  const selection: ExtensionSelection = { pages: ['save'], blueprints: [], themes: ['dialogueOpacity'] };
  const author = nativeWork();
  author.ui.dialogueOpacity = .42;
  const first = builtSource(author, selection, alpha);
  const adoptedFirst = adopt(adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save'), alpha.id, extensionThemeIds.dialogueOpacity);
  const second = builtSource(adoptedFirst, selection, beta);
  const installedSecond = expectCandidate(install(nativeWork(), second));
  for (const resourceId of ['page_save', extensionThemeIds.dialogueOpacity]) expectOrigins(resourceOf(installedSecond, beta.id, resourceId).sources ?? [], [originOf(alpha)]);
  const adoptedSecond = adopt(adopt(installedSecond, beta.id, 'page_save'), beta.id, extensionThemeIds.dialogueOpacity);
  const third = builtSource(adoptedSecond, selection, gamma);
  expectOrigins(creditOrigins(third.project), [originOf(alpha), originOf(beta), originOf(gamma)]);
  const installedThird = expectCandidate(install(nativeWork(), third));
  for (const resourceId of ['page_save', extensionThemeIds.dialogueOpacity]) {
    const resource = resourceOf(installedThird, gamma.id, resourceId);
    expectOrigins(resource.sources ?? [], [originOf(alpha), originOf(beta)]);
    expectOrigins(managedResourceOrigins(recordOf(installedThird, gamma.id), resource), [originOf(alpha), originOf(beta), originOf(gamma)]);
  }
});

test('包工程直接作为普通工程打开再分享也保留乙作者及上游甲作者', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha);
  const work = adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save');
  const second = builtSource(work, saveSelection, beta);
  const opened = parseProject(JSON.parse(JSON.stringify(second.project))).project;
  assert.deepEqual(opened.extensions?.installed, []);
  assert.deepEqual(opened.extensions?.adoptions, []);
  const contents = packageContents({ manifest: second.manifest, project: opened });
  assert.deepEqual(contents.problems, []);
  const page = contents.resources.find(item => item.kind === 'page');
  assert.ok(page);
  expectOrigins(page.sources ?? [], [originOf(alpha), originOf(beta)]);
  const third = builtSource(opened, saveSelection, gamma);
  expectOrigins(creditOrigins(third.project), [originOf(alpha), originOf(beta), originOf(gamma)]);
  const installed = expectCandidate(install(nativeWork(), third));
  expectOrigins(resourceOf(installed, gamma.id, 'page_save').sources ?? [], [originOf(alpha), originOf(beta)]);
});

test('只选择甲的对话页不会携带乙标题页或无关资源的来源', () => {
  const first = builtSource(pageProject(sayControls()), saySelection, alpha);
  const second = builtSource(pageProject([control('beta_title', 'main', 'text', { text: '乙标题' })]), { pages: ['main'], blueprints: [] }, beta);
  let work = adopt(expectCandidate(install(createProject(), first)), alpha.id, 'page_say');
  work = adopt(expectCandidate(install(work, second)), beta.id, 'page_main');
  work.assets.push({ id: 'unused_media', name: '没有选中的音频', kind: 'audio', path: 'assets/unused.ogg' });
  credit(work, [{ ...originOf(beta), id: 'author.unrelated-media' }], { resourceIds: ['unused_media'] });
  const selected = builtSource(work, saySelection, gamma);
  expectOrigins(creditOrigins(selected.project), [originOf(alpha), originOf(gamma)]);
  assert.deepEqual(selected.project.assets, []);
  assert.equal(selected.project.ui.components.some(item => item.page === 'main'), false);
});

test('同包两个独立蓝图的来源按资源编号对应，安装重映射不会交叉污染', () => {
  const work = createProject('两个不同来源的蓝图');
  graphOf(work, 'alpha_module', '甲模块', [{ id: 'alpha_entry', type: 'event' }]);
  graphOf(work, 'beta_module', '乙模块', [{ id: 'beta_entry', type: 'event' }]);
  credit(work, [originOf(alpha)], { resourceIds: ['alpha_module'] });
  credit(work, [originOf(beta)], { resourceIds: ['beta_module'] });
  const source = builtSource(work, { pages: [], blueprints: ['alpha_module', 'beta_module'] }, gamma);
  const installed = expectCandidate(install(createProject(), source));
  const first = resourceOf(installed, gamma.id, 'alpha_module'), second = resourceOf(installed, gamma.id, 'beta_module');
  assert.notEqual(first.projectId, 'alpha_module');
  assert.notEqual(second.projectId, 'beta_module');
  assert.notEqual(first.projectId, second.projectId);
  expectOrigins(first.sources ?? [], [originOf(alpha)]);
  expectOrigins(second.sources ?? [], [originOf(beta)]);
  expectOrigins(managedResourceOrigins(recordOf(installed, gamma.id), first), [originOf(alpha), originOf(gamma)]);
  expectOrigins(managedResourceOrigins(recordOf(installed, gamma.id), second), [originOf(beta), originOf(gamma)]);
  const selected = builtSource(installed, { pages: [], blueprints: [first.projectId] }, beta);
  expectOrigins(creditOrigins(selected.project), [originOf(alpha), originOf(beta), originOf(gamma)]);
  assert.equal(projectGraphs(selected.project).some(item => item.id === second.projectId), false);
});

test('页面使用的甲素材不扩大成乙页面的整页来源，素材资源保留精确来源', () => {
  const work = pageProject([...sayControls(), control('frame_view', 'say', 'image', { assetId: 'frame' })]);
  work.assets = [{ id: 'frame', name: '甲的边框', kind: 'image', path: 'assets/frame.png' }];
  credit(work, [originOf(beta)], { resourceIds: ['note', 'body', 'frame_view'], pages: [{ schemeId: 'base', slot: 'say' }] });
  credit(work, [originOf(alpha)], { resourceIds: ['frame'] });
  const source = builtSource(work, saySelection, gamma, { 'assets/frame.png': sha256('frame') });
  const installed = expectCandidate(install(createProject(), source));
  expectOrigins(resourceOf(installed, gamma.id, 'page_say').sources ?? [], [originOf(beta)]);
  expectOrigins(resourceOf(installed, gamma.id, 'frame').sources ?? [], [originOf(alpha)]);
  const page = resourceOf(installed, gamma.id, 'page_say'), frame = resourceOf(installed, gamma.id, 'frame');
  assert.equal(page.kind, 'page');
  if (page.kind !== 'page') throw new Error('需要对话页');
  assert.equal(page.baseline.components.find(item => item.kind === 'image')?.assetId, frame.projectId);
});

for (const mode of ['当前采用', '恢复后收起'] as const) {
  test(`更新保留${mode}的本地页时冻结旧来源，明确采用新版才更换来源`, () => {
    const laterAlpha = { ...alpha, version: '2.0.0', author: '甲的新作者', license: '甲的新许可' };
    const laterBeta = { ...beta, version: '2.0.0', name: '来源乙新版', author: '乙的新作者', license: '乙的新许可' };
    const firstWork = pageProject(sayControls('旧版正文'));
    credit(firstWork, [originOf(alpha)], { resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] });
    const secondWork = pageProject(sayControls('新版正文'));
    credit(secondWork, [originOf(laterAlpha)], { resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] });
    const first = builtSource(firstWork, saySelection, beta), second = builtSource(secondWork, saySelection, laterBeta);
    const active = editedNote(adopt(expectCandidate(install(createProject(), first)), beta.id, 'page_say'), beta.id);
    const current = mode === '恢复后收起' ? restore(active, beta.id, 'page_say') : active;
    const keeping = expectCandidate(install(current, second)), retained = resourceOf(keeping, beta.id, 'page_say');
    assert.equal(recordOf(keeping, beta.id).version, '2.0.0');
    assert.equal(retained.baselineVersion, '1.0.0');
    expectOrigins(retained.sources ?? [], [originOf(alpha)]);
    expectOrigins(managedResourceOrigins(recordOf(keeping, beta.id), retained), [originOf(alpha), originOf(beta)]);
    const visible = mode === '恢复后收起' ? adopt(keeping, beta.id, 'page_say') : keeping;
    expectOrigins(creditOrigins(builtSource(visible, saySelection, gamma).project), [originOf(alpha), originOf(beta), originOf(gamma)]);
    const replacing = expectCandidate(install(keeping, second, { useIncoming: ['page_say'] })), incoming = resourceOf(replacing, beta.id, 'page_say');
    assert.equal(incoming.projectId, retained.projectId);
    assert.equal(incoming.baselineVersion, '2.0.0');
    expectOrigins(incoming.sources ?? [], [originOf(laterAlpha)]);
    expectOrigins(managedResourceOrigins(recordOf(replacing, beta.id), incoming), [originOf(laterAlpha), originOf(laterBeta)]);
  });
}

test('没有继承快照的旧安装记录保留旧版直接作者，不用新版清单覆盖旧署名', () => {
  const first = packageSource(alpha.id, alpha.version, pageProject(sayControls()), [sayPage('page_say')], alpha);
  const later = { ...alpha, version: '2.0.0', name: '甲新版', author: '甲的新作者', license: '甲的新许可' };
  const second = builtSource(pageProject(sayControls('新版正文')), saySelection, later);
  const active = editedNote(adopt(expectCandidate(install(createProject(), first)), alpha.id, 'page_say'), alpha.id);
  const keeping = expectCandidate(install(active, second)), resource = resourceOf(keeping, alpha.id, 'page_say');
  assert.equal(resource.sources, undefined);
  assert.equal(resource.baselineVersion, '1.0.0');
  expectOrigins(managedResourceOrigins(recordOf(keeping, alpha.id), resource), [originOf(alpha)]);
  expectOrigins(pageOrigins(detach(keeping, alpha.id), 'say'), [originOf(alpha)]);
});

test('同包同版本的冲突许可完整保留，完全相同的来源只记录一次', () => {
  const conflicting = { ...originOf(alpha), license: '另一份许可，必须保留' };
  const work = pageProject(sayControls());
  credit(work, [originOf(alpha), originOf(alpha), conflicting], { resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] });
  expectOrigins(creditOrigins(work), [originOf(alpha), conflicting]);
  const source = builtSource(work, saySelection, beta), installed = expectCandidate(install(createProject(), source));
  expectOrigins(resourceOf(installed, beta.id, 'page_say').sources ?? [], [originOf(alpha), conflicting]);
  const active = adopt(installed, beta.id, 'page_say'), kept = detach(active, beta.id);
  expectOrigins(pageOrigins(kept, 'say'), [originOf(alpha), conflicting, originOf(beta)]);
});

test('与当前清单仅许可不同的同名自身来源不会在安装时被吞掉', () => {
  const prior = { ...originOf(beta), license: '乙的历史许可' };
  const work = pageProject(sayControls());
  credit(work, [prior], { resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }] });
  const source = builtSource(work, saySelection, beta), installed = expectCandidate(install(createProject(), source));
  const resource = resourceOf(installed, beta.id, 'page_say');
  expectOrigins(resource.sources ?? [], [prior]);
  expectOrigins(managedResourceOrigins(recordOf(installed, beta.id), resource), [prior, originOf(beta)]);
});

test('派生页采用独立乙页完整替换祖先甲的原生演出区域时只带乙来源', () => {
  const author = createProject('甲原生演出区域');
  setStageViewport(author, { x: .1, y: .2, width: .6, height: .5, fit: 'contain' });
  const source = builtSource(author, saySelection, alpha), work = createProject('接收作品');
  work.ui.instances = [{ id: 'parent_scheme', name: '父方案', components: [] }];
  work.ui.activeInstanceId = 'parent_scheme';
  const active = adopt(expectCandidate(install(work, source)), alpha.id, 'page_say');
  active.ui.instances!.push({ id: 'child_scheme', name: '独立采用乙页的子方案', baseUiId: 'parent_scheme', components: [] });
  active.ui.activeInstanceId = 'child_scheme';
  const replacement = builtSource(pageProject(sayControls('乙自己的正文')), saySelection, beta);
  const replaced = adopt(expectCandidate(install(active, replacement)), beta.id, 'page_say');
  assert.equal(replaced.ui.instances!.find(item => item.id === 'child_scheme')!.pages!.say!.stageViewport, null);
  expectOrigins(pageOrigins(replaced, 'say'), [originOf(beta)]);
  expectOrigins(creditOrigins(builtSource(replaced, saySelection, gamma).project), [originOf(beta), originOf(gamma)]);
});

test('派生页仍运行祖先页面事件时带走该图的来源，基础页图不会在派生页冒充运行', () => {
  const author = pageProject(sayControls());
  createUiEventGraph(author, 'ui:say', '甲的页面事件');
  const source = builtSource(author, saySelection, alpha), replacement = builtSource(pageProject(sayControls('乙自己的正文')), saySelection, beta);
  for (const scope of ['parent_scheme', 'base'] as const) {
    const work = createProject('事件继承作品');
    if (scope !== 'base') {
      work.ui.instances = [{ id: scope, name: '父方案', components: [] }];
      work.ui.activeInstanceId = scope;
    }
    const active = adopt(expectCandidate(install(work, source)), alpha.id, 'page_say');
    active.ui.instances = [...(active.ui.instances ?? []), { id: 'child_scheme', name: '子方案', ...(scope === 'base' ? {} : { baseUiId: scope }), components: [] }];
    active.ui.activeInstanceId = 'child_scheme';
    const replaced = adopt(expectCandidate(install(active, replacement)), beta.id, 'page_say');
    const draft = draftExtension(replaced, saySelection, gamma);
    assert.deepEqual(draft.problems, []);
    const selected = draft.contents!.resources.find(item => item.kind === 'page');
    assert.ok(selected?.kind === 'page');
    assert.equal((selected.content.logic?.graphs.length ?? 0) > 0, scope !== 'base');
    expectOrigins(selected.sources ?? [], scope === 'base' ? [originOf(beta)] : [originOf(alpha), originOf(beta)]);
  }
});

test('同址来源整页即使换掉全部控件编号仍保留来源，不按相同值推断作者', () => {
  const source = builtSource(pageProject(sayControls()), saySelection, alpha);
  const active = adopt(expectCandidate(install(createProject(), source)), alpha.id, 'page_say');
  active.ui.components = sayControls('完全改过的正文').map(item => ({ ...item, id: `local_${item.id}` }));
  expectOrigins(pageOrigins(active, 'say'), [originOf(alpha)]);
  expectOrigins(creditOrigins(builtSource(active, saySelection, beta).project), [originOf(alpha), originOf(beta)]);
});

test('全工程编号重映射只改变实体和方案地址，来源编号、许可及主题槽保持不变', () => {
  const selection: ExtensionSelection = { pages: ['say'], blueprints: [], themes: ['dialogueOpacity'] };
  const author = pageProject(sayControls());
  author.ui.dialogueOpacity = .42;
  credit(author, [originOf(alpha)], { resourceIds: ['note', 'body'], pages: [{ schemeId: 'base', slot: 'say' }], themes: ['dialogueOpacity'] });
  const source = builtSource(author, selection, beta), work = createProject('重映射作品');
  work.ui.instances = [{ id: 'night_scheme', name: '夜间方案', components: [] }];
  work.ui.activeInstanceId = 'night_scheme';
  const active = adopt(adopt(expectCandidate(install(work, source)), beta.id, 'page_say'), beta.id, extensionThemeIds.dialogueOpacity);
  const kept = detach(active, beta.id), context = referenceContext(projectIdentities(kept), kept.variables);
  const renamed = rewriteReferences(kept, projectShape, found => referenceScopes[found.kind] === 'project' || referenceScopes[found.kind] === 'owner' ? `renamed_${found.id}` : undefined, context);
  assert.equal(projectSchema.safeParse(renamed).success, true);
  expectOrigins(creditOrigins(renamed), creditOrigins(kept));
  for (const item of kept.extensions!.credits!) {
    const moved = renamed.extensions!.credits!.find(candidate => candidate.id === item.id && candidate.license === item.license)!;
    assert.deepEqual(moved.resourceIds, item.resourceIds.map(id => `renamed_${id}`));
    assert.deepEqual(moved.pages, item.pages?.map(page => ({ ...page, schemeId: page.schemeId === 'base' ? 'base' : `renamed_${page.schemeId}` })));
    assert.deepEqual(moved.themes, item.themes);
  }
  expectOrigins(pageOrigins(renamed, 'say'), [originOf(alpha), originOf(beta)]);
  expectOrigins(themeOrigins(renamed, 'dialogueOpacity'), [originOf(alpha), originOf(beta)]);
});

test('来源新字段使用格式九并随普通保存和界面草稿往返，降标格式八被拒绝', () => {
  const first = builtSource(nativeWork(), saveSelection, alpha);
  const active = adopt(expectCandidate(install(nativeWork(), first)), alpha.id, 'page_save');
  const second = builtSource(active, saveSelection, beta), installed = expectCandidate(install(nativeWork(), second));
  assert.equal(second.project.schemaVersion, 9);
  assert.equal(installed.schemaVersion, 9);
  const reopened = parseProject(JSON.parse(JSON.stringify(second.project))).project;
  expectOrigins(creditOrigins(reopened), [originOf(alpha), originOf(beta)]);
  const draft = projectDraftSchema.parse(JSON.parse(JSON.stringify(installed)));
  assert.deepEqual(draft.extensions, installed.extensions);
  assert.throws(() => parseProject({ ...second.project, schemaVersion: 8 }), /需要工程格式 9/);
  assert.equal(projectDraftSchema.safeParse({ ...installed, schemaVersion: 8 }).success, false);
});

test('下级自制页仍继承祖先演出区域时保留来源，显式全屏覆盖后不误带祖先', () => {
  const author = createProject('甲原生演出区域');
  setStageViewport(author, { x: .1, y: .2, width: .6, height: .5, fit: 'contain' });
  const source = builtSource(author, saySelection, alpha), work = createProject('下级自制页作品');
  work.ui.instances = [{ id: 'parent_scheme', name: '父方案', components: [] }];
  work.ui.activeInstanceId = 'parent_scheme';
  const active = adopt(expectCandidate(install(work, source)), alpha.id, 'page_say');
  active.ui.instances!.push({ id: 'child_scheme', name: '自制子方案', baseUiId: 'parent_scheme', components: [control('child_note', 'say', 'text', { text: '自己的正文' }), control('child_body', 'say', 'text', { binding: 'dialogue' })], pages: { say: { layout: 'custom' } } });
  active.ui.activeInstanceId = 'child_scheme';
  expectOrigins(pageOrigins(active, 'say'), [originOf(alpha)]);
  const overridden = structuredClone(active);
  overridden.ui.instances!.find(item => item.id === 'child_scheme')!.pages!.say!.stageViewport = null;
  expectOrigins(pageOrigins(overridden, 'say'), []);
  expectOrigins(pageOrigins(overridden, 'say', 'parent_scheme'), [originOf(alpha)]);
  expectOrigins(creditOrigins(builtSource(overridden, saySelection, gamma).project), [originOf(gamma)]);
  overridden.ui.pageInterfaces = { 'ui:say': { version: 1, inputs: [{ id: 'own_heading', name: '自己的提示', direction: 'input', dataType: 'string', required: false, defaultValue: '' }], outputs: [] } };
  expectOrigins(pageOrigins(overridden, 'say'), []);
  expectOrigins(creditOrigins(builtSource(overridden, saySelection, gamma).project), [originOf(gamma)]);
});

test('独立子页面继续使用祖先带来的输入接口时保留该来源', () => {
  const source = builtSource(nativeWork(), saveSelection, alpha), work = createProject('共用页面接口的作品');
  work.ui.instances = [{ id: 'parent_scheme', name: '父方案', components: [] }];
  work.ui.activeInstanceId = 'parent_scheme';
  const active = adopt(expectCandidate(install(work, source)), alpha.id, 'page_save');
  active.ui.instances!.push({ id: 'child_scheme', name: '自制子方案', baseUiId: 'parent_scheme', components: [control('child_note', 'save', 'text', { text: '自己的存档标题' })], pages: { save: { layout: 'custom' } } });
  active.ui.activeInstanceId = 'child_scheme';
  expectOrigins(pageOrigins(active, 'save'), [originOf(alpha)]);
  expectOrigins(creditOrigins(builtSource(active, saveSelection, gamma).project), [originOf(alpha), originOf(gamma)]);
});

test('删除采用乙的子方案后原生采用前副本显式保留甲来源，恢复移除甲后仍可分享', () => {
  const region = { x: .1, y: .2, width: .6, height: .5, fit: 'contain' as const };
  const firstWork = createProject('甲的原生演出区域'), secondWork = createProject('乙的原生演出区域');
  setStageViewport(firstWork, region);
  setStageViewport(secondWork, { ...region, x: .2, width: .7 });
  const first = builtSource(firstWork, saySelection, alpha), second = builtSource(secondWork, saySelection, beta);
  const work = createProject('保留祖先来源的作品');
  work.ui.instances = [{ id: 'parent_scheme', name: '采用甲的父方案', components: [] }];
  work.ui.activeInstanceId = 'parent_scheme';
  const original = adopt(expectCandidate(install(work, first)), alpha.id, 'page_say');
  original.ui.instances!.push({ id: 'child_scheme', name: '采用乙的子方案', baseUiId: 'parent_scheme', components: [] });
  original.ui.activeInstanceId = 'child_scheme';
  const active = adopt(expectCandidate(install(original, second)), beta.id, 'page_say');
  assert.ok(active.extensions?.credits?.some(item => item.id === alpha.id && item.resourceIds.length === 0 && item.pages?.some(page => page.schemeId === 'child_scheme' && page.slot === 'say')));
  const missing = structuredClone(active);
  missing.ui.instances = missing.ui.instances?.filter(item => item.id !== 'child_scheme');
  delete missing.ui.activeInstanceId;
  const kept = detach(missing, beta.id), before = addedScheme(missing, kept, '采用前');
  assert.ok(kept.extensions?.installed.some(item => item.id === alpha.id));
  assert.deepEqual(selfContainedPage(kept, before.id, 'say').components, []);
  assert.deepEqual(selfContainedPage(kept, before.id, 'say').settings.stageViewport, region);
  assert.ok(kept.extensions?.credits?.some(item => item.id === alpha.id && item.resourceIds.length === 0 && item.pages?.some(page => page.schemeId === before.id && page.slot === 'say')));
  expectOrigins(pageOrigins(kept, 'say', before.id), [originOf(alpha)]);
  const viewingParent = { ...kept, ui: { ...kept.ui, activeInstanceId: 'parent_scheme' } };
  const restored = restore(viewingParent, alpha.id, 'page_say');
  const removed = expectCandidate(planExtension(restored, { kind: 'remove', packageId: alpha.id }));
  assert.equal(removed.extensions?.installed.some(item => item.id === alpha.id), false);
  expectOrigins(pageOrigins(removed, 'say', before.id), [originOf(alpha)]);
  assert.deepEqual(selfContainedPage(removed, before.id, 'say').settings.stageViewport, region);
  const viewingBefore = { ...removed, ui: { ...removed.ui, activeInstanceId: before.id } };
  expectOrigins(creditOrigins(builtSource(viewingBefore, saySelection, gamma).project), [originOf(alpha), originOf(gamma)]);
});
