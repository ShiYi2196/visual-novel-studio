import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createAuthoringProject, createProject } from '../src/core/model';
import { uiActionInfo } from '../src/core/ui-action-authoring';
import { uiButtonClickPlan } from '../src/core/ui-click-plan-structure';
import { insertUiObject } from '../src/core/ui-objects';
import { optionalUiPanels, type OptionalUiPanel } from '../src/core/ui-optional-panels';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { openUiGlobalSettings, openUiPageOptions, openUiPageSettings, workbenchSaveState } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow } from './lib/ui-preview-window';

const labels: Record<OptionalUiPanel, string> = { pause: '暂停菜单', chapterSelect: '章节选择', voiceSettings: '角色音量', staff: '制作人员' };
const credits = ['策划与制作', '', ...Array.from({ length: 90 }, (_entry, index) => '第 ' + (index + 1) + ' 组　演出与美术'), '', '  感谢游玩'].join('\n');
const entry = (menu: Locator, role: OptionalUiPanel) => menu.getByRole('button', { name: labels[role], exact: true });

await runDesktopAcceptance({ artifactFolder: 'optional-panels', label: '按需创建系统页面', modules: {
  panels: {
    fixture({ name }) {
      const project = createAuthoringProject(name);
      project.ui.menuShortcutPage = 'preferences';
      insertUiObject(project, 'ui:say', 'button', { action: 'history', text: '查看菜单', x: .76, y: .08, width: .17, height: .08 });
      for (let index = 2; index <= 7; index++) {
        const extra = createProject();
        project.chapters.push({ ...extra.chapters[0], name: '第 ' + index + ' 章' });
        project.scenes.push(...extra.scenes);
        project.nodes.push(...extra.nodes);
      }
      project.characters.push({ id: 'qa_actor', name: '阿岚', color: '#FFFFFF', expressions: [] });
      return project;
    },
    async run(context) {
      const picker = () => context.page.getByRole('combobox', { name: '设计页面', exact: true });
      const option = (role: OptionalUiPanel) => picker().locator('option[data-page-id="ui:' + role + '"]');
      const create = async (role: OptionalUiPanel) => {
        const menu = await openUiPageOptions(context.page);
        await entry(menu, role).click();
        await expect(menu).toBeHidden();
        await expect(picker()).toHaveValue(role);
        await expect(option(role)).toHaveText(labels[role]);
        await expect(context.page.locator('.ui-legacy-page-note')).toHaveCount(0);
        const settings = context.page.getByRole('region', { name: '当前页面设置', exact: true });
        await expect(settings).toContainText(uiActionInfo[role].name);
        if (role === 'pause') await expect(settings).toContainText('菜单快捷键打开');
      };
      const initial = await context.read();
      await context.design('main');
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(theme + ' 窄窗口只提供缺页入口，浏览菜单不改工程', async () => {
        await context.setTheme(theme);
        await context.setWindowWidth(1024);
        for (const role of optionalUiPanels) await expect(option(role)).toHaveCount(0);
        const menu = await openUiPageOptions(context.page);
        await context.assertPopoverFits('页面选项-' + theme, menu);
        await assertPopoverItemsReachable(menu, [...optionalUiPanels.map(role => entry(menu, role)), menu.getByRole('button', { name: '恢复面板布局' })]);
        for (const name of ['虚拟键盘', '章节标题']) await expect(menu.getByRole('button', { name, exact: true })).toHaveCount(0);
        await context.capture('01-menu-' + theme, menu);
        await context.page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
      });
      await context.restoreWidth();
      await context.check('尚未创建暂停菜单时，快捷键保留原值且不提供暂停选项', async () => {
        const dialog = await openUiGlobalSettings(context.page);
        const shortcut = dialog.getByLabel('菜单快捷键打开', { exact: true });
        await expect(shortcut).toHaveValue('preferences');
        await expect(shortcut.locator('option[value="pause"]')).toHaveCount(0);
        await dialog.getByRole('button', { name: '关闭作品设置', exact: true }).click();
        await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
      });
      await context.check('新建角色音量自动打开，单步撤销回到空白目录，重做不额外生成制作人员', async () => {
        await create('voiceSettings');
        await expect(context.page.locator('.ui-canvas.page-voiceSettings .ui-component.preference')).toHaveCount(2);
        await expect(option('staff')).toHaveCount(0);
        await context.page.keyboard.press('Control+z');
        await expect(picker()).toHaveValue('main');
        await expect(option('voiceSettings')).toHaveCount(0);
        await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
        await context.page.keyboard.press('Control+y');
        await expect(option('voiceSettings')).toHaveCount(1);
        await picker().click();
        const directory = context.page.getByRole('dialog', { name: '页面目录', exact: true });
        await directory.locator('[data-page-id="ui:voiceSettings"]').click();
        await expect(picker()).toHaveValue('voiceSettings');
        const menu = await openUiPageOptions(context.page);
        await expect(entry(menu, 'voiceSettings')).toHaveCount(0);
        await expect(entry(menu, 'staff')).toBeEnabled();
        await context.page.keyboard.press('Escape');
        const saved = await context.save();
        assert.deepEqual(saved.ui.disabledPages, initial.ui.disabledPages?.filter(role => role !== 'voiceSettings'));
        assert.deepEqual(saved.ui.pages, { ...initial.ui.pages, voiceSettings: { layout: 'custom' } });
        assert.deepEqual(saved.ui.components.filter(item => item.page !== 'voiceSettings'), initial.ui.components);
      });
      await context.check('托管名单可编辑，独立预演中角色滑条不联动旁白', async () => {
        const saved = await context.read();
        const parts = saved.ui.components.filter(item => item.page === 'voiceSettings');
        const host = parts.find(item => item.scriptBehaviors?.some(mount => mount.builtin?.list?.kind === 'voice'))!;
        const list = host.scriptBehaviors![0].builtin!.list!;
        assert.deepEqual(list.items.map(item => item.narrator ? '旁白' : item.characterId), ['旁白', 'qa_actor']);
        await context.selectObject(host.id);
        const card = context.page.locator('[data-managed-list-kind="voice"]');
        await card.getByLabel('内容名单', { exact: true }).selectOption(list.items[1].id);
        await card.getByText('条目设置', { exact: true }).click();
        await expect(card.getByLabel('试听配音', { exact: true })).toBeVisible();
        await context.capture('02-voice-editor');
        const preview = await openUiPreviewWindow(context.app, context.page);
        try {
          const slider = (index: number) => preview.locator('[data-preview-component="' + list.items[index].row!.parts[list.slots.slider!] + '"] input[type="range"]');
          await expect(slider(0)).toHaveAttribute('aria-valuenow', '1');
          await expect(slider(1)).toHaveAttribute('aria-valuenow', '1');
          await slider(1).press('Home');
          await expect(slider(1)).toHaveAttribute('aria-valuenow', '0');
          await expect(slider(0)).toHaveAttribute('aria-valuenow', '1');
          await context.capture('03-voice-preview', preview);
          const back = parts.find(item => item.action === 'return')!;
          await preview.locator('[data-preview-component="' + back.id + '"]').click();
          await expect(preview.getByLabel('当前预演页面')).toHaveText('设置');
        } finally { if (!preview.isClosed()) await preview.close(); }
      });
      await context.check('制作人员删除后可重新生成，已有角色音量与作者控件保持原样', async () => {
        const before = await context.read();
        await create('staff');
        const roll = context.page.locator('.ui-canvas.page-staff .ui-component.staffRoll');
        await expect(roll).toHaveText('策划与制作');
        const oldId = await roll.getAttribute('data-component-id');
        await context.page.getByRole('button', { name: '页面更多设置', exact: true }).click();
        await context.page.getByRole('button', { name: '删除页面', exact: true }).click();
        const dialog = context.page.getByRole('dialog', { name: '删除页面及影响' });
        await expect(dialog.getByRole('alert')).toHaveCount(0);
        await dialog.getByRole('button', { name: '删除页面', exact: true }).click();
        await expect(option('staff')).toHaveCount(0);
        await create('staff');
        await expect(roll).toHaveText('策划与制作');
        const saved = await context.save();
        const names = saved.ui.components.find(item => item.page === 'staff' && item.kind === 'staffRoll');
        assert.ok(names?.objectId && names.id !== oldId);
        assert.deepEqual(saved.ui.components.filter(item => item.page !== 'staff'), before.ui.components);
        assert.deepEqual(saved.ui.prefabs, initial.ui.prefabs);
        assert.deepEqual(saved.ui.prefabInstances, initial.ui.prefabInstances);
        assert.deepEqual(saved.gameRuntime, initial.gameRuntime);
        await context.selectObject(names.objectId);
        const card = context.page.locator('[data-ui-object-component="' + names.id + '"]');
        const field = card.getByLabel('名单文字', { exact: true });
        await field.fill(credits);
        await field.press('Tab');
        await expect(field).toHaveValue(credits);
        await field.scrollIntoViewIfNeeded();
        await context.capture('04-staff-editor');
        assert.equal((await context.save()).ui.components.find(item => item.id === names.id)?.text, credits);
      });
      await context.check('暂停页使用五个独立按钮，不改既有快捷键，返回标题可从系统确认框取消', async () => {
        const before = await context.read();
        await create('pause');
        await expect(option('chapterSelect')).toHaveCount(0);
        const saved = await context.save();
        assert.equal(saved.ui.menuShortcutPage, 'preferences');
        assert.deepEqual(saved.ui.disabledPages, before.ui.disabledPages?.filter(role => role !== 'pause'));
        assert.deepEqual(saved.ui.components.filter(item => item.page !== 'pause'), before.ui.components);
        assert.deepEqual(saved.ui.confirmation, initial.ui.confirmation);
        const buttons = saved.ui.components.filter(item => item.page === 'pause' && item.kind === 'button');
        assert.deepEqual(buttons.map(item => item.action), ['return', 'save', 'load', 'preferences', 'mainMenu']);
        assert.ok(buttons.every(item => item.objectId && !item.confirmBeforeClick));
        const cancel = saved.ui.components.find(item => item.page === 'messageBox' && item.action === 'confirmNo')!;
        const preview = await openUiPreviewWindow(context.app, context.page);
        try {
          const pause = preview.locator('[data-preview-page="ui:pause"]:not([inert]):not([hidden])');
          const confirm = preview.locator('[data-preview-page="ui:messageBox"]:not([inert]):not([hidden])');
          await expect(pause).toBeVisible();
          await context.capture('05-pause-preview', preview);
          await pause.locator('[data-preview-component="' + buttons.find(item => item.action === 'mainMenu')!.id + '"]').click();
          await expect(confirm).toContainText('返回标题');
          await context.capture('06-pause-confirm', preview);
          await confirm.locator('[data-preview-component="' + cancel.id + '"]').click();
          await expect(confirm).toBeHidden();
          await expect(pause).toBeVisible();
        } finally { if (!preview.isClosed()) await preview.close(); }
      });
      await context.check('手动将菜单快捷键改为暂停菜单，删除提示说明回退且取消不改工程', async () => {
        const settings = await openUiGlobalSettings(context.page);
        const shortcut = settings.getByLabel('菜单快捷键打开', { exact: true });
        await expect(shortcut).toHaveValue('preferences');
        await expect(shortcut.locator('option[value="pause"]')).toHaveText('暂停菜单');
        await shortcut.selectOption('');
        await expect(shortcut).toHaveValue('');
        await shortcut.selectOption('pause');
        await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
        assert.equal((await context.save()).ui.menuShortcutPage, 'pause');
        await context.page.getByRole('button', { name: '页面更多设置', exact: true }).click();
        await context.page.getByRole('button', { name: '删除页面', exact: true }).click();
        const dialog = context.page.getByRole('dialog', { name: '删除页面及影响' });
        await expect(dialog).toContainText('菜单快捷键会改用');
        await expect(dialog.getByRole('button', { name: '删除页面', exact: true })).toBeEnabled();
        await dialog.getByRole('button', { name: '取消', exact: true }).click();
        await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
      });
      await context.check('章节选择默认六行分页，可编辑已读、锁定和跳转确认，保存不改剧情或原预制体', async () => {
        const before = await context.read();
        await create('chapterSelect');
        const canvas = context.page.locator('.ui-canvas.page-chapterSelect .ui-component.chapterList');
        await expect(canvas.locator('.ui-collection-preview-item')).toHaveCount(6);
        await expect(canvas).toContainText(initial.chapters[0].name);
        await expect(canvas).toContainText(initial.chapters[0].name + ' · 当前');
        await expect(canvas).not.toContainText(' · 已读');
        await expect(canvas.locator('.ui-collection-navigation > span')).toHaveText(['上一页', '1 / 2', '下一页']);
        const saved = await context.save();
        assert.deepEqual(saved.ui.disabledPages, before.ui.disabledPages?.filter(role => role !== 'chapterSelect'));
        assert.deepEqual(saved.ui.components.filter(item => item.page !== 'chapterSelect'), before.ui.components);
        assert.deepEqual(saved.ui.prefabs, initial.ui.prefabs);
        assert.deepEqual(saved.ui.prefabInstances, initial.ui.prefabInstances);
        assert.deepEqual(saved.gameRuntime, initial.gameRuntime);
        assert.deepEqual(saved.chapters, initial.chapters);
        assert.deepEqual(saved.scenes, initial.scenes);
        assert.deepEqual(saved.nodes, initial.nodes);
        const list = saved.ui.components.find(item => item.page === 'chapterSelect' && item.kind === 'chapterList');
        assert.ok(list?.objectId);
        assert.deepEqual(list.list, { columns: 1, rows: 6, lockUnread: false, showProgress: true, confirmJump: true });
        await context.selectObject(list.objectId);
        const card = context.page.locator('[data-ui-object-component="' + list.id + '"]');
        await openDisclosureAncestors(card.locator(':scope > details > summary'));
        await expect(card.getByLabel('显示已读和当前位置', { exact: true })).toBeChecked();
        const content = card.locator('[data-ui-inspector-group="member-' + list.id + '-collection-content"]');
        await expect(content.locator(':scope > summary .ui-group-title')).toHaveText('列表内容');
        await expect(content).toHaveJSProperty('open', true);
        const inspector = context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
        const search = context.page.getByRole('searchbox', { name: '搜索控件属性', exact: true });
        const section = (key: string) => card.locator('[data-ui-inspector-group="member-' + list.id + '-collection-' + key + '"]');
        await content.locator(':scope > summary').click();
        await expect(content).toHaveJSProperty('open', false);
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          await context.narrowTo199(inspector);
          for (const [title, key, field] of [
            ['列表内容', 'content', '显示已读和当前位置'], ['列表排列', 'layout', '章节列表浏览方式'], ['列表交互', 'interaction', '游戏中跳转前确认'],
          ]) {
            await search.fill(title);
            const current = section(key);
            await expect(current).toHaveJSProperty('open', true);
            await expect(current.locator(':scope > summary .ui-group-title')).toHaveText(title);
            await expect(card.locator('[data-ui-inspector-group*="-collection-"]:visible')).toHaveCount(1);
            const target = current.getByLabel(field, { exact: true });
            await expect(target).toBeVisible();
            await target.scrollIntoViewIfNeeded();
            await expect(target).toBeInViewport();
            await context.assertNoHorizontalOverflow(theme + title, inspector, 199);
            if (key === 'interaction') await context.capture('07-chapter-search-' + theme);
          }
          await search.fill('');
          for (const key of ['content', 'layout', 'interaction']) await expect(section(key)).toHaveJSProperty('open', false);
          await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
          await context.restoreWidth();
        }
        await content.locator(':scope > summary').click();
        for (const group of ['layout', 'interaction']) {
          await openDisclosureAncestors(card.locator('[data-ui-inspector-group="member-' + list.id + '-collection-' + group + '"] > summary'));
        }
        await expect(card.getByLabel('章节列表浏览方式', { exact: true })).toHaveValue('pages');
        await expect(card.getByLabel('游戏中跳转前确认', { exact: true })).toBeChecked();
        const lock = card.getByLabel('锁定未到达的剧情', { exact: true });
        await expect(lock).not.toBeChecked();
        await lock.check();
        await expect(section('interaction').locator(':scope > summary .ui-group-value')).toContainText('锁定未读');
        await expect(canvas).toContainText('未解锁章节');
        await expect(canvas).not.toContainText(initial.chapters[1].name);
        await context.capture('07-chapter-editor');
        assert.equal((await context.save()).ui.components.find(item => item.id === list.id)?.list?.lockUnread, true);
      });
      await context.check('按钮动作可打开暂停菜单和章节选择，已接入的章节页不能误删', async () => {
        const openActions = async (page: 'main' | 'say', action: 'history' | 'gallery') => {
          const button = initial.ui.components.find(item => item.page === page && item.action === action)!;
          await context.design(page);
          await context.selectObject(button.objectId!);
          const card = context.page.locator('[data-ui-object-component="' + button.id + '"]');
          await openDisclosureAncestors(card.locator(':scope > details > summary'));
          const slot = card.locator('[data-ui-click-steps="' + button.id + '"] .ui-action-slot[data-depth="0"]');
          await slot.locator('.ui-action-slot-select').click();
          return { button, slot };
        };
        const actions = context.page.getByRole('dialog', { name: '可添加的点击步骤' });
        const search = actions.getByRole('searchbox', { name: '搜索步骤名称或说明' });
        const say = await openActions('say', 'history');
        await search.fill('打开暂停菜单');
        await actions.getByRole('button', { name: '打开暂停菜单', exact: true }).click();
        await say.slot.getByRole('button', { name: '替换动作', exact: true }).click();
        const afterSay = await context.save();
        const pause = uiButtonClickPlan(afterSay.ui, afterSay.ui.components.find(item => item.id === say.button.id)!)?.plan?.steps[0];
        assert.ok(pause?.kind === 'builtin' && pause.action === 'pause');
        const storyPreview = await openUiPreviewWindow(context.app, context.page);
        try {
          const frame = storyPreview.getByLabel('参数联动预演画面', { exact: true });
          const dialogue = frame.locator('[data-preview-page="ui:say"]:not([inert]):not([hidden])');
          const menu = frame.locator('[data-preview-page="ui:pause"]:not([inert]):not([hidden])');
          await expect(dialogue).toBeVisible();
          await frame.press('Escape');
          await expect(menu).toBeVisible();
          await context.capture('07-dialogue-menu-shortcut', storyPreview);
          await frame.click({ button: 'right', position: { x: 18, y: 18 } });
          await expect(dialogue).toBeVisible();
          await frame.click({ button: 'right', position: { x: 18, y: 18 } });
          await expect(menu).toBeVisible();
          await frame.press('Escape');
          await expect(dialogue).toBeVisible();
          await dialogue.locator('[data-preview-component="' + say.button.id + '"]').click();
          await expect(menu).toBeVisible();
          const goTitle = afterSay.ui.components.find(item => item.page === 'pause' && item.action === 'mainMenu')!;
          const accept = afterSay.ui.components.find(item => item.page === 'messageBox' && item.action === 'confirmYes')!;
          const titleAction = menu.locator('[data-preview-component="' + goTitle.id + '"]');
          const prompt = frame.locator('[data-preview-page="ui:messageBox"]:not([inert]):not([hidden])');
          await titleAction.click();
          await expect(prompt).toBeVisible();
          await frame.press('Escape');
          await expect(menu).toBeVisible();
          await titleAction.click();
          await prompt.locator('[data-preview-component="' + accept.id + '"]').click();
          await expect(storyPreview.getByLabel('当前预演页面')).toHaveText('标题');
          await expect(menu).toHaveCount(0);
          await expect(dialogue).toHaveCount(0);
        } finally { if (!storyPreview.isClosed()) await storyPreview.close(); }
        const { button, slot } = await openActions('main', 'gallery');
        await search.fill('打开暂停菜单');
        await expect(actions.getByRole('button', { name: '打开暂停菜单', exact: true })).toHaveCount(0);
        await search.fill('打开章节选择');
        await actions.getByRole('button', { name: '打开章节选择', exact: true }).click();
        await slot.getByRole('button', { name: '替换动作', exact: true }).click();
        const saved = await context.save();
        const action = uiButtonClickPlan(saved.ui, saved.ui.components.find(item => item.id === button.id)!)?.plan?.steps[0];
        assert.ok(action?.kind === 'builtin' && action.action === 'chapterSelect');
        const preview = await openUiPreviewWindow(context.app, context.page);
        try {
          await preview.locator('[data-preview-component="' + button.id + '"]').click();
          const chapter = preview.locator('[data-preview-page="ui:chapterSelect"]:not([inert]):not([hidden])');
          await expect(chapter).toContainText(initial.chapters[0].name);
          await context.capture('08-chapter-preview', preview);
          const back = saved.ui.components.find(item => item.page === 'chapterSelect' && item.action === 'return')!;
          await chapter.locator('[data-preview-component="' + back.id + '"]').click();
          await expect(preview.getByLabel('当前预演页面')).toHaveText('标题');
        } finally { if (!preview.isClosed()) await preview.close(); }
        await context.design('chapterSelect');
        const settings = await openUiPageSettings(context.page);
        await settings.getByRole('button', { name: '页面更多设置', exact: true }).click();
        await context.page.getByRole('button', { name: '删除页面', exact: true }).click();
        const dialog = context.page.getByRole('dialog', { name: '删除页面及影响' });
        await expect(dialog.getByRole('alert')).toContainText('引用');
        await expect(dialog.getByRole('button', { name: '删除页面', exact: true })).toBeDisabled();
        await dialog.getByRole('button', { name: '取消', exact: true }).click();
      });
      await context.check('保存重开后只走页面目录，制作名单可在独立窗口实际滚动和返回', async () => {
        await context.reopen();
        await context.design('staff');
        const restored = await context.read();
        assert.equal(restored.ui.menuShortcutPage, 'pause');
        assert.equal(restored.ui.components.find(item => item.page === 'chapterSelect' && item.kind === 'chapterList')?.list?.lockUnread, true);
        const settings = await openUiGlobalSettings(context.page);
        await expect(settings.getByLabel('菜单快捷键打开', { exact: true })).toHaveValue('pause');
        await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
        const menu = await openUiPageOptions(context.page);
        for (const role of optionalUiPanels) {
          await expect(entry(menu, role)).toHaveCount(0);
          await expect(option(role)).toHaveText(labels[role]);
        }
        await context.page.keyboard.press('Escape');
        const preview = await openUiPreviewWindow(context.app, context.page);
        try {
          const roll = preview.locator('[data-preview-page="ui:staff"] .ui-component.staffRoll > div:first-child');
          await expect(roll).toBeVisible();
          assert.equal(await roll.textContent(), credits);
          const top = await roll.evaluate(element => element.scrollTop);
          await roll.hover();
          await preview.mouse.wheel(0, 460);
          await expect.poll(() => roll.evaluate(element => element.scrollTop)).toBeGreaterThan(top);
          context.evidence.staffScroll = await roll.evaluate(element => ({ top: element.scrollTop, height: element.clientHeight, content: element.scrollHeight }));
          await context.capture('09-staff-scrolled', preview);
          const back = (await context.read()).ui.components.find(item => item.page === 'staff' && item.action === 'return')!;
          await preview.locator('[data-preview-component="' + back.id + '"]').click();
          await expect(preview.getByLabel('当前预演页面')).toHaveText('标题');
        } finally { if (!preview.isClosed()) await preview.close(); }
      });
    },
  },
} });
