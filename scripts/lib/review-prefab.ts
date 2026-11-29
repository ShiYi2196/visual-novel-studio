import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { expect, type Locator } from '@playwright/test';
import type { Project } from '../../src/core/model';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../../src/core/ui-builtin-components';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { createUiPageParameter } from '../../src/core/ui-page-interface';
import { createUiControllerPrefab, createUiPrefab, instantiateUiPrefab } from '../../src/core/ui-prefab';
import { setUiPrefabExposedField } from '../../src/core/ui-prefab-update';
import type { ReviewDesktopContext } from './review-desktop-context';
import { openDisclosureAncestors } from './ui-disclosures';

const pageId = 'review_prefab_page', visualName = '复核模板 · 购买按钮', logicName = '复核模板 · 退出接线';
const widthName = '购买对象宽度', labelName = '本地角标文字', inputName = '购买确认标题';
const badgePath = 'scriptBehaviors.ui.cornerBadge.fields.label';

export function addReviewPrefabFixture(project: Project) {
  const scene = { id: pageId, name: '可复用模板复核', modal: true, components: [] };
  project.ui.customPages.push(scene);
  const root = insertUiObject(project, pageId, undefined, { name: '购买卡片', x: .08, y: .12, width: .36, height: .28 });
  const child = insertUiObject(project, pageId, undefined, { name: '购买区', parentId: root.id, x: .1, y: .2, width: .4, height: .42 });
  const caption = createUiPageParameter(project, 'ui:messageBox', 'inputs', '复核购买标题', 'string');
  const button = addUiObjectComponent(project, pageId, child.id, 'button', { name: '购买交互', text: '购买', action: 'return',
    confirmBeforeClick: { pageId: 'ui:messageBox', inputs: { [caption.id]: '来源确认标题' } } });
  button.scriptBehaviors = [createUiBuiltinMount(uiBuiltinCornerBadge, 'review_prefab_badge')];
  button.scriptBehaviors[0].builtin!.fields.label = '来源角标';
  const visual = createUiPrefab(project, pageId, [root.id], visualName);
  const buttonTemplate = visual.components.find(item => item.kind === 'button')!;
  setUiPrefabExposedField(project, visual.id, buttonTemplate.objectId!, 'width', widthName);
  setUiPrefabExposedField(project, visual.id, buttonTemplate.id, badgePath, labelName);
  setUiPrefabExposedField(project, visual.id, buttonTemplate.id, `confirmBeforeClick.inputs.${caption.id}`, inputName);
  const rootId = instantiateUiPrefab(project, visual.id, pageId, {}), instance = project.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  const peers = project.ui.customPages.find(item => item.id === pageId)!.components;
  const find = (id: string) => peers.find(item => item.id === id)!;
  const local = find(instance.ids[buttonTemplate.id]);
  find(rootId).x = .52; find(instance.ids[buttonTemplate.objectId!]).editor = { locked: true };
  local.confirmBeforeClick!.inputs![caption.id] = '实例自己的提示';
  local.scriptBehaviors![0].builtin!.fields.label = '实例自己的角标';
  const incoming = visual.components.find(item => item.id === buttonTemplate.id)!;
  incoming.scriptBehaviors![0].enabled = false; incoming.scriptBehaviors![0].name = '活动角标';
  incoming.confirmBeforeClick!.inputs![caption.id] = '新版确认标题'; visual.revision++;

  const controller = insertUiObject(project, pageId, undefined, { name: '接线来源' });
  controller.controller = { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'quit' }] };
  const logic = createUiControllerPrefab(project, pageId, controller.id, logicName);
  const logicRoot = instantiateUiPrefab(project, logic.id, pageId, {}), linked = find(logicRoot).controller!;
  const targetRoot = insertUiObject(project, pageId, 'button', { name: '被接线的退出按钮', x: .62, y: .64 });
  const target = peers.find(item => item.objectId === targetRoot.id && item.kind === 'button')!;
  linked.enabled = false; linked.routes = [{ ...linked.openSlots![0], targetId: target.id }]; delete linked.openSlots;
}

