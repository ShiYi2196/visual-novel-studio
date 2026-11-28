import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiTheme, type Project } from '../src/core/model';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { readThemeSetting } from '../src/core/extension-theme';
import { themeAssetUse } from '../src/core/extension-theme-lifecycle';
import { adopt, expectCandidate, install, packageSource, restore } from './helpers/extension-packages';

const packageId = 'ui.ferry', music = 'theme_menu_music', icon = 'theme_continue_indicator';
function source(version = '1.0.0', fade = 0, id = packageId, musicFile = 'theme.ogg', includeIcon = true) {
  const project = createProject();
  project.assets = [{ id: 'track', name: '渡口曲', kind: 'audio', path: 'assets/' + musicFile }, { id: 'prompt', name: '船票', kind: 'image', path: 'assets/ticket.png', width: 26, height: 32 }];
  Object.assign(project.ui, { menuMusicId: 'track', menuMusicFade: fade, continueIndicatorId: 'prompt', continueIndicatorWidth: 45 });
  return packageSource(id, version, project, [{ kind: 'theme', id: music, name: '渡口曲', slot: 'menuMusic' }, ...(includeIcon ? [{ kind: 'theme' as const, id: icon, name: '船票', slot: 'continueIndicator' as const }] : [])]);
}
function recipient() {
  const work = createProject();
  work.assets = [{ id: 'old_track', kind: 'audio', name: '旧主题曲', path: 'assets/old.ogg' }, { id: 'other_track', kind: 'audio', name: '方案曲', path: 'assets/other.ogg' }];
  Object.assign(work.ui, { menuShortcutPage: 'pause', disabledPages: ['staff'], menuMusicId: 'old_track', menuMusicFade: 0.6, activeInstanceId: 'night',
    instances: [{ id: 'night', name: '夜', parameters: { menuMusicId: 'other_track' }, components: [] }], dialogueHeight: 0.31 });
  work.variables.push({ id: 'unlock', name: '结局解锁', type: 'boolean', initial: true, persistent: true });
  return work;
}
const record = (project: Project, id = packageId) => project.extensions!.installed.find(item => item.id === id)!;
const installedWork = () => expectCandidate(install(recipient(), source()));

test('安装不改 UI；两项采用互不覆盖，恢复精确保留字段缺席、方案和作品数据', () => {
  const work = recipient(), added = expectCandidate(install(work, source()));
  assert.deepEqual(added.ui, work.ui);
  const ids = record(added).idMap, one = adopt(added, packageId, music), both = adopt(one, packageId, icon);
  assert.deepEqual(one.ui, { ...work.ui, menuMusicId: ids.track, menuMusicFade: 0 });
  assert.deepEqual(both.ui, { ...one.ui, continueIndicatorId: ids.prompt, continueIndicatorWidth: 45 });
  assert.match(planExtension(added, { kind: 'adopt', packageId, resourceId: music }).impacts.join(), /当前界面方案指定了自己的标题音乐素材/);
  assert.equal(effectiveUiTheme(both.ui).menuMusicId, 'other_track');
  assert.equal(planExtension(both, { kind: 'adopt', packageId, resourceId: music }).changed, false);
  assert.equal(planExtension(both, { kind: 'remove', packageId }).canApply, false);
  const onlyIcon = restore(both, packageId, music);
  assert.deepEqual(onlyIcon.ui, { ...work.ui, continueIndicatorId: ids.prompt, continueIndicatorWidth: 45 });
  const previous = restore(onlyIcon, packageId, icon);
  assert.deepEqual(previous, added);
  const { schemaVersion, ...remainder } = expectCandidate(planExtension(previous, { kind: 'remove', packageId }));
  assert.deepEqual({ ...remainder, schemaVersion: work.schemaVersion }, work);
  assert.equal(schemaVersion, 7);
});

test('切换同一项时先恢复最初的基础主题，上一扩展的本地改稿可以再次采用', () => {
  const first = installedWork(), secondId = 'ui.mountain', both = expectCandidate(install(first, source('1.0.0', 0.9, secondId)));
  const own = adopt(adopt(both, packageId, music), packageId, icon);
  own.ui.menuMusicFade = 1.1;
  const swapped = adopt(own, secondId, music);
  assert.equal(swapped.ui.menuMusicId, record(swapped, secondId).idMap.track);
  assert.equal(swapped.ui.menuMusicFade, 0.9);
  assert.deepEqual(planExtension(swapped, { kind: 'restore', packageId, resourceId: music }).canApply, false);
  const original = restore(swapped, secondId, music);
  assert.deepEqual(readThemeSetting(original.ui, 'menuMusic'), { assetId: 'old_track', value: 0.6 });
  assert.deepEqual(readThemeSetting(original.ui, 'continueIndicator'), readThemeSetting(own.ui, 'continueIndicator'));
  const returned = adopt(original, packageId, music);
  assert.equal(returned.ui.menuMusicFade, 1.1);
});

