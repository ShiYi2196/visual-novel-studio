import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { folderTrail } from '../src/core/content-browser';
import { extensionCoverPath } from '../src/core/extension-cover';
import { createExtensionDevelopmentProject } from '../src/core/extension-development';
import { extensionEditImpacts } from '../src/core/extension-edit-guard';
import { packageContents } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { createProject, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { projectGraphs } from '../src/core/project-resources';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { dialogueIndicatorSetting, pageAudioSetting } from '../src/core/ui-page-media';
import { validateProject } from '../src/core/validate';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { hungryLambLocal, hungryLambPages, hungryLambSelection } from '../scripts/lib/hungry-lamb-interface';
import { hungryLambLogicId, migrateHungryLambPackage } from '../scripts/lib/hungry-lamb-page-logic';

const bundle = process.env.VNS_HUNGRY_LAMB_EXTENSION;
const localPackage = { skip: bundle ? false : '不在未指定本机扩展的机器上读取原作素材' };

test('本机包直接携带原外观和启用的组件，不复制宿主剧情与角色', localPackage, async () => {
  const shipped = await readExtensionFolder(bundle!);
  assert.equal(shipped.manifest.id, hungryLambLocal.id);
  assert.equal(shipped.manifest.name, hungryLambLocal.name);
  assert.equal(shipped.manifest.version, hungryLambLocal.version);
  assert.deepEqual(new Set(shipped.project.assets.map(asset => asset.kind)), new Set(['image', 'audio', 'spine', 'font']));
  assert.equal(shipped.manifest.provides.filter(item => item.kind === 'page').length, 11);
  assert.equal(shipped.manifest.provides.filter(item => item.kind === 'theme').length, 0);
  assert.deepEqual(shipped.project.characters, []);
  assert.ok(shipped.project.nodes.every(node => node.kind !== 'passage' || node.lines.every(line => !line.text && !line.actions.length)));
  assert.ok(shipped.project.ui.components.every(control => control.objectRoot || control.objectId));
  assert.ok(!JSON.stringify(shipped.project).includes('hl_omitted_art'));
  assert.deepEqual(packageContents(shipped).problems, []);
  assert.deepEqual(validateProject(shipped.project).filter(issue => issue.severity === 'error'), []);
  const bytes = await readFile(path.join(bundle!, extensionCoverPath));
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [960, 540]);
});

test('原外观在首次打开前已配好标题状态图、字体、音频、动画和其他页的组件', localPackage, async () => {
  const { project } = await readExtensionFolder(bundle!);
  const assetKind = (id?: string | null) => project.assets.find(asset => asset.id === id)?.kind;
  const members = (page: UiComponent['page']) => uiPageControllerProjection(project, `ui:${page}`).components;
  const title = members('main');
  for (const [action, caption] of [['start', '从头开始'], ['load', '继续旅途'], ['flowchart', '思绪整理'], ['gallery', '驻足回想']]) {
    const input = title.find(part => part.kind === 'button' && part.action === action);
    assert.ok(input?.objectId, action);
    const image = title.find(part => part.objectId === input.objectId && part.kind === 'image' && part.assetId);
    assert.equal(assetKind(image?.assetId), 'image', caption);
    assert.equal(assetKind(image?.skin?.hover), 'image', caption);
    assert.equal(assetKind(image?.skin?.pressed), 'image', caption);
    assert.equal(assetKind(input.clickSoundId), 'audio', caption);
  }
  assert.equal(assetKind(title.find(part => part.kind === 'spine' && part.spine?.animation === 'idle')?.assetId), 'spine');
  assert.equal(assetKind(title.find(part => part.id === 'hl_title_version')?.style?.fontAssetId), 'font');
  assert.equal(project.ui.menuMusicId, undefined);
  assert.equal(project.ui.continueIndicatorId, undefined);
  assert.equal(assetKind(pageAudioSetting(project, 'ui:main')?.setting.assetId), 'audio');
  assert.equal(assetKind(dialogueIndicatorSetting(project).assetId), 'image');
  assert.equal(dialogueIndicatorSetting(project).width, 42);
  assert.ok(!project.ui.components.some(part => part.binding === 'speaker' || part.binding === 'dialogue'));
  assert.ok(members('say').some(part => part.binding === 'dialogue'));
  assert.ok(members('choice').some(part => part.kind === 'choiceList'));
  const slots = members('save').find(part => part.kind === 'saveSlots');
  assert.equal(slots?.list?.columns, 4);
  assert.equal(assetKind(slots?.list?.slotActionSkin?.idle), 'image');
  assert.equal(assetKind(members('history').find(part => part.kind === 'historyList')?.list?.voiceReplaySkin?.idle), 'image');
  assert.ok(members('history').some(part => part.kind === 'historyList' || part.repeat?.source === 'history'));
  assert.ok(members('flowchart').some(part => part.kind === 'flowchart'));
  assert.ok(members('gallery').some(part => part.kind === 'galleryGrid' || part.repeat?.source === 'galleryEntries'));
  assert.ok(members('musicRoom').some(part => part.kind === 'musicTrackList'));
  assert.ok(members('messageBox').some(part => part.action === 'confirmNo'));
  assert.ok(members('messageBox').some(part => part.action === 'confirmYes'));
});

