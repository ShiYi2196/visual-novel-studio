import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { pageAndBindingFormat } from '../src/core/project-format';
import { isDialogueDisplayDefinition } from '../src/core/ui-dialogue-display';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { presenterAuthoring } from './lib/system-presenter-desktop';

await runDesktopAcceptance({ artifactFolder: 'dialogue-display-component-2026-12-02', label: '对白显示与按钮自身操作', modules: { presenter: presenterAuthoring, editing: {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.pages = { say: { layout: 'custom' }, main: { layout: 'custom' } };
    insertUiObject(project, 'ui:say', undefined, { name: '对白框', x: .05, y: .55, width: .9, height: .4 });
    for (const [index, name] of ['说话人', '台词', '另一段文字'].entries()) {
      const owner = insertUiObject(project, 'ui:say', undefined, { name, x: .15, y: .3 + .18 * index, width: .65, height: .12 });
      const member = addUiObjectComponent(project, 'ui:say', owner.id, 'text', { text: name, name: '文字' });
      if (index !== 2) owner.controller = { version: 1, routes: [{ kind: 'text', binding: index ? 'dialogue' : 'speaker', targetId: member.id }] };
    }
    const quit = insertUiObject(project, 'ui:main', undefined, { name: '退出' });
    const click = addUiObjectComponent(project, 'ui:main', quit.id, 'button'); delete click.action;
    quit.controller = { version: 1, routes: [{ kind: 'action', action: 'quit', targetId: click.id }] };
    project.schemaVersion = pageAndBindingFormat(project);
    return project;
  },
  async run(context) {
    let page = context.page;
    const original = await context.read(), objects = original.ui.components;
    const root = (name: string) => objects.find(item => item.name === name && item.objectRoot)!;
    const member = (name: string) => objects.find(item => item.objectId === root(name).id)!;
    const field = (name: string) => page.getByRole('combobox', { name, exact: true });
    const card = (id: string) => page.locator(`[data-ui-inspector-group="${id}"]`);
    const showCard = async (id: string) => {
      const details = card(id); await openDisclosureAncestors(details);
      if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
      return details;
    };
    let mountId = '';
    await context.design('ui:say'); await context.selectObject(root('对白框').id);
    await context.check('旧作品只在明确添加组件后生成可编辑蓝图，接入原文字可整步撤销', async () => {
      await page.getByRole('button', { name: '为当前对象添加组件' }).click();
      const menu = page.getByRole('group', { name: '可添加的对象组件' });
      await menu.getByRole('searchbox').fill('对白显示'); await menu.getByRole('button', { name: '对白显示', exact: true }).click();
      await expect(field('台词文字')).toHaveValue(''); await expect(field('发言人文字')).toHaveValue('');
      await expect(page.getByText('请选择“台词文字”的同页目标。', { exact: true }).first()).toBeVisible();
      await page.getByRole('button', { name: '接入现有对白文字' }).click();
      await expect(field('台词文字')).toHaveValue(member('台词').id); await expect(field('发言人文字')).toHaveValue(member('说话人').id);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(field('台词文字')).toHaveValue('');
      await page.getByRole('button', { name: '重做', exact: true }).click();
      const saved = await context.save(); mountId = saved.ui.components.find(item => item.id === root('对白框').id)!.scriptBehaviors![0].id;
      assert.equal(saved.blueprints.filter(isDialogueDisplayDefinition).length, 1);
      for (const name of ['台词', '说话人']) assert.equal(saved.ui.components.find(item => item.id === root(name).id)?.controller, undefined);
    });
    await context.check('拖入文字对象改接正文；名字可留空或用拾取器恢复；不能重用同一文字', async () => {
      const row = (name: string) => page.locator(`[data-hierarchy-id="${root(name).id}"] .ui-hierarchy-caption`);
      await row('另一段文字').dragTo(field('台词文字'));
      await expect(field('台词文字')).toHaveValue(member('另一段文字').id);
      await field('发言人文字').selectOption(''); await expect(field('发言人文字')).toHaveValue('');
      await expect(field('发言人文字').locator(`option[value="${member('另一段文字').id}"]`)).toHaveCount(0);
      await page.getByRole('button', { name: '拾取发言人文字' }).click(); await row('说话人').click();
      await expect(field('发言人文字')).toHaveValue(member('说话人').id);
    });
    await context.check('文字目标一键定位实际对白组件；保存重开保持改接', async () => {
      await context.selectObject(root('另一段文字').id);
      const target = await showCard(`member-${member('另一段文字').id}`);
      const link = target.getByRole('button', { name: '定位对白框' }); await expect(link).toBeVisible();
      await context.capture('01-文字回到对白显示', target);
      await link.click(); await expect(card('script-behavior-' + mountId).locator(':scope > summary')).toBeFocused();
      await context.save(); await context.reopen(); page = context.page;
      await context.design('ui:say'); await context.selectObject(root('对白框').id);
      await expect(field('台词文字')).toHaveValue(member('另一段文字').id);
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} · 199px 两个目标同卡可见`, async () => {
      await context.setTheme(theme); await context.narrowTo199(); const display = card('script-behavior-' + mountId);
      await expect(field('台词文字')).toBeVisible(); await expect(field('发言人文字')).toBeVisible();
      await context.assertNoHorizontalOverflow(theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
      await context.capture(theme + '-对白显示', display); await context.restoreWidth();
    });
    await context.check('退出按钮显式转换后直接编辑动作，撤销恢复接线', async () => {
      await context.design('ui:main'); await context.selectObject(root('退出').id);
      const button = await showCard('member-' + member('退出').id);
      await button.getByRole('button', { name: '改为按钮自身操作' }).click();
      await expect(field('点击动作')).toHaveValue('quit');
      await expect(button.getByRole('button', { name: /查看.*来源/ })).toHaveCount(0);
      const saved = await context.save(); assert.equal(saved.ui.components.find(item => item.id === root('退出').id)?.controller, undefined);
      await context.capture('04-按钮自身执行退出游戏', button);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(button.getByRole('button', { name: '改为按钮自身操作' })).toBeVisible();
      await page.getByRole('button', { name: '重做', exact: true }).click(); await context.save();
    });
  },
} } });
