import assert from 'node:assert/strict';
import test from 'node:test';
import { availableEditorPages, editorPagePresets, findEditorPageForPreset, removeEditorPage, saveEditorPage, type EditorPage } from '../src/core/editor-pages';
import { editorPageSchema } from '../src/core/editor-page-schema';
import { buildExtension } from '../src/core/extension-authoring';
import { developmentSettingsFromSource } from '../src/core/extension-development';
import { packageContents } from '../src/core/extension-package';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { removeGamePreset, saveGamePreset } from '../src/core/game-presets';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { editorPageProjectFormat, pageAndBindingFormat } from '../src/core/project-format';
import { projectReferences } from '../src/core/project-references';
import { joinResourceAssetDocuments, splitResourceAssetDocuments } from '../src/core/resource-asset-document';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { canRemoveContent, canRenameContent, createContentFolder, moveContent, projectContent, removeContentSelection, renameContent } from '../src/core/content-browser';
import { contentPackageCatalog, packageFolderTrail, packageItemFolders, queryContentPackages } from '../src/core/content-packages';
import { checkedContentWindowEdit, deletedContentWindowKeys, prepareContentWindowEdit } from '../src/core/content-window';
import { mutateProject } from '../src/core/project-mutation';
import { expectCandidate, pageGraphOf, sha256 } from './helpers/extension-packages';

const metadata = { id: 'tests.editing-page', name: '调查编辑扩展', version: '1.0.0', author: '作者', license: '允许使用' };
const editorPage: EditorPage = { id: 'case_workspace', name: '调查档案', description: '编写调查记录', kind: 'gamePresets', presetIds: ['case_template'] };
const template = { id: 'case_template', name: '调查模板', pageId: 'case_game', inputs: { cover: 'case_cover' } };
const build = (project: Project, version = metadata.version) => {
  const result = buildExtension(project, { pages: [], blueprints: [], editorPages: [editorPage.id] }, { ...metadata, version }, { 'assets/case.png': sha256('case') });
  assert.deepEqual(result.problems, []);
  assert.ok(result.project && result.manifest);
  return { project: result.project, manifest: { ...result.manifest, project: sha256(JSON.stringify(result.project)) } };
};

function author() {
  const project = createProject('编辑页测试');
  project.assets.push({ id: 'case_cover', name: '调查插画', kind: 'image', path: 'assets/case.png' });
  project.ui.customPages.push({ id: 'case_game', name: '调查游戏页', modal: true, components: [] });
  project.ui.pageInterfaces = { case_game: { version: 1, inputs: [{ id: 'cover', name: '封面', direction: 'input', dataType: 'asset', required: true }], outputs: [] } };
  pageGraphOf(project, 'case_logic', '调查游戏逻辑', [], [], 'case_game');
  saveGamePreset(project, template);
  return project;
}

test('具名编辑页只接受声明式配置，实际使用时才需要工程格式 35', () => {
  const project = author(), previousFormat = pageAndBindingFormat(project);
  assert.equal(project.schemaVersion, previousFormat);
  assert.equal(pageAndBindingFormat({ ...project, editorPages: [] }), previousFormat);
  for (const value of [{ ...editorPage, kind: 'script' }, { ...editorPage, script: 'alert(1)' }, { ...editorPage, presetIds: [] }, { ...editorPage, presetIds: ['case_template', 'case_template'] }]) {
    assert.equal(editorPageSchema.safeParse(value).success, false);
  }
  assert.throws(() => saveEditorPage(project, { ...editorPage, presetIds: ['missing_template'] }), /不存在/);
  assert.throws(() => saveEditorPage(project, { ...editorPage, id: template.id }), /标识.*重复/);
  assert.deepEqual(availableEditorPages(project), []);
  saveEditorPage(project, editorPage);
  assert.equal(project.schemaVersion, editorPageProjectFormat);
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 34 }).success, false);
  assert.equal(projectSchema.safeParse({ ...project, editorPages: [editorPage, editorPage] }).success, false);
});

test('工作区按模板顺序列出预设并追加归属实例，删除保护双向引用', () => {
  const project = author(), preferred = { ...editorPage, id: 'case_favorites', name: '精选档案' };
  saveEditorPage(project, editorPage);
  saveEditorPage(project, preferred);
  saveGamePreset(project, { ...template, editorPageId: preferred.id });
  const instance = { ...template, id: 'case_local', name: '本地调查', editorPageId: preferred.id };
  saveGamePreset(project, instance);
  assert.deepEqual(editorPagePresets(project, preferred.id).map(preset => preset.id), [template.id, instance.id]);
  assert.equal(findEditorPageForPreset(project, template.id)?.id, preferred.id);
  assert.equal(findEditorPageForPreset(project, instance.id)?.id, preferred.id);
  assert.throws(() => removeEditorPage(project, preferred.id), /解除归属/);
  assert.throws(() => removeGamePreset(project, template.id), /编辑页.*引用/);
  assert.throws(() => saveGamePreset(project, { ...instance, editorPageId: 'missing_workspace' }), /编辑页.*不存在/);
  assert.ok(projectReferences(project).some(ref => ref.role === 'use' && ref.kind === 'editorPage' && ref.id === preferred.id && ref.path[0] === 'gamePresets'));
  assert.ok(projectReferences(project).some(ref => ref.role === 'use' && ref.kind === 'gamePreset' && ref.id === template.id && ref.path[0] === 'editorPages'));
  removeGamePreset(project, instance.id);
  saveGamePreset(project, template);
  removeEditorPage(project, preferred.id);
  assert.equal(findEditorPageForPreset(project, template.id)?.id, editorPage.id);
});

