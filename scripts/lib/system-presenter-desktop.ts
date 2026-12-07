import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { pageAndBindingFormat } from '../../src/core/project-format';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';
import { pageSystemRoles } from '../../src/core/ui-system-presenters';
import type { DesktopAcceptanceModule } from './modular-desktop-context';

const pageId = 'qa_system_presenter_page', rootId = 'qa_system_presenter_root';
const manualPageId = 'qa_system_presenter_manual_page', manualRootId = 'qa_system_presenter_manual_root';

export const presenterAuthoring: DesktopAcceptanceModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.ui.customPages.push({ id: pageId, name: '系统呈现验收页', modal: true, components: [
      { id: rootId, page: 'custom', kind: 'panel', objectRoot: true, name: '对白对象', text: '', x: .08, y: .1, width: .84, height: .8 },
    ] }, { id: manualPageId, name: '手动接线验收页', modal: true, components: [
      { id: manualRootId, page: 'custom', kind: 'panel', objectRoot: true, name: '手动接线对象', text: '', x: .08, y: .62, width: .84, height: .25 },
      { id: 'manual_speaker_frame', page: 'custom', kind: 'panel', objectRoot: true, parentId: manualRootId, name: '署名', text: '', x: .02, y: .03, width: .45, height: .36 },
      { id: 'manual_body_frame', page: 'custom', kind: 'panel', objectRoot: true, parentId: manualRootId, name: '正文区', text: '', x: .02, y: .48, width: .73, height: .45 },
      { id: 'manual_continue_frame', page: 'custom', kind: 'panel', objectRoot: true, parentId: manualRootId, name: '继续区', text: '', x: .78, y: .48, width: .20, height: .45 },
      { id: 'qa_system_presenter_manual_speaker', page: 'custom', kind: 'text', objectId: 'manual_speaker_frame', name: '手动发言人', text: '', x: 0, y: 0, width: 1, height: 1 },
      { id: 'qa_system_presenter_manual_text', page: 'custom', kind: 'text', objectId: 'manual_body_frame', name: '手动对白', text: '', x: 0, y: 0, width: 1, height: 1 },
      { id: 'qa_system_presenter_manual_button', page: 'custom', kind: 'button', objectId: 'manual_continue_frame', name: '手动继续', text: '继续', x: 0, y: 0, width: 1, height: 1 },
    ] });
    project.schemaVersion = pageAndBindingFormat(project);
    return project;
  },
  async run(context) {
    const { page } = context;
    await context.design(pageId);
    await context.selectObject(rootId);
    const menu = page.getByRole('group', { name: '可添加的对象组件' });
    await context.check('添加系统呈现并生成官方结构', async () => {
      await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
      await menu.getByRole('searchbox', { name: '搜索对象组件', exact: true }).fill('系统呈现');
      await expect(menu.locator('[data-ui-system-presenter="true"]')).toHaveCount(1);
      await menu.locator('[data-ui-system-presenter="true"]').click();
      await menu.getByLabel('呈现用途', { exact: true }).selectOption('say');
      await menu.getByRole('button', { name: '添加并生成结构', exact: true }).click();
    });
    const field = page.locator('[data-ui-builtin-fields="systemPresenter"] select[aria-label="呈现用途"]');
    await expect(field).toHaveCount(1);
    await expect(field).toHaveValue('say');
    await context.capture('01-generated-dialogue-layout');
    await context.check('手动系统呈现指定对白目标并给继续按钮设置操作', async () => {
      await context.design(manualPageId);
      await context.selectObject(manualRootId);
      await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
      const manualMenu = page.getByRole('group', { name: '可添加的对象组件' });
      await manualMenu.getByRole('searchbox', { name: '搜索对象组件', exact: true }).fill('系统呈现');
      await manualMenu.locator('[data-ui-add-option="systemPresenter:connect"]').click();
      await manualMenu.getByLabel('呈现用途', { exact: true }).selectOption('say');
      await manualMenu.getByRole('button', { name: '使用现有对象', exact: true }).click();
      const body = page.getByRole('combobox', { name: '台词文字', exact: true });
      await expect(body).toHaveValue('');
      await page.getByLabel('发言人文字', { exact: true }).selectOption('qa_system_presenter_manual_speaker');
      await body.selectOption('qa_system_presenter_manual_text');
      await expect(body).toHaveValue('qa_system_presenter_manual_text');
      await expect(page.locator('[data-legacy-kind="controller"]')).toHaveCount(0);
      await body.scrollIntoViewIfNeeded();
      await context.capture('02-manual-dialogue-wiring');
      await context.selectObject('manual_continue_frame');
      const button = page.locator('[data-ui-inspector-group="member-qa_system_presenter_manual_button"]');
      if (await button.getAttribute('open') === null) await button.locator(':scope > summary').click();
      await button.getByLabel('点击动作', { exact: true }).selectOption('advanceDialogue');
      await context.selectObject(manualRootId);
    });
    await context.check('系统呈现启停状态保留并显示提示', async () => {
      const switches = page.locator('summary[aria-label="更多设置"]');
      await switches.click();
      await page.getByRole('menuitem', { name: '显示组件开关' }).click();
      const enabled = page.getByRole('checkbox', { name: '启用系统呈现' });
      await expect(enabled).toBeChecked();
      await enabled.uncheck();
      await expect(enabled).not.toBeChecked();
      const disabled = await context.save();
      const owner = disabled.ui.customPages.find(item => item.id === manualPageId)?.components.find(item => item.id === manualRootId);
      assert.deepEqual(pageSystemRoles(disabled, manualPageId), []);
      assert.equal(owner?.scriptBehaviors?.find(instance => instance.builtin?.type === 'systemPresenter')?.enabled, false);
      assert.equal(owner?.controller, undefined);
      assert.equal(Object.keys(owner?.scriptBehaviors?.find(instance => instance.definition)?.inputs ?? {}).length, 2);
      await enabled.check();
      await expect(enabled).toBeChecked();
    });
    await context.save();
    const saved = await context.read();
    const roles = pageSystemRoles(saved, pageId);
    assert.deepEqual(roles, ['say']);
    const components = saved.ui.customPages.find(item => item.id === pageId)!.components;
    const resolved = resolveUiControllerPage(saved, components, pageId);
    assert.deepEqual(resolved.problems, []);
    assert.ok(resolved.components.some(component => component.binding === 'speaker'));
    assert.ok(resolved.components.some(component => component.binding === 'dialogue'));
    assert.ok(resolved.components.some(component => component.action === 'advanceDialogue'));
    const manual = saved.ui.customPages.find(item => item.id === manualPageId)!;
    const manualResolved = resolveUiControllerPage(saved, manual.components, manualPageId);
    assert.deepEqual(manualResolved.problems, []);
    assert.deepEqual(pageSystemRoles(saved, manualPageId), ['say']);
    assert.equal(manualResolved.components.find(component => component.id === 'qa_system_presenter_manual_speaker')?.binding, 'speaker');
    assert.equal(manualResolved.components.find(component => component.id === 'qa_system_presenter_manual_text')?.binding, 'dialogue');
    assert.equal(manualResolved.components.find(component => component.id === 'qa_system_presenter_manual_button')?.action, 'advanceDialogue');
    await context.capture('system-presenter-authoring');
  },
};