test('新版的实物素材与开发副本按用途分层，页面逻辑是已挂载的可编辑蓝图', localPackage, async () => {
  const source = await readExtensionFolder(bundle!), { project } = source;
  const assets = new Set(project.assets.map(asset => asset.path));
  for (const prefix of ['assets/界面/标题/', 'assets/界面/对话/', 'assets/字体/', 'assets/音频/配乐/', 'assets/音频/界面音效/', 'assets/动画/标题/', 'assets/演出/图片/']) {
    assert.ok([...assets].some(file => file.startsWith(prefix)), prefix);
  }
  const development = createExtensionDevelopmentProject(source, 'dev_hungry_lamb_layout');
  for (const asset of project.assets) assert.equal(development.files.get(asset.path), asset.path, '开发副本不把用途目录再次打平');
  assert.deepEqual(development.project.contentBrowser, project.contentBrowser);
  for (const page of hungryLambPages) {
    const id = hungryLambLogicId(page), graph = project.blueprints.find(item => item.id === id);
    const parts = project.ui.components.filter(part => part.page === page);
    assert.ok(graph?.componentDefinition?.routes && Object.keys(graph.componentDefinition.routes).length > 0, page);
    assert.equal(parts.filter(part => part.scriptBehaviors?.some(instance => instance.graphId === id && instance.definition)).length, 1, page);
    assert.ok(!parts.some(part => part.controller), page);
    const projected = uiPageControllerProjection(project, `ui:${page}`);
    assert.deepEqual(projected.problems, [], page);
    assert.deepEqual(folderTrail(project, project.contentBrowser?.assignments[`blueprint:${id}`]).slice(0, 2).map(folder => folder.name), ['蓝图', '页面逻辑']);
  }
  const edited = structuredClone(development.project);
  const logic = edited.blueprints.find(graph => graph.id === hungryLambLogicId('main'))!.componentDefinition!;
  const field = Object.entries(logic.routes!).find(([, route]) => route.kind === 'action' && route.action === 'start')![0];
  logic.routes![field] = { kind: 'action', action: 'music' };
  assert.equal(uiPageControllerProjection(edited, 'ui:main').components.find(part => part.id === 'hl_title_start')?.action, 'music');
});

test('已有工程须显式采用新版页面才替换页面媒体，恢复页面回到原主题', localPackage, async () => {
  const source = await readExtensionFolder(bundle!), packageId = source.manifest.id;
  const scene = createProject('既有作品');
  const titleMusic = source.project.assets.find(asset => asset.kind === 'audio' && asset.id === pageAudioSetting(source.project, 'ui:main')?.setting.assetId)!;
  const indicator = source.project.assets.find(asset => asset.kind === 'image' && asset.id === dialogueIndicatorSetting(source.project).assetId)!;
  scene.assets.push({ ...titleMusic, id: 'existing_title_music' }, { ...indicator, id: 'existing_continue_indicator' });
  scene.ui.menuMusicId = 'existing_title_music'; scene.ui.continueIndicatorId = 'existing_continue_indicator';
  const installed = planExtension(scene, { kind: 'install', packageId }, source);
  assert.deepEqual(installed.problems, []);
  assert.ok(installed.candidate);
  assert.equal(pageAudioSetting(installed.candidate, 'ui:main')?.setting.assetId, scene.ui.menuMusicId);
  assert.equal(dialogueIndicatorSetting(installed.candidate).assetId, scene.ui.continueIndicatorId);
  let work = installed.candidate;
  for (const [slot, expected, fallback, effective] of [
    ['main', titleMusic.id, scene.ui.menuMusicId, (project: typeof work) => pageAudioSetting(project, 'ui:main')?.setting.assetId],
    ['say', indicator.id, scene.ui.continueIndicatorId, (project: typeof work) => dialogueIndicatorSetting(project).assetId],
  ] as const) {
    const resource = work.extensions!.installed[0].resources.find(item => item.kind === 'page' && item.slot === slot)!;
    const adopted = planExtension(work, { kind: 'adopt', packageId, resourceId: resource.id });
    assert.deepEqual(adopted.problems, []);
    assert.ok(adopted.candidate);
    assert.equal(effective(adopted.candidate), work.extensions!.installed[0].idMap[expected]);
    assert.equal(adopted.candidate.ui.menuMusicId, scene.ui.menuMusicId);
    assert.equal(adopted.candidate.ui.continueIndicatorId, scene.ui.continueIndicatorId);
    const restored = planExtension(adopted.candidate, { kind: 'restore', packageId, resourceId: resource.id });
    assert.deepEqual(restored.problems, []);
    assert.ok(restored.candidate);
    assert.equal(effective(restored.candidate), fallback);
    work = restored.candidate;
  }
  assert.deepEqual(migrateHungryLambPackage(source.project), source.project, '迁移已经新版化的文件保持幂等');
});

