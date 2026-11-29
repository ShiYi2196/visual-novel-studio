import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { connectPageToStory } from '../../src/core/game-flow';
import { createProject } from '../../src/core/model';
import { pageAndBindingFormat } from '../../src/core/project-format';
import { addUiObjectPageMedia, insertUiObject } from '../../src/core/ui-objects';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiPageOptions, openUiPageSettings } from './ui-design-controls';

const pageId = 'qa_page_settings';
const initialName = '港口日志';
const renamed = '港口工作日志与夜间巡查记录';
const legacyPageId = 'qa_legacy_dialog';
const deletePageId = 'qa_delete_view';
const baseLabel = '本页功能组件';
const panelMenu = '页面更多设置';
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

export const pageSettingsAcceptance: PagePresetsDesktopModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.customPages.push(
      { id: pageId, name: initialName, modal: true, components: [] },
      { id: legacyPageId, name: '旧版复核弹窗', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true }, components: [],
        background: '#272527', appearance: { fontSize: 31, clickSoundId: '' }, dialogMotion: { preset: 'scale', duration: .2 } },
      { id: deletePageId, name: '可删除页面', modal: true, components: [] },
    );
    project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'native', showQuickMenu: true, stageViewport: { x: .05, y: .05, width: .9, height: .9, fit: 'contain' } } };
    const object = insertUiObject(project, pageId, undefined, { name: '页面声音管理' });
    addUiObjectPageMedia(project, pageId, object.id, 'audio');
    addUiObjectPageMedia(project, pageId, object.id, 'sound');
    object.editor = { locked: true };
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    connectPageToStory(project, pageId, passage.id, passage.lines[0].id);
    project.schemaVersion = pageAndBindingFormat(project);
    return project;
  },
  async run(context) {
    const settings = async (id: string, group?: string) => {
      await context.design(id);
      const result = await openUiPageSettings(context.page, group);
      await expect(result).toHaveAttribute('data-page-id', id);
      return result;
    };
    const inspector = () => context.page.locator('.ui-inspector:visible');
    const panel = () => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const group = (view: Locator, id: string) => view.locator(`details[data-ui-inspector-group="${id}"]`);
    const openGroup = async (view: Locator, id: string) => {
      const fold = group(view, id);
      await expect(fold).toBeVisible();
      if (await fold.getAttribute('open') === null) await fold.locator(':scope > summary').click();
      await expect(fold).toHaveJSProperty('open', true);
      return fold;
    };
    const selectedMember = () => inspector().locator('[data-ui-object-component][data-ui-member-focused="true"]');

    await context.check('内置名称只读，自定义名称按提交改名、可撤销且使用引用保持', async () => {
      const builtin = await settings('ui:main');
      await expect(builtin.locator('.ui-page-name')).toBeVisible();
      await expect(builtin.getByLabel('自定义页面名称', { exact: true })).toHaveCount(0);
      await expect(builtin.locator('.ui-inspector-meta-row')).toContainText('基础界面');

      const view = await settings(pageId);
      const name = view.getByLabel('自定义页面名称', { exact: true });
      const usage = button(view, '页面使用位置');
      await expect(usage).toContainText(/被 [1-9]\d* 处调用/u);
      await expect(view.locator('.ui-inspector-meta-row')).toContainText('各方案共用');
      await expect(view.locator('[data-ui-inspector-group="page-legacy-settings"]')).toHaveCount(0);
      const usageText = await usage.locator('small').innerText();
      await name.fill('此改名不会提交');
      await name.press('Escape');
      await expect(name).toHaveValue(initialName);
      await name.fill(renamed);
      await name.press('Enter');
      await expect(name).toHaveValue(renamed);
      await expect(context.page.getByLabel('设计页面', { exact: true }).locator(`option[value="${pageId}"]`)).toHaveText(renamed);
      await expect(usage.locator('small')).toHaveText(usageText);
      await button(context.page, '撤销').click();
      await expect((await openUiPageSettings(context.page)).getByLabel('自定义页面名称', { exact: true })).toHaveValue(initialName);
      await button(context.page, '重做').click();
      await expect((await openUiPageSettings(context.page)).getByLabel('自定义页面名称', { exact: true })).toHaveValue(renamed);
      await usage.click();
      const uses = context.page.getByRole('dialog', { name: '页面使用位置', exact: true });
      await expect(uses.getByRole('heading')).toContainText(renamed);
      await expect(uses.locator('.page-connection-usage').first()).toContainText(/打开位置 · [1-9]/u);
      await button(uses, '关闭页面使用位置').click();
      context.evidence.renamedPage = { id: pageId, previous: initialName, name: renamed, usage: usageText };
    });

    await context.check('页面数据与操作按需模态打开，完成后还焦，删除入口显示影响确认', async () => {
      const view = await settings(pageId);
      const opener = button(view, panelMenu);
      await expect(view.locator('[data-page-capabilities]')).toHaveCount(0);
      await opener.click();
      const menu = context.page.getByRole('dialog', { name: panelMenu, exact: true });
      await button(menu, '查看页面数据与操作…').click();
      const dialog = context.page.getByRole('dialog', { name: '页面数据与操作', exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('aria-modal', 'true');
      await expect(menu).toBeHidden();
      await expect(dialog.locator(`[data-page-capabilities="${pageId}"]`)).toBeVisible();
      await expect(button(dialog, '完成')).toBeFocused();
      await context.capture('page-data-dialog', dialog);
      await button(dialog, '完成').press('Escape');
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();

      const target = await settings(deletePageId);
      await button(target, panelMenu).click();
      await button(context.page.getByRole('dialog', { name: panelMenu, exact: true }), '删除自定义页面').click();
      const deletion = context.page.getByRole('dialog', { name: '删除页面及影响', exact: true });
      await expect(deletion.getByRole('heading')).toContainText('可删除页面');
      await button(deletion, '取消').click();
      await expect(target.getByLabel('自定义页面名称', { exact: true })).toHaveValue('可删除页面');
    });

    await context.check('同一锁定对象的两个功能入口分别定位实际组件卡', async () => {
      let view = await settings(pageId, baseLabel);
      await button(view, '定位页面音乐').click();
      await expect(selectedMember()).toContainText('页面音乐');
      await expect(selectedMember().locator(':scope > details')).toHaveJSProperty('open', true);
      const audioId = await selectedMember().getAttribute('data-ui-object-component');
      view = await openUiPageSettings(context.page, baseLabel);
      await button(view, '定位页面交互音效').click();
      await expect(selectedMember()).toContainText('页面交互音效');
      await expect(selectedMember().locator(':scope > details')).toHaveJSProperty('open', true);
      const soundId = await selectedMember().getAttribute('data-ui-object-component');
      const original = await context.read();
      const components = original.ui.customPages.find(item => item.id === pageId)!.components;
      assert.ok(audioId && soundId && audioId !== soundId);
      assert.equal(components.find(item => item.id === audioId)?.objectId, components.find(item => item.id === soundId)?.objectId);
      context.evidence.sameObjectMembers = { audioId, soundId };
    });

    await context.check('页面音乐与控制器可快捷添加、定位，音乐对象和组件一次撤销', async () => {
      let view = await settings('ui:main', baseLabel);
      const audio = button(view, '添加页面音乐');
      await audio.click();
      await expect(selectedMember()).toContainText('页面音乐');
      const memberId = await selectedMember().getAttribute('data-ui-object-component');
      assert.ok(memberId);
      await expect(button(context.page, '撤销')).toBeEnabled();
      await button(context.page, '撤销').click();
      view = await openUiPageSettings(context.page, baseLabel);
      await expect(button(view, '添加页面音乐')).toBeEnabled();
      await expect(context.page.getByRole('tree', { name: '界面对象树', exact: true }).getByRole('treeitem').filter({ hasText: '页面音乐' })).toHaveCount(0);

      await button(view, '添加页面控制器').click();
      await expect(context.page.getByRole('tab', { name: '对象设置', exact: true })).toHaveAttribute('aria-selected', 'true');
      view = await openUiPageSettings(context.page, baseLabel);
      await expect(button(view, '定位页面控制器')).toBeVisible();
      const review = view.locator('[data-page-feature="controller"] > details');
      await expect(review).toHaveJSProperty('open', false);
      await review.locator(':scope > summary').click();
      await expect(button(review, '接管剩余配置')).toBeVisible();
      await review.locator(':scope > summary').click();
      await button(view, '定位页面控制器').click();
      await expect(context.page.getByRole('tab', { name: '对象设置', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue('标题控制器');
      const say = await settings('ui:say', baseLabel);
      await expect(button(say, '添加对白继续提示')).toBeEnabled();
      await expect(button(say, '添加演出显示')).toBeEnabled();
      const legacy = await openGroup(say, 'page-legacy-settings');
      await expect(legacy.locator('[data-page-legacy-setting="stageViewport"]')).toBeVisible();
      await expect(legacy.locator('[data-page-legacy-setting="native"]')).toBeVisible();
      await expect(legacy.locator('[data-page-legacy-setting="quickMenu"]')).toBeVisible();
    });

    await context.check('旧设置按需出现，移除旧动效并无损转入显式静音', async () => {
      let view = await settings(legacyPageId, '旧版兼容配置');
      const legacy = group(view, 'page-legacy-settings');
      await expect(legacy.locator('[data-page-legacy-setting="background"]')).toContainText('#272527');
      await expect(legacy.locator('[data-page-legacy-setting="motion"]')).toContainText('中心缩放弹出');
      await expect(view.locator('[data-ui-inspector-group="page-capabilities"]')).toHaveCount(0);
      await context.capture('legacy-page-settings', panel());
      await button(legacy, '清除旧版弹窗动效').click();
      await expect(legacy.locator('[data-page-legacy-setting="motion"]')).toHaveCount(0);
      await button(legacy, '转入页面交互音效组件').click();
      await expect(selectedMember()).toContainText('页面交互音效');
      view = await openUiPageSettings(context.page, '旧版兼容配置');
      await expect(group(view, 'page-legacy-settings').locator('[data-page-legacy-setting="appearance"]')).toContainText('31');
      const saved = await context.save();
      const page = saved.ui.customPages.find(item => item.id === legacyPageId)!;
      assert.equal(page.dialogMotion, undefined);
      assert.equal(page.background, '#272527');
      assert.deepEqual(page.appearance, { fontSize: 31 });
      assert.ok(page.components.some(item => item.pageSound?.clickSoundId === null));
      assert.ok(!saved.ui.components.some(item => item.page === 'main' && item.pageAudio), '撤销不应留下音乐组件。');
    });

    await context.check('舞台入口由页面设置折叠管理，深浅 199px 可编辑且菜单不越界', async () => {
      const view = await settings(pageId);
      const toolbar = await openUiPageOptions(context.page);
      await expect(toolbar.getByText('舞台交互玩法', { exact: true })).toHaveCount(0);
      await button(toolbar, '关闭页面选项').click();
      await expect(group(view, 'page-stage-interaction')).toHaveJSProperty('open', false);
      const stage = await openGroup(view, 'page-stage-interaction');
      await button(stage, '创建独立舞台玩法').click();
      await expect(stage.locator('[data-stage-object-editor]')).toBeVisible();
      await openGroup(view, 'page-behavior');
      await openGroup(view, 'page-events');
      await openGroup(view, 'page-feature-index');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await context.narrowTo199(panel());
        await context.assertNoHorizontalOverflow(`${theme}-page-settings-stage`, panel(), 199);
        await stage.locator(':scope > summary').scrollIntoViewIfNeeded();
        await context.capture(`${theme}-199-page-stage`, panel());
        const opener = button(view, panelMenu);
        await opener.click();
        const menu = context.page.getByRole('dialog', { name: panelMenu, exact: true });
        await context.assertPopoverFits(`${theme}-page-settings-menu`, menu);
        await context.capture(`${theme}-199-page-settings-menu`);
        await button(menu, '关闭页面更多设置').click();
      }
      await context.restoreWidth();
      const saved = await context.save();
      const stageGame = saved.minigames.find(game => game.uiPageId === pageId);
      assert.deepEqual(stageGame?.stageObjects, []);
      assert.ok(saved.blueprints.some(graph => graph.id === stageGame?.blueprintId && graph.kind === 'minigame'));
      context.evidence.stage = { pageId, id: stageGame?.id, graph: stageGame?.blueprintId };
    });
  },
};
