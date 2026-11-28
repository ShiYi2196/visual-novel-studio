import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension, extensionSelectionSchema } from '../src/core/extension-authoring';
import { packageContents, placePackage } from '../src/core/extension-package';
import { extensionManifestSchema, projectExtensionsSchema, type InstalledExtension } from '../src/core/extension-state';
import { extensionThemeSlots, isMediaThemeSlot, readThemeSetting, writeThemeSetting, type ExtensionThemeSlot } from '../src/core/extension-theme';
import { createProject, type Project } from '../src/core/model';
import { control, pageProject, sha256 } from './helpers/extension-packages';

const metadata = { id: 'book.theme', name: '渡口外观', version: '1.0.0', author: '作者', license: '测试使用' };
const themeSelection = (themes: readonly ExtensionThemeSlot[]) => ({ pages: [], blueprints: [], themes: [...themes] });
const hashes = { 'assets/music.ogg': sha256('music'), 'assets/arrow.png': sha256('arrow') };
const mediaSlots = extensionThemeSlots.filter(isMediaThemeSlot);

function author() {
  const project = pageProject([control('frame', 'main', 'image', { assetId: 'arrow' })]);
  project.assets = [
    { id: 'music', name: '标题曲', kind: 'audio', path: 'assets/music.ogg', sourcePath: 'D:/private/music.ogg' },
    { id: 'arrow', name: '继续箭头', kind: 'image', path: 'assets/arrow.png', width: 30, height: 20 },
    { id: 'other', name: '仅本机', kind: 'image', path: 'assets/private.png' },
  ];
  Object.assign(project.ui, { menuMusicId: 'music', menuMusicFade: 0, continueIndicatorId: 'arrow', continueIndicatorWidth: 42,
    dialogueHeight: .394, disabledPages: ['save'], menuShortcutPage: 'preferences', menuBackgroundId: 'other' });
  return project;
}

function packaged(themes: readonly ExtensionThemeSlot[] = mediaSlots) {
  const work = author(), before = structuredClone(work);
  const built = buildExtension(work, themeSelection(themes), metadata, hashes);
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest); assert.deepEqual(work, before);
  return { manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) }, project: built.project };
}

function installedRecord(): InstalledExtension {
  const source = packaged(), { manifest } = source, contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  const idMap: Record<string, string> = {};
  const placed = placePackage(source, contents, { idFor: id => idMap[id] ??= 'recipient_' + id, variables: new Map() });
  return { id: manifest.id, name: manifest.name, version: manifest.version, manifest, idMap, bindings: {}, resources: placed.map(resource => ({ ...resource, baselineVersion: manifest.version })) };
}

test('基础主题两项可分别制包：保留真实数值和来源映射，不附带方案、菜单行为或其他作品素材', () => {
  for (const slot of mediaSlots) {
    const source = packaged([slot]), music = slot === 'menuMusic', assetId = music ? 'music' : 'arrow';
    assert.deepEqual(source.manifest.provides, [{ kind: 'theme', id: music ? 'theme_menu_music' : 'theme_continue_indicator', name: music ? '标题音乐' : '对白继续图标', slot }]);
    assert.deepEqual(source.manifest.bindings, []); assert.equal(source.manifest.files.length, 1);
    assert.deepEqual(source.project.assets.map(asset => asset.id), [assetId]); assert.equal(source.project.assets[0].sourcePath, undefined);
    assert.deepEqual(readThemeSetting(source.project.ui, slot), { assetId, value: music ? 0 : 42 });
    assert.deepEqual(readThemeSetting(source.project.ui, music ? 'continueIndicator' : 'menuMusic'), {});
    const base = createProject().ui, remaining = structuredClone(source.project.ui);
    writeThemeSetting(remaining, slot, {}); assert.deepEqual(remaining, base);
  }
  const record = installedRecord();
  for (const theme of record.resources.filter(resource => resource.kind === 'theme')) {
    const original = theme.slot === 'menuMusic' ? 'music' : 'arrow';
    assert.equal(theme.baseline.assetId, record.idMap[original]);
    assert.ok(record.resources.some(resource => resource.kind === 'asset' && resource.projectId === theme.baseline.assetId));
  }
});

test('基础主题不取当前方案覆盖；混合分享时复用页面已经用到的图，未写宽度不变成固定宽度', () => {
  const project = author(); delete project.ui.continueIndicatorWidth;
  project.ui.instances = [{ id: 'night', name: '夜间', components: [], parameters: { continueIndicatorId: 'other' } }];
  project.ui.activeInstanceId = 'night';
  const built = buildExtension(project, { pages: ['main'], blueprints: [], themes: ['continueIndicator'] }, metadata, hashes);
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
  assert.deepEqual(built.manifest.provides.map(item => item.kind), ['page', 'theme']);
  assert.deepEqual(readThemeSetting(built.project.ui, 'continueIndicator'), { assetId: 'arrow' });
  assert.deepEqual(built.project.assets.map(asset => asset.id), ['arrow']); assert.equal(built.manifest.files.length, 1);
  const work = structuredClone(project.ui), snapshot = readThemeSetting(work, 'menuMusic');
  writeThemeSetting(work, 'menuMusic', {}); writeThemeSetting(work, 'menuMusic', snapshot);
  assert.deepEqual(work, project.ui);
});

