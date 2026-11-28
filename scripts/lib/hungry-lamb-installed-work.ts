import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { extensionMediaDigest, isExtensionMediaPath, type ExtensionSource } from '../../src/core/extension-package';
import { samePage } from '../../src/core/extension-pages';
import { readThemeSetting } from '../../src/core/extension-theme';
import { adoptedPage, planExtension } from '../../src/core/extensions';
import { galleryEntries } from '../../src/core/gallery';
import { assetFiles, createProject, type Project } from '../../src/core/model';
import { musicCollectionView } from '../../src/core/music-preview';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { projectReferences } from '../../src/core/project-references';
import { uiPageControllerProjection } from '../../src/core/ui-logic';
import { dialogueIndicatorSetting, pageAudioSetting } from '../../src/core/ui-page-media';
import { validateProject } from '../../src/core/validate';
import { ExtensionLibrary, extensionManifestFile, verifyProjectExtensionMedia } from '../../src/desktop/extension-library';
import { assetSourcePath, containedPath, loadProject, PROJECT_FILENAME, saveProject } from '../../src/desktop/project-store';
import { digest, inside, regular } from './bundled-components-fixture';

const packageId = 'local.hungry-lamb-interface';

function freshStory(sample: Project) {
  assert.equal(sample.id, 'project_hungry_lamb_interface_sample', '必须使用新版原创短篇样品。');
  const project = createProject('隔离接收作品 · 城外歇脚');
  project.width = sample.width; project.height = sample.height; project.entryId = sample.entryId;
  project.chapters = structuredClone(sample.chapters); project.scenes = structuredClone(sample.scenes);
  project.nodes = structuredClone(sample.nodes); project.characters = structuredClone(sample.characters);
  const flowSources = new Map<string, string>();
  for (const part of [...project.chapters, ...project.scenes, ...project.nodes]) if (part.flowchart?.styleId) {
    flowSources.set(part.id, part.flowchart.styleId); delete part.flowchart.styleId;
  }
  requireProjectFormat(project, pageAndBindingFormat(project));
  const storyAssets = new Set(projectReferences(project).filter(reference => reference.role === 'use' && reference.kind === 'asset').map(reference => reference.id));
  const opening = project.nodes.find(node => node.id === 'opening'); assert.ok(opening?.kind === 'passage');
  const firstMusic = opening.lines[0]?.actions.filter(action => action.kind === 'music');
  assert.ok(firstMusic?.length === 1 && firstMusic[0].assetId, '必须使用首句已配置正式剧情音乐的新版样品。');
  const storyMusicId = firstMusic[0].assetId;
  const backgrounds = [...new Set(opening.lines.flatMap(line => line.actions.flatMap(action => action.kind === 'background' ? [action.assetId] : [])))];
  const portraits = new Set(project.characters.flatMap(character => character.expressions.map(expression => expression.assetId)));
  assert.equal(backgrounds.length, 2, '短篇开场必须有两张由剧情解锁的背景。'); assert.ok(portraits.size);
  assert.deepEqual(storyAssets, new Set([...backgrounds, ...portraits, storyMusicId]), '初始作品只能使用剧情背景、表情和正式播放的音乐。');
  const priorAssets = new Set(sample.extensions?.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'asset' ? [resource.projectId] : [])));
  for (const id of storyAssets) {
    const source = sample.assets.find(asset => asset.id === id); assert.ok(source);
    assert.ok(id === storyMusicId ? source.kind === 'audio' && source.category === 'bgm' : source.kind === 'image' && source.category === (portraits.has(id) ? 'portrait' : 'scene'), `拒绝非剧情素材：${id}`);
    assert.ok(!priorAssets.has(id) && !source.externalPath && !Object.keys(source.externalFiles ?? {}).length && !isExtensionMediaPath(source.path), `不能借用其他包或外部素材：${id}`);
    const asset = structuredClone(source); delete asset.sourcePath; project.assets.push(asset);
  }
  assert.deepEqual(project.ui.components, []); assert.equal(project.extensions, undefined);
  return { project, backgrounds, storyAssets, flowSources, storyMusicId };
}

function apply(project: Project, command: Parameters<typeof planExtension>[1], source?: ExtensionSource) {
  const result = planExtension(project, command, source);
  assert.ok(result.canApply && result.changed && result.candidate, `${command.kind}：${result.problems.join('；')}`);
  return result.candidate;
}

function installed(project: Project) {
  assert.deepEqual(project.extensions?.installed.map(item => item.id), [packageId]); return project.extensions!.installed[0];
}

