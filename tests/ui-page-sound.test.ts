import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createProject, effectiveUiTheme, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { pageAndBindingFormat } from '../src/core/project-format';
import { projectUiObjectComponents } from '../src/core/ui-object-projection';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { pageSoundSetting, uiPageMediaAssetProblems, uiPageMediaProblems } from '../src/core/ui-page-media';
import { adoptLegacyUiPageMedia } from '../src/core/ui-page-media-authoring';
import { uiPropertyApplies, uiPropertyDefaults } from '../src/core/ui-properties';
import { uiClickSound, uiHoverSound } from '../src/core/ui-sound';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { compileProject } from '../src/runtime/compiler';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';

function fixture() {
  const project = createProject('页面交互音效');
  project.assets.push(
    ...['global_hover', 'global_click', 'page_hover', 'page_click', 'own_click'].map(id => ({ id, name: id, kind: 'audio' as const, path: `assets/${id}.ogg` })),
    { id: 'title_backdrop', name: '标题原图', kind: 'image', path: 'assets/title.png' },
    { id: 'variant_backdrop', name: '派生原图', kind: 'image', path: 'assets/variant.png' },
  );
  Object.assign(project.ui, { hoverSoundId: 'global_hover', clickSoundId: 'global_click' });
  const button: UiComponent = { id: 'start_button', page: 'main', kind: 'button', text: '开始', x: .2, y: .2, width: .2, height: .1, action: 'start' };
  project.ui.components.push(button);
  return { project, button };
}

const schemeProject = (project: Project, activeInstanceId?: string): Project => ({ ...project, ui: { ...project.ui, activeInstanceId } });

test('仅实际添加页面交互音效才升级到格式 21，旧工程和页面音乐继续可读', () => {
  const { project } = fixture();
  assert.equal(pageAndBindingFormat(project), 1);
  const old = structuredClone(project);
  const owner = insertUiObject(project, 'ui:main');
  const audio = addUiObjectPageMedia(project, 'ui:main', owner.id, 'audio');
  assert.equal(project.schemaVersion, 20);
  assert.equal(pageAndBindingFormat(project), 20);
  const musicOnly = structuredClone(project);
  const sound = addUiObjectPageMedia(project, 'ui:main', owner.id, 'sound');
  sound.pageSound = { version: 1, clickSoundId: 'page_click', hoverSoundId: null };
  assert.equal(project.schemaVersion, 21);
  assert.equal(pageAndBindingFormat(project), 21);
  const stored = JSON.parse(JSON.stringify(project));
  const inactive = structuredClone(project);
  inactive.ui.components.find(component => component.id === sound.id)!.active = false;
  assert.equal(pageAndBindingFormat(inactive), 22);
  for (const schema of [projectSchema, projectDraftSchema]) {
    assert.equal(schema.parse(old).schemaVersion, 1);
    assert.equal(schema.parse(musicOnly).schemaVersion, 20);
    for (const [snapshot, version] of [[musicOnly, 20], [stored, 21], [inactive, 22]] as const) {
      const downgraded = schema.safeParse({ ...snapshot, schemaVersion: version - 1 });
      assert.ok(!downgraded.success);
      assert.ok(downgraded.error.issues.some(issue => issue.path.join('.') === 'schemaVersion' && issue.message.includes(`需要工程格式 ${version}。`)));
    }
    assert.deepEqual(schema.parse(stored).ui.components.find(component => component.id === sound.id)?.pageSound, sound.pageSound);
    assert.equal(schema.parse({ ...inactive, schemaVersion: 22 }).ui.components.find(component => component.id === sound.id)?.active, false);
  }
  const projected = projectUiObjectComponents(project.ui.components).find(component => component.id === sound.id);
  assert.deepEqual([projected?.width, projected?.height], [0, 0]);
  for (const media of [audio, sound]) {
    assert.equal(uiPropertyApplies(media, 'active'), true);
    for (const property of ['visible', 'opacity', 'x', 'enabled'] as const) assert.equal(uiPropertyApplies(media, property), false, property);
  }
  assert.deepEqual(pageSoundSetting(inactive, 'ui:main'), { hoverSoundId: 'global_hover', clickSoundId: 'global_click' });
  owner.visible = false;
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), { hoverSoundId: undefined, clickSoundId: 'page_click' });
  assert.ok(!createUiLayoutRuntime(project).includes(sound.id));
  assert.throws(() => addUiObjectPageMedia(project, 'ui:main', owner.id, 'sound'), /已有/);
  const duplicates = uiPageMediaProblems([...project.ui.components, { ...sound, id: 'duplicate_sound' }]);
  assert.equal(duplicates.length, 2);
  assert.ok(duplicates.every(problem => problem.message.includes('只能有一个页面交互音效')));
});

