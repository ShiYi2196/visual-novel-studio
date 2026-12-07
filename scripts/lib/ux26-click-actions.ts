import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { uiButtonClickPlan, uiClickStepBranches } from '../../src/core/ui-click-steps';
import { clickFixturePlan, clickIds as ids, createClickFixture, fixtureButton } from './ux26-click-actions-fixture';
import type { Ux26DesktopContext, Ux26DesktopModule } from './ux26-desktop-context';
import { openUiPageOptions } from './ui-design-controls';
import { openDisclosureAncestors } from './ui-disclosures';
import { openUiPreviewForTest, showUiPreviewTestData } from './ui-preview-window';

type Context = Ux26DesktopContext;
const titlePage = 'ui:main';
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const side = (context: Context) => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
const menu = (context: Context) => context.page.locator('.ui-click-steps-menu:popover-open');
const mainRows = (card: Locator) => card.locator('[data-ui-click-list="main"] > ol > [data-ui-click-step-id]');
const order = (card: Locator) => card.locator('[data-ui-inspector-group="interaction-click-order"]');
const undo = (context: Context) => button(context.page, '撤销').click();
const redo = (context: Context) => button(context.page, '重做').click();

async function expand(details: Locator) {
  await openDisclosureAncestors(details);
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
}

async function clickCard(context: Context, id: string) {
  const root = id === ids.old ? id : id + '_root';
  await context.selectObject(root);
  const view = context.page.locator('.ui-inspector-view:not([hidden])');
  const section = id === ids.old ? view.locator('details[data-ui-inspector-group="interaction"]')
    : view.locator(`[data-ui-object-component="${id}"] > details.ui-inline-component-card`);
  await expand(section);
  const body = section.locator('.ui-inspector-interaction'); await expect(body).toBeVisible();
  return body;
}

const addTrigger = (card: Locator) => button(card.locator('[data-ui-click-list="main"] > [data-ui-click-add-step]'), '添加操作');
async function add(context: Context, trigger: Locator, kind: string, target?: string) {
  await trigger.click();
  const popup = menu(context); await expect(popup).toBeVisible();
  await popup.locator(`[data-ui-click-add-option="${kind}"]`).click();
  if (target) {
    await popup.getByLabel('选择步骤目标', { exact: true }).selectOption(target);
    await button(popup, '添加选定步骤').click();
  }
  await expect(popup).toHaveCount(0);
}

async function expandRow(row: Locator) {
  const toggle = row.locator(':scope > .ui-click-steps-row-head .ui-click-steps-row-title');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
}

async function inPreview(context: Context, run: (preview: Page, title: Locator, frame: Locator) => Promise<void>) {
  const before = await context.read();
  const preview = await openUiPreviewForTest(context.app, context.page);
  try {
    const frame = preview.getByLabel('参数联动预演画面', { exact: true });
    const title = frame.locator(`[data-preview-page="${titlePage}"]`); await expect(title).toBeVisible();
    await showUiPreviewTestData(preview);
    await run(preview, title, frame);
  } catch (error) {
    if (!preview.isClosed()) await context.capture('独立预览失败现场', preview).catch(() => undefined);
    throw error;
  } finally { if (!preview.isClosed()) await preview.close(); }
  assert.deepEqual(await context.read(), before, '独立预览不应修改已保存作品。');
}

