import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { connectPageToStory } from '../../src/core/game-flow';
import { createProject } from '../../src/core/model';
import { pageAndBindingFormat } from '../../src/core/project-format';
import { insertUiObject } from '../../src/core/ui-objects';
import { addUiAudioSource } from '../../src/core/ui-audio-source';
import { addUiObjectStageDisplay } from '../../src/core/ui-objects';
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
    addUiObjectStageDisplay(project, pageId, object.id);
    addUiAudioSource(project, pageId, object.id);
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

    await context.check('页面名称按提交改名、可撤销且使用引用保持', async () => {
      const builtin = await settings('ui:main');
      const systemName = builtin.getByLabel('页面名称', { exact: true });
      await expect(systemName).toBeVisible();
      const previousName = await systemName.inputValue();
      await systemName.fill('临时标题');
      await systemName.press('Escape');
      await expect(systemName).toHaveValue(previousName);
      await expect(builtin.getByLabel('自定义页面名称', { exact: true })).toHaveCount(0);
      await expect(builtin.locator('.ui-inspector-meta-row')).toContainText('基础界面');

      const view = await settings(pageId);
      const name = view.getByLabel('自定义页面名称', { exact: true });
      const usage = button(view, '页面入口');
      await expect(usage).toContainText(/[1-9]\d* 处打开/u);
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
      const uses = context.page.getByRole('dialog', { name: '页面入口', exact: true });
      await expect(uses.getByRole('heading')).toContainText(renamed);
      await expect(uses.locator('.page-connection-usage').first()).toContainText(/打开位置 · [1-9]/u);
      await button(uses, '关闭页面入口').click();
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

    await context.check('锁定对象的演出入口定位组件，普通音源不列为页面功能', async () => {
      let view = await settings(pageId, baseLabel);
      await button(view, '定位演出显示').click();
      await expect(selectedMember()).toContainText('演出显示');
      await expect(selectedMember().locator(':scope > details')).toHaveJSProperty('open', true);
      const audioId = await selectedMember().getAttribute('data-ui-object-component');
      view = await openUiPageSettings(context.page, baseLabel);
      await expect(view.locator('[data-page-feature="pageSound"]')).toHaveCount(0);
      const original = await context.read();
      const components = original.ui.customPages.find(item => item.id === pageId)!.components;
      const soundId = components.find(item => item.audioSource && item.id !== audioId)?.id;
      assert.ok(audioId && soundId && audioId !== soundId);
      assert.equal(components.find(item => item.id === audioId)?.objectId, components.find(item => item.id === soundId)?.objectId);
      context.evidence.sameObjectMembers = { audioId, soundId };
    });

    await context.check('页面功能可快捷添加、定位并整步撤销，不再提供控制器接管', async () => {
      let view = await settings('ui:main', baseLabel);
      const audio = button(view, '添加演出显示');
      await audio.click();
      await expect(selectedMember()).toContainText('演出显示');
      const memberId = await selectedMember().getAttribute('data-ui-object-component');
      assert.ok(memberId);
      await expect(button(context.page, '撤销')).toBeEnabled();
      await button(context.page, '撤销').click();
      view = await openUiPageSettings(context.page, baseLabel);
      await expect(button(view, '添加演出显示')).toBeEnabled();
      await expect(context.page.getByRole('tree', { name: '界面对象树', exact: true }).getByRole('treeitem').filter({ hasText: '演出显示' })).toHaveCount(0);

      await expect(view.locator('[data-page-feature="controller"]')).toHaveCount(0);
      await expect(view.getByText('控制器接管', { exact: true })).toHaveCount(0);
      await expect(button(view, '添加页面交互音效')).toHaveCount(0);
      const say = await settings('ui:say', baseLabel);
      await expect(button(say, '添加对白继续提示')).toBeEnabled();
      await expect(button(say, '添加演出显示')).toBeEnabled();
      await expect(group(say, 'page-legacy-settings')).toHaveCount(0);
    });

    await context.check('旧页面按普通页面打开，不恢复旧控件入口，也不改写原设置', async () => {
      const view = await settings(legacyPageId);
      await expect(group(view, 'page-legacy-settings')).toHaveCount(0);
      await expect(view.getByLabel('自定义页面名称', { exact: true })).toHaveValue('旧版复核弹窗');
      await expect(view.locator('[data-ui-inspector-group="page-capabilities"]')).toHaveCount(0);
      await context.capture('legacy-page-settings', panel());
      const saved = await context.save();
      const page = saved.ui.customPages.find(item => item.id === legacyPageId)!;
      assert.deepEqual(page.dialogMotion, { preset: 'scale', duration: .2 });
      assert.equal(page.background, '#272527');
      assert.deepEqual(page.appearance, { fontSize: 31, clickSoundId: '' });
      assert.ok(!page.components.some(item => item.pageSound));
      assert.ok(!saved.ui.components.some(item => item.page === 'main' && item.stageDisplay), '撤销不应留下演出组件。');
    });

    await context.check('普通页面按需开启舞台玩法，深浅 199px 可编辑且菜单不越界', async () => {
      const view = await settings(pageId);
      const toolbar = await openUiPageOptions(context.page);
      await expect(toolbar.getByText('舞台交互玩法', { exact: true })).toHaveCount(0);
      await button(toolbar, '关闭页面选项').click();
      await expect(group(view, 'page-stage-interaction')).toHaveCount(0);
      await button(view, panelMenu).click();
      await button(context.page.getByRole('dialog', { name: panelMenu, exact: true }), '舞台玩法开发').click();
      const stage = await openGroup(view, 'page-stage-interaction');
      assert.equal((await context.read()).minigames.length, 0);
      await button(stage, '创建独立舞台玩法').click();
      await openGroup(view, 'page-stage-interaction');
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
      await button(stage, '移除玩法定义').click();
      const confirm = context.page.getByRole('dialog', { name: '移除玩法定义', exact: true });
      await button(confirm, '取消').click();
      await expect(stage.getByLabel('选择玩法定义')).toHaveValue(stageGame!.id);
      await button(stage, '移除玩法定义').click();
      await button(confirm, '确认移除').click();
      await expect(stage).toHaveCount(0);
      const removed = await context.save();
      assert.deepEqual(removed.minigames, []);
      assert.deepEqual(removed.blueprints, saved.blueprints);
      assert.deepEqual(removed.ui.customPages, saved.ui.customPages);
      await button(context.page, '撤销').click();
      assert.deepEqual((await context.save()).minigames, saved.minigames);
    });
  },
};