test('控件优先于页面组件，单项沿用不会吞掉另一项音效，null 不回退', () => {
  const { project, button } = fixture();
  project.ui.pages = { main: { appearance: { hoverSoundId: 'page_hover' } } };
  const owner = insertUiObject(project, 'ui:main');
  const sound = addUiObjectPageMedia(project, 'ui:main', owner.id, 'sound');
  sound.pageSound!.clickSoundId = 'page_click';
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), { hoverSoundId: 'page_hover', clickSoundId: 'page_click' });
  assert.equal(uiHoverSound(project, button), 'page_hover');
  assert.equal(uiClickSound(project, button), 'page_click');
  sound.pageSound!.hoverSoundId = null;
  assert.equal(uiHoverSound(project, button), undefined);
  button.hoverSoundId = 'global_hover';
  button.clickSoundId = null;
  assert.equal(uiHoverSound(project, button), 'global_hover');
  assert.equal(uiClickSound(project, button), undefined);
  assert.equal(uiPropertyDefaults(project, [button]).start_button.clickSound, '');
  delete sound.pageSound!.clickSoundId;
  delete button.clickSoundId;
  assert.equal(uiClickSound(project, button), 'global_click');
  project.ui.pages.main!.appearance!.clickSoundId = '';
  assert.equal(uiClickSound(project, button), undefined);
  sound.pageSound!.clickSoundId = 'title_backdrop';
  sound.pageSound!.hoverSoundId = 'missing_sound';
  assert.deepEqual(uiPageMediaAssetProblems(project), [
    { ui: { page: 'main', componentId: sound.id }, message: '素材不存在或格式不匹配：missing_sound' },
    { ui: { page: 'main', componentId: sound.id }, message: '素材不存在或格式不匹配：标题原图' },
  ]);
});

test('转入按钮音效只接管目标页，拒绝改变派生方案原有的独立配置', () => {
  const { project } = fixture();
  project.ui.instances = [
    { id: 'night', name: '夜间方案', components: [], pages: { main: { appearance: { hoverSoundId: '' } } } },
    { id: 'winter', name: '冬季方案', baseUiId: 'night', components: [] },
  ];
  const before = structuredClone(project);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'sound'), /夜间方案.*页面交互音效/);
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'night';
  const soundId = adoptLegacyUiPageMedia(project, 'sound');
  assert.deepEqual(project.ui.instances?.[0].components.find(component => component.id === soundId)?.pageSound, { version: 1, hoverSoundId: null, clickSoundId: 'global_click' });
  assert.equal(uiHoverSound(schemeProject(project, 'winter'), undefined, 'ui:main'), undefined);
  assert.equal(uiHoverSound(schemeProject(project), undefined, 'ui:main'), 'global_hover');
  const settingsId = adoptLegacyUiPageMedia(project, 'sound', 'ui:preferences');
  assert.equal(project.ui.instances?.[0].components.find(component => component.id === settingsId)?.page, 'preferences');
  assert.equal(project.ui.hoverSoundId, 'global_hover');
});

