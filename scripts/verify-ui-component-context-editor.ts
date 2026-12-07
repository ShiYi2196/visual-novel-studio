import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { componentSystemRoles, pageSupportsSystemRole } from '../src/core/ui-system-presenters';
import { uiComponentContextProjectFormat } from '../src/core/project-format';
import { systemPrefabSourceId, type SystemPrefabId } from '../src/core/ui-system-prefabs';
import { uiPageComponents } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openUiPrefabLibrary } from './lib/ui-design-controls';
import { openUiPreviewForTest } from './lib/ui-preview-window';
import { contextFixtureIds as ids, uiComponentContextFixture } from './lib/ui-component-context-fixture';

await runDesktopAcceptance({ artifactFolder: process.env.VNS_ARTIFACT_FOLDER ?? 'ui-component-context-2026-12-06', label: '通用页面组件', modules: {
  authoring: {
    fixture: ({ name }) => uiComponentContextFixture(name),
    async run(context) {
      let page = context.page;
      const open = async (id: SystemPrefabId) => {
        const dialog = await openUiPrefabLibrary(page);
        await dialog.locator(`[data-system-prefab-id="${id}"]`).click();
        await expect(dialog.getByText('推荐用途：', { exact: false })).toBeVisible();
        return dialog;
      };
      const source = await context.read();
      let dialogueRoot = '';
      await context.check('普通自定义页可实际放入对话布局，不自动增加系统用途或默认路由', async () => {
        await context.design(ids.dialogue);
        const dialog = await open('say');
        await expect(dialog.getByRole('button', { name: '放入当前页面', exact: true })).toBeEnabled();
        await context.capture('01-any-page-prefab');
        await dialog.getByRole('button', { name: '放入当前页面', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        const saved = await context.save(), components = uiPageComponents(saved, ids.dialogue);
        const instance = saved.ui.prefabInstances?.find(item => item.pageId === ids.dialogue && item.prefabId === systemPrefabSourceId('say'));
        assert.ok(instance); dialogueRoot = instance.rootId;
        assert.ok(components.some(item => item.stageDisplay?.source === 'story'));
        assert.equal(components.some(item => item.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter')), false);
        assert.deepEqual(componentSystemRoles(components), []);
        assert.equal(pageSupportsSystemRole(saved, ids.dialogue, 'say'), false);
        assert.deepEqual(saved.ui.systemPageDefaults, source.ui.systemPageDefaults);
        assert.equal(saved.schemaVersion, uiComponentContextProjectFormat);
        await context.capture('02-dialogue-layout');
      });
      await context.check('一次撤销与重做涵盖全部内部引用和预制体关联', async () => {
        const placed = await context.save();
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual(uiPageComponents(await context.save(), ids.dialogue), []);
        await page.getByRole('button', { name: '重做', exact: true }).click();
        const redone = await context.save();
        assert.deepEqual(uiPageComponents(redone, ids.dialogue), uiPageComponents(placed, ids.dialogue));
        assert.deepEqual(redone.ui.prefabInstances, placed.ui.prefabInstances);
      });
      await context.check('历史布局可放入普通空对象，设置布局可放入普通页', async () => {
        await context.design(ids.history); await context.selectObject(ids.parent);
        let dialog = await open('history');
        await expect(dialog.getByRole('button', { name: '放入选中对象', exact: true })).toBeEnabled();
        await dialog.getByRole('button', { name: '放入选中对象', exact: true }).click();
        let saved = await context.save();
        assert.ok(uiPageComponents(saved, ids.history).some(item => item.parentId === ids.parent));
        assert.deepEqual(componentSystemRoles(uiPageComponents(saved, ids.history)), []);
        await context.capture('03-history-in-object');
        await context.design(ids.settings); dialog = await open('preferences');
        await dialog.getByRole('button', { name: '放入当前页面', exact: true }).click();
        saved = await context.save();
        assert.ok(uiPageComponents(saved, ids.settings).some(item => item.kind === 'preference'));
        assert.deepEqual(componentSystemRoles(uiPageComponents(saved, ids.settings)), []);
        await context.capture('04-global-settings');
      });
      await context.check('锁定和已有内容的父对象仍明确拒绝，不改变任何保存数据', async () => {
        const before = await context.save();
        await context.design(ids.targets);
        for (const [target, reason] of [[ids.locked, /锁/], [ids.occupied, /空对象|已有内容/]] as const) {
          await context.selectObject(target); const dialog = await open('say');
          const action = dialog.getByRole('button', { name: '放入选中对象', exact: true });
          await expect(action).toBeDisabled(); await expect(action).toHaveAttribute('title', reason);
          await context.capture('05-refuse-' + target);
          await dialog.getByRole('button', { name: '关闭预制体库', exact: true }).click();
        }
        assert.deepEqual((await context.save()).ui, before.ui);
      });
      await context.check('普通对象添加菜单提供系统视图组件，不再按页面名称过滤', async () => {
        await context.design(ids.targets); await context.selectObject(ids.empty);
        await page.getByRole('button', { name: '创建对象', exact: true }).click();
        const createMenu = page.getByLabel('创建对象菜单', { exact: true });
        await expect(createMenu.locator('[data-ui-create-preset="volumeRow"]')).toBeEnabled();
        await createMenu.locator('[data-ui-create-preset="volumeRow"]').click();
        assert.ok(uiPageComponents(await context.save(), ids.targets).some(item => item.kind === 'preference' && item.preference === 'musicVolume'));
        await context.selectObject(ids.empty);
        await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
        const menu = page.getByRole('group', { name: '可添加的对象组件', exact: true });
        await expect(menu).toBeVisible();
        for (const kind of ['choiceList', 'saveSlots', 'historyList']) await expect(menu.locator(`[data-ui-add-option="${kind}"]`)).toBeEnabled();
        await context.capture('06-component-menu'); await page.keyboard.press('Escape');
      });
      await context.check('独立预览缺少请求时为空态，不能确认或推进其他页面', async () => {
        await context.design(ids.mixed); await context.save();
        const preview = await openUiPreviewForTest(context.app, page);
        try {
          const frame = preview.getByLabel('参数联动预演画面', { exact: true });
          const layer = frame.locator(`[data-preview-page="${ids.mixed}"]`);
          await expect(layer).toBeVisible();
          for (const key of ['speaker', 'words', 'choices', 'slots', 'keyboard', 'chapter']) await expect(layer.locator(`[data-preview-component="context_mixed_${key}"]`)).toHaveCount(0);
          await expect(layer.locator('[data-preview-component="context_mixed_settings"] input[type="range"]')).toBeEnabled();
          for (const key of ['advance', 'yes']) await expect(layer.locator(`[data-preview-component="context_mixed_${key}"]`)).toHaveAttribute('aria-disabled', 'true');
          await context.capture('07-ordinary-empty-context', preview);
        } finally { if (!preview.isClosed()) await preview.close(); }
        const current = await context.read();
        const result = previewUiLogic(current, uiPageComponents(current, ids.mixed), ids.mixed);
        assert.equal(result.storyPlayback, undefined); assert.equal(result.layers[0].systemRole, undefined);
        context.evidence.emptyContext = result.layers[0].components.map(row => ({ id: row.component.id, visible: row.visible, state: row.state }));
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(theme + '199px页面组合说明和组件参数可读无横向溢出', async () => {
        await context.setTheme(theme); await context.design(ids.dialogue); await context.selectObject(dialogueRoot);
        await context.narrowTo199();
        await context.assertNoHorizontalOverflow(theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
        await context.capture('08-' + theme + '-199'); await context.restoreWidth();
      });
      await context.check('保存重开保留三个跨页实例、原引用和默认路由', async () => {
        const saved = await context.save(); await context.reopen(); page = context.page;
        await context.design(ids.dialogue); await context.selectObject(dialogueRoot);
        const reopened = await context.read();
        for (const id of [ids.dialogue, ids.history, ids.settings]) assert.deepEqual(uiPageComponents(reopened, id), uiPageComponents(saved, id));
        assert.deepEqual(reopened.ui.prefabInstances, saved.ui.prefabInstances);
        assert.deepEqual(reopened.ui.systemPageDefaults, source.ui.systemPageDefaults);
        context.evidence.pages = [ids.dialogue, ids.history, ids.settings].map(id => ({ id, components: uiPageComponents(reopened, id).length, roles: componentSystemRoles(uiPageComponents(reopened, id)) }));
        await context.capture('09-reopened');
      });
    },
  },
} });