function checkAdopted(project: Project, source: ExtensionSource, backgrounds?: string[]) {
  const record = installed(project); assert.deepEqual(record.manifest, source.manifest);
  const pages = source.manifest.provides.filter(item => item.kind === 'page');
  assert.deepEqual(project.extensions!.adoptions.map(item => item.resourceId).sort(), pages.map(item => item.id).sort());
  for (const resource of record.resources) {
    assert.equal(record.idMap[resource.id], resource.projectId); assert.notEqual(resource.projectId, resource.id);
    if (resource.kind === 'theme') {
      assert.notEqual(resource.previous, undefined); assert.deepEqual(readThemeSetting(project.ui, resource.slot), resource.baseline);
    } else if (resource.kind === 'page') {
      const adoption = project.extensions!.adoptions.find(item => item.packageId === packageId && item.schemeId === 'base' && item.resourceId === resource.id); assert.ok(adoption);
      const expected = structuredClone(resource.baseline);
      if (backgrounds && resource.slot === 'gallery') {
        const held = expected.components.find(part => part.id === record.idMap[resource.id + '/control/hl_gallery_items']); assert.ok(held?.list);
        held.list.assetIds = [...backgrounds];
      }
      assert.ok(samePage(adoptedPage(project, resource, adoption, false), expected), `采用后页面与来源不符：${resource.slot}`);
      const original = source.project.ui.components.filter(part => part.page === resource.slot);
      const mapped = original.map(part => record.idMap[`${resource.id}/control/${part.id}`]); assert.ok(mapped.length && mapped.every(Boolean));
      assert.deepEqual(new Set(expected.components.map(part => part.id)), new Set(mapped), `页面 ${resource.slot} 没有使用安装后的对象身份。`);
    } else if (resource.kind === 'asset') {
      const asset = project.assets.find(item => item.id === resource.projectId); assert.ok(asset);
      assert.deepEqual(assetFiles(asset), assetFiles(resource.baseline)); assert.ok(assetFiles(asset).every(isExtensionMediaPath));
    }
  }
  const sourceActor = uiPageControllerProjection(source.project, 'ui:main').components.find(part => part.kind === 'spine');
  const actor = uiPageControllerProjection(project, 'ui:main').components.find(part => part.kind === 'spine');
  assert.ok(sourceActor?.assetId && actor?.assetId); assert.notEqual(actor.assetId, sourceActor.assetId);
  assert.equal(actor.assetId, record.idMap[sourceActor.assetId]); assert.ok(project.assets.some(asset => asset.id === actor.assetId && asset.kind === 'spine'));
}

function configureWorkContent(project: Project, backgrounds: string[], flowSources: Map<string, string>) {
  const record = installed(project);
  for (const item of [...project.chapters, ...project.scenes, ...project.nodes]) {
    const style = flowSources.get(item.id); if (!style) continue;
    const mapped = record.resources.find(resource => resource.kind === 'flowStyle' && resource.id === style);
    assert.ok(mapped && item.flowchart && project.ui.flowStyles?.some(existing => existing.id === mapped.projectId)); item.flowchart.styleId = mapped.projectId;
  }
  const gallery = uiPageControllerProjection(project, 'ui:gallery').components.filter(part => part.kind === 'galleryGrid'); assert.equal(gallery.length, 1);
  const editable = project.ui.components.find(part => part.id === gallery[0].id); assert.ok(editable?.list);
  assert.deepEqual(editable.list.assetIds, [], '包不能替接收者预先填入剧情图或界面图片。'); assert.equal(editable.list.galleryGroups, undefined);
  assert.deepEqual(galleryEntries(project, gallery[0]), [], '未填写时画廊不能展示包内的界面图片。');
  editable.list.assetIds = [...backgrounds];
}