async function basicActions(context: Context) {
  const initial = await context.read();
  const fresh = await clickCard(context, ids.empty);
  await expect(addTrigger(fresh)).toBeVisible();
  await expect(fresh.getByRole('button', { name: /启用点击步骤|启用空白步骤/u })).toHaveCount(0);
  await expect(order(fresh)).toHaveCount(0);
  await add(context, addTrigger(fresh), 'setVariable', ids.price);
  await expect(mainRows(fresh)).toHaveCount(1);
  await expect(mainRows(fresh).locator('.ui-click-steps-grip')).toHaveCount(0);
  const value = mainRows(fresh).getByLabel('写入的值', { exact: true }); await value.fill('19'); await value.press('Tab');
  const single = clickFixturePlan(await context.save(), ids.empty); assert.deepEqual(single?.steps.map(step => step.kind), ['setVariable']);
  await expect(order(fresh)).toHaveCount(0);
  await add(context, addTrigger(fresh), 'condition');
  await expect(mainRows(fresh)).toHaveCount(2);
  await expect(mainRows(fresh).locator('.ui-click-steps-grip')).toHaveCount(2);
  assert.deepEqual(clickFixturePlan(await context.save(), ids.empty)?.steps.map(step => step.kind), ['setVariable', 'condition']);
  await expect(order(fresh)).toHaveCount(0);
  await undo(context); assert.deepEqual(clickFixturePlan(await context.save(), ids.empty), single);

  const legacy = await clickCard(context, ids.old);
  await expect(addTrigger(legacy)).toBeVisible(); await expect(order(legacy)).toHaveCount(0);
  await expect(legacy.getByLabel('点击动作', { exact: true })).toHaveValue('preferences');
  assert.equal(fixtureButton(initial, ids.old).action, 'preferences');
  assert.equal(clickFixturePlan(initial, ids.old), undefined);
  await inPreview(context, async (preview, title, frame) => {
    await button(title, '新按钮').click(); await expect(preview.getByLabel('预演参数 来源价', { exact: true })).toHaveValue('19');
    await button(title, '旧设置按钮').click();
    await expect(frame.locator('[data-preview-page="ui:preferences"]')).toBeVisible();
  });
  await add(context, addTrigger(legacy), 'condition');
  await expect(mainRows(legacy)).toHaveCount(2);
  const adopted = clickFixturePlan(await context.save(), ids.old);
  assert.ok(adopted?.steps[0].kind === 'builtin' && adopted.steps[0].action === 'preferences');
  assert.equal(adopted.steps[1].kind, 'condition');
  await undo(context);
  const reverted = await context.save();
  assert.equal(clickFixturePlan(reverted, ids.old), undefined); assert.deepEqual(fixtureButton(reverted, ids.old), fixtureButton(initial, ids.old));
  await redo(context); await expect(mainRows(legacy)).toHaveCount(2);
  for (const index of [1, 0]) {
    await mainRows(legacy).nth(index).getByRole('button', { name: /^删除/u }).click();
    await expect(mainRows(legacy)).toHaveCount(index);
  }
  const cleared = await context.save(), suppression = clickFixturePlan(cleared, ids.old);
  assert.equal(suppression?.steps.length ?? 0, 0);
  assert.ok(suppression || !fixtureButton(cleared, ids.old).action, '最后一项删除后不能重新暴露被接管的旧主操作。');
  await context.reopen(); await context.design(titlePage);
  await inPreview(context, async (preview, title) => {
    const target = title.locator(`[data-preview-component="${ids.old}"]`);
    await expect(target).toBeEnabled(); await target.click();
    await expect(preview.locator('[data-preview-page="ui:preferences"]')).toHaveCount(0);
    await expect(title).not.toHaveAttribute('inert', '');
  });
}

async function duplicateBranches(context: Context) {
  const card = await clickCard(context, ids.branch), original = clickFixturePlan(await context.read(), ids.branch)!;
  const parent = mainRows(card).nth(1);
  await parent.locator(':scope > .ui-click-steps-row-head').getByRole('button', { name: /^复制/u }).click();
  await expect(mainRows(card)).toHaveCount(3);
  const saved = clickFixturePlan(await context.save(), ids.branch)!;
  assert.deepEqual(saved.steps.slice(0, 2), original.steps);
  const clone = saved.steps[2]; assert.equal(clone.kind, 'condition');
  const children = uiClickStepBranches(clone); assert.deepEqual(children.map(branch => branch.value), [true]);
  const [first, second, third] = children[0].steps;
  assert.ok(first.kind === 'setVariable' && second.kind === 'setVariable' && third.kind === 'setVariable');
  assert.equal(new Set(['seed', 'gate', 'cost', 'receipt', 'allow', clone.id, first.id, second.id, third.id]).size, 9);
  assert.deepEqual([first.value.base, second.value.base, third.value.base], ['seed', first.id, clone.id].map(stepId => ({ kind: 'stepOutput', stepId, outputId: 'value' })));
  await undo(context); assert.deepEqual(clickFixturePlan(await context.save(), ids.branch), original);
  await redo(context); assert.deepEqual(clickFixturePlan(await context.save(), ids.branch), saved);
  const cloneRow = mainRows(card).nth(2); await expandRow(cloneRow);
  const branch = cloneRow.locator('[data-ui-click-branch="true"]');
  await add(context, button(branch, '添加操作'), 'setVariable', ids.local);
  const extended = clickFixturePlan(await context.save(), ids.branch)!;
  assert.deepEqual(extended.steps.slice(0, 2), original.steps);
  const appendedChildren = uiClickStepBranches(extended.steps[2])[0].steps;
  assert.deepEqual(appendedChildren.slice(0, -1), children[0].steps);
  assert.ok(appendedChildren[3]?.kind === 'setVariable' && appendedChildren[3].variableId === ids.local);
  await context.capture('02-分支副本内追加操作', side(context));
  await undo(context); assert.deepEqual(clickFixturePlan(await context.save(), ids.branch), saved);
  context.evidence.duplicatedBranch = { parent: clone.id, children: children[0].steps.map(step => step.id), external: 'seed' };
}