const previousBundle = process.env.VNS_HUNGRY_LAMB_PREVIOUS_EXTENSION;
test('锁定的 1.0.0 与新版独立，迁移不修改旧包内存和仍可使用的主题', { skip: !previousBundle }, async () => {
  const previous = await readExtensionFolder(previousBundle!), before = structuredClone(previous.project);
  assert.equal(previous.manifest.id, hungryLambLocal.id);
  assert.equal(previous.manifest.version, '1.0.0');
  assert.equal(previous.manifest.provides.filter(item => item.kind === 'theme').length, 2);
  const migrated = migrateHungryLambPackage(previous.project);
  assert.deepEqual(previous.project, before);
  assert.equal(migrated.ui.menuMusicId, undefined);
  assert.equal(migrated.ui.continueIndicatorId, undefined);
  assert.equal(pageAudioSetting(migrated, 'ui:main')?.setting.assetId, before.ui.menuMusicId);
  assert.equal(dialogueIndicatorSetting(migrated).assetId, before.ui.continueIndicatorId);
  assert.equal(dialogueIndicatorSetting(migrated).width, before.ui.continueIndicatorWidth);
  assert.deepEqual(validateProject(migrated).filter(issue => issue.severity === 'error'), []);
});

test('升级保留原作品及已采用标题页，先处理仍在采用的旧主题', { skip: !bundle || !previousBundle }, async () => {
  const source = await readExtensionFolder(bundle!), previous = await readExtensionFolder(previousBundle!), packageId = source.manifest.id;
  const apply = (plan: ReturnType<typeof planExtension>) => {
    assert.deepEqual(plan.problems, []);
    assert.ok(plan.candidate);
    return plan.candidate;
  };
  const work = createProject('仍在使用 1.0.0 的作品');
  const installed = apply(planExtension(work, { kind: 'install', packageId }, previous));
  const activeTitle = apply(planExtension(installed, { kind: 'adopt', packageId, resourceId: 'page_main' }));
  const activeTheme = apply(planExtension(activeTitle, { kind: 'adopt', packageId, resourceId: 'theme_menu_music' }));
  const blocked = planExtension(activeTheme, { kind: 'install', packageId }, source);
  assert.equal(blocked.canApply, false);
  assert.match(blocked.problems.join('；'), /不再提供.*标题音乐.*仍在采用/);
  assert.equal(activeTheme.extensions!.installed[0].version, previous.manifest.version);
  const restored = apply(planExtension(activeTheme, { kind: 'restore', packageId, resourceId: 'theme_menu_music' }));
  const updated = apply(planExtension(restored, { kind: 'install', packageId }, source));
  const record = updated.extensions!.installed[0];
  assert.equal(record.version, source.manifest.version);
  assert.equal(record.name, source.manifest.name);
  assert.equal(updated.extensions!.adoptions[0]?.resourceId, 'page_main');
  assert.equal(updated.ui.menuMusicId, undefined);
  assert.ok(pageAudioSetting(updated, 'ui:main')?.componentId);
  assert.deepEqual(updated.nodes, work.nodes);
});