export async function prepareHungryLambInstalledWork(sample: Project, sampleDir: string, extensionDir: string, scratch: string): Promise<{ project: Project; directory: string }> {
  for (const directory of [sampleDir, extensionDir, scratch]) {
    assert.ok(path.isAbsolute(directory) && (await fs.lstat(directory)).isDirectory()); assert.equal(path.relative(directory, await fs.realpath(directory)), '', `目录不能经过链接：${directory}`);
  }
  for (const input of [sampleDir, extensionDir]) {
    const relative = path.relative(input, scratch); assert.ok(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative), '隔离根不能位于只读输入之中。');
  }
  const run = await fs.mkdtemp(inside(scratch, 'installed-work-')), work = inside(run, 'work'), directory = inside(run, 'offline');
  await fs.mkdir(work); await fs.mkdir(directory);
  const fixture = freshStory(sample), storyHashes = new Map<string, string>();
  for (const asset of fixture.project.assets) {
    const source = await regular(containedPath(sampleDir, asset.path)), target = containedPath(work, asset.path);
    assert.equal(path.relative(source, assetSourcePath(sampleDir, asset)), '', `剧情素材不能从外部回退读取：${asset.id}`);
    storyHashes.set(asset.id, await digest(source)); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
  }
  const currentFile = inside(work, PROJECT_FILENAME); let project = (await saveProject(currentFile, fixture.project)).project;
  const library = new ExtensionLibrary(inside(run, 'package-library'), inside(run, 'empty-bundled'));
  const manifest = await library.add(await regular(inside(extensionDir, extensionManifestFile))); assert.equal(manifest.id, packageId); assert.deepEqual(manifest.dependencies, []);
  const source = await library.source(manifest.id, manifest.version); project = apply(project, { kind: 'install', packageId }, source);
  assert.deepEqual(project.ui.components, []); assert.deepEqual(project.extensions!.adoptions, []); assert.equal(project.ui.menuMusicId, undefined);
  for (const item of manifest.provides) if (item.kind === 'page' || item.kind === 'theme') project = apply(project, { kind: 'adopt', packageId, resourceId: item.id });
  checkAdopted(project, source); configureWorkContent(project, fixture.backgrounds, fixture.flowSources);
  const packageAssets = installed(project).resources.filter(item => item.kind === 'asset');
  assert.deepEqual(new Set(project.assets.map(asset => asset.id)), new Set([...fixture.storyAssets, ...packageAssets.map(asset => asset.projectId)]));
  const media = new Set(packageAssets.flatMap(asset => assetFiles(asset.baseline)));
  await library.prepare(manifest, work, media); await verifyProjectExtensionMedia(work, media);
  project = (await saveProject(currentFile, project)).project;
  const portableFile = inside(directory, PROJECT_FILENAME); await saveProject(portableFile, project, work);
  const reopened = await loadProject(portableFile); assert.equal(reopened.recovered, false); assert.equal(reopened.uiDraft, undefined);
  project = reopened.project; checkAdopted(project, source, fixture.backgrounds); assert.notEqual(project.id, sample.id);
  assert.deepEqual(project.characters, sample.characters); assert.equal(project.entryId, sample.entryId);
  const record = installed(project);
  for (const section of ['chapters', 'scenes', 'nodes'] as const) {
    const expected = structuredClone(sample[section]);
    for (const item of expected) if (item.flowchart?.styleId) item.flowchart.styleId = record.idMap[item.flowchart.styleId];
    assert.deepEqual(project[section], expected, '安装及另存不得改写作者的剧情、台词或播放动作：' + section);
  }
  const sourceMenu = pageAudioSetting(source.project, 'ui:main')?.setting.assetId;
  const menuMusic = project.assets.find(asset => asset.id === pageAudioSetting(project, 'ui:main')?.setting.assetId);
  assert.ok(menuMusic?.kind === 'audio' && menuMusic.category === 'bgm' && sourceMenu);
  assert.equal(menuMusic.id, record.idMap[sourceMenu]); assert.notEqual(menuMusic.id, fixture.storyMusicId);
  const sourceIndicator = dialogueIndicatorSetting(source.project);
  const indicator = dialogueIndicatorSetting(project);
  assert.ok(sourceIndicator.assetId && indicator.assetId);
  assert.equal(indicator.assetId, record.idMap[sourceIndicator.assetId]); assert.equal(indicator.width, sourceIndicator.width);
  if (source.project.ui.components.some(part => part.pageAudio || part.dialogueIndicator)) {
    assert.equal(project.ui.menuMusicId, undefined); assert.equal(project.ui.continueIndicatorId, undefined);
    assert.ok(pageAudioSetting(project, 'ui:main')?.componentId);
    assert.ok(project.ui.components.some(part => part.id === ('targetId' in indicator ? indicator.targetId : undefined) && part.page === 'say' && part.kind === 'text'));
  }
  if (sample.ui.menuMusicId === fixture.storyMusicId) assert.equal(extensionMediaDigest(menuMusic.path), storyHashes.get(fixture.storyMusicId), '同一首曲目的包副本应与接收作品的原曲逐字节相同。');
  const gallery = uiPageControllerProjection(project, 'ui:gallery').components.find(part => part.kind === 'galleryGrid');
  const music = uiPageControllerProjection(project, 'ui:musicRoom').components.find(part => part.kind === 'musicTrackList'); assert.ok(gallery && music);
  assert.deepEqual(galleryEntries(project, gallery).map(entry => entry.assetIds), fixture.backgrounds.map(id => [id]));
  const collection = musicCollectionView(project, music); assert.equal(music.list?.assetIds, undefined); assert.equal(collection.total, 1);
  assert.deepEqual(collection.entries.map(track => track.id), [fixture.storyMusicId], '音乐室应由接收作品的剧情曲目填充，而不是标题主题。');
  for (const asset of project.assets) {
    assert.ok(!asset.externalPath && !asset.sourcePath && !Object.keys(asset.externalFiles ?? {}).length, `离线副本不能依赖来源：${asset.id}`);
    for (const relative of assetFiles(asset)) {
      const local = await regular(containedPath(directory, relative)); assert.equal(path.relative(local, assetSourcePath(directory, asset, relative)), '');
      assert.equal(await digest(local), extensionMediaDigest(relative) ?? storyHashes.get(asset.id), `离线副本未携带原字节：${relative}`);
    }
  }
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message), []);
  return { project, directory };
}