test('只选编辑页时打包完整模板和依赖，安装与更新保留映射并保护本地实例', () => {
  const project = author();
  saveEditorPage(project, editorPage);
  saveGamePreset(project, { ...template, editorPageId: editorPage.id });
  saveGamePreset(project, { ...template, id: 'unshared_instance', name: '作品本地实例', editorPageId: editorPage.id });
  const source = build(project), contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(source.manifest.provides.map(item => item.kind), ['editorPage']);
  assert.deepEqual(contents.resources.map(item => item.kind).sort(), ['asset', 'editorPage', 'gamePage', 'gamePreset']);
  assert.deepEqual(source.project.blueprints.filter(graph => graph.uiPageId === template.pageId).map(graph => graph.id), ['case_logic']);
  assert.deepEqual(developmentSettingsFromSource(source)?.selection.editorPages, [editorPage.id]);
  const install = { kind: 'install', packageId: metadata.id } as const;
  const installed = expectCandidate(planExtension(createProject(), install, source));
  const ids = installed.extensions!.installed[0].idMap, installedPage = installed.editorPages![0], installedTemplate = installed.gamePresets![0];
  assert.equal(installedPage.id, ids[editorPage.id]);
  assert.deepEqual(installedPage.presetIds, [ids[template.id]]);
  assert.equal(installedTemplate.editorPageId, installedPage.id);
  assert.equal(installedTemplate.pageId, ids[template.pageId]);
  assert.equal(installedTemplate.inputs!.cover, ids.case_cover);
  assert.equal(extensionResourceModified(installed, metadata.id, editorPage.id), false);
  assert.throws(() => saveEditorPage(installed, { ...installedPage, name: '试图修改' }), /扩展提供/);
  assert.throws(() => saveGamePreset(installed, { ...installedTemplate, name: '试图修改' }), /扩展提供/);
  const removed = expectCandidate(planExtension(installed, { kind: 'remove', packageId: metadata.id }));
  assert.equal(removed.editorPages, undefined);
  assert.equal(removed.gamePresets, undefined);
  const reversed = structuredClone(installed);
  reversed.extensions!.installed[0].resources.reverse();
  const reversedRemoval = expectCandidate(planExtension(reversed, { kind: 'remove', packageId: metadata.id }));
  assert.deepEqual(reversedRemoval, removed);

  saveGamePreset(installed, { ...installedTemplate, id: 'local_instance', name: '可编辑的本地调查' });
  saveEditorPage(project, { ...editorPage, name: '新版档案' });
  const updated = expectCandidate(planExtension(installed, install, build(project, '1.1.0')));
  assert.equal(updated.editorPages![0].id, installedPage.id);
  assert.equal(updated.editorPages![0].name, '新版档案');
  assert.deepEqual(editorPagePresets(updated, installedPage.id).map(preset => preset.id), [installedTemplate.id, 'local_instance']);
  const before = structuredClone(updated), blocked = planExtension(updated, { kind: 'remove', packageId: metadata.id });
  assert.equal(blocked.canApply, false);
  assert.match(blocked.problems.join(), /仍归属/);
  assert.deepEqual(updated, before);
  const detached = expectCandidate(planExtension(updated, { kind: 'detach', packageId: metadata.id }));
  assert.deepEqual(detached.editorPages, updated.editorPages);
  assert.ok(detached.extensions?.credits?.some(credit => credit.id === metadata.id && credit.resourceIds.includes(installedPage.id)));
  saveEditorPage(detached, { ...detached.editorPages![0], name: '解除关联后可编辑' });
});

test('编辑页资源文档拆分合并和跨作品资源分享保留引用', () => {
  const project = author();
  saveEditorPage(project, editorPage);
  saveGamePreset(project, { ...template, editorPageId: editorPage.id });
  const key = 'editorPage:' + editorPage.id;
  const split = splitResourceAssetDocuments(project);
  assert.deepEqual(split.order.editorPages, [key]);
  assert.equal(split.entries.get(key)?.document.type, 'editorPage');
  assert.deepEqual(split.project.editorPages, []);
  const joined = joinResourceAssetDocuments({ ...split, documents: [...split.entries.values()].map(entry => entry.document) });
  assert.deepEqual(joined.editorPages, project.editorPages);
  assert.deepEqual(joined.gamePresets, project.gamePresets);
  const share = planResourceShare(project, [key]);
  assert.deepEqual(share.problems, []);
  assert.ok(share.data);
  const imported = mergeResourceShare(createProject(), share.data);
  const page = imported.project.editorPages![0], preset = imported.project.gamePresets![0];
  assert.notEqual(page.id, editorPage.id);
  assert.notEqual(preset.id, template.id);
  assert.deepEqual(imported.keys, ['editorPage:' + page.id]);
  assert.deepEqual(page.presetIds, [preset.id]);
  assert.equal(preset.editorPageId, page.id);
  assert.equal(preset.inputs!.cover, imported.project.assets[0].id);
});