async function oldPreset(context: Context) {
  const card = await clickCard(context, ids.preset);
  await expect(card.getByRole('button', { name: /另存为步骤预设|保存步骤预设/u })).toHaveCount(0);
  await expect(order(card)).toHaveCount(0);
  const row = mainRows(card);
  await expandRow(row);
  await expect(row.locator(`[data-ui-legacy-click-plan="${ids.presetResource}"]`)).toHaveText('旧版计数预设');
  await expect(row.getByRole('button', { name: /^复制/u })).toHaveCount(0);
  await addTrigger(card).click();
  const popup = menu(context);
  await expect(popup.locator('[data-ui-click-add-option^="plan:"]')).toHaveCount(0);
  await popup.getByRole('searchbox').fill('旧版计数预设'); await expect(popup.locator('[data-ui-click-add-option]')).toHaveCount(0);
  await popup.getByRole('searchbox').press('Escape'); await expect(popup).toHaveCount(0);
  await inPreview(context, async (preview, title) => {
    const value = preview.getByLabel('预演参数 旧组合读数', { exact: true }); await expect(value).toHaveValue('0');
    await title.locator(`[data-preview-component="${ids.preset}"]`).click(); await expect(value).toHaveValue('73');
    await context.capture('03-旧步骤预设实机读数73', preview);
  });
  const before = await context.read();
  const [extension] = await Promise.all([context.app.waitForEvent('window'), button(context.page, '扩展').click()]);
  const manager = extension.getByRole('dialog', { name: '扩展', exact: true });
  const author = extension.getByRole('dialog', { name: '制作扩展', exact: true });
  try {
    await extension.waitForURL('**#extensions'); await expect(manager.locator('.extension-project-name')).toHaveText(before.name);
    await button(manager, '制作扩展…').click(); await expect(author.getByLabel('扩展名称', { exact: true })).toBeVisible();
    await expect(author.getByRole('group', { name: '要分享的点击步骤预设', exact: true })).toHaveCount(0);
    await expect(author.getByRole('checkbox', { name: /旧版计数预设/u })).toHaveCount(0);
    await context.capture('03-扩展制作不提供旧步骤预设选择器', extension);
  } finally {
    if (!extension.isClosed() && await author.isVisible()) await button(author, '返回扩展').click();
    if (!extension.isClosed() && await manager.isVisible()) await button(manager, '关闭扩展').click();
    await expect.poll(() => extension.isClosed()).toBe(true);
  }
  assert.deepEqual(await context.read(), before);
}

async function modules(context: Context) {
  const card = await clickCard(context, ids.modules);
  for (const implementation of ['blueprint', 'script'] as const) {
    const before = await context.save(), oldPlan = clickFixturePlan(before, ids.modules);
    await add(context, addTrigger(card), 'create:' + implementation);
    const saved = await context.save(), step = clickFixturePlan(saved, ids.modules)?.steps.at(-1);
    assert.ok(step?.kind === 'module');
    const created = saved.blueprints.filter(graph => !before.blueprints.some(old => old.id === graph.id));
    assert.equal(created.length, 1); const graph = created[0];
    assert.equal(graph.id, step.graphId); assert.equal(graph.actionModule?.version, 1); assert.equal(!!graph.script, implementation === 'script');
    assert.ok(graph.exposedOutputs.some(pin => pin.id === graph.actionModule?.passOutputId && pin.dataType === 'boolean'));
    await undo(context); const reverted = await context.save();
    assert.deepEqual(clickFixturePlan(reverted, ids.modules), oldPlan); assert.deepEqual(reverted.blueprints.map(item => item.id), before.blueprints.map(item => item.id));
    await redo(context); const restored = await context.save();
    assert.deepEqual(restored.blueprints.find(item => item.id === graph.id), graph); assert.deepEqual(clickFixturePlan(restored, ids.modules), clickFixturePlan(saved, ids.modules));
    context.evidence['createdModule-' + implementation] = graph.id;
  }
}