export async function checkReviewPrefab({ project, page, capture, check, projectFile, evidence }: ReviewDesktopContext) {
  const visual = project.ui.prefabs!.find(item => item.name === visualName)!, logic = project.ui.prefabs!.find(item => item.name === logicName)!;
  const prefabInstance = (id: string) => project.ui.prefabInstances!.find(item => item.prefabId === id && item.pageId === pageId)!;
  const instance = prefabInstance(visual.id), logicRoot = prefabInstance(logic.id).rootId;
  const template = visual.components.find(item => item.kind === 'button')!, childId = instance.ids[template.objectId!], memberId = instance.ids[template.id];
  const inputPath = visual.exposed.find(field => field.name === inputName)!.path, inputId = inputPath.split('.').at(-1)!;
  const lookup = (snapshot: Project, id: string) => snapshot.ui.customPages.find(item => item.id === pageId)!.components.find(item => item.id === id)!;
  const overlay = page.locator(`.ui-component[data-component-id="${memberId}"] [data-ui-builtin-overlay]`);
  const inspector = page.locator('.ui-inspector:visible'), group = inspector.locator('[data-ui-inspector-group="prefab"]');
  const clickButton = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true }).click();
  const row = (id: string) => page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${id}"]`);
  const details = group.locator('summary').filter({ hasText: /^本地覆盖/ }).locator('xpath=..');
  const override = (path: string) => group.locator('.ui-prefab-override').filter({ hasText: path });
  async function open(target: Locator) {
    await openDisclosureAncestors(target);
    if (await target.getAttribute('open') === null) await target.locator(':scope > summary').click();
    await expect(target).toHaveJSProperty('open', true);
  }
  async function select(id: string) {
    await row(id).locator('.ui-hierarchy-caption').click(); await expect(row(id)).toHaveAttribute('aria-selected', 'true');
    const tab = inspector.getByRole('tab').filter({ hasText: /^(对象设置|组件设置)$/ }).first();
    if (await tab.count() && await tab.getAttribute('aria-selected') !== 'true') await tab.click();
    await open(group);
  }
  async function save() {
    for (const name of ['保存界面', '保存工程']) {
      const action = page.getByRole('button', { name, exact: true });
      if (await action.count() && await action.isVisible() && await action.isEnabled()) await action.click();
    }
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    return JSON.parse(await fs.readFile(projectFile, 'utf8')) as Project;
  }
  const summary = { pageId, inputId, rootId: instance.rootId, memberId, logicRoot, merged: false, locked: false, restored: false, wireTarget: '' };
  await page.locator('[data-workspace-tab="ui"]').click();
  await clickButton(page.getByLabel('界面编辑模式', { exact: true }), '设计');
  await page.getByLabel('设计页面', { exact: true }).selectOption(pageId);
  await select(instance.rootId);
  await check('R12 从根查看锁定子对象与其成员的公开字段，解锁后可改', async () => {
    const width = group.getByLabel(`公开字段 ${widthName}`, { exact: true }), badge = group.getByLabel(`公开字段 ${labelName}`, { exact: true });
    await expect(width).toBeDisabled(); await expect(badge).toBeDisabled();
    await expect(width).toHaveAccessibleDescription(/只读.*解锁.*购买区/);
    await expect(badge).toHaveAccessibleDescription(/只读.*解锁.*购买区/);
    await open(details); await expect(override(badgePath).getByRole('button')).toBeDisabled();
    await width.scrollIntoViewIfNeeded(); await capture('prefab-locked-fields');
    await row(childId).getByRole('button', { name: /^解锁 / }).click();
    await expect(width).toBeEnabled(); await expect(badge).toBeEnabled();
    await width.fill('0.65'); await width.press('Tab');
    const saved = await save(); assert.equal(lookup(saved, childId).width, .65); assert.equal(lookup(saved, childId).editor?.locked, false);
    summary.locked = true;
  });
  await check('R10/R11 合并下划线确认输入、角标文字与来源启停，逐项恢复', async () => {
    const caption = group.getByLabel(`公开字段 ${inputName}`, { exact: true });
    await expect(caption).toHaveValue('实例自己的提示'); await expect(overlay).toContainText('实例自己的角标');
    await clickButton(group, '检查预制体更新'); await expect(group.locator('.ui-prefab-update-preview')).toContainText(/保留 \d+ 项实例覆盖/);
    await capture('prefab-merge-preview'); await clickButton(group, '应用预制体更新');
    await expect(overlay).toHaveCount(0); await expect(caption).toHaveValue('实例自己的提示');
    const updated = await save(), member = lookup(updated, memberId), mount = member.scriptBehaviors![0];
    assert.equal(mount.builtin?.fields.label, '实例自己的角标'); assert.equal(mount.enabled, false); assert.equal(mount.name, '活动角标');
    assert.equal(updated.ui.prefabInstances!.find(item => item.id === instance.id)!.baseline.revision, visual.revision);
    assert.equal(member.confirmBeforeClick?.inputs?.[inputId], '实例自己的提示');
    await open(details); const record = override(inputPath); await expect(record).toContainText('新版确认标题 → 实例自己的提示');
    await record.scrollIntoViewIfNeeded(); await capture('prefab-record-key-override'); await clickButton(record, '恢复此字段');
    await expect(caption).toHaveValue('新版确认标题'); await expect(record).toHaveCount(0);
    const restored = lookup(await save(), memberId); assert.equal(restored.confirmBeforeClick?.inputs?.[inputId], '新版确认标题');
    assert.equal(restored.scriptBehaviors![0].builtin?.fields.label, '实例自己的角标'); summary.merged = true;
  });
  await check('R19 纯控制器只恢复启停，既有接线仍受保护', async () => {
    await select(logicRoot); await open(details);
    const enabled = override('controller.enabled'), routes = override('controller.routes');
    await expect(enabled.getByRole('button')).toBeEnabled(); await expect(routes.getByRole('button')).toBeDisabled();
    await expect(routes.getByRole('button')).toHaveAttribute('title', /控制器中调整接线/);
    await enabled.scrollIntoViewIfNeeded(); await capture('prefab-controller-only-restore'); await clickButton(enabled, '恢复此字段');
    await expect(enabled).toHaveCount(0); await expect(routes.getByRole('button')).toBeDisabled();
    const before = lookup(project, logicRoot).controller!, after = lookup(await save(), logicRoot).controller!;
    assert.equal(before.enabled, false); assert.equal(Object.hasOwn(after, 'enabled'), false);
    assert.deepEqual(after.routes, before.routes); assert.deepEqual(after.openSlots, before.openSlots);
    summary.wireTarget = after.routes[0].targetId; summary.restored = true;
  });
  evidence.prefab = summary;
}