test('旧版单玩法扩展升级为具名编辑页时保留已安装的模板及游戏页面编号', () => {
  const project = author();
  const release = buildExtension(project, { pages: [], blueprints: [], gamePresets: [template.id] }, metadata, { 'assets/case.png': sha256('case') });
  assert.deepEqual(release.problems, []);
  assert.ok(release.project && release.manifest);
  const install = { kind: 'install', packageId: metadata.id } as const;
  const old = expectCandidate(planExtension(createProject(), install, { project: release.project, manifest: { ...release.manifest, project: sha256(JSON.stringify(release.project)) } }));
  assert.equal(old.editorPages, undefined);
  saveEditorPage(project, editorPage);
  const next = expectCandidate(planExtension(old, install, build(project, '1.1.0')));
  assert.equal(next.schemaVersion, editorPageProjectFormat);
  assert.deepEqual(next.gamePresets, old.gamePresets);
  assert.deepEqual(next.editorPages![0].presetIds, [old.gamePresets![0].id]);
  assert.deepEqual(next.extensions!.installed[0].manifest.provides.map(item => item.kind), ['editorPage']);
});

test('资源管理器列出本地编辑页、重命名和归档，删除时保留模板并保护归属实例', () => {
  const project = author();
  saveEditorPage(project, editorPage);
  const key = 'editorPage:' + editorPage.id;
  const root = queryContentPackages(project, projectContent(project), { kinds: ['editorPage'], query: '', scope: 'folder', source: 'project' });
  assert.deepEqual(root.visible.map(item => item.key), [key]);
  const { patches } = prepareContentWindowEdit(project, draft => renameContent(draft, root.visible[0], '周目调查档案'));
  const renamed = mutateProject(project, checkedContentWindowEdit(project, patches));
  assert.equal(renamed.editorPages![0].name, '周目调查档案');
  assert.deepEqual(renamed.editorPages![0].presetIds, editorPage.presetIds);
  assert.throws(() => checkedContentWindowEdit(project, [{ op: 'replace', path: ['editorPages', 0, 'presetIds'], value: [] }]), /不能修改/);
  const folderId = createContentFolder(renamed, '调查资料')!;
  assert.equal(moveContent(renamed, [key], folderId), 1);
  assert.equal(splitResourceAssetDocuments(renamed).entries.get(key)?.folderId, folderId);
  saveGamePreset(renamed, { ...template, editorPageId: editorPage.id });
  const before = structuredClone(renamed);
  assert.throws(() => removeContentSelection(renamed, ['folder:' + folderId]), /解除归属/);
  assert.deepEqual(renamed, before);
  saveGamePreset(renamed, template);
  const { next } = prepareContentWindowEdit(renamed, draft => { removeContentSelection(draft, ['folder:' + folderId]); });
  assert.deepEqual(deletedContentWindowKeys(renamed, next), [key, 'folder:' + folderId]);
  assert.equal(next.editorPages, undefined);
  assert.deepEqual(next.gamePresets, renamed.gamePresets);
});

test('资源管理器归类扩展编辑页，保留文件定位与分享，解除关联后可删除有署名的编辑页', () => {
  const project = author();
  saveEditorPage(project, editorPage);
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: metadata.id }, build(project)));
  const page = installed.editorPages![0], key = 'editorPage:' + page.id;
  const catalog = contentPackageCatalog(installed), entry = catalog.packages[0], item = entry.items.find(resource => resource.key === key)!;
  assert.equal(item.kind, 'editorPage');
  assert.deepEqual(catalog.sources.get(key)?.map(record => record.id), [metadata.id]);
  assert.deepEqual(packageItemFolders(entry, key).map(id => packageFolderTrail(entry, id).map(folder => folder.name)), [['编辑页']]);
  assert.equal(canRenameContent(item), false);
  assert.equal(canRemoveContent(item), false);
  assert.throws(() => checkedContentWindowEdit(installed, [{ op: 'replace', path: ['editorPages', 0, 'name'], value: '试图改名' }]), /不可重命名/);
  assert.equal(splitResourceAssetDocuments(installed).entries.get(key)?.document.type, 'editorPage');
  const share = planResourceShare(installed, [key]);
  assert.deepEqual(share.problems, []);
  assert.ok(share.data?.origins?.some(item => item.origin.id === metadata.id && item.keys.includes(key)));
  const detached = expectCandidate(planExtension(installed, { kind: 'detach', packageId: metadata.id }));
  assert.equal(removeContentSelection(detached, [key]), 1);
  assert.equal(detached.editorPages, undefined);
  assert.deepEqual(detached.gamePresets, installed.gamePresets);
});