test('已采用的干净设置随新版更新；手改值默认保留，明确替换后仍可恢复最初值', () => {
  const taken = adopt(installedWork(), packageId, music), update = source('2.0.0', 1.5);
  const clean = expectCandidate(install(taken, update));
  assert.equal(clean.ui.menuMusicFade, 1.5); assert.deepEqual(restore(clean, packageId, music).ui, recipient().ui);
  taken.ui.menuMusicFade = 0.8;
  assert.ok(extensionResourceModified(taken, packageId, music));
  const saved = expectCandidate(install(taken, update));
  assert.equal(saved.ui.menuMusicFade, 0.8);
  assert.equal(record(saved).resources.find(resource => resource.id === music)?.baselineVersion, '1.0.0');
  const chosen = expectCandidate(install(saved, update, { useIncoming: [music] }));
  assert.equal(chosen.ui.menuMusicFade, 1.5); assert.equal(extensionResourceModified(chosen, packageId, music), false);
  assert.deepEqual(restore(chosen, packageId, music).ui, recipient().ui);
});

test('新版撤掉已采用项、覆盖本地改稿素材或删除还原依赖时拒绝，不改作品', () => {
  const work = adopt(installedWork(), packageId, icon), before = structuredClone(work);
  const dropped = install(work, source('2.0.0', 0, packageId, 'theme.ogg', false));
  assert.equal(dropped.canApply, false); assert.match(dropped.problems.join(), /仍在采用/); assert.deepEqual(work, before);
  const edited = adopt(work, packageId, music); edited.ui.menuMusicFade = 2;
  const mediaUpdate = source('2.0.0', 1, packageId, 'other.ogg');
  const refused = install(edited, mediaUpdate); assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /需保留/);
  assert.equal(expectCandidate(install(edited, mediaUpdate, { useIncoming: [music] })).ui.menuMusicFade, 1);
  assert.match(themeAssetUse(edited, 'old_track') ?? '', /采用前/);
  assert.match(themeAssetUse(edited, record(edited).idMap.track) ?? '', /提供的设置/);
  const broken = structuredClone(edited); broken.assets = broken.assets.filter(asset => asset.id !== 'old_track');
  const invalidRestore = planExtension(broken, { kind: 'restore', packageId, resourceId: music });
  assert.equal(invalidRestore.canApply, false); assert.match(invalidRestore.problems.join(), /采用前.*音频/);
});

test('基础主题可显式改为无音乐，解除关联保留当前采用的值，不把未采用项写入作品', () => {
  const taken = adopt(installedWork(), packageId, music);
  delete taken.ui.menuMusicId; delete taken.ui.menuMusicFade;
  const inactive = restore(taken, packageId, music);
  assert.ok(extensionResourceModified(inactive, packageId, music));
  assert.match(planExtension(inactive, { kind: 'detach', packageId }).problems.join(), /未采用的本地修改/);
  const back = adopt(inactive, packageId, music);
  assert.deepEqual(readThemeSetting(back.ui, 'menuMusic'), {});
  const independent = expectCandidate(planExtension(back, { kind: 'detach', packageId }));
  assert.deepEqual(independent.ui, back.ui); assert.deepEqual(independent.assets, back.assets);
  assert.equal(independent.extensions!.installed.length, 0);
});

test('另一个扩展的还原快照引用素材时，不能用新版同编号的文件悄悄替换', () => {
  const added = installedWork(), otherId = 'ui.alpine';
  added.ui.menuMusicId = record(added).idMap.track;
  const other = adopt(expectCandidate(install(added, source('1.0.0', 0.9, otherId))), otherId, music);
  const updated = install(other, source('2.0.0', 1, packageId, 'other.ogg'), { useIncoming: [music] });
  assert.equal(updated.canApply, false); assert.match(updated.problems.join(), /还原记录/);
  const removal = planExtension(other, { kind: 'remove', packageId });
  assert.equal(removal.canApply, false); assert.match(removal.problems.join(), /引用/);
  assert.deepEqual(restore(other, otherId, music).ui, added.ui);
});