test('主题来源、类型和数值不正确时制作与读取都给出原因', () => {
  const refused = (slot: ExtensionThemeSlot, change: (project: Project) => void) => {
    const project = author(); change(project);
    return draftExtension(project, themeSelection([slot]), metadata).problems.join('；');
  };
  assert.match(refused('menuMusic', project => { delete project.ui.menuMusicId; }), /未设置标题音乐/);
  assert.match(refused('menuMusic', project => { project.ui.menuMusicId = 'missing'; }), /不存在/);
  assert.match(refused('menuMusic', project => { project.ui.menuMusicId = 'arrow'; }), /需要音频/);
  assert.match(refused('continueIndicator', project => { project.assets[1].path = 'assets/caption.ogg'; }), /需要图片/);
  assert.match(refused('continueIndicator', project => { project.ui.continueIndicatorWidth = 0; }), /宽度必须是正数/);
  assert.match(refused('menuMusic', project => { project.ui.menuMusicFade = -1; }), /淡入时间必须是非负数/);
  assert.equal(extensionSelectionSchema.safeParse(themeSelection(['menuMusic', 'menuMusic'])).success, false);
  const imported = packaged(['menuMusic']); imported.project.assets[0].kind = 'image';
  assert.match(packageContents(imported).problems.join('；'), /需要音频/);
  const record = installedRecord(), theme = record.resources.find(resource => resource.kind === 'theme' && resource.slot === 'menuMusic');
  assert.ok(theme?.kind === 'theme'); theme.previous = {};
  const linked = author(); linked.extensions = { formatVersion: 2, adoptions: [], installed: [record] };
  const shared = draftExtension(linked, themeSelection(['menuMusic']), { ...metadata, id: 'book.remix' });
  assert.deepEqual(shared.problems, []);
  assert.deepEqual(shared.contents!.resources.find(resource => resource.kind === 'theme')?.sources?.map(origin => origin.id), [metadata.id]);
});

test('扩展记录拒绝未知字段、错误基准与重复采用，空备份和用户手工清除的项仍可读取', () => {
  const record = installedRecord(), theme = record.resources.find(resource => resource.kind === 'theme' && resource.slot === 'continueIndicator');
  assert.ok(theme?.kind === 'theme'); theme.previous = {}; theme.local = {};
  const state = { formatVersion: 2, adoptions: [], installed: [record] };
  assert.deepEqual(projectExtensionsSchema.parse(state), state);
  const valid = theme.baseline, alter = (change: Record<string, unknown>) => ({ ...state, installed: [{ ...record, resources: record.resources.map(resource => resource === theme ? { ...theme, ...change } : resource) }] });
  assert.equal(projectExtensionsSchema.safeParse(alter({ local: { value: 42 }, previous: { value: 20 } })).success, true);
  for (const change of [{ previous: { extraField: true } }, { local: { value: 0 } }, { baseline: { ...valid, value: 0 } }, { baseline: {} },
    { baseline: { assetId: record.idMap.music } }, { slot: 'menuMusic' }, { slot: 'unrecognized' }, { id: 'not_offered' }]) {
    assert.equal(projectExtensionsSchema.safeParse(alter(change)).success, false);
  }
  const offers = record.manifest.provides, offer = offers.find(item => item.kind === 'theme' && item.slot === 'continueIndicator')!;
  assert.equal(extensionManifestSchema.safeParse({ ...record.manifest, provides: [...offers, { ...offer, id: 'second' }] }).success, false);
  const other = structuredClone(record), replacement = (id: string) => id.replace('recipient_', 'other_');
  other.id = other.manifest.id = 'second.theme';
  for (const [key, id] of Object.entries(other.idMap)) other.idMap[key] = replacement(id);
  for (const resource of other.resources) {
    resource.projectId = replacement(resource.projectId);
    if (resource.kind === 'asset') resource.baseline.id = resource.projectId;
    if (resource.kind === 'theme') resource.baseline.assetId = replacement(resource.baseline.assetId!);
  }
  assert.equal(projectExtensionsSchema.safeParse({ ...state, installed: [other] }).success, true);
  assert.equal(projectExtensionsSchema.safeParse({ ...state, installed: [record, other] }).success, false);
});
