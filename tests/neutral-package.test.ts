import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { neutralInterfaceProject, neutralNativePageNames, neutralPackageMetadata, neutralPackageSelection, neutralStarterProject } from '../scripts/lib/neutral-starter';
import { bundledDialoguePresentationId } from '../scripts/lib/bundled-ui-routes';
import { retiredExtensionFixtureDirectory, retiredExtensionFixtures } from '../scripts/lib/retired-extension-fixtures';
import { retiredTemplateFixtures, templateFixtureDirectory } from '../scripts/lib/retired-template-fixtures';
import { buildExtension, shareablePages } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { extensionPageSlots } from '../src/core/extension-state';
import { planExtension } from '../src/core/extensions';
import { createProject, projectSchema } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { adopt, bundledSource, control, expectCandidate, install, restore, sha256 } from './helpers/extension-packages';

function buildNeutral() {
  const source = neutralInterfaceProject(), before = structuredClone(source);
  const built = buildExtension(source, neutralPackageSelection, neutralPackageMetadata, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  assert.deepEqual(source, before);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}

test('中性来源工程明确设置全部系统页，三张基础页面可分享，且不携带第三方素材或作品参数', () => {
  const project = neutralInterfaceProject();
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.deepEqual(project.assets, []);
  assert.deepEqual(project.variables, []);
  assert.deepEqual(project.characters, []);
  assert.equal(project.extensions, undefined);
  assert.equal(project.playerDefaults, undefined);
  assert.deepEqual(project, neutralInterfaceProject());
  assert.deepEqual(shareablePages(project).map(page => page.slot), neutralPackageSelection.pages);
  assert.equal(neutralNativePageNames.length, extensionPageSlots.length - 3);
  for (const slot of extensionPageSlots) {
    const settings = project.ui.pages![slot]!;
    assert.equal(settings.layout, neutralPackageSelection.pages.includes(slot) ? 'custom' : 'native');
    assert.equal(settings.appearance!.fontAssetId, '');
    assert.equal(settings.appearance!.hoverSoundId, '');
    assert.equal(settings.appearance!.clickSoundId, '');
  }
});

test('中性入门工程用纯文字提供两条完整原创分支，汇合后返回标题，不预装扩展', () => {
  const project = neutralStarterProject();
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.deepEqual(project, neutralStarterProject());
  assert.deepEqual(project.assets, []);
  assert.equal(project.extensions, undefined);
  assert.equal(project.name, '中性入门 · 一封未寄出的信');
  assert.deepEqual(project.characters.map(character => character.expressions), [[]]);
  const choice = project.nodes.find(node => node.kind === 'choice');
  assert.ok(choice?.kind === 'choice');
  assert.equal(choice.choices.length, 2);
  assert.equal(new Set(choice.choices.map(option => option.target)).size, 2);
  for (const option of choice.choices) {
    const branch = project.nodes.find(node => node.id === option.target);
    assert.ok(branch?.kind === 'passage');
    assert.ok(branch.lines.length && branch.lines.every(line => line.text.trim() && !line.actions.length));
    const closing = project.nodes.find(node => node.id === branch.next);
    assert.ok(closing?.kind === 'passage');
    const end = project.nodes.find(node => node.id === closing.next);
    assert.equal(end?.kind, 'end');
  }
  assert.equal(createProject().extensions, undefined);
});

test('中性包通过普通工程加清单表达，产出稳定、无媒体、无示例剧情，安装不改作品内容', () => {
  const source = buildNeutral();
  assert.deepEqual(source, buildNeutral());
  assert.deepEqual(packageContents(source).problems, []);
  assert.deepEqual(source.manifest.provides.map(resource => resource.kind === 'page' && resource.slot), ['main', 'say', 'choice']);
  assert.deepEqual(source.manifest.files, []);
  assert.deepEqual(source.manifest.bindings, []);
  assert.deepEqual(source.manifest.dependencies, []);
  assert.deepEqual(source.project.assets, []);
  assert.deepEqual(source.project.characters, []);
  assert.deepEqual(projectGraphs(source.project).map(graph => graph.id), [bundledDialoguePresentationId]);
  assert.ok(source.project.nodes.filter(node => node.kind === 'passage').every(node => !node.lines.some(line => line.text)));
  const target = neutralStarterProject(), before = structuredClone(target);
  const installed = expectCandidate(install(target, source));
  assert.deepEqual(installed.ui, before.ui);
  assert.deepEqual(installed.nodes, before.nodes);
  assert.deepEqual(installed.characters, before.characters);
  assert.deepEqual(installed.variables, before.variables);
  assert.equal(installed.name, before.name);
});

test('中性基础页各自采用和恢复，保留作品台词、其他页面、全局主题与参数', () => {
  const source = buildNeutral();
  for (const offered of source.manifest.provides) {
    assert.ok(offered.kind === 'page');
    const target = neutralStarterProject();
    target.ui.components = [
      control('author_main', 'main', 'text', { text: '作者的标题' }),
      control('author_say', 'say', 'text', { binding: 'dialogue', style: { fontSize: 31 } }),
      control('author_choice', 'choice', 'choiceList', { list: { itemHeight: 48 } }),
      control('author_save', 'save', 'saveSlots'),
    ];
    target.ui.pages!.save = { layout: 'custom', appearance: { fontSize: 21 } };
    target.variables = [{ id: 'author_counter', name: '计数', type: 'number', initial: 12, persistent: true }];
    target.ui.accent = '#665544';
    const before = structuredClone(target), installed = expectCandidate(install(target, source));
    const adopted = adopt(installed, source.manifest.id, offered.id);
    assert.equal(adopted.ui.accent, '#665544');
    assert.equal(adopted.ui.pages![offered.slot]!.layout, 'custom');
    assert.equal(adopted.ui.components.some(component => component.id === `author_${offered.slot}`), false);
    assert.deepEqual(adopted.nodes, before.nodes);
    assert.deepEqual(adopted.variables, before.variables);
    for (const slot of extensionPageSlots.filter(slot => slot !== offered.slot)) {
      assert.deepEqual(visiblePage(adopted, 'base', slot), visiblePage(before, 'base', slot));
    }
    const restored = restore(adopted, source.manifest.id, offered.id);
    assert.deepEqual(restored.ui, before.ui);
    const removed = expectCandidate(planExtension(restored, { kind: 'remove', packageId: source.manifest.id }));
    assert.deepEqual(removed.ui, before.ui);
    assert.deepEqual(removed.nodes, before.nodes);
    assert.deepEqual(removed.variables, before.variables);
  }
});

test('当前契约样本可独立读取和采用页面，包清单核对真实字节', () => {
  const source = bundledSource('studio.neutral');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const packageDirectory = retiredExtensionFixtureDirectory(root, 'studio.neutral');
  const packageDigest = sha256(readFileSync(path.join(packageDirectory, 'project.vns.json')));
  assert.equal(source.manifest.project, packageDigest);
  assert.deepEqual(packageContents(source).problems, []);
  const work = createProject(), originalStory = structuredClone(work.nodes);
  const installed = expectCandidate(install(work, source)), adopted = adopt(installed, source.manifest.id, 'page_main');
  assert.equal(visiblePage(adopted, 'base', 'main').settings.layout, 'custom');
  assert.ok(visiblePage(adopted, 'base', 'main').components.some(component => component.kind === 'panel' && component.name === '底板'));
  assert.deepEqual(adopted.nodes, originalStory);
  const templateFile = path.join(templateFixtureDirectory(root, 'studio-neutral'), 'project.vns.json');
  const templateBytes = readFileSync(templateFile);
  const template = projectSchema.parse(JSON.parse(templateBytes.toString('utf8')));
  assert.equal(template.name, '中性入门 · 一封未寄出的信');
  assert.equal(template.ui.components.find(component => component.id === 'neutral_main_start_visual')?.kind, 'panel');
  assert.deepEqual(template.assets, []);
  assert.equal(template.extensions, undefined);
});

test('默认发行保留玩法扩展，排除原作模板、本机扩展及退役界面和模板', () => {
  const configuration = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    build: { files: string[]; extraResources: { from: string; to: string; filter?: string[] }[] };
  };
  const resources = configuration.build.extraResources.find(resource => resource.from === 'resources' && resource.to === 'resources');
  assert.ok(resources?.filter);
  const allowedRoots = new Set(['templates', 'extensions', 'runtime', 'single-exe', 'spine', 'tools', 'licenses', 'export-tools.json', 'CONTENT-NOTICES.md', 'godot', 'godot-bin']);
  assert.deepEqual(resources.filter.filter(pattern => pattern.startsWith('godot/')).sort(), [
    'godot/*.gd', 'godot/main.tscn', 'godot/project.godot', 'godot/tools/canvas.gd', 'godot/tools/canvas_story.gd', 'godot/tools/pack.gd',
  ]);
  assert.deepEqual(resources.filter.filter(pattern => pattern.startsWith('godot-bin/')).sort(), [
    'godot-bin/Godot_v4.8-stable_win64.exe', 'godot-bin/android_release.apk',
    'godot-bin/web_dlink_nothreads_release.zip', 'godot-bin/windows_release_x86_64.exe',
  ]);
  assert.ok(resources.filter.filter(pattern => !pattern.startsWith('!')).every(pattern => allowedRoots.has(pattern.split(/[\\/]/)[0])), '发行资源不能回退为全目录选择或带入旧示例与素材说明');
  assert.ok(!configuration.build.extraResources.some(resource => /(?:^|[\\/])(?:example|aihong)(?:[\\/]|$)/.test(resource.from)), '旧示例和研究模板不能作为独立发行目录');
  const require = createRequire(import.meta.url);
  const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
  const { FileMatcher } = builderRequire('app-builder-lib/out/fileMatcher.js');
  const resourceRoot = fileURLToPath(new URL('../resources', import.meta.url));
  const matches = new FileMatcher(resourceRoot, resourceRoot, (value: string) => value, resources.filter).createFilter();
  const included = (relative: string, directory = false) => matches(path.join(resourceRoot, relative), { isDirectory: () => directory });
  const structure = 'extensions/studio.aihong-interface-layout';
  const lambStructure = 'extensions/studio.hungry-lamb-interface-layout';
  for (const resourcePath of [
    'CONTENT-NOTICES.md',
    'godot/project.godot', 'godot/main.tscn', 'godot/player.gd', 'godot/story.gd',
    'godot/tools/canvas.gd', 'godot/tools/canvas_story.gd', 'godot/tools/pack.gd',
    'extensions/studio.base-1.1.0/extension.vns.json',
    'extensions/studio.card-catalog-1.0.0/extension.vns.json',
    'extensions/studio.card-catalog-1.0.0/assets/dawn.png',
    'extensions/studio.growth-1.0.0/extension.vns.json',
    'extensions/studio.inventory-1.0.0/extension.vns.json',
    'extensions/studio.tide-archive-1.2.0/extension.vns.json',
  ]) {
    assert.equal(included(resourcePath), true, resourcePath);
    assert.ok(readFileSync(path.join(resourceRoot, resourcePath), 'utf8').trim(), resourcePath);
  }
  for (const resourcePath of ['extensions/studio.wayfarer-gameplay/extension.vns.json', 'extensions/site/studio.neutral-tools-1.0.0/assets/image.png']) {
    assert.equal(included(resourcePath), true, resourcePath);
  }
  for (const resourcePath of [
    'example/project.vns.json',
    'godot-bin/Godot_v4.6.1-stable_win64.exe', 'licenses/godot-4.6.1/LICENSE.txt',
    'godot-bin/windows_debug_x86_64.exe', 'godot-bin/android_debug.apk', 'godot-bin/web_dlink_nothreads_debug.zip',
    'godot-bin/editor_data/settings.tres', 'godot/preview.tscn', 'godot/.godot/imported/cache.ctex', 'godot/sample/fixture.gd',
    'SAMPLE-CREDITS.md',
    'templates/aihong/project.vns.json',
    'templates/aihong/assets/original.png',
    'templates/hungry-lamb/project.vns.json',
    'templates/hungry-lamb/assets/original.png',
    'templates/studio-martial-growth/project.vns.json',
    'templates/studio-martial-growth/preview/cover.png',
    ...retiredTemplateFixtures.flatMap(slug => [`templates/${slug}/project.vns.json`, `templates/${slug}/preview/cover.png`]),
    'extensions/local.aihong-interface-1.0.1/extension.vns.json',
    'extensions/site/local.aihong-performance-1.0.0/assets/original.ogg',
    'extensions/local.hungry-lamb-interface-1.0.0/extension.vns.json',
    'extensions/site/local.hungry-lamb-interface-1.0.0/assets/original.ogg',
    `${lambStructure}/project.vns.json`,
    `${lambStructure}/extension.vns.json`,
    `${lambStructure}/preview/cover.png`,
    `${lambStructure}/assets/original.png`,
    `${lambStructure}-1.0.0/extension.vns.json`,
    'extensions/site/studio.hungry-lamb-interface-layout/preview/cover.png',
    'compatibility/aihong/assets/original.ttf',
    `${structure}/project.vns.json`,
    `${structure}/extension.vns.json`,
    `${structure}-1.0.0/extension.vns.json`,
    'extensions/site/studio.aihong-interface-layout/extension.vns.json',
    `${structure}/assets/original.png`,
    `${structure}/preview/cover.png`,
    `${structure}/original.ogg`,
    ...[...retiredExtensionFixtures, 'studio.wayfarer-2.0.1', 'studio.attribute-check-2.0.0', 'studio.martial-growth-1.1.1'].flatMap(folder => [
      `extensions/${folder}/project.vns.json`,
      `extensions/${folder}/extension.vns.json`,
      `extensions/site/${folder}/preview/cover.png`,
    ]),
    'tests/fixtures/retired-extensions/studio.neutral/project.vns.json',
  ]) assert.equal(included(resourcePath), false, resourcePath);
  const root = fileURLToPath(new URL('..', import.meta.url));
  const appFiles = new FileMatcher(root, root, (value: string) => value, configuration.build.files).createFilter();
  for (const slug of retiredTemplateFixtures) {
    const file = path.join(templateFixtureDirectory(root, slug), 'project.vns.json');
    assert.equal(appFiles(file, { isDirectory: () => false }), false, file);
  }
  const notice = readFileSync(path.join(resourceRoot, 'CONTENT-NOTICES.md'), 'utf8');
  assert.match(notice, /不再随附.*属性检定.*松风手札/);
  assert.match(notice, /不含第三方游戏的图片、音频或字体/);
  assert.match(notice, /不再随附「哀鸿·界面（结构版）」/);
  assert.match(notice, /完整原作外观、本机研究工程和可选兼容资源不属于默认发行内容/);
});