async function legacyConfirmations(context: Context) {
  const before = await context.save();
  const guarded = await clickCard(context, ids.guarded), guard = guarded.locator('[data-ui-confirm-before-click]');
  await expand(guard);
  await expect(button(guard, '转换为确认操作')).toBeEnabled(); await expect(order(guarded)).toHaveCount(0);
  const mixed = await clickCard(context, ids.mixed), blocked = mixed.locator('[data-ui-confirm-before-click]');
  await expand(blocked);
  await expect(blocked).toContainText('独立点击事件或组件'); await expect(button(blocked, '转换为确认操作')).toHaveCount(0);
  const sequence = order(mixed); await expand(sequence);
  const entries = sequence.locator('ol[aria-label="按钮执行顺序"] > li'); await expect(entries).toHaveCount(2);
  assert.deepEqual(await entries.evaluateAll(rows => rows.map(row => row.getAttribute('data-click-source'))), ['event', 'clickPlan']);
  await context.capture('04-旧确认保留独立事件和主操作顺序', side(context));
  assert.deepEqual(await context.save(), before, '查看旧确认及执行顺序不能改写作品。');

  const play = async (converted: boolean) => inPreview(context, async (preview, title, frame) => {
    const eventMark = preview.getByLabel('预演参数 事件标记', { exact: true }), actionMark = preview.getByLabel('预演参数 主操作标记', { exact: true });
    const overlay = frame.locator('[data-preview-page="ui:messageBox"]');
    const markers = async (event: string, action: string) => { await expect(eventMark).toHaveValue(event); await expect(actionMark).toHaveValue(action); };
    const ask = async (id: string, text: string, answer: '取消' | '确认', beforeAction: string, event: string, action: string) => {
      await title.locator(`[data-preview-component="${id}"]`).click();
      await expect(overlay.getByText(text, { exact: true })).toBeVisible();
      await expect(title).toHaveAttribute('inert', ''); await markers('0', beforeAction);
      await button(overlay, answer).click(); await expect(overlay).toHaveCount(0); await markers(event, action);
    };
    await ask(ids.guarded, '允许这次主操作吗？', '取消', '0', '0', '0');
    await ask(ids.guarded, '允许这次主操作吗？', '确认', '0', '0', '7');
    if (!converted) {
      await ask(ids.mixed, '允许这次事件与主操作吗？', '取消', '7', '0', '7');
      await ask(ids.mixed, '允许这次事件与主操作吗？', '确认', '7', '41', '42');
      await context.capture('05-接受旧确认后事件及主操作才写入', preview);
    }
  });
  await play(false);
  const current = await clickCard(context, ids.guarded), details = current.locator('[data-ui-confirm-before-click]');
  await expand(details); await button(details, '转换为确认操作').click();
  await expect(details).toHaveCount(0); await expect(mainRows(current)).toHaveCount(2); await expect(order(current)).toHaveCount(0);
  const converted = await context.save(), steps = clickFixturePlan(converted, ids.guarded)?.steps;
  assert.equal(fixtureButton(converted, ids.guarded).confirmBeforeClick, undefined);
  assert.ok(steps?.[0].kind === 'dialog'); assert.equal(steps[0].pageId, 'ui:messageBox');
  assert.deepEqual(steps[0].inputs?.message.base, { kind: 'literal', value: '允许这次主操作吗？' });
  assert.deepEqual(steps.slice(1), clickFixturePlan(before, ids.guarded)?.steps);
  assert.deepEqual(fixtureButton(converted, ids.mixed), fixtureButton(before, ids.mixed));
  assert.deepEqual(clickFixturePlan(converted, ids.mixed), clickFixturePlan(before, ids.mixed));
  await undo(context); assert.deepEqual(await context.save(), before);
  await redo(context); assert.deepEqual(await context.save(), converted);
  await play(true);
  context.evidence.confirmationOrder = { mixedSources: ['event', 'clickPlan'], beforeAcceptance: [0, 7], afterAcceptance: [41, 42], convertedSingleSource: [0, 7] };
}