test('标题背景转入最底层的图片对象，基础与派生方案各自保持原图', () => {
  const { project, button } = fixture();
  button.layer = -5;
  project.ui.menuBackgroundId = 'title_backdrop';
  project.ui.instances = [{ id: 'night', name: '独立背景', components: [], parameters: { menuBackgroundId: 'variant_backdrop' } }];
  const before = structuredClone(project);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'background'), /独立背景.*标题背景/);
  assert.deepEqual(project, before);
  const custom = structuredClone(project);
  custom.ui.instances = [{ id: 'custom_title', name: '自定义标题', components: [], pages: { main: { layout: 'custom' } } }];
  assert.throws(() => adoptLegacyUiPageMedia(custom, 'background'), /自定义标题.*标题背景/);
  const base = structuredClone(project);
  base.ui.instances = [{ id: 'inherit_title', name: '沿用背景', components: [] }];
  const baseId = adoptLegacyUiPageMedia(base, 'background');
  assert.equal(base.ui.menuBackgroundId, undefined);
  assert.equal(base.ui.components.find(component => component.id === baseId)?.assetId, 'title_backdrop');

  project.ui.activeInstanceId = 'night';
  const componentId = adoptLegacyUiPageMedia(project, 'background');
  const members = project.ui.instances?.[0].components ?? [];
  const image = members.find(component => component.id === componentId), owner = members.find(component => component.id === image?.objectId);
  assert.ok(image && owner?.objectRoot);
  assert.deepEqual([owner.name, owner.x, owner.y, owner.width, owner.height, owner.layer], ['标题背景', 0, 0, 1, 1, -6]);
  assert.equal(image.assetId, 'variant_backdrop');
  assert.equal(image.style?.imageFit, 'cover');
  assert.equal(project.ui.instances?.[0].parameters?.menuBackgroundId, '');
  assert.equal(effectiveUiTheme(schemeProject(project).ui).menuBackgroundId, 'title_backdrop');
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  assert.match(compiled.files['game/screens.rpy'], /screen main_menu\(\):[\s\S]*?use vn_components_main_background\s+add Solid\("#00000070"\)[\s\S]*?textbutton/);
});

test('编译后的系统菜单、自制按钮和普通自定义页读取各自音效，不生成媒体面板', () => {
  const { project, button } = fixture();
  button.clickSoundId = 'own_click';
  const owner = insertUiObject(project, 'ui:main');
  const sound = addUiObjectPageMedia(project, 'ui:main', owner.id, 'sound');
  sound.pageSound = { version: 1, hoverSoundId: null, clickSoundId: 'page_click' };
  project.ui.customPages.push({ id: 'investigate', name: '调查', components: [], modal: true });
  const customOwner = insertUiObject(project, 'investigate');
  const customSound = addUiObjectPageMedia(project, 'investigate', customOwner.id, 'sound');
  customSound.pageSound = { version: 1, hoverSoundId: 'page_hover', clickSoundId: null };
  assert.equal(uiClickSound(project, undefined, 'investigate'), undefined);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  const screens = compiled.files['game/screens.rpy'];
  assert.match(screens, /style vn_page_main_button:\s+hover_sound None\s+activate_sound vn_ui_feedback_file\("assets\/page_click\.ogg",/);
  assert.match(screens, /Function\(vn_ui_play_click, "start_button"\)/);
  assert.match(screens, /textbutton "继续"[^\n]+hover_sound vn_ui_page_sound_path\("investigate", ["']hoverSound["']/);
  assert.doesNotMatch(screens, new RegExp(`screen vn_components_main_component_${sound.id}|screen vn_components_custom_investigate_component_${customSound.id}`));
  const runtime = compiled.files['game/00-vn-ui.rpy'];
  assert.match(runtime, /"start_button": None/);
  assert.match(runtime, /"start_button": \{[^\n]*"clickSound": "own_click"/);
});

test('已撤下的哀鸿界面结构版不再出现在随附扩展库与打包清单', async context => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const tempRoot = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  await fs.mkdir(tempRoot, { recursive: true });
  const cache = await fs.mkdtemp(path.join(await fs.realpath(tempRoot), 'vns-page-sound-'));
  context.after(() => fs.rm(cache, { recursive: true, force: true }));
  const library = new ExtensionLibrary(cache, path.join(root, 'resources', 'extensions'));
  const listed = await library.list();
  assert.ok(!listed.some(item => item.id === 'studio.aihong-interface-layout'));
  assert.deepEqual(await library.getProblems(), []);
  const packageJson = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')) as { build?: { extraResources?: Array<{ filter?: string[] }> } };
  const extensionResource = packageJson.build?.extraResources?.find(entry => Array.isArray(entry.filter) && entry.filter.includes('!extensions/**/studio.aihong-interface-layout{,-*}/**'));
  assert.ok(extensionResource);
});
