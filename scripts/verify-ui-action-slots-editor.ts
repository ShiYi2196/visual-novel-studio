import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { allUiComponents, projectSchema, type Project } from '../src/core/model';
import { uiButtonClickPlan, uiClickPlanRows } from '../src/core/ui-click-steps';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { uiObjectRoot } from '../src/core/ui-objects';
import { actionSlotPage, actionSlotsFixture, addActionSlotButton, mountActionSlots } from '../tests/fixtures/ui-action-slots';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

function buttonMember(project: Project, id: string) {
  const components = allUiComponents(project);
  const button = components.find(component => component.id === id);
  assert.ok(button?.kind === 'button' && button.objectId, `缺少点击交互组件：${id}`);
  const owner = uiObjectRoot(components, id);
  assert.ok(owner && owner.id === button.objectId, `按钮所属对象无效：${id}`);
  assert.equal(owner.action, undefined);
  assert.equal(uiButtonClickPlan(project.ui, owner), undefined);
  return { owner, button };
}

await runDesktopAcceptance({ artifactFolder: 'ui-action-slots-2026-12-06', label: '统一点击动作', modules: { actions: {
  fixture: ({ name }) => {
    const project = actionSlotsFixture(name);
    insertUiObjectRecipe(project, 'ui:main', 'button', { name: '对象按钮', text: '对象按钮', action: undefined, x: .62, y: .2, width: .24, height: .085 });
    const { button: inactive } = addActionSlotButton(project, 'ui:main', 'slot_inactive', '旧停用项', .1, .32);
    mountActionSlots(project, inactive, [{ id: 'old_sequence', kind: 'sequence', steps: [{ id: 'old_inactive', kind: 'builtin', action: 'preferences', enabled: false }] }]);
    return project;
  },
  async run(context) {
    let page = context.page;
    let panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const reopen = async () => { await context.reopen(); page = context.page; panel = page.locator('.ui-inspector-shell .inspector-scroll:visible'); };
    const card = (ownerId: string, id: string) => panel.locator(`.ui-inspector-view:not([hidden]) [data-ui-object-components="${ownerId}"] [data-ui-object-component="${id}"] > details.ui-inline-component-card`);
    const root = () => card('slot_blank_root', 'slot_blank').locator('[data-ui-click-steps="slot_blank"] .ui-action-slot[data-depth="0"]');
    const sequenceItems = () => root().locator(':scope > .ui-action-slot-body > .ui-action-sequence > .ui-action-sequence-item');
    const sequenceIds = () => sequenceItems().evaluateAll(items => items.map(item => item.getAttribute('data-sequence-id')));
    const menu = () => page.getByRole('dialog', { name: '可添加的点击步骤' });
    const choose = async (slot: Locator, label: string, target?: string) => {
      await slot.locator(':scope > .ui-action-slot-head .ui-action-slot-select').click();
      await expect(menu()).toBeVisible();
      await context.assertPopoverFits('动作菜单', menu());
      await menu().getByRole('button', { name: label, exact: true }).click();
      if (target) { await menu().getByLabel('选择步骤目标').selectOption(target); await menu().getByRole('button', { name: '添加选定步骤', exact: true }).click(); }
    };
    const inspect = async (pageId: string, receiverId: string) => {
      const project = await context.read();
      const { owner, button } = buttonMember(project, receiverId);
      assert.equal('ui:' + owner.page, pageId);
      await context.design(pageId);
      await context.selectObject(owner.id);
      const member = card(owner.id, receiverId);
      await openDisclosureAncestors(member.locator(':scope > summary'));
      const target = member.locator(`[data-ui-click-steps="${receiverId}"]`);
      await expect(target).toBeVisible();
      const attachment = uiButtonClickPlan(project.ui, button);
      if (attachment) {
        assert.ok(attachment.plan);
        await expect(target).toHaveAttribute('data-ui-click-plan', attachment.plan.id);
      }
      await target.scrollIntoViewIfNeeded();
      return target;
    };
    const showHead = async (slot: Locator) => {
      await slot.locator(':scope > .ui-action-slot-head').evaluate(element => element.scrollIntoView({ block: 'start' }));
      await panel.evaluate(element => { element.scrollTop -= 48; });
    };
    const itemMenu = async (slot: Locator, item: string) => {
      await slot.getByRole('button', { name: item + '更多操作', exact: true }).click();
      const opened = page.getByRole('menu', { name: item + '更多操作', exact: true });
      await expect(opened).toBeVisible(); await context.assertPopoverFits('步骤更多菜单', opened);
      return opened;
    };
    await context.check('单一动作槽浏览不写入，改顺序保留原操作且一次撤销', async () => {
      const initial = await context.read();
      assert.equal(buttonMember(initial, 'slot_blank').button.action, 'preferences');
      await inspect('ui:main', 'slot_blank');
      await expect(root().locator(':scope > .ui-action-slot-head')).toContainText('设置'); await expectWorkbenchSaved(page);
      await showHead(root());
      await context.capture('01-single-action');
      await choose(root(), '按顺序执行');
      await expect(root()).toHaveAttribute('data-action-kind', 'sequence');
      await expect(root().locator('.ui-action-sequence-item')).toHaveCount(1);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(root()).toHaveAttribute('data-action-kind', 'builtin');
      await expectWorkbenchSaved(page);
      await page.getByRole('button', { name: '重做', exact: true }).click();
      const saved = await context.save(), { button } = buttonMember(saved, 'slot_blank');
      const action = uiButtonClickPlan(saved.ui, button)!.plan!.steps[0];
      assert.ok(action.kind === 'sequence'); assert.deepEqual(action.steps[0], { id: 'primary_action', kind: 'builtin', action: 'preferences' });
    });
    await context.check('结果内使用同一种动作槽，新增模块与替换原子提交', async () => {
      await root().getByRole('button', { name: '＋ 添加操作', exact: true }).click();
      const second = root().locator('.ui-action-slot[data-depth="1"]').nth(1);
      await choose(second, '条件分支');
      const yes = second.locator('[data-action-branch="true"] > .ui-action-slot');
      await choose(yes, '新建动作模块（蓝图实现）');
      const saved = await context.save(); projectSchema.parse(saved);
      const plan = uiButtonClickPlan(saved.ui, buttonMember(saved, 'slot_blank').button)!.plan!;
      assert.ok([...uiClickPlanRows(plan)].some(step => step.kind === 'module' && saved.blueprints.some(graph => graph.id === step.graphId)));
      await choose(second, '无操作');
      await expect(second.getByRole('alertdialog', { name: '替换动作' })).toBeVisible();
      await second.getByRole('button', { name: '取消', exact: true }).click(); await expect(second).toHaveAttribute('data-action-kind', 'condition');
      await showHead(root());
      const outputRows = await root().locator('.ui-click-steps-outputs > summary').evaluateAll(elements => elements.map(element => ({ height: element.getBoundingClientRect().height, border: getComputedStyle(element).borderWidth, font: getComputedStyle(element).fontSize })));
      assert.ok(outputRows.length > 0); assert.ok(outputRows.every(row => row.height <= 26 && row.border === '0px' && row.font === '11px'));
      await context.capture('02-nested-slots');
      await choose(second, '无操作'); await second.getByRole('button', { name: '替换动作', exact: true }).click();
      await expect(second).toHaveAttribute('data-action-kind', 'noop');
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(second).toHaveAttribute('data-action-kind', 'condition');
      const snapshot = await context.save();
      await second.getByRole('button', { name: '收起第2项', exact: true }).click();
      await expect(second.locator(':scope > .ui-action-slot-body')).toHaveCount(0);
      await second.getByRole('button', { name: '展开第2项', exact: true }).click();
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), snapshot);
      await context.setTheme('codexLight'); await showHead(root()); await context.capture('02b-nested-slots-light'); await context.setTheme('codexDark');
    });
    await context.check('顺序无启用开关，复制排序删除与撤销后保存重开保留嵌套结构', async () => {
      await expect(root().getByLabel(/^启用第/)).toHaveCount(0);
      await (await itemMenu(root(), '第2项')).getByRole('menuitem', { name: '复制操作', exact: true }).click();
      await expect(sequenceItems()).toHaveCount(3);
      const [first, original, copy] = await sequenceIds();
      assert.ok(first && original && copy && original !== copy);
      const ids = [first, copy, original];
      await root().getByRole('button', { name: '移动第3项', exact: true }).focus(); await page.keyboard.press('ArrowUp');
      await expect.poll(sequenceIds).toEqual(ids);
      await (await itemMenu(root(), '第2项')).getByRole('menuitem', { name: '删除操作', exact: true }).click();
      await expect.poll(sequenceIds).toEqual([first, original]);
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect.poll(sequenceIds).toEqual(ids);
      await context.narrowTo199(panel);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await root().getByRole('button', { name: '收起第2项', exact: true }).click();
        await root().getByRole('button', { name: '收起第3项', exact: true }).click();
        await showHead(root()); await context.assertNoHorizontalOverflow('199px顺序操作', panel, 199);
        const rows = await root().locator('[data-sequence-item] > .ui-action-slot-head').evaluateAll(heads => heads.every(head => {
          const label = head.querySelector('.ui-action-slot-label')!.getBoundingClientRect(), control = head.querySelector('.ui-action-slot-control')!.getBoundingClientRect();
          return label.right <= control.left + 1 && Math.abs((label.top + label.bottom - control.top - control.bottom) / 2) < 3;
        }));
        assert.equal(rows, true); await context.capture('02c-sequence-narrow-' + theme);
        const opened = await itemMenu(root(), '第3项'); await expect(opened.getByRole('menuitem', { name: '删除操作', exact: true })).toBeInViewport();
        await context.capture('02d-sequence-menu-' + theme); await page.keyboard.press('Escape');
        await expect(root().getByRole('button', { name: '第3项更多操作', exact: true })).toBeFocused();
        await root().getByRole('button', { name: '展开第2项', exact: true }).click(); await root().getByRole('button', { name: '展开第3项', exact: true }).click();
      }
      await context.restoreWidth();
      const saved = await context.save(); await reopen(); await inspect('ui:main', 'slot_blank');
      assert.deepEqual(await context.read(), saved); await expect(root().getByLabel(/^启用第/)).toHaveCount(0);
      await expect.poll(sequenceIds).toEqual(ids);
      await expect(sequenceItems().locator('[data-action-branch="true"] > [data-action-kind="module"]')).toHaveCount(2);
    });
    await context.check('实际预览等待弹窗和动画，取消停止而其他结果继续', async () => {
      const project = await context.read();
      for (const id of ['slot_ask', 'slot_confirm', 'slot_yes', 'slot_other', 'slot_cancel']) {
        const { button } = buttonMember(project, id);
        const attachment = uiButtonClickPlan(project.ui, button);
        assert.equal(attachment?.mount.id, 'mount_' + id);
        assert.equal(attachment?.mount.event, 'click');
        assert.equal(attachment?.plan?.id, 'plan_' + id);
      }
      await inspect('ui:say', 'slot_ask');
      const preview = await openUiPreviewWindow(context.app, page), frame = preview.locator('.ui-logic-preview-frame');
      const previewButton = (id: string, name: string) => frame.getByRole('button', { name, exact: true }).and(frame.locator(`[data-preview-component="${id}"]`));
      const ask = previewButton('slot_ask', '执行嵌套动作');
      const dialog = frame.locator(`[data-preview-page="${actionSlotPage}"]`);
      const expectTotal = async (value: number) => {
        const counter = frame.locator('[data-preview-component="slot_total"]');
        await expect(counter).toBeVisible();
        await expect(counter).toHaveText(`已执行：${value}`);
      };
      await expectTotal(0);
      await ask.click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('[data-preview-component="slot_prompt"]')).toHaveText('请选择处理方式');
      await previewButton('slot_other', '稍后').click();
      await expect(dialog).toHaveCount(0);
      await expectTotal(1);
      await ask.click();
      await expect(dialog).toBeVisible();
      await previewButton('slot_cancel', '取消').click();
      await expect(dialog).toHaveCount(0);
      await expectTotal(1);
      await ask.click();
      await expect(dialog).toBeVisible();
      await context.capture('03-dialog-preview', preview);
      await previewButton('slot_yes', '同意').click();
      await expect(dialog).toHaveCount(0);
      await expectTotal(11); await context.capture('04-resumed-preview', preview);
      await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
    });
    await context.check('新游戏开关可编辑且保存，深浅199px动作与参数完整', async () => {
      await inspect('ui:main', 'slot_blank');
      await choose(root(), '开始新游戏'); await root().getByRole('button', { name: '替换动作', exact: true }).click();
      await expect(root().getByLabel('重置本局参数', { exact: true })).toBeChecked();
      await root().getByLabel('重置本局参数', { exact: true }).uncheck();
      let saved = await context.save();
      const plan = uiButtonClickPlan(saved.ui, buttonMember(saved, 'slot_blank').button)!.plan!;
      assert.ok(plan.steps[0].kind === 'builtin'); assert.equal(plan.steps[0].newGame?.resetParameters, false);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await context.narrowTo199(panel); await root().scrollIntoViewIfNeeded();
        const alignment = await root().locator('.story-playback-check').evaluate(label => {
          const input = label.querySelector('input')!.getBoundingClientRect(), text = label.querySelector('span')!.getBoundingClientRect();
          return { inline: input.right <= text.left && Math.abs((input.top + input.bottom - text.top - text.bottom) / 2) < 2 };
        });
        assert.equal(alignment.inline, true);
        await context.assertNoHorizontalOverflow('199px新游戏动作', panel, 199); await context.capture('05-new-game-' + theme);
      }
      await context.restoreWidth(); saved = await context.save(); await reopen(); await inspect('ui:main', 'slot_blank');
      assert.deepEqual(await context.read(), saved); await expect(root().getByLabel('重置本局参数', { exact: true })).not.toBeChecked();
    });
    await context.check('真实接口展示全部结果与输入，窄栏仍能访问嵌套动作', async () => {
      const target = await inspect('ui:say', 'slot_ask'); await context.setTheme('codexDark'); await context.narrowTo199(panel);
      const dialog = target.locator('[data-action-kind="dialog"]');
      for (const value of ['accept', 'later', 'cancel']) await expect(dialog.locator(`:scope > .ui-action-slot-body > [data-action-branch="${value}"]`)).toBeVisible();
      await dialog.scrollIntoViewIfNeeded(); await context.assertNoHorizontalOverflow('199px嵌套结果', panel, 199); await context.capture('06-dialog-branches-narrow');
      for (const value of ['later', 'cancel']) await dialog.locator(`:scope > .ui-action-slot-body > [data-action-branch="${value}"]`).evaluate(element => element.scrollIntoView({ block: 'center' }));
      await expect(dialog.locator(':scope > .ui-action-slot-body > [data-action-branch="later"]')).toContainText('无操作');
      await expect(dialog.locator(':scope > .ui-action-slot-body > [data-action-branch="cancel"]')).toContainText('结束本次点击');
      const menuAlignment = await target.locator('.ui-action-slot-control').evaluateAll(controls => controls.every(control => {
        const more = control.querySelector('.ui-action-slot-more')?.getBoundingClientRect(), select = control.querySelector('.ui-action-slot-select')?.getBoundingClientRect();
        return !more || !!select && Math.abs((more.top + more.bottom - select.top - select.bottom) / 2) < 2 && more.left >= select.right;
      }));
      assert.equal(menuAlignment, true);
      await context.capture('06b-dialog-branch-results');
      await context.restoreWidth();
    });
    await context.check('新版对象点击组件使用同一动作槽，修改可撤销且保存重开保留', async () => {
      const project = await context.read(), owner = project.ui.components.find(component => component.objectRoot && component.name === '对象按钮')!;
      const receiver = project.ui.components.find(component => component.objectId === owner.id && component.kind === 'button')!;
      const target = await inspect('ui:main', receiver.id), slot = target.locator('.ui-action-slot[data-depth="0"]');
      await expect(slot).toHaveAttribute('data-action-kind', 'noop'); await expectWorkbenchSaved(page);
      await choose(slot, '开始新游戏');
      await slot.getByLabel('重置本局参数', { exact: true }).uncheck();
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(slot.getByLabel('重置本局参数', { exact: true })).toBeChecked();
      await page.getByRole('button', { name: '重做', exact: true }).click();
      const saved = await context.save(); await reopen();
      const restored = await inspect('ui:main', receiver.id);
      assert.deepEqual(await context.read(), saved);
      await expect(restored.getByLabel('重置本局参数', { exact: true })).not.toBeChecked();
      await restored.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await context.capture('07-object-click-action');
    });
    await context.check('旧停用项不被隐式开启，仅旧项显示恢复入口且删除可撤销', async () => {
      const target = await inspect('ui:main', 'slot_inactive'), item = target.locator('[data-action-slot="old_inactive"]');
      await expect(item).toHaveAttribute('data-action-inactive', 'true'); await expect(item.getByRole('button', { name: '选择第1项动作' })).toBeDisabled();
      await expect(target.getByLabel(/^启用第/)).toHaveCount(0); await expectWorkbenchSaved(page);
      await (await itemMenu(target, '第1项')).getByRole('menuitem', { name: '恢复执行', exact: true }).click();
      await expect(item.getByRole('button', { name: '选择第1项动作' })).toBeEnabled();
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(item).toHaveAttribute('data-action-inactive', 'true');
      await (await itemMenu(target, '第1项')).getByRole('menuitem', { name: '删除操作', exact: true }).click(); await expect(item).toHaveCount(0);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(item).toHaveAttribute('data-action-inactive', 'true');
      const saved = await context.save(); await reopen(); const restored = await inspect('ui:main', 'slot_inactive');
      assert.deepEqual(await context.read(), saved); await expect(restored.locator('[data-action-slot="old_inactive"]')).toHaveAttribute('data-action-inactive', 'true');
      await restored.evaluate(element => element.scrollIntoView({ block: 'center' })); await context.capture('08-legacy-inactive');
    });
  },
} } });