async function dataDialog(context: Context) {
  const before = await context.save(), options = await openUiPageOptions(context.page);
  await button(options, '数据弹窗').click();
  const created = await context.save(), pages = created.ui.customPages.filter(page => !before.ui.customPages.some(old => old.id === page.id));
  assert.equal(pages.length, 1); const page = pages[0];
  assert.equal(page.opening?.presentation, 'overlay'); assert.equal(page.opening?.input, 'block'); assert.equal(page.opening?.wait, true);
  await expect(context.page.getByLabel('设计页面', { exact: true })).toHaveValue(page.id);
  const definition = created.ui.pageInterfaces?.[page.id], defaultPrompt = '请选择要领取的数量。', prompt = '今天要领取几份物资？';
  assert.deepEqual(definition?.inputs.map(port => [port.id, port.dataType, port.defaultValue]), [['prompt', 'string', defaultPrompt]]);
  assert.deepEqual(definition?.outputs.map(port => [port.id, port.dataType, port.defaultValue]), [['quantity', 'number', 0]]);
  assert.deepEqual(definition?.dialogActions?.map(({ id, role }) => [id, role]), [['one', 'accept'], ['two', 'other'], ['cancel', 'cancel']]);
  const finish = page.components.filter(part => part.kind === 'button').map(part => {
    const plan = uiButtonClickPlan(created.ui, part)?.plan;
    assert.ok(plan?.steps.length === 1 && plan.steps[0].kind === 'finishDialog');
    return [plan.steps[0].actionId, plan.steps[0].outputs?.quantity.base];
  });
  assert.deepEqual(Object.fromEntries(finish), { one: { kind: 'literal', value: 1 }, two: { kind: 'literal', value: 2 }, cancel: undefined });
  await context.design(titlePage);
  const card = await clickCard(context, ids.starter);
  await add(context, addTrigger(card), 'dialog', page.id);
  const dialog = mainRows(card).first(); await expandRow(dialog);
  const identity = await dialog.getAttribute('data-ui-click-step-id'); assert.ok(identity);
  const input = dialog.getByLabel('提示内容', { exact: true }), clear = button(dialog, '清除提示内容的实参');
  await expect(input).toHaveValue(defaultPrompt); await expect(clear).toHaveCount(0);
  await input.fill(prompt); await input.press('Tab'); await expect(clear).toBeVisible();
  await expect(clear).toHaveAttribute('title', '清除提示内容的实参'); await expect(clear).toHaveText(''); await expect(clear.locator('svg')).toHaveCount(1);
  const withInput = await context.save();
  await clear.click(); await expect(input).toHaveValue(defaultPrompt); await expect(clear).toHaveCount(0);
  const reset = clickFixturePlan(await context.save(), ids.starter)?.steps[0];
  assert.ok(reset?.kind === 'dialog'); assert.equal(reset.id, identity); assert.equal(reset.pageId, page.id); assert.equal(reset.inputs?.prompt, undefined);
  await undo(context); await expect(input).toHaveValue(prompt); assert.deepEqual(await context.save(), withInput);

  for (const id of ['one', 'two']) {
    await dialog.getByLabel('选择要处理的结果', { exact: true }).selectOption(id);
    await button(dialog, '添加结果分支').click(); await expect(dialog.locator(`[data-ui-click-branch="${id}"]`)).toBeVisible();
  }
  await add(context, addTrigger(card), 'setVariable', ids.receipt);
  const downstream = mainRows(card).nth(1);
  await downstream.getByLabel('写入的值', { exact: true }).click({ button: 'right' });
  const sourceMenu = context.page.getByRole('menu', { name: '写入的值来源菜单', exact: true });
  await sourceMenu.getByRole('menuitem', { name: '设置属性来源与叠加…', exact: true }).click();
  await downstream.getByLabel('基础来源', { exact: true }).selectOption(`stepOutput:${identity}:quantity`);
  const caller = clickFixturePlan(await context.save(), ids.starter)?.steps;
  assert.ok(caller?.[0].kind === 'dialog' && caller[1]?.kind === 'setVariable');
  assert.deepEqual(caller[0].branches?.map(branch => branch.value), ['one', 'two']);
  assert.deepEqual(caller[0].inputs?.prompt.base, { kind: 'literal', value: prompt });
  assert.deepEqual(caller[1].value.base, { kind: 'stepOutput', stepId: identity, outputId: 'quantity' });
  await inPreview(context, async (preview, title, frame) => {
    const overlay = frame.locator(`[data-preview-page="${page.id}"]`), receipt = preview.getByLabel('预演参数 收据', { exact: true });
    const results = preview.locator('.ui-preview-page-results'); await expand(results);
    await expect(receipt).toHaveValue('0');
    const instances = new Set<string>();
    for (const [index, [answer, result, snapshot]] of ([['领取 1 份', '1', '1'], ['领取 2 份', '2', '2'], ['取消', '2', '0']] as const).entries()) {
      await title.locator(`[data-preview-component="${ids.starter}"]`).click();
      await expect(overlay.getByText(prompt, { exact: true })).toBeVisible(); await expect(title).toHaveAttribute('inert', '');
      const instance = await overlay.getAttribute('data-preview-instance'); assert.ok(instance); instances.add(instance);
      if (index === 0) await context.capture('06-从标题页打开数据弹窗起步页', frame);
      await button(overlay, answer).click(); await expect(overlay).toHaveCount(0); await expect(receipt).toHaveValue(result);
      const records = results.locator(':scope > div'); await expect(records).toHaveCount(index + 1);
      await expect(records.last()).toContainText(index === 2 ? 'cancelled' : 'completed');
      await expect(records.last()).toContainText(`数量：${snapshot}`);
    }
    assert.equal(instances.size, 3);
    await results.scrollIntoViewIfNeeded();
    await expect(results).toBeInViewport({ ratio: 0.99 });
    await context.capture('07a-三次弹窗返回及数量', results);
    const receiptRow = preview.locator('.ui-logic-preview-values > label').filter({ has: receipt });
    await receiptRow.scrollIntoViewIfNeeded();
    await expect(receiptRow).toBeInViewport({ ratio: 0.99 });
    await expect(receiptRow.getByText('收据', { exact: true })).toBeVisible();
    await expect(receipt).toHaveValue('2');
    await context.capture('07b-取消后收据仍为2', receiptRow);
    context.evidence.dataDialog = { page: page.id, caller: identity, instances: [...instances], receipt: [1, 2, 2], returnedQuantities: [1, 2, 0] };
  });
}