test('采用饿殍页面后更改作品设置或作品变量不会更改扩展演出，主动编辑仍受保护', localPackage, async () => {
  const source = await readExtensionFolder(bundle!), packageId = source.manifest.id;
  const applied = (plan: ReturnType<typeof planExtension>) => {
    assert.deepEqual(plan.problems, []);
    assert.ok(plan.candidate);
    return plan.candidate;
  };
  let installed = applied(planExtension(createProject('原作品名'), { kind: 'install', packageId }, source));
  const resources = installed.extensions!.installed[0].resources;
  for (const slot of ['save', 'preferences', 'gallery']) {
    const page = resources.find(item => item.kind === 'page' && item.slot === slot);
    assert.ok(page);
    installed = applied(planExtension(installed, { kind: 'adopt', resourceId: page.id, packageId }));
  }
  const metadata = mutateProject(installed, draft => { draft.version = '4.1.1'; draft.name = '我的作品'; });
  const globalEdit = mutateProject(installed, draft => { draft.variables.push({ id: 'my_counter', name: '计数', type: 'number', initial: 0, persistent: false }); });
  for (const edit of [metadata, globalEdit]) {
    const result = mutateProject(edit, draft => synchronizeBlueprintSignatures(draft, installed));
    assert.equal(result.timelinePresets, installed.timelinePresets);
    assert.equal(result.blueprints, installed.blueprints);
    assert.deepEqual(extensionEditImpacts(installed, result), []);
  }
  const preset = resources.find(item => item.kind === 'blueprint');
  assert.ok(preset?.kind === 'blueprint');
  const revised = mutateProject(installed, draft => { projectGraphs(draft).find(graph => graph.id === preset.projectId)!.name += '（改）'; });
  assert.deepEqual(extensionEditImpacts(installed, revised).filter(impact => impact.contentChanged).map(impact => impact.resourceId), [preset.id]);
});

test('普通作品、行旅及只有前三张页面的旧对照不能误作为新版导出', () => {
  const sample = createProject('旧的三页样品');
  assert.throws(() => hungryLambSelection(sample), /缺少页面/);
  for (const page of ['main', 'say', 'choice'] as const) {
    (sample.ui.pages ??= {})[page] = { layout: 'custom' };
    sample.ui.components.push({ page, id: 'hl_' + page, kind: 'text', text: '', x: 0, y: 0, width: 1, height: 1 });
  }
  assert.throws(() => hungryLambSelection(sample), /save.*preferences.*history/);
});

test('迁移器无需原作文件即可证明声明式目标、媒体与旧字段之间的单一来源', () => {
  const work = createProject('本机素材迁移夹具');
  const bounds = { x: 0, y: 0, width: 1, height: 1 };
  const pages = work.ui.pages ??= {};
  for (const page of hungryLambPages) {
    pages[page] = { layout: 'custom' };
    const pageId = page.toLowerCase(), owner = `hl_${pageId}_owner`, control = `hl_${pageId}_control`;
    const raw = { id: control, page, objectId: owner, ...bounds, text: '' };
    work.ui.components.push(
      { id: owner, name: '迁移夹具', page, kind: 'panel', objectRoot: true, ...bounds, text: '',
        controller: { version: 1, routes: [page === 'say' ? { kind: 'text', targetId: control, binding: 'dialogue' } : { kind: 'action', targetId: control, action: 'gallery' }] } },
      page === 'say' ? { ...raw, kind: 'text' } : { ...raw, kind: 'button' },
    );
  }
  work.assets.push({ id: 'music', kind: 'audio', name: '配乐', path: 'assets/music.ogg' }, { id: 'indicator', kind: 'image', name: '提示', path: 'assets/indicator.png' });
  work.ui.menuMusicId = 'music'; work.ui.menuMusicFade = .9; work.ui.continueIndicatorId = 'indicator'; work.ui.continueIndicatorWidth = 47;
  const before = structuredClone(work), migrated = migrateHungryLambPackage(work);
  assert.deepEqual(work, before);
  assert.ok(migrated.ui.components.every(part => !part.controller));
  assert.equal(migrated.blueprints.filter(graph => graph.componentDefinition).length, hungryLambPages.length);
  assert.deepEqual(pageAudioSetting(migrated, 'ui:main')?.setting, { version: 1, assetId: 'music', loop: true, volume: 1, fadeIn: .9, fadeOut: 0, onClose: 'keep' });
  assert.deepEqual(dialogueIndicatorSetting(migrated), { version: 1, targetId: 'hl_say_control', assetId: 'indicator', width: 47 });
  assert.equal(migrated.ui.menuMusicId, undefined);
  assert.equal(migrated.ui.continueIndicatorId, undefined);
});
