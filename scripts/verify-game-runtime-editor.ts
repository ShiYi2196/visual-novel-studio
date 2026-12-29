import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { installDefaultBackgroundSource } from '../src/core/audio-source-defaults';
import { gameRuntimeSlots } from '../src/core/game-runtime';
import { ensureGameRuntimeUiPage } from '../src/core/game-runtime-ui';
import { createProject, makeId } from '../src/core/model';
import { playerPreferenceKeys } from '../src/core/preferences';
import { requireProjectFormat, componentV2ProjectFormat } from '../src/core/project-format';
import { insertUiObject } from '../src/core/ui-objects';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { dialogueIndicatorEditorAcceptance } from './lib/game-runtime-indicator-editor';

const objectName = '主菜单常驻服务';
const counterId = 'qa_game_counter';
const pageBoundId = 'qa_page_only_component';
const voiceId = 'qa_game_voice';
const graphName = '全局开场服务';
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

const acceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.playerDefaults = { ...project.playerDefaults, musicVolume: .61 };
    project.parameterSets = [...project.parameterSets ?? [], { id: 'qa_runtime_extra', name: '作者参数', kind: 'story' }];
    project.variables.push({ id: voiceId, name: '备用音效等级', type: 'number', initial: .55, persistent: false });
    project.characters.push({ id: 'qa_runtime_actor', name: '引路人', color: '#ABCDEF', expressions: [] });
    insertUiObject(project, 'ui:preferences', 'preferenceChoice', { text: '窗口模式', preference: 'fullscreen', selector: { options: [{ label: '全屏模式', value: true }, { label: '窗口模式', value: false }] }, x: .62, y: .14, width: .3, height: .08 });
    const counter = createBlueprintGraph('function', graphName);
    counter.id = counterId;
    counter.exposedInputs = [{ id: 'amount', name: '初始次数', direction: 'input', dataType: 'number', required: false }];
    counter.componentDefinition = { version: 2, fields: { amount: { type: 'number', defaultValue: 4 } }, events: [{ id: 'start', event: 'show', entryNodeId: counter.nodes[0].id }] };
    const pageBound = createBlueprintGraph('function', '需要页面对象的组件');
    pageBound.id = pageBoundId;
    pageBound.exposedInputs = [{ id: 'caption', name: '页面文字', direction: 'input', dataType: 'component', required: false }];
    pageBound.componentDefinition = { version: 2, fields: { caption: { type: 'component' } }, events: [{ id: 'start', event: 'show', entryNodeId: pageBound.nodes[0].id }] };
    project.blueprints.push(counter, pageBound);
    synchronizeBlueprintSignatures(project);
    requireProjectFormat(project, componentV2ProjectFormat);
    return project;
  },
  async run(context) {
    const editor = () => context.page.locator('[data-game-runtime-editor]:visible');
    const parameters = () => context.page.locator('.parameter-sets-workspace:visible');
    const inspector = () => editor().locator('.game-runtime-inspector');
    const openSettings = async () => {
      await button(context.page, '作品设置').click();
      const settings = context.page.getByRole('dialog', { name: '作品设置', exact: true });
      await button(settings, '全局界面').click();
      await expect(button(settings, '打开游戏运行时常驻对象')).toBeVisible();
      return settings;
    };
    const openRuntime = async () => {
      await button(await openSettings(), '打开游戏运行时常驻对象').click();
      await expect(editor()).toBeVisible();
    };
    const openRuntimeResource = async () => {
      await context.page.locator('[data-workspace-tab="assets"]').click();
      const resources = context.page.getByRole('region', { name: '资源管理器' });
      await resources.getByLabel('资源显示范围').selectOption('all');
      await resources.getByLabel('搜索资源和蓝图').fill('游戏运行时常驻对象');
      await resources.locator('[data-content-key="gameRuntime:game_runtime"]').dblclick();
      await expect(editor()).toBeVisible();
    };

    await context.check('旧作品显式创建并接续旧游戏设置，普通参数能直接定位和编辑', async () => {
      assert.equal((await context.read()).gameRuntime, undefined);
      await context.page.locator('[data-workspace-tab="variables"]').click();
      await context.page.locator('[data-parameter-set-id="parameters_game"]').click();
      await expect(parameters().locator('[data-builtin-preference]')).toHaveCount(playerPreferenceKeys.length);
      await button(parameters(), '将游戏设置转为普通参数').click();
      await expect(parameters().locator('[data-builtin-preference]')).toHaveCount(0);
      await openRuntime();
      const source = inspector().getByLabel('音乐音量来源', { exact: true });
      await expect(source).toHaveValue(/^parameter:/u);
      const voices = inspector().locator('[data-runtime-field="musicVolume"]');
      await expect(voices).toContainText('61%');
      await context.capture('game-runtime-migrated');
      await button(voices, '查看音乐音量关联参数').click();
      await expect(parameters().locator('[data-builtin-preference]')).toHaveCount(0);
      await expect(parameters().getByLabel('保存方式', { exact: true })).toHaveValue('local');
      const name = parameters().getByLabel('参数名称', { exact: true });
      await name.fill('背景音乐等级');
      await name.press('Enter');
      await parameters().getByRole('complementary', { name: '参数设置' }).locator('.parameter-behavior-reset > summary').click();
      await expect(parameters().getByLabel('参与恢复初始设置', { exact: true })).toBeChecked();
      await parameters().getByLabel('参与恢复初始设置', { exact: true }).uncheck();
      const converted = await context.save();
      const music = gameRuntimeSlots(converted).find(slot => slot.key === 'musicVolume')!;
      assert.equal(music.binding.source, 'parameter');
      const parameter = converted.variables.find(item => item.id === (music.binding.source === 'parameter' && music.binding.parameterId))!;
      assert.deepEqual([parameter.name, parameter.initial, parameter.persistent, parameter.resetWithSettings], ['背景音乐等级', .61, true, false]);
    });
    await context.check('资源管理器打开同一个资源，常驻对象和组件可以排序、启停和移除', async () => {
      await openRuntimeResource();
      const objects = editor().getByRole('navigation', { name: '常驻对象' });
      await button(objects, '添加常驻对象').click();
      const name = inspector().getByLabel('常驻对象名称');
      await name.fill(objectName);
      await name.press('Enter');
      await expect(objects.getByRole('button', { name: objectName, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await button(inspector(), '上移常驻对象').click();
      await expect(objects.locator('[data-runtime-object]').nth((await objects.locator('[data-runtime-object]').count()) - 2)).toContainText(objectName);
      const add = inspector().getByLabel('添加常驻组件');
      await expect(add.locator(`option[value="graph:${pageBoundId}"]`)).toHaveCount(0);
      await add.selectOption(`graph:${counterId}`);
      await button(inspector(), '挂载常驻组件').click();
      const counter = inspector().getByRole('article', { name: graphName });
      await expect(counter.getByLabel('初始次数 值')).toHaveValue('4');
      await counter.getByLabel('初始次数 值').fill('8');
      await counter.getByLabel('初始次数 值').press('Tab');
      await add.selectOption('audioSettings');
      await button(inspector(), '挂载常驻组件').click();
      const audio = inspector().getByRole('article', { name: '音频设置' });
      await audio.getByLabel('音乐音量来源').selectOption('constant');
      await expect(audio.getByRole('status')).toContainText('已经由');
      await audio.getByLabel('启用音频设置').uncheck();
      await expect(audio.getByRole('status')).toHaveCount(0);
      await audio.getByLabel('音乐音量来源').selectOption(`parameter:${voiceId}`);
      await button(audio, '上移音频设置').click();
      await expect(inspector().getByRole('article').first()).toHaveAttribute('data-runtime-builtin', 'audioSettings');
      await inspector().getByLabel('启用常驻对象').uncheck();
      await expect(objects.locator('[aria-pressed=true]')).toContainText('停用');
      const saved = await context.save();
      const object = saved.gameRuntime!.objects.find(item => item.name === objectName)!;
      assert.equal(object.enabled, false);
      assert.deepEqual(object.components[0].builtin?.fields.musicVolume, { source: 'parameter', parameterId: voiceId });
      assert.deepEqual(object.components[1].behavior?.inputs.amount, { source: 'constant', value: 8 });
      await button(audio, '移除音频设置').click();
      await expect(audio).toHaveCount(0);
      await button(inspector(), '删除常驻对象').click();
      await expect(objects.getByText(objectName, { exact: true })).toHaveCount(0);
      const afterDelete = await context.save();
      assert.ok(!afterDelete.gameRuntime?.objects.some(item => item.id === object.id));
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`游戏运行 ${theme} 199px 无横向溢出`, async () => {
      await context.setTheme(theme);
      await openRuntime();
      const original = await editor().evaluate(element => element.getAttribute('style'));
      try {
        await editor().evaluate(element => { (element as HTMLElement).style.width = '199px'; });
        await context.assertNoHorizontalOverflow(theme, inspector());
        const box = await editor().boundingBox();
        assert.equal(box?.width, 199);
        await context.capture(`game-runtime-199-${theme}`, editor());
      } finally {
        await editor().evaluate((element, style) => { if (style === null) element.removeAttribute('style'); else element.setAttribute('style', style); }, original);
      }
    });
    await context.check('迁移后的下拉选项仍由组件编辑，并能切回普通参数输入', async () => {
      await context.design('preferences');
      const choice = (await context.read()).ui.components.find(component => component.kind === 'preferenceChoice')!;
      await context.selectObject(choice.objectId!);
      const source = context.page.getByLabel('选项来源', { exact: true });
      await expect(source).toHaveValue('component');
      const options = context.page.locator('[data-ui-inspector-group="control-choice-options"]');
      if (await options.getAttribute('open') === null) await options.locator(':scope > summary').click();
      await expect(options.getByLabel('选项 1 文字', { exact: true })).toHaveValue('全屏模式');
      await expect(options.getByLabel('选项 2 文字', { exact: true })).toHaveValue('窗口模式');
      await options.getByLabel('选项 2 文字', { exact: true }).fill('使用窗口');
      await options.getByLabel('选项 2 文字', { exact: true }).press('Tab');
      await expect(context.page.locator('.ui-canvas .ui-choice-face').filter({ hasText: '使用窗口' })).toBeVisible();
      await context.capture('game-runtime-component-options');
      await source.selectOption('parameter');
      await expect(context.page.getByLabel('选项 1 文字', { exact: true })).toHaveCount(0);
      await button(context.page, '撤销').click();
      await expect(source).toHaveValue('component');
      const saved = await context.save();
      const selector = saved.ui.components.find(component => component.id === choice.id)!.selector!;
      assert.deepEqual(selector.options, [{ label: '全屏模式', value: true }, { label: '使用窗口', value: false }]);
      assert.equal(selector.optionsSource, 'component');
    });
  },
};

const backgroundSettings: DesktopAcceptanceModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.playerDefaults = { textSpeed: 15, musicVolume: .5, voiceVolume: .75 };
    ensureGameRuntimeUiPage(project);
    installDefaultBackgroundSource(project, makeId);
    return project;
  },
  async run(context) {
    const open = async () => {
      await context.page.locator('[data-workspace-tab="variables"]').click();
      const card = context.page.locator('[data-parameter-set-id="parameters_game"]');
      await expect(card).toContainText(playerPreferenceKeys.length + ' 个参数');
      await card.click();
      await expect(context.page.locator('[data-builtin-preference]')).toHaveCount(playerPreferenceKeys.length);
    };
    const music = () => context.page.locator('[data-builtin-preference="musicVolume"]');
    await context.check('只有背景音乐常驻对象时，可查找和编辑全部内置游戏设置', async () => {
      await open();
      await expect(context.page.locator('[data-builtin-preference="textSpeed"]')).toContainText('15 字/秒');
      await expect(context.page.locator('[data-builtin-preference="voiceVolume"]')).toContainText('75%');
      const search = context.page.getByLabel('搜索参数集或参数');
      await search.fill('音乐音量');
      await expect(music()).toContainText('50%');
      await music().click();
      const field = context.page.getByLabel('初始音乐音量', { exact: true });
      await field.fill('42');
      await field.press('Tab');
      await search.clear();
      await expect(music()).toContainText('42%');
      await context.capture('background-settings');
      await expect(context.page.locator('.preference-group h3')).toHaveText(['对话与播放', '音量', '窗口']);
      const saved = await context.save();
      assert.deepEqual(saved.playerDefaults, { textSpeed: 15, musicVolume: .42, voiceVolume: .75 });
      assert.equal(saved.variables.length, 0);
    });
    await context.check('从列表和详情切换菜单显示，连续修改可逐项撤销，搜索只保留命中分组', async () => {
      const page = context.page;
      const toggle = (name: string) => button(page, '在默认菜单显示' + name);
      const visible = page.getByLabel('显示在默认设置菜单', { exact: true });
      const ambient = toggle('环境音量');
      await ambient.click();
      await expect(ambient).toHaveAttribute('aria-pressed', 'false');
      await expect(visible).not.toBeChecked();
      await toggle('音乐音量').click();
      await expect(visible).not.toBeChecked();
      await button(page, '撤销').click();
      await expect(visible).toBeChecked();
      await expect(ambient).toHaveAttribute('aria-pressed', 'false');
      await button(page, '重做').click();
      await expect(visible).not.toBeChecked();
      await visible.check();
      await expect(toggle('音乐音量')).toHaveAttribute('aria-pressed', 'true');
      const search = page.getByLabel('搜索参数集或参数');
      await search.fill('环境音量');
      await expect(page.locator('.preference-group h3')).toHaveText(['音量']);
      await expect(page.locator('[data-builtin-preference]')).toHaveCount(1);
      await expect(visible).not.toBeChecked();
      await search.clear();
      await context.setTheme('codexLight');
      await context.setWindowWidth(1024);
      await context.assertNoHorizontalOverflow('设置列表', page.locator('.parameter-set-main:visible'));
      await context.assertNoHorizontalOverflow('设置详情', page.locator('.preference-detail:visible'));
      const tops = await page.locator('.preference-detail .parameter-range-fields input').evaluateAll(inputs => inputs.map(input => input.getBoundingClientRect().top));
      assert.equal(tops.length, 3);
      assert.ok(Math.max(...tops) - Math.min(...tops) < 2);
      await context.capture('menu-visibility-light');
      const saved = await context.save();
      assert.deepEqual(saved.playerPreferenceSettings, { ambientVolume: { visible: false } });
      assert.equal(saved.playerDefaults?.musicVolume, .42);
    });
    await context.check('重开工程后参数集与全局界面显示相同的玩家初始值', async () => {
      await context.reopen();
      await open();
      await expect(music()).toContainText('42%');
      await expect(button(context.page, '在默认菜单显示环境音量')).toHaveAttribute('aria-pressed', 'false');
      await button(context.page, '作品设置').click();
      const settings = context.page.getByRole('dialog', { name: '作品设置', exact: true });
      await button(settings, '全局界面').click();
      await settings.locator('summary').filter({ hasText: '玩家初始设置' }).click();
      await expect(settings.getByLabel('初始音乐音量', { exact: true })).toHaveValue('0.42');
      await button(settings, '关闭作品设置').click();
    });
    await context.check('方向键跨分组和自定义参数移动，恢复单项后保存', async () => {
      const page = context.page;
      const row = (key: string) => page.locator('[data-builtin-preference="' + key + '"]');
      await row('ambientVolume').click();
      await button(page, '恢复这一项的默认设置').click();
      await expect(button(page, '在默认菜单显示环境音量')).toHaveAttribute('aria-pressed', 'true');
      await row('dialogueOpacity').press('ArrowDown');
      await expect(row('masterVolume')).toBeFocused();
      await row('masterVolume').press('Home');
      await expect(row('textSpeed')).toBeFocused();
      await button(page.locator('.parameter-add-kinds'), '开关').click();
      const custom = page.locator('.parameter-table [data-parameter-id]');
      await expect(custom).toHaveCount(1);
      await custom.press('ArrowUp');
      await expect(row('windowSize')).toBeFocused();
      await expect(page.getByLabel('初始窗口分辨率', { exact: true })).toBeVisible();
      await row('windowSize').press('ArrowDown');
      await expect(custom).toBeFocused();
      await expect(page.getByLabel('参数设置', { exact: true })).toBeVisible();
      const saved = await context.save();
      assert.equal(saved.playerPreferenceSettings, undefined);
      assert.equal(saved.variables.length, 1);
      assert.equal(saved.playerDefaults?.musicVolume, .42);
    });
  },
};

await runDesktopAcceptance({ artifactFolder: process.env.VNS_GAME_RUNTIME_EDITOR_ARTIFACT ?? 'game-runtime-object-name-2026-12-04', label: '游戏运行时常驻对象编辑', modules: { 'runtime-editor': acceptance, 'dialogue-indicator': dialogueIndicatorEditorAcceptance, 'background-settings': backgroundSettings } });