async function narrowLayout(context: Context) {
  for (const theme of ['codexDark', 'codexLight'] as const) {
    await context.setTheme(theme);
    const panel = side(context), simple = await clickCard(context, ids.empty), only = mainRows(simple);
    await expect(only).toHaveCount(1);
    const toggle = only.locator(':scope > .ui-click-steps-row-head .ui-click-steps-row-title');
    if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
    await context.narrowTo199(panel);
    try {
      await toggle.scrollIntoViewIfNeeded(); await expect(toggle).toBeInViewport();
      await expect(only.locator('.ui-click-steps-grip')).toHaveCount(0); await expect(order(simple)).toHaveCount(0);
      await context.assertNoHorizontalOverflow(`单操作 ${theme}`, panel, 199); await context.capture(`01-单操作-${theme}-199px`, panel);
      const card = await clickCard(context, ids.starter), dialog = mainRows(card).first(); await expandRow(dialog);
      const clear = button(dialog, '清除提示内容的实参'); await clear.scrollIntoViewIfNeeded();
      await expect(clear).toBeInViewport(); await context.assertNoHorizontalOverflow(`展开操作和图标清参 ${theme}`, panel, 199);
      await context.capture(`08-点击操作和清参图标-${theme}-199px`, panel);
      const branch = dialog.locator('[data-ui-click-branch="two"]'), trigger = button(branch, '添加操作');
      await trigger.click();
      const popup = menu(context), search = popup.getByRole('searchbox');
      await expect(search).toBeFocused(); await context.assertPopoverFits(`添加分支操作 ${theme}`, popup);
      await context.capture(`09-分支添加操作菜单-${theme}-199px`);
      await search.press('Escape'); await expect(popup).toHaveCount(0); await expect(trigger).toBeFocused();
    } finally { await context.restoreWidth(); }
  }
}

export const ux26ClickActions: Ux26DesktopModule = {
  fixture: ({ name }) => createClickFixture(name),
  async run(context) {
    await context.design(titlePage);
    await context.check('新旧按钮直接追加操作；移除最后一项、保存重开后不恢复旧操作', () => basicActions(context));
    await context.check('复制整个条件分支只重映射分支内来源，可一步撤销重做', () => duplicateBranches(context));
    await context.check('旧预设不再可新建或添加，但原按钮在独立预览仍能运行', () => oldPreset(context));
    await context.check('从按钮创建蓝图与脚本动作模块，定义与引用可一次撤销重做', () => modules(context));
    await context.check('旧确认取消拦住所有来源；只有单来源可显式迁入并撤销，多来源显示真实顺序', () => legacyConfirmations(context));
    await context.check('创建数据弹窗起步页，用图标清参和前序数量实跑两个结果及取消', () => dataDialog(context));
    await context.check('深浅双主题 199px 的操作、分支及添加菜单均不横向溢出', () => narrowLayout(context));
  },
};
